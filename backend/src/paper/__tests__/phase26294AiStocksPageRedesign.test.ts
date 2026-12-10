import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildAiStocksSummaryMetrics,
  selectBreakoutSetups,
  selectHistorySetups,
  selectOverviewSetups,
} from "../../../../lib/ai/aiStocksPageHelpers";
import {
  buildWaitingForRetestCards,
  selectPendingRetestRecords,
} from "../../../../lib/ai/waitingForRetestHelpers";
import type {
  BreakoutRetestLifecycleRecord,
  Phase20EvaluatedStockPatternRecord,
  Phase20PatternScannerSnapshot,
} from "../../../../lib/ai/aiStockPatternPhase20Types";

function makeLifecycle(
  overrides: Partial<BreakoutRetestLifecycleRecord>
): BreakoutRetestLifecycleRecord {
  return {
    cycleId: "CYC-1",
    userId: "user-1",
    symbol: "OLA",
    direction: "BULLISH",
    state: "RETEST_PENDING",
    breakoutLevel: 33,
    retestToleranceInr: 0.45,
    currentLtp: 34.1,
    priceStatus: "DELAYED",
    quoteTimestampIso: "2026-12-10T04:30:00.000Z",
    breakoutConfirmedAtIso: "2026-12-10T04:15:00.000Z",
    breakoutConfirmedSessionDateIst: "2026-12-10",
    retestTouchedAtIso: null,
    retestConfirmedAtIso: null,
    failedAtIso: null,
    expiredAtIso: null,
    sessionsElapsed: 0,
    sessionsRemaining: 5,
    maxSessions: 5,
    confirmationReason: "Breakout confirmed at ₹33.00",
    retestReason: null,
    failureReason: null,
    expiryReason: null,
    updatedAtIso: "2026-12-10T04:30:00.000Z",
    version: 1,
    ...overrides,
  };
}

function makeEvalStock(
  symbol: string,
  lifecycleState: Phase20EvaluatedStockPatternRecord["consolidationLifecycleState"],
  retest?: BreakoutRetestLifecycleRecord | null
): Phase20EvaluatedStockPatternRecord {
  return {
    symbol,
    companyName: `${symbol} Ltd`,
    exchange: "NSE",
    currentPrice: 100,
    ltp: 100,
    priceStatus: "DELAYED",
    dataFreshness: "FRESH",
    dataTimestampIso: "2026-12-10T04:30:00.000Z",
    consolidationLifecycleState: lifecycleState,
    breakoutPrice: 98,
    stopLossPrice: 94,
    takeProfitPrice: 106,
    riskRewardRatio: 2,
    paperTradeStatusLabel: "NONE",
    activePaperTradeId: null,
    breakoutConfirmation: {
      qualified:
        lifecycleState === "BREAKOUT_CONFIRMED" ||
        retest?.state === "RETEST_CONFIRMED",
      lifecycleState:
        lifecycleState === "BREAKOUT_CONFIRMED" ? "CONFIRMED" : "WATCHING",
      setupType: "BULLISH_BREAKOUT",
      breakoutTriggerPrice: 98,
      confirmationPrice: 100,
    },
    patternAnalysis: {
      reasonForQualification: "Bullish setup active.",
      invalidatingCondition: "Close below ₹94.",
    },
    retestLifecycle: retest ?? null,
  } as unknown as Phase20EvaluatedStockPatternRecord;
}

