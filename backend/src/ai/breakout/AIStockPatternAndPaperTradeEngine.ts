/**
 * Phase 20 & Phase 21 — AI Stock Pattern Detection, Full-Universe Consolidation & Automatic Paper Trade Engine
 * -------------------------------------------------------------------------------------------------------------
 * Reuses existing Trading Journey infrastructure:
 * - OHLCV 4H session block data from `ai_universe_live_scan_results.json` & `AIStocksDataBridgeService`
 * - Existing `AutomatedBreakoutPaperTradingEngine` (Phase 15), `CentralizedRiskManagementEngine` (Phase 14),
 *   and `PaperTradingOperationsEngine` (Phase 13)
 * - Strictly preserves score separation (`aiConvictionScore` vs `strategy03Priority4hScore` / `aiStockScore`)
 *
 * Implements:
 * - Phase 21 Section 1: All-Stocks Consolidation Scanning across the full AI Stock selected universe (all 2,403 symbols)
 *   with stock-specific Consolidation High, Low, Range %, Duration, Strength Score, Volume Contraction, ATR Contraction,
 *   Resistance/Breakout Level, Support Level, Pattern Status, Last Updated, and Data Freshness.
 * - Phase 21 Section 2: 10-State Consolidation & Paper Trade Lifecycle:
 *   `NO_PATTERN` -> `IMPULSE_DETECTED` -> `CONSOLIDATION_FORMING` -> `CONSOLIDATION_VALID` -> `BREAKOUT_READY` ->
 *   `BREAKOUT_CONFIRMED` -> `PAPER_TRADE_OPEN` -> `TP_HIT` / `SL_HIT` / `INVALIDATED`
 * - Phase 21 Section 3–8: Breakout confirmation, Automatic Paper Entry via Phase 15 engine, Mandatory SL & TP (2R default),
 *   Automatic Position Monitoring with conservative SL-first same-candle tie-breaking, Canonical Exit Reasons
 *   (`STOP_LOSS`, `TAKE_PROFIT`, `MANUAL_EXIT`, `RISK_EXIT`), Realized & Daily P&L updates, and Restart Recovery.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  AutomatedBreakoutPaperTradingEngine,
  automatedBreakoutPaperTradingEngine as defaultAutoPaperEngine,
} from "../../paper/AutomatedBreakoutPaperTradingEngine";
import type { Phase15BreakoutSignalCandidate } from "../../../../lib/paper/automatedBreakoutPaperTypes";
import {
  PaperTradingOperationsEngine,
  paperTradingOperationsEngine as defaultPaperOpsEngine,
} from "../../paper/PaperTradingOperationsEngine";
import {
  CentralizedRiskManagementEngine,
  centralizedRiskManagementEngine as defaultRiskEngine,
} from "../../risk/CentralizedRiskManagementEngine";
import {
  evaluateFiveMinuteStrongBreakout,
  type FiveMinuteBreakoutEvaluationResult,
  type FiveMinuteBreakoutMonitoringStatus,
  type FiveMinuteOhlcvCandle,
} from "./FiveMinuteBreakoutConfirmation";
import {
  PHASE20_AUTO_PAPER_TRADE_DEFAULT,
  PHASE20_BROKER_EXECUTION,
  PHASE20_FAIL_CLOSED_ON_RISK_FAILURE,
  PHASE20_LIVE_TRADING,
  PHASE20_PAPER_TRADING_ONLY,
  PHASE20_REAL_BROKER_ORDERS,
  type Phase20AIExplanation,
  type Phase20AutoTradeVisibilityRow,
  type Phase20AutoTradeVisibilityStatus,
  type Phase20AutomationControlState,
  type Phase20BreakoutLifecycleState,
  type Phase20BreakoutWatchlistRow,
  type Phase20ChartMarkings,
  type Phase20ConsolidationBreakoutConfirmation,
  type Phase20ConsolidationResult,
  type Phase20ConsolidationState,
  type Phase20EvaluatedStockPatternRecord,
  type Phase20OhlcvCandle,
  type Phase20PatternAnalysisSummary,
  type Phase20PatternBadge,
  type Phase20PatternScannerSnapshot,
  type Phase20PreviousDayBreakoutResult,
  type Phase20StrongBullishImpulseResult,
  type Phase20TopOverviewCounts,
  type Phase21CanonicalExitReason,
  type Phase21ConsolidationLifecycleState,
  type Phase21PaperPnlSummary,
  type BreakoutRetestLifecycleRecord,
  type Phase23UniverseTelemetry,
} from "../../../../lib/ai/aiStockPatternPhase20Types";
import {
  isTrustedPriceForPaperEntry,
  type CanonicalPriceStatus,
} from "../../../../lib/market/canonicalPriceTypes";
import {
  breakoutRetestLifecycleManager,
  BreakoutRetestLifecycleManager,
  LifecyclePersistenceError,
  type EvaluateBreakoutRetestInput,
} from "./BreakoutRetestLifecycleManager";
import {
  AIUniverseProductionService,
  aiUniverseProductionService,
  fetchYahoo5mCandlesForSymbol,
  type PersistedUniverseStockRow,
} from "./AIUniverseProductionService";

function round2(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}

export function mapToPhase21CanonicalExitReason(
  rawExitReason: string | null | undefined
): Phase21CanonicalExitReason | null {
  if (!rawExitReason) return null;
  const upper = rawExitReason.toUpperCase();
  if (upper.includes("TARGET") || upper.includes("TAKE_PROFIT") || upper.includes("TP_HIT")) {
    return "TAKE_PROFIT";
  }
  if (upper.includes("STOP") || upper.includes("SL_HIT") || upper.includes("TRAILING_STOP")) {
    return "STOP_LOSS";
  }
  if (
    upper.includes("KILL_SWITCH") ||
    upper.includes("RISK") ||
    upper.includes("LIQUIDATION")
  ) {
    return "RISK_EXIT";
  }
  return "MANUAL_EXIT";
}

export function computeConsolidationStrengthScore(params: {
  detected: boolean;
  state: Phase20ConsolidationState;
  rangePct: number | null;
  volumeContractionRatio: number | null;
  atrContractionRatio: number | null;
  retainedImpulseFraction: number | null;
  candleCount: number;
}): number {
  if (
    !params.detected ||
    params.state === "INVALID" ||
    params.state === "FAILED" ||
    params.rangePct === null
  ) {
    return 0;
  }

  // 1. Range tightness component (0..40 pts)
  const tightnessPts =
    params.rangePct <= 2.0
      ? 40
      : params.rangePct <= 3.5
      ? 34
      : params.rangePct <= 5.0
      ? 26
      : params.rangePct <= 7.5
      ? 18
      : 5;

  // 2. Volume contraction component (0..25 pts)
  const volRatio = params.volumeContractionRatio ?? 1.0;
  const volPts =
    volRatio <= 0.55
      ? 25
      : volRatio <= 0.75
      ? 20
      : volRatio <= 0.95
      ? 15
      : 8;

  // 3. ATR contraction component (0..20 pts)
  const atrRatio = params.atrContractionRatio ?? 1.0;
  const atrPts =
    atrRatio <= 0.55
      ? 20
      : atrRatio <= 0.75
      ? 16
      : atrRatio <= 0.95
      ? 12
      : 6;

  // 4. Impulse retention & duration maturity (0..15 pts)
  const retained = params.retainedImpulseFraction ?? 0.5;
  const retentionPts =
    retained >= 0.65 ? 10 : retained >= 0.45 ? 7 : retained >= 0.35 ? 4 : 0;
  const durationPts = params.candleCount >= 4 && params.candleCount <= 7 ? 5 : 3;

  return Math.min(
    100,
    Math.max(0, tightnessPts + volPts + atrPts + retentionPts + durationPts)
  );
}

export function derivePhase21ConsolidationLifecycleState(params: {
  impulse: Phase20StrongBullishImpulseResult;
  consolidation: Phase20ConsolidationResult;
  breakoutConfirmation: Phase20ConsolidationBreakoutConfirmation;
  hasOpenPaperTrade: boolean;
  closedTradeCanonicalExitReason: Phase21CanonicalExitReason | null;
}): Phase21ConsolidationLifecycleState {
  if (params.closedTradeCanonicalExitReason === "TAKE_PROFIT") {
    return "TP_HIT";
  }
  if (params.closedTradeCanonicalExitReason === "STOP_LOSS") {
    return "SL_HIT";
  }
  if (params.hasOpenPaperTrade) {
    return "PAPER_TRADE_OPEN";
  }
  if (
    params.breakoutConfirmation.lifecycleState === "CONFIRMED" ||
    params.breakoutConfirmation.lifecycleState === "PAPER_ORDER_CREATED"
  ) {
    return "BREAKOUT_CONFIRMED";
  }
  if (
    params.breakoutConfirmation.lifecycleState === "FAILED_BREAKOUT" ||
    params.consolidation.state === "FAILED" ||
    (params.impulse.detected &&
      params.breakoutConfirmation.lifecycleState === "INVALIDATED" &&
      params.consolidation.consolidationLow !== null)
  ) {
    return "INVALIDATED";
  }
  if (
    params.consolidation.state === "BREAKOUT_READY" ||
    params.breakoutConfirmation.lifecycleState === "BREAKOUT_READY" ||
    params.breakoutConfirmation.lifecycleState === "BREAKOUT_DETECTED"
  ) {
    return "BREAKOUT_READY";
  }
  if (
    params.consolidation.detected &&
    (params.consolidation.state === "VALID" ||
      params.consolidation.state === "TIGHT")
  ) {
    return "CONSOLIDATION_VALID";
  }
  if (params.consolidation.detected && params.consolidation.state === "FORMING") {
    return "CONSOLIDATION_FORMING";
  }
  if (params.impulse.detected) {
    return "IMPULSE_DETECTED";
  }
  return "NO_PATTERN";
}

export interface Phase20PatternThresholdsConfig {
  minSingleCandleBodyPct: number;
  minBodyToRangeRatio: number;
  minImpulseTotalMovePct: number;
  maxImpulseExtendedMovePct: number;
  minImpulseVolumeExpansionRatio: number;
  minConsolidationCandles: number;
  maxConsolidationCandles: number;
  tightConsolidationMaxRangePct: number;
  validConsolidationMaxRangePct: number;
  minRetainedImpulseFraction: number;
  breakoutReadyMaxDistancePct: number;
  breakoutCloseBufferPct: number;
  minBreakoutBodyToRangeRatio: number;
  minBreakoutVolumeRatio: number;
  maxBreakoutExtensionAboveTriggerPct: number;
  maxAllowedRiskDistancePct: number;
  maxFreshDataAgeHours: number;
}

export const DEFAULT_PHASE20_THRESHOLDS: Phase20PatternThresholdsConfig = {
  minSingleCandleBodyPct: 0.75,
  minBodyToRangeRatio: 0.48,
  minImpulseTotalMovePct: 2.2,
  maxImpulseExtendedMovePct: 16.5,
  minImpulseVolumeExpansionRatio: 1.15,
  minConsolidationCandles: 3,
  maxConsolidationCandles: 10,
  tightConsolidationMaxRangePct: 3.5,
  validConsolidationMaxRangePct: 7.5,
  minRetainedImpulseFraction: 0.38,
  breakoutReadyMaxDistancePct: 0.75,
  breakoutCloseBufferPct: 0.1,
  minBreakoutBodyToRangeRatio: 0.4,
  minBreakoutVolumeRatio: 1.15,
  maxBreakoutExtensionAboveTriggerPct: 5.0,
  maxAllowedRiskDistancePct: 10.0,
  maxFreshDataAgeHours: 48,
};

export function isValidOhlcvCandle(c: Phase20OhlcvCandle | null | undefined): boolean {
  if (!c) return false;
  if (
    !Number.isFinite(c.open) ||
    !Number.isFinite(c.high) ||
    !Number.isFinite(c.low) ||
    !Number.isFinite(c.close) ||
    !Number.isFinite(c.volume)
  ) {
    return false;
  }
  if (c.open <= 0 || c.high <= 0 || c.low <= 0 || c.close <= 0 || c.volume < 0) {
    return false;
  }
  if (c.high < c.low) return false;
  if (c.high < Math.max(c.open, c.close) - 1e-4) return false;
  if (c.low > Math.min(c.open, c.close) + 1e-4) return false;
  return true;
}

export function computeAtrPct(candles: Phase20OhlcvCandle[]): number | null {
  if (candles.length < 3) return null;
  const slice = candles.slice(-15);
  let trSum = 0;
  let count = 0;
  for (let i = 1; i < slice.length; i++) {
    const cur = slice[i];
    const prev = slice[i - 1];
    const tr = Math.max(
      cur.high - cur.low,
      Math.abs(cur.high - prev.close),
      Math.abs(cur.low - prev.close)
    );
    trSum += tr;
    count += 1;
  }
  if (count === 0) return null;
  const atr = trSum / count;
  const lastClose = slice[slice.length - 1].close;
  return lastClose > 0 ? round2((atr / lastClose) * 100) : null;
}

function getTradingDateKey(c: Phase20OhlcvCandle): string {
  const ts = c.timestampIst || c.timestampIso || "";
  return ts.slice(0, 10);
}

/**
 * STEP 2A — PREVIOUS DAY BREAKOUT DETECTION
 */
export function detectPreviousDayBreakout(params: {
  candles: Phase20OhlcvCandle[];
  currentPrice?: number | null;
  thresholds?: Phase20PatternThresholdsConfig;
}): Phase20PreviousDayBreakoutResult {
  const cfg = params.thresholds ?? DEFAULT_PHASE20_THRESHOLDS;
  const candles = params.candles;

  if (!candles || candles.length < 2) {
    return {
      detected: false,
      state: "INVALID",
      previousDayDateIst: null,
      previousDayHigh: null,
      previousDayLow: null,
      previousDayClose: null,
      currentPrice: params.currentPrice ?? null,
      breakoutPrice: null,
      breakoutPct: null,
      volume: null,
      relativeVolume: null,
      volumeConfirmed: false,
      candleCompleted: false,
      wickOnlyRejected: false,
      confirmationTimestampIso: null,
      statusDetail: "INVALID: Insufficient OHLCV candle history for Previous Day Breakout.",
    };
  }

  for (const c of candles.slice(-5)) {
    if (!isValidOhlcvCandle(c)) {
      return {
        detected: false,
        state: "INVALID",
        previousDayDateIst: null,
        previousDayHigh: null,
        previousDayLow: null,
        previousDayClose: null,
        currentPrice: params.currentPrice ?? null,
        breakoutPrice: null,
        breakoutPct: null,
        volume: null,
        relativeVolume: null,
        volumeConfirmed: false,
        candleCompleted: false,
        wickOnlyRejected: false,
        confirmationTimestampIso: null,
        statusDetail: "INVALID: Corrupted or inconsistent OHLCV values detected.",
      };
    }
  }

  const dayBuckets = new Map<string, Phase20OhlcvCandle[]>();
  for (const c of candles) {
    const dayKey = getTradingDateKey(c);
    if (!dayKey) continue;
    const arr = dayBuckets.get(dayKey) ?? [];
    arr.push(c);
    dayBuckets.set(dayKey, arr);
  }

  const sortedDays = Array.from(dayBuckets.keys()).sort();
  let prevDayCandles: Phase20OhlcvCandle[] = [];
  let currDayCandles: Phase20OhlcvCandle[] = [];
  let prevDayKey: string | null = null;

  if (sortedDays.length >= 2) {
    prevDayKey = sortedDays[sortedDays.length - 2];
    const currDayKey = sortedDays[sortedDays.length - 1];
    prevDayCandles = dayBuckets.get(prevDayKey) ?? [];
    currDayCandles = dayBuckets.get(currDayKey) ?? [];
  } else {
    prevDayCandles = [candles[candles.length - 2]];
    currDayCandles = [candles[candles.length - 1]];
    prevDayKey = getTradingDateKey(candles[candles.length - 2]);
  }

  const previousDayHigh = round2(
    Math.max(...prevDayCandles.map((c) => c.high))
  );
  const previousDayLow = round2(Math.min(...prevDayCandles.map((c) => c.low)));
  const previousDayClose = round2(
    prevDayCandles[prevDayCandles.length - 1].close
  );

  const latestCandle = currDayCandles[currDayCandles.length - 1];
  const currentPrice = round2(params.currentPrice ?? latestCandle.close);
  const currHigh = Math.max(...currDayCandles.map((c) => c.high), currentPrice);

  const priorCandles = candles.slice(
    Math.max(0, candles.length - currDayCandles.length - 10),
    candles.length - currDayCandles.length
  );
  const avgPriorVol =
    priorCandles.length > 0
      ? priorCandles.reduce((acc, c) => acc + c.volume, 0) / priorCandles.length
      : latestCandle.volume;

  const rvol =
    avgPriorVol > 0 ? round2(latestCandle.volume / avgPriorVol) : 1.0;
  const volumeConfirmed = rvol >= cfg.minBreakoutVolumeRatio;

  const breakoutPct =
    previousDayHigh > 0
      ? round2(((currentPrice - previousDayHigh) / previousDayHigh) * 100)
      : 0;

  const candleRange = Math.max(0.0001, latestCandle.high - latestCandle.low);
  const candleBody = latestCandle.close - latestCandle.open;
  const bodyToRange = candleBody / candleRange;

  if (currHigh > previousDayHigh && currentPrice <= previousDayHigh) {
    return {
      detected: true,
      state: "FAILED",
      previousDayDateIst: prevDayKey,
      previousDayHigh,
      previousDayLow,
      previousDayClose,
      currentPrice,
      breakoutPrice: previousDayHigh,
      breakoutPct,
      volume: latestCandle.volume,
      relativeVolume: rvol,
      volumeConfirmed,
      candleCompleted: latestCandle.isComplete,
      wickOnlyRejected: true,
      confirmationTimestampIso: null,
      statusDetail: `FAILED: Wick-only pierce above Previous Day High ₹${previousDayHigh} (high ₹${round2(
        currHigh
      )}, close ₹${currentPrice} fell back below level).`,
    };
  }

  if (currentPrice > previousDayHigh) {
    const clearBufferMet =
      breakoutPct >= cfg.breakoutCloseBufferPct &&
      bodyToRange >= cfg.minBreakoutBodyToRangeRatio;

    if (latestCandle.isComplete && clearBufferMet && volumeConfirmed) {
      return {
        detected: true,
        state: "CONFIRMED",
        previousDayDateIst: prevDayKey,
        previousDayHigh,
        previousDayLow,
        previousDayClose,
        currentPrice,
        breakoutPrice: previousDayHigh,
        breakoutPct,
        volume: latestCandle.volume,
        relativeVolume: rvol,
        volumeConfirmed: true,
        candleCompleted: true,
        wickOnlyRejected: false,
        confirmationTimestampIso:
          latestCandle.timestampIst ?? latestCandle.timestampIso,
        statusDetail: `CONFIRMED: Completed candle closed at ₹${currentPrice} (+${breakoutPct}% above PDH ₹${previousDayHigh}) with ${rvol}x relative volume.`,
      };
    }

    return {
      detected: true,
      state: "BREAKOUT",
      previousDayDateIst: prevDayKey,
      previousDayHigh,
      previousDayLow,
      previousDayClose,
      currentPrice,
      breakoutPrice: previousDayHigh,
      breakoutPct,
      volume: latestCandle.volume,
      relativeVolume: rvol,
      volumeConfirmed,
      candleCompleted: latestCandle.isComplete,
      wickOnlyRejected: !clearBufferMet,
      confirmationTimestampIso: null,
      statusDetail: !latestCandle.isComplete
        ? `BREAKOUT (Unconfirmed): Price ₹${currentPrice} is above PDH ₹${previousDayHigh}, awaiting completed candle close.`
        : !volumeConfirmed
        ? `BREAKOUT (Unconfirmed): Price closed above PDH ₹${previousDayHigh}, but RVOL ${rvol}x < ${cfg.minBreakoutVolumeRatio}x.`
        : `BREAKOUT (Unconfirmed): Margin/body ratio below confirmation threshold.`,
    };
  }

  if (breakoutPct >= -1.5 && breakoutPct <= 0) {
    return {
      detected: true,
      state: "APPROACHING",
      previousDayDateIst: prevDayKey,
      previousDayHigh,
      previousDayLow,
      previousDayClose,
      currentPrice,
      breakoutPrice: previousDayHigh,
      breakoutPct,
      volume: latestCandle.volume,
      relativeVolume: rvol,
      volumeConfirmed,
      candleCompleted: latestCandle.isComplete,
      wickOnlyRejected: false,
      confirmationTimestampIso: null,
      statusDetail: `APPROACHING: Current price ₹${currentPrice} is within ${Math.abs(
        breakoutPct
      ).toFixed(2)}% of Previous Day High ₹${previousDayHigh}.`,
    };
  }

  return {
    detected: false,
    state: "INVALID",
    previousDayDateIst: prevDayKey,
    previousDayHigh,
    previousDayLow,
    previousDayClose,
    currentPrice,
    breakoutPrice: previousDayHigh,
    breakoutPct,
    volume: latestCandle.volume,
    relativeVolume: rvol,
    volumeConfirmed,
    candleCompleted: latestCandle.isComplete,
    wickOnlyRejected: false,
    confirmationTimestampIso: null,
    statusDetail: `Price ₹${currentPrice} is ${Math.abs(breakoutPct).toFixed(
      2
    )}% below Previous Day High ₹${previousDayHigh}.`,
  };
}

/**
 * STEP 2B — STRONG BULLISH IMPULSE DETECTION
 */
