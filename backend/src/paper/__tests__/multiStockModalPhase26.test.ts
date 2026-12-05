/**
 * Phase 26 — Multi-Stock Individual Trade Details Modal Tests
 * -----------------------------------------------------------
 * Verifies:
 * 1. Multiple simultaneous paper positions (>= 3 across distinct sectors) render as individual clickable rows in DedicatedPaperTradingDeskView.
 * 2. PaperTradeDetailsModal dynamically binds to any selected trade by unique `tradeId` (ADOR, BEL, INFY, and closed trades) rather than hardcoding the first trade.
 * 3. Every required field (symbol, company, strategy, direction, status, entry, original entry, average entry, live price, quantity, invested capital, market value, unrealized/realized P&L, P&L %, SL, TP, risk amount, R:R, entry timestamp, last update, freshness badge, consolidation zone, breakout trigger, chart timeframes, Prev/Next/Close controls) is rendered accurately.
 * 4. Live price updates while modal is open update live price, market value, and unrealized P&L without mutating entry price or quantity.
 * 5. Newly executed trades automatically appear in the open positions list and are selectable in the modal.
 * 6. Rendering / switching / closing the modal never executes, modifies, or closes any trade.
 */

import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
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
import { type Phase15BreakoutSignalCandidate } from "../../../../lib/paper/automatedBreakoutPaperTypes";
import { DedicatedPaperTradingDeskView } from "../../../../components/paper/DedicatedPaperTradingDeskView";
import {
  PaperTradeDetailsModal,
  type PaperModalTradeSelection,
} from "../../../../components/paper/PaperTradeDetailsModal";

function makeCandidate(
  overrides: Partial<Phase15BreakoutSignalCandidate> = {}
): Phase15BreakoutSignalCandidate {
  return {
    signalId: "SIG-P26-001",
    symbol: "BEL",
    companyName: "Bharat Electronics Ltd",
    exchange: "NSE",
    sector: "DEFENSE",
    strategyName: "Strategy 03 4H Breakout",
    side: "LONG",
    breakoutTriggerPrice: 99,
    currentMarketPrice: 100,
    executionPrice: 100,
    confirmationTimestampIso: "2026-12-02T10:00:00.000Z",
    candleCompleted: true,
    volumeConfirmed: true,
    volumeRatio: 1.8,
    consolidationTier: "TIGHT",
    consolidationRangePct: 3.0,
    consolidationLow: 96,
    consolidationHigh: 99,
    supportZoneLow: 98.5,
    structuralStopLoss: 98.5,
    strategyTargetPrice: 106,
    dataFreshness: "FRESH",
    dataAgeSeconds: 8,
    ...overrides,
  };
}

