import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { AutomatedBreakoutPaperTradingEngine } from "../AutomatedBreakoutPaperTradingEngine";
import { SupabasePhase15StorageAdapter } from "../SupabasePaperStorageAdapters";
import { PaperTradingOperationsEngine } from "../PaperTradingOperationsEngine";
import { CentralizedRiskManagementEngine } from "../../risk/CentralizedRiskManagementEngine";
import { DailyRiskController } from "../../indian/risk/DailyRiskController";
import { DEFAULT_NIFTY_CONFIG } from "../../indian/config/niftyConfig";
import { BrokerSafetyLock } from "../../indian/security/BrokerSafetyLock";

const EXPAND_MIGRATION_PATH = path.resolve(
  __dirname,
  "../../../supabase/migrations/20261210_phase262121_paper_ownership_expand.sql"
);
const CONTRACT_MIGRATION_PATH = path.resolve(
  __dirname,
  "../../../supabase/migrations/20261210_phase262121_paper_ownership_contract.sql"
);

// Market open IST timestamp: 2026-12-10 10:30:00 IST = 2026-12-10T05:00:00.000Z (Thursday)
const MARKET_NOW_ISO = "2026-12-10T05:00:00.000Z";
const FRESH_QUOTE_ISO = "2026-12-10T04:59:00.000Z"; // 1 min old
const STALE_QUOTE_ISO = "2026-12-10T04:20:00.000Z"; // 40 min old (> 20m delayed window)
const FUTURE_QUOTE_ISO = "2026-12-10T05:05:00.000Z"; // 5 min in future

const LEGACY_POSITIONS = [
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

const USER_OWNED_POSITION = {
  trade_id: "P13-PAPER-INFY-USER1",
  engine_key: "PHASE15_GLOBAL",
  user_id: "11111111-1111-4111-8111-111111111111",
  signal_id: "SIG-INFY-USER1",
  symbol: "INFY",
  company_name: "Infosys Ltd",
  sector: "IT",
  strategy: "AI_BREAKOUT_5M",
  side: "LONG",
  status: "OPEN",
  entry_price: 1500,
  current_market_price: 1510,
  stop_loss_price: 1450,
  target_price: 1600,
  quantity: 20,
  allocated_capital_inr: 30000,
  opened_at: "2026-12-09T09:30:00.000Z",
  updated_at: "2026-12-09T10:00:00.000Z",
  metadata: { ownerUserId: "11111111-1111-4111-8111-111111111111" },
};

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

function buildMockSupabaseClient(opts?: {
  rpcHandler?: (fnName: string, args: Record<string, unknown>) => Promise<{ data: any; error: any }>;
}) {
  const positions = [...LEGACY_POSITIONS, USER_OWNED_POSITION];
  const rpcSpy = vi.fn(async (fnName: string, args: Record<string, unknown>) => {
    if (opts?.rpcHandler) return opts.rpcHandler(fnName, args);
    if (fnName === "close_legacy_null_owner_paper_trade_atomic") {
      return {
        data: {
          ok: true,
          tradeId: args.p_trade_id,
          journalId: args.p_journal_id,
          legacyNullOwner: true,
          realizedPnlInr: 1000,
          outcome: "WIN",
          version: 4,
        },
        error: null,
      };
    }
    if (fnName === "close_paper_trade_atomic") {
      return {
        data: {
          ok: true,
          tradeId: args.p_trade_id,
          journalId: args.p_journal_id,
          userId: args.p_user_id,
          realizedPnlInr: 2000,
          outcome: "WIN",
          version: 4,
        },
        error: null,
      };
    }
    if (fnName === "create_paper_trade_atomic") {
      return {
        data: { ok: true, tradeId: args.p_trade_id, userId: args.p_user_id, version: 4 },
        error: null,
      };
    }
    return { data: { ok: false, reason: "UNEXPECTED_RPC" }, error: null };
  });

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
          return {
            data: {
              engine_key: "PHASE15_GLOBAL",
              version: 3,
              auto_paper_trading_enabled: false,
              entries_paused: true,
              starting_capital_inr: 1000000,
              realized_pnl_inr: 0,
              peak_equity_inr: 1000000,
              metadata: {
                activeSignals: [],
                tradeMetaByTradeId: {},
                telegramDeliveries: [],
              },
            },
            error: null,
          };
        }
        return { data: null, error: null };
      }),
    };
    return chain;
  });

  return { client: { from, rpc: rpcSpy } as any, rpcSpy };
}

