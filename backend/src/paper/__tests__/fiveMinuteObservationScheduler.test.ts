/**
 * Phase 26.2.3 — 5-Minute Observation-Only Scheduler Tests
 */
import { describe, expect, it, vi } from "vitest";
import {
  computeNextNse5mBoundaryMs,
  FIVE_MIN_SCHEDULER_MAX_CONCURRENCY,
  FIVE_MIN_SCHEDULER_MAX_SYMBOLS,
  FiveMinuteObservationScheduler,
} from "../../ai/breakout/FiveMinuteObservationScheduler";
import type { FiveMinuteOhlcvCandle } from "../../ai/breakout/FiveMinuteBreakoutConfirmation";
import { automatedBreakoutPaperTradingEngine } from "../AutomatedBreakoutPaperTradingEngine";

function makePrev20Bars(basePrice = 831): FiveMinuteOhlcvCandle[] {
  const startMs = Date.parse("2026-12-03T04:00:00.000Z");
  const out: FiveMinuteOhlcvCandle[] = [];
  for (let i = 0; i < 20; i++) {
    out.push({
      timestampIso: new Date(startMs + i * 5 * 60_000).toISOString(),
      open: basePrice - 1,
      high: basePrice + 2,
      low: basePrice - 2,
      close: basePrice + 0.5,
      volume: 10_000,
      isComplete: true,
    });
  }
  return out;
}

