import { describe, expect, it, vi } from "vitest";
import {
  AIStockPatternAndPaperTradeEngine,
  type Phase20OhlcvCandle,
} from "../../ai/breakout/AIStockPatternAndPaperTradeEngine";
import { AutomatedBreakoutPaperTradingEngine } from "../AutomatedBreakoutPaperTradingEngine";
import {
  PHASE15_BROKER_EXECUTION,
  PHASE15_LIVE_TRADING,
  PHASE15_REAL_BROKER_ORDERS,
} from "../../../../lib/paper/automatedBreakoutPaperTypes";
import { PaperTradingOperationsEngine } from "../PaperTradingOperationsEngine";
import { CentralizedRiskManagementEngine } from "../../risk/CentralizedRiskManagementEngine";
import { DailyRiskController } from "../../indian/risk/DailyRiskController";
import { DEFAULT_NIFTY_CONFIG } from "../../indian/config/niftyConfig";
import { BrokerSafetyLock } from "../../indian/security/BrokerSafetyLock";
import type { PersistedUniverseStockRow } from "../../ai/breakout/AIUniverseProductionService";
import { BreakoutRetestLifecycleManager } from "../../ai/breakout/BreakoutRetestLifecycleManager";

function makeTs(baseMs: number, barIndex: number): string {
  return new Date(baseMs + barIndex * 4 * 3600_000).toISOString();
}

function buildBullishCandles(endIso: string, retest = false): Phase20OhlcvCandle[] {
  const baseMs = Date.parse(endIso) - (retest ? 12 : 10) * 4 * 3600_000;
  const candles: Phase20OhlcvCandle[] = [];
  let idx = 0;
  for (let i = 0; i < 3; i++) {
    candles.push({
      timestampIso: makeTs(baseMs, idx),
      timestampIst: makeTs(baseMs, idx++),
      open: 938,
      high: 944,
      low: 935,
      close: 941,
      volume: 100_000,
      isComplete: true,
    });
  }
  for (const [o, h, l, c] of [
    [942, 968, 940, 965],
    [966, 995, 964, 992],
    [993, 1022, 991, 1020],
  ]) {
    candles.push({
      timestampIso: makeTs(baseMs, idx),
      timestampIst: makeTs(baseMs, idx++),
      open: o,
      high: h,
      low: l,
      close: c,
      volume: 240_000,
      isComplete: true,
    });
  }
  for (let i = 0; i < 4; i++) {
    candles.push({
      timestampIso: makeTs(baseMs, idx),
      timestampIst: makeTs(baseMs, idx++),
      open: 1014,
      high: 1024,
      low: 1008,
      close: 1018,
      volume: 90_000,
      isComplete: true,
    });
  }
  if (!retest) {
    candles.push({
      timestampIso: makeTs(baseMs, idx),
      timestampIst: makeTs(baseMs, idx++),
      open: 1020,
      high: 1044,
      low: 1019,
      close: 1040,
      volume: 220_000,
      isComplete: true,
    });
  } else {
    candles.push({
      timestampIso: makeTs(baseMs, idx),
      timestampIst: makeTs(baseMs, idx++),
      open: 1020,
      high: 1036,
      low: 1019,
      close: 1034,
      volume: 200_000,
      isComplete: true,
    });
    candles.push({
      timestampIso: makeTs(baseMs, idx),
      timestampIst: makeTs(baseMs, idx++),
      open: 1033,
      high: 1035,
      low: 1021,
      close: 1026,
      volume: 110_000,
      isComplete: true,
    });
    candles.push({
      timestampIso: makeTs(baseMs, idx),
      timestampIst: makeTs(baseMs, idx++),
      open: 1026,
      high: 1046,
      low: 1025,
      close: 1042,
      volume: 230_000,
      isComplete: true,
    });
  }
  return candles;
}

