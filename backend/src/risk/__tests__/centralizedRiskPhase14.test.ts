import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it, expect, beforeEach } from "vitest";
import {
  CentralizedRiskManagementEngine,
  InMemoryRiskStorageAdapter,
} from "../CentralizedRiskManagementEngine";
import {
  PaperTradingOperationsEngine,
  InMemoryPaperOperationsStorageAdapter,
} from "../../paper/PaperTradingOperationsEngine";
import { DailyRiskController } from "../../indian/risk/DailyRiskController";
import { DEFAULT_NIFTY_CONFIG } from "../../indian/config/niftyConfig";
import { BrokerSafetyLock } from "../../indian/security/BrokerSafetyLock";
import {
  PHASE14_BROKER_EXECUTION_ENABLED,
  PHASE14_LIVE_TRADING_ENABLED,
} from "../../../../lib/risk/centralizedRiskTypes";
import { RiskEmergencyControlDashboard } from "../../../../components/risk/RiskEmergencyControlDashboard";

describe("Phase 14 — Advanced Risk Management, Emergency Kill Switch & Capital Protection (22 Required Tests)", () => {
  let paperStorage: InMemoryPaperOperationsStorageAdapter;
  let riskStorage: InMemoryRiskStorageAdapter;
  let dailyRiskController: DailyRiskController;
  let safetyLock: BrokerSafetyLock;
  let paperEngine: PaperTradingOperationsEngine;
  let riskEngine: CentralizedRiskManagementEngine;

  beforeEach(() => {
    paperStorage = new InMemoryPaperOperationsStorageAdapter();
    riskStorage = new InMemoryRiskStorageAdapter();
    dailyRiskController = new DailyRiskController(DEFAULT_NIFTY_CONFIG);
    safetyLock = new BrokerSafetyLock();
    paperEngine = new PaperTradingOperationsEngine({
      storage: paperStorage,
      riskController: dailyRiskController,
      safetyLock,
      startingCapitalInr: 500_000,
      autoRecoverOnInit: false,
    });
    riskEngine = new CentralizedRiskManagementEngine({
      paperEngine,
      dailyRiskController,
      safetyLock,
      storage: riskStorage,
      startingCapitalInr: 500_000,
      autoLoadOnInit: false,
    });
  });

  // 1. Daily loss limit
  it("1. Daily loss limit: rejects entry when daily loss reaches -₹5,000 and auto-triggers Kill Switch", () => {
    dailyRiskController.recordTradeClosed(-5000);

    const evalRes = riskEngine.evaluatePaperTradeEntryRisk({
      signalId: "SIG-LOSS-LIMIT",
      symbol: "RELIANCE",
      strategy: "Swing Strategy",
      entryPrice: 1300,
      stopLossPrice: 1270,
      targetPrice: 1360,
      quantity: 10,
    });

    expect(evalRes.allowed).toBe(false);
    expect(evalRes.rejectionCode).toBe("DAILY_LOSS_LIMIT_REACHED");
    expect(riskEngine.getKillSwitchStatus().isActive).toBe(true);
    expect(riskEngine.getKillSwitchStatus().activeTrigger?.source).toBe(
      "DAILY_MAX_LOSS_REACHED"
    );
  });

  // 2. Daily profit target
  it("2. Daily profit target: blocks new entries when daily profit reaches +₹1,000 (DAILY_TARGET_REACHED)", () => {
    dailyRiskController.recordTradeClosed(1050);

    const evalRes = riskEngine.evaluatePaperTradeEntryRisk({
      signalId: "SIG-PROFIT-LOCK",
      symbol: "TCS",
      strategy: "Intraday Strategy",
      entryPrice: 4000,
      stopLossPrice: 3960,
      targetPrice: 4080,
      quantity: 5,
    });

    expect(evalRes.allowed).toBe(false);
    expect(evalRes.rejectionCode).toBe("DAILY_PROFIT_TARGET_REACHED");
    expect(evalRes.riskLockState).toBe("DAILY_TARGET_REACHED");
    expect(evalRes.dashboardRiskStatus).toBe("LOCKED");
  });

  // 3. Max trades per day
  it("3. Max trades per day: blocks 4th trade when 3 trades have already been executed today", () => {
    riskEngine.updateRiskSettings({ maxSimultaneousPositions: 5 });

    riskEngine.validateAndExecutePaperTrade({
      signalId: "SIG-DAY-1",
      symbol: "SBIN",
      strategy: "Swing",
      entryPrice: 800,
      stopLossPrice: 780,
      targetPrice: 840,
      quantity: 10,
    });
    riskEngine.validateAndExecutePaperTrade({
      signalId: "SIG-DAY-2",
      symbol: "ITC",
      strategy: "Swing",
      entryPrice: 450,
      stopLossPrice: 440,
      targetPrice: 470,
      quantity: 10,
    });
    riskEngine.validateAndExecutePaperTrade({
      signalId: "SIG-DAY-3",
      symbol: "INFY",
      strategy: "Swing",
      entryPrice: 1800,
      stopLossPrice: 1770,
      targetPrice: 1860,
      quantity: 10,
    });

    const fourth = riskEngine.evaluatePaperTradeEntryRisk({
      signalId: "SIG-DAY-4",
      symbol: "WIPRO",
      strategy: "Swing",
      entryPrice: 550,
      stopLossPrice: 540,
      targetPrice: 570,
      quantity: 10,
    });

    expect(fourth.allowed).toBe(false);
    expect(fourth.rejectionCode).toBe("MAX_TRADES_PER_DAY_REACHED");
  });

  // 4. Consecutive losses
  it("4. Consecutive losses: blocks new entries after 2 consecutive losing trades", () => {
    dailyRiskController.recordTradeClosed(-300);
    dailyRiskController.recordTradeClosed(-400);

    const evalRes = riskEngine.evaluatePaperTradeEntryRisk({
      signalId: "SIG-CONSEC-LOSS",
      symbol: "HDFCBANK",
      strategy: "Intraday",
      entryPrice: 1700,
      stopLossPrice: 1680,
      targetPrice: 1740,
      quantity: 10,
    });

    expect(evalRes.allowed).toBe(false);
    expect(evalRes.rejectionCode).toBe("MAX_CONSECUTIVE_LOSSES_REACHED");
  });

  // 5. Per-trade risk
  it("5. Per-trade risk: rejects trade whose risk-at-stop exceeds maxRiskPerTradeInr (₹2,500)", () => {
    // Entry 1000, SL 900 -> ₹100 risk/share * 30 shares = ₹3,000 > ₹2,500 limit
    const evalRes = riskEngine.evaluatePaperTradeEntryRisk({
      signalId: "SIG-PER-TRADE-RISK",
      symbol: "AXISBANK",
      strategy: "Swing",
      entryPrice: 1000,
      stopLossPrice: 900,
      targetPrice: 1200,
      quantity: 30,
    });

    expect(evalRes.allowed).toBe(false);
    expect(evalRes.rejectionCode).toBe("PER_TRADE_RISK_EXCEEDED");
    expect(evalRes.proposedTradeRiskAtStopInr).toBe(3000);
  });

  // 6. Portfolio exposure & total open risk
  it("6. Portfolio exposure & total open risk: rejects trade when combined portfolio exposure or total open risk exceeds limits", () => {
    riskEngine.updateRiskSettings({
      maxPortfolioExposureInr: 120_000,
      maxSingleSymbolExposureInr: 100_000,
      maxTotalOpenPositionRiskInr: 4_000,
    });

    // Trade 1: Exposure = 800 * 100 = ₹80,000, Risk = 20 * 100 = ₹2,000
    const t1 = riskEngine.validateAndExecutePaperTrade({
      signalId: "SIG-EXP-1",
      symbol: "SBIN",
      strategy: "Swing",
      entryPrice: 800,
      stopLossPrice: 780,
      targetPrice: 850,
      quantity: 100,
    });
    expect(t1.evaluation.allowed).toBe(true);

    // Trade 2: Exposure = 500 * 100 = ₹50,000 -> Total Exposure = ₹130,000 > ₹120,000 limit
    const t2 = riskEngine.evaluatePaperTradeEntryRisk({
      signalId: "SIG-EXP-2",
      symbol: "BEL",
      strategy: "Swing",
      entryPrice: 500,
      stopLossPrice: 485,
      targetPrice: 530,
      quantity: 100,
    });
    expect(t2.allowed).toBe(false);
    expect(t2.rejectionCode).toBe("PORTFOLIO_EXPOSURE_EXCEEDED");
  });

  // 7. Position concentration
  it("7. Position concentration: enforces maxSingleSymbolExposureInr and maxSimultaneousPositions", () => {
    // Default maxSingleSymbolExposureInr = ₹100,000. Proposed = 1500 * 80 = ₹120,000
    const singleSym = riskEngine.evaluatePaperTradeEntryRisk({
      signalId: "SIG-CONC-SYM",
      symbol: "LT",
      strategy: "Swing",
      entryPrice: 1500,
      stopLossPrice: 1480,
      targetPrice: 1560,
      quantity: 80,
    });
    expect(singleSym.allowed).toBe(false);
    expect(singleSym.rejectionCode).toBe("SINGLE_SYMBOL_EXPOSURE_EXCEEDED");

    // Set maxSimultaneousPositions = 1 and open 1 position
    riskEngine.updateRiskSettings({ maxSimultaneousPositions: 1 });
    riskEngine.validateAndExecutePaperTrade({
      signalId: "SIG-POS-1",
      symbol: "ITC",
      strategy: "Swing",
      entryPrice: 450,
      stopLossPrice: 440,
      targetPrice: 470,
      quantity: 20,
    });

    const secondPos = riskEngine.evaluatePaperTradeEntryRisk({
      signalId: "SIG-POS-2",
      symbol: "BHEL",
      strategy: "Swing",
      entryPrice: 250,
      stopLossPrice: 240,
      targetPrice: 270,
      quantity: 20,
    });
    expect(secondPos.allowed).toBe(false);
    expect(secondPos.rejectionCode).toBe("MAX_SIMULTANEOUS_POSITIONS_EXCEEDED");
  });

  // 8. Sector exposure
  it("8. Sector exposure: rejects trade that pushes sector concentration above maxSectorExposureInr", () => {
    riskEngine.updateRiskSettings({
      maxSectorExposureInr: 100_000,
      maxSingleSymbolExposureInr: 90_000,
    });

    // Trade 1 in BANKING: 1200 * 50 = ₹60,000
    const t1 = riskEngine.validateAndExecutePaperTrade({
      signalId: "SIG-SEC-1",
      symbol: "ICICIBANK",
      sector: "BANKING",
      strategy: "Swing",
      entryPrice: 1200,
      stopLossPrice: 1180,
      targetPrice: 1250,
      quantity: 50,
    });
    expect(t1.evaluation.allowed).toBe(true);

    // Trade 2 in BANKING: 1000 * 50 = ₹50,000 -> Sector exposure = ₹110,000 > ₹100,000
    const t2 = riskEngine.evaluatePaperTradeEntryRisk({
      signalId: "SIG-SEC-2",
      symbol: "AXISBANK",
      sector: "BANKING",
      strategy: "Swing",
      entryPrice: 1000,
      stopLossPrice: 980,
      targetPrice: 1040,
      quantity: 50,
    });
    expect(t2.allowed).toBe(false);
    expect(t2.rejectionCode).toBe("SECTOR_CONCENTRATION_EXCEEDED");
  });

  // 9. Kill Switch manual trigger
  it("9. Kill Switch manual trigger: transitions state to TRIGGERED, cancels pending entry intents, and keeps open positions visible & monitored", () => {
    // Open 1 position before Kill Switch
    const opened = riskEngine.validateAndExecutePaperTrade({
      signalId: "SIG-PRE-KS",
      symbol: "ONGC",
      strategy: "Swing",
      entryPrice: 260,
      stopLossPrice: 250,
      targetPrice: 280,
      quantity: 50,
    });
    expect(opened.position?.status).toBe("OPEN");

    // Register a pending entry intent
    const intent = riskEngine.registerPendingEntryIntent({
      signalId: "SIG-PENDING-1",
      symbol: "NTPC",
      strategy: "Swing",
    });
    expect(intent.status).toBe("PENDING");

    // Trigger manual Kill Switch
    const ks = riskEngine.triggerKillSwitch({
      source: "MANUAL_EMERGENCY_BUTTON",
      reason: "Emergency operator shutdown test",
      actor: "TEST_OPERATOR",
    });

    expect(ks.state).toBe("TRIGGERED");
    expect(ks.isActive).toBe(true);
    expect(ks.autoEntryProcessingEnabled).toBe(false);
    expect(ks.pendingIntentsCancelledCount).toBe(1);
    expect(ks.activeTrigger?.affectedSymbols).toContain("ONGC");

    // Existing open position remains open and continues monitoring on fresh price ticks
    const monitored = paperEngine.processMarketPriceUpdate({
      symbol: "ONGC",
      price: 282, // hits target 280
    });
    expect(monitored[0].status).toBe("CLOSED");
    expect(monitored[0].exitReason).toBe("TARGET_HIT");
  });

  // 10. Automatic risk trigger
  it("10. Automatic risk trigger: repeated execution errors (>=3) automatically trigger Kill Switch", () => {
    expect(riskEngine.getKillSwitchStatus().isActive).toBe(false);

    riskEngine.setWatchdogFaultState({ consecutiveApiErrors: 3 });

    const ks = riskEngine.getKillSwitchStatus();
    expect(ks.isActive).toBe(true);
    expect(ks.activeTrigger?.source).toBe("REPEATED_EXECUTION_ERRORS");
  });

  // 11. Entry blocked after Kill Switch
  it("11. Entry blocked after Kill Switch: all new paper trade requests are rejected with KILL_SWITCH_ACTIVE", () => {
    riskEngine.triggerKillSwitch({
      source: "MANUAL_EMERGENCY_BUTTON",
      reason: "Operator emergency lock",
    });

    const res = riskEngine.validateAndExecutePaperTrade({
      signalId: "SIG-AFTER-KS",
      symbol: "SUNPHARMA",
      strategy: "Strategy 03 4H",
      entryPrice: 1900,
      stopLossPrice: 1860,
      targetPrice: 1980,
      quantity: 10,
    });

    expect(res.evaluation.allowed).toBe(false);
    expect(res.evaluation.rejectionCode).toBe("KILL_SWITCH_ACTIVE");
    expect(res.position).toBeNull();
  });

  // 12. Kill Switch persistence after restart
  it("12. Kill Switch persistence after restart: active Kill Switch remains TRIGGERED across backend restart and never auto-resets", () => {
    riskEngine.triggerKillSwitch({
      source: "DATA_INTEGRITY_FAILURE",
      reason: "Critical data corruption detected",
    });

    // Simulate backend restart by instantiating a new CentralizedRiskManagementEngine against the same riskStorage
    const restartedRiskEngine = new CentralizedRiskManagementEngine({
      paperEngine,
      dailyRiskController,
      safetyLock,
      storage: riskStorage,
      autoLoadOnInit: true,
    });

    const ksAfterRestart = restartedRiskEngine.getKillSwitchStatus();
    expect(ksAfterRestart.isActive).toBe(true);
    expect(ksAfterRestart.state).toBe("TRIGGERED");
    expect(ksAfterRestart.activeTrigger?.source).toBe("DATA_INTEGRITY_FAILURE");

    // Entry after restart is still blocked
    const evalAfterRestart = restartedRiskEngine.evaluatePaperTradeEntryRisk({
      signalId: "SIG-POST-RESTART-KS",
      symbol: "HAL",
      strategy: "Swing",
      entryPrice: 4200,
      stopLossPrice: 4100,
      targetPrice: 4400,
      quantity: 5,
    });
    expect(evalAfterRestart.allowed).toBe(false);
    expect(evalAfterRestart.rejectionCode).toBe("KILL_SWITCH_ACTIVE");
  });

  // 13. Reset validation
  it("13. Reset validation: succeeds when trigger is acknowledged, system/data/reconciliation are healthy, and user explicitly confirms with reason", () => {
    riskEngine.triggerKillSwitch({
      source: "MANUAL_EMERGENCY_BUTTON",
      reason: "Routine drill",
      actor: "OPERATOR_1",
    });

    // Step 1: Acknowledge trigger (TRIGGERED -> RECOVERY_PENDING -> RESET_REQUIRED)
    const acked = riskEngine.acknowledgeKillSwitch({
      actor: "OPERATOR_1",
      reviewNote: "Verified drill state and reconciled positions",
    });
    expect(acked.state).toBe("RESET_REQUIRED");
    expect(acked.activeTrigger?.acknowledged).toBe(true);

    // Step 2: Reset Kill Switch with explicit confirmation and reason
    const reset = riskEngine.resetKillSwitch({
      actor: "OPERATOR_1",
      resetReason: "All health checks green and positions reconciled",
      reviewedTriggerReason: true,
      explicitConfirmation: true,
    });

    expect(reset.state).toBe("ARMED");
    expect(reset.isActive).toBe(false);
    expect(reset.resetHistory).toHaveLength(1);
    expect(reset.resetHistory[0].resetReason).toContain("All health checks green");
  });

  // 14. Invalid reset attempt
  it("14. Invalid reset attempt: blocks reset if unacknowledged, unconfirmed, missing reason, or while risk/data health is degraded", () => {
    riskEngine.triggerKillSwitch({
      source: "MANUAL_EMERGENCY_BUTTON",
      reason: "Active emergency",
    });

    // Attempt reset BEFORE acknowledgement
    expect(() =>
      riskEngine.resetKillSwitch({
        actor: "OPERATOR_1",
        resetReason: "Trying to reset early",
        reviewedTriggerReason: true,
        explicitConfirmation: true,
      })
    ).toThrow(/KILL_SWITCH_RESET_DENIED/);

    riskEngine.acknowledgeKillSwitch({ actor: "OPERATOR_1" });

    // Attempt reset without explicitConfirmation
    expect(() =>
      riskEngine.resetKillSwitch({
        actor: "OPERATOR_1",
        resetReason: "Valid length reason",
        reviewedTriggerReason: true,
        explicitConfirmation: false,
      })
    ).toThrow(/Explicit manual confirmation is required/);

    // Attempt reset while market data is disconnected
    paperEngine.handleMarketDataInterruption({
      issueType: "MARKET_DATA_DISCONNECT",
      detail: "Feed offline",
    });
    expect(() =>
      riskEngine.resetKillSwitch({
        actor: "OPERATOR_1",
        resetReason: "Trying to reset while feed offline",
        reviewedTriggerReason: true,
        explicitConfirmation: true,
      })
    ).toThrow(/Market data feed is not HEALTHY/);

    expect(riskEngine.getKillSwitchStatus().isActive).toBe(true);
  });

  // 15. Risk engine failure
  it("15. Risk engine failure: fails closed (SYSTEM_RISK_FAILURE) when risk engine or controller is unavailable", () => {
    riskEngine.setWatchdogFaultState({ riskControllerAvailable: false });

    const lock = riskEngine.getRiskLockState();
    expect(lock.riskLockState).toBe("SYSTEM_RISK_FAILURE");
    expect(lock.dashboardRiskStatus).toBe("CRITICAL");

    const evalRes = riskEngine.evaluatePaperTradeEntryRisk({
      signalId: "SIG-FAIL-CLOSED",
      symbol: "ITC",
      strategy: "Swing",
      entryPrice: 450,
      stopLossPrice: 440,
      targetPrice: 470,
      quantity: 10,
    });
    expect(evalRes.allowed).toBe(false);
    expect(evalRes.rejectionCode).toBe("SYSTEM_RISK_FAILURE");
  });

  // 16. Watchdog failure
  it("16. Watchdog failure: detects stopped paper engine and fails closed on entry attempts", () => {
    paperEngine.setEngineRunning(false, "Unexpected engine halt");

    const wd = riskEngine.evaluateWatchdog();
    expect(wd.paperEngineHealth).toBe("FAILED");
    expect(wd.failClosedActive).toBe(true);

    const evalRes = riskEngine.evaluatePaperTradeEntryRisk({
      signalId: "SIG-WD-STOPPED",
      symbol: "SBIN",
      strategy: "Swing",
      entryPrice: 800,
      stopLossPrice: 785,
      targetPrice: 830,
      quantity: 10,
    });
    expect(evalRes.allowed).toBe(false);
    expect(evalRes.rejectionCode).toBe("WATCHDOG_HEALTH_FAILURE");
  });

  // 17. Missing market data
  it("17. Missing market data: rejects entry when dataFreshness is DATA_UNAVAILABLE", () => {
    const evalRes = riskEngine.evaluatePaperTradeEntryRisk({
      signalId: "SIG-MISSING-DATA",
      symbol: "MARUTI",
      strategy: "Swing",
      entryPrice: 11000,
      stopLossPrice: 10850,
      targetPrice: 11300,
      quantity: 1,
      dataFreshness: "DATA_UNAVAILABLE",
    });

    expect(evalRes.allowed).toBe(false);
    expect(evalRes.rejectionCode).toBe("STALE_OR_MISSING_MARKET_DATA");
  });

  // 18. Stale market data
  it("18. Stale market data: rejects entry when dataFreshness is DATA_STALE or dataAgeSeconds exceeds maxDataAgeSeconds (300s)", () => {
    const evalRes = riskEngine.evaluatePaperTradeEntryRisk({
      signalId: "SIG-STALE-DATA",
      symbol: "M&M",
      strategy: "Swing",
      entryPrice: 2900,
      stopLossPrice: 2850,
      targetPrice: 3000,
      quantity: 5,
      dataAgeSeconds: 450, // > 300s limit
    });

    expect(evalRes.allowed).toBe(false);
    expect(evalRes.rejectionCode).toBe("STALE_OR_MISSING_MARKET_DATA");
  });

  // 19. Duplicate signals
  it("19. Duplicate signals: rejects duplicate signalId or duplicate active symbol+strategy in CentralizedRiskManagementEngine", () => {
    const first = riskEngine.validateAndExecutePaperTrade({
      signalId: "SIG-DUP-14",
      symbol: "BEL",
      strategy: "Strategy 03 4H",
      entryPrice: 310,
      stopLossPrice: 300,
      targetPrice: 330,
      quantity: 50,
    });
    expect(first.evaluation.allowed).toBe(true);

    const second = riskEngine.evaluatePaperTradeEntryRisk({
      signalId: "SIG-DUP-14",
      symbol: "BEL",
      strategy: "Strategy 03 4H",
      entryPrice: 311,
      stopLossPrice: 300,
      targetPrice: 330,
      quantity: 50,
    });
    expect(second.allowed).toBe(false);
    expect(second.rejectionCode).toBe("DUPLICATE_SYMBOL_STRATEGY_Or_SIGNAL");
  });

  // 20. Concurrent entries & manual STOP NEW ENTRIES control
  it("20. Concurrent entries & STOP NEW ENTRIES: pausing entries blocks new trades without closing existing open positions", () => {
    const openTrade = riskEngine.validateAndExecutePaperTrade({
      signalId: "SIG-OPEN-KEEP",
      symbol: "COALINDIA",
      strategy: "Swing",
      entryPrice: 480,
      stopLossPrice: 465,
      targetPrice: 510,
      quantity: 20,
    });
    expect(openTrade.position?.status).toBe("OPEN");

    // Operator clicks STOP NEW ENTRIES
    riskEngine.setManualEntryStop({
      stopped: true,
      reason: "Volatility spike — pausing new entries",
      actor: "OPERATOR",
    });

    // Existing open position is NOT closed
    expect(paperEngine.getOpenPositions()).toHaveLength(1);

    // New entry is blocked
    const blocked = riskEngine.evaluatePaperTradeEntryRisk({
      signalId: "SIG-PAUSED-1",
      symbol: "NTPC",
      strategy: "Swing",
      entryPrice: 400,
      stopLossPrice: 390,
      targetPrice: 420,
      quantity: 20,
    });
    expect(blocked.allowed).toBe(false);
    expect(blocked.rejectionCode).toBe("MANUAL_ENTRY_STOP_ACTIVE");

    // Operator clicks RESUME ENTRIES
    riskEngine.setManualEntryStop({ stopped: false, actor: "OPERATOR" });
    const resumed = riskEngine.evaluatePaperTradeEntryRisk({
      signalId: "SIG-PAUSED-1",
      symbol: "NTPC",
      strategy: "Swing",
      entryPrice: 400,
      stopLossPrice: 390,
      targetPrice: 420,
      quantity: 20,
    });
    expect(resumed.allowed).toBe(true);
  });

  // 21. Position reconciliation & anomaly escalation
  it("21. Position reconciliation: detects critical position anomalies (corrupted quantity, missing SL, risk mismatch) and escalates to Kill Switch", () => {
    const anomalies = riskEngine.auditPositionsAndPortfolioGuardrails([
      {
        tradeId: "CORRUPT-POS-1",
        originatingSignalId: "SIG-CORRUPT",
        idempotencyKey: "IDEMP-CORRUPT",
        symbol: "BADSTOCK",
        companyName: "Bad Stock",
        exchange: "NSE",
        strategy: "Swing",
        side: "LONG",
        status: "OPEN",
        entryPrice: 500,
        currentPrice: 500,
        lastReliablePrice: 500,
        lastReliablePriceTimestampIso: "2026-11-28T10:00:00.000Z",
        lastPriceUpdateTimestampIso: "2026-11-28T10:00:00.000Z",
        quantity: -5, // CORRUPTED NEGATIVE QUANTITY
        allocatedCapitalInr: 2500,
        initialStopLossPrice: 0, // MISSING STOP LOSS
        stopLossPrice: 0,
        trailingStopEnabled: false,
        trailingStopDistance: null,
        targetPrice: 550,
        targetOptionalPermitted: false,
        unrealizedPnlInr: 0,
        unrealizedPnlPct: 0,
        realizedPnlInr: null,
        realizedPnlPct: null,
        riskExposureInr: 99999, // RISK CALCULATION MISMATCH
        riskExposurePct: 10,
        entryTimestampIso: "2026-11-28T10:00:00.000Z",
        exitTimestampIso: null,
        exitPrice: null,
        exitReason: null,
        positionAgeSeconds: 10,
        durationSeconds: 10,
        dataFreshness: "FRESH",
        dataWarningReason: null,
        updatedAtIso: "2026-11-28T10:00:00.000Z",
      },
    ]);

    expect(anomalies.length).toBeGreaterThanOrEqual(2);
    expect(
      anomalies.some((a) => a.anomalyType === "NEGATIVE_OR_CORRUPTED_QUANTITY")
    ).toBe(true);
    expect(riskEngine.getKillSwitchStatus().isActive).toBe(true);
    expect(riskEngine.getKillSwitchStatus().activeTrigger?.source).toBe(
      "ABNORMAL_POSITION_DETECTED"
    );
  });

  // 22. Audit log integrity & safety invariants
  it("22. Audit log integrity & safety invariants: events are frozen with Object.freeze, LIVE_TRADING=false, BROKER_EXECUTION=false, and dashboard renders all controls", () => {
    expect(PHASE14_LIVE_TRADING_ENABLED).toBe(false);
    expect(PHASE14_BROKER_EXECUTION_ENABLED).toBe(false);

    riskEngine.validateAndExecutePaperTrade({
      signalId: "SIG-AUDIT-1",
      symbol: "RELIANCE",
      strategy: "Swing",
      entryPrice: 1300,
      stopLossPrice: 1275,
      targetPrice: 1350,
      quantity: 10,
    });

    const logs = riskEngine.getAuditLog();
    expect(logs.length).toBeGreaterThan(0);
    expect(Object.isFrozen(logs[0])).toBe(true);
    expect(Object.isFrozen(logs[0].riskValuesAtEvent)).toBe(true);

    expect(() => {
      (logs[0] as unknown as Record<string, unknown>).reason = "Tampered";
    }).toThrow();

    const snap = riskEngine.getSnapshot();
    expect(snap.safetyInvariants.liveTradingEnabled).toBe(false);
    expect(snap.safetyInvariants.brokerExecutionEnabled).toBe(false);
    expect(snap.safetyInvariants.realBrokerOrdersCount).toBe(0);

    const html = renderToStaticMarkup(
      React.createElement(RiskEmergencyControlDashboard, {
        initialSnapshot: snap,
      })
    );
    expect(html).toContain("Phase 14 — Advanced Risk Management");
    expect(html).toContain("STOP NEW ENTRIES");
    expect(html).toContain("RESUME ENTRIES");
    expect(html).toContain("TRIGGER KILL SWITCH");
    expect(html).toContain("RESET KILL SWITCH");
    expect(html).toContain("System Health Watchdog");
    expect(html).toContain("Immutable Risk-Event Audit Log");
  });
});