describe("Phase 26.2.121 — Expand-Contract Migration & Legacy Market Price Freshness Hardening", () => {
  it("1. expand migration preserves old unscoped overloads alongside new user-scoped + legacy RPCs", () => {
    const sql = fs.readFileSync(EXPAND_MIGRATION_PATH, "utf8");
    expect(sql).not.toContain("DROP FUNCTION IF EXISTS public.create_paper_trade_atomic");
    expect(sql).not.toContain("DROP FUNCTION IF EXISTS public.close_paper_trade_atomic");
    expect(sql).toContain("CREATE OR REPLACE FUNCTION public.create_paper_trade_atomic(");
    expect(sql).toContain("p_user_id UUID");
    expect(sql).toContain("CREATE OR REPLACE FUNCTION public.close_paper_trade_atomic(");
    expect(sql).toContain("CREATE OR REPLACE FUNCTION public.close_legacy_null_owner_paper_trade_atomic(");
    expect(sql).toContain("uq_paper_positions_user_open_symbol");
    expect(sql).toContain("uq_paper_positions_legacy_open_symbol");
  });

  it("2. new backend passes p_user_id to create_paper_trade_atomic and close_paper_trade_atomic", async () => {
    const { client, rpcSpy } = buildMockSupabaseClient();
    const adapter = new SupabasePhase15StorageAdapter({ client });

    await adapter.createPaperTradeAtomic({
      userId: "11111111-1111-4111-8111-111111111111",
      tradeId: "TRD-1",
      signalId: "SIG-1",
      symbol: "TCS",
      companyName: "TCS",
      sector: "IT",
      strategy: "AI_BREAKOUT_5M",
      side: "LONG",
      entryPrice: 3500,
      stopLossPrice: 3450,
      targetPrice: 3600,
      quantity: 10,
      allocatedCapitalInr: 35000,
      riskAtStopInr: 500,
      dataFreshness: "FRESH",
    });

    expect(rpcSpy).toHaveBeenCalledWith(
      "create_paper_trade_atomic",
      expect.objectContaining({
        p_user_id: "11111111-1111-4111-8111-111111111111",
      })
    );
  });

  it("3. expand migration allows both legacy NULL-owner and user-scoped unique constraints to coexist", () => {
    const sql = fs.readFileSync(EXPAND_MIGRATION_PATH, "utf8");
    expect(sql).toContain("uq_paper_positions_legacy_null_signal");
    expect(sql).toContain("WHERE user_id IS NULL");
    expect(sql).toContain("uq_paper_processed_signals_legacy_null_signal");
    expect(sql).toContain("uq_paper_processed_signals_user_signal");
  });

  it("4. contract migration removes old unscoped overloads while preserving user-scoped and legacy RPCs", () => {
    const sql = fs.readFileSync(CONTRACT_MIGRATION_PATH, "utf8");
    expect(sql).toContain("DROP FUNCTION IF EXISTS public.create_paper_trade_atomic(\n  TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT,");
    expect(sql).toContain("DROP FUNCTION IF EXISTS public.close_paper_trade_atomic(\n  TEXT, TEXT, TEXT, NUMERIC, TEXT, TIMESTAMPTZ, JSONB\n);");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.create_paper_trade_atomic(\n  TEXT, UUID,");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.close_paper_trade_atomic(\n  TEXT, UUID,");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.close_legacy_null_owner_paper_trade_atomic(\n  TEXT, TEXT,");
    expect(sql).toContain("FROM PUBLIC, anon, authenticated;");
  });

  it("5. stale quote cannot trigger legacy SL/TP closure and emits diagnostic", async () => {
    const { client, rpcSpy } = buildMockSupabaseClient();
    const adapter = new SupabasePhase15StorageAdapter({ client });
    const engine = createIsolatedEngine(adapter);
    await engine.hydrateFromDurableStorageAsync();

    await engine.monitorPositionMarketUpdateAsync({
      symbol: "ADOR",
      price: 900,
      timestampIso: STALE_QUOTE_ISO,
      referenceNowIso: MARKET_NOW_ISO,
      provider: "YAHOO_FINANCE_NSE",
    });

    expect(rpcSpy).not.toHaveBeenCalled();
    expect(engine.getSnapshot().openPaperPositions.some((p) => p.tradeId === "P13-PAPER-ADOR-2D86BD7E")).toBe(true);
    expect(engine.getLegacyMonitorDiagnostics().some((d) => d.tradeId === "P13-PAPER-ADOR-2D86BD7E" && d.status === "STALE")).toBe(true);
  });

  it("6. future-dated quote is rejected and leaves legacy position OPEN", async () => {
    const { client, rpcSpy } = buildMockSupabaseClient();
    const adapter = new SupabasePhase15StorageAdapter({ client });
    const engine = createIsolatedEngine(adapter);
    await engine.hydrateFromDurableStorageAsync();

    await engine.monitorPositionMarketUpdateAsync({
      symbol: "POWERMECH",
      price: 2300,
      timestampIso: FUTURE_QUOTE_ISO,
      referenceNowIso: MARKET_NOW_ISO,
    });

    expect(rpcSpy).not.toHaveBeenCalled();
    expect(engine.getLegacyMonitorDiagnostics().some((d) => d.reason === "FUTURE_DATED_QUOTE_TIMESTAMP")).toBe(true);
  });

  it("7. missing timestamp is rejected and leaves legacy position OPEN", async () => {
    const { client, rpcSpy } = buildMockSupabaseClient();
    const adapter = new SupabasePhase15StorageAdapter({ client });
    const engine = createIsolatedEngine(adapter);
    await engine.hydrateFromDurableStorageAsync();

    await engine.monitorPositionMarketUpdateAsync({
      symbol: "RENUKA",
      price: 35,
      referenceNowIso: MARKET_NOW_ISO,
    });

    expect(rpcSpy).not.toHaveBeenCalled();
    expect(engine.getLegacyMonitorDiagnostics().some((d) => d.reason === "MISSING_QUOTE_TIMESTAMP")).toBe(true);
  });

  it("8. invalid price (0, negative, NaN, Infinity, null) is rejected", async () => {
    const { client, rpcSpy } = buildMockSupabaseClient();
    const adapter = new SupabasePhase15StorageAdapter({ client });
    const engine = createIsolatedEngine(adapter);
    await engine.hydrateFromDurableStorageAsync();

    for (const badPrice of [0, -10, Number.NaN, Number.POSITIVE_INFINITY, null]) {
      await engine.monitorPositionMarketUpdateAsync({
        symbol: "ADOR",
        price: badPrice,
        timestampIso: FRESH_QUOTE_ISO,
        referenceNowIso: MARKET_NOW_ISO,
      });
    }

    expect(rpcSpy).not.toHaveBeenCalled();
    expect(engine.getLegacyMonitorDiagnostics().filter((d) => d.reason === "INVALID_OR_UNAVAILABLE_PRICE")).toHaveLength(5);
  });

  it("9. exchange mismatch is rejected without calling legacy closure RPC", async () => {
    const { client, rpcSpy } = buildMockSupabaseClient();
    const adapter = new SupabasePhase15StorageAdapter({ client });
    const engine = createIsolatedEngine(adapter);
    await engine.hydrateFromDurableStorageAsync();

    await engine.monitorPositionMarketUpdateAsync({
      symbol: "ADOR",
      exchange: "BSE",
      price: 900,
      timestampIso: FRESH_QUOTE_ISO,
      referenceNowIso: MARKET_NOW_ISO,
    });

    expect(rpcSpy).not.toHaveBeenCalled();
    expect(engine.getLegacyMonitorDiagnostics().some((d) => d.reason.startsWith("EXCHANGE_MISMATCH"))).toBe(true);
  });

  it("10. valid fresh quote triggers existing SL/TP logic via legacy closure RPC", async () => {
    const { client, rpcSpy } = buildMockSupabaseClient();
    const adapter = new SupabasePhase15StorageAdapter({ client });
    const engine = createIsolatedEngine(adapter);
    await engine.hydrateFromDurableStorageAsync();

    await engine.monitorPositionMarketUpdateAsync({
      symbol: "ADOR",
      exchange: "NSE",
      price: 1085,
      timestampIso: FRESH_QUOTE_ISO,
      referenceNowIso: MARKET_NOW_ISO,
      provider: "YAHOO_FINANCE_NSE",
    });

    expect(rpcSpy).toHaveBeenCalledWith(
      "close_legacy_null_owner_paper_trade_atomic",
      expect.objectContaining({
        p_trade_id: "P13-PAPER-ADOR-2D86BD7E",
        p_exit_price: 1085,
        p_exit_reason: "TARGET_HIT",
        p_operator_actor: "SERVER_SL_TP_MONITOR",
      })
    );
  });

  it("11. RPC failure leaves legacy position OPEN", async () => {
    const { client } = buildMockSupabaseClient({
      rpcHandler: async () => ({ data: null, error: { message: "DB_TIMEOUT" } }),
    });
    const adapter = new SupabasePhase15StorageAdapter({ client });
    const engine = createIsolatedEngine(adapter);
    await engine.hydrateFromDurableStorageAsync();

    await expect(
      engine.monitorPositionMarketUpdateAsync({
        symbol: "RENUKA",
        price: 37,
        timestampIso: FRESH_QUOTE_ISO,
        referenceNowIso: MARKET_NOW_ISO,
      })
    ).rejects.toThrow("DB_TIMEOUT");

    expect(engine.getSnapshot().openPaperPositions.some((p) => p.tradeId === "P13-PAPER-RENUKA-788830CA")).toBe(true);
  });

  it("12. all three legacy positions retain original SL, TP, quantity and entry price on rejected updates", async () => {
    const { client } = buildMockSupabaseClient();
    const adapter = new SupabasePhase15StorageAdapter({ client });
    const engine = createIsolatedEngine(adapter);
    await engine.hydrateFromDurableStorageAsync();

    await engine.monitorPositionMarketUpdateAsync({
      symbol: "ADOR",
      price: 500,
      timestampIso: STALE_QUOTE_ISO,
      referenceNowIso: MARKET_NOW_ISO,
    });
    await engine.monitorPositionMarketUpdateAsync({
      symbol: "POWERMECH",
      price: 1000,
      referenceNowIso: MARKET_NOW_ISO,
    });
    await engine.monitorPositionMarketUpdateAsync({
      symbol: "RENUKA",
      price: 10,
      timestampIso: FUTURE_QUOTE_ISO,
      referenceNowIso: MARKET_NOW_ISO,
    });

    const snap = engine.getSnapshot();
    const ador = snap.openPaperPositions.find((p) => p.tradeId === "P13-PAPER-ADOR-2D86BD7E");
    const powermech = snap.openPaperPositions.find((p) => p.tradeId === "P13-PAPER-POWERMECH-642803E1");
    const renuka = snap.openPaperPositions.find((p) => p.tradeId === "P13-PAPER-RENUKA-788830CA");

    expect(ador).toMatchObject({ entryPrice: 1000, stopLossPrice: 960, targetPrice: 1080, quantity: 25 });
    expect(powermech).toMatchObject({ entryPrice: 2500, stopLossPrice: 2400, targetPrice: 2700, quantity: 10 });
    expect(renuka).toMatchObject({ entryPrice: 40, stopLossPrice: 38, targetPrice: 44, quantity: 500 });
  });

  it("13. normal user-owned closure remains unaffected and uses close_paper_trade_atomic", async () => {
    const { client, rpcSpy } = buildMockSupabaseClient();
    const adapter = new SupabasePhase15StorageAdapter({ client });
    const engine = createIsolatedEngine(adapter);
    await engine.hydrateFromDurableStorageAsync();

    await engine.monitorPositionMarketUpdateAsync({
      symbol: "INFY",
      price: 1605,
      timestampIso: FRESH_QUOTE_ISO,
      referenceNowIso: MARKET_NOW_ISO,
    });

    expect(rpcSpy).toHaveBeenCalledWith(
      "close_paper_trade_atomic",
      expect.objectContaining({
        p_user_id: "11111111-1111-4111-8111-111111111111",
        p_trade_id: "P13-PAPER-INFY-USER1",
        p_exit_reason: "TARGET_HIT",
      })
    );
  });
});

