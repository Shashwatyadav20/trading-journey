import fs from "node:fs";
import path from "node:path";
import { describe, it, expect, beforeEach } from "vitest";
import {
  NseMarketDataRefreshEngine,
  getSingletonNseMarketDataRefreshEngine,
  resetSingletonNseMarketDataRefreshEngineForTests,
} from "../../market/NseMarketDataRefreshEngine";
import { buildCanonicalNseQuoteFromYahooMeta } from "../../market/canonicalNsePrice";

function makeQuote(symbol: string, ltp: number, nowMs: number) {
  const sec = Math.floor((nowMs - 30_000) / 1000);
  const canonicalQuote = buildCanonicalNseQuoteFromYahooMeta({
    requestedSymbol: symbol,
    meta: {
      symbol: `${symbol}.NS`,
      exchangeName: "NSI",
      currency: "INR",
      regularMarketPrice: ltp,
      regularMarketTime: sec,
      exchangeDataDelayedBy: 15,
    },
    candleClose: ltp - 1,
    nowMs,
  });
  return {
    candles: [
      {
        timestampIso: new Date((sec - 3600) * 1000).toISOString(),
        open: ltp - 2,
        high: ltp + 1,
        low: ltp - 3,
        close: ltp - 1,
        volume: 10_000,
        isComplete: true,
        timeframe: "4H" as const,
      },
    ],
    currentPrice: canonicalQuote.ltp,
    lastTimestampIso: canonicalQuote.quoteTimestampIso,
    canonicalQuote,
  };
}