export function detectStrongBullishImpulse(params: {
  candles: Phase20OhlcvCandle[];
  searchUpToIndex?: number;
  thresholds?: Phase20PatternThresholdsConfig;
}): Phase20StrongBullishImpulseResult {
  const cfg = params.thresholds ?? DEFAULT_PHASE20_THRESHOLDS;
  const completed = params.candles.filter(
    (c) => isValidOhlcvCandle(c) && c.isComplete
  );

  if (completed.length < 3) {
    return {
      detected: false,
      state: "INVALID",
      consecutiveBullishCandles: 0,
      impulseStartTimestampIso: null,
      impulseEndTimestampIso: null,
      impulseOriginLow: null,
      impulsePeakHigh: null,
      impulseMovePct: 0,
      avgCandleBodyPct: 0,
      avgBodyToRangeRatio: 0,
      volumeExpansionRatio: 0,
      volumeExpanded: false,
      extensionFromStructurePct: 0,
      atrPct: null,
      impulseCandleIndices: [],
      statusDetail: "INVALID: Fewer than 3 valid completed candles available.",
    };
  }

  const atrPct = computeAtrPct(completed);
  const minBodyPct =
    atrPct !== null
      ? Math.max(cfg.minSingleCandleBodyPct, round2(atrPct * 0.45))
      : cfg.minSingleCandleBodyPct;

  const isStrongBullCandle = (c: Phase20OhlcvCandle): boolean => {
    if (c.close <= c.open) return false;
    const bodyPct = ((c.close - c.open) / c.open) * 100;
    const range = Math.max(0.0001, c.high - c.low);
    const bodyToRange = (c.close - c.open) / range;
    return bodyPct >= minBodyPct && bodyToRange >= cfg.minBodyToRangeRatio;
  };

  const maxEndIdx = Math.min(
    completed.length - 1,
    params.searchUpToIndex ?? completed.length - 1
  );
  const minEndIdx = Math.max(1, maxEndIdx - 12);

  let bestCandidate: Phase20StrongBullishImpulseResult | null = null;

  for (let endIdx = maxEndIdx; endIdx >= minEndIdx; endIdx--) {
    for (const runLen of [3, 2] as const) {
      const startIdx = endIdx - runLen + 1;
      if (startIdx < 0) continue;

      const slice = completed.slice(startIdx, endIdx + 1);
      if (!slice.every(isStrongBullCandle)) continue;

      let monotonicCloses = true;
      for (let k = 1; k < slice.length; k++) {
        if (slice[k].close <= slice[k - 1].close) {
          monotonicCloses = false;
          break;
        }
      }
      if (!monotonicCloses) continue;

      const originOpen = slice[0].open;
      const originLow = Math.min(...slice.map((c) => c.low));
      const peakHigh = Math.max(...slice.map((c) => c.high));
      const finalClose = slice[slice.length - 1].close;

      const impulseMovePct = round2(
        ((finalClose - originOpen) / originOpen) * 100
      );
      if (impulseMovePct < cfg.minImpulseTotalMovePct) continue;

      const avgCandleBodyPct = round2(
        slice.reduce((acc, c) => acc + ((c.close - c.open) / c.open) * 100, 0) /
          runLen
      );
      const avgBodyToRangeRatio = round2(
        slice.reduce(
          (acc, c) =>
            acc + (c.close - c.open) / Math.max(0.0001, c.high - c.low),
          0
        ) / runLen
      );

      const priorSlice = completed.slice(Math.max(0, startIdx - 10), startIdx);
      const priorAvgVol =
        priorSlice.length > 0
          ? priorSlice.reduce((acc, c) => acc + c.volume, 0) / priorSlice.length
          : slice[0].volume;
      const impulseAvgVol =
        slice.reduce((acc, c) => acc + c.volume, 0) / runLen;
      const volumeExpansionRatio =
        priorAvgVol > 0 ? round2(impulseAvgVol / priorAvgVol) : 1.2;
      const volumeExpanded =
        volumeExpansionRatio >= cfg.minImpulseVolumeExpansionRatio;

      const structureLow =
        priorSlice.length > 0
          ? Math.min(...priorSlice.map((c) => c.low))
          : originLow;
      const extensionFromStructurePct =
        structureLow > 0
          ? round2(((finalClose - structureLow) / structureLow) * 100)
          : impulseMovePct;

      let state: Phase20StrongBullishImpulseResult["state"] = "BULLISH_IMPULSE";
      if (impulseMovePct > cfg.maxImpulseExtendedMovePct) {
        state = "EXTENDED";
      } else if (
        (runLen === 3 || impulseMovePct >= cfg.minImpulseTotalMovePct * 1.45) &&
        volumeExpanded &&
        avgBodyToRangeRatio >= 0.6
      ) {
        state = "STRONG_BULLISH_IMPULSE";
      }

      const indices: number[] = [];
      for (let idx = startIdx; idx <= endIdx; idx++) indices.push(idx);

      const candidate: Phase20StrongBullishImpulseResult = {
        detected: true,
        state,
        consecutiveBullishCandles: runLen,
        impulseStartTimestampIso:
          slice[0].timestampIst ?? slice[0].timestampIso,
        impulseEndTimestampIso:
          slice[slice.length - 1].timestampIst ??
          slice[slice.length - 1].timestampIso,
        impulseOriginLow: round2(originLow),
        impulsePeakHigh: round2(peakHigh),
        impulseMovePct,
        avgCandleBodyPct,
        avgBodyToRangeRatio,
        volumeExpansionRatio,
        volumeExpanded,
        extensionFromStructurePct,
        atrPct,
        impulseCandleIndices: indices,
        statusDetail: `${state}: ${runLen}-candle bullish impulse (+${impulseMovePct}%, avg body-to-range ${(
          avgBodyToRangeRatio * 100
        ).toFixed(0)}%, RVOL ${volumeExpansionRatio}x).`,
      };

      if (!bestCandidate) {
        bestCandidate = candidate;
      }
      break;
    }
    if (bestCandidate && endIdx === maxEndIdx) {
      break;
    }
  }

  if (!bestCandidate) {
    return {
      detected: false,
      state: "INVALID",
      consecutiveBullishCandles: 0,
      impulseStartTimestampIso: null,
      impulseEndTimestampIso: null,
      impulseOriginLow: null,
      impulsePeakHigh: null,
      impulseMovePct: 0,
      avgCandleBodyPct: 0,
      avgBodyToRangeRatio: 0,
      volumeExpansionRatio: 0,
      volumeExpanded: false,
      extensionFromStructurePct: 0,
      atrPct,
      impulseCandleIndices: [],
      statusDetail:
        "INVALID: No qualifying 2-candle or 3-candle strong bullish impulse detected.",
    };
  }

  return bestCandidate;
}

export type Phase26230TechnicalSetupType =
  | "BULLISH_BREAKOUT"
  | "BEARISH_BREAKOUT"
  | "BULLISH_RETEST"
  | "BEARISH_RETEST";

export interface Phase26230TechnicalSlTpResult {
  valid: boolean;
  side: "LONG" | "SHORT";
  setupType: Phase26230TechnicalSetupType;
  entryPrice: number;
  stopLossPrice: number | null;
  targetPrice: number | null;
  riskPerShare: number | null;
  atr14: number;
  atrBuffer: number;
  riskRewardRatio: number | null;
  rejectionReason: string | null;
}

/**
 * Calculates technical Stop Loss and structural Target for bullish breakout,
 * bearish breakout, bullish breakout-retest, and bearish breakout-retest setups.
 * Strictly uses completed candles for ATR and never invents or tightens SL.
 */
export function calculateTechnicalStopLossAndTarget(params: {
  setupType: Phase26230TechnicalSetupType;
  candles: Phase20OhlcvCandle[];
  entryPrice: number;
  structuralSwingLow?: number | null;
  structuralSwingHigh?: number | null;
  retestSwingLow?: number | null;
  retestSwingHigh?: number | null;
  atrMultiplier?: number;
  priorWindowStartIdx?: number;
  priorWindowEndIdx?: number;
}): Phase26230TechnicalSlTpResult {
  const isBullish =
    params.setupType === "BULLISH_BREAKOUT" ||
    params.setupType === "BULLISH_RETEST";
  const side: "LONG" | "SHORT" = isBullish ? "LONG" : "SHORT";
  const entryPrice = round2(params.entryPrice);

  if (!Number.isFinite(entryPrice) || entryPrice <= 0) {
    return {
      valid: false,
      side,
      setupType: params.setupType,
      entryPrice: params.entryPrice,
      stopLossPrice: null,
      targetPrice: null,
      riskPerShare: null,
      atr14: 0,
      atrBuffer: 0,
      riskRewardRatio: null,
      rejectionReason: "INVALID_ENTRY_PRICE: Entry price must be positive.",
    };
  }

  // Strictly exclude incomplete or invalid candles
  const completedCandles = (params.candles ?? []).filter(
    (c) => c.isComplete === true && isValidOhlcvCandle(c)
  );
  if (completedCandles.length < 2) {
    return {
      valid: false,
      side,
      setupType: params.setupType,
      entryPrice,
      stopLossPrice: null,
      targetPrice: null,
      riskPerShare: null,
      atr14: 0,
      atrBuffer: 0,
      riskRewardRatio: null,
      rejectionReason:
        "INSUFFICIENT_COMPLETED_CANDLES_FOR_ATR: Need at least 2 completed candles to compute ATR.",
    };
  }

  let trSum = 0;
  let trCount = 0;
  const atrEnd = completedCandles.length - 1;
  const atrStart = Math.max(1, atrEnd - 13);
  for (let idx = atrStart; idx <= atrEnd; idx++) {
    const c = completedCandles[idx];
    const prevC = completedCandles[idx - 1];
    if (!c || !prevC) continue;
    const tr = Math.max(
      c.high - c.low,
      Math.abs(c.high - prevC.close),
      Math.abs(c.low - prevC.close)
    );
    if (Number.isFinite(tr) && tr > 0) {
      trSum += tr;
      trCount++;
    }
  }
  const atr14 = trCount > 0 ? trSum / trCount : 0;
  const atrBuffer = round2(atr14 * (params.atrMultiplier ?? 0.25));

  const rawStructuralLevel =
    params.setupType === "BULLISH_BREAKOUT"
      ? params.structuralSwingLow
      : params.setupType === "BULLISH_RETEST"
      ? params.retestSwingLow ?? params.structuralSwingLow
      : params.setupType === "BEARISH_BREAKOUT"
      ? params.structuralSwingHigh
      : params.retestSwingHigh ?? params.structuralSwingHigh;

  if (
    rawStructuralLevel === null ||
    rawStructuralLevel === undefined ||
    !Number.isFinite(rawStructuralLevel) ||
    rawStructuralLevel <= 0
  ) {
    return {
      valid: false,
      side,
      setupType: params.setupType,
      entryPrice,
      stopLossPrice: null,
      targetPrice: null,
      riskPerShare: null,
      atr14: round2(atr14),
      atrBuffer,
      riskRewardRatio: null,
      rejectionReason: `MISSING_STRUCTURAL_LEVEL: Confirmed swing structure required for ${params.setupType}.`,
    };
  }

  const stopLossPrice = isBullish
    ? round2(rawStructuralLevel - atrBuffer)
    : round2(rawStructuralLevel + atrBuffer);

  if (isBullish && (stopLossPrice <= 0 || stopLossPrice >= entryPrice)) {
    return {
      valid: false,
      side,
      setupType: params.setupType,
      entryPrice,
      stopLossPrice,
      targetPrice: null,
      riskPerShare: null,
      atr14: round2(atr14),
      atrBuffer,
      riskRewardRatio: null,
      rejectionReason: `INVALID_LONG_SL_DIRECTION: Technical SL ₹${stopLossPrice} must be > 0 and strictly below Entry ₹${entryPrice}.`,
    };
  }

  if (!isBullish && stopLossPrice <= entryPrice) {
    return {
      valid: false,
      side,
      setupType: params.setupType,
      entryPrice,
      stopLossPrice,
      targetPrice: null,
      riskPerShare: null,
      atr14: round2(atr14),
      atrBuffer,
      riskRewardRatio: null,
      rejectionReason: `INVALID_SHORT_SL_DIRECTION: Technical SL ₹${stopLossPrice} must be strictly above Entry ₹${entryPrice}.`,
    };
  }

  const riskPerShare = round2(Math.abs(entryPrice - stopLossPrice));
  const winStart = params.priorWindowStartIdx ?? 0;
  const winEnd = params.priorWindowEndIdx ?? completedCandles.length;
  const priorSlice = completedCandles.slice(winStart, winEnd);

  const target2R = isBullish
    ? round2(entryPrice + riskPerShare * 2)
    : round2(entryPrice - riskPerShare * 2);
  const target3R = isBullish
    ? round2(entryPrice + riskPerShare * 3)
    : round2(entryPrice - riskPerShare * 3);

  let targetPrice: number;
  if (isBullish) {
    const priorHighs = priorSlice
      .map((c) => c.high)
      .filter((h) => Number.isFinite(h) && h > entryPrice);
    const maxPriorResistance =
      priorHighs.length > 0 ? Math.max(...priorHighs) : null;
    targetPrice =
      maxPriorResistance !== null && maxPriorResistance >= target3R
        ? target3R
        : target2R;
  } else {
    const priorLows = priorSlice
      .map((c) => c.low)
      .filter((l) => Number.isFinite(l) && l > 0 && l < entryPrice);
    const minPriorSupport =
      priorLows.length > 0 ? Math.min(...priorLows) : null;
    targetPrice =
      minPriorSupport !== null && minPriorSupport <= target3R && target3R > 0
        ? target3R
        : target2R;
  }

  if (targetPrice <= 0) {
    return {
      valid: false,
      side,
      setupType: params.setupType,
      entryPrice,
      stopLossPrice,
      targetPrice: null,
      riskPerShare,
      atr14: round2(atr14),
      atrBuffer,
      riskRewardRatio: null,
      rejectionReason: "INVALID_TARGET_PRICE: Computed target price is non-positive.",
    };
  }

  const riskRewardRatio = round2(Math.abs(targetPrice - entryPrice) / riskPerShare);
  return {
    valid: true,
    side,
    setupType: params.setupType,
    entryPrice,
    stopLossPrice,
    targetPrice,
    riskPerShare,
    atr14: round2(atr14),
    atrBuffer,
    riskRewardRatio,
    rejectionReason: null,
  };
}

/**
 * Detects bearish impulse + consolidation + BEARISH_BREAKOUT or BEARISH_RETEST
 * on completed valid OHLCV candles for SHORT paper setups.
 */
function detectBearishConsolidationBreakoutOrRetest(params: {
  symbol: string;
  candles: Phase20OhlcvCandle[];
  latestRawCandle: Phase20OhlcvCandle;
  dataFreshness: "FRESH" | "STALE" | "DATA_INVALID";
  alreadyProcessedSignalIds?: ReadonlySet<string>;
  thresholds: Phase20PatternThresholdsConfig;
  defaultRejectFlags: Phase20ConsolidationBreakoutConfirmation["protectionFlags"];
}): {
  impulse: Phase20StrongBullishImpulseResult;
  consolidation: Phase20ConsolidationResult;
  breakoutConfirmation: Phase20ConsolidationBreakoutConfirmation;
} | null {
  const { candles: completedCandles, latestRawCandle, thresholds: cfg } = params;
  const nComp = completedCandles.length;
  if (nComp < 6 || !latestRawCandle.isComplete) return null;

  const atrPct = computeAtrPct(completedCandles);
  const minBodyPct =
    atrPct !== null
      ? Math.max(cfg.minSingleCandleBodyPct, round2(atrPct * 0.45))
      : cfg.minSingleCandleBodyPct;

  const isStrongBearCandle = (c: Phase20OhlcvCandle): boolean => {
    if (c.close >= c.open) return false;
    const bodyPct = ((c.open - c.close) / c.open) * 100;
    const range = Math.max(0.0001, c.high - c.low);
    const bodyToRange = (c.open - c.close) / range;
    return bodyPct >= minBodyPct && bodyToRange >= cfg.minBodyToRangeRatio;
  };

  let matchedBearSlice: Phase20OhlcvCandle[] | null = null;
  let impStartIdx = -1;
  let impEndIdx = -1;
  let consStartIdx = -1;
  let consEndIdx = -1;
  let setupType: "BEARISH_BREAKOUT" | "BEARISH_RETEST" = "BEARISH_BREAKOUT";
  let retestSwingHigh: number | null = null;

  for (
    let consLen = cfg.minConsolidationCandles;
    consLen <= cfg.maxConsolidationCandles;
    consLen++
  ) {
    for (const postConsOffset of [1, 2, 3] as const) {
      const impEnd = nComp - 1 - postConsOffset - consLen;
      if (impEnd < 1) continue;

      for (const runLen of [3, 2] as const) {
        const impStart = impEnd - runLen + 1;
        if (impStart < 0) continue;

        const impSlice = completedCandles.slice(impStart, impEnd + 1);
        if (!impSlice.every(isStrongBearCandle)) continue;

        let monotonicLower = true;
        for (let k = 1; k < impSlice.length; k++) {
          if (impSlice[k].close >= impSlice[k - 1].close) {
            monotonicLower = false;
            break;
          }
        }
        if (!monotonicLower) continue;

        const originOpen = impSlice[0].open;
        const finalClose = impSlice[impSlice.length - 1].close;
        const bearMovePct = ((originOpen - finalClose) / originOpen) * 100;
        if (bearMovePct < cfg.minImpulseTotalMovePct) continue;

        const priorSlice = completedCandles.slice(Math.max(0, impStart - 10), impStart);
        const priorAvgVol =
          priorSlice.length > 0
            ? priorSlice.reduce((acc, c) => acc + c.volume, 0) / priorSlice.length
            : 0;
        const impAvgVol =
          impSlice.reduce((acc, c) => acc + c.volume, 0) / impSlice.length;
        const volumeExpansionRatio =
          priorAvgVol > 0 ? round2(impAvgVol / priorAvgVol) : 1.0;
        if (volumeExpansionRatio < cfg.minImpulseVolumeExpansionRatio) continue;

        const cStart = impEnd + 1;
        const cEnd = nComp - 1 - postConsOffset;
        const cSlice = completedCandles.slice(cStart, cEnd + 1);
        const cHigh = Math.max(...cSlice.map((c) => c.high));
        const cLow = Math.min(...cSlice.map((c) => c.low));
        const cRangePct = cLow > 0 ? ((cHigh - cLow) / cLow) * 100 : 999;
        if (cRangePct > cfg.validConsolidationMaxRangePct) continue;

        const originHigh = Math.max(...impSlice.map((c) => c.high));
        if (cHigh >= originHigh) continue;

        const testBar = completedCandles[nComp - 1];
        const priorPost = completedCandles.slice(cEnd + 1, nComp - 1);
        if (postConsOffset === 1) {
          if (testBar.close < cLow) {
            matchedBearSlice = impSlice;
            impStartIdx = impStart;
            impEndIdx = impEnd;
            consStartIdx = cStart;
            consEndIdx = cEnd;
            setupType = "BEARISH_BREAKOUT";
            retestSwingHigh = null;
            break;
          }
        } else {
          const hadPriorBreakdown = priorPost.some((c) => c.close < cLow);
          const retestBars = priorPost.filter(
            (c) => c.high >= cLow * 0.985 && c.high <= cHigh
          );
          if (hadPriorBreakdown && retestBars.length > 0 && testBar.close < cLow) {
            matchedBearSlice = impSlice;
            impStartIdx = impStart;
            impEndIdx = impEnd;
            consStartIdx = cStart;
            consEndIdx = cEnd;
            setupType = "BEARISH_RETEST";
            retestSwingHigh = Math.max(...retestBars.map((c) => c.high));
            break;
          }
        }
      }
      if (matchedBearSlice) break;
    }
    if (matchedBearSlice) break;
  }

  if (!matchedBearSlice) return null;

  const consSlice = completedCandles.slice(consStartIdx, consEndIdx + 1);
  const consHigh = round2(Math.max(...consSlice.map((c) => c.high)));
  const consLow = round2(Math.min(...consSlice.map((c) => c.low)));
  const rangePct = consLow > 0 ? round2(((consHigh - consLow) / consLow) * 100) : 0;
  const evalCandle = completedCandles[nComp - 1];
  const entryPrice = round2(evalCandle.close);
  const consAvgVol = consSlice.reduce((acc, c) => acc + c.volume, 0) / consSlice.length;
  const breakoutVolRatio = consAvgVol > 0 ? round2(evalCandle.volume / consAvgVol) : 1.0;
  const volumeConfirmed = breakoutVolRatio >= cfg.minBreakoutVolumeRatio;
  const bRange = Math.max(0.0001, evalCandle.high - evalCandle.low);
  const bBodyToRange = (evalCandle.open - evalCandle.close) / bRange;
  const closeBelowSupportPct = consLow > 0 ? ((consLow - evalCandle.close) / consLow) * 100 : 0;

  const wickOnlyBreakoutBlocked =
    evalCandle.close >= consLow ||
    closeBelowSupportPct < cfg.breakoutCloseBufferPct ||
    bBodyToRange < cfg.minBreakoutBodyToRangeRatio;
  const staleDataBlocked = params.dataFreshness !== "FRESH";
  const incompleteCandleBlocked = !evalCandle.isComplete;
  const overextendedPriceBlocked =
    closeBelowSupportPct > cfg.maxBreakoutExtensionAboveTriggerPct ||
    ((consHigh - evalCandle.close) / evalCandle.close) * 100 >
      cfg.maxAllowedRiskDistancePct;

  const signalId = `P20-BRK-${params.symbol.toUpperCase()}-${
    evalCandle.timestampIso || evalCandle.timestampIst
  }`;
  const duplicateSignalBlocked = Boolean(params.alreadyProcessedSignalIds?.has(signalId));

  const techSlTp = calculateTechnicalStopLossAndTarget({
    setupType,
    candles: completedCandles,
    entryPrice,
    structuralSwingHigh: consHigh,
    retestSwingHigh,
    priorWindowStartIdx: Math.max(0, impStartIdx - 30),
    priorWindowEndIdx: impStartIdx,
  });

  const missingStopLossBlocked =
    !techSlTp.valid ||
    techSlTp.stopLossPrice === null ||
    techSlTp.stopLossPrice <= entryPrice;

  const protectionFlags = {
    ...params.defaultRejectFlags,
    wickOnlyBreakoutBlocked,
    lowVolumeBreakoutBlocked: !volumeConfirmed,
    fakeBreakoutBlocked: wickOnlyBreakoutBlocked,
    staleDataBlocked,
    incompleteCandleBlocked,
    overextendedPriceBlocked,
    duplicateSignalBlocked,
    missingStopLossBlocked,
  };

  const impulseIndices: number[] = [];
  for (let i = impStartIdx; i <= impEndIdx; i++) impulseIndices.push(i);
  const consIndices: number[] = [];
  for (let i = consStartIdx; i <= consEndIdx; i++) consIndices.push(i);

  const originOpen = matchedBearSlice[0].open;
  const finalClose = matchedBearSlice[matchedBearSlice.length - 1].close;
  const bearMovePct = round2(((originOpen - finalClose) / originOpen) * 100);

  const syntheticImpulse: Phase20StrongBullishImpulseResult = {
    detected: true,
    state: "BEARISH_IMPULSE",
    consecutiveBullishCandles: (matchedBearSlice.length === 3 ? 3 : 2) as 0 | 2 | 3,
    impulseStartTimestampIso:
      matchedBearSlice[0].timestampIst ?? matchedBearSlice[0].timestampIso,
    impulseEndTimestampIso:
      matchedBearSlice[matchedBearSlice.length - 1].timestampIst ??
      matchedBearSlice[matchedBearSlice.length - 1].timestampIso,
    impulseOriginLow: round2(Math.min(...matchedBearSlice.map((c) => c.low))),
    impulsePeakHigh: round2(Math.max(...matchedBearSlice.map((c) => c.high))),
    impulseMovePct: bearMovePct,
    avgCandleBodyPct: round2(bearMovePct / matchedBearSlice.length),
    avgBodyToRangeRatio: round2(
      matchedBearSlice.reduce(
        (acc, c) => acc + (c.open - c.close) / Math.max(0.0001, c.high - c.low),
        0
      ) / matchedBearSlice.length
    ),
    volumeExpansionRatio: 1.5,
    volumeExpanded: true,
    extensionFromStructurePct: 0,
    atrPct: null,
    impulseCandleIndices: impulseIndices,
    statusDetail: `BEARISH IMPULSE: ${matchedBearSlice.length} bearish candles (-${bearMovePct}%).`,
  };

  const blocked =
    wickOnlyBreakoutBlocked ||
    !volumeConfirmed ||
    staleDataBlocked ||
    incompleteCandleBlocked ||
    overextendedPriceBlocked ||
    duplicateSignalBlocked ||
    missingStopLossBlocked;

  return {
    impulse: syntheticImpulse,
    consolidation: {
      detected: true,
      state: blocked ? "FAILED" : "BREAKOUT",
      consolidationHigh: consHigh,
      consolidationLow: consLow,
      candleCount: consSlice.length,
      consolidationStartTimestampIso:
        consSlice[0].timestampIst ?? consSlice[0].timestampIso,
      consolidationEndTimestampIso:
        consSlice[consSlice.length - 1].timestampIst ??
        consSlice[consSlice.length - 1].timestampIso,
      rangePct,
      consolidationStrengthScore: 80,
      atrContractionRatio: 0.5,
      volumeContractionRatio: 0.6,
      isTightRange: rangePct <= cfg.tightConsolidationMaxRangePct,
      supportStable: true,
      nearBreakoutBase: true,
      retainedImpulseFraction: 0.85,
      consolidationCandleIndices: consIndices,
      statusDetail: blocked
        ? `BEARISH BREAKDOWN REJECTED (${setupType})`
        : `${setupType} CONFIRMED: Completed candle closed at ₹${entryPrice} below support ₹${consLow}.`,
    },
    breakoutConfirmation: {
      qualified: !blocked,
      lifecycleState: staleDataBlocked
        ? "DATA_ERROR"
        : blocked
        ? "FAILED_BREAKOUT"
        : "CONFIRMED",
      setupType,
      side: "SHORT",
      consolidationResistance: consHigh,
      consolidationSupport: consLow,
      breakoutTriggerPrice: consLow,
      confirmationPrice: entryPrice,
      distanceFromBreakoutPct: round2(closeBelowSupportPct),
      volumeConfirmed,
      breakoutVolumeRatio: breakoutVolRatio,
      breakoutCandle: evalCandle,
      confirmationTimestampIso: blocked
        ? null
        : evalCandle.timestampIst ?? evalCandle.timestampIso,
      calculatedEntryPrice: entryPrice,
      calculatedStopLoss: techSlTp.valid ? techSlTp.stopLossPrice : null,
      calculatedTargetPrice: techSlTp.valid ? techSlTp.targetPrice : null,
      calculatedRiskRewardRatio: techSlTp.valid ? techSlTp.riskRewardRatio : null,
      protectionFlags,
      rejectionReason: blocked
        ? techSlTp.rejectionReason ?? "BEARISH_SETUP_VALIDATION_FAILED"
        : null,
    },
  };
}

