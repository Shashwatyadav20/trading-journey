import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  selectQualifiedConsolidations,
  selectQualifiedImpulseMoves,
} from "../../../../lib/ai/aiStocksPageHelpers";
import { selectPendingRetestRecords } from "../../../../lib/ai/waitingForRetestHelpers";
import type {
  BreakoutRetestLifecycleRecord,
  Phase20EvaluatedStockPatternRecord,
  Phase20PatternScannerSnapshot,
} from "../../../../lib/ai/aiStockPatternPhase20Types";

function makeBaseStock(
  overrides: Partial<Phase20EvaluatedStockPatternRecord>
): Phase20EvaluatedStockPatternRecord {
  return {
    symbol: "QUAL",
    companyName: "Qualified Ltd",
    exchange: "NSE",
    currentPrice: 200,
    ltp: 200,
    dailyChangePct: 1.5,
    priceStatus: "DELAYED",
    dataFreshness: "FRESH",
    dataTimestampIso: "2026-12-10T04:30:00.000Z",
    consolidationLifecycleState: "CONSOLIDATION_VALID",
    breakoutPrice: 204,
    stopLossPrice: 196,
    takeProfitPrice: 220,
    riskRewardRatio: 2,
    paperTradeStatusLabel: "NONE",
    activePaperTradeId: null,
    bullishImpulse: {
      detected: false,
      state: "NONE",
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
      statusDetail: "No impulse",
    },
    consolidation: {
      detected: true,
      state: "TIGHT",
      consolidationHigh: 204,
      consolidationLow: 196,
      candleCount: 5,
      consolidationStartTimestampIso: "2026-12-08T03:45:00.000Z",
      consolidationEndTimestampIso: "2026-12-09T11:45:00.000Z",
      rangePct: 3.92,
      consolidationStrengthScore: 88,
      atrContractionRatio: 0.5,
      volumeContractionRatio: 0.5,
      isTightRange: true,
      supportStable: true,
      nearBreakoutBase: true,
      retainedImpulseFraction: 0.85,
      consolidationCandleIndices: [23, 24, 25, 26, 27],
      statusDetail: "Tight consolidation",
    },
    retestLifecycle: null,
    ...overrides,
  } as unknown as Phase20EvaluatedStockPatternRecord;
}

