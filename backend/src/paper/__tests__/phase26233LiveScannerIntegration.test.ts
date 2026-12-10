import { describe, expect, it } from "vitest";
import {
  AIStockPatternAndPaperTradeEngine,
  type Phase20OhlcvCandle,
} from "../../ai/breakout/AIStockPatternAndPaperTradeEngine";
import { AutomatedBreakoutPaperTradingEngine } from "../AutomatedBreakoutPaperTradingEngine";
import { PaperTradingOperationsEngine } from "../PaperTradingOperationsEngine";
import { CentralizedRiskManagementEngine } from "../../risk/CentralizedRiskManagementEngine";
import { DailyRiskController } from "../../indian/risk/DailyRiskController";
import { DEFAULT_NIFTY_CONFIG } from "../../indian/config/niftyConfig";
import { BrokerSafetyLock } from "../../indian/security/BrokerSafetyLock";
import { BreakoutRetestLifecycleManager } from "../../ai/breakout/BreakoutRetestLifecycleManager";

function makeTs(baseMs: number, barIndex: number): string {
  return new Date(baseMs + barIndex * 4 * 3600_000).toISOString();
}

function buildBullishBreakoutCandles(endIso: string, retest = false): Phase20OhlcvCandle[] {
  const baseMs = Date.parse(endIso) - (retest ? 12 : 10) * 4 * 3600_000;
  const candles: Phase20OhlcvCandle[] = [];
  let idx = 0;

  // 3 base candles around 940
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
  // 3 strong bullish impulse candles: 941 -> 1020 (+8.4%)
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
  // 4 tight consolidation candles: 1008..1024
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
    // 1st candle breaks above 1024, 2nd pulls back to retest 1024, 3rd bounces & closes above 1024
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
      low: 1021, // retests consHigh 1024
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

function buildBearishBreakoutCandles(endIso: string, retest = false): Phase20OhlcvCandle[] {
  const baseMs = Date.parse(endIso) - (retest ? 12 : 10) * 4 * 3600_000;
  const candles: Phase20OhlcvCandle[] = [];
  let idx = 0;

  // 3 base candles around 1080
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
  // 3 strong bearish impulse candles: 1079 -> 1000 (-7.3%)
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
  // 4 tight consolidation candles: 996..1012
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
    // 1st candle breaks below 996, 2nd pulls back to retest 996, 3rd rejects & closes below 996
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
      high: 999, // retests consLow 996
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

function makeLiveScannerEngines(options?: { failStorage?: boolean }) {
  let p13Snap: unknown = null;
  let p14State: unknown = null;
  let p15State: unknown = null;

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
        if (options?.failStorage) {
          throw new Error("SIMULATED_PERSISTENCE_FAILURE");
        }
        p13Snap = structuredClone(d);
      },
    },
    startingCapitalInr: 1_000_000,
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
      createPaperTradeAtomic: async (payload) =>
        options?.failStorage
          ? { ok: false, reason: "SUPABASE_UNAVAILABLE" }
          : { ok: true, tradeId: payload.tradeId, version: 1 },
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

  return { scanner, autoEngine, paperOps, riskEngine };
}

