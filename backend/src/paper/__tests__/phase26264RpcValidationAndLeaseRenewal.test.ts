import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  NseMarketDataRefreshEngine,
  type SymbolMarketDataFetchOutput,
} from "../../market/NseMarketDataRefreshEngine";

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

function readMigrationSql(): string {
  return fs.readFileSync(
    path.resolve(
      __dirname,
      "../../../supabase/migrations/20261208_phase26262_atomic_market_data_persistence_and_lease.sql"
    ),
    "utf8"
  );
}

describe("Phase 26.2.64 — RPC Input Validation & Distributed Lease Renewal (15 Tests)", () => {
  it("1. SQL rejects NULL or empty p_owner_id across all lease and commit RPCs", () => {
    const sql = readMigrationSql();
    const matches = sql.match(/INVALID_OWNER_ID/g) ?? [];
    expect(matches.length).toBeGreaterThanOrEqual(3);
    expect(sql).toContain("p_owner_id IS NULL OR length(trim(p_owner_id)) = 0 OR length(p_owner_id) > 128");
  });

  it("2. SQL rejects negative cursor and counter values", () => {
    const sql = readMigrationSql();
    expect(sql).toContain("p_refresh_cursor IS NULL OR p_refresh_cursor < 0");
    expect(sql).toContain("p_stale_cursor IS NULL OR p_stale_cursor < 0");
    expect(sql).toContain("p_cycles_completed IS NULL OR p_cycles_completed < 0");
    expect(sql).toContain("p_updated_count IS NULL OR p_updated_count < 0");
    expect(sql).toContain("p_failed_count IS NULL OR p_failed_count < 0");
    expect(sql).toContain("INVALID_COUNTER");
  });

  it("3. SQL rejects NULL or non-array JSONB payloads for p_snapshots and p_symbol_metas", () => {
    const sql = readMigrationSql();
    expect(sql).toContain("p_snapshots IS NULL OR jsonb_typeof(p_snapshots) <> 'array'");
    expect(sql).toContain("p_symbol_metas IS NULL OR jsonb_typeof(p_symbol_metas) <> 'array'");
    expect(sql).toContain("INVALID_PAYLOAD");
  });

  it("4. SQL rejects oversized batch arrays and oversized serialized JSONB payloads", () => {
    const sql = readMigrationSql();
    expect(sql).toContain("v_max_batch_items CONSTANT INTEGER := 500");
    expect(sql).toContain("jsonb_array_length(p_snapshots) > v_max_batch_items");
    expect(sql).toContain("pg_column_size(p_snapshots) > 5242880");
    expect(sql).toContain("PAYLOAD_TOO_LARGE");
  });

  it("5. SQL rejects invalid lease duration (<= 0, NULL, or > 3600s)", () => {
    const sql = readMigrationSql();
    expect(sql).toContain("p_lease_seconds IS NULL OR p_lease_seconds <= 0 OR p_lease_seconds > 3600");
    expect(sql).toContain("INVALID_LEASE_DURATION");
  });

  it("6. Concurrent lease renewal keeps ownership while competing instance is blocked", async () => {
    let activeOwner: string | null = null;
    let renewCallsForWorker1 = 0;

    const acquireFor = async (ownerId: string) => {
      if (!activeOwner || activeOwner === ownerId) {
        activeOwner = ownerId;
        if (ownerId === "worker-1") renewCallsForWorker1 += 1;
        return { acquired: true, lockedBy: ownerId };
      }
      return { acquired: false, lockedBy: activeOwner };
    };

    const worker1 = new NseMarketDataRefreshEngine({
      instanceId: "worker-1",
      leaseSeconds: 10,
      leaseRenewalIntervalMs: 25,
      config: { batchSize: 2, concurrency: 1, minRequestSpacingMs: 0, maxRetries: 0 },
      getUniverseSymbols: () => ["INFY", "TCS"],
      acquireLease: acquireFor,
      releaseLease: async (owner) => {
        if (activeOwner === owner) {
          activeOwner = null;
          return true;
        }
        return false;
      },
      commitBatchAtomic: async () => ({ ok: true, error: null }),
      fetcher: async (sym) => {
        await new Promise((r) => setTimeout(r, 40));
        return makeQuote(sym, 1500);
      },
    });

    const worker2 = new NseMarketDataRefreshEngine({
      instanceId: "worker-2",
      config: { batchSize: 2, concurrency: 1, minRequestSpacingMs: 0, maxRetries: 0 },
      getUniverseSymbols: () => ["INFY", "TCS"],
      acquireLease: acquireFor,
      fetcher: async (sym) => makeQuote(sym, 1500),
    });

    const p1 = worker1.runBatchAsync();
    await new Promise((r) => setTimeout(r, 20));
    const r2 = await worker2.runBatchAsync();
    const r1 = await p1;

    expect(r2.executed).toBe(false);
    expect(r2.skippedReason).toBe("LEASE_HELD_BY_OTHER_INSTANCE");
    expect(r1.executed).toBe(true);
    expect(r1.persisted).toBe(true);
    expect(renewCallsForWorker1).toBeGreaterThanOrEqual(2);
  });

  it("7. Lease renewal failure during batch stops processing additional symbols and skips commit", async () => {
    let acquireCount = 0;
    const fetchedSymbols: string[] = [];
    let commitCalled = false;

    const engine = new NseMarketDataRefreshEngine({
      instanceId: "worker-renew-fail",
      leaseSeconds: 10,
      leaseRenewalIntervalMs: 20,
      config: { batchSize: 4, concurrency: 1, minRequestSpacingMs: 0, maxRetries: 0 },
      getUniverseSymbols: () => ["S1", "S2", "S3", "S4"],
      acquireLease: async (owner) => {
        acquireCount += 1;
        if (acquireCount === 1) return { acquired: true, lockedBy: owner };
        return { acquired: false, lockedBy: "worker-other" };
      },
      commitBatchAtomic: async () => {
        commitCalled = true;
        return { ok: true, error: null };
      },
      fetcher: async (sym) => {
        fetchedSymbols.push(sym);
        await new Promise((r) => setTimeout(r, 35));
        return makeQuote(sym, 100);
      },
    });

    const res = await engine.runBatchAsync();
    expect(res.executed).toBe(true);
    expect(res.persisted).toBe(false);
    expect(res.skippedReason).toBe("LEASE_LOST_DURING_BATCH");
    expect(commitCalled).toBe(false);
    expect(fetchedSymbols.length).toBeLessThan(4);
    expect(res.telemetry.refreshCursor).toBe(0);
  });

  it("8. Lease ownership loss detected on pre-commit check rolls back cursors and skips commit", async () => {
    let acquireCount = 0;
    let commitCalled = false;

    const engine = new NseMarketDataRefreshEngine({
      instanceId: "worker-precommit-loss",
      leaseSeconds: 60,
      leaseRenewalIntervalMs: 60_000,
      config: { batchSize: 2, concurrency: 2, minRequestSpacingMs: 0, maxRetries: 0 },
      getUniverseSymbols: () => ["S1", "S2", "S3"],
      acquireLease: async (owner) => {
        acquireCount += 1;
        if (acquireCount === 1) return { acquired: true, lockedBy: owner };
        return { acquired: false, lockedBy: "worker-new" };
      },
      commitBatchAtomic: async () => {
        commitCalled = true;
        return { ok: true, error: null };
      },
      fetcher: async (sym) => makeQuote(sym, 100),
    });

    const res = await engine.runBatchAsync();
    expect(res.persisted).toBe(false);
    expect(res.skippedReason).toBe("LEASE_LOST_DURING_BATCH");
    expect(commitCalled).toBe(false);
    expect(res.telemetry.refreshCursor).toBe(0);
  });

  it("9. Old owner cannot release a new owner's lease in SQL", () => {
    const sql = readMigrationSql();
    expect(sql).toContain("WHERE id = 'GLOBAL_NSE'");
    expect(sql).toContain("AND locked_by = p_owner_id");
  });

  it("10. Release RPC returning false logs a warning and does not throw", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const fakeSb = {
      rpc: async (fn: string) => {
        if (fn === "acquire_market_data_scheduler_lease") {
          return { data: { acquired: true, locked_by: "w1" }, error: null };
        }
        if (fn === "release_market_data_scheduler_lease") {
          return { data: false, error: null };
        }
        return { data: { ok: true }, error: null };
      },
    } as unknown as SupabaseClient;

    const engine = new NseMarketDataRefreshEngine({
      instanceId: "w1",
      getSupabaseClient: () => fakeSb,
      getUniverseSymbols: () => ["INFY"],
      config: { batchSize: 1, concurrency: 1, minRequestSpacingMs: 0, maxRetries: 0 },
      fetcher: async (sym) => makeQuote(sym, 1500),
    });

    const res = await engine.runBatchAsync();
    expect(res.persisted).toBe(true);
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining("Lease release returned false")
    );
    warnSpy.mockRestore();
  });

  it("11. Release RPC throwing an exception logs a warning and does not crash", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const fakeSb = {
      rpc: async (fn: string) => {
        if (fn === "acquire_market_data_scheduler_lease") {
          return { data: { acquired: true, locked_by: "w-err" }, error: null };
        }
        if (fn === "release_market_data_scheduler_lease") {
          throw new Error("network reset");
        }
        return { data: { ok: true }, error: null };
      },
    } as unknown as SupabaseClient;

    const engine = new NseMarketDataRefreshEngine({
      instanceId: "w-err",
      getSupabaseClient: () => fakeSb,
      getUniverseSymbols: () => ["INFY"],
      config: { batchSize: 1, concurrency: 1, minRequestSpacingMs: 0, maxRetries: 0 },
      fetcher: async (sym) => makeQuote(sym, 1500),
    });

    const res = await engine.runBatchAsync();
    expect(res.persisted).toBe(true);
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining("Lease release exception")
    );
    warnSpy.mockRestore();
  });

  it("12. Atomic commit RPC returning { ok: false } is treated as failure and rolls back cursors", async () => {
    const fakeSb = {
      rpc: async (fn: string) => {
        if (fn === "acquire_market_data_scheduler_lease") {
          return { data: { acquired: true, locked_by: "w-false" }, error: null };
        }
        if (fn === "release_market_data_scheduler_lease") {
          return { data: true, error: null };
        }
        return { data: { ok: false }, error: null };
      },
    } as unknown as SupabaseClient;

    const engine = new NseMarketDataRefreshEngine({
      instanceId: "w-false",
      getSupabaseClient: () => fakeSb,
      getUniverseSymbols: () => ["INFY", "TCS"],
      config: { batchSize: 1, concurrency: 1, minRequestSpacingMs: 0, maxRetries: 0 },
      fetcher: async (sym) => makeQuote(sym, 1500),
    });

    const res = await engine.runBatchAsync();
    expect(res.persisted).toBe(false);
    expect(res.persistenceError).toBe("ATOMIC_COMMIT_INVALID_RESPONSE");
    expect(res.telemetry.refreshCursor).toBe(0);
  });

  it("13. Atomic commit RPC returning malformed data (null / string) is treated as failure", async () => {
    const fakeSb = {
      rpc: async (fn: string) => {
        if (fn === "acquire_market_data_scheduler_lease") {
          return { data: { acquired: true, locked_by: "w-mal" }, error: null };
        }
        if (fn === "release_market_data_scheduler_lease") {
          return { data: true, error: null };
        }
        return { data: null, error: null };
      },
    } as unknown as SupabaseClient;

    const engine = new NseMarketDataRefreshEngine({
      instanceId: "w-mal",
      getSupabaseClient: () => fakeSb,
      getUniverseSymbols: () => ["INFY", "TCS"],
      config: { batchSize: 1, concurrency: 1, minRequestSpacingMs: 0, maxRetries: 0 },
      fetcher: async (sym) => makeQuote(sym, 1500),
    });

    const res = await engine.runBatchAsync();
    expect(res.persisted).toBe(false);
    expect(res.persistenceError).toBe("ATOMIC_COMMIT_INVALID_RESPONSE");
    expect(res.telemetry.refreshCursor).toBe(0);
  });

  it("14. Telemetry remains unchanged after failed atomic commit", async () => {
    const engine = new NseMarketDataRefreshEngine({
      instanceId: "w-tel-fail",
      getUniverseSymbols: () => ["INFY", "TCS"],
      config: { batchSize: 1, concurrency: 1, minRequestSpacingMs: 0, maxRetries: 0 },
      commitBatchAtomic: async () => ({ ok: false, error: "DB_DOWN" }),
      fetcher: async (sym) => makeQuote(sym, 1500),
    });

    const res = await engine.runBatchAsync();
    expect(res.persisted).toBe(false);
    expect(res.telemetry.lastBatchCompletedAtIso).toBeNull();
    expect(res.telemetry.lastBatchUpdatedCount).toBe(0);
    expect(res.telemetry.lastBatchFailedCount).toBe(0);
  });

  it("15. Successful commit updates telemetry only after confirmation", async () => {
    let telemetryDuringCommit: {
      completedAt: string | null;
      updated: number;
    } | null = null;

    let engineRef: NseMarketDataRefreshEngine | null = null;
    const engine = new NseMarketDataRefreshEngine({
      instanceId: "w-tel-ok",
      getUniverseSymbols: () => ["INFY", "TCS"],
      config: { batchSize: 1, concurrency: 1, minRequestSpacingMs: 0, maxRetries: 0 },
      commitBatchAtomic: async () => {
        const snap = engineRef!.getTelemetry();
        telemetryDuringCommit = {
          completedAt: snap.lastBatchCompletedAtIso,
          updated: snap.lastBatchUpdatedCount,
        };
        return { ok: true, error: null };
      },
      fetcher: async (sym) => makeQuote(sym, 1500),
    });
    engineRef = engine;

    const res = await engine.runBatchAsync();
    expect(res.persisted).toBe(true);
    expect(telemetryDuringCommit).toEqual({ completedAt: null, updated: 0 });
    expect(res.telemetry.lastBatchCompletedAtIso).not.toBeNull();
    expect(res.telemetry.lastBatchUpdatedCount).toBe(1);
    expect(res.telemetry.refreshCursor).toBe(1);
  });
});

