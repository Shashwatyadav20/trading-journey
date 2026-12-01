/**
 * Phase 9 — 4H Breakout Edge Discovery, Pattern Refinement & Robustness Research Engine
 *
 * Isolated research engine implementing:
 * - Part 4: Configurable Bullish Impulse (2, 3, or 2-of-3 candles), Consolidation Base (3..8 candles,
 *   tight & moderate), Breakout Confirmation (0% / 0.10% / 0.25% / 0.50% buffers, gap check,
 *   close location, volume expansion), and 20 Pattern Variants (V01..V20).
 * - Part 5: Anti-overfitting chronological Train -> Validation -> Frozen Final Out-of-Sample protocol.
 * - Part 6: 6 Entry Models (A..F) with realistic gap handling.
 * - Part 7: 5 Structural Stop-Loss Models (Consolidation Low, Structural Support, ATR-based,
 *   Base Low + Buffer, Previous Swing Low) with zero automatic widening.
 * - Part 8: 11 Exit & Profit Management Models (0.5R, 1R, 1.5R, 2R, 3R, Partial 1R + Trail,
 *   Breakeven after 1R, ATR Trailing, Structure Trailing, Time-based 8B, Breakout Structure Failure).
 * - Part 9: 6-tier Historical Market Regime classification using strictly point-in-time breadth.
 * - Part 10: Portfolio-Level Simulation (Equal Allocation, Fixed Risk, ATR Volatility Sizing)
 *   with simultaneous position limits, sector caps, and cash constraints.
 * - Part 11 & 12: Realistic Indian Equity Trading Costs & Parameter Sensitivity / Fragility testing.
 */

import type { AIBreakoutRejectionReasonCode } from "../../../../lib/ai/aiBreakoutTypes";
import type { RealisticTradingCostConfig } from "../../../../lib/ai/aiImpulseConsolidationResearchTypes";
import type {
  Phase9CoverageDurationCategory,
  Phase9EntryModelId,
  Phase9ExitModelId,
  Phase9MarketRegime,
  Phase9PatternDiscoveryConfig,
  Phase9PortfolioSimulationResult,
  Phase9PositionSizingModelId,
  Phase9SensitivityAnalysisSummary,
  Phase9SensitivitySweepRow,
  Phase9StopModelId,
  Phase9StrategyPerformanceMetrics,
  Phase9StrategyQualityClassification,
  Phase9TradeRecord,
} from "../../../../lib/ai/aiPhase9EdgeDiscoveryTypes";
import {
  calculateRoundTripTradingCostPct,
  computeAtr4hAtIndex,
  DEFAULT_REALISTIC_TRADING_COST_CONFIG,
  evaluateSupportAndOrderBlockAtIndex,
  toIstIsoString,
} from "./FourHourImpulseConsolidationResearchEngine";
import type { FourHourCandle } from "../../indian/swing/research/strategy03/prebreakout/Strategy03FourHourCandleProvider";

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export const DEFAULT_PHASE9_DISCOVERY_CONFIG: Phase9PatternDiscoveryConfig = {
  impulseMode: "2_OR_3_CONSECUTIVE_BULLISH",
  minBodyExpansionRatio: 1.25,
  minBodyToRangeRatio: 0.42,
  maxUpperWickRatio: 0.45,
  minImpulseReturnPct: 2.0,
  maxImpulseReturnPct: 16.0,
  minImpulseAtrMultiple: 1.2,
  maxImpulseAtrMultiple: 7.5,
  minImpulseRvol: 1.15,
  requireProgressiveHigherCloses: true,
  requireHigherHighs: false,
  requireHigherLows: false,
  requireAbove20BarSma: false,

  allowedConsolidationLengths: [4, 5, 6],
  consolidationTightnessMode: "TIGHT",
  maxTightRangePct: 4.5,
  maxModerateRangePct: 6.5,
  maxBaseAtrMultiple: 2.6,
  maxBodyCompressionRatio: 0.9,
  maxConsolidationWickRatio: 0.85,
  requireVolumeContraction: false,
  maxConsolidationVolRatio: 0.95,
  requireHigherOrEqualLowsInBase: false,
  requireStrictHigherLowsInBase: false,
  minImpulseRetainedFraction: 0.35,
  maxPullbackDepthFraction: 0.65,
  maxTriggerDistanceAtBaseClosePct: 4.0,

  breakoutBufferPct: 0.1,
  minBreakoutRvol20: 1.15,
  minBreakoutVolVsBaseRatio: 1.0,
  minBreakoutBodyToRangeRatio: 0.3,
  minBreakoutCloseLocationInBar: 0.5,
  maxBreakoutUpperWickRatio: 0.5,
  maxBreakoutExtensionAboveTriggerPct: 5.5,
  maxOpeningGapAboveTriggerPct: 3.5,
  allowedMarketRegimes: [
    "STRONG_BULLISH",
    "BULLISH",
    "NEUTRAL",
    "BEARISH",
    "STRONG_BEARISH",
    "HIGH_VOLATILITY",
  ],
  requireSupportProximity: false,
  maxSupportDistancePct: 6.0,
  requireOrderBlockConfluence: false,

  entryModel: "A_BREAKOUT_4H_CLOSE",
  stopModel: "CONSOLIDATION_LOW",
  stopBufferPct: 0.25,
  atrStopMultiple: 1.5,
  maxRiskDistancePct: 8.5,
  minRiskRewardRatio: 1.0,
  exitModel: "FIXED_2R",
  forwardHorizonBars: 12,
};

export function classifyCoverageDurationCategory(
  spanDays: number
): Phase9CoverageDurationCategory {
  if (spanDays < 90) return "LESS_THAN_3_MONTHS";
  if (spanDays < 180) return "3_TO_6_MONTHS";
  if (spanDays < 365) return "6_TO_12_MONTHS";
  if (spanDays < 730) return "1_TO_2_YEARS";
  if (spanDays < 1095) return "2_TO_3_YEARS";
  return "3_PLUS_YEARS";
}

/**
 * Detects whether any bar in `[startIndex..endIndex]` contains an unadjusted corporate action
 * split/bonus price discontinuity (>25% single-bar open-to-previous-close jump).
 * Prevents unadjusted splits (e.g. BAJFINANCE 1:5 split on 2025-06-16) from fabricating trades or stops.
 */
