import crypto from "node:crypto";
import {
  DEFAULT_IMPULSE_CONSOLIDATION_DOJI_CONFIG,
  detectImpulseConsolidationDojiSetup,
  type StrategyCandle,
} from "../swing/strategies/ImpulseConsolidationDojiStrategy";
import {
  ExperimentalPaperTradeManager,
  experimentalPaperTradeManager,
  type ExperimentalPaperStore,
  type ExperimentalPaperTrade,
} from "./ExperimentalPaperTradeManager";

export const EXPERIMENTAL_S01_RISK_LIMITS = {
  maxCapitalPerStockInr: 300_000,
  defaultPlannedMonetaryRiskPct: 3.0, // ₹9,000 on ₹3,00,000
  maxPlannedMonetaryRiskPct: 5.0, // ₹15,000 hard ceiling
  roundTripCostFactor: 0.0022,
} as const;

export interface MonetarySizingResult {
  valid: boolean;
  quantity: number;
  deployedCapitalInr: number;
  plannedMonetaryRiskInr: number;
  plannedMonetaryRiskPctOfCap: number;
  reason: string | null;
}

/**
 * Corrected monetary-risk sizing (addresses Phase 2.2 finding):
 * Reduces quantity so total INR loss at structural SL + charges never exceeds
 * 3% default (₹9,000) / 5% max (₹15,000) of ₹3,00,000 per-stock capital,
 * without ever widening or tightening structural SL.
 */
export function calculateExperimentalS01MonetarySizing(params: {
  entryPrice: number;
  stopLossPrice: number;
  plannedRiskPct?: number;
}): MonetarySizingResult {
  const { entryPrice, stopLossPrice } = params;
  const plannedRiskPct =
    params.plannedRiskPct ?? EXPERIMENTAL_S01_RISK_LIMITS.defaultPlannedMonetaryRiskPct;

  if (
    plannedRiskPct <= 0 ||
    plannedRiskPct > EXPERIMENTAL_S01_RISK_LIMITS.maxPlannedMonetaryRiskPct
  ) {
    return {
      valid: false,
      quantity: 0,
      deployedCapitalInr: 0,
      plannedMonetaryRiskInr: 0,
      plannedMonetaryRiskPctOfCap: 0,
      reason: `Planned monetary risk (${plannedRiskPct}%) exceeds ${EXPERIMENTAL_S01_RISK_LIMITS.maxPlannedMonetaryRiskPct}% ceiling.`,
    };
  }

  const slDistance = Math.abs(entryPrice - stopLossPrice);
  if (!Number.isFinite(entryPrice) || entryPrice <= 0 || slDistance <= 0) {
    return {
      valid: false,
      quantity: 0,
      deployedCapitalInr: 0,
      plannedMonetaryRiskInr: 0,
      plannedMonetaryRiskPctOfCap: 0,
      reason: "Invalid entry price or zero SL distance.",
    };
  }

  const unitRisk = slDistance + entryPrice * EXPERIMENTAL_S01_RISK_LIMITS.roundTripCostFactor;
  const maxCap = EXPERIMENTAL_S01_RISK_LIMITS.maxCapitalPerStockInr;
  const riskBudgetInr = maxCap * (plannedRiskPct / 100);
  const maxCapQty = Math.floor(maxCap / entryPrice);
  const maxRiskQty = Math.floor(riskBudgetInr / unitRisk);
  const quantity = Math.min(maxCapQty, maxRiskQty);

  if (quantity <= 0) {
    return {
      valid: false,
      quantity: 0,
      deployedCapitalInr: 0,
      plannedMonetaryRiskInr: 0,
      plannedMonetaryRiskPctOfCap: 0,
      reason: "Computed quantity is 0 under ₹3,00,000 capital and monetary risk limits.",
    };
  }

  const deployedCapitalInr = Math.round(quantity * entryPrice * 100) / 100;
  const plannedMonetaryRiskInr = Math.round(quantity * unitRisk * 100) / 100;
  const plannedMonetaryRiskPctOfCap =
    Math.round((plannedMonetaryRiskInr / maxCap) * 10000) / 100;

  if (plannedMonetaryRiskPctOfCap > EXPERIMENTAL_S01_RISK_LIMITS.maxPlannedMonetaryRiskPct) {
    return {
      valid: false,
      quantity: 0,
      deployedCapitalInr,
      plannedMonetaryRiskInr,
      plannedMonetaryRiskPctOfCap,
      reason: `Monetary risk ₹${plannedMonetaryRiskInr} exceeds 5% (₹15,000) ceiling.`,
    };
  }

  return {
    valid: true,
    quantity,
    deployedCapitalInr,
    plannedMonetaryRiskInr,
    plannedMonetaryRiskPctOfCap,
    reason: null,
  };
}

export interface ExperimentalS01EvaluationOutcome {
  symbol: string;
  decision: "ENTER" | "WAIT" | "REJECT";
  idempotencyKey: string | null;
  reason: string;
  trade: ExperimentalPaperTrade | null;
}

export class ExperimentalS01Runner {
  private readonly manager: ExperimentalPaperTradeManager;
  private readonly store?: ExperimentalPaperStore;

