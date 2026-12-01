import { paperBrokerAdapter, PaperBrokerAdapter } from "../../broker/PaperBrokerAdapter";
import { BrokerOrderResponse } from "../../broker/IBrokerAdapter";
import { dailyRiskController, DailyRiskController } from "../../risk/DailyRiskController";
import {
  detectImpulseConsolidationDojiSetup,
  ImpulseConsolidationDojiSignal,
  StrategyCandle,
  StrategyDirection,
} from "./ImpulseConsolidationDojiStrategy";

const LIVE_TRADING = false as const;
const BROKER_EXECUTION_ENABLED = false as const;

if (LIVE_TRADING !== false || BROKER_EXECUTION_ENABLED !== false) {
  throw new Error(
    "SAFETY VIOLATION: Strategy 01 pipeline must enforce paper-only execution."
  );
}

export const STRATEGY_01_RISK_LIMITS = {
  maxCapitalPerStockInr: 300_000,
  defaultPlannedSlRiskPct: 3,
  maxPlannedSlRiskPct: 5,
  defaultRoundTripCostPct: 0.002, // 0.20% STT/brokerage/slippage buffer
} as const;

export interface StrategyNewsItem {
  headline: string;
  publishedAtIso: string | null;
  sentiment: "BULLISH" | "NEUTRAL" | "BEARISH" | "ADVERSE_CATALYST";
  isHighImpactAdverse?: boolean;
}

export interface UnifiedAIAnalystVerdict {
  verdict: "ENTER" | "WAIT" | "REJECT";
  confidence: "HIGH" | "MODERATE" | "LOW" | "INSUFFICIENT_DATA";
  reasons: string[];
  evidenceSummary: {
    higherTimeframeTrend: string;
    candleAndBoxStructure: string;
    volumeAndMomentum: string;
    marketRegime: string;
    newsAndEventRisk: string;
    entryPrice: number;
    invalidationLevel: number;
    stopLossPrice: number;
    targetPrice: number;
    rewardRiskRatio: number;
  };
}

export interface Strategy01PositionSizing {
  entryPrice: number;
  stopLossPrice: number;
  lotSize: number;
  quantity: number;
  deployedCapitalInr: number;
  plannedRiskPct: number;
  plannedRiskInr: number;
  estimatedChargesInr: number;
}

export interface Strategy01ExecutionOutcome {
  executed: boolean;
  executionMode: "PAPER";
  liveTradingEnabled: false;
  brokerExecutionEnabled: false;
  verdict: UnifiedAIAnalystVerdict;
  sizing: Strategy01PositionSizing | null;
  paperOrder: BrokerOrderResponse | null;
  rejectionReason: string | null;
}

export type AIAnalystEvaluatorFn = (params: {
  signal: ImpulseConsolidationDojiSignal;
  higherTimeframeTrend?: "BULLISH" | "BEARISH" | "NEUTRAL" | "UNKNOWN";
  newsItems?: StrategyNewsItem[];
}) => Promise<UnifiedAIAnalystVerdict> | UnifiedAIAnalystVerdict;

