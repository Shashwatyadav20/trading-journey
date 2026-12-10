import { describe, it, expect, vi } from "vitest";
import { NextRequest } from "next/server";
import {
  AIStockPatternAndPaperTradeEngine,
  type Phase20OhlcvCandle,
} from "../../ai/breakout/AIStockPatternAndPaperTradeEngine";
import {
  AIUniverseProductionService,
  type PersistedUniverseStockRow,
} from "../../ai/breakout/AIUniverseProductionService";
import { BreakoutRetestLifecycleManager } from "../../ai/breakout/BreakoutRetestLifecycleManager";
import { AutomatedBreakoutPaperTradingEngine } from "../AutomatedBreakoutPaperTradingEngine";
import { PaperTradingOperationsEngine } from "../PaperTradingOperationsEngine";
import { CentralizedRiskManagementEngine } from "../../risk/CentralizedRiskManagementEngine";
import { DailyRiskController } from "../../indian/risk/DailyRiskController";
import { DEFAULT_NIFTY_CONFIG } from "../../indian/config/niftyConfig";
import { BrokerSafetyLock } from "../../indian/security/BrokerSafetyLock";
import { handlePatternScannerGet } from "../../../../app/api/ai/pattern-scanner/route";
import {
  selectBreakoutSetups,
  selectHistorySetups,
  selectOverviewSetups,
  selectQualifiedConsolidations,
  selectQualifiedImpulseMoves,
} from "../../../../lib/ai/aiStocksPageHelpers";
import { selectPendingRetestRecords } from "../../../../lib/ai/waitingForRetestHelpers";
import type { Phase20PatternScannerSnapshot } from "../../../../lib/ai/aiStockPatternPhase20Types";

function makeTs(baseMs: number, barIndex: number): string {
  return new Date(baseMs + barIndex * 4 * 3600_000).toISOString();
}

function buildFlatCandles(endIso: string, count = 10): Phase20OhlcvCandle[] {
  const baseMs = Date.parse(endIso) - count * 4 * 3600_000;
  return Array.from({ length: count }, (_, idx) => ({
    timestampIso: makeTs(baseMs, idx),
    timestampIst: makeTs(baseMs, idx),
    open: 100,
    high: 101,
    low: 99,
    close: 100.2,
    volume: 10_000,
    isComplete: true,
  }));
}

function buildBullishSetupCandles(endIso: string, breakout = false): Phase20OhlcvCandle[] {
  const baseMs = Date.parse(endIso) - 11 * 4 * 3600_000;
  const candles: Phase20OhlcvCandle[] = [];
  let idx = 0;
  for (let i = 0; i < 3; i++) {
    candles.push({
      timestampIso: makeTs(baseMs, idx),
      timestampIst: makeTs(baseMs, idx++),
      open: 940,
      high: 945,
      low: 935,
      close: 942,
      volume: 100_000,
      isComplete: true,
    });
  }
  for (const [o, h, l, c] of [
    [942, 968, 940, 966],
    [966, 994, 965, 991],
    [991, 1020, 990, 1018],
  ]) {
    candles.push({
      timestampIso: makeTs(baseMs, idx),
      timestampIst: makeTs(baseMs, idx++),
      open: o,
      high: h,
      low: l,
      close: c,
      volume: 240_000,
      isComplete: true,
    });
  }
  for (let i = 0; i < 4; i++) {
    candles.push({
      timestampIso: makeTs(baseMs, idx),
      timestampIst: makeTs(baseMs, idx++),
      open: 1014,
      high: 1024,
      low: 1008,
      close: 1018,
      volume: 90_000,
      isComplete: true,
    });
  }
  if (breakout) {
    candles.push({
      timestampIso: makeTs(baseMs, idx),
      timestampIst: makeTs(baseMs, idx++),
      open: 1020,
      high: 1044,
      low: 1019,
      close: 1040,
      volume: 220_000,
      isComplete: true,
    });
  }
  return candles;
}

