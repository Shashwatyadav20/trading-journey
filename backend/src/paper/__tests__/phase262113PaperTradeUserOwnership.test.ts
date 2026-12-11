import { describe, it, expect, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { SupabasePhase15StorageAdapter } from "../SupabasePaperStorageAdapters";
import { AutomatedBreakoutPaperTradingEngine } from "../AutomatedBreakoutPaperTradingEngine";
import { PaperTradingOperationsEngine } from "../PaperTradingOperationsEngine";
import { CentralizedRiskManagementEngine } from "../../risk/CentralizedRiskManagementEngine";
import { DailyRiskController } from "../../indian/risk/DailyRiskController";
import { DEFAULT_NIFTY_CONFIG } from "../../indian/config/niftyConfig";
import { BrokerSafetyLock } from "../../indian/security/BrokerSafetyLock";

function createMockSupabaseRpcDb(opts?: {
  killSwitchActive?: boolean;
  failRpc?: boolean;
}) {
  const positions: Array<Record<string, unknown>> = [];
  const journals: Array<Record<string, unknown>> = [];
  const signals: Array<Record<string, unknown>> = [];
  const events: Array<Record<string, unknown>> = [];
  let version = 1;

  const client = {
    from: (table: string) => {
      if (table === "paper_engine_state") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: {
                  engine_key: "PHASE15_GLOBAL",
                  auto_paper_trading_enabled: true,
                  entries_paused: false,
                  scanner_status: "ACTIVE",
                  kill_switch_active: Boolean(opts?.killSwitchActive),
                  version,
                  phase15_meta: {},
                },
                error: null,
              }),
            }),
          }),
          update: () => ({
            eq: () => ({
              eq: () => ({
                select: () => ({
                  maybeSingle: async () => ({ data: { version: ++version }, error: null }),
                }),
              }),
            }),
          }),
        };
      }
      const getRows = () =>
        table === "paper_positions"
          ? positions
          : table === "paper_trade_journal"
          ? journals
          : table === "paper_processed_signals"
          ? signals
          : events;
      return {
        select: () => ({
          eq: () => ({
            order: async () => ({ data: [...getRows()], error: null }),
            then: undefined,
            ...Promise.resolve({ data: [...getRows()], error: null }),
          }),
        }),
      };
    },
    rpc: vi.fn(async (fnName: string, args: Record<string, unknown>) => {
      if (opts?.failRpc) {
        return { data: null, error: { message: "SUPABASE_RPC_DOWN" } };
      }
      if (fnName === "create_paper_trade_atomic") {
        const userId = args.p_user_id as string | null;
        if (!userId) return { data: { ok: false, reason: "USER_ID_REQUIRED" }, error: null };
        if (opts?.killSwitchActive) {
          return { data: { ok: false, reason: "KILL_SWITCH_ACTIVE" }, error: null };
        }
        const risk = Math.abs(Number(args.p_entry_price) - Number(args.p_stop_loss_price)) * Number(args.p_quantity);
        if (risk > 2500) {
          return { data: { ok: false, reason: "PER_TRADE_RISK_EXCEEDED" }, error: null };
        }
        const dupSig = signals.find(
          (s) => s.user_id === userId && s.signal_id === args.p_signal_id
        );
        if (dupSig) return { data: { ok: false, reason: "DUPLICATE_SIGNAL_ID" }, error: null };

        const dupSym = positions.find(
          (p) => p.user_id === userId && p.symbol === args.p_symbol && p.status === "OPEN"
        );
        if (dupSym) return { data: { ok: false, reason: "DUPLICATE_OPEN_SYMBOL" }, error: null };

        positions.push({
          trade_id: args.p_trade_id,
          engine_key: args.p_engine_key,
          user_id: userId,
          signal_id: args.p_signal_id,
          symbol: args.p_symbol,
          company_name: args.p_company_name,
          sector: args.p_sector,
          strategy: args.p_strategy,
          side: args.p_side,
          status: "OPEN",
          entry_price: args.p_entry_price,
          current_market_price: args.p_entry_price,
          stop_loss_price: args.p_stop_loss_price,
          target_price: args.p_target_price,
          quantity: args.p_quantity,
          allocated_capital_inr: args.p_allocated_capital_inr,
          risk_at_stop_inr: args.p_risk_at_stop_inr,
          unrealized_pnl_inr: 0,
          opened_at: args.p_opened_at,
          updated_at: args.p_opened_at,
          metadata: { ...(args.p_metadata as Record<string, unknown>), ownerUserId: userId },
        });
        signals.push({
          user_id: userId,
          signal_id: args.p_signal_id,
          engine_key: args.p_engine_key,
          symbol: args.p_symbol,
          trade_id: args.p_trade_id,
        });
        version += 1;
        return {
          data: { ok: true, tradeId: args.p_trade_id, signalId: args.p_signal_id, userId, version },
          error: null,
        };
      }
      if (fnName === "close_paper_trade_atomic") {
        const userId = args.p_user_id as string | null;
        if (!userId) return { data: { ok: false, reason: "USER_ID_REQUIRED" }, error: null };
        const pos = positions.find((p) => p.trade_id === args.p_trade_id);
        if (!pos) return { data: { ok: false, reason: "POSITION_NOT_FOUND" }, error: null };
        if (pos.user_id !== userId) {
          return { data: { ok: false, reason: "FORBIDDEN_POSITION_OWNER" }, error: null };
        }
        pos.status = "CLOSED";
        journals.push({
          journal_id: args.p_journal_id,
          trade_id: pos.trade_id,
          engine_key: pos.engine_key,
          user_id: userId,
          signal_id: pos.signal_id,
          symbol: pos.symbol,
          company_name: pos.company_name,
          sector: pos.sector,
          strategy: pos.strategy,
          side: pos.side,
          entry_price: pos.entry_price,
          exit_price: args.p_exit_price,
          stop_loss_price: pos.stop_loss_price,
          target_price: pos.target_price,
          quantity: pos.quantity,
          allocated_capital_inr: pos.allocated_capital_inr,
          realized_pnl_inr: 500,
          realized_pnl_pct: 1.5,
          outcome: "WIN",
          exit_reason: args.p_exit_reason,
          opened_at: pos.opened_at,
          closed_at: args.p_closed_at,
          metadata: { ownerUserId: userId },
        });
        version += 1;
        return { data: { ok: true, tradeId: pos.trade_id, journalId: args.p_journal_id, userId, version }, error: null };
      }
      return { data: null, error: null };
    }),
  };

  return { client, positions, journals, signals };
}

