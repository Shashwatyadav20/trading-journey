import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildWaitingForRetestCards,
  excludePendingRetestFromStocks,
  excludePendingRetestFromWatchlist,
  getPendingRetestSymbolSet,
  selectPendingRetestRecords,
} from "../../../../lib/ai/waitingForRetestHelpers";
import type {
  BreakoutRetestLifecycleRecord,
  Phase20BreakoutWatchlistRow,
  Phase20EvaluatedStockPatternRecord,
} from "../../../../lib/ai/aiStockPatternPhase20Types";

function makeLifecycle(
  overrides: Partial<BreakoutRetestLifecycleRecord>
): BreakoutRetestLifecycleRecord {
  return {
    cycleId: "BRK-OLA-BULLISH-2026-12-08T04:30:00.000Z-33",
    userId: "user-a",
    symbol: "OLA",
    direction: "BULLISH",
    state: "RETEST_PENDING",
    breakoutLevel: 33,
    retestToleranceInr: 0.45,
    currentLtp: 34.1,
    priceStatus: "DELAYED",
    quoteTimestampIso: "2026-12-08T04:32:00.000Z",
    breakoutConfirmedAtIso: "2026-12-08T04:30:00.000Z",
    breakoutConfirmedSessionDateIst: "2026-12-08",
    retestTouchedAtIso: null,
    retestConfirmedAtIso: null,
    failedAtIso: null,
    expiredAtIso: null,
    sessionsElapsed: 0,
    sessionsRemaining: 5,
    maxSessions: 5,
    confirmationReason: "Breakout above ₹33.00",
    retestReason: null,
    failureReason: null,
    expiryReason: null,
    updatedAtIso: "2026-12-08T04:32:00.000Z",
    version: 1,
    ...overrides,
  };
}

function makeStockRecord(
  symbol: string,
  state: BreakoutRetestLifecycleRecord["state"] | null,
  overrides?: Partial<Phase20EvaluatedStockPatternRecord>
): Phase20EvaluatedStockPatternRecord {
  return {
    symbol,
    companyName: `${symbol} Ltd`,
    exchange: "NSE",
    currentPrice: 34.1,
    ltp: 34.1,
    priceStatus: "DELAYED",
    dataFreshness: "FRESH",
    dataTimestampIso: "2026-12-08T04:30:00.000Z",
    stopLossPrice: 32.1,
    takeProfitPrice: 36.1,
    riskRewardRatio: 2,
    paperTradeStatusLabel: "NONE",
    activePaperTradeId: null,
    retestLifecycle: state ? makeLifecycle({ symbol, state }) : null,
    ...overrides,
  } as unknown as Phase20EvaluatedStockPatternRecord;
}

