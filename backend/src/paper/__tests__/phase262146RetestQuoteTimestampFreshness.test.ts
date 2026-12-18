import { describe, expect, it, vi } from "vitest";
import { AutomatedBreakoutPaperTradingEngine } from "../AutomatedBreakoutPaperTradingEngine";
import { SupabasePhase15StorageAdapter } from "../SupabasePaperStorageAdapters";
import { PaperTradingOperationsEngine } from "../PaperTradingOperationsEngine";
import { CentralizedRiskManagementEngine } from "../../risk/CentralizedRiskManagementEngine";
import { DailyRiskController } from "../../indian/risk/DailyRiskController";
import { DEFAULT_NIFTY_CONFIG } from "../../indian/config/niftyConfig";
import { BrokerSafetyLock } from "../../indian/security/BrokerSafetyLock";
import type { Phase15BreakoutSignalCandidate } from "../../../../lib/paper/automatedBreakoutPaperTypes";

function createMockSupabase() {
  const stateRow: any = {
    engine_key: "PHASE15_GLOBAL",
    version: 1,
    auto_paper_trading_enabled: true,
    entries_paused: false,
    scanner_status: "ACTIVE",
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
  };

  const positions: Array<Record<string, unknown>> = [];
  const signals: Array<Record<string, unknown>> = [];

  const from = vi.fn((table: string) => {
    const chain: any = {
      select: vi.fn(() => chain),
      eq: vi.fn(() => chain),
      order: vi.fn(async () => ({
        data: table === "paper_positions" ? [...positions] : [],
        error: null,
      })),
      maybeSingle: vi.fn(async () => {
        if (table === "paper_engine_state") {
          return { data: structuredClone(stateRow), error: null };
        }
        return { data: null, error: null };
      }),
      update: vi.fn((payload: Record<string, unknown>) => ({
        eq: vi.fn(() => ({
          eq: vi.fn((_col: string, expectedVersion: number) => ({
            select: vi.fn(async () => {
              if (Number(expectedVersion) !== stateRow.version) {
                return { data: [], error: null };
              }
              Object.assign(stateRow, payload);
              return { data: [{ version: stateRow.version }], error: null };
            }),
          })),
        })),
      })),
      upsert: vi.fn(async () => ({ data: [], error: null })),
      insert: vi.fn(async () => ({ data: [], error: null })),
    };
    return chain;
  });

  const rpc = vi.fn(async (fnName: string, args: Record<string, unknown>) => {
    if (fnName === "create_paper_trade_atomic") {
      stateRow.version += 1;
      const nowIso = String(args.p_opened_at ?? new Date().toISOString());
      positions.push({
        trade_id: args.p_trade_id,
        engine_key: "PHASE15_GLOBAL",
        user_id: args.p_user_id ?? null,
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
        opened_at: nowIso,
        updated_at: nowIso,
        metadata: args.p_metadata ?? {},
      });
      signals.push({
        signal_id: args.p_signal_id,
        symbol: args.p_symbol,
      });
      return {
        data: {
          ok: true,
          trade_id: args.p_trade_id,
          version: stateRow.version,
        },
        error: null,
      };
    }
    return { data: null, error: null };
  });

  return {
    client: { from, rpc } as any,
    stateRow,
    positions,
  };
}

function createIsolatedEngine() {
  const mock = createMockSupabase();
  const storage = new SupabasePhase15StorageAdapter({ client: mock.client });
  const paperOps = new PaperTradingOperationsEngine({
    autoRecoverOnInit: false,
    storage: { loadSnapshot: () => null, saveSnapshot: () => undefined } as never,
    startingCapitalInr: 1_000_000,
  });
  const riskEngine = new CentralizedRiskManagementEngine({
    paperEngine: paperOps,
    dailyRiskController: new DailyRiskController(DEFAULT_NIFTY_CONFIG),
    safetyLock: new BrokerSafetyLock(),
    storage: { loadState: () => null, saveState: () => undefined },
    autoLoadOnInit: false,
  });
  const engine = new AutomatedBreakoutPaperTradingEngine({
    paperEngine: paperOps,
    riskEngine,
    storage,
    autoRecoverOnInit: false,
  });
  return { engine, mock };
}

function buildHdfcbankRetestCandidate(
  overrides: Partial<Phase15BreakoutSignalCandidate> = {}
): Phase15BreakoutSignalCandidate {
  return {
    signalId: "P20-RET-USER-HDFCBANK-BRK-2026-12-11T08:45:00.000Z",
    ownerUserId: "user-approved-1",
    symbol: "HDFCBANK",
    companyName: "HDFC Bank Ltd",
    exchange: "NSE",
    sector: "BANKING",
    strategyName: "Strategy 03 4H BULLISH_RETEST",
    side: "LONG",
    breakoutTriggerPrice: 868.2,
    currentMarketPrice: 877.75,
    executionPrice: 877.75,
    entryPriceSource: "COMPLETED_BREAKOUT_CANDLE_CLOSE",
    confirmationTimestampIso: "2026-12-11T08:45:00.000Z",
    quoteTimestampIso: "2026-12-18T06:44:58.000Z",
    dataTimestampIso: "2026-12-18T06:44:58.000Z",
    candleCompleted: true,
    volumeConfirmed: true,
    volumeRatio: 1.29,
    breakoutVolumeRatio: 1.29,
    breakoutVolumeConfirmed: true,
    retestVolumeRatio: 0.84,
    retestVolumeConfirmed: false,
    consolidationTier: "TIGHT",
    consolidationRangePct: 2.8,
    consolidationLow: 845.0,
    consolidationHigh: 868.2,
    supportZoneLow: 845.0,
    structuralStopLoss: 845.0,
    strategyTargetPrice: 943.25,
    dataFreshness: "FRESH",
    dataAgeSeconds: 10,
    ...overrides,
  };
}

