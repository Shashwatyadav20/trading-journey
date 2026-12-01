import type { MarketCapCategory } from "../../../ai/discovery/MarketUniverseService";
import {
  DEFAULT_IMPULSE_CONSOLIDATION_DOJI_CONFIG,
  detectImpulseConsolidationDojiSetup,
  type ImpulseConsolidationDojiConfig,
  type ImpulseConsolidationDojiSignal,
  type StrategyCandle,
  type StrategyDirection,
} from "./ImpulseConsolidationDojiStrategy";
import {
  calculateStrategy01PositionSize,
  defaultUnifiedAIAnalystEvaluator,
  type StrategyNewsItem,
  type UnifiedAIAnalystVerdict,
} from "./SwingStrategy01Pipeline";

const LIVE_TRADING = false as const;
const BROKER_EXECUTION_ENABLED = false as const;

if (LIVE_TRADING !== false || BROKER_EXECUTION_ENABLED !== false) {
  throw new Error("SAFETY VIOLATION: Backtester must never enable live trading.");
}

export interface HistoricalStockDataset {
  symbol: string;
  marketCapCategory: MarketCapCategory;
  candles: StrategyCandle[];
}

export interface BacktestTradeRecord {
  symbol: string;
  marketCapCategory: MarketCapCategory;
  direction: StrategyDirection;
  niftyRegime: "BULLISH" | "BEARISH" | "NEUTRAL" | "UNKNOWN";
  signalDateIso: string;
  entryDateIso: string;
  exitDateIso: string;
  entryPrice: number;
  exitPrice: number;
  stopLossPrice: number;
  targetPrice: number;
  quantity: number;
  deployedCapitalInr: number;
  grossPnlInr: number;
  chargesAndSlippageInr: number;
  netPnlInr: number;
  holdingDays: number;
  exitReason: "TARGET_HIT" | "STOP_LOSS_HIT" | "TSL_HIT" | "GAP_STOP_OUT" | "END_OF_DATA";
  partialFillApplied: boolean;
}

export interface BacktestMetricsSummary {
  totalTrades: number;
  winningTrades: number;
  losingTrades: number;
  winRatePct: number;
  avgProfitInr: number;
  avgLossInr: number;
  profitFactor: number | null;
  expectancyPerTradeInr: number;
  totalNetPnlInr: number;
  maxDrawdownInr: number;
  maxDrawdownPct: number;
  maxConsecutiveLosses: number;
  avgHoldingDays: number;
}

export interface BacktestRunResult {
  periodStartIso: string;
  periodEndIso: string;
  stocksTested: number;
  totalBarsEvaluated: number;
  signalsDetected: number;
  tradesExecuted: number;
  skippedDueToLiquidityOrSize: number;
  overall: BacktestMetricsSummary;
  longVsShort: {
    long: BacktestMetricsSummary;
    short: BacktestMetricsSummary;
  };
  byMarketCap: Record<"LARGE_CAP" | "MID_CAP" | "SMALL_CAP" | "UNCLASSIFIED", BacktestMetricsSummary>;
  byRegime: Record<"BULLISH" | "BEARISH" | "NEUTRAL" | "UNKNOWN", BacktestMetricsSummary>;
  inSample: BacktestMetricsSummary;
  outOfSample: BacktestMetricsSummary;
  walkForwardWindows: Array<{
    windowLabel: string;
    startIso: string;
    endIso: string;
    metrics: BacktestMetricsSummary;
  }>;
  trades: BacktestTradeRecord[];
}

