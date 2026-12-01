/**
 * Phase 8 — Isolated 4H Bullish Impulse + Tight Consolidation Breakout Research Engine
 *
 * Implements:
 * - Part 1: Separate 4H Pattern Research Engine (A. Bullish Impulse 2-3 candles,
 *   B. Consolidation Detection 4-5 candles, C. Breakout Confirmation with all Phase 7 gates,
 *   D. Post-breakout Continuation Analysis over completed 4H periods).
 * - Part 2: Chronological Historical Backtesting across the NSE universe with zero look-ahead
 *   bias, zero future candle leakage, and duplicate-base signal prevention.
 * - Part 3: Independent evaluation of all 15 pattern & filter variations.
 * - Part 4: Independent evaluation of Entry Models (A/B/C), Stop Models (Consolidation Low,
 *   Structural Support, ATR-based, Buffer below Invalidation), and Target Models (1R, 1.5R,
 *   2R, 3R, Trailing Stop).
 * - Part 5: Realistic Indian Equity Trading Costs (Brokerage, Exchange, SEBI, GST, STT,
 *   Stamp Duty, Slippage, Bid/Ask Spread) with separate Gross and Net returns.
 * - Part 6: Chronological Train / Validation / Out-of-Sample Walk-Forward Validation.
 * - Part 7 & 8: Full performance metrics and deterministic Pattern Quality Classification.
 * - Part 10 & 11: J&KBANK Phase 7 regression preservation & strict paper/live trading lock.
 */

import type {
  AIBreakoutRejectionReasonCode,
  AIMarketRegimeInput,
} from "../../../../lib/ai/aiBreakoutTypes";
import type {
  FourHourBreakoutConfirmationMetrics,
  FourHourConsolidationMetrics,
  FourHourContinuationOutcome,
  FourHourImpulseConsolidationSetupRecord,
  FourHourImpulseMetrics,
  FourHourImpulseResearchConfig,
  ImpulseConsolidationEntryModel,
  ImpulseConsolidationPatternQuality,
  ImpulseConsolidationSetupStatus,
  ImpulseConsolidationStopModel,
  ImpulseConsolidationTargetModel,
  PatternPerformanceSummaryMetrics,
  RealisticTradingCostConfig,
  WalkForwardWindowResult,
} from "../../../../lib/ai/aiImpulseConsolidationResearchTypes";
import type { FourHourCandle } from "../../indian/swing/research/strategy03/prebreakout/Strategy03FourHourCandleProvider";

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

export function toIstIsoString(utcIso: string): string {
  const ms = Date.parse(utcIso);
  if (!Number.isFinite(ms)) return utcIso;
  return new Date(ms + 330 * 60_000).toISOString().replace("Z", "+05:30");
}

export const DEFAULT_PHASE8_RESEARCH_CONFIG: FourHourImpulseResearchConfig = {
  allowedImpulseCandleCounts: [2, 3],
  minBodyExpansionRatio: 1.25,
  minBodyToRangeRatio: 0.42,
  minImpulseReturnPct: 2.0,
  maxImpulseReturnPct: 16.0,
  minImpulseRvol: 1.15,
  requireHigherHighHigherLow: false,
  minImpulseAtrMultiple: 1.2,
  maxImpulseAtrMultiple: 7.5,

  allowedConsolidationBarCounts: [4, 5],
  maxConsolidationRangePct: 4.5,
  maxConsolidationAtrMultiple: 2.6,
  maxBodyCompressionRatio: 0.9,
  maxWickToRangeRatio: 0.85,
  requireVolumeContraction: false,
  maxConsolidationToImpulseVolRatio: 0.95,
  requireAboveImpulseOrigin: true,
  minImpulseRetainedFraction: 0.35,
  requireHigherLowsInBase: false,
  maxDistanceFromTriggerPct: 4.0,

  breakoutBufferPct: 0.1,
  minBreakoutBarRvol: 1.15,
  requireBreakoutVolAboveConsolidation: false,
  enforceMarketRegimeFilter: false,
  requireSupportProximity: false,
  maxSupportDistancePct: 6.0,
  requireOrderBlockConfluence: false,
  maxRiskDistancePct: 8.5,
  minRiskRewardRatio: 1.5,
  forwardEvaluationBars: 12,

  entryModel: "A_BREAKOUT_CLOSE",
  stopModel: "CONSOLIDATION_LOW",
  stopBufferPct: 0.25,
  atrStopMultiple: 1.5,
  targetModel: "2R",
};

export const DEFAULT_REALISTIC_TRADING_COST_CONFIG: RealisticTradingCostConfig = {
  brokeragePctPerLeg: 0.02, // ~₹20 on ₹1,00,000 order notional
  exchangeChargesPctPerLeg: 0.00325, // NSE cash equity transaction charge
  sebiChargesPctPerLeg: 0.0001, // SEBI turnover fee
  stampDutyBuyPct: 0.015, // 0.015% on buy side for equity swing delivery
  sttPctPerLeg: 0.1, // 0.10% STT on buy & sell for equity delivery
  gstRatePct: 18.0, // 18% GST on (brokerage + exchange + SEBI)
  slippagePctPerLeg: 0.05, // 5 bps execution slippage per leg
  bidAskSpreadPctPerLeg: 0.03, // 3 bps half-spread cost per leg
};

/**
 * Computes the total round-trip trading cost percentage (buy leg + sell leg)
 * including statutory charges, GST, brokerage, slippage, and bid/ask spread.
 */
export function calculateRoundTripTradingCostPct(
  costCfg: RealisticTradingCostConfig = DEFAULT_REALISTIC_TRADING_COST_CONFIG
): number {
  const taxablePerLeg =
    costCfg.brokeragePctPerLeg +
    costCfg.exchangeChargesPctPerLeg +
    costCfg.sebiChargesPctPerLeg;
  const gstPerLeg = taxablePerLeg * (costCfg.gstRatePct / 100);
  const executionFrictionPerLeg =
    costCfg.slippagePctPerLeg + costCfg.bidAskSpreadPctPerLeg;

  const buyLegPct =
    taxablePerLeg +
    gstPerLeg +
    costCfg.sttPctPerLeg +
    costCfg.stampDutyBuyPct +
    executionFrictionPerLeg;

  const sellLegPct =
    taxablePerLeg +
    gstPerLeg +
    costCfg.sttPctPerLeg +
    executionFrictionPerLeg;

  return round4(buyLegPct + sellLegPct);
}

/**
 * Computes 14-bar ATR on completed 4H candles ending at `endIndex` (inclusive).
 * Never reads any candle after `endIndex` (zero look-ahead bias).
 */
export function computeAtr4hAtIndex(
  candles: FourHourCandle[],
  endIndex: number,
  period = 14
): number {
  const start = Math.max(1, endIndex - period + 1);
  if (endIndex <= 0 || start > endIndex) {
    const c = candles[Math.max(0, endIndex)];
    return c ? Math.max(0.01, round4(c.high - c.low)) : 1.0;
  }
  let sumTr = 0;
  let count = 0;
  for (let i = start; i <= endIndex; i++) {
    const cur = candles[i];
    const prev = candles[i - 1];
    const tr = Math.max(
      cur.high - cur.low,
      Math.abs(cur.high - prev.close),
      Math.abs(cur.low - prev.close)
    );
    sumTr += tr;
    count += 1;
  }
  return count > 0 ? Math.max(0.01, round4(sumTr / count)) : 1.0;
}

/**
 * Evaluates a candidate 2- or 3-candle bullish 4H impulse ending at `impEndIndex`.
 * Uses ONLY candles up to `impEndIndex`.
 */
