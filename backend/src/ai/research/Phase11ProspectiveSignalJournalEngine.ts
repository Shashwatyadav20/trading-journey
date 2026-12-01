/**
 * Phase 11 — Prospective 4H Signal Tracking, Immutable Signal Journal & Paper-Readiness Evidence Engine
 *
 * Implements:
 * - Part 1 & 3: Immutable Signal Snapshot Journal (`Object.freeze` + disk + optional Supabase sync).
 *   Once created, a signal snapshot is NEVER modified or overwritten when future candles arrive.
 *   Any new strategy/parameter version creates a distinct signalId without touching older versions.
 * - Part 2: Independent tracking of all 8 Research Candidates (A..H).
 * - Part 4: Persistent Rejected Signal Tracking across all 12 standardized rejection reasons
 *   (never deletes rejected setups).
 * - Part 5: Future Outcome Tracking at completed 4H candle horizons (1, 2, 4, 8, 12, 20, 30 candles),
 *   MFE, MAE, highest/lowest price, 0.5R/1R/1.5R/2R/3R milestones, stop hit, target hit,
 *   breakout failure, structural invalidation, trailing stop, and time exit.
 * - Part 6: Independent hypothetical Exit Model Ledgers (MODEL_A..MODEL_H).
 * - Part 7: Point-in-time Market Regime at signal time (never modified retroactively; future regime
 *   shifts recorded as lifecycle events).
 * - Part 8: Data Reliability & OHLCV Validation (High >= Low, Open/Close within [Low, High],
 *   positive prices, valid volume, chronological timestamps, duplicate prevention, expected NSE
 *   session blocks AM_240M/PM_135M, Indian exchange calendar awareness, corporate action anomalies).
 * - Part 11, 12 & 13: Separate PROSPECTIVE_RESULTS, HISTORICAL_BACKTEST_RESULTS, and
 *   SIMULATED_EXIT_MODEL_RESULTS analytics, performance integrity guarantees, and Paper-Readiness Scorecard.
 */

import fs from "node:fs";
import path from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  PHASE11_EXECUTION_DISCLAIMER,
  type Phase11DataQualityEventRecord,
  type Phase11DataQualityStatus,
  type Phase11ExitModelId,
  type Phase11ExitModelLedgerSummary,
  type Phase11ExitModelOutcomeRecord,
  type Phase11ImmutableSignalSnapshot,
  type Phase11MarketRegime,
  type Phase11OutcomeStatus,
  type Phase11PaperReadinessScorecard,
  type Phase11PaperReadinessStatus,
  type Phase11PatternResearchAnalytics,
  type Phase11RejectionReasonCode,
  type Phase11ResearchCandidateId,
  type Phase11SignalLifecycleEvent,
  type Phase11SignalLifecycleStage,
  type Phase11SignalOutcomeRecord,
} from "../../../../lib/ai/aiPhase11ProspectiveJournalTypes";
import { evaluateNseMarketSession } from "../breakout/AIUniverseScannerEngine";
import {
  calculateRoundTripTradingCostPct,
  computeAtr4hAtIndex,
  DEFAULT_REALISTIC_TRADING_COST_CONFIG,
  evaluateSupportAndOrderBlockAtIndex,
  toIstIsoString,
} from "./FourHourImpulseConsolidationResearchEngine";
import { hasCorporateActionDiscontinuityInWindow } from "./Phase9EdgeDiscoveryEngine";
import type { FourHourCandle } from "../../indian/swing/research/strategy03/prebreakout/Strategy03FourHourCandleProvider";

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export const PHASE11_CANDIDATE_LABELS: Record<Phase11ResearchCandidateId, string> = {
  A_PHASE8_BASELINE_IMPULSE_CONSOLIDATION:
    "Candidate A — Phase 8 Baseline Impulse (2–3B) + Consolidation (4–5B)",
  B_PHASE9_V17_HIGHER_LOW_CONSOLIDATION:
    "Candidate B — Phase 9 V17 Higher-Low 5-Candle Consolidation",
  C_2BULL_4CANDLE_BASE: "Candidate C — 2 Bullish Candles + 4-Candle Base",
  D_2BULL_5CANDLE_BASE: "Candidate D — 2 Bullish Candles + 5-Candle Base",
  E_3BULL_4CANDLE_BASE: "Candidate E — 3 Bullish Candles + 4-Candle Base",
  F_3BULL_5CANDLE_BASE: "Candidate F — 3 Bullish Candles + 5-Candle Base",
  G_ATR_TRAILING_STOP_MODEL:
    "Candidate G — 1.0x ATR Ratcheting Trailing Stop Research Model",
  H_1_8_ATR_TRAILING_STOP_MODEL:
    "Candidate H — 1.8x ATR Ratcheting Trailing Stop Research Model",
};

export const PHASE11_EXIT_MODEL_LABELS: Record<Phase11ExitModelId, string> = {
  MODEL_A_FIXED_1R: "MODEL A — Fixed 1.0R Target",
  MODEL_B_FIXED_1_5R: "MODEL B — Fixed 1.5R Target",
  MODEL_C_FIXED_2R: "MODEL C — Fixed 2.0R Target",
  MODEL_D_FIXED_3R: "MODEL D — Fixed 3.0R Target",
  MODEL_E_1_8_ATR_TRAILING: "MODEL E — 1.8x 4H ATR Ratcheting Trailing Stop",
  MODEL_F_ATR_TRAILING: "MODEL F — 1.0x 4H ATR Ratcheting Trailing Stop",
  MODEL_G_STRUCTURAL_TRAILING: "MODEL G — 2-Bar Structural Low Trailing Stop",
  MODEL_H_BREAKOUT_FAILURE_EXIT:
    "MODEL H — Immediate Breakout Structure Failure Exit (< Base High)",
};

export interface Phase11CandleValidationResult {
  validCandles: FourHourCandle[];
  dataQualityStatus: Phase11DataQualityStatus;
  freshness: "FRESH" | "STALE" | "MISSING";
  missingCandleCount: number;
  duplicateCount: number;
  incompleteCount: number;
  invalidOhlcCount: number;
  corporateActionAnomalyDetected: boolean;
  rejectionReason: Phase11RejectionReasonCode | null;
  qualityEvents: Phase11DataQualityEventRecord[];
}

/**
 * Part 8 — Validates a 4H candle series for OHLC bounds, positive prices, valid volume,
 * chronological ordering, duplicate prevention, completed 4H session structure,
 * corporate action discontinuities, and Indian NSE exchange calendar freshness.
 */