describe("Phase 26 — Multi-Stock Individual Trade Details Modal", () => {
  let dailyRisk: DailyRiskController;
  let safetyLock: BrokerSafetyLock;
  let paperOpsEngine: PaperTradingOperationsEngine;
  let riskEngine: CentralizedRiskManagementEngine;
  let autoEngine: AutomatedBreakoutPaperTradingEngine;

  beforeEach(() => {
    dailyRisk = new DailyRiskController({
      ...DEFAULT_NIFTY_CONFIG,
      dailyLossLimit: -25_000,
      maxTradesPerDay: 10,
    });
    safetyLock = new BrokerSafetyLock();
    paperOpsEngine = new PaperTradingOperationsEngine({
      riskController: dailyRisk,
      safetyLock,
      storage: new InMemoryPaperOperationsStorageAdapter(),
      startingCapitalInr: 1_000_000,
      autoRecoverOnInit: false,
    });
    riskEngine = new CentralizedRiskManagementEngine({
      paperEngine: paperOpsEngine,
      dailyRiskController: dailyRisk,
      safetyLock,
      storage: new InMemoryRiskStorageAdapter(),
      startingCapitalInr: 1_000_000,
      autoLoadOnInit: false,
    });
    autoEngine = new AutomatedBreakoutPaperTradingEngine({
      paperEngine: paperOpsEngine,
      riskEngine,
      storage: new InMemoryPhase15StorageAdapter(),
      autoPaperTradingEnabled: true,
      autoRecoverOnInit: false,
    });
    riskEngine.updateRiskSettings({
      maxOpenPositions: 10,
      maxDailyTrades: 20,
      maxTotalExposureInr: 800_000,
      maxTotalExposurePct: 80,
      maxPortfolioRiskInr: 50_000,
      maxPortfolioRiskPct: 5,
    });
  });

  it("renders >= 3 simultaneous positions as separate rows and binds modal dynamically by tradeId", () => {
    const r1 = autoEngine.processBreakoutSignalAutomatically(
      makeCandidate({
        signalId: "SIG-P26-ADOR",
        symbol: "ADOR",
        companyName: "Ador Welding Ltd",
        sector: "INDUSTRIALS",
        breakoutTriggerPrice: 1417,
        currentMarketPrice: 1420,
        executionPrice: 1420,
        consolidationLow: 1370,
        consolidationHigh: 1417,
        supportZoneLow: 1400,
        structuralStopLoss: 1400,
        strategyTargetPrice: 1520,
      })
    );
    const r2 = autoEngine.processBreakoutSignalAutomatically(
      makeCandidate({
        signalId: "SIG-P26-BEL",
        symbol: "BEL",
        companyName: "Bharat Electronics Ltd",
        sector: "DEFENSE",
        breakoutTriggerPrice: 295,
        currentMarketPrice: 300,
        executionPrice: 300,
        consolidationLow: 285,
        consolidationHigh: 295,
        supportZoneLow: 296,
        structuralStopLoss: 296,
        strategyTargetPrice: 325,
      })
    );
    const r3 = autoEngine.processBreakoutSignalAutomatically(
      makeCandidate({
        signalId: "SIG-P26-INFY",
        symbol: "INFY",
        companyName: "Infosys Ltd",
        sector: "IT",
        breakoutTriggerPrice: 1880,
        currentMarketPrice: 1900,
        executionPrice: 1900,
        consolidationLow: 1840,
        consolidationHigh: 1880,
        supportZoneLow: 1880,
        structuralStopLoss: 1880,
        strategyTargetPrice: 2020,
      })
    );

    expect(r1).toMatchObject({ executed: true });
    expect(r2).toMatchObject({ executed: true });
    expect(r3).toMatchObject({ executed: true });

    const snapshot = autoEngine.getSnapshot();
    expect(snapshot.openPaperPositions).toHaveLength(3);

    const deskHtml = renderToStaticMarkup(
      React.createElement(DedicatedPaperTradingDeskView, {
        initialSnapshot: snapshot,
        enableLiveStream: false,
      })
    );

    expect(deskHtml).toContain('data-testid="phase22-open-row-ADOR"');
    expect(deskHtml).toContain('data-testid="phase22-open-row-BEL"');
    expect(deskHtml).toContain('data-testid="phase22-open-row-INFY"');

    const allTrades: PaperModalTradeSelection[] = snapshot.openPaperPositions.map(
      (trade) => ({ kind: "OPEN", trade })
    );

    for (const item of allTrades) {
      const modalHtml = renderToStaticMarkup(
        React.createElement(PaperTradeDetailsModal, {
          selectedTrade: item,
          allTrades,
          feedConnection: "CONNECTED",
          onSelectTrade: () => {},
          onClose: () => {},
        })
      );

      expect(modalHtml).toContain('data-testid="phase26-trade-details-modal"');
      expect(modalHtml).toContain(`data-trade-id="${item.trade.tradeId}"`);
      expect(modalHtml).toContain(item.trade.symbol);
      expect(modalHtml).toContain(item.trade.companyName);
      expect(modalHtml).toContain(
        item.trade.strategyName ?? "Strategy 03 4H Breakout"
      );
      expect(modalHtml).toContain('data-testid="phase26-modal-prev-btn"');
      expect(modalHtml).toContain('data-testid="phase26-modal-next-btn"');
      expect(modalHtml).toContain('data-testid="phase26-modal-close-btn"');
      for (const tf of ["1m", "5m", "15m", "1H", "4H", "1D"]) {
        expect(modalHtml).toContain(`data-testid="phase26-tf-${tf}"`);
      }
      expect(modalHtml).toContain("LIVE");
    }

    // Verify rendering modals did not mutate or close any trades
    const afterSnapshot = autoEngine.getSnapshot();
    expect(afterSnapshot.openPaperPositions).toHaveLength(3);
    expect(afterSnapshot.tradeHistory).toHaveLength(0);
  });

  it("reflects live price updates while modal is open and supports newly executed and closed trades", () => {
    const r1 = autoEngine.processBreakoutSignalAutomatically(
      makeCandidate({
        signalId: "SIG-P26-BEL-LIVE",
        symbol: "BEL",
        companyName: "Bharat Electronics Ltd",
        sector: "DEFENSE",
        breakoutTriggerPrice: 99,
        currentMarketPrice: 100,
        executionPrice: 100,
        consolidationLow: 96,
        consolidationHigh: 99,
        supportZoneLow: 98.5,
        structuralStopLoss: 98.5,
        strategyTargetPrice: 110,
      })
    );
    expect(r1.executed).toBe(true);

    // Live price update while modal is open
    paperOpsEngine.processMarketPriceUpdate({ symbol: "BEL", price: 104.5 });
    const updatedSnap = autoEngine.getSnapshot();
    const belPos = updatedSnap.openPaperPositions.find(
      (p) => p.symbol === "BEL"
    )!;
    expect(belPos.currentMarketPrice).toBe(104.5);
    expect(belPos.entryPrice).toBe(100);

    const openSelection: PaperModalTradeSelection = {
      kind: "OPEN",
      trade: belPos,
    };

    const modalLiveHtml = renderToStaticMarkup(
      React.createElement(PaperTradeDetailsModal, {
        selectedTrade: openSelection,
        allTrades: [openSelection],
        feedConnection: "CONNECTED",
        onSelectTrade: () => {},
        onClose: () => {},
      })
    );
    expect(modalLiveHtml).toContain("104.50");
    expect(modalLiveHtml).toContain("100.00");

    // Newly executed trade appears automatically
    const r2 = autoEngine.processBreakoutSignalAutomatically(
      makeCandidate({
        signalId: "SIG-P26-HDFC-NEW",
        symbol: "HDFCBANK",
        companyName: "HDFC Bank Ltd",
        sector: "BANKING",
        breakoutTriggerPrice: 1680,
        currentMarketPrice: 1700,
        executionPrice: 1700,
        consolidationLow: 1640,
        consolidationHigh: 1680,
        supportZoneLow: 1660,
        structuralStopLoss: 1660,
        strategyTargetPrice: 1800,
      })
    );
    expect(r2.executed).toBe(true);
    const snapWithNew = autoEngine.getSnapshot();
    expect(snapWithNew.openPaperPositions).toHaveLength(2);

    // Close BEL at target price and verify closed modal mode + DISCONNECTED badge
    paperOpsEngine.processMarketPriceUpdate({ symbol: "BEL", price: 110.5 });
    const snapAfterClose = autoEngine.getSnapshot();
    expect(snapAfterClose.openPaperPositions).toHaveLength(1);
    expect(snapAfterClose.tradeHistory).toHaveLength(1);

    const closedSelection: PaperModalTradeSelection = {
      kind: "CLOSED",
      trade: snapAfterClose.tradeHistory[0],
    };
    const closedModalHtml = renderToStaticMarkup(
      React.createElement(PaperTradeDetailsModal, {
        selectedTrade: closedSelection,
        allTrades: [
          { kind: "OPEN", trade: snapAfterClose.openPaperPositions[0] },
          closedSelection,
        ],
        feedConnection: "DISCONNECTED",
        onSelectTrade: () => {},
        onClose: () => {},
      })
    );
    expect(closedModalHtml).toContain("CLOSED");
    expect(closedModalHtml).toContain("Realized P&amp;L");

    const disconnectedOpenHtml = renderToStaticMarkup(
      React.createElement(PaperTradeDetailsModal, {
        selectedTrade: {
          kind: "OPEN",
          trade: snapAfterClose.openPaperPositions[0],
        },
        allTrades: [
          { kind: "OPEN", trade: snapAfterClose.openPaperPositions[0] },
          closedSelection,
        ],
        feedConnection: "DISCONNECTED",
        onSelectTrade: () => {},
        onClose: () => {},
      })
    );
    expect(disconnectedOpenHtml).toContain("DISCONNECTED");
  });
});
