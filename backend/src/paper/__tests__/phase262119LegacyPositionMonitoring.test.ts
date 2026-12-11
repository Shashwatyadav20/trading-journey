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

const MIGRATION_PATH = path.resolve(
  __dirname,
  "../../../supabase/migrations/20261210_phase262113_paper_trade_user_ownership.sql"
);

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

function buildMockSupabaseClient(opts?: {
  positions?: any[];
  rpcHandler?: (fnName: string, args: Record<string, unknown>) => Promise<{ data: any; error: any }>;
}) {
  const positions = opts?.positions ?? [...LEGACY_POSITIONS, USER_OWNED_POSITION];
  const rpcSpy = vi.fn(async (fnName: string, args: Record<string, unknown>) => {
    if (opts?.rpcHandler) {
      return opts.rpcHandler(fnName, args);
    }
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
      if (!args.p_user_id) {
        return { data: { ok: false, reason: "USER_ID_REQUIRED" }, error: null };
      }
      return {
        data: {
          ok: true,
          tradeId: args.p_trade_id,
          journalId: args.p_journal_id,
          userId: args.p_user_id,
          realizedPnlInr: 500,
          outcome: "WIN",
          version: 4,
        },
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
        if (table === "paper_trade_journal") return { data: [], error: null };
        if (table === "paper_processed_signals") return { data: [], error: null };
        if (table === "paper_audit_events") return { data: [], error: null };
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

  return {
    client: { from, rpc: rpcSpy } as any,
    rpcSpy,
  };
}

describe("Phase 26.2.119 — Legacy Open Position Monitoring & Safe Closure Compatibility", () => {
  it("1. hydrates all three legacy NULL-owner positions and classifies them as LEGACY_NULL_OWNER", async () => {
    const { client } = buildMockSupabaseClient();
    const adapter = new SupabasePhase15StorageAdapter({ client });
    const engine = createIsolatedEngine(adapter);
    await engine.hydrateFromDurableStorageAsync();

    expect(adapter.getLegacyNullOwnerTradeIds().sort()).toEqual([
      "P13-PAPER-ADOR-2D86BD7E",
      "P13-PAPER-POWERMECH-642803E1",
      "P13-PAPER-RENUKA-788830CA",
    ]);
    expect(engine.classifyPositionOwnership("P13-PAPER-ADOR-2D86BD7E")).toBe("LEGACY_NULL_OWNER");
    expect(engine.classifyPositionOwnership("P13-PAPER-POWERMECH-642803E1")).toBe("LEGACY_NULL_OWNER");
    expect(engine.classifyPositionOwnership("P13-PAPER-RENUKA-788830CA")).toBe("LEGACY_NULL_OWNER");
    expect(engine.classifyPositionOwnership("P13-PAPER-INFY-USER1")).toBe("USER_OWNED");
  });

  it("2. excludes legacy NULL-owner positions from getSnapshotForUser for every authenticated user", async () => {
    const { client } = buildMockSupabaseClient();
    const adapter = new SupabasePhase15StorageAdapter({ client });
    const engine = createIsolatedEngine(adapter);
    await engine.hydrateFromDurableStorageAsync();

    const user1Snap = engine.getSnapshotForUser("11111111-1111-4111-8111-111111111111");
    expect(user1Snap.openPaperPositions.map((p) => p.tradeId)).toEqual(["P13-PAPER-INFY-USER1"]);

    const user2Snap = engine.getSnapshotForUser("22222222-2222-4222-8222-222222222222");
    expect(user2Snap.openPaperPositions).toEqual([]);
  });

  it("3. never synthesizes or assigns an ownerUserId to legacy NULL-owner positions", async () => {
    const { client } = buildMockSupabaseClient();
    const adapter = new SupabasePhase15StorageAdapter({ client });
    const engine = createIsolatedEngine(adapter);
    await engine.hydrateFromDurableStorageAsync();

    const fullSnap = engine.getSnapshot();
    const legacyRows = fullSnap.openPaperPositions.filter((p) =>
      p.tradeId.startsWith("P13-PAPER-") && p.symbol !== "INFY"
    );
    expect(legacyRows).toHaveLength(3);
    for (const row of legacyRows) {
      expect(row.ownerUserId).toBeNull();
    }
  });

  it("4. fails closed when user-facing closePaperPositionManuallyAsync is called on a legacy NULL-owner position", async () => {
    const { client, rpcSpy } = buildMockSupabaseClient();
    const adapter = new SupabasePhase15StorageAdapter({ client });
    const engine = createIsolatedEngine(adapter);
    await engine.hydrateFromDurableStorageAsync();

    await expect(
      engine.closePaperPositionManuallyAsync({
        tradeId: "P13-PAPER-ADOR-2D86BD7E",
        exitPrice: 1020,
      })
    ).rejects.toThrow("USER_ID_REQUIRED");

    expect(rpcSpy).not.toHaveBeenCalledWith(
      "close_legacy_null_owner_paper_trade_atomic",
      expect.anything()
    );
    expect(
      engine.getSnapshot().openPaperPositions.some((p) => p.tradeId === "P13-PAPER-ADOR-2D86BD7E")
    ).toBe(true);
  });

  it("5. monitors market price updates for legacy positions without triggering premature closure", async () => {
    const { client, rpcSpy } = buildMockSupabaseClient();
    const adapter = new SupabasePhase15StorageAdapter({ client });
    const engine = createIsolatedEngine(adapter);
    await engine.hydrateFromDurableStorageAsync();

    await engine.monitorPositionMarketUpdateAsync({
      symbol: "POWERMECH",
      price: 2560,
      timestampIso: "2026-12-10T04:59:00.000Z",
      referenceNowIso: "2026-12-10T05:00:00.000Z",
    });

    expect(rpcSpy).not.toHaveBeenCalled();
    const updated = engine
      .getSnapshot()
      .openPaperPositions.find((p) => p.tradeId === "P13-PAPER-POWERMECH-642803E1");
    expect(updated).toBeDefined();
    expect(updated?.currentMarketPrice).toBe(2560);
    expect(updated?.unrealizedPnlInr).toBe(600);
  });

  it("6. invokes closeLegacyNullOwnerPaperTradeAtomic (not closePaperTradeAtomic) when SL/TP triggers on a legacy position", async () => {
    const { client, rpcSpy } = buildMockSupabaseClient();
    const adapter = new SupabasePhase15StorageAdapter({ client });
    const engine = createIsolatedEngine(adapter);
    await engine.hydrateFromDurableStorageAsync();

    await engine.monitorPositionMarketUpdateAsync({
      symbol: "ADOR",
      price: 1085,
      timestampIso: "2026-12-10T04:59:00.000Z",
      referenceNowIso: "2026-12-10T05:00:00.000Z",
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
    expect(rpcSpy).not.toHaveBeenCalledWith("close_paper_trade_atomic", expect.anything());
    expect(
      engine.getSnapshot().openPaperPositions.some((p) => p.tradeId === "P13-PAPER-ADOR-2D86BD7E")
    ).toBe(false);
  });

  it("7. throws and keeps legacy position OPEN in memory if closeLegacyNullOwnerPaperTradeAtomic fails", async () => {
    const { client } = buildMockSupabaseClient({
      rpcHandler: async () => ({
        data: null,
        error: { message: "SUPABASE_CONNECTION_TIMEOUT" },
      }),
    });
    const adapter = new SupabasePhase15StorageAdapter({ client });
    const engine = createIsolatedEngine(adapter);
    await engine.hydrateFromDurableStorageAsync();

    await expect(
      engine.monitorPositionMarketUpdateAsync({
        symbol: "RENUKA",
        price: 37.5,
        timestampIso: "2026-12-10T04:59:00.000Z",
        referenceNowIso: "2026-12-10T05:00:00.000Z",
      })
    ).rejects.toThrow("SUPABASE_CONNECTION_TIMEOUT");

    expect(
      engine.getSnapshot().openPaperPositions.some((p) => p.tradeId === "P13-PAPER-RENUKA-788830CA")
    ).toBe(true);
  });

  it("8. closes a verified legacy NULL-owner position via explicit server operator method with null ownerUserId", async () => {
    const { client, rpcSpy } = buildMockSupabaseClient();
    const adapter = new SupabasePhase15StorageAdapter({ client });
    const engine = createIsolatedEngine(adapter);
    await engine.hydrateFromDurableStorageAsync();

    const journal = await engine.closeLegacyNullOwnerPaperPositionAsync({
      tradeId: "P13-PAPER-POWERMECH-642803E1",
      operatorActor: "ops-admin:legacy-cleanup",
      exitPrice: 2550,
      reason: "Operator legacy position closeout",
      nowIso: "2026-12-10T11:00:00.000Z",
    });

    expect(rpcSpy).toHaveBeenCalledWith(
      "close_legacy_null_owner_paper_trade_atomic",
      expect.objectContaining({
        p_trade_id: "P13-PAPER-POWERMECH-642803E1",
        p_operator_actor: "ops-admin:legacy-cleanup",
      })
    );
    expect(journal.tradeId).toBe("P13-PAPER-POWERMECH-642803E1");
    expect(journal.ownerUserId).toBeNull();
    expect(adapter.isLegacyNullOwnerTrade("P13-PAPER-POWERMECH-642803E1")).toBe(false);
  });

  it("9. rejects closeLegacyNullOwnerPaperPositionAsync when operatorActor is blank", async () => {
    const { client } = buildMockSupabaseClient();
    const adapter = new SupabasePhase15StorageAdapter({ client });
    const engine = createIsolatedEngine(adapter);
    await engine.hydrateFromDurableStorageAsync();

    await expect(
      engine.closeLegacyNullOwnerPaperPositionAsync({
        tradeId: "P13-PAPER-ADOR-2D86BD7E",
        operatorActor: "   ",
      })
    ).rejects.toThrow("OPERATOR_ACTOR_REQUIRED");
  });

  it("10. rejects user-owned positions in both engine and adapter legacy closure paths", async () => {
    const { client, rpcSpy } = buildMockSupabaseClient();
    const adapter = new SupabasePhase15StorageAdapter({ client });
    const engine = createIsolatedEngine(adapter);
    await engine.hydrateFromDurableStorageAsync();

    await expect(
      engine.closeLegacyNullOwnerPaperPositionAsync({
        tradeId: "P13-PAPER-INFY-USER1",
        operatorActor: "ops-admin",
      })
    ).rejects.toThrow("USER_OWNED_POSITION_REQUIRES_USER_RPC");

    const adapterRes = await adapter.closeLegacyNullOwnerPaperTradeAtomic({
      tradeId: "P13-PAPER-INFY-USER1",
      journalId: "JRN-P13-PAPER-INFY-USER1",
      exitPrice: 1520,
      exitReason: "Test",
      operatorActor: "ops-admin",
    });
    expect(adapterRes).toEqual({
      ok: false,
      reason: "NOT_VERIFIED_LEGACY_NULL_OWNER_POSITION",
    });
    expect(rpcSpy).not.toHaveBeenCalled();
  });

  it("11. enforces fail-closed classification for unhydrated missing-owner trades and verifies migration RPC security", async () => {
    const engine = createIsolatedEngine();
    expect(engine.classifyPositionOwnership("UNHYDRATED-TRADE-1")).toBe(
      "UNVERIFIED_MISSING_OWNER"
    );
    await expect(
      engine.closeLegacyNullOwnerPaperPositionAsync({
        tradeId: "UNHYDRATED-TRADE-1",
        operatorActor: "ops-admin",
      })
    ).rejects.toThrow("NOT_VERIFIED_LEGACY_NULL_OWNER_POSITION");

    const sql = fs.readFileSync(MIGRATION_PATH, "utf8");
    expect(sql).toContain("CREATE OR REPLACE FUNCTION public.close_legacy_null_owner_paper_trade_atomic(");
    expect(sql).toContain("IF v_pos.user_id IS NOT NULL THEN");
    expect(sql).toContain("USER_OWNED_POSITION_REQUIRES_USER_RPC");
    expect(sql).toContain("AND user_id IS NULL");
    expect(sql).toContain("LEGACY_NULL_OWNER_POSITION_CLOSED");
    expect(sql).toContain(
      "REVOKE ALL ON FUNCTION public.close_legacy_null_owner_paper_trade_atomic(\n  TEXT, TEXT, TEXT, NUMERIC, TEXT, TEXT, TIMESTAMPTZ, JSONB\n) FROM PUBLIC, anon, authenticated;"
    );
    expect(sql).toContain(
      "GRANT EXECUTE ON FUNCTION public.close_legacy_null_owner_paper_trade_atomic(\n  TEXT, TEXT, TEXT, NUMERIC, TEXT, TEXT, TIMESTAMPTZ, JSONB\n) TO service_role;"
    );
  });
});