export function computeMetricsSummary(
  trades: BacktestTradeRecord[],
  referenceCapitalInr = 300_000
): BacktestMetricsSummary {
  if (trades.length === 0) {
    return {
      totalTrades: 0,
      winningTrades: 0,
      losingTrades: 0,
      winRatePct: 0,
      avgProfitInr: 0,
      avgLossInr: 0,
      profitFactor: null,
      expectancyPerTradeInr: 0,
      totalNetPnlInr: 0,
      maxDrawdownInr: 0,
      maxDrawdownPct: 0,
      maxConsecutiveLosses: 0,
      avgHoldingDays: 0,
    };
  }

  const ordered = [...trades].sort((a, b) =>
    a.exitDateIso.localeCompare(b.exitDateIso)
  );
  const wins = ordered.filter((t) => t.netPnlInr > 0);
  const losses = ordered.filter((t) => t.netPnlInr <= 0);
  const grossWin = wins.reduce((s, t) => s + t.netPnlInr, 0);
  const grossLossAbs = Math.abs(losses.reduce((s, t) => s + t.netPnlInr, 0));
  const totalNetPnlInr = Math.round((grossWin - grossLossAbs) * 100) / 100;

  let equity = referenceCapitalInr;
  let peak = referenceCapitalInr;
  let maxDdInr = 0;
  let maxDdPct = 0;
  let curConsecLosses = 0;
  let maxConsecLosses = 0;

  for (const t of ordered) {
    equity += t.netPnlInr;
    if (equity > peak) peak = equity;
    const dd = peak - equity;
    if (dd > maxDdInr) {
      maxDdInr = dd;
      maxDdPct = peak > 0 ? (dd / peak) * 100 : 0;
    }
    if (t.netPnlInr <= 0) {
      curConsecLosses += 1;
      if (curConsecLosses > maxConsecLosses) maxConsecLosses = curConsecLosses;
    } else {
      curConsecLosses = 0;
    }
  }

  return {
    totalTrades: ordered.length,
    winningTrades: wins.length,
    losingTrades: losses.length,
    winRatePct: Math.round((wins.length / ordered.length) * 10000) / 100,
    avgProfitInr:
      wins.length > 0 ? Math.round((grossWin / wins.length) * 100) / 100 : 0,
    avgLossInr:
      losses.length > 0
        ? Math.round((grossLossAbs / losses.length) * 100) / 100
        : 0,
    profitFactor:
      grossLossAbs > 0
        ? Math.round((grossWin / grossLossAbs) * 100) / 100
        : wins.length > 0
          ? 999
          : null,
    expectancyPerTradeInr:
      Math.round((totalNetPnlInr / ordered.length) * 100) / 100,
    totalNetPnlInr,
    maxDrawdownInr: Math.round(maxDdInr * 100) / 100,
    maxDrawdownPct: Math.round(maxDdPct * 100) / 100,
    maxConsecutiveLosses: maxConsecLosses,
    avgHoldingDays:
      Math.round(
        (ordered.reduce((s, t) => s + t.holdingDays, 0) / ordered.length) * 100
      ) / 100,
  };
}

/**
 * Zero-look-ahead historical backtester for Swing Strategy 01.
 * Enters on next-bar open after confirmed breakout close; models STT/brokerage/slippage,
 * gap-through-SL, conservative intra-bar SL-before-target ordering, and dynamic TSL.
 */