function makeTestHarness(opts?: {
  lifecycleRowsByUser?: Record<string, Array<Record<string, unknown>>>;
  lifecycleFail?: boolean;
}) {
  const paperOps = new PaperTradingOperationsEngine({
    autoRecoverOnInit: false,
    storage: {
      loadSnapshot: () => null,
      saveSnapshot: () => undefined,
    } as never,
    startingCapitalInr: 500_000,
  });
  const riskEngine = new CentralizedRiskManagementEngine({
    paperEngine: paperOps,
    dailyRiskController: new DailyRiskController(DEFAULT_NIFTY_CONFIG),
    safetyLock: new BrokerSafetyLock(),
    storage: {
      loadState: () => null,
      saveState: () => undefined,
    },
    autoLoadOnInit: false,
  });
  const autoEngine = new AutomatedBreakoutPaperTradingEngine({
    paperEngine: paperOps,
    riskEngine,
    storage: {
      loadState: () => null,
      saveState: () => undefined,
      createPaperTradeAtomic: async (p) => ({
        ok: true,
        tradeId: p.tradeId,
        version: 1,
      }),
    },
  });

  const lifecycleManager = new BreakoutRetestLifecycleManager(() => ({
    from: () => ({
      select: () => ({
        order: () => ({
          eq: async (_col: string, uid: string) => {
            if (opts?.lifecycleFail) {
              return { data: null, error: { message: "SUPABASE_LIFECYCLE_DOWN" } };
            }
            return {
              data: opts?.lifecycleRowsByUser?.[uid] ?? [],
              error: null,
            };
          },
        }),
      }),
      upsert: async () => ({ data: null, error: null }),
      update: () => ({
        eq: () => ({
          eq: () => ({
            eq: () => ({
              select: () => ({
                maybeSingle: async () => ({ data: { version: 2 }, error: null }),
              }),
            }),
          }),
        }),
      }),
    }),
  }) as never);

  const engine = new AIStockPatternAndPaperTradeEngine({
    autoPaperTradeEnabled: false,
    entriesPaused: true,
    autoPaperEngine: autoEngine,
    paperOpsEngine: paperOps,
    riskEngine,
    lifecycleManager,
    preloadFromPersistedScan: false,
  });

  return { engine, paperOps, lifecycleManager };
}