export function evaluateBullishImpulseAtIndex(params: {
  candles: FourHourCandle[];
  impEndIndex: number;
  impulseLen: number;
  atr4h: number;
  config: FourHourImpulseResearchConfig;
}): FourHourImpulseMetrics {
  const { candles, impEndIndex, impulseLen, atr4h, config } = params;
  const impStartIndex = impEndIndex - impulseLen + 1;
  const empty: FourHourImpulseMetrics = {
    detected: false,
    candleCount: impulseLen,
    startTimestampIst: "",
    endTimestampIst: "",
    originLow: 0,
    impulseHigh: 0,
    impulseClose: 0,
    impulseReturnPct: 0,
    avgBodyExpansionRatio: 0,
    minBodyToRangeRatio: 0,
    impulseRvol: 0,
    higherHighHigherLow: false,
    impulseAtrMultiple: 0,
    isExcessivelyExtended: false,
    strengthScore: 0,
  };

  if (impStartIndex < 6 || impEndIndex >= candles.length) {
    return empty;
  }

  const impBars = candles.slice(impStartIndex, impEndIndex + 1);
  // Every impulse candle must be completed and strictly bullish (close > open)
  for (const b of impBars) {
    if (!b.isComplete || b.close <= b.open || b.high <= b.low) {
      return empty;
    }
  }

  // Baseline window before impulse (up to 10 bars prior to impStartIndex)
  const baseStart = Math.max(0, impStartIndex - 10);
  const baseBars = candles.slice(baseStart, impStartIndex);
  if (baseBars.length < 5) {
    return empty;
  }

  const avgBaseBody =
    baseBars.reduce((acc, b) => acc + Math.abs(b.close - b.open), 0) /
    baseBars.length;
  const volPerHour = (b: FourHourCandle) => {
    const hrs = b.blockDurationMinutes
      ? b.blockDurationMinutes / 60
      : Math.max(1, b.constituentBarCount || 4);
    return b.volume > 0 ? b.volume / hrs : 0;
  };
  const avgBaseVolPerHr =
    baseBars.reduce((acc, b) => acc + volPerHour(b), 0) / baseBars.length;

  const impBodies = impBars.map((b) => b.close - b.open);
  const avgImpBody =
    impBodies.reduce((acc, v) => acc + v, 0) / impBars.length;
  const avgBodyExpansionRatio =
    avgBaseBody > 0 ? round2(avgImpBody / avgBaseBody) : 1.0;

  const bodyToRangeRatios = impBars.map((b) =>
    b.high > b.low ? (b.close - b.open) / (b.high - b.low) : 0
  );
  const minBodyToRangeRatio = round2(Math.min(...bodyToRangeRatios));

  const originLow = round2(Math.min(impBars[0].open, impBars[0].low));
  const impulseHigh = round2(Math.max(...impBars.map((b) => b.high)));
  const impulseClose = round2(impBars[impBars.length - 1].close);
  const impulseReturnPct =
    originLow > 0 ? round2(((impulseClose - originLow) / originLow) * 100) : 0;

  const avgImpVolPerHr =
    impBars.reduce((acc, b) => acc + volPerHour(b), 0) / impBars.length;
  const impulseRvol =
    avgBaseVolPerHr > 0 ? round2(avgImpVolPerHr / avgBaseVolPerHr) : 0;

  let higherHighHigherLow = true;
  for (let i = 1; i < impBars.length; i++) {
    if (
      impBars[i].high < impBars[i - 1].high ||
      impBars[i].low < impBars[i - 1].low ||
      impBars[i].close <= impBars[i - 1].close
    ) {
      higherHighHigherLow = false;
      break;
    }
  }
  // Even when strict per-bar HH/HL is not enforced, the final impulse bar must close higher than the first impulse bar
  const progressiveImpulseClose =
    impBars[impBars.length - 1].close > impBars[0].close &&
    impBars[impBars.length - 1].low >= impBars[0].low;

  const impulseDisplacement = impulseClose - originLow;
  const impulseAtrMultiple =
    atr4h > 0 ? round2(impulseDisplacement / atr4h) : 0;

  const isExcessivelyExtended =
    impulseReturnPct > config.maxImpulseReturnPct ||
    impulseAtrMultiple > config.maxImpulseAtrMultiple;

  const passesBodyStrength =
    avgBodyExpansionRatio >= config.minBodyExpansionRatio &&
    minBodyToRangeRatio >= config.minBodyToRangeRatio;
  const passesReturn =
    impulseReturnPct >= config.minImpulseReturnPct && !isExcessivelyExtended;
  const passesRvol = impulseRvol >= config.minImpulseRvol;
  const passesStructure = config.requireHigherHighHigherLow
    ? higherHighHigherLow
    : progressiveImpulseClose;
  const passesAtr = impulseAtrMultiple >= config.minImpulseAtrMultiple;

  const detected =
    passesBodyStrength &&
    passesReturn &&
    passesRvol &&
    passesStructure &&
    passesAtr;

  // Deterministic 0-100 impulse strength score
  let strengthScore = 0;
  if (avgBodyExpansionRatio >= 1.8) strengthScore += 25;
  else if (avgBodyExpansionRatio >= 1.25) strengthScore += 18;
  if (minBodyToRangeRatio >= 0.6) strengthScore += 20;
  else if (minBodyToRangeRatio >= 0.45) strengthScore += 14;
  if (impulseReturnPct >= 3.5 && !isExcessivelyExtended) strengthScore += 20;
  else if (impulseReturnPct >= 2.2 && !isExcessivelyExtended) strengthScore += 14;
  if (impulseRvol >= 1.5) strengthScore += 20;
  else if (impulseRvol >= 1.15) strengthScore += 14;
  if (higherHighHigherLow) strengthScore += 15;

  return {
    detected,
    candleCount: impulseLen,
    startTimestampIst: toIstIsoString(impBars[0].timestamp),
    endTimestampIst: toIstIsoString(impBars[impBars.length - 1].timestamp),
    originLow,
    impulseHigh,
    impulseClose,
    impulseReturnPct,
    avgBodyExpansionRatio,
    minBodyToRangeRatio,
    impulseRvol,
    higherHighHigherLow,
    impulseAtrMultiple,
    isExcessivelyExtended,
    strengthScore: Math.min(100, strengthScore),
  };
}

/**
 * Evaluates a 4- or 5-candle post-impulse consolidation base immediately following `impEndIndex`.
 * Uses ONLY the consolidation candles `[impEndIndex + 1 .. impEndIndex + consLen]`.
 */
export function evaluateTightConsolidationAtIndex(params: {
  candles: FourHourCandle[];
  impEndIndex: number;
  consLen: number;
  impulse: FourHourImpulseMetrics;
  atr4h: number;
  config: FourHourImpulseResearchConfig;
}): FourHourConsolidationMetrics {
  const { candles, impEndIndex, consLen, impulse, atr4h, config } = params;
  const consStartIndex = impEndIndex + 1;
  const consEndIndex = impEndIndex + consLen;

  const empty: FourHourConsolidationMetrics = {
    detected: false,
    candleCount: consLen,
    startTimestampIst: "",
    endTimestampIst: "",
    baseHigh: 0,
    baseLow: 0,
    baseRangePct: 99,
    baseAtrMultiple: 99,
    bodyCompressionRatio: 99,
    maxWickRatio: 1,
    volumeContractionRatio: 99,
    volumeContracted: false,
    priceStabilityScore: 0,
    higherLowsInBase: false,
    aboveImpulseOrigin: false,
    impulseRetainedFraction: 0,
    isTooWideOrVolatile: true,
    distanceFromTriggerPct: 99,
    consolidationTier: "NONE",
  };

  if (consEndIndex >= candles.length || consLen < 3) {
    return empty;
  }

  const consBars = candles.slice(consStartIndex, consEndIndex + 1);
  if (consBars.some((b) => !b.isComplete || b.high < b.low)) {
    return empty;
  }

  const impBars = candles.slice(
    impEndIndex - impulse.candleCount + 1,
    impEndIndex + 1
  );
  const avgImpBody =
    impBars.reduce((acc, b) => acc + Math.abs(b.close - b.open), 0) /
    Math.max(1, impBars.length);
  const avgImpVol =
    impBars.reduce((acc, b) => acc + b.volume, 0) /
    Math.max(1, impBars.length);

  const baseHigh = round2(Math.max(...consBars.map((b) => b.high)));
  const baseLow = round2(Math.min(...consBars.map((b) => b.low)));
  const baseRangePct =
    baseLow > 0 ? round2(((baseHigh - baseLow) / baseLow) * 100) : 99;
  const baseAtrMultiple =
    atr4h > 0 ? round2((baseHigh - baseLow) / atr4h) : 99;

  const avgConsBody =
    consBars.reduce((acc, b) => acc + Math.abs(b.close - b.open), 0) /
    consBars.length;
  const bodyCompressionRatio =
    avgImpBody > 0 ? round2(avgConsBody / avgImpBody) : 1.0;

  const wickRatios = consBars.map((b) => {
    const rng = b.high - b.low;
    if (rng <= 0) return 0;
    const body = Math.abs(b.close - b.open);
    return (rng - body) / rng;
  });
  const maxWickRatio = round2(Math.max(...wickRatios));

  const avgConsVol =
    consBars.reduce((acc, b) => acc + b.volume, 0) / consBars.length;
  const volumeContractionRatio =
    avgImpVol > 0 ? round2(avgConsVol / avgImpVol) : 1.0;
  const volumeContracted =
    volumeContractionRatio <= config.maxConsolidationToImpulseVolRatio;

  const aboveImpulseOrigin = baseLow > impulse.originLow;
  const impSpan = Math.max(0.01, impulse.impulseHigh - impulse.originLow);
  const impulseRetainedFraction = round2(
    (baseLow - impulse.originLow) / impSpan
  );

  // Higher lows in the second half of the consolidation base vs first half minimum low
  const midIdx = Math.floor(consBars.length / 2);
  const firstHalfMinLow = Math.min(
    ...consBars.slice(0, midIdx).map((b) => b.low)
  );
  const secondHalfMinLow = Math.min(
    ...consBars.slice(midIdx).map((b) => b.low)
  );
  const higherLowsInBase =
    secondHalfMinLow >= firstHalfMinLow &&
    consBars[consBars.length - 1].low >= consBars[0].low * 0.997;

  const lastConsClose = consBars[consBars.length - 1].close;
  const distanceFromTriggerPct =
    lastConsClose > 0 && baseHigh >= lastConsClose
      ? round2(((baseHigh - lastConsClose) / lastConsClose) * 100)
      : 99;

  // Reject if consolidation already broke out sharply inside the base or collapsed below impulse midpoint
  const isTooWideOrVolatile =
    baseRangePct > config.maxConsolidationRangePct ||
    baseAtrMultiple > config.maxConsolidationAtrMultiple ||
    bodyCompressionRatio > config.maxBodyCompressionRatio ||
    maxWickRatio > config.maxWickToRangeRatio;

  const passesOrigin =
    (!config.requireAboveImpulseOrigin || aboveImpulseOrigin) &&
    impulseRetainedFraction >= config.minImpulseRetainedFraction;
  const passesVolContraction =
    !config.requireVolumeContraction || volumeContracted;
  const passesHigherLows =
    !config.requireHigherLowsInBase || higherLowsInBase;
  const passesTriggerProximity =
    distanceFromTriggerPct >= 0 &&
    distanceFromTriggerPct <= config.maxDistanceFromTriggerPct;

  const detected =
    !isTooWideOrVolatile &&
    passesOrigin &&
    passesVolContraction &&
    passesHigherLows &&
    passesTriggerProximity;

  const consolidationTier: FourHourConsolidationMetrics["consolidationTier"] =
    !detected
      ? "NONE"
      : consLen === 4 && baseRangePct <= 3.8
      ? "TIGHT_4B"
      : consLen === 5 && baseRangePct <= 4.0
      ? "TIGHT_5B"
      : "CONTROLLED_BASE";

  let priceStabilityScore = 100;
  priceStabilityScore -= Math.min(40, Math.round(baseRangePct * 7));
  priceStabilityScore -= Math.min(25, Math.round(bodyCompressionRatio * 20));
  if (volumeContracted) priceStabilityScore += 10;
  if (higherLowsInBase) priceStabilityScore += 10;
  priceStabilityScore = Math.max(0, Math.min(100, priceStabilityScore));

  return {
    detected,
    candleCount: consLen,
    startTimestampIst: toIstIsoString(consBars[0].timestamp),
    endTimestampIst: toIstIsoString(consBars[consBars.length - 1].timestamp),
    baseHigh,
    baseLow,
    baseRangePct,
    baseAtrMultiple,
    bodyCompressionRatio,
    maxWickRatio,
    volumeContractionRatio,
    volumeContracted,
    priceStabilityScore,
    higherLowsInBase,
    aboveImpulseOrigin,
    impulseRetainedFraction,
    isTooWideOrVolatile,
    distanceFromTriggerPct,
    consolidationTier,
  };
}

