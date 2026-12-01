import {
  detectImpulseConsolidationDojiSetup,
  type ImpulseConsolidationDojiConfig,
  type StrategyCandle,
} from "../../strategies/ImpulseConsolidationDojiStrategy";
import { calculateExperimentalS01MonetarySizing } from "../../../experimentalPaper/ExperimentalS01Runner";
import { calculateEquityRoundTripCharges } from "../../../experimentalPaper/ExperimentalPaperTradeManager";
import { STRATEGY01_RESEARCH_BASELINE_8 } from "./strategy01ResearchConfig";

export type ResearchCapCategory = "LARGE_CAP" | "MID_CAP" | "SMALL_CAP" | "UNKNOWN";
export type ResearchMarketRegime = "BULLISH" | "BEARISH" | "SIDEWAYS";

export interface ResearchStockDataset {
  symbol: string;
  companyName?: string | null;
  sector?: string | null;
  capCategory: ResearchCapCategory;
  candles: StrategyCandle[];
}

export interface ResearchTradeRecord {
  symbol: string;
  capCategory: ResearchCapCategory;
  regime: ResearchMarketRegime;
  year: string;
  direction: "LONG" | "SHORT";
  signalDate: string;
  entryDate: string;
  entryTimeMs: number;
  entryPrice: number;
  quantity: number;
  stopLoss: number;
  target: number;
  exitDate: string;
  exitPrice: number;
  exitReason: "TARGET_HIT" | "SL_HIT" | "TSL_HIT" | "GAP_THROUGH_SL" | "GAP_THROUGH_TSL" | "END_OF_DATA";
  holdingDays: number;
  deployedCapitalInr: number;
  grossPnlInr: number;
  chargesInr: number;
  netPnlInr: number;
}

export interface ResearchMetricsSummary {
  executedTrades: number;
  wins: number;
  losses: number;
  winRatePct: number;
  profitFactor: number | null;
  grossPnlInr: number;
  totalChargesInr: number;
  netPnlInr: number;
  maxDrawdownInr: number;
  avgWinningTradeInr: number;
  avgLosingTradeInr: number;
  expectancyPerTradeInr: number;
  maxConsecutiveLosses: number;
  avgHoldingDays: number;
  avgDeployedCapitalInr: number;
  totalExposureInr: number;
  capitalUtilizationPct: number;
  returnOnDeployedCapitalPct: number;
}

export interface ResearchBacktestResult {
  variantName: string;
  minConsolidationCandles: number;
  totalSymbolsProcessed: number;
  validSymbols: number;
  totalCompletedCandles: number;
  totalValidSetups: number;
  executedTrades: number;
  rejectedSetups: number;
  overall: ResearchMetricsSummary;
  inSample: ResearchMetricsSummary;
  outOfSample: ResearchMetricsSummary;
  walkForward: Array<{
    window: number;
    startDate: string | null;
    endDate: string | null;
    metrics: ResearchMetricsSummary;
  }>;
  byCapCategory: Record<ResearchCapCategory, ResearchMetricsSummary>;
  byRegime: Record<ResearchMarketRegime, ResearchMetricsSummary>;
  byYear: Record<string, ResearchMetricsSummary>;
  trades: ResearchTradeRecord[];
}

const DAY_MS = 24 * 60 * 60 * 1000;
const CAPITAL_POOL_PER_TRADE_INR = 300_000;

export function buildNiftyRegimeMap(
  niftyCandles: StrategyCandle[]
): Map<string, ResearchMarketRegime> {
  const map = new Map<string, ResearchMarketRegime>();
  for (let i = 50; i < niftyCandles.length; i++) {
    const close = niftyCandles[i].close;
    const sma20 =
      niftyCandles.slice(i - 19, i + 1).reduce((s, c) => s + c.close, 0) / 20;
    const sma50 =
      niftyCandles.slice(i - 49, i + 1).reduce((s, c) => s + c.close, 0) / 50;
    const dateKey = new Date(niftyCandles[i].time).toISOString().slice(0, 10);
    let regime: ResearchMarketRegime = "SIDEWAYS";
    if (close > sma50 && sma20 > sma50 * 1.002) regime = "BULLISH";
    else if (close < sma50 && sma20 < sma50 * 0.998) regime = "BEARISH";
    map.set(dateKey, regime);
  }
  return map;
}

