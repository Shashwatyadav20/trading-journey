import fs from "node:fs";
import path from "node:path";
import { describe, it, expect } from "vitest";
import { NseMarketDataRefreshEngine } from "../../market/NseMarketDataRefreshEngine";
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

describe("Phase 26.2.62 — Atomic Persistence, Distributed Lease & Graceful Shutdown (10 Tests)", () => {
  it("1. Snapshot write succeeds but metadata write fails -> persistedToDb is false and error reported", async () => {
    const nowMs = Date.parse("2026-12-08T05:00:00.000Z");
    const fakeSbFailingMeta = {
      from: (table: string) => ({
        upsert: async () =>
          table === "ai_market_data_refresh_state"
            ? { error: { message: "META_WRITE_FAILED" } }
            : { error: null },
      }),
    };

    const engine = new NseMarketDataRefreshEngine({
      config: { minRequestSpacingMs: 0, maxRetries: 0 },
      getSupabaseClient: () => fakeSbFailingMeta as never,
      snapshotStore: {
        getExistingRow: () => null,
        upsertRow: () => undefined,
        persistRowsToDb: async () => ({ persisted: true, error: null }),
      },
      fetcher: async (sym) => makeQuote(sym, 243.46, nowMs),
    });

    const res = await engine.refreshSingleSymbolAsync("JAYAGROGN", nowMs);
    expect(res.updated).toBe(true);
    expect(res.persistedToDb).toBe(false);
    expect(res.persistenceError).toContain("META_WRITE_FAILED");
  });

  it("2. Metadata write succeeds but snapshot write fails -> persistedToDb is false and error reported", async () => {
    const nowMs = Date.parse("2026-12-08T05:00:00.000Z");
    const fakeSbOkMeta = {
      from: () => ({
        upsert: async () => ({ error: null }),
      }),
    };

    const engine = new NseMarketDataRefreshEngine({
      config: { minRequestSpacingMs: 0, maxRetries: 0 },
      getSupabaseClient: () => fakeSbOkMeta as never,
      snapshotStore: {
        getExistingRow: () => null,
        upsertRow: () => undefined,
        persistRowsToDb: async () => ({
          persisted: false,
          error: "SNAPSHOT_WRITE_FAILED",
        }),
      },
      fetcher: async (sym) => makeQuote(sym, 243.46, nowMs),
    });

    const res = await engine.refreshSingleSymbolAsync("JAYAGROGN", nowMs);
    expect(res.updated).toBe(true);
    expect(res.persistedToDb).toBe(false);
    expect(res.persistenceError).toContain("SNAPSHOT_WRITE_FAILED");
  });

  it("3. Atomic batch commit failure rolls back cursors so restart/next run retries cleanly", async () => {
    const nowMs = Date.parse("2026-12-08T05:00:00.000Z");
    let shouldFailCommit = true;
    const engine = new NseMarketDataRefreshEngine({
      config: { batchSize: 2, concurrency: 1, minRequestSpacingMs: 0, maxRetries: 0 },
      getUniverseSymbols: () => ["S1", "S2", "S3"],
      fetcher: async (sym) => makeQuote(sym, 100, nowMs),
      commitBatchAtomic: async () =>
        shouldFailCommit
          ? { ok: false, error: "TX_ROLLED_BACK" }
          : { ok: true, error: null },
    });

    const failedBatch = await engine.runBatchAsync({ nowMs });
    expect(failedBatch.executed).toBe(true);
    expect(failedBatch.persisted).toBe(false);
    expect(failedBatch.persistenceError).toBe("TX_ROLLED_BACK");
    // Cursor rolled back to 0 so S1/S2 are not skipped on retry!
    expect(failedBatch.telemetry.refreshCursor).toBe(0);

    shouldFailCommit = false;
    const retryBatch = await engine.runBatchAsync({ nowMs });
    expect(retryBatch.persisted).toBe(true);
    expect(retryBatch.processedSymbols).toEqual(["S1", "S2"]);
    expect(retryBatch.telemetry.refreshCursor).toBe(2);
  });

  it("4. Concurrent scheduler lease acquisition blocks second instance while first holds lease", async () => {
    const nowMs = Date.parse("2026-12-08T05:00:00.000Z");
    let leaseOwner: string | null = null;
    let leaseExpMs = 0;

    const acquireLease = async (ownerId: string, leaseSec: number) => {
      if (!leaseOwner || leaseExpMs < nowMs || leaseOwner === ownerId) {
        leaseOwner = ownerId;
        leaseExpMs = nowMs + leaseSec * 1000;
        return { acquired: true, lockedBy: ownerId };
      }
      return { acquired: false, lockedBy: leaseOwner };
    };
    const releaseLease = async (ownerId: string) => {
      if (leaseOwner === ownerId) {
        leaseOwner = null;
        leaseExpMs = 0;
        return true;
      }
      return false;
    };

    const inst1 = new NseMarketDataRefreshEngine({
      instanceId: "render-inst-1",
      config: { batchSize: 1, concurrency: 1, minRequestSpacingMs: 0, maxRetries: 0 },
      getUniverseSymbols: () => ["RAYMOND"],
      fetcher: async (sym) => {
        await new Promise((r) => setTimeout(r, 40));
        return makeQuote(sym, 1386, nowMs);
      },
      acquireLease,
      releaseLease,
    });

    const inst2 = new NseMarketDataRefreshEngine({
      instanceId: "render-inst-2",
      config: { batchSize: 1, concurrency: 1, minRequestSpacingMs: 0, maxRetries: 0 },
      getUniverseSymbols: () => ["RAYMOND"],
      fetcher: async (sym) => makeQuote(sym, 1386, nowMs),
      acquireLease,
      releaseLease,
    });

    const [r1, r2] = await Promise.all([
      inst1.runBatchAsync({ nowMs }),
      inst2.runBatchAsync({ nowMs }),
    ]);

    expect(r1.executed).toBe(true);
    expect(r2.executed).toBe(false);
    expect(r2.skippedReason).toBe("LEASE_HELD_BY_OTHER_INSTANCE");
  });

  it("5. Expired lease allows healthy instance to recover and acquire lock", async () => {
    let clockMs = 1_000_000;
    let leaseOwner: string | null = "dead-worker";
    let leaseExpMs = 999_000; // Already expired

    const acquireLease = async (ownerId: string, leaseSec: number) => {
      if (!leaseOwner || leaseExpMs < clockMs || leaseOwner === ownerId) {
        leaseOwner = ownerId;
        leaseExpMs = clockMs + leaseSec * 1000;
        return { acquired: true, lockedBy: ownerId };
      }
      return { acquired: false, lockedBy: leaseOwner };
    };

    const inst2 = new NseMarketDataRefreshEngine({
      instanceId: "live-worker-2",
      config: { batchSize: 1, concurrency: 1, minRequestSpacingMs: 0, maxRetries: 0 },
      getUniverseSymbols: () => ["INFY"],
      fetcher: async (sym) => makeQuote(sym, 1850, Date.parse("2026-12-08T05:00:00.000Z")),
      acquireLease,
      releaseLease: async () => true,
    });

    const res = await inst2.runBatchAsync({
      nowMs: Date.parse("2026-12-08T05:00:00.000Z"),
    });
    expect(res.executed).toBe(true);
    expect(res.persisted).toBe(true);
  });

  it("6. Normal graceful shutdown completes cleanly with no active batch", async () => {
    const engine = new NseMarketDataRefreshEngine();
    engine.startScheduler({ enabled: true, intervalMs: 60_000 });
    const stopRes = await engine.stopSchedulerAsync(1000);
    expect(stopRes.stopped).toBe(true);
    expect(stopRes.clean).toBe(true);
    expect(stopRes.timedOut).toBe(false);
    expect(engine.isSchedulerActive()).toBe(false);
  });

  it("7. Graceful shutdown during active batch waits for batch completion", async () => {
    const nowMs = Date.parse("2026-12-08T05:00:00.000Z");
    let finishedFetch = false;
    const engine = new NseMarketDataRefreshEngine({
      config: { batchSize: 1, concurrency: 1, minRequestSpacingMs: 0, maxRetries: 0 },
      getUniverseSymbols: () => ["TCS"],
      fetcher: async (sym) => {
        await new Promise((r) => setTimeout(r, 40));
        finishedFetch = true;
        return makeQuote(sym, 4000, nowMs);
      },
    });

    const batchPromise = engine.runBatchAsync({ nowMs });
    const stopRes = await engine.stopSchedulerAsync(1000);
    await batchPromise;

    expect(finishedFetch).toBe(true);
    expect(stopRes.clean).toBe(true);
    expect(stopRes.timedOut).toBe(false);

    // Subsequent batch attempts are rejected with SHUTTING_DOWN
    const afterStop = await engine.runBatchAsync({ nowMs });
    expect(afterStop.executed).toBe(false);
    expect(afterStop.skippedReason).toBe("SHUTTING_DOWN");
  });

  it("8. Shutdown timeout returns timedOut=true without blocking process exit", async () => {
    const nowMs = Date.parse("2026-12-08T05:00:00.000Z");
    const engine = new NseMarketDataRefreshEngine({
      config: { batchSize: 1, concurrency: 1, minRequestSpacingMs: 0, maxRetries: 0 },
      getUniverseSymbols: () => ["TCS"],
      fetcher: async (sym) => {
        await new Promise((r) => setTimeout(r, 250));
        return makeQuote(sym, 4000, nowMs);
      },
    });

    const batchPromise = engine.runBatchAsync({ nowMs });
    const stopRes = await engine.stopSchedulerAsync(30);
    expect(stopRes.stopped).toBe(true);
    expect(stopRes.clean).toBe(false);
    expect(stopRes.timedOut).toBe(true);
    await batchPromise;
  });

  it("9. Failed symbol does not block later symbols in atomic batch", async () => {
    const nowMs = Date.parse("2026-12-08T05:00:00.000Z");
    const engine = new NseMarketDataRefreshEngine({
      config: { batchSize: 3, concurrency: 1, minRequestSpacingMs: 0, maxRetries: 0 },
      getUniverseSymbols: () => ["FAILONE", "GOODA", "GOODB"],
      fetcher: async (sym) => {
        if (sym === "FAILONE") throw new Error("500");
        return makeQuote(sym, 500, nowMs);
      },
    });

    const res = await engine.runBatchAsync({ nowMs });
    expect(res.executed).toBe(true);
    expect(res.updatedCount).toBe(2);
    expect(res.failedCount).toBe(1);
    expect(engine.getSnapshot("GOODA")?.currentPrice).toBe(500);
    expect(engine.getSnapshot("GOODB")?.currentPrice).toBe(500);
  });

  it("10. Atomic persistence & distributed lease SQL migration restricts RPCs strictly to service_role", () => {
    const sqlPath = path.resolve(
      __dirname,
      "../../../supabase/migrations/20261208_phase26262_atomic_market_data_persistence_and_lease.sql"
    );
    const sql = fs.readFileSync(sqlPath, "utf8");
    expect(sql).toContain("acquire_market_data_scheduler_lease");
    expect(sql).toContain("release_market_data_scheduler_lease");
    expect(sql).toContain("commit_market_data_refresh_batch_atomic");
    expect(sql).toContain("SECURITY DEFINER");
    expect(sql).toContain("FROM PUBLIC, anon, authenticated");
    expect(sql).toContain("TO service_role");
  });
});

