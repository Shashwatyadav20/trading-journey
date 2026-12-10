import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { AIStockPatternAndPaperTradeEngine } from "../../ai/breakout/AIStockPatternAndPaperTradeEngine";
import {
  AIUniverseProductionService,
  type PersistedUniverseStockRow,
} from "../../ai/breakout/AIUniverseProductionService";
import { BreakoutRetestLifecycleManager } from "../../ai/breakout/BreakoutRetestLifecycleManager";
import { AutomatedBreakoutPaperTradingEngine } from "../AutomatedBreakoutPaperTradingEngine";
import { CentralizedRiskManagementEngine } from "../../risk/CentralizedRiskManagementEngine";
import { PaperTradingOperationsEngine } from "../PaperTradingOperationsEngine";
import type { Phase20OhlcvCandle } from "../../../../lib/ai/aiStockPatternPhase20Types";

function make4hReadyRow(
  symbol: string,
  baseIso = "2026-12-08T04:00:00.000Z"
): PersistedUniverseStockRow {
  const baseMs = Date.parse(baseIso);
  const c = (
    offsetHours: number,
    o: number,
    h: number,
    l: number,
    cl: number,
    vol = 100_000
  ): Phase20OhlcvCandle => ({
    timestampIso: new Date(baseMs + offsetHours * 3_600_000).toISOString(),
    open: o,
    high: h,
    low: l,
    close: cl,
    volume: vol,
    isComplete: true,
    timeframe: "4H",
  });
  return {
    symbol,
    companyName: `${symbol} Ltd`,
    exchange: "NSE",
    sector: "IT",
    currentPrice: 116.4,
    dataTimestampIso: baseIso,
    dataFreshness: "FRESH",
    priorityScore: 80,
    aiConvictionScore: 75,
    candles: [
      c(-24, 100, 102, 99, 101, 100_000),
      c(-20, 101, 109, 100, 108, 220_000),
      c(-16, 108, 117, 107, 116, 250_000),
      c(-12, 116, 117.0, 114.5, 115.2, 70_000),
      c(-8, 115.2, 116.5, 114.6, 115.8, 65_000),
      c(-4, 115.8, 116.9, 114.8, 116.4, 60_000),
    ],
    sourceProvider: "YAHOO_FINANCE_NSE",
    lastScannedAtIso: baseIso,
  };
}

function makeFakeSupabase(options?: { failWrite?: boolean }): {
  sb: SupabaseClient;
  rows: Array<Record<string, unknown>>;
} {
  const rows: Array<Record<string, unknown>> = [];
  const sb = {
    from: () => ({
      select: () => ({
        order: () => ({
          eq: async (_col: string, uid: string) => ({
            data: rows.filter((r) => r.user_id === uid),
            error: null,
          }),
        }),
      }),
      upsert: async (payload: Record<string, unknown>) => {
        if (options?.failWrite) {
          return { error: { message: "SUPABASE_WRITE_UNAVAILABLE" } };
        }
        const idx = rows.findIndex(
          (r) =>
            r.user_id === payload.user_id && r.cycle_id === payload.cycle_id
        );
        if (idx >= 0) rows[idx] = { ...rows[idx], ...payload };
        else rows.push({ ...payload });
        return { error: null };
      },
      update: (payload: Record<string, unknown>) => {
        const filters: Record<string, unknown> = {};
        const chain = {
          eq: (k: string, v: unknown) => {
            filters[k] = v;
            return chain;
          },
          select: async () => {
            if (options?.failWrite) {
              return { data: null, error: { message: "SUPABASE_UPDATE_FAILED" } };
            }
            const idx = rows.findIndex(
              (r) =>
                r.user_id === filters.user_id &&
                r.cycle_id === filters.cycle_id &&
                r.version === filters.version
            );
            if (idx < 0) return { data: [], error: null };
            rows[idx] = { ...rows[idx], ...payload };
            return { data: [{ cycle_id: rows[idx].cycle_id }], error: null };
          },
        };
        return chain;
      },
    }),
  } as unknown as SupabaseClient;
  return { sb, rows };
}

