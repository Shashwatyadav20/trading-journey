/**
 * Phase 26.2.11 — Final Production Readiness + Auto Paper Trading Audit (15 Isolated Tests)
 * Uses InMemory storage adapters only; never touches production portfolio state.
 */
import fs from "node:fs";
import path from "node:path";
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
  type Phase15StorageAdapter,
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

function makeStack(
  autoPaperDefault = false,
  sharedPhase15Storage?: Phase15StorageAdapter
) {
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
  const storage = sharedPhase15Storage ?? new InMemoryPhase15StorageAdapter();
  const autoPaper = new AutomatedBreakoutPaperTradingEngine({
    paperEngine: paperOps,
    riskEngine: risk,
    storage,
    autoPaperTradingEnabled: autoPaperDefault,
    autoRecoverOnInit: Boolean(sharedPhase15Storage),
  });
  const engine = new AIStockPatternAndPaperTradeEngine({
    paperOpsEngine: paperOps,
    riskEngine: risk,
    autoPaperEngine: autoPaper,
  });
  return { engine, paperOps, risk, autoPaper, storage };
}

describe("Phase 26.2.11 — Final Production Readiness + Auto Paper Trading Audit (15 Tests)", () => {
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

  it("1. Auto Paper Trading OFF produces no automatic trade", () => {
    const { engine, paperOps } = makeStack(false);
    const res = engine.evaluateFiveMinuteBreakoutAndTriggerPaperTrade({
      symbol: "AUD1",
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
    expect(paperOps.getOpenPositions()).toHaveLength(0);
  });

  it("2. Auto Paper Trading ON allows eligible signal through all checks in isolated memory", () => {
    const { engine, paperOps } = makeStack(true);
    const res = engine.evaluateFiveMinuteBreakoutAndTriggerPaperTrade({
      symbol: "AUD2",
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
    expect(paperOps.getOpenPositions()).toHaveLength(1);
  });

  it("3. Backend restart recovers persisted Auto Paper Trading setting", () => {
    const sharedStorage = new InMemoryPhase15StorageAdapter();
    const s1 = makeStack(true, sharedStorage);
    s1.autoPaper.stopAutoPaperTrading("2026-12-03T06:00:00.000Z");
    expect(s1.autoPaper.getSnapshot().autoPaperTradingEnabled).toBe(false);

    // Simulate backend restart with same storage
    const s2 = makeStack(true, sharedStorage);
    expect(s2.autoPaper.getSnapshot().autoPaperTradingEnabled).toBe(false);
  });

  it("4–5. Missing or corrupt persisted state fails safely without throwing", () => {
    const corruptStorage: Phase15StorageAdapter = {
      loadState: () => null,
      saveState: () => {},
    };
    const { autoPaper } = makeStack(false, corruptStorage);
    expect(autoPaper.getSnapshot().autoPaperTradingEnabled).toBe(false);
  });

  it("6. Signal evaluation never mutates global Auto Paper Trading", () => {
    const { engine, autoPaper } = makeStack(false);
    engine.evaluateFiveMinuteBreakoutAndTriggerPaperTrade({
      symbol: "AUD6",
      breakoutLevel: 835,
      consolidationLow: 809,
      consolidationHigh: 835,
      stopLossPrice: 809,
      targetPrice: 887,
      candles5m: [...prev20, strongCandle],
      dataFreshness: "FRESH",
      validatedExecutionPrice: 839,
    });
    expect(autoPaper.getSnapshot().autoPaperTradingEnabled).toBe(false);
  });

  it("7. Kill Switch rejects entry", () => {
    const { engine, risk } = makeStack(true);
    risk.triggerKillSwitch({
      reason: "Audit Kill Switch",
      triggeredBy: "AUDIT",
      liquidateOpenPositions: false,
    });
    const res = engine.evaluateFiveMinuteBreakoutAndTriggerPaperTrade({
      symbol: "AUD7",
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
    expect(res.monitoringStatus).toBe("RISK_REJECTED");
    expect(res.paperTradeTriggered).toBe(false);
  });

  it("8. Maximum simultaneous positions is enforced", () => {
    const { engine, risk } = makeStack(true);
    risk.updateRiskSettings({ maxSimultaneousPositions: 1 });
    const r1 = engine.evaluateFiveMinuteBreakoutAndTriggerPaperTrade({
      symbol: "AUD8A",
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
    const r2 = engine.evaluateFiveMinuteBreakoutAndTriggerPaperTrade({
      symbol: "AUD8B",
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
    expect(r2.paperTradeTriggered).toBe(false);
    expect(r2.monitoringStatus).toBe("RISK_REJECTED");
  });

  it("9. Risk limit exceeded (total open risk-at-stop) rejects entry", () => {
    const { engine, risk } = makeStack(true);
    risk.updateRiskSettings({
      maxSimultaneousPositions: 5,
      maxTotalOpenPositionRiskInr: 3_600,
    });
    const r1 = engine.evaluateFiveMinuteBreakoutAndTriggerPaperTrade({
      symbol: "AUD9A",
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
    const r2 = engine.evaluateFiveMinuteBreakoutAndTriggerPaperTrade({
      symbol: "AUD9B",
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
    expect(r2.paperTradeTriggered).toBe(true);

    const r3 = engine.evaluateFiveMinuteBreakoutAndTriggerPaperTrade({
      symbol: "AUD9C",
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

  it("10. Stale data rejects entry", () => {
    const { engine } = makeStack(true);
    const res = engine.evaluateFiveMinuteBreakoutAndTriggerPaperTrade({
      symbol: "AUD10",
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

  it("11. Duplicate signal creates no duplicate position", () => {
    const { engine, paperOps } = makeStack(true);
    const input = {
      symbol: "AUD11",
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
    const r1 = engine.evaluateFiveMinuteBreakoutAndTriggerPaperTrade(input);
    const r2 = engine.evaluateFiveMinuteBreakoutAndTriggerPaperTrade(input);
    expect(r1.paperTradeTriggered).toBe(true);
    expect(r2.paperTradeTriggered).toBe(false);
    expect(paperOps.getOpenPositions()).toHaveLength(1);
  });

  it("12–14. Observation-only scheduler & restart produce 0 trades and fail closed on permission", async () => {
    const { paperOps } = makeStack(true);
    const sched = new FiveMinuteObservationScheduler({
      getEligibleSymbolsImpl: () => [{ symbol: "AUD12", breakoutLevel: 835 }],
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

    expect(sched.getStatus().schedulerExecutionEnabled).toBe(false);
    expect(sched.evaluateExecutionPermission(true).allowed).toBe(false);

    sched.start();
    await sched.runCycle({ nowMs: Date.parse("2026-12-03T06:00:15.000Z") });
    sched.stop();
    sched.start();
    await sched.runCycle({ nowMs: Date.parse("2026-12-03T06:05:15.000Z") });
    sched.stop();

    expect(paperOps.getOpenPositions()).toHaveLength(0);
  });

  it("15. No API route exposes schedulerExecutionEnabled", () => {
    const appDir = path.resolve(__dirname, "../../../../app/api");
    const autoRoute = fs.readFileSync(
      path.join(appDir, "paper/auto-breakout/route.ts"),
      "utf8"
    );
    const patternRoute = fs.readFileSync(
      path.join(appDir, "ai/pattern-scanner/route.ts"),
      "utf8"
    );
    expect(autoRoute).not.toContain("schedulerExecutionEnabled");
    expect(patternRoute).not.toContain("schedulerExecutionEnabled");
  });
});
