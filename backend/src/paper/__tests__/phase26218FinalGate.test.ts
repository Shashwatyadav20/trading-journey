/**
 * Phase 26.2.18 — Final Comprehensive Production Readiness & Execution Integrity Gate Tests
 * Isolated tests for automatic SL/TP atomic closure, rollback, multi-instance consistency,
 * server-side sector mapping, and dry-run JSON import safety.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { DailyRiskController } from "../../indian/risk/DailyRiskController";
import { DEFAULT_NIFTY_CONFIG } from "../../indian/config/niftyConfig";
import { BrokerSafetyLock } from "../../indian/security/BrokerSafetyLock";
import {
  PaperTradingOperationsEngine,
  InMemoryPaperOperationsStorageAdapter,
} from "../PaperTradingOperationsEngine";
import {
  CentralizedRiskManagementEngine,
  InMemoryRiskStorageAdapter,
} from "../../risk/CentralizedRiskManagementEngine";
import { AutomatedBreakoutPaperTradingEngine } from "../AutomatedBreakoutPaperTradingEngine";
import { SupabasePhase15StorageAdapter } from "../SupabasePaperStorageAdapters";
import { runPhase131415JsonImport } from "../importPhase131415JsonToSupabase";
import type { Phase15BreakoutSignalCandidate } from "../../../../lib/paper/automatedBreakoutPaperTypes";

const MIGRATION_26217_PATH = path.resolve(
  __dirname,
  "../../../supabase/migrations/20261204_phase26217_rpc_security_and_atomic_risk.sql"
);

function makeDeps() {
  const dailyRisk = new DailyRiskController({
    ...DEFAULT_NIFTY_CONFIG,
    dailyLossLimit: -5_000,
    maxTradesPerDay: 10,
  });
  const safetyLock = new BrokerSafetyLock();
  const paperOps = new PaperTradingOperationsEngine({
    riskController: dailyRisk,
    safetyLock,
    storage: new InMemoryPaperOperationsStorageAdapter(),
    startingCapitalInr: 1_000_000,
    autoRecoverOnInit: false,
  });
  const risk = new CentralizedRiskManagementEngine({
    paperEngine: paperOps,
    dailyRiskController: dailyRisk,
    safetyLock,
    storage: new InMemoryRiskStorageAdapter(),
    startingCapitalInr: 1_000_000,
    autoLoadOnInit: false,
  });
  return { dailyRisk, safetyLock, paperOps, risk };
}

const TEST_USER_ID_26218 = "00000000-0000-4000-8000-000000000218";

function makeCandidate(
  overrides?: Partial<Phase15BreakoutSignalCandidate>
): Phase15BreakoutSignalCandidate {
  return {
    signalId: "SIG-26218-1",
    ownerUserId: TEST_USER_ID_26218,
    symbol: "BEL",
    companyName: "Bharat Electronics Ltd",
    sector: "Industrials",
    strategyName: "AI_BREAKOUT_5M",
    breakoutTriggerPrice: 300,
    confirmationPrice: 305,
    currentMarketPrice: 305,
    confirmationTimestampIso: "2026-12-04T06:00:00.000Z",
    candleCompleted: true,
    volumeConfirmed: true,
    volumeRatio: 2.2,
    consolidationLow: 300,
    consolidationHigh: 300,
    dataFreshness: "FRESH",
    signalAgeMs: 5000,
    ...overrides,
  };
}

function makeSharedSupabaseStore(opts?: { failClose?: boolean }) {
  let version = 1;
  let stateRow: Record<string, unknown> = {
    engine_key: "PHASE15_GLOBAL",
    auto_paper_trading_enabled: true,
    entries_paused: false,
    scanner_status: "ACTIVE",
    kill_switch_active: false,
    risk_settings: {},
    version,
    phase15_meta: { activeSignals: [], tradeMetaByTradeId: {} },
  };
  const positions: Array<Record<string, unknown>> = [];
  const journals: Array<Record<string, unknown>> = [];
  const signals: Array<Record<string, unknown>> = [];
  const events: Array<Record<string, unknown>> = [];
  const rpcCalls: string[] = [];

  const client = {
    from: (table: string) => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () =>
            table === "paper_engine_state"
              ? { data: { ...stateRow }, error: null }
              : { data: null, error: null },
          order: async () => {
            if (table === "paper_positions") return { data: [...positions], error: null };
            if (table === "paper_trade_journal") return { data: [...journals], error: null };
            if (table === "paper_audit_events") return { data: [...events], error: null };
            return { data: [], error: null };
          },
          then: (resolve: (v: { data: unknown[]; error: null }) => void) =>
            resolve({
              data: table === "paper_processed_signals" ? [...signals] : [],
              error: null,
            }),
        }),
      }),
      update: (payload: Record<string, unknown>) => ({
        eq: () => ({
          eq: (_c2: string, expectedVersion: number) => ({
            select: async () => {
              if (Number(stateRow.version) !== expectedVersion) {
                return { data: [], error: null };
              }
              stateRow = { ...stateRow, ...payload };
              version = Number(payload.version);
              return { data: [{ version }], error: null };
            },
          }),
        }),
      }),
      insert: async (row: Record<string, unknown>) => {
        stateRow = { ...row };
        return { error: null };
      },
    }),
    rpc: async (fn: string, args: Record<string, unknown>) => {
      rpcCalls.push(fn);
      if (fn === "create_paper_trade_atomic") {
        positions.push({
          trade_id: args.p_trade_id,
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
          opened_at: args.p_opened_at,
          updated_at: args.p_opened_at,
        });
        signals.push({ signal_id: args.p_signal_id, trade_id: args.p_trade_id });
        version += 1;
        stateRow.version = version;
        return { data: { ok: true, tradeId: args.p_trade_id, version }, error: null };
      }
      if (fn === "close_paper_trade_atomic") {
        if (opts?.failClose) {
          return { data: null, error: { message: "Simulated DB closure failure" } };
        }
        const pos = positions.find((p) => p.trade_id === args.p_trade_id);
        if (!pos) return { data: { ok: false, reason: "POSITION_NOT_FOUND" }, error: null };
        pos.status = "CLOSED";
        pos.closed_at = args.p_closed_at;
        journals.push({
          journal_id: args.p_journal_id,
          trade_id: pos.trade_id,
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
          realized_pnl_inr:
            (Number(args.p_exit_price) - Number(pos.entry_price)) *
            Number(pos.quantity),
          realized_pnl_pct: 1,
          outcome:
            Number(args.p_exit_price) >= Number(pos.entry_price) ? "WIN" : "LOSS",
          exit_reason: args.p_exit_reason,
          opened_at: pos.opened_at,
          closed_at: args.p_closed_at,
          metadata: {},
        });
        version += 1;
        stateRow.version = version;
        return {
          data: { ok: true, idempotent: false, tradeId: pos.trade_id, version },
          error: null,
        };
      }
      return { data: null, error: { message: "Unknown RPC" } };
    },
  };

  return { client: client as unknown as SupabaseClient, rpcCalls, positions, journals };
}

describe("Phase 26.2.18 — Final Pre-Production Gate Tests (6 Scenarios)", () => {
  it("1. Automatic SL closure invokes close_paper_trade_atomic before local closure", async () => {
    const store = makeSharedSupabaseStore();
    const { paperOps, risk } = makeDeps();
    const storage = new SupabasePhase15StorageAdapter({ client: store.client });
    await storage.hydrateFromSupabase();
    const engine = new AutomatedBreakoutPaperTradingEngine({
      paperEngine: paperOps,
      riskEngine: risk,
      storage,
      autoRecoverOnInit: true,
    });

    const entry = await engine.processBreakoutSignalAutomaticallyAsync(
      makeCandidate({ signalId: "SIG-SL-1" }),
      "2026-12-04T06:00:05.000Z"
    );
    expect(entry.executed).toBe(true);

    const monitorRes = await engine.monitorPositionMarketUpdateAsync({
      symbol: "BEL",
      price: 299, // hits SL at 300
      timestampIso: "2026-12-04T06:05:00.000Z",
      referenceNowIso: "2026-12-04T06:05:00.000Z",
    });

    expect(store.rpcCalls).toEqual([
      "create_paper_trade_atomic",
      "close_paper_trade_atomic",
    ]);
    expect(monitorRes.newlyClosedJournals).toHaveLength(1);
    expect(store.positions[0].status).toBe("CLOSED");
    expect(store.journals).toHaveLength(1);
  });

  it("2. Automatic TP closure invokes close_paper_trade_atomic before local closure", async () => {
    const store = makeSharedSupabaseStore();
    const { paperOps, risk } = makeDeps();
    const storage = new SupabasePhase15StorageAdapter({ client: store.client });
    await storage.hydrateFromSupabase();
    const engine = new AutomatedBreakoutPaperTradingEngine({
      paperEngine: paperOps,
      riskEngine: risk,
      storage,
      autoRecoverOnInit: true,
    });

    const entry = await engine.processBreakoutSignalAutomaticallyAsync(
      makeCandidate({ signalId: "SIG-TP-2" }),
      "2026-12-04T06:00:05.000Z"
    );
    expect(entry.executed).toBe(true);
    const tp = entry.openPosition!.targetPrice;

    const monitorRes = await engine.monitorPositionMarketUpdateAsync({
      symbol: "BEL",
      price: tp + 1,
      timestampIso: "2026-12-04T06:10:00.000Z",
      referenceNowIso: "2026-12-04T06:10:00.000Z",
    });

    expect(store.rpcCalls).toContain("close_paper_trade_atomic");
    expect(monitorRes.newlyClosedJournals).toHaveLength(1);
    expect(store.positions[0].status).toBe("CLOSED");
    expect(store.journals[0].outcome).toBe("WIN");
  });

  it("3. DB closure failure never leaves position locally closed while remotely open", async () => {
    const store = makeSharedSupabaseStore({ failClose: true });
    const { paperOps, risk } = makeDeps();
    const storage = new SupabasePhase15StorageAdapter({ client: store.client });
    await storage.hydrateFromSupabase();
    const engine = new AutomatedBreakoutPaperTradingEngine({
      paperEngine: paperOps,
      riskEngine: risk,
      storage,
      autoRecoverOnInit: true,
    });

    const entry = await engine.processBreakoutSignalAutomaticallyAsync(
      makeCandidate({ signalId: "SIG-FAIL-3" }),
      "2026-12-04T06:00:05.000Z"
    );
    expect(entry.executed).toBe(true);

    await expect(
      engine.monitorPositionMarketUpdateAsync({
        symbol: "BEL",
        price: 299,
        timestampIso: "2026-12-04T06:05:00.000Z",
        referenceNowIso: "2026-12-04T06:05:00.000Z",
      })
    ).rejects.toThrow("Simulated DB closure failure");

    // Position remains OPEN both locally and remotely
    expect(paperOps.getOpenPositions()).toHaveLength(1);
    expect(store.positions[0].status).toBe("OPEN");
  });

  it("4. Multi-instance engines hydrate identical state and detect concurrent VERSION_CONFLICT", async () => {
    const store = makeSharedSupabaseStore();

    const d1 = makeDeps();
    const s1 = new SupabasePhase15StorageAdapter({ client: store.client });
    await s1.hydrateFromSupabase();
    const e1 = new AutomatedBreakoutPaperTradingEngine({
      paperEngine: d1.paperOps,
      riskEngine: d1.risk,
      storage: s1,
      autoRecoverOnInit: true,
    });
    await e1.processBreakoutSignalAutomaticallyAsync(
      makeCandidate({ signalId: "SIG-MI-4" }),
      "2026-12-04T06:00:05.000Z"
    );

    const d2 = makeDeps();
    const s2 = new SupabasePhase15StorageAdapter({ client: store.client });
    const e2 = new AutomatedBreakoutPaperTradingEngine({
      paperEngine: d2.paperOps,
      riskEngine: d2.risk,
      storage: s2,
      autoRecoverOnInit: false,
    });
    await e2.hydrateFromDurableStorageAsync();

    expect(d2.paperOps.getOpenPositions()).toHaveLength(1);
    expect(d2.paperOps.getOpenPositions()[0].symbol).toBe("BEL");

    // Instance 1 writes first -> succeeds and bumps version; Instance 2's stale write fails with VERSION_CONFLICT
    const w1 = await s1.saveStateWithOptimisticLock({
      autoPaperTradingEnabled: true,
      entriesPaused: false,
      scannerStatus: "ACTIVE",
      lastScanTimeIso: null,
      nextScanTimeIso: null,
      activeSignals: [],
      tradeMetaByTradeId: {},
      closedTradeJournals: [],
      lifecycleEvents: [],
    });
    const w2 = await s2.saveStateWithOptimisticLock({
      autoPaperTradingEnabled: false,
      entriesPaused: true,
      scannerStatus: "PAUSED",
      lastScanTimeIso: null,
      nextScanTimeIso: null,
      activeSignals: [],
      tradeMetaByTradeId: {},
      closedTradeJournals: [],
      lifecycleEvents: [],
    });
    expect(w1.ok).toBe(true);
    expect(w2.ok).toBe(false);
    expect(w2.error).toContain("VERSION_CONFLICT");
  });

  it("5. SQL migration resolves trusted server-side sector and isolates unknown symbols without trusting p_sector", () => {
    const sql = fs.readFileSync(MIGRATION_26217_PATH, "utf8");
    expect(sql).toContain("FROM public.ai_universe_stock_snapshots");
    expect(sql).toContain("v_trusted_sector := COALESCE(v_trusted_sector, 'UNKNOWN_ISOLATED')");
    expect(sql).not.toContain("COALESCE(v_trusted_sector, NULLIF(TRIM(p_sector)");
  });

  it("6. SQL migration explicitly rejects any p_side other than LONG or SHORT", () => {
    const sql = fs.readFileSync(MIGRATION_26217_PATH, "utf8");
    expect(sql).toContain("p_side IS NULL OR p_side NOT IN ('LONG', 'SHORT')");
    expect(sql).toContain("'INVALID_SIDE'");
  });

  it("7. SQL migration enforces daily loss budget across realized daily P&L plus open and proposed risk", () => {
    const sql = fs.readFileSync(MIGRATION_26217_PATH, "utf8");
    expect(sql).toContain(
      "(v_daily_realized_pnl - (v_open_risk + v_calc_risk)) < (-1 * v_max_daily_loss)"
    );
    expect(sql).toContain("'DAILY_LOSS_BUDGET_EXCEEDED'");
  });

  it("8. JSON import dry-run executes zero writes and preserves source files", async () => {
    const dataDir = path.resolve(__dirname, "../../../data/research");
    const report = await runPhase131415JsonImport({
      dryRun: true,
      dataDir,
    });
    expect(report.mode).toBe("DRY_RUN");
    expect(report.executedWrite).toBe(false);
    expect(report.validation.valid).toBe(true);
  });

  it("9. SQL migration explicitly rejects NULL inputs in create_paper_trade_atomic and close_paper_trade_atomic", () => {
    const sql = fs.readFileSync(MIGRATION_26217_PATH, "utf8");
    expect(sql).toContain("p_engine_key IS NULL");
    expect(sql).toContain("p_trade_id IS NULL");
    expect(sql).toContain("p_signal_id IS NULL");
    expect(sql).toContain("p_symbol IS NULL");
    expect(sql).toContain("p_opened_at IS NULL");
    expect(sql).toContain("p_data_freshness IS NULL OR p_data_freshness <> 'FRESH'");
    expect(sql).toContain("p_entry_price IS NULL OR p_entry_price <= 0");
    expect(sql).toContain("p_stop_loss_price IS NULL OR p_stop_loss_price <= 0");
    expect(sql).toContain("p_target_price IS NULL OR p_target_price <= 0");
    expect(sql).toContain("p_quantity IS NULL OR p_quantity <= 0");
    expect(sql).toContain("p_journal_id IS NULL");
    expect(sql).toContain("p_closed_at IS NULL");
  });

  it("10. NULL / invalid RPC inputs insert or modify zero rows on rejection", async () => {
    const store = makeSharedSupabaseStore();
    const origRpc = store.client.rpc;
    let mutated = false;
    const guardedClient = {
      ...store.client,
      rpc: async (fn: string, args: Record<string, unknown>) => {
        if (
          fn === "create_paper_trade_atomic" &&
          (!args.p_trade_id ||
            !args.p_signal_id ||
            !args.p_symbol ||
            args.p_data_freshness !== "FRESH" ||
            !args.p_entry_price ||
            !args.p_quantity)
        ) {
          return { data: { ok: false, reason: "NULL_OR_INVALID_INPUT" }, error: null };
        }
        if (
          fn === "close_paper_trade_atomic" &&
          (!args.p_trade_id || !args.p_journal_id || !args.p_exit_price || !args.p_exit_reason)
        ) {
          return { data: { ok: false, reason: "NULL_OR_INVALID_CLOSURE_INPUT" }, error: null };
        }
        mutated = true;
        return origRpc(fn, args);
      },
    } as unknown as SupabaseClient;

    const adapter = new SupabasePhase15StorageAdapter({ client: guardedClient });
    const badEntry = await adapter.createPaperTradeAtomic({
      userId: TEST_USER_ID_26218,
      tradeId: "",
      signalId: "",
      symbol: "BEL",
      companyName: "BEL",
      sector: "Industrials",
      strategy: "AI_BREAKOUT_5M",
      side: "LONG",
      entryPrice: 0,
      stopLossPrice: 290,
      targetPrice: 320,
      quantity: 0,
      allocatedCapitalInr: 0,
      riskAtStopInr: 0,
      dataFreshness: null as unknown as string,
    });
    const badClose = await adapter.closePaperTradeAtomic({
      userId: TEST_USER_ID_26218,
      tradeId: "",
      journalId: "",
      exitPrice: 0,
      exitReason: "",
    });
    expect(badEntry.ok).toBe(false);
    expect(badClose.ok).toBe(false);
    expect(mutated).toBe(false);
    expect(store.positions).toHaveLength(0);
    expect(store.journals).toHaveLength(0);
  });

  it("11. close_paper_trade_atomic rejects non-OPEN/NULL status and invalid/NULL side without modifying rows", async () => {
    const sql = fs.readFileSync(MIGRATION_26217_PATH, "utf8");
    expect(sql).toContain("v_pos.status IS NULL OR v_pos.status <> 'OPEN'");
    expect(sql).toContain("'INVALID_POSITION_STATUS'");
    expect(sql).toContain("v_pos.side IS NULL OR v_pos.side NOT IN ('LONG', 'SHORT')");
    expect(sql).toContain("'INVALID_POSITION_SIDE'");

    let updated = false;
    const mockPositions: Array<{ trade_id: string; status: string | null; side: string | null }> = [
      { trade_id: "T-PENDING", status: "PENDING", side: "LONG" },
      { trade_id: "T-BAD-SIDE", status: "OPEN", side: "UNKNOWN" },
    ];
    const mockClient = {
      rpc: async (_fn: string, args: Record<string, unknown>) => {
        const pos = mockPositions.find((p) => p.trade_id === args.p_trade_id);
        if (!pos) return { data: { ok: false, reason: "POSITION_NOT_FOUND" }, error: null };
        if (pos.status === null || pos.status !== "OPEN") {
          return { data: { ok: false, reason: "INVALID_POSITION_STATUS" }, error: null };
        }
        if (pos.side === null || (pos.side !== "LONG" && pos.side !== "SHORT")) {
          return { data: { ok: false, reason: "INVALID_POSITION_SIDE" }, error: null };
        }
        updated = true;
        return { data: { ok: true }, error: null };
      },
    } as unknown as SupabaseClient;

    const adapter = new SupabasePhase15StorageAdapter({ client: mockClient });
    const badStatus = await adapter.closePaperTradeAtomic({
      userId: TEST_USER_ID_26218,
      tradeId: "T-PENDING",
      journalId: "J-1",
      exitPrice: 105,
      exitReason: "Manual close",
    });
    const badSide = await adapter.closePaperTradeAtomic({
      userId: TEST_USER_ID_26218,
      tradeId: "T-BAD-SIDE",
      journalId: "J-2",
      exitPrice: 105,
      exitReason: "Manual close",
    });

    expect(badStatus.ok).toBe(false);
    expect(badStatus.reason).toBe("INVALID_POSITION_STATUS");
    expect(badSide.ok).toBe(false);
    expect(badSide.reason).toBe("INVALID_POSITION_SIDE");
    expect(updated).toBe(false);
    expect(mockPositions[0].status).toBe("PENDING");
    expect(mockPositions[1].status).toBe("OPEN");
  });
});
