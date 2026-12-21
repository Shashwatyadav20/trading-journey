import { describe, expect, it } from "vitest";
import { BreakoutRetestLifecycleManager } from "../../ai/breakout/BreakoutRetestLifecycleManager";
import { evaluate15mBreakoutConfirmation } from "../../ai/breakout/AIStockPatternAndPaperTradeEngine";
import {
  AutomatedBreakoutPaperTradingEngine,
  InMemoryPhase15StorageAdapter,
} from "../AutomatedBreakoutPaperTradingEngine";
import { PaperTradingOperationsEngine } from "../PaperTradingOperationsEngine";
import { CentralizedRiskManagementEngine } from "../../risk/CentralizedRiskManagementEngine";
import type { Phase20OhlcvCandle } from "../../../../lib/ai/aiStockPatternPhase20Types";
import type { Phase15BreakoutSignalCandidate } from "../../../../lib/paper/automatedBreakoutPaperTypes";

function bar15m(
  timestampIso: string,
  open: number,
  high: number,
  low: number,
  close: number,
  volume: number,
  isComplete = true
): Phase20OhlcvCandle {
  return {
    timestampIso,
    timestampIst: timestampIso,
    open,
    high,
    low,
    close,
    volume,
    isComplete,
  };
}

describe("Phase 26.2.149 — ONEPOINT Retest Confirmation, Hydration Priority & Reclaim Dip Fixes", () => {
  it("1. hydration preserves RETEST_CONFIRMED over older BREAKOUT_WATCH rows returned in updated_at DESC order", async () => {
    const userId = "c79f85e0-3a3b-42f7-82d9-eacd2dda5228";
    const rows = [
      {
        id: "r-failed",
        user_id: userId,
        cycle_id: "BRK-ONEPOINT-BULLISH-2026-12-21T03:45:00.000Z-95.82",
        symbol: "ONEPOINT",
        direction: "BULLISH",
        state: "RETEST_FAILED",
        breakout_level: 95.82,
        retest_tolerance_inr: 0.38,
        breakout_confirmed_at: "2026-12-21T03:45:00+00:00",
        breakout_confirmed_session_date_ist: "2026-12-21",
        failed_at: "2026-12-21T04:15:00+00:00",
        sessions_elapsed: 0,
        sessions_remaining: 5,
        max_sessions: 5,
        version: 2,
        updated_at: "2026-12-21T05:04:06.268+00:00",
      },
      {
        id: "r-confirmed",
        user_id: userId,
        cycle_id: "BRK-ONEPOINT-BULLISH-2026-12-21T04:00:00.000Z-95.47",
        symbol: "ONEPOINT",
        direction: "BULLISH",
        state: "RETEST_CONFIRMED",
        breakout_level: 95.47,
        retest_tolerance_inr: 0.38,
        breakout_confirmed_at: "2026-12-21T04:00:00+00:00",
        breakout_confirmed_session_date_ist: "2026-12-21",
        retest_touched_at: "2026-12-21T04:15:00+00:00",
        retest_confirmed_at: "2026-12-21T04:30:00+00:00",
        confirmation_reason:
          "Requires a completed candle close >= ₹95.57. [brkVol=2.40,brkVolOk=true]",
        retest_reason: "Bullish retest held ₹95.47.",
        sessions_elapsed: 0,
        sessions_remaining: 5,
        max_sessions: 5,
        version: 15,
        updated_at: "2026-12-21T05:01:19.317+00:00",
      },
      {
        id: "r-watch",
        user_id: userId,
        cycle_id: "WATCH-ONEPOINT-BULLISH",
        symbol: "ONEPOINT",
        direction: "BULLISH",
        state: "BREAKOUT_WATCH",
        breakout_level: 95.47,
        retest_tolerance_inr: 0.38,
        sessions_elapsed: 0,
        sessions_remaining: 5,
        max_sessions: 5,
        version: 1,
        updated_at: "2026-12-18T09:24:10.53+00:00",
      },
    ];

    const mockSb = {
      from: () => {
        const chain: any = {
          select: () => chain,
          order: () => chain,
          eq: async () => ({ data: rows, error: null }),
        };
        return chain;
      },
    };

    const mgr = new BreakoutRetestLifecycleManager(() => mockSb as any);
    const hyd = await mgr.hydrateFromSupabaseAsync(
      userId,
      "2026-12-21T05:05:00.000Z"
    );

    expect(hyd.hydrated).toBe(true);
    expect(mgr.hasActivePendingSymbol("ONEPOINT")).toBe(true);
    const active = mgr
      .getCategoryViews(userId)
      .retestCategory.find((r) => r.symbol === "ONEPOINT");
    expect(active).toBeDefined();
    expect(active?.state).toBe("RETEST_CONFIRMED");
    expect(active?.cycleId).toBe(
      "BRK-ONEPOINT-BULLISH-2026-12-21T04:00:00.000Z-95.47"
    );
    expect(active?.breakoutVolumeRatio).toBe(2.4);
  });

  it("2. persists atomic RPC rejections (e.g. PER_TRADE_RISK_EXCEEDED) into activeSignals and lifecycleEvents", async () => {
    const paperOps = new PaperTradingOperationsEngine({
      autoRecoverOnInit: false,
      storage: { loadSnapshot: () => null, saveSnapshot: () => undefined } as never,
      startingCapitalInr: 1_000_000,
    });
    const riskEngine = new CentralizedRiskManagementEngine({
      paperEngine: paperOps,
      autoLoadOnInit: false,
      storage: { loadState: () => null, saveState: () => undefined } as never,
    });
    const memStorage = new InMemoryPhase15StorageAdapter() as InMemoryPhase15StorageAdapter & {
      createPaperTradeAtomic?: () => Promise<{ ok: boolean; reason: string }>;
    };
    memStorage.createPaperTradeAtomic = async () => ({
      ok: false,
      reason: "PER_TRADE_RISK_EXCEEDED",
    });

    const engine = new AutomatedBreakoutPaperTradingEngine({
      paperEngine: paperOps,
      riskEngine,
      autoPaperTradingEnabled: true,
      entriesPaused: false,
      storage: memStorage,
      autoRecoverOnInit: false,
    });

    const nowIso = "2026-12-21T05:01:00.000Z";
    const candidate: Phase15BreakoutSignalCandidate = {
      signalId:
        "P20-RET-user-1-ONEPOINT-BRK-ONEPOINT-BULLISH-2026-12-21T04:00:00.000Z-95.47-2026-12-21T04:30:00+00:00",
      ownerUserId: "user-1",
      symbol: "ONEPOINT",
      companyName: "One Point One Solutions Ltd",
      exchange: "NSE",
      sector: "INDUSTRIALS",
      strategyName: "Strategy 03 4H BULLISH_RETEST",
      side: "LONG",
      breakoutTriggerPrice: 95.47,
      currentMarketPrice: 97.06,
      executionPrice: 97.06,
      entryPriceSource: "COMPLETED_BREAKOUT_CANDLE_CLOSE",
      confirmationTimestampIso: "2026-12-21T04:30:00+00:00",
      quoteTimestampIso: nowIso,
      dataTimestampIso: nowIso,
      candleCompleted: true,
      volumeConfirmed: true,
      volumeRatio: 2.4,
      breakoutVolumeRatio: 2.4,
      breakoutVolumeConfirmed: true,
      consolidationTier: "TIGHT",
      consolidationRangePct: 3.5,
      consolidationLow: 92.16,
      consolidationHigh: 95.47,
      structuralStopLoss: 92.16,
      strategyTargetPrice: 106.86,
      dataFreshness: "FRESH",
      dataAgeSeconds: 10,
    };

    const res = await engine.processBreakoutSignalAutomaticallyAsync(
      candidate,
      nowIso
    );

    expect(res.executed).toBe(false);
    expect(res.stage).toBe("RISK_REJECTED");
    expect(res.rejectionReason).toBe("PER_TRADE_RISK_EXCEEDED");

    const snap = engine.getSnapshot(nowIso);
    const savedSig = snap.activeBreakoutSignals.find(
      (s) => s.symbol === "ONEPOINT"
    );
    expect(savedSig).toBeDefined();
    expect(savedSig?.currentStage).toBe("RISK_REJECTED");
    expect(savedSig?.statusReason).toBe("PER_TRADE_RISK_EXCEEDED");
    expect(
      snap.lifecycleEvents.some(
        (e) =>
          e.symbol === "ONEPOINT" &&
          e.stage === "RISK_REJECTED" &&
          e.detail === "PER_TRADE_RISK_EXCEEDED"
      )
    ).toBe(true);
    expect(snap.safetyInvariants.liveTrading).toBe(false);
    expect(snap.safetyInvariants.brokerExecution).toBe(false);
    expect(snap.safetyInvariants.realBrokerOrders).toBe(0);
  });

  it("3. reclaimed 15m breakout (04:00Z -> dip 04:15Z -> reclaim 04:30Z -> live ₹97.40) does NOT fail on superseded dip", () => {
    const candles15m = [
      bar15m("2026-12-21T03:45:00.000Z", 94.27, 94.75, 93.79, 94.75, 96_706),
      bar15m("2026-12-21T04:00:00.000Z", 94.72, 96.08, 94.65, 96.01, 381_447),
      bar15m("2026-12-21T04:15:00.000Z", 96.01, 96.87, 95.19, 95.26, 319_722),
      bar15m("2026-12-21T04:30:00.000Z", 95.4, 97.39, 95.4, 97.06, 456_967),
      bar15m("2026-12-21T04:45:00.000Z", 97.05, 97.6, 96.72, 97.58, 362_208),
      bar15m("2026-12-21T05:00:00.000Z", 97.57, 97.75, 97.26, 97.65, 168_412),
    ];

    // Part A: evaluate15mBreakoutConfirmation selects the fresh reclaim bar (04:30Z), not the failed 04:00Z spike
    const res15m = evaluate15mBreakoutConfirmation({
      symbol: "ONEPOINT",
      direction: "BULLISH",
      breakoutLevel: 95.82,
      setupState: "BREAKOUT_READY",
      candles15m,
      candles15mFreshness: "FRESH",
    });
    expect(res15m.confirmed).toBe(true);
    expect(res15m.confirmationTimestampIso).toBe("2026-12-21T04:30:00.000Z");
    expect(res15m.triggerClose).toBe(97.06);

    // Part B: Even if lifecycle manager receives the earlier 04:00Z timestamp on initial backfill,
    // the superseded 04:15Z dip (95.26) must NOT fail the cycle while live price holds at ₹97.40
    const mgr = new BreakoutRetestLifecycleManager();
    const lc = mgr.evaluate({
      symbol: "ONEPOINT",
      direction: "BULLISH",
      breakoutLevel: 95.82,
      isBreakoutConfirmed: true,
      breakoutConfirmedAtIso: "2026-12-21T04:00:00.000Z",
      candles: candles15m,
      currentLtp: 97.4,
      priceStatus: "DELAYED",
      quoteTimestampIso: "2026-12-21T05:03:00.000Z",
      nowIso: "2026-12-21T05:03:00.000Z",
    });
    expect(lc.state).not.toBe("RETEST_FAILED");
    expect(lc.state).toBe("RETEST_CONFIRMED");
  });

  it("4. genuine failed breakout (no reclaim above breakout level) still transitions to RETEST_FAILED", () => {
    const candles = [
      bar15m("2026-12-21T04:00:00.000Z", 94.72, 96.08, 94.65, 96.01, 381_447),
      bar15m("2026-12-21T04:15:00.000Z", 96.01, 96.2, 95.1, 95.26, 319_722),
      bar15m("2026-12-21T04:30:00.000Z", 95.25, 95.5, 94.8, 94.9, 210_000),
    ];
    const mgr = new BreakoutRetestLifecycleManager();
    const lc = mgr.evaluate({
      symbol: "ONEPOINT_FAIL",
      direction: "BULLISH",
      breakoutLevel: 95.82,
      isBreakoutConfirmed: true,
      breakoutConfirmedAtIso: "2026-12-21T04:00:00.000Z",
      candles,
      currentLtp: 94.9,
      priceStatus: "DELAYED",
      quoteTimestampIso: "2026-12-21T04:45:00.000Z",
      nowIso: "2026-12-21T04:45:00.000Z",
    });
    expect(lc.state).toBe("RETEST_FAILED");
  });
});