export function validatePhase11FourHourCandles(params: {
  symbol: string;
  source: string;
  candles: FourHourCandle[];
  referenceNow?: Date;
  maxFreshAgeHours?: number;
  minRequiredHistoryBars?: number;
}): Phase11CandleValidationResult {
  const {
    symbol,
    source,
    candles,
    referenceNow = new Date(),
    maxFreshAgeHours = 36,
    minRequiredHistoryBars = 25,
  } = params;

  const nowIso = referenceNow.toISOString();
  const qualityEvents: Phase11DataQualityEventRecord[] = [];
  let duplicateCount = 0;
  let incompleteCount = 0;
  let invalidOhlcCount = 0;
  let outOfOrderCount = 0;
  let nonPositivePriceCount = 0;
  let invalidVolumeCount = 0;

  const seenTimestamps = new Set<string>();
  const validCompleted: FourHourCandle[] = [];
  let prevMs = -1;

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    if (!c || typeof c.timestamp !== "string") continue;

    const tsIst = toIstIsoString(c.timestamp);
    const ms = Date.parse(c.timestamp);

    if (!Number.isFinite(ms)) {
      invalidOhlcCount += 1;
      continue;
    }

    if (prevMs > 0 && ms < prevMs) {
      outOfOrderCount += 1;
      qualityEvents.push({
        qualityEventId: `DQ-${symbol}-OUTOFORDER-${i}`,
        symbol,
        source,
        candleTimestampIst: tsIst,
        fetchTimestampIso: nowIso,
        freshness: "UNKNOWN" as "MISSING",
        missingCandleCount: 0,
        duplicateCount: 0,
        dataQualityStatus: "OUT_OF_ORDER_TIMESTAMP",
        providerError: null,
        retryCount: 0,
        historicalCoverageBars: candles.length,
        detail: `Candle timestamp ${tsIst} is earlier than previous candle timestamp.`,
        createdAtIso: nowIso,
      });
      continue;
    }

    if (seenTimestamps.has(c.timestamp)) {
      duplicateCount += 1;
      qualityEvents.push({
        qualityEventId: `DQ-${symbol}-DUP-${c.timestamp}`,
        symbol,
        source,
        candleTimestampIst: tsIst,
        fetchTimestampIso: nowIso,
        freshness: "FRESH",
        missingCandleCount: 0,
        duplicateCount,
        dataQualityStatus: "DUPLICATE_CANDLE",
        providerError: null,
        retryCount: 0,
        historicalCoverageBars: candles.length,
        detail: `Duplicate 4H candle timestamp ${tsIst} prevented.`,
        createdAtIso: nowIso,
      });
      continue;
    }

    if (
      !Number.isFinite(c.open) ||
      !Number.isFinite(c.high) ||
      !Number.isFinite(c.low) ||
      !Number.isFinite(c.close) ||
      c.open <= 0 ||
      c.high <= 0 ||
      c.low <= 0 ||
      c.close <= 0
    ) {
      nonPositivePriceCount += 1;
      invalidOhlcCount += 1;
      qualityEvents.push({
        qualityEventId: `DQ-${symbol}-NONPOS-${i}`,
        symbol,
        source,
        candleTimestampIst: tsIst,
        fetchTimestampIso: nowIso,
        freshness: "MISSING",
        missingCandleCount: 0,
        duplicateCount: 0,
        dataQualityStatus: "NON_POSITIVE_PRICE",
        providerError: null,
        retryCount: 0,
        historicalCoverageBars: candles.length,
        detail: `Candle @ ${tsIst} has non-positive OHLC values.`,
        createdAtIso: nowIso,
      });
      continue;
    }

    // Validate High >= Low and Open/Close within [Low, High]
    if (
      c.high < c.low ||
      c.open > c.high * 1.0001 ||
      c.open < c.low * 0.9999 ||
      c.close > c.high * 1.0001 ||
      c.close < c.low * 0.9999
    ) {
      invalidOhlcCount += 1;
      qualityEvents.push({
        qualityEventId: `DQ-${symbol}-OHLCBOUNDS-${i}`,
        symbol,
        source,
        candleTimestampIst: tsIst,
        fetchTimestampIso: nowIso,
        freshness: "MISSING",
        missingCandleCount: 0,
        duplicateCount: 0,
        dataQualityStatus: "INVALID_OHLC_BOUNDS",
        providerError: null,
        retryCount: 0,
        historicalCoverageBars: candles.length,
        detail: `Candle @ ${tsIst} violates OHLC bounds (O=${c.open}, H=${c.high}, L=${c.low}, C=${c.close}).`,
        createdAtIso: nowIso,
      });
      continue;
    }

    if (!Number.isFinite(c.volume) || c.volume < 0) {
      invalidVolumeCount += 1;
      qualityEvents.push({
        qualityEventId: `DQ-${symbol}-VOL-${i}`,
        symbol,
        source,
        candleTimestampIst: tsIst,
        fetchTimestampIso: nowIso,
        freshness: "MISSING",
        missingCandleCount: 0,
        duplicateCount: 0,
        dataQualityStatus: "INVALID_VOLUME",
        providerError: null,
        retryCount: 0,
        historicalCoverageBars: candles.length,
        detail: `Candle @ ${tsIst} has invalid negative/NaN volume (${c.volume}).`,
        createdAtIso: nowIso,
      });
      continue;
    }

    if ((c.timeframe as string) !== "4H" || !c.isComplete) {
      incompleteCount += 1;
      qualityEvents.push({
        qualityEventId: `DQ-${symbol}-INCOMP-${i}`,
        symbol,
        source,
        candleTimestampIst: tsIst,
        fetchTimestampIso: nowIso,
        freshness: "FRESH",
        missingCandleCount: 0,
        duplicateCount: 0,
        dataQualityStatus: "INCOMPLETE_CANDLE",
        providerError: null,
        retryCount: 0,
        historicalCoverageBars: candles.length,
        detail: `Incomplete or non-4H candle @ ${tsIst} excluded from confirmed signal detection.`,
        createdAtIso: nowIso,
      });
      continue;
    }

    seenTimestamps.add(c.timestamp);
    prevMs = ms;
    validCompleted.push(c);
  }

  if (validCompleted.length < minRequiredHistoryBars) {
    const missingCount = Math.max(
      1,
      minRequiredHistoryBars - validCompleted.length
    );
    const status: Phase11DataQualityStatus =
      incompleteCount > 0 && validCompleted.length === 0
        ? "INCOMPLETE_CANDLE"
        : invalidOhlcCount > 0 && validCompleted.length === 0
        ? nonPositivePriceCount > 0
          ? "NON_POSITIVE_PRICE"
          : "INVALID_OHLC_BOUNDS"
        : invalidVolumeCount > 0 && validCompleted.length === 0
        ? "INVALID_VOLUME"
        : outOfOrderCount > 0 && validCompleted.length === 0
        ? "OUT_OF_ORDER_TIMESTAMP"
        : "MISSING_HISTORY";

    const rejectionReason: Phase11RejectionReasonCode =
      status === "INCOMPLETE_CANDLE"
        ? "INCOMPLETE_CANDLE"
        : status === "INVALID_VOLUME"
        ? "INSUFFICIENT_VOLUME"
        : "MISSING_HISTORY";

    if (qualityEvents.length === 0) {
      qualityEvents.push({
        qualityEventId: `DQ-${symbol}-MISSINGHIST`,
        symbol,
        source,
        candleTimestampIst:
          validCompleted.length > 0
            ? toIstIsoString(
                validCompleted[validCompleted.length - 1].timestamp
              )
            : null,
        fetchTimestampIso: nowIso,
        freshness: "MISSING",
        missingCandleCount: missingCount,
        duplicateCount,
        dataQualityStatus: status,
        providerError: null,
        retryCount: 0,
        historicalCoverageBars: validCompleted.length,
        detail: `Symbol ${symbol} has only ${validCompleted.length} valid completed 4H bars (< ${minRequiredHistoryBars} required).`,
        createdAtIso: nowIso,
      });
    }

    return {
      validCandles: validCompleted,
      dataQualityStatus: status,
      freshness: "MISSING",
      missingCandleCount: missingCount,
      duplicateCount,
      incompleteCount,
      invalidOhlcCount,
      corporateActionAnomalyDetected: false,
      rejectionReason,
      qualityEvents,
    };
  }

  // Indian NSE exchange calendar freshness evaluation
  const lastBar = validCompleted[validCompleted.length - 1];
  const lastTsIst = toIstIsoString(lastBar.timestamp);
  const rawAgeHours =
    (referenceNow.getTime() - Date.parse(lastBar.timestamp)) / 3_600_000;
  const sessionInfo = evaluateNseMarketSession(referenceNow);

  // Account for official NSE holidays and weekends rather than blindly treating weekend hours as stale
  const effectiveMaxFreshHours =
    sessionInfo.status === "HOLIDAY" || sessionInfo.status === "WEEKEND"
      ? maxFreshAgeHours + 48
      : maxFreshAgeHours;

  const isStale =
    !Number.isFinite(rawAgeHours) || rawAgeHours > effectiveMaxFreshHours;
  const freshness: "FRESH" | "STALE" = isStale ? "STALE" : "FRESH";

  const corporateActionAnomalyDetected =
    hasCorporateActionDiscontinuityInWindow(
      validCompleted,
      Math.max(1, validCompleted.length - 25),
      validCompleted.length - 1
    );

  if (corporateActionAnomalyDetected) {
    qualityEvents.push({
      qualityEventId: `DQ-${symbol}-CORPACTION-${lastBar.timestamp}`,
      symbol,
      source,
      candleTimestampIst: lastTsIst,
      fetchTimestampIso: nowIso,
      freshness,
      missingCandleCount: 0,
      duplicateCount,
      dataQualityStatus: "CORPORATE_ACTION_ANOMALY",
      providerError: null,
      retryCount: 0,
      historicalCoverageBars: validCompleted.length,
      detail: `Unadjusted corporate action split/bonus discontinuity (>25% single-bar jump) detected in recent 25 bars for ${symbol}.`,
      createdAtIso: nowIso,
    });
  }

  if (isStale) {
    qualityEvents.push({
      qualityEventId: `DQ-${symbol}-STALE-${lastBar.timestamp}`,
      symbol,
      source,
      candleTimestampIst: lastTsIst,
      fetchTimestampIso: nowIso,
      freshness: "STALE",
      missingCandleCount: 0,
      duplicateCount,
      dataQualityStatus: "STALE_DATA",
      providerError: null,
      retryCount: 0,
      historicalCoverageBars: validCompleted.length,
      detail: `Last completed 4H candle (${lastTsIst}) is ${Math.round(rawAgeHours)}h old (> ${effectiveMaxFreshHours}h NSE calendar threshold).`,
      createdAtIso: nowIso,
    });
  }

  const dataQualityStatus: Phase11DataQualityStatus =
    corporateActionAnomalyDetected
      ? "CORPORATE_ACTION_ANOMALY"
      : isStale
      ? "STALE_DATA"
      : duplicateCount > 0
      ? "DUPLICATE_CANDLE"
      : invalidOhlcCount > 0
      ? "INVALID_OHLC_BOUNDS"
      : "VALID";

  const rejectionReason: Phase11RejectionReasonCode | null = isStale
    ? "STALE_DATA"
    : corporateActionAnomalyDetected
    ? "INVALID_CONSOLIDATION"
    : null;

  return {
    validCandles: validCompleted,
    dataQualityStatus,
    freshness,
    missingCandleCount: 0,
    duplicateCount,
    incompleteCount,
    invalidOhlcCount,
    corporateActionAnomalyDetected,
    rejectionReason,
    qualityEvents,
  };
}

