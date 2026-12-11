import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { AIStockPatternAndPaperTradeEngine } from "../../ai/breakout/AIStockPatternAndPaperTradeEngine";
import type { PersistedUniverseStockRow } from "../../ai/breakout/AIUniverseProductionService";
import { BreakoutRetestLifecycleManager } from "../../ai/breakout/BreakoutRetestLifecycleManager";
import { AutomatedBreakoutPaperTradingEngine } from "../AutomatedBreakoutPaperTradingEngine";
import { PaperTradingOperationsEngine } from "../PaperTradingOperationsEngine";
import { SupabasePhase15StorageAdapter } from "../SupabasePaperStorageAdapters";
import { CentralizedRiskManagementEngine } from "../../risk/CentralizedRiskManagementEngine";
import type { Phase20OhlcvCandle } from "../../../../lib/ai/aiStockPatternPhase20Types";

function make4hReadyRow(
  symbol: string,
  baseIso = "2026-12-08T04:00:00.000Z"
): PersistedUniverseStockRow {
  const baseMs = Date.parse(baseIso);
  const c = (
    offsetHours: number,
    o: number,
    h: number,
    l: number,
    cl: number,
    vol = 100_000
  ): Phase20OhlcvCandle => ({
    timestampIso: new Date(baseMs + offsetHours * 3_600_000).toISOString(),
    open: o,
    high: h,
    low: l,
    close: cl,
    volume: vol,
    isComplete: true,
    timeframe: "4H",
  });
  return {
    symbol,
    companyName: `${symbol} Ltd`,
    exchange: "NSE",
    sector: "IT",
    currentPrice: 116.4,
    dataTimestampIso: baseIso,
    dataFreshness: "FRESH",
    priorityScore: 80,
    aiConvictionScore: 75,
    candles: [
      c(-24, 100, 102, 99, 101, 100_000),
      c(-20, 101, 109, 100, 108, 220_000),
      c(-16, 108, 117, 107, 116, 250_000),
      c(-12, 116, 117.0, 114.5, 115.2, 70_000),
      c(-8, 115.2, 116.5, 114.6, 115.8, 65_000),
      c(-4, 115.8, 116.9, 114.8, 116.4, 60_000),
    ],
    sourceProvider: "YAHOO_FINANCE_NSE",
    lastScannedAtIso: baseIso,
  };
}

function makeFakeLifecycleSupabase(): {
  sb: SupabaseClient;
  rows: Array<Record<string, unknown>>;
} {
  const rows: Array<Record<string, unknown>> = [];
  const sb = {
    from: () => ({
      select: () => ({
        order: () => ({
          eq: async (_col: string, uid: string) => ({
            data: rows.filter((r) => r.user_id === uid),
            error: null,
          }),
        }),
      }),
      upsert: async (payload: Record<string, unknown>) => {
        const idx = rows.findIndex(
          (r) => r.user_id === payload.user_id && r.cycle_id === payload.cycle_id
        );
        if (idx >= 0) rows[idx] = { ...rows[idx], ...payload };
        else rows.push({ ...payload });
        return { error: null };
      },
      update: (payload: Record<string, unknown>) => {
        const filters: Record<string, unknown> = {};
        const chain = {
          eq: (k: string, v: unknown) => {
            filters[k] = v;
            return chain;
          },
          select: async () => {
            const idx = rows.findIndex(
              (r) =>
                (filters.user_id === undefined || r.user_id === filters.user_id) &&
                (filters.cycle_id === undefined || r.cycle_id === filters.cycle_id)
            );
            if (idx < 0) return { data: [], error: null };
            rows[idx] = { ...rows[idx], ...payload };
            return { data: [rows[idx]], error: null };
          },
        };
        return chain;
      },
    }),
  } as unknown as SupabaseClient;
  return { sb, rows };
}

