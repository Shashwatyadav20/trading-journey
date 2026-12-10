import { describe, expect, it, vi } from "vitest";
import {
  AIStockPatternAndPaperTradeEngine,
  evaluate15mBreakoutConfirmation,
  LifecyclePersistenceError,
  type Phase20OhlcvCandle,
} from "../../ai/breakout/AIStockPatternAndPaperTradeEngine";
import {
  AutomatedBreakoutPaperTradingEngine,
  type Phase15BreakoutSignalCandidate,
  type Phase15PersistedState,
  type Phase15StorageAdapter,
} from "../AutomatedBreakoutPaperTradingEngine";
import { CentralizedRiskManagementEngine } from "../../risk/CentralizedRiskManagementEngine";
import { PaperTradingOperationsEngine } from "../PaperTradingOperationsEngine";
import { BreakoutRetestLifecycleManager } from "../../ai/breakout/BreakoutRetestLifecycleManager";

function make4hSetupCandles(): Phase20OhlcvCandle[] {
  // 20 flat base candles, 3 strong bullish impulse candles, 4 tight consolidation candles (consHigh = 240, consLow = 234)
  const candles: Phase20OhlcvCandle[] = [];
  const startMs = Date.parse("2026-12-01T03:45:00.000Z");
  for (let i = 0; i < 20; i++) {
    const ts = new Date(startMs + i * 4 * 3600_000).toISOString();
    candles.push({
      timestampIso: ts,
      open: 200,
      high: 203,
      low: 198,
      close: 201,
      volume: 100_000,
      isComplete: true,
    });
  }
  const impulse = [
    { o: 201, h: 215, l: 200, c: 214, v: 260_000 },
    { o: 214, h: 229, l: 213, c: 228, v: 300_000 },
    { o: 228, h: 240, l: 227, c: 239, v: 340_000 },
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
  const cons = [
    { o: 239, h: 240, l: 235, c: 237, v: 90_000 },
    { o: 237, h: 239.5, l: 234, c: 238, v: 85_000 },
    { o: 238, h: 240, l: 235.5, c: 238.5, v: 80_000 },
    { o: 238.5, h: 239.8, l: 236, c: 239, v: 75_000 },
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

function make15mBreakoutCandles(params: {
  closePrice: number;
  breakoutVol: number;
  priorVol?: number;
  includeRetestAfter?: boolean;
}): Phase20OhlcvCandle[] {
  const priorVol = params.priorVol ?? 10_000;
  const baseMs = Date.parse("2026-12-08T04:00:00.000Z");
  const list: Phase20OhlcvCandle[] = [
    {
      timestampIso: new Date(baseMs).toISOString(),
      open: 238.5,
      high: 239.5,
      low: 238.0,
      close: 239.2,
      volume: priorVol,
      isComplete: true,
    },
    {
      timestampIso: new Date(baseMs + 15 * 60_000).toISOString(),
      open: 239.2,
      high: 239.9,
      low: 238.8,
      close: 239.6,
      volume: priorVol,
      isComplete: true,
    },
    {
      timestampIso: new Date(baseMs + 30 * 60_000).toISOString(),
      open: 239.6,
      high: Math.max(params.closePrice + 0.5, 241),
      low: 239.4,
      close: params.closePrice,
      volume: params.breakoutVol,
      isComplete: true,
    },
  ];
  if (params.includeRetestAfter) {
    list.push({
      timestampIso: new Date(baseMs + 45 * 60_000).toISOString(),
      open: params.closePrice,
      high: params.closePrice + 1.2,
      low: 240.1,
      close: params.closePrice + 0.8,
      volume: params.breakoutVol,
      isComplete: true,
    });
  }
  return list;
}

function createMockAtomicStorage(opts?: {
  rpcOk?: boolean;
  rpcReason?: string;
  initialState?: Phase15PersistedState | null;
}) {
  let savedState: Phase15PersistedState | null = opts?.initialState ?? null;
  const createPaperTradeAtomic = vi.fn(async (payload: any) => {
    if (opts?.rpcOk === false) {
      return { ok: false, reason: opts.rpcReason ?? "ATOMIC_RPC_REJECTED" };
    }
    const existingPositions = savedState?.paperOpsState?.openPositions ?? [];
    const existingSignals = savedState?.paperOpsState?.processedSignalIds ?? [];
    if (!existingSignals.includes(payload.signalId)) {
      savedState = {
        ...(savedState ?? {
          autoPaperTradingEnabled: true,
          entriesPaused: false,
          scannerStatus: "ACTIVE",
          lastScanTimeIso: payload.openedAtIso,
          activeSignals: [],
          lifecycleEvents: [],
          tradeMetaByTradeId: {},
          closedTradeJournals: [],
          updatedAtIso: payload.openedAtIso,
        }),
        paperOpsState: {
          openPositions: [
            ...existingPositions,
            {
              tradeId: payload.tradeId,
              signalId: payload.signalId,
              symbol: payload.symbol,
              companyName: payload.companyName,
              exchange: "NSE",
              sector: payload.sector,
              strategy: payload.strategy,
              side: payload.side,
              quantity: payload.quantity,
              entryPrice: payload.entryPrice,
              currentPrice: payload.entryPrice,
              stopLossPrice: payload.stopLossPrice,
              targetPrice: payload.targetPrice,
              allocatedCapitalInr: payload.allocatedCapitalInr,
              unrealizedPnlInr: 0,
              unrealizedPnlPct: 0,
              openedAtIso: payload.openedAtIso,
              lastUpdatedAtIso: payload.openedAtIso,
            },
          ],
          closedPositions: savedState?.paperOpsState?.closedPositions ?? [],
          processedSignalIds: [...existingSignals, payload.signalId],
        },
      };
    }
    return { ok: true, tradeId: payload.tradeId, version: 1 };
  });

  const adapter: Phase15StorageAdapter = {
    loadState: () => savedState,
    loadStateResult: () =>
      savedState
        ? { status: "VALID_PERSISTED", state: structuredClone(savedState) }
        : { status: "MISSING_STATE", state: null },
    loadStateAsync: async () =>
      savedState
        ? { status: "VALID_PERSISTED", state: structuredClone(savedState) }
        : { status: "MISSING_STATE", state: null },
    saveState: (s) => {
      savedState = {
        ...structuredClone(s),
        paperOpsState: savedState?.paperOpsState,
      };
    },
    saveStateAsync: async (s) => {
      savedState = {
        ...structuredClone(s),
        paperOpsState: savedState?.paperOpsState,
      };
    },
    hydrateFromSupabase: async () => undefined,
    createPaperTradeAtomic,
  };

  const getPaperOpsSnapshot = () => {
    if (!savedState?.paperOpsState) return null;
    const processedSignalMap: Array<[string, string]> = [];
    for (const sid of savedState.paperOpsState.processedSignalIds ?? []) {
      const pos = (savedState.paperOpsState.openPositions ?? []).find(
        (p: any) => p.signalId === sid
      );
      processedSignalMap.push([sid, pos?.tradeId ?? sid]);
    }
    const positions = (savedState.paperOpsState.openPositions ?? []).map(
      (p: any) => ({
        ...p,
        status: "OPEN",
        originatingSignalId: p.signalId,
        entryTimestampIso: p.openedAtIso,
        dataFreshness: "FRESH",
        lastPriceUpdateTimestampIso: p.lastUpdatedAtIso ?? p.openedAtIso,
        lastReliablePriceTimestampIso: p.lastUpdatedAtIso ?? p.openedAtIso,
        updatedAtIso: p.lastUpdatedAtIso ?? p.openedAtIso,
      })
    );
    return {
      startingCapitalInr: 500_000,
      peakEquityInr: 500_000,
      positions,
      processedSignalMap,
      marketDataConnection: "CONNECTED",
      scannerStatus: "ACTIVE",
      databaseHealth: "HEALTHY",
    };
  };

  return {
    adapter,
    createPaperTradeAtomic,
    getSavedState: () => savedState,
    getPaperOpsSnapshot,
  };
}

function createTestEngines(opts?: {
  rpcOk?: boolean;
  rpcReason?: string;
  initialState?: Phase15PersistedState | null;
  lifecycleShouldFail?: boolean;
}) {
  const { adapter, createPaperTradeAtomic, getSavedState, getPaperOpsSnapshot } =
    createMockAtomicStorage({
      rpcOk: opts?.rpcOk,
      rpcReason: opts?.rpcReason,
      initialState: opts?.initialState,
    });
  const paperOps = new PaperTradingOperationsEngine({
    autoRecoverOnInit: false,
    storage: {
      loadSnapshot: () => getPaperOpsSnapshot(),
      saveSnapshot: () => undefined,
    } as any,
  });
  const riskEngine = new CentralizedRiskManagementEngine({
    paperEngine: paperOps,
    storage: {
      loadState: () => null,
      saveState: () => undefined,
    },
    autoLoadOnInit: false,
  });
  const autoPaper = new AutomatedBreakoutPaperTradingEngine({
    storage: adapter,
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

  return {
    engine,
    autoPaper,
    paperOps,
    riskEngine,
    lifecycleManager,
    createPaperTradeAtomic,
    getSavedState,
  };
}

describe("Phase 26.2.91 — Automatic Paper Entry Pipeline Reliability (14 Tests)", () => {
  it("1. 15M close becomes canonical execution reference (calculatedEntryPrice, confirmationPrice, executionPrice)", async () => {
    const { engine, createPaperTradeAtomic } = createTestEngines();
    const res = await engine.evaluateStockAndOptionallyTriggerPaperTradeAsync(
      {
        symbol: "JAYAGROGN",
        companyName: "Jayant Agro",
        exchange: "NSE",
        expectedSymbol: "JAYAGROGN",
        expectedExchange: "NSE",
        userId: "11111111-1111-4111-8111-111111111111",
        currentPrice: 243.5,
        priceStatus: "DELAYED",
        dataFreshness: "FRESH",
        candles: make4hSetupCandles(),
        candles15m: make15mBreakoutCandles({
          closePrice: 243.5,
          breakoutVol: 25_000,
          priorVol: 10_000,
        }),
        candles15mFreshness: "FRESH",
        candles15mCurrentPrice: 243.5,
      },
      "2026-12-08T04:32:00.000Z"
    );

    expect(res.record.breakoutConfirmation.qualified).toBe(true);
    expect(res.record.breakoutConfirmation.calculatedEntryPrice).toBe(243.5);
    expect(res.record.breakoutConfirmation.confirmationPrice).toBe(243.5);
    expect(createPaperTradeAtomic).toHaveBeenCalledTimes(1);
    expect(createPaperTradeAtomic.mock.calls[0][0].entryPrice).toBe(243.5);
    expect(res.paperTradeTriggered).toBe(true);
    expect(res.paperTradeId).toBeTruthy();
  });

  it("2. Price validation rejects invalid entry before RPC", async () => {
    const { autoPaper, createPaperTradeAtomic } = createTestEngines();
    const badCandidate: Phase15BreakoutSignalCandidate = {
      signalId: "SIG-BAD-PRICE",
      symbol: "TESTSYM",
      breakoutTriggerPrice: 240,
      currentMarketPrice: 240,
      executionPrice: 240, // did NOT clear trigger 240
      confirmationTimestampIso: "2026-12-08T05:00:00.000Z",
      candleCompleted: true,
      volumeConfirmed: true,
      volumeRatio: 2.0,
      consolidationTier: "TIGHT",
      consolidationRangePct: 2.5,
      consolidationLow: 234,
      structuralStopLoss: 234,
      dataFreshness: "FRESH",
      dataAgeSeconds: 10,
    };

    const res = await autoPaper.processBreakoutSignalAutomaticallyAsync(
      badCandidate,
      "2026-12-08T04:32:00.000Z"
    );

    expect(res.executed).toBe(false);
    expect(res.rejectionReason).toContain("BREAKOUT_PRICE_NOT_CONFIRMED");
    expect(createPaperTradeAtomic).not.toHaveBeenCalled();
  });

  it("3. RPC is never called when volume validation fails", async () => {
    const { engine, createPaperTradeAtomic } = createTestEngines();
    const res = await engine.evaluateStockAndOptionallyTriggerPaperTradeAsync(
      {
        symbol: "LOWVOL",
        companyName: "Low Vol",
        exchange: "NSE",
        expectedSymbol: "LOWVOL",
        expectedExchange: "NSE",
        userId: "11111111-1111-4111-8111-111111111111",
        currentPrice: 243.5,
        priceStatus: "DELAYED",
        dataFreshness: "FRESH",
        candles: make4hSetupCandles(),
        candles15m: make15mBreakoutCandles({
          closePrice: 243.5,
          breakoutVol: 9_000, // 0.9x < 1.2x
          priorVol: 10_000,
        }),
        candles15mFreshness: "FRESH",
        candles15mCurrentPrice: 243.5,
      },
      "2026-12-08T04:32:00.000Z"
    );

    expect(res.paperTradeTriggered).toBe(false);
    expect(res.paperRejectionReason).toContain("INSUFFICIENT_VOLUME_REJECTED");
    expect(createPaperTradeAtomic).not.toHaveBeenCalled();
  });

  it("4. Valid 15M volume evidence passes (>= 1.2x)", () => {
    const res = evaluate15mBreakoutConfirmation({
      symbol: "VOLOK",
      breakoutLevel: 240,
      setupState: "BREAKOUT_READY",
      candles15m: make15mBreakoutCandles({
        closePrice: 242,
        breakoutVol: 18_000,
        priorVol: 10_000,
      }),
      candles15mFreshness: "FRESH",
    });

    expect(res.confirmed).toBe(true);
    expect(res.volumeRatio).toBe(1.8);
    expect(res.volumeConfirmed).toBe(true);
  });

  it("5. Invalid/missing volume evidence fails closed (volumeConfirmed=false, RPC not called)", async () => {
    const { engine, createPaperTradeAtomic } = createTestEngines();
    const candles15m = [
      {
        timestampIso: "2026-12-08T04:30:00.000Z",
        open: 239.6,
        high: 244,
        low: 239.4,
        close: 243.5,
        volume: 0, // missing/zero volume and no prior volume
        isComplete: true,
      },
    ];
    const res = await engine.evaluateStockAndOptionallyTriggerPaperTradeAsync(
      {
        symbol: "NOVOL",
        companyName: "No Vol",
        exchange: "NSE",
        expectedSymbol: "NOVOL",
        expectedExchange: "NSE",
        userId: "11111111-1111-4111-8111-111111111111",
        currentPrice: 243.5,
        priceStatus: "DELAYED",
        dataFreshness: "FRESH",
        candles: make4hSetupCandles(),
        candles15m,
        candles15mFreshness: "FRESH",
        candles15mCurrentPrice: 243.5,
      },
      "2026-12-08T04:32:00.000Z"
    );

    expect(res.paperTradeTriggered).toBe(false);
    expect(res.paperRejectionReason).toContain("INSUFFICIENT_VOLUME_REJECTED");
    expect(createPaperTradeAtomic).not.toHaveBeenCalled();
  });

  it("6 & 7. BREAKOUT_CONFIRMED does not prematurely enter a retest-required setup, and RETEST_CONFIRMED invokes paper-entry pipeline", async () => {
    const { engine, createPaperTradeAtomic } = createTestEngines();
    const userId = "11111111-1111-4111-8111-111111111111";
    const base4h = make4hSetupCandles();

    // Scan 1: 15M breakout confirms, requireRetestConfirmation=true -> RETEST_PENDING, NO paper entry yet
    const scan1 = await engine.evaluateStockAndOptionallyTriggerPaperTradeAsync(
      {
        symbol: "RETESTSYM",
        companyName: "Retest Co",
        exchange: "NSE",
        expectedSymbol: "RETESTSYM",
        expectedExchange: "NSE",
        userId,
        requireRetestConfirmation: true,
        currentPrice: 243.5,
        priceStatus: "DELAYED",
        dataFreshness: "FRESH",
        candles: base4h,
        candles15m: make15mBreakoutCandles({
          closePrice: 243.5,
          breakoutVol: 25_000,
        }),
        candles15mFreshness: "FRESH",
        candles15mCurrentPrice: 243.5,
      },
      "2026-12-08T04:32:00.000Z"
    );

    expect(scan1.record.breakoutConfirmation.qualified).toBe(true);
    expect(scan1.record.retestLifecycle?.state).toBe("RETEST_PENDING");
    expect(scan1.paperTradeTriggered).toBe(false);
    expect(createPaperTradeAtomic).not.toHaveBeenCalled();

    // Scan 2: Completed 4H candle after breakout touches 240 zone and holds above -> RETEST_CONFIRMED -> PAPER ENTRY
    const withRetest4h: Phase20OhlcvCandle[] = [
      ...base4h,
      {
        timestampIso: "2026-12-08T09:15:00.000Z",
        open: 242,
        high: 245,
        low: 240.2,
        close: 244.2,
        volume: 150_000,
        isComplete: true,
      },
    ];
    const scan2 = await engine.evaluateStockAndOptionallyTriggerPaperTradeAsync(
      {
        symbol: "RETESTSYM",
        companyName: "Retest Co",
        exchange: "NSE",
        expectedSymbol: "RETESTSYM",
        expectedExchange: "NSE",
        userId,
        requireRetestConfirmation: true,
        currentPrice: 244.2,
        priceStatus: "DELAYED",
        dataFreshness: "FRESH",
        candles: withRetest4h,
      },
      "2026-12-08T09:17:00.000Z"
    );

    expect(scan2.record.retestLifecycle?.state).toBe("RETEST_CONFIRMED");
    expect(scan2.paperTradeTriggered).toBe(true);
    expect(createPaperTradeAtomic).toHaveBeenCalledTimes(1);
    expect(createPaperTradeAtomic.mock.calls[0][0].signalId).toContain("P20-RET-");
  });

  it("8. Repeated scans cannot create duplicate positions", async () => {
    const { engine, createPaperTradeAtomic } = createTestEngines();
    const input = {
      symbol: "DUPESYM",
      companyName: "Dupe Co",
      exchange: "NSE" as const,
      expectedSymbol: "DUPESYM",
      expectedExchange: "NSE" as const,
      userId: "11111111-1111-4111-8111-111111111111",
      currentPrice: 243.5,
      priceStatus: "DELAYED" as const,
      dataFreshness: "FRESH" as const,
      candles: make4hSetupCandles(),
      candles15m: make15mBreakoutCandles({
        closePrice: 243.5,
        breakoutVol: 25_000,
      }),
      candles15mFreshness: "FRESH" as const,
      candles15mCurrentPrice: 243.5,
    };

    const first = await engine.evaluateStockAndOptionallyTriggerPaperTradeAsync(
      input,
      "2026-12-08T04:32:00.000Z"
    );
    const second = await engine.evaluateStockAndOptionallyTriggerPaperTradeAsync(
      input,
      "2026-12-08T04:33:00.000Z"
    );

    expect(first.paperTradeTriggered).toBe(true);
    expect(second.paperTradeTriggered).toBe(false);
    expect(createPaperTradeAtomic).toHaveBeenCalledTimes(1);
  });

  it("9. Backend restart cannot create duplicate positions (hydrated processedSignalIds blocks duplicate)", async () => {
    const firstRun = createTestEngines();
    const candidate: Phase15BreakoutSignalCandidate = {
      signalId: "P20-BRK-RESTARTSYM-2026-12-08T04:30:00.000Z",
      symbol: "RESTARTSYM",
      breakoutTriggerPrice: 240,
      currentMarketPrice: 243.5,
      executionPrice: 243.5,
      confirmationTimestampIso: "2026-12-08T04:30:00.000Z",
      candleCompleted: true,
      volumeConfirmed: true,
      volumeRatio: 2.5,
      consolidationTier: "TIGHT",
      consolidationRangePct: 2.5,
      consolidationLow: 234,
      structuralStopLoss: 234,
      dataFreshness: "FRESH",
      dataAgeSeconds: 10,
    };
    const r1 = await firstRun.autoPaper.processBreakoutSignalAutomaticallyAsync(
      candidate,
      "2026-12-08T04:32:00.000Z"
    );
    expect(r1.executed).toBe(true);

    // Simulate restart with persisted state
    const secondRun = createTestEngines({
      initialState: firstRun.getSavedState(),
    });
    await secondRun.autoPaper.hydrateFromDurableStorageAsync();
    const r2 = await secondRun.autoPaper.processBreakoutSignalAutomaticallyAsync(
      candidate,
      "2026-12-08T04:34:00.000Z"
    );

    expect(r2.executed).toBe(false);
    expect(r2.rejectionReason).toContain("DUPLICATE_SIGNAL_REJECTED");
    expect(secondRun.createPaperTradeAtomic).not.toHaveBeenCalled();
  });

  it("10. Supabase failure prevents unpersisted paper positions", async () => {
    const { engine, paperOps } = createTestEngines({
      rpcOk: false,
      rpcReason: "SUPABASE_UNAVAILABLE",
    });

    const res = await engine.evaluateStockAndOptionallyTriggerPaperTradeAsync(
      {
        symbol: "FAILDB",
        companyName: "Fail DB",
        exchange: "NSE",
        expectedSymbol: "FAILDB",
        expectedExchange: "NSE",
        userId: "11111111-1111-4111-8111-111111111111",
        currentPrice: 243.5,
        priceStatus: "DELAYED",
        dataFreshness: "FRESH",
        candles: make4hSetupCandles(),
        candles15m: make15mBreakoutCandles({
          closePrice: 243.5,
          breakoutVol: 25_000,
        }),
        candles15mFreshness: "FRESH",
        candles15mCurrentPrice: 243.5,
      },
      "2026-12-08T04:32:00.000Z"
    );

    expect(res.paperTradeTriggered).toBe(false);
    expect(res.paperRejectionReason).toContain("SUPABASE_UNAVAILABLE");
    expect(paperOps.getOpenPositions()).toHaveLength(0);

    // Also verify lifecycle persistence failure fails closed without unpersisted entry
    const failLifecycle = createTestEngines({ lifecycleShouldFail: true });
    await expect(
      failLifecycle.engine.evaluateStockAndOptionallyTriggerPaperTradeAsync(
        {
          symbol: "FAILLC",
          companyName: "Fail Lifecycle",
          exchange: "NSE",
          expectedSymbol: "FAILLC",
          expectedExchange: "NSE",
          userId: "11111111-1111-4111-8111-111111111111",
          requireRetestConfirmation: true,
          currentPrice: 243.5,
          priceStatus: "DELAYED",
          dataFreshness: "FRESH",
          candles: make4hSetupCandles(),
          candles15m: make15mBreakoutCandles({
            closePrice: 243.5,
            breakoutVol: 25_000,
          }),
          candles15mFreshness: "FRESH",
          candles15mCurrentPrice: 243.5,
        },
        "2026-12-08T04:32:00.000Z"
      )
    ).rejects.toThrow(LifecyclePersistenceError);
    expect(failLifecycle.createPaperTradeAtomic).not.toHaveBeenCalled();
  });

  it("11. RPC success followed by local materialization failure is reconciled from durable storage", async () => {
    const { autoPaper, createPaperTradeAtomic } = createTestEngines();
    const spy = vi
      .spyOn(autoPaper, "processBreakoutSignalAutomatically")
      .mockImplementationOnce(() => {
        throw new Error("SIMULATED_LOCAL_MATERIALIZATION_CRASH");
      });

    const res = await autoPaper.processBreakoutSignalAutomaticallyAsync(
      {
        signalId: "P20-BRK-RECON-1",
        symbol: "RECONSYM",
        breakoutTriggerPrice: 240,
        currentMarketPrice: 243.5,
        executionPrice: 243.5,
        confirmationTimestampIso: "2026-12-08T04:30:00.000Z",
        candleCompleted: true,
        volumeConfirmed: true,
        volumeRatio: 2.5,
        consolidationTier: "TIGHT",
        consolidationRangePct: 2.5,
        consolidationLow: 234,
        structuralStopLoss: 234,
        dataFreshness: "FRESH",
        dataAgeSeconds: 10,
      },
      "2026-12-08T04:32:00.000Z"
    );

    spy.mockRestore();
    expect(createPaperTradeAtomic).toHaveBeenCalledTimes(1);
    expect(res.executed).toBe(true);
    expect(res.openPosition?.symbol).toBe("RECONSYM");
    expect(autoPaper.getSnapshot().openPaperPositions).toHaveLength(1);
  });

  it("12. Independent 4H and 15M freshness validation (stale 4H + fresh 15M succeeds; stale 15M rejects)", async () => {
    const { engine, createPaperTradeAtomic } = createTestEngines();

    // Case A: 4H snapshot is STALE, but 15M candle/quote is FRESH -> succeeds
    const okRes = await engine.evaluateStockAndOptionallyTriggerPaperTradeAsync(
      {
        symbol: "MTFOK",
        companyName: "MTF Ok",
        exchange: "NSE",
        expectedSymbol: "MTFOK",
        expectedExchange: "NSE",
        userId: "11111111-1111-4111-8111-111111111111",
        currentPrice: 243.5,
        priceStatus: "DELAYED",
        dataFreshness: "STALE", // 4H snapshot stale
        candles: make4hSetupCandles(),
        candles15m: make15mBreakoutCandles({
          closePrice: 243.5,
          breakoutVol: 25_000,
        }),
        candles15mFreshness: "FRESH",
        candles15mCurrentPrice: 243.5,
      },
      "2026-12-08T04:32:00.000Z"
    );
    expect(okRes.paperTradeTriggered).toBe(true);
    expect(createPaperTradeAtomic).toHaveBeenCalledTimes(1);

    // Case B: 4H is FRESH, but 15M is STALE -> rejects
    const stale15mRes =
      await engine.evaluateStockAndOptionallyTriggerPaperTradeAsync(
        {
          symbol: "MTFSTALE",
          companyName: "MTF Stale",
          exchange: "NSE",
          expectedSymbol: "MTFSTALE",
          expectedExchange: "NSE",
          userId: "11111111-1111-4111-8111-111111111111",
          currentPrice: 243.5,
          priceStatus: "DELAYED",
          dataFreshness: "FRESH",
          candles: make4hSetupCandles(),
          candles15m: make15mBreakoutCandles({
            closePrice: 243.5,
            breakoutVol: 25_000,
          }),
          candles15mFreshness: "STALE",
          candles15mCurrentPrice: 243.5,
        },
        "2026-12-08T04:32:00.000Z"
      );
    expect(stale15mRes.paperTradeTriggered).toBe(false);
    expect(createPaperTradeAtomic).toHaveBeenCalledTimes(1);
  });

  it("13. Multi-user isolation remains intact across retest lifecycles", async () => {
    const { lifecycleManager } = createTestEngines();
    const userA = "11111111-1111-4111-8111-111111111111";
    const userB = "22222222-2222-4222-8222-222222222222";
    const base4h = make4hSetupCandles();

    await lifecycleManager.evaluateAndPersistAsync(
      {
        userId: userA,
        symbol: "ISOSYM",
        direction: "BULLISH",
        breakoutLevel: 240,
        isBreakoutConfirmed: true,
        breakoutConfirmedAtIso: "2026-12-08T04:30:00.000Z",
        candles: base4h,
        currentLtp: 243.5,
        priceStatus: "DELAYED",
        nowIso: "2026-12-08T05:00:00.000Z",
      },
      { requireDurablePersistence: true }
    );

    const catA = lifecycleManager.getCategoryViews(userA);
    const catB = lifecycleManager.getCategoryViews(userB);
    expect(catA.retestCategory.some((r) => r.symbol === "ISOSYM")).toBe(true);
    expect(catB.retestCategory.some((r) => r.symbol === "ISOSYM")).toBe(false);
  });

  it("14. Risk limits (₹2,500 risk, ₹5,000 daily loss, max 3 trades/day, max 2 consecutive losses) and Kill Switch remain enforced", async () => {
    const { autoPaper, riskEngine, createPaperTradeAtomic } =
      createTestEngines();
    const settings = riskEngine.getSettings();
    expect(settings.maxRiskPerTradeInr).toBe(2500);
    expect(settings.dailyMaxLossInr).toBe(5000);
    expect(settings.maxTradesPerDay).toBe(3);
    expect(settings.maxConsecutiveLosses).toBe(2);

    autoPaper.triggerEmergencyKillSwitch({
      reason: "PHASE_26291_TEST_KILL_SWITCH",
      nowIso: "2026-12-08T05:00:00.000Z",
    });
    const blocked = await autoPaper.processBreakoutSignalAutomaticallyAsync(
      {
        signalId: "P20-BRK-KILL-1",
        symbol: "KILLSYM",
        breakoutTriggerPrice: 240,
        currentMarketPrice: 243.5,
        executionPrice: 243.5,
        confirmationTimestampIso: "2026-12-08T04:30:00.000Z",
        candleCompleted: true,
        volumeConfirmed: true,
        volumeRatio: 2.5,
        consolidationTier: "TIGHT",
        consolidationRangePct: 2.5,
        consolidationLow: 234,
        structuralStopLoss: 234,
        dataFreshness: "FRESH",
        dataAgeSeconds: 10,
      },
      "2026-12-08T04:33:00.000Z"
    );

    expect(blocked.executed).toBe(false);
    expect(createPaperTradeAtomic).not.toHaveBeenCalled();
  });
});
