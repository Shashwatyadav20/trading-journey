import { describe, expect, it, vi } from "vitest";
import { AutomatedBreakoutPaperTradingEngine } from "../AutomatedBreakoutPaperTradingEngine";
import { SupabasePhase15StorageAdapter } from "../SupabasePaperStorageAdapters";
import { PaperTradingOperationsEngine } from "../PaperTradingOperationsEngine";
import { CentralizedRiskManagementEngine } from "../../risk/CentralizedRiskManagementEngine";
import { DailyRiskController } from "../../indian/risk/DailyRiskController";
import { DEFAULT_NIFTY_CONFIG } from "../../indian/config/niftyConfig";
import { BrokerSafetyLock } from "../../indian/security/BrokerSafetyLock";

const EXPECTED_LEGACY_POSITIONS = [
  {
    tradeId: "P13-PAPER-ADOR-2D86BD7E",
    side: "LONG",
    entryPrice: 1000,
    stopLossPrice: 960,
    targetPrice: 1080,
    quantity: 25,
  },
  {
    tradeId: "P13-PAPER-POWERMECH-642803E1",
    side: "LONG",
    entryPrice: 2500,
    stopLossPrice: 2400,
    targetPrice: 2700,
    quantity: 10,
  },
  {
    tradeId: "P13-PAPER-RENUKA-788830CA",
    side: "LONG",
    entryPrice: 40,
    stopLossPrice: 38,
    targetPrice: 44,
    quantity: 500,
  },
] as const;

function createIsolatedEngine(storage: SupabasePhase15StorageAdapter) {
  const paperOps = new PaperTradingOperationsEngine({
    autoRecoverOnInit: false,
    storage: { loadSnapshot: () => null, saveSnapshot: () => undefined } as never,
    startingCapitalInr: 500_000,
  });
  const riskEngine = new CentralizedRiskManagementEngine({
    paperEngine: paperOps,
    dailyRiskController: new DailyRiskController(DEFAULT_NIFTY_CONFIG),
    safetyLock: new BrokerSafetyLock(),
    storage: { loadState: () => null, saveState: () => undefined },
    autoLoadOnInit: false,
  });
  return new AutomatedBreakoutPaperTradingEngine({
    paperEngine: paperOps,
    riskEngine,
    storage,
    autoRecoverOnInit: false,
  });
}

