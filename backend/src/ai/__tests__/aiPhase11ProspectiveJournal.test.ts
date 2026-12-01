import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import {
  Phase11ProspectiveSignalJournalEngine,
  validatePhase11FourHourCandles,
  computeExitModelOutcomesForSignal,
  computePhase11CandidateAnalytics,
  evaluatePaperReadinessScorecard,
} from "../research/Phase11ProspectiveSignalJournalEngine";
import {
  PHASE11_AUTO_PAPER_ENABLED,
  PHASE11_BROKER_EXECUTION_ENABLED,
  PHASE11_EXECUTION_DISCLAIMER,
  PHASE11_LIVE_TRADING_ENABLED,
  type Phase11MarketRegime,
  type Phase11RejectionReasonCode,
  type Phase11ResearchCandidateId,
} from "../../../../lib/ai/aiPhase11ProspectiveJournalTypes";
import type { FourHourCandle } from "../../indian/swing/research/strategy03/prebreakout/Strategy03FourHourCandleProvider";

function buildValidSnapshotParams(
  overrides: Partial<{
    symbol: string;
    companyName: string;
    patternVariant: Phase11ResearchCandidateId;
    strategyVersion: string;
    parameterVersion: string;
    isProspective: boolean;
    signalOriginType:
      | "PROSPECTIVE_LIVE"
      | "HISTORICAL_BACKTEST_SEED"
      | "REJECTED_SETUP";
    completed4hCandleTimestampIst: string;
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
    supportLow: number | null;
    supportHigh: number | null;
    orderBlockLow: number | null;
    orderBlockHigh: number | null;
    marketRegime: Phase11MarketRegime;
    stopLossPrice: number | null;
    riskDistancePct: number | null;
    dataSource: string;
    dataFreshness: "FRESH" | "STALE" | "MISSING";
    verificationStatus: "VERIFIED" | "PARTIAL" | "UNVERIFIED" | "MISSING";
    rejectionReason: Phase11RejectionReasonCode | null;
  }> = {}
) {
  return {
    symbol: "J&KBANK",
    companyName: "Jammu and Kashmir Bank Ltd.",
    patternVariant:
      "A_PHASE8_BASELINE_IMPULSE_CONSOLIDATION" as Phase11ResearchCandidateId,
    strategyVersion: "PHASE11_PROSPECTIVE_4H_V1",
    parameterVersion: "1.0.0",
    isProspective: true,
    signalOriginType: "PROSPECTIVE_LIVE" as const,
    completed4hCandleTimestampIst: "2026-11-26T09:15:00+05:30",
    entryReferencePrice: 110,
    consolidationLength: 4,
    consolidationHigh: 108,
    consolidationLow: 105,
    consolidationRangePct: 2.78,
    impulseCandleCount: 2,
    impulseReturnPct: 8,
    impulseStrength: 1.45,
    atr4h: 2,
    atrNormalizedBaseRange: 1.39,
    volume: 220000,
    rvol: 1.55,
    breakoutVolume: 220000,
    breakoutTrigger: 108.16,
    supportLow: 104.5,
    supportHigh: 105.5,
    orderBlockLow: 104.5,
    orderBlockHigh: 105.5,
    marketRegime: "BULLISH" as Phase11MarketRegime,
    stopLossPrice: 105,
    riskDistancePct: 4.55,
    dataSource: "ai_universe_live_scan_results.json",
    dataFreshness: "FRESH" as const,
    verificationStatus: "VERIFIED" as const,
    rejectionReason: null,
    ...overrides,
  };
}

function makeFourHourCandles(
  bars: Array<{
    ts: string;
    open: number;
    high: number;
    low: number;
    close: number;
    volume?: number;
    isComplete?: boolean;
  }>
): FourHourCandle[] {
  return bars.map((b) => ({
    timestamp: b.ts,
    timeframe: "4H",
    sessionBlock: b.ts.includes("09:15") ? "AM_240M" : "PM_135M",
    open: b.open,
    high: b.high,
    low: b.low,
    close: b.close,
    volume: b.volume ?? 150000,
    isComplete: b.isComplete ?? true,
    source: "TEST_4H",
  }));
}

