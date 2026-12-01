import {
  DEFAULT_IMPULSE_CONSOLIDATION_DOJI_CONFIG,
  detectImpulseConsolidationDojiSetup,
  type StrategyCandle,
} from "../swing/strategies/ImpulseConsolidationDojiStrategy";
import {
  cleanAndValidateCandles,
  type DailyCandle,
} from "../swing/dailyStrategyScanner";
import {
  calculateExperimentalS01MonetarySizing,
} from "./ExperimentalS01Runner";
import { calculateEquityRoundTripCharges } from "./ExperimentalPaperTradeManager";

export interface SimulatedValidationTrade {
  mode: "SIMULATED_VALIDATION";
  symbol: string;
  direction: "LONG" | "SHORT";
  idempotencyKey: string;
  signalTimestampIso: string;
  entryTimestampIso: string;
  exitTimestampIso: string;
  entryPrice: number;
  stopLossPrice: number;
  targetPrice: number;
  exitPrice: number;
  quantity: number;
  requestedQuantity: number;
  partialFillApplied: boolean;
  grossPnlInr: number;
  chargesInr: number;
  netPnlInr: number;
  exitReason: string;
  dataProvider: string;
  dataTimestampIso: string;
  signalEvidence: Record<string, unknown>;
}

export interface ValidationReplaySummary {
  mode: "SIMULATED_VALIDATION";
  dataProvider: string;
  bidAskAvailable: boolean;
  dateRange: { startIso: string | null; endIso: string | null };
  symbolsCount: number;
  timeframe: "1D";
  totalCandlesProcessed: number;
  validSetups: number;
  rejectedSetups: number;
  duplicateSignalsPrevented: number;
  tradesExecuted: number;
  grossPnlInr: number;
  totalChargesInr: number;
  netPnlInr: number;
  winRatePct: number;
  profitFactor: number | null;
  maxDrawdownInr: number;
  avgWinInr: number;
  avgLossInr: number;
  inSample: ReturnType<typeof summarizeTrades>;
  outOfSample: ReturnType<typeof summarizeTrades>;
  trades: SimulatedValidationTrade[];
  rejectedDetails: Array<{ symbol: string; signalTimestampIso: string; reason: string }>;
}

function summarizeTrades(trades: SimulatedValidationTrade[]) {
  if (trades.length === 0) {
    return {
      trades: 0,
      winRatePct: 0,
      profitFactor: null as number | null,
      grossPnlInr: 0,
      chargesInr: 0,
      netPnlInr: 0,
      maxDrawdownInr: 0,
      avgWinInr: 0,
      avgLossInr: 0,
    };
  }
  const ordered = [...trades].sort((a, b) =>
    a.entryTimestampIso.localeCompare(b.entryTimestampIso)
  );
  const wins = ordered.filter((t) => t.netPnlInr > 0);
  const losses = ordered.filter((t) => t.netPnlInr <= 0);
  const grossWin = wins.reduce((s, t) => s + t.netPnlInr, 0);
  const grossLossAbs = Math.abs(losses.reduce((s, t) => s + t.netPnlInr, 0));

  let eq = 0;
  let peak = 0;
  let maxDd = 0;
  for (const t of ordered) {
    eq += t.netPnlInr;
    if (eq > peak) peak = eq;
    if (peak - eq > maxDd) maxDd = peak - eq;
  }

  return {
    trades: ordered.length,
    winRatePct: Math.round((wins.length / ordered.length) * 10000) / 100,
    profitFactor:
      grossLossAbs > 0
        ? Math.round((grossWin / grossLossAbs) * 100) / 100
        : wins.length > 0
          ? 999
          : null,
    grossPnlInr: Math.round(ordered.reduce((s, t) => s + t.grossPnlInr, 0) * 100) / 100,
    chargesInr: Math.round(ordered.reduce((s, t) => s + t.chargesInr, 0) * 100) / 100,
    netPnlInr: Math.round(ordered.reduce((s, t) => s + t.netPnlInr, 0) * 100) / 100,
    maxDrawdownInr: Math.round(maxDd * 100) / 100,
    avgWinInr: wins.length > 0 ? Math.round((grossWin / wins.length) * 100) / 100 : 0,
    avgLossInr: losses.length > 0 ? Math.round((grossLossAbs / losses.length) * 100) / 100 : 0,
  };
}

