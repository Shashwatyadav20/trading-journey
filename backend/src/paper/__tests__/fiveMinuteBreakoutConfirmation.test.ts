/**
 * Additional Requirement & Phase 26.2 — 5-Minute Strong Breakout Confirmation Tests
 */
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  evaluateFiveMinuteStrongBreakout,
  type FiveMinuteOhlcvCandle,
} from "../../ai/breakout/FiveMinuteBreakoutConfirmation";
import { AIStockPatternAndPaperTradeEngine } from "../../ai/breakout/AIStockPatternAndPaperTradeEngine";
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
import { DedicatedPaperTradingDeskView } from "../../../../components/paper/DedicatedPaperTradingDeskView";

function makePrev20Bars(basePrice = 831): FiveMinuteOhlcvCandle[] {
  const startMs = Date.parse("2026-12-03T04:00:00.000Z");
  const out: FiveMinuteOhlcvCandle[] = [];
  for (let i = 0; i < 20; i++) {
    out.push({
      timestampIso: new Date(startMs + i * 5 * 60_000).toISOString(),
      open: basePrice - 1,
      high: basePrice + 2,
      low: basePrice - 2,
      close: basePrice + 0.5,
      volume: 10_000,
      isComplete: true,
    });
  }
  return out;
}

function makeEngine() {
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
  return { engine, paperOps, autoPaper };
}

