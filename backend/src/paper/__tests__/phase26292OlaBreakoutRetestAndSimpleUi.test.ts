import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  AIStockPatternAndPaperTradeEngine,
  LifecyclePersistenceError,
  type Phase20OhlcvCandle,
} from "../../ai/breakout/AIStockPatternAndPaperTradeEngine";
import {
  AutomatedBreakoutPaperTradingEngine,
  type Phase15StorageAdapter,
} from "../AutomatedBreakoutPaperTradingEngine";
import { CentralizedRiskManagementEngine } from "../../risk/CentralizedRiskManagementEngine";
import { PaperTradingOperationsEngine } from "../PaperTradingOperationsEngine";
import { BreakoutRetestLifecycleManager } from "../../ai/breakout/BreakoutRetestLifecycleManager";

function makeOla4hSetupCandles(): Phase20OhlcvCandle[] {
  const candles: Phase20OhlcvCandle[] = [];
  const startMs = Date.parse("2026-12-01T03:45:00.000Z");
  for (let i = 0; i < 20; i++) {
    candles.push({
      timestampIso: new Date(startMs + i * 4 * 3600_000).toISOString(),
      open: 27.5,
      high: 28.0,
      low: 27.2,
      close: 27.7,
      volume: 100_000,
      isComplete: true,
    });
  }
  // 3 strong bullish impulse candles
  const impulse = [
    { o: 27.7, h: 29.6, l: 27.6, c: 29.5, v: 260_000 },
    { o: 29.5, h: 31.4, l: 29.4, c: 31.3, v: 300_000 },
    { o: 31.3, h: 33.0, l: 31.2, c: 32.9, v: 340_000 },
  ];
  impulse.forEach((b, idx) => {
    candles.push({
      timestampIso: new Date(startMs + (20 + idx) * 4 * 3600_000).toISOString(),
      open: b.o,
      high: b.h,
      low: b.l,
      close: b.c,
      volume: b.v,
      isComplete: true,
    });
  });
  // 4 tight consolidation candles with consHigh = 33.00, consLow = 32.10
  const cons = [
    { o: 32.9, h: 33.0, l: 32.2, c: 32.5, v: 90_000 },
    { o: 32.5, h: 32.9, l: 32.1, c: 32.6, v: 85_000 },
    { o: 32.6, h: 33.0, l: 32.3, c: 32.7, v: 80_000 },
    { o: 32.7, h: 32.95, l: 32.4, c: 32.85, v: 75_000 },
  ];
  cons.forEach((b, idx) => {
    candles.push({
      timestampIso: new Date(startMs + (23 + idx) * 4 * 3600_000).toISOString(),
      open: b.o,
      high: b.h,
      low: b.l,
      close: b.c,
      volume: b.v,
      isComplete: true,
    });
  });
  return candles;
}

function createOlaEngines(opts?: {
  rpcOk?: boolean;
  lifecycleShouldFail?: boolean;
}) {
  let savedState: any = null;
  const createPaperTradeAtomic = vi.fn(async (payload: any) => {
    if (opts?.rpcOk === false) {
      return { ok: false, reason: "SUPABASE_RPC_FAILED" };
    }
    return { ok: true, tradeId: payload.tradeId, version: 1 };
  });

  const storage: Phase15StorageAdapter = {
    loadState: () => savedState,
    loadStateResult: () =>
      savedState
        ? { status: "VALID_PERSISTED", state: structuredClone(savedState) }
        : { status: "MISSING_STATE", state: null },
    saveState: (s) => {
      savedState = structuredClone(s);
    },
    hydrateFromSupabase: async () => undefined,
    createPaperTradeAtomic,
  };

  const paperOps = new PaperTradingOperationsEngine({
    autoRecoverOnInit: false,
    storage: {
      loadSnapshot: () => null,
      saveSnapshot: () => undefined,
    } as any,
  });
  const riskEngine = new CentralizedRiskManagementEngine({
    paperEngine: paperOps,
    storage: { loadState: () => null, saveState: () => undefined },
    autoLoadOnInit: false,
  });
  const autoPaper = new AutomatedBreakoutPaperTradingEngine({
    storage,
    paperEngine: paperOps,
    riskEngine,
    autoPaperTradingEnabled: true,
    entriesPaused: false,
  });
  const lifecycleManager = new BreakoutRetestLifecycleManager(
    () =>
      ({
        from: () => ({
          select: () => ({
            eq: () => ({
              order: async () => ({ data: [], error: null }),
            }),
          }),
          upsert: async () =>
            opts?.lifecycleShouldFail
              ? { data: null, error: { message: "SUPABASE_WRITE_DOWN" } }
              : { data: null, error: null },
          update: () => ({
            eq: () => ({
              eq: () => ({
                eq: () => ({
                  select: () => ({
                    maybeSingle: async () =>
                      opts?.lifecycleShouldFail
                        ? { data: null, error: { message: "SUPABASE_WRITE_DOWN" } }
                        : { data: { version: 2 }, error: null },
                  }),
                }),
              }),
            }),
          }),
        }),
      }) as any
  );

  const engine = new AIStockPatternAndPaperTradeEngine({
    autoPaperEngine: autoPaper,
    paperOpsEngine: paperOps,
    riskEngine,
    lifecycleManager,
    patternDetectionEnabled: true,
    breakoutMonitoringEnabled: true,
    autoPaperTradeEnabled: true,
    entriesPaused: false,
  });

  return { engine, createPaperTradeAtomic, paperOps };
}