  constructor(params?: {
    manager?: ExperimentalPaperTradeManager;
    store?: ExperimentalPaperStore;
  }) {
    this.manager = params?.manager ?? experimentalPaperTradeManager;
    this.store = params?.store;
  }

  private async logDecision(
    decision: "ENTER" | "WAIT" | "REJECT",
    symbol: string,
    payload: Record<string, unknown>
  ): Promise<void> {
    if (!this.store) return;
    await this.store.appendAuditEvent({
      eventId: crypto.randomUUID(),
      tradeId: null,
      strategyId: "STRATEGY_01",
      eventType: `S01_DECISION_${decision}`,
      eventPayload: { symbol, ...payload },
      createdAt: new Date().toISOString(),
    });
  }

  public async evaluateSymbol(params: {
    symbol: string;
    candles: StrategyCandle[];
    niftyCandles?: StrategyCandle[];
    nowMs?: number;
    bidPrice?: number;
    askPrice?: number;
    plannedRiskPct?: number;
  }): Promise<ExperimentalS01EvaluationOutcome> {
    this.manager.assertSafetyLocks();

    const enabled = await this.manager.isStrategyEnabled("STRATEGY_01");
    if (!enabled) {
      return {
        symbol: params.symbol,
        decision: "REJECT",
        idempotencyKey: null,
        reason: "STRATEGY_01 experimental paper trading is disabled (default OFF).",
        trade: null,
      };
    }

    const det = detectImpulseConsolidationDojiSetup({
      symbol: params.symbol,
      candles: params.candles,
      niftyCandles: params.niftyCandles,
      nowMs: params.nowMs,
      config: DEFAULT_IMPULSE_CONSOLIDATION_DOJI_CONFIG,
    });

    if (det.status !== "SIGNAL" || !det.signal) {
      const decision: "WAIT" | "REJECT" =
        det.status === "INSUFFICIENT_DATA" || det.status === "STALE_DATA"
          ? "WAIT"
          : "REJECT";
      const reason = det.rejectionReasons.join("; ") || det.status;
      await this.logDecision(decision, params.symbol, { status: det.status, reason });
      return {
        symbol: params.symbol,
        decision,
        idempotencyKey: null,
        reason,
        trade: null,
      };
    }

    const sig = det.signal;
    const signalBar = params.candles[params.candles.length - 1];
    const barTimeMs = signalBar.time < 1e12 ? signalBar.time * 1000 : signalBar.time;
    const signalBarTimeIso = new Date(barTimeMs).toISOString();
    const idempotencyKey = `S01:${params.symbol.toUpperCase()}:${signalBarTimeIso}:${sig.direction}`;

    const sizing = calculateExperimentalS01MonetarySizing({
      entryPrice: sig.entryPrice,
      stopLossPrice: sig.stopLossPrice,
      plannedRiskPct: params.plannedRiskPct,
    });

    if (!sizing.valid) {
      await this.logDecision("REJECT", params.symbol, {
        idempotencyKey,
        reason: sizing.reason,
      });
      return {
        symbol: params.symbol,
        decision: "REJECT",
        idempotencyKey,
        reason: sizing.reason ?? "Invalid monetary risk sizing.",
        trade: null,
      };
    }

    const entryRes = await this.manager.createSimulatedEntry({
      idempotencyKey,
      strategyId: "STRATEGY_01",
      strategyName: "High Volume Impulse Consolidation Doji Breakout",
      desk: "SWING",
      underlying: params.symbol.toUpperCase(),
      instrumentType: "EQUITY",
      contractIdentifier: `${params.symbol.toUpperCase()}.NS`,
      lotSize: 1,
      side: sig.direction,
      referencePrice: sig.entryPrice,
      bidPrice: params.bidPrice,
      askPrice: params.askPrice,
      requestedQuantity: sizing.quantity,
      barVolume: signalBar.volume,
      initialSl: sig.stopLossPrice,
      target: sig.targetPrice,
      signalEvidence: {
        impulse: sig.impulse,
        consolidation: sig.consolidation,
        doji: sig.doji,
        breakout: sig.breakout,
        atr14: sig.atr14,
        rewardRiskRatio: sig.rewardRiskRatio,
        plannedMonetaryRiskInr: sizing.plannedMonetaryRiskInr,
        plannedMonetaryRiskPctOfCap: sizing.plannedMonetaryRiskPctOfCap,
      },
    });

    if (!entryRes.accepted) {
      await this.logDecision("REJECT", params.symbol, {
        idempotencyKey,
        reason: entryRes.reason,
      });
      return {
        symbol: params.symbol,
        decision: "REJECT",
        idempotencyKey,
        reason: entryRes.reason,
        trade: entryRes.trade,
      };
    }

    await this.logDecision("ENTER", params.symbol, {
      idempotencyKey,
      tradeId: entryRes.trade?.tradeId,
      duplicate: entryRes.duplicate,
    });

    return {
      symbol: params.symbol,
      decision: "ENTER",
      idempotencyKey,
      reason: entryRes.reason,
      trade: entryRes.trade,
    };
  }
}

export const experimentalS01Runner = new ExperimentalS01Runner();