describe("5-Minute Strong Breakout Confirmation & Phase 26.2 Audit", () => {
  const prev20 = makePrev20Bars(831);
  const strongCandle: FiveMinuteOhlcvCandle = {
    timestampIso: "2026-12-03T06:00:00.000Z",
    open: 833,
    high: 840,
    low: 832,
    close: 839, // body=6/8=75% (>=50%), upperDist=1/8=12.5% (<=25%), >835
    volume: 20_000, // 2.0x prev20 avg (10,000) >= 1.5x
    isComplete: true,
  };

  it("1. Strong 5m breakout confirms BREAKOUT_CONFIRMED_5M and creates paper trade at validated execution price", () => {
    const { engine, paperOps } = makeEngine();
    engine.updateAutomationControls({ autoPaperTradeEnabled: true });

    const res = engine.evaluateFiveMinuteBreakoutAndTriggerPaperTrade({
      symbol: "FORTIS",
      companyName: "Fortis Healthcare Ltd",
      breakoutLevel: 835,
      consolidationLow: 809,
      consolidationHigh: 835,
      stopLossPrice: 809,
      targetPrice: 887,
      candles5m: [...prev20, strongCandle],
      dataFreshness: "FRESH",
      validatedExecutionPrice: 839.5, // differs from 835 breakoutLevel
      referenceNowIso: "2026-12-03T06:00:05.000Z",
    });

    expect(res.evaluation.confirmed5m).toBe(true);
    expect(res.evaluation.confirmationStatus).toBe("BREAKOUT_CONFIRMED_5M");
    expect(res.monitoringStatus).toBe("PAPER_TRADE_CREATED");
    expect(res.paperTradeTriggered).toBe(true);
    expect(res.paperTradeId).toBeTruthy();
    expect(res.signalId).toContain("SIG-5M-FORTIS-");

    const pos = paperOps.getOpenPositions().find((p) => p.symbol === "FORTIS");
    expect(pos).toBeDefined();
    expect(pos?.entryPrice).toBe(839.5); // next available validated execution price, not 835
    expect(pos?.stopLossPrice).toBe(809);
    expect(pos?.targetPrice).toBe(887);
  });

  it("2. Rejects weak breakout candle (body < 50% or close not in upper 25%)", () => {
    const weakCandle: FiveMinuteOhlcvCandle = {
      timestampIso: "2026-12-03T06:00:00.000Z",
      open: 835.5,
      high: 846,
      low: 834,
      close: 837, // body=1.5/12=12.5% < 50%, upperDist=9/12=75% > 25%
      volume: 20_000,
      isComplete: true,
    };
    const res = evaluateFiveMinuteStrongBreakout({
      symbol: "FORTIS",
      breakoutLevel: 835,
      candles5m: [...prev20, weakCandle],
      dataFreshness: "FRESH",
    });
    expect(res.confirmed5m).toBe(false);
    expect(res.monitoringStatus).toBe("WEAK_BREAKOUT");
  });

  it("3. Rejects wick crossing breakout level without close confirmation (BREAKOUT_LEVEL_TOUCHED)", () => {
    const wickCandle: FiveMinuteOhlcvCandle = {
      timestampIso: "2026-12-03T06:00:00.000Z",
      open: 831,
      high: 837,
      low: 830,
      close: 834, // closed below 835
      volume: 22_000,
      isComplete: true,
    };
    const res = evaluateFiveMinuteStrongBreakout({
      symbol: "FORTIS",
      breakoutLevel: 835,
      candles5m: [...prev20, wickCandle],
      dataFreshness: "FRESH",
    });
    expect(res.confirmed5m).toBe(false);
    expect(res.monitoringStatus).toBe("BREAKOUT_LEVEL_TOUCHED");
  });

  it("4. Rejects low-volume breakout (< 1.5x 20-bar average) as LOW_VOLUME_BREAKOUT", () => {
    const lowVolCandle: FiveMinuteOhlcvCandle = {
      ...strongCandle,
      volume: 12_000, // 1.2x < 1.5x
    };
    const res = evaluateFiveMinuteStrongBreakout({
      symbol: "FORTIS",
      breakoutLevel: 835,
      candles5m: [...prev20, lowVolCandle],
      dataFreshness: "FRESH",
    });
    expect(res.confirmed5m).toBe(false);
    expect(res.monitoringStatus).toBe("LOW_VOLUME_BREAKOUT");
  });

  it("5. Incomplete 5m candle never triggers entry (WAITING_FOR_5M_CLOSE)", () => {
    const incompleteCandle: FiveMinuteOhlcvCandle = {
      ...strongCandle,
      isComplete: false,
    };
    const res = evaluateFiveMinuteStrongBreakout({
      symbol: "FORTIS",
      breakoutLevel: 835,
      candles5m: [...prev20, incompleteCandle],
      dataFreshness: "FRESH",
    });
    expect(res.confirmed5m).toBe(false);
    expect(res.monitoringStatus).toBe("WAITING_FOR_5M_CLOSE");
  });

  it("6. Stale market data is rejected with DATA_STALE", () => {
    const res = evaluateFiveMinuteStrongBreakout({
      symbol: "FORTIS",
      breakoutLevel: 835,
      candles5m: [...prev20, strongCandle],
      dataFreshness: "STALE",
    });
    expect(res.confirmed5m).toBe(false);
    expect(res.monitoringStatus).toBe("DATA_STALE");
  });

  it("7. Overextended entry is rejected with OVEREXTENDED_ENTRY", () => {
    const res = evaluateFiveMinuteStrongBreakout({
      symbol: "FORTIS",
      breakoutLevel: 835,
      candles5m: [...prev20, strongCandle],
      dataFreshness: "FRESH",
      executionPrice: 877.05, // +5.04% above 835 > 2.5%
    });
    expect(res.confirmed5m).toBe(true);
    expect(res.confirmationStatus).toBe("BREAKOUT_CONFIRMED_5M");
    expect(res.monitoringStatus).toBe("OVEREXTENDED_ENTRY");
  });

  it("8. Duplicate breakout event and AUTO_PAPER_TRADE_OFF and WAITING_FOR_BREAKOUT statuses work cleanly", () => {
    const { engine, paperOps } = makeEngine();
    engine.updateAutomationControls({ autoPaperTradeEnabled: false });

    const offRes = engine.evaluateFiveMinuteBreakoutAndTriggerPaperTrade({
      symbol: "FORTIS",
      breakoutLevel: 835,
      consolidationLow: 809,
      consolidationHigh: 835,
      stopLossPrice: 809,
      targetPrice: 887,
      candles5m: [...prev20, strongCandle],
      dataFreshness: "FRESH",
      validatedExecutionPrice: 839,
    });
    expect(offRes.monitoringStatus).toBe("AUTO_PAPER_TRADE_OFF");
    expect(offRes.paperTradeTriggered).toBe(false);

    engine.updateAutomationControls({ autoPaperTradeEnabled: true });
    const first = engine.evaluateFiveMinuteBreakoutAndTriggerPaperTrade({
      symbol: "FORTIS",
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

    const dup = engine.evaluateFiveMinuteBreakoutAndTriggerPaperTrade({
      symbol: "FORTIS",
      breakoutLevel: 835,
      consolidationLow: 809,
      consolidationHigh: 835,
      stopLossPrice: 809,
      targetPrice: 887,
      candles5m: [...prev20, strongCandle],
      dataFreshness: "FRESH",
      validatedExecutionPrice: 840,
      referenceNowIso: "2026-12-03T06:00:10.000Z",
    });
    expect(dup.paperTradeTriggered).toBe(false);
    expect(dup.monitoringStatus).toBe("RISK_REJECTED");
    expect(paperOps.getOpenPositions().filter((p) => p.symbol === "FORTIS")).toHaveLength(1);

    const waiting = evaluateFiveMinuteStrongBreakout({
      symbol: "BEL",
      breakoutLevel: 450,
      candles5m: [...prev20, { ...strongCandle, open: 430, high: 435, low: 429, close: 434 }],
      dataFreshness: "FRESH",
    });
    expect(waiting.monitoringStatus).toBe("WAITING_FOR_BREAKOUT");
  });

  it("9. End-to-end live 5m provider -> confirmation -> risk -> paper trade -> Paper Trading Desk & provider-failure safety", async () => {
    const { engine, autoPaper } = makeEngine();
    engine.updateAutomationControls({ autoPaperTradeEnabled: true });

    // Provider failure: must return DATA_STALE and zero fabricated prices/trades
    const failRes = await engine.evaluateLiveFiveMinuteBreakoutAsync({
      symbol: "FORTIS",
      breakoutLevel: 835,
      consolidationLow: 809,
      consolidationHigh: 835,
      stopLossPrice: 809,
      targetPrice: 887,
      fetch5mCandlesImpl: async () => {
        throw new Error("Yahoo Finance 5m HTTP 503");
      },
    });
    expect(failRes.monitoringStatus).toBe("DATA_STALE");
    expect(failRes.paperTradeTriggered).toBe(false);
    expect(failRes.evaluation.executionPrice).toBeNull();

    // End-to-end controlled signal with exact non-rounded breakoutLevel 835.60 & validatedExecutionPrice 839.25
    const e2eRes = await engine.evaluateLiveFiveMinuteBreakoutAsync({
      symbol: "FORTIS",
      companyName: "Fortis Healthcare Ltd",
      breakoutLevel: 835.6,
      consolidationLow: 809,
      consolidationHigh: 835.6,
      stopLossPrice: 809,
      targetPrice: 887,
      referenceNowIso: "2026-12-03T06:00:05.000Z",
      fetch5mCandlesImpl: async () => ({
        candles5m: [...prev20, strongCandle],
        currentPrice: 839.25,
        lastTimestampIso: strongCandle.timestampIso,
        dataFreshness: "FRESH",
      }),
    });

    expect(e2eRes.evaluation.breakoutLevel).toBe(835.6);
    expect(e2eRes.monitoringStatus).toBe("PAPER_TRADE_CREATED");
    expect(e2eRes.paperTradeTriggered).toBe(true);

    const deskSnap = autoPaper.getSnapshot("2026-12-03T06:00:05.000Z");
    const pos = deskSnap.openPaperPositions.find((p) => p.symbol === "FORTIS");
    expect(pos).toBeDefined();
    expect(pos?.entryPrice).toBe(839.25);
    expect(pos?.breakoutTriggerPrice).toBe(835.6);

    const deskHtml = renderToStaticMarkup(
      React.createElement(DedicatedPaperTradingDeskView, {
        initialSnapshot: deskSnap,
        enableLiveStream: false,
      })
    );
    expect(deskHtml).toContain('data-testid="phase22-open-row-FORTIS"');
    expect(deskHtml).toContain("839.25");
  });
});