describe("Phase 26.2.60 — NSE Market Data Scheduler Integration & Starvation Prevention (11 Tests)", () => {
  beforeEach(() => {
    resetSingletonNseMarketDataRefreshEngineForTests();
  });

  it("1. Startup and shutdown lifecycle respects explicit enable flag and cleans up timer", () => {
    const engine = new NseMarketDataRefreshEngine();
    const disabled = engine.startScheduler({ enabled: false });
    expect(disabled.started).toBe(false);
    expect(engine.isSchedulerActive()).toBe(false);

    const started = engine.startScheduler({ enabled: true, intervalMs: 60_000 });
    expect(started.started).toBe(true);
    expect(engine.isSchedulerActive()).toBe(true);

    engine.stopScheduler();
    expect(engine.isSchedulerActive()).toBe(false);
  });

  it("2. Single scheduler instance prevents duplicate instances and duplicate timers", () => {
    const s1 = getSingletonNseMarketDataRefreshEngine({
      getUniverseSymbols: () => ["RAYMOND"],
    });
    const s2 = getSingletonNseMarketDataRefreshEngine({
      getUniverseSymbols: () => ["INFY"],
    });
    expect(s1).toBe(s2);

    const first = s1.startScheduler({ enabled: true, intervalMs: 60_000 });
    const second = s2.startScheduler({ enabled: true, intervalMs: 60_000 });
    expect(first.started).toBe(true);
    expect(second.started).toBe(false);
    expect(second.reason).toBe("ALREADY_STARTED");
    s1.stopScheduler();
  });

  it("3. Restart recovery restores refreshCursor, staleCursor, and cyclesCompleted", async () => {
    const fakeSb = {
      from: (table: string) => ({
        select: () =>
          table === "ai_market_data_refresh_state"
            ? {
                eq: () => ({
                  maybeSingle: async () => ({
                    data: {
                      id: "GLOBAL_NSE",
                      refresh_cursor: 125,
                      stale_cursor: 75,
                      cycles_completed: 2,
                    },
                    error: null,
                  }),
                }),
              }
            : Promise.resolve({ data: [], error: null }),
      }),
    };

    const engine = new NseMarketDataRefreshEngine({
      getSupabaseClient: () => fakeSb as never,
      getUniverseSymbols: () => Array.from({ length: 200 }, (_, i) => `S${i}`),
    });
    const res = await engine.hydrateStateAsync();
    expect(res.hydrated).toBe(true);
    expect(engine.getTelemetry().refreshCursor).toBe(125);
    expect(engine.getTelemetry().staleCursor).toBe(75);
    expect(engine.getTelemetry().cyclesCompleted).toBe(2);
  });

  it("4. Stale cursor progresses across batches instead of restarting at index 0", async () => {
    const nowMs = Date.parse("2026-12-08T05:00:00.000Z");
    const universe = ["S0", "S1", "S2", "S3"];
    const engine = new NseMarketDataRefreshEngine({
      config: { batchSize: 2, concurrency: 1, minRequestSpacingMs: 0, maxRetries: 0 },
      getUniverseSymbols: () => universe,
      fetcher: async (sym) => makeQuote(sym, 100, nowMs),
    });

    for (const sym of universe) {
      engine.seedExistingSnapshotForTests({
        symbol: sym,
        companyName: sym,
        exchange: "NSE",
        sector: null,
        currentPrice: 90,
        dataTimestampIso: "2026-11-27T07:45:00.000Z",
        dataFreshness: "STALE",
        priorityScore: null,
        aiConvictionScore: null,
        candles: [],
        sourceProvider: "YAHOO_FINANCE_NSE",
        lastScannedAtIso: "2026-11-27T07:45:00.000Z",
      });
    }

    const b1 = await engine.runBatchAsync({ nowMs });
    expect(b1.processedSymbols).toEqual(["S0", "S1"]);
    expect(b1.telemetry.staleCursor).toBe(2);

    const b2 = await engine.runBatchAsync({ nowMs });
    expect(b2.processedSymbols).toEqual(["S2", "S3"]);
    expect(b2.telemetry.staleCursor).toBe(0);
  });

  it("5. Failed-symbol backoff caps at configurable maxBackoffMs", async () => {
    const nowMs = Date.parse("2026-12-08T05:00:00.000Z");
    const engine = new NseMarketDataRefreshEngine({
      config: {
        minRequestSpacingMs: 0,
        maxRetries: 0,
        baseBackoffMs: 1000,
        maxBackoffMs: 15_000,
      },
      fetcher: async () => {
        throw new Error("429 Too Many Requests");
      },
    });

    for (let i = 0; i < 6; i++) {
      await engine.refreshSingleSymbolAsync("BADSYM", nowMs);
    }
    const meta = engine.getSymbolMeta("BADSYM");
    expect(meta?.consecutiveFailures).toBe(6);
    const retryDelay = Date.parse(meta!.nextRetryAtIso!) - nowMs;
    expect(retryDelay).toBe(15_000);
  });

  it("6. Failure isolation & no starvation: permanently failing symbol is skipped during cooldown while later stale symbols refresh", async () => {
    const nowMs = Date.parse("2026-12-08T05:00:00.000Z");
    const universe = ["PERMFAIL", "STALEA", "STALEB"];
    const engine = new NseMarketDataRefreshEngine({
      config: {
        batchSize: 2,
        concurrency: 1,
        minRequestSpacingMs: 0,
        maxRetries: 0,
        baseBackoffMs: 60_000,
        maxBackoffMs: 300_000,
      },
      getUniverseSymbols: () => universe,
      fetcher: async (sym) => {
        if (sym === "PERMFAIL") throw new Error("Permanent failure");
        return makeQuote(sym, 244.49, nowMs);
      },
    });

    for (const sym of universe) {
      engine.seedExistingSnapshotForTests({
        symbol: sym,
        companyName: sym,
        exchange: "NSE",
        sector: null,
        currentPrice: 200,
        dataTimestampIso: "2026-11-27T07:45:00.000Z",
        dataFreshness: "STALE",
        priorityScore: null,
        aiConvictionScore: null,
        candles: [],
        sourceProvider: "YAHOO_FINANCE_NSE",
        lastScannedAtIso: "2026-11-27T07:45:00.000Z",
      });
    }

    // Batch 1: PERMFAIL fails (enters 60s cooldown) + STALEA refreshes
    const b1 = await engine.runBatchAsync({ nowMs });
    expect(b1.processedSymbols).toEqual(["PERMFAIL", "STALEA"]);
    expect(engine.getSnapshot("STALEA")?.dataFreshness).toBe("FRESH");

    // Batch 2 (10s later): PERMFAIL is skipped via cooldown, STALEB refreshes cleanly
    const b2 = await engine.runBatchAsync({ nowMs: nowMs + 10_000 });
    expect(b2.processedSymbols).toContain("STALEB");
    expect(b2.processedSymbols).not.toContain("PERMFAIL");
    expect(engine.getSnapshot("STALEB")?.dataFreshness).toBe("FRESH");
  });

  it("7. Rate limiting enforces configured spacing across requests", async () => {
    const sleeps: number[] = [];
    const nowMs = Date.parse("2026-12-08T05:00:00.000Z");
    const engine = new NseMarketDataRefreshEngine({
      config: { batchSize: 3, concurrency: 1, minRequestSpacingMs: 300, maxRetries: 0 },
      getUniverseSymbols: () => ["A", "B", "C"],
      sleepFn: async (ms) => {
        sleeps.push(ms);
      },
      fetcher: async (sym) => makeQuote(sym, 100, nowMs),
    });

    await engine.runBatchAsync({ nowMs });
    expect(sleeps.length).toBeGreaterThanOrEqual(2);
  });

  it("8. Persistence failure does not crash batch or overwrite valid cached price", async () => {
    const nowMs = Date.parse("2026-12-08T05:00:00.000Z");
    const engine = new NseMarketDataRefreshEngine({
      config: { minRequestSpacingMs: 0, maxRetries: 0 },
      snapshotStore: {
        getExistingRow: () => null,
        upsertRow: () => undefined,
        persistRowsToDb: async () => ({
          persisted: false,
          error: "SUPABASE_UNAVAILABLE",
        }),
      },
      fetcher: async (sym) => makeQuote(sym, 244.49, nowMs),
    });

    const res = await engine.refreshSingleSymbolAsync("JAYAGROGN", nowMs);
    expect(res.updated).toBe(true);
    expect(res.persistedToDb).toBe(false);
    expect(res.persistenceError).toBe("SUPABASE_UNAVAILABLE");
  });

  it("9. No trading-engine invocation or position mutation in server.ts wiring or engine", () => {
    const engineSrc = fs.readFileSync(
      path.resolve(__dirname, "../../market/NseMarketDataRefreshEngine.ts"),
      "utf8"
    );
    const serverSrc = fs.readFileSync(
      path.resolve(__dirname, "../../server.ts"),
      "utf8"
    );
    expect(engineSrc).not.toContain("create_paper_trade_atomic");
    expect(engineSrc).not.toContain("AutomatedBreakoutPaperTradingEngine");
    expect(serverSrc).toContain("getSingletonNseMarketDataRefreshEngine");
    expect(serverSrc).toContain("ENABLE_NSE_MARKET_DATA_SCHEDULER");
    expect(serverSrc).toContain("stopSchedulerAsync");
  });

  it("10. User-requested symbols run with priority without starving universe rotation", async () => {
    const nowMs = Date.parse("2026-12-08T05:00:00.000Z");
    const universe = ["U1", "U2", "U3", "U4"];
    const engine = new NseMarketDataRefreshEngine({
      config: { batchSize: 2, concurrency: 1, minRequestSpacingMs: 0, maxRetries: 0 },
      getUniverseSymbols: () => universe,
      fetcher: async (sym) => makeQuote(sym, 300, nowMs),
    });

    const b1 = await engine.runBatchAsync({
      prioritizedSymbols: ["JAYAGROGN"],
      nowMs,
    });
    expect(b1.processedSymbols).toEqual(["JAYAGROGN", "U1"]);
    expect(b1.telemetry.refreshCursor).toBe(1);
  });

  it("11. Existing open-position symbols list is read-only and never mutated", async () => {
    const nowMs = Date.parse("2026-12-08T05:00:00.000Z");
    const positions = Object.freeze(["ADOR", "POWERMECH", "RENUKA"]);
    const engine = new NseMarketDataRefreshEngine({
      config: { batchSize: 3, concurrency: 1, minRequestSpacingMs: 0, maxRetries: 0 },
      getUniverseSymbols: () => ["X1", "X2"],
      getOpenPositionSymbols: () => [...positions],
      fetcher: async (sym) => makeQuote(sym, 1200, nowMs),
    });

    const res = await engine.runBatchAsync({ nowMs });
    expect(res.processedSymbols).toEqual(["ADOR", "POWERMECH", "RENUKA"]);
    expect(positions).toEqual(["ADOR", "POWERMECH", "RENUKA"]);
  });
});