describe("Phase 26.2.146 — Live Quote Timestamp for Retest Risk Freshness", () => {
  it("1. passes freshness and executes paper trade when confirmationTimestampIso is 7 days old but quoteTimestampIso is fresh", async () => {
    const { engine, mock } = createIsolatedEngine();
    await engine.hydrateFromDurableStorageAsync();

    const nowIso = "2026-12-18T06:45:00.000Z";
    const candidate = buildHdfcbankRetestCandidate();

    const res = await engine.processBreakoutSignalAutomaticallyAsync(
      candidate,
      nowIso
    );

    expect(res.executed).toBe(true);
    expect(res.stage).toBe("POSITION_MONITORED");
    expect(res.rejectionReason).toBeNull();
    expect(res.openPosition).not.toBeNull();
    expect(res.openPosition?.symbol).toBe("HDFCBANK");
    expect(mock.positions).toHaveLength(1);

    const status = engine.getSnapshot();
    expect(status.safetyInvariants.liveTrading).toBe(false);
    expect(status.safetyInvariants.brokerExecution).toBe(false);
    expect(status.safetyInvariants.realBrokerOrders).toBe(0);
  });

  it("2. falls back to dataTimestampIso when quoteTimestampIso is omitted/empty and passes freshness", async () => {
    const { engine } = createIsolatedEngine();
    await engine.hydrateFromDurableStorageAsync();

    const nowIso = "2026-12-18T06:45:00.000Z";
    const candidate = buildHdfcbankRetestCandidate({
      signalId: "P20-RET-USER-HDFCBANK-DATATS-1",
      quoteTimestampIso: null,
      dataTimestampIso: "2026-12-18T06:44:50.000Z",
    });

    const res = await engine.processBreakoutSignalAutomaticallyAsync(
      candidate,
      nowIso
    );

    expect(res.executed).toBe(true);
    expect(res.stage).toBe("POSITION_MONITORED");
    expect(res.rejectionReason).toBeNull();
  });

  it("3. fails closed with RISK_REJECTED when neither quoteTimestampIso nor dataTimestampIso is provided for a 7-day-old confirmationTimestampIso", async () => {
    const { engine, mock } = createIsolatedEngine();
    await engine.hydrateFromDurableStorageAsync();

    const nowIso = "2026-12-18T06:45:00.000Z";
    const candidate = buildHdfcbankRetestCandidate({
      signalId: "P20-RET-USER-HDFCBANK-NO-QUOTETS",
      quoteTimestampIso: undefined,
      dataTimestampIso: undefined,
    });

    const res = await engine.processBreakoutSignalAutomaticallyAsync(
      candidate,
      nowIso
    );

    expect(res.executed).toBe(false);
    expect(res.stage).toBe("RISK_REJECTED");
    expect(res.rejectionReason).toContain("stale");
    expect(mock.positions).toHaveLength(0);
  });

  it("4. fails closed when quoteTimestampIso itself is stale OR when RVOL is below 1.2x", async () => {
    const { engine, mock } = createIsolatedEngine();
    await engine.hydrateFromDurableStorageAsync();

    const nowIso = "2026-12-18T06:45:00.000Z";

    // Case 4a: Stale quoteTimestampIso (7 days old)
    const staleQuoteRes = await engine.processBreakoutSignalAutomaticallyAsync(
      buildHdfcbankRetestCandidate({
        signalId: "P20-RET-USER-HDFCBANK-STALE-QUOTE",
        quoteTimestampIso: "2026-12-11T08:45:00.000Z",
        dataTimestampIso: "2026-12-11T08:45:00.000Z",
      }),
      nowIso
    );
    expect(staleQuoteRes.executed).toBe(false);
    expect(staleQuoteRes.stage).toBe("RISK_REJECTED");
    expect(staleQuoteRes.rejectionReason).toContain("stale");

    // Case 4b: Fresh quoteTimestampIso, but RVOL 0.84x (< 1.2x gate)
    const lowVolRes = await engine.processBreakoutSignalAutomaticallyAsync(
      buildHdfcbankRetestCandidate({
        signalId: "P20-RET-USER-HDFCBANK-LOW-VOL",
        volumeConfirmed: false,
        volumeRatio: 0.84,
        breakoutVolumeRatio: 0.84,
        breakoutVolumeConfirmed: false,
        retestVolumeRatio: 0.84,
        retestVolumeConfirmed: false,
      }),
      nowIso
    );
    expect(lowVolRes.executed).toBe(false);
    expect(lowVolRes.stage).toBe("SIGNAL_REJECTED");
    expect(lowVolRes.rejectionReason).toContain("INSUFFICIENT_VOLUME");
    expect(mock.positions).toHaveLength(0);
  });
});