function createSharedMockSupabase(opts?: {
  initialAuto?: boolean;
  initialPaused?: boolean;
  initialVersion?: number;
  failWriteError?: string | null;
}) {
  const stateRow: any = {
    engine_key: "PHASE15_GLOBAL",
    version: opts?.initialVersion ?? 1,
    auto_paper_trading_enabled: opts?.initialAuto ?? true,
    entries_paused: opts?.initialPaused ?? false,
    scanner_status: opts?.initialPaused
      ? "PAUSED"
      : opts?.initialAuto === false
      ? "STOPPED"
      : "ACTIVE",
    starting_capital_inr: 1000000,
    realized_pnl_inr: 0,
    peak_equity_inr: 1000000,
    phase15_meta: {
      activeSignals: [],
      tradeMetaByTradeId: {},
      telegramDeliveries: [],
    },
    metadata: {
      activeSignals: [],
      tradeMetaByTradeId: {},
      telegramDeliveries: [],
    },
  };

  const positions = [
    {
      trade_id: "P13-PAPER-ADOR-2D86BD7E",
      engine_key: "PHASE15_GLOBAL",
      user_id: null,
      signal_id: "SIG-ADOR-LEGACY",
      symbol: "ADOR",
      company_name: "Ador Welding Ltd",
      sector: "Industrials",
      strategy: "AI_BREAKOUT_5M",
      side: "LONG",
      status: "OPEN",
      entry_price: 1000,
      current_market_price: 1015,
      stop_loss_price: 960,
      target_price: 1080,
      quantity: 25,
      allocated_capital_inr: 25000,
      opened_at: "2026-12-01T09:30:00.000Z",
      updated_at: "2026-12-01T10:00:00.000Z",
      metadata: {},
    },
    {
      trade_id: "P13-PAPER-POWERMECH-642803E1",
      engine_key: "PHASE15_GLOBAL",
      user_id: null,
      signal_id: "SIG-POWERMECH-LEGACY",
      symbol: "POWERMECH",
      company_name: "Power Mech Projects Ltd",
      sector: "Industrials",
      strategy: "AI_BREAKOUT_5M",
      side: "LONG",
      status: "OPEN",
      entry_price: 2500,
      current_market_price: 2520,
      stop_loss_price: 2400,
      target_price: 2700,
      quantity: 10,
      allocated_capital_inr: 25000,
      opened_at: "2026-12-01T09:35:00.000Z",
      updated_at: "2026-12-01T10:05:00.000Z",
      metadata: {},
    },
    {
      trade_id: "P13-PAPER-RENUKA-788830CA",
      engine_key: "PHASE15_GLOBAL",
      user_id: null,
      signal_id: "SIG-RENUKA-LEGACY",
      symbol: "RENUKA",
      company_name: "Shree Renuka Sugars Ltd",
      sector: "Consumer",
      strategy: "AI_BREAKOUT_5M",
      side: "LONG",
      status: "OPEN",
      entry_price: 40,
      current_market_price: 40.5,
      stop_loss_price: 38,
      target_price: 44,
      quantity: 500,
      allocated_capital_inr: 20000,
      opened_at: "2026-12-01T09:40:00.000Z",
      updated_at: "2026-12-01T10:10:00.000Z",
      metadata: {},
    },
  ];

  let failWriteError = opts?.failWriteError ?? null;
  let updateAttempts = 0;

  const from = vi.fn((table: string) => {
    const chain: any = {
      select: vi.fn(() => chain),
      eq: vi.fn(() => chain),
      order: vi.fn(async () => {
        if (table === "paper_positions") return { data: positions, error: null };
        return { data: [], error: null };
      }),
      maybeSingle: vi.fn(async () => {
        if (table === "paper_engine_state") {
          return { data: structuredClone(stateRow), error: null };
        }
        return { data: null, error: null };
      }),
      update: vi.fn((payload: Record<string, unknown>) => ({
        eq: vi.fn(() => ({
          eq: vi.fn((_col: string, expectedVersion: number) => ({
            select: vi.fn(async () => {
              updateAttempts += 1;
              if (failWriteError) {
                return { data: null, error: { message: failWriteError } };
              }
              if (Number(expectedVersion) !== stateRow.version) {
                return { data: [], error: null };
              }
              Object.assign(stateRow, payload);
              return { data: [{ version: stateRow.version }], error: null };
            }),
          })),
        })),
      })),
    };
    return chain;
  });

  return {
    client: { from, rpc: vi.fn() } as any,
    stateRow,
    getUpdateAttempts: () => updateAttempts,
    setFailWriteError(err: string | null) {
      failWriteError = err;
    },
  };
}