/**
 * STEP 2C & STEP 3 — IMPULSE FOLLOWED BY CONSOLIDATION & BREAKOUT CONFIRMATION
 */
export function detectImpulseConsolidationAndBreakout(params: {
  symbol: string;
  candles: Phase20OhlcvCandle[];
  currentPrice?: number | null;
  dataFreshness: "FRESH" | "STALE" | "DATA_INVALID";
  alreadyProcessedSignalIds?: ReadonlySet<string>;
  thresholds?: Phase20PatternThresholdsConfig;
}): {
  impulse: Phase20StrongBullishImpulseResult;
  consolidation: Phase20ConsolidationResult;
  breakoutConfirmation: Phase20ConsolidationBreakoutConfirmation;
} {
  const cfg = params.thresholds ?? DEFAULT_PHASE20_THRESHOLDS;
  const rawCandles = params.candles ?? [];

  const defaultRejectFlags = {
    wickOnlyBreakoutBlocked: false,
    lowVolumeBreakoutBlocked: false,
    fakeBreakoutBlocked: false,
    staleDataBlocked: params.dataFreshness !== "FRESH",
    incompleteCandleBlocked: false,
    overextendedPriceBlocked: false,
    duplicateSignalBlocked: false,
    missingStopLossBlocked: false,
  };

  if (
    rawCandles.length < 6 ||
    rawCandles.some((c) => !isValidOhlcvCandle(c)) ||
    params.dataFreshness === "DATA_INVALID"
  ) {
    const emptyImpulse = detectStrongBullishImpulse({
      candles: [],
      thresholds: cfg,
    });
    return {
      impulse: emptyImpulse,
      consolidation: {
        detected: false,
        state: "INVALID",
        consolidationHigh: null,
        consolidationLow: null,
        candleCount: 0,
        consolidationStartTimestampIso: null,
        consolidationEndTimestampIso: null,
        rangePct: null,
        consolidationStrengthScore: 0,
        atrContractionRatio: null,
        volumeContractionRatio: null,
        isTightRange: false,
        supportStable: false,
        nearBreakoutBase: false,
        retainedImpulseFraction: null,
        consolidationCandleIndices: [],
        statusDetail:
          "INVALID: Missing, insufficient, or invalid OHLCV candle data.",
      },
      breakoutConfirmation: {
        qualified: false,
        lifecycleState: "DATA_ERROR",
        consolidationResistance: null,
        consolidationSupport: null,
        breakoutTriggerPrice: null,
        confirmationPrice: null,
        distanceFromBreakoutPct: null,
        volumeConfirmed: false,
        breakoutVolumeRatio: null,
        breakoutCandle: null,
        confirmationTimestampIso: null,
        calculatedEntryPrice: null,
        calculatedStopLoss: null,
        calculatedTargetPrice: null,
        calculatedRiskRewardRatio: null,
        protectionFlags: {
          ...defaultRejectFlags,
          staleDataBlocked: true,
        },
        rejectionReason:
          "DATA_INVALID: Missing, corrupted, or insufficient OHLCV candles.",
      },
    };
  }

  const latestRawCandle = rawCandles[rawCandles.length - 1];
  const completedCandles = rawCandles.filter((c) => c.isComplete);

  let matchedImpulse: Phase20StrongBullishImpulseResult | null = null;
  let consStartIdx = -1;
  let consEndIdx = -1;
  let hasPostConsBreakoutAttempt = false;

  const nComp = completedCandles.length;

  for (
    let consLen = cfg.minConsolidationCandles;
    consLen <= cfg.maxConsolidationCandles;
    consLen++
  ) {
    // Check 1-candle breakout first (offset=1), then multi-candle breakout-retest (offset=2..3)
    for (const postConsOffset of [1, 2, 3] as const) {
      const impEndA = nComp - 1 - postConsOffset - consLen;
      if (impEndA >= 1 && latestRawCandle.isComplete) {
        const impA = detectStrongBullishImpulse({
          candles: completedCandles.slice(0, impEndA + 1),
          searchUpToIndex: impEndA,
          thresholds: cfg,
        });
        if (
          impA.detected &&
          impA.impulseCandleIndices[impA.impulseCandleIndices.length - 1] ===
            impEndA
        ) {
          const cStart = impEndA + 1;
          const cEnd = nComp - 1 - postConsOffset;
          const cSlice = completedCandles.slice(cStart, cEnd + 1);
          const cHigh = Math.max(...cSlice.map((c) => c.high));
          const cLow = Math.min(...cSlice.map((c) => c.low));
          const cRangePct = cLow > 0 ? ((cHigh - cLow) / cLow) * 100 : 999;

          const testBar = completedCandles[nComp - 1];
          const priorPost = completedCandles.slice(cEnd + 1, nComp - 1);
          const validRetestSequence =
            postConsOffset === 1
              ? testBar.high > cHigh || testBar.close < cLow
              : priorPost.some((c) => c.close > cHigh) &&
                priorPost.some(
                  (c) => c.low <= cHigh * 1.015 && c.low >= cLow
                ) &&
                testBar.close > cHigh;

          if (
            cRangePct <= cfg.validConsolidationMaxRangePct &&
            validRetestSequence
          ) {
            matchedImpulse = impA;
            consStartIdx = cStart;
            consEndIdx = cEnd;
            hasPostConsBreakoutAttempt = true;
            break;
          }
        }
      }
    }
    if (matchedImpulse) break;

    const impEndB = nComp - 1 - consLen;
    if (impEndB >= 1) {
      const impB = detectStrongBullishImpulse({
        candles: completedCandles.slice(0, impEndB + 1),
        searchUpToIndex: impEndB,
        thresholds: cfg,
      });
      if (
        impB.detected &&
        impB.impulseCandleIndices[impB.impulseCandleIndices.length - 1] ===
          impEndB
      ) {
        matchedImpulse = impB;
        consStartIdx = impEndB + 1;
        consEndIdx = nComp - 1;
        hasPostConsBreakoutAttempt = !latestRawCandle.isComplete;
        break;
      }
    }
  }

  if (!matchedImpulse) {
    const standaloneImpulse = detectStrongBullishImpulse({
      candles: completedCandles,
      thresholds: cfg,
    });
    const lastImpIdx =
      standaloneImpulse.impulseCandleIndices[
        standaloneImpulse.impulseCandleIndices.length - 1
      ] ?? -1;
    const barsAfter = lastImpIdx >= 0 ? nComp - 1 - lastImpIdx : 0;

    if (
      standaloneImpulse.detected &&
      barsAfter >= 1 &&
      barsAfter < cfg.minConsolidationCandles
    ) {
      const formingSlice = completedCandles.slice(lastImpIdx + 1);
      const fHigh = round2(Math.max(...formingSlice.map((c) => c.high)));
      const fLow = round2(Math.min(...formingSlice.map((c) => c.low)));
      const fRangePct = fLow > 0 ? round2(((fHigh - fLow) / fLow) * 100) : 0;
      const strength = computeConsolidationStrengthScore({
        detected: true,
        state: "FORMING",
        rangePct: fRangePct,
        volumeContractionRatio: 0.85,
        atrContractionRatio: 0.85,
        retainedImpulseFraction: 0.75,
        candleCount: barsAfter,
      });

      return {
        impulse: standaloneImpulse,
        consolidation: {
          detected: true,
          state: "FORMING",
          consolidationHigh: fHigh,
          consolidationLow: fLow,
          candleCount: barsAfter,
          consolidationStartTimestampIso:
            formingSlice[0].timestampIst ?? formingSlice[0].timestampIso,
          consolidationEndTimestampIso:
            formingSlice[formingSlice.length - 1].timestampIst ??
            formingSlice[formingSlice.length - 1].timestampIso,
          rangePct: fRangePct,
          consolidationStrengthScore: strength,
          atrContractionRatio: null,
          volumeContractionRatio: null,
          isTightRange: fRangePct <= cfg.tightConsolidationMaxRangePct,
          supportStable: fLow >= (standaloneImpulse.impulseOriginLow ?? 0),
          nearBreakoutBase: true,
          retainedImpulseFraction: 0.75,
          consolidationCandleIndices: formingSlice.map(
            (_, idx) => lastImpIdx + 1 + idx
          ),
          statusDetail: `FORMING: ${barsAfter} candle(s) consolidating after ${standaloneImpulse.consecutiveBullishCandles}-candle impulse (need >= ${cfg.minConsolidationCandles} candles).`,
        },
        breakoutConfirmation: {
          qualified: false,
          lifecycleState: "WATCHING",
          consolidationResistance: fHigh,
          consolidationSupport: fLow,
          breakoutTriggerPrice: fHigh,
          confirmationPrice: null,
          distanceFromBreakoutPct:
            fHigh > 0
              ? round2(
                  (((params.currentPrice ?? latestRawCandle.close) - fHigh) /
                    fHigh) *
                    100
                )
              : null,
          volumeConfirmed: false,
          breakoutVolumeRatio: null,
          breakoutCandle: null,
          confirmationTimestampIso: null,
          calculatedEntryPrice: fHigh,
          calculatedStopLoss: fLow,
          calculatedTargetPrice: round2(fHigh + Math.max(0.01, fHigh - fLow) * 2),
          calculatedRiskRewardRatio: 2.0,
          protectionFlags: defaultRejectFlags,
          rejectionReason:
            "CONSOLIDATION_FORMING: Base is still forming after bullish impulse.",
        },
      };
    }

    const bearishResult = detectBearishConsolidationBreakoutOrRetest({
      symbol: params.symbol,
      candles: completedCandles,
      latestRawCandle,
      dataFreshness: params.dataFreshness,
      alreadyProcessedSignalIds: params.alreadyProcessedSignalIds,
      thresholds: cfg,
      defaultRejectFlags,
    });
    if (bearishResult) {
      return bearishResult;
    }

    return {
      impulse: standaloneImpulse,
      consolidation: {
        detected: false,
        state: "INVALID",
        consolidationHigh: null,
        consolidationLow: null,
        candleCount: 0,
        consolidationStartTimestampIso: null,
        consolidationEndTimestampIso: null,
        rangePct: null,
        consolidationStrengthScore: 0,
        atrContractionRatio: null,
        volumeContractionRatio: null,
        isTightRange: false,
        supportStable: false,
        nearBreakoutBase: false,
        retainedImpulseFraction: null,
        consolidationCandleIndices: [],
        statusDetail:
          "INVALID: No valid impulse-followed-by-consolidation structure detected.",
      },
      breakoutConfirmation: {
        qualified: false,
        lifecycleState: standaloneImpulse.detected ? "WATCHING" : "INVALIDATED",
        consolidationResistance: null,
        consolidationSupport: null,
        breakoutTriggerPrice: null,
        confirmationPrice: null,
        distanceFromBreakoutPct: null,
        volumeConfirmed: false,
        breakoutVolumeRatio: null,
        breakoutCandle: null,
        confirmationTimestampIso: null,
        calculatedEntryPrice: null,
        calculatedStopLoss: null,
        calculatedTargetPrice: null,
        calculatedRiskRewardRatio: null,
        protectionFlags: defaultRejectFlags,
        rejectionReason:
          "NO_CONSOLIDATION_BASE: Stock does not have a valid post-impulse consolidation base.",
      },
    };
  }

  const consSlice = completedCandles.slice(consStartIdx, consEndIdx + 1);
  const consHigh = round2(Math.max(...consSlice.map((c) => c.high)));
  const consLow = round2(Math.min(...consSlice.map((c) => c.low)));
  const rangePct =
    consLow > 0 ? round2(((consHigh - consLow) / consLow) * 100) : 999;

  const impOriginLow = matchedImpulse.impulseOriginLow ?? consLow;
  const impPeakHigh = matchedImpulse.impulsePeakHigh ?? consHigh;
  const impSpan = Math.max(0.0001, impPeakHigh - impOriginLow);
  const retainedImpulseFraction = round2((consLow - impOriginLow) / impSpan);

  const supportStable =
    consLow > impOriginLow &&
    retainedImpulseFraction >= cfg.minRetainedImpulseFraction;

  const impIndices = matchedImpulse.impulseCandleIndices;
  const impSlice = completedCandles.slice(
    impIndices[0],
    impIndices[impIndices.length - 1] + 1
  );
  const impAvgRange =
    impSlice.reduce((acc, c) => acc + (c.high - c.low), 0) / impSlice.length;
  const consAvgRange =
    consSlice.reduce((acc, c) => acc + (c.high - c.low), 0) / consSlice.length;
  const atrContractionRatio =
    impAvgRange > 0 ? round2(consAvgRange / impAvgRange) : 1.0;

  const impAvgVol =
    impSlice.reduce((acc, c) => acc + c.volume, 0) / impSlice.length;
  const consAvgVol =
    consSlice.reduce((acc, c) => acc + c.volume, 0) / consSlice.length;
  const volumeContractionRatio =
    impAvgVol > 0 ? round2(consAvgVol / impAvgVol) : 1.0;

  const isTightRange = rangePct <= cfg.tightConsolidationMaxRangePct;
  const isRangeValid = rangePct <= cfg.validConsolidationMaxRangePct;

  const consIndices: number[] = [];
  for (let idx = consStartIdx; idx <= consEndIdx; idx++) consIndices.push(idx);

  if (!supportStable || !isRangeValid) {
    const failedState: Phase20ConsolidationState = !supportStable
      ? "FAILED"
      : "INVALID";
    return {
      impulse: matchedImpulse,
      consolidation: {
        detected: false,
        state: failedState,
        consolidationHigh: consHigh,
        consolidationLow: consLow,
        candleCount: consSlice.length,
        consolidationStartTimestampIso:
          consSlice[0].timestampIst ?? consSlice[0].timestampIso,
        consolidationEndTimestampIso:
          consSlice[consSlice.length - 1].timestampIst ??
          consSlice[consSlice.length - 1].timestampIso,
        rangePct,
        consolidationStrengthScore: 0,
        atrContractionRatio,
        volumeContractionRatio,
        isTightRange: false,
        supportStable,
        nearBreakoutBase: false,
        retainedImpulseFraction,
        consolidationCandleIndices: consIndices,
        statusDetail: !supportStable
          ? `FAILED: Bearish retracement broke support stability (retained ${(
              retainedImpulseFraction * 100
            ).toFixed(0)}% < ${(cfg.minRetainedImpulseFraction * 100).toFixed(
              0
            )}% required).`
          : `INVALID: Consolidation range ${rangePct}% exceeds maximum allowed ${cfg.validConsolidationMaxRangePct}%.`,
      },
      breakoutConfirmation: {
        qualified: false,
        lifecycleState: "INVALIDATED",
        consolidationResistance: consHigh,
        consolidationSupport: consLow,
        breakoutTriggerPrice: consHigh,
        confirmationPrice: null,
        distanceFromBreakoutPct: null,
        volumeConfirmed: false,
        breakoutVolumeRatio: null,
        breakoutCandle: null,
        confirmationTimestampIso: null,
        calculatedEntryPrice: null,
        calculatedStopLoss: consLow,
        calculatedTargetPrice: null,
        calculatedRiskRewardRatio: null,
        protectionFlags: defaultRejectFlags,
        rejectionReason: !supportStable
          ? "BEARISH_REVERSAL_INVALIDATION: Price retraced too deeply into the impulse move."
          : `WIDE_CONSOLIDATION_INVALIDATION: Range ${rangePct}% > ${cfg.validConsolidationMaxRangePct}%.`,
      },
    };
  }

  const evalCandle = !latestRawCandle.isComplete
    ? latestRawCandle
    : completedCandles[nComp - 1];
  const currentPrice = round2(params.currentPrice ?? evalCandle.close);
  const distanceFromBreakoutPct =
    consHigh > 0 ? round2(((currentPrice - consHigh) / consHigh) * 100) : 0;
  const nearBreakoutBase =
    distanceFromBreakoutPct >= -cfg.breakoutReadyMaxDistancePct &&
    distanceFromBreakoutPct <= cfg.maxBreakoutExtensionAboveTriggerPct;

  const strengthScore = computeConsolidationStrengthScore({
    detected: true,
    state: isTightRange ? "TIGHT" : "VALID",
    rangePct,
    volumeContractionRatio,
    atrContractionRatio,
    retainedImpulseFraction,
    candleCount: consSlice.length,
  });

  if (hasPostConsBreakoutAttempt && evalCandle.close < consLow) {
    return {
      impulse: matchedImpulse,
      consolidation: {
        detected: true,
        state: "FAILED",
        consolidationHigh: consHigh,
        consolidationLow: consLow,
        candleCount: consSlice.length,
        consolidationStartTimestampIso:
          consSlice[0].timestampIst ?? consSlice[0].timestampIso,
        consolidationEndTimestampIso:
          consSlice[consSlice.length - 1].timestampIst ??
          consSlice[consSlice.length - 1].timestampIso,
        rangePct,
        consolidationStrengthScore: 0,
        atrContractionRatio,
        volumeContractionRatio,
        isTightRange,
        supportStable: false,
        nearBreakoutBase: false,
        retainedImpulseFraction,
        consolidationCandleIndices: consIndices,
        statusDetail: `FAILED: Price ₹${currentPrice} broke down below consolidation support ₹${consLow}.`,
      },
      breakoutConfirmation: {
        qualified: false,
        lifecycleState: "INVALIDATED",
        consolidationResistance: consHigh,
        consolidationSupport: consLow,
        breakoutTriggerPrice: consHigh,
        confirmationPrice: currentPrice,
        distanceFromBreakoutPct,
        volumeConfirmed: false,
        breakoutVolumeRatio: null,
        breakoutCandle: evalCandle,
        confirmationTimestampIso: null,
        calculatedEntryPrice: null,
        calculatedStopLoss: consLow,
        calculatedTargetPrice: null,
        calculatedRiskRewardRatio: null,
        protectionFlags: defaultRejectFlags,
        rejectionReason: `SUPPORT_BREAKDOWN: Close ₹${currentPrice} broke below consolidation low ₹${consLow}.`,
      },
    };
  }

  const highPiercedAboveResistance =
    hasPostConsBreakoutAttempt && evalCandle.high > consHigh;

  if (highPiercedAboveResistance) {
    const breakoutVolRatio =
      consAvgVol > 0 ? round2(evalCandle.volume / consAvgVol) : 1.0;
    const volumeConfirmed = breakoutVolRatio >= cfg.minBreakoutVolumeRatio;

    const bRange = Math.max(0.0001, evalCandle.high - evalCandle.low);
    const bBody = evalCandle.close - evalCandle.open;
    const bBodyToRange = bBody / bRange;
    const closeAboveResistancePct =
      ((evalCandle.close - consHigh) / consHigh) * 100;

    const wickOnlyBreakoutBlocked =
      evalCandle.close <= consHigh ||
      closeAboveResistancePct < cfg.breakoutCloseBufferPct ||
      bBodyToRange < cfg.minBreakoutBodyToRangeRatio;

    const incompleteCandleBlocked = !evalCandle.isComplete;
    const lowVolumeBreakoutBlocked = !volumeConfirmed;
    const staleDataBlocked = params.dataFreshness !== "FRESH";
    const overextendedPriceBlocked =
      closeAboveResistancePct > cfg.maxBreakoutExtensionAboveTriggerPct ||
      ((evalCandle.close - consLow) / evalCandle.close) * 100 >
        cfg.maxAllowedRiskDistancePct;
    const missingStopLossBlocked =
      !Number.isFinite(consLow) || consLow <= 0 || consLow >= evalCandle.close;

    const signalId = `P20-BRK-${params.symbol.toUpperCase()}-${
      evalCandle.timestampIso || evalCandle.timestampIst
    }`;
    const duplicateSignalBlocked = Boolean(
      params.alreadyProcessedSignalIds?.has(signalId)
    );

    const protectionFlags = {
      wickOnlyBreakoutBlocked,
      lowVolumeBreakoutBlocked,
      fakeBreakoutBlocked: wickOnlyBreakoutBlocked,
      staleDataBlocked,
      incompleteCandleBlocked,
      overextendedPriceBlocked,
      duplicateSignalBlocked,
      missingStopLossBlocked,
    };

    const entryPrice = round2(evalCandle.close);
    const impStartIdx = impIndices[0] ?? 0;
    const postConsPrior = completedCandles.slice(
      consEndIdx + 1,
      completedCandles.length - 1
    );
    const hadPriorBreakoutClose = postConsPrior.some((c) => c.close > consHigh);
    const retestPullbackCandles = postConsPrior.filter(
      (c) => c.low <= consHigh * 1.015 && c.low >= consLow
    );
    const detectedSetupType: Phase26230TechnicalSetupType =
      hadPriorBreakoutClose && retestPullbackCandles.length > 0
        ? "BULLISH_RETEST"
        : "BULLISH_BREAKOUT";
    const retestSwingLow =
      detectedSetupType === "BULLISH_RETEST"
        ? Math.min(...retestPullbackCandles.map((c) => c.low))
        : null;

    const techSlTp = calculateTechnicalStopLossAndTarget({
      setupType: detectedSetupType,
      candles: completedCandles,
      entryPrice,
      structuralSwingLow: consLow,
      retestSwingLow,
      priorWindowStartIdx: Math.max(0, impStartIdx - 30),
      priorWindowEndIdx: impStartIdx,
    });
    const stopLossPrice =
      techSlTp.valid && techSlTp.stopLossPrice !== null
        ? techSlTp.stopLossPrice
        : null;
    const targetPrice =
      techSlTp.valid && techSlTp.targetPrice !== null
        ? techSlTp.targetPrice
        : null;
    if (!techSlTp.valid) {
      protectionFlags.missingStopLossBlocked = true;
    }

    if (wickOnlyBreakoutBlocked) {
      return {
        impulse: matchedImpulse,
        consolidation: {
          detected: true,
          state: "FAILED",
          consolidationHigh: consHigh,
          consolidationLow: consLow,
          candleCount: consSlice.length,
          consolidationStartTimestampIso:
            consSlice[0].timestampIst ?? consSlice[0].timestampIso,
          consolidationEndTimestampIso:
            consSlice[consSlice.length - 1].timestampIst ??
            consSlice[consSlice.length - 1].timestampIso,
          rangePct,
          consolidationStrengthScore: strengthScore,
          atrContractionRatio,
          volumeContractionRatio,
          isTightRange,
          supportStable,
          nearBreakoutBase,
          retainedImpulseFraction,
          consolidationCandleIndices: consIndices,
          statusDetail: `FAILED: Wick-only false breakout above ₹${consHigh} (High ₹${round2(
            evalCandle.high
          )}, Close ₹${evalCandle.close}).`,
        },
        breakoutConfirmation: {
          qualified: false,
          lifecycleState: "FAILED_BREAKOUT",
          consolidationResistance: consHigh,
          consolidationSupport: consLow,
          breakoutTriggerPrice: consHigh,
          confirmationPrice: evalCandle.close,
          distanceFromBreakoutPct,
          volumeConfirmed,
          breakoutVolumeRatio: breakoutVolRatio,
          breakoutCandle: evalCandle,
          confirmationTimestampIso: null,
          calculatedEntryPrice: null,
          calculatedStopLoss: stopLossPrice,
          calculatedTargetPrice: null,
          calculatedRiskRewardRatio: null,
          protectionFlags,
          rejectionReason: `WICK_ONLY_FALSE_BREAKOUT: High ₹${round2(
            evalCandle.high
          )} pierced ₹${consHigh}, but candle closed at ₹${evalCandle.close} (body-to-range ${(
            bBodyToRange * 100
          ).toFixed(0)}%).`,
        },
      };
    }

    if (incompleteCandleBlocked) {
      return {
        impulse: matchedImpulse,
        consolidation: {
          detected: true,
          state: "BREAKOUT",
          consolidationHigh: consHigh,
          consolidationLow: consLow,
          candleCount: consSlice.length,
          consolidationStartTimestampIso:
            consSlice[0].timestampIst ?? consSlice[0].timestampIso,
          consolidationEndTimestampIso:
            consSlice[consSlice.length - 1].timestampIst ??
            consSlice[consSlice.length - 1].timestampIso,
          rangePct,
          consolidationStrengthScore: strengthScore,
          atrContractionRatio,
          volumeContractionRatio,
          isTightRange,
          supportStable,
          nearBreakoutBase,
          retainedImpulseFraction,
          consolidationCandleIndices: consIndices,
          statusDetail: `BREAKOUT (Forming): Intrabar price ₹${currentPrice} > ₹${consHigh}, awaiting candle completion.`,
        },
        breakoutConfirmation: {
          qualified: false,
          lifecycleState: "BREAKOUT_DETECTED",
          consolidationResistance: consHigh,
          consolidationSupport: consLow,
          breakoutTriggerPrice: consHigh,
          confirmationPrice: currentPrice,
          distanceFromBreakoutPct,
          volumeConfirmed,
          breakoutVolumeRatio: breakoutVolRatio,
          breakoutCandle: evalCandle,
          confirmationTimestampIso: null,
          calculatedEntryPrice: entryPrice,
          calculatedStopLoss: stopLossPrice,
          calculatedTargetPrice: targetPrice,
          calculatedRiskRewardRatio: 2.0,
          protectionFlags,
          rejectionReason:
            "INCOMPLETE_BREAKOUT_CANDLE: Breakout candle is not yet completed.",
        },
      };
    }

    if (
      lowVolumeBreakoutBlocked ||
      staleDataBlocked ||
      overextendedPriceBlocked ||
      duplicateSignalBlocked ||
      protectionFlags.missingStopLossBlocked
    ) {
      const reason = staleDataBlocked
        ? "STALE_MARKET_DATA: Market data is stale; breakout cannot be confirmed for paper entry."
        : lowVolumeBreakoutBlocked
        ? `LOW_VOLUME_BREAKOUT: Breakout volume ratio ${breakoutVolRatio}x < ${cfg.minBreakoutVolumeRatio}x required.`
        : overextendedPriceBlocked
        ? `OVEREXTENDED_ENTRY: Breakout close ₹${entryPrice} is too extended above trigger ₹${consHigh} or stop ₹${stopLossPrice}.`
        : duplicateSignalBlocked
        ? `DUPLICATE_BREAKOUT_SIGNAL: Signal ${signalId} has already been processed.`
        : "MISSING_STOP_LOSS: Valid structural stop loss could not be established.";

      return {
        impulse: matchedImpulse,
        consolidation: {
          detected: true,
          state: "BREAKOUT",
          consolidationHigh: consHigh,
          consolidationLow: consLow,
          candleCount: consSlice.length,
          consolidationStartTimestampIso:
            consSlice[0].timestampIst ?? consSlice[0].timestampIso,
          consolidationEndTimestampIso:
            consSlice[consSlice.length - 1].timestampIst ??
            consSlice[consSlice.length - 1].timestampIso,
          rangePct,
          consolidationStrengthScore: strengthScore,
          atrContractionRatio,
          volumeContractionRatio,
          isTightRange,
          supportStable,
          nearBreakoutBase,
          retainedImpulseFraction,
          consolidationCandleIndices: consIndices,
          statusDetail: `BREAKOUT REJECTED: ${reason}`,
        },
        breakoutConfirmation: {
          qualified: false,
          lifecycleState: staleDataBlocked ? "DATA_ERROR" : "FAILED_BREAKOUT",
          consolidationResistance: consHigh,
          consolidationSupport: consLow,
          breakoutTriggerPrice: consHigh,
          confirmationPrice: entryPrice,
          distanceFromBreakoutPct,
          volumeConfirmed,
          breakoutVolumeRatio: breakoutVolRatio,
          breakoutCandle: evalCandle,
          confirmationTimestampIso: null,
          calculatedEntryPrice: entryPrice,
          calculatedStopLoss: stopLossPrice,
          calculatedTargetPrice: targetPrice,
          calculatedRiskRewardRatio: 2.0,
          protectionFlags,
          rejectionReason: reason,
        },
      };
    }

    return {
      impulse: matchedImpulse,
      consolidation: {
        detected: true,
        state: "BREAKOUT",
        consolidationHigh: consHigh,
        consolidationLow: consLow,
        candleCount: consSlice.length,
        consolidationStartTimestampIso:
          consSlice[0].timestampIst ?? consSlice[0].timestampIso,
        consolidationEndTimestampIso:
          consSlice[consSlice.length - 1].timestampIst ??
          consSlice[consSlice.length - 1].timestampIso,
        rangePct,
        consolidationStrengthScore: strengthScore,
        atrContractionRatio,
        volumeContractionRatio,
        isTightRange,
        supportStable,
        nearBreakoutBase: true,
        retainedImpulseFraction,
        consolidationCandleIndices: consIndices,
        statusDetail: `BREAKOUT CONFIRMED: Completed candle closed at ₹${entryPrice} above consolidation resistance ₹${consHigh} (${consSlice.length} bars, range ${rangePct}%, volume ${breakoutVolRatio}x).`,
      },
      breakoutConfirmation: {
        qualified: true,
        lifecycleState: "CONFIRMED",
        setupType: detectedSetupType,
        side: "LONG",
        consolidationResistance: consHigh,
        consolidationSupport: consLow,
        breakoutTriggerPrice: consHigh,
        confirmationPrice: entryPrice,
        distanceFromBreakoutPct,
        volumeConfirmed: true,
        breakoutVolumeRatio: breakoutVolRatio,
        breakoutCandle: evalCandle,
        confirmationTimestampIso:
          evalCandle.timestampIst ?? evalCandle.timestampIso,
        calculatedEntryPrice: entryPrice,
        calculatedStopLoss: stopLossPrice,
        calculatedTargetPrice: targetPrice,
        calculatedRiskRewardRatio: techSlTp.riskRewardRatio ?? 2.0,
        protectionFlags,
        rejectionReason: null,
      },
    };
  }

  const isBreakoutReady =
    distanceFromBreakoutPct >= -cfg.breakoutReadyMaxDistancePct &&
    distanceFromBreakoutPct <= 0;

  const consState: Phase20ConsolidationState = isBreakoutReady
    ? "BREAKOUT_READY"
    : isTightRange
    ? "TIGHT"
    : "VALID";

  const lifecycleState: Phase20BreakoutLifecycleState = isBreakoutReady
    ? "BREAKOUT_READY"
    : "CONSOLIDATING";

  const stopLossPrice = round2(consLow);
  const riskPerShare = Math.max(0.01, consHigh - stopLossPrice);
  const targetPrice = round2(consHigh + riskPerShare * 2);

  return {
    impulse: matchedImpulse,
    consolidation: {
      detected: true,
      state: consState,
      consolidationHigh: consHigh,
      consolidationLow: consLow,
      candleCount: consSlice.length,
      consolidationStartTimestampIso:
        consSlice[0].timestampIst ?? consSlice[0].timestampIso,
      consolidationEndTimestampIso:
        consSlice[consSlice.length - 1].timestampIst ??
        consSlice[consSlice.length - 1].timestampIso,
      rangePct,
      consolidationStrengthScore: strengthScore,
      atrContractionRatio,
      volumeContractionRatio,
      isTightRange,
      supportStable,
      nearBreakoutBase,
      retainedImpulseFraction,
      consolidationCandleIndices: consIndices,
      statusDetail: `${consState}: ${consSlice.length} candles consolidating in ${rangePct}% range [₹${consLow} – ₹${consHigh}] after +${matchedImpulse.impulseMovePct}% impulse.`,
    },
    breakoutConfirmation: {
      qualified: false,
      lifecycleState,
      consolidationResistance: consHigh,
      consolidationSupport: consLow,
      breakoutTriggerPrice: consHigh,
      confirmationPrice: null,
      distanceFromBreakoutPct,
      volumeConfirmed: false,
      breakoutVolumeRatio: null,
      breakoutCandle: null,
      confirmationTimestampIso: null,
      calculatedEntryPrice: consHigh,
      calculatedStopLoss: stopLossPrice,
      calculatedTargetPrice: targetPrice,
      calculatedRiskRewardRatio: 2.0,
      protectionFlags: defaultRejectFlags,
      rejectionReason: null,
    },
  };
}