export function defaultUnifiedAIAnalystEvaluator(params: {
  signal: ImpulseConsolidationDojiSignal;
  higherTimeframeTrend?: "BULLISH" | "BEARISH" | "NEUTRAL" | "UNKNOWN";
  newsItems?: StrategyNewsItem[];
}): UnifiedAIAnalystVerdict {
  const { signal, higherTimeframeTrend = "NEUTRAL", newsItems = [] } = params;
  const reasons: string[] = [];

  // 1. News & event risk check (adverse news blocks entry)
  const adverseNews = newsItems.find(
    (n) => n.isHighImpactAdverse || n.sentiment === "ADVERSE_CATALYST"
  );
  if (adverseNews) {
    return {
      verdict: "REJECT",
      confidence: "MODERATE",
      reasons: [
        `High-impact adverse news catalyst detected: "${adverseNews.headline}".`,
      ],
      evidenceSummary: {
        higherTimeframeTrend,
        candleAndBoxStructure: `${signal.consolidation.candleCount}-candle box (${signal.consolidation.boxHeightAtrMultiple}x ATR14), Doji body/range=${signal.doji.bodyToRangeRatio}`,
        volumeAndMomentum: `Impulse ${signal.impulse.peakVolumeMultiple}x peak vol, Breakout ${signal.breakout.volumeMultiple}x vol`,
        marketRegime: signal.marketContext.niftyTrend,
        newsAndEventRisk: `ADVERSE: ${adverseNews.headline}`,
        entryPrice: signal.entryPrice,
        invalidationLevel: signal.invalidationLevel,
        stopLossPrice: signal.stopLossPrice,
        targetPrice: signal.targetPrice,
        rewardRiskRatio: signal.rewardRiskRatio,
      },
    };
  }

  // 2. Higher-timeframe & NIFTY regime alignment
  const htfConflict =
    (signal.direction === "LONG" && higherTimeframeTrend === "BEARISH") ||
    (signal.direction === "SHORT" && higherTimeframeTrend === "BULLISH");

  if (htfConflict) {
    reasons.push(
      `Higher timeframe trend (${higherTimeframeTrend}) opposes ${signal.direction} breakout.`
    );
  }
  if (signal.marketContext.alignedWithNifty === false) {
    reasons.push(
      `NIFTY trend (${signal.marketContext.niftyTrend}) is counter to ${signal.direction} setup.`
    );
  }
  if (signal.rewardRiskRatio < 1.5) {
    reasons.push(`Reward/risk ratio (${signal.rewardRiskRatio}) below 1.5.`);
  }

  const verdict: UnifiedAIAnalystVerdict["verdict"] = htfConflict
    ? "WAIT"
    : signal.marketContext.alignedWithNifty === false
      ? "WAIT"
      : "ENTER";

  if (verdict === "ENTER") {
    reasons.push(...signal.rationale);
  }

  return {
    verdict,
    confidence:
      verdict === "ENTER" && signal.consolidation.meetsPreferredLength
        ? "HIGH"
        : "MODERATE",
    reasons,
    evidenceSummary: {
      higherTimeframeTrend,
      candleAndBoxStructure: `${signal.consolidation.candleCount}-candle tight box (${signal.consolidation.priorZoneContext}), Doji body/range=${signal.doji.bodyToRangeRatio}`,
      volumeAndMomentum: `Impulse ${signal.impulse.meanVolumeMultiple}x mean vol, Breakout ${signal.breakout.volumeMultiple}x vol`,
      marketRegime: `${signal.marketContext.niftyTrend} (RS=${signal.marketContext.stockRelativeStrengthPct ?? "N/A"}%)`,
      newsAndEventRisk:
        newsItems.length > 0
          ? `${newsItems.length} headline(s) reviewed; no adverse catalyst.`
          : "No adverse news headlines reported.",
      entryPrice: signal.entryPrice,
      invalidationLevel: signal.invalidationLevel,
      stopLossPrice: signal.stopLossPrice,
      targetPrice: signal.targetPrice,
      rewardRiskRatio: signal.rewardRiskRatio,
    },
  };
}

/**
 * Computes deterministic position size respecting ₹3,00,000 cap, 3% default / 5% max SL risk,
 * lot size, and round-trip charges. Never widens SL.
 */
export function calculateStrategy01PositionSize(params: {
  entryPrice: number;
  stopLossPrice: number;
  direction: StrategyDirection;
  lotSize?: number;
  plannedRiskPct?: number;
  requestedStopLoss?: number;
}): { sizing: Strategy01PositionSizing | null; error: string | null } {
  const { entryPrice, stopLossPrice, direction } = params;
  const lotSize = Math.max(1, Math.floor(params.lotSize ?? 1));
  const plannedRiskPct =
    params.plannedRiskPct ?? STRATEGY_01_RISK_LIMITS.defaultPlannedSlRiskPct;

  if (plannedRiskPct <= 0 || plannedRiskPct > STRATEGY_01_RISK_LIMITS.maxPlannedSlRiskPct) {
    return {
      sizing: null,
      error: `Planned SL risk (${plannedRiskPct}%) exceeds absolute ${STRATEGY_01_RISK_LIMITS.maxPlannedSlRiskPct}% ceiling.`,
    };
  }

  // Never widen SL beyond the pattern's structural invalidation SL
  if (params.requestedStopLoss !== undefined) {
    const widened =
      direction === "LONG"
        ? params.requestedStopLoss < stopLossPrice
        : params.requestedStopLoss > stopLossPrice;
    if (widened) {
      return {
        sizing: null,
        error: `SL widening rejected: requested SL (${params.requestedStopLoss}) is wider than structural SL (${stopLossPrice}).`,
      };
    }
  }

  const slDistance = Math.abs(entryPrice - stopLossPrice);
  if (slDistance <= 0 || entryPrice <= 0) {
    return { sizing: null, error: "Invalid entry or stop-loss price." };
  }

  const unitCharges =
    entryPrice * STRATEGY_01_RISK_LIMITS.defaultRoundTripCostPct;
  const unitRisk = slDistance + unitCharges;

  const maxCapQty =
    Math.floor(
      STRATEGY_01_RISK_LIMITS.maxCapitalPerStockInr / entryPrice / lotSize
    ) * lotSize;
  const riskBudgetInr =
    STRATEGY_01_RISK_LIMITS.maxCapitalPerStockInr * (plannedRiskPct / 100);
  const maxRiskQty = Math.floor(riskBudgetInr / unitRisk / lotSize) * lotSize;
  const quantity = Math.min(maxCapQty, maxRiskQty);

  if (quantity < lotSize) {
    return {
      sizing: null,
      error: "Computed quantity is 0 lots/shares under capital & SL risk limits.",
    };
  }

  const deployedCapitalInr = Math.round(quantity * entryPrice * 100) / 100;
  const estimatedChargesInr = Math.round(quantity * unitCharges * 100) / 100;
  const plannedRiskInr = Math.round(quantity * unitRisk * 100) / 100;
  const actualRiskPct =
    Math.round((plannedRiskInr / deployedCapitalInr) * 10000) / 100;

  if (actualRiskPct > STRATEGY_01_RISK_LIMITS.maxPlannedSlRiskPct) {
    return {
      sizing: null,
      error: `Actual planned SL risk (${actualRiskPct}%) exceeds ${STRATEGY_01_RISK_LIMITS.maxPlannedSlRiskPct}% ceiling on deployed capital.`,
    };
  }

  return {
    sizing: {
      entryPrice,
      stopLossPrice,
      lotSize,
      quantity,
      deployedCapitalInr,
      plannedRiskPct: actualRiskPct,
      plannedRiskInr,
      estimatedChargesInr,
    },
    error: null,
  };
}