describe("Phase 26.2.94 — Complete AI Stocks Page Redesign (7 Tests)", () => {
  const snapshot: Phase20PatternScannerSnapshot = {
    evaluatedStocks: [
      makeEvalStock(
        "OLA",
        "BREAKOUT_CONFIRMED",
        makeLifecycle({ cycleId: "C-OLA", symbol: "OLA", state: "RETEST_PENDING" })
      ),
      makeEvalStock("INFY", "BREAKOUT_CONFIRMED", null),
      makeEvalStock("TCS", "BREAKOUT_READY", null),
      makeEvalStock("BEL", "INVALIDATED", null),
    ],
    retestCategoryRecords: [
      makeLifecycle({ cycleId: "C-OLA", symbol: "OLA", state: "RETEST_PENDING" }),
    ],
    retestHistoryRecords: [
      makeLifecycle({
        cycleId: "C-EXP",
        symbol: "SBIN",
        state: "RETEST_EXPIRED",
        expiredAtIso: "2026-12-10T04:00:00.000Z",
        expiryReason: "Expired after 5 sessions",
      }),
      makeLifecycle({
        cycleId: "C-FAIL",
        symbol: "HDFC",
        state: "RETEST_FAILED",
        failedAtIso: "2026-12-01T04:00:00.000Z",
        failureReason: "Closed below support",
      }),
    ],
  } as unknown as Phase20PatternScannerSnapshot;

  it("1. Summary cards match actual backend data", () => {
    const metrics = buildAiStocksSummaryMetrics({
      stocksFoundCount: 2383,
      scannerSnapshot: snapshot,
      openPaperPositionsCount: 2,
      userId: "user-1",
    });

    expect(metrics.stocksFound).toBe(2383);
    expect(metrics.breakoutsConfirmed).toBe(1); // INFY only (OLA is RETEST_PENDING)
    expect(metrics.waitingForRetest).toBe(1); // OLA
    expect(metrics.paperTradesOpen).toBe(2);
  });

  it("2. Overview excludes RETEST_PENDING stocks and deduplicates symbols", () => {
    const overview = selectOverviewSetups({
      scannerSnapshot: snapshot,
      userId: "user-1",
    });

    const symbols = overview.map((i) => i.symbol);
    expect(symbols).not.toContain("OLA");
    expect(symbols).toContain("INFY");
    expect(symbols).toContain("TCS");
    expect(new Set(symbols).size).toBe(symbols.length);
  });

  it("3. Waiting for Retest tab shows only RETEST_PENDING stocks", () => {
    const pending = selectPendingRetestRecords({
      retestCategoryRecords: snapshot.retestCategoryRecords,
      evaluatedStocks: snapshot.evaluatedStocks,
      userId: "user-1",
    });
    const cards = buildWaitingForRetestCards({
      pendingRecords: pending,
      evaluatedStocks: snapshot.evaluatedStocks,
    });

    expect(cards.map((c) => c.symbol)).toEqual(["OLA"]);
  });

  it("4. Breakout Setups shows confirmed breakouts not in RETEST_PENDING", () => {
    const breakouts = selectBreakoutSetups({
      scannerSnapshot: snapshot,
      userId: "user-1",
    });

    expect(breakouts.map((b) => b.symbol)).toEqual(["INFY"]);
    expect(breakouts[0].breakoutLevel).toBe(98);
    expect(breakouts[0].confirmationPrice).toBe(100);
    expect(breakouts[0].setupStatus).toBe("Breakout Confirmed");
  });

  it("5. History tab filters by status and date", () => {
    const nowMs = Date.parse("2026-12-10T10:00:00.000Z");

    const expiredOnly = selectHistorySetups({
      scannerSnapshot: snapshot,
      statusFilter: "EXPIRED",
      nowMs,
    });
    expect(expiredOnly.map((h) => h.symbol)).toEqual(["SBIN"]);

    const todayOnly = selectHistorySetups({
      scannerSnapshot: snapshot,
      dateFilter: "TODAY",
      nowMs,
    });
    expect(todayOnly.map((h) => h.symbol)).toEqual(["SBIN", "BEL"]);
  });

  it("6. User isolation prevents cross-user pending stocks from leaking", () => {
    const otherUserPending = selectPendingRetestRecords({
      retestCategoryRecords: snapshot.retestCategoryRecords,
      evaluatedStocks: snapshot.evaluatedStocks,
      userId: "user-other",
    });
    expect(otherUserPending).toHaveLength(0);
  });

  it("7. UI verification: AIBreakoutScannerView has 5 clean tabs, 4 summary cards, and no developer jargon", () => {
    const viewPath = path.resolve(
      process.cwd(),
      "../components/ai/breakout-scanner/AIBreakoutScannerView.tsx"
    );
    const src = fs.readFileSync(viewPath, "utf8");

    expect(src).toContain("Stocks Found");
    expect(src).toContain("Breakouts Confirmed");
    expect(src).toContain("Waiting for Retest");
    expect(src).toContain("Paper Trades Open");

    expect(src).toContain("Overview (");
    expect(src).toContain("Breakout Setups (");
    expect(src).toContain("Paper Trades (");
    expect(src).toContain("History (");

    expect(src).not.toContain("Lifecycle Manager");
    expect(src).not.toContain("Evaluation Context");
    expect(src).not.toContain("Processed Signal");
    expect(src).not.toContain("All AI Evaluated Stocks");
  });
});
