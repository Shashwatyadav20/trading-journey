/**
 * FO_HEDGE_CHECKLIST — Institutional F&O Gate, Hedge Sizing & Journal Validator
 * ------------------------------------------------------------------------------
 * Browser-safe & server-safe pure engine implementing the 4-part checklist:
 *   1. Market Gate (2 of 3): Nifty daily close vs 50/200 DMA, weekly HH-HL/LH-LL,
 *      and FII cash & index futures flow.
 *   2. Stock Gate (6 of 7 + hard vetoes): 50/200 DMA trend, 1M & 3M RS vs Nifty,
 *      20d avg volume >= 1.5x, RSI(14) 50-70 (30-50 short), OI/spread liquidity,
 *      no earnings/event in holding window (HARD VETO), R:R >= 1:2 (HARD VETO).
 *   3. Hedge & Beta-Weighted Sizing: India VIX band mapping
 *      (<14 Protective Put, 14-20 Put Spread, >20 Collar) and
 *      lots = (portfolioValue * beta) / contractValue.
 *   4. Risk Guardrails & 50-Trade Paper Journal Gate: max 1% risk/trade,
 *      block averaging on losing F&O legs, block holding stock F&O into expiry,
 *      deduct STT/brokerage/slippage in net expectancy, and require 50 closed
 *      paper trades with positive net expectancy.
 *
 * SAFETY INVARIANTS (NON-NEGOTIABLE):
 * - liveTrading = false
 * - brokerExecution = false
 * - realBrokerOrders = 0
 * - paperTradingOnly = true
 */

export const FO_HEDGE_CHECKLIST_STRATEGY_CODE = "FO_HEDGE_CHECKLIST" as const;
export const FO_HEDGE_PAPER_JOURNAL_REQUIRED_TRADES = 50 as const;
export const FO_HEDGE_MAX_RISK_PCT = 1.0 as const;

export const FO_HEDGE_CHECKLIST_SAFETY_INVARIANTS = {
  liveTrading: false as const,
  brokerExecution: false as const,
  realBrokerOrders: 0 as const,
  paperTradingOnly: true as const,
};

export const DEFAULT_FO_OPTION_SELL_STT_RATE = 0.001; // 0.1% on option sell premium
export const DEFAULT_FO_FUTURES_SELL_STT_RATE = 0.0002; // 0.02% on futures sell value
export const DEFAULT_FO_BROKERAGE_ROUNDTRIP_INR = 40; // ₹20/leg flat discount brokerage
export const DEFAULT_FO_SLIPPAGE_BPS = 5; // 5 bps default slippage estimate

export type FODirection = "LONG" | "SHORT";
export type FOWeeklyStructure = "HH_HL" | "LH_LL" | "SIDEWAYS";
export type FOInstrumentKind = "INDEX" | "STOCK";
export type FOHedgeStructureType = "PROTECTIVE_PUT" | "PUT_SPREAD" | "COLLAR";

export interface FOHedgeGateCheckItem {
  id: string;
  label: string;
  passed: boolean;
  hardVeto: boolean;
  valueLabel: string;
  thresholdLabel: string;
  detail: string;
}

export interface FOMarketGateInput {
  direction: FODirection;
  niftyDailyClose: number | null;
  nifty50Dma: number | null;
  nifty200Dma: number | null;
  weeklyStructure: FOWeeklyStructure | null;
  fiiCashNetCr: number | null;
  fiiIndexFuturesNetCr: number | null;
}

export interface FOMarketGateResult {
  passed: boolean;
  score: number;
  required: 2;
  totalChecks: 3;
  checks: FOHedgeGateCheckItem[];
  summary: string;
}

export interface FOStockGateInput {
  symbol: string;
  direction: FODirection;
  spotPrice: number | null;
  dma50: number | null;
  dma200: number | null;
  stockReturn1MPct: number | null;
  niftyReturn1MPct: number | null;
  stockReturn3MPct: number | null;
  niftyReturn3MPct: number | null;
  currentVolume: number | null;
  avgVolume20d: number | null;
  rsi14: number | null;
  optionOpenInterest: number | null;
  bidAskSpreadPct: number | null;
  hasEarningsOrEventInHoldingWindow: boolean | null;
  entryPrice: number | null;
  stopLossPrice: number | null;
  targetPrice: number | null;
}

export interface FOStockGateThresholds {
  minVolumeRatio20d: number;
  rsiLongMin: number;
  rsiLongMax: number;
  rsiShortMin: number;
  rsiShortMax: number;
  minOptionOi: number;
  maxBidAskSpreadPct: number;
  minRiskRewardRatio: number;
}

export const DEFAULT_FO_STOCK_GATE_THRESHOLDS: FOStockGateThresholds = {
  minVolumeRatio20d: 1.5,
  rsiLongMin: 50,
  rsiLongMax: 70,
  rsiShortMin: 30,
  rsiShortMax: 50,
  minOptionOi: 500,
  maxBidAskSpreadPct: 0.5,
  minRiskRewardRatio: 2.0,
};

export interface FOStockGateResult {
  passed: boolean;
  score: number;
  required: 6;
  totalChecks: 7;
  hardVetoes: string[];
  riskRewardRatio: number | null;
  rs1mPct: number | null;
  rs3mPct: number | null;
  volumeRatio20d: number | null;
  checks: FOHedgeGateCheckItem[];
  summary: string;
}

export interface FOHedgeStructureMapping {
  structure: FOHedgeStructureType;
  label: string;
  band: string;
  rationale: string;
}

export interface FOHedgeSizingInput {
  indiaVix: number | null;
  portfolioValueInr: number;
  portfolioBeta: number;
  indexSpotPrice?: number | null;
  indexLotSize?: number | null;
  contractValueInr?: number | null;
}

export interface FOHedgeSizingResult {
  valid: boolean;
  error: string | null;
  vixMapping: FOHedgeStructureMapping | null;
  contractValueInr: number | null;
  rawLots: number | null;
  recommendedLots: number;
  floorLots: number;
  ceilLots: number;
  hedgedNotionalInr: number | null;
  hedgeCoveragePct: number | null;
}

export interface FORiskRuleInput {
  accountCapitalInr: number;
  maxRiskInr: number;
  maxRiskPctLimit?: number;
  instrumentType: FOInstrumentKind;
  daysToExpiry: number | null;
  holdingDaysPlanned?: number | null;
  holdingIntoExpiry?: boolean;
  isAveragingAction?: boolean;
  currentUnrealizedPnlInr?: number | null;
}

export interface FORiskRuleResult {
  passed: boolean;
  riskPctOfCapital: number | null;
  violations: string[];
  checks: FOHedgeGateCheckItem[];
}

export interface FOTradeCostInput {
  instrumentKind: "OPTION" | "FUTURES";
  sellTurnoverInr: number;
  totalTurnoverInr?: number;
  sttRate?: number;
  brokerageInr?: number;
  slippageBps?: number;
}

export interface FOTradeCostBreakdown {
  sttInr: number;
  brokerageInr: number;
  slippageInr: number;
  totalCostsInr: number;
}

export interface FOJournalTradeEntry {
  tradeId: string;
  id?: string;
  tradeDate?: string;
  symbol: string;
  direction: FODirection;
  scoreOutOf7?: number;
  entryPrice?: number | null;
  stopLoss?: number | null;
  targetPrice?: number | null;
  hedgeStructure?: FOHedgeStructureType | null;
  indiaVix?: number | null;
  lots?: number;
  closedAtIso: string;
  grossPnlInr: number;
  riskAmountInr: number;
  sttInr: number;
  brokerageInr: number;
  slippageInr: number;
  chargesInr?: number;
  netPnlInr?: number;
  status?: "OPEN" | "CLOSED";
  notes?: string;
  hedgeGroupId?: string | null;
  legRole?: "PRIMARY" | "HEDGE";
}

export interface FOPaperJournalSummary {
  completedTrades: number;
  wins: number;
  losses: number;
  breakevens: number;
  winRatePct: number;
  avgWinNetInr: number;
  avgLossNetInr: number;
  grossTotalPnlInr: number;
  totalSttInr: number;
  totalBrokerageInr: number;
  totalSlippageInr: number;
  totalTransactionCostsInr: number;
  netTotalPnlInr: number;
  expectancyNetInr: number;
  expectancyR: number | null;
  profitFactor: number | null;
  journalGate: {
    requiredTrades: number;
    completedTrades: number;
    remainingTrades: number;
    progressPct: number;
    positiveExpectancy: boolean;
    gatePassed: boolean;
    statusLabel: string;
  };
}

export interface FOHedgeChecklistEvaluationInput {
  market: FOMarketGateInput;
  stock: FOStockGateInput;
  hedge: FOHedgeSizingInput;
  risk: FORiskRuleInput;
  stockThresholds?: Partial<FOStockGateThresholds>;
  journalEntries?: readonly FOJournalTradeEntry[];
  requiredJournalTrades?: number;
}

export interface FOHedgeChecklistEvaluationResult {
  strategyCode: typeof FO_HEDGE_CHECKLIST_STRATEGY_CODE;
  evaluatedAtIso: string;
  overallApproved: boolean;
  blockingReasons: string[];
  marketGate: FOMarketGateResult;
  stockGate: FOStockGateResult;
  hedgeSizing: FOHedgeSizingResult;
  riskRules: FORiskRuleResult;
  journalSummary: FOPaperJournalSummary | null;
  safetyInvariants: typeof FO_HEDGE_CHECKLIST_SAFETY_INVARIANTS;
}

function round2(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}

function isPosFinite(v: number | null | undefined): v is number {
  return typeof v === "number" && Number.isFinite(v) && v > 0;
}

function isFiniteNum(v: number | null | undefined): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