export interface Phase20StockEvaluationInput {
  symbol: string;
  companyName: string;
  exchange?: "NSE" | "BSE";
  sector?: string | null;
  currentPrice?: number | null;
  priceStatus?: CanonicalPriceStatus;
  quoteTimestampIso?: string | null;
  bid?: number | null;
  ask?: number | null;
  priceSource?: string | null;
  userId?: string | null;
  requireDurableLifecyclePersistence?: boolean;
  dataTimestampIso?: string | null;
  dataFreshness?: "FRESH" | "STALE" | "DATA_INVALID";
  aiStockScore?: number | null;
  aiConvictionScore?: number | null;
  breakoutSetupScore?: number | null;
  fundamentalResearchScore?: number | null;
  candles: Phase20OhlcvCandle[];
}

export class AIStockPatternAndPaperTradeEngine {
  private readonly autoPaperEngine: AutomatedBreakoutPaperTradingEngine;
  private readonly paperOpsEngine: PaperTradingOperationsEngine;
  private readonly riskEngine: CentralizedRiskManagementEngine;
  private readonly lifecycleManager: BreakoutRetestLifecycleManager;
  private readonly thresholds: Phase20PatternThresholdsConfig;

  private patternDetectionEnabled = true;
  private breakoutMonitoringEnabled = true;
  /** Default safety: Auto Paper Trading must remain OFF unless explicitly enabled by user */
  private autoPaperTradeEnabled: boolean = PHASE20_AUTO_PAPER_TRADE_DEFAULT;
  private entriesPaused = false;

  private readonly evaluatedBySymbol = new Map<
    string,
    Phase20EvaluatedStockPatternRecord
  >();
  private readonly persistedRowsBySymbol = new Map<
    string,
    PersistedUniverseStockRow
  >();
  private universeTelemetry: Phase23UniverseTelemetry | null = null;
  private readonly autoTradeRowsBySignalId = new Map<
    string,
    Phase20AutoTradeVisibilityRow
  >();
  private readonly processedBreakoutSignals = new Set<string>();
  private readonly decisionAuditLog: Phase20PatternScannerSnapshot["decisionAuditLog"] =
    [];
  private isPreloadingBulk = false;
  private hasAttemptedLazyPreload = false;
  private cachedFullSnapshot: Phase20PatternScannerSnapshot | null = null;
  private cachedFullSnapshotBuiltAtMs = 0;
  private readonly snapshotCacheTtlMs = 30_000;

  constructor(options?: {
    autoPaperEngine?: AutomatedBreakoutPaperTradingEngine;
    paperOpsEngine?: PaperTradingOperationsEngine;
    riskEngine?: CentralizedRiskManagementEngine;
    lifecycleManager?: BreakoutRetestLifecycleManager;
    thresholds?: Partial<Phase20PatternThresholdsConfig>;
    autoPaperTradeEnabled?: boolean;
    preloadFromPersistedScan?: boolean;
  }) {
    this.autoPaperEngine = options?.autoPaperEngine ?? defaultAutoPaperEngine;
    this.paperOpsEngine = options?.paperOpsEngine ?? defaultPaperOpsEngine;
    this.riskEngine = options?.riskEngine ?? defaultRiskEngine;
    this.lifecycleManager =
      options?.lifecycleManager ?? breakoutRetestLifecycleManager;
    this.thresholds = {
      ...DEFAULT_PHASE20_THRESHOLDS,
      ...(options?.thresholds ?? {}),
    };
    this.autoPaperTradeEnabled =
      options?.autoPaperTradeEnabled !== undefined
        ? options.autoPaperTradeEnabled
        : this.autoPaperEngine.getSnapshot().autoPaperTradingEnabled;

    if (options?.autoPaperTradeEnabled !== undefined) {
      if (this.autoPaperTradeEnabled) {
        this.autoPaperEngine.startAutoPaperTrading();
      } else {
        this.autoPaperEngine.stopAutoPaperTrading();
      }
    }

    this.assertSafetyInvariants();

    if (options?.preloadFromPersistedScan === true) {
      this.hasAttemptedLazyPreload = true;
      this.loadPersistedAIUniverseStocks();
    } else if (options?.preloadFromPersistedScan === false) {
      // Explicit opt-out (e.g. unit test starting with empty universe)
      this.hasAttemptedLazyPreload = true;
    }
  }

  private invalidateSnapshotCache(): void {
    this.cachedFullSnapshot = null;
    this.cachedFullSnapshotBuiltAtMs = 0;
  }

  private ensureLazyPreloaded(): void {
    if (!this.hasAttemptedLazyPreload && this.evaluatedBySymbol.size === 0) {
      this.hasAttemptedLazyPreload = true;
      this.loadPersistedAIUniverseStocks();
    }
  }

  public getPersistedRowsBySymbol(): Map<string, PersistedUniverseStockRow> {
    return this.persistedRowsBySymbol;
  }

  public evaluatePersistedUniverseRows(
    rows: PersistedUniverseStockRow[],
    telemetry?: Phase23UniverseTelemetry | null,
    referenceNowIso?: string
  ): number {
    this.invalidateSnapshotCache();
    this.isPreloadingBulk = true;
    let count = 0;
    try {
      for (const row of rows) {
        const sym = row.symbol.trim().toUpperCase();
        if (!sym) continue;
        this.persistedRowsBySymbol.set(sym, row);
        const evalNowIso =
          referenceNowIso ??
          (row.dataFreshness === "FRESH" && row.dataTimestampIso
            ? new Date(Date.parse(row.dataTimestampIso)).toISOString()
            : new Date().toISOString());

        this.evaluateStockAndOptionallyTriggerPaperTrade(
          {
            symbol: sym,
            companyName: row.companyName || sym,
            exchange: row.exchange || "NSE",
            sector: row.sector ?? null,
            currentPrice:
              row.currentPrice ??
              row.candles[row.candles.length - 1]?.close ??
              null,
            requireDurableLifecyclePersistence: false,
            dataTimestampIso: row.dataTimestampIso,
            dataFreshness: row.dataFreshness,
            aiStockScore: row.priorityScore,
            aiConvictionScore: row.aiConvictionScore,
            breakoutSetupScore: row.priorityScore,
            fundamentalResearchScore: null,
            candles: row.candles,
          },
          evalNowIso
        );
        count += 1;
      }
    } finally {
      this.isPreloadingBulk = false;
    }
    if (telemetry) {
      this.universeTelemetry = telemetry;
    }
    return count;
  }

  /**
   * Async production scanner evaluation path: routes all 4 setups through
   * fail-closed atomic RPC persistence (`processBreakoutSignalAutomaticallyAsync`).
   */
  public async evaluatePersistedUniverseRowsAsync(
    rows: PersistedUniverseStockRow[],
    telemetry?: Phase23UniverseTelemetry | null,
    referenceNowIso?: string
  ): Promise<number> {
    this.invalidateSnapshotCache();
    this.isPreloadingBulk = true;
    let count = 0;
    try {
      for (const row of rows) {
        const sym = row.symbol.trim().toUpperCase();
        if (!sym) continue;
        this.persistedRowsBySymbol.set(sym, row);
        const evalNowIso =
          referenceNowIso ??
          (row.dataFreshness === "FRESH" && row.dataTimestampIso
            ? new Date(Date.parse(row.dataTimestampIso)).toISOString()
            : new Date().toISOString());

        await this.evaluateStockAndOptionallyTriggerPaperTradeAsync(
          {
            symbol: sym,
            companyName: row.companyName || sym,
            exchange: row.exchange || "NSE",
            sector: row.sector ?? null,
            currentPrice:
              row.currentPrice ??
              row.candles[row.candles.length - 1]?.close ??
              null,
            requireDurableLifecyclePersistence: false,
            dataTimestampIso: row.dataTimestampIso,
            dataFreshness: row.dataFreshness,
            aiStockScore: row.priorityScore,
            aiConvictionScore: row.aiConvictionScore,
            breakoutSetupScore: row.priorityScore,
            fundamentalResearchScore: null,
            candles: row.candles,
          },
          evalNowIso
        );
        count += 1;
      }
    } finally {
      this.isPreloadingBulk = false;
    }
    if (telemetry) {
      this.universeTelemetry = telemetry;
    }
    return count;
  }

  /**
   * Phase 23.1 — Production Universe Hydration
   * Priority:
   * 1. Already-loaded in-memory universe (unless `forceReload === true`)
   * 2. Supabase persisted `ai_universe_stock_snapshots` (survives restarts across Render & Vercel)
   * 3. Local persisted `ai_universe_live_scan_results.json` (and seeds Supabase if configured)
   * 4. Live controlled batch fetch from `market_universe_equities` / NSE EQUITY_L.csv
   * Preserves last-known-good data on partial/full failures; never manufactures signals.
   */
  public async hydrateFromProductionSourcesAsync(options?: {
    forceReload?: boolean;
    referenceNowMs?: number;
    productionService?: AIUniverseProductionService;
    allowLiveBatchFallback?: boolean;
    allowLocalFileFallback?: boolean;
  }): Promise<Phase23UniverseTelemetry> {
    const svc = options?.productionService ?? aiUniverseProductionService;
    const refMs = options?.referenceNowMs ?? Date.now();
    this.hasAttemptedLazyPreload = true;

    if (this.evaluatedBySymbol.size > 0 && !options?.forceReload) {
      return this.buildCurrentUniverseTelemetry();
    }

    // 1. Try Supabase persisted universe snapshots first
    const sbResult = await svc.loadFromSupabase(refMs);
    if (sbResult.rows.length > 0) {
      await this.evaluatePersistedUniverseRowsAsync(sbResult.rows, sbResult.metadata);
      const hasStaleRows = sbResult.rows.some(
        (r) => r.dataFreshness !== "FRESH"
      );
      if (
        options?.forceReload &&
        hasStaleRows &&
        options?.allowLiveBatchFallback !== false
      ) {
        await this.refreshProductionUniverseBatchAsync({
          batchSize: 15,
          nowMs: refMs,
          productionService: svc,
        });
      }
      return this.buildCurrentUniverseTelemetry();
    }

    // 2. Try local persisted universe file (dev / initial seeding)
    const localRows =
      options?.allowLocalFileFallback === false
        ? []
        : svc.loadFromLocalPersistedFile(refMs);
    if (localRows.length > 0) {
      const validCount = localRows.filter(
        (r) => r.dataFreshness === "FRESH"
      ).length;
      const staleCount = localRows.filter(
        (r) => r.dataFreshness === "STALE"
      ).length;
      const missingCount = localRows.filter(
        (r) => r.dataFreshness === "DATA_INVALID"
      ).length;
      const localTelemetry: Phase23UniverseTelemetry = {
        totalUniverseSize: localRows.length,
        totalSymbolsFetched: localRows.length,
        totalSymbolsEvaluated: localRows.length,
        validMarketDataCount: validCount,
        missingDataCount: missingCount,
        staleDataCount: staleCount,
        failedSymbolCount: 0,
        scanCompletionPct: 100,
        dataStatus: validCount === 0 && staleCount > 0 ? "STALE" : "READY",
        dataSource: "LOCAL_PERSISTED_UNIVERSE_FILE",
        lastSuccessfulScanAtIso: new Date(refMs).toISOString(),
        lastSuccessfulUniverseUpdateAtIso: new Date(refMs).toISOString(),
        lastError: sbResult.error,
      };
      await this.evaluatePersistedUniverseRowsAsync(localRows, localTelemetry);
      // Seed Supabase in background if configured so future restarts & Vercel recover from DB
      void svc.persistRowsToSupabase({
        rows: localRows,
        telemetry: localTelemetry,
      });
      return this.buildCurrentUniverseTelemetry();
    }

    // 3. Fallback: attempt live batch recovery from market_universe_equities / NSE CSV
    if (options?.allowLiveBatchFallback !== false) {
      const batchRes = await svc.refreshUniverseBatch({
        existingRowsBySymbol: this.persistedRowsBySymbol,
        batchSize: 40,
        nowMs: refMs,
      });
      if (batchRes.updatedRows.length > 0) {
        await this.evaluatePersistedUniverseRowsAsync(
          batchRes.updatedRows,
          batchRes.telemetry
        );
        return this.buildCurrentUniverseTelemetry();
      }
      this.universeTelemetry = {
        ...batchRes.telemetry,
        lastError:
          batchRes.telemetry.lastError ||
          sbResult.error ||
          "STOCK UNIVERSE DATA UNAVAILABLE: No persisted Supabase or local universe dataset found.",
      };
      return this.universeTelemetry;
    }

    const unavailableTelemetry: Phase23UniverseTelemetry = {
      totalUniverseSize: 0,
      totalSymbolsFetched: 0,
      totalSymbolsEvaluated: this.evaluatedBySymbol.size,
      validMarketDataCount: 0,
      missingDataCount: 0,
      staleDataCount: 0,
      failedSymbolCount: 0,
      scanCompletionPct: 0,
      dataStatus: this.evaluatedBySymbol.size > 0 ? "STALE" : "UNAVAILABLE",
      dataSource: "NONE",
      lastSuccessfulScanAtIso: null,
      lastSuccessfulUniverseUpdateAtIso: null,
      lastError:
        sbResult.error ||
        "STOCK UNIVERSE DATA UNAVAILABLE: Persisted universe dataset is missing.",
    };
    this.universeTelemetry = unavailableTelemetry;
    return unavailableTelemetry;
  }

