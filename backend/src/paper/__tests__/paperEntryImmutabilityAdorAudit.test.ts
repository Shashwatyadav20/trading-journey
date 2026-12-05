import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DailyRiskController } from "../../indian/risk/DailyRiskController";
import { DEFAULT_NIFTY_CONFIG } from "../../indian/config/niftyConfig";
import { BrokerSafetyLock } from "../../indian/security/BrokerSafetyLock";
import {
  AutomatedBreakoutPaperTradingEngine,
  InMemoryPhase15StorageAdapter,
} from "../AutomatedBreakoutPaperTradingEngine";
import {
  PaperTradingOperationsEngine,
  InMemoryPaperOperationsStorageAdapter,
} from "../PaperTradingOperationsEngine";
import {
  CentralizedRiskManagementEngine,
  InMemoryRiskStorageAdapter,
} from "../../risk/CentralizedRiskManagementEngine";
import { DedicatedPaperTradingDeskView } from "../../../../components/paper/DedicatedPaperTradingDeskView";

function createIsolatedEngines() {
  const dailyRisk = new DailyRiskController(DEFAULT_NIFTY_CONFIG);
  const safetyLock = new BrokerSafetyLock();
  const paperOpsEngine = new PaperTradingOperationsEngine({
    storage: new InMemoryPaperOperationsStorageAdapter(),
    riskController: dailyRisk,
    safetyLock,
    startingCapitalInr: 500_000,
    staleThresholdMs: 3_600_000,
    autoRecoverOnInit: false,
  });
  const riskEngine = new CentralizedRiskManagementEngine({
    storage: new InMemoryRiskStorageAdapter(),
    paperEngine: paperOpsEngine,
    dailyRiskController: dailyRisk,
    safetyLock,
    startingCapitalInr: 500_000,
    autoLoadOnInit: false,
  });
  const autoPaperEngine = new AutomatedBreakoutPaperTradingEngine({
    storage: new InMemoryPhase15StorageAdapter(),
    paperEngine: paperOpsEngine,
    riskEngine,
    autoPaperTradingEnabled: true,
    autoRecoverOnInit: false,
  });
  return { riskEngine, paperOpsEngine, autoPaperEngine };
}