/**
 * Simulates all 8 hypothetical Exit Models (MODEL_A..MODEL_H) on a confirmed signal's
 * subsequent completed 4H candles without executing any real or paper orders.
 */
export function computeExitModelOutcomesForSignal(params: {
  snapshot: Phase11ImmutableSignalSnapshot;
  postSignalCompletedCandles: FourHourCandle[];
  roundTripCostPct?: number;
}): Phase11ExitModelOutcomeRecord[] {
  const {
    snapshot,
    postSignalCompletedCandles,
    roundTripCostPct = calculateRoundTripTradingCostPct(
      DEFAULT_REALISTIC_TRADING_COST_CONFIG
    ),
  } = params;

  const entryPrice = snapshot.entryReferencePrice ?? 0;
  const stopPrice = snapshot.stopLossPrice ?? 0;
  const baseHigh = snapshot.consolidationHigh ?? entryPrice;
  const atr4h = snapshot.atr4h ?? Math.max(0.5, entryPrice * 0.015);

  if (entryPrice <= 0 || stopPrice <= 0 || stopPrice >= entryPrice) {
    return [];
  }

  const riskPerShare = Math.max(0.05, entryPrice - stopPrice);
  const riskPct = Math.max(0.05, (riskPerShare / entryPrice) * 100);

  const models: Phase11ExitModelId[] = [
    "MODEL_A_FIXED_1R",
    "MODEL_B_FIXED_1_5R",
    "MODEL_C_FIXED_2R",
    "MODEL_D_FIXED_3R",
    "MODEL_E_1_8_ATR_TRAILING",
    "MODEL_F_ATR_TRAILING",
    "MODEL_G_STRUCTURAL_TRAILING",
    "MODEL_H_BREAKOUT_FAILURE_EXIT",
  ];

  return models.map((modelId) => {
    const rMult =
      modelId === "MODEL_A_FIXED_1R"
        ? 1.0
        : modelId === "MODEL_B_FIXED_1_5R"
        ? 1.5
        : modelId === "MODEL_D_FIXED_3R"
        ? 3.0
        : 2.0;

    const isFixedTarget =
      modelId === "MODEL_A_FIXED_1R" ||
      modelId === "MODEL_B_FIXED_1_5R" ||
      modelId === "MODEL_C_FIXED_2R" ||
      modelId === "MODEL_D_FIXED_3R";

    const targetPrice = isFixedTarget
      ? round2(entryPrice + riskPerShare * rMult)
      : null;

    let activeStop = stopPrice;
    let maxHigh = entryPrice;
    let minLow = entryPrice;
    let status: Phase11ExitModelOutcomeRecord["status"] = "ACTIVE";
    let exitPrice = entryPrice;
    let exitTsIst = snapshot.completed4hCandleTimestampIst;
    let holdingBars = 0;

    for (let i = 0; i < postSignalCompletedCandles.length; i++) {
      const b = postSignalCompletedCandles[i];
      if (!b.isComplete) continue;
      holdingBars = i + 1;
      if (b.high > maxHigh) maxHigh = b.high;
      if (b.low < minLow) minLow = b.low;

      // Conservative stop priority if a bar touches stop
      if (b.low <= activeStop) {
        exitPrice = round2(activeStop);
        exitTsIst = toIstIsoString(b.timestamp);
        status = activeStop > stopPrice ? "TRAILING_EXIT" : "STOP_HIT";
        break;
      }

      if (isFixedTarget && targetPrice !== null && b.high >= targetPrice) {
        exitPrice = targetPrice;
        exitTsIst = toIstIsoString(b.timestamp);
        status = "TARGET_HIT";
        break;
      }

      if (modelId === "MODEL_E_1_8_ATR_TRAILING") {
        const trail = round2(maxHigh - atr4h * 1.8);
        if (trail > activeStop) activeStop = trail;
      } else if (modelId === "MODEL_F_ATR_TRAILING") {
        const trail = round2(maxHigh - atr4h * 1.0);
        if (trail > activeStop) activeStop = trail;
      } else if (modelId === "MODEL_G_STRUCTURAL_TRAILING") {
        if (i >= 1) {
          const prev2Low = Math.min(
            postSignalCompletedCandles[i].low,
            postSignalCompletedCandles[i - 1].low
          );
          if (prev2Low > activeStop) activeStop = round2(prev2Low);
        }
      } else if (modelId === "MODEL_H_BREAKOUT_FAILURE_EXIT") {
        if (b.close < baseHigh) {
          exitPrice = round2(b.close);
          exitTsIst = toIstIsoString(b.timestamp);
          status = "STRUCTURE_FAILURE_EXIT";
          break;
        }
      }

      if (holdingBars >= 20) {
        exitPrice = round2(b.close);
        exitTsIst = toIstIsoString(b.timestamp);
        status = "TIME_EXIT";
        break;
      }
    }

    if (status === "ACTIVE" && postSignalCompletedCandles.length > 0) {
      const last =
        postSignalCompletedCandles[postSignalCompletedCandles.length - 1];
      exitPrice = round2(last.close);
      exitTsIst = toIstIsoString(last.timestamp);
    }

    const grossReturnPct =
      entryPrice > 0 ? round2(((exitPrice - entryPrice) / entryPrice) * 100) : 0;
    const netReturnPct =
      holdingBars > 0 ? round2(grossReturnPct - roundTripCostPct) : 0;
    const grossR = round2(grossReturnPct / riskPct);
    const netR = holdingBars > 0 ? round2(netReturnPct / riskPct) : 0;
    const mfePct =
      entryPrice > 0 ? round2(((maxHigh - entryPrice) / entryPrice) * 100) : 0;
    const maePct =
      entryPrice > 0 ? round2(((minLow - entryPrice) / entryPrice) * 100) : 0;

    return {
      outcomeId: `${snapshot.signalId}::${modelId}`,
      signalId: snapshot.signalId,
      symbol: snapshot.symbol,
      patternVariant: snapshot.patternVariant,
      exitModelId: modelId,
      exitModelLabel: PHASE11_EXIT_MODEL_LABELS[modelId],
      isProspective: snapshot.isProspective,
      status,
      entryPrice,
      stopPrice,
      targetPrice,
      exitPrice,
      exitCandleTimestampIst: exitTsIst,
      holdingBars4h: holdingBars,
      grossReturnPct,
      netReturnPct,
      grossR,
      netR,
      mfePct,
      maePct,
      executionDisclaimer: PHASE11_EXECUTION_DISCLAIMER,
    };
  });
}

/**
 * Part 1, 3, 4, 5, 9, 12 — Durable Phase 11 Prospective Signal Journal & Outcome Tracker.
 * Enforces:
 * - Immutable signal snapshots (`Object.freeze`)
 * - Idempotent ingestion (duplicate signals & retries return existing immutable snapshot)
 * - Versioned signal IDs (new strategyVersion or parameterVersion creates a distinct snapshot without altering old versions)
 * - Persistent rejected setup tracking
 * - Strict forward-only outcome updates (ignores any candle with timestamp <= snapshot.completed4hCandleTimestampIst)
 */
export class Phase11ProspectiveSignalJournalEngine {
  private readonly snapshotsById = new Map<
    string,
    Phase11ImmutableSignalSnapshot
  >();
  private readonly eventsBySignalId = new Map<
    string,
    Phase11SignalLifecycleEvent[]
  >();
  private readonly outcomesBySignalId = new Map<
    string,
    Phase11SignalOutcomeRecord
  >();
  private readonly exitOutcomesBySignalId = new Map<
    string,
    Phase11ExitModelOutcomeRecord[]
  >();
  private readonly dataQualityEvents: Phase11DataQualityEventRecord[] = [];

  private readonly snapshotsPath: string;
  private readonly eventsPath: string;
  private readonly outcomesPath: string;
  private readonly exitOutcomesPath: string;
  private readonly qualityEventsPath: string;

  constructor(
    private readonly storageDir: string,
    private readonly getSupabaseAdmin?: () => SupabaseClient | null
  ) {
    fs.mkdirSync(this.storageDir, { recursive: true });
    this.snapshotsPath = path.join(
      this.storageDir,
      "phase11_signal_snapshots.json"
    );
    this.eventsPath = path.join(this.storageDir, "phase11_signal_events.json");
    this.outcomesPath = path.join(
      this.storageDir,
      "phase11_signal_outcomes.json"
    );
    this.exitOutcomesPath = path.join(
      this.storageDir,
      "phase11_exit_model_outcomes.json"
    );
    this.qualityEventsPath = path.join(
      this.storageDir,
      "phase11_data_quality_events.json"
    );
    this.loadFromDisk();
  }

  private deepFreezeSnapshot(
    snap: Phase11ImmutableSignalSnapshot
  ): Phase11ImmutableSignalSnapshot {
    const frozenTargets = Object.freeze({ ...snap.targetLevels });
    return Object.freeze({
      ...snap,
      targetLevels: frozenTargets,
    });
  }

