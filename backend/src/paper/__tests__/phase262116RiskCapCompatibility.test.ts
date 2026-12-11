import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { SupabasePhase15StorageAdapter } from "../SupabasePaperStorageAdapters";
import { AutomatedBreakoutPaperTradingEngine } from "../AutomatedBreakoutPaperTradingEngine";
import { PaperTradingOperationsEngine } from "../PaperTradingOperationsEngine";
import { CentralizedRiskManagementEngine } from "../../risk/CentralizedRiskManagementEngine";
import { DailyRiskController } from "../../indian/risk/DailyRiskController";
import { DEFAULT_NIFTY_CONFIG } from "../../indian/config/niftyConfig";
import { BrokerSafetyLock } from "../../indian/security/BrokerSafetyLock";

const MIGRATION_PATH = path.resolve(
  process.cwd(),
  "supabase/migrations/20261210_phase262113_paper_trade_user_ownership.sql"
);

function makePhase26229MockDb(opts?: {
  maxSimultaneousPositions?: number | null;
  maxTotalOpenPositionRiskInr?: number | null;
  killSwitchActive?: boolean;
}) {
  const positions: Array<Record<string, unknown>> = [];
  const signals: Array<Record<string, unknown>> = [];
  let version = 1;

  const client = {
    from: (table: string) => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data:
              table === "paper_engine_state"
                ? {
                    engine_key: "PHASE15_GLOBAL",
                    auto_paper_trading_enabled: true,
                    entries_paused: false,
                    scanner_status: "ACTIVE",
                    kill_switch_active: Boolean(opts?.killSwitchActive),
                    version,
                    phase15_meta: {},
                  }
                : null,
            error: null,
          }),
          order: async () => ({
            data: table === "paper_positions" ? [...positions] : [],
            error: null,
          }),
          ...Promise.resolve({
            data:
              table === "paper_positions"
                ? [...positions]
                : table === "paper_processed_signals"
                ? [...signals]
                : [],
            error: null,
          }),
        }),
      }),
    }),
    rpc: async (fnName: string, args: Record<string, unknown>) => {
      if (fnName === "create_paper_trade_atomic") {
        const userId = args.p_user_id as string | null;
        if (!userId) return { data: { ok: false, reason: "USER_ID_REQUIRED" }, error: null };
        if (opts?.killSwitchActive) {
          return { data: { ok: false, reason: "KILL_SWITCH_ACTIVE" }, error: null };
        }
        const risk =
          Math.abs(Number(args.p_entry_price) - Number(args.p_stop_loss_price)) *
          Number(args.p_quantity);
        if (risk > 2500) {
          return { data: { ok: false, reason: "PER_TRADE_RISK_EXCEEDED" }, error: null };
        }

        const userOpen = positions.filter(
          (p) => p.user_id === userId && p.status === "OPEN"
        );
        const openCount = userOpen.length;
        const totalOpenRisk = userOpen.reduce(
          (acc, p) => acc + Number(p.risk_at_stop_inr ?? 0),
          0
        );

        const rawPosLim =
          args.p_max_simultaneous_positions ?? opts?.maxSimultaneousPositions ?? null;
        const maxPositions =
          typeof rawPosLim === "number" && rawPosLim > 0 ? rawPosLim : null;
        const rawRiskLim = opts?.maxTotalOpenPositionRiskInr ?? null;
        const maxTotalRisk =
          typeof rawRiskLim === "number" && rawRiskLim > 0 ? rawRiskLim : null;

        if (maxPositions !== null && openCount >= maxPositions) {
          return {
            data: { ok: false, reason: "MAX_SIMULTANEOUS_POSITIONS_EXCEEDED" },
            error: null,
          };
        }
        if (maxTotalRisk !== null && totalOpenRisk + risk > maxTotalRisk) {
          return {
            data: { ok: false, reason: "TOTAL_OPEN_RISK_EXCEEDED" },
            error: null,
          };
        }

        positions.push({
          trade_id: args.p_trade_id,
          engine_key: args.p_engine_key,
          user_id: userId,
          signal_id: args.p_signal_id,
          symbol: args.p_symbol,
          status: "OPEN",
          entry_price: args.p_entry_price,
          current_market_price: args.p_entry_price,
          stop_loss_price: args.p_stop_loss_price,
          target_price: args.p_target_price,
          quantity: args.p_quantity,
          allocated_capital_inr: args.p_allocated_capital_inr,
          risk_at_stop_inr: risk,
          opened_at: args.p_opened_at,
          updated_at: args.p_opened_at,
          metadata: { ownerUserId: userId },
        });
        signals.push({ user_id: userId, signal_id: args.p_signal_id });
        version += 1;
        return { data: { ok: true, tradeId: args.p_trade_id, version }, error: null };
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
        return { data: { ok: true, tradeId: pos.trade_id, version: ++version }, error: null };
      }
      return { data: null, error: null };
    },
  };

  return { client, positions };
}

