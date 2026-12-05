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
import { LivePaperMarketFeedService } from "../LivePaperMarketFeedService";
import { DedicatedPaperTradingDeskView } from "../../../../components/paper/DedicatedPaperTradingDeskView";

function createIsolatedStack() {
  const dailyRisk = new DailyRiskController(DEFAULT_NIFTY_CONFIG);
  const safetyLock = new BrokerSafetyLock();
  const paperOpsEngine = new PaperTradingOperationsEngine({
    storage: new InMemoryPaperOperationsStorageAdapter(),
    riskController: dailyRisk,
    safetyLock,
    startingCapitalInr: 500_000,
    staleThresholdMs: 300_000, // 300 seconds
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
  return { dailyRisk, paperOpsEngine, riskEngine, autoPaperEngine };
}

describe("Phase 25 — Live Paper Trading Dashboard + Real-Time P&L Engine", () => {
  it("1–2. Computes exact ADOR LONG losing (-₹392.50 / -1.07%) and LONG profitable P&L on live updates", () => {
    const { autoPaperEngine, paperOpsEngine } = createIsolatedStack();

    const openRes = autoPaperEngine.processBreakoutSignalAutomatically(
      {
        signalId: "P25-ADOR-1",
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
        consolidationLow: 1370,
        consolidationHigh: 1450,
        structuralStopLoss: 1370,
        strategyTargetPrice: 1666.1,
        dataFreshness: "FRESH",
      },
      "2026-12-01T07:46:00.000Z"
    );
    expect(openRes.executed).toBe(true);
    expect(openRes.openPosition!.quantity).toBe(25);

    // ADOR losing tick: ₹1,453.00 -> (1453 - 1468.7) * 25 = -₹392.50 (-1.07%)
    paperOpsEngine.processMarketPriceUpdate({
      symbol: "ADOR",
      price: 1453.0,
      timestampIso: "2026-12-01T08:00:00.000Z",
      referenceNowIso: "2026-12-01T08:00:00.000Z",
    });
    let pos = autoPaperEngine.getEnrichedOpenPositions()[0];
    expect(pos.unrealizedPnlInr).toBe(-392.5);
    expect(pos.unrealizedPnlPct).toBe(-1.07);
    expect(pos.entryPrice).toBe(1468.7);
    expect(pos.originalEntryPrice).toBe(1468.7);

    // Render UI and verify -₹392.50 and -1.07% appear
    const htmlLoss = renderToStaticMarkup(
      React.createElement(DedicatedPaperTradingDeskView, {
        initialSnapshot: autoPaperEngine.getSnapshot(),
      })
    );
    expect(htmlLoss).toContain("392.50");
    expect(htmlLoss).toContain("-1.07%");
    expect(htmlLoss).toContain("1,453.00");

    // ADOR profitable tick: ₹1,508.70 -> (1508.7 - 1468.7) * 25 = +₹1,000.00 (+2.72%)
    paperOpsEngine.processMarketPriceUpdate({
      symbol: "ADOR",
      price: 1508.7,
      timestampIso: "2026-12-01T08:02:00.000Z",
      referenceNowIso: "2026-12-01T08:02:00.000Z",
    });
    pos = autoPaperEngine.getEnrichedOpenPositions()[0];
    expect(pos.unrealizedPnlInr).toBe(1000);
    expect(pos.unrealizedPnlPct).toBe(2.72);
  });

  it("3–4. Handles SHORT profitable and SHORT losing real-time P&L accurately", () => {
    const { paperOpsEngine } = createIsolatedStack();
    const pos = paperOpsEngine.executePaperSignalEntry({
      signalId: "P25-SHORT-1",
      symbol: "SBIN",
      companyName: "State Bank of India",
      strategy: "Strategy 03 4H Short",
      side: "SHORT",
      entryPrice: 800,
      stopLossPrice: 820,
      targetPrice: 760,
      quantity: 50,
      dataTimestampIso: "2026-12-01T09:30:00.000Z",
      nowIso: "2026-12-01T09:30:00.000Z",
    });
    expect(pos.side).toBe("SHORT");

    // Price drops to 785 -> (800 - 785) * 50 = +₹750 (+1.88%)
    paperOpsEngine.processMarketPriceUpdate({
      symbol: "SBIN",
      price: 785,
      timestampIso: "2026-12-01T09:31:00.000Z",
      referenceNowIso: "2026-12-01T09:31:00.000Z",
    });
    let updated = paperOpsEngine.getPositionById(pos.tradeId)!;
    expect(updated.unrealizedPnlInr).toBe(750);
    expect(updated.unrealizedPnlPct).toBe(1.88);

    // Price rises to 810 -> (800 - 810) * 50 = -₹500 (-1.25%)
    paperOpsEngine.processMarketPriceUpdate({
      symbol: "SBIN",
      price: 810,
      timestampIso: "2026-12-01T09:32:00.000Z",
      referenceNowIso: "2026-12-01T09:32:00.000Z",
    });
    updated = paperOpsEngine.getPositionById(pos.tradeId)!;
    expect(updated.unrealizedPnlInr).toBe(-500);
    expect(updated.unrealizedPnlPct).toBe(-1.25);
  });

  it("5–7. Syncs multiple simultaneous trades without duplicate subscriptions, handles disconnection & reconnection", async () => {
    const { autoPaperEngine } = createIsolatedStack();
    autoPaperEngine.processBreakoutSignalAutomatically(
      {
        signalId: "P25-MULTI-1",
        symbol: "INFY",
        companyName: "Infosys Ltd",
        sector: "IT",
        side: "LONG",
        breakoutTriggerPrice: 1500,
        currentMarketPrice: 1510,
        executionPrice: 1510,
        confirmationTimestampIso: "2026-12-01T09:30:00.000Z",
        candleCompleted: true,
        volumeConfirmed: true,
        structuralStopLoss: 1480,
        strategyTargetPrice: 1570,
        dataFreshness: "FRESH",
      },
      "2026-12-01T09:30:05.000Z"
    );
    autoPaperEngine.processBreakoutSignalAutomatically(
      {
        signalId: "P25-MULTI-2",
        symbol: "TCS",
        companyName: "Tata Consultancy Services",
        sector: "IT",
        side: "LONG",
        breakoutTriggerPrice: 3900,
        currentMarketPrice: 3920,
        executionPrice: 3920,
        confirmationTimestampIso: "2026-12-01T09:30:00.000Z",
        candleCompleted: true,
        volumeConfirmed: true,
        structuralStopLoss: 3850,
        strategyTargetPrice: 4060,
        dataFreshness: "FRESH",
      },
      "2026-12-01T09:30:06.000Z"
    );

    // Duplicate signal must be rejected
    const dup = autoPaperEngine.processBreakoutSignalAutomatically(
      {
        signalId: "P25-MULTI-1",
        symbol: "INFY",
        companyName: "Infosys Ltd",
        sector: "IT",
        side: "LONG",
        breakoutTriggerPrice: 1500,
        currentMarketPrice: 1515,
        executionPrice: 1515,
        confirmationTimestampIso: "2026-12-01T09:30:00.000Z",
        candleCompleted: true,
        volumeConfirmed: true,
        structuralStopLoss: 1480,
        strategyTargetPrice: 1570,
        dataFreshness: "FRESH",
      },
      "2026-12-01T09:30:10.000Z"
    );
    expect(dup.executed).toBe(false);

    const nowIso = new Date().toISOString();
    let disconnectMode = false;
    const fetchedCalls: string[] = [];
    const feed = new LivePaperMarketFeedService({
      autoPaperEngine,
      quoteFetcher: async (sym) => {
        fetchedCalls.push(sym);
        if (disconnectMode) {
          throw new Error("Simulated WebSocket / Feed Disconnect");
        }
        return {
          symbol: sym,
          price: sym === "INFY" ? 1525 : 3950,
          timestampIso: nowIso,
          intradayPoints: [
            { timestampIso: nowIso, price: sym === "INFY" ? 1510 : 3920 },
            { timestampIso: nowIso, price: sym === "INFY" ? 1525 : 3950 },
          ],
          source: "TEST_FEED",
        };
      },
    });

    // Connected sync updates both positions once (no duplicate subscriptions)
    expect(feed.getSubscribedSymbols()).toEqual(["TCS", "INFY"]);
    const sync1 = await feed.syncOpenPositionsLivePrices({
      minIntervalMs: 0,
      referenceNowIso: nowIso,
    });
    expect(sync1.connectionStatus).toBe("CONNECTED");
    expect(sync1.syncedSymbols).toEqual(["TCS", "INFY"]);
    expect(fetchedCalls).toEqual(["TCS", "INFY"]);

    // Disconnection preserves lastReliablePrice and marks DISCONNECTED / DATA_UNAVAILABLE
    disconnectMode = true;
    const syncDisc = await feed.syncOpenPositionsLivePrices({
      minIntervalMs: 0,
      referenceNowIso: nowIso,
    });
    expect(syncDisc.connectionStatus).toBe("DISCONNECTED");
    expect(
      autoPaperEngine
        .getEnrichedOpenPositions()
        .every((p) => p.dataFreshness === "DATA_UNAVAILABLE" && p.lastReliablePrice > 0)
    ).toBe(true);

    // Reconnection restores CONNECTED / FRESH
    disconnectMode = false;
    const syncRec = await feed.syncOpenPositionsLivePrices({
      minIntervalMs: 0,
      referenceNowIso: nowIso,
    });
    expect(syncRec.connectionStatus).toBe("CONNECTED");
    expect(
      autoPaperEngine.getEnrichedOpenPositions().every((p) => p.dataFreshness === "FRESH")
    ).toBe(true);
  });

  it("8–10. Detects 300s staleness on reads and moves SL/TP exits cleanly to Closed Trades with separated Realized vs Unrealized P&L", () => {
    const { autoPaperEngine, paperOpsEngine } = createIsolatedStack();
    autoPaperEngine.processBreakoutSignalAutomatically(
      {
        signalId: "P25-STALE-TP-1",
        symbol: "BEL",
        companyName: "Bharat Electronics Ltd",
        sector: "DEFENSE",
        side: "LONG",
        breakoutTriggerPrice: 100,
        currentMarketPrice: 101,
        executionPrice: 101,
        confirmationTimestampIso: "2026-12-01T10:00:00.000Z",
        candleCompleted: true,
        volumeConfirmed: true,
        structuralStopLoss: 99,
        strategyTargetPrice: 105,
        dataFreshness: "FRESH",
      },
      "2026-12-01T10:00:05.000Z"
    );

    // 301 seconds later without a tick -> getOpenPositions marks DATA_STALE
    const staleOpen = paperOpsEngine.getOpenPositions("2026-12-01T10:05:06.000Z");
    expect(staleOpen[0].dataFreshness).toBe("DATA_STALE");
    expect(staleOpen[0].dataWarningReason).toContain("300s");

    // Target hit at ₹105 -> moves to Closed History, Realized P&L updated, Unrealized P&L = 0
    const exitTs = new Date().toISOString();
    autoPaperEngine.monitorPositionMarketUpdate({
      symbol: "BEL",
      price: 105,
      timestampIso: exitTs,
      referenceNowIso: exitTs,
    });
    const snap = autoPaperEngine.getSnapshot();
    expect(snap.openPaperPositions.length).toBe(0);
    expect(snap.tradeHistory.length).toBe(1);
    expect(snap.performance.realizedPnlInr).toBeGreaterThan(0);
    expect(snap.performance.unrealizedPnlInr).toBe(0);
  });
});