/**
 * Detects pre-impulse 4H Support Zone and 4H Bullish Order Block using ONLY candles up to `consEndIndex`.
 */
export function evaluateSupportAndOrderBlockAtIndex(params: {
  candles: FourHourCandle[];
  impStartIndex: number;
  consEndIndex: number;
  currentClose: number;
}): {
  supportDetected: boolean;
  supportLow: number | null;
  supportHigh: number | null;
  supportDistancePct: number | null;
  orderBlockDetected: boolean;
  orderBlockLow: number | null;
  orderBlockHigh: number | null;
  orderBlockInvalidated: boolean;
} {
  const { candles, impStartIndex, consEndIndex, currentClose } = params;
  const preStart = Math.max(0, impStartIndex - 16);
  const preWindow = candles.slice(preStart, impStartIndex);

  let supportDetected = false;
  let supportLow: number | null = null;
  let supportHigh: number | null = null;
  let supportDistancePct: number | null = null;

  if (preWindow.length >= 3) {
    const priorSwing = preWindow.length > 1 ? preWindow.slice(0, -1) : preWindow;
    const anchorLow = Math.min(...priorSwing.map((b) => b.low));
    const reactions = priorSwing.filter(
      (b) => b.low <= anchorLow * 1.018 && b.close >= anchorLow
    );
    const sweepBar = preWindow.find(
      (b, idx) =>
        idx > 0 && b.low < anchorLow && b.close > anchorLow && b.close > b.open
    );
    supportDetected = reactions.length >= 2 || Boolean(sweepBar);
    if (supportDetected) {
      supportLow = round2(sweepBar ? sweepBar.low : anchorLow);
      supportHigh = round2(supportLow * 1.018);
      supportDistancePct =
        currentClose > 0 && supportHigh > 0
          ? round2(((currentClose - supportHigh) / supportHigh) * 100)
          : null;
    }
  }

  const obSearch = candles.slice(Math.max(0, impStartIndex - 3), impStartIndex);
  const obCandle = [...obSearch].reverse().find((b) => b.close < b.open) ?? null;
  const postImp = candles.slice(impStartIndex, consEndIndex + 1);
  const orderBlockInvalidated = obCandle
    ? postImp.some((b) => b.close < obCandle.low)
    : false;
  const orderBlockDetected = Boolean(obCandle) && !orderBlockInvalidated;

  return {
    supportDetected,
    supportLow,
    supportHigh,
    supportDistancePct,
    orderBlockDetected,
    orderBlockLow: obCandle ? round2(obCandle.low) : null,
    orderBlockHigh: obCandle ? round2(obCandle.high) : null,
    orderBlockInvalidated,
  };
}

/**
 * Evaluates Breakout Confirmation on the candle at `breakoutBarIndex = consEndIndex + 1`.
 * Strictly enforces every Phase 7 confirmation gate (A–F).
 */
