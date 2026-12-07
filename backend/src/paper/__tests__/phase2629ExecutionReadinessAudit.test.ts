/**
 * Phase 26.2.9 — Live Breakout-to-Paper Execution Readiness Audit (12 Controlled In-Memory Fixtures)
 * Strictly uses isolated InMemory storage adapters; never touches production portfolio state.
 */
import { describe, expect, it } from "vitest";
import { AIStockPatternAndPaperTradeEngine } from "../../ai/breakout/AIStockPatternAndPaperTradeEngine";
import type { FiveMinuteOhlcvCandle } from "../../ai/breakout/FiveMinuteBreakoutConfirmation";
import { FiveMinuteObservationScheduler } from "../../ai/breakout/FiveMinuteObservationScheduler";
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
} from "../AutomatedBreakoutPaperTradingEngine";

function makePrev20Bars(basePrice = 831): FiveMinuteOhlcvCandle[] {
  const startMs = Date.parse("2026-12-03T04:00:00.000Z");
  return Array.from({ length: 20 }, (_, i) => ({
    timestampIso: new Date(startMs + i * 5 * 60_000).toISOString(),
    open: basePrice - 1,
    high: basePrice + 2,
    low: basePrice - 2,
    close: basePrice + 0.5,
    volume: 10_000,
    isComplete: true,
  }));
}

function makeIsolatedStack() {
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
  const autoPaper = new AutomatedBreakoutPaperTradingEngine({
    paperEngine: paperOps,
    riskEngine: risk,
    storage: new InMemoryPhase15StorageAdapter(),
    autoLoadOnInit: false,
  });
  const engine = new AIStockPatternAndPaperTradeEngine({
    paperOpsEngine: paperOps,
    riskEngine: risk,
    autoPaperEngine: autoPaper,
  });
  return { engine, paperOps, risk, autoPaper };
}