describe("Phase 26.2.123 — Prevent Stale Control-State Overwrites", () => {
  it("1. STOP remains OFF in Supabase after a background market-price update from stale Render", async () => {
    const mock = createSharedMockSupabase({ initialAuto: true, initialPaused: false });
    const vercelEngine = createIsolatedEngine(new SupabasePhase15StorageAdapter({ client: mock.client }));
    const renderEngine = createIsolatedEngine(new SupabasePhase15StorageAdapter({ client: mock.client }));

    await vercelEngine.hydrateFromDurableStorageAsync();
    await renderEngine.hydrateFromDurableStorageAsync();

    // Vercel persists STOP -> version 2, auto_paper_trading_enabled = false
    const stopRes = await vercelEngine.stopAutoPaperTradingAsync();
    expect(stopRes).toEqual({ ok: true, error: null });
    expect(mock.stateRow.auto_paper_trading_enabled).toBe(false);

    // Render (still holding stale version 1, auto=true) runs background market update
    await renderEngine.monitorPositionMarketUpdateAsync({
      symbol: "ADOR",
      price: 1025,
      timestampIso: "2026-12-11T05:00:00.000Z",
      referenceNowIso: "2026-12-11T05:01:00.000Z",
    });
    await renderEngine.flushPersistenceAsync();

    // Supabase MUST remain OFF
    expect(mock.stateRow.auto_paper_trading_enabled).toBe(false);
    expect(mock.stateRow.scanner_status).toBe("STOPPED");
  });

  it("2. PAUSE remains true in Supabase after a background market-price update from stale Render", async () => {
    const mock = createSharedMockSupabase({ initialAuto: true, initialPaused: false });
    const vercelEngine = createIsolatedEngine(new SupabasePhase15StorageAdapter({ client: mock.client }));
    const renderEngine = createIsolatedEngine(new SupabasePhase15StorageAdapter({ client: mock.client }));

    await vercelEngine.hydrateFromDurableStorageAsync();
    await renderEngine.hydrateFromDurableStorageAsync();

    expect(await vercelEngine.pauseNewEntriesAsync("Safety pause")).toEqual({ ok: true, error: null });
    expect(mock.stateRow.entries_paused).toBe(true);

    await renderEngine.monitorPositionMarketUpdateAsync({
      symbol: "POWERMECH",
      price: 2540,
      timestampIso: "2026-12-11T05:00:00.000Z",
      referenceNowIso: "2026-12-11T05:01:00.000Z",
    });
    await renderEngine.flushPersistenceAsync();

    expect(mock.stateRow.entries_paused).toBe(true);
    expect(mock.stateRow.scanner_status).toBe("PAUSED");
  });

  it("3. explicit START enables auto PAPER trading even after optimistic-lock conflict", async () => {
    const mock = createSharedMockSupabase({ initialAuto: false, initialPaused: true });
    const engineA = createIsolatedEngine(new SupabasePhase15StorageAdapter({ client: mock.client }));
    const engineB = createIsolatedEngine(new SupabasePhase15StorageAdapter({ client: mock.client }));

    await engineA.hydrateFromDurableStorageAsync();
    await engineB.hydrateFromDurableStorageAsync();

    // Engine A bumps version first
    await engineA.pauseNewEntriesAsync("Bump version");

    // Engine B explicitly calls START -> conflict retry must apply START
    expect(await engineB.startAutoPaperTradingAsync()).toEqual({ ok: true, error: null });
    expect(mock.stateRow.auto_paper_trading_enabled).toBe(true);
    expect(mock.stateRow.entries_paused).toBe(false);
    expect(mock.stateRow.scanner_status).toBe("ACTIVE");
  });

  it("4. explicit RESUME unpauses entries even after optimistic-lock conflict", async () => {
    const mock = createSharedMockSupabase({ initialAuto: true, initialPaused: true });
    const engineA = createIsolatedEngine(new SupabasePhase15StorageAdapter({ client: mock.client }));
    const engineB = createIsolatedEngine(new SupabasePhase15StorageAdapter({ client: mock.client }));

    await engineA.hydrateFromDurableStorageAsync();
    await engineB.hydrateFromDurableStorageAsync();

    await engineA.stopAutoPaperTradingAsync();

    expect(await engineB.resumeScanningAsync()).toEqual({ ok: true, error: null });
    expect(mock.stateRow.entries_paused).toBe(false);
    expect(mock.stateRow.auto_paper_trading_enabled).toBe(false);
  });

  it("5. a stale writer cannot overwrite a newer STOP via saveStateWithRetry", async () => {
    const mock = createSharedMockSupabase({ initialAuto: true, initialPaused: false });
    const vercelAdapter = new SupabasePhase15StorageAdapter({ client: mock.client });
    const staleAdapter = new SupabasePhase15StorageAdapter({ client: mock.client });

    const vLoad = await vercelAdapter.hydrateFromSupabase();
    const sLoad = await staleAdapter.hydrateFromSupabase();
    expect(vLoad.status).toBe("VALID_PERSISTED");
    expect(sLoad.status).toBe("VALID_PERSISTED");

    await vercelAdapter.saveStateAsync({
      ...vLoad.state!,
      autoPaperTradingEnabled: false,
      scannerStatus: "STOPPED",
    });
    expect(mock.stateRow.auto_paper_trading_enabled).toBe(false);

    // Stale writer saves without changing autoPaperTradingEnabled
    const staleRes = await staleAdapter.saveStateAsync({
      ...sLoad.state!,
      lastScanTimeIso: "2026-12-11T05:05:00.000Z",
    });
    expect(staleRes.ok).toBe(true);
    expect(mock.stateRow.auto_paper_trading_enabled).toBe(false);
    expect(mock.stateRow.scanner_status).toBe("STOPPED");
    expect(staleAdapter.loadStateWithStatus().state?.autoPaperTradingEnabled).toBe(false);
  });

  it("6. a stale writer cannot overwrite a newer PAUSE via saveStateWithRetry", async () => {
    const mock = createSharedMockSupabase({ initialAuto: true, initialPaused: false });
    const vercelAdapter = new SupabasePhase15StorageAdapter({ client: mock.client });
    const staleAdapter = new SupabasePhase15StorageAdapter({ client: mock.client });

    const vLoad = await vercelAdapter.hydrateFromSupabase();
    const sLoad = await staleAdapter.hydrateFromSupabase();

    await vercelAdapter.saveStateAsync({
      ...vLoad.state!,
      entriesPaused: true,
      scannerStatus: "PAUSED",
    });

    const staleRes = await staleAdapter.saveStateAsync({
      ...sLoad.state!,
      lastScanTimeIso: "2026-12-11T05:06:00.000Z",
    });
    expect(staleRes.ok).toBe(true);
    expect(mock.stateRow.entries_paused).toBe(true);
    expect(mock.stateRow.scanner_status).toBe("PAUSED");
  });

  it("7. version conflicts retry and increment version cleanly", async () => {
    const mock = createSharedMockSupabase({ initialAuto: true, initialPaused: false, initialVersion: 10 });
    const adapterA = new SupabasePhase15StorageAdapter({ client: mock.client });
    const adapterB = new SupabasePhase15StorageAdapter({ client: mock.client });

    const loadA = await adapterA.hydrateFromSupabase();
    const loadB = await adapterB.hydrateFromSupabase();

    await adapterA.saveStateAsync({ ...loadA.state!, autoPaperTradingEnabled: false, scannerStatus: "STOPPED" });
    expect(mock.stateRow.version).toBe(11);

    const resB = await adapterB.saveStateAsync({ ...loadB.state!, entriesPaused: true, scannerStatus: "PAUSED" });
    expect(resB.ok).toBe(true);
    expect(resB.version).toBe(12);
    expect(mock.getUpdateAttempts()).toBeGreaterThanOrEqual(3);
  });

  it("8. persistence failures remain fail-closed", async () => {
    const mock = createSharedMockSupabase({ initialAuto: true, initialPaused: false });
    const engine = createIsolatedEngine(new SupabasePhase15StorageAdapter({ client: mock.client }));
    await engine.hydrateFromDurableStorageAsync();

    mock.setFailWriteError("SUPABASE_WRITE_UNAVAILABLE");
    const stopRes = await engine.stopAutoPaperTradingAsync();
    expect(stopRes.ok).toBe(false);
    expect(stopRes.error).toContain("SUPABASE_WRITE_UNAVAILABLE");
    expect(engine.getSnapshot().persistenceStatus).toBe("WRITE_FAILED");
  });

  it("9. existing ADOR, POWERMECH and RENUKA positions remain unchanged", async () => {
    const mock = createSharedMockSupabase({ initialAuto: true, initialPaused: false });
    const engine = createIsolatedEngine(new SupabasePhase15StorageAdapter({ client: mock.client }));
    await engine.hydrateFromDurableStorageAsync();

    await engine.monitorPositionMarketUpdateAsync({
      symbol: "ADOR",
      price: 1020,
      timestampIso: "2026-12-11T05:00:00.000Z",
      referenceNowIso: "2026-12-11T05:01:00.000Z",
    });
    await engine.flushPersistenceAsync();

    const actual = engine
      .getSnapshot()
      .openPaperPositions.map((p) => ({
        tradeId: p.tradeId,
        side: p.side,
        entryPrice: p.entryPrice,
        stopLossPrice: p.stopLossPrice,
        targetPrice: p.targetPrice,
        quantity: p.quantity,
      }))
      .sort((a, b) => a.tradeId.localeCompare(b.tradeId));

    expect(actual).toEqual(EXPECTED_LEGACY_POSITIONS);
  });

  it("10. liveTrading=false, brokerExecution=false, realBrokerOrders=0 remain enforced", async () => {
    const mock = createSharedMockSupabase({ initialAuto: false, initialPaused: true });
    const engine = createIsolatedEngine(new SupabasePhase15StorageAdapter({ client: mock.client }));
    await engine.hydrateFromDurableStorageAsync();

    const snap = engine.getSnapshot();
    expect(snap.safetyInvariants).toMatchObject({
      liveTrading: false,
      brokerExecution: false,
      realBrokerOrders: 0,
      paperTradingOnly: true,
    });
  });

  it("11. transient VERSION_CONFLICT during concurrent ticks never leaks into WRITE_FAILED fail-safe, and hydrate clears stale conflicts", async () => {
    const mock = createSharedMockSupabase({
      initialAuto: true,
      initialPaused: false,
      initialVersion: 50,
    });
    const renderAdapter = new SupabasePhase15StorageAdapter({
      client: mock.client,
    });
    const vercelAdapter = new SupabasePhase15StorageAdapter({
      client: mock.client,
    });

    const renderEngine = createIsolatedEngine(renderAdapter);
    const vercelEngine = createIsolatedEngine(vercelAdapter);
    await renderEngine.hydrateFromDurableStorageAsync();
    await vercelEngine.hydrateFromDurableStorageAsync();

    // Render advances remote version 50 -> 51
    const rLoad = await renderAdapter.hydrateFromSupabase();
    await renderAdapter.saveStateAsync({
      ...rLoad.state!,
      lastScanTimeIso: "2026-12-17T09:30:00.000Z",
    });

    // Vercel runs two back-to-back monitor updates while stale (version 50 vs 51)
    await vercelEngine.monitorPositionMarketUpdateAsync({
      symbol: "POWERMECH",
      price: 2525,
      timestampIso: "2026-12-17T09:30:05.000Z",
      referenceNowIso: "2026-12-17T09:30:05.000Z",
    });
    await vercelEngine.monitorPositionMarketUpdateAsync({
      symbol: "RENUKA",
      price: 41.0,
      timestampIso: "2026-12-17T09:30:06.000Z",
      referenceNowIso: "2026-12-17T09:30:06.000Z",
    });

    // Even before/during flush, transient VERSION_CONFLICT must NOT trip WRITE_FAILED
    expect(vercelAdapter.getLastWriteError()).toBeNull();
    expect(vercelEngine.getSnapshot().persistenceStatus).toBe("VALID_PERSISTED");

    await vercelEngine.flushPersistenceAsync();
    expect(vercelAdapter.getLastWriteError()).toBeNull();
    expect(vercelEngine.getSnapshot().persistenceStatus).toBe("VALID_PERSISTED");
    expect(vercelEngine.getSnapshot().autoPaperTradingEnabled).toBe(true);

    // Also verify hydrateFromSupabase clears any stale VERSION_CONFLICT left in lastWriteError
    const staleLockRes = await vercelAdapter.saveStateWithOptimisticLock({
      ...rLoad.state!,
      autoPaperTradingEnabled: true,
    });
    // Force an explicit version mismatch via saveStateWithOptimisticLock on stale state if version moved
    await renderAdapter.saveStateAsync({
      ...rLoad.state!,
      lastScanTimeIso: "2026-12-17T09:31:00.000Z",
    });
    const conflictRes = await vercelAdapter.saveStateWithOptimisticLock({
      ...rLoad.state!,
      autoPaperTradingEnabled: true,
    });
    expect(conflictRes.ok || conflictRes.error?.startsWith("VERSION_CONFLICT")).toBe(true);
    if (!staleLockRes.ok || !conflictRes.ok) {
      expect(vercelAdapter.getLastWriteError()).toContain("VERSION_CONFLICT");
      await vercelAdapter.hydrateFromSupabase();
      expect(vercelAdapter.getLastWriteError()).toBeNull();
    }
  });
});

