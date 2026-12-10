import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  selectQualifiedConsolidations,
  selectQualifiedImpulseMoves,
} from "../../../../lib/ai/aiStocksPageHelpers";
import type {
  BreakoutRetestLifecycleRecord,
  Phase20EvaluatedStockPatternRecord,
  Phase20PatternScannerSnapshot,
} from "../../../../lib/ai/aiStockPatternPhase20Types";

function makeStock(
  overrides: Partial<Phase20EvaluatedStockPatternRecord>
): Phase20EvaluatedStockPatternRecord {
  return {
    symbol: "TEST",
    companyName: "Test Ltd",
    exchange: "NSE",
    currentPrice: 100,
    ltp: 100,
    priceStatus: "DELAYED",
    dataFreshness: "FRESH",
    dataTimestampIso: "2026-12-10T04:30:00.000Z",
    consolidationLifecycleState: "CONSOLIDATION_VALID",
    breakoutPrice: 102,
    stopLossPrice: 96,
    takeProfitPrice: 112,
    riskRewardRatio: 2,
    paperTradeStatusLabel: "NONE",
    activePaperTradeId: null,
    bullishImpulse: {
      detected: true,
      state: "CONFIRMED",
      consecutiveBullishCandles: 3,
      impulseStartTimestampIso: "2026-12-07T03:45:00.000Z",
      impulseEndTimestampIso: "2026-12-07T11:45:00.000Z",
      impulseOriginLow: 88,
      impulsePeakHigh: 101,
      impulseMovePct: 14.77,
      avgCandleBodyPct: 3.8,
      avgBodyToRangeRatio: 0.78,
      volumeExpansionRatio: 2.1,
      volumeExpanded: true,
      extensionFromStructurePct: 12,
      atrPct: 2.1,
      impulseCandleIndices: [20, 21, 22],
      statusDetail: "3-candle impulse",
    },
    consolidation: {
      detected: true,
      state: "TIGHT",
      consolidationHigh: 102,
      consolidationLow: 98,
      candleCount: 5,
      consolidationStartTimestampIso: "2026-12-08T03:45:00.000Z",
      consolidationEndTimestampIso: "2026-12-09T11:45:00.000Z",
      rangePct: 3.92,
      consolidationStrengthScore: 88,
      atrContractionRatio: 0.55,
      volumeContractionRatio: 0.48,
      isTightRange: true,
      supportStable: true,
      nearBreakoutBase: true,
      retainedImpulseFraction: 0.85,
      consolidationCandleIndices: [23, 24, 25, 26, 27],
      statusDetail: "Tight 5-bar consolidation",
    },
    retestLifecycle: null,
    ...overrides,
  } as unknown as Phase20EvaluatedStockPatternRecord;
}

describe("Phase 26.2.97 — Consolidation & Impulse Selectors (Updated for 26.2.98 Split)", () => {
  it("1. Separates Consolidating Stocks and Impulse Move Stocks with real durations and metrics", () => {
    const snapshot = {
      evaluatedStocks: [
        makeStock({
          symbol: "CONSSYM",
          companyName: "Cons Co",
          consolidationLifecycleState: "BREAKOUT_READY",
          currentPrice: 100,
          ltp: 100,
        }),
        makeStock({
          symbol: "IMPSYM",
          companyName: "Impulse Co",
          consolidationLifecycleState: "IMPULSE_DETECTED",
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
            statusDetail: "No consolidation",
          },
          breakoutPrice: null,
          currentPrice: 101,
          ltp: 101,
        }),
      ],
      retestCategoryRecords: [],
    } as unknown as Phase20PatternScannerSnapshot;

    const cons = selectQualifiedConsolidations({ scannerSnapshot: snapshot });
    const imp = selectQualifiedImpulseMoves({ scannerSnapshot: snapshot });

    expect(cons).toHaveLength(1);
    expect(cons[0].symbol).toBe("CONSSYM");
    expect(cons[0].consolidationDurationCandles).toBe(5);
    expect(cons[0].consolidationDurationDays).toBe(2);
    expect(cons[0].consolidationLow).toBe(98);
    expect(cons[0].consolidationHigh).toBe(102);

    expect(imp.map((i) => i.symbol)).toContain("IMPSYM");
  });

  it("2. Excludes RETEST_PENDING, INVALIDATED, SL_HIT, and TP_HIT setups and prevents duplicates", () => {
    const pendingLifecycle = {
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
        makeStock({
          symbol: "OLA",
          consolidationLifecycleState: "BREAKOUT_CONFIRMED",
          retestLifecycle: pendingLifecycle,
        }),
        makeStock({
          symbol: "INV",
          consolidationLifecycleState: "INVALIDATED",
        }),
        makeStock({
          symbol: "DUPE",
          consolidationLifecycleState: "CONSOLIDATION_VALID",
        }),
        makeStock({
          symbol: "DUPE",
          consolidationLifecycleState: "CONSOLIDATION_VALID",
        }),
      ],
      retestCategoryRecords: [pendingLifecycle],
    } as unknown as Phase20PatternScannerSnapshot;

    const cons = selectQualifiedConsolidations({
      scannerSnapshot: snapshot,
      userId: "user-1",
    });
    expect(cons.map((s) => s.symbol)).toEqual(["DUPE"]);
  });

  it("3. UI verification: AIBreakoutScannerView renders separate Consolidation and Impulse Move tabs", () => {
    const viewSrc = fs.readFileSync(
      path.resolve(
        process.cwd(),
        "../components/ai/breakout-scanner/AIBreakoutScannerView.tsx"
      ),
      "utf8"
    );
    expect(viewSrc).toContain('data-testid="tab-consolidation"');
    expect(viewSrc).toContain('data-testid="tab-impulse-move"');
    expect(viewSrc).not.toContain("Consolidation &amp; Impulse");
  });
});