/**
 * Additive Swing Strategy 01 Pipeline:
 * Scan -> Duplicate Filter -> Unified AI Analyst -> Risk Gate -> PaperBrokerAdapter.
 */
export class SwingStrategy01Pipeline {
  private readonly processedSignalKeys = new Set<string>();
  private readonly activeSymbols = new Set<string>();
  private readonly lastSlHitBySymbol = new Map<
    string,
    { direction: StrategyDirection; closedAtMs: number; signalKey: string }
  >();
  private readonly riskController: DailyRiskController;
  private readonly broker: PaperBrokerAdapter;
  private readonly aiEvaluator: AIAnalystEvaluatorFn;

  public constructor(deps?: {
    riskController?: DailyRiskController;
    broker?: PaperBrokerAdapter;
    aiEvaluator?: AIAnalystEvaluatorFn;
  }) {
    this.riskController = deps?.riskController ?? dailyRiskController;
    this.broker = deps?.broker ?? paperBrokerAdapter;
    this.aiEvaluator = deps?.aiEvaluator ?? defaultUnifiedAIAnalystEvaluator;
  }

  public recordStopLossExit(params: {
    symbol: string;
    direction: StrategyDirection;
    signalKey: string;
    netPnlInr: number;
    closedAtMs?: number;
  }): void {
    const clean = params.symbol.trim().toUpperCase();
    this.activeSymbols.delete(clean);
    this.lastSlHitBySymbol.set(clean, {
      direction: params.direction,
      closedAtMs: params.closedAtMs ?? Date.now(),
      signalKey: params.signalKey,
    });
    this.riskController.recordTradeClosed(params.netPnlInr);
  }

  public scanSwingCandidate(params: {
    symbol: string;
    candles: StrategyCandle[];
    niftyCandles?: StrategyCandle[];
    nowMs?: number;
  }) {
    const detection = detectImpulseConsolidationDojiSetup(params);
    if (detection.status !== "SIGNAL" || !detection.signal) {
      return detection;
    }
    if (this.processedSignalKeys.has(detection.signal.signalKey)) {
      return {
        status: "NO_SIGNAL" as const,
        symbol: detection.symbol,
        signal: null,
        rejectionReasons: [
          `Duplicate signal suppressed (${detection.signal.signalKey}).`,
        ],
      };
    }
    return detection;
  }