const USER_ID = "11111111-1111-4111-8111-111111111111";

describe("Phase 26.2.92 — OLA Breakout/Retest Validation & Simple UI", () => {
  const base15m: Phase20OhlcvCandle[] = [
    {
      timestampIso: "2026-12-08T04:00:00.000Z",
      open: 32.6,
      high: 32.9,
      low: 32.5,
      close: 32.8,
      volume: 10_000,
      isComplete: true,
    },
    {
      timestampIso: "2026-12-08T04:15:00.000Z",
      open: 32.8,
      high: 32.98,
      low: 32.7,
      close: 32.9,
      volume: 10_000,
      isComplete: true,
    },
    {
      timestampIso: "2026-12-08T04:30:00.000Z",
      open: 32.9,
      high: 33.9,
      low: 32.85,
      close: 33.8, // Completed 15m breakout above ₹33.00 (< 3% runaway)
      volume: 25_000,
      isComplete: true,
    },
  ];

  it("1 & 2. OLA breakout at ₹33.00 with LTP ₹33.80 stays Waiting for Retest (not Retest Confirmed) and creates no entry", async () => {
    const { engine, createPaperTradeAtomic } = createOlaEngines();
    const res1 = await engine.evaluateStockAndOptionallyTriggerPaperTradeAsync(
      {
        symbol: "OLA",
        companyName: "Ola Electric Mobility",
        exchange: "NSE",
        expectedSymbol: "OLA",
        expectedExchange: "NSE",
        userId: USER_ID,
        requireRetestConfirmation: true,
        currentPrice: 33.8,
        priceStatus: "DELAYED",
        dataFreshness: "FRESH",
        candles: makeOla4hSetupCandles(),
        candles15m: base15m,
        candles15mFreshness: "FRESH",
        candles15mCurrentPrice: 33.8,
      },
      "2026-12-08T04:32:00.000Z"
    );

    expect(res1.record.breakoutConfirmation.qualified).toBe(true);
    expect(res1.record.retestLifecycle?.state).toBe("RETEST_PENDING");
    expect(res1.record.retestLifecycle?.breakoutLevel).toBe(33);
    expect(res1.paperTradeTriggered).toBe(false);
    expect(createPaperTradeAtomic).not.toHaveBeenCalled();

    // Subsequent 15m candle still at ₹33.80 (above retest zone, < 3% runaway) -> remains RETEST_PENDING
    const res2 = await engine.evaluateStockAndOptionallyTriggerPaperTradeAsync(
      {
        symbol: "OLA",
        companyName: "Ola Electric Mobility",
        exchange: "NSE",
        expectedSymbol: "OLA",
        expectedExchange: "NSE",
        userId: USER_ID,
        requireRetestConfirmation: true,
        currentPrice: 33.8,
        priceStatus: "DELAYED",
        dataFreshness: "FRESH",
        candles: makeOla4hSetupCandles(),
        candles15m: [
          ...base15m,
          {
            timestampIso: "2026-12-08T04:45:00.000Z",
            open: 33.75,
            high: 33.95,
            low: 33.65,
            close: 33.8,
            volume: 12_000,
            isComplete: true,
          },
        ],
        candles15mFreshness: "FRESH",
        candles15mCurrentPrice: 33.8,
      },
      "2026-12-08T04:47:00.000Z"
    );

    expect(res2.record.retestLifecycle?.state).toBe("RETEST_PENDING");
    expect(res2.record.retestLifecycle?.breakoutLevel).toBe(33);
    expect(res2.paperTradeTriggered).toBe(false);
    expect(createPaperTradeAtomic).not.toHaveBeenCalled();
  });

  it("3. Price returns to retest zone but 15m candle is incomplete -> remains Waiting for Retest", async () => {
    const { engine, createPaperTradeAtomic } = createOlaEngines();
    await engine.evaluateStockAndOptionallyTriggerPaperTradeAsync(
      {
        symbol: "OLA",
        companyName: "Ola Electric Mobility",
        exchange: "NSE",
        expectedSymbol: "OLA",
        expectedExchange: "NSE",
        userId: USER_ID,
        requireRetestConfirmation: true,
        currentPrice: 34.1,
        priceStatus: "DELAYED",
        dataFreshness: "FRESH",
        candles: makeOla4hSetupCandles(),
        candles15m: base15m,
        candles15mFreshness: "FRESH",
        candles15mCurrentPrice: 34.1,
      },
      "2026-12-08T04:32:00.000Z"
    );

    const incompleteRetest =
      await engine.evaluateStockAndOptionallyTriggerPaperTradeAsync(
        {
          symbol: "OLA",
          companyName: "Ola Electric Mobility",
          exchange: "NSE",
          expectedSymbol: "OLA",
          expectedExchange: "NSE",
          userId: USER_ID,
          requireRetestConfirmation: true,
          currentPrice: 33.15,
          priceStatus: "DELAYED",
          dataFreshness: "FRESH",
          candles: makeOla4hSetupCandles(),
          candles15m: [
            ...base15m,
            {
              timestampIso: "2026-12-08T04:45:00.000Z",
              open: 33.4,
              high: 33.5,
              low: 33.05,
              close: 33.25,
              volume: 18_000,
              isComplete: false, // Incomplete 15m candle!
            },
          ],
          candles15mFreshness: "FRESH",
          candles15mCurrentPrice: 33.15,
        },
        "2026-12-08T04:46:00.000Z"
      );

    expect(incompleteRetest.record.retestLifecycle?.state).toBe(
      "RETEST_PENDING"
    );
    expect(incompleteRetest.paperTradeTriggered).toBe(false);
    expect(createPaperTradeAtomic).not.toHaveBeenCalled();
  });

  it("4 & 5. Valid completed 15m retest candle marks Retest Confirmed, locks ₹33 level, and prevents duplicate entries", async () => {
    const { engine, createPaperTradeAtomic } = createOlaEngines();
    const common = {
      symbol: "OLA",
      companyName: "Ola Electric Mobility",
      exchange: "NSE" as const,
      expectedSymbol: "OLA",
      expectedExchange: "NSE" as const,
      userId: USER_ID,
      requireRetestConfirmation: true,
      priceStatus: "DELAYED" as const,
      dataFreshness: "FRESH" as const,
      candles: makeOla4hSetupCandles(),
      candles15mFreshness: "FRESH" as const,
    };

    await engine.evaluateStockAndOptionallyTriggerPaperTradeAsync(
      {
        ...common,
        currentPrice: 34.1,
        candles15m: base15m,
        candles15mCurrentPrice: 34.1,
      },
      "2026-12-08T04:32:00.000Z"
    );

    const withCompletedRetest = [
      ...base15m,
      {
        timestampIso: "2026-12-08T04:45:00.000Z",
        open: 33.1,
        high: 33.7,
        low: 33.02, // Touches ₹33.00 retest zone
        close: 33.6, // Closes bullishly above ₹33.00
        volume: 25_000,
        isComplete: true,
      },
    ];

    const confirmed =
      await engine.evaluateStockAndOptionallyTriggerPaperTradeAsync(
        {
          ...common,
          currentPrice: 33.6,
          candles15m: withCompletedRetest,
          candles15mCurrentPrice: 33.6,
        },
        "2026-12-08T04:47:00.000Z"
      );

    expect(confirmed.record.retestLifecycle?.state).toBe("RETEST_CONFIRMED");
    expect(confirmed.record.retestLifecycle?.breakoutLevel).toBe(33);
    expect(confirmed.paperTradeTriggered).toBe(true);
    expect(createPaperTradeAtomic).toHaveBeenCalledTimes(1);

    // Duplicate scan must not create a second entry
    const dupScan =
      await engine.evaluateStockAndOptionallyTriggerPaperTradeAsync(
        {
          ...common,
          currentPrice: 33.65,
          candles15m: withCompletedRetest,
          candles15mCurrentPrice: 33.65,
        },
        "2026-12-08T04:48:00.000Z"
      );
    expect(dupScan.paperTradeTriggered).toBe(false);
    expect(createPaperTradeAtomic).toHaveBeenCalledTimes(1);
  });

  it("6 & 7. Stale data or persistence failure prevents OLA paper entry", async () => {
    const staleEng = createOlaEngines();
    const staleRes =
      await staleEng.engine.evaluateStockAndOptionallyTriggerPaperTradeAsync(
        {
          symbol: "OLA",
          companyName: "Ola Electric Mobility",
          exchange: "NSE",
          expectedSymbol: "OLA",
          expectedExchange: "NSE",
          userId: USER_ID,
          requireRetestConfirmation: true,
          currentPrice: 33.6,
          priceStatus: "STALE",
          dataFreshness: "STALE",
          candles: makeOla4hSetupCandles(),
          candles15m: base15m,
          candles15mFreshness: "STALE",
          candles15mCurrentPrice: 33.6,
        },
        "2026-12-08T04:47:00.000Z"
      );
    expect(staleRes.paperTradeTriggered).toBe(false);
    expect(staleEng.createPaperTradeAtomic).not.toHaveBeenCalled();

    const failDb = createOlaEngines({ lifecycleShouldFail: true });
    await expect(
      failDb.engine.evaluateStockAndOptionallyTriggerPaperTradeAsync(
        {
          symbol: "OLA",
          companyName: "Ola Electric Mobility",
          exchange: "NSE",
          expectedSymbol: "OLA",
          expectedExchange: "NSE",
          userId: USER_ID,
          requireRetestConfirmation: true,
          currentPrice: 34.1,
          priceStatus: "DELAYED",
          dataFreshness: "FRESH",
          candles: makeOla4hSetupCandles(),
          candles15m: base15m,
          candles15mFreshness: "FRESH",
          candles15mCurrentPrice: 34.1,
        },
        "2026-12-08T04:32:00.000Z"
      )
    ).rejects.toThrow(LifecyclePersistenceError);
    expect(failDb.createPaperTradeAtomic).not.toHaveBeenCalled();
  });

  it("8. UI verification: All AI Evaluated Stocks removed and simplified trader-friendly labels present", () => {
    const scannerViewPath = path.resolve(
      process.cwd(),
      "../components/ai/breakout-scanner/AIBreakoutScannerView.tsx"
    );
    const dashboardPath = path.resolve(
      process.cwd(),
      "../components/ai/breakout-scanner/AIStockPatternAndPaperTradeDashboard.tsx"
    );
    const scannerViewSrc = fs.readFileSync(scannerViewPath, "utf8");
    const dashboardSrc = fs.readFileSync(dashboardPath, "utf8");

    expect(scannerViewSrc).not.toContain("All AI Evaluated Stocks");
    expect(scannerViewSrc).not.toContain('activeTab === "all"');

    expect(dashboardSrc).toContain("Breakout Done");
    expect(dashboardSrc).toContain("Waiting for Retest");
    expect(dashboardSrc).toContain("Retest Done");
    expect(dashboardSrc).toContain("Setup Status");
    expect(dashboardSrc).toContain("Breakout Level:");
    expect(dashboardSrc).toContain("Retest Zone:");
    expect(dashboardSrc).toContain("Stop Loss:");
    expect(dashboardSrc).toContain("Target:");
  });
});