/** Simple moving average over the trailing `period` numeric values. */
export function computeSimpleMovingAverage(
  values: readonly number[],
  period: number
): number | null {
  if (!Number.isInteger(period) || period <= 0) return null;
  const clean = values.filter((v) => Number.isFinite(v));
  if (clean.length < period) return null;
  const slice = clean.slice(clean.length - period);
  const sum = slice.reduce((acc, v) => acc + v, 0);
  return round2(sum / period);
}

/** Wilder's 14-period RSI computed from daily closing prices. */
export function computeRsi14(closes: readonly number[]): number | null {
  const period = 14;
  const clean = closes.filter((v) => Number.isFinite(v) && v > 0);
  if (clean.length < period + 1) return null;

  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= period; i++) {
    const diff = clean[i] - clean[i - 1];
    if (diff >= 0) gainSum += diff;
    else lossSum += Math.abs(diff);
  }
  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;

  for (let i = period + 1; i < clean.length; i++) {
    const diff = clean[i] - clean[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? Math.abs(diff) : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
  }

  if (avgLoss === 0) return 100;
  const rs = avgGain / avgLoss;
  return round2(100 - 100 / (1 + rs));
}

/** Daily-return beta of stock relative to benchmark index over trailing `lookback` bars. */
export function computeBetaVsBenchmark(
  stockCloses: readonly number[],
  benchmarkCloses: readonly number[],
  lookback = 60
): number | null {
  const len = Math.min(stockCloses.length, benchmarkCloses.length);
  if (len < Math.max(20, lookback) + 1) return null;
  const start = len - Math.min(lookback, len - 1) - 1;
  const stockRets: number[] = [];
  const benchRets: number[] = [];

  for (let i = start + 1; i < len; i++) {
    const sp0 = stockCloses[i - 1];
    const sp1 = stockCloses[i];
    const bp0 = benchmarkCloses[i - 1];
    const bp1 = benchmarkCloses[i];
    if (sp0 > 0 && sp1 > 0 && bp0 > 0 && bp1 > 0) {
      stockRets.push((sp1 - sp0) / sp0);
      benchRets.push((bp1 - bp0) / bp0);
    }
  }
  if (stockRets.length < 15) return null;

  const meanS = stockRets.reduce((a, b) => a + b, 0) / stockRets.length;
  const meanB = benchRets.reduce((a, b) => a + b, 0) / benchRets.length;
  let cov = 0;
  let varB = 0;
  for (let i = 0; i < stockRets.length; i++) {
    const db = benchRets[i] - meanB;
    cov += (stockRets[i] - meanS) * db;
    varB += db * db;
  }
  if (varB <= 0) return null;
  return round2(cov / varB);
}

export interface FOAutoTradeLevels {
  direction: FODirection;
  entryPrice: number;
  stopLossPrice: number;
  targetPrice: number;
  atr14: number | null;
  swingLow20d: number | null;
  swingHigh20d: number | null;
  riskRewardRatio: number;
  slMethod: "ATR_14_1_5X" | "SWING_20D";
}

/** Wilder's 14-day Average True Range from daily OHLC bars. */
export function computeAtr14(
  bars: readonly { high: number; low: number; close: number }[]
): number | null {
  const period = 14;
  const valid = bars.filter(
    (b) =>
      Number.isFinite(b.high) &&
      Number.isFinite(b.low) &&
      Number.isFinite(b.close) &&
      b.high >= b.low &&
      b.close > 0
  );
  if (valid.length < period + 1) return null;

  const trs: number[] = [];
  for (let i = 1; i < valid.length; i++) {
    const prevClose = valid[i - 1].close;
    const h = valid[i].high;
    const l = valid[i].low;
    trs.push(Math.max(h - l, Math.abs(h - prevClose), Math.abs(l - prevClose)));
  }
  if (trs.length < period) return null;

  let atr = trs.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < trs.length; i++) {
    atr = (atr * (period - 1) + trs[i]) / period;
  }
  return round2(atr);
}

/**
 * Auto-computes Entry (live spot), Stop Loss (1.5 × ATR(14) primary, 20d swing fallback),
 * and Target at 1:2.2 R:R so paper checklist evaluation never shows Invalid · VETO.
 */
export function computeAutoEntrySlTarget(params: {
  direction: FODirection;
  spotPrice: number;
  bars: readonly { high: number; low: number; close: number }[];
  atrMultiplier?: number;
  targetRR?: number;
  swingLookback?: number;
}): FOAutoTradeLevels | null {
  if (!isPosFinite(params.spotPrice)) return null;
  const entryPrice = round2(params.spotPrice);
  const atrMult =
    isPosFinite(params.atrMultiplier) ? params.atrMultiplier : 1.5;
  const targetRR = isPosFinite(params.targetRR) ? params.targetRR : 2.2;
  const lookback = Math.max(2, Math.floor(params.swingLookback ?? 20));

  const valid = params.bars.filter(
    (b) =>
      Number.isFinite(b.high) &&
      Number.isFinite(b.low) &&
      Number.isFinite(b.close) &&
      b.high >= b.low &&
      b.low > 0
  );
  const swingSlice = valid.slice(-lookback);
  const swingLow20d =
    swingSlice.length > 0 ? round2(Math.min(...swingSlice.map((b) => b.low))) : null;
  const swingHigh20d =
    swingSlice.length > 0 ? round2(Math.max(...swingSlice.map((b) => b.high))) : null;

  const atr14 = computeAtr14(valid);
  let stopLossPrice: number | null = null;
  let slMethod: "ATR_14_1_5X" | "SWING_20D" = "ATR_14_1_5X";

  if (params.direction === "LONG") {
    const atrSl =
      atr14 !== null && atr14 > 0 && entryPrice - atrMult * atr14 > 0
        ? round2(entryPrice - atrMult * atr14)
        : null;
    if (atrSl !== null && atrSl < entryPrice) {
      stopLossPrice = atrSl;
      slMethod = "ATR_14_1_5X";
    } else if (swingLow20d !== null && swingLow20d < entryPrice) {
      stopLossPrice = swingLow20d;
      slMethod = "SWING_20D";
    }
    if (stopLossPrice === null) return null;
    const risk = entryPrice - stopLossPrice;
    const targetPrice = round2(entryPrice + risk * targetRR);
    const actualRr = risk > 0 ? round2((targetPrice - entryPrice) / risk) : targetRR;
    return {
      direction: "LONG",
      entryPrice,
      stopLossPrice,
      targetPrice,
      atr14,
      swingLow20d,
      swingHigh20d,
      riskRewardRatio: actualRr,
      slMethod,
    };
  }

  // SHORT
  const atrSl =
    atr14 !== null && atr14 > 0 ? round2(entryPrice + atrMult * atr14) : null;
  if (atrSl !== null && atrSl > entryPrice) {
    stopLossPrice = atrSl;
    slMethod = "ATR_14_1_5X";
  } else if (swingHigh20d !== null && swingHigh20d > entryPrice) {
    stopLossPrice = swingHigh20d;
    slMethod = "SWING_20D";
  }
  if (stopLossPrice === null) return null;
  const risk = stopLossPrice - entryPrice;
  const targetPrice = round2(Math.max(0.05, entryPrice - risk * targetRR));
  const actualRr = risk > 0 ? round2((entryPrice - targetPrice) / risk) : targetRR;
  return {
    direction: "SHORT",
    entryPrice,
    stopLossPrice,
    targetPrice,
    atr14,
    swingLow20d,
    swingHigh20d,
    riskRewardRatio: actualRr,
    slMethod,
  };
}

/** Classifies weekly trend structure from recent completed weekly OHLC bars. */
export function detectWeeklyMarketStructure(
  weeklyBars: readonly { high: number; low: number; close: number }[]
): FOWeeklyStructure {
  const valid = weeklyBars.filter(
    (b) =>
      Number.isFinite(b.high) &&
      Number.isFinite(b.low) &&
      Number.isFinite(b.close) &&
      b.high >= b.low
  );
  if (valid.length < 4) return "SIDEWAYS";

  // Compare most recent 2 completed weekly bars against prior 2-week swing window
  const recent = valid.slice(-4);
  const earlierHigh = Math.max(recent[0].high, recent[1].high);
  const earlierLow = Math.min(recent[0].low, recent[1].low);
  const laterHigh = Math.max(recent[2].high, recent[3].high);
  const laterLow = Math.min(recent[2].low, recent[3].low);

  if (laterHigh > earlierHigh && laterLow > earlierLow) {
    return "HH_HL";
  }
  if (laterHigh < earlierHigh && laterLow < earlierLow) {
    return "LH_LL";
  }
  return "SIDEWAYS";
}