describe("Paper Trade Entry Price Immutability & ADOR Audit Regression", () => {
  it("1. Keeps originalEntryPrice and entryPrice immutable across multiple currentPrice updates", () => {
    const { autoPaperEngine, paperOpsEngine } = createIsolatedEngines();

    const openRes = autoPaperEngine.processBreakoutSignalAutomatically(
      {
        signalId: "P20-BRK-ADOR-TEST-1",
        symbol: "ADOR",
        companyName: "Ador Welding Ltd",
        exchange: "NSE",
        sector: "Industrials",
        strategyName: "Strategy 03 4H Consolidation Breakout",
        side: "LONG",
        breakoutTriggerPrice: 1450,
        currentMarketPrice: 1468.7,
        executionPrice: 1468.7,
        entryPriceSource: "COMPLETED_BREAKOUT_CANDLE_CLOSE",
        confirmationTimestampIso: "2026-12-01T07:45:00.000Z",
        candleCompleted: true,
        volumeConfirmed: true,
        volumeRatio: 2.1,
        consolidationTier: "MEDIUM_CLEAN",
        consolidationRangePct: 5.84,
        consolidationLow: 1370,
        consolidationHigh: 1450,
        supportZoneLow: 1370,
        structuralStopLoss: 1370,
        strategyTargetPrice: 1666.1,
        dataFreshness: "FRESH",
        dataAgeSeconds: 10,
      },
      "2026-12-01T07:46:00.000Z"
    );

    expect(openRes.executed).toBe(true);
    const tradeId = openRes.openPosition!.tradeId;
    expect(openRes.openPosition!.entryPrice).toBe(1468.7);
    expect(openRes.openPosition!.originalEntryPrice).toBe(1468.7);
    expect(openRes.openPosition!.quantity).toBe(25);
    expect(openRes.openPosition!.allocatedCapitalInr).toBe(36717.5);

    // Feed multiple subsequent price ticks (both up and down, without hitting SL/TP)
    const ticks = [
      { price: 1482.5, ts: "2026-12-01T08:00:00.000Z" },
      { price: 1435.0, ts: "2026-12-01T08:15:00.000Z" },
      { price: 1510.25, ts: "2026-12-01T08:30:00.000Z" },
    ];
    for (const tick of ticks) {
      paperOpsEngine.processMarketPriceUpdate({
        symbol: "ADOR",
        price: tick.price,
        timestampIso: tick.ts,
        referenceNowIso: tick.ts,
      });
    }

    const enriched = autoPaperEngine
      .getEnrichedOpenPositions()
      .find((p) => p.tradeId === tradeId)!;
    expect(enriched.entryPrice).toBe(1468.7);
    expect(enriched.originalEntryPrice).toBe(1468.7);
    expect(enriched.currentMarketPrice).toBe(1510.25);
    expect(enriched.consolidationLow).toBe(1370);
    expect(enriched.consolidationHigh).toBe(1450);
    expect(enriched.breakoutTriggerPrice).toBe(1450);
    expect(enriched.breakoutTimestampIso).toBe("2026-12-01T07:45:00.000Z");
    expect(enriched.entryPriceSource).toBe("COMPLETED_BREAKOUT_CANDLE_CLOSE");
    expect(enriched.totalInvestedInr).toBe(36717.5);
    expect(enriched.stopLossPrice).toBe(1370);
    expect(enriched.targetPrice).toBe(1666.1);

    // Raw PaperPosition also preserves immutable originalEntryPrice
    const rawPos = paperOpsEngine
      .getOpenPositions()
      .find((p) => p.tradeId === tradeId)!;
    expect(rawPos.originalEntryPrice).toBe(1468.7);
    expect(rawPos.entryPrice).toBe(1468.7);
    expect(rawPos.currentPrice).toBe(1510.25);
  });

  it("2. Renders Entry Price, Current Price, Consolidation Zone, and Trigger independently in Paper Trading Desk UI", () => {
    const { autoPaperEngine, paperOpsEngine } = createIsolatedEngines();

    autoPaperEngine.processBreakoutSignalAutomatically(
      {
        signalId: "P20-BRK-ADOR-UI-1",
        symbol: "ADOR",
        companyName: "Ador Welding Ltd",
        exchange: "NSE",
        strategyName: "Strategy 03 4H Consolidation Breakout",
        side: "LONG",
        breakoutTriggerPrice: 1450,
        currentMarketPrice: 1468.7,
        executionPrice: 1468.7,
        entryPriceSource: "COMPLETED_BREAKOUT_CANDLE_CLOSE",
        confirmationTimestampIso: "2026-12-01T07:45:00.000Z",
        candleCompleted: true,
        volumeConfirmed: true,
        consolidationLow: 1370,
        consolidationHigh: 1450,
        structuralStopLoss: 1370,
        strategyTargetPrice: 1666.1,
        dataFreshness: "FRESH",
      },
      "2026-12-01T07:46:00.000Z"
    );

    paperOpsEngine.processMarketPriceUpdate({
      symbol: "ADOR",
      price: 1495.0,
      timestampIso: "2026-12-01T08:10:00.000Z",
      referenceNowIso: "2026-12-01T08:10:00.000Z",
    });

    const snap = autoPaperEngine.getSnapshot();
    const html = renderToStaticMarkup(
      React.createElement(DedicatedPaperTradingDeskView, {
        initialSnapshot: snap,
      })
    );

    expect(html).toContain("ADOR");
    expect(html).toContain("1,468.70");
    expect(html).toContain("1,495.00");
    expect(html).toContain("Consolidation Zone:");
    expect(html).toContain("1,370.00");
    expect(html).toContain("1,450.00");
    expect(html).toContain("COMPLETED_BREAKOUT_CANDLE_CLOSE");
  });
});