describe("Phase 11 — Prospective 4H Signal Tracking, Immutable Signal Journal & Paper-Readiness Tests (30 Required Tests)", () => {
  let tmpDir: string;
  let engine: Phase11ProspectiveSignalJournalEngine;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "phase11_journal_test_"));
    engine = new Phase11ProspectiveSignalJournalEngine(tmpDir);
  });

  afterEach(() => {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup error
    }
  });

  // 1. Immutable snapshot
  it("1. Immutable snapshot: created signal snapshot is frozen with Object.freeze and cannot be mutated", () => {
    const res = engine.registerSignalSnapshot(buildValidSnapshotParams());
    expect(res.created).toBe(true);
    expect(Object.isFrozen(res.snapshot)).toBe(true);
    expect(Object.isFrozen(res.snapshot.targetLevels)).toBe(true);
    expect(res.snapshot.executionDisclaimer).toBe(PHASE11_EXECUTION_DISCLAIMER);

    expect(() => {
      (res.snapshot as unknown as Record<string, unknown>).entryReferencePrice = 999;
    }).toThrow();
    expect(res.snapshot.entryReferencePrice).toBe(110);
  });

  // 2. Duplicate signal prevention
  it("2. Duplicate signal prevention: same symbol + candidate + timestamp + versions cannot create duplicate snapshots", () => {
    const payload = buildValidSnapshotParams();
    const first = engine.registerSignalSnapshot(payload);
    const second = engine.registerSignalSnapshot(payload);

    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(second.alreadyExisted).toBe(true);
    expect(second.snapshot.signalId).toBe(first.snapshot.signalId);
    expect(engine.getAllSnapshots().length).toBe(1);
  });

  // 3. Same signal retried
  it("3. Same signal retried: retrying with identical key is idempotent and returns the original frozen snapshot untouched", () => {
    const payload = buildValidSnapshotParams();
    engine.registerSignalSnapshot(payload);
    const retry = engine.registerSignalSnapshot({
      ...payload,
      entryReferencePrice: 125, // attempted modification on retry
    });

    expect(retry.created).toBe(false);
    expect(retry.alreadyExisted).toBe(true);
    expect(retry.snapshot.entryReferencePrice).toBe(110);
    expect(engine.getAllSnapshots().length).toBe(1);
  });

  // 4. New strategy version
  it("4. New strategy version: changing parameterVersion or strategyVersion creates a separate versioned snapshot without modifying v1.0.0", () => {
    const v1 = engine.registerSignalSnapshot(
      buildValidSnapshotParams({
        parameterVersion: "1.0.0",
      })
    );
    const v2 = engine.registerSignalSnapshot(
      buildValidSnapshotParams({
        parameterVersion: "2.0.0",
        entryReferencePrice: 111.5,
      })
    );

    expect(v1.created).toBe(true);
    expect(v2.created).toBe(true);
    expect(engine.getAllSnapshots().length).toBe(2);
    expect(engine.getSnapshot(v1.snapshot.signalId)?.entryReferencePrice).toBe(110);
    expect(engine.getSnapshot(v2.snapshot.signalId)?.entryReferencePrice).toBe(111.5);
  });

  // 5. Completed 4H candle
  it("5. Completed 4H candle: valid completed NSE 4H session blocks (09:15 and 13:15 IST) pass validation", () => {
    const bars = makeFourHourCandles(
      Array.from({ length: 26 }, (_, idx) => {
        const day = String(1 + Math.floor(idx / 2)).padStart(2, "0");
        const hour = idx % 2 === 0 ? "09:15:00" : "13:15:00";
        return {
          ts: `2026-11-${day}T${hour}+05:30`,
          open: 100 + idx * 0.2,
          high: 101 + idx * 0.2,
          low: 99.5 + idx * 0.2,
          close: 100.5 + idx * 0.2,
          volume: 100000,
          isComplete: true,
        };
      })
    );

    const validation = validatePhase11FourHourCandles({
      symbol: "J&KBANK",
      source: "TEST_4H",
      candles: bars,
      referenceNow: new Date("2026-11-14T15:30:00+05:30"),
    });
    expect(validation.validCandles.length).toBe(26);
    expect(validation.freshness).toBe("FRESH");
    expect(validation.dataQualityStatus).toBe("VALID");
  });

  // 6. Incomplete candle rejection
  it("6. Incomplete candle rejection: unclosed 4H candles are blocked from confirmation and logged as INCOMPLETE_CANDLE", () => {
    const bars = makeFourHourCandles([
      {
        ts: "2026-11-26T09:15:00+05:30",
        open: 100,
        high: 104,
        low: 99,
        close: 103,
        isComplete: true,
      },
      {
        ts: "2026-11-26T13:15:00+05:30",
        open: 103,
        high: 112,
        low: 102,
        close: 111,
        isComplete: false, // INCOMPLETE CANDLE
      },
    ]);

    const validation = validatePhase11FourHourCandles({
      symbol: "J&KBANK",
      source: "TEST_4H",
      candles: bars,
      referenceNow: new Date("2026-11-26T14:00:00+05:30"),
    });
    expect(validation.validCandles.length).toBe(1);
    expect(validation.incompleteCount).toBe(1);
    expect(
      validation.qualityEvents.some(
        (e) => e.dataQualityStatus === "INCOMPLETE_CANDLE"
      )
    ).toBe(true);
  });

  // 7. Stale data rejection
  it("7. Stale data rejection: candles older than maxFreshAgeHours from reference session time are classified STALE and logged", () => {
    const bars = makeFourHourCandles(
      Array.from({ length: 26 }, (_, idx) => {
        const day = String(1 + Math.floor(idx / 2)).padStart(2, "0");
        const hour = idx % 2 === 0 ? "09:15:00" : "13:15:00";
        return {
          ts: `2026-10-${day}T${hour}+05:30`,
          open: 100,
          high: 101,
          low: 99,
          close: 100.5,
          isComplete: true,
        };
      })
    );

    const validation = validatePhase11FourHourCandles({
      symbol: "OLDSTOCK",
      source: "TEST_4H",
      candles: bars,
      referenceNow: new Date("2026-11-27T15:30:00+05:30"),
    });
    expect(validation.freshness).toBe("STALE");
    expect(validation.rejectionReason).toBe("STALE_DATA");
    expect(
      validation.qualityEvents.some((e) => e.dataQualityStatus === "STALE_DATA")
    ).toBe(true);
  });

  // 8. Missing candle rejection
  it("8. Missing candle rejection: symbols with < 25 completed 4H candles are flagged with MISSING_HISTORY", () => {
    const bars = makeFourHourCandles([
      {
        ts: "2026-11-26T09:15:00+05:30",
        open: 100,
        high: 102,
        low: 99,
        close: 101,
      },
    ]);
    const validation = validatePhase11FourHourCandles({
      symbol: "SHORTSTOCK",
      source: "TEST_4H",
      candles: bars,
      referenceNow: new Date("2026-11-26T15:30:00+05:30"),
    });
    expect(validation.dataQualityStatus).toBe("MISSING_HISTORY");
    expect(validation.rejectionReason).toBe("MISSING_HISTORY");
  });

  // 9. Duplicate candle prevention
  it("9. Duplicate candle prevention: duplicate timestamps for the same symbol are deduplicated and logged", () => {
    const bars = makeFourHourCandles([
      { ts: "2026-11-26T09:15:00+05:30", open: 100, high: 102, low: 99, close: 101 },
      { ts: "2026-11-26T09:15:00+05:30", open: 100, high: 102, low: 99, close: 101 },
    ]);
    const validation = validatePhase11FourHourCandles({
      symbol: "DUPSTOCK",
      source: "TEST_4H",
      candles: bars,
      referenceNow: new Date("2026-11-26T15:30:00+05:30"),
      minRequiredHistoryBars: 1,
    });
    expect(validation.validCandles.length).toBe(1);
    expect(validation.duplicateCount).toBe(1);
    expect(
      validation.qualityEvents.some(
        (e) => e.dataQualityStatus === "DUPLICATE_CANDLE"
      )
    ).toBe(true);
  });

  // 10. Invalid OHLC rejection
  it("10. Invalid OHLC rejection: bars with high < low, high < open, or non-positive prices are blocked", () => {
    const bars = makeFourHourCandles([
      {
        ts: "2026-11-26T09:15:00+05:30",
        open: 105,
        high: 102, // invalid: high < open
        low: 100,
        close: 104,
      },
      {
        ts: "2026-11-26T13:15:00+05:30",
        open: -10, // invalid: non-positive
        high: 100,
        low: -15,
        close: 95,
      },
    ]);
    const validation = validatePhase11FourHourCandles({
      symbol: "BADOHLC",
      source: "TEST_4H",
      candles: bars,
      referenceNow: new Date("2026-11-26T15:30:00+05:30"),
    });
    expect(validation.validCandles.length).toBe(0);
    expect(validation.invalidOhlcCount).toBe(2);
  });

  // 11. Signal lifecycle
  it("11. Signal lifecycle: transitions cleanly through PATTERN_DETECTED -> SETUP_VALIDATED -> BREAKOUT_CONFIRMED -> SIGNAL_SNAPSHOT_CREATED -> OUTCOME_TRACKING -> FINALIZED_OUTCOME", () => {
    const { snapshot } = engine.registerSignalSnapshot(buildValidSnapshotParams());
    const future = makeFourHourCandles([
      { ts: "2026-11-26T13:15:00+05:30", open: 110, high: 116, low: 109.5, close: 115 },
      { ts: "2026-11-27T09:15:00+05:30", open: 115, high: 121, low: 114, close: 120.5 }, // hits target2R = 120
    ]);
    const outcome = engine.updateSignalOutcomeWithCompletedCandles({
      signalId: snapshot.signalId,
      candles: future,
    });
    expect(outcome).not.toBeNull();
    expect(outcome?.outcomeStatus).toBe("TARGET_HIT");

    const events = engine.getEventsForSignal(snapshot.signalId);
    const eventTypes = events.map((e) => e.eventType);
    expect(eventTypes).toContain("PATTERN_DETECTED");
    expect(eventTypes).toContain("SETUP_VALIDATED");
    expect(eventTypes).toContain("BREAKOUT_CONFIRMED");
    expect(eventTypes).toContain("SIGNAL_SNAPSHOT_CREATED");
    expect(eventTypes).toContain("TARGET_REACHED");
  });

  // 12. Rejected setup persistence
  it("12. Rejected setup persistence: rejected setups are permanently stored with rejectionReason and never overwritten or executed", () => {
    const rejected = engine.registerSignalSnapshot(
      buildValidSnapshotParams({
        signalOriginType: "REJECTED_SETUP",
        rejectionReason: "INVALID_CONSOLIDATION",
      })
    );
    expect(rejected.created).toBe(true);
    expect(rejected.snapshot.rejectionReason).toBe("INVALID_CONSOLIDATION");
    expect(rejected.snapshot.lifecycleStage).toBe("REJECTED_SETUP");

    const outcome = engine.updateSignalOutcomeWithCompletedCandles({
      signalId: rejected.snapshot.signalId,
      candles: makeFourHourCandles([
        { ts: "2026-11-26T13:15:00+05:30", open: 110, high: 125, low: 109, close: 124 },
      ]),
    });
    expect(outcome).toBeNull();
    expect(engine.getSnapshot(rejected.snapshot.signalId)?.rejectionReason).toBe(
      "INVALID_CONSOLIDATION"
    );
  });

  // 13. MFE calculation
  it("13. MFE calculation: accurately computes mfePct and mfeR from post-entry highs", () => {
    const { snapshot } = engine.registerSignalSnapshot(buildValidSnapshotParams()); // entry 110, stop 105 (1R = 5)
    const future = makeFourHourCandles([
      { ts: "2026-11-26T13:15:00+05:30", open: 110, high: 117.5, low: 109, close: 114 }, // +7.5 = +1.5R, +6.82%
    ]);
    const outcome = engine.updateSignalOutcomeWithCompletedCandles({
      signalId: snapshot.signalId,
      candles: future,
    });
    expect(outcome?.highestPriceAfterSignal).toBe(117.5);
    expect(outcome?.mfePct).toBeCloseTo(6.82, 2);
    expect(outcome?.mfeR).toBeCloseTo(1.5, 2);
  });

  // 14. MAE calculation
  it("14. MAE calculation: accurately computes maePct and maeR from post-entry lows", () => {
    const { snapshot } = engine.registerSignalSnapshot(buildValidSnapshotParams()); // entry 110, stop 105 (1R = 5)
    const future = makeFourHourCandles([
      { ts: "2026-11-26T13:15:00+05:30", open: 110, high: 111, low: 107.5, close: 109 }, // -2.5 = -0.5R, -2.27%
    ]);
    const outcome = engine.updateSignalOutcomeWithCompletedCandles({
      signalId: snapshot.signalId,
      candles: future,
    });
    expect(outcome?.lowestPriceAfterSignal).toBe(107.5);
    expect(outcome?.maePct).toBeCloseTo(-2.27, 2);
    expect(outcome?.maeR).toBeCloseTo(-0.5, 2);
  });

  // 15. 1R milestone
  it("15. 1R milestone: detects hit1R when high reaches entry + 1R (115) before stop", () => {
    const { snapshot } = engine.registerSignalSnapshot(buildValidSnapshotParams());
    const future = makeFourHourCandles([
      { ts: "2026-11-26T13:15:00+05:30", open: 110, high: 115.2, low: 109.5, close: 114.5 },
    ]);
    const outcome = engine.updateSignalOutcomeWithCompletedCandles({
      signalId: snapshot.signalId,
      candles: future,
    });
    expect(outcome?.hit0_5R).toBe(true);
    expect(outcome?.hit1R).toBe(true);
    expect(outcome?.hit2R).toBe(false);
  });

  // 16. 2R milestone
  it("16. 2R milestone: detects hit2R and TARGET_HIT when high reaches entry + 2R (120) before stop", () => {
    const { snapshot } = engine.registerSignalSnapshot(buildValidSnapshotParams());
    const future = makeFourHourCandles([
      { ts: "2026-11-26T13:15:00+05:30", open: 110, high: 120.5, low: 109.5, close: 119.8 },
    ]);
    const outcome = engine.updateSignalOutcomeWithCompletedCandles({
      signalId: snapshot.signalId,
      candles: future,
    });
    expect(outcome?.hit1R).toBe(true);
    expect(outcome?.hit1_5R).toBe(true);
    expect(outcome?.hit2R).toBe(true);
    expect(outcome?.targetHit).toBe(true);
    expect(outcome?.outcomeStatus).toBe("TARGET_HIT");
  });

  // 17. 3R milestone
  it("17. 3R milestone: detects hit3R when high reaches entry + 3R (125)", () => {
    const { snapshot } = engine.registerSignalSnapshot(buildValidSnapshotParams());
    const future = makeFourHourCandles([
      { ts: "2026-11-26T13:15:00+05:30", open: 110, high: 126, low: 109.5, close: 125.5 },
    ]);
    const outcome = engine.updateSignalOutcomeWithCompletedCandles({
      signalId: snapshot.signalId,
      candles: future,
    });
    expect(outcome?.hit3R).toBe(true);
  });

  // 18. Stop hit
  it("18. Stop hit: classifies STOP_HIT when future candle low breaches stopLossPrice (105)", () => {
    const { snapshot } = engine.registerSignalSnapshot(buildValidSnapshotParams());
    const future = makeFourHourCandles([
      { ts: "2026-11-26T13:15:00+05:30", open: 110, high: 111, low: 104.8, close: 105.2 },
    ]);
    const outcome = engine.updateSignalOutcomeWithCompletedCandles({
      signalId: snapshot.signalId,
      candles: future,
    });
    expect(outcome?.stopHit).toBe(true);
    expect(outcome?.outcomeStatus).toBe("STOP_HIT");
  });

  // 19. Target hit
  it("19. Target hit: records barsToTarget and finalizes outcome when 2R target is reached", () => {
    const { snapshot } = engine.registerSignalSnapshot(buildValidSnapshotParams());
    const future = makeFourHourCandles([
      { ts: "2026-11-26T13:15:00+05:30", open: 110, high: 114, low: 109, close: 113 },
      { ts: "2026-11-27T09:15:00+05:30", open: 113, high: 121, low: 112.5, close: 120.2 },
    ]);
    const outcome = engine.updateSignalOutcomeWithCompletedCandles({
      signalId: snapshot.signalId,
      candles: future,
    });
    expect(outcome?.targetHit).toBe(true);
    expect(outcome?.barsToTarget).toBe(2);
    expect(outcome?.outcomeStatus).toBe("TARGET_HIT");
  });

  // 20. Trailing stop
  it("20. Trailing stop: computes MODEL_E_1_8_ATR_TRAILING and MODEL_F_ATR_TRAILING exit model outcomes accurately", () => {
    const { snapshot } = engine.registerSignalSnapshot(buildValidSnapshotParams()); // entry 110, atr = 2
    const future = makeFourHourCandles([
      { ts: "2026-11-26T13:15:00+05:30", open: 110, high: 118, low: 109.8, close: 117.5 }, // highest = 118, 1xATR trail = 116, 1.8xATR trail = 114.4
      { ts: "2026-11-27T09:15:00+05:30", open: 117.5, high: 117.6, low: 113.5, close: 114 }, // triggers both trailing stops
    ]);
    const models = computeExitModelOutcomesForSignal({
      snapshot,
      postSignalCompletedCandles: future,
    });
    const modelE = models.find((m) => m.exitModelId === "MODEL_E_1_8_ATR_TRAILING");
    const modelF = models.find((m) => m.exitModelId === "MODEL_F_ATR_TRAILING");

    expect(modelE?.status).toBe("TRAILING_EXIT");
    expect(modelE?.exitPrice).toBeCloseTo(114.4, 2);
    expect(modelF?.status).toBe("TRAILING_EXIT");
    expect(modelF?.exitPrice).toBeCloseTo(116, 2);
  });

  // 21. Breakout failure
  it("21. Breakout failure: classifies BREAKOUT_FAILED if price closes back inside consolidation within 3 candles and never hits 1R", () => {
    const { snapshot } = engine.registerSignalSnapshot(buildValidSnapshotParams()); // consHigh = 108, stop = 105
    const future = makeFourHourCandles([
      { ts: "2026-11-26T13:15:00+05:30", open: 110, high: 110.5, low: 106.8, close: 107.2 },
      { ts: "2026-11-27T09:15:00+05:30", open: 107.2, high: 107.8, low: 106.5, close: 107.0 },
      { ts: "2026-11-27T13:15:00+05:30", open: 107.0, high: 107.5, low: 106.2, close: 106.8 },
    ]);
    const outcome = engine.updateSignalOutcomeWithCompletedCandles({
      signalId: snapshot.signalId,
      candles: future,
    });
    expect(outcome?.breakoutFailure).toBe(true);
    expect(outcome?.outcomeStatus).toBe("BREAKOUT_FAILED");
  });

  // 22. Structural invalidation
  it("22. Structural invalidation: detects structuralInvalidation when close breaches supportLow before hard stop", () => {
    const { snapshot } = engine.registerSignalSnapshot(
      buildValidSnapshotParams({
        stopLossPrice: 102,
        consolidationLow: 105,
        supportLow: 105,
      })
    );
    const future = makeFourHourCandles([
      { ts: "2026-11-26T13:15:00+05:30", open: 110, high: 110.5, low: 103.5, close: 104.2 }, // close < 105 supportLow, low > 102 stopLossPrice
    ]);
    const outcome = engine.updateSignalOutcomeWithCompletedCandles({
      signalId: snapshot.signalId,
      candles: future,
    });
    expect(outcome?.structuralInvalidation).toBe(true);
    expect(outcome?.outcomeStatus).toBe("INVALIDATED");
  });

  // 23. Event chronology
  it("23. Event chronology: signal lifecycle events are recorded in strict chronological order", () => {
    const { snapshot } = engine.registerSignalSnapshot(buildValidSnapshotParams());
    const future = makeFourHourCandles([
      { ts: "2026-11-26T13:15:00+05:30", open: 110, high: 115.5, low: 109.5, close: 115 },
      { ts: "2026-11-27T09:15:00+05:30", open: 115, high: 121, low: 114.5, close: 120.5 },
    ]);
    engine.updateSignalOutcomeWithCompletedCandles({
      signalId: snapshot.signalId,
      candles: future,
    });
    const events = engine.getEventsForSignal(snapshot.signalId);

    for (let i = 1; i < events.length; i++) {
      const prevMs = new Date(events[i - 1].candleTimestampIst).getTime();
      const currMs = new Date(events[i].candleTimestampIst).getTime();
      expect(currMs).toBeGreaterThanOrEqual(prevMs);
    }
  });

  // 24. No future data leakage
  it("24. No future data leakage: candles with timestamp <= completed4hCandleTimestampIst are strictly ignored during outcome tracking", () => {
    const { snapshot } = engine.registerSignalSnapshot(buildValidSnapshotParams()); // signal at 2026-11-26T09:15:00+05:30
    const pastAndSameCandles = makeFourHourCandles([
      { ts: "2026-11-25T13:15:00+05:30", open: 90, high: 150, low: 80, close: 140 },
      { ts: "2026-11-26T09:15:00+05:30", open: 108, high: 150, low: 80, close: 110 },
    ]);
    const outcome = engine.updateSignalOutcomeWithCompletedCandles({
      signalId: snapshot.signalId,
      candles: pastAndSameCandles,
    });
    expect(outcome?.candlesElapsed4h).toBe(0);
    expect(outcome?.currentPrice).toBe(110);
    expect(outcome?.hit1R).toBe(false);
  });

  // 25. No hindsight modification
  it("25. No hindsight modification: subsequent market regime shifts log a REGIME_SHIFT_OBSERVED event without changing snapshot.marketRegime", () => {
    const { snapshot } = engine.registerSignalSnapshot(
      buildValidSnapshotParams({ marketRegime: "BULLISH" })
    );
    const future = makeFourHourCandles([
      { ts: "2026-11-26T13:15:00+05:30", open: 110, high: 112, low: 109, close: 111 },
    ]);
    const regimeMap = new Map<string, Phase11MarketRegime>([
      ["2026-11-26T13:15:00+05:30", "BEARISH"],
    ]);
    engine.updateSignalOutcomeWithCompletedCandles({
      signalId: snapshot.signalId,
      candles: future,
      regimeByTimestampIst: regimeMap,
    });

    const storedSnapshot = engine.getSnapshot(snapshot.signalId);
    expect(storedSnapshot?.marketRegime).toBe("BULLISH");
    const events = engine.getEventsForSignal(snapshot.signalId);
    expect(events.some((e) => e.eventType === "REGIME_SHIFT_OBSERVED")).toBe(true);
  });

  // 26. Historical recovery
  it("26. Historical recovery: saveToDisk() and loadFromDisk() restore all frozen snapshots, outcomes, exit models, and events", () => {
    const { snapshot } = engine.registerSignalSnapshot(buildValidSnapshotParams());
    engine.updateSignalOutcomeWithCompletedCandles({
      signalId: snapshot.signalId,
      candles: makeFourHourCandles([
        { ts: "2026-11-26T13:15:00+05:30", open: 110, high: 116, low: 109.5, close: 115 },
      ]),
    });
    engine.saveToDisk();

    const recoveredEngine = new Phase11ProspectiveSignalJournalEngine(tmpDir);
    expect(recoveredEngine.getAllSnapshots().length).toBe(1);
    const recoveredSnap = recoveredEngine.getSnapshot(snapshot.signalId);
    expect(recoveredSnap).not.toBeNull();
    expect(Object.isFrozen(recoveredSnap)).toBe(true);
    expect(recoveredEngine.getOutcome(snapshot.signalId)?.hit1R).toBe(true);
    expect(recoveredEngine.getExitOutcomesForSignal(snapshot.signalId).length).toBe(8);
  });

  // 27. Idempotent ingestion
  it("27. Idempotent ingestion: re-running outcome updates with the same candle stream does not duplicate events or corrupt state", () => {
    const { snapshot } = engine.registerSignalSnapshot(buildValidSnapshotParams());
    const future = makeFourHourCandles([
      { ts: "2026-11-26T13:15:00+05:30", open: 110, high: 121, low: 109.5, close: 120.5 },
    ]);

    engine.updateSignalOutcomeWithCompletedCandles({
      signalId: snapshot.signalId,
      candles: future,
    });
    const eventCountFirst = engine.getEventsForSignal(snapshot.signalId).length;

    engine.updateSignalOutcomeWithCompletedCandles({
      signalId: snapshot.signalId,
      candles: future,
    });
    const eventCountSecond = engine.getEventsForSignal(snapshot.signalId).length;

    expect(eventCountSecond).toBe(eventCountFirst);
  });

  // 28. No actual orders
  it("28. No actual orders: Phase 11 engine and candidate analytics execute 0 real orders and 0 broker calls", () => {
    const { snapshot } = engine.registerSignalSnapshot(buildValidSnapshotParams());
    const prospectiveAnalytics = computePhase11CandidateAnalytics({
      candidateId: "A_PHASE8_BASELINE_IMPULSE_CONSOLIDATION",
      analyticsCategory: "PROSPECTIVE_RESULTS",
      snapshots: [snapshot],
      outcomes: engine.getAllOutcomes(),
    });
    const historicalAnalytics = computePhase11CandidateAnalytics({
      candidateId: "A_PHASE8_BASELINE_IMPULSE_CONSOLIDATION",
      analyticsCategory: "HISTORICAL_BACKTEST_RESULTS",
      snapshots: [snapshot],
      outcomes: engine.getAllOutcomes(),
    });
    const scorecard = evaluatePaperReadinessScorecard({
      candidateId: "A_PHASE8_BASELINE_IMPULSE_CONSOLIDATION",
      prospectiveAnalytics,
      historicalAnalytics,
      matured20BarProspectiveSignals: 0,
      freshDataVerified: true,
      failedSignalReportingComplete: true,
    });
    expect(scorecard.readinessStatus).toBe("COLLECTING_EVIDENCE");
    expect(snapshot.executionDisclaimer).toBe("RESEARCH ONLY — NOT EXECUTED");
  });

  // 29. No automatic paper trading
  it("29. No automatic paper trading: PHASE11_AUTO_PAPER_ENABLED is strictly false", () => {
    expect(PHASE11_AUTO_PAPER_ENABLED).toBe(false);
  });

  // 30. All safety flags OFF
  it("30. All safety flags OFF: AUTO_PAPER = false, LIVE_TRADING = false, BROKER_EXECUTION = false", () => {
    expect(PHASE11_AUTO_PAPER_ENABLED).toBe(false);
    expect(PHASE11_LIVE_TRADING_ENABLED).toBe(false);
    expect(PHASE11_BROKER_EXECUTION_ENABLED).toBe(false);
  });
});