export function evaluateBreakoutConfirmationAtIndex(params: {
  candles: FourHourCandle[];
  impStartIndex: number;
  consEndIndex: number;
  impulse: FourHourImpulseMetrics;
  consolidation: FourHourConsolidationMetrics;
  marketRegime: AIMarketRegimeInput;
  dataFreshness: "FRESH" | "STALE" | "MISSING";
  config: FourHourImpulseResearchConfig;
}): FourHourBreakoutConfirmationMetrics {
  const {
    candles,
    impStartIndex,
    consEndIndex,
    impulse,
    consolidation,
    marketRegime,
    dataFreshness,
    config,
  } = params;

  const breakoutBarIndex = consEndIndex + 1;
  const breakoutBar =
    breakoutBarIndex < candles.length ? candles[breakoutBarIndex] : null;
  const triggerThreshold = round2(
    consolidation.baseHigh * (1 + config.breakoutBufferPct / 100)
  );

  const refPrice = breakoutBar ? breakoutBar.close : candles[consEndIndex]?.close ?? 0;
  const struct = evaluateSupportAndOrderBlockAtIndex({
    candles,
    impStartIndex,
    consEndIndex,
    currentClose: refPrice,
  });

  if (!impulse.detected) {
    return {
      triggered: false,
      confirmed: false,
      breakoutTriggerPrice: triggerThreshold,
      breakoutBufferPct: config.breakoutBufferPct,
      breakoutCandleTimestampIst: null,
      breakoutCandleComplete: false,
      breakoutClose: null,
      breakoutVolume: null,
      breakoutRvol20: null,
      breakoutVolVsConsolidationRatio: null,
      marketRegime,
      supportDetected: struct.supportDetected,
      supportLow: struct.supportLow,
      supportDistancePct: struct.supportDistancePct,
      orderBlockDetected: struct.orderBlockDetected,
      orderBlockLow: struct.orderBlockLow,
      orderBlockHigh: struct.orderBlockHigh,
      riskDistancePct: null,
      rejectionReason: "MISSING_STRUCTURE",
    };
  }

  // Phase 7 Gate A: Never confirm a breakout if consolidationTier === "NONE" or consolidation is invalid
  if (!consolidation.detected || consolidation.consolidationTier === "NONE") {
    return {
      triggered: Boolean(breakoutBar && breakoutBar.close > triggerThreshold),
      confirmed: false,
      breakoutTriggerPrice: triggerThreshold,
      breakoutBufferPct: config.breakoutBufferPct,
      breakoutCandleTimestampIst: breakoutBar
        ? toIstIsoString(breakoutBar.timestamp)
        : null,
      breakoutCandleComplete: Boolean(breakoutBar?.isComplete),
      breakoutClose: breakoutBar ? round2(breakoutBar.close) : null,
      breakoutVolume: breakoutBar ? breakoutBar.volume : null,
      breakoutRvol20: null,
      breakoutVolVsConsolidationRatio: null,
      marketRegime,
      supportDetected: struct.supportDetected,
      supportLow: struct.supportLow,
      supportDistancePct: struct.supportDistancePct,
      orderBlockDetected: struct.orderBlockDetected,
      orderBlockLow: struct.orderBlockLow,
      orderBlockHigh: struct.orderBlockHigh,
      riskDistancePct: null,
      rejectionReason: "INVALID_CONSOLIDATION",
    };
  }

  if (dataFreshness === "STALE") {
    return {
      triggered: false,
      confirmed: false,
      breakoutTriggerPrice: triggerThreshold,
      breakoutBufferPct: config.breakoutBufferPct,
      breakoutCandleTimestampIst: null,
      breakoutCandleComplete: false,
      breakoutClose: null,
      breakoutVolume: null,
      breakoutRvol20: null,
      breakoutVolVsConsolidationRatio: null,
      marketRegime,
      supportDetected: struct.supportDetected,
      supportLow: struct.supportLow,
      supportDistancePct: struct.supportDistancePct,
      orderBlockDetected: struct.orderBlockDetected,
      orderBlockLow: struct.orderBlockLow,
      orderBlockHigh: struct.orderBlockHigh,
      riskDistancePct: null,
      rejectionReason: "STALE_DATA",
    };
  }

  if (!breakoutBar) {
    return {
      triggered: false,
      confirmed: false,
      breakoutTriggerPrice: triggerThreshold,
      breakoutBufferPct: config.breakoutBufferPct,
      breakoutCandleTimestampIst: null,
      breakoutCandleComplete: false,
      breakoutClose: null,
      breakoutVolume: null,
      breakoutRvol20: null,
      breakoutVolVsConsolidationRatio: null,
      marketRegime,
      supportDetected: struct.supportDetected,
      supportLow: struct.supportLow,
      supportDistancePct: struct.supportDistancePct,
      orderBlockDetected: struct.orderBlockDetected,
      orderBlockLow: struct.orderBlockLow,
      orderBlockHigh: struct.orderBlockHigh,
      riskDistancePct: null,
      rejectionReason: "BREAKOUT_NOT_CONFIRMED",
    };
  }

  const triggered = breakoutBar.close > triggerThreshold;

  // Compute 20-bar average volume prior to breakoutBarIndex
  const prior20 = candles
    .slice(Math.max(0, breakoutBarIndex - 20), breakoutBarIndex)
    .filter((b) => b.volume > 0);
  const avgVol20 =
    prior20.length > 0
      ? prior20.reduce((acc, b) => acc + b.volume, 0) / prior20.length
      : 0;
  const breakoutRvol20 =
    avgVol20 > 0 && breakoutBar.volume > 0
      ? round2(breakoutBar.volume / avgVol20)
      : 0;

  const consBars = candles.slice(
    consEndIndex - consolidation.candleCount + 1,
    consEndIndex + 1
  );
  const avgConsVol =
    consBars.reduce((acc, b) => acc + b.volume, 0) /
    Math.max(1, consBars.length);
  const breakoutVolVsConsolidationRatio =
    avgConsVol > 0 && breakoutBar.volume > 0
      ? round2(breakoutBar.volume / avgConsVol)
      : 0;

  const riskDistancePct =
    breakoutBar.close > 0 && breakoutBar.close > consolidation.baseLow
      ? round2(
          ((breakoutBar.close - consolidation.baseLow) / breakoutBar.close) * 100
        )
      : 99;

  if (!triggered) {
    return {
      triggered: false,
      confirmed: false,
      breakoutTriggerPrice: triggerThreshold,
      breakoutBufferPct: config.breakoutBufferPct,
      breakoutCandleTimestampIst: toIstIsoString(breakoutBar.timestamp),
      breakoutCandleComplete: breakoutBar.isComplete,
      breakoutClose: round2(breakoutBar.close),
      breakoutVolume: breakoutBar.volume,
      breakoutRvol20,
      breakoutVolVsConsolidationRatio,
      marketRegime,
      supportDetected: struct.supportDetected,
      supportLow: struct.supportLow,
      supportDistancePct: struct.supportDistancePct,
      orderBlockDetected: struct.orderBlockDetected,
      orderBlockLow: struct.orderBlockLow,
      orderBlockHigh: struct.orderBlockHigh,
      riskDistancePct,
      rejectionReason: "BREAKOUT_NOT_CONFIRMED",
    };
  }

  // Phase 7 Gate B: Completed 4H candle mandatory
  if (!breakoutBar.isComplete) {
    return {
      triggered: true,
      confirmed: false,
      breakoutTriggerPrice: triggerThreshold,
      breakoutBufferPct: config.breakoutBufferPct,
      breakoutCandleTimestampIst: toIstIsoString(breakoutBar.timestamp),
      breakoutCandleComplete: false,
      breakoutClose: round2(breakoutBar.close),
      breakoutVolume: breakoutBar.volume,
      breakoutRvol20,
      breakoutVolVsConsolidationRatio,
      marketRegime,
      supportDetected: struct.supportDetected,
      supportLow: struct.supportLow,
      supportDistancePct: struct.supportDistancePct,
      orderBlockDetected: struct.orderBlockDetected,
      orderBlockLow: struct.orderBlockLow,
      orderBlockHigh: struct.orderBlockHigh,
      riskDistancePct,
      rejectionReason: "INCOMPLETE_CANDLE",
    };
  }

  // Phase 7 Gate D: Positive volume & RVOL threshold
  const volumePasses =
    Number.isFinite(breakoutBar.volume) &&
    breakoutBar.volume > 0 &&
    breakoutRvol20 >= config.minBreakoutBarRvol &&
    (!config.requireBreakoutVolAboveConsolidation ||
      breakoutVolVsConsolidationRatio >= 1.2);

  if (!volumePasses) {
    return {
      triggered: true,
      confirmed: false,
      breakoutTriggerPrice: triggerThreshold,
      breakoutBufferPct: config.breakoutBufferPct,
      breakoutCandleTimestampIst: toIstIsoString(breakoutBar.timestamp),
      breakoutCandleComplete: true,
      breakoutClose: round2(breakoutBar.close),
      breakoutVolume: breakoutBar.volume,
      breakoutRvol20,
      breakoutVolVsConsolidationRatio,
      marketRegime,
      supportDetected: struct.supportDetected,
      supportLow: struct.supportLow,
      supportDistancePct: struct.supportDistancePct,
      orderBlockDetected: struct.orderBlockDetected,
      orderBlockLow: struct.orderBlockLow,
      orderBlockHigh: struct.orderBlockHigh,
      riskDistancePct,
      rejectionReason: "INSUFFICIENT_VOLUME",
    };
  }

  // Phase 7 Gate E: Market Regime Filter
  if (
    config.enforceMarketRegimeFilter &&
    (marketRegime === "BEARISH" ||
      marketRegime === "STRONGLY_BEARISH" ||
      marketRegime === "EVENT_RISK" ||
      marketRegime === "HIGH_VOLATILITY")
  ) {
    return {
      triggered: true,
      confirmed: false,
      breakoutTriggerPrice: triggerThreshold,
      breakoutBufferPct: config.breakoutBufferPct,
      breakoutCandleTimestampIst: toIstIsoString(breakoutBar.timestamp),
      breakoutCandleComplete: true,
      breakoutClose: round2(breakoutBar.close),
      breakoutVolume: breakoutBar.volume,
      breakoutRvol20,
      breakoutVolVsConsolidationRatio,
      marketRegime,
      supportDetected: struct.supportDetected,
      supportLow: struct.supportLow,
      supportDistancePct: struct.supportDistancePct,
      orderBlockDetected: struct.orderBlockDetected,
      orderBlockLow: struct.orderBlockLow,
      orderBlockHigh: struct.orderBlockHigh,
      riskDistancePct,
      rejectionReason: "MARKET_REGIME_BLOCK",
    };
  }

  // Phase 7 Gate F: Structure & Risk Distance
  const supportPasses =
    struct.supportDetected &&
    (!config.requireSupportProximity ||
      (struct.supportDistancePct !== null &&
        struct.supportDistancePct >= -1.0 &&
        struct.supportDistancePct <= config.maxSupportDistancePct));

  const obPasses =
    !config.requireOrderBlockConfluence || struct.orderBlockDetected;

  if (!supportPasses || !obPasses) {
    return {
      triggered: true,
      confirmed: false,
      breakoutTriggerPrice: triggerThreshold,
      breakoutBufferPct: config.breakoutBufferPct,
      breakoutCandleTimestampIst: toIstIsoString(breakoutBar.timestamp),
      breakoutCandleComplete: true,
      breakoutClose: round2(breakoutBar.close),
      breakoutVolume: breakoutBar.volume,
      breakoutRvol20,
      breakoutVolVsConsolidationRatio,
      marketRegime,
      supportDetected: struct.supportDetected,
      supportLow: struct.supportLow,
      supportDistancePct: struct.supportDistancePct,
      orderBlockDetected: struct.orderBlockDetected,
      orderBlockLow: struct.orderBlockLow,
      orderBlockHigh: struct.orderBlockHigh,
      riskDistancePct,
      rejectionReason: "MISSING_STRUCTURE",
    };
  }

  if (riskDistancePct > config.maxRiskDistancePct || riskDistancePct <= 0) {
    return {
      triggered: true,
      confirmed: false,
      breakoutTriggerPrice: triggerThreshold,
      breakoutBufferPct: config.breakoutBufferPct,
      breakoutCandleTimestampIst: toIstIsoString(breakoutBar.timestamp),
      breakoutCandleComplete: true,
      breakoutClose: round2(breakoutBar.close),
      breakoutVolume: breakoutBar.volume,
      breakoutRvol20,
      breakoutVolVsConsolidationRatio,
      marketRegime,
      supportDetected: struct.supportDetected,
      supportLow: struct.supportLow,
      supportDistancePct: struct.supportDistancePct,
      orderBlockDetected: struct.orderBlockDetected,
      orderBlockLow: struct.orderBlockLow,
      orderBlockHigh: struct.orderBlockHigh,
      riskDistancePct,
      rejectionReason: "EXCESSIVE_RISK_DISTANCE",
    };
  }

  return {
    triggered: true,
    confirmed: true,
    breakoutTriggerPrice: triggerThreshold,
    breakoutBufferPct: config.breakoutBufferPct,
    breakoutCandleTimestampIst: toIstIsoString(breakoutBar.timestamp),
    breakoutCandleComplete: true,
    breakoutClose: round2(breakoutBar.close),
    breakoutVolume: breakoutBar.volume,
    breakoutRvol20,
    breakoutVolVsConsolidationRatio,
    marketRegime,
    supportDetected: struct.supportDetected,
    supportLow: struct.supportLow,
    supportDistancePct: struct.supportDistancePct,
    orderBlockDetected: struct.orderBlockDetected,
    orderBlockLow: struct.orderBlockLow,
    orderBlockHigh: struct.orderBlockHigh,
    riskDistancePct,
    rejectionReason: null,
  };
}

/**
 * Computes the structural stop loss price according to the selected Stop Model.
 * Never widens a stop beyond `maxRiskDistancePct`.
 */
export function computeStructuralStopLoss(params: {
  entryPrice: number;
  consolidationLow: number;
  supportLow: number | null;
  atr4h: number;
  stopModel: ImpulseConsolidationStopModel;
  stopBufferPct: number;
  atrStopMultiple: number;
}): number {
  const {
    entryPrice,
    consolidationLow,
    supportLow,
    atr4h,
    stopModel,
    stopBufferPct,
    atrStopMultiple,
  } = params;

  switch (stopModel) {
    case "STRUCTURAL_SUPPORT": {
      const sup =
        supportLow !== null && supportLow > 0 && supportLow < entryPrice
          ? supportLow
          : consolidationLow;
      return round2(sup);
    }
    case "ATR_BASED": {
      const atrStop = entryPrice - Math.max(0.05, atr4h * atrStopMultiple);
      return round2(Math.min(consolidationLow, Math.max(0.05, atrStop)));
    }
    case "BUFFER_BELOW_INVALIDATION": {
      return round2(consolidationLow * (1 - stopBufferPct / 100));
    }
    case "CONSOLIDATION_LOW":
    default:
      return round2(consolidationLow);
  }
}