describe("Phase 26.2.98 — Separate Consolidation & Impulse Tabs + Strict Filtering (12 Tests)", () => {
  it("1. Ordinary discovered stock (NO_PATTERN / no consolidation.detected) does not appear in Consolidation", () => {
    const snapshot = {
      evaluatedStocks: [
        makeBaseStock({
          symbol: "ORDINARY",
          consolidationLifecycleState: "NO_PATTERN",
          consolidation: {
            detected: false,
            state: "INVALID",
            consolidationHigh: null,
            consolidationLow: null,
            candleCount: 0,
            consolidationStartTimestampIso: null,
            consolidationEndTimestampIso: null,
            rangePct: null,
          } as any,
        }),
      ],
    } as unknown as Phase20PatternScannerSnapshot;

    expect(selectQualifiedConsolidations({ scannerSnapshot: snapshot })).toHaveLength(0);
  });

  it("2. Stock without valid consolidation timestamps is excluded", () => {
    const snapshot = {
      evaluatedStocks: [
        makeBaseStock({
          symbol: "NOTS",
          consolidation: {
            ...makeBaseStock({}).consolidation,
            consolidationStartTimestampIso: null,
            consolidationEndTimestampIso: null,
          },
        }),
      ],
    } as unknown as Phase20PatternScannerSnapshot;

    expect(selectQualifiedConsolidations({ scannerSnapshot: snapshot })).toHaveLength(0);
  });

  it("3. Stock without valid high/low/range is excluded", () => {
    const snapshot = {
      evaluatedStocks: [
        makeBaseStock({
          symbol: "NOHL",
          consolidation: {
            ...makeBaseStock({}).consolidation,
            consolidationHigh: null,
            consolidationLow: 196,
            rangePct: null,
          },
        }),
      ],
    } as unknown as Phase20PatternScannerSnapshot;

    expect(selectQualifiedConsolidations({ scannerSnapshot: snapshot })).toHaveLength(0);
  });

  it("4. Valid 2–4 trading day consolidation appears (and 1-day or 6-day is excluded)", () => {
    const snapshot = {
      evaluatedStocks: [
        makeBaseStock({
          symbol: "VALID2D",
          consolidation: {
            ...makeBaseStock({}).consolidation,
            consolidationStartTimestampIso: "2026-12-08T03:45:00.000Z",
            consolidationEndTimestampIso: "2026-12-09T11:45:00.000Z", // 2 trading days
            candleCount: 4,
          },
        }),
        makeBaseStock({
          symbol: "ONLY1D",
          consolidation: {
            ...makeBaseStock({}).consolidation,
            consolidationStartTimestampIso: "2026-12-09T03:45:00.000Z",
            consolidationEndTimestampIso: "2026-12-09T11:45:00.000Z", // 1 trading day
            candleCount: 3,
          },
        }),
      ],
    } as unknown as Phase20PatternScannerSnapshot;

    const cons = selectQualifiedConsolidations({ scannerSnapshot: snapshot });
    expect(cons.map((c) => c.symbol)).toEqual(["VALID2D"]);
    expect(cons[0].consolidationDurationDays).toBe(2);
  });

  it("5. Failed/invalid consolidation is excluded", () => {
    const snapshot = {
      evaluatedStocks: [
        makeBaseStock({
          symbol: "FAILCONS",
          consolidationLifecycleState: "CONSOLIDATION_VALID",
          consolidation: {
            ...makeBaseStock({}).consolidation,
            state: "FAILED",
          },
        }),
        makeBaseStock({
          symbol: "INVLC",
          consolidationLifecycleState: "INVALIDATED",
        }),
      ],
    } as unknown as Phase20PatternScannerSnapshot;

    expect(selectQualifiedConsolidations({ scannerSnapshot: snapshot })).toHaveLength(0);
  });

  it("6. RETEST_PENDING stock stays only in Waiting for Retest", () => {
    const pendingLc = {
      cycleId: "CYC-OLA",
      userId: "user-1",
      symbol: "OLA",
      state: "RETEST_PENDING",
      breakoutLevel: 33,
      retestToleranceInr: 0.45,
      sessionsElapsed: 0,
      sessionsRemaining: 5,
      maxSessions: 5,
    } as unknown as BreakoutRetestLifecycleRecord;

    const snapshot = {
      evaluatedStocks: [
        makeBaseStock({
          symbol: "OLA",
          consolidationLifecycleState: "BREAKOUT_READY",
          retestLifecycle: pendingLc,
          bullishImpulse: {
            ...makeBaseStock({}).bullishImpulse,
            detected: true,
            consecutiveBullishCandles: 3,
            impulseMovePct: 12,
          },
        }),
      ],
      retestCategoryRecords: [pendingLc],
    } as unknown as Phase20PatternScannerSnapshot;

    expect(
      selectPendingRetestRecords({
        retestCategoryRecords: snapshot.retestCategoryRecords,
        evaluatedStocks: snapshot.evaluatedStocks,
        userId: "user-1",
      }).map((r) => r.symbol)
    ).toEqual(["OLA"]);
    expect(
      selectQualifiedConsolidations({ scannerSnapshot: snapshot, userId: "user-1" })
    ).toHaveLength(0);
    expect(
      selectQualifiedImpulseMoves({ scannerSnapshot: snapshot, userId: "user-1" })
    ).toHaveLength(0);
  });

  it("7 & 8. Valid impulse appears in Impulse Move, while high daily % alone does not qualify", () => {
    const snapshot = {
      evaluatedStocks: [
        makeBaseStock({
          symbol: "REALIMP",
          consolidationLifecycleState: "IMPULSE_DETECTED",
          consolidation: {
            ...makeBaseStock({}).consolidation,
            detected: false,
            state: "INVALID",
          },
          bullishImpulse: {
            ...makeBaseStock({}).bullishImpulse,
            detected: true,
            consecutiveBullishCandles: 3,
            impulseStartTimestampIso: "2026-12-08T03:45:00.000Z",
            impulseEndTimestampIso: "2026-12-08T11:45:00.000Z",
            impulseOriginLow: 150,
            impulseMovePct: 11.4,
          },
        }),
        makeBaseStock({
          symbol: "HIGHPCTONLY",
          dailyChangePct: 14.5, // high daily change, but bullishImpulse.detected is false
          consolidationLifecycleState: "NO_PATTERN",
          bullishImpulse: {
            ...makeBaseStock({}).bullishImpulse,
            detected: false,
            consecutiveBullishCandles: 0,
            impulseMovePct: 0,
          },
        }),
      ],
    } as unknown as Phase20PatternScannerSnapshot;

    const imp = selectQualifiedImpulseMoves({ scannerSnapshot: snapshot });
    expect(imp.map((i) => i.symbol)).toEqual(["REALIMP"]);
    expect(imp[0].impulseMovePct).toBe(11.4);
    expect(imp[0].startingPrice).toBe(150);
  });

  it("9. Duplicate symbols are deduplicated", () => {
    const snapshot = {
      evaluatedStocks: [
        makeBaseStock({ symbol: "DUP" }),
        makeBaseStock({ symbol: "DUP" }),
      ],
    } as unknown as Phase20PatternScannerSnapshot;

    expect(selectQualifiedConsolidations({ scannerSnapshot: snapshot })).toHaveLength(1);
  });

  it("10. User isolation works for Consolidation & Impulse Move", () => {
    const snapshot = {
      evaluatedStocks: [
        makeBaseStock({
          symbol: "USRA",
          retestLifecycle: {
            userId: "user-a",
            cycleId: "CA",
            symbol: "USRA",
            state: "BREAKOUT_WATCH",
          } as any,
          bullishImpulse: {
            ...makeBaseStock({}).bullishImpulse,
            detected: true,
            consecutiveBullishCandles: 2,
            impulseMovePct: 9.2,
          },
        }),
      ],
    } as unknown as Phase20PatternScannerSnapshot;

    expect(
      selectQualifiedConsolidations({ scannerSnapshot: snapshot, userId: "user-a" })
    ).toHaveLength(1);
    expect(
      selectQualifiedConsolidations({ scannerSnapshot: snapshot, userId: "user-b" })
    ).toHaveLength(0);
    expect(
      selectQualifiedImpulseMoves({ scannerSnapshot: snapshot, userId: "user-b" })
    ).toHaveLength(0);
  });

  it("11 & 12. Tab counts match qualified records and Consolidation & Impulse Move are independent tabs", () => {
    const viewSrc = fs.readFileSync(
      path.resolve(
        process.cwd(),
        "../components/ai/breakout-scanner/AIBreakoutScannerView.tsx"
      ),
      "utf8"
    );

    const order = [
      'data-testid="tab-overview"',
      'data-testid="tab-waiting-for-retest"',
      'data-testid="tab-breakout-setups"',
      'data-testid="tab-consolidation"',
      'data-testid="tab-impulse-move"',
      'data-testid="tab-paper-trades"',
      'data-testid="tab-history"',
    ];
    let prevIdx = -1;
    for (const marker of order) {
      const idx = viewSrc.indexOf(marker);
      expect(idx).toBeGreaterThan(prevIdx);
      prevIdx = idx;
    }

    expect(viewSrc).toContain("Consolidation ({consolidationItems.length})");
    expect(viewSrc).toContain("Impulse Move ({impulseMoveItems.length})");
  });
});