export function runStrategy01HistoricalBacktest(params: {
  datasets: HistoricalStockDataset[];
  niftyCandles?: StrategyCandle[];
  configOverride?: Partial<ImpulseConsolidationDojiConfig>;
  plannedRiskPct?: number;
  slippageBps?: number; // default 8 bps per side
  roundTripChargesPct?: number; // default 0.22% (STT + exchange + stamp + GST)
}): BacktestRunResult {
  const slippageRate = (params.slippageBps ?? 8) / 10_000;
  const chargesRate = params.roundTripChargesPct ?? 0.0022;
  const config: ImpulseConsolidationDojiConfig = {
    ...DEFAULT_IMPULSE_CONSOLIDATION_DOJI_CONFIG,
    ...params.configOverride,
    // In historical simulation, candle age is evaluated relative to the simulated bar timestamp
    staleDataMaxAgeMs: Number.MAX_SAFE_INTEGER,
  };

  const allTrades: BacktestTradeRecord[] = [];
  let totalBarsEvaluated = 0;
  let signalsDetected = 0;
  let skippedDueToLiquidityOrSize = 0;
  let earliestIso = "";
  let latestIso = "";

  const niftyByTime = new Map<number, number>();
  if (params.niftyCandles) {
    params.niftyCandles.forEach((c, idx) => niftyByTime.set(c.time, idx));
  }

  for (const ds of params.datasets) {
    const candles = ds.candles;
    if (candles.length < config.minCandlesRequired + 2) continue;

    const firstIso = new Date(
      candles[0].time < 1e12 ? candles[0].time * 1000 : candles[0].time
    ).toISOString();
    const lastIso = new Date(
      candles[candles.length - 1].time < 1e12
        ? candles[candles.length - 1].time * 1000
        : candles[candles.length - 1].time
    ).toISOString();
    if (!earliestIso || firstIso < earliestIso) earliestIso = firstIso;
    if (!latestIso || lastIso > latestIso) latestIso = lastIso;

    let activeUntilBar = -1;
    for (let t = config.minCandlesRequired - 1; t < candles.length - 1; t++) {
      totalBarsEvaluated += 1;
      if (t <= activeUntilBar) continue;

      const slice = candles.slice(0, t + 1);
      const nIdx = niftyByTime.get(candles[t].time);
      const niftySlice =
        params.niftyCandles && nIdx !== undefined
          ? params.niftyCandles.slice(0, nIdx + 1)
          : undefined;

      const det = detectImpulseConsolidationDojiSetup({
        symbol: ds.symbol,
        candles: slice,
        niftyCandles: niftySlice,
        nowMs:
          (candles[t].time < 1e12 ? candles[t].time * 1000 : candles[t].time) +
          60_000,
        config,
      });

      if (det.status !== "SIGNAL" || !det.signal) continue;
      signalsDetected += 1;
      const sig = det.signal;

      // Entry at next bar open (t + 1) with slippage — zero look-ahead
      const nextBar = candles[t + 1];
      const rawEntry = nextBar.open;
      const entryPrice =
        sig.direction === "LONG"
          ? rawEntry * (1 + slippageRate)
          : rawEntry * (1 - slippageRate);

      // Reject if next bar already gapped past SL or target
      const gappedPastSl =
        sig.direction === "LONG"
          ? entryPrice <= sig.stopLossPrice
          : entryPrice >= sig.stopLossPrice;
      if (gappedPastSl) {
        skippedDueToLiquidityOrSize += 1;
        continue;
      }

      const { sizing } = calculateStrategy01PositionSize({
        entryPrice,
        stopLossPrice: sig.stopLossPrice,
        direction: sig.direction,
        plannedRiskPct: params.plannedRiskPct,
      });
      if (!sizing) {
        skippedDueToLiquidityOrSize += 1;
        continue;
      }

      // Liquidity constraint: cap fill at <= 5% of entry bar volume
      const maxFillableShares = Math.max(0, Math.floor(nextBar.volume * 0.05));
      const partialFillApplied = sizing.quantity > maxFillableShares;
      const filledQty = Math.min(sizing.quantity, maxFillableShares);
      if (filledQty <= 0) {
        skippedDueToLiquidityOrSize += 1;
        continue;
      }

      // Walk forward from t + 1 until SL, TSL, Target, or end of data
      let currentSl = sig.stopLossPrice;
      const initialRiskDist = Math.abs(entryPrice - sig.stopLossPrice);
      let tslActivated = false;
      let exitBarIdx = candles.length - 1;
      let exitPrice = candles[exitBarIdx].close;
      let exitReason: BacktestTradeRecord["exitReason"] = "END_OF_DATA";

      for (let k = t + 1; k < candles.length; k++) {
        const bar = candles[k];

        // 1. Check gap-through-SL at bar open (skip on entry bar k === t + 1 since entry is at open)
        if (k > t + 1) {
          const openGapHit =
            sig.direction === "LONG"
              ? bar.open <= currentSl
              : bar.open >= currentSl;
          if (openGapHit) {
            exitBarIdx = k;
            exitPrice =
              sig.direction === "LONG"
                ? bar.open * (1 - slippageRate)
                : bar.open * (1 + slippageRate);
            exitReason = tslActivated ? "TSL_HIT" : "GAP_STOP_OUT";
            break;
          }
        }

        // 2. Conservative intra-bar check: SL checked before Target
        const slHit =
          sig.direction === "LONG" ? bar.low <= currentSl : bar.high >= currentSl;
        if (slHit) {
          exitBarIdx = k;
          exitPrice =
            sig.direction === "LONG"
              ? currentSl * (1 - slippageRate)
              : currentSl * (1 + slippageRate);
          exitReason = tslActivated ? "TSL_HIT" : "STOP_LOSS_HIT";
          break;
        }

        const targetHit =
          sig.direction === "LONG"
            ? bar.high >= sig.targetPrice
            : bar.low <= sig.targetPrice;
        if (targetHit) {
          exitBarIdx = k;
          exitPrice =
            sig.direction === "LONG"
              ? sig.targetPrice * (1 - slippageRate)
              : sig.targetPrice * (1 + slippageRate);
          exitReason = "TARGET_HIT";
          break;
        }

        // 3. End-of-bar dynamic TSL update for k + 1 onwards
        const favExcursion =
          sig.direction === "LONG"
            ? bar.high - entryPrice
            : entryPrice - bar.low;
        if (favExcursion >= initialRiskDist * 1.0 && !tslActivated) {
          tslActivated = true;
          currentSl = entryPrice; // Breakeven lock at +1R
        }
        if (favExcursion >= initialRiskDist * 1.5) {
          const lockedSl =
            sig.direction === "LONG"
              ? entryPrice + initialRiskDist * 0.5
              : entryPrice - initialRiskDist * 0.5;
          currentSl =
            sig.direction === "LONG"
              ? Math.max(currentSl, lockedSl)
              : Math.min(currentSl, lockedSl);
        }
      }

      activeUntilBar = exitBarIdx;
      const deployed = Math.round(filledQty * entryPrice * 100) / 100;
      const grossPnl =
        sig.direction === "LONG"
          ? (exitPrice - entryPrice) * filledQty
          : (entryPrice - exitPrice) * filledQty;
      const turnover = (entryPrice + exitPrice) * filledQty;
      const charges = Math.round(turnover * (chargesRate / 2) * 100) / 100;
      const netPnl = Math.round((grossPnl - charges) * 100) / 100;

      const entryIso = new Date(
        nextBar.time < 1e12 ? nextBar.time * 1000 : nextBar.time
      ).toISOString();
      const exitIso = new Date(
        candles[exitBarIdx].time < 1e12
          ? candles[exitBarIdx].time * 1000
          : candles[exitBarIdx].time
      ).toISOString();

      allTrades.push({
        symbol: ds.symbol,
        marketCapCategory: ds.marketCapCategory,
        direction: sig.direction,
        niftyRegime: sig.marketContext.niftyTrend,
        signalDateIso: sig.breakoutDateIso,
        entryDateIso: entryIso,
        exitDateIso: exitIso,
        entryPrice: Math.round(entryPrice * 100) / 100,
        exitPrice: Math.round(exitPrice * 100) / 100,
        stopLossPrice: sig.stopLossPrice,
        targetPrice: sig.targetPrice,
        quantity: filledQty,
        deployedCapitalInr: deployed,
        grossPnlInr: Math.round(grossPnl * 100) / 100,
        chargesAndSlippageInr: charges,
        netPnlInr: netPnl,
        holdingDays: Math.max(1, exitBarIdx - (t + 1) + 1),
        exitReason,
        partialFillApplied,
      });
    }
  }

  const ordered = [...allTrades].sort((a, b) =>
    a.entryDateIso.localeCompare(b.entryDateIso)
  );
  const splitIdx = Math.floor(ordered.length * 0.6);
  const inSampleTrades = ordered.slice(0, splitIdx);
  const outOfSampleTrades = ordered.slice(splitIdx);

  // 3-window Walk-Forward splits
  const walkForwardWindows: BacktestRunResult["walkForwardWindows"] = [];
  if (ordered.length >= 3) {
    const chunk = Math.ceil(ordered.length / 3);
    for (let w = 0; w < 3; w++) {
      const slice = ordered.slice(w * chunk, (w + 1) * chunk);
      if (slice.length === 0) continue;
      walkForwardWindows.push({
        windowLabel: `WF_Window_${w + 1}`,
        startIso: slice[0].entryDateIso.slice(0, 10),
        endIso: slice[slice.length - 1].exitDateIso.slice(0, 10),
        metrics: computeMetricsSummary(slice),
      });
    }
  }

  return {
    periodStartIso: earliestIso.slice(0, 10),
    periodEndIso: latestIso.slice(0, 10),
    stocksTested: params.datasets.length,
    totalBarsEvaluated,
    signalsDetected,
    tradesExecuted: allTrades.length,
    skippedDueToLiquidityOrSize,
    overall: computeMetricsSummary(ordered),
    longVsShort: {
      long: computeMetricsSummary(ordered.filter((t) => t.direction === "LONG")),
      short: computeMetricsSummary(ordered.filter((t) => t.direction === "SHORT")),
    },
    byMarketCap: {
      LARGE_CAP: computeMetricsSummary(
        ordered.filter((t) => t.marketCapCategory === "LARGE_CAP")
      ),
      MID_CAP: computeMetricsSummary(
        ordered.filter((t) => t.marketCapCategory === "MID_CAP")
      ),
      SMALL_CAP: computeMetricsSummary(
        ordered.filter((t) => t.marketCapCategory === "SMALL_CAP")
      ),
      UNCLASSIFIED: computeMetricsSummary(
        ordered.filter((t) => t.marketCapCategory === "UNCLASSIFIED")
      ),
    },
    byRegime: {
      BULLISH: computeMetricsSummary(
        ordered.filter((t) => t.niftyRegime === "BULLISH")
      ),
      BEARISH: computeMetricsSummary(
        ordered.filter((t) => t.niftyRegime === "BEARISH")
      ),
      NEUTRAL: computeMetricsSummary(
        ordered.filter((t) => t.niftyRegime === "NEUTRAL")
      ),
      UNKNOWN: computeMetricsSummary(
        ordered.filter((t) => t.niftyRegime === "UNKNOWN")
      ),
    },
    inSample: computeMetricsSummary(inSampleTrades),
    outOfSample: computeMetricsSummary(outOfSampleTrades),
    walkForwardWindows,
    trades: ordered,
  };
}