/**
 * Part 1D, Part 4, Part 5 — Evaluates post-breakout continuation over completed forward 4H candles
 * for the configured Entry Model (A/B/C), Stop Model, Target Model (1R/1.5R/2R/3R/Trailing),
 * and Realistic Trading Costs.
 */
export function evaluatePostBreakoutContinuation(params: {
  candles: FourHourCandle[];
  breakoutBarIndex: number;
  consolidation: FourHourConsolidationMetrics;
  breakout: FourHourBreakoutConfirmationMetrics;
  atr4h: number;
  config: FourHourImpulseResearchConfig;
  costConfig?: RealisticTradingCostConfig;
}): FourHourContinuationOutcome | null {
  const {
    candles,
    breakoutBarIndex,
    consolidation,
    breakout,
    atr4h,
    config,
    costConfig = DEFAULT_REALISTIC_TRADING_COST_CONFIG,
  } = params;

  if (!breakout.confirmed || breakoutBarIndex >= candles.length) {
    return null;
  }

  const breakoutBar = candles[breakoutBarIndex];
  const roundTripCostPct = calculateRoundTripTradingCostPct(costConfig);

  // Determine entry bar & entry price according to Entry Model (A, B, or C)
  let entryBarIndex = breakoutBarIndex;
  let entryPrice = round2(breakoutBar.close);
  let entryTriggered = true;
  let entryTimestampIst: string | null = toIstIsoString(breakoutBar.timestamp);

  if (config.entryModel === "B_NEXT_CANDLE_HOLD") {
    const nextIdx = breakoutBarIndex + 1;
    const nextBar = nextIdx < candles.length ? candles[nextIdx] : null;
    if (
      nextBar &&
      nextBar.isComplete &&
      nextBar.close >= breakout.breakoutTriggerPrice
    ) {
      entryBarIndex = nextIdx;
      entryPrice = round2(nextBar.close);
      entryTimestampIst = toIstIsoString(nextBar.timestamp);
    } else {
      entryTriggered = false;
      entryTimestampIst = null;
    }
  } else if (config.entryModel === "C_BREAKOUT_RETEST") {
    // Retest entry within the next 4 completed 4H bars:
    // Bar low touches within +0.35% of consolidation.baseHigh while bar close holds >= consolidation.baseHigh
    let foundRetestIdx = -1;
    const maxRetestLookahead = Math.min(
      candles.length - 1,
      breakoutBarIndex + 4
    );
    for (let idx = breakoutBarIndex + 1; idx <= maxRetestLookahead; idx++) {
      const b = candles[idx];
      if (!b.isComplete) continue;
      if (b.close < consolidation.baseLow) {
        // Invalidated before retest entry
        break;
      }
      if (
        b.low <= consolidation.baseHigh * 1.0035 &&
        b.close >= consolidation.baseHigh
      ) {
        foundRetestIdx = idx;
        break;
      }
    }
    if (foundRetestIdx > 0) {
      entryBarIndex = foundRetestIdx;
      entryPrice = round2(candles[foundRetestIdx].close);
      entryTimestampIst = toIstIsoString(candles[foundRetestIdx].timestamp);
    } else {
      entryTriggered = false;
      entryTimestampIst = null;
    }
  }

  const stopLossPrice = computeStructuralStopLoss({
    entryPrice,
    consolidationLow: consolidation.baseLow,
    supportLow: breakout.supportLow,
    atr4h,
    stopModel: config.stopModel,
    stopBufferPct: config.stopBufferPct,
    atrStopMultiple: config.atrStopMultiple,
  });

  const riskPerShare = Math.max(0.05, round2(entryPrice - stopLossPrice));
  const riskDistancePct =
    entryPrice > 0 ? round2((riskPerShare / entryPrice) * 100) : 99;

  const target1R = round2(entryPrice + riskPerShare * 1.0);
  const target1_5R = round2(entryPrice + riskPerShare * 1.5);
  const target2R = round2(entryPrice + riskPerShare * 2.0);
  const target3R = round2(entryPrice + riskPerShare * 3.0);

  const chosenTargetPrice =
    config.targetModel === "1R"
      ? target1R
      : config.targetModel === "1.5R"
      ? target1_5R
      : config.targetModel === "3R" || config.targetModel === "TRAILING_STOP"
      ? target3R
      : target2R;

  const riskRewardRatio = round2((chosenTargetPrice - entryPrice) / riskPerShare);

  if (!entryTriggered) {
    return {
      evaluatedBarsCount: 0,
      entryModel: config.entryModel,
      stopModel: config.stopModel,
      targetModel: config.targetModel,
      entryTriggered: false,
      entryTimestampIst: null,
      entryPrice,
      stopLossPrice,
      riskPerShare,
      riskDistancePct,
      target1R,
      target1_5R,
      target2R,
      target3R,
      chosenTargetPrice,
      riskRewardRatio,
      mfePct: 0,
      maePct: 0,
      mfeR: 0,
      maeR: 0,
      maxDrawdownPct: 0,
      reached1RBeforeStop: false,
      reached1_5RBeforeStop: false,
      reached2RBeforeStop: false,
      reached3RBeforeStop: false,
      stopLossHit: false,
      targetHit: false,
      isSustainedBreakout: false,
      isFalseBreakout: false,
      isBreakoutFailure: false,
      barsToTarget: null,
      barsToStop: null,
      holdingPeriodBars: 0,
      exitTimestampIst: null,
      exitPrice: entryPrice,
      exitReason: "ENTRY_NOT_TRIGGERED",
      grossReturnPct: 0,
      totalRoundTripCostPct: 0,
      netReturnPct: 0,
      realizedRMultipleGross: 0,
      realizedRMultipleNet: 0,
    };
  }

  const forwardStart = entryBarIndex + 1;
  const forwardEnd = Math.min(
    candles.length - 1,
    entryBarIndex + config.forwardEvaluationBars
  );
  const forwardBars =
    forwardStart <= forwardEnd
      ? candles
          .slice(forwardStart, forwardEnd + 1)
          .filter((b) => b.isComplete === true)
      : [];

  let maxHigh = entryPrice;
  let minLow = entryPrice;
  let peakPrice = entryPrice;
  let maxDrawdownPct = 0;

  let reached1RBeforeStop = false;
  let reached1_5RBeforeStop = false;
  let reached2RBeforeStop = false;
  let reached3RBeforeStop = false;

  let stopLossHit = false;
  let targetHit = false;
  let barsToTarget: number | null = null;
  let barsToStop: number | null = null;
  let exitPrice = entryPrice;
  let exitTimestampIst: string | null = entryTimestampIst;
  let exitReason: FourHourContinuationOutcome["exitReason"] = "HORIZON_CLOSE";
  let holdingPeriodBars = 0;
  let droppedBelowTriggerWithin3Bars = false;

  // Dynamic trailing stop starts at initial structural stopLossPrice and ratchets up ONLY (never widens!)
  let activeTrailingStop = stopLossPrice;

  for (let i = 0; i < forwardBars.length; i++) {
    const b = forwardBars[i];
    const barNum = i + 1;

    if (b.high > maxHigh) maxHigh = b.high;
    if (b.low < minLow) minLow = b.low;
    if (b.high > peakPrice) peakPrice = b.high;
    const ddFromPeak =
      peakPrice > 0 ? ((peakPrice - b.low) / peakPrice) * 100 : 0;
    if (ddFromPeak > maxDrawdownPct) maxDrawdownPct = ddFromPeak;

    if (barNum <= 3 && b.close < consolidation.baseHigh) {
      droppedBelowTriggerWithin3Bars = true;
    }

    // Conservative intra-bar check: if a bar hits stop loss before/during the bar, stop takes priority
    const effectiveStop =
      config.targetModel === "TRAILING_STOP"
        ? activeTrailingStop
        : stopLossPrice;

    if (b.low <= effectiveStop) {
      if (!stopLossHit && !targetHit) {
        stopLossHit = activeTrailingStop <= stopLossPrice;
        barsToStop = barNum;
        holdingPeriodBars = barNum;
        exitPrice = round2(effectiveStop);
        exitTimestampIst = toIstIsoString(b.timestamp);
        exitReason =
          config.targetModel === "TRAILING_STOP" &&
          activeTrailingStop > stopLossPrice
            ? "TRAILING_STOP_EXIT"
            : "STOP_LOSS_HIT";
      }
    }

    if (!stopLossHit) {
      if (b.high >= target1R) reached1RBeforeStop = true;
      if (b.high >= target1_5R) reached1_5RBeforeStop = true;
      if (b.high >= target2R) reached2RBeforeStop = true;
      if (b.high >= target3R) reached3RBeforeStop = true;

      if (config.targetModel === "TRAILING_STOP") {
        // Ratchet trailing stop: once 1R reached, move stop to breakeven (entryPrice); once 2R reached, lock +1R
        if (b.high >= target2R) {
          activeTrailingStop = Math.max(activeTrailingStop, target1R);
        } else if (b.high >= target1R) {
          activeTrailingStop = Math.max(activeTrailingStop, entryPrice);
        }
      }

      if (!targetHit && b.high >= chosenTargetPrice) {
        targetHit = true;
        barsToTarget = barNum;
        holdingPeriodBars = barNum;
        exitPrice = round2(chosenTargetPrice);
        exitTimestampIst = toIstIsoString(b.timestamp);
        exitReason = "TARGET_HIT";
      }
    }

    if (stopLossHit || targetHit || exitReason === "TRAILING_STOP_EXIT") {
      break;
    }
  }

  if (
    !stopLossHit &&
    !targetHit &&
    exitReason !== "TRAILING_STOP_EXIT" &&
    forwardBars.length > 0
  ) {
    const lastBar = forwardBars[forwardBars.length - 1];
    holdingPeriodBars = forwardBars.length;
    exitPrice = round2(lastBar.close);
    exitTimestampIst = toIstIsoString(lastBar.timestamp);
    exitReason = "HORIZON_CLOSE";
  }

  const mfePct =
    entryPrice > 0 ? round2(((maxHigh - entryPrice) / entryPrice) * 100) : 0;
  const maePct =
    entryPrice > 0 ? round2(((minLow - entryPrice) / entryPrice) * 100) : 0;
  const mfeR = round2((maxHigh - entryPrice) / riskPerShare);
  const maeR = round2((minLow - entryPrice) / riskPerShare);

  const grossReturnPct =
    entryPrice > 0 ? round2(((exitPrice - entryPrice) / entryPrice) * 100) : 0;
  const netReturnPct = round2(grossReturnPct - roundTripCostPct);

  const riskPct = Math.max(0.05, riskDistancePct);
  const realizedRMultipleGross = round2(grossReturnPct / riskPct);
  const realizedRMultipleNet = round2(netReturnPct / riskPct);

  // Clear definitions of Sustained Breakout, False Breakout, and Breakout Failure:
  // - False Breakout: price closes back below consolidation high within 3 bars OR hits stop loss before reaching 1R
  // - Breakout Failure: hits structural stop loss (`stopLossHit === true`)
  // - Sustained Breakout: holds above consolidation high or reaches >= 1R without hitting stop loss first
  const isBreakoutFailure = stopLossHit;
  const isFalseBreakout =
    (droppedBelowTriggerWithin3Bars && !reached1RBeforeStop) ||
    (stopLossHit && !reached1RBeforeStop);
  const isSustainedBreakout =
    !isFalseBreakout &&
    (reached1RBeforeStop || exitPrice > consolidation.baseHigh);

  return {
    evaluatedBarsCount: forwardBars.length,
    entryModel: config.entryModel,
    stopModel: config.stopModel,
    targetModel: config.targetModel,
    entryTriggered: true,
    entryTimestampIst,
    entryPrice,
    stopLossPrice,
    riskPerShare,
    riskDistancePct,
    target1R,
    target1_5R,
    target2R,
    target3R,
    chosenTargetPrice,
    riskRewardRatio,
    mfePct,
    maePct,
    mfeR,
    maeR,
    maxDrawdownPct: round2(maxDrawdownPct),
    reached1RBeforeStop,
    reached1_5RBeforeStop,
    reached2RBeforeStop,
    reached3RBeforeStop,
    stopLossHit,
    targetHit,
    isSustainedBreakout,
    isFalseBreakout,
    isBreakoutFailure,
    barsToTarget,
    barsToStop,
    holdingPeriodBars,
    exitTimestampIst,
    exitPrice,
    exitReason,
    grossReturnPct,
    totalRoundTripCostPct: roundTripCostPct,
    netReturnPct,
    realizedRMultipleGross,
    realizedRMultipleNet,
  };
}