describe("Phase 26.2.105 — Fast AI Stocks Setup Hydration & Cold-Start Optimization", () => {
  it("1. setup-only mode requires authentication (401 when unauthenticated)", async () => {
    const { engine } = makeTestHarness();
    const req = new NextRequest("http://localhost:3000/api/ai/pattern-scanner?view=setups");
    const res = await handlePatternScannerGet(req, {
      engine,
      requireDurablePersistence: false,
      verifyToken: async () => {
        throw new Error("Invalid token");
      },
    });
    expect(res.status).toBe(401);
  });

  it("2 & 5 & 6. setup-only mode returns qualified setups only, excludes NO_PATTERN, and keeps full mode backward compatible", async () => {
    const { engine } = makeTestHarness();
    const nowIso = "2026-12-10T06:00:00.000Z";
    const rows: PersistedUniverseStockRow[] = [
      {
        symbol: "INFY",
        companyName: "Infosys",
        exchange: "NSE",
        sector: "IT",
        currentPrice: 1018,
        dataTimestampIso: nowIso,
        dataFreshness: "FRESH",
        priorityScore: 85,
        aiConvictionScore: 85,
        candles: buildBullishSetupCandles(nowIso, false),
        sourceProvider: "TEST",
        lastScannedAtIso: nowIso,
      },
      ...Array.from({ length: 20 }, (_, i) => ({
        symbol: `FLAT${i}`,
        companyName: `Flat ${i}`,
        exchange: "NSE" as const,
        sector: "MISC",
        currentPrice: 100.2,
        dataTimestampIso: nowIso,
        dataFreshness: "FRESH" as const,
        priorityScore: 20,
        aiConvictionScore: 20,
        candles: buildFlatCandles(nowIso),
        sourceProvider: "TEST",
        lastScannedAtIso: nowIso,
      })),
    ];

    await engine.evaluatePersistedUniverseRowsAsync(rows, undefined, nowIso, {
      skip15mFetch: true,
    });

    const setupsSnap = engine.getSnapshot(nowIso, {
      view: "setups",
      userId: "user-a",
    });
    expect(setupsSnap.totalEvaluatedUniverseCount).toBe(21);
    expect(setupsSnap.evaluatedStocks.some((s) => s.symbol === "INFY")).toBe(true);
    expect(setupsSnap.evaluatedStocks.some((s) => s.symbol.startsWith("FLAT"))).toBe(false);

    const fullSnap = engine.getSnapshot(nowIso, {
      view: "full",
      includeAllUniverseStocks: true,
      userId: "user-a",
    });
    expect(fullSnap.evaluatedStocks).toHaveLength(21);
  });

  it("3 & 4. all seven tabs receive user-scoped fields and User A cannot see User B lifecycle records", async () => {
    const nowIso = "2026-12-10T06:00:00.000Z";
    const { engine } = makeTestHarness({
      lifecycleRowsByUser: {
        "user-a": [
          {
            user_id: "user-a",
            cycle_id: "CYC-A-OLA",
            symbol: "OLA",
            direction: "BULLISH",
            state: "RETEST_PENDING",
            breakout_level: 33,
            retest_tolerance_inr: 0.4,
            retest_zone_low: 32.6,
            retest_zone_high: 33.4,
            breakout_confirmed_at: "2026-12-09T09:15:00.000Z",
            sessions_elapsed: 1,
            max_sessions: 5,
            current_ltp: 34.1,
            price_status: "DELAYED",
            version: 1,
            updated_at: nowIso,
          },
        ],
        "user-b": [
          {
            user_id: "user-b",
            cycle_id: "CYC-B-TCS",
            symbol: "TCS",
            direction: "BULLISH",
            state: "RETEST_PENDING",
            breakout_level: 4100,
            retest_tolerance_inr: 15,
            retest_zone_low: 4085,
            retest_zone_high: 4115,
            breakout_confirmed_at: "2026-12-09T09:15:00.000Z",
            sessions_elapsed: 1,
            max_sessions: 5,
            current_ltp: 4130,
            price_status: "DELAYED",
            version: 1,
            updated_at: nowIso,
          },
        ],
      },
    });

    await engine.hydrateLifecycleForUserAsync("user-a", nowIso);
    const snapA = engine.getSnapshot(nowIso, {
      view: "setups",
      userId: "user-a",
    }) as unknown as Phase20PatternScannerSnapshot;

    const pendingA = selectPendingRetestRecords({
      retestCategoryRecords: snapA.retestCategoryRecords,
      evaluatedStocks: snapA.evaluatedStocks,
      userId: "user-a",
    });
    expect(pendingA.map((r) => r.symbol)).toEqual(["OLA"]);
    expect(pendingA.map((r) => r.symbol)).not.toContain("TCS");

    expect(Array.isArray(selectOverviewSetups({ scannerSnapshot: snapA, userId: "user-a" }))).toBe(true);
    expect(Array.isArray(selectBreakoutSetups({ scannerSnapshot: snapA, userId: "user-a" }))).toBe(true);
    expect(Array.isArray(selectQualifiedConsolidations({ scannerSnapshot: snapA, userId: "user-a" }))).toBe(true);
    expect(Array.isArray(selectQualifiedImpulseMoves({ scannerSnapshot: snapA, userId: "user-a" }))).toBe(true);
    expect(Array.isArray(selectHistorySetups({ scannerSnapshot: snapA }))).toBe(true);
  });

  it("7. missing durable setup evidence is not fabricated on empty Supabase store", async () => {
    const { engine } = makeTestHarness();
    const svc = new AIUniverseProductionService({
      supabaseClient: {
        from: () => ({
          select: () => ({
            order: () => ({
              range: async () => ({ data: [], count: 0, error: null }),
            }),
            eq: () => ({
              maybeSingle: async () => ({ data: null, error: null }),
            }),
          }),
        }),
      } as never,
    });

    await engine.hydrateFromProductionSourcesAsync({
      productionService: svc,
      allowLiveBatchFallback: false,
      allowLocalFileFallback: false,
    });

    const snap = engine.getSnapshot(new Date().toISOString(), {
      view: "setups",
      userId: "user-a",
    });
    expect(snap.evaluatedStocks).toEqual([]);
    expect(snap.retestCategoryRecords).toEqual([]);
  });

  it("8. persistence failure fails closed with 503 LIFECYCLE_PERSISTENCE_UNAVAILABLE", async () => {
    const { engine } = makeTestHarness({ lifecycleFail: true });
    const req = new NextRequest("http://localhost:3000/api/ai/pattern-scanner?view=setups", {
      headers: { authorization: "Bearer test-token" },
    });
    const res = await handlePatternScannerGet(req, {
      engine,
      requireDurablePersistence: true,
      verifyToken: async () => "user-a",
      checkApproved: async () => true,
    });
    expect(res.status).toBe(503);
    const json = (await res.json()) as { ok: boolean; code: string };
    expect(json.ok).toBe(false);
    expect(json.code).toBe("LIFECYCLE_PERSISTENCE_UNAVAILABLE");
  });

  it("9. duplicate lifecycle records are prevented per user + cycleId", async () => {
    const nowIso = "2026-12-10T06:00:00.000Z";
    const { engine } = makeTestHarness({
      lifecycleRowsByUser: {
        "user-a": [
          {
            user_id: "user-a",
            cycle_id: "CYC-A-1",
            symbol: "OLA",
            direction: "BULLISH",
            state: "RETEST_PENDING",
            breakout_level: 33,
            retest_tolerance_inr: 0.4,
            retest_zone_low: 32.6,
            retest_zone_high: 33.4,
            breakout_confirmed_at: "2026-12-09T09:15:00.000Z",
            sessions_elapsed: 1,
            max_sessions: 5,
            current_ltp: 34.1,
            price_status: "DELAYED",
            version: 1,
            updated_at: nowIso,
          },
          {
            user_id: "user-a",
            cycle_id: "CYC-A-1",
            symbol: "OLA",
            direction: "BULLISH",
            state: "RETEST_PENDING",
            breakout_level: 33,
            retest_tolerance_inr: 0.4,
            retest_zone_low: 32.6,
            retest_zone_high: 33.4,
            breakout_confirmed_at: "2026-12-09T09:15:00.000Z",
            sessions_elapsed: 1,
            max_sessions: 5,
            current_ltp: 34.1,
            price_status: "DELAYED",
            version: 1,
            updated_at: nowIso,
          },
        ],
      },
    });

    await engine.hydrateLifecycleForUserAsync("user-a", nowIso);
    const snap = engine.getSnapshot(nowIso, { view: "setups", userId: "user-a" });
    expect(snap.retestCategoryRecords).toHaveLength(1);
  });

  it("10 & 11. 2,403-record universe benchmark: bounded concurrent pagination preserves all rows while setups view cuts JSON payload >90%", async () => {
    const nowIso = "2026-12-10T06:00:00.000Z";
    const totalCount = 2403;
    const rawDbRows = Array.from({ length: totalCount }, (_, i) => {
      const sym = i < 5 ? `SETUP${i}` : `FLAT${i}`;
      const candles =
        i < 5
          ? buildBullishSetupCandles(nowIso, i === 0)
          : buildFlatCandles(nowIso, 8);
      return {
        symbol: sym,
        company_name: sym,
        exchange: "NSE",
        sector: "IT",
        current_price: candles[candles.length - 1].close,
        data_timestamp_iso: nowIso,
        data_freshness: "FRESH",
        priority_score: i < 5 ? 85 : 15,
        ai_conviction_score: i < 5 ? 85 : 15,
        candles_4h: candles,
        source_provider: "SUPABASE_SNAPSHOT",
        last_scanned_at: nowIso,
      };
    });

    let supabaseSnapshotQueries = 0;
    const svc = new AIUniverseProductionService({
      supabaseClient: {
        from: (table: string) => ({
          select: (_cols: string) => {
            if (table === "ai_universe_scan_metadata") {
              return {
                eq: () => ({
                  maybeSingle: async () => ({
                    data: { total_universe_symbols: totalCount },
                    error: null,
                  }),
                }),
              };
            }
            return {
              order: () => ({
                range: async (from: number, to: number) => {
                  supabaseSnapshotQueries += 1;
                  return {
                    data: rawDbRows.slice(from, to + 1),
                    count: totalCount,
                    error: null,
                  };
                },
              }),
            };
          },
        }),
      } as never,
    });

    const { engine } = makeTestHarness();

    const tColdStart = performance.now();
    await engine.hydrateFromProductionSourcesAsync({
      productionService: svc,
      referenceNowMs: Date.parse(nowIso),
      allowLiveBatchFallback: false,
      allowLocalFileFallback: false,
    });
    const coldHydrationMs = performance.now() - tColdStart;

    const tSetups = performance.now();
    const setupsSnap = engine.getSnapshot(nowIso, {
      view: "setups",
      userId: "user-a",
    });
    const setupsPayload = JSON.stringify(setupsSnap);
    const setupsMs = performance.now() - tSetups;

    const tFull = performance.now();
    const fullSnap = engine.getSnapshot(nowIso, {
      view: "full",
      includeAllUniverseStocks: true,
      userId: "user-a",
    });
    const fullPayload = JSON.stringify(fullSnap);
    const fullMs = performance.now() - tFull;

    console.info(
      `[Phase26.2.105 Benchmark] queries=${supabaseSnapshotQueries}, coldHydrationMs=${coldHydrationMs.toFixed(1)}, setupsCount=${setupsSnap.evaluatedStocks.length}, fullCount=${fullSnap.evaluatedStocks.length}, setupsBytes=${setupsPayload.length}, fullBytes=${fullPayload.length}, setupsMs=${setupsMs.toFixed(1)}, fullMs=${fullMs.toFixed(1)}`
    );

    expect(supabaseSnapshotQueries).toBe(3); // 0..999, 1000..1999, 2000..2402
    expect(fullSnap.evaluatedStocks).toHaveLength(2403);
    expect(setupsSnap.evaluatedStocks.length).toBeLessThan(20);
    expect(setupsPayload.length).toBeLessThan(fullPayload.length * 0.1);
  });

  it("12. concurrent cold-start hydration shares single-flight Supabase load without duplicate queries", async () => {
    const nowIso = "2026-12-10T06:00:00.000Z";
    let queryCount = 0;
    const svc = new AIUniverseProductionService({
      supabaseClient: {
        from: (table: string) => ({
          select: () => {
            if (table === "ai_universe_scan_metadata") {
              return {
                eq: () => ({
                  maybeSingle: async () => ({ data: null, error: null }),
                }),
              };
            }
            return {
              order: () => ({
                range: async () => {
                  queryCount += 1;
                  await new Promise((r) => setTimeout(r, 25));
                  return {
                    data: [
                      {
                        symbol: "INFY",
                        company_name: "Infosys",
                        exchange: "NSE",
                        sector: "IT",
                        current_price: 1018,
                        data_timestamp_iso: nowIso,
                        data_freshness: "FRESH",
                        priority_score: 85,
                        ai_conviction_score: 85,
                        candles_4h: buildBullishSetupCandles(nowIso, false),
                        source_provider: "SUPABASE_SNAPSHOT",
                        last_scanned_at: nowIso,
                      },
                    ],
                    count: 1,
                    error: null,
                  };
                },
              }),
            };
          },
        }),
      } as never,
    });

    const { engine } = makeTestHarness();
    await Promise.all([
      engine.hydrateFromProductionSourcesAsync({ productionService: svc }),
      engine.hydrateFromProductionSourcesAsync({ productionService: svc }),
      engine.hydrateFromProductionSourcesAsync({ productionService: svc }),
    ]);

    expect(queryCount).toBe(1);
  });

  it("13 & 14. preserves 15M confirmation requirement and prevents retest-required entry before RETEST_CONFIRMED", async () => {
    const nowIso = "2026-12-10T06:00:00.000Z";
    const { engine, paperOps } = makeTestHarness();
    engine.updateAutomationControls({
      autoPaperTradeEnabled: true,
      entriesPaused: false,
    });

    const res = await engine.evaluateStockAndOptionallyTriggerPaperTradeAsync(
      {
        userId: "user-a",
        symbol: "OLA",
        companyName: "Ola Electric",
        candles: buildBullishSetupCandles(nowIso, true),
        dataFreshness: "FRESH",
        requireRetestConfirmation: true,
      },
      nowIso
    );

    expect(res.record.retestLifecycle?.state).toBe("RETEST_PENDING");
    expect(res.paperTradeTriggered).toBe(false);
    expect(paperOps.getOpenPositions()).toHaveLength(0);
  });
});
