/**
 * Phase 26.2.15 — Durable Supabase Persistence + API Authentication (24 Isolated Tests)
 * Uses InMemory adapters and isolated mock Supabase clients only.
 * Never touches production storage, production settings, or production trades.
 */
import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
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
import {
  AutomatedBreakoutPaperTradingEngine,
  InMemoryPhase15StorageAdapter,
  type Phase15StorageAdapter,
} from "../AutomatedBreakoutPaperTradingEngine";
import { SupabasePhase15StorageAdapter } from "../SupabasePaperStorageAdapters";
import { FiveMinuteObservationScheduler } from "../../ai/breakout/FiveMinuteObservationScheduler";
import type { Phase15BreakoutSignalCandidate } from "../../../lib/paper/automatedBreakoutPaperTypes";
import {
  handleAutoBreakoutGet,
  handleAutoBreakoutPost,
} from "../../../../app/api/paper/auto-breakout/route";
import { setSupabaseConfiguredOverride } from "../../db/supabaseClient";

function makeBaseDeps() {
  const dailyRisk = new DailyRiskController({
    ...DEFAULT_NIFTY_CONFIG,
    dailyLossLimit: -25_000,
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

function makeMockSupabaseClient(config: {
  stateRow?: Record<string, unknown> | null;
  readError?: string | null;
  writeError?: string | null;
  journals?: Record<string, unknown>[];
  events?: Record<string, unknown>[];
  maxSimultaneousPositions?: number;
}) {
  const openSymbols = new Set<string>();
  const processedSignals = new Set<string>();
  let version = Number(config.stateRow?.version ?? 1);
  let stateRow = config.stateRow ? { ...config.stateRow } : null;

  const client = {
    from: (table: string) => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => {
            if (config.readError) {
              return { data: null, error: { message: config.readError } };
            }
            if (table === "paper_engine_state") {
              return { data: stateRow, error: null };
            }
            return { data: null, error: null };
          },
          order: async () => {
            if (config.readError) {
              return { data: null, error: { message: config.readError } };
            }
            if (table === "paper_trade_journal") {
              return { data: config.journals ?? [], error: null };
            }
            if (table === "paper_audit_events") {
              return { data: config.events ?? [], error: null };
            }
            return { data: [], error: null };
          },
        }),
      }),
      upsert: async (row: Record<string, unknown>) => {
        if (config.writeError) {
          return { error: { message: config.writeError } };
        }
        stateRow = { ...(stateRow ?? {}), ...row };
        return { error: null };
      },
    }),
    rpc: async (_fn: string, args: Record<string, unknown>) => {
      if (config.writeError) {
        return { data: null, error: { message: config.writeError } };
      }
      if (!stateRow || stateRow.auto_paper_trading_enabled !== true) {
        return { data: { ok: false, reason: "AUTO_PAPER_TRADING_DISABLED" }, error: null };
      }
      const sigId = String(args.p_signal_id);
      const sym = String(args.p_symbol);
      if (processedSignals.has(sigId)) {
        return { data: { ok: false, reason: "DUPLICATE_SIGNAL_ID" }, error: null };
      }
      if (openSymbols.has(sym)) {
        return { data: { ok: false, reason: "DUPLICATE_OPEN_SYMBOL" }, error: null };
      }
      const maxPos = config.maxSimultaneousPositions ?? 3;
      if (openSymbols.size >= maxPos) {
        return {
          data: { ok: false, reason: "MAX_SIMULTANEOUS_POSITIONS_EXCEEDED" },
          error: null,
        };
      }
      processedSignals.add(sigId);
      openSymbols.add(sym);
      version += 1;
      return {
        data: { ok: true, tradeId: args.p_trade_id, version },
        error: null,
      };
    },
  };

  return client as unknown as SupabaseClient;
}

function makeCandidate(
  overrides?: Partial<Phase15BreakoutSignalCandidate>
): Phase15BreakoutSignalCandidate {
  return {
    signalId: "SIG-26215-1",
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
    consolidationLow: 290,
    consolidationHigh: 300,
    dataFreshness: "FRESH",
    signalAgeMs: 5000,
    ...overrides,
  };
}