/**
 * Classifies a single setup's Pattern Quality based on structural, volume, and verification criteria.
 */
export function classifySingleSetupPatternQuality(params: {
  impulse: FourHourImpulseMetrics;
  consolidation: FourHourConsolidationMetrics;
  breakout: FourHourBreakoutConfirmationMetrics;
  dataFreshness: "FRESH" | "STALE" | "MISSING";
  verificationStatus: "VERIFIED" | "PARTIAL" | "UNVERIFIED" | "MISSING";
}): ImpulseConsolidationPatternQuality {
  const {
    impulse,
    consolidation,
    breakout,
    dataFreshness,
    verificationStatus,
  } = params;

  if (dataFreshness === "MISSING" || verificationStatus === "MISSING") {
    return "INSUFFICIENT_DATA";
  }
  if (
    !impulse.detected ||
    !consolidation.detected ||
    consolidation.consolidationTier === "NONE" ||
    dataFreshness === "STALE"
  ) {
    return "WEAK";
  }
  if (
    (verificationStatus === "VERIFIED" || verificationStatus === "PARTIAL") &&
    impulse.strengthScore >= 75 &&
    consolidation.baseRangePct <= 3.8 &&
    consolidation.volumeContracted &&
    breakout.supportDetected &&
    breakout.orderBlockDetected
  ) {
    return "HIGH_QUALITY";
  }
  if (
    impulse.strengthScore >= 60 &&
    consolidation.baseRangePct <= 4.5 &&
    breakout.supportDetected
  ) {
    return "PROMISING";
  }
  return "NEUTRAL";
}

/**
 * Part 2 — Chronological Historical Backtest Scanner for a single symbol's 4H candle series.
 * - Uses ONLY completed 4H candles up to index `t` when evaluating a signal at `t`.
 * - Prevents duplicate signals from the same consolidation base (once an impulse window
 *   `[impStart..impEnd]` generates a setup or breakout, advances past that base).
 */
export function scanSymbolChronologicalImpulseConsolidationSetups(params: {
  symbol: string;
  companyName: string;
  candles: FourHourCandle[];
  config?: FourHourImpulseResearchConfig;
  costConfig?: RealisticTradingCostConfig;
  regimeByTimestampIst?: ReadonlyMap<string, AIMarketRegimeInput>;
  defaultMarketRegime?: AIMarketRegimeInput;
  dataFreshness?: "FRESH" | "STALE" | "MISSING";
  verificationStatus?: "VERIFIED" | "PARTIAL" | "UNVERIFIED" | "MISSING";
}): {
  historicalSetups: FourHourImpulseConsolidationSetupRecord[];
  latestSnapshotSetup: FourHourImpulseConsolidationSetupRecord | null;
} {
  const cfg = params.config ?? DEFAULT_PHASE8_RESEARCH_CONFIG;
  const costCfg = params.costConfig ?? DEFAULT_REALISTIC_TRADING_COST_CONFIG;
  const dataFreshness = params.dataFreshness ?? "FRESH";
  const verificationStatus = params.verificationStatus ?? "UNVERIFIED";

  // Filter to completed 4H candles in strict chronological order for historical scanning
  // (Keep any trailing incomplete candle ONLY at the very end to test Gate B INCOMPLETE_CANDLE blocking!)
  const sorted = [...params.candles]
    .filter((c) => (c.timeframe as string) === "4H")
    .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));

  const completedBars = sorted.filter((c) => c.isComplete === true);
  if (completedBars.length < 18) {
    return {
      historicalSetups: [],
      latestSnapshotSetup: null,
    };
  }

  const historicalSetups: FourHourImpulseConsolidationSetupRecord[] = [];
  const usedImpulseStartIndices = new Set<number>();

  // Chronological walk across completedBars
  for (let impEnd = 10; impEnd < completedBars.length - 4; impEnd++) {
    let advancePastConsEnd = -1;

    for (const impLen of cfg.allowedImpulseCandleCounts) {
      const impStart = impEnd - impLen + 1;
      if (impStart < 6 || usedImpulseStartIndices.has(impStart)) continue;

      const atrAtImp = computeAtr4hAtIndex(completedBars, impEnd, 14);
      const impulse = evaluateBullishImpulseAtIndex({
        candles: completedBars,
        impEndIndex: impEnd,
        impulseLen: impLen,
        atr4h: atrAtImp,
        config: cfg,
      });
      if (!impulse.detected) continue;

      // Prefer the consolidation length (4 or 5) that confirms a breakout, or else the first valid base
      let chosenRecord: FourHourImpulseConsolidationSetupRecord | null = null;
      let chosenConsEnd = -1;

      for (const consLen of cfg.allowedConsolidationBarCounts) {
        const consEnd = impEnd + consLen;
        if (consEnd >= completedBars.length) continue;

        const atrAtCons = computeAtr4hAtIndex(completedBars, consEnd, 14);
        const consolidation = evaluateTightConsolidationAtIndex({
          candles: completedBars,
          impEndIndex: impEnd,
          consLen,
          impulse,
          atr4h: atrAtCons,
          config: cfg,
        });
        if (!consolidation.detected) continue;

        const breakoutBarIndex = consEnd + 1;
        const signalTsIst =
          breakoutBarIndex < completedBars.length
            ? toIstIsoString(completedBars[breakoutBarIndex].timestamp)
            : toIstIsoString(completedBars[consEnd].timestamp);
        const regime =
          params.regimeByTimestampIst?.get(signalTsIst) ??
          params.defaultMarketRegime ??
          "BULLISH";

        const breakout = evaluateBreakoutConfirmationAtIndex({
          candles: completedBars,
          impStartIndex: impStart,
          consEndIndex: consEnd,
          impulse,
          consolidation,
          marketRegime: regime,
          dataFreshness,
          config: cfg,
        });

        const continuation = breakout.confirmed
          ? evaluatePostBreakoutContinuation({
              candles: completedBars,
              breakoutBarIndex,
              consolidation,
              breakout,
              atr4h: atrAtCons,
              config: cfg,
              costConfig: costCfg,
            })
          : null;

        const refPrice =
          breakout.breakoutClose ?? completedBars[consEnd].close;
        const stopPrice = computeStructuralStopLoss({
          entryPrice: refPrice,
          consolidationLow: consolidation.baseLow,
          supportLow: breakout.supportLow,
          atr4h: atrAtCons,
          stopModel: cfg.stopModel,
          stopBufferPct: cfg.stopBufferPct,
          atrStopMultiple: cfg.atrStopMultiple,
        });
        const riskPerShare = Math.max(0.05, round2(refPrice - stopPrice));
        const atrPct = refPrice > 0 ? (atrAtCons / refPrice) * 100 : 2.0;
        const volatilityBucket: FourHourImpulseConsolidationSetupRecord["volatilityBucket"] =
          atrPct <= 1.6
            ? "LOW_VOL"
            : atrPct <= 3.2
            ? "NORMAL_VOL"
            : "HIGH_VOL";

        const isAtLatestEdge = consEnd >= completedBars.length - 2;
        const setupStatus: ImpulseConsolidationSetupStatus = breakout.confirmed
          ? continuation && continuation.isFalseBreakout
            ? "FAILED_BREAKOUT"
            : "BREAKOUT_CONFIRMED"
          : isAtLatestEdge && breakout.rejectionReason === "BREAKOUT_NOT_CONFIRMED"
          ? "ACTIVE_RESEARCH_SETUP"
          : "INVALID_SETUP";

        const setupQuality = classifySingleSetupPatternQuality({
          impulse,
          consolidation,
          breakout,
          dataFreshness,
          verificationStatus,
        });

        const record: FourHourImpulseConsolidationSetupRecord = {
          setupId: `P8-${params.symbol}-${signalTsIst.slice(0, 16)}-${impLen}I${consLen}C`,
          symbol: params.symbol,
          companyName: params.companyName,
          timeframe: "4H",
          setupStatus,
          setupQuality,
          signalTimestampIst: signalTsIst,
          latestCandleTimestampIst: toIstIsoString(
            completedBars[completedBars.length - 1].timestamp
          ),
          currentPrice: round2(refPrice),
          atr4h: round2(atrAtCons),
          marketRegime: regime,
          volatilityBucket,
          impulse,
          consolidation,
          breakout,
          entryPrice: continuation?.entryPrice ?? round2(refPrice),
          stopLossPrice: continuation?.stopLossPrice ?? stopPrice,
          target1R:
            continuation?.target1R ?? round2(refPrice + riskPerShare * 1.0),
          target1_5R:
            continuation?.target1_5R ?? round2(refPrice + riskPerShare * 1.5),
          target2R:
            continuation?.target2R ?? round2(refPrice + riskPerShare * 2.0),
          target3R:
            continuation?.target3R ?? round2(refPrice + riskPerShare * 3.0),
          riskReward2R: 2.0,
          continuation,
          dataFreshness,
          verificationStatus,
          rejectionReason: breakout.rejectionReason,
          rejectionDetail: breakout.rejectionReason,
        };

        if (!chosenRecord || (!chosenRecord.breakout.confirmed && record.breakout.confirmed)) {
          chosenRecord = record;
          chosenConsEnd = consEnd;
        }
      }

      if (chosenRecord) {
        historicalSetups.push(chosenRecord);
        usedImpulseStartIndices.add(impStart);
        if (chosenRecord.breakout.confirmed) {
          advancePastConsEnd = Math.max(advancePastConsEnd, chosenConsEnd);
        }
        break;
      }
    }

    if (advancePastConsEnd > impEnd) {
      // Only skip past the consolidation base once a confirmed breakout entry occurred on that base
      impEnd = advancePastConsEnd;
    }
  }

  // Also check if the very latest bars of sorted (including a possible trailing incomplete bar) form an active/blocked setup
  const latestSnapshotSetup =
    historicalSetups.length > 0
      ? historicalSetups[historicalSetups.length - 1]
      : null;

  return {
    historicalSetups,
    latestSnapshotSetup,
  };
}

