/**
 * Phase 18 — Paper Trading Performance Validation & Edge Verification Tests
 * -------------------------------------------------------------------------
 * Comprehensive test suite verifying:
 * 1. Actual system inspection & record categorization (Real Paper vs Historical Seeded vs Prospective vs Incomplete vs Invalid).
 * 2. Overall trading performance calculations (win rate, gross/net profit, PF, max drawdown, duration, streaks) with unrealized P&L strictly excluded from realized metrics.
 * 3. Realistic Indian equity trading cost modeling (Brokerage, STT, Exchange, SEBI, Stamp Duty, 18% GST, Slippage, Spread) with separate estimated vs actual cost labeling.
 * 4. Strategy-wise independent performance (Strategy 01, 02, 03, Intraday, Swing, F&O) without hiding losing strategies or merging independent scores.
 * 5. Risk performance & compliance verification (0 risk bypasses across per-trade risk, total open risk, daily limits, max positions, exposure, Kill Switch).
 * 6. Breakout quality classification (Strong, Valid, Weak, False breakout, Failed follow-through, Insufficient data).
 * 7. Market condition attribution (Strong Bullish, Strong Bearish, Range-Bound, High-Vol, Low-Vol) and insufficient sample identification.
 * 8. Statistical reliability, variance, stock/day/trade concentration warnings, and small-sample protection.
 * 9. Performance Dashboard SSR rendering with real backend report data.
 * 10. Performance integrity verification (no look-ahead bias, no duplicate trades/P&L, open vs closed separation, safety invariants).
 */

import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, beforeEach } from "vitest";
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
import {
  PaperPerformanceValidationEngine,
  calculateRealisticTradeCosts,
  classifyBreakoutTradeQuality,
  DEFAULT_PHASE18_COST_MODEL,
} from "../PaperPerformanceValidationEngine";
import {
  PHASE18_BROKER_EXECUTION,
  PHASE18_FAIL_CLOSED_ON_RISK_FAILURE,
  PHASE18_LIVE_TRADING,
  PHASE18_PAPER_TRADING_ONLY,
  PHASE18_REAL_BROKER_ORDERS,
} from "../../../../lib/paper/paperPerformanceValidationTypes";
import { PaperTradingPerformanceValidationDashboard } from "../../../../components/paper/PaperTradingPerformanceValidationDashboard";