function buildBearishCandles(endIso: string, retest = false): Phase20OhlcvCandle[] {
  const baseMs = Date.parse(endIso) - (retest ? 12 : 10) * 4 * 3600_000;
  const candles: Phase20OhlcvCandle[] = [];
  let idx = 0;
  for (let i = 0; i < 3; i++) {
    candles.push({
      timestampIso: makeTs(baseMs, idx),
      timestampIst: makeTs(baseMs, idx++),
      open: 1082,
      high: 1086,
      low: 1076,
      close: 1079,
      volume: 100_000,
      isComplete: true,
    });
  }
  for (const [o, h, l, c] of [
    [1078, 1080, 1048, 1050],
    [1049, 1051, 1022, 1025],
    [1024, 1026, 998, 1000],
  ]) {
    candles.push({
      timestampIso: makeTs(baseMs, idx),
      timestampIst: makeTs(baseMs, idx++),
      open: o,
      high: h,
      low: l,
      close: c,
      volume: 240_000,
      isComplete: true,
    });
  }
  for (let i = 0; i < 4; i++) {
    candles.push({
      timestampIso: makeTs(baseMs, idx),
      timestampIst: makeTs(baseMs, idx++),
      open: 1005,
      high: 1012,
      low: 996,
      close: 1002,
      volume: 90_000,
      isComplete: true,
    });
  }
  if (!retest) {
    candles.push({
      timestampIso: makeTs(baseMs, idx),
      timestampIst: makeTs(baseMs, idx++),
      open: 998,
      high: 1000,
      low: 974,
      close: 978,
      volume: 220_000,
      isComplete: true,
    });
  } else {
    candles.push({
      timestampIso: makeTs(baseMs, idx),
      timestampIst: makeTs(baseMs, idx++),
      open: 998,
      high: 999,
      low: 984,
      close: 986,
      volume: 200_000,
      isComplete: true,
    });
    candles.push({
      timestampIso: makeTs(baseMs, idx),
      timestampIst: makeTs(baseMs, idx++),
      open: 987,
      high: 999,
      low: 985,
      close: 994,
      volume: 110_000,
      isComplete: true,
    });
    candles.push({
      timestampIso: makeTs(baseMs, idx),
      timestampIst: makeTs(baseMs, idx++),
      open: 994,
      high: 995,
      low: 972,
      close: 976,
      volume: 230_000,
      isComplete: true,
    });
  }
  return candles;
}

function makeAtomicEngines(options?: {
  omitAtomicRpc?: boolean;
  atomicImpl?: () => Promise<{ ok: boolean; reason?: string; tradeId?: string; version?: number }>;
}) {
  let p13Snap: unknown = null;
  let p14State: unknown = null;
  let p15State: unknown = null;

  const seenSignals = new Set<string>();
  const openSymbols = new Set<string>();

  const defaultAtomic = vi.fn(
    async (params: { tradeId: string; signalId: string; symbol: string }) => {
      if (seenSignals.has(params.signalId)) {
        return { ok: false, reason: "DUPLICATE_SIGNAL_ID" };
      }
      if (openSymbols.has(params.symbol)) {
        return { ok: false, reason: "DUPLICATE_OPEN_SYMBOL" };
      }
      seenSignals.add(params.signalId);
      openSymbols.add(params.symbol);
      return { ok: true, tradeId: params.tradeId, version: 1 };
    }
  );

  const paperOps = new PaperTradingOperationsEngine({
    autoRecoverOnInit: false,
    persistenceManager: {
      loadDailyRisk: () => null,
      persistDailyRisk: () => {},
      saveItem: () => {},
      loadItem: () => null,
    } as never,
    storage: {
      loadSnapshot: () => p13Snap as never,
      saveSnapshot: (d) => {
        p13Snap = structuredClone(d);
      },
    },
    startingCapitalInr: 500_000,
  });

  const dailyRisk = new DailyRiskController(DEFAULT_NIFTY_CONFIG);
  const safetyLock = new BrokerSafetyLock();
  const riskEngine = new CentralizedRiskManagementEngine({
    paperEngine: paperOps,
    dailyRiskController: dailyRisk,
    safetyLock,
    storage: {
      loadState: () => p14State as never,
      saveState: (s) => {
        p14State = structuredClone(s);
      },
    },
  });

  const autoEngine = new AutomatedBreakoutPaperTradingEngine({
    paperEngine: paperOps,
    riskEngine,
    storage: {
      loadState: () => p15State as never,
      saveState: (s) => {
        p15State = structuredClone(s);
      },
      ...(options?.omitAtomicRpc
        ? {}
        : { createPaperTradeAtomic: options?.atomicImpl ?? defaultAtomic }),
    },
  });
  autoEngine.startAutoPaperTrading();

  const lifecycleManager = new BreakoutRetestLifecycleManager(
    () =>
      ({
        from: () => ({
          select: () => ({
            eq: () => ({
              order: async () => ({ data: [], error: null }),
            }),
          }),
          upsert: async () => ({ data: null, error: null }),
          update: () => ({
            eq: () => ({
              eq: () => ({
                eq: () => ({
                  select: () => ({
                    maybeSingle: async () => ({
                      data: { version: 2 },
                      error: null,
                    }),
                  }),
                }),
              }),
            }),
          }),
        }),
      }) as never
  );

  const scanner = new AIStockPatternAndPaperTradeEngine({
    autoPaperTradeEnabled: true,
    autoPaperEngine: autoEngine,
    paperOpsEngine: paperOps,
    riskEngine,
    lifecycleManager,
    preloadFromPersistedScan: false,
  });

  return { scanner, autoEngine, paperOps, riskEngine, defaultAtomic };
}

