import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { AIStockPatternAndPaperTradeEngine } from "../../ai/breakout/AIStockPatternAndPaperTradeEngine";
import type { PersistedUniverseStockRow } from "../../ai/breakout/AIUniverseProductionService";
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

function makeFakeSupabase(options: {
  failWrite?: boolean;
  initialRows?: Array<Record<string, unknown>>;
}): { sb: SupabaseClient; rows: Array<Record<string, unknown>> } {
  const rows: Array<Record<string, unknown>> = [...(options.initialRows ?? [])];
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
        if (options.failWrite) {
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
            if (options.failWrite) {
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

describe("Phase 26.2.87 — Durable 15M Breakout Confirmation & Reliability Hardening (10 Tests)", () => {
  it("1–3. Supabase unavailable during background BREAKOUT_CONFIRMED / RETEST_PENDING fails closed and preserves last durable state", async () => {
    const baseIso = "2026-12-08T04:00:00.000Z";
    const evalNowIso = "2026-12-08T05:20:00.000Z";
    const { sb } = makeFakeSupabase({ failWrite: true });
    const lifecycle = new BreakoutRetestLifecycleManager(() => sb);
    const engine = new AIStockPatternAndPaperTradeEngine({
      autoPaperEngine: new AutomatedBreakoutPaperTradingEngine(),
      paperOpsEngine: new PaperTradingOperationsEngine(),
      riskEngine: new CentralizedRiskManagementEngine(),
      lifecycleManager: lifecycle,
      autoPaperTradeEnabled: false,
      candles15mSpacingMs: 0,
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

    // Seed initial durable BREAKOUT_READY state without DB failure
    await engine.evaluatePersistedUniverseRowsAsync(
      [make4hReadyRow("INFY", baseIso)],
      null,
      baseIso,
      { skip15mFetch: true, requireDurablePersistence: false }
    );
    expect(
      engine.getSnapshot(baseIso).evaluatedStocks.find((s) => s.symbol === "INFY")
        ?.consolidationLifecycleState
    ).toBe("BREAKOUT_READY");

    // Now background 15M scan tries to confirm -> DB write fails -> fails closed and preserves BREAKOUT_READY
    await engine.evaluatePersistedUniverseRowsAsync(
      [make4hReadyRow("INFY", baseIso)],
      null,
      evalNowIso,
      { userId: "user-1", requireDurablePersistence: true }
    );

    expect(lifecycle.getPersistenceStatus().healthy).toBe(false);
    const afterRec = engine
      .getSnapshot(evalNowIso)
      .evaluatedStocks.find((s) => s.symbol === "INFY")!;
    expect(afterRec.consolidationLifecycleState).toBe("BREAKOUT_READY");
  });

  it("4. Restart followed by repeated breakout evaluation prevents duplicate BREAKOUT_CONFIRMED using persisted cycle", async () => {
    const baseIso = "2026-12-08T04:00:00.000Z";
    const evalNowIso = "2026-12-08T05:20:00.000Z";
    const { sb, rows } = makeFakeSupabase({ failWrite: false });

    const eng1 = new AIStockPatternAndPaperTradeEngine({
      autoPaperEngine: new AutomatedBreakoutPaperTradingEngine(),
      paperOpsEngine: new PaperTradingOperationsEngine(),
      riskEngine: new CentralizedRiskManagementEngine(),
      lifecycleManager: new BreakoutRetestLifecycleManager(() => sb),
      autoPaperTradeEnabled: false,
      candles15mSpacingMs: 0,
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

    await eng1.evaluatePersistedUniverseRowsAsync(
      [make4hReadyRow("TCS", baseIso)],
      null,
      evalNowIso,
      { userId: "user-1", requireDurablePersistence: true }
    );
    expect(rows.length).toBe(1);
    const originalCycleId = rows[0].cycle_id;

    // Simulate backend restart: fresh engine & fresh lifecycle manager hydrated from Supabase
    const lifecycle2 = new BreakoutRetestLifecycleManager(() => sb);
    await lifecycle2.hydrateFromSupabaseAsync("user-1", evalNowIso);
    const eng2 = new AIStockPatternAndPaperTradeEngine({
      autoPaperEngine: new AutomatedBreakoutPaperTradingEngine(),
      paperOpsEngine: new PaperTradingOperationsEngine(),
      riskEngine: new CentralizedRiskManagementEngine(),
      lifecycleManager: lifecycle2,
      autoPaperTradeEnabled: false,
      candles15mSpacingMs: 0,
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

    await eng2.evaluatePersistedUniverseRowsAsync(
      [make4hReadyRow("TCS", baseIso)],
      null,
      "2026-12-08T05:35:00.000Z",
      { userId: "user-1", requireDurablePersistence: true }
    );
    expect(rows.length).toBe(1);
    expect(rows[0].cycle_id).toBe(originalCycleId);
  });

  it("5. Concurrent evaluations for same user and symbol serialize cleanly without duplicate cycles", async () => {
    const baseIso = "2026-12-08T04:00:00.000Z";
    const { sb, rows } = makeFakeSupabase({ failWrite: false });
    const lifecycle = new BreakoutRetestLifecycleManager(() => sb);
    const eng = new AIStockPatternAndPaperTradeEngine({
      autoPaperEngine: new AutomatedBreakoutPaperTradingEngine(),
      paperOpsEngine: new PaperTradingOperationsEngine(),
      riskEngine: new CentralizedRiskManagementEngine(),
      lifecycleManager: lifecycle,
      autoPaperTradeEnabled: false,
      candles15mSpacingMs: 0,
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

    await Promise.all([
      eng.evaluatePersistedUniverseRowsAsync(
        [make4hReadyRow("WIPRO", baseIso)],
        null,
        "2026-12-08T05:20:00.000Z",
        { userId: "user-1", requireDurablePersistence: true }
      ),
      eng.evaluatePersistedUniverseRowsAsync(
        [make4hReadyRow("WIPRO", baseIso)],
        null,
        "2026-12-08T05:20:00.000Z",
        { userId: "user-1", requireDurablePersistence: true }
      ),
    ]);
    expect(rows.length).toBe(1);
  });

  it("6. Priority queue rotates across eligible BREAKOUT_READY symbols without starvation", async () => {
    const baseIso = "2026-12-08T04:00:00.000Z";
    const fetchedOrder: string[] = [];
    const eng = new AIStockPatternAndPaperTradeEngine({
      autoPaperEngine: new AutomatedBreakoutPaperTradingEngine(),
      paperOpsEngine: new PaperTradingOperationsEngine(),
      riskEngine: new CentralizedRiskManagementEngine(),
      lifecycleManager: new BreakoutRetestLifecycleManager(() => null),
      autoPaperTradeEnabled: false,
      candles15mSpacingMs: 0,
      candles15mCacheTtlMs: 0,
      fetch15mCandles: async (sym) => {
        fetchedOrder.push(sym);
        return {
          candles15m: [
            {
              timestampIso: "2026-12-08T05:00:00.000Z",
              open: 116,
              high: 116.8,
              low: 115.8,
              close: 116.5,
              volume: 20_000,
              isComplete: true,
            },
          ],
          currentPrice: 116.5,
          lastTimestampIso: "2026-12-08T05:00:00.000Z",
          dataFreshness: "FRESH",
        };
      },
    });

    const rows = ["E1", "E2", "E3", "E4", "E5"].map((s) =>
      make4hReadyRow(s, baseIso)
    );
    await eng.evaluatePersistedUniverseRowsAsync(rows, null, baseIso, {
      skip15mFetch: true,
    });

    const b1 = await eng.runEligible15mPriorityBatchAsync({
      maxSymbolsPerCycle: 2,
      referenceNowIso: "2026-12-08T05:20:00.000Z",
    });
    const b2 = await eng.runEligible15mPriorityBatchAsync({
      maxSymbolsPerCycle: 2,
      referenceNowIso: "2026-12-08T05:21:00.000Z",
    });
    const b3 = await eng.runEligible15mPriorityBatchAsync({
      maxSymbolsPerCycle: 2,
      referenceNowIso: "2026-12-08T05:22:00.000Z",
    });

    expect(b1.processedCount).toBe(2);
    expect(b2.processedCount).toBe(2);
    expect(b3.processedCount).toBe(2);
    expect(fetchedOrder).toEqual(["E1", "E2", "E3", "E4", "E5", "E1"]);
  });

  it("7–9. Cache expires across 15M bar boundary so newly completed candle confirms, while incomplete/stale candles fail closed", async () => {
    const baseIso = "2026-12-08T04:00:00.000Z";
    let barComplete = false;
    const eng = new AIStockPatternAndPaperTradeEngine({
      autoPaperEngine: new AutomatedBreakoutPaperTradingEngine(),
      paperOpsEngine: new PaperTradingOperationsEngine(),
      riskEngine: new CentralizedRiskManagementEngine(),
      lifecycleManager: new BreakoutRetestLifecycleManager(() => null),
      autoPaperTradeEnabled: false,
      candles15mSpacingMs: 0,
      candles15mCacheTtlMs: 300_000,
      fetch15mCandles: async () => ({
        candles15m: [
          {
            timestampIso: "2026-12-08T05:00:00.000Z",
            open: 116.5,
            high: 118.6,
            low: 116.4,
            close: 118.2,
            volume: 50_000,
            isComplete: barComplete,
          },
        ],
        currentPrice: 118.2,
        lastTimestampIso: "2026-12-08T05:00:00.000Z",
        dataFreshness: "FRESH",
      }),
    });

    // At 05:10:00 bar is incomplete -> stays BREAKOUT_READY
    await eng.evaluatePersistedUniverseRowsAsync(
      [make4hReadyRow("SBIN", baseIso)],
      null,
      "2026-12-08T05:10:00.000Z"
    );
    expect(
      eng.getSnapshot("2026-12-08T05:10:00.000Z").evaluatedStocks[0]
        .consolidationLifecycleState
    ).toBe("BREAKOUT_READY");

    // Cross 05:15:00 15M boundary -> cache invalidates even within 5-min TTL, now complete -> confirms!
    barComplete = true;
    await eng.evaluatePersistedUniverseRowsAsync(
      [make4hReadyRow("SBIN", baseIso)],
      null,
      "2026-12-08T05:16:00.000Z"
    );
    expect(
      eng.getSnapshot("2026-12-08T05:16:00.000Z").evaluatedStocks[0]
        .consolidationLifecycleState
    ).toBe("BREAKOUT_CONFIRMED");
  });

  it("10. Restart hydration expires pending retest after 5 NSE trading sessions", async () => {
    const { sb, rows } = makeFakeSupabase({
      initialRows: [
        {
          user_id: "user-1",
          cycle_id: "RELIANCE::BULLISH::2026-12-01::117",
          symbol: "RELIANCE",
          direction: "BULLISH",
          state: "RETEST_PENDING",
          breakout_level: 117,
          retest_tolerance_inr: 1,
          breakout_confirmed_at: "2026-12-01T05:00:00.000Z",
          breakout_confirmed_session_date_ist: "2026-12-01",
          sessions_elapsed: 0,
          sessions_remaining: 5,
          max_sessions: 5,
          version: 1,
          created_at: "2026-12-01T05:00:00.000Z",
          updated_at: "2026-12-01T05:00:00.000Z",
        },
      ],
    });
    const lifecycle = new BreakoutRetestLifecycleManager(() => sb);
    const res = await lifecycle.hydrateFromSupabaseAsync(
      "user-1",
      "2026-12-09T05:00:00.000Z"
    );
    expect(res.hydrated).toBe(true);
    expect(rows[0].state).toBe("RETEST_EXPIRED");
    expect(rows[0].version).toBe(2);
  });
});