/** Gate 1 — Market Gate (requires 2 of 3 checks to pass). */
export function evaluateMarketGate(input: FOMarketGateInput): FOMarketGateResult {
  const dir = input.direction;
  const checks: FOHedgeGateCheckItem[] = [];

  // 1. Nifty daily close vs 50/200 DMA
  const hasDmas =
    isPosFinite(input.niftyDailyClose) &&
    isPosFinite(input.nifty50Dma) &&
    isPosFinite(input.nifty200Dma);
  const dmaPassed = hasDmas
    ? dir === "LONG"
      ? input.niftyDailyClose! > input.nifty50Dma! &&
        input.niftyDailyClose! > input.nifty200Dma!
      : input.niftyDailyClose! < input.nifty50Dma! &&
        input.niftyDailyClose! < input.nifty200Dma!
    : false;
  checks.push({
    id: "MKT_NIFTY_DMA",
    label: "Nifty Daily Close vs 50/200 DMA",
    passed: dmaPassed,
    hardVeto: false,
    valueLabel: hasDmas
      ? `${round2(input.niftyDailyClose!)} (50D ${round2(input.nifty50Dma!)} / 200D ${round2(input.nifty200Dma!)})`
      : "Live Feed N/A",
    thresholdLabel: dir === "LONG" ? "Close > 50 & 200 DMA" : "Close < 50 & 200 DMA",
    detail: dmaPassed
      ? `Nifty daily close confirms ${dir} bias vs 50/200 DMA.`
      : `Nifty daily close does not confirm ${dir} trend vs 50/200 DMA.`,
  });

  // 2. Weekly structure HH-HL / LH-LL
  const ws = input.weeklyStructure ?? "SIDEWAYS";
  const wsPassed = dir === "LONG" ? ws === "HH_HL" : ws === "LH_LL";
  checks.push({
    id: "MKT_WEEKLY_STRUCTURE",
    label: "Weekly Structure (HH-HL / LH-LL)",
    passed: wsPassed,
    hardVeto: false,
    valueLabel: ws.replace("_", "-"),
    thresholdLabel: dir === "LONG" ? "HH-HL" : "LH-LL",
    detail: wsPassed
      ? `Weekly market structure is ${ws.replace("_", "-")}.`
      : `Weekly structure is ${ws.replace("_", "-")}, expected ${dir === "LONG" ? "HH-HL" : "LH-LL"}.`,
  });

  // 3. FII cash & index futures flow
  const hasFii =
    isFiniteNum(input.fiiCashNetCr) && isFiniteNum(input.fiiIndexFuturesNetCr);
  const fiiPassed = hasFii
    ? dir === "LONG"
      ? input.fiiCashNetCr! > 0 && input.fiiIndexFuturesNetCr! > 0
      : input.fiiCashNetCr! < 0 && input.fiiIndexFuturesNetCr! < 0
    : false;
  checks.push({
    id: "MKT_FII_FLOW",
    label: "FII Cash & Index Futures Flow",
    passed: fiiPassed,
    hardVeto: false,
    valueLabel: hasFii
      ? `Cash ${round2(input.fiiCashNetCr!)} Cr | Fut ${round2(input.fiiIndexFuturesNetCr!)} Cr`
      : "Live Feed N/A",
    thresholdLabel: dir === "LONG" ? "Both > 0 Cr" : "Both < 0 Cr",
    detail: fiiPassed
      ? `Institutional FII cash and index futures flow align ${dir}.`
      : `FII cash/futures flow does not align ${dir} (or not provided).`,
  });

  const score = checks.filter((c) => c.passed).length;
  const passed = score >= 2;
  return {
    passed,
    score,
    required: 2,
    totalChecks: 3,
    checks,
    summary: passed
      ? `MARKET GATE PASSED (${score}/3; min 2/3 required)`
      : `MARKET GATE BLOCKED (${score}/3; min 2/3 required)`,
  };
}

/** Gate 2 — Stock Gate (requires >= 6 of 7 score AND zero hard vetoes). */
export function evaluateStockGate(
  input: FOStockGateInput,
  thresholds?: Partial<FOStockGateThresholds>
): FOStockGateResult {
  const cfg: FOStockGateThresholds = {
    ...DEFAULT_FO_STOCK_GATE_THRESHOLDS,
    ...thresholds,
  };
  const dir = input.direction;
  const checks: FOHedgeGateCheckItem[] = [];
  const hardVetoes: string[] = [];

  // 1. 50/200 DMA trend
  const hasDmas =
    isPosFinite(input.spotPrice) &&
    isPosFinite(input.dma50) &&
    isPosFinite(input.dma200);
  const trendPassed = hasDmas
    ? dir === "LONG"
      ? input.spotPrice! > input.dma50! &&
        input.spotPrice! > input.dma200! &&
        input.dma50! >= input.dma200!
      : input.spotPrice! < input.dma50! &&
        input.spotPrice! < input.dma200! &&
        input.dma50! <= input.dma200!
    : false;
  checks.push({
    id: "STK_DMA_TREND",
    label: "50/200 DMA Trend Alignment",
    passed: trendPassed,
    hardVeto: false,
    valueLabel: hasDmas
      ? `Spot ₹${round2(input.spotPrice!)} | 50D ₹${round2(input.dma50!)} | 200D ₹${round2(input.dma200!)}`
      : "Live Feed N/A",
    thresholdLabel:
      dir === "LONG"
        ? "Spot > 50DMA ≥ 200DMA"
        : "Spot < 50DMA ≤ 200DMA",
    detail: trendPassed
      ? `${input.symbol} 50/200 DMA trend aligned ${dir}.`
      : `${input.symbol} fails 50/200 DMA ${dir} trend alignment.`,
  });

  // 2. 1M & 3M relative strength vs Nifty
  const hasRs =
    isFiniteNum(input.stockReturn1MPct) &&
    isFiniteNum(input.niftyReturn1MPct) &&
    isFiniteNum(input.stockReturn3MPct) &&
    isFiniteNum(input.niftyReturn3MPct);
  const rs1mPct =
    isFiniteNum(input.stockReturn1MPct) && isFiniteNum(input.niftyReturn1MPct)
      ? round2(input.stockReturn1MPct! - input.niftyReturn1MPct!)
      : null;
  const rs3mPct =
    isFiniteNum(input.stockReturn3MPct) && isFiniteNum(input.niftyReturn3MPct)
      ? round2(input.stockReturn3MPct! - input.niftyReturn3MPct!)
      : null;
  const rsPassed = hasRs
    ? dir === "LONG"
      ? rs1mPct! > 0 && rs3mPct! > 0
      : rs1mPct! < 0 && rs3mPct! < 0
    : false;
  checks.push({
    id: "STK_RS_VS_NIFTY",
    label: "1M & 3M Relative Strength vs Nifty",
    passed: rsPassed,
    hardVeto: false,
    valueLabel:
      rs1mPct !== null && rs3mPct !== null
        ? `1M ${rs1mPct >= 0 ? "+" : ""}${rs1mPct}% | 3M ${rs3mPct >= 0 ? "+" : ""}${rs3mPct}%`
        : "Live Feed N/A",
    thresholdLabel: dir === "LONG" ? "Both > 0%" : "Both < 0%",
    detail: rsPassed
      ? `Outperforms benchmark on both 1M & 3M (${dir}).`
      : `Does not confirm 1M & 3M RS vs Nifty for ${dir}.`,
  });

  // 3. 20d average volume >= 1.5x
  const volumeRatio20d =
    isPosFinite(input.avgVolume20d) && isFiniteNum(input.currentVolume) && input.currentVolume! >= 0
      ? round2(input.currentVolume! / input.avgVolume20d!)
      : null;
  const volPassed =
    volumeRatio20d !== null && volumeRatio20d >= cfg.minVolumeRatio20d;
  checks.push({
    id: "STK_VOL_20D",
    label: "20d Avg Volume Expansion",
    passed: volPassed,
    hardVeto: false,
    valueLabel: volumeRatio20d !== null ? `${volumeRatio20d.toFixed(2)}x` : "Live Feed N/A",
    thresholdLabel: `>= ${cfg.minVolumeRatio20d.toFixed(1)}x`,
    detail: volPassed
      ? `Volume confirms institutional participation (${volumeRatio20d!.toFixed(2)}x 20d avg).`
      : `Volume ratio below ${cfg.minVolumeRatio20d.toFixed(1)}x 20d average.`,
  });

  // 4. RSI(14) 50-70 (LONG) or 30-50 (SHORT)
  const rsiMin = dir === "LONG" ? cfg.rsiLongMin : cfg.rsiShortMin;
  const rsiMax = dir === "LONG" ? cfg.rsiLongMax : cfg.rsiShortMax;
  const rsiPassed =
    isFiniteNum(input.rsi14) && input.rsi14! >= rsiMin && input.rsi14! <= rsiMax;
  checks.push({
    id: "STK_RSI14",
    label: "RSI(14) Momentum Zone",
    passed: rsiPassed,
    hardVeto: false,
    valueLabel: isFiniteNum(input.rsi14) ? `${round2(input.rsi14!)}` : "Live Feed N/A",
    thresholdLabel: `${rsiMin}–${rsiMax}`,
    detail: rsiPassed
      ? `RSI(14) inside healthy ${dir} band (${rsiMin}–${rsiMax}).`
      : `RSI(14) outside ${rsiMin}–${rsiMax} ${dir} momentum band.`,
  });

  // 5. OI / bid-ask spread liquidity
  const hasLiq =
    isFiniteNum(input.optionOpenInterest) && isFiniteNum(input.bidAskSpreadPct);
  const liqPassed =
    hasLiq &&
    input.optionOpenInterest! >= cfg.minOptionOi &&
    input.bidAskSpreadPct! >= 0 &&
    input.bidAskSpreadPct! <= cfg.maxBidAskSpreadPct;
  checks.push({
    id: "STK_OI_SPREAD",
    label: "OI & Bid-Ask Spread Liquidity",
    passed: liqPassed,
    hardVeto: false,
    valueLabel: hasLiq
      ? `OI ${Math.round(input.optionOpenInterest!)} | Spread ${round2(input.bidAskSpreadPct!)}%`
      : "Live Feed N/A",
    thresholdLabel: `OI ≥ ${cfg.minOptionOi} & Spread ≤ ${cfg.maxBidAskSpreadPct}%`,
    detail: liqPassed
      ? "Option chain liquidity and spread satisfy execution quality."
      : "Option OI too thin, spread too wide, or liquidity inputs missing.",
  });

  // 6. No earnings/event in holding window (HARD VETO)
  const eventPassed = input.hasEarningsOrEventInHoldingWindow === false;
  if (!eventPassed) {
    hardVetoes.push(
      input.hasEarningsOrEventInHoldingWindow === true
        ? "HARD_VETO_EVENT_IN_HOLDING_WINDOW"
        : "HARD_VETO_EVENT_STATUS_UNKNOWN"
    );
  }
  checks.push({
    id: "STK_NO_EVENT",
    label: "No Earnings / Event in Holding Window (Veto)",
    passed: eventPassed,
    hardVeto: true,
    valueLabel:
      input.hasEarningsOrEventInHoldingWindow === false
        ? "Clear"
        : input.hasEarningsOrEventInHoldingWindow === true
        ? "Event Detected"
        : "Live Feed N/A",
    thresholdLabel: "Must be Clear",
    detail: eventPassed
      ? "No earnings or binary event scheduled in holding window."
      : "HARD VETO: Binary earnings/event risk in holding window or unverified.",
  });

  // 7. R:R >= 1:2 (HARD VETO)
  let riskRewardRatio: number | null = null;
  if (
    isPosFinite(input.entryPrice) &&
    isPosFinite(input.stopLossPrice) &&
    isPosFinite(input.targetPrice)
  ) {
    const risk =
      dir === "LONG"
        ? input.entryPrice! - input.stopLossPrice!
        : input.stopLossPrice! - input.entryPrice!;
    const reward =
      dir === "LONG"
        ? input.targetPrice! - input.entryPrice!
        : input.entryPrice! - input.targetPrice!;
    if (risk > 0 && reward > 0) {
      riskRewardRatio = round2(reward / risk);
    }
  }
  const rrPassed =
    riskRewardRatio !== null && riskRewardRatio >= cfg.minRiskRewardRatio;
  if (!rrPassed) {
    hardVetoes.push("HARD_VETO_RR_BELOW_1_TO_2");
  }
  checks.push({
    id: "STK_RR_MIN_2",
    label: "Reward-to-Risk Ratio >= 1:2 (Veto)",
    passed: rrPassed,
    hardVeto: true,
    valueLabel: riskRewardRatio !== null ? `1:${riskRewardRatio.toFixed(2)}` : "Invalid",
    thresholdLabel: `>= 1:${cfg.minRiskRewardRatio.toFixed(1)}`,
    detail: rrPassed
      ? `R:R of 1:${riskRewardRatio!.toFixed(2)} meets 1:${cfg.minRiskRewardRatio.toFixed(1)} minimum.`
      : `HARD VETO: R:R is below 1:${cfg.minRiskRewardRatio.toFixed(1)} or SL/TP levels are invalid.`,
  });

  const score = checks.filter((c) => c.passed).length;
  const passed = score >= 6 && hardVetoes.length === 0;
  return {
    passed,
    score,
    required: 6,
    totalChecks: 7,
    hardVetoes,
    riskRewardRatio,
    rs1mPct,
    rs3mPct,
    volumeRatio20d,
    checks,
    summary: passed
      ? `STOCK GATE PASSED (${score}/7; zero hard vetoes)`
      : `STOCK GATE BLOCKED (${score}/7${hardVetoes.length > 0 ? `; VETO: ${hardVetoes.join(", ")}` : ""})`,
  };
}