/**
 * Read-only NSE daily OHLCV fetcher reusing Yahoo Finance v8/finance/chart (.NS).
 * Never fabricates candles; returns empty array on provider error.
 */
export async function fetchReadOnlyNseDailyCandles(
  symbol: string,
  range: string = "5y"
): Promise<{
  ok: boolean;
  provider: string;
  fetchedAtIso: string;
  candles: StrategyCandle[];
  error?: string;
}> {
  const ticker = symbol.startsWith("^") ? symbol : `${symbol.toUpperCase()}.NS`;
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?range=${range}&interval=1d`;
  const fetchedAtIso = new Date().toISOString();
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0" },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) {
      return { ok: false, provider: "YAHOO_FINANCE_V8", fetchedAtIso, candles: [], error: `HTTP ${res.status}` };
    }
    const json = (await res.json()) as any;
    const r = json?.chart?.result?.[0];
    if (!r) {
      return { ok: false, provider: "YAHOO_FINANCE_V8", fetchedAtIso, candles: [], error: "Empty chart result" };
    }
    const ts: number[] = r.timestamp || [];
    const q = r.indicators?.quote?.[0] || {};
    const dailyRaw: DailyCandle[] = [];
    for (let i = 0; i < ts.length; i++) {
      const o = q.open?.[i], h = q.high?.[i], l = q.low?.[i], c = q.close?.[i], v = q.volume?.[i];
      if (
        typeof o === "number" && o > 0 &&
        typeof h === "number" && h > 0 &&
        typeof l === "number" && l > 0 &&
        typeof c === "number" && c > 0 &&
        typeof v === "number" && v > 0 &&
        h >= l
      ) {
        dailyRaw.push({
          date: new Date(ts[i] * 1000).toISOString().slice(0, 10),
          open: o,
          high: h,
          low: l,
          close: c,
          volume: v,
        });
      }
    }
    const cleaned = cleanAndValidateCandles(dailyRaw, {
      requireCompleted: true,
      minCandlesForScan: 45,
      maxStaleDays: 14,
    });
    if (!cleaned.valid) {
      return { ok: false, provider: "YAHOO_FINANCE_V8", fetchedAtIso, candles: [], error: cleaned.reason };
    }
    const candles: StrategyCandle[] = cleaned.candles.map((d) => ({
      time: Date.parse(`${d.date}T10:00:00.000Z`),
      open: d.open,
      high: d.high,
      low: d.low,
      close: d.close,
      volume: d.volume,
    }));
    return { ok: true, provider: "YAHOO_FINANCE_V8", fetchedAtIso, candles };
  } catch (err: any) {
    return { ok: false, provider: "YAHOO_FINANCE_V8", fetchedAtIso, candles: [], error: err?.message ?? "Fetch error" };
  }
}

/**
 * Isolated Strategy 01 simulation replay using read-only Strategy 01 logic,
 * corrected monetary risk sizing, and ExperimentalPaperTradeManager cost/fill/TSL rules.
 * Never touches Supabase, never opens production paper positions, never sends broker orders.
 */
export function runIsolatedStrategy01Validation(params: {
  datasets: Array<{ symbol: string; candles: StrategyCandle[]; dataTimestampIso?: string }>;
  niftyCandles?: StrategyCandle[];
  dataProvider?: string;
  slippageBps?: number;
}): ValidationReplaySummary {
  const provider = params.dataProvider ?? "YAHOO_FINANCE_V8";
  const slippageRate = (params.slippageBps ?? 8) / 10_000;
  const config = {
    ...DEFAULT_IMPULSE_CONSOLIDATION_DOJI_CONFIG,
    staleDataMaxAgeMs: Number.MAX_SAFE_INTEGER,
  };

  const seenKeys = new Set<string>();
  const trades: SimulatedValidationTrade[] = [];
  const rejectedDetails: Array<{ symbol: string; signalTimestampIso: string; reason: string }> = [];
  let totalCandlesProcessed = 0;
  let validSetups = 0;
  let rejectedSetups = 0;
  let duplicateSignalsPrevented = 0;
  let startIso: string | null = null;
  let endIso: string | null = null;

  const niftyByTime = new Map<number, number>();
  (params.niftyCandles ?? []).forEach((c, idx) => niftyByTime.set(c.time, idx));

  for (const ds of params.datasets) {
    const candles = ds.candles;
    if (candles.length < config.minCandlesRequired + 2) continue;

    const firstIso = new Date(candles[0].time).toISOString().slice(0, 10);
    const lastIso = new Date(candles[candles.length - 1].time).toISOString().slice(0, 10);
    if (!startIso || firstIso < startIso) startIso = firstIso;
    if (!endIso || lastIso > endIso) endIso = lastIso;

    let activeUntilIdx = -1;
    for (let t = config.minCandlesRequired - 1; t < candles.length - 1; t++) {
      totalCandlesProcessed += 1;
      if (t <= activeUntilIdx) continue;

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
        nowMs: candles[t].time + 60_000,
        config,
      });

      if (det.status !== "SIGNAL" || !det.signal) continue;
      validSetups += 1;

      const sig = det.signal;
      const sigTimeIso = new Date(candles[t].time).toISOString();
      const idempotencyKey = `S01:${ds.symbol.toUpperCase()}:${sigTimeIso}:${sig.direction}`;
      if (seenKeys.has(idempotencyKey)) {
        duplicateSignalsPrevented += 1;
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

      const gappedPastSl =
        sig.direction === "LONG"
          ? entryPrice <= sig.stopLossPrice
          : entryPrice >= sig.stopLossPrice;
      if (gappedPastSl) {
        rejectedSetups += 1;
        rejectedDetails.push({
          symbol: ds.symbol,
          signalTimestampIso: sigTimeIso,
          reason: "Next-bar open gapped past structural SL",
        });
        continue;
      }

      const sizing = calculateExperimentalS01MonetarySizing({
        entryPrice,
        stopLossPrice: sig.stopLossPrice,
      });
      if (!sizing.valid) {
        rejectedSetups += 1;
        rejectedDetails.push({
          symbol: ds.symbol,
          signalTimestampIso: sigTimeIso,
          reason: sizing.reason ?? "Monetary risk sizing rejected",
        });
        continue;
      }

      const maxFillable = Math.max(0, Math.floor(nextBar.volume * 0.05));
      const filledQty = Math.min(sizing.quantity, maxFillable);
      if (filledQty <= 0) {
        rejectedSetups += 1;
        rejectedDetails.push({
          symbol: ds.symbol,
          signalTimestampIso: sigTimeIso,
          reason: "5% entry-bar liquidity cap yielded 0 shares",
        });
        continue;
      }

      let currentSl = sig.stopLossPrice;
      const initialRiskDist = Math.abs(entryPrice - sig.stopLossPrice);
      let tslActivated = false;
      let exitBarIdx = candles.length - 1;
      let exitRaw = candles[exitBarIdx].close;
      let exitReason = "END_OF_DATA";

      for (let k = t + 1; k < candles.length; k++) {
        const bar = candles[k];
        if (k > t + 1) {
          const openGap =
            sig.direction === "LONG" ? bar.open <= currentSl : bar.open >= currentSl;
          if (openGap) {
            exitBarIdx = k;
            exitRaw = bar.open;
            exitReason = tslActivated ? "GAP_THROUGH_TSL" : "GAP_THROUGH_SL";
            break;
          }
        }
        const slHit =
          sig.direction === "LONG" ? bar.low <= currentSl : bar.high >= currentSl;
        if (slHit) {
          exitBarIdx = k;
          exitRaw = currentSl;
          exitReason = tslActivated ? "TSL_HIT" : "SL_HIT";
          break;
        }
        const tpHit =
          sig.direction === "LONG" ? bar.high >= sig.targetPrice : bar.low <= sig.targetPrice;
        if (tpHit) {
          exitBarIdx = k;
          exitRaw = sig.targetPrice;
          exitReason = "TARGET_HIT";
          break;
        }
        const fav =
          sig.direction === "LONG" ? bar.close - entryPrice : entryPrice - bar.close;
        const rMult = initialRiskDist > 0 ? fav / initialRiskDist : 0;
        if (rMult >= 1.5) {
          const lock =
            sig.direction === "LONG"
              ? entryPrice + 0.5 * initialRiskDist
              : entryPrice - 0.5 * initialRiskDist;
          if ((sig.direction === "LONG" && lock > currentSl) || (sig.direction === "SHORT" && lock < currentSl)) {
            currentSl = lock;
            tslActivated = true;
          }
        } else if (rMult >= 1.0) {
          if ((sig.direction === "LONG" && entryPrice > currentSl) || (sig.direction === "SHORT" && entryPrice < currentSl)) {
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
      const entrySlippageInr = Math.abs(entryPrice - rawEntry) * filledQty;
      const exitSlippageInr = Math.abs(exitRaw - exitPrice) * filledQty;
      const charges = calculateEquityRoundTripCharges({
        entryPrice,
        exitPrice,
        quantity: filledQty,
        slippageInr: entrySlippageInr + exitSlippageInr,
      });
      const grossPnlInr =
        Math.round(
          (sig.direction === "LONG"
            ? (exitPrice - entryPrice) * filledQty
            : (entryPrice - exitPrice) * filledQty) * 100
        ) / 100;
      const netPnlInr = Math.round((grossPnlInr - charges.totalChargesInr) * 100) / 100;

      trades.push({
        mode: "SIMULATED_VALIDATION",
        symbol: ds.symbol,
        direction: sig.direction,
        idempotencyKey,
        signalTimestampIso: sigTimeIso,
        entryTimestampIso: new Date(nextBar.time).toISOString(),
        exitTimestampIso: new Date(candles[exitBarIdx].time).toISOString(),
        entryPrice,
        stopLossPrice: sig.stopLossPrice,
        targetPrice: sig.targetPrice,
        exitPrice,
        quantity: filledQty,
        requestedQuantity: sizing.quantity,
        partialFillApplied: filledQty < sizing.quantity,
        grossPnlInr,
        chargesInr: charges.totalChargesInr,
        netPnlInr,
        exitReason,
        dataProvider: provider,
        dataTimestampIso: ds.dataTimestampIso ?? sigTimeIso,
        signalEvidence: {
          impulse: sig.impulse,
          consolidation: sig.consolidation,
          doji: sig.doji,
          breakout: sig.breakout,
          atr14: sig.atr14,
        },
      });
      activeUntilIdx = exitBarIdx;
    }
  }

  const ordered = [...trades].sort((a, b) =>
    a.entryTimestampIso.localeCompare(b.entryTimestampIso)
  );
  const splitIdx = Math.floor(ordered.length * 0.6);
  const overall = summarizeTrades(ordered);

  return {
    mode: "SIMULATED_VALIDATION",
    dataProvider: provider,
    bidAskAvailable: false, // Yahoo daily OHLCV has no historical bid/ask quotes
    dateRange: { startIso, endIso },
    symbolsCount: params.datasets.length,
    timeframe: "1D",
    totalCandlesProcessed,
    validSetups,
    rejectedSetups,
    duplicateSignalsPrevented,
    tradesExecuted: ordered.length,
    grossPnlInr: overall.grossPnlInr,
    totalChargesInr: overall.chargesInr,
    netPnlInr: overall.netPnlInr,
    winRatePct: overall.winRatePct,
    profitFactor: overall.profitFactor,
    maxDrawdownInr: overall.maxDrawdownInr,
    avgWinInr: overall.avgWinInr,
    avgLossInr: overall.avgLossInr,
    inSample: summarizeTrades(ordered.slice(0, splitIdx)),
    outOfSample: summarizeTrades(ordered.slice(splitIdx)),
    trades: ordered,
    rejectedDetails,
  };
}

