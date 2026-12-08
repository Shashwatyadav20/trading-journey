import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  NseMarketDataRefreshEngine,
  type SymbolMarketDataFetchOutput,
} from "../../market/NseMarketDataRefreshEngine";
import type { PersistedUniverseStockRow } from "../../ai/breakout/AIUniverseProductionService";

function makeQuote(symbol: string, ltp = 250, nowMs = Date.now()): SymbolMarketDataFetchOutput {
  const iso = new Date(nowMs - 5_000).toISOString();
  return {
    candles: [
      {
        timestampIso: iso,
        open: ltp - 1,
        high: ltp + 2,
        low: ltp - 2,
        close: ltp,
        volume: 10_000,
      },
    ],
    currentPrice: ltp,
    lastTimestampIso: iso,
    canonicalQuote: {
      symbol,
      ltp,
      previousClose: ltp - 2,
      open: ltp - 1,
      high: ltp + 2,
      low: ltp - 2,
      volume: 10_000,
      quoteTimestampIso: iso,
      retrievedAtIso: new Date(nowMs).toISOString(),
      provider: "NSE_DIRECT",
      status: "LIVE",
      isFresh: true,
      staleReason: null,
    },
  };
}

function makeSeedRow(symbol: string, price: number): PersistedUniverseStockRow {
  return {
    symbol,
    companyName: symbol,
    exchange: "NSE",
    sector: "IT",
    currentPrice: price,
    dataTimestampIso: "2026-12-08T04:00:00.000Z",
    dataFreshness: "FRESH",
    priorityScore: null,
    aiConvictionScore: null,
    candles: [],
    sourceProvider: "NSE_DIRECT",
    lastScannedAtIso: "2026-12-08T04:00:00.000Z",
  };
}