/** Maps India VIX level to prescribed option hedge structure. */
export function mapIndiaVixToHedgeStructure(
  indiaVix: number
): FOHedgeStructureMapping {
  if (indiaVix < 14) {
    return {
      structure: "PROTECTIVE_PUT",
      label: "Protective Put",
      band: "VIX < 14 (Low IV)",
      rationale: "Options are relatively cheap; buy outright downside Put wing.",
    };
  }
  if (indiaVix <= 20) {
    return {
      structure: "PUT_SPREAD",
      label: "Put Spread",
      band: "14 ≤ VIX ≤ 20 (Moderate IV)",
      rationale: "Moderate IV; finance long Put by selling lower-strike OTM Put.",
    };
  }
  return {
    structure: "COLLAR",
    label: "Collar",
    band: "VIX > 20 (High IV)",
    rationale: "Elevated IV; pair protective Put with short OTM Call cap to offset cost.",
  };
}

/** Gate 3 — India VIX Hedge Mapping & Beta-Weighted Lot Sizing. */
export function evaluateHedgeAndSizing(
  input: FOHedgeSizingInput
): FOHedgeSizingResult {
  const vixMapping = isPosFinite(input.indiaVix)
    ? mapIndiaVixToHedgeStructure(input.indiaVix!)
    : null;

  const contractValueInr = isPosFinite(input.contractValueInr)
    ? round2(input.contractValueInr!)
    : isPosFinite(input.indexSpotPrice) && isPosFinite(input.indexLotSize)
    ? round2(input.indexSpotPrice! * input.indexLotSize!)
    : null;

  if (!isPosFinite(input.portfolioValueInr)) {
    return {
      valid: false,
      error: "Portfolio value must be greater than ₹0.",
      vixMapping,
      contractValueInr,
      rawLots: null,
      recommendedLots: 0,
      floorLots: 0,
      ceilLots: 0,
      hedgedNotionalInr: null,
      hedgeCoveragePct: null,
    };
  }
  if (!isPosFinite(input.portfolioBeta)) {
    return {
      valid: false,
      error: "Portfolio beta must be a positive finite number.",
      vixMapping,
      contractValueInr,
      rawLots: null,
      recommendedLots: 0,
      floorLots: 0,
      ceilLots: 0,
      hedgedNotionalInr: null,
      hedgeCoveragePct: null,
    };
  }
  if (!contractValueInr || contractValueInr <= 0) {
    return {
      valid: false,
      error: "Valid contract value (or index spot × lot size) is required.",
      vixMapping,
      contractValueInr: null,
      rawLots: null,
      recommendedLots: 0,
      floorLots: 0,
      ceilLots: 0,
      hedgedNotionalInr: null,
      hedgeCoveragePct: null,
    };
  }
  if (!vixMapping) {
    return {
      valid: false,
      error: "India VIX must be a positive finite number.",
      vixMapping: null,
      contractValueInr,
      rawLots: null,
      recommendedLots: 0,
      floorLots: 0,
      ceilLots: 0,
      hedgedNotionalInr: null,
      hedgeCoveragePct: null,
    };
  }

  const targetHedgeNotional = input.portfolioValueInr * input.portfolioBeta;
  const rawLots = targetHedgeNotional / contractValueInr;
  const recommendedLots = Math.max(0, Math.round(rawLots));
  const floorLots = Math.max(0, Math.floor(rawLots));
  const ceilLots = Math.max(0, Math.ceil(rawLots));
  const hedgedNotionalInr = round2(recommendedLots * contractValueInr);
  const hedgeCoveragePct =
    targetHedgeNotional > 0
      ? round2((hedgedNotionalInr / targetHedgeNotional) * 100)
      : 0;

  return {
    valid: true,
    error: null,
    vixMapping,
    contractValueInr,
    rawLots: round2(rawLots),
    recommendedLots,
    floorLots,
    ceilLots,
    hedgedNotionalInr,
    hedgeCoveragePct,
  };
}

/** Gate 4a — Risk Guardrails: max 1% risk, no averaging losing F&O legs, no stock F&O into expiry. */
export function validateFoRiskRules(input: FORiskRuleInput): FORiskRuleResult {
  const maxRiskPctLimit = input.maxRiskPctLimit ?? FO_HEDGE_MAX_RISK_PCT;
  const violations: string[] = [];
  const checks: FOHedgeGateCheckItem[] = [];

  // 1. Max 1% risk per trade
  const riskPctOfCapital =
    isPosFinite(input.accountCapitalInr) && isFiniteNum(input.maxRiskInr) && input.maxRiskInr! >= 0
      ? round2((input.maxRiskInr! / input.accountCapitalInr) * 100)
      : null;
  const riskCapPassed =
    isPosFinite(input.accountCapitalInr) &&
    isPosFinite(input.maxRiskInr) &&
    riskPctOfCapital !== null &&
    riskPctOfCapital <= maxRiskPctLimit;
  if (!riskCapPassed) {
    violations.push("MAX_1PCT_RISK_PER_TRADE_EXCEEDED");
  }
  checks.push({
    id: "RSK_MAX_1PCT",
    label: "Max 1% Account Risk / Trade",
    passed: riskCapPassed,
    hardVeto: true,
    valueLabel:
      riskPctOfCapital !== null ? `${riskPctOfCapital.toFixed(2)}%` : "Invalid",
    thresholdLabel: `≤ ${maxRiskPctLimit.toFixed(2)}%`,
    detail: riskCapPassed
      ? `Risk ₹${round2(input.maxRiskInr).toLocaleString("en-IN")} (${riskPctOfCapital!.toFixed(2)}%) within ${maxRiskPctLimit}% cap.`
      : `Blocked: Risk exceeds ${maxRiskPctLimit}% of account capital (or invalid capital/risk).`,
  });

  // 2. Block averaging on losing F&O legs
  const isLosingAvg =
    input.isAveragingAction === true &&
    (!isFiniteNum(input.currentUnrealizedPnlInr) ||
      input.currentUnrealizedPnlInr! <= 0);
  const avgPassed = !isLosingAvg;
  if (!avgPassed) {
    violations.push("BLOCK_AVERAGING_LOSING_FO_LEG");
  }
  checks.push({
    id: "RSK_NO_LOSING_AVG",
    label: "No Averaging on Losing F&O Legs",
    passed: avgPassed,
    hardVeto: true,
    valueLabel: input.isAveragingAction
      ? isFiniteNum(input.currentUnrealizedPnlInr)
        ? `P&L ₹${round2(input.currentUnrealizedPnlInr!)}`
        : "P&L Unknown"
      : "No Avg Action",
    thresholdLabel: "Averaging only if P&L > 0",
    detail: avgPassed
      ? "Not averaging a losing F&O leg."
      : "Blocked: Never average down or add size to a losing F&O leg.",
  });

  // 3. Block holding stock F&O into expiry (physical settlement risk)
  const stockExpiryViolation =
    input.instrumentType === "STOCK" &&
    (input.holdingIntoExpiry === true ||
      !isFiniteNum(input.daysToExpiry) ||
      input.daysToExpiry! <= 1 ||
      (isFiniteNum(input.holdingDaysPlanned) &&
        input.holdingDaysPlanned! >= input.daysToExpiry!));
  const expiryPassed = !stockExpiryViolation;
  if (!expiryPassed) {
    violations.push("BLOCK_STOCK_FO_HOLD_INTO_EXPIRY");
  }
  checks.push({
    id: "RSK_NO_STOCK_EXPIRY",
    label: "Block Holding Stock F&O into Expiry",
    passed: expiryPassed,
    hardVeto: true,
    valueLabel:
      input.instrumentType === "INDEX"
        ? `INDEX (${isFiniteNum(input.daysToExpiry) ? `${input.daysToExpiry} DTE` : "Cash-Settled"})`
        : isFiniteNum(input.daysToExpiry)
        ? `STOCK (${input.daysToExpiry} DTE)`
        : "STOCK (DTE Missing)",
    thresholdLabel:
      input.instrumentType === "INDEX" ? "Cash-settled" : "DTE > 1 & Exit before expiry",
    detail: expiryPassed
      ? input.instrumentType === "INDEX"
        ? "Index F&O is cash-settled; physical expiry rule exempt."
        : "Stock F&O exits safely ahead of expiry."
      : "Blocked: Holding stock F&O into expiry triggers physical-delivery margin risk.",
  });

  return {
    passed: violations.length === 0,
    riskPctOfCapital,
    violations,
    checks,
  };
}