  public async refreshProductionUniverseBatchAsync(options?: {
    batchSize?: number;
    nowMs?: number;
    productionService?: AIUniverseProductionService;
    prioritizedSymbols?: string[];
  }): Promise<{
    executed: boolean;
    skippedReason?: "LOCKED";
    updatedCount: number;
    failedSymbols: string[];
    telemetry: Phase23UniverseTelemetry;
  }> {
    const svc = options?.productionService ?? aiUniverseProductionService;
    const res = await svc.refreshUniverseBatch({
      existingRowsBySymbol: this.persistedRowsBySymbol,
      batchSize: options?.batchSize ?? 25,
      nowMs: options?.nowMs,
      prioritizedSymbols: options?.prioritizedSymbols,
    });
    if (res.executed && res.updatedRows.length > 0) {
      await this.evaluatePersistedUniverseRowsAsync(res.updatedRows, res.telemetry);
    } else if (res.executed) {
      this.universeTelemetry = res.telemetry;
      this.invalidateSnapshotCache();
    }
    return {
      executed: res.executed,
      skippedReason: res.skippedReason,
      updatedCount: res.updatedRows.length,
      failedSymbols: res.failedSymbols,
      telemetry: this.buildCurrentUniverseTelemetry(),
    };
  }

  public async refreshSymbolsAsync(
    symbols: string[],
    options?: {
      nowMs?: number;
      productionService?: AIUniverseProductionService;
    }
  ) {
    const cleaned = Array.from(
      new Set(symbols.map((s) => s.trim().toUpperCase()).filter(Boolean))
    );
    return this.refreshProductionUniverseBatchAsync({
      batchSize: Math.max(1, cleaned.length),
      nowMs: options?.nowMs,
      productionService: options?.productionService,
      prioritizedSymbols: cleaned,
    });
  }

  private buildCurrentUniverseTelemetry(): Phase23UniverseTelemetry {
    const allRecords = Array.from(this.evaluatedBySymbol.values());
    const validCount = allRecords.filter(
      (r) => r.dataFreshness === "FRESH"
    ).length;
    const staleCount = allRecords.filter(
      (r) => r.dataFreshness === "STALE"
    ).length;
    const missingCount = allRecords.filter(
      (r) => r.dataFreshness === "DATA_INVALID"
    ).length;
    const base = this.universeTelemetry;
    const totalUniverseSize = Math.max(
      base?.totalUniverseSize ?? 0,
      allRecords.length
    );
    const scanCompletionPct =
      totalUniverseSize > 0
        ? Math.min(
            100,
            Math.round((allRecords.length / totalUniverseSize) * 1000) / 10
          )
        : 0;

    return {
      totalUniverseSize,
      totalSymbolsFetched: base?.totalSymbolsFetched ?? allRecords.length,
      totalSymbolsEvaluated: allRecords.length,
      validMarketDataCount: validCount,
      missingDataCount: missingCount,
      staleDataCount: staleCount,
      failedSymbolCount: base?.failedSymbolCount ?? 0,
      scanCompletionPct,
      dataStatus:
        allRecords.length === 0
          ? "UNAVAILABLE"
          : validCount === 0 && staleCount > 0
          ? "STALE"
          : scanCompletionPct < 95
          ? "PARTIAL"
          : "READY",
      dataSource:
        base?.dataSource ??
        (allRecords.length > 0 ? "PERSISTED_AI_UNIVERSE" : "UNAVAILABLE"),
      lastSuccessfulScanAtIso:
        base?.lastSuccessfulScanAtIso ??
        allRecords[0]?.dataTimestampIso ??
        null,
      lastSuccessfulUniverseUpdateAtIso:
        base?.lastSuccessfulUniverseUpdateAtIso ?? null,
      lastError: base?.lastError ?? null,
    };
  }

  public assertSafetyInvariants(): void {
    this.paperOpsEngine.assertPaperSafetyInvariants();
    this.riskEngine.assertPaperOnlySafety();
    if (
      PHASE20_LIVE_TRADING !== false ||
      PHASE20_BROKER_EXECUTION !== false ||
      PHASE20_REAL_BROKER_ORDERS !== 0 ||
      PHASE20_PAPER_TRADING_ONLY !== true ||
      PHASE20_FAIL_CLOSED_ON_RISK_FAILURE !== true
    ) {
      throw new Error(
        "CRITICAL SAFETY VIOLATION: Phase 20/21 detected live trading or broker execution."
      );
    }
  }

