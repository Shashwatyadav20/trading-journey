import { describe, expect, it } from "vitest";
import { AIStockPatternAndPaperTradeEngine } from "../../ai/breakout/AIStockPatternAndPaperTradeEngine";
import { BreakoutRetestLifecycleManager } from "../../ai/breakout/BreakoutRetestLifecycleManager";
import {
  selectQualifiedConsolidations,
  selectQualifiedImpulseMoves,
} from "../../../../lib/ai/aiStocksPageHelpers";
import {
  buildWaitingForRetestCards,
  selectPendingRetestRecords,
} from "../../../../lib/ai/waitingForRetestHelpers";
import type { Phase20OhlcvCandle } from "../../../../lib/ai/aiStockPatternPhase20Types";

function bar(iso: string, o: number, h: number, l: number, c: number, v: number): Phase20OhlcvCandle {
  return { timestampIso: iso, timestampIst: iso, open: o, high: h, low: l, close: c, volume: v, isComplete: true };
}

describe("Phase 26.2.142 — Mutually Exclusive Stage State Machine & Missed Breakout Routing", () => {
  it("1. Routes a gap-up / missed breakout above breakoutLevel (< 3.0% move) directly into Waiting for Retest (RETEST_PENDING) and excludes it from Consolidation", async () => {
    const lifecycleMgr = new BreakoutRetestLifecycleManager();
    const engine = new AIStockPatternAndPaperTradeEngine({
      lifecycleManager: lifecycleMgr,
      autoPaperTradeEnabled: false,
    });

    // Consolidation base with resistance at ₹500
    const candles: Phase20OhlcvCandle[] = [];
    for (let i = 0; i < 6; i++) {
      candles.push(bar(`2026-12-08T0${4 + i}:00:00.000Z`, 460, 464, 458, 461, 100_000));
    }
    candles.push(bar("2026-12-10T04:00:00.000Z", 461, 482, 460, 480, 250_000));
    candles.push(bar("2026-12-10T08:00:00.000Z", 480, 500, 479, 498, 260_000));
    candles.push(bar("2026-12-11T04:00:00.000Z", 498, 500, 490, 494, 80_000));
    candles.push(bar("2026-12-11T08:00:00.000Z", 494, 499, 491, 496, 75_000));
    candles.push(bar("2026-12-14T04:00:00.000Z", 496, 500, 492, 497, 70_000));

    // Gap-up open / LTP at ₹508 (+1.6% above ₹500, < 3.0% runaway) while 4H candle did not confirm yet
    const res = await engine.evaluateStockAndOptionallyTriggerPaperTradeAsync(
      {
        symbol: "GAPUP",
        companyName: "GapUp Breakout Ltd",
        exchange: "NSE",
        expectedSymbol: "GAPUP",
        expectedExchange: "NSE",
        userId: "user-1",
        requireDurableLifecyclePersistence: false,
        currentPrice: 508,
        priceStatus: "DELAYED",
        dataFreshness: "FRESH",
        candles,
      },
      "2026-12-15T04:00:00.000Z"
    );

    expect(res.record.retestLifecycle?.state).toBe("RETEST_PENDING");
    expect(res.record.retestLifecycle?.breakoutLevel).toBe(500);

    const snap = engine.getSnapshot("2026-12-15T04:00:00.000Z", {
      includeAllUniverseStocks: true,
      userId: "user-1",
    });

    // Mutually exclusive: in Waiting for Retest ONLY, never in Consolidation or Impulse Move
    expect(
      selectPendingRetestRecords({
        retestCategoryRecords: snap.retestCategoryRecords,
        evaluatedStocks: snap.evaluatedStocks,
        userId: "user-1",
      }).map((r) => r.symbol)
    ).toEqual(["GAPUP"]);
    expect(
      selectQualifiedConsolidations({ scannerSnapshot: snap, userId: "user-1" })
    ).toHaveLength(0);
    expect(
      selectQualifiedImpulseMoves({ scannerSnapshot: snap, userId: "user-1" })
    ).toHaveLength(0);
  });

  it("2. Sanity guard drops Unavailable prices and already-open paper positions from all scanner tabs", () => {
    const snap = {
      evaluatedStocks: [
        {
          symbol: "OPENPOS",
          companyName: "Open Pos Ltd",
          exchange: "NSE",
          currentPrice: 200,
          ltp: 200,
          priceStatus: "DELAYED",
          dataFreshness: "FRESH",
          consolidationLifecycleState: "CONSOLIDATION_VALID",
          activePaperTradeId: "P13-PAPER-OPENPOS-1",
          paperTradeStatusLabel: "OPEN",
          consolidation: {
            detected: true,
            state: "TIGHT",
            consolidationHigh: 210,
            consolidationLow: 195,
            candleCount: 4,
            consolidationStartTimestampIso: "2026-12-12T04:00:00.000Z",
            consolidationEndTimestampIso: "2026-12-14T08:00:00.000Z",
            rangePct: 5.0,
          },
          bullishImpulse: { detected: false, consecutiveBullishCandles: 0, impulseMovePct: 0, avgBodyToRangeRatio: 0, volumeExpansionRatio: 0 },
          retestLifecycle: null,
        },
        {
          symbol: "UNAVAIL",
          companyName: "Unavailable Ltd",
          exchange: "NSE",
          currentPrice: null,
          ltp: null,
          priceStatus: "UNAVAILABLE",
          dataFreshness: "DATA_INVALID",
          consolidationLifecycleState: "IMPULSE_DETECTED",
          consolidation: { detected: false, state: "INVALID" },
          bullishImpulse: { detected: true, consecutiveBullishCandles: 2, impulseMovePct: 5.0, avgBodyToRangeRatio: 0.8, volumeExpansionRatio: 2.5 },
          retestLifecycle: null,
        },
      ],
      retestCategoryRecords: [
        {
          cycleId: "CYC-UNAVAIL",
          userId: "user-1",
          symbol: "UNAVAILRET",
          direction: "BULLISH",
          state: "RETEST_PENDING",
          breakoutLevel: 100,
          retestToleranceInr: 1,
          currentLtp: null,
          priceStatus: "UNAVAILABLE",
          quoteTimestampIso: null,
          sessionsElapsed: 0,
          sessionsRemaining: 5,
          maxSessions: 5,
        },
      ],
      automatedPaperPositions: {
        openPositions: [{ symbol: "OPENPOS" }],
        closedPositions: [],
      },
    } as never;

    expect(selectQualifiedConsolidations({ scannerSnapshot: snap })).toHaveLength(0);
    expect(selectQualifiedImpulseMoves({ scannerSnapshot: snap })).toHaveLength(0);
    expect(
      buildWaitingForRetestCards({
        pendingRecords: selectPendingRetestRecords({ retestCategoryRecords: (snap as any).retestCategoryRecords }),
      })
    ).toHaveLength(0);
  });
});