  public loadFromDisk(): void {
    if (fs.existsSync(this.snapshotsPath)) {
      const list = JSON.parse(
        fs.readFileSync(this.snapshotsPath, "utf8")
      ) as Phase11ImmutableSignalSnapshot[];
      for (const s of list) {
        this.snapshotsById.set(s.signalId, this.deepFreezeSnapshot(s));
      }
    }
    if (fs.existsSync(this.eventsPath)) {
      const list = JSON.parse(
        fs.readFileSync(this.eventsPath, "utf8")
      ) as Phase11SignalLifecycleEvent[];
      for (const ev of list) {
        const arr = this.eventsBySignalId.get(ev.signalId) ?? [];
        arr.push(Object.freeze({ ...ev }));
        this.eventsBySignalId.set(ev.signalId, arr);
      }
    }
    if (fs.existsSync(this.outcomesPath)) {
      const list = JSON.parse(
        fs.readFileSync(this.outcomesPath, "utf8")
      ) as Phase11SignalOutcomeRecord[];
      for (const o of list) {
        this.outcomesBySignalId.set(o.signalId, o);
      }
    }
    if (fs.existsSync(this.exitOutcomesPath)) {
      const list = JSON.parse(
        fs.readFileSync(this.exitOutcomesPath, "utf8")
      ) as Phase11ExitModelOutcomeRecord[];
      for (const eo of list) {
        const arr = this.exitOutcomesBySignalId.get(eo.signalId) ?? [];
        arr.push(eo);
        this.exitOutcomesBySignalId.set(eo.signalId, arr);
      }
    }
    if (fs.existsSync(this.qualityEventsPath)) {
      const list = JSON.parse(
        fs.readFileSync(this.qualityEventsPath, "utf8")
      ) as Phase11DataQualityEventRecord[];
      this.dataQualityEvents.length = 0;
      for (const q of list) this.dataQualityEvents.push(q);
    }
  }

  public saveToDisk(): void {
    fs.writeFileSync(
      this.snapshotsPath,
      JSON.stringify(Array.from(this.snapshotsById.values()), null, 2),
      "utf8"
    );
    const allEvents: Phase11SignalLifecycleEvent[] = [];
    for (const arr of this.eventsBySignalId.values()) {
      for (const ev of arr) allEvents.push(ev);
    }
    fs.writeFileSync(
      this.eventsPath,
      JSON.stringify(allEvents, null, 2),
      "utf8"
    );
    fs.writeFileSync(
      this.outcomesPath,
      JSON.stringify(Array.from(this.outcomesBySignalId.values()), null, 2),
      "utf8"
    );
    const allExitOutcomes: Phase11ExitModelOutcomeRecord[] = [];
    for (const arr of this.exitOutcomesBySignalId.values()) {
      for (const eo of arr) allExitOutcomes.push(eo);
    }
    fs.writeFileSync(
      this.exitOutcomesPath,
      JSON.stringify(allExitOutcomes, null, 2),
      "utf8"
    );
    fs.writeFileSync(
      this.qualityEventsPath,
      JSON.stringify(this.dataQualityEvents.slice(0, 500), null, 2),
      "utf8"
    );
  }

  public recordDataQualityEvents(
    events: Phase11DataQualityEventRecord[]
  ): void {
    for (const ev of events) {
      if (
        !this.dataQualityEvents.some(
          (x) => x.qualityEventId === ev.qualityEventId
        )
      ) {
        this.dataQualityEvents.push(ev);
      }
    }
  }

  /**
   * Registers an immutable qualifying or rejected signal snapshot.
   * - Idempotent: if the exact signalId already exists, returns `alreadyExisted: true`
   *   and the frozen original snapshot without modifying a single field.
   * - Version-isolated: signalId includes `strategyVersion` and `parameterVersion` so
   *   new versions create new snapshots while preserving old versions untouched.
   */
  public registerSignalSnapshot(params: {
    symbol: string;
    companyName: string;
    exchange?: "NSE" | "BSE";
    patternVariant: Phase11ResearchCandidateId;
    strategyVersion: string;
    parameterVersion: string;
    isProspective: boolean;
    signalOriginType:
      | "PROSPECTIVE_LIVE"
      | "HISTORICAL_BACKTEST_SEED"
      | "REJECTED_SETUP";
    completed4hCandleTimestampIst: string;
    detectionTimestampIso?: string;
    signalTimestampIso?: string;
    entryModel?: string;
    entryReferencePrice: number | null;
    consolidationLength: number;
    consolidationHigh: number | null;
    consolidationLow: number | null;
    consolidationRangePct: number | null;
    impulseCandleCount: number;
    impulseReturnPct: number | null;
    impulseStrength: number | null;
    atr4h: number | null;
    atrNormalizedBaseRange: number | null;
    volume: number | null;
    rvol: number | null;
    breakoutVolume: number | null;
    breakoutTrigger: number | null;
    breakoutBufferPct?: number;
    supportLow: number | null;
    supportHigh: number | null;
    resistanceLevel?: number | null;
    orderBlockLow: number | null;
    orderBlockHigh: number | null;
    marketRegime: Phase11MarketRegime;
    stopLossReference?: string;
    stopLossPrice: number | null;
    riskDistancePct: number | null;
    dataSource: string;
    dataTimestampIso?: string;
    dataFreshness: "FRESH" | "STALE" | "MISSING";
    verificationStatus: "VERIFIED" | "PARTIAL" | "UNVERIFIED" | "MISSING";
    rejectionReason: Phase11RejectionReasonCode | null;
    rejectionRule?: string | null;
  }): {
    created: boolean;
    alreadyExisted: boolean;
    snapshot: Phase11ImmutableSignalSnapshot;
  } {
    const sym = params.symbol.trim().toUpperCase();
    const kindTag =
      params.rejectionReason !== null ? "REJECTED" : "CONFIRMED";
    const signalId = `${sym}::${params.patternVariant}::${params.strategyVersion}::${params.parameterVersion}::${kindTag}::${params.completed4hCandleTimestampIst}`;
    const idempotencyKey = `P11_IDEMP::${signalId}`;

    const existing = this.snapshotsById.get(signalId);
    if (existing) {
      return {
        created: false,
        alreadyExisted: true,
        snapshot: existing,
      };
    }

    const nowIso = params.detectionTimestampIso ?? new Date().toISOString();
    const entryRef = params.entryReferencePrice;
    const stopRef = params.stopLossPrice;
    const riskPerShare =
      entryRef !== null &&
      stopRef !== null &&
      entryRef > stopRef &&
      stopRef > 0
        ? round2(entryRef - stopRef)
        : null;

    const targetLevels = {
      target0_5R:
        entryRef !== null && riskPerShare !== null
          ? round2(entryRef + riskPerShare * 0.5)
          : null,
      target1R:
        entryRef !== null && riskPerShare !== null
          ? round2(entryRef + riskPerShare * 1.0)
          : null,
      target1_5R:
        entryRef !== null && riskPerShare !== null
          ? round2(entryRef + riskPerShare * 1.5)
          : null,
      target2R:
        entryRef !== null && riskPerShare !== null
          ? round2(entryRef + riskPerShare * 2.0)
          : null,
      target3R:
        entryRef !== null && riskPerShare !== null
          ? round2(entryRef + riskPerShare * 3.0)
          : null,
    };

    const isRejected = params.rejectionReason !== null;
    const initialStage: Phase11SignalLifecycleStage = isRejected
      ? "REJECTED_SETUP"
      : "SIGNAL_SNAPSHOT_CREATED";

    const snapshot = this.deepFreezeSnapshot({
      signalId,
      idempotencyKey,
      symbol: sym,
      companyName: params.companyName || sym,
      exchange: params.exchange ?? "NSE",
      patternVariant: params.patternVariant,
      patternLabel: PHASE11_CANDIDATE_LABELS[params.patternVariant],
      strategyVersion: params.strategyVersion,
      parameterVersion: params.parameterVersion,
      isProspective: params.isProspective,
      signalOriginType: params.signalOriginType,
      lifecycleStage: initialStage,
      detectionTimestampIso: nowIso,
      signalTimestampIso: params.signalTimestampIso ?? nowIso,
      completed4hCandleTimestampIst: params.completed4hCandleTimestampIst,
      entryModel: params.entryModel ?? "A_BREAKOUT_4H_CLOSE",
      entryReferencePrice: entryRef,
      actualNextCandleEntryPrice: null,
      consolidationLength: params.consolidationLength,
      consolidationHigh: params.consolidationHigh,
      consolidationLow: params.consolidationLow,
      consolidationRangePct: params.consolidationRangePct,
      impulseCandleCount: params.impulseCandleCount,
      impulseReturnPct: params.impulseReturnPct,
      impulseStrength: params.impulseStrength,
      atr4h: params.atr4h,
      atrNormalizedBaseRange: params.atrNormalizedBaseRange,
      volume: params.volume,
      rvol: params.rvol,
      breakoutVolume: params.breakoutVolume,
      breakoutTrigger: params.breakoutTrigger,
      breakoutBufferPct: params.breakoutBufferPct ?? 0.1,
      supportLow: params.supportLow,
      supportHigh: params.supportHigh,
      resistanceLevel: params.resistanceLevel ?? params.consolidationHigh,
      orderBlockLow: params.orderBlockLow,
      orderBlockHigh: params.orderBlockHigh,
      marketRegime: params.marketRegime,
      stopLossReference: params.stopLossReference ?? "CONSOLIDATION_LOW",
      stopLossPrice: stopRef,
      riskDistancePct: params.riskDistancePct,
      targetLevels,
      riskReward: 2.0,
      dataSource: params.dataSource,
      dataTimestampIso: params.dataTimestampIso ?? nowIso,
      dataFreshness: params.dataFreshness,
      verificationStatus: params.verificationStatus,
      rejectionReason: params.rejectionReason,
      rejectionRule: params.rejectionRule ?? params.rejectionReason,
      executionDisclaimer: PHASE11_EXECUTION_DISCLAIMER,
      immutable: true,
    });

    this.snapshotsById.set(signalId, snapshot);

    // Record lifecycle transition chain up to SIGNAL_SNAPSHOT_CREATED or REJECTED_SETUP
    const events: Phase11SignalLifecycleEvent[] = [];
    if (isRejected) {
      events.push(
        Object.freeze({
          eventId: `${signalId}::EV::REJECTED`,
          signalId,
          symbol: sym,
          patternVariant: params.patternVariant,
          fromStage: "PATTERN_DETECTED",
          toStage: "REJECTED_SETUP",
          eventType: "SETUP_REJECTED",
          candleTimestampIst: params.completed4hCandleTimestampIst,
          marketRegimeAtEvent: params.marketRegime,
          detail: `Setup rejected with ${params.rejectionReason} (${params.rejectionRule ?? params.rejectionReason}).`,
          createdAtIso: nowIso,
        })
      );
    } else {
      events.push(
        Object.freeze({
          eventId: `${signalId}::EV::1_PATTERN_DETECTED`,
          signalId,
          symbol: sym,
          patternVariant: params.patternVariant,
          fromStage: null,
          toStage: "PATTERN_DETECTED",
          eventType: "PATTERN_DETECTED",
          candleTimestampIst: params.completed4hCandleTimestampIst,
          marketRegimeAtEvent: params.marketRegime,
          detail: `Detected ${params.impulseCandleCount}B impulse + ${params.consolidationLength}B consolidation base.`,
          createdAtIso: nowIso,
        }),
        Object.freeze({
          eventId: `${signalId}::EV::2_SETUP_VALIDATED`,
          signalId,
          symbol: sym,
          patternVariant: params.patternVariant,
          fromStage: "PATTERN_DETECTED",
          toStage: "SETUP_VALIDATED",
          eventType: "SETUP_VALIDATED",
          candleTimestampIst: params.completed4hCandleTimestampIst,
          marketRegimeAtEvent: params.marketRegime,
          detail: `Validated consolidation range ${params.consolidationRangePct}% and support/risk structure.`,
          createdAtIso: nowIso,
        }),
        Object.freeze({
          eventId: `${signalId}::EV::3_BREAKOUT_CONFIRMED`,
          signalId,
          symbol: sym,
          patternVariant: params.patternVariant,
          fromStage: "SETUP_VALIDATED",
          toStage: "BREAKOUT_CONFIRMED",
          eventType: "BREAKOUT_CONFIRMED",
          candleTimestampIst: params.completed4hCandleTimestampIst,
          marketRegimeAtEvent: params.marketRegime,
          detail: `Confirmed completed 4H breakout candle close ₹${entryRef} above trigger ₹${params.breakoutTrigger}.`,
          createdAtIso: nowIso,
        }),
        Object.freeze({
          eventId: `${signalId}::EV::4_SNAPSHOT_CREATED`,
          signalId,
          symbol: sym,
          patternVariant: params.patternVariant,
          fromStage: "BREAKOUT_CONFIRMED",
          toStage: "SIGNAL_SNAPSHOT_CREATED",
          eventType: "SIGNAL_SNAPSHOT_CREATED",
          candleTimestampIst: params.completed4hCandleTimestampIst,
          marketRegimeAtEvent: params.marketRegime,
          detail: `Immutable signal snapshot created (${PHASE11_EXECUTION_DISCLAIMER}).`,
          createdAtIso: nowIso,
        })
      );

      // Initialize 0-bar outcome record for confirmed signals
      const initialOutcome = this.computeOutcomeFromPostCandles(
        snapshot,
        [],
        params.marketRegime
      );
      this.outcomesBySignalId.set(signalId, initialOutcome);
      this.exitOutcomesBySignalId.set(
        signalId,
        computeExitModelOutcomesForSignal({
          snapshot,
          postSignalCompletedCandles: [],
        })
      );
    }

    this.eventsBySignalId.set(signalId, events);
    return {
      created: true,
      alreadyExisted: false,
      snapshot,
    };
  }

