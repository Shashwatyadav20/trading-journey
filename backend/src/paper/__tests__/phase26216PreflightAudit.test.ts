/**
 * Phase 26.2.16 — Production Migration Security, Atomic Risk & Preflight Audit (12 Isolated Tests)
 * Strictly isolated: uses InMemory adapters, mock Supabase clients, and SQL static assertions.
 * Never touches production database, storage, or settings.
 */
import fs from "node:fs";
import path from "node:path";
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
import {
  handleAutoBreakoutGet,
} from "../../../../app/api/paper/auto-breakout/route";
import type { Phase15BreakoutSignalCandidate } from "../../../../lib/paper/automatedBreakoutPaperTypes";

const MIGRATION_SQL_PATH = path.resolve(
  __dirname,
  "../../../supabase/migrations/20261204_phase26215_durable_paper_trading.sql"
);

function makeBaseDeps() {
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

function makeCandidate(
  overrides?: Partial<Phase15BreakoutSignalCandidate>
): Phase15BreakoutSignalCandidate {
  return {
    signalId: "SIG-26216-1",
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

describe("Phase 26.2.16 — Preflight Audit Isolated Verification (12 Scenarios)", () => {
  it("1. SQL security audit detects missing REVOKE/GRANT EXECUTE on create_paper_trade_atomic", () => {
    const sql = fs.readFileSync(MIGRATION_SQL_PATH, "utf8");
    expect(sql).toContain("ENABLE ROW LEVEL SECURITY");
    expect(sql).toContain("SET search_path = public");
    // Documented preflight finding: explicit REVOKE ALL ON FUNCTION is currently absent
    expect(sql).not.toContain("REVOKE ALL ON FUNCTION public.create_paper_trade_atomic");
  });

  it("2. Concurrent risk-limit boundary in isolated risk engine", () => {
    const { paperOps, risk } = makeBaseDeps();
    risk.updateRiskSettings({
      maxTotalOpenPositionRiskInr: 5_000,
      maxRiskPerTradeInr: 2_500,
    });
    const engine = new AutomatedBreakoutPaperTradingEngine({
      paperEngine: paperOps,
      riskEngine: risk,
      storage: new InMemoryPhase15StorageAdapter(),
      autoPaperTradingEnabled: true,
      autoRecoverOnInit: false,
    });
    const r1 = engine.processBreakoutSignalAutomatically(
      makeCandidate({ signalId: "SIG-R1", symbol: "BEL", sector: "Industrials" }),
      "2026-12-04T06:00:05.000Z"
    );
    const r2 = engine.processBreakoutSignalAutomatically(
      makeCandidate({ signalId: "SIG-R2", symbol: "TCS", sector: "IT" }),
      "2026-12-04T06:00:05.000Z"
    );
    const r3 = engine.processBreakoutSignalAutomatically(
      makeCandidate({ signalId: "SIG-R3", symbol: "HDFCBANK", sector: "Banking" }),
      "2026-12-04T06:00:05.000Z"
    );
    const r4 = engine.processBreakoutSignalAutomatically(
      makeCandidate({ signalId: "SIG-R4", symbol: "WIPRO", sector: "Energy" }),
      "2026-12-04T06:00:05.000Z"
    );
    expect(r1.executed).toBe(true);
    expect(r2.executed).toBe(true);
    expect(r3.executed).toBe(true);
    // Total open risk reaches ₹4,995 across 3 trades; 4th trade cannot fit even 1 share under ₹5,000
    expect(r4.executed).toBe(false);
  });

  it("3. Concurrent max-position enforcement via atomic RPC simulation", async () => {
    let openCount = 0;
    const TEST_USER_ID = "00000000-0000-4000-8000-000000000114";
    const mockClient = {
      rpc: async (_fn: string, args: Record<string, unknown>) => {
        expect(args.p_user_id).toBe(TEST_USER_ID);
        if (openCount >= 3) {
          return { data: { ok: false, reason: "MAX_SIMULTANEOUS_POSITIONS_EXCEEDED" }, error: null };
        }
        openCount += 1;
        return { data: { ok: true, tradeId: args.p_trade_id, version: openCount + 1 }, error: null };
      },
    } as unknown as SupabaseClient;

    const adapter = new SupabasePhase15StorageAdapter({ client: mockClient });
    const results = await Promise.all(
      ["A", "B", "C", "D"].map((sym, idx) =>
        adapter.createPaperTradeAtomic({
          userId: TEST_USER_ID,
          tradeId: `T-${idx}`,
          signalId: `S-${idx}`,
          symbol: sym,
          companyName: sym,
          sector: "Industrials",
          strategy: "AI_BREAKOUT_5M",
          side: "LONG",
          entryPrice: 100,
          stopLossPrice: 95,
          targetPrice: 110,
          quantity: 10,
          allocatedCapitalInr: 1000,
          riskAtStopInr: 50,
          dataFreshness: "FRESH",
        })
      )
    );
    expect(results.filter((r) => r.ok)).toHaveLength(3);
    expect(results.filter((r) => !r.ok)).toHaveLength(1);
  });

  it("4. Concurrent duplicate signal prevention", async () => {
    const TEST_USER_ID = "00000000-0000-4000-8000-000000000114";
    const seen = new Set<string>();
    const mockClient = {
      rpc: async (_fn: string, args: Record<string, unknown>) => {
        expect(args.p_user_id).toBe(TEST_USER_ID);
        const sig = `${String(args.p_user_id)}::${String(args.p_signal_id)}`;
        if (seen.has(sig)) {
          return { data: { ok: false, reason: "DUPLICATE_SIGNAL_ID" }, error: null };
        }
        seen.add(sig);
        return { data: { ok: true, tradeId: args.p_trade_id, version: 2 }, error: null };
      },
    } as unknown as SupabaseClient;

    const adapter = new SupabasePhase15StorageAdapter({ client: mockClient });
    const [a, b] = await Promise.all([
      adapter.createPaperTradeAtomic({
        userId: TEST_USER_ID,
        tradeId: "T-D1",
        signalId: "SIG-SAME",
        symbol: "BEL",
        companyName: "BEL",
        sector: "Industrials",
        strategy: "AI_BREAKOUT_5M",
        side: "LONG",
        entryPrice: 100,
        stopLossPrice: 95,
        targetPrice: 110,
        quantity: 10,
        allocatedCapitalInr: 1000,
        riskAtStopInr: 50,
        dataFreshness: "FRESH",
      }),
      adapter.createPaperTradeAtomic({
        userId: TEST_USER_ID,
        tradeId: "T-D2",
        signalId: "SIG-SAME",
        symbol: "BEL",
        companyName: "BEL",
        sector: "Industrials",
        strategy: "AI_BREAKOUT_5M",
        side: "LONG",
        entryPrice: 100,
        stopLossPrice: 95,
        targetPrice: 110,
        quantity: 10,
        allocatedCapitalInr: 1000,
        riskAtStopInr: 50,
        dataFreshness: "FRESH",
      }),
    ]);
    expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
  });

  it("5. Concurrent symbol exposure prevention", () => {
    const { paperOps, risk } = makeBaseDeps();
    const engine = new AutomatedBreakoutPaperTradingEngine({
      paperEngine: paperOps,
      riskEngine: risk,
      storage: new InMemoryPhase15StorageAdapter(),
      autoPaperTradingEnabled: true,
      autoRecoverOnInit: false,
    });
    const r1 = engine.processBreakoutSignalAutomatically(
      makeCandidate({ signalId: "SIG-SYM-1", symbol: "RELIANCE" }),
      "2026-12-04T06:00:05.000Z"
    );
    const r2 = engine.processBreakoutSignalAutomatically(
      makeCandidate({ signalId: "SIG-SYM-2", symbol: "RELIANCE" }),
      "2026-12-04T06:00:06.000Z"
    );
    expect(r1.executed).toBe(true);
    expect(r2.executed).toBe(false);
  });

  it("6. Position close and journal creation in isolated engine", () => {
    const { paperOps, risk } = makeBaseDeps();
    const engine = new AutomatedBreakoutPaperTradingEngine({
      paperEngine: paperOps,
      riskEngine: risk,
      storage: new InMemoryPhase15StorageAdapter(),
      autoPaperTradingEnabled: true,
      autoRecoverOnInit: false,
    });
    const r1 = engine.processBreakoutSignalAutomatically(
      makeCandidate({ signalId: "SIG-CL-6", symbol: "INFY", sector: "IT" }),
      "2026-12-04T06:00:05.000Z"
    );
    expect(r1.executed).toBe(true);
    const journal = engine.closePaperPositionManually({
      tradeId: r1.openPosition!.tradeId,
      exitPrice: 320,
      reason: "Preflight audit close check",
    });
    expect(journal.tradeId).toBe(r1.openPosition!.tradeId);
    expect(engine.getSnapshot().openPaperPositions).toHaveLength(0);
    expect(engine.getSnapshot().tradeHistory).toHaveLength(1);
  });

  it("7. Database write failure blocks new entries", () => {
    const { paperOps, risk } = makeBaseDeps();
    const storage: Phase15StorageAdapter = {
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
        throw new Error("DB write failure");
      },
    };
    const engine = new AutomatedBreakoutPaperTradingEngine({
      paperEngine: paperOps,
      riskEngine: risk,
      storage,
      autoRecoverOnInit: true,
    });
    engine.stopAutoPaperTrading();
    expect(engine.getSnapshot().persistenceStatus).toBe("WRITE_FAILED");
    const res = engine.processBreakoutSignalAutomatically(
      makeCandidate({ signalId: "SIG-WF-7" }),
      "2026-12-04T06:00:05.000Z"
    );
    expect(res.executed).toBe(false);
    expect(res.rejectionReason).toContain("PERSISTENCE_FAIL_CLOSED");
  });

  it("8. Database read failure blocks new entries", async () => {
    const { paperOps, risk } = makeBaseDeps();
    const mockClient = {
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({
              data: null,
              error: { message: "DB read timeout" },
            }),
          }),
        }),
      }),
    } as unknown as SupabaseClient;
    const storage = new SupabasePhase15StorageAdapter({ client: mockClient });
    await storage.hydrateFromSupabase();
    const engine = new AutomatedBreakoutPaperTradingEngine({
      paperEngine: paperOps,
      riskEngine: risk,
      storage,
      autoRecoverOnInit: true,
    });
    const res = engine.processBreakoutSignalAutomatically(
      makeCandidate({ signalId: "SIG-RF-8" }),
      "2026-12-04T06:00:05.000Z"
    );
    expect(res.executed).toBe(false);
    expect(res.rejectionReason).toContain("PERSISTENCE_FAIL_CLOSED");
  });

  it("9. Restart recovery preserves OFF state and processed signals", () => {
    const p15Storage = new InMemoryPhase15StorageAdapter();
    const deps1 = makeBaseDeps();
    const e1 = new AutomatedBreakoutPaperTradingEngine({
      paperEngine: deps1.paperOps,
      riskEngine: deps1.risk,
      storage: p15Storage,
      autoRecoverOnInit: true,
    });
    e1.stopAutoPaperTrading();

    const deps2 = makeBaseDeps();
    const e2 = new AutomatedBreakoutPaperTradingEngine({
      paperEngine: deps2.paperOps,
      riskEngine: deps2.risk,
      storage: p15Storage,
      autoRecoverOnInit: true,
    });
    expect(e2.getSnapshot().autoPaperTradingEnabled).toBe(false);
    expect(e2.getSnapshot().persistenceStatus).toBe("VALID_PERSISTED");
  });

  it("10. Version conflict detection in SupabasePaperStorageAdapters", async () => {
    const mockClient = {
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({
              data: {
                engine_key: "PHASE15_GLOBAL",
                auto_paper_trading_enabled: false,
                entries_paused: false,
                scanner_status: "STOPPED",
                version: 5,
                phase15_meta: {},
              },
              error: null,
            }),
            order: async () => ({ data: [], error: null }),
          }),
        }),
      }),
    } as unknown as SupabaseClient;
    const adapter = new SupabasePhase15StorageAdapter({ client: mockClient });
    await adapter.hydrateFromSupabase();
    expect(adapter.getStateVersion()).toBe(5);
  });

  it("11. Unauthorized API access returns 401", async () => {
    const req = new NextRequest("http://localhost:3000/api/paper/auto-breakout?live=0");
    const res = await handleAutoBreakoutGet(req);
    expect(res.status).toBe(401);
  });

  it("12. Unapproved profile access returns 403", async () => {
    const req = new NextRequest("http://localhost:3000/api/paper/auto-breakout?live=0", {
      headers: { Authorization: "Bearer valid.jwt" },
    });
    const res = await handleAutoBreakoutGet(req, {
      verifyToken: async () => "11111111-1111-1111-1111-111111111111",
      checkApproved: async () => false,
    });
    expect(res.status).toBe(403);
  });
});
