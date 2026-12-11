import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { AutomatedBreakoutPaperTradingEngine } from "../AutomatedBreakoutPaperTradingEngine";
import { PaperTradingOperationsEngine } from "../PaperTradingOperationsEngine";
import { SupabasePhase15StorageAdapter } from "../SupabasePaperStorageAdapters";
import { CentralizedRiskManagementEngine } from "../../risk/CentralizedRiskManagementEngine";
import { DailyRiskController } from "../../indian/risk/DailyRiskController";
import { DEFAULT_NIFTY_CONFIG } from "../../indian/config/niftyConfig";
import { BrokerSafetyLock } from "../../indian/security/BrokerSafetyLock";

function makeControlSupabase(options?: {
  initialAuto?: boolean;
  initialPaused?: boolean;
  initialScanner?: "ACTIVE" | "PAUSED" | "STOPPED";
  failWrite?: boolean;
  injectConflictOnce?: boolean;
}) {
  let row: Record<string, unknown> = {
    engine_key: "PHASE15_GLOBAL",
    version: 1,
    auto_paper_trading_enabled: options?.initialAuto ?? false,
    entries_paused: options?.initialPaused ?? false,
    scanner_status: options?.initialScanner ?? "ACTIVE",
    kill_switch_active: false,
    starting_capital_inr: 1_000_000,
    realized_pnl_inr: 0,
    peak_equity_inr: 1_000_000,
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
    updated_at: "2026-12-11T15:00:00.000Z",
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
      entry_price: 1468.7,
      current_market_price: 1475.0,
      stop_loss_price: 1370.0,
      target_price: 1666.1,
      quantity: 25,
      allocated_capital_inr: 36717.5,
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
      entry_price: 2514.0,
      current_market_price: 2520.0,
      stop_loss_price: 2389.2,
      target_price: 2763.6,
      quantity: 20,
      allocated_capital_inr: 50280.0,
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
      entry_price: 19.55,
      current_market_price: 19.8,
      stop_loss_price: 18.26,
      target_price: 22.13,
      quantity: 28,
      allocated_capital_inr: 547.4,
      opened_at: "2026-12-01T09:40:00.000Z",
      updated_at: "2026-12-01T10:10:00.000Z",
      metadata: {},
    },
  ];

  let conflictLeft = options?.injectConflictOnce ? 1 : 0;

  const client = {
    from: (table: string) => {
      const chain: Record<string, unknown> = {
        select: () => chain,
        eq: () => chain,
        order: async () => {
          if (table === "paper_positions") return { data: positions, error: null };
          return { data: [], error: null };
        },
        maybeSingle: async () => {
          if (table === "paper_engine_state") {
            return { data: structuredClone(row), error: null };
          }
          return { data: null, error: null };
        },
        update: (payload: Record<string, unknown>) => ({
          eq: () => ({
            eq: (_col: string, expectedVersion: number) => ({
              select: async () => {
                if (options?.failWrite) {
                  return {
                    data: null,
                    error: { message: "SUPABASE_WRITE_FAILED" },
                  };
                }
                if (conflictLeft > 0) {
                  conflictLeft -= 1;
                  row = {
                    ...row,
                    entries_paused: true,
                    scanner_status: "PAUSED",
                    version: Number(row.version) + 1,
                  };
                  return { data: [], error: null };
                }
                if (Number(row.version) !== expectedVersion) {
                  return { data: [], error: null };
                }
                row = {
                  ...row,
                  ...payload,
                  version: Number(row.version) + 1,
                };
                return { data: [structuredClone(row)], error: null };
              },
            }),
          }),
        }),
      };
      return chain;
    },
  } as unknown as SupabaseClient;

  return { client, getRow: () => structuredClone(row) };
}

function makeEngine(client: SupabaseClient) {
  const storage = new SupabasePhase15StorageAdapter({ client });
  const paperEngine = new PaperTradingOperationsEngine({
    autoRecoverOnInit: false,
    storage: { loadSnapshot: () => null, saveSnapshot: () => undefined } as never,
    startingCapitalInr: 1_000_000,
  });
  const riskEngine = new CentralizedRiskManagementEngine({
    paperEngine,
    dailyRiskController: new DailyRiskController(DEFAULT_NIFTY_CONFIG),
    safetyLock: new BrokerSafetyLock(),
    storage: { loadState: () => null, saveState: () => undefined },
    autoLoadOnInit: false,
  });
  return new AutomatedBreakoutPaperTradingEngine({
    paperEngine,
    riskEngine,
    storage,
    autoRecoverOnInit: false,
  });
}