export interface PaperJournalEntry {
  recordedAtIso: string;
  symbol: string;
  signalKey: string;
  direction: StrategyDirection;
  aiVerdict: UnifiedAIAnalystVerdict;
  status: "FILLED_PAPER" | "REJECTED_BY_AI" | "WAITING" | "MISSED_OR_RISK_BLOCKED";
  entryPrice: number;
  stopLossPrice: number;
  trailingStopPrice: number;
  targetPrice: number;
  quantity: number;
  reason: string;
}

/**
 * Paper-trading validation recorder for Strategy 01:
 * captures every qualifying signal, AI ENTER/WAIT/REJECT verdict, simulated fills,
 * TSL updates, and missed/rejected setups without live broker orders.
 */
export class Strategy01PaperJournal {
  private readonly entries: PaperJournalEntry[] = [];

  public recordSignalEvaluation(params: {
    signal: ImpulseConsolidationDojiSignal;
    higherTimeframeTrend?: "BULLISH" | "BEARISH" | "NEUTRAL" | "UNKNOWN";
    newsItems?: StrategyNewsItem[];
    riskAllowed?: boolean;
    riskRejectionReason?: string | null;
  }): PaperJournalEntry {
    const aiVerdict = defaultUnifiedAIAnalystEvaluator({
      signal: params.signal,
      higherTimeframeTrend: params.higherTimeframeTrend,
      newsItems: params.newsItems,
    });
    const { sizing, error } = calculateStrategy01PositionSize({
      entryPrice: params.signal.entryPrice,
      stopLossPrice: params.signal.stopLossPrice,
      direction: params.signal.direction,
    });

    let status: PaperJournalEntry["status"] = "FILLED_PAPER";
    let reason = "Simulated paper fill recorded.";
    if (aiVerdict.verdict === "REJECT") {
      status = "REJECTED_BY_AI";
      reason = aiVerdict.reasons.join("; ");
    } else if (aiVerdict.verdict === "WAIT") {
      status = "WAITING";
      reason = aiVerdict.reasons.join("; ");
    } else if (params.riskAllowed === false || !sizing || error) {
      status = "MISSED_OR_RISK_BLOCKED";
      reason = params.riskRejectionReason ?? error ?? "Risk limit blocked.";
    }

    const entry: PaperJournalEntry = {
      recordedAtIso: new Date().toISOString(),
      symbol: params.signal.symbol,
      signalKey: params.signal.signalKey,
      direction: params.signal.direction,
      aiVerdict,
      status,
      entryPrice: params.signal.entryPrice,
      stopLossPrice: params.signal.stopLossPrice,
      trailingStopPrice: params.signal.stopLossPrice,
      targetPrice: params.signal.targetPrice,
      quantity: status === "FILLED_PAPER" && sizing ? sizing.quantity : 0,
      reason,
    };
    this.entries.push(entry);
    return entry;
  }

  public getEntries(): PaperJournalEntry[] {
    return [...this.entries];
  }
}

