/**
 * Phase 26.2.10 — Paper Execution Safety Blocker Remediation Tests (12 Isolated Fixtures)
 * Uses InMemory storage adapters only; never touches production portfolio state.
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

function makeIsolatedStack(autoPaperDefault = false) {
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
    autoPaperTradingEnabled: autoPaperDefault,
    autoRecoverOnInit: false,
  });
  const engine = new AIStockPatternAndPaperTradeEngine({
    paperOpsEngine: paperOps,
    riskEngine: risk,
    autoPaperEngine: autoPaper,
  });
  return { engine, paperOps, risk, autoPaper };
}

describe("Phase 26.2.10 — Safety Blocker Remediation (12 Fixtures)", () => {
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

  it("1. Auto Paper Trading OFF remains OFF after signal evaluation (never silently enabled)", () => {
    const { engine, autoPaper } = makeIsolatedStack(false);
    expect(autoPaper.getSnapshot().autoPaperTradingEnabled).toBe(false);

    const res = engine.evaluateFiveMinuteBreakoutAndTriggerPaperTrade({
      symbol: "TESTBL1",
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
    expect(autoPaper.getSnapshot().autoPaperTradingEnabled).toBe(false);
  });

  it("2. Auto Paper Trading ON does not independently authorize scheduler execution", () => {
    const sched = new FiveMinuteObservationScheduler();
    expect(sched.getStatus().schedulerExecutionEnabled).toBe(false);
    const perm = sched.evaluateExecutionPermission(true);
    expect(perm.allowed).toBe(false);
    expect(perm.reason).toContain("SCHEDULER_EXECUTION_DISABLED");
  });

  it("3. Scheduler execution permission missing or invalid string fails closed", () => {
    const schedMissing = new FiveMinuteObservationScheduler({});
    const schedInvalid = new FiveMinuteObservationScheduler({
      schedulerExecutionEnabled: "true" as unknown,
    });
    expect(schedMissing.getStatus().schedulerExecutionEnabled).toBe(false);
    expect(schedInvalid.getStatus().schedulerExecutionEnabled).toBe(false);
    expect(schedMissing.evaluateExecutionPermission(true).allowed).toBe(false);
    expect(schedInvalid.evaluateExecutionPermission(true).allowed).toBe(false);
  });

  it("4. Scheduler execution permission false is rejected", () => {
    const sched = new FiveMinuteObservationScheduler({
      schedulerExecutionEnabled: false,
    });
    const perm = sched.evaluateExecutionPermission(true);
    expect(perm.allowed).toBe(false);
    expect(perm.reason).toContain("SCHEDULER_EXECUTION_DISABLED");
  });

  it("5. Scheduler execution permission true but Auto Paper Trading false is rejected", () => {
    const sched = new FiveMinuteObservationScheduler({
      schedulerExecutionEnabled: true,
    });
    const perm = sched.evaluateExecutionPermission(false);
    expect(perm.allowed).toBe(false);
    expect(perm.reason).toContain("AUTO_PAPER_TRADE_OFF");
  });

  it("6. Both permissions true proceeds to risk validation in isolated engine while scheduler stays observation-only", () => {
    const sched = new FiveMinuteObservationScheduler({
      schedulerExecutionEnabled: true,
    });
    expect(sched.evaluateExecutionPermission(true).reason).toContain(
      "OBSERVATION_ONLY_ENFORCED"
    );

    const { engine } = makeIsolatedStack(true);
    const res = engine.evaluateFiveMinuteBreakoutAndTriggerPaperTrade({
      symbol: "TESTBL6",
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
    expect(res.monitoringStatus).toBe("PAPER_TRADE_CREATED");
    expect(res.paperTradeTriggered).toBe(true);
  });

  it("7–8. Enforces configured maxSimultaneousPositions (below allows, at limit rejects)", () => {
    const { engine, risk, paperOps } = makeIsolatedStack(true);
    risk.updateRiskSettings({ maxSimultaneousPositions: 1 });

    // Below max (0 < 1) -> allowed
    const first = engine.evaluateFiveMinuteBreakoutAndTriggerPaperTrade({
      symbol: "TESTMAX1",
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
    expect(paperOps.getOpenPositions()).toHaveLength(1);

    // At max (1 >= 1) -> rejected with MAX_SIMULTANEOUS_POSITIONS_EXCEEDED
    const second = engine.evaluateFiveMinuteBreakoutAndTriggerPaperTrade({
      symbol: "TESTMAX2",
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
    expect(second.paperTradeTriggered).toBe(false);
    expect(second.monitoringStatus).toBe("RISK_REJECTED");
    expect(paperOps.getOpenPositions()).toHaveLength(1);
  });

  it("9. Kill Switch still blocks execution", () => {
    const { engine, risk } = makeIsolatedStack(true);
    risk.triggerKillSwitch({
      reason: "Remediation Test Kill Switch",
      triggeredBy: "AUDIT",
      liquidateOpenPositions: false,
    });
    const res = engine.evaluateFiveMinuteBreakoutAndTriggerPaperTrade({
      symbol: "TESTKS",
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

  it("10. Risk-at-stop limit still blocks execution", () => {
    const { engine, risk } = makeIsolatedStack(true);
    risk.updateRiskSettings({
      maxSimultaneousPositions: 5,
      maxTotalOpenPositionRiskInr: 4_000,
    });
    const r1 = engine.evaluateFiveMinuteBreakoutAndTriggerPaperTrade({
      symbol: "TESTRS1",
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
    expect(r1.paperTradeTriggered).toBe(true);

    const r2 = engine.evaluateFiveMinuteBreakoutAndTriggerPaperTrade({
      symbol: "TESTRS2",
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
    expect(r2.paperTradeTriggered).toBe(true);

    const r3 = engine.evaluateFiveMinuteBreakoutAndTriggerPaperTrade({
      symbol: "TESTRS3",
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
    expect(r3.paperTradeTriggered).toBe(false);
    expect(r3.monitoringStatus).toBe("RISK_REJECTED");
  });

  it("11–12. Observation-only scheduler creates zero trades across repeated cycles and restarts without mutating state", async () => {
    const { paperOps, risk, autoPaper } = makeIsolatedStack(true);
    const sched = new FiveMinuteObservationScheduler({
      getEligibleSymbolsImpl: () => [{ symbol: "TESTOBS", breakoutLevel: 835 }],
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
      fetch5mCandlesImpl: async () => ({
        candles5m: [...prev20, strongCandle],
        currentPrice: 839,
        lastTimestampIso: strongCandle.timestampIso,
        dataFreshness: "FRESH",
      }),
    });

    sched.start();
    await sched.runCycle({ nowMs: Date.parse("2026-12-03T06:00:15.000Z") });
    sched.stop();
    sched.start();
    await sched.runCycle({ nowMs: Date.parse("2026-12-03T06:05:15.000Z") });
    sched.stop();

    expect(paperOps.getOpenPositions()).toHaveLength(0);
    expect(autoPaper.getSnapshot().autoPaperTradingEnabled).toBe(true);
    expect(risk.getSnapshot().killSwitch.isActive).toBe(false);
  });
});
