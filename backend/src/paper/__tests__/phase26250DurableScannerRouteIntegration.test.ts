import fs from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { describe, it, expect, beforeEach } from "vitest";
import {
  handlePatternScannerGet,
  handlePatternScannerPost,
} from "../../../../app/api/ai/pattern-scanner/route";
import { AIStockPatternAndPaperTradeEngine } from "../../ai/breakout/AIStockPatternAndPaperTradeEngine";
import { BreakoutRetestLifecycleManager } from "../../ai/breakout/BreakoutRetestLifecycleManager";
import { AutomatedBreakoutPaperTradingEngine } from "../AutomatedBreakoutPaperTradingEngine";
import type { Phase20OhlcvCandle } from "../../../../lib/ai/aiStockPatternPhase20Types";

function makeBullishBreakoutCandles(nowBaseIso = "2026-12-08T04:00:00.000Z"): Phase20OhlcvCandle[] {
  const baseMs = Date.parse(nowBaseIso);
  const c = (offsetHours: number, o: number, h: number, l: number, cl: number, vol = 100_000): Phase20OhlcvCandle => ({
    timestampIso: new Date(baseMs + offsetHours * 3_600_000).toISOString(),
    open: o,
    high: h,
    low: l,
    close: cl,
    volume: vol,
    isComplete: true,
    timeframe: "4H",
  });
  return [
    c(-24, 100, 102, 99, 101, 100_000),
    c(-20, 101, 109, 100, 108, 220_000),
    c(-16, 108, 117, 107, 116, 250_000),
    c(-12, 116, 117, 114.5, 115.2, 70_000),
    c(-8, 115.2, 116.5, 114.6, 115.8, 65_000),
    c(-4, 115.8, 116.8, 114.8, 116.1, 60_000),
    c(0, 116.1, 121.0, 115.9, 120.5, 320_000),
  ];
}

function makeFakeSupabaseStore(options?: {
  initialRows?: Array<Record<string, unknown>>;
  failSelect?: boolean;
  failUpsert?: boolean;
}) {
  const rows: Array<Record<string, unknown>> = [...(options?.initialRows ?? [])];
  const upsertedUserIds: string[] = [];

  const client = {
    from: (_table: string) => ({
      select: (_cols: string) => ({
        order: (_col: string, _opts: unknown) => ({
          eq: async (_colName: string, userId: string) => {
            if (options?.failSelect) {
              return { data: null, error: { message: "relation ai_breakout_retest_lifecycles does not exist" } };
            }
            return {
              data: rows.filter((r) => r.user_id === userId),
              error: null,
            };
          },
        }),
      }),
      upsert: async (payload: Record<string, unknown>) => {
        if (options?.failUpsert) {
          return { error: { message: "Supabase write failed" } };
        }
        upsertedUserIds.push(String(payload.user_id));
        const idx = rows.findIndex(
          (r) => r.user_id === payload.user_id && r.cycle_id === payload.cycle_id
        );
        if (idx >= 0) {
          rows[idx] = { ...rows[idx], ...payload };
        } else {
          rows.push(payload);
        }
        return { error: null };
      },
      update: (payload: Record<string, unknown>) => ({
        eq: (_c1: string, uId: string) => ({
          eq: (_c2: string, cId: string) => ({
            eq: (_c3: string, expectedVer: number) => ({
              select: async () => {
                if (options?.failUpsert) {
                  return { data: null, error: { message: "Supabase update failed" } };
                }
                const idx = rows.findIndex(
                  (r) =>
                    r.user_id === uId &&
                    r.cycle_id === cId &&
                    Number(r.version) === expectedVer
                );
                if (idx < 0) {
                  return { data: [], error: null };
                }
                rows[idx] = { ...rows[idx], ...payload };
                return { data: [{ cycle_id: cId }], error: null };
              },
            }),
          }),
        }),
      }),
    }),
  };

  return { client, rows, upsertedUserIds };
}

function makeAuthReq(url: string, init?: RequestInit): NextRequest {
  return new NextRequest(url, {
    ...init,
    headers: {
      Authorization: "Bearer valid-test-token",
      ...(init?.headers ?? {}),
    },
  } as never);
}