describe("Phase 26.2.89 — Final Blocker Remediation (Blocker 1 & Blocker 2)", () => {
  it("1. server.ts wires onPriority15mCycle to runBackgroundPriority15mCycleForApprovedUsersAsync", () => {
    const serverSrc = fs.readFileSync(
      path.resolve(__dirname, "../../server.ts"),
      "utf8"
    );
    expect(serverSrc).toContain("onPriority15mCycle");
    expect(serverSrc).toContain("runBackgroundPriority15mCycleForApprovedUsersAsync");
  });

  it("2. Production scheduler invokes priority queue on tick, prevents overlaps, and isolates failures from normal scanning", async () => {
    vi.useFakeTimers();
    try {
      let priorityCalls = 0;
      let batchCalls = 0;
      const svc = new AIUniverseProductionService({
        supabaseClient: null,
        fetchNseUniverseImpl: async () => [
          { symbol: "INFY", companyName: "Infosys", sector: "IT" },
        ],
        fetch4hCandlesImpl: async () => ({
          candles: make4hReadyRow("INFY").candles,
          currentPrice: 116.4,
          lastTimestampIso: "2026-12-08T04:00:00.000Z",
        }),
      });

      const started = svc.startBackgroundRefreshScheduler({
        intervalMs: 15_000,
        batchSize: 1,
        getExistingRowsBySymbol: () => new Map(),
        onPriority15mCycle: async () => {
          priorityCalls += 1;
          throw new Error("Simulated priority error");
        },
        onBatchRefreshed: async () => {
          batchCalls += 1;
        },
      });
      expect(started).toBe(true);

      await vi.advanceTimersByTimeAsync(15_100);
      expect(priorityCalls).toBe(1);
      expect(batchCalls).toBe(1);

      svc.stopBackgroundRefreshScheduler();
    } finally {
      vi.useRealTimers();
    }
  });

  it("3. Fails closed when Supabase is unconfigured or user scope is empty (no unpersisted transition)", async () => {
    const baseIso = "2026-12-08T04:00:00.000Z";
    const row = make4hReadyRow("INFY", baseIso);

    // Case A: Supabase unconfigured
    const engNoDb = new AIStockPatternAndPaperTradeEngine({
      autoPaperEngine: new AutomatedBreakoutPaperTradingEngine(),
      paperOpsEngine: new PaperTradingOperationsEngine(),
      riskEngine: new CentralizedRiskManagementEngine(),
      lifecycleManager: new BreakoutRetestLifecycleManager(() => null),
      autoPaperTradeEnabled: false,
      candles15mSpacingMs: 0,
      resolveApprovedUserIds: async () => ["11111111-1111-4111-8111-111111111111"],
    });
    await engNoDb.evaluatePersistedUniverseRowsAsync([row], null, baseIso, {
      skip15mFetch: true,
    });
    const rNoDb = await engNoDb.runBackgroundPriority15mCycleForApprovedUsersAsync();
    expect(rNoDb.executed).toBe(false);
    expect(rNoDb.reason).toBe("PERSISTENCE_UNAVAILABLE");

    // Case B: Supabase configured, but no approved user scope
    const { sb } = makeFakeSupabase();
    const engNoUser = new AIStockPatternAndPaperTradeEngine({
      autoPaperEngine: new AutomatedBreakoutPaperTradingEngine(),
      paperOpsEngine: new PaperTradingOperationsEngine(),
      riskEngine: new CentralizedRiskManagementEngine(),
      lifecycleManager: new BreakoutRetestLifecycleManager(() => sb),
      autoPaperTradeEnabled: false,
      candles15mSpacingMs: 0,
      resolveApprovedUserIds: async () => [],
    });
    const rNoUser = await engNoUser.runBackgroundPriority15mCycleForApprovedUsersAsync();
    expect(rNoUser.executed).toBe(false);
    expect(rNoUser.reason).toBe("NO_TRUSTED_USER_SCOPE");
  });

  it("4. Evaluates multiple approved users independently with strict user_id isolation and shared 15M cache", async () => {
    const baseIso = "2026-12-08T04:00:00.000Z";
    const evalNowIso = "2026-12-08T05:20:00.000Z";
    const { sb, rows } = makeFakeSupabase();
    let fetchCount = 0;

    const eng = new AIStockPatternAndPaperTradeEngine({
      autoPaperEngine: new AutomatedBreakoutPaperTradingEngine(),
      paperOpsEngine: new PaperTradingOperationsEngine(),
      riskEngine: new CentralizedRiskManagementEngine(),
      lifecycleManager: new BreakoutRetestLifecycleManager(() => sb),
      autoPaperTradeEnabled: false,
      candles15mSpacingMs: 0,
      candles15mCacheTtlMs: 180_000,
      resolveApprovedUserIds: async () => [
        "11111111-1111-4111-8111-111111111111",
        "22222222-2222-4222-8222-222222222222",
      ],
      fetch15mCandles: async () => {
        fetchCount += 1;
        return {
          candles15m: [
            {
              timestampIso: "2026-12-08T05:00:00.000Z",
              open: 116.5,
              high: 118.6,
              low: 116.4,
              close: 118.2,
              volume: 50_000,
              isComplete: true,
            },
          ],
          currentPrice: 118.2,
          lastTimestampIso: "2026-12-08T05:00:00.000Z",
          dataFreshness: "FRESH",
        };
      },
    });

    await eng.evaluatePersistedUniverseRowsAsync(
      [make4hReadyRow("TCS", baseIso)],
      null,
      baseIso,
      { skip15mFetch: true }
    );

    const res = await eng.runBackgroundPriority15mCycleForApprovedUsersAsync({
      referenceNowIso: evalNowIso,
    });
    expect(res.executed).toBe(true);
    expect(res.processedUsers).toBe(2);
    expect(res.persistenceBlockedCount).toBe(0);
    // 15M candle fetched ONCE and shared via cache across both users
    expect(fetchCount).toBe(1);
    // Two independent persisted rows, strictly scoped per user_id
    expect(rows.length).toBe(2);
    expect(rows.map((r) => r.user_id).sort()).toEqual([
      "11111111-1111-4111-8111-111111111111",
      "22222222-2222-4222-8222-222222222222",
    ]);
  });

  it("5. Supabase write failure during background user-scoped priority cycle blocks transition and preserves durable state", async () => {
    const baseIso = "2026-12-08T04:00:00.000Z";
    const evalNowIso = "2026-12-08T05:20:00.000Z";
    const { sb, rows } = makeFakeSupabase({ failWrite: true });
    const lifecycle = new BreakoutRetestLifecycleManager(() => sb);

    const eng = new AIStockPatternAndPaperTradeEngine({
      autoPaperEngine: new AutomatedBreakoutPaperTradingEngine(),
      paperOpsEngine: new PaperTradingOperationsEngine(),
      riskEngine: new CentralizedRiskManagementEngine(),
      lifecycleManager: lifecycle,
      autoPaperTradeEnabled: false,
      candles15mSpacingMs: 0,
      resolveApprovedUserIds: async () => [
        "11111111-1111-4111-8111-111111111111",
      ],
      fetch15mCandles: async () => ({
        candles15m: [
          {
            timestampIso: "2026-12-08T05:00:00.000Z",
            open: 116.5,
            high: 118.6,
            low: 116.4,
            close: 118.2,
            volume: 50_000,
            isComplete: true,
          },
        ],
        currentPrice: 118.2,
        lastTimestampIso: "2026-12-08T05:00:00.000Z",
        dataFreshness: "FRESH",
      }),
    });

    await eng.evaluatePersistedUniverseRowsAsync(
      [make4hReadyRow("INFY", baseIso)],
      null,
      baseIso,
      { skip15mFetch: true }
    );

    const res = await eng.runBackgroundPriority15mCycleForApprovedUsersAsync({
      referenceNowIso: evalNowIso,
    });
    expect(res.executed).toBe(true);
    expect(res.persistenceBlockedCount).toBe(1);
    expect(lifecycle.getPersistenceStatus().healthy).toBe(false);
    expect(rows.length).toBe(0);
    expect(
      eng.getSnapshot(evalNowIso).evaluatedStocks.find((s) => s.symbol === "INFY")
        ?.consolidationLifecycleState
    ).toBe("BREAKOUT_READY");
  });
});