describe("Phase 26.2.132 — Expose PAUSE_NEW_ENTRIES Control & Persistence", () => {
  it("1. DedicatedPaperTradingDeskView exposes separate Pause New Entries control wired to PAUSE_NEW_ENTRIES", () => {
    const deskPath = path.resolve(
      __dirname,
      "../../../../components/paper/DedicatedPaperTradingDeskView.tsx"
    );
    const routePath = path.resolve(
      __dirname,
      "../../../../app/api/paper/auto-breakout/route.ts"
    );
    const deskSrc = fs.readFileSync(deskPath, "utf8");
    const routeSrc = fs.readFileSync(routePath, "utf8");

    expect(deskSrc).toContain('data-testid="phase22-auto-paper-toggle-btn"');
    expect(deskSrc).toContain('data-testid="phase262132-pause-entries-btn"');
    expect(deskSrc).toContain("Pause New Entries");
    expect(deskSrc).toContain('"PAUSE_NEW_ENTRIES"');
    expect(deskSrc).toContain('"RESUME_SCANNING"');
    expect(deskSrc).toContain('"STOP_AUTO_PAPER_TRADING"');
    expect(deskSrc).toContain('authenticatedFetch("/api/paper/auto-breakout"');

    expect(routeSrc).toContain('case "PAUSE_NEW_ENTRIES"');
    expect(routeSrc).toContain(
      "await automatedBreakoutPaperTradingEngine.pauseNewEntriesAsync"
    );
    expect(routeSrc).toContain("getSnapshotForUser");
  });

  it("2. PAUSE_NEW_ENTRIES awaits durable Supabase persistence and fails closed if write fails", async () => {
    const okDb = makeControlSupabase({ initialAuto: false, initialPaused: false });
    const okEng = makeEngine(okDb.client);
    await okEng.hydrateFromDurableStorageAsync();

    const res = await okEng.pauseNewEntriesAsync("Pre-migration safety pause");
    expect(res.ok).toBe(true);
    expect(okDb.getRow().entries_paused).toBe(true);
    expect(okDb.getRow().scanner_status).toBe("PAUSED");
    expect(okDb.getRow().auto_paper_trading_enabled).toBe(false);

    const failDb = makeControlSupabase({ failWrite: true });
    const failEng = makeEngine(failDb.client);
    await failEng.hydrateFromDurableStorageAsync();
    const failRes = await failEng.pauseNewEntriesAsync("Should fail");
    expect(failRes.ok).toBe(false);
  });

  it("3. Background market ticks cannot undo PAUSE_NEW_ENTRIES and preserve legacy positions", async () => {
    const db = makeControlSupabase({
      initialAuto: false,
      initialPaused: false,
    });
    const vercelEng = makeEngine(db.client);
    const renderEng = makeEngine(db.client);
    await vercelEng.hydrateFromDurableStorageAsync();
    await renderEng.hydrateFromDurableStorageAsync();

    // Vercel persists PAUSE_NEW_ENTRIES -> version 2, entries_paused=true
    const pauseRes = await vercelEng.pauseNewEntriesAsync("Pre-migration pause");
    expect(pauseRes.ok).toBe(true);
    expect(db.getRow().entries_paused).toBe(true);

    // Stale Render (still holding version 1, entries_paused=false) runs background market update
    await renderEng.monitorPositionMarketUpdateAsync({
      symbol: "ADOR",
      price: 1475.0,
      timestampIso: "2026-12-11T15:10:00.000Z",
      referenceNowIso: "2026-12-11T15:10:05.000Z",
    });

    expect(db.getRow().entries_paused).toBe(true);
    expect(db.getRow().scanner_status).toBe("PAUSED");
    await renderEng.syncPersistedControlStateAsync({ maxAgeMs: 0 });
    expect(renderEng.getSnapshot().entriesPaused).toBe(true);
    expect(
      renderEng
        .getSnapshot()
        .openPaperPositions.map((p) => p.tradeId)
        .sort()
    ).toEqual([
      "P13-PAPER-ADOR-2D86BD7E",
      "P13-PAPER-POWERMECH-642803E1",
      "P13-PAPER-RENUKA-788830CA",
    ]);
  });

  it("4. START, STOP, and RESUME semantics remain unchanged and independent of PAUSE", async () => {
    const db = makeControlSupabase({ initialAuto: false, initialPaused: false });
    const eng = makeEngine(db.client);
    await eng.hydrateFromDurableStorageAsync();

    expect((await eng.pauseNewEntriesAsync("Pause test")).ok).toBe(true);
    expect(eng.getSnapshot().entriesPaused).toBe(true);
    expect(eng.getSnapshot().autoPaperTradingEnabled).toBe(false);

    expect((await eng.resumeScanningAsync()).ok).toBe(true);
    expect(eng.getSnapshot().entriesPaused).toBe(false);
    expect(eng.getSnapshot().scannerStatus).toBe("ACTIVE");

    expect((await eng.startAutoPaperTradingAsync()).ok).toBe(true);
    expect(eng.getSnapshot().autoPaperTradingEnabled).toBe(true);
    expect(eng.getSnapshot().entriesPaused).toBe(false);

    expect((await eng.stopAutoPaperTradingAsync()).ok).toBe(true);
    expect(eng.getSnapshot().autoPaperTradingEnabled).toBe(false);
  });

  it("5. Safety invariants remain locked (liveTrading=false, brokerExecution=false, realBrokerOrders=0)", async () => {
    const db = makeControlSupabase({ initialAuto: false, initialPaused: true });
    const eng = makeEngine(db.client);
    await eng.hydrateFromDurableStorageAsync();

    const snap = eng.getSnapshot();
    expect(snap.entriesPaused).toBe(true);
    expect(snap.safetyInvariants.liveTrading).toBe(false);
    expect(snap.safetyInvariants.brokerExecution).toBe(false);
    expect(snap.safetyInvariants.realBrokerOrders).toBe(0);
  });
});