export function summarizeResearchTrades(
  trades: ResearchTradeRecord[]
): ResearchMetricsSummary {
  const ordered = [...trades].sort((a, b) => a.entryTimeMs - b.entryTimeMs);
  if (ordered.length === 0) {
    return {
      executedTrades: 0,
      wins: 0,
      losses: 0,
      winRatePct: 0,
      profitFactor: null,
      grossPnlInr: 0,
      totalChargesInr: 0,
      netPnlInr: 0,
      maxDrawdownInr: 0,
      avgWinningTradeInr: 0,
      avgLosingTradeInr: 0,
      expectancyPerTradeInr: 0,
      maxConsecutiveLosses: 0,
      avgHoldingDays: 0,
      avgDeployedCapitalInr: 0,
      totalExposureInr: 0,
      capitalUtilizationPct: 0,
      returnOnDeployedCapitalPct: 0,
    };
  }

  const wins = ordered.filter((t) => t.netPnlInr > 0);
  const losses = ordered.filter((t) => t.netPnlInr <= 0);
  const grossWin = wins.reduce((s, t) => s + t.netPnlInr, 0);
  const grossLossAbs = Math.abs(losses.reduce((s, t) => s + t.netPnlInr, 0));
  const grossPnlInr = ordered.reduce((s, t) => s + t.grossPnlInr, 0);
  const totalChargesInr = ordered.reduce((s, t) => s + t.chargesInr, 0);
  const netPnlInr = ordered.reduce((s, t) => s + t.netPnlInr, 0);
  const totalExposureInr = ordered.reduce((s, t) => s + t.deployedCapitalInr, 0);
  const avgDeployedCapitalInr = totalExposureInr / ordered.length;
  const avgHoldingDays =
    ordered.reduce((s, t) => s + t.holdingDays, 0) / ordered.length;

  let eq = 0;
  let peak = 0;
  let maxDrawdownInr = 0;
  let consec = 0;
  let maxConsecutiveLosses = 0;
  for (const t of ordered) {
    eq += t.netPnlInr;
    if (eq > peak) peak = eq;
    if (peak - eq > maxDrawdownInr) maxDrawdownInr = peak - eq;
    if (t.netPnlInr <= 0) {
      consec += 1;
      if (consec > maxConsecutiveLosses) maxConsecutiveLosses = consec;
    } else {
      consec = 0;
    }
  }

  return {
    executedTrades: ordered.length,
    wins: wins.length,
    losses: losses.length,
    winRatePct: Math.round((wins.length / ordered.length) * 10000) / 100,
    profitFactor:
      grossLossAbs > 0
        ? Math.round((grossWin / grossLossAbs) * 100) / 100
        : wins.length > 0
          ? 999
          : null,
    grossPnlInr: Math.round(grossPnlInr * 100) / 100,
    totalChargesInr: Math.round(totalChargesInr * 100) / 100,
    netPnlInr: Math.round(netPnlInr * 100) / 100,
    maxDrawdownInr: Math.round(maxDrawdownInr * 100) / 100,
    avgWinningTradeInr:
      wins.length > 0 ? Math.round((grossWin / wins.length) * 100) / 100 : 0,
    avgLosingTradeInr:
      losses.length > 0
        ? Math.round((grossLossAbs / losses.length) * 100) / 100
        : 0,
    expectancyPerTradeInr:
      Math.round((netPnlInr / ordered.length) * 100) / 100,
    maxConsecutiveLosses,
    avgHoldingDays: Math.round(avgHoldingDays * 100) / 100,
    avgDeployedCapitalInr: Math.round(avgDeployedCapitalInr * 100) / 100,
    totalExposureInr: Math.round(totalExposureInr * 100) / 100,
    capitalUtilizationPct:
      Math.round((avgDeployedCapitalInr / CAPITAL_POOL_PER_TRADE_INR) * 10000) / 100,
    returnOnDeployedCapitalPct:
      totalExposureInr > 0
        ? Math.round((netPnlInr / totalExposureInr) * 10000) / 100
        : 0,
  };
}