describe("Phase 26.2.35 — Atomic Scanner Execution + ₹1L Capital + Risk Remediation", () => {
  it("1–3. Live 4H scanner (evaluatePersistedUniverseRowsAsync) routes all 4 setups through createPaperTradeAtomic with zero sync fallback", async () => {
    const { scanner, paperOps, defaultAtomic } = makeAtomicEngines();
    const day1 = "2026-12-06T06:00:00.000Z";
    const day2 = "2026-12-07T06:00:00.000Z";

    const row = (
      symbol: string,
      sector: string,
      candles: Phase20OhlcvCandle[],
      ts: string
    ): PersistedUniverseStockRow => ({
      symbol,
      companyName: symbol,
      exchange: "NSE",
      sector,
      currentPrice: candles[candles.length - 1].close,
      dataTimestampIso: ts,
      dataFreshness: "FRESH",
      priorityScore: 85,
      aiConvictionScore: 85,
      candles,
      source: "TEST",
    });

    const userId = "test-user-26235";
    const day2Confirm = new Date(Date.parse(day2) + 4 * 3600_000).toISOString();
    const bullRetestCandles = buildBullishCandles(day2, true);
    const bearRetestCandles = buildBearishCandles(day2, true);

    await scanner.evaluatePersistedUniverseRowsAsync(
      [
        row("INFY", "IT", buildBullishCandles(day1, false), day1),
        row("TCS", "BANKING", buildBearishCandles(day1, false), day1),
      ],
      undefined,
      day1,
      { userId, skip15mFetch: true }
    );
    await scanner.evaluatePersistedUniverseRowsAsync(
      [
        row("HDFCBANK", "AUTO", bullRetestCandles, day2),
        row("SUNPHARMA", "PHARMA", bearRetestCandles, day2),
      ],
      undefined,
      day2,
      { userId, skip15mFetch: true }
    );
    // Retest-required setups enter RETEST_PENDING on initial breakout and execute after retest confirmation
    await scanner.evaluatePersistedUniverseRowsAsync(
      [
        row(
          "HDFCBANK",
          "AUTO",
          [
            ...bullRetestCandles,
            {
              timestampIso: day2Confirm,
              timestampIst: day2Confirm,
              open: 1025,
              high: 1044,
              low: 1024,
              close: 1040,
              volume: 220_000,
              isComplete: true,
            },
          ],
          day2Confirm
        ),
        row(
          "SUNPHARMA",
          "PHARMA",
          [
            ...bearRetestCandles,
            {
              timestampIso: day2Confirm,
              timestampIst: day2Confirm,
              open: 994,
              high: 996,
              low: 976,
              close: 978,
              volume: 220_000,
              isComplete: true,
            },
          ],
          day2Confirm
        ),
      ],
      undefined,
      day2Confirm,
      { userId, skip15mFetch: true }
    );

    expect(defaultAtomic).toHaveBeenCalledTimes(4);
    expect(paperOps.getOpenPositions()).toHaveLength(4);
  });

  it("4–5. Fails closed with NO synchronous fallback when createPaperTradeAtomic is missing, throws timeout, or returns error", async () => {
    const { autoEngine: noRpcEngine, paperOps: noRpcOps } = makeAtomicEngines({
      omitAtomicRpc: true,
    });
    const noRpcRes = await noRpcEngine.processBreakoutSignalAutomaticallyAsync(
      {
        signalId: "SIG-NO-RPC",
        symbol: "INFY",
        companyName: "Infosys",
        sector: "IT",
        strategyName: "AI Stock Swing",
        side: "LONG",
        breakoutTriggerPrice: 1000,
        currentMarketPrice: 1005,
        executionPrice: 1005,
        confirmationTimestampIso: "2026-12-07T06:00:00.000Z",
        dataFreshness: "FRESH",
        dataAgeSeconds: 10,
        candleCompleted: true,
        volumeConfirmed: true,
        volumeRatio: 2.0,
        consolidationTier: "TIER_1",
        consolidationRangePct: 3.0,
        structuralStopLoss: 985,
        consolidationLow: 985,
        marketCapCr: 500_000,
        avgDailyTurnoverCr: 1000,
      },
      "2026-12-07T06:00:00.000Z"
    );
    expect(noRpcRes.executed).toBe(false);
    expect(noRpcRes.rejectionReason).toContain("ATOMIC_STORAGE_UNAVAILABLE");
    expect(noRpcOps.getOpenPositions()).toHaveLength(0);

    const { scanner: timeoutScanner, paperOps: timeoutOps } = makeAtomicEngines({
      atomicImpl: async () => {
        throw new Error("RPC_TIMEOUT_5000MS");
      },
    });
    const timeoutRes = await timeoutScanner.evaluateStockAndOptionallyTriggerPaperTradeAsync(
      {
        userId: "test-user-26235",
        symbol: "INFY",
        companyName: "Infosys",
        candles: buildBullishCandles("2026-12-07T06:00:00.000Z", false),
        dataFreshness: "FRESH",
      },
      "2026-12-07T06:00:00.000Z"
    );
    expect(timeoutRes.paperTradeTriggered).toBe(false);
    expect(timeoutRes.paperRejectionReason).toContain("ATOMIC_RPC_ERROR");
    expect(timeoutOps.getOpenPositions()).toHaveLength(0);
  });

  it("6–18. Enforces ₹1L allocation, SL-based sizing, unlimited positions, no ₹5k aggregate open-risk cap, and zero broker orders", () => {
    const { autoEngine, riskEngine } = makeAtomicEngines();
    const settings = riskEngine.getSettings();
    expect(settings.maxTotalOpenPositionRiskInr).toBeNull();
    expect(settings.maxSimultaneousPositions).toBeNull();
    expect(PHASE15_LIVE_TRADING).toBe(false);
    expect(PHASE15_BROKER_EXECUTION).toBe(false);
    expect(PHASE15_REAL_BROKER_ORDERS).toBe(0);

    // Tight SL -> capped by ₹1,00,000 allocation (floor(100000 / 1000) = 100)
    const capBy1L = autoEngine.calculateAutomaticPositionQuantity({
      symbol: "INFY",
      sector: "IT",
      entryPrice: 1000,
      stopLossPrice: 990,
    });
    expect(capBy1L.quantity).toBe(100);

    // Wide SL -> capped by per-trade risk ₹2,500 (floor(2500 / 50) = 50 shares = ₹50,000)
    const capByRisk = autoEngine.calculateAutomaticPositionQuantity({
      symbol: "INFY",
      sector: "IT",
      entryPrice: 1000,
      stopLossPrice: 950,
    });
    expect(capByRisk.quantity).toBe(50);
  });
});