describe("Phase 26.2.15 — Durable Supabase Persistence + API Auth (24 Tests)", () => {
  it("1. Valid Auto Paper ON state recovery from Supabase adapter", async () => {
    const { paperOps, risk } = makeBaseDeps();
    const client = makeMockSupabaseClient({
      stateRow: {
        engine_key: "PHASE15_GLOBAL",
        auto_paper_trading_enabled: true,
        entries_paused: false,
        scanner_status: "ACTIVE",
        version: 2,
        phase15_meta: { activeSignals: [], tradeMetaByTradeId: {} },
      },
    });
    const storage = new SupabasePhase15StorageAdapter({ client });
    await storage.hydrateFromSupabase();

    const engine = new AutomatedBreakoutPaperTradingEngine({
      paperEngine: paperOps,
      riskEngine: risk,
      storage,
      autoRecoverOnInit: true,
    });
    expect(engine.getSnapshot().autoPaperTradingEnabled).toBe(true);
    expect(engine.getSnapshot().persistenceStatus).toBe("VALID_PERSISTED");
  });

  it("2. Valid OFF state recovery from Supabase adapter", async () => {
    const { paperOps, risk } = makeBaseDeps();
    const client = makeMockSupabaseClient({
      stateRow: {
        engine_key: "PHASE15_GLOBAL",
        auto_paper_trading_enabled: false,
        entries_paused: false,
        scanner_status: "STOPPED",
        version: 1,
        phase15_meta: {},
      },
    });
    const storage = new SupabasePhase15StorageAdapter({ client });
    await storage.hydrateFromSupabase();

    const engine = new AutomatedBreakoutPaperTradingEngine({
      paperEngine: paperOps,
      riskEngine: risk,
      storage,
      autoRecoverOnInit: true,
    });
    expect(engine.getSnapshot().autoPaperTradingEnabled).toBe(false);
    expect(engine.getSnapshot().persistenceStatus).toBe("VALID_PERSISTED");
  });

  it("3. Missing state fails closed", async () => {
    const { paperOps, risk } = makeBaseDeps();
    const client = makeMockSupabaseClient({ stateRow: null });
    const storage = new SupabasePhase15StorageAdapter({ client });
    await storage.hydrateFromSupabase();

    const engine = new AutomatedBreakoutPaperTradingEngine({
      paperEngine: paperOps,
      riskEngine: risk,
      storage,
      autoRecoverOnInit: true,
    });
    expect(engine.getSnapshot().autoPaperTradingEnabled).toBe(false);
    expect(engine.getSnapshot().persistenceStatus).toBe("MISSING_STATE");
    expect(engine.getSnapshot().persistenceHealthy).toBe(false);
  });

  it("4. Invalid state fails closed", async () => {
    const { paperOps, risk } = makeBaseDeps();
    const client = makeMockSupabaseClient({
      stateRow: {
        engine_key: "PHASE15_GLOBAL",
        auto_paper_trading_enabled: "invalid_string",
      },
    });
    const storage = new SupabasePhase15StorageAdapter({ client });
    await storage.hydrateFromSupabase();

    const engine = new AutomatedBreakoutPaperTradingEngine({
      paperEngine: paperOps,
      riskEngine: risk,
      storage,
      autoRecoverOnInit: true,
    });
    expect(engine.getSnapshot().autoPaperTradingEnabled).toBe(false);
    expect(engine.getSnapshot().persistenceStatus).toBe("INVALID_CONFIG");
  });

  it("5. Supabase read failure blocks automatic entries", async () => {
    const { paperOps, risk } = makeBaseDeps();
    const client = makeMockSupabaseClient({ readError: "DB connection refused" });
    const storage = new SupabasePhase15StorageAdapter({ client });
    await storage.hydrateFromSupabase();

    const engine = new AutomatedBreakoutPaperTradingEngine({
      paperEngine: paperOps,
      riskEngine: risk,
      storage,
      autoRecoverOnInit: true,
    });
    const res = engine.processBreakoutSignalAutomatically(
      makeCandidate(),
      "2026-12-04T06:00:05.000Z"
    );
    expect(res.executed).toBe(false);
    expect(res.rejectionReason).toContain("PERSISTENCE_FAIL_CLOSED");
    expect(paperOps.getOpenPositions()).toHaveLength(0);
  });

  it("6. Supabase write failure blocks new entries", async () => {
    const { paperOps, risk } = makeBaseDeps();
    const failingWriteStorage: Phase15StorageAdapter = {
      loadState: () => ({
        autoPaperTradingEnabled: true,
        entriesPaused: false,
        scannerStatus: "ACTIVE",
        lastScanTimeIso: null,
        nextScanTimeIso: null,
        activeSignals: [],
        tradeMetaByTradeId: {},
        closedTradeJournals: [],
        lifecycleEvents: [],
      }),
      saveState: () => {
        throw new Error("Simulated Supabase write timeout");
      },
    };
    const engine = new AutomatedBreakoutPaperTradingEngine({
      paperEngine: paperOps,
      riskEngine: risk,
      storage: failingWriteStorage,
      autoRecoverOnInit: true,
    });
    engine.stopAutoPaperTrading();
    expect(engine.getSnapshot().persistenceStatus).toBe("WRITE_FAILED");

    const res = engine.processBreakoutSignalAutomatically(
      makeCandidate(),
      "2026-12-04T06:00:05.000Z"
    );
    expect(res.executed).toBe(false);
    expect(res.rejectionReason).toContain("PERSISTENCE_FAIL_CLOSED");
  });

  it("7. Atomic trade creation RPC succeeds when valid", async () => {
    const client = makeMockSupabaseClient({
      stateRow: { engine_key: "PHASE15_GLOBAL", auto_paper_trading_enabled: true, version: 1 },
    });
    const storage = new SupabasePhase15StorageAdapter({ client });
    const res = await storage.createPaperTradeAtomic({
      userId: "00000000-0000-4000-8000-000000000114",
      tradeId: "P15-T1",
      signalId: "SIG-ATOM-1",
      symbol: "BEL",
      companyName: "BEL",
      sector: "Industrials",
      strategy: "AI_BREAKOUT_5M",
      side: "LONG",
      entryPrice: 305,
      stopLossPrice: 290,
      targetPrice: 335,
      quantity: 100,
      allocatedCapitalInr: 30500,
      riskAtStopInr: 1500,
      dataFreshness: "FRESH",
    });
    expect(res.ok).toBe(true);
    expect(res.version).toBe(2);
  });

  it("8. Duplicate signal rejection", () => {
    const { paperOps, risk } = makeBaseDeps();
    const engine = new AutomatedBreakoutPaperTradingEngine({
      paperEngine: paperOps,
      riskEngine: risk,
      storage: new InMemoryPhase15StorageAdapter(),
      autoPaperTradingEnabled: true,
      autoRecoverOnInit: false,
    });
    const cand = makeCandidate({ signalId: "SIG-DUP-8" });
    const r1 = engine.processBreakoutSignalAutomatically(cand, "2026-12-04T06:00:05.000Z");
    const r2 = engine.processBreakoutSignalAutomatically(cand, "2026-12-04T06:00:10.000Z");
    expect(r1.executed).toBe(true);
    expect(r2.executed).toBe(false);
    expect(r2.rejectionReason).toContain("DUPLICATE_SIGNAL_REJECTED");
  });

  it("9. Concurrent entry requests do not create duplicate positions", async () => {
    const client = makeMockSupabaseClient({
      stateRow: { engine_key: "PHASE15_GLOBAL", auto_paper_trading_enabled: true, version: 1 },
    });
    const storage = new SupabasePhase15StorageAdapter({ client });
    const [a, b] = await Promise.all([
      storage.createPaperTradeAtomic({
        userId: "00000000-0000-4000-8000-000000000114",
        tradeId: "P15-C1",
        signalId: "SIG-C1",
        symbol: "INFY",
        companyName: "Infosys",
        sector: "IT",
        strategy: "AI_BREAKOUT_5M",
        side: "LONG",
        entryPrice: 1500,
        stopLossPrice: 1450,
        targetPrice: 1600,
        quantity: 50,
        allocatedCapitalInr: 75000,
        riskAtStopInr: 2500,
        dataFreshness: "FRESH",
      }),
      storage.createPaperTradeAtomic({
        userId: "00000000-0000-4000-8000-000000000114",
        tradeId: "P15-C2",
        signalId: "SIG-C2",
        symbol: "INFY",
        companyName: "Infosys",
        sector: "IT",
        strategy: "AI_BREAKOUT_5M",
        side: "LONG",
        entryPrice: 1500,
        stopLossPrice: 1450,
        targetPrice: 1600,
        quantity: 50,
        allocatedCapitalInr: 75000,
        riskAtStopInr: 2500,
        dataFreshness: "FRESH",
      }),
    ]);
    expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
    expect(b.reason ?? a.reason).toBe("DUPLICATE_OPEN_SYMBOL");
  });

  it("10. Maximum simultaneous positions (3) enforced", () => {
    const { paperOps, risk } = makeBaseDeps();
    risk.updateRiskSettings({
      maxTotalOpenPositionRiskInr: 15_000,
      maxTotalOpenPositionRiskPct: 3,
    });
    const engine = new AutomatedBreakoutPaperTradingEngine({
      paperEngine: paperOps,
      riskEngine: risk,
      storage: new InMemoryPhase15StorageAdapter(),
      autoPaperTradingEnabled: true,
      autoRecoverOnInit: false,
    });
    const targets: Array<[string, string]> = [
      ["BEL", "Industrials"],
      ["TCS", "IT"],
      ["HDFCBANK", "Banking"],
    ];
    for (const [i, [sym, sector]] of targets.entries()) {
      const r = engine.processBreakoutSignalAutomatically(
        makeCandidate({ signalId: `SIG-M-${i}`, symbol: sym, sector }),
        "2026-12-04T06:00:05.000Z"
      );
      expect(r.executed).toBe(true);
    }
    const r4 = engine.processBreakoutSignalAutomatically(
      makeCandidate({ signalId: "SIG-M-4", symbol: "WIPRO", sector: "Energy" }),
      "2026-12-04T06:00:05.000Z"
    );
    expect(r4.executed).toBe(false);
    expect(paperOps.getOpenPositions()).toHaveLength(3);
  });

  it("11. Risk-at-stop validation rejects excessive per-trade risk", () => {
    const { paperOps, risk } = makeBaseDeps();
    risk.updateRiskSettings({ maxRiskPerTradeInr: 100 });
    const engine = new AutomatedBreakoutPaperTradingEngine({
      paperEngine: paperOps,
      riskEngine: risk,
      storage: new InMemoryPhase15StorageAdapter(),
      autoPaperTradingEnabled: true,
      autoRecoverOnInit: false,
    });
    const res = engine.processBreakoutSignalAutomatically(
      makeCandidate({
        signalId: "SIG-RISK-11",
        confirmationPrice: 1000,
        consolidationLow: 500,
        consolidationHigh: 990,
      }),
      "2026-12-04T06:00:05.000Z"
    );
    expect(res.executed).toBe(false);
  });

  it("12. Kill Switch rejection", () => {
    const { paperOps, risk } = makeBaseDeps();
    const engine = new AutomatedBreakoutPaperTradingEngine({
      paperEngine: paperOps,
      riskEngine: risk,
      storage: new InMemoryPhase15StorageAdapter(),
      autoPaperTradingEnabled: true,
      autoRecoverOnInit: false,
    });
    engine.triggerEmergencyKillSwitch({
      reason: "Test Kill Switch",
      liquidateOpenPositions: false,
    });
    const res = engine.processBreakoutSignalAutomatically(
      makeCandidate({ signalId: "SIG-KS-12" }),
      "2026-12-04T06:00:05.000Z"
    );
    expect(res.executed).toBe(false);
    expect(paperOps.getOpenPositions()).toHaveLength(0);
  });

  it("13. Mandatory SL and TP enforced", () => {
    const { paperOps, risk } = makeBaseDeps();
    const engine = new AutomatedBreakoutPaperTradingEngine({
      paperEngine: paperOps,
      riskEngine: risk,
      storage: new InMemoryPhase15StorageAdapter(),
      autoPaperTradingEnabled: true,
      autoRecoverOnInit: false,
    });
    const res = engine.processBreakoutSignalAutomatically(
      makeCandidate({
        signalId: "SIG-SL-13",
        confirmationPrice: 300,
        consolidationLow: 310, // invalid SL >= entry for LONG
        consolidationHigh: 295,
      }),
      "2026-12-04T06:00:05.000Z"
    );
    expect(res.executed).toBe(false);
  });

  it("14. Restart recovery of open positions", () => {
    const dailyRisk = new DailyRiskController({
      ...DEFAULT_NIFTY_CONFIG,
      dailyLossLimit: -25_000,
      maxTradesPerDay: 10,
    });
    const safetyLock = new BrokerSafetyLock();
    const p13Storage = new InMemoryPaperOperationsStorageAdapter();
    const p14Storage = new InMemoryRiskStorageAdapter();
    const p15Storage = new InMemoryPhase15StorageAdapter();

    const ops1 = new PaperTradingOperationsEngine({
      riskController: dailyRisk,
      safetyLock,
      storage: p13Storage,
      startingCapitalInr: 1_000_000,
      autoRecoverOnInit: false,
    });
    const risk1 = new CentralizedRiskManagementEngine({
      paperEngine: ops1,
      dailyRiskController: dailyRisk,
      safetyLock,
      storage: p14Storage,
      startingCapitalInr: 1_000_000,
      autoLoadOnInit: false,
    });
    const auto1 = new AutomatedBreakoutPaperTradingEngine({
      paperEngine: ops1,
      riskEngine: risk1,
      storage: p15Storage,
      autoPaperTradingEnabled: true,
      autoRecoverOnInit: false,
    });
    const r1 = auto1.processBreakoutSignalAutomatically(
      makeCandidate({ signalId: "SIG-REC-14", symbol: "ADANIPOWER" }),
      "2026-12-04T06:00:05.000Z"
    );
    expect(r1.executed).toBe(true);

    const ops2 = new PaperTradingOperationsEngine({
      riskController: dailyRisk,
      safetyLock,
      storage: p13Storage,
      startingCapitalInr: 1_000_000,
      autoRecoverOnInit: true,
    });
    const risk2 = new CentralizedRiskManagementEngine({
      paperEngine: ops2,
      dailyRiskController: dailyRisk,
      safetyLock,
      storage: p14Storage,
      startingCapitalInr: 1_000_000,
      autoLoadOnInit: true,
    });
    const auto2 = new AutomatedBreakoutPaperTradingEngine({
      paperEngine: ops2,
      riskEngine: risk2,
      storage: p15Storage,
      autoRecoverOnInit: true,
    });
    expect(auto2.getSnapshot().openPaperPositions).toHaveLength(1);
    expect(auto2.getSnapshot().openPaperPositions[0].symbol).toBe("ADANIPOWER");
  });

  it("15. Restart recovery of closed trades", async () => {
    const { paperOps, risk } = makeBaseDeps();
    const client = makeMockSupabaseClient({
      stateRow: { engine_key: "PHASE15_GLOBAL", auto_paper_trading_enabled: false, version: 3 },
      journals: [
        {
          journal_id: "JRN-15",
          trade_id: "P15-CL-15",
          signal_id: "SIG-CL-15",
          symbol: "TCS",
          company_name: "TCS",
          sector: "IT",
          strategy: "AI_BREAKOUT_5M",
          side: "LONG",
          entry_price: 4000,
          exit_price: 4200,
          stop_loss_price: 3900,
          target_price: 4200,
          quantity: 25,
          allocated_capital_inr: 100000,
          realized_pnl_inr: 5000,
          realized_pnl_pct: 5,
          outcome: "WIN",
          exit_reason: "TAKE PROFIT",
          opened_at: "2026-12-01T04:00:00.000Z",
          closed_at: "2026-12-01T08:00:00.000Z",
          metadata: {},
        },
      ],
    });
    const storage = new SupabasePhase15StorageAdapter({ client });
    await storage.hydrateFromSupabase();

    const engine = new AutomatedBreakoutPaperTradingEngine({
      paperEngine: paperOps,
      riskEngine: risk,
      storage,
      autoRecoverOnInit: true,
    });
    expect(engine.getSnapshot().tradeHistory).toHaveLength(1);
    expect(engine.getSnapshot().tradeHistory[0].tradeId).toBe("P15-CL-15");
  });

  it("16. Processed signal recovery blocks replay after restart", () => {
    const dailyRisk = new DailyRiskController({
      ...DEFAULT_NIFTY_CONFIG,
      dailyLossLimit: -25_000,
      maxTradesPerDay: 10,
    });
    const safetyLock = new BrokerSafetyLock();
    const p13Storage = new InMemoryPaperOperationsStorageAdapter();
    const p14Storage = new InMemoryRiskStorageAdapter();
    const p15Storage = new InMemoryPhase15StorageAdapter();

    const ops1 = new PaperTradingOperationsEngine({
      riskController: dailyRisk,
      safetyLock,
      storage: p13Storage,
      startingCapitalInr: 1_000_000,
      autoRecoverOnInit: false,
    });
    const risk1 = new CentralizedRiskManagementEngine({
      paperEngine: ops1,
      dailyRiskController: dailyRisk,
      safetyLock,
      storage: p14Storage,
      startingCapitalInr: 1_000_000,
      autoLoadOnInit: false,
    });
    const auto1 = new AutomatedBreakoutPaperTradingEngine({
      paperEngine: ops1,
      riskEngine: risk1,
      storage: p15Storage,
      autoPaperTradingEnabled: true,
      autoRecoverOnInit: false,
    });
    auto1.processBreakoutSignalAutomatically(
      makeCandidate({ signalId: "SIG-REPLAY-16", symbol: "HAL" }),
      "2026-12-04T06:00:05.000Z"
    );

    const ops2 = new PaperTradingOperationsEngine({
      riskController: dailyRisk,
      safetyLock,
      storage: p13Storage,
      startingCapitalInr: 1_000_000,
      autoRecoverOnInit: true,
    });
    const risk2 = new CentralizedRiskManagementEngine({
      paperEngine: ops2,
      dailyRiskController: dailyRisk,
      safetyLock,
      storage: p14Storage,
      startingCapitalInr: 1_000_000,
      autoLoadOnInit: true,
    });
    const auto2 = new AutomatedBreakoutPaperTradingEngine({
      paperEngine: ops2,
      riskEngine: risk2,
      storage: p15Storage,
      autoRecoverOnInit: true,
    });
    const replay = auto2.processBreakoutSignalAutomatically(
      makeCandidate({ signalId: "SIG-REPLAY-16", symbol: "HAL" }),
      "2026-12-04T06:05:05.000Z"
    );
    expect(replay.executed).toBe(false);
    expect(replay.rejectionReason).toContain("DUPLICATE_SIGNAL_REJECTED");
  });

  it("17. Unauthorized API request returns 401", async () => {
    const req = new NextRequest("http://localhost:3000/api/paper/auto-breakout?live=0");
    const res = await handleAutoBreakoutGet(req);
    expect(res.status).toBe(401);
  });

  it("18. Unapproved profile returns 403", async () => {
    const req = new NextRequest("http://localhost:3000/api/paper/auto-breakout?live=0", {
      headers: { Authorization: "Bearer valid.jwt.token" },
    });
    const res = await handleAutoBreakoutGet(req, {
      verifyToken: async () => "11111111-1111-1111-1111-111111111111",
      checkApproved: async () => false,
    });
    expect(res.status).toBe(403);
  });

  it("19. Authorized read-only GET works (200 OK)", async () => {
    const req = new NextRequest("http://localhost:3000/api/paper/auto-breakout?live=0", {
      headers: { Authorization: "Bearer valid.jwt.token" },
    });
    const res = await handleAutoBreakoutGet(req, {
      verifyToken: async () => "11111111-1111-1111-1111-111111111111",
      checkApproved: async () => true,
    });
    expect(res.status).toBe(200);
    const json = (await res.json()) as { ok: boolean; liveTrading: boolean; brokerExecution: boolean };
    expect(json.ok).toBe(true);
    expect(json.liveTrading).toBe(false);
    expect(json.brokerExecution).toBe(false);
  });

  it("20. GET does not mutate state", async () => {
    const deps = {
      verifyToken: async () => "11111111-1111-1111-1111-111111111111",
      checkApproved: async () => true,
    };
    const r1 = await handleAutoBreakoutGet(
      new NextRequest("http://localhost:3000/api/paper/auto-breakout?live=0", {
        headers: { Authorization: "Bearer valid.jwt.token" },
      }),
      deps
    );
    const r2 = await handleAutoBreakoutGet(
      new NextRequest("http://localhost:3000/api/paper/auto-breakout?live=0", {
        headers: { Authorization: "Bearer valid.jwt.token" },
      }),
      deps
    );
    const j1 = (await r1.json()) as { snapshot: { autoPaperTradingEnabled: boolean; openPaperPositions: unknown[] } };
    const j2 = (await r2.json()) as { snapshot: { autoPaperTradingEnabled: boolean; openPaperPositions: unknown[] } };
    expect(j1.snapshot.autoPaperTradingEnabled).toBe(j2.snapshot.autoPaperTradingEnabled);
    expect(j1.snapshot.openPaperPositions).toHaveLength(j2.snapshot.openPaperPositions.length);
  });

  it("21. Invalid request body is rejected (400)", async () => {
    const req = new NextRequest("http://localhost:3000/api/paper/auto-breakout", {
      method: "POST",
      headers: {
        Authorization: "Bearer valid.jwt.token",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ action: "", serviceRoleKey: "forbidden" }),
    });
    const res = await handleAutoBreakoutPost(req, {
      verifyToken: async () => "11111111-1111-1111-1111-111111111111",
      checkApproved: async () => true,
    });
    expect(res.status).toBe(400);
  });

  it("22. No filesystem fallback in production mode", () => {
    const prevEnv = process.env.NODE_ENV;
    setSupabaseConfiguredOverride(false);
    try {
      process.env.NODE_ENV = "production";
      const { paperOps, risk } = makeBaseDeps();
      const engine = new AutomatedBreakoutPaperTradingEngine({
        paperEngine: paperOps,
        riskEngine: risk,
        autoRecoverOnInit: true,
      });
      const snap = engine.getSnapshot();
      expect(snap.autoPaperTradingEnabled).toBe(false);
      expect(snap.persistenceStatus).toBe("READ_FAILED");
      expect(snap.persistenceHealthy).toBe(false);
    } finally {
      process.env.NODE_ENV = prevEnv;
      setSupabaseConfiguredOverride(null);
    }
  });

  it("23. Observation-only scheduler creates zero trades", async () => {
    const { paperOps } = makeBaseDeps();
    const scheduler = new FiveMinuteObservationScheduler({
      getEligibleSymbolsImpl: () => [{ symbol: "BEL", breakoutLevel: 300 }],
      evaluateMarketSessionImpl: () =>
        ({ sessionStatus: "MARKET_OPEN" } as ReturnType<
          typeof import("../../ai/breakout/AIUniverseScannerEngine").evaluateNseMarketSession
        >),
      fetch5mCandlesImpl: async () => [],
    });
    await scheduler.runCycle({ nowMs: Date.parse("2026-12-04T06:00:15.000Z") });
    expect(paperOps.getOpenPositions()).toHaveLength(0);
    expect(scheduler.getStatus().observationOnly).toBe(true);
  });

  it("24. Scheduler execution permission remains false", () => {
    const scheduler = new FiveMinuteObservationScheduler();
    const status = scheduler.getStatus();
    expect(status.schedulerExecutionEnabled).toBe(false);
    expect(status.observationOnly).toBe(true);
    expect(status.paperTradeExecutionDisabled).toBe(true);
    expect(scheduler.evaluateExecutionPermission(true).allowed).toBe(false);
  });
});