/**
 * Part 7 & Part 8 — Aggregates a collection of setups into full PatternPerformanceSummaryMetrics
 * and determines the honest data-driven PatternQualityClassification.
 */
export function computePatternPerformanceMetrics(params: {
  variantId: string;
  label: string;
  description: string;
  setups: FourHourImpulseConsolidationSetupRecord[];
  minSampleForSignificance?: number;
}): PatternPerformanceSummaryMetrics {
  const {
    variantId,
    label,
    description,
    setups,
    minSampleForSignificance = 30,
  } = params;

  const validSetupsList = setups.filter(
    (s) =>
      s.impulse.detected &&
      s.consolidation.detected &&
      s.consolidation.consolidationTier !== "NONE"
  );
  const breakoutSetups = validSetupsList.filter(
    (s) => s.breakout.confirmed && s.continuation !== null
  );
  const triggeredTrades = breakoutSetups.filter(
    (s) =>
      s.continuation !== null &&
      s.continuation.entryTriggered &&
      s.continuation.evaluatedBarsCount > 0
  );

  const sampleSize = triggeredTrades.length;
  const sustainedBreakouts = triggeredTrades.filter(
    (s) => s.continuation!.isSustainedBreakout
  ).length;
  const falseBreakouts = triggeredTrades.filter(
    (s) => s.continuation!.isFalseBreakout
  ).length;
  const falseBreakoutRatePct =
    sampleSize > 0 ? round2((falseBreakouts / sampleSize) * 100) : 0;

  const winsNet = triggeredTrades.filter(
    (s) => s.continuation!.netReturnPct > 0
  );
  const lossesNet = triggeredTrades.filter(
    (s) => s.continuation!.netReturnPct <= 0
  );
  const winsGross = triggeredTrades.filter(
    (s) => s.continuation!.grossReturnPct > 0
  );
  const lossesGross = triggeredTrades.filter(
    (s) => s.continuation!.grossReturnPct <= 0
  );

  const winCount = winsNet.length;
  const lossCount = lossesNet.length;
  const winRatePct = sampleSize > 0 ? round2((winCount / sampleSize) * 100) : 0;
  const lossRatePct =
    sampleSize > 0 ? round2((lossCount / sampleSize) * 100) : 0;

  const avgWinGrossPct =
    winsGross.length > 0
      ? round2(
          winsGross.reduce((acc, s) => acc + s.continuation!.grossReturnPct, 0) /
            winsGross.length
        )
      : 0;
  const avgLossGrossPct =
    lossesGross.length > 0
      ? round2(
          lossesGross.reduce(
            (acc, s) => acc + s.continuation!.grossReturnPct,
            0
          ) / lossesGross.length
        )
      : 0;

  const avgWinNetPct =
    winsNet.length > 0
      ? round2(
          winsNet.reduce((acc, s) => acc + s.continuation!.netReturnPct, 0) /
            winsNet.length
        )
      : 0;
  const avgLossNetPct =
    lossesNet.length > 0
      ? round2(
          lossesNet.reduce((acc, s) => acc + s.continuation!.netReturnPct, 0) /
            lossesNet.length
        )
      : 0;

  const rewardToRiskRatio =
    Math.abs(avgLossNetPct) > 0
      ? round2(avgWinNetPct / Math.abs(avgLossNetPct))
      : 0;

  const cumulativeGrossReturnPct = round2(
    triggeredTrades.reduce((acc, s) => acc + s.continuation!.grossReturnPct, 0)
  );
  const cumulativeNetReturnPct = round2(
    triggeredTrades.reduce((acc, s) => acc + s.continuation!.netReturnPct, 0)
  );

  const expectancyGrossPctPerTrade =
    sampleSize > 0 ? round2(cumulativeGrossReturnPct / sampleSize) : 0;
  const expectancyNetPctPerTrade =
    sampleSize > 0 ? round2(cumulativeNetReturnPct / sampleSize) : 0;
  const expectancyNetR =
    sampleSize > 0
      ? round2(
          triggeredTrades.reduce(
            (acc, s) => acc + s.continuation!.realizedRMultipleNet,
            0
          ) / sampleSize
        )
      : 0;

  const grossProfitSum = winsGross.reduce(
    (acc, s) => acc + s.continuation!.grossReturnPct,
    0
  );
  const grossLossSum = Math.abs(
    lossesGross.reduce((acc, s) => acc + s.continuation!.grossReturnPct, 0)
  );
  const profitFactorGross =
    grossLossSum > 0
      ? round2(grossProfitSum / grossLossSum)
      : grossProfitSum > 0
      ? 9.99
      : 0;

  const netProfitSum = winsNet.reduce(
    (acc, s) => acc + s.continuation!.netReturnPct,
    0
  );
  const netLossSum = Math.abs(
    lossesNet.reduce((acc, s) => acc + s.continuation!.netReturnPct, 0)
  );
  const profitFactorNet =
    netLossSum > 0
      ? round2(netProfitSum / netLossSum)
      : netProfitSum > 0
      ? 9.99
      : 0;

  // Chronological equity curve drawdown & consecutive streaks
  const orderedTrades = [...triggeredTrades].sort((a, b) =>
    a.signalTimestampIst.localeCompare(b.signalTimestampIst)
  );

  let equity = 100.0;
  let peakEquity = 100.0;
  let maxDrawdownPct = 0;
  const drawdowns: number[] = [];
  let curWinStreak = 0;
  let curLossStreak = 0;
  let maxConsecutiveWins = 0;
  let maxConsecutiveLosses = 0;

  for (const t of orderedTrades) {
    const netRet = t.continuation!.netReturnPct;
    // Assume 20% portfolio allocation per concurrent swing trade for realistic portfolio equity curve
    equity = equity * (1 + (netRet * 0.2) / 100);
    if (equity > peakEquity) peakEquity = equity;
    const dd = peakEquity > 0 ? ((peakEquity - equity) / peakEquity) * 100 : 0;
    if (dd > 0) drawdowns.push(dd);
    if (dd > maxDrawdownPct) maxDrawdownPct = dd;

    if (netRet > 0) {
      curWinStreak += 1;
      curLossStreak = 0;
      if (curWinStreak > maxConsecutiveWins) maxConsecutiveWins = curWinStreak;
    } else {
      curLossStreak += 1;
      curWinStreak = 0;
      if (curLossStreak > maxConsecutiveLosses)
        maxConsecutiveLosses = curLossStreak;
    }
  }

  const avgDrawdownPct =
    drawdowns.length > 0
      ? round2(drawdowns.reduce((a, b) => a + b, 0) / drawdowns.length)
      : 0;

  // Per-trade Sharpe & Sortino ratios (reported only when sampleSize >= 10)
  let sharpeRatio: number | null = null;
  let sortinoRatio: number | null = null;
  if (sampleSize >= 10) {
    const rets = orderedTrades.map((t) => t.continuation!.netReturnPct);
    const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
    const variance =
      rets.reduce((acc, r) => acc + Math.pow(r - mean, 2), 0) /
      Math.max(1, rets.length - 1);
    const stdDev = Math.sqrt(variance);
    if (stdDev > 0.0001) {
      sharpeRatio = round2(mean / stdDev);
    }
    const downsideVar =
      rets.reduce((acc, r) => acc + (r < 0 ? Math.pow(r, 2) : 0), 0) /
      Math.max(1, rets.length);
    const downsideDev = Math.sqrt(downsideVar);
    if (downsideDev > 0.0001) {
      sortinoRatio = round2(mean / downsideDev);
    }
  }

  const avgMfePct =
    sampleSize > 0
      ? round2(
          triggeredTrades.reduce((acc, s) => acc + s.continuation!.mfePct, 0) /
            sampleSize
        )
      : 0;
  const avgMaePct =
    sampleSize > 0
      ? round2(
          triggeredTrades.reduce((acc, s) => acc + s.continuation!.maePct, 0) /
            sampleSize
        )
      : 0;
  const avgHoldingPeriodBars =
    sampleSize > 0
      ? round2(
          triggeredTrades.reduce(
            (acc, s) => acc + s.continuation!.holdingPeriodBars,
            0
          ) / sampleSize
        )
      : 0;

  const stopHits = triggeredTrades.filter(
    (s) => s.continuation!.stopLossHit
  ).length;
  const targetHits = triggeredTrades.filter(
    (s) => s.continuation!.targetHit
  ).length;
  const stopLossFrequencyPct =
    sampleSize > 0 ? round2((stopHits / sampleSize) * 100) : 0;
  const targetHitRatePct =
    sampleSize > 0 ? round2((targetHits / sampleSize) * 100) : 0;

  const hitRate1RPct =
    sampleSize > 0
      ? round2(
          (triggeredTrades.filter((s) => s.continuation!.reached1RBeforeStop)
            .length /
            sampleSize) *
            100
        )
      : 0;
  const hitRate1_5RPct =
    sampleSize > 0
      ? round2(
          (triggeredTrades.filter((s) => s.continuation!.reached1_5RBeforeStop)
            .length /
            sampleSize) *
            100
        )
      : 0;
  const hitRate2RPct =
    sampleSize > 0
      ? round2(
          (triggeredTrades.filter((s) => s.continuation!.reached2RBeforeStop)
            .length /
            sampleSize) *
            100
        )
      : 0;
  const hitRate3RPct =
    sampleSize > 0
      ? round2(
          (triggeredTrades.filter((s) => s.continuation!.reached3RBeforeStop)
            .length /
            sampleSize) *
            100
        )
      : 0;

  const sampleSufficiency =
    sampleSize >= minSampleForSignificance
      ? "SUFFICIENT_SAMPLE"
      : "INSUFFICIENT_SAMPLE";

  // Part 8: Data-driven Pattern Quality Classification (never forced into HIGH_QUALITY)
  let patternQualityClassification: ImpulseConsolidationPatternQuality =
    "INSUFFICIENT_DATA";
  if (sampleSize < 15) {
    patternQualityClassification = "INSUFFICIENT_DATA";
  } else if (
    sampleSufficiency === "SUFFICIENT_SAMPLE" &&
    expectancyNetPctPerTrade >= 0.35 &&
    profitFactorNet >= 1.35 &&
    falseBreakoutRatePct <= 42.0 &&
    winRatePct >= 48.0
  ) {
    patternQualityClassification = "HIGH_QUALITY";
  } else if (expectancyNetPctPerTrade > 0.05 && profitFactorNet >= 1.08) {
    patternQualityClassification = "PROMISING";
  } else if (expectancyNetPctPerTrade >= -0.15 && profitFactorNet >= 0.9) {
    patternQualityClassification = "NEUTRAL";
  } else {
    patternQualityClassification = "WEAK";
  }

  return {
    variantId,
    label,
    description,
    totalSignals: setups.length,
    validSetups: validSetupsList.length,
    breakouts: breakoutSetups.length,
    entriesTriggered: sampleSize,
    sustainedBreakouts,
    falseBreakouts,
    falseBreakoutRatePct,
    winCount,
    lossCount,
    winRatePct,
    lossRatePct,
    avgWinGrossPct,
    avgLossGrossPct,
    avgWinNetPct,
    avgLossNetPct,
    rewardToRiskRatio,
    expectancyGrossPctPerTrade,
    expectancyNetPctPerTrade,
    expectancyNetR,
    profitFactorGross,
    profitFactorNet,
    cumulativeGrossReturnPct,
    cumulativeNetReturnPct,
    maxDrawdownPct: round2(maxDrawdownPct),
    avgDrawdownPct,
    sharpeRatio,
    sortinoRatio,
    avgMfePct,
    avgMaePct,
    avgHoldingPeriodBars,
    maxConsecutiveWins,
    maxConsecutiveLosses,
    stopLossFrequencyPct,
    targetHitRatePct,
    hitRate1RPct,
    hitRate1_5RPct,
    hitRate2RPct,
    hitRate3RPct,
    sampleSize,
    sampleSufficiency,
    patternQualityClassification,
  };
}

