/**
 * Phase 22 — Dedicated Professional Paper Trading Desk UI, ₹1,00,000 Initial Allocation & Optional ₹50,000 Averaging Tests
 * -------------------------------------------------------------------------------------------------------------------------
 * Verifies:
 * 1. Initial ₹1,00,000 capital allocation per stock (respecting risk management, SL distance, position limits, available capital).
 * 2. No automatic averaging on price drops; averaging only occurs via explicit `averageOpenPaperPosition` ("AVERAGE / ADD ₹50,000").
 * 3. Weighted average entry price calculation, updated total quantity, total invested capital, current market value, and unrealized P&L / P&L % recalculation.
 * 4. Preservation of original entry price, original quantity, initial invested amount, mandatory SL (never loosened), and separate averaging audit transaction history.
 * 5. Maximum total capital allocation per stock cap of ₹1,50,000 (initial ₹1,00,000 + optional ₹50,000) and duplicate averaging prevention.
 * 6. Pre-averaging risk validation & rejection when position is closed, SL hit, TP hit, Kill Switch active, entries paused, data stale, available capital insufficient, or resulting position/portfolio/sector risk limit breached.
 * 7. Dedicated Professional Paper Trading Desk UI (`DedicatedPaperTradingDeskView`) standalone rendering, portfolio overview cards, 7 stock filters, open/closed tables, canonical exit reasons (`TAKE PROFIT`, `STOP LOSS`, `MANUAL EXIT`, `RISK EXIT`), and trade details panel.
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
  mapToPhase22CanonicalDeskExitReason,
} from "../AutomatedBreakoutPaperTradingEngine";
import {
  PHASE22_INITIAL_CAPITAL_ALLOCATION_INR,
  PHASE22_MAX_STOCK_CAPITAL_ALLOCATION_INR,
  PHASE22_OPTIONAL_AVERAGING_CAPITAL_INR,
  type Phase15BreakoutSignalCandidate,
} from "../../../../lib/paper/automatedBreakoutPaperTypes";
import { DedicatedPaperTradingDeskView } from "../../../../components/paper/DedicatedPaperTradingDeskView";

function makeBreakoutCandidate(
  overrides: Partial<Phase15BreakoutSignalCandidate> = {}
): Phase15BreakoutSignalCandidate {
  return {
    signalId: "SIG-P22-BEL-001",
    symbol: "BEL",
    companyName: "Bharat Electronics Ltd",
    exchange: "NSE",
    sector: "DEFENSE",
    strategyName: "Strategy 03 4H Breakout",
    side: "LONG",
    breakoutTriggerPrice: 99,
    currentMarketPrice: 100,
    executionPrice: 100,
    confirmationTimestampIso: "2026-11-27T10:00:00.000Z",
    candleCompleted: true,
    volumeConfirmed: true,
    volumeRatio: 1.65,
    consolidationTier: "TIGHT",
    consolidationRangePct: 3.2,
    consolidationLow: 96,
    consolidationHigh: 99,
    supportZoneLow: 98.5,
    structuralStopLoss: 98.5, // ₹1.50 risk/share -> ₹2,500 risk cap allows 1,666 shares, capped at ₹1,00,000 initial allocation = 1,000 shares
    strategyTargetPrice: 106,
    dataFreshness: "FRESH",
    dataAgeSeconds: 10,
    ...overrides,
  };
}

describe("Phase 22 — Dedicated Professional Paper Trading Desk UI & Capital Averaging", () => {
  let dailyRisk: DailyRiskController;
  let safetyLock: BrokerSafetyLock;
  let paperOpsEngine: PaperTradingOperationsEngine;
  let riskEngine: CentralizedRiskManagementEngine;
  let autoEngine: AutomatedBreakoutPaperTradingEngine;

  beforeEach(() => {
    dailyRisk = new DailyRiskController(DEFAULT_NIFTY_CONFIG);
    safetyLock = new BrokerSafetyLock();
    paperOpsEngine = new PaperTradingOperationsEngine({
      riskController: dailyRisk,
      safetyLock,
      storage: new InMemoryPaperOperationsStorageAdapter(),
      startingCapitalInr: 500_000,
      autoRecoverOnInit: false,
    });
    riskEngine = new CentralizedRiskManagementEngine({
      paperEngine: paperOpsEngine,
      dailyRiskController: dailyRisk,
      safetyLock,
      storage: new InMemoryRiskStorageAdapter(),
      startingCapitalInr: 500_000,
      autoLoadOnInit: false,
    });
    autoEngine = new AutomatedBreakoutPaperTradingEngine({
      paperEngine: paperOpsEngine,
      riskEngine,
      storage: new InMemoryPhase15StorageAdapter(),
      autoPaperTradingEnabled: true,
      autoRecoverOnInit: false,
    });
  });

  it("1. Initial ₹1,00,000 capital allocation per stock & risk precedence: starts at ₹1,00,000 allocation when risk allows, and constrains quantity when per-trade risk limit is tighter", () => {
    expect(PHASE22_INITIAL_CAPITAL_ALLOCATION_INR).toBe(100_000);
    expect(PHASE22_OPTIONAL_AVERAGING_CAPITAL_INR).toBe(50_000);
    expect(PHASE22_MAX_STOCK_CAPITAL_ALLOCATION_INR).toBe(150_000);

    // Even if single-symbol exposure setting is raised to ₹1,50,000 to permit averaging,
    // initial entry must STILL be capped at ₹1,00,000 (1,000 shares @ ₹100 = ₹1,00,000)
    riskEngine.updateRiskSettings({
      maxSingleSymbolExposureInr: 150_000,
      maxSingleSymbolExposurePct: 30,
    });

    const resA = autoEngine.processBreakoutSignalAutomatically(
      makeBreakoutCandidate(),
      "2026-11-27T10:00:05.000Z"
    );

    expect(resA.executed).toBe(true);
    expect(resA.openPosition).not.toBeNull();
    expect(resA.openPosition?.originalEntryPrice).toBe(100);
    expect(resA.openPosition?.averageEntryPrice).toBe(100);
    expect(resA.openPosition?.originalQuantity).toBe(1000);
    expect(resA.openPosition?.totalQuantity).toBe(1000);
    expect(resA.openPosition?.initialInvestedInr).toBe(100_000);
    expect(resA.openPosition?.averagedCapitalInr).toBe(0);
    expect(resA.openPosition?.totalInvestedInr).toBe(100_000);
    expect(resA.openPosition?.remainingAllocationInr).toBe(50_000);
    expect(resA.openPosition?.maxStockAllocationCapInr).toBe(150_000);

    // Risk precedence: When SL distance is wide (Entry ₹500, SL ₹475 => ₹25/share risk),
    // per-trade risk cap (₹2,500) constrains quantity to 100 shares (₹50,000 invested <= ₹1,00,000)
    const resB = autoEngine.processBreakoutSignalAutomatically(
      makeBreakoutCandidate({
        signalId: "SIG-P22-SBIN-002",
        symbol: "SBIN",
        companyName: "State Bank of India",
        sector: "BANKING",
        breakoutTriggerPrice: 495,
        currentMarketPrice: 500,
        executionPrice: 500,
        structuralStopLoss: 475,
        supportZoneLow: 475,
        consolidationLow: 470,
        strategyTargetPrice: 550,
      }),
      "2026-11-27T10:05:00.000Z"
    );

    expect(resB.executed).toBe(true);
    expect(resB.openPosition?.totalQuantity).toBe(100);
    expect(resB.openPosition?.initialInvestedInr).toBe(50_000);
    expect(resB.openPosition?.riskAtStopInr).toBe(2_500);
  });

  it("2. No automatic averaging on price drops + Optional manual ₹50,000 averaging updates weighted average entry price, total quantity, total invested, and unrealized P&L while preserving original entry & mandatory SL", () => {
    const entryRes = autoEngine.processBreakoutSignalAutomatically(
      makeBreakoutCandidate({
        // Entry = ₹100, SL = ₹98.50 (Risk = ₹1.50/sh -> 1,000 shares = ₹1,00,000 initial, risk = ₹1,500)
        structuralStopLoss: 98.5,
      }),
      "2026-11-27T10:00:05.000Z"
    );
    expect(entryRes.executed).toBe(true);
    const tradeId = entryRes.openPosition!.tradeId;

    // 1. Price dips to ₹99.50 (above SL ₹98.50): monitorPositionMarketUpdate must NEVER average automatically
    const afterDip = autoEngine.monitorPositionMarketUpdate({
      symbol: "BEL",
      price: 99.5,
      timestampIso: "2026-11-27T10:15:00.000Z",
      referenceNowIso: "2026-11-27T10:15:00.000Z",
    });
    expect(afterDip.openPositions[0].totalQuantity).toBe(1000);
    expect(afterDip.openPositions[0].averagedCapitalInr).toBe(0);
    expect(afterDip.openPositions[0].averagingCount).toBe(0);

    // 2. Price moves to ₹100.00 and operator clicks "AVERAGE / ADD ₹50,000" at ₹125.00
    // Initial: 1,000 shares @ ₹100 = ₹1,00,000
    // Add ₹50,000 @ ₹125 = 400 shares (₹50,000)
    // Weighted Average Entry = (100,000 + 50,000) / 1,400 = ₹107.14
    // Preserved SL = ₹98.50 -> Risk/share = 107.14 - 98.50 = ₹8.64 * 1400 = ₹12,096 (raise risk caps first to test pure math & cap)
    riskEngine.updateRiskSettings({
      maxRiskPerTradeInr: 5_000,
      maxRiskPerTradePct: 5.0,
      maxTotalOpenPositionRiskInr: 15_000,
      maxTotalOpenPositionRiskPct: 10.0,
    });

    // Average at ₹100.50:
    // ₹50,000 / ₹100.50 = 497 shares (₹49,948.50 added)
    // Total Qty = 1,000 + 497 = 1,497 shares
    // Total Invested = ₹1,00,000 + ₹49,948.50 = ₹1,49,948.50 (<= ₹1,50,000 max cap)
    // Weighted Avg Entry = round2(149948.50 / 1497) = ₹100.17
    const avgRes = autoEngine.averageOpenPaperPosition({
      tradeId,
      currentMarketPrice: 100.5,
      nowIso: "2026-11-27T10:30:00.000Z",
    });

    expect(avgRes.averaged).toBe(true);
    expect(avgRes.rejectionCode).toBeNull();
    expect(avgRes.transaction).not.toBeNull();

    const pos = avgRes.openPosition!;
    expect(pos.originalEntryPrice).toBe(100);
    expect(pos.originalQuantity).toBe(1000);
    expect(pos.initialInvestedInr).toBe(100_000);
    expect(pos.averagedCapitalInr).toBe(49_948.5);
    expect(pos.totalInvestedInr).toBe(149_948.5);
    expect(pos.remainingAllocationInr).toBe(51.5);
    expect(pos.totalQuantity).toBe(1497);
    expect(pos.averageEntryPrice).toBe(100.17);
    // Mandatory SL is strictly preserved (never loosened)
    expect(pos.stopLossPrice).toBe(98.5);
    expect(pos.averagingCount).toBe(1);
    expect(pos.averagingHistory).toHaveLength(1);
    expect(pos.canAverage).toBe(false);

    // Unrealized P&L at ₹100.50 against new average entry ₹100.17: (100.50 - 100.17) * 1497 = +₹494.01
    expect(pos.unrealizedPnlInr).toBe(494.01);
    expect(pos.unrealizedPnlPct).toBe(0.33);

    // 3. Subsequent market price update to ₹103.17 recalculates unrealized P&L on all 1,497 shares:
    // (103.17 - 100.17) * 1,497 = +₹4,491.00 (+3.00%)
    const afterRally = autoEngine.monitorPositionMarketUpdate({
      symbol: "BEL",
      price: 103.17,
      timestampIso: "2026-11-27T11:00:00.000Z",
      referenceNowIso: "2026-11-27T11:00:00.000Z",
    });
    expect(afterRally.openPositions[0].unrealizedPnlInr).toBe(4_491);
    expect(afterRally.openPositions[0].unrealizedPnlPct).toBe(2.99);

    // 4. Attempting a second averaging action on the same position is rejected (₹1.5L max / 1 averaging cap)
    const secondAvg = autoEngine.averageOpenPaperPosition({
      tradeId,
      currentMarketPrice: 103.17,
      nowIso: "2026-11-27T11:05:00.000Z",
    });
    expect(secondAvg.averaged).toBe(false);
    expect(secondAvg.rejectionCode).toBe("AVERAGING_ALREADY_USED");
  });

  it("3. Pre-averaging risk & state validation: rejects averaging when position risk exceeds limit, Kill Switch is active, data is stale, or position is closed", () => {
    const entryRes = autoEngine.processBreakoutSignalAutomatically(
      makeBreakoutCandidate({
        // Entry = ₹100, SL = ₹98.00 (Risk = ₹2.00/sh -> 1,000 shares = ₹2,000 initial risk)
        structuralStopLoss: 98,
        supportZoneLow: 98,
      }),
      "2026-11-27T10:00:05.000Z"
    );
    expect(entryRes.executed).toBe(true);
    const tradeId = entryRes.openPosition!.tradeId;

    // A. Adding ₹50,000 @ ₹100 (+500 shares => 1,500 total shares @ ₹2/sh risk = ₹3,000 total risk)
    // Default per-trade risk cap is ₹2,500 -> MUST reject BEFORE accepting averaging!
    const riskRejected = autoEngine.averageOpenPaperPosition({
      tradeId,
      currentMarketPrice: 100,
      nowIso: "2026-11-27T10:20:00.000Z",
    });
    expect(riskRejected.averaged).toBe(false);
    expect(riskRejected.rejectionCode).toBe("PER_TRADE_RISK_EXCEEDED");
    // Position remains untouched at 1,000 shares and ₹1,00,000 invested
    expect(autoEngine.getEnrichedOpenPositions()[0].totalQuantity).toBe(1000);
    expect(autoEngine.getEnrichedOpenPositions()[0].totalInvestedInr).toBe(100_000);

    // B. Requesting more than ₹50,000 optional averaging is rejected
    const over50kRejected = autoEngine.averageOpenPaperPosition({
      tradeId,
      currentMarketPrice: 100,
      additionalAllocationCapInr: 60_000,
      nowIso: "2026-11-27T10:21:00.000Z",
    });
    expect(over50kRejected.averaged).toBe(false);
    expect(over50kRejected.rejectionCode).toBe("AVERAGING_CAP_EXCEEDED");

    // C. When Kill Switch is triggered, averaging is blocked
    autoEngine.triggerEmergencyKillSwitch({
      reason: "Test emergency lock",
      liquidateOpenPositions: false,
      nowIso: "2026-11-27T10:22:00.000Z",
    });
    const ksRejected = autoEngine.averageOpenPaperPosition({
      tradeId,
      currentMarketPrice: 100,
      nowIso: "2026-11-27T10:23:00.000Z",
    });
    expect(ksRejected.averaged).toBe(false);
    expect(ksRejected.rejectionCode).toBe("KILL_SWITCH_ACTIVE");

    // D. After position closes, averaging is blocked
    autoEngine.closePaperPositionManually({
      tradeId,
      exitPrice: 102,
      reason: "Manual exit test",
      nowIso: "2026-11-27T10:25:00.000Z",
    });
    const closedRejected = autoEngine.averageOpenPaperPosition({
      tradeId,
      currentMarketPrice: 102,
      nowIso: "2026-11-27T10:26:00.000Z",
    });
    expect(closedRejected.averaged).toBe(false);
    expect(closedRejected.rejectionCode).toBe("POSITION_NOT_OPEN");
  });

  it("4. Canonical Exit Reasons & DedicatedPaperTradingDeskView standalone terminal UI rendering", () => {
    expect(mapToPhase22CanonicalDeskExitReason("TARGET_HIT")).toBe("TAKE PROFIT");
    expect(mapToPhase22CanonicalDeskExitReason("STOP_LOSS_HIT")).toBe("STOP LOSS");
    expect(mapToPhase22CanonicalDeskExitReason("KILL_SWITCH_LIQUIDATION")).toBe(
      "RISK EXIT"
    );
    expect(mapToPhase22CanonicalDeskExitReason("MANUAL_CLOSE")).toBe(
      "MANUAL EXIT"
    );

    const entryRes = autoEngine.processBreakoutSignalAutomatically(
      makeBreakoutCandidate({
        structuralStopLoss: 99,
        supportZoneLow: 99,
      }),
      "2026-11-27T10:00:05.000Z"
    );
    expect(entryRes.executed).toBe(true);

    // Average +₹50,000 @ ₹100 -> 1,500 shares total (Risk = 1500 * ₹1 = ₹1,500 <= ₹2,500 cap)
    const avgRes = autoEngine.averageOpenPaperPosition({
      tradeId: entryRes.openPosition!.tradeId,
      currentMarketPrice: 100,
      nowIso: "2026-11-27T10:10:00.000Z",
    });
    expect(avgRes.averaged).toBe(true);

    // Open a second trade and close it at Target Hit so both Open and Closed tables render
    const secondEntry = autoEngine.processBreakoutSignalAutomatically(
      makeBreakoutCandidate({
        signalId: "SIG-P22-TCS-002",
        symbol: "TCS",
        companyName: "Tata Consultancy Services",
        sector: "IT",
        breakoutTriggerPrice: 3980,
        currentMarketPrice: 4000,
        executionPrice: 4000,
        confirmationTimestampIso: "2026-11-27T10:15:00.000Z",
        structuralStopLoss: 3920,
        supportZoneLow: 3920,
        consolidationLow: 3900,
        strategyTargetPrice: 4160,
      }),
      "2026-11-27T10:15:05.000Z"
    );
    expect(secondEntry.executed).toBe(true);

    autoEngine.monitorPositionMarketUpdate({
      symbol: "TCS",
      candle: {
        timestampIso: "2026-11-27T11:15:00.000Z",
        open: 4010,
        high: 4175,
        low: 4005,
        close: 4165,
        isComplete: true,
      },
      referenceNowIso: "2026-11-27T11:15:00.000Z",
    });

    const snap = autoEngine.getSnapshot("2026-11-27T11:20:00.000Z");
    const html = renderToStaticMarkup(
      React.createElement(DedicatedPaperTradingDeskView, {
        initialSnapshot: snap,
        initialScannerControls: {
          autoPaperTradeEnabled: true,
          patternDetectionEnabled: true,
          breakoutMonitoringEnabled: true,
          entriesPaused: false,
          killSwitchActive: false,
          killSwitchState: "ARMED",
        },
      })
    );

    // Verifies standalone Paper Trading Desk structure
    expect(html).toContain('data-testid="phase22-dedicated-paper-trading-desk"');
    expect(html).toContain('data-testid="phase22-portfolio-overview-cards"');
    expect(html).toContain("Starting Balance");
    expect(html).toContain("Current Equity");
    expect(html).toContain("Total Realized P&amp;L");
    expect(html).toContain("Unrealized P&amp;L");
    expect(html).toContain("Total P&amp;L (Overall)");
    expect(html).toContain("Open Positions");
    expect(html).toContain("Total Closed Trades");
    expect(html).toContain("Win Rate");

    // Verifies compact Automatic Paper Trading status indicators
    expect(html).toContain("Auto Paper Trading: ON");
    expect(html).toContain("Pattern Monitoring: ON");
    expect(html).toContain("Breakout Monitoring: ON");
    expect(html).toContain("Kill Switch: ARMED");

    // Verifies all 7 stock filters & symbol search
    expect(html).toContain('data-testid="phase22-filter-all"');
    expect(html).toContain('data-testid="phase22-filter-open"');
    expect(html).toContain('data-testid="phase22-filter-closed"');
    expect(html).toContain('data-testid="phase22-filter-profit"');
    expect(html).toContain('data-testid="phase22-filter-loss"');
    expect(html).toContain('data-testid="phase22-filter-sl-hit"');
    expect(html).toContain('data-testid="phase22-filter-tp-hit"');
    expect(html).toContain('data-testid="phase22-symbol-search-input"');

    // Verifies open position row & capital allocation / averaging details
    expect(html).toContain('data-testid="phase22-open-row-BEL"');
    expect(html).toContain('data-testid="phase22-capital-allocation-box"');
    expect(html).toContain('data-testid="phase22-average-add-50k-btn"');
    expect(html).toContain("AVERAGE / ADD ₹50,000");
    expect(html).toContain("₹1,00,000.00");
    expect(html).toContain("₹50,000.00");
    expect(html).toContain("₹1,50,000.00");

    // Verifies closed trade row & canonical exit reason
    expect(html).toContain('data-testid="phase22-closed-row-TCS"');
    expect(html).toContain("TAKE PROFIT");

    // Verifies NO AI Stock Pattern / Consolidation / Impulse cards are embedded in the Paper Trading Desk
    expect(html).not.toContain("phase20-ai-stock-pattern-dashboard");
    expect(html).not.toContain("Bullish Impulse + Consolidation Breakout Watchlist");
  });
});