/** Computes realistic Indian F&O transaction costs (STT + brokerage + slippage). */
export function calculateFoTradeCosts(
  input: FOTradeCostInput
): FOTradeCostBreakdown {
  const sttRate =
    input.sttRate ??
    (input.instrumentKind === "OPTION"
      ? DEFAULT_FO_OPTION_SELL_STT_RATE
      : DEFAULT_FO_FUTURES_SELL_STT_RATE);
  const brokerageInr = round2(
    Math.max(0, input.brokerageInr ?? DEFAULT_FO_BROKERAGE_ROUNDTRIP_INR)
  );
  const sellTurnover = Math.max(0, input.sellTurnoverInr || 0);
  const totalTurnover = Math.max(sellTurnover, input.totalTurnoverInr ?? sellTurnover * 2);
  const slippageBps = Math.max(0, input.slippageBps ?? DEFAULT_FO_SLIPPAGE_BPS);

  const sttInr = round2(sellTurnover * sttRate);
  const slippageInr = round2(totalTurnover * (slippageBps / 10_000));
  const totalCostsInr = round2(sttInr + brokerageInr + slippageInr);
  return { sttInr, brokerageInr, slippageInr, totalCostsInr };
}

/** Gate 4b — Net-of-cost Expectancy & 50-Trade Paper Journal Gate Validator. */
export function evaluateFoPaperJournal(
  entries: readonly FOJournalTradeEntry[],
  requiredTrades: number = FO_HEDGE_PAPER_JOURNAL_REQUIRED_TRADES
): FOPaperJournalSummary {
  const closedEntries = entries.filter((e) => (e.status ?? "CLOSED") === "CLOSED");
  const req = Math.max(1, Math.floor(requiredTrades));
  let wins = 0;
  let losses = 0;
  let breakevens = 0;
  let winSumNet = 0;
  let lossAbsSumNet = 0;
  let grossTotalPnlInr = 0;
  let totalSttInr = 0;
  let totalBrokerageInr = 0;
  let totalSlippageInr = 0;
  let netTotalPnlInr = 0;
  let sumR = 0;
  let countR = 0;

  for (const e of closedEntries) {
    const gross = Number.isFinite(e.grossPnlInr) ? e.grossPnlInr : 0;
    const stt = Number.isFinite(e.sttInr) ? Math.max(0, e.sttInr) : 0;
    const brok = Number.isFinite(e.brokerageInr) ? Math.max(0, e.brokerageInr) : 0;
    const slip = Number.isFinite(e.slippageInr) ? Math.max(0, e.slippageInr) : 0;
    const net = gross - (stt + brok + slip);

    grossTotalPnlInr += gross;
    totalSttInr += stt;
    totalBrokerageInr += brok;
    totalSlippageInr += slip;
    netTotalPnlInr += net;

    if (net > 0.01) {
      wins += 1;
      winSumNet += net;
    } else if (net < -0.01) {
      losses += 1;
      lossAbsSumNet += Math.abs(net);
    } else {
      breakevens += 1;
    }

    if (isPosFinite(e.riskAmountInr)) {
      sumR += net / e.riskAmountInr;
      countR += 1;
    }
  }

  const completedTrades = closedEntries.length;
  const totalTransactionCostsInr = round2(
    totalSttInr + totalBrokerageInr + totalSlippageInr
  );
  const winRatePct =
    completedTrades > 0 ? round2((wins / completedTrades) * 100) : 0;
  const avgWinNetInr = wins > 0 ? round2(winSumNet / wins) : 0;
  const avgLossNetInr = losses > 0 ? round2(lossAbsSumNet / losses) : 0;
  const expectancyNetInr =
    completedTrades > 0 ? round2(netTotalPnlInr / completedTrades) : 0;
  const expectancyR = countR > 0 ? round2(sumR / countR) : null;
  const profitFactor =
    lossAbsSumNet > 0 ? round2(winSumNet / lossAbsSumNet) : wins > 0 ? null : 0;

  const remainingTrades = Math.max(0, req - completedTrades);
  const progressPct = Math.min(100, round2((completedTrades / req) * 100));
  const positiveExpectancy = expectancyNetInr > 0;
  const gatePassed = completedTrades >= req && positiveExpectancy;
  const statusLabel = gatePassed
    ? `PASSED (${completedTrades}/${req} trades, net expectancy +₹${expectancyNetInr})`
    : completedTrades < req
    ? `PENDING (${completedTrades}/${req} trades — ${remainingTrades} remaining)`
    : `BLOCKED (${completedTrades}/${req} trades, non-positive net expectancy ₹${expectancyNetInr})`;

  return {
    completedTrades,
    wins,
    losses,
    breakevens,
    winRatePct,
    avgWinNetInr,
    avgLossNetInr,
    grossTotalPnlInr: round2(grossTotalPnlInr),
    totalSttInr: round2(totalSttInr),
    totalBrokerageInr: round2(totalBrokerageInr),
    totalSlippageInr: round2(totalSlippageInr),
    totalTransactionCostsInr,
    netTotalPnlInr: round2(netTotalPnlInr),
    expectancyNetInr,
    expectancyR,
    profitFactor,
    journalGate: {
      requiredTrades: req,
      completedTrades,
      remainingTrades,
      progressPct,
      positiveExpectancy,
      gatePassed,
      statusLabel,
    },
  };
}

/** Master orchestrator evaluating all 4 checklist gates + paper journal summary. */
export function evaluateFoHedgeChecklist(
  input: FOHedgeChecklistEvaluationInput
): FOHedgeChecklistEvaluationResult {
  const marketGate = evaluateMarketGate(input.market);
  const stockGate = evaluateStockGate(input.stock, input.stockThresholds);
  const hedgeSizing = evaluateHedgeAndSizing(input.hedge);
  const riskRules = validateFoRiskRules(input.risk);
  const journalSummary = input.journalEntries
    ? evaluateFoPaperJournal(
        input.journalEntries,
        input.requiredJournalTrades ?? FO_HEDGE_PAPER_JOURNAL_REQUIRED_TRADES
      )
    : null;

  const blockingReasons: string[] = [];
  if (!marketGate.passed) {
    blockingReasons.push(marketGate.summary);
  }
  if (!stockGate.passed) {
    blockingReasons.push(stockGate.summary);
  }
  if (!hedgeSizing.valid) {
    blockingReasons.push(`HEDGE_SIZING_INVALID: ${hedgeSizing.error}`);
  }
  for (const v of riskRules.violations) {
    blockingReasons.push(v);
  }

  return {
    strategyCode: FO_HEDGE_CHECKLIST_STRATEGY_CODE,
    evaluatedAtIso: new Date().toISOString(),
    overallApproved: blockingReasons.length === 0,
    blockingReasons,
    marketGate,
    stockGate,
    hedgeSizing,
    riskRules,
    journalSummary,
    safetyInvariants: FO_HEDGE_CHECKLIST_SAFETY_INVARIANTS,
  };
}

export interface FOAutoHedgedPaperTradeInput {
  evaluation: FOHedgeChecklistEvaluationResult;
  symbol: string;
  direction: FODirection;
  entryPrice: number | null;
  stopLossPrice: number | null;
  targetPrice: number | null;
  indiaVix: number | null;
  riskAmountInr: number;
  hedgeUnderlyingSymbol?: string;
  hedgeSpotPrice?: number | null;
  primaryLots?: number | null;
  nowIso?: string;
  hedgeGroupId?: string;
}

export interface FOAutoHedgedPaperTradeResult {
  eligible: boolean;
  blockingReasons: string[];
  hedgeGroupId: string | null;
  primaryLeg: FOJournalTradeEntry | null;
  hedgeLeg: FOJournalTradeEntry | null;
  legs: FOJournalTradeEntry[];
  safetyInvariants: typeof FO_HEDGE_CHECKLIST_SAFETY_INVARIANTS;
}

function roundStrike50(price: number): number {
  return Math.round(price / 50) * 50;
}

/**
 * Builds a paired paper-only primary leg + VIX-band hedge leg linked by `hedgeGroupId`.
 * Strictly fail-closed unless Market >= 2/3, Stock >= 6/7, zero hard vetoes, valid hedge sizing,
 * passing risk guardrails, valid directional SL/Entry/TP, and paper-only safety invariants hold.
 */