  public async evaluateAndExecutePaper(params: {
    signal: ImpulseConsolidationDojiSignal;
    higherTimeframeTrend?: "BULLISH" | "BEARISH" | "NEUTRAL" | "UNKNOWN";
    newsItems?: StrategyNewsItem[];
    plannedRiskPct?: number;
    requestedStopLoss?: number;
    lotSize?: number;
  }): Promise<Strategy01ExecutionOutcome> {
    const { signal } = params;

    // 1. Duplicate signal / active symbol guard
    if (
      this.processedSignalKeys.has(signal.signalKey) ||
      this.activeSymbols.has(signal.symbol)
    ) {
      return {
        executed: false,
        executionMode: "PAPER",
        liveTradingEnabled: false,
        brokerExecutionEnabled: false,
        verdict: {
          verdict: "REJECT",
          confidence: "HIGH",
          reasons: [`Duplicate signal or active trade exists for ${signal.symbol}.`],
          evidenceSummary: {
            higherTimeframeTrend: params.higherTimeframeTrend ?? "UNKNOWN",
            candleAndBoxStructure: "Duplicate guard triggered",
            volumeAndMomentum: "N/A",
            marketRegime: signal.marketContext.niftyTrend,
            newsAndEventRisk: "N/A",
            entryPrice: signal.entryPrice,
            invalidationLevel: signal.invalidationLevel,
            stopLossPrice: signal.stopLossPrice,
            targetPrice: signal.targetPrice,
            rewardRiskRatio: signal.rewardRiskRatio,
          },
        },
        sizing: null,
        paperOrder: null,
        rejectionReason: `Duplicate signal or active position for ${signal.symbol}.`,
      };
    }

    // 2. No blind automatic reverse immediately after SL hit without a fresh distinct setup
    const prevSl = this.lastSlHitBySymbol.get(signal.symbol);
    if (
      prevSl &&
      prevSl.direction !== signal.direction &&
      prevSl.signalKey === signal.signalKey
    ) {
      return {
        executed: false,
        executionMode: "PAPER",
        liveTradingEnabled: false,
        brokerExecutionEnabled: false,
        verdict: {
          verdict: "REJECT",
          confidence: "HIGH",
          reasons: ["Blind reverse after SL hit is prohibited; requires a fresh setup."],
          evidenceSummary: {
            higherTimeframeTrend: params.higherTimeframeTrend ?? "UNKNOWN",
            candleAndBoxStructure: "Post-SL reverse blocked",
            volumeAndMomentum: "N/A",
            marketRegime: signal.marketContext.niftyTrend,
            newsAndEventRisk: "N/A",
            entryPrice: signal.entryPrice,
            invalidationLevel: signal.invalidationLevel,
            stopLossPrice: signal.stopLossPrice,
            targetPrice: signal.targetPrice,
            rewardRiskRatio: signal.rewardRiskRatio,
          },
        },
        sizing: null,
        paperOrder: null,
        rejectionReason: "Blind reverse after SL hit is prohibited.",
      };
    }

    // 3. Unified AI Analyst evaluation
    const verdict = await this.aiEvaluator({
      signal,
      higherTimeframeTrend: params.higherTimeframeTrend,
      newsItems: params.newsItems,
    });
    if (verdict.verdict !== "ENTER") {
      return {
        executed: false,
        executionMode: "PAPER",
        liveTradingEnabled: false,
        brokerExecutionEnabled: false,
        verdict,
        sizing: null,
        paperOrder: null,
        rejectionReason: `AI Analyst verdict: ${verdict.verdict} (${verdict.reasons.join("; ")})`,
      };
    }

    // 4. DailyRiskController gate
    const riskGate = this.riskController.canTrade();
    if (!riskGate.allowed) {
      return {
        executed: false,
        executionMode: "PAPER",
        liveTradingEnabled: false,
        brokerExecutionEnabled: false,
        verdict,
        sizing: null,
        paperOrder: null,
        rejectionReason: riskGate.reason ?? "DailyRiskController blocked new trade.",
      };
    }

    // 5. Deterministic position sizing & SL-widening guard
    const { sizing, error: sizingErr } = calculateStrategy01PositionSize({
      entryPrice: signal.entryPrice,
      stopLossPrice: signal.stopLossPrice,
      direction: signal.direction,
      lotSize: params.lotSize,
      plannedRiskPct: params.plannedRiskPct,
      requestedStopLoss: params.requestedStopLoss,
    });
    if (!sizing || sizingErr) {
      return {
        executed: false,
        executionMode: "PAPER",
        liveTradingEnabled: false,
        brokerExecutionEnabled: false,
        verdict,
        sizing: null,
        paperOrder: null,
        rejectionReason: sizingErr ?? "Position sizing failed.",
      };
    }

    // 6. Paper-only order submission via PaperBrokerAdapter
    const paperOrder = await this.broker.placeOrder({
      clientOrderId: signal.signalKey,
      symbol: signal.symbol,
      exchange: "NSE",
      instrument: "EQUITY",
      expiry: "CNC",
      strike: 0,
      optionType: "CE",
      side: signal.direction === "LONG" ? "BUY" : "SELL",
      quantity: sizing.quantity,
      orderType: "MARKET",
      price: signal.entryPrice,
      product: "CNC",
    });

    this.processedSignalKeys.add(signal.signalKey);
    this.activeSymbols.add(signal.symbol);

    return {
      executed: true,
      executionMode: "PAPER",
      liveTradingEnabled: false,
      brokerExecutionEnabled: false,
      verdict,
      sizing,
      paperOrder,
      rejectionReason: null,
    };
  }
}