describe("Phase 26.2.3 — 5-Minute Observation-Only Scheduler", () => {
  const prev20 = makePrev20Bars(831);
  const strongCandle: FiveMinuteOhlcvCandle = {
    timestampIso: "2026-12-03T06:00:00.000Z",
    open: 833,
    high: 840,
    low: 832,
    close: 839,
    volume: 20_000,
    isComplete: true,
  };
  const weakCandle: FiveMinuteOhlcvCandle = {
    timestampIso: "2026-12-03T06:00:00.000Z",
    open: 835.5,
    high: 846,
    low: 834,
    close: 837,
    volume: 20_000,
    isComplete: true,
  };

  it("1. Aligns next tick to completed 5-minute boundary + 15s and prevents duplicate timers on start/stop", () => {
    const t0 = Date.parse("2026-12-03T04:01:20.000Z");
    const next = computeNextNse5mBoundaryMs(t0);
    expect(new Date(next).toISOString()).toBe("2026-12-03T04:05:15.000Z");

    const sched = new FiveMinuteObservationScheduler({
      getEligibleSymbolsImpl: () => [],
    });
    expect(sched.start(t0)).toBe(true);
    expect(sched.start(t0)).toBe(false); // restart/duplicate start guarded
    expect(sched.getStatus().schedulerRunning).toBe(true);
    expect(sched.getStatus().nextScheduledAtIso).toBe("2026-12-03T04:05:15.000Z");

    sched.stop();
    expect(sched.getStatus().schedulerRunning).toBe(false);
    expect(sched.getStatus().nextScheduledAtIso).toBeNull();
  });

  it("2. Skips provider calls outside market hours (weekends/holidays/after-hours)", async () => {
    const fetchSpy = vi.fn();
    const sched = new FiveMinuteObservationScheduler({
      getEligibleSymbolsImpl: () => [{ symbol: "BEL", breakoutLevel: 420 }],
      fetch5mCandlesImpl: fetchSpy as never,
      evaluateMarketSessionImpl: () => ({
        status: "HOLIDAY",
        isMarketOpen: false,
        isTradingDay: false,
        canLabelScanAsLive: false,
        istTimestamp: "2026-12-25T10:00:00+05:30",
        istDate: "2026-12-25",
        istTime: "10:00:00",
        latestCompleted4hBlockSlot: "PREVIOUS_SESSION_PM_135M",
        reason: "Holiday",
      }),
    });

    const res = await sched.runCycle({ nowMs: Date.parse("2026-12-25T04:30:15.000Z") });
    expect(res.executed).toBe(false);
    expect(res.skippedReason).toBe("MARKET_CLOSED");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("3. Enforces strict observation-only mode: records confirmed/weak/duplicate/provider metrics without creating any paper trade", async () => {
    const beforeOpenIds = automatedBreakoutPaperTradingEngine
      .getSnapshot()
      .openPaperPositions.map((p) => p.tradeId);
    const beforeAutoEnabled =
      automatedBreakoutPaperTradingEngine.getSnapshot().autoPaperTradingEnabled;

    let failAttempts = 0;
    const sched = new FiveMinuteObservationScheduler({
      getEligibleSymbolsImpl: () => [
        { symbol: "OBS_STRONG", breakoutLevel: 835 },
        { symbol: "OBS_WEAK", breakoutLevel: 835 },
        { symbol: "OBS_FAIL", breakoutLevel: 500 },
      ],
      evaluateMarketSessionImpl: () => ({
        status: "MARKET_OPEN",
        isMarketOpen: true,
        isTradingDay: true,
        canLabelScanAsLive: true,
        istTimestamp: "2026-12-03T11:30:15+05:30",
        istDate: "2026-12-03",
        istTime: "11:30:15",
        latestCompleted4hBlockSlot: "PREVIOUS_SESSION_PM_135M",
        reason: "Open",
      }),
      fetch5mCandlesImpl: async (sym) => {
        if (sym === "OBS_FAIL") {
          failAttempts += 1;
          throw new Error("HTTP 503");
        }
        return {
          candles5m:
            sym === "OBS_STRONG"
              ? [...prev20, strongCandle]
              : [...prev20, weakCandle],
          currentPrice: sym === "OBS_STRONG" ? 839.25 : 837,
          lastTimestampIso: strongCandle.timestampIso,
          dataFreshness: "FRESH",
        };
      },
    });

    const res1 = await sched.runCycle({
      nowMs: Date.parse("2026-12-03T06:00:15.000Z"),
    });
    expect(res1.executed).toBe(true);
    expect(res1.status.observationOnly).toBe(true);
    expect(res1.status.paperTradeExecutionDisabled).toBe(true);
    expect(res1.status.eligibleSymbolCount).toBe(3);
    expect(res1.status.evaluatedSuccessCount).toBe(2);
    expect(res1.status.freshCount).toBe(2);
    expect(res1.status.confirmed5mCount).toBe(1);
    expect(res1.status.weakOrLowVolumeCount).toBe(1);
    expect(res1.status.providerFailureCount).toBe(1);
    expect(failAttempts).toBe(2); // 1 initial + 1 bounded retry

    // Second cycle with same confirmed 5m candle increments duplicateSignalCount
    const res2 = await sched.runCycle({
      nowMs: Date.parse("2026-12-03T06:05:15.000Z"),
    });
    expect(res2.status.duplicateSignalCount).toBe(1);

    // Verify ZERO paper trades created and Auto Paper Trading unchanged
    const afterOpenIds = automatedBreakoutPaperTradingEngine
      .getSnapshot()
      .openPaperPositions.map((p) => p.tradeId);
    expect(afterOpenIds).toEqual(beforeOpenIds);
    expect(
      automatedBreakoutPaperTradingEngine.getSnapshot().autoPaperTradingEnabled
    ).toBe(beforeAutoEnabled);
  });

  it("4. Caps symbols at 40, enforces max 3 concurrent requests, and prevents overlapping cycles", async () => {
    let active = 0;
    let peak = 0;
    const fiftySymbols = Array.from({ length: 50 }, (_, i) => ({
      symbol: `SYM${i}`,
      breakoutLevel: 100,
    }));

    const sched = new FiveMinuteObservationScheduler({
      getEligibleSymbolsImpl: () => fiftySymbols,
      evaluateMarketSessionImpl: () => ({
        status: "MARKET_OPEN",
        isMarketOpen: true,
        isTradingDay: true,
        canLabelScanAsLive: true,
        istTimestamp: "2026-12-03T11:30:15+05:30",
        istDate: "2026-12-03",
        istTime: "11:30:15",
        latestCompleted4hBlockSlot: "PREVIOUS_SESSION_PM_135M",
        reason: "Open",
      }),
      fetch5mCandlesImpl: async () => {
        active += 1;
        peak = Math.max(peak, active);
        await new Promise((r) => setTimeout(r, 15));
        active -= 1;
        return {
          candles5m: [...prev20, weakCandle],
          currentPrice: 100,
          lastTimestampIso: weakCandle.timestampIso,
          dataFreshness: "FRESH",
        };
      },
    });

    const p1 = sched.runCycle();
    const p2 = sched.runCycle();
    const [r1, r2] = await Promise.all([p1, p2]);

    expect(r1.executed).toBe(true);
    expect(r2.executed).toBe(false);
    expect(r2.skippedReason).toBe("CYCLE_IN_PROGRESS");
    expect(r1.status.eligibleSymbolCount).toBe(FIVE_MIN_SCHEDULER_MAX_SYMBOLS);
    expect(peak).toBeLessThanOrEqual(FIVE_MIN_SCHEDULER_MAX_CONCURRENCY);
    expect(peak).toBeGreaterThanOrEqual(1);
  });
});