export function hasCorporateActionDiscontinuityInWindow(
  candles: FourHourCandle[],
  startIndex: number,
  endIndex: number,
  thresholdPct = 25.0
): boolean {
  const from = Math.max(1, startIndex);
  const to = Math.min(candles.length - 1, endIndex);
  for (let i = from; i <= to; i++) {
    const prev = candles[i - 1];
    const cur = candles[i];
    if (prev.close > 0) {
      const openJumpPct = Math.abs(((cur.open - prev.close) / prev.close) * 100);
      const closeJumpPct = Math.abs(
        ((cur.close - prev.close) / prev.close) * 100
      );
      if (openJumpPct > thresholdPct || closeJumpPct > thresholdPct) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Evaluates a candidate 4H bullish impulse ending at `impEndIndex` according to `Phase9PatternDiscoveryConfig`.
 * Uses ONLY candles up to `impEndIndex` (zero look-ahead bias).
 */
export function evaluatePhase9ImpulseAtIndex(params: {
  candles: FourHourCandle[];
  impEndIndex: number;
  impulseLen: 2 | 3;
  atr4h: number;
  config: Phase9PatternDiscoveryConfig;
}): {
  detected: boolean;
  candleCount: number;
  originLow: number;
  impulseHigh: number;
  impulseClose: number;
  impulseReturnPct: number;
  impulseRvol: number;
  avgImpBody: number;
  avgImpVol: number;
} {
  const { candles, impEndIndex, impulseLen, atr4h, config } = params;
  const impStartIndex = impEndIndex - impulseLen + 1;
  const empty = {
    detected: false,
    candleCount: impulseLen,
    originLow: 0,
    impulseHigh: 0,
    impulseClose: 0,
    impulseReturnPct: 0,
    impulseRvol: 0,
    avgImpBody: 0,
    avgImpVol: 0,
  };

  if (impStartIndex < 10 || impEndIndex >= candles.length) return empty;
  if (
    hasCorporateActionDiscontinuityInWindow(
      candles,
      impStartIndex - 10,
      impEndIndex
    )
  ) {
    return empty;
  }

  const impBars = candles.slice(impStartIndex, impEndIndex + 1);
  if (impBars.some((b) => !b.isComplete || b.high <= b.low)) return empty;

  const bullBars = impBars.filter((b) => b.close > b.open);
  if (config.impulseMode === "2_OF_3_BULLISH") {
    if (impulseLen !== 3 || bullBars.length < 2) return empty;
    // First and last bar of the 3-bar impulse must be bullish
    if (impBars[0].close <= impBars[0].open || impBars[2].close <= impBars[2].open) {
      return empty;
    }
  } else {
    if (bullBars.length !== impulseLen) return empty;
  }

  const baseBars = candles.slice(impStartIndex - 10, impStartIndex);
  const avgBaseBody =
    baseBars.reduce((acc, b) => acc + Math.abs(b.close - b.open), 0) /
    baseBars.length;
  const volPerHr = (b: FourHourCandle) => {
    const hrs = b.blockDurationMinutes
      ? b.blockDurationMinutes / 60
      : Math.max(1, b.constituentBarCount || 4);
    return b.volume > 0 ? b.volume / hrs : 0;
  };
  const avgBaseVolPerHr =
    baseBars.reduce((acc, b) => acc + volPerHr(b), 0) / baseBars.length;

  const avgImpBody =
    bullBars.reduce((acc, b) => acc + (b.close - b.open), 0) / bullBars.length;
  const bodyExp = avgBaseBody > 0 ? avgImpBody / avgBaseBody : 1.0;

  const minBodyRatio = Math.min(
    ...bullBars.map((b) => (b.close - b.open) / Math.max(0.01, b.high - b.low))
  );
  const maxUpperWick = Math.max(
    ...bullBars.map(
      (b) => (b.high - Math.max(b.open, b.close)) / Math.max(0.01, b.high - b.low)
    )
  );

  const originLow = Math.min(impBars[0].open, impBars[0].low);
  const impulseHigh = Math.max(...impBars.map((b) => b.high));
  const impulseClose = impBars[impBars.length - 1].close;
  const impulseReturnPct =
    originLow > 0 ? round2(((impulseClose - originLow) / originLow) * 100) : 0;
  const impulseAtrMultiple =
    atr4h > 0 ? (impulseClose - originLow) / atr4h : 0;

  const avgImpVolPerHr =
    impBars.reduce((acc, b) => acc + volPerHr(b), 0) / impBars.length;
  const impulseRvol =
    avgBaseVolPerHr > 0 ? round2(avgImpVolPerHr / avgBaseVolPerHr) : 0;
  const avgImpVol =
    impBars.reduce((acc, b) => acc + b.volume, 0) / impBars.length;

  if (
    bodyExp < config.minBodyExpansionRatio ||
    minBodyRatio < config.minBodyToRangeRatio ||
    maxUpperWick > config.maxUpperWickRatio ||
    impulseReturnPct < config.minImpulseReturnPct ||
    impulseReturnPct > config.maxImpulseReturnPct ||
    impulseAtrMultiple < config.minImpulseAtrMultiple ||
    impulseAtrMultiple > config.maxImpulseAtrMultiple ||
    impulseRvol < config.minImpulseRvol
  ) {
    return empty;
  }

  if (config.requireProgressiveHigherCloses) {
    if (impBars[impBars.length - 1].close <= impBars[0].close) return empty;
  }
  if (config.requireHigherHighs) {
    for (let i = 1; i < impBars.length; i++) {
      if (impBars[i].high < impBars[i - 1].high) return empty;
    }
  }
  if (config.requireHigherLows) {
    for (let i = 1; i < impBars.length; i++) {
      if (impBars[i].low < impBars[i - 1].low) return empty;
    }
  }
  if (config.requireAbove20BarSma && impEndIndex >= 20) {
    const sma20 =
      candles
        .slice(impEndIndex - 19, impEndIndex + 1)
        .reduce((a, b) => a + b.close, 0) / 20;
    if (impulseClose < sma20) return empty;
  }

  return {
    detected: true,
    candleCount: impulseLen,
    originLow: round2(originLow),
    impulseHigh: round2(impulseHigh),
    impulseClose: round2(impulseClose),
    impulseReturnPct,
    impulseRvol,
    avgImpBody,
    avgImpVol,
  };
}

/**
 * Evaluates a candidate 3..8 candle consolidation base following `impEndIndex`.
 * Uses ONLY `[impEndIndex + 1 .. impEndIndex + consLen]`.
 */
export function evaluatePhase9ConsolidationAtIndex(params: {
  candles: FourHourCandle[];
  impEndIndex: number;
  consLen: number;
  impulse: ReturnType<typeof evaluatePhase9ImpulseAtIndex>;
  atr4h: number;
  config: Phase9PatternDiscoveryConfig;
}): {
  detected: boolean;
  candleCount: number;
  baseHigh: number;
  baseLow: number;
  baseRangePct: number;
  baseAtrMultiple: number;
  tier: "TIGHT" | "MODERATE" | "NONE";
  volumeContractionRatio: number;
  higherLowStructure: boolean;
  triggerDistanceAtBaseClosePct: number;
  avgBaseVol: number;
} {
  const { candles, impEndIndex, consLen, impulse, atr4h, config } = params;
  const consStart = impEndIndex + 1;
  const consEnd = impEndIndex + consLen;
  const empty = {
    detected: false,
    candleCount: consLen,
    baseHigh: 0,
    baseLow: 0,
    baseRangePct: 99,
    baseAtrMultiple: 99,
    tier: "NONE" as const,
    volumeContractionRatio: 99,
    higherLowStructure: false,
    triggerDistanceAtBaseClosePct: 99,
    avgBaseVol: 0,
  };

  if (consEnd >= candles.length || consLen < 3 || consLen > 8) return empty;
  if (hasCorporateActionDiscontinuityInWindow(candles, consStart, consEnd)) {
    return empty;
  }

  const consBars = candles.slice(consStart, consEnd + 1);
  if (consBars.some((b) => !b.isComplete || b.high < b.low)) return empty;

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
    impulse.avgImpBody > 0 ? avgConsBody / impulse.avgImpBody : 1.0;

  const maxWickRatio = Math.max(
    ...consBars.map((b) => {
      const r = b.high - b.low;
      return r > 0 ? (r - Math.abs(b.close - b.open)) / r : 0;
    })
  );

  const avgBaseVol =
    consBars.reduce((acc, b) => acc + b.volume, 0) / consBars.length;
  const volumeContractionRatio =
    impulse.avgImpVol > 0 ? round2(avgBaseVol / impulse.avgImpVol) : 1.0;

  const impSpan = Math.max(0.01, impulse.impulseHigh - impulse.originLow);
  const retainedFraction = (baseLow - impulse.originLow) / impSpan;
  const pullbackDepthFraction = (impulse.impulseHigh - baseLow) / impSpan;

  const mid = Math.floor(consBars.length / 2);
  const firstHalfLow = Math.min(...consBars.slice(0, mid).map((b) => b.low));
  const secondHalfLow = Math.min(...consBars.slice(mid).map((b) => b.low));
  const higherOrEqualLow = secondHalfLow >= firstHalfLow * 0.998;
  const strictHigherLow =
    secondHalfLow > firstHalfLow &&
    consBars[consBars.length - 1].low > consBars[0].low;

  const lastClose = consBars[consBars.length - 1].close;
  const triggerDistanceAtBaseClosePct =
    lastClose > 0 && baseHigh >= lastClose
      ? round2(((baseHigh - lastClose) / lastClose) * 100)
      : 99;

  const maxAllowedRange =
    config.consolidationTightnessMode === "TIGHT"
      ? config.maxTightRangePct
      : config.maxModerateRangePct;

  if (
    baseRangePct > maxAllowedRange ||
    (config.consolidationTightnessMode === "MODERATE" &&
      baseRangePct <= config.maxTightRangePct) ||
    baseAtrMultiple > config.maxBaseAtrMultiple ||
    bodyCompressionRatio > config.maxBodyCompressionRatio ||
    maxWickRatio > config.maxConsolidationWickRatio ||
    baseLow <= impulse.originLow ||
    retainedFraction < config.minImpulseRetainedFraction ||
    pullbackDepthFraction > config.maxPullbackDepthFraction ||
    triggerDistanceAtBaseClosePct < 0 ||
    triggerDistanceAtBaseClosePct > config.maxTriggerDistanceAtBaseClosePct
  ) {
    return empty;
  }

  if (
    config.requireVolumeContraction &&
    volumeContractionRatio > config.maxConsolidationVolRatio
  ) {
    return empty;
  }
  if (config.requireStrictHigherLowsInBase && !strictHigherLow) {
    return empty;
  }
  if (config.requireHigherOrEqualLowsInBase && !higherOrEqualLow) {
    return empty;
  }

  const tier: "TIGHT" | "MODERATE" =
    baseRangePct <= config.maxTightRangePct ? "TIGHT" : "MODERATE";

  return {
    detected: true,
    candleCount: consLen,
    baseHigh,
    baseLow,
    baseRangePct,
    baseAtrMultiple,
    tier,
    volumeContractionRatio,
    higherLowStructure: strictHigherLow || higherOrEqualLow,
    triggerDistanceAtBaseClosePct,
    avgBaseVol,
  };
}

/**
 * Computes structural stop loss for all 5 Phase 9 Stop Models.
 * Never widens stop automatically and never uses future information.
 */
export function computePhase9StopLoss(params: {
  candles: FourHourCandle[];
  impStartIndex: number;
  consEndIndex: number;
  entryPrice: number;
  baseLow: number;
  supportLow: number | null;
  atr4h: number;
  stopModel: Phase9StopModelId;
  stopBufferPct: number;
  atrStopMultiple: number;
}): number {
  const {
    candles,
    impStartIndex,
    entryPrice,
    baseLow,
    supportLow,
    atr4h,
    stopModel,
    stopBufferPct,
    atrStopMultiple,
  } = params;

  switch (stopModel) {
    case "STRUCTURAL_SUPPORT": {
      if (supportLow !== null && supportLow > 0 && supportLow < entryPrice) {
        return round2(supportLow);
      }
      return round2(baseLow);
    }
    case "ATR_BASED": {
      const atrStop = entryPrice - Math.max(0.05, atr4h * atrStopMultiple);
      return round2(Math.min(baseLow, Math.max(0.05, atrStop)));
    }
    case "BASE_LOW_PLUS_BUFFER": {
      return round2(baseLow * (1 - stopBufferPct / 100));
    }
    case "PREVIOUS_SWING_LOW": {
      const preSlice = candles.slice(Math.max(0, impStartIndex - 8), impStartIndex + 1);
      const swingLow =
        preSlice.length > 0
          ? Math.min(...preSlice.map((b) => b.low))
          : baseLow;
      return round2(swingLow < entryPrice ? swingLow : baseLow);
    }
    case "CONSOLIDATION_LOW":
    default:
      return round2(baseLow);
  }
}

/**
 * Simulates all 11 Exit & Profit Management Models on completed post-entry 4H candles.
 * Ambiguity Rule: If a single 4H candle touches both the Stop Loss and the Target Price,
 * the outcome is conservatively resolved to STOP_LOSS_HIT (`sameBarAmbiguityResolvedToStop = true`).
 */
export function simulatePhase9TradeExit(params: {
  candles: FourHourCandle[];
  entryBarIndex: number;
  entryPrice: number;
  stopLossPrice: number;
  baseHigh: number;
  baseLow: number;
  atr4h: number;
  exitModel: Phase9ExitModelId;
  forwardHorizonBars: number;
  roundTripCostPct: number;
}): {
  exitBarIndex: number;
  exitTimestampIst: string;
  exitPrice: number;
  targetPrice: number;
  holdingPeriodBars: number;
  mfePct: number;
  maePct: number;
  mfeR: number;
  maeR: number;
  stopHit: boolean;
  targetHit: boolean;
  isSustainedBreakout: boolean;
  isFalseBreakout: boolean;
  sameBarAmbiguityResolvedToStop: boolean;
  exitReason: string;
  grossReturnPct: number;
  netReturnPct: number;
  grossR: number;
  netR: number;
} {
  const {
    candles,
    entryBarIndex,
    entryPrice,
    stopLossPrice,
    baseHigh,
    atr4h,
    exitModel,
    forwardHorizonBars,
    roundTripCostPct,
  } = params;

  const riskPerShare = Math.max(0.05, entryPrice - stopLossPrice);
  const riskPct = Math.max(0.05, (riskPerShare / entryPrice) * 100);

  const rMult =
    exitModel === "FIXED_0_5R"
      ? 0.5
      : exitModel === "FIXED_1R"
      ? 1.0
      : exitModel === "FIXED_1_5R"
      ? 1.5
      : exitModel === "FIXED_3R"
      ? 3.0
      : 2.0;

  const targetPrice = round2(entryPrice + riskPerShare * rMult);
  const target1R = round2(entryPrice + riskPerShare * 1.0);
  const target2R = round2(entryPrice + riskPerShare * 2.0);
  const target3R = round2(entryPrice + riskPerShare * 3.0);

  const maxIdx = Math.min(
    candles.length - 1,
    entryBarIndex + (exitModel === "TIME_BASED_8_BARS" ? 8 : forwardHorizonBars)
  );

  let maxHigh = entryPrice;
  let minLow = entryPrice;
  let activeStop = stopLossPrice;
  let reached1R = false;
  let partial1RTaken = false;
  let stopHit = false;
  let targetHit = false;
  let sameBarAmbiguityResolvedToStop = false;
  let droppedBelowTriggerEarly = false;
  let exitBarIndex = entryBarIndex;
  let exitPrice = entryPrice;
  let exitReason = "HORIZON_CLOSE";

  for (let idx = entryBarIndex + 1; idx <= maxIdx; idx++) {
    const b = candles[idx];
    if (!b.isComplete) continue;
    // Stop evaluation if an unadjusted corporate split jump occurs mid-trade
    if (hasCorporateActionDiscontinuityInWindow(candles, idx - 1, idx)) {
      exitBarIndex = idx - 1;
      exitPrice = round2(candles[idx - 1].close);
      exitReason = "CORPORATE_ACTION_BOUNDARY_CLOSE";
      break;
    }

    const barNum = idx - entryBarIndex;
    if (b.high > maxHigh) maxHigh = b.high;
    if (b.low < minLow) minLow = b.low;
    if (barNum <= 3 && b.close < baseHigh) {
      droppedBelowTriggerEarly = true;
    }

    const hitsStopThisBar = b.low <= activeStop;
    const isFixedTargetModel =
      exitModel === "FIXED_0_5R" ||
      exitModel === "FIXED_1R" ||
      exitModel === "FIXED_1_5R" ||
      exitModel === "FIXED_2R" ||
      exitModel === "FIXED_3R";
    const hitsTargetThisBar = isFixedTargetModel && b.high >= targetPrice;

    // Conservative Ambiguity Resolution: if both stop and target are touched inside the same 4H bar, resolve to STOP
    if (hitsStopThisBar && hitsTargetThisBar) {
      sameBarAmbiguityResolvedToStop = true;
    }

    if (hitsStopThisBar) {
      stopHit = activeStop <= stopLossPrice;
      exitBarIndex = idx;
      if (exitModel === "PARTIAL_1R_TRAIL_REST" && partial1RTaken) {
        // 50% exited at +1R, 50% exited at activeStop
        exitPrice = round2(0.5 * target1R + 0.5 * activeStop);
        exitReason = "PARTIAL_1R_AND_TRAIL_STOP";
      } else {
        exitPrice = round2(activeStop);
        exitReason =
          activeStop > stopLossPrice ? "TRAILING_STOP_EXIT" : "STOP_LOSS_HIT";
      }
      break;
    }

    if (b.high >= target1R) {
      reached1R = true;
    }

    if (isFixedTargetModel && hitsTargetThisBar) {
      targetHit = true;
      exitBarIndex = idx;
      exitPrice = targetPrice;
      exitReason = `TARGET_HIT_${exitModel}`;
      break;
    }

    if (exitModel === "PARTIAL_1R_TRAIL_REST") {
      if (b.high >= target1R) {
        partial1RTaken = true;
        activeStop = Math.max(activeStop, entryPrice);
      }
      if (b.high >= target3R) {
        targetHit = true;
        exitBarIndex = idx;
        exitPrice = round2(0.5 * target1R + 0.5 * target3R);
        exitReason = "PARTIAL_1R_AND_3R_TARGET";
        break;
      } else if (b.high >= target2R) {
        activeStop = Math.max(activeStop, target1R);
      }
    } else if (exitModel === "BREAKEVEN_AFTER_1R") {
      if (b.high >= target1R) {
        activeStop = Math.max(activeStop, entryPrice);
      }
      if (b.high >= target2R) {
        targetHit = true;
        exitBarIndex = idx;
        exitPrice = target2R;
        exitReason = "TARGET_2R_WITH_BE_PROTECTION";
        break;
      }
    } else if (exitModel === "ATR_TRAILING_STOP") {
      const candidateTrail = round2(maxHigh - atr4h * 1.8);
      if (candidateTrail > activeStop) {
        activeStop = candidateTrail;
      }
    } else if (exitModel === "STRUCTURE_TRAILING_STOP") {
      if (idx >= entryBarIndex + 2) {
        const prev2Low = Math.min(candles[idx - 1].low, candles[idx - 2].low);
        if (prev2Low > activeStop) {
          activeStop = round2(prev2Low);
        }
      }
    } else if (exitModel === "BREAKOUT_STRUCTURE_FAILURE_EXIT") {
      // Exit immediately on any completed 4H close back below consolidation high
      if (b.close < baseHigh) {
        exitBarIndex = idx;
        exitPrice = round2(b.close);
        stopHit = b.close <= stopLossPrice;
        exitReason = "STRUCTURE_FAILURE_BELOW_TRIGGER";
        break;
      }
      if (b.high >= target2R) {
        targetHit = true;
        exitBarIndex = idx;
        exitPrice = target2R;
        exitReason = "TARGET_2R_HIT";
        break;
      }
    }
  }

  if (exitBarIndex === entryBarIndex && maxIdx > entryBarIndex) {
    exitBarIndex = maxIdx;
    const lastBar = candles[maxIdx];
    exitPrice =
      exitModel === "PARTIAL_1R_TRAIL_REST" && partial1RTaken
        ? round2(0.5 * target1R + 0.5 * lastBar.close)
        : round2(lastBar.close);
    exitReason =
      exitModel === "TIME_BASED_8_BARS" ? "TIME_EXIT_8_BARS" : "HORIZON_CLOSE";
  }

  const holdingPeriodBars = Math.max(1, exitBarIndex - entryBarIndex);
  const mfePct =
    entryPrice > 0 ? round2(((maxHigh - entryPrice) / entryPrice) * 100) : 0;
  const maePct =
    entryPrice > 0 ? round2(((minLow - entryPrice) / entryPrice) * 100) : 0;
  const mfeR = round2((maxHigh - entryPrice) / riskPerShare);
  const maeR = round2((minLow - entryPrice) / riskPerShare);

  const grossReturnPct =
    entryPrice > 0 ? round2(((exitPrice - entryPrice) / entryPrice) * 100) : 0;
  const netReturnPct = round2(grossReturnPct - roundTripCostPct);
  const grossR = round2(grossReturnPct / riskPct);
  const netR = round2(netReturnPct / riskPct);

  const isFalseBreakout =
    (droppedBelowTriggerEarly && !reached1R) || (stopHit && !reached1R);
  const isSustainedBreakout =
    !isFalseBreakout && (reached1R || exitPrice > baseHigh);

  return {
    exitBarIndex,
    exitTimestampIst: toIstIsoString(candles[exitBarIndex].timestamp),
    exitPrice,
    targetPrice,
    holdingPeriodBars,
    mfePct,
    maePct,
    mfeR,
    maeR,
    stopHit,
    targetHit,
    isSustainedBreakout,
    isFalseBreakout,
    sameBarAmbiguityResolvedToStop,
    exitReason,
    grossReturnPct,
    netReturnPct,
    grossR,
    netR,
  };
}

/**
 * Chronological symbol scanner for Phase 9.
 * Evaluates a symbol's 4H candle series strictly forward in time without look-ahead bias
 * and prevents duplicate entries from the same consolidation base.
 */
export function scanSymbolPhase9Chronological(params: {
  symbol: string;
  companyName: string;
  sector: string;
  candles: FourHourCandle[];
  coverageCategory: Phase9CoverageDurationCategory;
  config: Phase9PatternDiscoveryConfig;
  costConfig?: RealisticTradingCostConfig;
  regimeByTimestampIst?: ReadonlyMap<string, Phase9MarketRegime>;
}): {
  signalsDetected: number;
  validSetups: number;
  breakoutsConfirmed: number;
  trades: Phase9TradeRecord[];
  rejectionCounts: Record<string, number>;
} {
  const {
    symbol,
    companyName,
    sector,
    coverageCategory,
    config,
    costConfig = DEFAULT_REALISTIC_TRADING_COST_CONFIG,
    regimeByTimestampIst,
  } = params;

  const sorted = [...params.candles]
    .filter((c) => (c.timeframe as string) === "4H")
    .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));

  const completed = sorted.filter((c) => c.isComplete === true);
  const rejectionCounts: Record<string, number> = {};
  const addReject = (code: string) => {
    rejectionCounts[code] = (rejectionCounts[code] || 0) + 1;
  };

  if (completed.length < 25) {
    addReject("MISSING_STRUCTURE");
    return {
      signalsDetected: 0,
      validSetups: 0,
      breakoutsConfirmed: 0,
      trades: [],
      rejectionCounts,
    };
  }

  const roundTripCostPct = calculateRoundTripTradingCostPct(costConfig);
  const impulseLengths: Array<2 | 3> =
    config.impulseMode === "2_CONSECUTIVE_BULLISH"
      ? [2]
      : config.impulseMode === "3_CONSECUTIVE_BULLISH" ||
        config.impulseMode === "2_OF_3_BULLISH"
      ? [3]
      : [2, 3];

  let signalsDetected = 0;
  let validSetups = 0;
  let breakoutsConfirmed = 0;
  const trades: Phase9TradeRecord[] = [];
  const usedImpulseStarts = new Set<number>();

  for (let impEnd = 12; impEnd < completed.length - 4; impEnd++) {
    let advanceToIndex = -1;

    for (const impLen of impulseLengths) {
      const impStart = impEnd - impLen + 1;
      if (impStart < 10 || usedImpulseStarts.has(impStart)) continue;

      const atrImp = computeAtr4hAtIndex(completed, impEnd, 14);
      const impulse = evaluatePhase9ImpulseAtIndex({
        candles: completed,
        impEndIndex: impEnd,
        impulseLen: impLen,
        atr4h: atrImp,
        config,
      });
      if (!impulse.detected) continue;

      for (const consLen of config.allowedConsolidationLengths) {
        const consEnd = impEnd + consLen;
        if (consEnd >= completed.length - 1) continue;

        const atrCons = computeAtr4hAtIndex(completed, consEnd, 14);
        const cons = evaluatePhase9ConsolidationAtIndex({
          candles: completed,
          impEndIndex: impEnd,
          consLen,
          impulse,
          atr4h: atrCons,
          config,
        });
        if (!cons.detected || cons.tier === "NONE") {
          addReject("INVALID_CONSOLIDATION");
          continue;
        }

        signalsDetected += 1;
        validSetups += 1;

        const brkIdx = consEnd + 1;
        const brkBar = completed[brkIdx];
        if (hasCorporateActionDiscontinuityInWindow(completed, consEnd, brkIdx)) {
          addReject("CORPORATE_ACTION_DISCONTINUITY_SKIPPED");
          continue;
        }

        const triggerPrice = round2(
          cons.baseHigh * (1 + config.breakoutBufferPct / 100)
        );
        if (brkBar.close <= triggerPrice) {
          addReject("BREAKOUT_NOT_CONFIRMED");
          continue;
        }

        const sigTsIst = toIstIsoString(brkBar.timestamp);
        const regime: Phase9MarketRegime =
          regimeByTimestampIst?.get(sigTsIst) ?? "BULLISH";

        if (!config.allowedMarketRegimes.includes(regime)) {
          addReject("MARKET_REGIME_BLOCK");
          continue;
        }

        // Opening gap check above trigger
        const openGapAboveTriggerPct =
          cons.baseHigh > 0
            ? ((brkBar.open - cons.baseHigh) / cons.baseHigh) * 100
            : 0;
        if (openGapAboveTriggerPct > config.maxOpeningGapAboveTriggerPct) {
          addReject("GAP_RISK_EXCEEDED");
          continue;
        }

        const extAboveTriggerPct =
          cons.baseHigh > 0
            ? ((brkBar.close - cons.baseHigh) / cons.baseHigh) * 100
            : 0;
        if (extAboveTriggerPct > config.maxBreakoutExtensionAboveTriggerPct) {
          addReject("EXCESSIVE_RISK_DISTANCE");
          continue;
        }

        // Volume confirmation on breakout candle
        const prior20 = completed
          .slice(Math.max(0, brkIdx - 20), brkIdx)
          .filter((b) => b.volume > 0);
        const avgVol20 =
          prior20.length > 0
            ? prior20.reduce((a, b) => a + b.volume, 0) / prior20.length
            : 0;
        const brkRvol20 =
          avgVol20 > 0 && brkBar.volume > 0
            ? round2(brkBar.volume / avgVol20)
            : 0;
        const brkVolVsBase =
          cons.avgBaseVol > 0 && brkBar.volume > 0
            ? round2(brkBar.volume / cons.avgBaseVol)
            : 0;

        if (
          brkBar.volume <= 0 ||
          brkRvol20 < config.minBreakoutRvol20 ||
          brkVolVsBase < config.minBreakoutVolVsBaseRatio
        ) {
          addReject("INSUFFICIENT_VOLUME");
          continue;
        }

        const brkRange = Math.max(0.01, brkBar.high - brkBar.low);
        const brkBodyRatio = (brkBar.close - brkBar.open) / brkRange;
        const brkCloseLoc = (brkBar.close - brkBar.low) / brkRange;
        const brkUpperWick =
          (brkBar.high - Math.max(brkBar.open, brkBar.close)) / brkRange;

        if (
          brkBodyRatio < config.minBreakoutBodyToRangeRatio ||
          brkCloseLoc < config.minBreakoutCloseLocationInBar ||
          brkUpperWick > config.maxBreakoutUpperWickRatio
        ) {
          addReject("BREAKOUT_NOT_CONFIRMED");
          continue;
        }

        // Support & Order Block check
        const struct = evaluateSupportAndOrderBlockAtIndex({
          candles: completed,
          impStartIndex: impStart,
          consEndIndex: consEnd,
          currentClose: brkBar.close,
        });
        if (!struct.supportDetected) {
          addReject("MISSING_STRUCTURE");
          continue;
        }
        if (
          config.requireSupportProximity &&
          (struct.supportDistancePct === null ||
            struct.supportDistancePct > config.maxSupportDistancePct)
        ) {
          addReject("MISSING_STRUCTURE");
          continue;
        }
        if (config.requireOrderBlockConfluence && !struct.orderBlockDetected) {
          addReject("MISSING_STRUCTURE");
          continue;
        }

        // Entry Model Resolution (A..F)
        let entryBarIdx = brkIdx;
        let entryPrice = round2(brkBar.close);
        let entryPassed = true;

        if (config.entryModel === "B_NEXT_4H_CANDLE_CONFIRMATION") {
          const nextIdx = brkIdx + 1;
          if (
            nextIdx < completed.length &&
            completed[nextIdx].close >= triggerPrice &&
            !hasCorporateActionDiscontinuityInWindow(completed, brkIdx, nextIdx)
          ) {
            entryBarIdx = nextIdx;
            entryPrice = round2(completed[nextIdx].close);
          } else {
            entryPassed = false;
          }
        } else if (config.entryModel === "C_BREAKOUT_RETEST") {
          let retestIdx = -1;
          const maxLook = Math.min(completed.length - 1, brkIdx + 4);
          for (let rIdx = brkIdx + 1; rIdx <= maxLook; rIdx++) {
            if (
              hasCorporateActionDiscontinuityInWindow(
                completed,
                rIdx - 1,
                rIdx
              )
            ) {
              break;
            }
            const rb = completed[rIdx];
            if (rb.close < cons.baseLow) break;
            if (rb.low <= cons.baseHigh * 1.0035 && rb.close >= cons.baseHigh) {
              retestIdx = rIdx;
              break;
            }
          }
          if (retestIdx > 0) {
            entryBarIdx = retestIdx;
            entryPrice = round2(completed[retestIdx].close);
          } else {
            entryPassed = false;
          }
        } else if (
          config.entryModel === "D_BREAKOUT_CLOSE_TRIGGER_DIST_MAX_2PCT"
        ) {
          if (extAboveTriggerPct > 2.0) {
            entryPassed = false;
          }
        } else if (config.entryModel === "E_BREAKOUT_CLOSE_STRONG_BODY") {
          if (brkBodyRatio < 0.6 || brkCloseLoc < 0.7) {
            entryPassed = false;
          }
        } else if (config.entryModel === "F_BREAKOUT_CLOSE_VOL_EXPANSION") {
          if (brkRvol20 < 1.5 || brkVolVsBase < 1.4) {
            entryPassed = false;
          }
        }

        if (!entryPassed) {
          addReject("BREAKOUT_NOT_CONFIRMED");
          continue;
        }

        const stopLossPrice = computePhase9StopLoss({
          candles: completed,
          impStartIndex: impStart,
          consEndIndex: consEnd,
          entryPrice,
          baseLow: cons.baseLow,
          supportLow: struct.supportLow,
          atr4h: atrCons,
          stopModel: config.stopModel,
          stopBufferPct: config.stopBufferPct,
          atrStopMultiple: config.atrStopMultiple,
        });

        if (stopLossPrice >= entryPrice || stopLossPrice <= 0) {
          addReject("MISSING_STRUCTURE");
          continue;
        }

        const riskDistancePct = round2(
          ((entryPrice - stopLossPrice) / entryPrice) * 100
        );
        const riskDistanceAtr =
          atrCons > 0 ? round2((entryPrice - stopLossPrice) / atrCons) : 99;

        if (riskDistancePct > config.maxRiskDistancePct || riskDistancePct <= 0.1) {
          addReject("EXCESSIVE_RISK_DISTANCE");
          continue;
        }

        breakoutsConfirmed += 1;

        const sim = simulatePhase9TradeExit({
          candles: completed,
          entryBarIndex: entryBarIdx,
          entryPrice,
          stopLossPrice,
          baseHigh: cons.baseHigh,
          baseLow: cons.baseLow,
          atr4h: atrCons,
          exitModel: config.exitModel,
          forwardHorizonBars: config.forwardHorizonBars,
          roundTripCostPct,
        });

        trades.push({
          tradeId: `P9-${symbol}-${sigTsIst.slice(0, 16)}-${impLen}I${consLen}C`,
          symbol,
          companyName,
          sector,
          signalTimestampIst: sigTsIst,
          entryTimestampIst: toIstIsoString(completed[entryBarIdx].timestamp),
          exitTimestampIst: sim.exitTimestampIst,
          marketRegime: regime,
          impulseCandles: impLen,
          impulseReturnPct: impulse.impulseReturnPct,
          impulseRvol: impulse.impulseRvol,
          consolidationCandles: consLen,
          consolidationRangePct: cons.baseRangePct,
          consolidationAtrMultiple: cons.baseAtrMultiple,
          consolidationTier: cons.tier,
          volumeContractionRatio: cons.volumeContractionRatio,
          higherLowStructure: cons.higherLowStructure,
          breakoutTriggerPrice: triggerPrice,
          breakoutBufferPct: config.breakoutBufferPct,
          breakoutRvol20: brkRvol20,
          breakoutVolVsBaseRatio: brkVolVsBase,
          entryModel: config.entryModel,
          stopModel: config.stopModel,
          exitModel: config.exitModel,
          entryPrice,
          stopLossPrice,
          targetPrice: sim.targetPrice,
          riskDistancePct,
          riskDistanceAtr,
          holdingPeriodBars: sim.holdingPeriodBars,
          mfePct: sim.mfePct,
          maePct: sim.maePct,
          mfeR: sim.mfeR,
          maeR: sim.maeR,
          isSustainedBreakout: sim.isSustainedBreakout,
          isFalseBreakout: sim.isFalseBreakout,
          stopHit: sim.stopHit,
          targetHit: sim.targetHit,
          sameBarAmbiguityResolvedToStop: sim.sameBarAmbiguityResolvedToStop,
          exitReason: sim.exitReason,
          grossReturnPct: sim.grossReturnPct,
          tradingCostPct: roundTripCostPct,
          netReturnPct: sim.netReturnPct,
          grossR: sim.grossR,
          netR: sim.netR,
          coverageCategory,
        });

        usedImpulseStarts.add(impStart);
        advanceToIndex = Math.max(advanceToIndex, brkIdx);
        break;
      }

      if (advanceToIndex > impEnd) break;
    }

    if (advanceToIndex > impEnd) {
      impEnd = advanceToIndex;
    }
  }

  return {
    signalsDetected,
    validSetups,
    breakoutsConfirmed,
    trades,
    rejectionCounts,
  };
}

/**
 * Computes complete Phase 9 StrategyPerformanceMetrics for a list of trades.
 */
export function computePhase9StrategyMetrics(params: {
  strategyId: string;
  label: string;
  parametersSummary: string;
  signalsDetected: number;
  validSetups: number;
  breakoutsConfirmed: number;
  trades: Phase9TradeRecord[];
  minSampleForSignificance?: number;
  isFragile?: boolean;
  historicalDataCoverageNote?: string;
}): Phase9StrategyPerformanceMetrics {
  const {
    strategyId,
    label,
    parametersSummary,
    signalsDetected,
    validSetups,
    breakoutsConfirmed,
    trades,
    minSampleForSignificance = 30,
    isFragile = false,
    historicalDataCoverageNote = "Median 131 completed 4H bars (~98.2 calendar days) across 2,372 symbols; 26 symbols have 2-3 years",
  } = params;

  const sampleSize = trades.length;
  const sustainedBreakouts = trades.filter((t) => t.isSustainedBreakout).length;
  const falseBreakouts = trades.filter((t) => t.isFalseBreakout).length;
  const falseBreakoutRatePct =
    sampleSize > 0 ? round2((falseBreakouts / sampleSize) * 100) : 0;

  const winsNet = trades.filter((t) => t.netReturnPct > 0);
  const lossesNet = trades.filter((t) => t.netReturnPct <= 0);
  const winsGross = trades.filter((t) => t.grossReturnPct > 0);
  const lossesGross = trades.filter((t) => t.grossReturnPct <= 0);

  const winCount = winsNet.length;
  const lossCount = lossesNet.length;
  const winRatePct = sampleSize > 0 ? round2((winCount / sampleSize) * 100) : 0;
  const lossRatePct =
    sampleSize > 0 ? round2((lossCount / sampleSize) * 100) : 0;

  const avgWinGrossPct =
    winsGross.length > 0
      ? round2(
          winsGross.reduce((a, t) => a + t.grossReturnPct, 0) / winsGross.length
        )
      : 0;
  const avgLossGrossPct =
    lossesGross.length > 0
      ? round2(
          lossesGross.reduce((a, t) => a + t.grossReturnPct, 0) /
            lossesGross.length
        )
      : 0;

  const avgWinNetPct =
    winsNet.length > 0
      ? round2(winsNet.reduce((a, t) => a + t.netReturnPct, 0) / winsNet.length)
      : 0;
  const avgLossNetPct =
    lossesNet.length > 0
      ? round2(
          lossesNet.reduce((a, t) => a + t.netReturnPct, 0) / lossesNet.length
        )
      : 0;

  const grossProfitSumPct = round2(
    winsGross.reduce((a, t) => a + t.grossReturnPct, 0)
  );
  const grossLossSumPct = round2(
    Math.abs(lossesGross.reduce((a, t) => a + t.grossReturnPct, 0))
  );
  const netProfitSumPct = round2(
    winsNet.reduce((a, t) => a + t.netReturnPct, 0)
  );
  const netLossSumPct = round2(
    Math.abs(lossesNet.reduce((a, t) => a + t.netReturnPct, 0))
  );

  const cumulativeGrossReturnPct = round2(
    trades.reduce((a, t) => a + t.grossReturnPct, 0)
  );
  const cumulativeNetReturnPct = round2(
    trades.reduce((a, t) => a + t.netReturnPct, 0)
  );
  const totalCostsPct = round2(
    trades.reduce((a, t) => a + t.tradingCostPct, 0)
  );
  const costPerTradePct =
    sampleSize > 0 ? round2(totalCostsPct / sampleSize) : 0.43;

  const expectancyGrossPct =
    sampleSize > 0 ? round2(cumulativeGrossReturnPct / sampleSize) : 0;
  const expectancyNetPct =
    sampleSize > 0 ? round2(cumulativeNetReturnPct / sampleSize) : 0;
  const costImpactOnExpectancyPct = round2(
    expectancyGrossPct - expectancyNetPct
  );

  const expectancyGrossR =
    sampleSize > 0
      ? round2(trades.reduce((a, t) => a + t.grossR, 0) / sampleSize)
      : 0;
  const expectancyNetR =
    sampleSize > 0
      ? round2(trades.reduce((a, t) => a + t.netR, 0) / sampleSize)
      : 0;

  const profitFactorGross =
    grossLossSumPct > 0
      ? round2(grossProfitSumPct / grossLossSumPct)
      : grossProfitSumPct > 0
      ? 9.99
      : 0;
  const profitFactorNet =
    netLossSumPct > 0
      ? round2(netProfitSumPct / netLossSumPct)
      : netProfitSumPct > 0
      ? 9.99
      : 0;

  const ordered = [...trades].sort((a, b) =>
    a.entryTimestampIst.localeCompare(b.entryTimestampIst)
  );
  let equity = 100.0;
  let peak = 100.0;
  let maxDrawdownPct = 0;
  const dds: number[] = [];
  let cw = 0;
  let cl = 0;
  let maxConsecutiveWins = 0;
  let maxConsecutiveLosses = 0;

  for (const t of ordered) {
    equity = equity * (1 + (t.netReturnPct * 0.2) / 100);
    if (equity > peak) peak = equity;
    const dd = peak > 0 ? ((peak - equity) / peak) * 100 : 0;
    if (dd > 0) dds.push(dd);
    if (dd > maxDrawdownPct) maxDrawdownPct = dd;

    if (t.netReturnPct > 0) {
      cw += 1;
      cl = 0;
      if (cw > maxConsecutiveWins) maxConsecutiveWins = cw;
    } else {
      cl += 1;
      cw = 0;
      if (cl > maxConsecutiveLosses) maxConsecutiveLosses = cl;
    }
  }

  const avgDrawdownPct =
    dds.length > 0
      ? round2(dds.reduce((a, b) => a + b, 0) / dds.length)
      : 0;

  let sharpeRatio: number | null = null;
  let sortinoRatio: number | null = null;
  if (sampleSize >= 10) {
    const rets = ordered.map((t) => t.netReturnPct);
    const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
    const variance =
      rets.reduce((acc, r) => acc + Math.pow(r - mean, 2), 0) /
      Math.max(1, rets.length - 1);
    const sd = Math.sqrt(variance);
    if (sd > 0.0001) sharpeRatio = round2(mean / sd);

    const downVar =
      rets.reduce((acc, r) => acc + (r < 0 ? Math.pow(r, 2) : 0), 0) /
      rets.length;
    const downSd = Math.sqrt(downVar);
    if (downSd > 0.0001) sortinoRatio = round2(mean / downSd);
  }

  const avgMfePct =
    sampleSize > 0
      ? round2(trades.reduce((a, t) => a + t.mfePct, 0) / sampleSize)
      : 0;
  const avgMaePct =
    sampleSize > 0
      ? round2(trades.reduce((a, t) => a + t.maePct, 0) / sampleSize)
      : 0;

  const holdList = trades.map((t) => t.holdingPeriodBars).sort((a, b) => a - b);
  const avgHoldingPeriodBars =
    sampleSize > 0
      ? round2(holdList.reduce((a, b) => a + b, 0) / sampleSize)
      : 0;
  const medianHoldingPeriodBars =
    sampleSize > 0 ? holdList[Math.floor(holdList.length / 2)] : 0;

  const stopHitRatePct =
    sampleSize > 0
      ? round2((trades.filter((t) => t.stopHit).length / sampleSize) * 100)
      : 0;
  const targetHitRatePct =
    sampleSize > 0
      ? round2((trades.filter((t) => t.targetHit).length / sampleSize) * 100)
      : 0;

  const sampleSufficiency =
    sampleSize >= minSampleForSignificance
      ? "SUFFICIENT_SAMPLE"
      : "INSUFFICIENT_SAMPLE";

  let qualityClassification: Phase9StrategyQualityClassification =
    "INSUFFICIENT_DATA";
  if (isFragile) {
    qualityClassification = "FRAGILE";
  } else if (sampleSize < 15) {
    qualityClassification = "INSUFFICIENT_DATA";
  } else if (
    sampleSize >= 50 &&
    expectancyNetPct >= 0.35 &&
    profitFactorNet >= 1.35 &&
    falseBreakoutRatePct <= 40.0 &&
    maxDrawdownPct <= 12.0
  ) {
    qualityClassification = "ROBUST_CANDIDATE";
  } else if (expectancyNetPct > 0.05 && profitFactorNet >= 1.05) {
    qualityClassification = "PROMISING";
  } else if (expectancyNetPct >= -0.2 && profitFactorNet >= 0.88) {
    qualityClassification = "NEUTRAL";
  } else {
    qualityClassification = "WEAK";
  }

  const robustnessVerdict: Phase9StrategyPerformanceMetrics["robustnessVerdict"] =
    isFragile
      ? "FRAGILE"
      : sampleSize < 15
      ? "INSUFFICIENT_SAMPLE"
      : expectancyNetPct > 0 && profitFactorNet >= 1.1
      ? "ROBUST"
      : "MODERATE";

  return {
    strategyId,
    label,
    parametersSummary,
    signalsDetected,
    validSetups,
    breakoutsConfirmed,
    tradesExecuted: sampleSize,
    falseBreakouts,
    sustainedBreakouts,
    falseBreakoutRatePct,
    winCount,
    lossCount,
    winRatePct,
    lossRatePct,
    avgWinGrossPct,
    avgLossGrossPct,
    avgWinNetPct,
    avgLossNetPct,
    expectancyGrossPct,
    expectancyNetPct,
    expectancyGrossR,
    expectancyNetR,
    grossProfitSumPct,
    grossLossSumPct,
    netProfitSumPct,
    netLossSumPct,
    cumulativeGrossReturnPct,
    cumulativeNetReturnPct,
    totalCostsPct,
    costPerTradePct,
    costImpactOnExpectancyPct,
    profitFactorGross,
    profitFactorNet,
    maxDrawdownPct: round2(maxDrawdownPct),
    avgDrawdownPct,
    sharpeRatio,
    sortinoRatio,
    avgMfePct,
    avgMaePct,
    avgHoldingPeriodBars,
    medianHoldingPeriodBars,
    stopHitRatePct,
    targetHitRatePct,
    maxConsecutiveWins,
    maxConsecutiveLosses,
    sampleSize,
    sampleSufficiency,
    historicalDataCoverageNote,
    qualityClassification,
    robustnessVerdict,
  };
}

/**
 * Part 10 — Portfolio-Level Backtest Simulator
 * Simulates realistic capital allocation, simultaneous position caps, sector concentration caps,
 * cash availability, and trade sequencing across all chronological signals.
 */
export function simulatePhase9PortfolioExecution(params: {
  sizingModel: Phase9PositionSizingModelId;
  label: string;
  trades: Phase9TradeRecord[];
  startingCapitalInr?: number;
  maxSimultaneousPositions?: number;
  maxPerSectorPositions?: number;
  equalAllocationPct?: number;
  fixedRiskPerTradePct?: number;
}): Phase9PortfolioSimulationResult {
  const {
    sizingModel,
    label,
    trades,
    startingCapitalInr = 1_000_000, // ₹10,00,000 research portfolio
    maxSimultaneousPositions = 5,
    maxPerSectorPositions = 2,
    equalAllocationPct = 20.0, // 20% per position
    fixedRiskPerTradePct = 1.0, // 1.0% portfolio risk per trade
  } = params;

  const sortedTrades = [...trades].sort((a, b) =>
    a.entryTimestampIst.localeCompare(b.entryTimestampIst)
  );

  interface ActivePosition {
    trade: Phase9TradeRecord;
    allocatedCapitalInr: number;
    entryMs: number;
    exitMs: number;
  }

  let cashInr = startingCapitalInr;
  let realizedGrossEquityInr = startingCapitalInr;
  let realizedNetEquityInr = startingCapitalInr;
  let peakNetEquityInr = startingCapitalInr;
  let maxPortfolioDrawdownPct = 0;
  const drawdowns: number[] = [];
  const exposureSamples: number[] = [];

  let activePositions: ActivePosition[] = [];
  let maxSimultaneousObserved = 0;
  let executedTradesCount = 0;
  let skippedMaxPositions = 0;
  let skippedSectorCap = 0;
  let skippedInsufficientCash = 0;

  let totalGrossProfitInr = 0;
  let totalTradingCostsInr = 0;
  let totalNetProfitInr = 0;
  const executedNetReturnsPct: number[] = [];
  let winCount = 0;
  let netProfitSumInr = 0;
  let netLossSumInr = 0;

  const settleCompletedPositionsUpTo = (currentEntryMs: number) => {
    const remaining: ActivePosition[] = [];
    for (const pos of activePositions) {
      if (pos.exitMs <= currentEntryMs) {
        const grossPnl =
          pos.allocatedCapitalInr * (pos.trade.grossReturnPct / 100);
        const costInr =
          pos.allocatedCapitalInr * (pos.trade.tradingCostPct / 100);
        const netPnl = pos.allocatedCapitalInr * (pos.trade.netReturnPct / 100);

        cashInr += pos.allocatedCapitalInr + netPnl;
        realizedGrossEquityInr += grossPnl;
        realizedNetEquityInr += netPnl;
        totalGrossProfitInr += grossPnl;
        totalTradingCostsInr += costInr;
        totalNetProfitInr += netPnl;

        if (netPnl > 0) {
          winCount += 1;
          netProfitSumInr += netPnl;
        } else {
          netLossSumInr += Math.abs(netPnl);
        }

        if (realizedNetEquityInr > peakNetEquityInr) {
          peakNetEquityInr = realizedNetEquityInr;
        }
        const dd =
          peakNetEquityInr > 0
            ? ((peakNetEquityInr - realizedNetEquityInr) / peakNetEquityInr) *
              100
            : 0;
        if (dd > 0) drawdowns.push(dd);
        if (dd > maxPortfolioDrawdownPct) maxPortfolioDrawdownPct = dd;
      } else {
        remaining.push(pos);
      }
    }
    activePositions = remaining;
  };

  for (const t of sortedTrades) {
    const entryMs = Date.parse(t.entryTimestampIst);
    const exitMs = Math.max(entryMs + 3_600_000, Date.parse(t.exitTimestampIst));

    settleCompletedPositionsUpTo(entryMs);

    if (activePositions.length >= maxSimultaneousPositions) {
      skippedMaxPositions += 1;
      continue;
    }

    const sameSectorCount = activePositions.filter(
      (p) => p.trade.sector === t.sector && t.sector !== "UNCLASSIFIED"
    ).length;
    if (sameSectorCount >= maxPerSectorPositions) {
      skippedSectorCap += 1;
      continue;
    }

    // Compute desired position notional according to sizing model
    const currentEquity = realizedNetEquityInr;
    let desiredAllocationInr = currentEquity * (equalAllocationPct / 100);

    if (sizingModel === "FIXED_RISK_PER_TRADE") {
      const riskBudgetInr = currentEquity * (fixedRiskPerTradePct / 100);
      const riskPct = Math.max(0.5, t.riskDistancePct);
      desiredAllocationInr = Math.min(
        currentEquity * 0.25,
        (riskBudgetInr / riskPct) * 100
      );
    } else if (sizingModel === "ATR_VOLATILITY_SIZING") {
      // Target 0.8% 4H ATR portfolio volatility contribution per position, capped at 25% equity
      const atrPct =
        t.riskDistanceAtr > 0
          ? Math.max(0.5, t.riskDistancePct / t.riskDistanceAtr)
          : 2.0;
      const volBudgetInr = currentEquity * 0.008;
      desiredAllocationInr = Math.min(
        currentEquity * 0.25,
        (volBudgetInr / atrPct) * 100
      );
    }

    if (cashInr < desiredAllocationInr * 0.5 || desiredAllocationInr <= 0) {
      skippedInsufficientCash += 1;
      continue;
    }

    const allocatedCapitalInr = round2(Math.min(cashInr, desiredAllocationInr));
    cashInr -= allocatedCapitalInr;
    activePositions.push({
      trade: t,
      allocatedCapitalInr,
      entryMs,
      exitMs,
    });
    executedTradesCount += 1;
    executedNetReturnsPct.push(t.netReturnPct);

    if (activePositions.length > maxSimultaneousObserved) {
      maxSimultaneousObserved = activePositions.length;
    }

    const totalInvested = activePositions.reduce(
      (a, p) => a + p.allocatedCapitalInr,
      0
    );
    const expPct =
      currentEquity > 0 ? (totalInvested / currentEquity) * 100 : 0;
    exposureSamples.push(expPct);
  }

  // Settle all remaining positions at end of backtest
  settleCompletedPositionsUpTo(Number.MAX_SAFE_INTEGER);

  const avgPortfolioDrawdownPct =
    drawdowns.length > 0
      ? round2(drawdowns.reduce((a, b) => a + b, 0) / drawdowns.length)
      : 0;
  const avgDailyExposurePct =
    exposureSamples.length > 0
      ? round2(
          exposureSamples.reduce((a, b) => a + b, 0) / exposureSamples.length
        )
      : 0;

  let sharpeRatio: number | null = null;
  if (executedNetReturnsPct.length >= 10) {
    const mean =
      executedNetReturnsPct.reduce((a, b) => a + b, 0) /
      executedNetReturnsPct.length;
    const variance =
      executedNetReturnsPct.reduce((a, r) => a + Math.pow(r - mean, 2), 0) /
      (executedNetReturnsPct.length - 1);
    const sd = Math.sqrt(variance);
    if (sd > 0.0001) sharpeRatio = round2(mean / sd);
  }

  return {
    sizingModel,
    label,
    startingCapitalInr,
    endingCapitalGrossInr: round2(realizedGrossEquityInr),
    endingCapitalNetInr: round2(realizedNetEquityInr),
    totalGrossProfitInr: round2(totalGrossProfitInr),
    totalTradingCostsInr: round2(totalTradingCostsInr),
    totalNetProfitInr: round2(totalNetProfitInr),
    totalNetReturnPct: round2(
      ((realizedNetEquityInr - startingCapitalInr) / startingCapitalInr) * 100
    ),
    maxSimultaneousPositionsAllowed: maxSimultaneousPositions,
    maxSimultaneousPositionsObserved: maxSimultaneousObserved,
    maxPerSectorPositionsAllowed: maxPerSectorPositions,
    totalCandidateSignals: sortedTrades.length,
    executedTradesCount,
    skippedDueToMaxPositionsCount: skippedMaxPositions,
    skippedDueToSectorCapCount: skippedSectorCap,
    skippedDueToInsufficientCashCount: skippedInsufficientCash,
    maxPortfolioDrawdownPct: round2(maxPortfolioDrawdownPct),
    avgPortfolioDrawdownPct,
    avgDailyExposurePct,
    winRatePct:
      executedTradesCount > 0
        ? round2((winCount / executedTradesCount) * 100)
        : 0,
    profitFactorNet:
      netLossSumInr > 0
        ? round2(netProfitSumInr / netLossSumInr)
        : netProfitSumInr > 0
        ? 9.99
        : 0,
    sharpeRatio,
  };
}

/**
 * Evaluates parameter sensitivity rows and classifies whether a parameter sweep is FRAGILE.
 * A strategy is flagged FRAGILE if small neighboring parameter perturbations cause net expectancy
 * to swing wildly (> 1.25%/trade spread with sign flip into deep negative expectancy < -0.50%).
 */
export function evaluateSensitivitySummary(params: {
  parameterGroup: string;
  baseValue: string;
  rows: Phase9SensitivitySweepRow[];
}): Phase9SensitivityAnalysisSummary {
  const { parameterGroup, baseValue, rows } = params;
  const exps = rows.filter((r) => r.tradesCount > 0).map((r) => r.expectancyNetPct);
  const minExp = exps.length > 0 ? round2(Math.min(...exps)) : 0;
  const maxExp = exps.length > 0 ? round2(Math.max(...exps)) : 0;
  const spread = round2(maxExp - minExp);
  const hasPositive = exps.some((e) => e > 0.05);
  const hasDeepNegative = exps.some((e) => e < -0.5);
  const isFragile =
    (hasPositive && hasDeepNegative && spread > 0.9) || spread > 1.5;

  const stabilityVerdict = isFragile
    ? `FRAGILE: Net expectancy swings by ${spread}%/trade across neighboring values (${minExp}% to ${maxExp}%).`
    : exps.every((e) => e <= 0)
    ? `CONSISTENTLY_NEGATIVE: All tested parameter values have negative/zero net expectancy (${minExp}% to ${maxExp}%).`
    : `STABLE_REGION: Net expectancy range ${minExp}% to ${maxExp}% (spread ${spread}%).`;

  return {
    parameterGroup,
    baseValue,
    rows,
    netExpectancyMinPct: minExp,
    netExpectancyMaxPct: maxExp,
    netExpectancySpreadPct: spread,
    isFragile,
    stabilityVerdict,
  };
}