describe("Phase 26.2.116 — Paper Ownership Migration Risk-Cap Compatibility", () => {
  it("SQL static verification: removes DEFAULT 3 and LEAST(5000) and preserves Phase 26.2.29 NULLIF semantics", () => {
    const sql = fs.readFileSync(MIGRATION_PATH, "utf8");
    expect(sql).toContain("p_max_simultaneous_positions INTEGER DEFAULT NULL");
    expect(sql).not.toContain("p_max_simultaneous_positions INTEGER DEFAULT 3");
    expect(sql).not.toContain("LEAST(3,");
    expect(sql).not.toContain("v_max_total_risk := LEAST(5000");
    expect(sql).toContain(
      "v_max_total_risk := NULLIF((v_state.risk_settings->>'maxTotalOpenPositionRiskInr')::NUMERIC, 0);"
    );
    expect(sql).toContain("IF v_max_positions IS NOT NULL AND v_open_count >= v_max_positions");
    expect(sql).toContain(
      "IF v_max_total_risk IS NOT NULL AND v_total_open_risk + v_calc_risk > v_max_total_risk"
    );
    expect(sql).toContain("SET search_path = pg_catalog, public, pg_temp");
    expect(sql).toContain("FROM PUBLIC, anon, authenticated");
    expect(sql).toContain("TO service_role");
  });

  it("1 & 2 & 4. supports unlimited simultaneous positions (>3) and aggregate risk > ₹5,000 when limit is NULL or 0", async () => {
    const { client } = makePhase26229MockDb({
      maxSimultaneousPositions: null,
      maxTotalOpenPositionRiskInr: 0,
    });
    const adapter = new SupabasePhase15StorageAdapter({ client: client as never });

    for (let i = 1; i <= 5; i++) {
      const res = await adapter.createPaperTradeAtomic({
        userId: "user-a",
        tradeId: `T-${i}`,
        signalId: `S-${i}`,
        symbol: `SYM${i}`,
        companyName: `Sym ${i}`,
        sector: "IT",
        strategy: "Strategy 03",
        side: "LONG",
        entryPrice: 1000,
        stopLossPrice: 980, // risk 20 * 100 = 2000/trade -> 5 trades = 10,000 total risk
        targetPrice: 1040,
        quantity: 100,
        allocatedCapitalInr: 100_000,
        riskAtStopInr: 2000,
        dataFreshness: "FRESH",
        maxSimultaneousPositions: 0,
      });
      expect(res.ok).toBe(true);
    }
  });

  it("3 & 5 & 6. enforces configured non-null position limit, aggregate risk limit, and per-trade ₹2,500 risk limit", async () => {
    const { client } = makePhase26229MockDb({
      maxSimultaneousPositions: 2,
      maxTotalOpenPositionRiskInr: 3500,
    });
    const adapter = new SupabasePhase15StorageAdapter({ client: client as never });

    const overPerTrade = await adapter.createPaperTradeAtomic({
      userId: "user-a",
      tradeId: "T-OVER",
      signalId: "S-OVER",
      symbol: "OVER",
      companyName: "Over",
      sector: "IT",
      strategy: "Strategy 03",
      side: "LONG",
      entryPrice: 1000,
      stopLossPrice: 970, // risk 30 * 100 = 3000 > 2500
      targetPrice: 1060,
      quantity: 100,
      allocatedCapitalInr: 100_000,
      riskAtStopInr: 3000,
      dataFreshness: "FRESH",
    });
    expect(overPerTrade.ok).toBe(false);
    expect(overPerTrade.reason).toBe("PER_TRADE_RISK_EXCEEDED");

    const t1 = await adapter.createPaperTradeAtomic({
      userId: "user-a",
      tradeId: "T-1",
      signalId: "S-1",
      symbol: "A",
      companyName: "A",
      sector: "IT",
      strategy: "Strategy 03",
      side: "LONG",
      entryPrice: 1000,
      stopLossPrice: 980,
      targetPrice: 1040,
      quantity: 100, // risk 2000
      allocatedCapitalInr: 100_000,
      riskAtStopInr: 2000,
      dataFreshness: "FRESH",
    });
    expect(t1.ok).toBe(true);

    const overAgg = await adapter.createPaperTradeAtomic({
      userId: "user-a",
      tradeId: "T-2",
      signalId: "S-2",
      symbol: "B",
      companyName: "B",
      sector: "IT",
      strategy: "Strategy 03",
      side: "LONG",
      entryPrice: 1000,
      stopLossPrice: 980,
      targetPrice: 1040,
      quantity: 100, // 2000 + 2000 = 4000 > 3500
      allocatedCapitalInr: 100_000,
      riskAtStopInr: 2000,
      dataFreshness: "FRESH",
    });
    expect(overAgg.ok).toBe(false);
    expect(overAgg.reason).toBe("TOTAL_OPEN_RISK_EXCEEDED");

    const t2ok = await adapter.createPaperTradeAtomic({
      userId: "user-a",
      tradeId: "T-2B",
      signalId: "S-2B",
      symbol: "B",
      companyName: "B",
      sector: "IT",
      strategy: "Strategy 03",
      side: "LONG",
      entryPrice: 1000,
      stopLossPrice: 990,
      targetPrice: 1020,
      quantity: 100, // 2000 + 1000 = 3000 <= 3500
      allocatedCapitalInr: 100_000,
      riskAtStopInr: 1000,
      dataFreshness: "FRESH",
    });
    expect(t2ok.ok).toBe(true);

    const overPos = await adapter.createPaperTradeAtomic({
      userId: "user-a",
      tradeId: "T-3",
      signalId: "S-3",
      symbol: "C",
      companyName: "C",
      sector: "IT",
      strategy: "Strategy 03",
      side: "LONG",
      entryPrice: 1000,
      stopLossPrice: 995,
      targetPrice: 1010,
      quantity: 50,
      allocatedCapitalInr: 50_000,
      riskAtStopInr: 250,
      dataFreshness: "FRESH",
    });
    expect(overPos.ok).toBe(false);
    expect(overPos.reason).toBe("MAX_SIMULTANEOUS_POSITIONS_EXCEEDED");
  });

  it("7. user-scoped risk aggregation isolates User B from User A's open positions", async () => {
    const { client } = makePhase26229MockDb({
      maxSimultaneousPositions: 1,
      maxTotalOpenPositionRiskInr: 2500,
    });
    const adapter = new SupabasePhase15StorageAdapter({ client: client as never });

    const resA = await adapter.createPaperTradeAtomic({
      userId: "user-a",
      tradeId: "T-A",
      signalId: "S-A",
      symbol: "INFY",
      companyName: "Infosys",
      sector: "IT",
      strategy: "Strategy 03",
      side: "LONG",
      entryPrice: 1000,
      stopLossPrice: 980,
      targetPrice: 1040,
      quantity: 100,
      allocatedCapitalInr: 100_000,
      riskAtStopInr: 2000,
      dataFreshness: "FRESH",
    });
    expect(resA.ok).toBe(true);

    const resB = await adapter.createPaperTradeAtomic({
      userId: "user-b",
      tradeId: "T-B",
      signalId: "S-B",
      symbol: "INFY",
      companyName: "Infosys",
      sector: "IT",
      strategy: "Strategy 03",
      side: "LONG",
      entryPrice: 1000,
      stopLossPrice: 980,
      targetPrice: 1040,
      quantity: 100,
      allocatedCapitalInr: 100_000,
      riskAtStopInr: 2000,
      dataFreshness: "FRESH",
    });
    expect(resB.ok).toBe(true);
  });

  it("8 & 9. Kill Switch blocks entries and missing userId fails closed", async () => {
    const { client } = makePhase26229MockDb({ killSwitchActive: true });
    const adapter = new SupabasePhase15StorageAdapter({ client: client as never });

    const ksRes = await adapter.createPaperTradeAtomic({
      userId: "user-a",
      tradeId: "T-KS",
      signalId: "S-KS",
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

    const noUser = await adapter.createPaperTradeAtomic({
      userId: null,
      tradeId: "T-NONE",
      signalId: "S-NONE",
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
    expect(noUser.ok).toBe(false);
    expect(noUser.reason).toBe("USER_ID_REQUIRED");
  });

  it("10 & 11 & 12. legacy NULL-owner positions remain hidden, cannot be closed by unrelated users, and preserve existing open parameters", async () => {
    const { client, positions } = makePhase26229MockDb();
    positions.push({
      trade_id: "TRD-LEG-OPEN",
      engine_key: "PHASE15_GLOBAL",
      user_id: null,
      signal_id: "SIG-LEG-OPEN",
      symbol: "LEGACY",
      company_name: "Legacy Co",
      sector: "IT",
      strategy: "Strategy 03",
      side: "LONG",
      status: "OPEN",
      entry_price: 500,
      current_market_price: 505,
      stop_loss_price: 485,
      target_price: 530,
      quantity: 100,
      allocated_capital_inr: 50_000,
      risk_at_stop_inr: 1500,
      opened_at: "2026-12-01T09:15:00Z",
      updated_at: "2026-12-01T09:15:00Z",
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

    // Hidden from any authenticated user
    expect(autoEngine.getSnapshotForUser("user-a").openPaperPositions).toHaveLength(0);
    expect(autoEngine.isTradeOwnedByUser("TRD-LEG-OPEN", "user-a")).toBe(false);

    // Cannot be closed by user-a or via monitoring without verified owner
    const closeByA = await adapter.closePaperTradeAtomic({
      userId: "user-a",
      tradeId: "TRD-LEG-OPEN",
      journalId: "JRN-LEG",
      exitPrice: 485,
      exitReason: "STOP_LOSS",
    });
    expect(closeByA.ok).toBe(false);
    expect(closeByA.reason).toBe("FORBIDDEN_POSITION_OWNER");

    await expect(
      autoEngine.closePaperPositionManuallyAsync({
        tradeId: "TRD-LEG-OPEN",
        exitPrice: 480,
      })
    ).rejects.toThrow(/USER_ID_REQUIRED/);

    // Phase 26.2.119: Server SL/TP monitoring routes verified legacy NULL-owner positions
    // through close_legacy_null_owner_paper_trade_atomic and still fails closed on RPC error.
    await expect(
      autoEngine.monitorPositionMarketUpdateAsync({
        symbol: "LEGACY",
        price: 480,
        timestampIso: "2026-12-10T04:59:00.000Z",
        referenceNowIso: "2026-12-10T05:00:00.000Z",
      })
    ).rejects.toThrow(/EMPTY_RPC_RESPONSE/);

    // Original open parameters preserved intact
    expect(positions[0].status).toBe("OPEN");
    expect(positions[0].stop_loss_price).toBe(485);
    expect(positions[0].target_price).toBe(530);
    expect(positions[0].quantity).toBe(100);
  });
});