describe("Phase 26.2.65 — Staged In-Memory Cache & Recovery (8 Tests)", () => {
  it("1. Successful batch publishes staged cache updates", async () => {
    const engine = new NseMarketDataRefreshEngine({
      config: { batchSize: 1, concurrency: 1, minRequestSpacingMs: 0, maxRetries: 0 },
      getUniverseSymbols: () => ["INFY"],
      commitBatchAtomic: async () => ({ ok: true, error: null }),
      fetcher: async (sym) => makeQuote(sym, 1650),
    });

    expect(engine.getSnapshot("INFY")).toBeNull();
    expect(engine.getSymbolMeta("INFY")).toBeNull();

    const res = await engine.runBatchAsync();
    expect(res.persisted).toBe(true);
    expect(engine.getSnapshot("INFY")?.currentPrice).toBe(1650);
    expect(engine.getSymbolMeta("INFY")?.priceStatus).toBe("LIVE");
  });

  it("2. Atomic commit failure discards staged updates", async () => {
    const engine = new NseMarketDataRefreshEngine({
      config: { batchSize: 1, concurrency: 1, minRequestSpacingMs: 0, maxRetries: 0 },
      getUniverseSymbols: () => ["INFY"],
      commitBatchAtomic: async () => ({ ok: false, error: "TX_ABORTED" }),
      fetcher: async (sym) => makeQuote(sym, 1999),
    });

    engine.seedExistingSnapshotForTests(makeSeedRow("INFY", 1500));

    const res = await engine.runBatchAsync();
    expect(res.persisted).toBe(false);
    expect(engine.getSnapshot("INFY")?.currentPrice).toBe(1500);
    expect(engine.getSymbolMeta("INFY")).toBeNull();
    expect(res.telemetry.refreshCursor).toBe(0);
  });

  it("3. Lease loss during batch discards staged updates", async () => {
    let acquireCount = 0;
    const engine = new NseMarketDataRefreshEngine({
      instanceId: "worker-stage-loss",
      leaseSeconds: 60,
      leaseRenewalIntervalMs: 60_000,
      config: { batchSize: 1, concurrency: 1, minRequestSpacingMs: 0, maxRetries: 0 },
      getUniverseSymbols: () => ["TCS"],
      acquireLease: async (owner) => {
        acquireCount += 1;
        return acquireCount === 1
          ? { acquired: true, lockedBy: owner }
          : { acquired: false, lockedBy: "other-worker" };
      },
      fetcher: async (sym) => makeQuote(sym, 4200),
    });

    engine.seedExistingSnapshotForTests(makeSeedRow("TCS", 3900));

    const res = await engine.runBatchAsync();
    expect(res.persisted).toBe(false);
    expect(res.skippedReason).toBe("LEASE_LOST_DURING_BATCH");
    expect(engine.getSnapshot("TCS")?.currentPrice).toBe(3900);
    expect(engine.getSymbolMeta("TCS")).toBeNull();
  });

  it("4. Invalid RPC response ({ ok: false } / null) discards staged updates", async () => {
    const fakeSb = {
      rpc: async (fn: string) => {
        if (fn === "acquire_market_data_scheduler_lease") {
          return { data: { acquired: true, locked_by: "w-inv" }, error: null };
        }
        if (fn === "release_market_data_scheduler_lease") {
          return { data: true, error: null };
        }
        return { data: { ok: false }, error: null };
      },
    } as unknown as SupabaseClient;

    const engine = new NseMarketDataRefreshEngine({
      instanceId: "w-inv",
      getSupabaseClient: () => fakeSb,
      config: { batchSize: 1, concurrency: 1, minRequestSpacingMs: 0, maxRetries: 0 },
      getUniverseSymbols: () => ["RELIANCE"],
      fetcher: async (sym) => makeQuote(sym, 3100),
    });

    engine.seedExistingSnapshotForTests(makeSeedRow("RELIANCE", 2800));

    const res = await engine.runBatchAsync();
    expect(res.persisted).toBe(false);
    expect(res.persistenceError).toBe("ATOMIC_COMMIT_INVALID_RESPONSE");
    expect(engine.getSnapshot("RELIANCE")?.currentPrice).toBe(2800);
    expect(engine.getSymbolMeta("RELIANCE")).toBeNull();
  });

  it("5. Concurrent readers see only committed data while batch is in flight", async () => {
    let observedPriceDuringCommit: number | null | undefined;
    let observedMetaDuringCommit: unknown;

    let engineRef: NseMarketDataRefreshEngine | null = null;
    const engine = new NseMarketDataRefreshEngine({
      config: { batchSize: 1, concurrency: 1, minRequestSpacingMs: 0, maxRetries: 0 },
      getUniverseSymbols: () => ["HDFCBANK"],
      commitBatchAtomic: async () => {
        observedPriceDuringCommit = engineRef!.getSnapshot("HDFCBANK")?.currentPrice;
        observedMetaDuringCommit = engineRef!.getSymbolMeta("HDFCBANK");
        return { ok: true, error: null };
      },
      fetcher: async (sym) => makeQuote(sym, 1750),
    });
    engineRef = engine;
    engine.seedExistingSnapshotForTests(makeSeedRow("HDFCBANK", 1600));

    const res = await engine.runBatchAsync();
    expect(res.persisted).toBe(true);
    expect(observedPriceDuringCommit).toBe(1600);
    expect(observedMetaDuringCommit).toBeNull();
    expect(engine.getSnapshot("HDFCBANK")?.currentPrice).toBe(1750);
    expect(engine.getSymbolMeta("HDFCBANK")?.priceStatus).toBe("LIVE");
  });

  it("6. Existing valid cache survives a failed refresh", async () => {
    const engine = new NseMarketDataRefreshEngine({
      config: { batchSize: 1, concurrency: 1, minRequestSpacingMs: 0, maxRetries: 0 },
      getUniverseSymbols: () => ["SBIN"],
      commitBatchAtomic: async () => ({ ok: true, error: null }),
      fetcher: async () => {
        throw new Error("Yahoo timeout");
      },
    });
    engine.seedExistingSnapshotForTests(makeSeedRow("SBIN", 820));

    const res = await engine.runBatchAsync();
    expect(res.persisted).toBe(true);
    expect(res.failedCount).toBe(1);
    const snap = engine.getSnapshot("SBIN");
    expect(snap?.currentPrice).toBe(820);
    expect(snap?.dataFreshness).toBe("STALE");
  });

  it("7. Retry after failed commit correctly publishes the next successful batch", async () => {
    let shouldFail = true;
    const engine = new NseMarketDataRefreshEngine({
      config: { batchSize: 1, concurrency: 1, minRequestSpacingMs: 0, maxRetries: 0 },
      getUniverseSymbols: () => ["INFY", "TCS"],
      commitBatchAtomic: async () =>
        shouldFail ? { ok: false, error: "TRANSIENT_ERR" } : { ok: true, error: null },
      fetcher: async (sym) => makeQuote(sym, 1700),
    });

    const first = await engine.runBatchAsync();
    expect(first.persisted).toBe(false);
    expect(engine.getSnapshot("INFY")).toBeNull();
    expect(first.telemetry.refreshCursor).toBe(0);

    shouldFail = false;
    const second = await engine.runBatchAsync();
    expect(second.persisted).toBe(true);
    expect(engine.getSnapshot("INFY")?.currentPrice).toBe(1700);
    expect(second.telemetry.refreshCursor).toBe(1);
  });

  it("8. Restart and hydration recover persisted cursors and symbol metadata", async () => {
    const fakeSb = {
      from: (table: string) => {
        if (table === "ai_market_data_refresh_state") {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {
                    id: "GLOBAL_NSE",
                    refresh_cursor: 42,
                    stale_cursor: 17,
                    cycles_completed: 3,
                    last_batch_started_at: "2026-12-08T05:00:00.000Z",
                    last_batch_completed_at: "2026-12-08T05:00:10.000Z",
                  },
                  error: null,
                }),
              }),
            }),
          };
        }
        return {
          select: async () => ({
            data: [
              {
                symbol: "INFY",
                last_attempt_at: "2026-12-08T05:00:05.000Z",
                last_successful_fetch_at: "2026-12-08T05:00:05.000Z",
                last_quote_timestamp: "2026-12-08T05:00:00.000Z",
                last_candle_timestamp: "2026-12-08T04:00:00.000Z",
                last_error: null,
                consecutive_failures: 0,
                next_retry_at: null,
                price_status: "LIVE",
                data_freshness: "FRESH",
              },
            ],
            error: null,
          }),
        };
      },
    } as unknown as SupabaseClient;

    const engine = new NseMarketDataRefreshEngine({
      getSupabaseClient: () => fakeSb,
      getUniverseSymbols: () => Array.from({ length: 100 }, (_, i) => `SYM${i}`),
    });

    const hyd = await engine.hydrateStateAsync();
    expect(hyd.hydrated).toBe(true);
    expect(hyd.restoredMetaCount).toBe(1);
    const tel = engine.getTelemetry();
    expect(tel.refreshCursor).toBe(42);
    expect(tel.staleCursor).toBe(17);
    expect(tel.cyclesCompleted).toBe(3);
    expect(engine.getSymbolMeta("INFY")?.priceStatus).toBe("LIVE");
  });
});