describe("Phase 26.2.9 — Execution Readiness Audit (12 Controlled Fixtures)", () => {
  const prev20 = makePrev20Bars(831);
  const strongCandle: FiveMinuteOhlcvCandle = {
    timestampIso: "2026-12-03T06:00:00.000Z",
    open: 833,
    high: 840,
    low: 832,
    close: 839,
    volume: 20_000,
    isComplete: true,
  };

  it("1. Valid confirmed breakout creates paper trade at validated execution price", () => {
    const { engine, paperOps } = makeIsolatedStack();
    engine.updateAutomationControls({ autoPaperTradeEnabled: true });
    const res = engine.evaluateFiveMinuteBreakoutAndTriggerPaperTrade({
      symbol: "TESTFORTIS",
      breakoutLevel: 835,
      consolidationLow: 809,
      consolidationHigh: 835,
      stopLossPrice: 809,
      targetPrice: 887,
      candles5m: [...prev20, strongCandle],
      dataFreshness: "FRESH",
      validatedExecutionPrice: 839.4,
      referenceNowIso: "2026-12-03T06:00:05.000Z",
    });
    expect(res.monitoringStatus).toBe("PAPER_TRADE_CREATED");
    expect(res.paperTradeTriggered).toBe(true);
    expect(paperOps.getOpenPositions()[0]?.entryPrice).toBe(839.4);
  });

  it("2. Stale data is rejected with DATA_STALE", () => {
    const { engine } = makeIsolatedStack();
    const res = engine.evaluateFiveMinuteBreakoutAndTriggerPaperTrade({
      symbol: "TESTSTALE",
      breakoutLevel: 835,
      consolidationLow: 809,
      consolidationHigh: 835,
      stopLossPrice: 809,
      targetPrice: 887,
      candles5m: [...prev20, strongCandle],
      dataFreshness: "STALE",
      validatedExecutionPrice: 839,
    });
    expect(res.monitoringStatus).toBe("DATA_STALE");
    expect(res.paperTradeTriggered).toBe(false);
  });

  it("3. Incomplete candle is rejected with WAITING_FOR_5M_CLOSE", () => {
    const { engine } = makeIsolatedStack();
    const res = engine.evaluateFiveMinuteBreakoutAndTriggerPaperTrade({
      symbol: "TESTINC",
      breakoutLevel: 835,
      consolidationLow: 809,
      consolidationHigh: 835,
      stopLossPrice: 809,
      targetPrice: 887,
      candles5m: [...prev20, { ...strongCandle, isComplete: false }],
      dataFreshness: "FRESH",
    });
    expect(res.monitoringStatus).toBe("WAITING_FOR_5M_CLOSE");
    expect(res.paperTradeTriggered).toBe(false);
  });

  it("4. Weak candle is rejected with WEAK_BREAKOUT", () => {
    const { engine } = makeIsolatedStack();
    const res = engine.evaluateFiveMinuteBreakoutAndTriggerPaperTrade({
      symbol: "TESTWEAK",
      breakoutLevel: 835,
      consolidationLow: 809,
      consolidationHigh: 835,
      stopLossPrice: 809,
      targetPrice: 887,
      candles5m: [
        ...prev20,
        { ...strongCandle, open: 835.5, high: 846, low: 834, close: 837 },
      ],
      dataFreshness: "FRESH",
    });
    expect(res.monitoringStatus).toBe("WEAK_BREAKOUT");
    expect(res.paperTradeTriggered).toBe(false);
  });

  it("5. Low-volume breakout is rejected with LOW_VOLUME_BREAKOUT", () => {
    const { engine } = makeIsolatedStack();
    const res = engine.evaluateFiveMinuteBreakoutAndTriggerPaperTrade({
      symbol: "TESTLOWVOL",
      breakoutLevel: 835,
      consolidationLow: 809,
      consolidationHigh: 835,
      stopLossPrice: 809,
      targetPrice: 887,
      candles5m: [...prev20, { ...strongCandle, volume: 11_000 }],
      dataFreshness: "FRESH",
    });
    expect(res.monitoringStatus).toBe("LOW_VOLUME_BREAKOUT");
    expect(res.paperTradeTriggered).toBe(false);
  });

  it("6. Overextended entry is rejected with OVEREXTENDED_ENTRY", () => {
    const { engine } = makeIsolatedStack();
    const res = engine.evaluateFiveMinuteBreakoutAndTriggerPaperTrade({
      symbol: "TESTOVER",
      breakoutLevel: 835,
      consolidationLow: 809,
      consolidationHigh: 835,
      stopLossPrice: 809,
      targetPrice: 887,
      candles5m: [...prev20, strongCandle],
      dataFreshness: "FRESH",
      validatedExecutionPrice: 877.05,
    });
    expect(res.monitoringStatus).toBe("OVEREXTENDED_ENTRY");
    expect(res.paperTradeTriggered).toBe(false);
  });

  it("7. Duplicate signal cannot create a second position", () => {
    const { engine, paperOps } = makeIsolatedStack();
    engine.updateAutomationControls({ autoPaperTradeEnabled: true });
    const base = {
      symbol: "TESTDUP",
      breakoutLevel: 835,
      consolidationLow: 809,
      consolidationHigh: 835,
      stopLossPrice: 809,
      targetPrice: 887,
      candles5m: [...prev20, strongCandle],
      dataFreshness: "FRESH" as const,
      validatedExecutionPrice: 839,
      referenceNowIso: "2026-12-03T06:00:05.000Z",
    };
    const r1 = engine.evaluateFiveMinuteBreakoutAndTriggerPaperTrade(base);
    const r2 = engine.evaluateFiveMinuteBreakoutAndTriggerPaperTrade(base);
    expect(r1.paperTradeTriggered).toBe(true);
    expect(r2.paperTradeTriggered).toBe(false);
    expect(r2.monitoringStatus).toBe("RISK_REJECTED");
    expect(paperOps.getOpenPositions()).toHaveLength(1);
  });

  it("8. Auto Paper Trading OFF blocks entry with AUTO_PAPER_TRADE_OFF", () => {
    const { engine } = makeIsolatedStack();
    engine.updateAutomationControls({ autoPaperTradeEnabled: false });
    const res = engine.evaluateFiveMinuteBreakoutAndTriggerPaperTrade({
      symbol: "TESTOFF",
      breakoutLevel: 835,
      consolidationLow: 809,
      consolidationHigh: 835,
      stopLossPrice: 809,
      targetPrice: 887,
      candles5m: [...prev20, strongCandle],
      dataFreshness: "FRESH",
      validatedExecutionPrice: 839,
      referenceNowIso: "2026-12-03T06:00:05.000Z",
    });
    expect(res.monitoringStatus).toBe("AUTO_PAPER_TRADE_OFF");
    expect(res.paperTradeTriggered).toBe(false);
  });

  it("9. Kill Switch active blocks paper trade creation", () => {
    const { engine, risk } = makeIsolatedStack();
    engine.updateAutomationControls({ autoPaperTradeEnabled: true });
    risk.triggerKillSwitch({
      reason: "Test Kill Switch",
      triggeredBy: "AUDIT",
      liquidateOpenPositions: false,
    });
    const res = engine.evaluateFiveMinuteBreakoutAndTriggerPaperTrade({
      symbol: "TESTKILL",
      breakoutLevel: 835,
      consolidationLow: 809,
      consolidationHigh: 835,
      stopLossPrice: 809,
      targetPrice: 887,
      candles5m: [...prev20, strongCandle],
      dataFreshness: "FRESH",
      validatedExecutionPrice: 839,
      referenceNowIso: "2026-12-03T06:00:05.000Z",
    });
    expect(res.paperTradeTriggered).toBe(false);
    expect(res.monitoringStatus).toBe("RISK_REJECTED");
  });

  it("10. Risk limit rejection (portfolio risk-at-stop limit reached) blocks entry", () => {
    const { engine, risk } = makeIsolatedStack();
    risk.updateRiskSettings({ maxTotalOpenPositionRiskInr: 5_000 });
    engine.updateAutomationControls({ autoPaperTradeEnabled: true });
    const first = engine.evaluateFiveMinuteBreakoutAndTriggerPaperTrade({
      symbol: "TESTRISK1",
      breakoutLevel: 835,
      consolidationLow: 809,
      consolidationHigh: 835,
      stopLossPrice: 809,
      targetPrice: 887,
      candles5m: [...prev20, strongCandle],
      dataFreshness: "FRESH",
      validatedExecutionPrice: 839,
      referenceNowIso: "2026-12-03T06:00:05.000Z",
    });
    expect(first.paperTradeTriggered).toBe(true);

    const second = engine.evaluateFiveMinuteBreakoutAndTriggerPaperTrade({
      symbol: "TESTRISK2",
      breakoutLevel: 835,
      consolidationLow: 809,
      consolidationHigh: 835,
      stopLossPrice: 809,
      targetPrice: 887,
      candles5m: [...prev20, strongCandle],
      dataFreshness: "FRESH",
      validatedExecutionPrice: 839,
      referenceNowIso: "2026-12-03T06:00:05.000Z",
    });
    expect(second.paperTradeTriggered).toBe(true);

    // Total portfolio open risk is now ₹4,980 / ₹5,000; third trade requires ₹30/share -> rejected!
    const res = engine.evaluateFiveMinuteBreakoutAndTriggerPaperTrade({
      symbol: "TESTRISK3",
      breakoutLevel: 835,
      consolidationLow: 809,
      consolidationHigh: 835,
      stopLossPrice: 809,
      targetPrice: 887,
      candles5m: [...prev20, strongCandle],
      dataFreshness: "FRESH",
      validatedExecutionPrice: 839,
      referenceNowIso: "2026-12-03T06:00:05.000Z",
    });
    expect(res.paperTradeTriggered).toBe(false);
    expect(res.monitoringStatus).toBe("RISK_REJECTED");
  });

  it("11. Missing/invalid mandatory SL/TP (stopLossPrice >= entryPrice) is rejected", () => {
    const { engine } = makeIsolatedStack();
    engine.updateAutomationControls({ autoPaperTradeEnabled: true });
    const res = engine.evaluateFiveMinuteBreakoutAndTriggerPaperTrade({
      symbol: "TESTNOSL",
      breakoutLevel: 835,
      consolidationLow: 809,
      consolidationHigh: 835,
      stopLossPrice: 850, // invalid for LONG (>= entry 839)
      targetPrice: 887,
      candles5m: [...prev20, strongCandle],
      dataFreshness: "FRESH",
      validatedExecutionPrice: 839,
      referenceNowIso: "2026-12-03T06:00:05.000Z",
    });
    expect(res.paperTradeTriggered).toBe(false);
    expect(res.monitoringStatus).toBe("RISK_REJECTED");
  });

  it("12. Scheduler observation-only enforcement prevents trades even with strong 5m breakout, restart, and retry", async () => {
    const { paperOps } = makeIsolatedStack();
    let attempts = 0;
    const sched = new FiveMinuteObservationScheduler({
      getEligibleSymbolsImpl: () => [{ symbol: "TESTSCHED", breakoutLevel: 835 }],
      evaluateMarketSessionImpl: () => ({
        status: "MARKET_OPEN",
        isMarketOpen: true,
        isTradingDay: true,
        canLabelScanAsLive: true,
        istTimestamp: "2026-12-03T11:30:15+05:30",
        istDate: "2026-12-03",
        istTime: "11:30:15",
        latestCompleted4hBlockSlot: "PREVIOUS_SESSION_PM_135M",
        reason: "Open",
      }),
      fetch5mCandlesImpl: async () => {
        attempts += 1;
        if (attempts === 1) throw new Error("Transient 503");
        return {
          candles5m: [...prev20, strongCandle],
          currentPrice: 839,
          lastTimestampIso: strongCandle.timestampIso,
          dataFreshness: "FRESH",
        };
      },
    });

    sched.start();
    const res1 = await sched.runCycle({
      nowMs: Date.parse("2026-12-03T06:00:15.000Z"),
    });
    sched.stop();
    sched.start();
    const res2 = await sched.runCycle({
      nowMs: Date.parse("2026-12-03T06:05:15.000Z"),
    });
    sched.stop();

    expect(res1.status.observationOnly).toBe(true);
    expect(res1.status.paperTradeExecutionDisabled).toBe(true);
    expect(res1.status.confirmed5mCount).toBe(1);
    expect(res2.status.duplicateSignalCount).toBe(1);
    expect(paperOps.getOpenPositions()).toHaveLength(0);
  });
});