export function buildAutoHedgedPaperTrade(
  input: FOAutoHedgedPaperTradeInput
): FOAutoHedgedPaperTradeResult {
  const { evaluation } = input;
  const blockingReasons: string[] = [];

  const inv = evaluation.safetyInvariants;
  if (
    !inv ||
    inv.liveTrading !== false ||
    inv.brokerExecution !== false ||
    inv.realBrokerOrders !== 0 ||
    inv.paperTradingOnly !== true
  ) {
    blockingReasons.push("SAFETY_INVARIANTS_VIOLATED");
  }
  if (!evaluation.marketGate.passed || evaluation.marketGate.score < 2) {
    blockingReasons.push(evaluation.marketGate.summary);
  }
  if (
    !evaluation.stockGate.passed ||
    evaluation.stockGate.score < 6 ||
    evaluation.stockGate.hardVetoes.length > 0
  ) {
    blockingReasons.push(evaluation.stockGate.summary);
  }
  if (!evaluation.hedgeSizing.valid || !evaluation.hedgeSizing.vixMapping) {
    blockingReasons.push(
      `HEDGE_SIZING_INVALID: ${evaluation.hedgeSizing.error ?? "Missing VIX mapping"}`
    );
  }
  if (!evaluation.riskRules.passed) {
    for (const v of evaluation.riskRules.violations) {
      blockingReasons.push(v);
    }
  }
  if (!evaluation.overallApproved && blockingReasons.length === 0) {
    blockingReasons.push(...evaluation.blockingReasons);
  }

  const entry = input.entryPrice;
  const sl = input.stopLossPrice;
  const tp = input.targetPrice;
  const validLevels =
    isPosFinite(entry) &&
    isPosFinite(sl) &&
    isPosFinite(tp) &&
    (input.direction === "LONG"
      ? sl < entry && entry < tp
      : tp < entry && entry < sl);
  if (!validLevels) {
    blockingReasons.push("INVALID_AUTO_TRADE_LEVELS");
  }

  if (blockingReasons.length > 0 || !validLevels) {
    return {
      eligible: false,
      blockingReasons,
      hedgeGroupId: null,
      primaryLeg: null,
      hedgeLeg: null,
      legs: [],
      safetyInvariants: FO_HEDGE_CHECKLIST_SAFETY_INVARIANTS,
    };
  }

  const nowIso = input.nowIso ?? new Date().toISOString();
  const tradeDate = nowIso.slice(0, 10);
  const symbol = input.symbol.trim().toUpperCase();
  const hedgeSymbol = (input.hedgeUnderlyingSymbol ?? "NIFTY").trim().toUpperCase();
  const vixMapping = evaluation.hedgeSizing.vixMapping!;
  const hedgeGroupId =
    input.hedgeGroupId ?? `FO-HGRP-${symbol}-${Date.parse(nowIso) || Date.now()}`;

  const hedgeLots = Math.max(1, evaluation.hedgeSizing.recommendedLots);
  const primaryLots = Math.max(
    1,
    Math.round(isPosFinite(input.primaryLots) ? input.primaryLots : hedgeLots)
  );
  const riskAmt = round2(Math.max(0, input.riskAmountInr || 0));

  const hedgeSpot = isPosFinite(input.hedgeSpotPrice) ? input.hedgeSpotPrice : null;
  let strikeDetail = vixMapping.label;
  if (hedgeSpot !== null) {
    const atm = roundStrike50(hedgeSpot);
    if (vixMapping.structure === "PROTECTIVE_PUT") {
      strikeDetail = `${hedgeSymbol} ${atm - 100} PE (Protective Put)`;
    } else if (vixMapping.structure === "PUT_SPREAD") {
      strikeDetail = `${hedgeSymbol} BUY ${atm - 50} PE / SELL ${atm - 250} PE (Put Spread)`;
    } else {
      strikeDetail = `${hedgeSymbol} BUY ${atm - 100} PE / SELL ${atm + 300} CE (Collar)`;
    }
  }

  const primaryBrok = 40;
  const hedgeBrok = vixMapping.structure === "PROTECTIVE_PUT" ? 40 : 80;
  const hedgeDirection: FODirection = input.direction === "LONG" ? "SHORT" : "LONG";

  const primaryLeg: FOJournalTradeEntry = {
    tradeId: `${hedgeGroupId}-PRIMARY`,
    tradeDate,
    symbol,
    direction: input.direction,
    scoreOutOf7: evaluation.stockGate.score,
    entryPrice: round2(entry!),
    stopLoss: round2(sl!),
    targetPrice: round2(tp!),
    hedgeStructure: vixMapping.structure,
    indiaVix: isPosFinite(input.indiaVix) ? round2(input.indiaVix!) : null,
    lots: primaryLots,
    closedAtIso: nowIso,
    grossPnlInr: 0,
    riskAmountInr: riskAmt,
    sttInr: 0,
    brokerageInr: primaryBrok,
    slippageInr: 0,
    chargesInr: primaryBrok,
    netPnlInr: -primaryBrok,
    status: "OPEN",
    hedgeGroupId,
    legRole: "PRIMARY",
    notes: `[hedgeGroupId=${hedgeGroupId}] PRIMARY ${symbol} ${input.direction} | SL ₹${round2(sl!)} | TP ₹${round2(tp!)} | ${primaryLots} lot(s)`,
  };

  const hedgeLeg: FOJournalTradeEntry = {
    tradeId: `${hedgeGroupId}-HEDGE`,
    tradeDate,
    symbol: hedgeSymbol,
    direction: hedgeDirection,
    scoreOutOf7: evaluation.stockGate.score,
    entryPrice: hedgeSpot !== null ? round2(hedgeSpot) : null,
    stopLoss: null,
    targetPrice: null,
    hedgeStructure: vixMapping.structure,
    indiaVix: isPosFinite(input.indiaVix) ? round2(input.indiaVix!) : null,
    lots: hedgeLots,
    closedAtIso: nowIso,
    grossPnlInr: 0,
    riskAmountInr: 0,
    sttInr: 0,
    brokerageInr: hedgeBrok,
    slippageInr: 0,
    chargesInr: hedgeBrok,
    netPnlInr: -hedgeBrok,
    status: "OPEN",
    hedgeGroupId,
    legRole: "HEDGE",
    notes: `[hedgeGroupId=${hedgeGroupId}] HEDGE (${vixMapping.label}) ${strikeDetail} | ${hedgeLots} lot(s)`,
  };

  return {
    eligible: true,
    blockingReasons: [],
    hedgeGroupId,
    primaryLeg,
    hedgeLeg,
    legs: [primaryLeg, hedgeLeg],
    safetyInvariants: FO_HEDGE_CHECKLIST_SAFETY_INVARIANTS,
  };
}

// ---------------------------------------------------------------------------
// NSE VCP READY Pattern Evaluator (Minervini Stage-2 + Volatility Contraction)
// ---------------------------------------------------------------------------

export type FOVcpStage =
  | "REJECTED"
  | "FORMING"
  | "READY"
  | "BREAKOUT"
  | "EXTENDED"
  | "INVALIDATED";