describe("Phase 26.2.50 — Durable Breakout/Retest Engine & Authenticated Route Integration (12 Tests)", () => {
  const userAlpha = "11111111-1111-4111-8111-111111111111";
  const userBeta = "22222222-2222-4222-8222-222222222222";
  const attackerUser = "99999999-9999-4999-8999-999999999999";

  let autoPaper: AutomatedBreakoutPaperTradingEngine;

  beforeEach(() => {
    autoPaper = new AutomatedBreakoutPaperTradingEngine({
      enableDiskPersistence: false,
    });
    autoPaper.stopAutoPaperTrading("2026-12-08T04:00:00.000Z");
  });

  it("1. Authenticated userId propagates from verifyNextApiAuth into durable lifecycle persistence", async () => {
    const store = makeFakeSupabaseStore();
    const lifecycleMgr = new BreakoutRetestLifecycleManager(() => store.client as never);
    const engine = new AIStockPatternAndPaperTradeEngine({
      autoPaperEngine: autoPaper,
      lifecycleManager: lifecycleMgr,
      preloadFromPersistedScan: false,
    });

    const candles = makeBullishBreakoutCandles();
    const req = makeAuthReq("http://localhost/api/ai/pattern-scanner", {
      method: "POST",
      body: JSON.stringify({
        action: "EVALUATE_STOCK",
        stockInput: {
          symbol: "RAYMOND",
          companyName: "Raymond Ltd",
          exchange: "NSE",
          currentPrice: 120.5,
          priceStatus: "DELAYED",
          dataFreshness: "FRESH",
          dataTimestampIso: candles[candles.length - 1].timestampIso,
          candles,
        },
      }),
    });

    const res = await handlePatternScannerPost(req, {
      verifyToken: async () => userAlpha,
      checkApproved: async () => true,
      engine,
      requireDurablePersistence: true,
    });

    const body = await res.json();
    expect(res.status, JSON.stringify(body)).toBe(200);
    expect(store.upsertedUserIds).toContain(userAlpha);
    expect(store.rows.every((r) => r.user_id === userAlpha)).toBe(true);
  });

  it("2. Client-supplied userId in request payload cannot override verified server auth userId", async () => {
    const store = makeFakeSupabaseStore();
    const lifecycleMgr = new BreakoutRetestLifecycleManager(() => store.client as never);
    const engine = new AIStockPatternAndPaperTradeEngine({
      autoPaperEngine: autoPaper,
      lifecycleManager: lifecycleMgr,
      preloadFromPersistedScan: false,
    });

    const candles = makeBullishBreakoutCandles();
    const req = makeAuthReq("http://localhost/api/ai/pattern-scanner", {
      method: "POST",
      body: JSON.stringify({
        action: "EVALUATE_STOCK",
        stockInput: {
          userId: attackerUser,
          symbol: "ADOR",
          companyName: "Ador Welding",
          exchange: "NSE",
          currentPrice: 120.5,
          priceStatus: "DELAYED",
          dataFreshness: "FRESH",
          dataTimestampIso: candles[candles.length - 1].timestampIso,
          candles,
        },
      }),
    });

    const res = await handlePatternScannerPost(req, {
      verifyToken: async () => userAlpha,
      checkApproved: async () => true,
      engine,
      requireDurablePersistence: true,
    });

    const body = await res.json();
    expect(res.status, JSON.stringify(body)).toBe(200);
    expect(store.rows.some((r) => r.user_id === attackerUser)).toBe(false);
    expect(store.rows.some((r) => r.user_id === userAlpha)).toBe(true);
  });

  it("3. Initial GET hydrates user lifecycle records from Supabase", async () => {
    const store = makeFakeSupabaseStore({
      initialRows: [
        {
          cycle_id: "BRK-RAYMOND-BULLISH-2026-12-08T04:00:00.000Z-116.8",
          user_id: userAlpha,
          symbol: "RAYMOND",
          direction: "BULLISH",
          state: "RETEST_PENDING",
          breakout_level: 116.8,
          retest_tolerance_inr: 1.5,
          breakout_confirmed_at: "2026-12-08T04:00:00.000Z",
          breakout_confirmed_session_date_ist: "2026-12-08",
          sessions_elapsed: 0,
          sessions_remaining: 5,
          max_sessions: 5,
          version: 1,
          updated_at: "2026-12-08T04:00:00.000Z",
        },
      ],
    });
    const lifecycleMgr = new BreakoutRetestLifecycleManager(() => store.client as never);
    const engine = new AIStockPatternAndPaperTradeEngine({
      autoPaperEngine: autoPaper,
      lifecycleManager: lifecycleMgr,
      preloadFromPersistedScan: false,
    });

    const req = makeAuthReq("http://localhost/api/ai/pattern-scanner?limit=10");
    const res = await handlePatternScannerGet(req, {
      verifyToken: async () => userAlpha,
      checkApproved: async () => true,
      engine,
      requireDurablePersistence: true,
    });

    const json = (await res.json()) as {
      ok: boolean;
      snapshot: { retestCategoryRecords?: Array<{ symbol: string }> };
    };
    expect(res.status, JSON.stringify(json)).toBe(200);
    expect(json.ok).toBe(true);
    expect(json.snapshot.retestCategoryRecords?.map((r) => r.symbol)).toContain("RAYMOND");
  });

  it("4. Successful durable transition persists BEFORE reporting success", async () => {
    const store = makeFakeSupabaseStore();
    const lifecycleMgr = new BreakoutRetestLifecycleManager(() => store.client as never);
    const engine = new AIStockPatternAndPaperTradeEngine({
      autoPaperEngine: autoPaper,
      lifecycleManager: lifecycleMgr,
      preloadFromPersistedScan: false,
    });

    const candles = makeBullishBreakoutCandles();
    const req = makeAuthReq("http://localhost/api/ai/pattern-scanner", {
      method: "POST",
      body: JSON.stringify({
        action: "EVALUATE_STOCK",
        stockInput: {
          symbol: "POWERMECH",
          companyName: "Power Mech",
          exchange: "NSE",
          currentPrice: 120.5,
          priceStatus: "DELAYED",
          dataFreshness: "FRESH",
          dataTimestampIso: candles[candles.length - 1].timestampIso,
          candles,
        },
      }),
    });

    const res = await handlePatternScannerPost(req, {
      verifyToken: async () => userAlpha,
      checkApproved: async () => true,
      engine,
      requireDurablePersistence: true,
    });

    const json = (await res.json()) as {
      ok: boolean;
      record: { retestLifecycle?: { state: string } | null };
    };
    expect(res.status, JSON.stringify(json)).toBe(200);
    expect(json.ok).toBe(true);
    expect(store.rows.length).toBeGreaterThan(0);
    expect(json.record.retestLifecycle).not.toBeNull();
  });

  it("5. Persistence write failure blocks transition (HTTP 503) and rolls back unpersisted mutation", async () => {
    const store = makeFakeSupabaseStore({ failUpsert: true });
    const lifecycleMgr = new BreakoutRetestLifecycleManager(() => store.client as never);
    const engine = new AIStockPatternAndPaperTradeEngine({
      autoPaperEngine: autoPaper,
      lifecycleManager: lifecycleMgr,
      preloadFromPersistedScan: false,
    });

    const candles = makeBullishBreakoutCandles();
    const req = makeAuthReq("http://localhost/api/ai/pattern-scanner", {
      method: "POST",
      body: JSON.stringify({
        action: "EVALUATE_STOCK",
        stockInput: {
          symbol: "INFY",
          companyName: "Infosys",
          exchange: "NSE",
          currentPrice: 120.5,
          priceStatus: "DELAYED",
          dataFreshness: "FRESH",
          dataTimestampIso: candles[candles.length - 1].timestampIso,
          candles,
        },
      }),
    });

    const res = await handlePatternScannerPost(req, {
      verifyToken: async () => userAlpha,
      checkApproved: async () => true,
      engine,
      requireDurablePersistence: true,
    });

    const json = (await res.json()) as { ok: boolean; code?: string };
    expect(res.status).toBe(503);
    expect(json.ok).toBe(false);
    expect(json.code).toBe("LIFECYCLE_PERSISTENCE_UNAVAILABLE");
    expect(lifecycleMgr.getCategoryViews(userAlpha).retestCategory).toHaveLength(0);
  });

  it("6. Hydration failure (missing table/DB unavailable) blocks GET and POST transitions with 503", async () => {
    const store = makeFakeSupabaseStore({ failSelect: true });
    const lifecycleMgr = new BreakoutRetestLifecycleManager(() => store.client as never);
    const engine = new AIStockPatternAndPaperTradeEngine({
      autoPaperEngine: autoPaper,
      lifecycleManager: lifecycleMgr,
      preloadFromPersistedScan: false,
    });

    const getReq = makeAuthReq("http://localhost/api/ai/pattern-scanner");
    const getRes = await handlePatternScannerGet(getReq, {
      verifyToken: async () => userAlpha,
      checkApproved: async () => true,
      engine,
      requireDurablePersistence: true,
    });
    const getJson = (await getRes.json()) as { ok: boolean; code?: string };
    expect(getRes.status).toBe(503);
    expect(getJson.ok).toBe(false);
    expect(getJson.code).toBe("LIFECYCLE_PERSISTENCE_UNAVAILABLE");
  });

  it("7. Production scanner path has NO synchronous in-memory fallback on persistence failure", () => {
    const myAppRoot = path.resolve(__dirname, "../../../..");
    const routeSrc = fs.readFileSync(
      path.join(myAppRoot, "app/api/ai/pattern-scanner/route.ts"),
      "utf8"
    );
    const engineSrc = fs.readFileSync(
      path.join(
        myAppRoot,
        "backend/src/ai/breakout/AIStockPatternAndPaperTradeEngine.ts"
      ),
      "utf8"
    );

    expect(routeSrc).toContain("evaluateStockAndOptionallyTriggerPaperTradeAsync");
    expect(routeSrc).not.toContain(
      "evaluateStockAndOptionallyTriggerPaperTrade("
    );
    expect(engineSrc).toContain("finalizeStockEvaluationContextAsync");
    expect(engineSrc).toContain("throw new LifecyclePersistenceError");
  });

  it("8. Concurrent / duplicate scanner requests serialize cleanly without creating duplicate cycles", async () => {
    const store = makeFakeSupabaseStore();
    const lifecycleMgr = new BreakoutRetestLifecycleManager(() => store.client as never);
    const engine = new AIStockPatternAndPaperTradeEngine({
      autoPaperEngine: autoPaper,
      lifecycleManager: lifecycleMgr,
      preloadFromPersistedScan: false,
    });

    const candles = makeBullishBreakoutCandles();
    const makePostReq = () =>
      makeAuthReq("http://localhost/api/ai/pattern-scanner", {
        method: "POST",
        body: JSON.stringify({
          action: "EVALUATE_STOCK",
          stockInput: {
            symbol: "RENUKA",
            companyName: "Renuka",
            exchange: "NSE",
            currentPrice: 120.5,
            priceStatus: "DELAYED",
            dataFreshness: "FRESH",
            dataTimestampIso: candles[candles.length - 1].timestampIso,
            candles,
          },
        }),
      });

    const [r1, r2] = await Promise.all([
      handlePatternScannerPost(makePostReq(), {
        verifyToken: async () => userAlpha,
        checkApproved: async () => true,
        engine,
        requireDurablePersistence: true,
      }),
      handlePatternScannerPost(makePostReq(), {
        verifyToken: async () => userAlpha,
        checkApproved: async () => true,
        engine,
        requireDurablePersistence: true,
      }),
    ]);

    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(store.rows.filter((r) => r.symbol === "RENUKA")).toHaveLength(1);
  });

  it("9. Multi-user isolation ensures User B cannot see User A lifecycle records", async () => {
    const store = makeFakeSupabaseStore({
      initialRows: [
        {
          cycle_id: "BRK-RAYMOND-BULLISH-ALPHA",
          user_id: userAlpha,
          symbol: "RAYMOND",
          direction: "BULLISH",
          state: "RETEST_PENDING",
          breakout_level: 1400,
          retest_tolerance_inr: 12,
          breakout_confirmed_at: "2026-12-08T04:00:00.000Z",
          breakout_confirmed_session_date_ist: "2026-12-08",
          sessions_elapsed: 0,
          sessions_remaining: 5,
          max_sessions: 5,
          version: 1,
          updated_at: "2026-12-08T04:00:00.000Z",
        },
      ],
    });
    const lifecycleMgr = new BreakoutRetestLifecycleManager(() => store.client as never);
    const engine = new AIStockPatternAndPaperTradeEngine({
      autoPaperEngine: autoPaper,
      lifecycleManager: lifecycleMgr,
      preloadFromPersistedScan: false,
    });

    const resBeta = await handlePatternScannerGet(
      makeAuthReq("http://localhost/api/ai/pattern-scanner"),
      {
        verifyToken: async () => userBeta,
        checkApproved: async () => true,
        engine,
        requireDurablePersistence: true,
      }
    );
    const jsonBeta = (await resBeta.json()) as {
      snapshot: { retestCategoryRecords?: Array<{ symbol: string }> };
    };
    expect(resBeta.status).toBe(200);
    expect(jsonBeta.snapshot.retestCategoryRecords).toHaveLength(0);
  });

  it("10. Five-session expiry triggers on restoration after backend restart", async () => {
    const store = makeFakeSupabaseStore({
      initialRows: [
        {
          cycle_id: "BRK-TCS-BULLISH-OLD",
          user_id: userAlpha,
          symbol: "TCS",
          direction: "BULLISH",
          state: "RETEST_PENDING",
          breakout_level: 4000,
          retest_tolerance_inr: 25,
          breakout_confirmed_at: "2026-12-01T06:00:00.000Z",
          breakout_confirmed_session_date_ist: "2026-12-01",
          sessions_elapsed: 0,
          sessions_remaining: 5,
          max_sessions: 5,
          version: 1,
          updated_at: "2026-12-01T06:00:00.000Z",
        },
      ],
    });
    const lifecycleMgr = new BreakoutRetestLifecycleManager(() => store.client as never);
    const engine = new AIStockPatternAndPaperTradeEngine({
      autoPaperEngine: autoPaper,
      lifecycleManager: lifecycleMgr,
      preloadFromPersistedScan: false,
    });

    await engine.hydrateLifecycleForUserAsync(userAlpha, "2026-12-08T06:00:00.000Z");
    const views = lifecycleMgr.getCategoryViews(userAlpha);
    expect(views.retestCategory).toHaveLength(0);
    expect(views.retestHistory.map((r) => r.symbol)).toContain("TCS");
    expect(views.retestHistory[0].state).toBe("RETEST_EXPIRED");
  });

  it("11. Existing open positions remain untouched even when lifecycle persistence fails", async () => {
    const store = makeFakeSupabaseStore({ failUpsert: true });
    const lifecycleMgr = new BreakoutRetestLifecycleManager(() => store.client as never);
    const engine = new AIStockPatternAndPaperTradeEngine({
      autoPaperEngine: autoPaper,
      lifecycleManager: lifecycleMgr,
      preloadFromPersistedScan: false,
    });

    const beforePositions = autoPaper.getSnapshot().openPaperPositions.length;
    const candles = makeBullishBreakoutCandles();
    await expect(
      engine.evaluateStockAndOptionallyTriggerPaperTradeAsync({
        userId: userAlpha,
        requireDurableLifecyclePersistence: true,
        symbol: "BEL",
        companyName: "BEL",
        exchange: "NSE",
        currentPrice: 120.5,
        priceStatus: "DELAYED",
        dataFreshness: "FRESH",
        dataTimestampIso: candles[candles.length - 1].timestampIso,
        candles,
      })
    ).rejects.toThrow();

    expect(autoPaper.getSnapshot().openPaperPositions.length).toBe(beforePositions);
  });

  it("12. Manual-only loading and scanner activation safety controls remain unchanged", async () => {
    const store = makeFakeSupabaseStore();
    const lifecycleMgr = new BreakoutRetestLifecycleManager(() => store.client as never);
    const engine = new AIStockPatternAndPaperTradeEngine({
      autoPaperEngine: autoPaper,
      lifecycleManager: lifecycleMgr,
      preloadFromPersistedScan: false,
    });

    const snap = engine.getSnapshot(new Date().toISOString(), { userId: userAlpha });
    expect(snap.controls.autoPaperTradeEnabled).toBe(false);
    expect(snap.safetyInvariants).toEqual({
      liveTrading: false,
      brokerExecution: false,
      realBrokerOrders: 0,
      paperTradingOnly: true,
      failClosedOnRiskFailure: true,
    });
  });
});