describe("Phase 26.2.93 — Dedicated Waiting for Retest Tab & Professional UI (10 Tests)", () => {
  it("1. Waiting for Retest shows only RETEST_PENDING stocks", () => {
    const records: BreakoutRetestLifecycleRecord[] = [
      makeLifecycle({ cycleId: "C1", symbol: "OLA", state: "RETEST_PENDING" }),
      makeLifecycle({
        cycleId: "C2",
        symbol: "INFY",
        state: "RETEST_CONFIRMED",
      }),
      makeLifecycle({ cycleId: "C3", symbol: "TCS", state: "RETEST_FAILED" }),
      makeLifecycle({ cycleId: "C4", symbol: "BEL", state: "RETEST_EXPIRED" }),
      makeLifecycle({ cycleId: "C5", symbol: "SBIN", state: "BREAKOUT_WATCH" }),
    ];

    const pending = selectPendingRetestRecords({
      retestCategoryRecords: records,
      userId: "user-a",
    });

    expect(pending.map((r) => r.symbol)).toEqual(["OLA"]);
  });

  it("2. Pending stocks do not appear in other active lists (cards & watchlist)", () => {
    const pending = selectPendingRetestRecords({
      retestCategoryRecords: [
        makeLifecycle({ cycleId: "C1", symbol: "OLA", state: "RETEST_PENDING" }),
      ],
      userId: "user-a",
    });
    const pendingSyms = getPendingRetestSymbolSet(pending);

    const allStocks = [
      makeStockRecord("OLA", "RETEST_PENDING"),
      makeStockRecord("INFY", "RETEST_CONFIRMED"),
    ];
    const filteredStocks = excludePendingRetestFromStocks(
      allStocks,
      pendingSyms
    );
    expect(filteredStocks.map((s) => s.symbol)).toEqual(["INFY"]);

    const watchlist = [
      { symbol: "OLA" } as Phase20BreakoutWatchlistRow,
      { symbol: "INFY" } as Phase20BreakoutWatchlistRow,
    ];
    const filteredWatchlist = excludePendingRetestFromWatchlist(
      watchlist,
      pendingSyms
    );
    expect(filteredWatchlist.map((w) => w.symbol)).toEqual(["INFY"]);
  });

  it("3 & 4. RETEST_CONFIRMED, RETEST_FAILED, and RETEST_EXPIRED are removed from Waiting for Retest", () => {
    const afterTransition = selectPendingRetestRecords({
      retestCategoryRecords: [
        makeLifecycle({
          cycleId: "C1",
          symbol: "OLA",
          state: "RETEST_CONFIRMED",
        }),
        makeLifecycle({
          cycleId: "C2",
          symbol: "BEL",
          state: "RETEST_FAILED",
        }),
        makeLifecycle({
          cycleId: "C3",
          symbol: "TCS",
          state: "RETEST_EXPIRED",
        }),
      ],
      userId: "user-a",
    });
    expect(afterTransition).toHaveLength(0);
  });

  it("5. Counts match actual persisted pending stocks", () => {
    const pending = selectPendingRetestRecords({
      retestCategoryRecords: [
        makeLifecycle({ cycleId: "C1", symbol: "OLA", state: "RETEST_PENDING" }),
        makeLifecycle({
          cycleId: "C2",
          symbol: "JAYAGROGN",
          state: "RETEST_PENDING",
        }),
        makeLifecycle({
          cycleId: "C3",
          symbol: "INFY",
          state: "RETEST_CONFIRMED",
        }),
      ],
      userId: "user-a",
    });
    const cards = buildWaitingForRetestCards({ pendingRecords: pending });
    expect(cards).toHaveLength(2);
  });

  it("6. Multiple users cannot see each other's pending retest stocks", () => {
    const records = [
      makeLifecycle({
        cycleId: "C-A",
        userId: "user-a",
        symbol: "OLA",
        state: "RETEST_PENDING",
      }),
      makeLifecycle({
        cycleId: "C-B",
        userId: "user-b",
        symbol: "TATASTEEL",
        state: "RETEST_PENDING",
      }),
    ];

    const userAPending = selectPendingRetestRecords({
      retestCategoryRecords: records,
      userId: "user-a",
    });
    const userBPending = selectPendingRetestRecords({
      retestCategoryRecords: records,
      userId: "user-b",
    });

    expect(userAPending.map((r) => r.symbol)).toEqual(["OLA"]);
    expect(userBPending.map((r) => r.symbol)).toEqual(["TATASTEEL"]);
  });

  it("7. Separate lifecycle cycles for the same symbol are preserved by cycleId", () => {
    const records = [
      makeLifecycle({
        cycleId: "CYCLE-1",
        symbol: "OLA",
        breakoutLevel: 33,
        state: "RETEST_PENDING",
      }),
      makeLifecycle({
        cycleId: "CYCLE-2",
        symbol: "OLA",
        breakoutLevel: 36,
        state: "RETEST_PENDING",
      }),
    ];

    const pending = selectPendingRetestRecords({
      retestCategoryRecords: records,
      userId: "user-a",
    });
    expect(pending).toHaveLength(2);
    expect(pending.map((r) => r.cycleId)).toEqual(["CYCLE-1", "CYCLE-2"]);
  });

  it("8. Empty state and dashboard tab wiring exist in UI components", () => {
    const panelSrc = fs.readFileSync(
      path.resolve(
        process.cwd(),
        "../components/ai/breakout-scanner/WaitingForRetestTabPanel.tsx"
      ),
      "utf8"
    );
    const dashSrc = fs.readFileSync(
      path.resolve(
        process.cwd(),
        "../components/ai/breakout-scanner/AIStockPatternAndPaperTradeDashboard.tsx"
      ),
      "utf8"
    );

    expect(panelSrc).toContain("No Stocks Waiting for Retest");
    expect(dashSrc).toContain("Waiting for Retest ({waitingForRetestCards.length})");
    expect(dashSrc).toContain('dashboardViewTab === "WAITING_FOR_RETEST"');
  });

  it("9. Stale price is clearly identified as Stale", () => {
    const cards = buildWaitingForRetestCards({
      pendingRecords: [
        makeLifecycle({
          cycleId: "C-STALE",
          symbol: "STALESYM",
          priceStatus: "STALE",
          state: "RETEST_PENDING",
        }),
      ],
      evaluatedStocks: [
        makeStockRecord("STALESYM", "RETEST_PENDING", {
          priceStatus: "STALE",
          dataFreshness: "STALE",
        }),
      ],
    });

    expect(cards[0].priceStatus).toBe("Stale");
  });

  it("10. OLA ₹34.10 above ₹33.00 shows Waiting for Retest, Breakout Level ₹33, Not Entered, and return-to-zone Next Step", () => {
    const olaLifecycle = makeLifecycle({
      cycleId: "BRK-OLA-BULLISH-2026-12-08T04:30:00.000Z-33",
      symbol: "OLA",
      breakoutLevel: 33,
      retestToleranceInr: 0.45,
      currentLtp: 34.1,
      priceStatus: "DELAYED",
      state: "RETEST_PENDING",
    });
    const olaStock = makeStockRecord("OLA", "RETEST_PENDING", {
      companyName: "Ola Electric Mobility",
      currentPrice: 34.1,
      ltp: 34.1,
      priceStatus: "DELAYED",
      dataFreshness: "FRESH",
      stopLossPrice: 32.1,
      takeProfitPrice: 36.1,
      riskRewardRatio: 2,
      retestLifecycle: olaLifecycle,
    });

    const cards = buildWaitingForRetestCards({
      pendingRecords: [olaLifecycle],
      evaluatedStocks: [olaStock],
    });

    expect(cards).toHaveLength(1);
    expect(cards[0].symbol).toBe("OLA");
    expect(cards[0].breakoutLevel).toBe(33);
    expect(cards[0].currentPrice).toBe(34.1);
    expect(cards[0].priceStatus).toBe("Delayed");
    expect(cards[0].isInsideRetestZone).toBe(false);
    expect(cards[0].paperTradeStatus).toBe("Not Entered");
    expect(cards[0].nextStep).toContain("Waiting for price to return to the retest zone");
  });
});