  /**
   * Part 5 — Updates future outcome tracking for an existing confirmed signal snapshot
   * using ONLY completed 4H candles strictly after `snapshot.completed4hCandleTimestampIst`.
   * NEVER modifies the immutable snapshot itself.
   */
  public updateSignalOutcomeWithCompletedCandles(params: {
    signalId: string;
    candles: FourHourCandle[];
    regimeByTimestampIst?: ReadonlyMap<string, Phase11MarketRegime>;
  }): Phase11SignalOutcomeRecord | null {
    const snapshot = this.snapshotsById.get(params.signalId);
    if (!snapshot || snapshot.rejectionReason !== null) {
      return null;
    }

    const sigMs = Date.parse(snapshot.completed4hCandleTimestampIst);
    // Strictly filter to completed 4H candles with timestamp > signal candle timestamp (zero look-ahead / zero hindsight leakage)
    const postCandles = params.candles
      .filter(
        (c) =>
          (c.timeframe as string) === "4H" &&
          c.isComplete === true &&
          Date.parse(toIstIsoString(c.timestamp)) > sigMs
      )
      .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));

    const lastTsIst =
      postCandles.length > 0
        ? toIstIsoString(postCandles[postCandles.length - 1].timestamp)
        : snapshot.completed4hCandleTimestampIst;
    const rawLastTs =
      postCandles.length > 0
        ? postCandles[postCandles.length - 1].timestamp
        : snapshot.completed4hCandleTimestampIst;
    const latestRegime =
      params.regimeByTimestampIst?.get(lastTsIst) ??
      params.regimeByTimestampIst?.get(rawLastTs) ??
      snapshot.marketRegime;

    const outcome = this.computeOutcomeFromPostCandles(
      snapshot,
      postCandles,
      latestRegime
    );
    this.outcomesBySignalId.set(snapshot.signalId, outcome);

    const exitOutcomes = computeExitModelOutcomesForSignal({
      snapshot,
      postSignalCompletedCandles: postCandles,
    });
    this.exitOutcomesBySignalId.set(snapshot.signalId, exitOutcomes);

    // Append lifecycle events if regime shifted or outcome reached a milestone
    const events = this.eventsBySignalId.get(snapshot.signalId) ?? [];
    if (
      latestRegime !== snapshot.marketRegime &&
      !events.some(
        (e) =>
          e.eventType === "REGIME_SHIFT_OBSERVED" &&
          e.candleTimestampIst === lastTsIst
      )
    ) {
      events.push(
        Object.freeze({
          eventId: `${snapshot.signalId}::EV::REGIME::${lastTsIst}`,
          signalId: snapshot.signalId,
          symbol: snapshot.symbol,
          patternVariant: snapshot.patternVariant,
          fromStage: "OUTCOME_TRACKING",
          toStage: "OUTCOME_TRACKING",
          eventType: "REGIME_SHIFT_OBSERVED",
          candleTimestampIst: lastTsIst,
          marketRegimeAtEvent: latestRegime,
          detail: `Market regime shifted from ${snapshot.marketRegime} (preserved on immutable snapshot) to ${latestRegime}.`,
          createdAtIso: new Date().toISOString(),
        })
      );
    }

    const isTerminal =
      outcome.outcomeStatus === "TARGET_HIT" ||
      outcome.outcomeStatus === "STOP_HIT" ||
      outcome.outcomeStatus === "BREAKOUT_FAILED" ||
      outcome.outcomeStatus === "INVALIDATED" ||
      outcome.outcomeStatus === "TIME_EXIT_FINALIZED";

    const targetToStage: Phase11SignalLifecycleStage = isTerminal
      ? "FINALIZED_OUTCOME"
      : postCandles.length > 0
      ? "OUTCOME_TRACKING"
      : "SIGNAL_SNAPSHOT_CREATED";

    if (
      postCandles.length > 0 &&
      !events.some(
        (e) =>
          e.toStage === targetToStage && e.candleTimestampIst === lastTsIst
      )
    ) {
      events.push(
        Object.freeze({
          eventId: `${snapshot.signalId}::EV::${targetToStage}::${lastTsIst}`,
          signalId: snapshot.signalId,
          symbol: snapshot.symbol,
          patternVariant: snapshot.patternVariant,
          fromStage: "SIGNAL_SNAPSHOT_CREATED",
          toStage: targetToStage,
          eventType:
            outcome.outcomeStatus === "TARGET_HIT"
              ? "TARGET_REACHED"
              : outcome.outcomeStatus === "STOP_HIT"
              ? "STOP_REACHED"
              : outcome.outcomeStatus === "BREAKOUT_FAILED"
              ? "BREAKOUT_FAILED"
              : outcome.outcomeStatus === "INVALIDATED"
              ? "STRUCTURAL_INVALIDATION"
              : outcome.outcomeStatus === "TIME_EXIT_FINALIZED"
              ? "TIME_EXIT_FINALIZED"
              : "OUTCOME_UPDATED",
          candleTimestampIst: lastTsIst,
          marketRegimeAtEvent: latestRegime,
          detail: `Outcome updated after ${postCandles.length} completed 4H candle(s): status=${outcome.outcomeStatus}, MFE=${outcome.mfePct}%, MAE=${outcome.maePct}%.`,
          createdAtIso: new Date().toISOString(),
        })
      );
    }

    this.eventsBySignalId.set(snapshot.signalId, events);
    return outcome;
  }

  private computeOutcomeFromPostCandles(
    snapshot: Phase11ImmutableSignalSnapshot,
    postCandles: FourHourCandle[],
    latestRegime: Phase11MarketRegime
  ): Phase11SignalOutcomeRecord {
    const entryPrice = snapshot.entryReferencePrice ?? 0;
    const stopPrice = snapshot.stopLossPrice ?? 0;
    const baseHigh = snapshot.consolidationHigh ?? entryPrice;
    const baseLow = snapshot.consolidationLow ?? stopPrice;
    const supportLow = snapshot.supportLow ?? baseLow;
    const atr4h = snapshot.atr4h ?? Math.max(0.5, entryPrice * 0.015);
    const riskPerShare = Math.max(0.05, entryPrice - stopPrice);
    const riskPct = Math.max(0.05, (riskPerShare / entryPrice) * 100);

    const target0_5R =
      snapshot.targetLevels.target0_5R ?? round2(entryPrice + riskPerShare * 0.5);
    const target1R =
      snapshot.targetLevels.target1R ?? round2(entryPrice + riskPerShare * 1.0);
    const target1_5R =
      snapshot.targetLevels.target1_5R ?? round2(entryPrice + riskPerShare * 1.5);
    const target2R =
      snapshot.targetLevels.target2R ?? round2(entryPrice + riskPerShare * 2.0);
    const target3R =
      snapshot.targetLevels.target3R ?? round2(entryPrice + riskPerShare * 3.0);

    const priceAtHorizon = (n: number): number | null =>
      postCandles.length >= n ? round2(postCandles[n - 1].close) : null;

    const actualNextCandleEntryPrice =
      postCandles.length >= 1 ? round2(postCandles[0].open) : null;

    let highestPrice = entryPrice;
    let lowestPrice = entryPrice;
    let hit0_5R = false;
    let hit1R = false;
    let hit1_5R = false;
    let hit2R = false;
    let hit3R = false;
    let stopHit = false;
    let targetHit = false;
    let breakoutFailure = false;
    let structuralInvalidation = false;
    let barsToTarget: number | null = null;
    let barsToFailure: number | null = null;

    let activeTrail18 = stopPrice;
    let trailExitPrice: number | null = null;

    for (let i = 0; i < postCandles.length; i++) {
      const b = postCandles[i];
      const barNum = i + 1;

      if (b.high > highestPrice) highestPrice = b.high;
      if (b.low < lowestPrice) lowestPrice = b.low;

      // Trailing stop simulation (1.8x ATR)
      if (trailExitPrice === null) {
        if (b.low <= activeTrail18) {
          trailExitPrice = round2(activeTrail18);
        } else {
          const nextTrail = round2(highestPrice - atr4h * 1.8);
          if (nextTrail > activeTrail18) activeTrail18 = nextTrail;
        }
      }

      // Check structural invalidation (close below consolidation low or support low)
      if (b.close < baseLow || b.close < supportLow) {
        structuralInvalidation = true;
      }

      // Check stop hit before target hit on the same bar (conservative stop-priority rule)
      if (!stopHit && !targetHit && b.low <= stopPrice) {
        stopHit = true;
        if (barsToFailure === null) barsToFailure = barNum;
      }

      // Check breakout failure (closes back below consolidation high within first 3 bars without reaching 1R)
      if (barNum <= 3 && b.close < baseHigh && !hit1R) {
        breakoutFailure = true;
        if (barsToFailure === null) barsToFailure = barNum;
      }

      if (!stopHit) {
        if (b.high >= target0_5R) hit0_5R = true;
        if (b.high >= target1R) hit1R = true;
        if (b.high >= target1_5R) hit1_5R = true;
        if (b.high >= target2R) {
          hit2R = true;
          if (!targetHit) {
            targetHit = true;
            barsToTarget = barNum;
          }
        }
        if (b.high >= target3R) hit3R = true;
      }
    }

    const currentPrice =
      postCandles.length > 0
        ? round2(postCandles[postCandles.length - 1].close)
        : entryPrice;
    const priceChangePct =
      entryPrice > 0
        ? round2(((currentPrice - entryPrice) / entryPrice) * 100)
        : 0;

    const maxReturnPct =
      entryPrice > 0
        ? round2(((highestPrice - entryPrice) / entryPrice) * 100)
        : 0;
    const minReturnPct =
      entryPrice > 0
        ? round2(((lowestPrice - entryPrice) / entryPrice) * 100)
        : 0;

    const mfePct = Math.max(0, maxReturnPct);
    const maePct = Math.min(0, minReturnPct);
    const mfeR = round2((highestPrice - entryPrice) / riskPerShare);
    const maeR = round2((lowestPrice - entryPrice) / riskPerShare);

    const finalTrailPrice = trailExitPrice ?? currentPrice;
    const trailingStopResultPct =
      entryPrice > 0
        ? round2(((finalTrailPrice - entryPrice) / entryPrice) * 100)
        : 0;

    const timeExitPrice =
      postCandles.length >= 12 ? postCandles[11].close : currentPrice;
    const timeBasedExitResultPct =
      entryPrice > 0
        ? round2(((timeExitPrice - entryPrice) / entryPrice) * 100)
        : 0;

    // Determine primary outcomeStatus according to Candidate variant (G/H use trailing stop; A-F use 2R target / stop / failure)
    const isTrailingCandidate =
      snapshot.patternVariant === "G_ATR_TRAILING_STOP_MODEL" ||
      snapshot.patternVariant === "H_1_8_ATR_TRAILING_STOP_MODEL";

    let outcomeStatus: Phase11OutcomeStatus = "NEW_SIGNAL";
    let realizedExitPrice = currentPrice;

    if (postCandles.length === 0) {
      outcomeStatus = "NEW_SIGNAL";
      realizedExitPrice = entryPrice;
    } else if (targetHit) {
      outcomeStatus = "TARGET_HIT";
      realizedExitPrice = target2R;
    } else if (stopHit) {
      outcomeStatus = "STOP_HIT";
      realizedExitPrice = stopPrice;
    } else if (structuralInvalidation) {
      outcomeStatus = "INVALIDATED";
      realizedExitPrice = currentPrice;
    } else if (breakoutFailure && postCandles.length >= 3) {
      outcomeStatus = "BREAKOUT_FAILED";
      realizedExitPrice = currentPrice;
    } else if (isTrailingCandidate && trailExitPrice !== null) {
      outcomeStatus =
        trailExitPrice > entryPrice ? "TARGET_HIT" : "STOP_HIT";
      realizedExitPrice = trailExitPrice;
    } else if (postCandles.length >= 12) {
      outcomeStatus = "TIME_EXIT_FINALIZED";
      realizedExitPrice = timeExitPrice;
    } else {
      outcomeStatus = "ACTIVE_TRACKING";
      realizedExitPrice = currentPrice;
    }

    const realizedReturnPct =
      entryPrice > 0
        ? round2(((realizedExitPrice - entryPrice) / entryPrice) * 100)
        : 0;
    const realizedR = round2(realizedReturnPct / riskPct);

    const lastCandleIst =
      postCandles.length > 0
        ? toIstIsoString(postCandles[postCandles.length - 1].timestamp)
        : snapshot.completed4hCandleTimestampIst;

    return {
      signalId: snapshot.signalId,
      symbol: snapshot.symbol,
      companyName: snapshot.companyName,
      patternVariant: snapshot.patternVariant,
      strategyVersion: snapshot.strategyVersion,
      parameterVersion: snapshot.parameterVersion,
      isProspective: snapshot.isProspective,
      signalOriginType: snapshot.signalOriginType,
      outcomeStatus,
      candlesElapsed4h: postCandles.length,
      entryReferencePrice: entryPrice,
      actualNextCandleEntryPrice,
      currentPrice,
      priceChangePct,
      stopLossPrice: stopPrice,
      targetPrice2R: target2R,
      riskReward: snapshot.riskReward ?? 2.0,
      marketRegimeAtSignal: snapshot.marketRegime,
      latestMarketRegime: latestRegime,
      dataFreshness: snapshot.dataFreshness,
      priceAfter1Candle: priceAtHorizon(1),
      priceAfter2Candles: priceAtHorizon(2),
      priceAfter4Candles: priceAtHorizon(4),
      priceAfter8Candles: priceAtHorizon(8),
      priceAfter12Candles: priceAtHorizon(12),
      priceAfter20Candles: priceAtHorizon(20),
      priceAfter30Candles: priceAtHorizon(30),
      highestPriceAfterSignal: round2(highestPrice),
      lowestPriceAfterSignal: round2(lowestPrice),
      maxReturnPct,
      minReturnPct,
      mfePct,
      maePct,
      mfeR,
      maeR,
      hit0_5R,
      hit1R,
      hit1_5R,
      hit2R,
      hit3R,
      stopHit,
      targetHit,
      breakoutFailure,
      structuralInvalidation,
      trailingStopResultPct,
      timeBasedExitResultPct,
      barsToTarget,
      barsToFailure,
      realizedReturnPct,
      realizedR,
      lastEvaluatedCandleIst: lastCandleIst,
      updatedAtIso: new Date().toISOString(),
      executionDisclaimer: PHASE11_EXECUTION_DISCLAIMER,
    };
  }

  public getSnapshot(signalId: string): Phase11ImmutableSignalSnapshot | null {
    return this.snapshotsById.get(signalId) ?? null;
  }

  public getAllSnapshots(): Phase11ImmutableSignalSnapshot[] {
    return Array.from(this.snapshotsById.values());
  }

  public getEventsForSignal(signalId: string): Phase11SignalLifecycleEvent[] {
    return this.eventsBySignalId.get(signalId) ?? [];
  }

  public getOutcome(signalId: string): Phase11SignalOutcomeRecord | null {
    return this.outcomesBySignalId.get(signalId) ?? null;
  }

  public getAllOutcomes(): Phase11SignalOutcomeRecord[] {
    return Array.from(this.outcomesBySignalId.values());
  }

  public getExitOutcomesForSignal(
    signalId: string
  ): Phase11ExitModelOutcomeRecord[] {
    return this.exitOutcomesBySignalId.get(signalId) ?? [];
  }

  public getAllExitOutcomes(): Phase11ExitModelOutcomeRecord[] {
    const out: Phase11ExitModelOutcomeRecord[] = [];
    for (const arr of this.exitOutcomesBySignalId.values()) {
      for (const eo of arr) out.push(eo);
    }
    return out;
  }

  public getAllDataQualityEvents(): Phase11DataQualityEventRecord[] {
    return [...this.dataQualityEvents];
  }
}