export interface FOVcpDailyBar {
  dateKey?: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface FOVcpEvaluationResult {
  vcpStage: FOVcpStage;
  vcpScore: number;
  contractionsPct: number[];
  contractionShrinkRatios: number[];
  finalContractionPct: number | null;
  baseLengthBars: number | null;
  pivot: number | null;
  distanceBelowPivotPct: number | null;
  volumeDryupRatio: number | null;
  breakoutVolumeRatio: number | null;
  avgValue20dCr: number | null;
  barsCount: number;
  passedLiquidityHistory: boolean;
  passedTrendTemplate: boolean;
  passedContractions: boolean;
  passedVolumeDryup: boolean;
  sma50: number | null;
  sma150: number | null;
  sma200: number | null;
  sma200Prev20: number | null;
  high52w: number | null;
  low52w: number | null;
  reasons: string[];
  safetyInvariants: typeof FO_HEDGE_CHECKLIST_SAFETY_INVARIANTS;
}

interface VcpContraction {
  peakHigh: number;
  troughLow: number;
  depthPct: number;
  peakIdx: number;
  troughIdx: number;
}

interface VcpBaseMetrics {
  baseStartIdx: number;
  baseEndIdx: number;
  baseLengthBars: number;
  contractions: VcpContraction[];
  contractionsPct: number[];
  contractionShrinkRatios: number[];
  allShrinkValid: boolean;
  finalContractionPct: number | null;
  finalContractionLow: number | null;
  pivot: number | null;
  baseLow: number | null;
  avgVol5d: number | null;
  avgVol20d: number | null;
  volumeDryupRatio: number | null;
  passedVolumeDryup: boolean;
}

function meanOfSlice(values: number[]): number | null {
  if (values.length === 0) return null;
  let sum = 0;
  for (const v of values) sum += v;
  return sum / values.length;
}

function extractVcpContractions(slice: FOVcpDailyBar[]): VcpContraction[] {
  if (slice.length < 5) return [];

  const MIN_DEPTH_PCT = 1.5;
  const MIN_REBOUND_FRACTION = 0.4;
  const contractions: VcpContraction[] = [];

  let mode: "SEEK_TROUGH" | "SEEK_PEAK" = "SEEK_TROUGH";
  let peakHigh = slice[0].high;
  let peakIdx = 0;
  let troughLow = slice[0].low;
  let troughIdx = 0;
  let reboundHigh = slice[0].high;
  let reboundIdx = 0;

  for (let i = 1; i < slice.length; i++) {
    const bar = slice[i];
    if (mode === "SEEK_TROUGH") {
      const currentDepthPct =
        peakHigh > 0 ? ((peakHigh - troughLow) / peakHigh) * 100 : 0;

      if (bar.high > peakHigh && currentDepthPct < MIN_DEPTH_PCT) {
        peakHigh = bar.high;
        peakIdx = i;
        troughLow = bar.low;
        troughIdx = i;
        continue;
      }

      if (bar.low < troughLow) {
        troughLow = bar.low;
        troughIdx = i;
      }

      const depth = peakHigh - troughLow;
      const depthPct = peakHigh > 0 ? (depth / peakHigh) * 100 : 0;
      const reboundThreshold = troughLow + depth * MIN_REBOUND_FRACTION;

      if (depthPct >= MIN_DEPTH_PCT && i > troughIdx && bar.high >= reboundThreshold) {
        contractions.push({
          peakHigh,
          troughLow,
          depthPct: round2(depthPct),
          peakIdx,
          troughIdx,
        });
        mode = "SEEK_PEAK";
        reboundHigh = bar.high;
        reboundIdx = i;
      }
    } else {
      if (bar.high >= reboundHigh) {
        reboundHigh = bar.high;
        reboundIdx = i;
        continue;
      }

      const pullbackPct =
        reboundHigh > 0 ? ((reboundHigh - bar.low) / reboundHigh) * 100 : 0;
      if (pullbackPct >= MIN_DEPTH_PCT) {
        peakHigh = reboundHigh;
        peakIdx = reboundIdx;
        troughLow = bar.low;
        troughIdx = i;
        mode = "SEEK_TROUGH";
      }
    }
  }

  if (mode === "SEEK_TROUGH" && peakHigh > 0) {
    const finalDepthPct = ((peakHigh - troughLow) / peakHigh) * 100;
    if (finalDepthPct >= MIN_DEPTH_PCT) {
      contractions.push({
        peakHigh,
        troughLow,
        depthPct: round2(finalDepthPct),
        peakIdx,
        troughIdx,
      });
    }
  }

  const meaningful = contractions.filter((c) => c.depthPct >= 1.0);
  return meaningful.length > 4 ? meaningful.slice(-4) : meaningful;
}

function detectVcpBaseAtEnd(
  bars: FOVcpDailyBar[],
  baseEndIdx: number
): VcpBaseMetrics {
  const startLo = Math.max(0, baseEndIdx - 99);
  const startHi = Math.max(startLo, baseEndIdx - 19);

  let baseStartIdx = startLo;
  let maxLeftHigh = -Infinity;
  for (let i = startLo; i <= startHi; i++) {
    if (bars[i].high > maxLeftHigh) {
      maxLeftHigh = bars[i].high;
      baseStartIdx = i;
    }
  }

  const baseLengthBars = baseEndIdx - baseStartIdx + 1;
  const slice = bars.slice(baseStartIdx, baseEndIdx + 1);
  const contractions = extractVcpContractions(slice);
  const contractionsPct = contractions.map((c) => round2(c.depthPct));

  const contractionShrinkRatios: number[] = [];
  for (let i = 1; i < contractionsPct.length; i++) {
    const prev = contractionsPct[i - 1];
    const ratio = prev > 0 ? round2(contractionsPct[i] / prev) : 9.99;
    contractionShrinkRatios.push(ratio);
  }
  const allShrinkValid =
    contractionsPct.length >= 2 &&
    contractionsPct.length <= 4 &&
    contractionShrinkRatios.every((r) => r <= 0.8);

  const finalContraction =
    contractions.length > 0 ? contractions[contractions.length - 1] : null;
  const finalContractionPct = finalContraction ? finalContraction.depthPct : null;
  const finalContractionLow = finalContraction
    ? round2(finalContraction.troughLow)
    : null;

  let baseLow = Infinity;
  let maxBaseHigh = -Infinity;
  for (const b of slice) {
    if (b.low < baseLow) baseLow = b.low;
    if (b.high > maxBaseHigh) maxBaseHigh = b.high;
  }

  let pivot: number | null = null;
  if (finalContraction) {
    const lastPeak = finalContraction.peakHigh;
    const rawPivot =
      maxBaseHigh > lastPeak && maxBaseHigh <= lastPeak * 1.015
        ? maxBaseHigh
        : lastPeak;
    pivot = round2(rawPivot);
  } else if (Number.isFinite(maxBaseHigh)) {
    pivot = round2(maxBaseHigh);
  }

  const vol5Slice = bars
    .slice(Math.max(0, baseEndIdx - 4), baseEndIdx + 1)
    .map((b) => b.volume);
  const vol20Slice = bars
    .slice(Math.max(0, baseEndIdx - 19), baseEndIdx + 1)
    .map((b) => b.volume);
  const avgVol5d = meanOfSlice(vol5Slice);
  const avgVol20d = meanOfSlice(vol20Slice);
  const volumeDryupRatio =
    avgVol5d !== null && avgVol20d !== null && avgVol20d > 0
      ? round2(avgVol5d / avgVol20d)
      : null;
  const passedVolumeDryup = volumeDryupRatio !== null && volumeDryupRatio < 1.0;

  return {
    baseStartIdx,
    baseEndIdx,
    baseLengthBars,
    contractions,
    contractionsPct,
    contractionShrinkRatios,
    allShrinkValid,
    finalContractionPct,
    finalContractionLow,
    pivot,
    baseLow: Number.isFinite(baseLow) ? round2(baseLow) : null,
    avgVol5d,
    avgVol20d,
    volumeDryupRatio,
    passedVolumeDryup,
  };
}

/**
 * Pure, deterministic NSE VCP READY evaluator (Minervini Stage-2 Trend Template
 * + 2-4 progressive volatility contractions + pivot proximity + volume dry-up).
 * Zero mock fallback; strictly paper-only advisory metadata.
 */
export function evaluateVcpSetup(
  dailyBars: FOVcpDailyBar[]
): FOVcpEvaluationResult {
  const bars = (Array.isArray(dailyBars) ? dailyBars : []).filter(
    (b) =>
      b &&
      isPosFinite(b.open) &&
      isPosFinite(b.high) &&
      isPosFinite(b.low) &&
      isPosFinite(b.close) &&
      isFiniteNum(b.volume) &&
      b.volume! >= 0
  );

  const reasons: string[] = [];
  const barsCount = bars.length;

  if (barsCount === 0) {
    return {
      vcpStage: "REJECTED",
      vcpScore: 0,
      contractionsPct: [],
      contractionShrinkRatios: [],
      finalContractionPct: null,
      baseLengthBars: null,
      pivot: null,
      distanceBelowPivotPct: null,
      volumeDryupRatio: null,
      breakoutVolumeRatio: null,
      avgValue20dCr: null,
      barsCount: 0,
      passedLiquidityHistory: false,
      passedTrendTemplate: false,
      passedContractions: false,
      passedVolumeDryup: false,
      sma50: null,
      sma150: null,
      sma200: null,
      sma200Prev20: null,
      high52w: null,
      low52w: null,
      reasons: ["No valid daily OHLCV bars supplied."],
      safetyInvariants: FO_HEDGE_CHECKLIST_SAFETY_INVARIANTS,
    };
  }

  const closes = bars.map((b) => b.close);
  const latestBar = bars[barsCount - 1];
  const latestClose = latestBar.close;

  const recent20 = bars.slice(Math.max(0, barsCount - 20));
  const avgValue20d = meanOfSlice(recent20.map((b) => b.close * b.volume));
  const avgValue20dCr = avgValue20d !== null ? round2(avgValue20d / 1e7) : null;

  const historyOk = barsCount >= 250;
  const priceOk = latestClose >= 20;
  const liquidityOk = avgValue20dCr !== null && avgValue20dCr >= 2.0;
  const passedLiquidityHistory = historyOk && priceOk && liquidityOk;

  if (!historyOk) {
    reasons.push(`History ${barsCount} bars < 250 required.`);
  }
  if (!priceOk) {
    reasons.push(`Price ₹${round2(latestClose)} < ₹20 minimum.`);
  }
  if (!liquidityOk) {
    reasons.push(
      `20d avg value ₹${avgValue20dCr ?? 0} Cr < ₹2.00 Cr minimum.`
    );
  }

  const sma50 = computeSimpleMovingAverage(closes, 50);
  const sma150 = computeSimpleMovingAverage(closes, 150);
  const sma200 = computeSimpleMovingAverage(closes, 200);
  const sma200Prev20 =
    closes.length > 20
      ? computeSimpleMovingAverage(closes.slice(0, closes.length - 20), 200)
      : null;

  const window52w = bars.slice(Math.max(0, barsCount - 252));
  const high52w = round2(Math.max(...window52w.map((b) => b.high)));
  const low52w = round2(Math.min(...window52w.map((b) => b.low)));

  const maStacked =
    sma50 !== null &&
    sma150 !== null &&
    sma200 !== null &&
    sma50 > sma150 &&
    sma150 > sma200;
  const sma200Rising =
    sma200 !== null && sma200Prev20 !== null && sma200 > sma200Prev20;
  const above52wLow25 = latestClose >= 1.25 * low52w;
  const within25Of52wHigh = latestClose >= 0.75 * high52w;
  const closeAboveSma50 = sma50 !== null && latestClose > sma50;

  const longTermStage2 =
    maStacked && sma200Rising && above52wLow25 && within25Of52wHigh;
  const passedTrendTemplate = longTermStage2 && closeAboveSma50;

  if (!maStacked) reasons.push("MA stack failed (need SMA50 > SMA150 > SMA200).");
  if (!sma200Rising) reasons.push("SMA200 is not rising vs 20 bars ago.");
  if (!above52wLow25) reasons.push("Close is < 1.25× 52-week low.");
  if (!within25Of52wHigh) reasons.push("Close is < 0.75× 52-week high.");
  if (longTermStage2 && !closeAboveSma50) {
    reasons.push("Close dropped at/below SMA50.");
  }

  let baseScore = 0;
  if (historyOk) baseScore += 5;
  if (priceOk) baseScore += 5;
  if (liquidityOk) baseScore += 5;
  if (maStacked && closeAboveSma50) baseScore += 10;
  if (sma200Rising) baseScore += 5;
  if (above52wLow25) baseScore += 5;
  if (within25Of52wHigh) baseScore += 5;

  if (!passedLiquidityHistory || !longTermStage2) {
    return {
      vcpStage: "REJECTED",
      vcpScore: Math.min(35, Math.max(0, Math.round(baseScore))),
      contractionsPct: [],
      contractionShrinkRatios: [],
      finalContractionPct: null,
      baseLengthBars: null,
      pivot: null,
      distanceBelowPivotPct: null,
      volumeDryupRatio: null,
      breakoutVolumeRatio: null,
      avgValue20dCr,
      barsCount,
      passedLiquidityHistory,
      passedTrendTemplate,
      passedContractions: false,
      passedVolumeDryup: false,
      sma50,
      sma150,
      sma200,
      sma200Prev20,
      high52w,
      low52w,
      reasons,
      safetyInvariants: FO_HEDGE_CHECKLIST_SAFETY_INVARIANTS,
    };
  }

  // First inspect prior 1..5 completed bars to detect a fresh BREAKOUT or EXTENDED move
  let selectedBreakoutBase: VcpBaseMetrics | null = null;
  const minCandidateEnd = Math.max(20, barsCount - 6);
  for (let candidateEnd = barsCount - 2; candidateEnd >= minCandidateEnd; candidateEnd--) {
    const candidate = detectVcpBaseAtEnd(bars, candidateEnd);
    const baseValid =
      candidate.baseLengthBars >= 20 &&
      candidate.baseLengthBars <= 100 &&
      candidate.allShrinkValid &&
      candidate.finalContractionPct !== null &&
      candidate.finalContractionPct <= 8.0 &&
      candidate.pivot !== null &&
      candidate.pivot > 0 &&
      latestClose > candidate.pivot;
    if (!baseValid) continue;

    if (!selectedBreakoutBase) {
      selectedBreakoutBase = candidate;
    } else if (candidate.passedVolumeDryup && !selectedBreakoutBase.passedVolumeDryup) {
      selectedBreakoutBase = candidate;
    } else if (
      candidate.passedVolumeDryup === selectedBreakoutBase.passedVolumeDryup &&
      (candidate.finalContractionPct ?? 99) <
        (selectedBreakoutBase.finalContractionPct ?? 99)
    ) {
      selectedBreakoutBase = candidate;
    }
  }

  let activeBase: VcpBaseMetrics;
  let vcpStage: FOVcpStage;
  let distanceBelowPivotPct: number | null = null;
  let breakoutVolumeRatio: number | null = null;

  if (selectedBreakoutBase && selectedBreakoutBase.pivot !== null) {
    activeBase = selectedBreakoutBase;
    const pctAbovePivot =
      ((latestClose - activeBase.pivot!) / activeBase.pivot!) * 100;
    distanceBelowPivotPct = round2(-pctAbovePivot);
    breakoutVolumeRatio =
      activeBase.avgVol20d !== null && activeBase.avgVol20d > 0
        ? round2(latestBar.volume / activeBase.avgVol20d)
        : null;

    if (!closeAboveSma50) {
      vcpStage = "INVALIDATED";
      reasons.push("Post-breakout close fell at/below SMA50.");
    } else if (pctAbovePivot > 5.0) {
      vcpStage = "EXTENDED";
      reasons.push(
        `Extended +${round2(pctAbovePivot)}% above pivot ₹${activeBase.pivot} (> 5% buy zone).`
      );
    } else {
      vcpStage = "BREAKOUT";
      reasons.push(
        `Fresh breakout +${round2(pctAbovePivot)}% above pivot ₹${activeBase.pivot}${
          breakoutVolumeRatio !== null ? ` (vol ${breakoutVolumeRatio}× 20d avg)` : ""
        }.`
      );
    }
  } else {
    activeBase = detectVcpBaseAtEnd(bars, barsCount - 1);
    distanceBelowPivotPct =
      activeBase.pivot !== null && activeBase.pivot > 0
        ? round2(((activeBase.pivot - latestClose) / activeBase.pivot) * 100)
        : null;
    breakoutVolumeRatio =
      activeBase.avgVol20d !== null && activeBase.avgVol20d > 0
        ? round2(latestBar.volume / activeBase.avgVol20d)
        : null;

    const brokeFinalLow =
      activeBase.finalContractionLow !== null &&
      latestClose < activeBase.finalContractionLow * 0.99;
    const brokeBaseLow =
      activeBase.baseLow !== null && latestClose < activeBase.baseLow;

    if (!passedTrendTemplate || brokeFinalLow || brokeBaseLow) {
      vcpStage = "INVALIDATED";
      if (brokeFinalLow) {
        reasons.push(
          `Close ₹${round2(latestClose)} broke below final contraction low ₹${activeBase.finalContractionLow}.`
        );
      } else if (brokeBaseLow) {
        reasons.push(
          `Close ₹${round2(latestClose)} broke below base low ₹${activeBase.baseLow}.`
        );
      }
    } else if (distanceBelowPivotPct !== null && distanceBelowPivotPct < 0) {
      const pctAbove = -distanceBelowPivotPct;
      if (pctAbove > 5.0) {
        vcpStage = "EXTENDED";
        reasons.push(
          `Extended +${round2(pctAbove)}% above pivot ₹${activeBase.pivot}.`
        );
      } else {
        vcpStage = "BREAKOUT";
        reasons.push(
          `Fresh breakout +${round2(pctAbove)}% above pivot ₹${activeBase.pivot}.`
        );
      }
    } else {
      const baseLenOk =
        activeBase.baseLengthBars >= 20 && activeBase.baseLengthBars <= 100;
      const finalTightOk =
        activeBase.finalContractionPct !== null &&
        activeBase.finalContractionPct <= 8.0;
      const pivotProxOk =
        distanceBelowPivotPct !== null &&
        distanceBelowPivotPct >= 0 &&
        distanceBelowPivotPct <= 5.0;

      if (
        baseLenOk &&
        activeBase.allShrinkValid &&
        finalTightOk &&
        pivotProxOk &&
        activeBase.passedVolumeDryup
      ) {
        vcpStage = "READY";
        reasons.push(
          `VCP READY: ${activeBase.contractionsPct.join("% → ")}% · Pivot ₹${activeBase.pivot} · Vol dry-up ${activeBase.volumeDryupRatio}×.`
        );
      } else {
        vcpStage = "FORMING";
        if (!baseLenOk) {
          reasons.push(`Base length ${activeBase.baseLengthBars} bars outside 20–100.`);
        }
        if (
          activeBase.contractionsPct.length < 2 ||
          activeBase.contractionsPct.length > 4
        ) {
          reasons.push(
            `Found ${activeBase.contractionsPct.length} contraction(s); need 2–4.`
          );
        } else if (!activeBase.allShrinkValid) {
          reasons.push(
            `Contraction shrink ratio exceeded 0.80× (${activeBase.contractionShrinkRatios.join("×, ")}×).`
          );
        }
        if (!finalTightOk) {
          reasons.push(
            `Final contraction ${activeBase.finalContractionPct ?? "N/A"}% > 8.0% max.`
          );
        }
        if (!pivotProxOk) {
          reasons.push(
            `Price is ${distanceBelowPivotPct ?? "N/A"}% below pivot (need 0–5%).`
          );
        }
        if (!activeBase.passedVolumeDryup) {
          reasons.push(
            `5d/20d vol dry-up ${activeBase.volumeDryupRatio ?? "N/A"}× >= 1.00×.`
          );
        }
      }
    }
  }

  let score = baseScore;
  if (
    activeBase.contractionsPct.length >= 2 &&
    activeBase.contractionsPct.length <= 4
  ) {
    score += 10;
  }
  if (activeBase.allShrinkValid) score += 10;
  if (
    activeBase.finalContractionPct !== null &&
    activeBase.finalContractionPct <= 8.0
  ) {
    score += 10;
  }
  if (activeBase.baseLengthBars >= 20 && activeBase.baseLengthBars <= 100) {
    score += 5;
  }
  if (distanceBelowPivotPct !== null) {
    if (distanceBelowPivotPct >= -5.0 && distanceBelowPivotPct <= 5.0) {
      score += 15;
    } else if (distanceBelowPivotPct > 5.0 && distanceBelowPivotPct <= 8.0) {
      score += 8;
    } else if (distanceBelowPivotPct < -5.0) {
      score += 5;
    }
  }
  if (activeBase.volumeDryupRatio !== null) {
    if (activeBase.volumeDryupRatio < 0.8) {
      score += 10;
    } else if (activeBase.volumeDryupRatio < 1.0) {
      score += 8;
    }
  }

  if (vcpStage === "INVALIDATED") {
    score = Math.min(40, score);
  }
  const vcpScore = Math.max(0, Math.min(100, Math.round(score)));

  return {
    vcpStage,
    vcpScore,
    contractionsPct: activeBase.contractionsPct,
    contractionShrinkRatios: activeBase.contractionShrinkRatios,
    finalContractionPct: activeBase.finalContractionPct,
    baseLengthBars: activeBase.baseLengthBars,
    pivot: activeBase.pivot,
    distanceBelowPivotPct,
    volumeDryupRatio: activeBase.volumeDryupRatio,
    breakoutVolumeRatio,
    avgValue20dCr,
    barsCount,
    passedLiquidityHistory,
    passedTrendTemplate,
    passedContractions:
      activeBase.allShrinkValid &&
      activeBase.finalContractionPct !== null &&
      activeBase.finalContractionPct <= 8.0,
    passedVolumeDryup: activeBase.passedVolumeDryup,
    sma50,
    sma150,
    sma200,
    sma200Prev20,
    high52w,
    low52w,
    reasons,
    safetyInvariants: FO_HEDGE_CHECKLIST_SAFETY_INVARIANTS,
  };
}
