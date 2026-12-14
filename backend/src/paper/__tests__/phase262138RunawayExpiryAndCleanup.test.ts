import { describe, expect, it } from "vitest";
import { BreakoutRetestLifecycleManager } from "../../ai/breakout/BreakoutRetestLifecycleManager";
import { selectPendingRetestRecords } from "../../../../lib/ai/waitingForRetestHelpers";

describe("Phase 26.2.138 — Post-Breakout 3% Run-Away Expiry & SKFINDUS Cleanup", () => {
  it("1. Expires SKFINDUS when hydrated as RETEST_EXPIRED so it is excluded from Waiting for Retest", async () => {
    const mgr = new BreakoutRetestLifecycleManager(
      () =>
        ({
          from: () => ({
            select: () => ({
              eq: async () => ({
                data: [
                  {
                    cycle_id: "BRK-SKFINDUS-BULLISH-2026-12-09T04:45:00.000Z-2780",
                    user_id: "c79f85e0-3a3b-42f7-82d9-eacd2dda5228",
                    symbol: "SKFINDUS",
                    direction: "BULLISH",
                    state: "RETEST_EXPIRED",
                    breakout_level: 2780,
                    retest_tolerance_inr: 20.39,
                    breakout_confirmed_at: "2026-12-09T04:45:00.000Z",
                    breakout_confirmed_session_date_ist: "2026-12-09",
                    expired_at: "2026-12-14T09:40:17.000Z",
                    expiry_reason:
                      "Operator cleanup: removed stale SKFINDUS lifecycle from Waiting for Retest",
                    sessions_elapsed: 1,
                    sessions_remaining: 4,
                    max_sessions: 5,
                    version: 10,
                    updated_at: "2026-12-14T09:40:17.000Z",
                  },
                ],
                error: null,
              }),
            }),
          }),
        }) as never
    );

    await mgr.hydrateFromSupabaseAsync("c79f85e0-3a3b-42f7-82d9-eacd2dda5228");
    const views = mgr.getCategoryViews("c79f85e0-3a3b-42f7-82d9-eacd2dda5228");
    expect(views.retestCategory.some((r) => r.symbol === "SKFINDUS")).toBe(false);
    expect(mgr.hasActivePendingSymbol("SKFINDUS")).toBe(false);
  });

  it("2. Automatically expires RETEST_PENDING when post-breakout price moves >= 3.0% above breakoutLevel", () => {
    const mgr = new BreakoutRetestLifecycleManager();
    // 1. Breakout confirmed at 1000.00
    const initial = mgr.evaluate({
      symbol: "RUNAWAY",
      direction: "BULLISH",
      breakoutLevel: 1000,
      isBreakoutConfirmed: true,
      breakoutConfirmedAtIso: "2026-12-14T04:00:00.000Z",
      candles: [
        {
          timestampIso: "2026-12-14T03:45:00.000Z",
          open: 990,
          high: 1002,
          low: 988,
          close: 998,
          volume: 100_000,
          isComplete: true,
        },
        {
          timestampIso: "2026-12-14T04:00:00.000Z",
          open: 998,
          high: 1010,
          low: 997,
          close: 1008,
          volume: 150_000,
          isComplete: true,
        },
      ],
      currentLtp: 1008,
      priceStatus: "DELAYED",
      quoteTimestampIso: "2026-12-14T04:00:00.000Z",
      nowIso: "2026-12-14T04:00:00.000Z",
    });
    expect(initial.state).toBe("RETEST_PENDING");

    // 2. Price runs up to 1032 (+3.2% >= 3.0%) without retesting -> RETEST_EXPIRED
    const runaway = mgr.evaluate({
      symbol: "RUNAWAY",
      direction: "BULLISH",
      breakoutLevel: 1000,
      isBreakoutConfirmed: false,
      candles: [
        {
          timestampIso: "2026-12-14T04:15:00.000Z",
          open: 1008,
          high: 1032,
          low: 1007,
          close: 1030,
          volume: 120_000,
          isComplete: true,
        },
      ],
      currentLtp: 1030,
      priceStatus: "DELAYED",
      quoteTimestampIso: "2026-12-14T04:15:00.000Z",
      nowIso: "2026-12-14T04:15:00.000Z",
    });

    expect(runaway.state).toBe("RETEST_EXPIRED");
    expect(runaway.expiryReason).toContain("POST_BREAKOUT_RUNAWAY_3PCT");
    expect(runaway.maxPostBreakoutMovePct).toBeGreaterThanOrEqual(3.0);
    expect(mgr.hasActivePendingSymbol("RUNAWAY")).toBe(false);
  });

  it("3. Allows normal retest within < 3.0% move past breakoutLevel to confirm RETEST_CONFIRMED", () => {
    const mgr = new BreakoutRetestLifecycleManager();
    mgr.evaluate({
      symbol: "NORMAL",
      direction: "BULLISH",
      breakoutLevel: 1000,
      isBreakoutConfirmed: true,
      breakoutConfirmedAtIso: "2026-12-14T04:00:00.000Z",
      candles: [
        {
          timestampIso: "2026-12-14T03:45:00.000Z",
          open: 990,
          high: 1002,
          low: 988,
          close: 998,
          volume: 100_000,
          isComplete: true,
        },
        {
          timestampIso: "2026-12-14T04:00:00.000Z",
          open: 998,
          high: 1015,
          low: 997,
          close: 1012,
          volume: 150_000,
          isComplete: true,
        },
      ],
      currentLtp: 1012,
      priceStatus: "DELAYED",
      quoteTimestampIso: "2026-12-14T04:00:00.000Z",
      nowIso: "2026-12-14T04:00:00.000Z",
    });

    // Pulls back from +1.5% (< 3.0%) into retest zone [996, 1004] and closes green above 1000
    const confirmed = mgr.evaluate({
      symbol: "NORMAL",
      direction: "BULLISH",
      breakoutLevel: 1000,
      isBreakoutConfirmed: false,
      candles: [
        {
          timestampIso: "2026-12-14T04:15:00.000Z",
          open: 1002,
          high: 1015,
          low: 999,
          close: 1006,
          volume: 110_000,
          isComplete: true,
        },
      ],
      currentLtp: 1006,
      priceStatus: "DELAYED",
      quoteTimestampIso: "2026-12-14T04:15:00.000Z",
      nowIso: "2026-12-14T04:15:00.000Z",
    });

    expect(confirmed.state).toBe("RETEST_CONFIRMED");
    expect(confirmed.maxPostBreakoutMovePct).toBeLessThan(3.0);
  });

  it("4. Expires RETEST_CONFIRMED when price runs >= 3.0% past breakoutLevel without an open trade, and excludes terminal records in selectPendingRetestRecords", async () => {
    const mgr = new BreakoutRetestLifecycleManager();
    mgr.evaluate({
      symbol: "ASTERDM",
      direction: "BULLISH",
      breakoutLevel: 1000,
      isBreakoutConfirmed: true,
      breakoutConfirmedAtIso: "2026-12-14T04:00:00.000Z",
      candles: [
        {
          timestampIso: "2026-12-14T03:45:00.000Z",
          open: 990,
          high: 1002,
          low: 988,
          close: 998,
          volume: 100_000,
          isComplete: true,
        },
        {
          timestampIso: "2026-12-14T04:00:00.000Z",
          open: 998,
          high: 1012,
          low: 997,
          close: 1008,
          volume: 150_000,
          isComplete: true,
        },
        {
          timestampIso: "2026-12-14T04:15:00.000Z",
          open: 1002,
          high: 1015,
          low: 999,
          close: 1006,
          volume: 110_000,
          isComplete: true,
        },
      ],
      currentLtp: 1006,
      priceStatus: "DELAYED",
      quoteTimestampIso: "2026-12-14T04:15:00.000Z",
      nowIso: "2026-12-14T04:15:00.000Z",
    });

    // Now price runs +3.5% above 1000 while RETEST_CONFIRMED without an open trade -> RETEST_EXPIRED
    const expired = mgr.evaluate({
      symbol: "ASTERDM",
      direction: "BULLISH",
      breakoutLevel: 1000,
      isBreakoutConfirmed: false,
      candles: [
        {
          timestampIso: "2026-12-14T04:30:00.000Z",
          open: 1006,
          high: 1035,
          low: 1005,
          close: 1033,
          volume: 120_000,
          isComplete: true,
        },
      ],
      currentLtp: 1035,
      priceStatus: "DELAYED",
      quoteTimestampIso: "2026-12-14T04:30:00.000Z",
      nowIso: "2026-12-14T04:30:00.000Z",
    });

    expect(expired.state).toBe("RETEST_EXPIRED");
    expect(expired.expiryReason).toContain("POST_BREAKOUT_RUNAWAY_3PCT");

    const selected = selectPendingRetestRecords({
      retestCategoryRecords: [expired],
      evaluatedStocks: [
        {
          symbol: "SKFINDUS",
          retestLifecycle: {
            ...expired,
            cycleId: "BRK-SKFINDUS-OLD",
            symbol: "SKFINDUS",
            state: "RETEST_PENDING",
            expiredAtIso: "2026-12-14T09:40:17.000Z",
          },
        } as never,
      ],
    });
    expect(selected.length).toBe(0);
  });
});