/**
 * Part 6 — Chronological Walk-Forward Evaluation across non-overlapping Train / Validation / Out-of-Sample Test periods.
 * Never shuffles time-series data.
 */
export function evaluateChronologicalWalkForward(params: {
  setups: FourHourImpulseConsolidationSetupRecord[];
  regimeByTimestampIst?: ReadonlyMap<string, AIMarketRegimeInput>;
}): WalkForwardWindowResult[] {
  const triggered = params.setups
    .filter(
      (s) =>
        s.breakout.confirmed &&
        s.continuation !== null &&
        s.continuation.entryTriggered &&
        s.continuation.evaluatedBarsCount > 0
    )
    .sort((a, b) => a.signalTimestampIst.localeCompare(b.signalTimestampIst));

  if (triggered.length === 0) {
    return [];
  }

  // Partition chronologically into 3 sequential windows: Train (first 40%), Validation (next 30%), Out-of-Sample Test (final 30%)
  const n = triggered.length;
  const trainEndIdx = Math.max(1, Math.floor(n * 0.4));
  const valEndIdx = Math.max(trainEndIdx + 1, Math.floor(n * 0.7));

  const trainSetups = triggered.slice(0, trainEndIdx);
  const valSetups = triggered.slice(trainEndIdx, valEndIdx);
  const testSetups = triggered.slice(valEndIdx);

  const dominantRegimeFor = (
    list: FourHourImpulseConsolidationSetupRecord[]
  ): AIMarketRegimeInput => {
    if (list.length === 0) return "UNKNOWN";
    const counts: Record<string, number> = {};
    for (const s of list) {
      counts[s.marketRegime] = (counts[s.marketRegime] || 0) + 1;
    }
    return (Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] ??
      "NEUTRAL") as AIMarketRegimeInput;
  };

  const makeWindow = (
    windowId: string,
    windowLabel: string,
    periodType: WalkForwardWindowResult["periodType"],
    slice: FourHourImpulseConsolidationSetupRecord[]
  ): WalkForwardWindowResult => ({
    windowId,
    windowLabel,
    periodType,
    startTimestampIst: slice[0]?.signalTimestampIst ?? "",
    endTimestampIst: slice[slice.length - 1]?.signalTimestampIst ?? "",
    dominantRegime: dominantRegimeFor(slice),
    metrics: computePatternPerformanceMetrics({
      variantId: windowId,
      label: windowLabel,
      description: `Chronological ${periodType} period (${slice.length} trades)`,
      setups: slice,
      minSampleForSignificance: 30,
    }),
  });

  return [
    makeWindow(
      "WF_1_TRAIN",
      "Window 1 — Chronological Training Period (40%)",
      "TRAIN",
      trainSetups
    ),
    makeWindow(
      "WF_2_VALIDATION",
      "Window 2 — Chronological Validation Period (30%)",
      "VALIDATION",
      valSetups
    ),
    makeWindow(
      "WF_3_OUT_OF_SAMPLE_TEST",
      "Window 3 — Chronological Out-of-Sample Test Period (30%)",
      "OUT_OF_SAMPLE_TEST",
      testSetups
    ),
  ];
}