export function runStrategy01ResearchBacktest(params: {
  variantName: string;
  datasets: ResearchStockDataset[];
  niftyCandles?: StrategyCandle[];
  config?: ImpulseConsolidationDojiConfig;
  slippageBps?: number;
  chargesMultiplier?: number;
}): ResearchBacktestResult {
  const baseCfg = params.config ?? STRATEGY01_RESEARCH_BASELINE_8;
  const config: ImpulseConsolidationDojiConfig = {
    ...baseCfg,
    staleDataMaxAgeMs: Number.MAX_SAFE_INTEGER,
  };
  const slippageBps = params.slippageBps ?? 8;
  const slippageRate = slippageBps / 10_000;
  const chargesMult = params.chargesMultiplier ?? 1.0;
  const regimeMap = buildNiftyRegimeMap(params.niftyCandles ?? []);

  let validSymbols = 0;
  let totalCompletedCandles = 0;
  let totalValidSetups = 0;
  let rejectedSetups = 0;
  const seenKeys = new Set<string>();
  const trades: ResearchTradeRecord[] = [];

  for (const ds of params.datasets) {
    const candles = ds.candles;
    if (candles.length < config.minCandlesRequired + 2) continue;
    validSymbols += 1;
    totalCompletedCandles += candles.length;

    let activeUntilIdx = -1;
    for (let t = config.minCandlesRequired - 1; t < candles.length - 1; t++) {
      if (t <= activeUntilIdx) continue;

      const det = detectImpulseConsolidationDojiSetup({
        symbol: ds.symbol,
        candles: candles.slice(0, t + 1),
        nowMs: candles[t].time + 60_000,
        config,
      });

      if (det.status !== "SIGNAL" || !det.signal) continue;
      totalValidSetups += 1;

      const sig = det.signal;
      const sigDate = new Date(candles[t].time).toISOString().slice(0, 10);
      const idempotencyKey = `${ds.symbol}:${sigDate}:${sig.direction}`;
      if (seenKeys.has(idempotencyKey)) {
        rejectedSetups += 1;
        continue;
      }
      seenKeys.add(idempotencyKey);

      const nextBar = candles[t + 1];
      const rawEntry = nextBar.open;
      const entryPrice =
        Math.round(
          (sig.direction === "LONG"
            ? rawEntry * (1 + slippageRate)
            : rawEntry * (1 - slippageRate)) * 100
        ) / 100;

      const gapBreached =
        sig.direction === "LONG"
          ? entryPrice <= sig.stopLossPrice
          : entryPrice >= sig.stopLossPrice;
      if (gapBreached) {
        rejectedSetups += 1;
        continue;
      }

      const sizing = calculateExperimentalS01MonetarySizing({
        entryPrice,
        stopLossPrice: sig.stopLossPrice,
      });
      if (!sizing.valid) {
        rejectedSetups += 1;
        continue;
      }

      const qty = Math.min(sizing.quantity, Math.floor(nextBar.volume * 0.05));
      if (qty <= 0) {
        rejectedSetups += 1;
        continue;
      }

      let currentSl = sig.stopLossPrice;
      const initialRiskDist = Math.abs(entryPrice - currentSl);
      let tslActivated = false;
      let exitIdx = candles.length - 1;
      let exitRaw = candles[exitIdx].close;
      let exitReason: ResearchTradeRecord["exitReason"] = "END_OF_DATA";

      for (let k = t + 1; k < candles.length; k++) {
        const b = candles[k];
        if (k > t + 1) {
          const gapHit =
            sig.direction === "LONG" ? b.open <= currentSl : b.open >= currentSl;
          if (gapHit) {
            exitIdx = k;
            exitRaw = b.open;
            exitReason = tslActivated ? "GAP_THROUGH_TSL" : "GAP_THROUGH_SL";
            break;
          }
        }
        const slHit =
          sig.direction === "LONG" ? b.low <= currentSl : b.high >= currentSl;
        if (slHit) {
          exitIdx = k;
          exitRaw = currentSl;
          exitReason = tslActivated ? "TSL_HIT" : "SL_HIT";
          break;
        }
        const tpHit =
          sig.direction === "LONG"
            ? b.high >= sig.targetPrice
            : b.low <= sig.targetPrice;
        if (tpHit) {
          exitIdx = k;
          exitRaw = sig.targetPrice;
          exitReason = "TARGET_HIT";
          break;
        }
        const fav =
          sig.direction === "LONG" ? b.close - entryPrice : entryPrice - b.close;
        const rMult = initialRiskDist > 0 ? fav / initialRiskDist : 0;
        if (rMult >= 1.5) {
          const lock =
            sig.direction === "LONG"
              ? entryPrice + 0.5 * initialRiskDist
              : entryPrice - 0.5 * initialRiskDist;
          if (
            (sig.direction === "LONG" && lock > currentSl) ||
            (sig.direction === "SHORT" && lock < currentSl)
          ) {
            currentSl = lock;
            tslActivated = true;
          }
        } else if (rMult >= 1.0) {
          if (
            (sig.direction === "LONG" && entryPrice > currentSl) ||
            (sig.direction === "SHORT" && entryPrice < currentSl)
          ) {
            currentSl = entryPrice;
            tslActivated = true;
          }
        }
      }

      const exitPrice =
        Math.round(
          (sig.direction === "LONG"
            ? exitRaw * (1 - slippageRate)
            : exitRaw * (1 + slippageRate)) * 100
        ) / 100;
      const slippageInr =
        Math.abs(entryPrice - rawEntry) * qty + Math.abs(exitRaw - exitPrice) * qty;
      const baseCharges = calculateEquityRoundTripCharges({
        entryPrice,
        exitPrice,
        quantity: qty,
        slippageInr: 0,
      });
      const chargesInr =
        Math.round((baseCharges.totalChargesInr * chargesMult + slippageInr) * 100) /
        100;
      const grossPnlInr =
        Math.round(
          (sig.direction === "LONG"
            ? (exitPrice - entryPrice) * qty
            : (entryPrice - exitPrice) * qty) * 100
        ) / 100;
      const netPnlInr = Math.round((grossPnlInr - chargesInr) * 100) / 100;

      const entryDate = new Date(nextBar.time).toISOString().slice(0, 10);
      const exitDate = new Date(candles[exitIdx].time).toISOString().slice(0, 10);
      const holdingDays = Math.max(
        1,
        Math.round((candles[exitIdx].time - nextBar.time) / DAY_MS)
      );

      trades.push({
        symbol: ds.symbol,
        capCategory: ds.capCategory,
        regime: regimeMap.get(sigDate) ?? "SIDEWAYS",
        year: entryDate.slice(0, 4),
        direction: sig.direction,
        signalDate: sigDate,
        entryDate,
        entryTimeMs: nextBar.time,
        entryPrice,
        quantity: qty,
        stopLoss: sig.stopLossPrice,
        target: sig.targetPrice,
        exitDate,
        exitPrice,
        exitReason,
        holdingDays,
        deployedCapitalInr: Math.round(entryPrice * qty * 100) / 100,
        grossPnlInr,
        chargesInr,
        netPnlInr,
      });
      activeUntilIdx = exitIdx;
    }
  }

  const ordered = [...trades].sort((a, b) => a.entryTimeMs - b.entryTimeMs);
  const splitIdx = Math.floor(ordered.length * 0.6);
  const walkForward: ResearchBacktestResult["walkForward"] = [];
  if (ordered.length >= 6) {
    const chunk = Math.floor(ordered.length / 3);
    for (let w = 0; w < 3; w++) {
      const sl =
        w === 2 ? ordered.slice(w * chunk) : ordered.slice(w * chunk, (w + 1) * chunk);
      walkForward.push({
        window: w + 1,
        startDate: sl[0]?.entryDate ?? null,
        endDate: sl[sl.length - 1]?.entryDate ?? null,
        metrics: summarizeResearchTrades(sl),
      });
    }
  }

  const years = Array.from(new Set(ordered.map((t) => t.year))).sort();
  const byYear: Record<string, ResearchMetricsSummary> = {};
  for (const y of years) {
    byYear[y] = summarizeResearchTrades(ordered.filter((t) => t.year === y));
  }

  return {
    variantName: params.variantName,
    minConsolidationCandles: config.minConsolidationCandles,
    totalSymbolsProcessed: params.datasets.length,
    validSymbols,
    totalCompletedCandles,
    totalValidSetups,
    executedTrades: ordered.length,
    rejectedSetups,
    overall: summarizeResearchTrades(ordered),
    inSample: summarizeResearchTrades(ordered.slice(0, splitIdx)),
    outOfSample: summarizeResearchTrades(ordered.slice(splitIdx)),
    walkForward,
    byCapCategory: {
      LARGE_CAP: summarizeResearchTrades(
        ordered.filter((t) => t.capCategory === "LARGE_CAP")
      ),
      MID_CAP: summarizeResearchTrades(
        ordered.filter((t) => t.capCategory === "MID_CAP")
      ),
      SMALL_CAP: summarizeResearchTrades(
        ordered.filter((t) => t.capCategory === "SMALL_CAP")
      ),
      UNKNOWN: summarizeResearchTrades(
        ordered.filter((t) => t.capCategory === "UNKNOWN")
      ),
    },
    byRegime: {
      BULLISH: summarizeResearchTrades(
        ordered.filter((t) => t.regime === "BULLISH")
      ),
      BEARISH: summarizeResearchTrades(
        ordered.filter((t) => t.regime === "BEARISH")
      ),
      SIDEWAYS: summarizeResearchTrades(
        ordered.filter((t) => t.regime === "SIDEWAYS")
      ),
    },
    byYear,
    trades: ordered,
  };
}