describe("Phase 26.2.33 — Complete Live 4H Scanner Integration", () => {
  it("1. Live 4H scanner (evaluateStockAndOptionallyTriggerPaperTradeAsync) detects and executes all 4 setups with correct LONG/SHORT SL & TP", async () => {
    const { scanner, paperOps } = makeLiveScannerEngines();
    const userId = "test-user-26233";

    // Day 1: BULLISH_BREAKOUT + BEARISH_BREAKOUT
    const day1 = "2026-12-06T06:00:00.000Z";
    const bullBrk = await scanner.evaluateStockAndOptionallyTriggerPaperTradeAsync(
      {
        userId,
        symbol: "INFY",
        companyName: "Infosys Ltd",
        sector: "IT",
        candles: buildBullishBreakoutCandles(day1, false),
        dataFreshness: "FRESH",
      },
      day1
    );
    expect(bullBrk.record.breakoutConfirmation.setupType).toBe("BULLISH_BREAKOUT");
    expect(bullBrk.record.breakoutConfirmation.side).toBe("LONG");
    expect(bullBrk.paperTradeTriggered).toBe(true);

    const bearBrk = await scanner.evaluateStockAndOptionallyTriggerPaperTradeAsync(
      {
        userId,
        symbol: "TCS",
        companyName: "TCS Ltd",
        sector: "BANKING",
        candles: buildBearishBreakoutCandles(day1, false),
        dataFreshness: "FRESH",
      },
      day1
    );
    expect(bearBrk.record.breakoutConfirmation.setupType).toBe("BEARISH_BREAKOUT");
    expect(bearBrk.record.breakoutConfirmation.side).toBe("SHORT");
    expect(bearBrk.paperTradeTriggered).toBe(true);

    // Day 2: BULLISH_RETEST + BEARISH_RETEST (2-step lifecycle: RETEST_PENDING -> RETEST_CONFIRMED)
    const day2 = "2026-12-07T06:00:00.000Z";
    const day2Confirm = new Date(Date.parse(day2) + 4 * 3600_000).toISOString();

    const bullRetCandles = buildBullishBreakoutCandles(day2, true);
    const bullRetPending = await scanner.evaluateStockAndOptionallyTriggerPaperTradeAsync(
      {
        userId,
        symbol: "HDFCBANK",
        companyName: "HDFC Bank",
        sector: "AUTO",
        candles: bullRetCandles,
        dataFreshness: "FRESH",
      },
      day2
    );
    expect(bullRetPending.record.breakoutConfirmation.setupType).toBe("BULLISH_RETEST");
    expect(bullRetPending.record.breakoutConfirmation.side).toBe("LONG");
    expect(bullRetPending.record.retestLifecycle?.state).toBe("RETEST_PENDING");
    expect(bullRetPending.paperTradeTriggered).toBe(false);

    const bullRet = await scanner.evaluateStockAndOptionallyTriggerPaperTradeAsync(
      {
        userId,
        symbol: "HDFCBANK",
        companyName: "HDFC Bank",
        sector: "AUTO",
        candles: [
          ...bullRetCandles,
          {
            timestampIso: day2Confirm,
            timestampIst: day2Confirm,
            open: 1025,
            high: 1044,
            low: 1022,
            close: 1040,
            volume: 220_000,
            isComplete: true,
          },
        ],
        dataFreshness: "FRESH",
      },
      day2Confirm
    );
    expect(bullRet.record.retestLifecycle?.state).toBe("RETEST_CONFIRMED");
    expect(bullRet.paperTradeTriggered).toBe(true);

    const bearRetCandles = buildBearishBreakoutCandles(day2, true);
    const bearRetPending = await scanner.evaluateStockAndOptionallyTriggerPaperTradeAsync(
      {
        userId,
        symbol: "SUNPHARMA",
        companyName: "Sun Pharma",
        sector: "PHARMA",
        candles: bearRetCandles,
        dataFreshness: "FRESH",
      },
      day2
    );
    expect(bearRetPending.record.breakoutConfirmation.setupType).toBe("BEARISH_RETEST");
    expect(bearRetPending.record.breakoutConfirmation.side).toBe("SHORT");
    expect(bearRetPending.record.retestLifecycle?.state).toBe("RETEST_PENDING");
    expect(bearRetPending.paperTradeTriggered).toBe(false);

    const bearRet = await scanner.evaluateStockAndOptionallyTriggerPaperTradeAsync(
      {
        userId,
        symbol: "SUNPHARMA",
        companyName: "Sun Pharma",
        sector: "PHARMA",
        candles: [
          ...bearRetCandles,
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
        dataFreshness: "FRESH",
      },
      day2Confirm
    );
    expect(bearRet.record.retestLifecycle?.state).toBe("RETEST_CONFIRMED");
    expect(bearRet.paperTradeTriggered).toBe(true);

    const open = paperOps.getOpenPositions();
    expect(open).toHaveLength(4);
    for (const pos of open) {
      if (pos.side === "LONG") {
        expect(pos.stopLossPrice).toBeLessThan(pos.entryPrice);
        expect(pos.targetPrice).toBeGreaterThan(pos.entryPrice);
      } else {
        expect(pos.stopLossPrice).toBeGreaterThan(pos.entryPrice);
        expect(pos.targetPrice).toBeLessThan(pos.entryPrice);
      }
    }
  });

  it("2. Enforces duplicate prevention, incomplete/invalid candle rejection, paused entries, and Kill Switch in live scanner", () => {
    const { scanner, paperOps } = makeLiveScannerEngines();
    const day1 = "2026-12-07T06:00:00.000Z";
    const candles = buildBearishBreakoutCandles(day1, false);

    // Incomplete last candle -> no trade
    const incompleteCandles = candles.map((c, i) =>
      i === candles.length - 1 ? { ...c, isComplete: false } : c
    );
    const incRes = scanner.evaluateStockAndOptionallyTriggerPaperTrade(
      { symbol: "WIPRO", companyName: "Wipro", candles: incompleteCandles, dataFreshness: "FRESH" },
      day1
    );
    expect(incRes.paperTradeTriggered).toBe(false);

    // Valid bearish breakout -> executes, then duplicate is blocked
    const first = scanner.evaluateStockAndOptionallyTriggerPaperTrade(
      { symbol: "WIPRO", companyName: "Wipro", candles, dataFreshness: "FRESH" },
      day1
    );
    expect(first.paperTradeTriggered).toBe(true);

    const dup = scanner.evaluateStockAndOptionallyTriggerPaperTrade(
      { symbol: "WIPRO", companyName: "Wipro", candles, dataFreshness: "FRESH" },
      day1
    );
    expect(dup.paperTradeTriggered).toBe(false);
    expect(paperOps.getOpenPositions()).toHaveLength(1);

    // Paused entries -> blocked
    scanner.updateAutomationControls({ entriesPaused: true }, day1);
    const pausedRes = scanner.evaluateStockAndOptionallyTriggerPaperTrade(
      {
        symbol: "LT",
        companyName: "L&T",
        candles: buildBullishBreakoutCandles(day1, false),
        dataFreshness: "FRESH",
      },
      day1
    );
    expect(pausedRes.paperTradeTriggered).toBe(false);
    expect(pausedRes.paperRejectionReason).toContain("NEW_ENTRIES_PAUSED");

    // Resume entries + activate Kill Switch -> blocked
    scanner.updateAutomationControls(
      { entriesPaused: false, triggerKillSwitch: true, killSwitchReason: "Audit test" },
      day1
    );
    const ksRes = scanner.evaluateStockAndOptionallyTriggerPaperTrade(
      {
        symbol: "LT",
        companyName: "L&T",
        candles: buildBullishBreakoutCandles(day1, false),
        dataFreshness: "FRESH",
      },
      day1
    );
    expect(ksRes.paperTradeTriggered).toBe(false);
    expect(paperOps.getOpenPositions()).toHaveLength(1);
  });

  it("3. Enforces fail-closed persistence and invalid R:R rejection", async () => {
    const { scanner: failingScanner, paperOps } = makeLiveScannerEngines({ failStorage: true });
    const day1 = "2026-12-07T06:00:00.000Z";
    const res = await failingScanner.evaluateTechnicalSetupForPaperTradeAsync(
      {
        signalId: "P26233-FAIL-CLOSED",
        symbol: "INFY",
        setupType: "BULLISH_BREAKOUT",
        candles: buildBullishBreakoutCandles(day1, false),
        entryPrice: 1040,
        breakoutTriggerPrice: 1024,
        structuralSwingLow: 1008,
      },
      day1
    );
    expect(res.executed).toBe(false);
    expect(res.rejectionReason).toBe("SUPABASE_UNAVAILABLE");
    expect(paperOps.getOpenPositions()).toHaveLength(0);

    // Invalid R:R via live technical setup routing
    const { scanner: okScanner } = makeLiveScannerEngines();
    const badRr = okScanner.evaluateTechnicalSetupForPaperTrade(
      {
        signalId: "P26233-BAD-RR",
        symbol: "RELIANCE",
        setupType: "BEARISH_BREAKOUT",
        candles: buildBearishBreakoutCandles(day1, false),
        entryPrice: 978,
        breakoutTriggerPrice: 996,
        structuralSwingHigh: 1012,
        strategyTargetPrice: 965, // risk ~38, reward 13 => R:R < 1.5
      },
      day1
    );
    expect(badRr.executed).toBe(false);
    expect(badRr.rejectionReason).toContain("INADEQUATE_RISK_REWARD");
  });
});