/**
 * Part 11 — Computes separate research analytics for a specific candidate & category
 * (PROSPECTIVE_RESULTS vs HISTORICAL_BACKTEST_RESULTS).
 */
export function computePhase11CandidateAnalytics(params: {
  candidateId: Phase11ResearchCandidateId;
  analyticsCategory: "PROSPECTIVE_RESULTS" | "HISTORICAL_BACKTEST_RESULTS";
  snapshots: Phase11ImmutableSignalSnapshot[];
  outcomes: Phase11SignalOutcomeRecord[];
}): Phase11PatternResearchAnalytics {
  const { candidateId, analyticsCategory, snapshots, outcomes } = params;
  const isProspectiveFilter = analyticsCategory === "PROSPECTIVE_RESULTS";

  const candidateSnapshots = snapshots.filter(
    (s) =>
      s.patternVariant === candidateId &&
      (s.rejectionReason !== null || s.isProspective === isProspectiveFilter)
  );
  const rejectedCount = snapshots.filter(
    (s) => s.patternVariant === candidateId && s.rejectionReason !== null
  ).length;
  const confirmedSnapshots = candidateSnapshots.filter(
    (s) =>
      s.rejectionReason === null && s.isProspective === isProspectiveFilter
  );

  const candidateOutcomes = outcomes.filter(
    (o) =>
      o.patternVariant === candidateId &&
      o.isProspective === isProspectiveFilter
  );
  const matured = candidateOutcomes.filter((o) => o.candlesElapsed4h > 0);
  const pendingZeroBars = candidateOutcomes.filter(
    (o) => o.candlesElapsed4h === 0
  );

  const n = matured.length;
  const targetHitCount = matured.filter(
    (o) => o.outcomeStatus === "TARGET_HIT" || o.targetHit
  ).length;
  const stopHitCount = matured.filter(
    (o) => o.outcomeStatus === "STOP_HIT" || o.stopHit
  ).length;
  const failedBreakoutCount = matured.filter(
    (o) => o.outcomeStatus === "BREAKOUT_FAILED" || o.breakoutFailure
  ).length;

  const wins = matured.filter((o) => o.realizedReturnPct > 0);
  const losses = matured.filter((o) => o.realizedReturnPct <= 0);
  const winRatePct = n > 0 ? round2((wins.length / n) * 100) : 0;

  const avgMfePct =
    n > 0 ? round2(matured.reduce((a, o) => a + o.mfePct, 0) / n) : 0;
  const avgMaePct =
    n > 0 ? round2(matured.reduce((a, o) => a + o.maePct, 0) / n) : 0;
  const avgReturnPct =
    n > 0
      ? round2(matured.reduce((a, o) => a + o.realizedReturnPct, 0) / n)
      : 0;
  const avgR =
    n > 0 ? round2(matured.reduce((a, o) => a + o.realizedR, 0) / n) : 0;

  const sortedRets = matured
    .map((o) => o.realizedReturnPct)
    .sort((a, b) => a - b);
  const medianReturnPct =
    n > 0 ? round2(sortedRets[Math.floor(sortedRets.length / 2)]) : 0;

  const winSum = wins.reduce((a, o) => a + o.realizedReturnPct, 0);
  const lossSum = Math.abs(
    losses.reduce((a, o) => a + o.realizedReturnPct, 0)
  );
  const profitFactor =
    lossSum > 0 ? round2(winSum / lossSum) : winSum > 0 ? 9.99 : 0;

  let equity = 100;
  let peak = 100;
  let maxDrawdownPct = 0;
  for (const o of matured) {
    equity = equity * (1 + (o.realizedReturnPct * 0.2) / 100);
    if (equity > peak) peak = equity;
    const dd = peak > 0 ? ((peak - equity) / peak) * 100 : 0;
    if (dd > maxDrawdownPct) maxDrawdownPct = dd;
  }

  const hit1RFrequencyPct =
    n > 0
      ? round2((matured.filter((o) => o.hit1R).length / n) * 100)
      : 0;
  const hit2RFrequencyPct =
    n > 0
      ? round2((matured.filter((o) => o.hit2R).length / n) * 100)
      : 0;
  const hit3RFrequencyPct =
    n > 0
      ? round2((matured.filter((o) => o.hit3R).length / n) * 100)
      : 0;

  const targetBars = matured
    .map((o) => o.barsToTarget)
    .filter((v): v is number => v !== null);
  const failBars = matured
    .map((o) => o.barsToFailure)
    .filter((v): v is number => v !== null);

  const avgBarsToTarget =
    targetBars.length > 0
      ? round2(targetBars.reduce((a, b) => a + b, 0) / targetBars.length)
      : null;
  const avgBarsToFailure =
    failBars.length > 0
      ? round2(failBars.reduce((a, b) => a + b, 0) / failBars.length)
      : null;

  const regimes: Phase11MarketRegime[] = [
    "STRONG_BULLISH",
    "BULLISH",
    "NEUTRAL",
    "BEARISH",
    "STRONG_BEARISH",
    "HIGH_VOLATILITY",
  ];
  const performanceByMarketRegime = regimes
    .map((reg) => {
      const list = matured.filter((o) => o.marketRegimeAtSignal === reg);
      if (list.length === 0) return null;
      const w = list.filter((o) => o.realizedReturnPct > 0).length;
      return {
        regime: reg,
        signalsCount: list.length,
        winRatePct: round2((w / list.length) * 100),
        avgReturnPct: round2(
          list.reduce((a, o) => a + o.realizedReturnPct, 0) / list.length
        ),
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  const monthMap = new Map<string, Phase11SignalOutcomeRecord[]>();
  const stockMap = new Map<string, Phase11SignalOutcomeRecord[]>();
  for (const o of matured) {
    const mo = o.lastEvaluatedCandleIst.slice(0, 7);
    if (!monthMap.has(mo)) monthMap.set(mo, []);
    monthMap.get(mo)!.push(o);

    if (!stockMap.has(o.symbol)) stockMap.set(o.symbol, []);
    stockMap.get(o.symbol)!.push(o);
  }

  const performanceByMonth = Array.from(monthMap.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([month, list]) => ({
      month,
      signalsCount: list.length,
      winRatePct: round2(
        (list.filter((o) => o.realizedReturnPct > 0).length / list.length) *
          100
      ),
      avgReturnPct: round2(
        list.reduce((a, o) => a + o.realizedReturnPct, 0) / list.length
      ),
    }));

  const topStocks = Array.from(stockMap.entries())
    .map(([symbol, list]) => ({
      symbol,
      signalsCount: list.length,
      avgReturnPct: round2(
        list.reduce((a, o) => a + o.realizedReturnPct, 0) / list.length
      ),
    }))
    .sort((a, b) => b.avgReturnPct - a.avgReturnPct)
    .slice(0, 8);

  return {
    patternVariant: candidateId,
    patternLabel: PHASE11_CANDIDATE_LABELS[candidateId],
    analyticsCategory,
    signalsGenerated: confirmedSnapshots.length + rejectedCount,
    signalsRejected: rejectedCount,
    breakoutConfirmedCount: confirmedSnapshots.length,
    maturedSignalsCount: n,
    pendingZeroBarProspectiveCount: pendingZeroBars.length,
    targetHitCount,
    stopHitCount,
    failedBreakoutCount,
    winRatePct,
    avgMfePct,
    avgMaePct,
    avgReturnPct,
    avgR,
    medianReturnPct,
    expectancyPctPerSignal: avgReturnPct,
    expectancyR: avgR,
    profitFactor,
    maxDrawdownPct: round2(maxDrawdownPct),
    hit1RFrequencyPct,
    hit2RFrequencyPct,
    hit3RFrequencyPct,
    avgBarsToTarget,
    avgBarsToFailure,
    sampleSize: n,
    performanceByMarketRegime,
    performanceByMonth,
    topStocks,
  };
}

/**
 * Part 6 — Summarizes each independent hypothetical Exit Model Ledger (MODEL_A..MODEL_H).
 */
export function summarizeExitModelLedgers(
  exitOutcomes: Phase11ExitModelOutcomeRecord[]
): Phase11ExitModelLedgerSummary[] {
  const models: Phase11ExitModelId[] = [
    "MODEL_A_FIXED_1R",
    "MODEL_B_FIXED_1_5R",
    "MODEL_C_FIXED_2R",
    "MODEL_D_FIXED_3R",
    "MODEL_E_1_8_ATR_TRAILING",
    "MODEL_F_ATR_TRAILING",
    "MODEL_G_STRUCTURAL_TRAILING",
    "MODEL_H_BREAKOUT_FAILURE_EXIT",
  ];

  return models.map((modelId) => {
    const allForModel = exitOutcomes.filter((e) => e.exitModelId === modelId);
    const completed = allForModel.filter((e) => e.holdingBars4h > 0);
    const n = completed.length;

    const wins = completed.filter((e) => e.netReturnPct > 0);
    const losses = completed.filter((e) => e.netReturnPct <= 0);
    const winRatePct = n > 0 ? round2((wins.length / n) * 100) : 0;

    const avgGrossReturnPct =
      n > 0
        ? round2(completed.reduce((a, e) => a + e.grossReturnPct, 0) / n)
        : 0;
    const avgNetReturnPct =
      n > 0 ? round2(completed.reduce((a, e) => a + e.netReturnPct, 0) / n) : 0;
    const avgNetR =
      n > 0 ? round2(completed.reduce((a, e) => a + e.netR, 0) / n) : 0;

    const winSum = wins.reduce((a, e) => a + e.netReturnPct, 0);
    const lossSum = Math.abs(losses.reduce((a, e) => a + e.netReturnPct, 0));
    const profitFactorNet =
      lossSum > 0 ? round2(winSum / lossSum) : winSum > 0 ? 9.99 : 0;

    let eq = 100;
    let pk = 100;
    let maxDd = 0;
    for (const e of completed) {
      eq = eq * (1 + (e.netReturnPct * 0.2) / 100);
      if (eq > pk) pk = eq;
      const dd = pk > 0 ? ((pk - eq) / pk) * 100 : 0;
      if (dd > maxDd) maxDd = dd;
    }

    return {
      exitModelId: modelId,
      exitModelLabel: PHASE11_EXIT_MODEL_LABELS[modelId],
      analyticsCategory: "SIMULATED_EXIT_MODEL_RESULTS",
      totalTrackedSignals: allForModel.length,
      completedOutcomesCount: n,
      winRatePct,
      avgGrossReturnPct,
      avgNetReturnPct,
      avgNetR,
      profitFactorNet,
      maxDrawdownPct: round2(maxDd),
      targetHitCount: completed.filter((e) => e.status === "TARGET_HIT").length,
      stopHitCount: completed.filter((e) => e.status === "STOP_HIT").length,
      trailingOrStructureExitCount: completed.filter(
        (e) =>
          e.status === "TRAILING_EXIT" ||
          e.status === "STRUCTURE_FAILURE_EXIT" ||
          e.status === "TIME_EXIT"
      ).length,
      executionDisclaimer: PHASE11_EXECUTION_DISCLAIMER,
    };
  });
}

/**
 * Part 13 — Computes the Paper-Readiness Scorecard for each research candidate.
 * Never automatically approves paper trading (`AI_BREAKOUT_AUTO_PAPER_ENABLED = false`).
 */
export function evaluatePaperReadinessScorecard(params: {
  candidateId: Phase11ResearchCandidateId;
  prospectiveAnalytics: Phase11PatternResearchAnalytics;
  historicalAnalytics: Phase11PatternResearchAnalytics;
  matured20BarProspectiveSignals: number;
  freshDataVerified: boolean;
  failedSignalReportingComplete: boolean;
}): Phase11PaperReadinessScorecard {
  const {
    candidateId,
    prospectiveAnalytics,
    historicalAnalytics,
    matured20BarProspectiveSignals,
    freshDataVerified,
    failedSignalReportingComplete,
  } = params;

  const requiredMinProspectiveSignals = 30;
  const requiredMinMatured20BarSignals = 30;
  const prospectiveSignalsCollected =
    prospectiveAnalytics.breakoutConfirmedCount;

  const combinedSample =
    prospectiveAnalytics.sampleSize + historicalAnalytics.sampleSize;
  const refExpectancy =
    prospectiveAnalytics.sampleSize >= 10
      ? prospectiveAnalytics.expectancyPctPerSignal
      : historicalAnalytics.expectancyPctPerSignal;
  const refPf =
    prospectiveAnalytics.sampleSize >= 10
      ? prospectiveAnalytics.profitFactor
      : historicalAnalytics.profitFactor;
  const refDd = Math.max(
    prospectiveAnalytics.maxDrawdownPct,
    historicalAnalytics.maxDrawdownPct
  );

  const checklist = {
    sufficientSignalSample:
      prospectiveSignalsCollected >= requiredMinProspectiveSignals &&
      matured20BarProspectiveSignals >= requiredMinMatured20BarSignals,
    freshDataVerified,
    sufficientHistoricalCoverage: false, // 98.88% of symbols have ~3.25 months (131 4H bars), below 12-month multi-regime threshold
    multiRegimeCoverage:
      historicalAnalytics.performanceByMarketRegime.length >= 3,
    outOfSamplePositiveEvidence:
      refExpectancy > 0.2 && refPf >= 1.25 && combinedSample >= 30,
    prospectiveTrackingActive: true,
    profitFactorAboveThreshold: refPf >= 1.25,
    positiveNetExpectancy: refExpectancy > 0.15,
    acceptableDrawdown: refDd <= 12.0,
    parameterStabilityVerified: false, // Phase 9 sensitivity audit showed base-length fragility
    failedSignalReportingComplete,
  };

  let readinessStatus: Phase11PaperReadinessStatus = "COLLECTING_EVIDENCE";
  if (
    checklist.sufficientSignalSample &&
    checklist.sufficientHistoricalCoverage &&
    checklist.outOfSamplePositiveEvidence &&
    checklist.parameterStabilityVerified
  ) {
    readinessStatus = "PAPER_REVIEW_ELIGIBLE";
  } else if (
    prospectiveSignalsCollected < requiredMinProspectiveSignals ||
    matured20BarProspectiveSignals < requiredMinMatured20BarSignals
  ) {
    readinessStatus =
      prospectiveSignalsCollected > 0 || historicalAnalytics.sampleSize > 0
        ? "COLLECTING_EVIDENCE"
        : "INSUFFICIENT_SAMPLE";
  } else if (!checklist.positiveNetExpectancy || !checklist.profitFactorAboveThreshold) {
    readinessStatus = "NOT_READY";
  } else {
    readinessStatus = "RESEARCH_REVIEW_REQUIRED";
  }

  return {
    candidateId,
    candidateLabel: PHASE11_CANDIDATE_LABELS[candidateId],
    readinessStatus,
    prospectiveSignalsCollected,
    requiredMinProspectiveSignals,
    matured20BarProspectiveSignals,
    requiredMinMatured20BarSignals,
    historicalBacktestSignals: historicalAnalytics.sampleSize,
    checklist,
    profitFactor: refPf,
    expectancyNetPct: refExpectancy,
    maxDrawdownPct: refDd,
    summaryReason: `Status: ${readinessStatus}. Genuine prospective signals collected: ${prospectiveSignalsCollected}/${requiredMinProspectiveSignals} (20-bar matured: ${matured20BarProspectiveSignals}/${requiredMinMatured20BarSignals}); Historical backtest sample: n=${historicalAnalytics.sampleSize} (Expectancy ${refExpectancy}%/signal, PF ${refPf}, Max DD -${refDd}%). Prospective evidence collection is active; paper trading remains locked OFF.`,
    manualApprovalRequiredNote:
      "PAPER_REVIEW_ELIGIBLE does NOT mean automatic approval. Only the user can authorize the next stage. AI_BREAKOUT_AUTO_PAPER_ENABLED = false.",
  };
}