  private logDecision(params: {
    symbol: string;
    stage: string;
    decision: "APPROVED" | "REJECTED" | "INFO";
    detail: string;
    nowIso?: string;
  }): void {
    // During bulk 2,403-stock initial preload with auto-paper OFF, skip per-stock INFO log churn
    // once the recent audit log buffer (250 items) is already populated.
    if (
      this.isPreloadingBulk &&
      params.decision === "INFO" &&
      this.decisionAuditLog.length >= 40
    ) {
      return;
    }
    this.decisionAuditLog.unshift({
      logId: `P20-LOG-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
      timestampIso: params.nowIso ?? new Date().toISOString(),
      symbol: params.symbol,
      stage: params.stage,
      decision: params.decision,
      detail: params.detail,
    });
    if (this.decisionAuditLog.length > 250) {
      this.decisionAuditLog.length = 250;
    }
  }

  /**
   * PHASE 21 SECTION 1 & 10 — ALL STOCKS CONSOLIDATION SCANNING
   * Scans ALL stocks currently available in the AI Stock selected universe (all 2,403 symbols in
   * `ai_universe_live_scan_results.json`) without dropping any stock due to pagination or partial slicing.
   */
  public loadPersistedAIUniverseStocks(referenceNowIso?: string): {
    totalScannedCount: number;
  } {
    this.hasAttemptedLazyPreload = true;
    this.invalidateSnapshotCache();
    const candidatesPaths = [
      path.resolve(
        process.cwd(),
        "data/research/ai_universe_live_scan_results.json"
      ),
      path.resolve(
        process.cwd(),
        "backend/data/research/ai_universe_live_scan_results.json"
      ),
    ];

    let scanFilePath: string | null = null;
    for (const p of candidatesPaths) {
      if (fs.existsSync(p)) {
        scanFilePath = p;
        break;
      }
    }
    if (!scanFilePath) return { totalScannedCount: 0 };

    try {
      const raw = JSON.parse(fs.readFileSync(scanFilePath, "utf8")) as {
        items?: Array<Record<string, unknown>>;
      };
      const items = raw.items ?? [];

      // Load genuine AI Conviction scores if persisted in ai_discovery_persisted_candidates.json
      const convictionBySymbol = new Map<string, number>();
      const discPaths = [
        path.resolve(
          process.cwd(),
          "data/research/ai_discovery_persisted_candidates.json"
        ),
        path.resolve(
          process.cwd(),
          "backend/data/research/ai_discovery_persisted_candidates.json"
        ),
      ];
      for (const dp of discPaths) {
        if (fs.existsSync(dp)) {
          try {
            const discRaw = JSON.parse(fs.readFileSync(dp, "utf8")) as {
              candidates?: Array<Record<string, unknown>>;
            };
            for (const c of discRaw.candidates ?? []) {
              const sym = String(c.symbol || "").trim().toUpperCase();
              const conv = Number(c.aiConvictionScore ?? NaN);
              if (sym && Number.isFinite(conv)) {
                convictionBySymbol.set(sym, conv);
              }
            }
          } catch {
            // ignore optional discovery file
          }
          break;
        }
      }

      const refMs = referenceNowIso
        ? Date.parse(referenceNowIso)
        : Date.parse("2026-11-28T10:00:00.000+05:30");

      let scannedCount = 0;
      this.isPreloadingBulk = true;
      try {
        for (const item of items) {
          const symbol = String(item.nseSymbol || "").trim().toUpperCase();
          if (!symbol) continue;

          const rawCandles =
            (item.ohlcv4hDrilldownIst as Array<Record<string, unknown>>) ?? [];
          const candles: Phase20OhlcvCandle[] = rawCandles.map((c) => ({
            timestampIso: String(c.timestamp || c.timestampIst || ""),
            timestampIst: String(c.timestampIst || c.timestamp || ""),
            open: Number(c.open),
            high: Number(c.high),
            low: Number(c.low),
            close: Number(c.close),
            volume: Number(c.volume),
            isComplete: Boolean(c.isComplete ?? true),
            timeframe: "4H",
          }));

          const lastTs = String(
            item.lastUpdatedIst ||
              candles[candles.length - 1]?.timestampIst ||
              candles[candles.length - 1]?.timestampIso ||
              ""
          );

          const tsMs = Date.parse(lastTs);
          const ageHours =
            Number.isFinite(refMs) && Number.isFinite(tsMs)
              ? (refMs - tsMs) / 3_600_000
              : 24;
          const freshness: "FRESH" | "STALE" | "DATA_INVALID" =
            candles.length < 6
              ? "DATA_INVALID"
              : ageHours <= this.thresholds.maxFreshDataAgeHours
              ? "FRESH"
              : "STALE";

          const priorityScore = Number(item.priorityScore ?? 0);
          const evalNowIso =
            referenceNowIso ??
            (freshness === "FRESH" && lastTs
              ? new Date(Date.parse(lastTs)).toISOString()
              : "2026-11-28T10:00:00.000Z");
          this.evaluateStockAndOptionallyTriggerPaperTrade(
            {
              symbol,
              companyName: String(item.companyName || symbol),
              exchange: "NSE",
              sector: null,
              currentPrice: Number(
                item.currentPrice ?? candles[candles.length - 1]?.close
              ),
              dataTimestampIso: lastTs || null,
              dataFreshness: freshness,
              aiStockScore: priorityScore > 0 ? priorityScore : null,
              aiConvictionScore: convictionBySymbol.get(symbol) ?? null,
              breakoutSetupScore: priorityScore > 0 ? priorityScore : null,
              fundamentalResearchScore: null,
              candles,
            },
            evalNowIso
          );
          scannedCount += 1;
        }
      } finally {
        this.isPreloadingBulk = false;
      }

      return { totalScannedCount: scannedCount };
    } catch {
      return { totalScannedCount: 0 };
    }
  }

  /**
   * Evaluates a stock's OHLCV candles through:
   * 1. Previous Day Breakout Detection
   * 2. 2–3 Consecutive Strong Bullish Impulse Detection
   * 3. Impulse Followed by Consolidation Detection
   * 4. Consolidation Breakout Confirmation
   * 5. Automatic Risk-Checked Paper Trade Execution (when `autoPaperTradeEnabled === true` and breakout is `CONFIRMED`)
   */
  public evaluateStockAndOptionallyTriggerPaperTrade(
    input: Phase20StockEvaluationInput,
    referenceNowIso = new Date().toISOString()
  ): {
    record: Phase20EvaluatedStockPatternRecord;
    paperTradeTriggered: boolean;
    paperTradeId: string | null;
    paperRejectionReason: string | null;
  } {
    const prep = this.prepareStockEvaluationContext(input, referenceNowIso);
    const execResult = prep.pendingCandidate
      ? this.autoPaperEngine.processBreakoutSignalAutomatically(
          prep.pendingCandidate,
          referenceNowIso
        )
      : null;
    return this.finalizeStockEvaluationContext(prep, execResult);
  }

  public getLifecycleManager(): BreakoutRetestLifecycleManager {
    return this.lifecycleManager;
  }

  public async hydrateLifecycleForUserAsync(
    userId: string,
    nowIso = new Date().toISOString()
  ): Promise<{ hydrated: boolean; restoredCount: number; error: string | null }> {
    return this.lifecycleManager.hydrateFromSupabaseAsync(userId, nowIso);
  }

  /**
   * Async production scanner evaluation: routes confirmed setups through
   * fail-closed atomic paper persistence AND fail-closed durable lifecycle persistence.
   */
  public async evaluateStockAndOptionallyTriggerPaperTradeAsync(
    input: Phase20StockEvaluationInput,
    referenceNowIso = new Date().toISOString()
  ): Promise<{
    record: Phase20EvaluatedStockPatternRecord;
    paperTradeTriggered: boolean;
    paperTradeId: string | null;
    paperRejectionReason: string | null;
  }> {
    const prep = this.prepareStockEvaluationContext(input, referenceNowIso);
    const execResult = prep.pendingCandidate
      ? await this.autoPaperEngine.processBreakoutSignalAutomaticallyAsync(
          prep.pendingCandidate,
          referenceNowIso
        )
      : null;
    return this.finalizeStockEvaluationContextAsync(prep, execResult);
  }

  private prepareStockEvaluationContext(
    input: Phase20StockEvaluationInput,
    referenceNowIso = new Date().toISOString()
  ) {
    this.assertSafetyInvariants();

    const symbol = (input.symbol || "").trim().toUpperCase();
    const companyName = input.companyName || symbol;
    const exchange = input.exchange ?? "NSE";
    const candles = input.candles ?? [];

    let dataFreshness: "FRESH" | "STALE" | "DATA_INVALID" =
      input.dataFreshness ?? "FRESH";

    if (
      !symbol ||
      candles.length === 0 ||
      candles.some((c) => !isValidOhlcvCandle(c))
    ) {
      dataFreshness = "DATA_INVALID";
    } else if (input.dataTimestampIso && !input.dataFreshness) {
      const ageMs =
        Date.parse(referenceNowIso) - Date.parse(input.dataTimestampIso);
      if (
        Number.isFinite(ageMs) &&
        ageMs > this.thresholds.maxFreshDataAgeHours * 3_600_000
      ) {
        dataFreshness = "STALE";
      }
    }

    const latestCandle =
      candles.length > 0 ? candles[candles.length - 1] : null;
    const prevCandle =
      candles.length > 1 ? candles[candles.length - 2] : null;
    const currentPrice =
      dataFreshness === "DATA_INVALID" ||
      input.priceStatus === "UNAVAILABLE" ||
      input.currentPrice === null
        ? null
        : round2(input.currentPrice ?? latestCandle?.close ?? 0);
    const priceStatus: CanonicalPriceStatus =
      input.priceStatus ??
      (dataFreshness === "DATA_INVALID" || currentPrice === null
        ? "UNAVAILABLE"
        : dataFreshness === "STALE"
        ? "STALE"
        : "DELAYED");

    const dailyChangePct =
      currentPrice !== null &&
      prevCandle &&
      Number.isFinite(prevCandle.close) &&
      prevCandle.close > 0
        ? round2(((currentPrice - prevCandle.close) / prevCandle.close) * 100)
        : null;

    const previousDayBreakout = this.patternDetectionEnabled
      ? detectPreviousDayBreakout({
          candles: dataFreshness === "DATA_INVALID" ? [] : candles,
          currentPrice,
          thresholds: this.thresholds,
        })
      : {
          detected: false,
          state: "INVALID" as const,
          previousDayDateIst: null,
          previousDayHigh: null,
          previousDayLow: null,
          previousDayClose: null,
          currentPrice,
          breakoutPrice: null,
          breakoutPct: null,
          volume: null,
          relativeVolume: null,
          volumeConfirmed: false,
          candleCompleted: false,
          wickOnlyRejected: false,
          confirmationTimestampIso: null,
          statusDetail: "Pattern Detection is currently turned OFF.",
        };

    const impConsOut = this.patternDetectionEnabled
      ? detectImpulseConsolidationAndBreakout({
          symbol,
          candles: dataFreshness === "DATA_INVALID" ? [] : candles,
          currentPrice,
          dataFreshness,
          alreadyProcessedSignalIds: this.processedBreakoutSignals,
          thresholds: this.thresholds,
        })
      : {
          impulse: detectStrongBullishImpulse({ candles: [] }),
          consolidation: {
            detected: false,
            state: "INVALID" as const,
            consolidationHigh: null,
            consolidationLow: null,
            candleCount: 0,
            consolidationStartTimestampIso: null,
            consolidationEndTimestampIso: null,
            rangePct: null,
            consolidationStrengthScore: 0,
            atrContractionRatio: null,
            volumeContractionRatio: null,
            isTightRange: false,
            supportStable: false,
            nearBreakoutBase: false,
            retainedImpulseFraction: null,
            consolidationCandleIndices: [],
            statusDetail: "Pattern Detection is currently turned OFF.",
          },
          breakoutConfirmation: {
            qualified: false,
            lifecycleState: "WATCHING" as const,
            consolidationResistance: null,
            consolidationSupport: null,
            breakoutTriggerPrice: null,
            confirmationPrice: null,
            distanceFromBreakoutPct: null,
            volumeConfirmed: false,
            breakoutVolumeRatio: null,
            breakoutCandle: null,
            confirmationTimestampIso: null,
            calculatedEntryPrice: null,
            calculatedStopLoss: null,
            calculatedTargetPrice: null,
            calculatedRiskRewardRatio: null,
            protectionFlags: {
              wickOnlyBreakoutBlocked: false,
              lowVolumeBreakoutBlocked: false,
              fakeBreakoutBlocked: false,
              staleDataBlocked: false,
              incompleteCandleBlocked: false,
              overextendedPriceBlocked: false,
              duplicateSignalBlocked: false,
              missingStopLossBlocked: false,
            },
            rejectionReason: "PATTERN_DETECTION_OFF",
          },
        };

    const { impulse: bullishImpulse, consolidation } = impConsOut;
    let { breakoutConfirmation } = impConsOut;
    let pendingSignalId: string | null = null;
    let pendingCandidate: Phase15BreakoutSignalCandidate | null = null;

    const existingOpenPos = this.paperOpsEngine
      .getOpenPositions()
      .find((p) => p.symbol.toUpperCase() === symbol);

    const existingClosedPos = this.paperOpsEngine
      .getClosedPositions()
      .find((p) => p.symbol.toUpperCase() === symbol);

    let activePaperTradeId: string | null = existingOpenPos?.tradeId ?? null;
    const closedPaperTradeId: string | null = existingClosedPos?.tradeId ?? null;
    let paperTradeTriggered = false;
    let paperRejectionReason: string | null =
      breakoutConfirmation.rejectionReason;

    let canonicalExitReason: Phase21CanonicalExitReason | null =
      existingClosedPos
        ? mapToPhase21CanonicalExitReason(existingClosedPos.exitReason)
        : null;

    let autoTradeVisibilityStatus: Phase20AutoTradeVisibilityStatus =
      existingOpenPos
        ? "POSITION OPEN"
        : canonicalExitReason === "TAKE_PROFIT"
        ? "TARGET HIT"
        : canonicalExitReason === "STOP_LOSS"
        ? "STOP LOSS HIT"
        : existingClosedPos
        ? "EXITED"
        : breakoutConfirmation.qualified
        ? "BREAKOUT CONFIRMED"
        : breakoutConfirmation.lifecycleState === "FAILED_BREAKOUT" ||
          breakoutConfirmation.lifecycleState === "DATA_ERROR"
        ? "ORDER REJECTED"
        : "WAITING FOR BREAKOUT";

    const isBreakoutConfirmedForAutoTrade =
      breakoutConfirmation.qualified &&
      breakoutConfirmation.lifecycleState === "CONFIRMED";

    if (isBreakoutConfirmedForAutoTrade && this.breakoutMonitoringEnabled) {
      const confTs =
        breakoutConfirmation.breakoutCandle?.timestampIso ||
        breakoutConfirmation.confirmationTimestampIso ||
        referenceNowIso;
      const signalId = `P20-BRK-${symbol}-${confTs}`;

      if (!this.autoPaperTradeEnabled) {
        paperRejectionReason =
          "AUTO_PAPER_TRADE_OFF: Confirmed breakout detected, but Auto Paper Trade toggle is OFF (default safety).";
      } else if (this.entriesPaused) {
        autoTradeVisibilityStatus = "ORDER REJECTED";
        paperRejectionReason =
          "NEW_ENTRIES_PAUSED: Operator paused new paper entries.";
        this.logDecision({
          symbol,
          stage: "RISK_VALIDATION",
          decision: "REJECTED",
          detail: paperRejectionReason,
          nowIso: referenceNowIso,
        });
      } else if (
        dataFreshness !== "FRESH" ||
        !isTrustedPriceForPaperEntry(priceStatus, currentPrice)
      ) {
        autoTradeVisibilityStatus = "ORDER REJECTED";
        paperRejectionReason =
          "DATA_INVALID_OR_STALE: Never create a paper order with stale or invalid data.";
        this.logDecision({
          symbol,
          stage: "DATA_QUALITY_GATE",
          decision: "REJECTED",
          detail: paperRejectionReason,
          nowIso: referenceNowIso,
        });
      } else if (this.processedBreakoutSignals.has(signalId)) {
        autoTradeVisibilityStatus = "ORDER REJECTED";
        paperRejectionReason = `DUPLICATE_SIGNAL_REJECTED: Signal ${signalId} has already been processed.`;
        this.logDecision({
          symbol,
          stage: "DUPLICATE_CHECK",
          decision: "REJECTED",
          detail: paperRejectionReason,
          nowIso: referenceNowIso,
        });
      } else if (
        breakoutConfirmation.calculatedStopLoss === null ||
        breakoutConfirmation.calculatedStopLoss === undefined ||
        !Number.isFinite(breakoutConfirmation.calculatedStopLoss) ||
        breakoutConfirmation.calculatedStopLoss <= 0
      ) {
        autoTradeVisibilityStatus = "ORDER REJECTED";
        paperRejectionReason =
          "MISSING_STOP_LOSS: Valid structural stop loss could not be established; never fabricate fallback SL.";
        this.logDecision({
          symbol,
          stage: "RISK_VALIDATION",
          decision: "REJECTED",
          detail: paperRejectionReason,
          nowIso: referenceNowIso,
        });
      } else {
        pendingSignalId = signalId;
        pendingCandidate = {
          signalId,
          symbol,
          companyName,
          exchange,
          sector: input.sector ?? "NSE_EQ",
          strategyName: breakoutConfirmation.setupType
            ? `Strategy 03 4H ${breakoutConfirmation.setupType}`
            : "Strategy 03 4H Consolidation Breakout",
          side: breakoutConfirmation.side ?? "LONG",
          breakoutTriggerPrice:
            breakoutConfirmation.breakoutTriggerPrice ?? currentPrice ?? 0,
          currentMarketPrice:
            breakoutConfirmation.confirmationPrice ?? currentPrice ?? 0,
          executionPrice:
            breakoutConfirmation.calculatedEntryPrice ?? currentPrice ?? 0,
          entryPriceSource: "COMPLETED_BREAKOUT_CANDLE_CLOSE",
          confirmationTimestampIso: confTs,
          candleCompleted:
            breakoutConfirmation.breakoutCandle?.isComplete ?? true,
          volumeConfirmed: breakoutConfirmation.volumeConfirmed,
          volumeRatio: breakoutConfirmation.breakoutVolumeRatio,
          consolidationTier: consolidation.isTightRange
            ? "TIGHT"
            : "MEDIUM_CLEAN",
          consolidationRangePct: consolidation.rangePct,
          consolidationLow: consolidation.consolidationLow,
          consolidationHigh: consolidation.consolidationHigh,
          supportZoneLow: consolidation.consolidationLow,
          structuralStopLoss: breakoutConfirmation.calculatedStopLoss,
          strategyTargetPrice: breakoutConfirmation.calculatedTargetPrice,
          dataFreshness: "FRESH",
          dataAgeSeconds: 10,
          aiConvictionScore: input.aiConvictionScore ?? null,
          strategy03Priority4hScore: input.aiStockScore ?? null,
          breakoutSetupScore: input.breakoutSetupScore ?? null,
          fundamentalResearchScore: input.fundamentalResearchScore ?? null,
        };
      }
    }

    return {
      input,
      referenceNowIso,
      symbol,
      companyName,
      exchange,
      candles,
      currentPrice,
      priceStatus,
      dailyChangePct,
      dataFreshness,
      latestCandle,
      previousDayBreakout,
      bullishImpulse,
      consolidation,
      breakoutConfirmation,
      existingOpenPos,
      existingClosedPos,
      activePaperTradeId,
      closedPaperTradeId,
      paperTradeTriggered,
      paperRejectionReason,
      canonicalExitReason,
      autoTradeVisibilityStatus,
      pendingSignalId,
      pendingCandidate,
    };
  }

  private finalizeStockEvaluationContextBase(
    prep: ReturnType<AIStockPatternAndPaperTradeEngine["prepareStockEvaluationContext"]>,
    execResult: ReturnType<AutomatedBreakoutPaperTradingEngine["processBreakoutSignalAutomatically"]> | null
  ): {
    recordWithoutLifecycle: Omit<Phase20EvaluatedStockPatternRecord, "retestLifecycle">;
    lifecycleEvalInput: EvaluateBreakoutRetestInput | null;
    paperTradeTriggered: boolean;
    activePaperTradeId: string | null;
    paperRejectionReason: string | null;
  } {
    const {
      input,
      referenceNowIso,
      symbol,
      companyName,
      exchange,
      candles,
      currentPrice,
      priceStatus,
      dailyChangePct,
      dataFreshness,
      latestCandle,
      previousDayBreakout,
      bullishImpulse,
      consolidation,
      existingOpenPos,
      existingClosedPos,
      closedPaperTradeId,
      pendingSignalId,
    } = prep;
    let {
      breakoutConfirmation,
      activePaperTradeId,
      paperTradeTriggered,
      paperRejectionReason,
      canonicalExitReason,
      autoTradeVisibilityStatus,
    } = prep;

    if (execResult && pendingSignalId) {
        const signalId = pendingSignalId;
        if (execResult.executed && execResult.openPosition) {
          this.processedBreakoutSignals.add(signalId);
          paperTradeTriggered = true;
          activePaperTradeId = execResult.openPosition.tradeId;
          paperRejectionReason = null;
          autoTradeVisibilityStatus = "POSITION OPEN";
          breakoutConfirmation = {
            ...breakoutConfirmation,
            lifecycleState: "PAPER_ORDER_CREATED",
          };

          const entryP = execResult.openPosition.entryPrice;
          const slP = execResult.openPosition.stopLossPrice;
          const tpP = execResult.openPosition.targetPrice;
          const rr =
            Math.abs(entryP - slP) > 0
              ? round2(Math.abs(tpP - entryP) / Math.abs(entryP - slP))
              : 2.0;

          this.autoTradeRowsBySignalId.set(signalId, {
            recordId: `P20-VIS-${execResult.openPosition.tradeId}`,
            signalId,
            tradeId: execResult.openPosition.tradeId,
            symbol,
            companyName,
            pattern: `${bullishImpulse.consecutiveBullishCandles}-Candle Impulse + ${consolidation.candleCount}-Candle Consolidation Breakout`,
            consolidationLifecycleState: "PAPER_TRADE_OPEN",
            breakoutLevel:
              breakoutConfirmation.breakoutTriggerPrice ??
              execResult.openPosition.entryPrice,
            entryPrice: entryP,
            stopLossPrice: slP,
            targetPrice: tpP,
            riskRewardRatio: rr,
            quantity: execResult.openPosition.quantity,
            riskInr: execResult.openPosition.riskAtStopInr,
            orderStatus: "POSITION OPEN",
            canonicalExitReason: null,
            rejectionReason: null,
            entryTimestampIso: execResult.openPosition.openedAtIso,
            currentPrice: execResult.openPosition.currentMarketPrice,
            unrealizedPnlInr: execResult.openPosition.unrealizedPnlInr,
            unrealizedPnlPct: execResult.openPosition.unrealizedPnlPct,
            realizedPnlInr: null,
            realizedPnlPct: null,
            exitStatus: "ACTIVE_MONITORING",
          });

          this.logDecision({
            symbol,
            stage: "PAPER_ORDER_CREATED",
            decision: "APPROVED",
            detail: `Opened paper trade ${execResult.openPosition.tradeId}: Qty ${execResult.openPosition.quantity} @ ₹${entryP}, SL ₹${slP}, TP ₹${tpP} (1:${rr} R:R).`,
            nowIso: referenceNowIso,
          });
        } else {
          autoTradeVisibilityStatus = "ORDER REJECTED";
          paperRejectionReason =
            execResult.rejectionReason ?? "RISK_OR_SIGNAL_VALIDATION_REJECTED";

          this.autoTradeRowsBySignalId.set(signalId, {
            recordId: `P20-REJ-${signalId}`,
            signalId,
            tradeId: null,
            symbol,
            companyName,
            pattern: `${bullishImpulse.consecutiveBullishCandles}-Candle Impulse + ${consolidation.candleCount}-Candle Consolidation Breakout`,
            consolidationLifecycleState: "BREAKOUT_CONFIRMED",
            breakoutLevel:
              breakoutConfirmation.breakoutTriggerPrice ?? currentPrice ?? 0,
            entryPrice: breakoutConfirmation.calculatedEntryPrice,
            stopLossPrice: breakoutConfirmation.calculatedStopLoss,
            targetPrice: breakoutConfirmation.calculatedTargetPrice,
            riskRewardRatio: breakoutConfirmation.calculatedRiskRewardRatio,
            quantity: 0,
            riskInr: null,
            orderStatus: "ORDER REJECTED",
            canonicalExitReason: null,
            rejectionReason: paperRejectionReason,
            entryTimestampIso: referenceNowIso,
            currentPrice,
            unrealizedPnlInr: null,
            unrealizedPnlPct: null,
            realizedPnlInr: null,
            realizedPnlPct: null,
            exitStatus: "REJECTED",
          });

          this.logDecision({
            symbol,
            stage: execResult.stage,
            decision: "REJECTED",
            detail: paperRejectionReason,
            nowIso: referenceNowIso,
          });
        }
    }

    const latestOpenPos =
      this.paperOpsEngine
        .getOpenPositions()
        .find((p) => p.symbol.toUpperCase() === symbol) ?? existingOpenPos;
    const latestClosedPos =
      this.paperOpsEngine
        .getClosedPositions()
        .find((p) => p.symbol.toUpperCase() === symbol) ?? existingClosedPos;

    if (latestClosedPos && !latestOpenPos) {
      canonicalExitReason = mapToPhase21CanonicalExitReason(
        latestClosedPos.exitReason
      );
    }

    // Derive Phase 21 Section 2 10-State Consolidation & Paper Trade Lifecycle
    const consolidationLifecycleState =
      derivePhase21ConsolidationLifecycleState({
        impulse: bullishImpulse,
        consolidation,
        breakoutConfirmation,
        hasOpenPaperTrade: Boolean(latestOpenPos),
        closedTradeCanonicalExitReason: latestOpenPos ? null : canonicalExitReason,
      });

    // Build Step 5 Pattern Badges & Color Tone
    const patternBadges: Phase20PatternBadge[] = [];
    if (
      previousDayBreakout.state === "CONFIRMED" ||
      previousDayBreakout.state === "BREAKOUT"
    ) {
      patternBadges.push("PREVIOUS DAY BREAKOUT");
    }
    if (bullishImpulse.detected) {
      if (bullishImpulse.consecutiveBullishCandles === 3) {
        patternBadges.push("3-CANDLE IMPULSE");
      } else if (bullishImpulse.consecutiveBullishCandles === 2) {
        patternBadges.push("2-CANDLE IMPULSE");
      }
    }
    if (
      consolidation.detected &&
      consolidation.state !== "FAILED" &&
      consolidation.state !== "INVALID"
    ) {
      if (consolidation.isTightRange || consolidation.state === "TIGHT") {
        patternBadges.push("TIGHT CONSOLIDATION");
      } else {
        patternBadges.push("CONSOLIDATION");
      }
    }
    if (
      consolidation.state === "BREAKOUT_READY" ||
      breakoutConfirmation.lifecycleState === "BREAKOUT_READY"
    ) {
      patternBadges.push("BREAKOUT READY");
    }
    if (
      breakoutConfirmation.lifecycleState === "CONFIRMED" ||
      breakoutConfirmation.lifecycleState === "PAPER_ORDER_CREATED"
    ) {
      patternBadges.push("BREAKOUT CONFIRMED");
    }
    if (latestOpenPos) {
      patternBadges.push("PAPER TRADE ACTIVE");
    } else if (consolidationLifecycleState === "TP_HIT") {
      patternBadges.push("TP HIT");
    } else if (consolidationLifecycleState === "SL_HIT") {
      patternBadges.push("SL HIT");
    } else if (consolidationLifecycleState === "INVALIDATED") {
      patternBadges.push("INVALIDATED");
    }

    let badgeColorTone: Phase20EvaluatedStockPatternRecord["badgeColorTone"] =
      "BLUE";
    if (
      consolidationLifecycleState === "SL_HIT" ||
      consolidationLifecycleState === "INVALIDATED" ||
      breakoutConfirmation.lifecycleState === "FAILED_BREAKOUT" ||
      breakoutConfirmation.lifecycleState === "INVALIDATED" ||
      breakoutConfirmation.lifecycleState === "DATA_ERROR" ||
      previousDayBreakout.state === "FAILED"
    ) {
      badgeColorTone = "RED";
    } else if (
      consolidationLifecycleState === "TP_HIT" ||
      consolidationLifecycleState === "PAPER_TRADE_OPEN" ||
      breakoutConfirmation.lifecycleState === "CONFIRMED" ||
      breakoutConfirmation.lifecycleState === "PAPER_ORDER_CREATED" ||
      previousDayBreakout.state === "CONFIRMED"
    ) {
      badgeColorTone = "GREEN";
    } else if (
      consolidationLifecycleState === "BREAKOUT_READY" ||
      breakoutConfirmation.lifecycleState === "BREAKOUT_READY" ||
      breakoutConfirmation.lifecycleState === "BREAKOUT_DETECTED" ||
      previousDayBreakout.state === "APPROACHING"
    ) {
      badgeColorTone = "YELLOW";
    } else {
      badgeColorTone = "BLUE";
    }

    const primaryPatternDetected =
      bullishImpulse.detected && consolidation.detected
        ? `${bullishImpulse.consecutiveBullishCandles}-Candle Bullish Impulse + ${consolidation.candleCount}-Candle ${
            consolidation.isTightRange ? "Tight " : ""
          }Consolidation`
        : bullishImpulse.detected
        ? `${bullishImpulse.consecutiveBullishCandles}-Candle Strong Bullish Impulse`
        : previousDayBreakout.detected
        ? `Previous Day High Breakout (${previousDayBreakout.state})`
        : "Monitoring Structure";

    const resolvedEntryPrice =
      latestOpenPos?.entryPrice ??
      latestClosedPos?.entryPrice ??
      breakoutConfirmation.calculatedEntryPrice;
    const resolvedStopLossPrice =
      latestOpenPos?.stopLossPrice ??
      latestClosedPos?.stopLossPrice ??
      breakoutConfirmation.calculatedStopLoss;
    const resolvedTakeProfitPrice =
      latestOpenPos?.targetPrice ??
      latestClosedPos?.targetPrice ??
      breakoutConfirmation.calculatedTargetPrice;
    const resolvedRiskRewardRatio =
      resolvedEntryPrice !== null &&
      resolvedStopLossPrice !== null &&
      resolvedTakeProfitPrice !== null &&
      Math.abs(resolvedEntryPrice - resolvedStopLossPrice) > 0
        ? round2(
            Math.abs(resolvedTakeProfitPrice - resolvedEntryPrice) /
              Math.abs(resolvedEntryPrice - resolvedStopLossPrice)
          )
        : breakoutConfirmation.calculatedRiskRewardRatio;

    const impIndices = bullishImpulse.impulseCandleIndices;
    const consIndices = consolidation.consolidationCandleIndices;
    const chartMarkings: Phase20ChartMarkings = {
      candles: candles.slice(-24),
      previousDayHigh: previousDayBreakout.previousDayHigh,
      previousDayLow: previousDayBreakout.previousDayLow,
      impulseStartIdx: impIndices.length > 0 ? impIndices[0] : null,
      impulseEndIdx:
        impIndices.length > 0 ? impIndices[impIndices.length - 1] : null,
      consolidationStartIdx: consIndices.length > 0 ? consIndices[0] : null,
      consolidationEndIdx:
        consIndices.length > 0 ? consIndices[consIndices.length - 1] : null,
      consolidationHigh: consolidation.consolidationHigh,
      consolidationLow: consolidation.consolidationLow,
      breakoutLine:
        consolidation.consolidationHigh ?? previousDayBreakout.previousDayHigh,
      breakoutCandleIdx:
        breakoutConfirmation.breakoutCandle && candles.length > 0
          ? candles.length - 1
          : null,
      entryPrice: resolvedEntryPrice,
      stopLossPrice: resolvedStopLossPrice,
      targetPrice: resolvedTakeProfitPrice,
    };

    const patternAnalysis: Phase20PatternAnalysisSummary = {
      patternType: primaryPatternDetected,
      patternDetectedTimeIso:
        breakoutConfirmation.confirmationTimestampIso ??
        consolidation.consolidationEndTimestampIso ??
        bullishImpulse.impulseEndTimestampIso ??
        input.dataTimestampIso ??
        null,
      patternDurationCandles:
        bullishImpulse.consecutiveBullishCandles + consolidation.candleCount,
      impulseStrengthSummary: bullishImpulse.detected
        ? `${bullishImpulse.consecutiveBullishCandles} consecutive bullish candles (+${bullishImpulse.impulseMovePct}%, body-to-range ${(
            bullishImpulse.avgBodyToRangeRatio * 100
          ).toFixed(0)}%, RVOL ${bullishImpulse.volumeExpansionRatio}x)`
        : "No qualifying 2–3 candle bullish impulse",
      consolidationDurationCandles: consolidation.candleCount,
      consolidationRangePct: consolidation.rangePct,
      consolidationStrengthScore: consolidation.consolidationStrengthScore,
      volumeBehaviorSummary: consolidation.detected
        ? `Impulse RVOL ${bullishImpulse.volumeExpansionRatio}x -> Consolidation Vol Contraction ${
            consolidation.volumeContractionRatio ?? 1
          }x${
            breakoutConfirmation.breakoutVolumeRatio
              ? ` -> Breakout Vol ${breakoutConfirmation.breakoutVolumeRatio}x`
              : ""
          }`
        : `Latest Relative Volume: ${previousDayBreakout.relativeVolume ?? 1}x`,
      breakoutStatusSummary: `${consolidationLifecycleState} / ${
        breakoutConfirmation.lifecycleState
      }${
        breakoutConfirmation.rejectionReason
          ? ` (${breakoutConfirmation.rejectionReason})`
          : ""
      }`,
      invalidatingCondition:
        consolidation.consolidationLow !== null
          ? `Completed candle close below consolidation support ₹${consolidation.consolidationLow} or range expansion > ${this.thresholds.validConsolidationMaxRangePct}%.`
          : previousDayBreakout.previousDayLow !== null
          ? `Close below Previous Day Low ₹${previousDayBreakout.previousDayLow}.`
          : "Structural support breakdown.",
      reasonForQualification: breakoutConfirmation.qualified
        ? `Completed candle closed at ₹${breakoutConfirmation.confirmationPrice} above consolidation high ₹${consolidation.consolidationHigh} with ${breakoutConfirmation.breakoutVolumeRatio}x volume confirmation, mandatory SL ₹${resolvedStopLossPrice}, and mandatory TP ₹${resolvedTakeProfitPrice}.`
        : consolidation.detected
        ? `Impulse (+${bullishImpulse.impulseMovePct}%) retained ${Math.round(
            (consolidation.retainedImpulseFraction ?? 0) * 100
          )}% of gains across ${consolidation.candleCount} controlled candles (range ${consolidation.rangePct}%, strength ${consolidation.consolidationStrengthScore}/100).`
        : previousDayBreakout.statusDetail,
    };

    const aiExplanation: Phase20AIExplanation = {
      whyStockSelected: `${symbol} (${companyName}) is an AI-evaluated NSE stock${
        input.aiStockScore !== null && input.aiStockScore !== undefined
          ? ` with 4H Priority Score ${input.aiStockScore}/100`
          : ""
      }${
        input.aiConvictionScore !== null &&
        input.aiConvictionScore !== undefined
          ? ` and independent AI Conviction Score ${input.aiConvictionScore}/100`
          : ""
      }.`,
      patternDetectedSummary: `${primaryPatternDetected} [Lifecycle: ${consolidationLifecycleState}]. ${bullishImpulse.statusDetail}`,
      whyConsolidationValid: consolidation.detected
        ? `Consolidation held support at ₹${consolidation.consolidationLow} above impulse origin ₹${bullishImpulse.impulseOriginLow} (${consolidation.candleCount} candles, range ${consolidation.rangePct}% <= ${this.thresholds.validConsolidationMaxRangePct}%, strength ${consolidation.consolidationStrengthScore}/100).`
        : consolidation.statusDetail,
      breakoutConfirmationPriceSummary:
        consolidation.consolidationHigh !== null
          ? `Requires a completed candle close >= ₹${round2(
              consolidation.consolidationHigh *
                (1 + this.thresholds.breakoutCloseBufferPct / 100)
            )} with relative volume >= ${this.thresholds.minBreakoutVolumeRatio}x.`
          : previousDayBreakout.previousDayHigh !== null
          ? `Requires a completed candle close above Previous Day High ₹${previousDayBreakout.previousDayHigh}.`
          : "Awaiting valid consolidation resistance formation.",
      setupInvalidationSummary: patternAnalysis.invalidatingCondition,
      dataQualityAndTimestampSummary: `Data Freshness: ${dataFreshness} | Last Candle Timestamp: ${
        input.dataTimestampIso ??
        latestCandle?.timestampIst ??
        latestCandle?.timestampIso ??
        "Unavailable"
      } | Completed Candles Verified: ${
        candles.filter((c) => c.isComplete).length
      }/${candles.length}.`,
    };

    const paperTradeStatusLabel: Phase20EvaluatedStockPatternRecord["paperTradeStatusLabel"] =
      latestOpenPos
        ? "OPEN"
        : consolidationLifecycleState === "TP_HIT"
        ? "TP_HIT"
        : consolidationLifecycleState === "SL_HIT"
        ? "SL_HIT"
        : latestClosedPos
        ? "EXITED"
        : autoTradeVisibilityStatus === "ORDER REJECTED"
        ? "REJECTED"
        : "NONE";

    const breakoutLevelForLifecycle =
      consolidation.consolidationHigh ??
      previousDayBreakout.previousDayHigh ??
      currentPrice ??
      0;
    const isBreakoutConfirmedForLifecycle =
      breakoutConfirmation.qualified ||
      breakoutConfirmation.lifecycleState === "CONFIRMED" ||
      consolidationLifecycleState === "BREAKOUT_CONFIRMED";
    const lifecycleDirection =
      breakoutConfirmation.setupType === "BEARISH_BREAKOUT" ||
      breakoutConfirmation.setupType === "BEARISH_RETEST"
        ? "BEARISH"
        : "BULLISH";
    const shouldTrackLifecycle =
      breakoutLevelForLifecycle > 0 &&
      (isBreakoutConfirmedForLifecycle ||
        consolidationLifecycleState === "BREAKOUT_READY" ||
        breakoutConfirmation.lifecycleState === "BREAKOUT_READY" ||
        consolidation.detected);
    const lifecycleEvalInput: EvaluateBreakoutRetestInput | null =
      shouldTrackLifecycle
        ? {
            userId: input.userId ?? null,
            symbol,
            direction: lifecycleDirection,
            breakoutLevel: breakoutLevelForLifecycle,
            isBreakoutConfirmed: isBreakoutConfirmedForLifecycle,
            breakoutConfirmedAtIso:
              breakoutConfirmation.confirmationTimestampIso ??
              breakoutConfirmation.breakoutCandle?.timestampIso ??
              input.dataTimestampIso ??
              referenceNowIso,
            confirmationReason:
              aiExplanation.breakoutConfirmationPriceSummary ?? null,
            candles,
            currentLtp: currentPrice,
            priceStatus,
            quoteTimestampIso:
              input.quoteTimestampIso ?? input.dataTimestampIso ?? null,
            nowIso: referenceNowIso,
          }
        : null;

    const recordWithoutLifecycle: Omit<
      Phase20EvaluatedStockPatternRecord,
      "retestLifecycle"
    > = {
      symbol,
      companyName,
      exchange,
      sector: input.sector ?? null,
      currentPrice,
      priceStatus,
      quoteTimestampIso:
        input.quoteTimestampIso ?? input.dataTimestampIso ?? null,
      candleClose: latestCandle?.close ?? null,
      bid: input.bid ?? null,
      ask: input.ask ?? null,
      priceSource: input.priceSource ?? null,
      dailyChangePct,
      dataFreshness,
      dataTimestampIso:
        input.dataTimestampIso ??
        latestCandle?.timestampIst ??
        latestCandle?.timestampIso ??
        null,
      aiStockScore: input.aiStockScore ?? null,
      aiConvictionScore: input.aiConvictionScore ?? null,
      breakoutSetupScore: input.breakoutSetupScore ?? null,
      fundamentalResearchScore: input.fundamentalResearchScore ?? null,
      primaryPatternDetected,
      primaryPatternStatus: breakoutConfirmation.lifecycleState,
      consolidationLifecycleState,
      patternBadges,
      badgeColorTone,
      volume: latestCandle?.volume ?? null,
      relativeVolume:
        breakoutConfirmation.breakoutVolumeRatio ??
        previousDayBreakout.relativeVolume ??
        (bullishImpulse.volumeExpansionRatio > 0
          ? bullishImpulse.volumeExpansionRatio
          : null),
      consolidationStatus: consolidation.state,
      consolidationStrengthScore: consolidation.consolidationStrengthScore,
      breakoutPrice:
        consolidation.consolidationHigh ??
        previousDayBreakout.previousDayHigh ??
        null,
      distanceFromBreakoutPct:
        breakoutConfirmation.distanceFromBreakoutPct ??
        previousDayBreakout.breakoutPct ??
        null,
      supportPrice:
        consolidation.consolidationLow ??
        previousDayBreakout.previousDayLow ??
        null,
      resistancePrice:
        consolidation.consolidationHigh ??
        previousDayBreakout.previousDayHigh ??
        null,
      entryPrice: resolvedEntryPrice,
      stopLossPrice: resolvedStopLossPrice,
      takeProfitPrice: resolvedTakeProfitPrice,
      riskRewardRatio: resolvedRiskRewardRatio,
      previousDayBreakout,
      bullishImpulse,
      consolidation,
      breakoutConfirmation,
      chartMarkings,
      patternAnalysis,
      aiExplanation,
      activePaperTradeId: latestOpenPos?.tradeId ?? null,
      closedPaperTradeId: latestClosedPos?.tradeId ?? null,
      autoTradeVisibilityStatus,
      paperTradeStatusLabel,
      canonicalExitReason,
      unrealizedPnlInr: latestOpenPos?.unrealizedPnlInr ?? null,
      unrealizedPnlPct: latestOpenPos?.unrealizedPnlPct ?? null,
      realizedPnlInr: latestClosedPos?.realizedPnlInr ?? null,
      realizedPnlPct: latestClosedPos?.realizedPnlPct ?? null,
    };

    return {
      recordWithoutLifecycle,
      lifecycleEvalInput,
      paperTradeTriggered,
      activePaperTradeId,
      paperRejectionReason,
    };
  }

  private finalizeStockEvaluationContext(
    prep: ReturnType<AIStockPatternAndPaperTradeEngine["prepareStockEvaluationContext"]>,
    execResult: ReturnType<AutomatedBreakoutPaperTradingEngine["processBreakoutSignalAutomatically"]> | null
  ): {
    record: Phase20EvaluatedStockPatternRecord;
    paperTradeTriggered: boolean;
    paperTradeId: string | null;
    paperRejectionReason: string | null;
  } {
    const base = this.finalizeStockEvaluationContextBase(prep, execResult);
    const retestLifecycle = base.lifecycleEvalInput
      ? this.lifecycleManager.evaluate(base.lifecycleEvalInput)
      : null;
    const record: Phase20EvaluatedStockPatternRecord = {
      ...base.recordWithoutLifecycle,
      retestLifecycle,
    };
    this.evaluatedBySymbol.set(prep.symbol, record);
    if (!this.isPreloadingBulk) {
      this.invalidateSnapshotCache();
    }
    return {
      record,
      paperTradeTriggered: base.paperTradeTriggered,
      paperTradeId: base.activePaperTradeId,
      paperRejectionReason: base.paperRejectionReason,
    };
  }

  private async finalizeStockEvaluationContextAsync(
    prep: ReturnType<AIStockPatternAndPaperTradeEngine["prepareStockEvaluationContext"]>,
    execResult: ReturnType<AutomatedBreakoutPaperTradingEngine["processBreakoutSignalAutomatically"]> | null
  ): Promise<{
    record: Phase20EvaluatedStockPatternRecord;
    paperTradeTriggered: boolean;
    paperTradeId: string | null;
    paperRejectionReason: string | null;
  }> {
    const base = this.finalizeStockEvaluationContextBase(prep, execResult);
    let retestLifecycle: BreakoutRetestLifecycleRecord | null = null;
    if (base.lifecycleEvalInput) {
      const requireDurable =
        prep.input.requireDurableLifecyclePersistence !== false;
      const persistRes = await this.lifecycleManager.evaluateAndPersistAsync(
        base.lifecycleEvalInput,
        { requireDurablePersistence: requireDurable }
      );
      if (persistRes.blockedByPersistence) {
        this.evaluatedBySymbol.delete(prep.symbol);
        this.invalidateSnapshotCache();
        throw new LifecyclePersistenceError(
          persistRes.error ??
            "Durable breakout/retest persistence failed; transition blocked."
        );
      }
      retestLifecycle = persistRes.record;
    }

    const record: Phase20EvaluatedStockPatternRecord = {
      ...base.recordWithoutLifecycle,
      retestLifecycle,
    };
    this.evaluatedBySymbol.set(prep.symbol, record);
    if (!this.isPreloadingBulk) {
      this.invalidateSnapshotCache();
    }
    return {
      record,
      paperTradeTriggered: base.paperTradeTriggered,
      paperTradeId: base.activePaperTradeId,
      paperRejectionReason: base.paperRejectionReason,
    };
  }

  private prepareTechnicalSetupCandidate(
    input: {
      signalId?: string;
      symbol: string;
      companyName?: string;
      exchange?: "NSE" | "BSE";
      sector?: string | null;
      setupType: Phase26230TechnicalSetupType;
      candles: Phase20OhlcvCandle[];
      entryPrice: number;
      breakoutTriggerPrice?: number;
      structuralSwingLow?: number | null;
      structuralSwingHigh?: number | null;
      retestSwingLow?: number | null;
      retestSwingHigh?: number | null;
      strategyTargetPrice?: number | null;
      dataFreshness?: "FRESH" | "STALE" | "DATA_INVALID";
      volumeRatio?: number | null;
      consolidationRangePct?: number | null;
      marketCapCr?: number | null;
      avgDailyTurnoverCr?: number | null;
    },
    nowIso?: string
  ):
    | { ok: true; candidate: Phase15BreakoutSignalCandidate; techSlTp: Phase26230TechnicalSlTpResult; referenceNowIso: string }
    | { ok: false; rejectionReason: string; techSlTp: Phase26230TechnicalSlTpResult | null } {
    const referenceNowIso = nowIso ?? new Date().toISOString();
    const symbol = input.symbol.trim().toUpperCase();
    const dataFreshness = input.dataFreshness ?? "FRESH";

    if (!this.autoPaperTradeEnabled) {
      return {
        ok: false,
        rejectionReason: "AUTO_PAPER_TRADE_OFF: Auto Paper Trade toggle is OFF.",
        techSlTp: null,
      };
    }
    if (this.entriesPaused) {
      return {
        ok: false,
        rejectionReason: "NEW_ENTRIES_PAUSED: Operator paused new paper entries.",
        techSlTp: null,
      };
    }
    if (dataFreshness !== "FRESH") {
      return {
        ok: false,
        rejectionReason: "DATA_INVALID_OR_STALE: Market data must be FRESH.",
        techSlTp: null,
      };
    }

    const rawCandles = input.candles ?? [];
    const latestCandle = rawCandles[rawCandles.length - 1];
    if (!latestCandle || latestCandle.isComplete !== true || !isValidOhlcvCandle(latestCandle)) {
      return {
        ok: false,
        rejectionReason: "INCOMPLETE_BREAKOUT_CANDLE: Trigger candle must be completed and valid.",
        techSlTp: null,
      };
    }

    const techSlTp = calculateTechnicalStopLossAndTarget({
      setupType: input.setupType,
      candles: rawCandles,
      entryPrice: input.entryPrice,
      structuralSwingLow: input.structuralSwingLow,
      structuralSwingHigh: input.structuralSwingHigh,
      retestSwingLow: input.retestSwingLow,
      retestSwingHigh: input.retestSwingHigh,
    });

    if (!techSlTp.valid || techSlTp.stopLossPrice === null) {
      return {
        ok: false,
        rejectionReason:
          techSlTp.rejectionReason ??
          "MISSING_STRUCTURAL_LEVEL: Valid technical SL could not be established.",
        techSlTp,
      };
    }

    const signalId =
      input.signalId ??
      `P26231-${input.setupType}-${symbol}-${latestCandle.timestampIso || referenceNowIso}`;

    const candidate: Phase15BreakoutSignalCandidate = {
      signalId,
      symbol,
      companyName: input.companyName ?? symbol,
      exchange: input.exchange ?? "NSE",
      sector: input.sector ?? "NSE_EQ",
      strategyName: `AI Stock ${input.setupType}`,
      side: techSlTp.side,
      breakoutTriggerPrice: input.breakoutTriggerPrice ?? input.entryPrice,
      currentMarketPrice: input.entryPrice,
      executionPrice: input.entryPrice,
      entryPriceSource: "COMPLETED_BREAKOUT_CANDLE_CLOSE",
      confirmationTimestampIso: latestCandle.timestampIso || referenceNowIso,
      candleCompleted: true,
      volumeConfirmed: true,
      volumeRatio: input.volumeRatio ?? 1.8,
      consolidationTier: "TIGHT",
      consolidationRangePct: input.consolidationRangePct ?? 3.0,
      consolidationLow: input.structuralSwingLow ?? input.retestSwingLow ?? null,
      consolidationHigh: input.structuralSwingHigh ?? input.retestSwingHigh ?? null,
      supportZoneLow: input.retestSwingLow ?? input.structuralSwingLow ?? null,
      structuralStopLoss: techSlTp.stopLossPrice,
      strategyTargetPrice:
        input.strategyTargetPrice !== undefined
          ? input.strategyTargetPrice
          : techSlTp.targetPrice,
      dataFreshness: "FRESH",
      dataAgeSeconds: 10,
      marketCapCr: input.marketCapCr ?? 500_000,
      avgDailyTurnoverCr: input.avgDailyTurnoverCr ?? 1000,
    };

    return { ok: true, candidate, techSlTp, referenceNowIso };
  }

  /**
   * Routes any of the 4 technical setups (BULLISH_BREAKOUT, BEARISH_BREAKOUT,
   * BULLISH_RETEST, BEARISH_RETEST) through synchronous automated paper entry execution.
   */
  public evaluateTechnicalSetupForPaperTrade(
    input: Parameters<AIStockPatternAndPaperTradeEngine["prepareTechnicalSetupCandidate"]>[0],
    nowIso?: string
  ) {
    const prep = this.prepareTechnicalSetupCandidate(input, nowIso);
    if (!prep.ok) {
      return {
        executed: false,
        rejectionReason: prep.rejectionReason,
        techSlTp: prep.techSlTp,
        openPosition: null,
      };
    }
    const execRes = this.autoPaperEngine.processBreakoutSignalAutomatically(
      prep.candidate,
      prep.referenceNowIso
    );
    return {
      executed: execRes.executed,
      rejectionReason: execRes.rejectionReason,
      techSlTp: prep.techSlTp,
      openPosition: execRes.openPosition,
    };
  }

  /**
   * Routes any of the 4 technical setups (BULLISH_BREAKOUT, BEARISH_BREAKOUT,
   * BULLISH_RETEST, BEARISH_RETEST) through asynchronous atomic paper entry execution.
   */
  public async evaluateTechnicalSetupForPaperTradeAsync(
    input: Parameters<AIStockPatternAndPaperTradeEngine["prepareTechnicalSetupCandidate"]>[0],
    nowIso?: string
  ) {
    const prep = this.prepareTechnicalSetupCandidate(input, nowIso);
    if (!prep.ok) {
      return {
        executed: false,
        rejectionReason: prep.rejectionReason,
        techSlTp: prep.techSlTp,
        openPosition: null,
      };
    }
    const execRes = await this.autoPaperEngine.processBreakoutSignalAutomaticallyAsync(
      prep.candidate,
      prep.referenceNowIso
    );
    return {
      executed: execRes.executed,
      rejectionReason: execRes.rejectionReason,
      techSlTp: prep.techSlTp,
      openPosition: execRes.openPosition,
    };
  }

  public resolvePhase262MonitoringStatus(params: {
    record: Phase20EvaluatedStockPatternRecord;
    paperRejectionReason?: string | null;
  }):
    | "DATA_STALE"
    | "DATA_FRESH"
    | "BREAKOUT_CONFIRMED"
    | "AUTO_PAPER_TRADE_OFF"
    | "RISK_REJECTED"
    | "OVEREXTENDED_ENTRY"
    | "PAPER_TRADE_CREATED" {
    const r = params.record;
    if (r.dataFreshness !== "FRESH") return "DATA_STALE";
    if (r.activePaperTradeId) return "PAPER_TRADE_CREATED";
    const rej = (params.paperRejectionReason ?? "").toUpperCase();
    if (rej.includes("OVEREXTENDED")) return "OVEREXTENDED_ENTRY";
    if (rej.includes("AUTO_PAPER_TRADE_OFF")) return "AUTO_PAPER_TRADE_OFF";
    if (rej.length > 0 && r.breakoutConfirmation.qualified) return "RISK_REJECTED";
    if (r.breakoutConfirmation.qualified) return "BREAKOUT_CONFIRMED";
    return "DATA_FRESH";
  }

  /**
   * Additional Requirement — 5-Minute Strong Breakout Confirmation
   * Confirms an existing scanner breakout level on a completed 5m candle before paper entry.
   */
  public evaluateFiveMinuteBreakoutAndTriggerPaperTrade(params: {
    symbol: string;
    companyName?: string;
    exchange?: "NSE" | "BSE";
    sector?: string | null;
    breakoutLevel: number;
    consolidationLow: number;
    consolidationHigh: number;
    stopLossPrice: number;
    targetPrice: number;
    candles5m: FiveMinuteOhlcvCandle[];
    dataFreshness: "FRESH" | "STALE" | "DATA_INVALID";
    validatedExecutionPrice?: number | null;
    maxOverextensionPct?: number;
    referenceNowIso?: string;
  }): {
    evaluation: FiveMinuteBreakoutEvaluationResult;
    monitoringStatus: FiveMinuteBreakoutMonitoringStatus;
    paperTradeTriggered: boolean;
    paperTradeId: string | null;
    paperRejectionReason: string | null;
    signalId: string | null;
  } {
    this.assertSafetyInvariants();
    const symbol = (params.symbol || "").trim().toUpperCase();
    const nowIso = params.referenceNowIso ?? new Date().toISOString();
    const existingOpen = this.paperOpsEngine
      .getOpenPositions()
      .some((p) => p.symbol.toUpperCase() === symbol);

    const effectiveAutoPaperEnabled =
      this.autoPaperTradeEnabled &&
      this.autoPaperEngine.getSnapshot().autoPaperTradingEnabled;
    const riskSnap = this.riskEngine.getSnapshot();

    const preCheck = evaluateFiveMinuteStrongBreakout({
      symbol,
      breakoutLevel: params.breakoutLevel,
      candles5m: params.candles5m,
      dataFreshness: params.dataFreshness,
      executionPrice: params.validatedExecutionPrice,
      stopLossPrice: params.stopLossPrice,
      maxOverextensionPct: params.maxOverextensionPct,
      autoPaperTradeEnabled: riskSnap.killSwitch.isActive
        ? true
        : effectiveAutoPaperEnabled,
      duplicateBreakout: existingOpen,
      riskRejectedReason: riskSnap.killSwitch.isActive
        ? "KILL_SWITCH_ACTIVE: Kill Switch active."
        : this.entriesPaused
        ? "NEW_ENTRIES_PAUSED: Operator paused new paper entries."
        : null,
    });

    if (
      !preCheck.confirmed5m ||
      preCheck.monitoringStatus !== "BREAKOUT_CONFIRMED_5M" ||
      !preCheck.confirmationCandle
    ) {
      return {
        evaluation: preCheck,
        monitoringStatus: preCheck.monitoringStatus,
        paperTradeTriggered: false,
        paperTradeId: null,
        paperRejectionReason: preCheck.rejectionReason,
        signalId: null,
      };
    }

    const confTs = preCheck.confirmationCandle.timestampIso;
    const signalId = `SIG-5M-${symbol}-${confTs.replace(/[^0-9A-Za-z]/g, "").slice(0, 14)}`;
    if (this.processedBreakoutSignals.has(signalId)) {
      const dupEval = evaluateFiveMinuteStrongBreakout({
        symbol,
        breakoutLevel: params.breakoutLevel,
        candles5m: params.candles5m,
        dataFreshness: params.dataFreshness,
        executionPrice: params.validatedExecutionPrice,
        duplicateBreakout: true,
      });
      return {
        evaluation: dupEval,
        monitoringStatus: dupEval.monitoringStatus,
        paperTradeTriggered: false,
        paperTradeId: null,
        paperRejectionReason: dupEval.rejectionReason,
        signalId,
      };
    }

    const execPrice = preCheck.executionPrice ?? preCheck.confirmationCandle.close;
    const execResult = this.autoPaperEngine.processBreakoutSignalAutomatically(
      {
        signalId,
        symbol,
        companyName: params.companyName ?? symbol,
        exchange: params.exchange ?? "NSE",
        sector: params.sector ?? "NSE_EQ",
        strategyName: "Strategy 03 5M Strong Breakout",
        side: "LONG",
        breakoutTriggerPrice: params.breakoutLevel,
        currentMarketPrice: execPrice,
        executionPrice: execPrice,
        entryPriceSource: "COMPLETED_5M_STRONG_BREAKOUT_CLOSE",
        confirmationTimestampIso: confTs,
        candleCompleted: true,
        volumeConfirmed: true,
        volumeRatio: preCheck.volumeRatio ?? 1.5,
        consolidationTier: "TIGHT",
        consolidationRangePct:
          params.consolidationLow > 0
            ? round2(
                ((params.consolidationHigh - params.consolidationLow) /
                  params.consolidationLow) *
                  100
              )
            : 3.0,
        consolidationLow: params.consolidationLow,
        consolidationHigh: params.consolidationHigh,
        supportZoneLow: params.stopLossPrice,
        structuralStopLoss: params.stopLossPrice,
        strategyTargetPrice: params.targetPrice,
        dataFreshness: "FRESH",
        dataAgeSeconds: 5,
      },
      nowIso
    );

    if (execResult.executed && execResult.openPosition) {
      this.processedBreakoutSignals.add(signalId);
      return {
        evaluation: {
          ...preCheck,
          monitoringStatus: "PAPER_TRADE_CREATED",
        },
        monitoringStatus: "PAPER_TRADE_CREATED",
        paperTradeTriggered: true,
        paperTradeId: execResult.openPosition.tradeId,
        paperRejectionReason: null,
        signalId,
      };
    }

    const rejReason = execResult.rejectionReason ?? "RISK_REJECTED";
    return {
      evaluation: {
        ...preCheck,
        monitoringStatus: "RISK_REJECTED",
        rejectionReason: rejReason,
      },
      monitoringStatus: "RISK_REJECTED",
      paperTradeTriggered: false,
      paperTradeId: null,
      paperRejectionReason: rejReason,
      signalId,
    };
  }

  public async evaluateLiveFiveMinuteBreakoutAsync(params: {
    symbol: string;
    companyName?: string;
    exchange?: "NSE" | "BSE";
    sector?: string | null;
    breakoutLevel: number;
    consolidationLow: number;
    consolidationHigh: number;
    stopLossPrice: number;
    targetPrice: number;
    maxOverextensionPct?: number;
    referenceNowIso?: string;
    fetch5mCandlesImpl?: typeof fetchYahoo5mCandlesForSymbol;
  }) {
    const fetcher = params.fetch5mCandlesImpl ?? fetchYahoo5mCandlesForSymbol;
    try {
      const live5m = await fetcher(params.symbol);
      return this.evaluateFiveMinuteBreakoutAndTriggerPaperTrade({
        symbol: params.symbol,
        companyName: params.companyName,
        exchange: params.exchange,
        sector: params.sector,
        breakoutLevel: params.breakoutLevel,
        consolidationLow: params.consolidationLow,
        consolidationHigh: params.consolidationHigh,
        stopLossPrice: params.stopLossPrice,
        targetPrice: params.targetPrice,
        candles5m: live5m.candles5m,
        dataFreshness: live5m.dataFreshness,
        validatedExecutionPrice: live5m.currentPrice,
        maxOverextensionPct: params.maxOverextensionPct,
        referenceNowIso: params.referenceNowIso,
      });
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : "5m market data provider unavailable";
      return this.evaluateFiveMinuteBreakoutAndTriggerPaperTrade({
        symbol: params.symbol,
        companyName: params.companyName,
        exchange: params.exchange,
        sector: params.sector,
        breakoutLevel: params.breakoutLevel,
        consolidationLow: params.consolidationLow,
        consolidationHigh: params.consolidationHigh,
        stopLossPrice: params.stopLossPrice,
        targetPrice: params.targetPrice,
        candles5m: [],
        dataFreshness: "DATA_INVALID",
        validatedExecutionPrice: null,
        maxOverextensionPct: params.maxOverextensionPct,
        referenceNowIso: params.referenceNowIso,
      });
    }
  }

  /**
   * PHASE 21 SECTION 6 & 7 — AUTOMATIC POSITION MONITORING & P&L UPDATE
   * Monitors price updates for open paper positions, enforces conservative SL-first handling
   * when both SL and TP are touched within the same candle, prevents multiple exits for one position,
   * and updates stock lifecycle state to `TP_HIT` or `SL_HIT`.
   */
  public monitorPositionPriceUpdate(params: {
    symbol: string;
    price: number;
    high?: number;
    low?: number;
    timestampIso?: string;
  }): {
    closedTradeIds: string[];
  } {
    this.assertSafetyInvariants();
    this.invalidateSnapshotCache();
    const nowIso = params.timestampIso ?? new Date().toISOString();
    const symbol = params.symbol.trim().toUpperCase();

    const updateRes = this.autoPaperEngine.monitorPositionMarketUpdate({
      symbol,
      price: params.price,
      candle: {
        timestampIso: nowIso,
        open: params.price,
        high: params.high ?? params.price,
        low: params.low ?? params.price,
        close: params.price,
        isComplete: true,
      },
      referenceNowIso: nowIso,
    });

    const closedTradeIds: string[] = [];
    for (const j of updateRes.newlyClosedJournals) {
      closedTradeIds.push(j.tradeId);
      const canonicalReason = mapToPhase21CanonicalExitReason(j.exitReason);
      const lifecycleState: Phase21ConsolidationLifecycleState =
        canonicalReason === "TAKE_PROFIT"
          ? "TP_HIT"
          : canonicalReason === "STOP_LOSS"
          ? "SL_HIT"
          : "BREAKOUT_CONFIRMED";

      const visRow = this.autoTradeRowsBySignalId.get(j.signalId);
      if (visRow) {
        const status: Phase20AutoTradeVisibilityStatus =
          canonicalReason === "TAKE_PROFIT"
            ? "TARGET HIT"
            : canonicalReason === "STOP_LOSS"
            ? "STOP LOSS HIT"
            : "EXITED";
        visRow.orderStatus = status;
        visRow.consolidationLifecycleState = lifecycleState;
        visRow.canonicalExitReason = canonicalReason;
        visRow.currentPrice = j.exitPrice;
        visRow.unrealizedPnlInr = 0;
        visRow.unrealizedPnlPct = 0;
        visRow.realizedPnlInr = j.realizedPnlInr;
        visRow.realizedPnlPct = j.realizedPnlPct;
        visRow.exitStatus = `${canonicalReason ?? j.exitReason} (${
          j.realizedPnlInr >= 0 ? "+" : ""
        }₹${j.realizedPnlInr.toFixed(2)})`;
      }

      // Synchronize evaluated stock record to TP_HIT / SL_HIT
      const evalRec = this.evaluatedBySymbol.get(j.symbol.toUpperCase());
      if (evalRec) {
        evalRec.activePaperTradeId = null;
        evalRec.closedPaperTradeId = j.tradeId;
        evalRec.currentPrice = j.exitPrice;
        evalRec.consolidationLifecycleState = lifecycleState;
        evalRec.canonicalExitReason = canonicalReason;
        evalRec.paperTradeStatusLabel =
          canonicalReason === "TAKE_PROFIT"
            ? "TP_HIT"
            : canonicalReason === "STOP_LOSS"
            ? "SL_HIT"
            : "EXITED";
        evalRec.autoTradeVisibilityStatus =
          canonicalReason === "TAKE_PROFIT"
            ? "TARGET HIT"
            : canonicalReason === "STOP_LOSS"
            ? "STOP LOSS HIT"
            : "EXITED";
        evalRec.unrealizedPnlInr = 0;
        evalRec.unrealizedPnlPct = 0;
        evalRec.realizedPnlInr = j.realizedPnlInr;
        evalRec.realizedPnlPct = j.realizedPnlPct;
        evalRec.patternBadges = evalRec.patternBadges.filter(
          (b) => b !== "PAPER TRADE ACTIVE"
        );
        if (
          canonicalReason === "TAKE_PROFIT" &&
          !evalRec.patternBadges.includes("TP HIT")
        ) {
          evalRec.patternBadges.push("TP HIT");
          evalRec.badgeColorTone = "GREEN";
        } else if (
          canonicalReason === "STOP_LOSS" &&
          !evalRec.patternBadges.includes("SL HIT")
        ) {
          evalRec.patternBadges.push("SL HIT");
          evalRec.badgeColorTone = "RED";
        }
      }
    }

    // Refresh open position MTM on visibility rows and stock records
    for (const openPos of updateRes.openPositions) {
      const visRow = this.autoTradeRowsBySignalId.get(openPos.signalId);
      if (visRow) {
        visRow.currentPrice = openPos.currentMarketPrice;
        visRow.unrealizedPnlInr = openPos.unrealizedPnlInr;
        visRow.unrealizedPnlPct = openPos.unrealizedPnlPct;
        visRow.orderStatus = "POSITION OPEN";
        visRow.consolidationLifecycleState = "PAPER_TRADE_OPEN";
      }
      const evalRec = this.evaluatedBySymbol.get(openPos.symbol.toUpperCase());
      if (evalRec) {
        evalRec.currentPrice = openPos.currentMarketPrice;
        evalRec.unrealizedPnlInr = openPos.unrealizedPnlInr;
        evalRec.unrealizedPnlPct = openPos.unrealizedPnlPct;
        evalRec.consolidationLifecycleState = "PAPER_TRADE_OPEN";
        evalRec.paperTradeStatusLabel = "OPEN";
      }
    }

    return { closedTradeIds };
  }

  public updateAutomationControls(
    params: {
      patternDetectionEnabled?: boolean;
      breakoutMonitoringEnabled?: boolean;
      autoPaperTradeEnabled?: boolean;
      entriesPaused?: boolean;
      triggerKillSwitch?: boolean;
      killSwitchReason?: string;
      liquidateOpenPositionsOnKillSwitch?: boolean;
    },
    nowIso = new Date().toISOString()
  ): Phase20AutomationControlState {
    this.assertSafetyInvariants();

    if (params.patternDetectionEnabled !== undefined) {
      this.patternDetectionEnabled = params.patternDetectionEnabled;
    }
    if (params.breakoutMonitoringEnabled !== undefined) {
      this.breakoutMonitoringEnabled = params.breakoutMonitoringEnabled;
    }
    if (params.autoPaperTradeEnabled !== undefined) {
      this.autoPaperTradeEnabled = params.autoPaperTradeEnabled;
      if (this.autoPaperTradeEnabled) {
        this.autoPaperEngine.startAutoPaperTrading(nowIso);
        // When Auto Paper Trading is turned ON, immediately scan/re-evaluate the full AI Stock universe
        // so valid confirmed breakouts are automatically entered into paper positions.
        this.loadPersistedAIUniverseStocks();
      } else {
        this.autoPaperEngine.stopAutoPaperTrading(nowIso);
      }
    }
    if (params.entriesPaused !== undefined) {
      this.entriesPaused = params.entriesPaused;
      if (this.entriesPaused) {
        this.autoPaperEngine.pauseNewEntries(
          "Operator paused new entries from AI Stock Phase 20/21 control panel",
          nowIso
        );
      } else {
        this.autoPaperEngine.resumeScanning(nowIso);
      }
    }
    if (params.triggerKillSwitch) {
      this.autoPaperTradeEnabled = false;
      this.entriesPaused = true;
      this.autoPaperEngine.triggerEmergencyKillSwitch({
        reason:
          params.killSwitchReason ??
          "Operator triggered Emergency Kill Switch from AI Stock Phase 20/21 control panel",
        liquidateOpenPositions: Boolean(
          params.liquidateOpenPositionsOnKillSwitch
        ),
        actor: "PHASE21_AI_STOCK_OPERATOR",
        nowIso,
      });
    }

    this.invalidateSnapshotCache();
    return this.getControlState(nowIso);
  }

  public getControlState(
    nowIso = new Date().toISOString()
  ): Phase20AutomationControlState {
    const riskSnap = this.riskEngine.getSnapshot();
    const autoSnap = this.autoPaperEngine.getSnapshot(nowIso);
    this.autoPaperTradeEnabled =
      this.autoPaperTradeEnabled && autoSnap.autoPaperTradingEnabled;
    return {
      patternDetectionEnabled: this.patternDetectionEnabled,
      breakoutMonitoringEnabled: this.breakoutMonitoringEnabled,
      autoPaperTradeEnabled: this.autoPaperTradeEnabled,
      entriesPaused: this.entriesPaused,
      killSwitchActive: riskSnap.killSwitch.isActive,
      killSwitchState: riskSnap.killSwitch.state,
      riskLockState: riskSnap.riskLockState,
      dashboardRiskStatus: riskSnap.dashboardRiskStatus,
      updatedAtIso: nowIso,
    };
  }

  /**
   * Returns total count and all evaluated stock records in memory (all 2,403 symbols when preloaded).
   */
  public getAllEvaluatedStocks(): Phase20EvaluatedStockPatternRecord[] {
    this.ensureLazyPreloaded();
    return Array.from(this.evaluatedBySymbol.values());
  }

  /**
   * Builds the complete Phase 20/21 snapshot for the API route and UI dashboard.
   */
  public getSnapshot(
    nowIso = new Date().toISOString(),
    options?: {
      includeAllUniverseStocks?: boolean;
      limit?: number;
      userId?: string | null;
    }
  ): Phase20PatternScannerSnapshot {
    this.assertSafetyInvariants();
    this.ensureLazyPreloaded();

    const nowMs = Date.now();
    if (
      this.cachedFullSnapshot &&
      nowMs - this.cachedFullSnapshotBuiltAtMs < this.snapshotCacheTtlMs
    ) {
      const fullStocks = this.cachedFullSnapshot.evaluatedStocks;
      const returnedStocks =
        options?.includeAllUniverseStocks !== false
          ? options?.limit
            ? fullStocks.slice(0, options.limit)
            : fullStocks
          : fullStocks.slice(0, options?.limit ?? 250);
      const cachedLifecycleViews = this.lifecycleManager.getCategoryViews(
        options?.userId
      );
      return {
        ...this.cachedFullSnapshot,
        generatedAtIso: nowIso,
        controls: this.getControlState(nowIso),
        evaluatedStocks: returnedStocks,
        breakoutCategoryRecords: cachedLifecycleViews.breakoutCategory,
        retestCategoryRecords: cachedLifecycleViews.retestCategory,
        retestHistoryRecords: cachedLifecycleViews.retestHistory,
      };
    }

    const p13OpenPositions = this.paperOpsEngine.getOpenPositions();
    const p13ClosedPositions = this.paperOpsEngine.getClosedPositions();
    const p15Snap = this.autoPaperEngine.getSnapshot();

    const openBySym = new Map(
      p13OpenPositions.map((p) => [p.symbol.toUpperCase(), p])
    );
    const closedBySym = new Map(
      p13ClosedPositions.map((p) => [p.symbol.toUpperCase(), p])
    );

    const lifecycleDistributionCounts: Record<
      Phase21ConsolidationLifecycleState,
      number
    > = {
      NO_PATTERN: 0,
      IMPULSE_DETECTED: 0,
      CONSOLIDATION_FORMING: 0,
      CONSOLIDATION_VALID: 0,
      BREAKOUT_READY: 0,
      BREAKOUT_CONFIRMED: 0,
      PAPER_TRADE_OPEN: 0,
      TP_HIT: 0,
      SL_HIT: 0,
      INVALIDATED: 0,
    };

    const allUniverseRecords = Array.from(this.evaluatedBySymbol.values()).map(
      (rec) => {
        const openPos = openBySym.get(rec.symbol);
        const closedPos = closedBySym.get(rec.symbol);

        let updatedRec = rec;
        if (openPos) {
          const badges = rec.patternBadges.includes("PAPER TRADE ACTIVE")
            ? rec.patternBadges
            : [...rec.patternBadges, "PAPER TRADE ACTIVE" as const];
          updatedRec = {
            ...rec,
            activePaperTradeId: openPos.tradeId,
            consolidationLifecycleState: "PAPER_TRADE_OPEN",
            autoTradeVisibilityStatus: "POSITION OPEN",
            paperTradeStatusLabel: "OPEN",
            entryPrice: openPos.entryPrice,
            stopLossPrice: openPos.stopLossPrice,
            takeProfitPrice: openPos.targetPrice,
            unrealizedPnlInr: openPos.unrealizedPnlInr,
            unrealizedPnlPct: openPos.unrealizedPnlPct,
            patternBadges: badges,
          };
        } else if (closedPos) {
          const canonicalExit = mapToPhase21CanonicalExitReason(
            closedPos.exitReason
          );
          const lcState: Phase21ConsolidationLifecycleState =
            canonicalExit === "TAKE_PROFIT"
              ? "TP_HIT"
              : canonicalExit === "STOP_LOSS"
              ? "SL_HIT"
              : rec.consolidationLifecycleState;
          updatedRec = {
            ...rec,
            activePaperTradeId: null,
            closedPaperTradeId: closedPos.tradeId,
            consolidationLifecycleState: lcState,
            canonicalExitReason: canonicalExit,
            paperTradeStatusLabel:
              canonicalExit === "TAKE_PROFIT"
                ? "TP_HIT"
                : canonicalExit === "STOP_LOSS"
                ? "SL_HIT"
                : "EXITED",
            autoTradeVisibilityStatus:
              canonicalExit === "TAKE_PROFIT"
                ? "TARGET HIT"
                : canonicalExit === "STOP_LOSS"
                ? "STOP LOSS HIT"
                : "EXITED",
            realizedPnlInr: closedPos.realizedPnlInr,
            realizedPnlPct: closedPos.realizedPnlPct,
            unrealizedPnlInr: 0,
            unrealizedPnlPct: 0,
          };
        }

        lifecycleDistributionCounts[updatedRec.consolidationLifecycleState] =
          (lifecycleDistributionCounts[
            updatedRec.consolidationLifecycleState
          ] ?? 0) + 1;

        return updatedRec;
      }
    );

    const tpHitClosedTradesCount = p13ClosedPositions.filter(
      (p) => mapToPhase21CanonicalExitReason(p.exitReason) === "TAKE_PROFIT"
    ).length;
    const slHitClosedTradesCount = p13ClosedPositions.filter(
      (p) => mapToPhase21CanonicalExitReason(p.exitReason) === "STOP_LOSS"
    ).length;

    const overviewCounts: Phase20TopOverviewCounts = {
      totalUniverseStocksScannedCount: allUniverseRecords.length,
      aiSelectedStocksCount: allUniverseRecords.length,
      previousDayBreakoutsCount: allUniverseRecords.filter(
        (s) =>
          s.previousDayBreakout.state === "CONFIRMED" ||
          s.previousDayBreakout.state === "BREAKOUT"
      ).length,
      strongBullishImpulsesCount: allUniverseRecords.filter(
        (s) =>
          s.bullishImpulse.detected &&
          (s.bullishImpulse.state === "BULLISH_IMPULSE" ||
            s.bullishImpulse.state === "STRONG_BULLISH_IMPULSE")
      ).length,
      stocksInConsolidationCount: allUniverseRecords.filter(
        (s) =>
          s.consolidation.detected &&
          (s.consolidation.state === "FORMING" ||
            s.consolidation.state === "VALID" ||
            s.consolidation.state === "TIGHT" ||
            s.consolidation.state === "BREAKOUT_READY")
      ).length,
      breakoutReadyCount: allUniverseRecords.filter(
        (s) =>
          s.consolidation.state === "BREAKOUT_READY" ||
          s.breakoutConfirmation.lifecycleState === "BREAKOUT_READY" ||
          s.consolidationLifecycleState === "BREAKOUT_READY"
      ).length,
      confirmedBreakoutsCount: allUniverseRecords.filter(
        (s) =>
          s.breakoutConfirmation.lifecycleState === "CONFIRMED" ||
          s.breakoutConfirmation.lifecycleState === "PAPER_ORDER_CREATED" ||
          s.consolidationLifecycleState === "BREAKOUT_CONFIRMED" ||
          s.consolidationLifecycleState === "PAPER_TRADE_OPEN"
      ).length,
      activePaperTradesCount: p13OpenPositions.length,
      tpHitClosedTradesCount,
      slHitClosedTradesCount,
      invalidatedSetupsCount: lifecycleDistributionCounts.INVALIDATED,
    };

    const breakoutWatchlist: Phase20BreakoutWatchlistRow[] = allUniverseRecords
      .filter(
        (s) =>
          s.bullishImpulse.detected &&
          s.consolidation.detected &&
          s.consolidation.state !== "INVALID" &&
          s.currentPrice !== null &&
          s.consolidation.rangePct !== null &&
          s.consolidation.consolidationHigh !== null &&
          s.consolidation.consolidationLow !== null
      )
      .map((s) => ({
        symbol: s.symbol,
        companyName: s.companyName,
        currentPrice: s.currentPrice!,
        impulseMovePct: s.bullishImpulse.impulseMovePct,
        impulseCandleCount:
          s.bullishImpulse.consecutiveBullishCandles === 3 ? 3 : 2,
        consolidationHigh: s.consolidation.consolidationHigh!,
        consolidationLow: s.consolidation.consolidationLow!,
        consolidationDurationCandles: s.consolidation.candleCount,
        consolidationRangePct: s.consolidation.rangePct!,
        consolidationStrengthScore: s.consolidation.consolidationStrengthScore,
        volumeContractionRatio: s.consolidation.volumeContractionRatio,
        atrContractionRatio: s.consolidation.atrContractionRatio,
        volume: s.volume ?? 0,
        relativeVolume: s.relativeVolume,
        breakoutLevel: s.consolidation.consolidationHigh!,
        supportLevel: s.consolidation.consolidationLow!,
        entryPrice: s.entryPrice,
        stopLossPrice: s.stopLossPrice,
        takeProfitPrice: s.takeProfitPrice,
        riskRewardRatio: s.riskRewardRatio,
        distanceFromBreakoutPct:
          s.distanceFromBreakoutPct ??
          round2(
            ((s.currentPrice! - s.consolidation.consolidationHigh!) /
              s.consolidation.consolidationHigh!) *
              100
          ),
        patternStatus: s.primaryPatternStatus,
        consolidationLifecycleState: s.consolidationLifecycleState,
        consolidationState: s.consolidation.state,
        paperTradeStatusLabel: s.paperTradeStatusLabel,
        unrealizedPnlInr: s.unrealizedPnlInr,
        realizedPnlInr: s.realizedPnlInr,
        dataStatus: s.dataFreshness,
        dataTimestampIso: s.dataTimestampIso,
        aiStockScore: s.aiStockScore,
        aiConvictionScore: s.aiConvictionScore,
      }));

    const visibilityRows: Phase20AutoTradeVisibilityRow[] = Array.from(
      this.autoTradeRowsBySignalId.values()
    );
    const seenVisSymbols = new Set(visibilityRows.map((v) => v.symbol));

    for (const w of breakoutWatchlist) {
      if (seenVisSymbols.has(w.symbol)) continue;
      seenVisSymbols.add(w.symbol);
      const fullRec = this.evaluatedBySymbol.get(w.symbol);
      if (!fullRec) continue;

      const status: Phase20AutoTradeVisibilityStatus =
        fullRec.autoTradeVisibilityStatus;

      visibilityRows.push({
        recordId: `P20-WATCH-VIS-${w.symbol}`,
        signalId: `P20-WATCH-${w.symbol}`,
        tradeId: fullRec.activePaperTradeId ?? fullRec.closedPaperTradeId,
        symbol: w.symbol,
        companyName: w.companyName,
        pattern: fullRec.primaryPatternDetected,
        consolidationLifecycleState: fullRec.consolidationLifecycleState,
        breakoutLevel: w.breakoutLevel,
        entryPrice: fullRec.entryPrice,
        stopLossPrice: fullRec.stopLossPrice,
        targetPrice: fullRec.takeProfitPrice,
        riskRewardRatio: fullRec.riskRewardRatio,
        quantity: 0,
        riskInr: null,
        orderStatus: status,
        canonicalExitReason: fullRec.canonicalExitReason,
        rejectionReason: fullRec.breakoutConfirmation.rejectionReason,
        entryTimestampIso: fullRec.dataTimestampIso,
        currentPrice: w.currentPrice,
        unrealizedPnlInr: fullRec.unrealizedPnlInr,
        unrealizedPnlPct: fullRec.unrealizedPnlPct,
        realizedPnlInr: fullRec.realizedPnlInr,
        realizedPnlPct: fullRec.realizedPnlPct,
        exitStatus: fullRec.canonicalExitReason,
      });
    }

    const paperPnlSummary: Phase21PaperPnlSummary = {
      totalClosedTradesCount: p15Snap.performance.totalClosedTradesCount,
      openPositionsCount: p15Snap.performance.openPositionsCount,
      winningTradesCount: p15Snap.performance.winningTradesCount,
      losingTradesCount: p15Snap.performance.losingTradesCount,
      breakevenTradesCount: p15Snap.performance.breakevenTradesCount,
      winRatePct: p15Snap.performance.winRatePct,
      totalRealizedPnlInr: p15Snap.performance.realizedPnlInr,
      totalUnrealizedPnlInr: p15Snap.performance.unrealizedPnlInr,
      dailyRealizedPnlInr: p15Snap.performance.dailyRealizedPnlInr,
      profitFactor: p15Snap.performance.profitFactor,
      currentEquityInr: p15Snap.performance.currentEquityInr,
      accountBalanceInr: p15Snap.performance.accountBalanceInr,
    };

    // Sort active patterns first so UI cards immediately display actionable setups while keeping all 2,403 symbols accessible
    const sortedForUi = allUniverseRecords.slice().sort((a, b) => {
      const rank = (s: Phase21ConsolidationLifecycleState): number => {
        switch (s) {
          case "PAPER_TRADE_OPEN":
            return 10;
          case "TP_HIT":
          case "SL_HIT":
            return 9;
          case "BREAKOUT_CONFIRMED":
            return 8;
          case "BREAKOUT_READY":
            return 7;
          case "CONSOLIDATION_VALID":
            return 6;
          case "CONSOLIDATION_FORMING":
            return 5;
          case "IMPULSE_DETECTED":
            return 4;
          case "INVALIDATED":
            return 2;
          case "NO_PATTERN":
            return 1;
        }
      };
      const rDiff =
        rank(b.consolidationLifecycleState) -
        rank(a.consolidationLifecycleState);
      if (rDiff !== 0) return rDiff;
      return (b.aiStockScore ?? -1) - (a.aiStockScore ?? -1);
    });

    const lifecycleViews = this.lifecycleManager.getCategoryViews(
      options?.userId
    );

    const fullSnapshot: Phase20PatternScannerSnapshot = {
      version: "PHASE20_AI_STOCK_PATTERN_SCANNER_V1",
      phase21Version: "PHASE21_FULL_UNIVERSE_CONSOLIDATION_PAPER_LIFECYCLE_V1",
      generatedAtIso: nowIso,
      controls: this.getControlState(nowIso),
      overviewCounts,
      lifecycleDistributionCounts,
      paperPnlSummary,
      universeTelemetry: this.buildCurrentUniverseTelemetry(),
      evaluatedStocks: sortedForUi,
      totalEvaluatedUniverseCount: allUniverseRecords.length,
      breakoutCategoryRecords: lifecycleViews.breakoutCategory,
      retestCategoryRecords: lifecycleViews.retestCategory,
      retestHistoryRecords: lifecycleViews.retestHistory,
      breakoutWatchlist,
      autoTradeVisibilityRows: visibilityRows,
      decisionAuditLog: [...this.decisionAuditLog],
      safetyInvariants: {
        liveTrading: PHASE20_LIVE_TRADING,
        brokerExecution: PHASE20_BROKER_EXECUTION,
        realBrokerOrders: PHASE20_REAL_BROKER_ORDERS,
        paperTradingOnly: PHASE20_PAPER_TRADING_ONLY,
        failClosedOnRiskFailure: PHASE20_FAIL_CLOSED_ON_RISK_FAILURE,
      },
    };

    this.cachedFullSnapshot = fullSnapshot;
    this.cachedFullSnapshotBuiltAtMs = Date.now();

    const returnedStocks =
      options?.includeAllUniverseStocks !== false
        ? options?.limit
          ? sortedForUi.slice(0, options.limit)
          : sortedForUi
        : sortedForUi.slice(0, options?.limit ?? 250);

    return {
      ...fullSnapshot,
      evaluatedStocks: returnedStocks,
    };
  }
}

export const aiStockPatternAndPaperTradeEngine =
  new AIStockPatternAndPaperTradeEngine();