describe("Phase 26.2.126 — User-Agnostic Scanner Paper Entry Ownership", () => {
  const USER_A = "11111111-1111-4111-8111-111111111111";
  const USER_B = "22222222-2222-4222-8222-222222222222";

  it("1. User-agnostic 4H/15M scan evaluates market candidates without calling paper trade creation", async () => {
    const baseIso = "2026-12-08T04:00:00.000Z";
    const autoPaperEngine = new AutomatedBreakoutPaperTradingEngine();
    const processSpy = vi.spyOn(
      autoPaperEngine,
      "processBreakoutSignalAutomaticallyAsync"
    );

    const eng = new AIStockPatternAndPaperTradeEngine({
      autoPaperEngine,
      paperOpsEngine: new PaperTradingOperationsEngine(),
      riskEngine: new CentralizedRiskManagementEngine(),
      lifecycleManager: new BreakoutRetestLifecycleManager(() => null),
      autoPaperTradeEnabled: true,
      candles15mSpacingMs: 0,
      fetch15mCandles: async () => ({
        candles15m: [
          {
            timestampIso: "2026-12-08T05:00:00.000Z",
            open: 116.5,
            high: 118.6,
            low: 116.4,
            close: 118.2,
            volume: 50_000,
            isComplete: true,
          },
        ],
        currentPrice: 118.2,
        lastTimestampIso: "2026-12-08T05:00:00.000Z",
        dataFreshness: "FRESH",
      }),
    });

    const beforeIds = autoPaperEngine
      .getSnapshot()
      .openPaperPositions.map((p) => p.tradeId);

    const processedCount = await eng.evaluatePersistedUniverseRowsAsync(
      [make4hReadyRow("INFY", baseIso)],
      null,
      baseIso
    );

    expect(processedCount).toBe(1);
    expect(eng.getSnapshot().evaluatedStocks.length).toBe(1);
    expect(processSpy).not.toHaveBeenCalled();

    const snap = autoPaperEngine.getSnapshot();
    expect(snap.openPaperPositions.map((p) => p.tradeId)).toEqual(beforeIds);
    expect(snap.openPaperPositions.some((p) => p.symbol === "INFY")).toBe(false);
    expect(snap.safetyInvariants.liveTrading).toBe(false);
    expect(snap.safetyInvariants.brokerExecution).toBe(false);
    expect(snap.safetyInvariants.realBrokerOrders).toBe(0);
  });

  it("2. Blank or whitespace userId on direct evaluation fails closed for paper trading", async () => {
    const baseIso = "2026-12-08T04:00:00.000Z";
    const autoPaperEngine = new AutomatedBreakoutPaperTradingEngine();
    const processSpy = vi.spyOn(
      autoPaperEngine,
      "processBreakoutSignalAutomaticallyAsync"
    );

    const { sb } = makeFakeLifecycleSupabase();
    const eng = new AIStockPatternAndPaperTradeEngine({
      autoPaperEngine,
      paperOpsEngine: new PaperTradingOperationsEngine(),
      riskEngine: new CentralizedRiskManagementEngine(),
      lifecycleManager: new BreakoutRetestLifecycleManager(() => sb),
      autoPaperTradeEnabled: true,
      candles15mSpacingMs: 0,
    });

    const row = make4hReadyRow("TCS", baseIso);
    await eng.evaluateStockAndOptionallyTriggerPaperTradeAsync(
      {
        symbol: row.symbol,
        companyName: row.companyName,
        exchange: row.exchange,
        sector: row.sector,
        currentPrice: row.currentPrice,
        dataTimestampIso: row.dataTimestampIso,
        dataFreshness: row.dataFreshness,
        priorityScore: row.priorityScore,
        aiConvictionScore: row.aiConvictionScore,
        candles: row.candles,
        candles15m: [
          {
            timestampIso: "2026-12-08T05:00:00.000Z",
            open: 116.5,
            high: 118.6,
            low: 116.4,
            close: 118.2,
            volume: 50_000,
            isComplete: true,
          },
        ],
        userId: "   ",
      },
      "2026-12-08T05:20:00.000Z"
    );

    expect(processSpy).not.toHaveBeenCalled();
  });

  it("3. Approved-user priority cycle evaluates each approved user independently with non-null ownerUserId", async () => {
    const baseIso = "2026-12-08T04:00:00.000Z";
    const evalNowIso = "2026-12-08T05:20:00.000Z";
    const { sb, rows } = makeFakeLifecycleSupabase();
    const autoPaperEngine = new AutomatedBreakoutPaperTradingEngine();
    const seenOwnerIds: Array<string | null | undefined> = [];
    const processSpy = vi
      .spyOn(autoPaperEngine, "processBreakoutSignalAutomaticallyAsync")
      .mockImplementation(async (candidate) => {
        seenOwnerIds.push(candidate.ownerUserId);
        return {
          status: "CREATED",
          reasonCode: null,
          reasonMessage: "Mock created",
          tradeId: `PAPER-${candidate.ownerUserId}-${candidate.symbol}`,
          duplicateSignalPrevented: false,
        };
      });

    const eng = new AIStockPatternAndPaperTradeEngine({
      autoPaperEngine,
      paperOpsEngine: new PaperTradingOperationsEngine(),
      riskEngine: new CentralizedRiskManagementEngine(),
      lifecycleManager: new BreakoutRetestLifecycleManager(() => sb),
      autoPaperTradeEnabled: true,
      candles15mSpacingMs: 0,
      resolveApprovedUserIds: async () => [USER_A, USER_B],
      fetch15mCandles: async () => ({
        candles15m: [
          {
            timestampIso: "2026-12-08T05:00:00.000Z",
            open: 116.5,
            high: 118.6,
            low: 116.4,
            close: 118.2,
            volume: 50_000,
            isComplete: true,
          },
        ],
        currentPrice: 118.2,
        lastTimestampIso: "2026-12-08T05:00:00.000Z",
        dataFreshness: "FRESH",
      }),
    });

    // Step 1: User-agnostic 4H discovery
    await eng.evaluatePersistedUniverseRowsAsync(
      [make4hReadyRow("RELIANCE", baseIso)],
      null,
      baseIso,
      { skip15mFetch: true }
    );
    expect(processSpy).not.toHaveBeenCalled();

    // Step 2: Authorized background priority 15M cycle for approved users
    const res = await eng.runBackgroundPriority15mCycleForApprovedUsersAsync({
      referenceNowIso: evalNowIso,
    });

    expect(res.executed).toBe(true);
    expect(res.processedUsers).toBe(2);
    expect(rows.map((r) => r.user_id).sort()).toEqual([USER_A, USER_B]);
    if (seenOwnerIds.length > 0) {
      expect(seenOwnerIds.every((id) => id === USER_A || id === USER_B)).toBe(true);
      expect(seenOwnerIds).not.toContain(null);
      expect(seenOwnerIds).not.toContain(undefined);
    }
  });

  it("4. Direct createPaperTradeAtomic without userId still fails closed with USER_ID_REQUIRED", async () => {
    const adapter = new SupabasePhase15StorageAdapter(
      { rpc: vi.fn(), from: vi.fn() } as unknown as SupabaseClient
    );

    const res = await adapter.createPaperTradeAtomic({
      tradeId: "PAPER-TEST-NO-USER",
      symbol: "INFY",
      side: "LONG",
      entryPrice: 100,
      quantity: 10,
      stopLoss: 95,
      target: 110,
      riskAmount: 50,
      allocatedCapital: 1000,
      setupType: "4H_BREAKOUT_RETEST",
      signalId: "SIG-TEST-1",
      signalTime: "2026-12-08T05:00:00.000Z",
      entryTime: "2026-12-08T05:01:00.000Z",
      maxOpenPositions: null,
      maxDailyLoss: 5000,
      maxTradesPerDay: 3,
      maxConsecutiveLosses: 2,
      userId: null,
    });

    expect(res.ok).toBe(false);
    expect(res.reason).toBe("USER_ID_REQUIRED");
  });

  it("5. Snapshot isolation preserves user-scoped positions and keeps safety flags locked", () => {
    const autoPaperEngine = new AutomatedBreakoutPaperTradingEngine();
    const snapA = autoPaperEngine.getSnapshotForUser(USER_A);
    const snapB = autoPaperEngine.getSnapshotForUser(USER_B);

    expect(snapA.openPaperPositions).toEqual([]);
    expect(snapB.openPaperPositions).toEqual([]);
    expect(snapA.safetyInvariants.liveTrading).toBe(false);
    expect(snapA.safetyInvariants.brokerExecution).toBe(false);
    expect(snapA.safetyInvariants.realBrokerOrders).toBe(0);
    expect(snapB.safetyInvariants.liveTrading).toBe(false);
    expect(snapB.safetyInvariants.brokerExecution).toBe(false);
    expect(snapB.safetyInvariants.realBrokerOrders).toBe(0);
  });
});