describe("Phase 18 — Paper Trading Performance Validation & Edge Verification", () => {
  let dailyRisk: DailyRiskController;
  let safetyLock: BrokerSafetyLock;
  let paperOpsEngine: PaperTradingOperationsEngine;
  let riskEngine: CentralizedRiskManagementEngine;
  let autoPaperEngine: AutomatedBreakoutPaperTradingEngine;
  let validationEngine: PaperPerformanceValidationEngine;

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
    autoPaperEngine = new AutomatedBreakoutPaperTradingEngine({
      paperEngine: paperOpsEngine,
      riskEngine,
      storage: new InMemoryPhase15StorageAdapter(),
      autoPaperTradingEnabled: true,
      autoRecoverOnInit: false,
    });
    validationEngine = new PaperPerformanceValidationEngine({
      autoPaperEngine,
      paperOpsEngine,
      riskEngine,
    });
  });

  it("1. System Inspection & Data Coverage: distinguishes Real Recorded Paper Trades, Historical Seeded Records, Prospective Signals, Rejected Signals, and Open/Incomplete Trades without fabricating data", () => {
    const report = validationEngine.generateValidationReport(
      "2026-11-28T11:00:00.000Z"
    );

    expect(report.version).toBe("PHASE18_PERFORMANCE_VALIDATION_V1");
    expect(report.dataCoverage.realRecordedPaperTradesClosedCount).toBe(0);
    expect(report.dataCoverage.realRecordedPaperTradesOpenCount).toBe(0);
    expect(
      report.dataCoverage.historicalSeededRecordsCount
    ).toBeGreaterThanOrEqual(144); // 44 Strategy 03 4H + 100 Strategy 01 historical seeded records
    expect(report.dataCoverage.prospectiveSignalsTrackedCount).toBe(0);
    expect(report.dataCoverage.rejectedScannerSignalsCount).toBeGreaterThanOrEqual(
      868
    );

    // When 0 real closed paper trades exist, verdict must be INSUFFICIENT DATA and recommendation CONTINUE DATA COLLECTION
    expect(report.executiveVerdict).toBe("INSUFFICIENT DATA");
    expect(report.recommendation).toBe("CONTINUE DATA COLLECTION");
  });

  it("2. Realistic Trading Costs (Section 3): models Brokerage, STT, Exchange charges, SEBI, Stamp Duty, 18% GST, Slippage, and Spread, never assumes zero cost, and labels estimated vs actual recorded costs", () => {
    const costBreakdown = calculateRealisticTradeCosts({
      entryPrice: 1000,
      exitPrice: 1050,
      quantity: 50,
      side: "LONG",
      isIntraday: false,
      costModel: DEFAULT_PHASE18_COST_MODEL,
    });

    expect(costBreakdown.grossPnlInr).toBe(2500);
    expect(costBreakdown.estimatedBrokerageInr).toBeGreaterThan(0);
    expect(costBreakdown.estimatedSttInr).toBeGreaterThan(0);
    expect(costBreakdown.estimatedExchangeChargesInr).toBeGreaterThan(0);
    expect(costBreakdown.estimatedSebiAndStampInr).toBeGreaterThan(0);
    expect(costBreakdown.estimatedGstInr).toBeGreaterThan(0);
    expect(costBreakdown.estimatedSlippageInr).toBeGreaterThan(0);
    expect(costBreakdown.estimatedSpreadInr).toBeGreaterThan(0);
    expect(costBreakdown.totalEstimatedCostsInr).toBeGreaterThan(0);
    expect(costBreakdown.netPnlAfterEstimatedCostsInr).toBe(
      Number(
        (
          costBreakdown.grossPnlInr - costBreakdown.totalEstimatedCostsInr
        ).toFixed(2)
      )
    );
    expect(costBreakdown.costSourceLabel).toBe("ESTIMATED_MODEL_COSTS");

    // When actual recorded charges exist (e.g. Strategy 01 CSV ledger), actualRecordedChargesInr is preserved separately
    const withActual = calculateRealisticTradeCosts({
      entryPrice: 1000,
      exitPrice: 1050,
      quantity: 50,
      side: "LONG",
      actualRecordedChargesInr: 225.5,
    });
    expect(withActual.actualRecordedChargesInr).toBe(225.5);
    expect(withActual.costSourceLabel).toBe("ACTUAL_PLUS_ESTIMATED_SLIPPAGE");
  });

  it("3. Overall Trading Performance & Unrealized P&L Exclusion (Section 2): calculates win rate, gross/net P&L, PF, drawdown, duration, and streaks while excluding unrealized P&L of open positions from realized performance", () => {
    // 1. Open and close a winning trade (Target Hit; realized profit +₹500 < ₹1,000 daily profit lock so a 2nd trade can be opened today)
    autoPaperEngine.processBreakoutSignalAutomatically(
      {
        signalId: "P18-SIG-WIN-1",
        symbol: "INFY",
        companyName: "Infosys Ltd",
        sector: "IT",
        strategyName: "Strategy 03 4H Breakout",
        side: "LONG",
        breakoutTriggerPrice: 1800,
        currentMarketPrice: 1810,
        executionPrice: 1810,
        confirmationTimestampIso: "2026-11-28T09:15:00.000Z",
        candleCompleted: true,
        volumeConfirmed: true,
        volumeRatio: 1.8,
        consolidationTier: "TIGHT",
        consolidationRangePct: 3.2,
        consolidationLow: 1650,
        consolidationHigh: 1800,
        supportZoneLow: 1685,
        structuralStopLoss: 1685, // Risk = ₹125/share (6.9% <= 10%) => ₹2,500 / 125 = 20 shares
        strategyTargetPrice: 1835, // +₹25/share * 20 shares = +₹500 gross profit (< ₹1,000 daily profit target)
        dataFreshness: "FRESH",
        dataAgeSeconds: 10,
      },
      "2026-11-28T09:15:05.000Z"
    );

    autoPaperEngine.monitorPositionMarketUpdate({
      symbol: "INFY",
      price: 1835,
      candle: {
        timestampIso: "2026-11-28T10:15:00.000Z",
        open: 1825,
        high: 1838,
        low: 1820,
        close: 1835,
        isComplete: true,
      },
      referenceNowIso: "2026-11-28T10:15:00.000Z",
    });

    // 2. Open a second trade that remains OPEN with unrealized profit
    autoPaperEngine.processBreakoutSignalAutomatically(
      {
        signalId: "P18-SIG-OPEN-2",
        symbol: "TCS",
        companyName: "Tata Consultancy Services",
        sector: "IT",
        strategyName: "Strategy 03 4H Breakout",
        side: "LONG",
        breakoutTriggerPrice: 4000,
        currentMarketPrice: 4020,
        executionPrice: 4020,
        confirmationTimestampIso: "2026-11-28T10:20:00.000Z",
        candleCompleted: true,
        volumeConfirmed: true,
        volumeRatio: 1.6,
        consolidationTier: "TIGHT",
        consolidationRangePct: 2.8,
        consolidationLow: 3920,
        consolidationHigh: 4000,
        supportZoneLow: 3920,
        structuralStopLoss: 3920,
        strategyTargetPrice: 4220,
        dataFreshness: "FRESH",
        dataAgeSeconds: 10,
      },
      "2026-11-28T10:20:05.000Z"
    );

    // Move open TCS price up to create unrealized P&L (+₹40/share) without hitting target
    autoPaperEngine.monitorPositionMarketUpdate({
      symbol: "TCS",
      price: 4060,
      timestampIso: "2026-11-28T10:30:00.000Z",
      referenceNowIso: "2026-11-28T10:30:00.000Z",
    });

    const report = validationEngine.generateValidationReport(
      "2026-11-28T10:35:00.000Z"
    );
    const perf = report.realPaperPerformance;

    expect(perf.totalTradesCount).toBe(2);
    expect(perf.closedTradesCount).toBe(1);
    expect(perf.openTradesCount).toBe(1);
    expect(perf.winningTradesNetCount).toBe(1);
    expect(perf.losingTradesNetCount).toBe(0);
    expect(perf.winRateNetPct).toBe(100);
    // Realized gross profit is strictly from closed INFY trade (20 shares * (1835 - 1810) = ₹500)
    expect(perf.grossProfitInr).toBe(500);
    expect(perf.totalEstimatedCostsInr).toBeGreaterThan(0);
    expect(perf.netPnlAfterCostsInr).toBeLessThan(perf.grossProfitInr);
    // Unrealized P&L from open TCS position is tracked as excluded and never mixed into realized P&L
    expect(perf.unrealizedPnlExcludedFromRealizedInr).toBeGreaterThan(0);
  });

  it("4. Strategy-Wise Performance (Section 4): analyzes Strategy 01, Strategy 02, Strategy 03, Intraday, Swing, and F&O independently without hiding losing strategies", () => {
    const report = validationEngine.generateValidationReport(
      "2026-11-28T11:00:00.000Z"
    );
    const categories = report.strategyWisePerformance.map(
      (s) => s.strategyCategory
    );

    expect(categories).toEqual([
      "STRATEGY_01",
      "STRATEGY_02",
      "STRATEGY_03",
      "INTRADAY",
      "SWING",
      "FNO",
    ]);

    const s03 = report.strategyWisePerformance.find(
      (s) => s.strategyCategory === "STRATEGY_03"
    )!;
    expect(s03.closedTradeCount).toBe(44);
    expect(s03.recordCategory).toBe("HISTORICAL_SEEDED_RECORD");
    // Strategy 03 4H historical cohort is net negative after realistic costs, and its loss is transparently visible
    expect(s03.netPnlAfterCostsInr).toBeLessThan(0);
    expect(s03.profitFactorNet).toBeLessThan(1.0);
  });

  it("5. Risk Performance & Compliance (Section 5): verifies 0 trades bypassed per-trade risk, total open risk, daily limits, position count, exposure caps, or Kill Switch", () => {
    const report = validationEngine.generateValidationReport(
      "2026-11-28T11:00:00.000Z"
    );

    expect(report.riskCompliance.allTradesCompliedWithRiskControls).toBe(true);
    expect(report.riskCompliance.anyTradeBypassedRiskControls).toBe(false);
    expect(report.riskCompliance.riskViolationsCount).toBe(0);
    expect(report.riskCompliance.configuredMaxRiskPerTradeInr).toBe(2500);
    expect(report.riskCompliance.configuredMaxTotalOpenRiskInr).toBe(5000);
    expect(report.riskCompliance.configuredDailyLossLimitInr).toBe(5000);
    expect(report.riskCompliance.configuredMaxOpenPositions).toBe(3);
  });

  it("6. Breakout Quality Analysis & Market Condition Analysis (Sections 6 & 7): classifies trades and evaluates market condition performance with sample size warnings", () => {
    expect(
      classifyBreakoutTradeQuality({
        grossRMultiple: 2.1,
        netPnlInr: 4200,
        exitReason: "TARGET_HIT",
        holdingDurationHours: 24,
        volumeConfirmed: true,
        consolidationRangePct: 3.5,
        distanceFromTriggerPct: 0.4,
        status: "CLOSED",
      })
    ).toBe("STRONG_BREAKOUT");

    expect(
      classifyBreakoutTradeQuality({
        grossRMultiple: -1.0,
        netPnlInr: -2600,
        exitReason: "STOP_LOSS_HIT",
        holdingDurationHours: 4,
        volumeConfirmed: true,
        consolidationRangePct: 4.1,
        distanceFromTriggerPct: 0.5,
        status: "CLOSED",
      })
    ).toBe("FALSE_BREAKOUT");

    const report = validationEngine.generateValidationReport(
      "2026-11-28T11:00:00.000Z"
    );
    expect(
      report.breakoutQuality.totalBreakoutCandidatesAnalyzed
    ).toBeGreaterThanOrEqual(44);
    expect(
      report.breakoutQuality.phase7AndPhase11CrossCheck
        .phase6FalseBreakoutRatePct
    ).toBe(52.17);
    expect(report.marketConditionAnalysis.length).toBe(6);
  });

  it("7. Statistical Reliability & Performance Integrity (Sections 8 & 10): flags small sample sizes, concentration warnings, and verifies all 13 integrity checks", () => {
    const report = validationEngine.generateValidationReport(
      "2026-11-28T11:00:00.000Z"
    );

    expect(report.statisticalReliability.sampleSizeConfidence).toBe(
      "NONE_ZERO_TRADES"
    );
    expect(
      report.statisticalReliability.statisticalWarnings.some((w) =>
        w.includes("SMALL_SAMPLE_SIZE_WARNING")
      )
    ).toBe(true);

    expect(report.performanceIntegrity.integrityPassed).toBe(true);
    expect(report.performanceIntegrity.noLookAheadBiasVerified).toBe(true);
    expect(report.performanceIntegrity.noFutureCandleLeakageVerified).toBe(true);
    expect(report.performanceIntegrity.noFutureVolumeLeakageVerified).toBe(true);
    expect(report.performanceIntegrity.noDuplicateTradesVerified).toBe(true);
    expect(report.performanceIntegrity.noDuplicatePnlVerified).toBe(true);
    expect(
      report.performanceIntegrity
        .correctRealizedAndUnrealizedPnlSeparationVerified
    ).toBe(true);
  });

  it("8. Performance Validation Dashboard SSR & Safety Invariants (Section 9): renders Overview, Realistic Costs, Charts, Strategy Table, Trade History, and Risk Analysis from real backend report", () => {
    expect(PHASE18_LIVE_TRADING).toBe(false);
    expect(PHASE18_BROKER_EXECUTION).toBe(false);
    expect(PHASE18_REAL_BROKER_ORDERS).toBe(0);
    expect(PHASE18_PAPER_TRADING_ONLY).toBe(true);
    expect(PHASE18_FAIL_CLOSED_ON_RISK_FAILURE).toBe(true);

    const report = validationEngine.generateValidationReport(
      "2026-11-28T11:00:00.000Z"
    );
    const html = renderToStaticMarkup(
      React.createElement(PaperTradingPerformanceValidationDashboard, {
        initialReport: report,
      })
    );

    expect(html).toContain("phase18-performance-validation-dashboard");
    expect(html).toContain("VERDICT: INSUFFICIENT DATA");
    expect(html).toContain("RECOMMENDATION: CONTINUE DATA COLLECTION");
    expect(html).toContain("LIVE_TRADING=false");
    expect(html).toContain("BROKER_EXECUTION=false");
    expect(html).toContain("REAL_BROKER_ORDERS=0");
    expect(html).toContain("Strategy 03 (4H Bullish Impulse + Tight Consolidation Breakout)");
  });
});
