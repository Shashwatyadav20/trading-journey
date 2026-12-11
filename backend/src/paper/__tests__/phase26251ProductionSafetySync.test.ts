import { describe, expect, it, vi } from "vitest";
import { AutomatedBreakoutPaperTradingEngine } from "../AutomatedBreakoutPaperTradingEngine";
import { SupabasePhase15StorageAdapter } from "../SupabasePaperStorageAdapters";
import { PaperTradingOperationsEngine } from "../PaperTradingOperationsEngine";
import { CentralizedRiskManagementEngine } from "../../risk/CentralizedRiskManagementEngine";
import { DailyRiskController } from "../../indian/risk/DailyRiskController";
import { DEFAULT_NIFTY_CONFIG } from "../../indian/config/niftyConfig";
import { BrokerSafetyLock } from "../../indian/security/BrokerSafetyLock";

function createIsolatedEngine(storage?: SupabasePhase15StorageAdapter) {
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

const EXPECTED_THREE_POSITIONS = [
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

function createStatefulMockSupabase(opts?: {
  initialAuto?: boolean;
  initialPaused?: boolean;
  initialVersion?: number;
  missingStateRow?: boolean;
  corruptPositions?: boolean;
  writeDelayMs?: number;
  failWriteError?: string | null;
  failReadError?: string | null;
  throwReadError?: Error | null;
  forceConflictOnce?: boolean;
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
      activeSignals: [
        {
          signalId: "SIG-KEEP-1",
          symbol: "TCS",
          companyName: "TCS",
          strategyName: "AI Breakout 4H Automated",
          breakoutTriggerPrice: 3500,
          confirmationPrice: 3510,
          confirmationTimestampIso: "2026-12-10T05:00:00.000Z",
          calculatedStopLoss: 3450,
          stopLossSource: "CONSOLIDATION_LOW",
          calculatedTarget: 3630,
          targetSource: "TWO_R_FALLBACK",
          calculatedQuantity: 10,
          currentStage: "SIGNAL_VALIDATED",
          statusReason: "Preserved unrelated signal",
          tradeId: null,
          updatedAtIso: "2026-12-10T05:00:00.000Z",
        },
      ],
      tradeMetaByTradeId: {},
      telegramDeliveries: [],
    },
    metadata: {
      activeSignals: [],
      tradeMetaByTradeId: {},
      telegramDeliveries: [],
    },
  };

  let conflictOncePending = opts?.forceConflictOnce ?? false;
  const positions = opts?.corruptPositions
    ? [
        {
          trade_id: "P13-CORRUPT-CLOSED-NO-JRN",
          engine_key: "PHASE15_GLOBAL",
          user_id: null,
          signal_id: "SIG-CORRUPT",
          symbol: "CORRUPT",
          status: "CLOSED",
          entry_price: 100,
          current_market_price: 100,
          stop_loss_price: 95,
          target_price: 110,
          quantity: 10,
          allocated_capital_inr: 1000,
          opened_at: "2026-12-01T09:30:00.000Z",
          updated_at: "2026-12-01T10:00:00.000Z",
        },
      ]
    : [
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

  let failReadError = opts?.failReadError ?? null;
  let throwReadError = opts?.throwReadError ?? null;
  let failWriteError = opts?.failWriteError ?? null;
  let missingStateRow = opts?.missingStateRow ?? false;
  const insertSpy = vi.fn(async () => ({ error: null }));
  const upsertSpy = vi.fn(async () => ({ error: null }));
  const rpcSpy = vi.fn(async () => ({
    data: { ok: false, reason: "SHOULD_NOT_BE_CALLED_WHEN_BLOCKED" },
    error: null,
  }));

  const from = vi.fn((table: string) => {
    let eqVersion: number | null = null;
    let pendingUpdatePayload: Record<string, unknown> | null = null;
    const chain: any = {
      select: vi.fn(() => chain),
      eq: vi.fn((col: string, val: unknown) => {
        if (col === "version") eqVersion = Number(val);
        return chain;
      }),
      order: vi.fn(async () => {
        if (table === "paper_positions") return { data: positions, error: null };
        return { data: [], error: null };
      }),
      maybeSingle: vi.fn(async () => {
        if (table === "paper_engine_state") {
          if (throwReadError) throw throwReadError;
          if (failReadError) return { data: null, error: { message: failReadError } };
          if (missingStateRow) return { data: null, error: null };
          return { data: structuredClone(stateRow), error: null };
        }
        return { data: null, error: null };
      }),
      insert: insertSpy,
      upsert: upsertSpy,
      update: vi.fn((payload: Record<string, unknown>) => {
        pendingUpdatePayload = payload;
        return {
          eq: vi.fn(() => ({
            eq: vi.fn((_col: string, val: unknown) => {
              eqVersion = Number(val);
              return {
                select: vi.fn(async () => {
                  if (opts?.writeDelayMs) {
                    await new Promise((r) => setTimeout(r, opts.writeDelayMs));
                  }
                  if (failWriteError) {
                    return { data: null, error: { message: failWriteError } };
                  }
                  if (conflictOncePending) {
                    conflictOncePending = false;
                    stateRow.version += 1;
                    return { data: [], error: null };
                  }
                  if (eqVersion !== null && eqVersion !== stateRow.version) {
                    return { data: [], error: null };
                  }
                  Object.assign(stateRow, pendingUpdatePayload);
                  return { data: [{ version: stateRow.version }], error: null };
                }),
              };
            }),
          })),
        };
      }),
    };
    return chain;
  });

  return {
    client: { from, rpc: rpcSpy } as any,
    stateRow,
    rpcSpy,
    insertSpy,
    upsertSpy,
    setMissingStateRow(v: boolean) {
      missingStateRow = v;
    },
    setFailReadError(err: string | null) {
      failReadError = err;
    },
    setThrowReadError(err: Error | null) {
      throwReadError = err;
    },
    setFailWriteError(err: string | null) {
      failWriteError = err;
    },
  };
}

describe("Phase 26.2.51 — Production State Persistence & Fail-Closed Sync", () => {
  it("1. valid persisted state hydrates exact control flags and open positions", async () => {
    const mock = createStatefulMockSupabase({ initialAuto: false, initialPaused: true });
    const adapter = new SupabasePhase15StorageAdapter({ client: mock.client });
    const engine = createIsolatedEngine(adapter);

    const syncRes = await engine.syncPersistedControlStateAsync({ force: true });
    expect(syncRes.ok).toBe(true);
    expect(syncRes.error).toBeNull();
    expect(engine.getSnapshot()).toMatchObject({
      autoPaperTradingEnabled: false,
      entriesPaused: true,
      scannerStatus: "PAUSED",
      persistenceStatus: "VALID_PERSISTED",
    });
    expect(engine.getSnapshot().openPaperPositions).toHaveLength(3);
  });

  it("2. missing persisted state fails closed without creating or overwriting DB row", async () => {
    const mock = createStatefulMockSupabase({ missingStateRow: true });
    const adapter = new SupabasePhase15StorageAdapter({ client: mock.client });
    const engine = createIsolatedEngine(adapter);

    const syncRes = await engine.syncPersistedControlStateAsync({ force: true });
    expect(syncRes.ok).toBe(false);
    expect(syncRes.error).toBe("Authoritative paper_engine_state row is missing");
    expect(engine.getSnapshot()).toMatchObject({
      autoPaperTradingEnabled: false,
      entriesPaused: true,
      scannerStatus: "STOPPED",
      persistenceStatus: "MISSING_STATE",
      persistenceError: "Authoritative paper_engine_state row is missing",
    });
    expect(mock.insertSpy).not.toHaveBeenCalled();
    expect(mock.upsertSpy).not.toHaveBeenCalled();

    const sigRes = await engine.processBreakoutSignalAutomaticallyAsync({
      signalId: "SIG-MISSING-BLOCK",
      symbol: "INFY",
      companyName: "Infosys Ltd",
      sector: "IT",
      strategyName: "AI Breakout 4H Automated",
      side: "LONG",
      breakoutTriggerPrice: 1500,
      executionPrice: 1505,
      currentMarketPrice: 1505,
      structuralStopLoss: 1480,
      confirmationTimestampIso: "2026-12-11T05:00:00.000Z",
      dataFreshness: "FRESH",
      ownerUserId: "11111111-1111-4111-8111-111111111111",
    });
    expect(sigRes.executed).toBe(false);
    expect(sigRes.rejectionReason).toContain("PERSISTENCE_FAIL_CLOSED (MISSING_STATE)");
    expect(mock.rpcSpy).not.toHaveBeenCalled();
  });

  it("3. corrupt state fails closed with autoPaperTradingEnabled=false and entriesPaused=true", async () => {
    const mock = createStatefulMockSupabase({ corruptPositions: true });
    const adapter = new SupabasePhase15StorageAdapter({ client: mock.client });
    const engine = createIsolatedEngine(adapter);

    const syncRes = await engine.syncPersistedControlStateAsync({ force: true });
    expect(syncRes.ok).toBe(false);
    expect(engine.getSnapshot()).toMatchObject({
      autoPaperTradingEnabled: false,
      entriesPaused: true,
      scannerStatus: "STOPPED",
      persistenceStatus: "CORRUPT_STATE",
    });
  });

  it("4. Supabase read failure fails closed", async () => {
    const mock = createStatefulMockSupabase({ failReadError: "SUPABASE_READ_ERROR" });
    const adapter = new SupabasePhase15StorageAdapter({ client: mock.client });
    const engine = createIsolatedEngine(adapter);

    const syncRes = await engine.syncPersistedControlStateAsync({ force: true });
    expect(syncRes.ok).toBe(false);
    expect(syncRes.error).toContain("SUPABASE_READ_ERROR");
    expect(engine.getSnapshot()).toMatchObject({
      autoPaperTradingEnabled: false,
      entriesPaused: true,
      scannerStatus: "STOPPED",
      persistenceStatus: "READ_FAILED",
    });
  });

  it("5. network timeout / thrown read exception fails closed", async () => {
    const mock = createStatefulMockSupabase({
      throwReadError: new Error("ETIMEDOUT: Supabase request timed out"),
    });
    const adapter = new SupabasePhase15StorageAdapter({ client: mock.client });
    const engine = createIsolatedEngine(adapter);

    const syncRes = await engine.syncPersistedControlStateAsync({ force: true });
    expect(syncRes.ok).toBe(false);
    expect(syncRes.error).toContain("ETIMEDOUT");
    expect(engine.getSnapshot()).toMatchObject({
      autoPaperTradingEnabled: false,
      entriesPaused: true,
      scannerStatus: "STOPPED",
      persistenceStatus: "READ_FAILED",
    });
  });

  it("6. STOP persists before success is returned and returns error on DB failure", async () => {
    const mock = createStatefulMockSupabase({
      initialAuto: true,
      initialPaused: false,
      writeDelayMs: 40,
    });
    const adapter = new SupabasePhase15StorageAdapter({ client: mock.client });
    const engine = createIsolatedEngine(adapter);
    await engine.hydrateFromDurableStorageAsync();

    const pending = engine.stopAutoPaperTradingAsync();
    expect(mock.stateRow.auto_paper_trading_enabled).toBe(true);
    expect(await pending).toEqual({ ok: true, error: null });
    expect(mock.stateRow.auto_paper_trading_enabled).toBe(false);

    mock.setFailWriteError("SUPABASE_WRITE_FAILED");
    const failed = await engine.stopAutoPaperTradingAsync();
    expect(failed.ok).toBe(false);
    expect(failed.error).toContain("SUPABASE_WRITE_FAILED");
  });

  it("7. START persists before success is returned", async () => {
    const mock = createStatefulMockSupabase({
      initialAuto: false,
      initialPaused: true,
      writeDelayMs: 40,
    });
    const adapter = new SupabasePhase15StorageAdapter({ client: mock.client });
    const engine = createIsolatedEngine(adapter);
    await engine.hydrateFromDurableStorageAsync();

    const pending = engine.startAutoPaperTradingAsync();
    expect(mock.stateRow.auto_paper_trading_enabled).toBe(false);
    expect(await pending).toEqual({ ok: true, error: null });
    expect(mock.stateRow.auto_paper_trading_enabled).toBe(true);
    expect(mock.stateRow.entries_paused).toBe(false);
  });

  it("8. PAUSE persists before success is returned", async () => {
    const mock = createStatefulMockSupabase({
      initialAuto: true,
      initialPaused: false,
      writeDelayMs: 40,
    });
    const adapter = new SupabasePhase15StorageAdapter({ client: mock.client });
    const engine = createIsolatedEngine(adapter);
    await engine.hydrateFromDurableStorageAsync();

    const pending = engine.pauseNewEntriesAsync("Pre-migration pause");
    expect(mock.stateRow.entries_paused).toBe(false);
    expect(await pending).toEqual({ ok: true, error: null });
    expect(mock.stateRow.entries_paused).toBe(true);
    expect(mock.stateRow.scanner_status).toBe("PAUSED");
  });

  it("9. RESUME persists before success is returned", async () => {
    const mock = createStatefulMockSupabase({
      initialAuto: true,
      initialPaused: true,
      writeDelayMs: 40,
    });
    const adapter = new SupabasePhase15StorageAdapter({ client: mock.client });
    const engine = createIsolatedEngine(adapter);
    await engine.hydrateFromDurableStorageAsync();

    const pending = engine.resumeScanningAsync();
    expect(mock.stateRow.entries_paused).toBe(true);
    expect(await pending).toEqual({ ok: true, error: null });
    expect(mock.stateRow.entries_paused).toBe(false);
    expect(mock.stateRow.scanner_status).toBe("ACTIVE");
  });

  it("10. optimistic-lock retry preserves PAUSE and RESUME control transitions", async () => {
    const mock = createStatefulMockSupabase({
      initialAuto: false,
      initialPaused: true,
      forceConflictOnce: true,
    });
    const adapter = new SupabasePhase15StorageAdapter({ client: mock.client });
    const engine = createIsolatedEngine(adapter);
    await engine.hydrateFromDurableStorageAsync();

    expect(await engine.resumeScanningAsync()).toEqual({ ok: true, error: null });
    expect(mock.stateRow.entries_paused).toBe(false);

    expect(await engine.startAutoPaperTradingAsync()).toEqual({ ok: true, error: null });
    expect(mock.stateRow.auto_paper_trading_enabled).toBe(true);
    expect(mock.stateRow.entries_paused).toBe(false);
  });

  it("11. concurrent STOP and PAUSE control requests are serialized without losing unrelated state", async () => {
    const mock = createStatefulMockSupabase({
      initialAuto: true,
      initialPaused: false,
      writeDelayMs: 25,
    });
    const adapter = new SupabasePhase15StorageAdapter({ client: mock.client });
    const engine = createIsolatedEngine(adapter);
    await engine.hydrateFromDurableStorageAsync();

    const [stopRes, pauseRes] = await Promise.all([
      engine.stopAutoPaperTradingAsync(),
      engine.pauseNewEntriesAsync("Concurrent safety pause"),
    ]);

    expect(stopRes).toEqual({ ok: true, error: null });
    expect(pauseRes).toEqual({ ok: true, error: null });
    expect(mock.stateRow.auto_paper_trading_enabled).toBe(false);
    expect(mock.stateRow.entries_paused).toBe(true);
    expect(mock.stateRow.phase15_meta.activeSignals).toHaveLength(1);
    expect(mock.stateRow.phase15_meta.activeSignals[0].signalId).toBe("SIG-KEEP-1");
  });

  it("12. preserves exact IDs, sides, entry prices, stop losses, targets and quantities of all three open positions", async () => {
    const mock = createStatefulMockSupabase({ initialAuto: true, initialPaused: false });
    const adapter = new SupabasePhase15StorageAdapter({ client: mock.client });
    const engine = createIsolatedEngine(adapter);
    await engine.hydrateFromDurableStorageAsync();

    const before = engine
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
    expect(before).toEqual(EXPECTED_THREE_POSITIONS);

    await engine.stopAutoPaperTradingAsync();
    await engine.pauseNewEntriesAsync("Audit check");
    await engine.resumeScanningAsync();
    await engine.syncPersistedControlStateAsync({ force: true });

    const after = engine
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
    expect(after).toEqual(EXPECTED_THREE_POSITIONS);
  });
});