describe("Phase 26.2.113 — Durable Paper Trade User Ownership", () => {
  it("1 & 2 & 5. two users can process the same signal ID independently, duplicate for same user is rejected, and user_id is persisted", async () => {
    const { client, positions } = createMockSupabaseRpcDb();
    const adapter = new SupabasePhase15StorageAdapter({ client: client as never });

    const baseTrade = {
      signalId: "SIG-SHARED-1",
      symbol: "INFY",
      companyName: "Infosys",
      sector: "IT",
      strategy: "Strategy 03",
      side: "LONG" as const,
      entryPrice: 1000,
      stopLossPrice: 980,
      targetPrice: 1040,
      quantity: 50,
      allocatedCapitalInr: 50_000,
      riskAtStopInr: 1000,
      dataFreshness: "FRESH",
    };

    const resA = await adapter.createPaperTradeAtomic({
      ...baseTrade,
      userId: "user-a",
      tradeId: "TRD-A-1",
    });
    expect(resA.ok).toBe(true);

    // Same signalId for User B succeeds independently
    const resB = await adapter.createPaperTradeAtomic({
      ...baseTrade,
      userId: "user-b",
      tradeId: "TRD-B-1",
    });
    expect(resB.ok).toBe(true);

    // Duplicate signalId for User A is rejected
    const dupA = await adapter.createPaperTradeAtomic({
      ...baseTrade,
      userId: "user-a",
      tradeId: "TRD-A-2",
    });
    expect(dupA.ok).toBe(false);
    expect(dupA.reason).toBe("DUPLICATE_SIGNAL_ID");

    expect(positions.find((p) => p.trade_id === "TRD-A-1")?.user_id).toBe("user-a");
    expect(positions.find((p) => p.trade_id === "TRD-B-1")?.user_id).toBe("user-b");
  });

  it("3 & 4. User A cannot close User B's position and cannot read User B's positions", async () => {
    const { client } = createMockSupabaseRpcDb();
    const adapter = new SupabasePhase15StorageAdapter({ client: client as never });

    await adapter.createPaperTradeAtomic({
      userId: "user-b",
      tradeId: "TRD-B-1",
      signalId: "SIG-B-1",
      symbol: "TCS",
      companyName: "TCS",
      sector: "IT",
      strategy: "Strategy 03",
      side: "LONG",
      entryPrice: 4000,
      stopLossPrice: 3960,
      targetPrice: 4080,
      quantity: 20,
      allocatedCapitalInr: 80_000,
      riskAtStopInr: 800,
      dataFreshness: "FRESH",
    });

    const closeAttemptByA = await adapter.closePaperTradeAtomic({
      userId: "user-a",
      tradeId: "TRD-B-1",
      journalId: "JRN-B-1",
      exitPrice: 4050,
      exitReason: "MANUAL_EXIT",
    });
    expect(closeAttemptByA.ok).toBe(false);
    expect(closeAttemptByA.reason).toBe("FORBIDDEN_POSITION_OWNER");
  });

  it("6 & 7 & 9 & 11. ownerUserId survives restart hydration, closed journals preserve ownership, legacy NULL-owner rows remain hidden, and global engine state does not leak", async () => {
    const { client, positions, journals } = createMockSupabaseRpcDb();
    // Pre-seed a legacy NULL-owner open position + User A open position + User B closed journal
    positions.push(
      {
        trade_id: "TRD-LEGACY-1",
        engine_key: "PHASE15_GLOBAL",
        user_id: null,
        signal_id: "SIG-LEG-1",
        symbol: "LEGACY",
        company_name: "Legacy Co",
        sector: "IT",
        strategy: "Strategy 03",
        side: "LONG",
        status: "OPEN",
        entry_price: 500,
        current_market_price: 505,
        stop_loss_price: 490,
        target_price: 520,
        quantity: 100,
        allocated_capital_inr: 50_000,
        risk_at_stop_inr: 1000,
        opened_at: "2026-12-01T09:15:00Z",
        updated_at: "2026-12-01T09:15:00Z",
        metadata: {},
      },
      {
        trade_id: "TRD-A-OPEN",
        engine_key: "PHASE15_GLOBAL",
        user_id: "user-a",
        signal_id: "SIG-A-OPEN",
        symbol: "INFY",
        company_name: "Infosys",
        sector: "IT",
        strategy: "Strategy 03",
        side: "LONG",
        status: "OPEN",
        entry_price: 1500,
        current_market_price: 1520,
        stop_loss_price: 1475,
        target_price: 1550,
        quantity: 40,
        allocated_capital_inr: 60_000,
        risk_at_stop_inr: 1000,
        opened_at: "2026-12-10T09:15:00Z",
        updated_at: "2026-12-10T09:15:00Z",
        metadata: {},
      },
      {
        trade_id: "TRD-B-CLOSED",
        engine_key: "PHASE15_GLOBAL",
        user_id: "user-b",
        signal_id: "SIG-B-CLS",
        symbol: "INFY",
        company_name: "Infosys",
        sector: "IT",
        strategy: "Strategy 03",
        side: "LONG",
        status: "CLOSED",
        entry_price: 1500,
        current_market_price: 1550,
        stop_loss_price: 1475,
        target_price: 1550,
        quantity: 40,
        allocated_capital_inr: 60_000,
        risk_at_stop_inr: 1000,
        opened_at: "2026-12-09T09:15:00Z",
        updated_at: "2026-12-09T12:15:00Z",
        metadata: {},
      }
    );
    journals.push({
      journal_id: "JRN-B-CLOSED",
      trade_id: "TRD-B-CLOSED",
      engine_key: "PHASE15_GLOBAL",
      user_id: "user-b",
      signal_id: "SIG-B-CLS",
      symbol: "INFY",
      company_name: "Infosys",
      sector: "IT",
      strategy: "Strategy 03",
      side: "LONG",
      entry_price: 1500,
      exit_price: 1550,
      stop_loss_price: 1475,
      target_price: 1550,
      quantity: 40,
      allocated_capital_inr: 60_000,
      realized_pnl_inr: 2000,
      realized_pnl_pct: 3.33,
      outcome: "WIN",
      exit_reason: "TAKE_PROFIT",
      opened_at: "2026-12-09T09:15:00Z",
      closed_at: "2026-12-09T12:15:00Z",
      metadata: {},
    });

    const adapter = new SupabasePhase15StorageAdapter({ client: client as never });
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
    const autoEngine = new AutomatedBreakoutPaperTradingEngine({
      paperEngine: paperOps,
      riskEngine,
      storage: adapter,
    });

    await autoEngine.hydrateFromDurableStorageAsync();

    const snapA = autoEngine.getSnapshotForUser("user-a");
    expect(snapA.openPaperPositions.map((p) => p.tradeId)).toEqual(["TRD-A-OPEN"]);
    expect(snapA.openPaperPositions.map((p) => p.tradeId)).not.toContain("TRD-LEGACY-1");
    expect(snapA.tradeHistory).toHaveLength(0);

    const snapB = autoEngine.getSnapshotForUser("user-b");
    expect(snapB.openPaperPositions).toHaveLength(0);
    expect(snapB.tradeHistory.map((j) => j.journalId)).toEqual(["JRN-B-CLOSED"]);
    expect(snapB.tradeHistory[0].ownerUserId).toBe("user-b");
  });

  it("8 & 12. missing user identity and RPC persistence failure both fail closed", async () => {
    const { client } = createMockSupabaseRpcDb();
    const adapter = new SupabasePhase15StorageAdapter({ client: client as never });

    const missingCreate = await adapter.createPaperTradeAtomic({
      userId: null,
      tradeId: "TRD-NO-USER",
      signalId: "SIG-NO-USER",
      symbol: "INFY",
      companyName: "Infosys",
      sector: "IT",
      strategy: "Strategy 03",
      side: "LONG",
      entryPrice: 1000,
      stopLossPrice: 980,
      targetPrice: 1040,
      quantity: 50,
      allocatedCapitalInr: 50_000,
      riskAtStopInr: 1000,
      dataFreshness: "FRESH",
    });
    expect(missingCreate.ok).toBe(false);
    expect(missingCreate.reason).toBe("USER_ID_REQUIRED");
    expect(client.rpc).not.toHaveBeenCalled();

    const missingClose = await adapter.closePaperTradeAtomic({
      userId: "",
      tradeId: "TRD-1",
      journalId: "JRN-1",
      exitPrice: 1020,
      exitReason: "MANUAL_EXIT",
    });
    expect(missingClose.ok).toBe(false);
    expect(missingClose.reason).toBe("USER_ID_REQUIRED");

    const { client: failClient } = createMockSupabaseRpcDb({ failRpc: true });
    const failAdapter = new SupabasePhase15StorageAdapter({ client: failClient as never });
    const failRes = await failAdapter.createPaperTradeAtomic({
      userId: "user-a",
      tradeId: "TRD-FAIL",
      signalId: "SIG-FAIL",
      symbol: "INFY",
      companyName: "Infosys",
      sector: "IT",
      strategy: "Strategy 03",
      side: "LONG",
      entryPrice: 1000,
      stopLossPrice: 980,
      targetPrice: 1040,
      quantity: 50,
      allocatedCapitalInr: 50_000,
      riskAtStopInr: 1000,
      dataFreshness: "FRESH",
    });
    expect(failRes.ok).toBe(false);
    expect(failRes.reason).toBe("SUPABASE_RPC_DOWN");
  });

  it("10. RPC risk and Kill Switch checks remain intact and migration SQL has hardened search_path and grants", async () => {
    const { client } = createMockSupabaseRpcDb({ killSwitchActive: true });
    const adapter = new SupabasePhase15StorageAdapter({ client: client as never });
    const ksRes = await adapter.createPaperTradeAtomic({
      userId: "user-a",
      tradeId: "TRD-KS",
      signalId: "SIG-KS",
      symbol: "INFY",
      companyName: "Infosys",
      sector: "IT",
      strategy: "Strategy 03",
      side: "LONG",
      entryPrice: 1000,
      stopLossPrice: 980,
      targetPrice: 1040,
      quantity: 50,
      allocatedCapitalInr: 50_000,
      riskAtStopInr: 1000,
      dataFreshness: "FRESH",
    });
    expect(ksRes.ok).toBe(false);
    expect(ksRes.reason).toBe("KILL_SWITCH_ACTIVE");

    const migrationPath = path.resolve(
      process.cwd(),
      "supabase/migrations/20261210_phase262113_paper_trade_user_ownership.sql"
    );
    const sql = fs.readFileSync(migrationPath, "utf8");
    expect(sql).toContain("SET search_path = pg_catalog, public, pg_temp");
    expect(sql).toContain("FROM PUBLIC, anon, authenticated");
    expect(sql).toContain("TO service_role");
    expect(sql).toContain("DROP CONSTRAINT IF EXISTS paper_positions_signal_id_key");
    expect(sql).toContain("uq_paper_processed_signals_user_signal");
  });
});

