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

  it("expires retest lifecycle on historical post-breakout spike >= 3.0% even after pulling back", async () => {
    const mgr = new BreakoutRetestLifecycleManager();
    const record = mgr.evaluate({
      symbol: "OPTIEMUS",
      userId: "user-1",
      direction: "BULLISH",
      breakoutLevel: 787.5,
      stopLossPrice: 740,
      targetPrice: 882.5,
      isBreakoutConfirmed: true,
      breakoutConfirmedAtIso: "2026-12-09T04:00:00.000Z",
      currentLtp: 792.0,
      priceStatus: "LIVE",
      quoteTimestampIso: "2026-12-09T04:15:00.000Z",
      breakoutVolumeRatio: 2.1,
      breakoutVolumeConfirmed: true,
      candles: [],
      nowIso: "2026-12-09T04:15:00.000Z",
    });
    expect(record.state).toBe("RETEST_PENDING");

    // Subsequent historical candle spiked to ₹908.95 (+15.42%), then pulled back to ₹738.85
    const updated = mgr.evaluate({
      symbol: "OPTIEMUS",
      userId: "user-1",
      direction: "BULLISH",
      breakoutLevel: 787.5,
      stopLossPrice: 740,
      targetPrice: 882.5,
      isBreakoutConfirmed: false,
      currentLtp: 738.85,
      priceStatus: "LIVE",
      quoteTimestampIso: "2026-12-15T06:00:00.000Z",
      candles: [
        {
          timestampIso: "2026-12-10T05:00:00.000Z",
          timestampIst: "2026-12-10T10:30:00+05:30",
          open: 795,
          high: 908.95,
          low: 790,
          close: 885,
          volume: 100000,
          isComplete: true,
        },
        {
          timestampIso: "2026-12-15T05:45:00.000Z",
          timestampIst: "2026-12-15T11:15:00+05:30",
          open: 750,
          high: 752,
          low: 736,
          close: 738.85,
          volume: 40000,
          isComplete: true,
        },
      ],
      nowIso: "2026-12-15T06:00:00.000Z",
    });

    expect(updated.state).toBe("RETEST_EXPIRED");
    expect(updated.expiryReason).toContain("POST_BREAKOUT_RUNAWAY_3PCT");
    expect(mgr.hasActivePendingSymbol("OPTIEMUS")).toBe(false);
    expect(
      selectPendingRetestRecords({ retestCategoryRecords: [updated] })
    ).toHaveLength(0);
  });

  it("invalidates Waiting for Retest on >= 2.0% drop below breakoutLevel and allows Consolidation re-evaluation", async () => {
    const mgr = new BreakoutRetestLifecycleManager();
    const initial = mgr.evaluate({
      symbol: "RAINBOW",
      userId: "user-1",
      direction: "BULLISH",
      breakoutLevel: 1366.9,
      stopLossPrice: 1310,
      targetPrice: 1480.7,
      isBreakoutConfirmed: true,
      breakoutConfirmedAtIso: "2026-12-10T05:00:00.000Z",
      currentLtp: 1370.0,
      priceStatus: "LIVE",
      quoteTimestampIso: "2026-12-10T05:15:00.000Z",
      breakoutVolumeRatio: 1.8,
      breakoutVolumeConfirmed: true,
      candles: [],
      nowIso: "2026-12-10T05:15:00.000Z",
    });
    expect(initial.state).toBe("RETEST_PENDING");

    // Price drops -2.80% below breakout level (₹1,328.70 <= ₹1,366.90 * 0.98)
    const failed = mgr.evaluate({
      symbol: "RAINBOW",
      userId: "user-1",
      direction: "BULLISH",
      breakoutLevel: 1366.9,
      stopLossPrice: 1310,
      targetPrice: 1480.7,
      isBreakoutConfirmed: false,
      currentLtp: 1328.7,
      priceStatus: "LIVE",
      quoteTimestampIso: "2026-12-15T06:00:00.000Z",
      candles: [
        {
          timestampIso: "2026-12-15T05:45:00.000Z",
          timestampIst: "2026-12-15T11:15:00+05:30",
          open: 1345,
          high: 1348,
          low: 1326,
          close: 1328.7,
          volume: 55000,
          isComplete: true,
        },
      ],
      nowIso: "2026-12-15T06:00:00.000Z",
    });

    expect(failed.state).toBe("RETEST_FAILED");
    expect(failed.failureReason).toContain("FAILED_BREAKOUT_BELOW_ZONE");
    expect(mgr.hasActivePendingSymbol("RAINBOW")).toBe(false);

    // Also verify UI helper immediately filters out any stale RETEST_PENDING record if LTP <= breakoutLevel * 0.98
    expect(
      selectPendingRetestRecords({
        retestCategoryRecords: [
          {
            ...failed,
            state: "RETEST_PENDING",
            failedAtIso: null,
            currentLtp: 1328.7,
          },
        ],
      })
    ).toHaveLength(0);

    // Once invalidated from Waiting for Retest, a valid sideways base below ₹1,366.90 qualifies for Consolidation
    const snap = {
      evaluatedStocks: [
        {
          symbol: "RAINBOW",
          companyName: "Rainbow Childrens",
          exchange: "NSE",
          currentPrice: 1328.7,
          ltp: 1328.7,
          priceStatus: "LIVE",
          dataFreshness: "FRESH",
          consolidationLifecycleState: "CONSOLIDATION_VALID",
          consolidation: {
            detected: true,
            state: "VALID",
            consolidationHigh: 1345,
            consolidationLow: 1312,
            consolidationStartTimestampIso: "2026-12-11T04:00:00.000Z",
            consolidationEndTimestampIso: "2026-12-15T06:00:00.000Z",
            candleCount: 5,
            rangePct: 2.5,
          },
          bullishImpulse: {
            detected: false,
            consecutiveBullishCandles: 0,
            impulseMovePct: 0,
            avgBodyToRangeRatio: 0,
            volumeExpansionRatio: 0,
          },
          retestLifecycle: null,
        },
      ],
      retestCategoryRecords: [failed],
      automatedPaperPositions: { openPositions: [], closedPositions: [] },
    } as never;

    const consolidations = selectQualifiedConsolidations({ scannerSnapshot: snap });
    expect(consolidations).toHaveLength(1);
    expect(consolidations[0].symbol).toBe("RAINBOW");
  });

  it("immediately re-evaluates a symbol into Consolidation when its retest lifecycle transitions to RETEST_FAILED", async () => {
    const lifecycleMgr = new BreakoutRetestLifecycleManager();
    const engine = new AIStockPatternAndPaperTradeEngine({
      lifecycleManager: lifecycleMgr,
      autoPaperTradeEnabled: false,
    });

    // 1. Seed an active RETEST_PENDING lifecycle at breakoutLevel ₹1,366.90
    lifecycleMgr.evaluate({
      symbol: "RETESTFAIL",
      userId: "user-1",
      direction: "BULLISH",
      breakoutLevel: 1366.9,
      stopLossPrice: 1310,
      targetPrice: 1480.7,
      isBreakoutConfirmed: true,
      breakoutConfirmedAtIso: "2026-12-10T05:00:00.000Z",
      currentLtp: 1370.0,
      priceStatus: "LIVE",
      quoteTimestampIso: "2026-12-10T05:15:00.000Z",
      breakoutVolumeRatio: 1.8,
      breakoutVolumeConfirmed: true,
      candles: [],
      nowIso: "2026-12-10T05:15:00.000Z",
    });
    expect(lifecycleMgr.hasActivePendingSymbol("RETESTFAIL")).toBe(true);

    // 2. Price drops >= 2.0% below ₹1,366.90 while forming a fresh 3-day sideways base below ₹1,345
    const freshBaseCandles: Phase20OhlcvCandle[] = [
      // Quiet pre-impulse base
      bar("2026-12-10T08:00:00.000Z", 1265, 1272, 1260, 1268, 40_000),
      bar("2026-12-11T04:00:00.000Z", 1268, 1274, 1262, 1270, 38_000),
      bar("2026-12-11T08:00:00.000Z", 1270, 1275, 1264, 1271, 35_000),
      // 2-candle bullish impulse (1271 -> 1326, +4.3%, high RVOL)
      bar("2026-12-12T04:00:00.000Z", 1272, 1300, 1270, 1298, 160_000),
      bar("2026-12-12T08:00:00.000Z", 1298, 1328, 1296, 1326, 180_000),
      // 4-candle tight sideways consolidation across Dec 13–15 below old ₹1,366.90 breakout
      bar("2026-12-13T04:00:00.000Z", 1326, 1335, 1316, 1322, 42_000),
      bar("2026-12-14T04:00:00.000Z", 1322, 1334, 1318, 1328, 36_000),
      bar("2026-12-14T08:00:00.000Z", 1328, 1336, 1319, 1325, 34_000),
      bar("2026-12-15T04:00:00.000Z", 1325, 1333, 1317, 1327, 32_000),
    ];

    const res = await engine.evaluateStockAndOptionallyTriggerPaperTradeAsync(
      {
        symbol: "RETESTFAIL",
        companyName: "Retest Fail Ltd",
        exchange: "NSE",
        expectedSymbol: "RETESTFAIL",
        expectedExchange: "NSE",
        userId: "user-1",
        requireDurableLifecyclePersistence: false,
        currentPrice: 1327,
        priceStatus: "LIVE",
        dataFreshness: "FRESH",
        candles: freshBaseCandles,
      },
      "2026-12-15T06:00:00.000Z"
    );

    expect(lifecycleMgr.hasActivePendingSymbol("RETESTFAIL")).toBe(false);
    expect(["CONSOLIDATION_VALID", "BREAKOUT_READY"]).toContain(
      res.record.consolidationLifecycleState
    );

    const snap = engine.getSnapshot("2026-12-15T06:00:00.000Z", {
      includeAllUniverseStocks: true,
      userId: "user-1",
    });
    const pendingRetest = selectPendingRetestRecords({
      retestCategoryRecords: snap.retestCategoryRecords,
      evaluatedStocks: snap.evaluatedStocks,
      userId: "user-1",
    });
    expect(pendingRetest.map((r) => r.symbol)).not.toContain("RETESTFAIL");

    const consolidations = selectQualifiedConsolidations({
      scannerSnapshot: snap,
      userId: "user-1",
    });
    expect(consolidations.map((c) => c.symbol)).toContain("RETESTFAIL");
  });
});

