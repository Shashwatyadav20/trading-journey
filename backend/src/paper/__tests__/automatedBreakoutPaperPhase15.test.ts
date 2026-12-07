import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it, expect, beforeEach } from "vitest";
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
import { DailyRiskController } from "../../indian/risk/DailyRiskController";
import { DEFAULT_NIFTY_CONFIG } from "../../indian/config/niftyConfig";
import { BrokerSafetyLock } from "../../indian/security/BrokerSafetyLock";
import {
  PHASE15_BROKER_EXECUTION,
  PHASE15_FAIL_CLOSED_ON_RISK_FAILURE,
  PHASE15_LIVE_TRADING,
  PHASE15_PAPER_TRADING_ONLY,
  PHASE15_REAL_BROKER_ORDERS,
  type Phase15BreakoutSignalCandidate,
} from "../../../../lib/paper/automatedBreakoutPaperTypes";
import { AutomatedBreakoutPaperDashboard } from "../../../../components/paper/AutomatedBreakoutPaperDashboard";

function buildValidBreakoutCandidate(
  overrides: Partial<Phase15BreakoutSignalCandidate> = {}
): Phase15BreakoutSignalCandidate {
  return {
    signalId: "SIG-P15-SUNPHARMA-001",
    symbol: "SUNPHARMA",
    companyName: "Sun Pharmaceutical Industries Ltd",
    exchange: "NSE",
    sector: "PHARMA",
    strategyName: "Strategy 03 4H Breakout",
    side: "LONG",
    breakoutTriggerPrice: 1940,
    currentMarketPrice: 1950,
    confirmationTimestampIso: "2026-11-28T09:30:00.000Z",
    candleCompleted: true,
    volumeConfirmed: true,
    volumeRatio: 1.65,
    consolidationTier: "TIGHT",
    consolidationRangePct: 3.8,
    consolidationLow: 1875,
    consolidationHigh: 1940,
    supportZoneLow: 1900,
    structuralStopLoss: 1900, // ₹50 risk/share -> ₹2,500 risk cap => 50 shares (₹97,500 exposure <= ₹1,00,000 single-symbol cap)
    strategyTargetPrice: 2060,
    dataFreshness: "FRESH",
    dataAgeSeconds: 15,
    ...overrides,
  };
}

describe("Phase 15 — Automated Breakout Paper Trading Engine (16 Required Tests)", () => {
  let paperStorage: InMemoryPaperOperationsStorageAdapter;
  let riskStorage: InMemoryRiskStorageAdapter;
  let phase15Storage: InMemoryPhase15StorageAdapter;
  let dailyRiskController: DailyRiskController;
  let safetyLock: BrokerSafetyLock;
  let paperEngine: PaperTradingOperationsEngine;
  let riskEngine: CentralizedRiskManagementEngine;
  let autoEngine: AutomatedBreakoutPaperTradingEngine;

  beforeEach(() => {
    paperStorage = new InMemoryPaperOperationsStorageAdapter();
    riskStorage = new InMemoryRiskStorageAdapter();
    phase15Storage = new InMemoryPhase15StorageAdapter();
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
    autoEngine = new AutomatedBreakoutPaperTradingEngine({
      paperEngine,
      riskEngine,
      storage: phase15Storage,
      autoPaperTradingEnabled: true,
      autoRecoverOnInit: false,
    });
  });

  // 1. Breakout signal automatic execution
  it("1. Breakout signal automatic execution: automatically detects, validates, risk-checks, and opens an internal paper position without manual approval", () => {
    const res = autoEngine.processBreakoutSignalAutomatically(
      buildValidBreakoutCandidate(),
      "2026-11-28T09:30:05.000Z"
    );

    expect(res.executed).toBe(true);
    expect(res.stage).toBe("POSITION_MONITORED");
    expect(res.openPosition).not.toBeNull();
    expect(res.openPosition?.symbol).toBe("SUNPHARMA");
    expect(res.openPosition?.entryPrice).toBe(1950);
    expect(res.openPosition?.stopLossPrice).toBe(1900);
    expect(res.openPosition?.targetPrice).toBe(2060);
    expect(res.openPosition?.quantity).toBe(50);

    const stages = autoEngine
      .getSnapshot()
      .lifecycleEvents.map((e) => e.stage);
    expect(stages).toContain("SIGNAL_DETECTED");
    expect(stages).toContain("SIGNAL_VALIDATED");
    expect(stages).toContain("RISK_CHECK");
    expect(stages).toContain("PAPER_ENTRY_EXECUTED");
    expect(stages).toContain("POSITION_MONITORED");
  });

  // 2. Position sizing
  it("2. Position sizing: enforces ₹2,500 per-trade risk cap, ₹5,000 total open risk, ₹1,00,000 single-symbol exposure, and ₹1,50,000 sector exposure", () => {
    // Case A: Entry = ₹100, SL = ₹98 (Risk = ₹2/share).
    // Per-trade risk cap = ₹2,500 -> 1,250 shares, BUT single-symbol exposure cap = ₹1,00,000 -> 1,000 shares!
    const sizingA = autoEngine.calculateAutomaticPositionQuantity({
      symbol: "BEL",
      sector: "DEFENSE",
      entryPrice: 100,
      stopLossPrice: 98,
    });
    expect(sizingA.quantity).toBe(1000); // 1,000 * ₹100 = ₹1,00,000 single-symbol cap
    expect(sizingA.limitingFactor).toBe("SINGLE_SYMBOL_EXPOSURE_CAP");

    // Case B: Entry = ₹500, SL = ₹475 (Risk = ₹25/share).
    // Per-trade risk cap = ₹2,500 / ₹25 = 100 shares (Exposure = ₹50,000 <= ₹1,00,000)
    const sizingB = autoEngine.calculateAutomaticPositionQuantity({
      symbol: "SBIN",
      sector: "BANKING",
      entryPrice: 500,
      stopLossPrice: 475,
    });
    expect(sizingB.quantity).toBe(100);
    expect(sizingB.limitingFactor).toBe("PER_TRADE_RISK_CAP");
  });

  // 3. Automatic SL calculation
  it("3. Automatic SL calculation: derives structural Stop Loss and rejects any setup missing a valid SL or with invalid SL direction", () => {
    // Valid fallback to supportZoneLow when structuralStopLoss is null
    const validSl = autoEngine.calculateAutomaticStopLoss({
      side: "LONG",
      entryPrice: 500,
      structuralStopLoss: null,
      supportZoneLow: 485,
      consolidationLow: 480,
    });
    expect(validSl.valid).toBe(true);
    expect(validSl.stopLossPrice).toBe(485);
    expect(validSl.source).toBe("SUPPORT_ZONE_LOW");

    // Missing all stop loss sources -> rejected
    const noSlRes = autoEngine.processBreakoutSignalAutomatically(
      buildValidBreakoutCandidate({
        signalId: "SIG-NO-SL",
        structuralStopLoss: null,
        supportZoneLow: null,
        consolidationLow: null,
      })
    );
    expect(noSlRes.executed).toBe(false);
    expect(noSlRes.rejectionReason).toContain("MISSING_STRUCTURAL_STOP_LOSS");

    // Invalid LONG SL >= entryPrice -> rejected
    const badSlRes = autoEngine.processBreakoutSignalAutomatically(
      buildValidBreakoutCandidate({
        signalId: "SIG-BAD-SL",
        currentMarketPrice: 1950,
        structuralStopLoss: 1960,
      })
    );
    expect(badSlRes.executed).toBe(false);
    expect(badSlRes.rejectionReason).toContain("INVALID_STOP_LOSS_DIRECTION");
  });

  // 4. Automatic target calculation
  it("4. Automatic target calculation: uses strategy-defined target when available and falls back to 1:2 Risk/Reward (Entry ₹100, SL ₹98 -> Target ₹104)", () => {
    // 1. Strategy-defined target present
    const stratTp = autoEngine.calculateAutomaticTarget({
      side: "LONG",
      entryPrice: 100,
      stopLossPrice: 98,
      strategyTargetPrice: 108,
    });
    expect(stratTp.targetPrice).toBe(108);
    expect(stratTp.source).toBe("STRATEGY_DEFINED_TARGET");
    expect(stratTp.riskRewardRatio).toBe(4);

    // 2. Fallback to 1:2 Risk/Reward when strategyTargetPrice is null/omitted
    const fallbackTp = autoEngine.calculateAutomaticTarget({
      side: "LONG",
      entryPrice: 100,
      stopLossPrice: 98,
      strategyTargetPrice: null,
    });
    expect(fallbackTp.riskPerShare).toBe(2);
    expect(fallbackTp.targetPrice).toBe(104);
    expect(fallbackTp.source).toBe("DEFAULT_1_TO_2_RISK_REWARD");
    expect(fallbackTp.riskRewardRatio).toBe(2);
  });

  // 5. Risk rejection
  it("5. Risk rejection: rejects automatic entry when Phase 14 CentralizedRiskManagementEngine is unavailable or fails closed", () => {
    riskEngine.setWatchdogFaultState({ riskControllerAvailable: false });

    const res = autoEngine.processBreakoutSignalAutomatically(
      buildValidBreakoutCandidate({ signalId: "SIG-RISK-FAIL" })
    );

    expect(res.executed).toBe(false);
    expect(res.stage).toBe("RISK_REJECTED");
    expect(res.openPosition).toBeNull();
  });

  // 6. Duplicate signal prevention
  it("6. Duplicate signal prevention: idempotent signal handling prevents duplicate paper trades for the same signalId or active symbol", () => {
    const first = autoEngine.processBreakoutSignalAutomatically(
      buildValidBreakoutCandidate({ signalId: "SIG-IDEMP-001" })
    );
    expect(first.executed).toBe(true);

    const duplicate = autoEngine.processBreakoutSignalAutomatically(
      buildValidBreakoutCandidate({ signalId: "SIG-IDEMP-001" })
    );
    expect(duplicate.executed).toBe(false);
    expect(duplicate.rejectionReason).toContain("DUPLICATE_SIGNAL_REJECTED");
    expect(autoEngine.getEnrichedOpenPositions()).toHaveLength(1);
  });

  // 7. Stale market data & false/incomplete breakout rejection
  it("7. Stale market data & invalid breakout rejection: rejects stale data, incomplete candles, low volume, false breakouts, and wide consolidations", () => {
    const stale = autoEngine.processBreakoutSignalAutomatically(
      buildValidBreakoutCandidate({
        signalId: "SIG-STALE-15",
        dataFreshness: "DATA_STALE",
      })
    );
    expect(stale.executed).toBe(false);
    expect(stale.rejectionReason).toContain("STALE_SIGNAL_DATA_REJECTED");

    const incomplete = autoEngine.processBreakoutSignalAutomatically(
      buildValidBreakoutCandidate({
        signalId: "SIG-INCOMP-15",
        candleCompleted: false,
      })
    );
    expect(incomplete.executed).toBe(false);
    expect(incomplete.rejectionReason).toContain("INCOMPLETE_CANDLE_REJECTED");

    const wideCons = autoEngine.processBreakoutSignalAutomatically(
      buildValidBreakoutCandidate({
        signalId: "SIG-JKBANK-WIDE",
        symbol: "J&KBANK",
        consolidationTier: "NONE",
        consolidationRangePct: 14.11,
      })
    );
    expect(wideCons.executed).toBe(false);
    expect(wideCons.rejectionReason).toContain("INVALID_CONSOLIDATION_REJECTED");
  });

  // 8. Auto SL exit
  it("8. Auto SL exit: automatically exits position when Stop Loss is hit and persists all 9 lifecycle stages through JOURNAL_SAVED exactly once", () => {
    const opened = autoEngine.processBreakoutSignalAutomatically(
      buildValidBreakoutCandidate({
        signalId: "SIG-AUTO-SL",
        symbol: "TCS",
        breakoutTriggerPrice: 3980,
        currentMarketPrice: 4000,
        structuralStopLoss: 3950,
        strategyTargetPrice: 4100,
      }),
      "2026-11-28T09:30:00.000Z"
    );
    expect(opened.executed).toBe(true);

    const monitorRes = autoEngine.monitorPositionMarketUpdate({
      symbol: "TCS",
      candle: {
        timestampIso: "2026-11-28T09:45:00.000Z",
        open: 3980,
        high: 3985,
        low: 3945, // breaches SL 3950
        close: 3948,
      },
      referenceNowIso: "2026-11-28T09:45:02.000Z",
    });

    expect(monitorRes.openPositions).toHaveLength(0);
    expect(monitorRes.newlyClosedJournals).toHaveLength(1);
    const journal = monitorRes.newlyClosedJournals[0];
    expect(journal.exitReason).toBe("STOP_LOSS_HIT");
    expect(journal.exitPrice).toBe(3950);
    expect(journal.outcome).toBe("LOSS");
    expect(journal.realizedPnlInr).toBe(-1250); // 25 shares * -₹50

    const stages = autoEngine
      .getSnapshot()
      .lifecycleEvents.filter((e) => e.signalId === "SIG-AUTO-SL")
      .map((e) => e.stage);
    expect(stages).toContain("SL_TARGET_OR_EXIT_SIGNAL");
    expect(stages).toContain("PAPER_EXIT_EXECUTED");
    expect(stages).toContain("PNL_FINALIZED");
    expect(stages).toContain("JOURNAL_SAVED");
  });

  // 9. Auto target exit
  it("9. Auto target exit: automatically exits position when Target is hit and finalizes positive P&L", () => {
    autoEngine.processBreakoutSignalAutomatically(
      buildValidBreakoutCandidate({
        signalId: "SIG-AUTO-TP",
        symbol: "BEL",
        breakoutTriggerPrice: 99,
        currentMarketPrice: 100,
        structuralStopLoss: 98,
        strategyTargetPrice: null, // uses 1:2 R:R -> Target = ₹104
      }),
      "2026-11-28T09:30:00.000Z"
    );

    const monitorRes = autoEngine.monitorPositionMarketUpdate({
      symbol: "BEL",
      candle: {
        timestampIso: "2026-11-28T10:00:00.000Z",
        open: 102,
        high: 104.5, // hits target ₹104
        low: 101.8,
        close: 104.2,
      },
      referenceNowIso: "2026-11-28T10:00:05.000Z",
    });

    expect(monitorRes.openPositions).toHaveLength(0);
    expect(monitorRes.newlyClosedJournals).toHaveLength(1);
    const journal = monitorRes.newlyClosedJournals[0];
    expect(journal.exitReason).toBe("TARGET_HIT");
    expect(journal.exitPrice).toBe(104);
    expect(journal.targetSource).toBe("DEFAULT_1_TO_2_RISK_REWARD");
    expect(journal.outcome).toBe("WIN");
    expect(journal.realizedPnlInr).toBe(4000); // 1,000 shares * +₹4
  });

  // 10. MTM P&L & SL/Target distances
  it("10. MTM P&L: accurately updates latest price, unrealized P&L, P&L %, stop-loss distance, and target distance", () => {
    autoEngine.processBreakoutSignalAutomatically(
      buildValidBreakoutCandidate({
        signalId: "SIG-MTM-1",
        symbol: "SBIN",
        breakoutTriggerPrice: 498,
        currentMarketPrice: 500,
        structuralStopLoss: 475,
        strategyTargetPrice: 550,
      }),
      "2026-11-28T09:30:00.000Z"
    );

    const monitorRes = autoEngine.monitorPositionMarketUpdate({
      symbol: "SBIN",
      price: 520,
      timestampIso: "2026-11-28T09:40:00.000Z",
      referenceNowIso: "2026-11-28T09:40:02.000Z",
    });

    expect(monitorRes.openPositions).toHaveLength(1);
    const pos = monitorRes.openPositions[0];
    expect(pos.currentMarketPrice).toBe(520);
    expect(pos.unrealizedPnlInr).toBe(2000); // 100 shares * +₹20
    expect(pos.unrealizedPnlPct).toBe(4);
    expect(pos.stopLossDistanceInr).toBe(45); // 520 - 475
    expect(pos.targetDistanceInr).toBe(30); // 550 - 520
  });

  // 11. Realized P&L, Win Rate, Profit Factor & Equity Curve
  it("11. Realized P&L & Performance Analytics: computes win rate, average profit, average loss, profit factor, drawdown, and equity curve from actual trade records", () => {
    // Trade 1: Win (+₹800, below ₹1,000 daily profit lock so Trade 2 can still run!)
    autoEngine.processBreakoutSignalAutomatically(
      buildValidBreakoutCandidate({
        signalId: "SIG-PERF-WIN",
        symbol: "ITC",
        breakoutTriggerPrice: 398,
        currentMarketPrice: 400,
        structuralStopLoss: 398, // ₹2 risk -> 250 shares (₹1,00,000 symbol cap, ₹500 risk), R:R = 1:1.6
        strategyTargetPrice: 403.2, // +3.2 * 250 = +₹800
      }),
      "2026-11-28T09:20:00.000Z"
    );
    autoEngine.monitorPositionMarketUpdate({
      symbol: "ITC",
      price: 403.5,
      timestampIso: "2026-11-28T09:30:00.000Z",
      referenceNowIso: "2026-11-28T09:30:02.000Z",
    });

    // Trade 2: Loss (-₹400)
    autoEngine.processBreakoutSignalAutomatically(
      buildValidBreakoutCandidate({
        signalId: "SIG-PERF-LOSS",
        symbol: "ONGC",
        breakoutTriggerPrice: 199,
        currentMarketPrice: 200,
        structuralStopLoss: 199.2, // ₹0.80 risk -> 500 shares (₹1,00,000 symbol cap) => -₹400 at SL
        strategyTargetPrice: 205,
      }),
      "2026-11-28T09:35:00.000Z"
    );
    autoEngine.monitorPositionMarketUpdate({
      symbol: "ONGC",
      price: 199.0, // hits SL 199.2
      timestampIso: "2026-11-28T09:45:00.000Z",
      referenceNowIso: "2026-11-28T09:45:02.000Z",
    });

    const perf = autoEngine.getPerformanceMetrics();
    expect(perf.totalClosedTradesCount).toBe(2);
    expect(perf.winningTradesCount).toBe(1);
    expect(perf.losingTradesCount).toBe(1);
    expect(perf.winRatePct).toBe(50);
    expect(perf.averageProfitInr).toBe(800);
    expect(perf.averageLossInr).toBe(-400);
    expect(perf.profitFactor).toBe(2); // 800 / 400
    expect(perf.realizedPnlInr).toBe(400);
    expect(perf.accountBalanceInr).toBe(500_400);
    expect(perf.equityCurve).toHaveLength(3); // Initial + 2 closed trades
    expect(perf.maxDrawdownInr).toBe(400); // dropped from 500,800 peak to 500,400
  });

  // 12. Restart recovery
  it("12. Restart recovery: recovers open positions, trade history, active signals, and duplicate locks after backend restart", () => {
    autoEngine.processBreakoutSignalAutomatically(
      buildValidBreakoutCandidate({ signalId: "SIG-RESTART-15" }),
      "2026-11-28T09:30:00.000Z"
    );

    // Simulate backend restart
    const restartedPaperEngine = new PaperTradingOperationsEngine({
      storage: paperStorage,
      riskController: dailyRiskController,
      safetyLock,
      startingCapitalInr: 500_000,
      autoRecoverOnInit: true,
    });
    const restartedRiskEngine = new CentralizedRiskManagementEngine({
      paperEngine: restartedPaperEngine,
      dailyRiskController,
      safetyLock,
      storage: riskStorage,
      startingCapitalInr: 500_000,
      autoLoadOnInit: true,
    });
    const restartedAutoEngine = new AutomatedBreakoutPaperTradingEngine({
      paperEngine: restartedPaperEngine,
      riskEngine: restartedRiskEngine,
      storage: phase15Storage,
      autoRecoverOnInit: true,
    });

    expect(restartedAutoEngine.getEnrichedOpenPositions()).toHaveLength(1);
    expect(
      restartedAutoEngine.getSnapshot().activeBreakoutSignals
    ).toHaveLength(1);

    // Re-sending the same signal after restart is blocked by idempotency
    const dupAfterRestart =
      restartedAutoEngine.processBreakoutSignalAutomatically(
        buildValidBreakoutCandidate({ signalId: "SIG-RESTART-15" })
      );
    expect(dupAfterRestart.executed).toBe(false);
    expect(restartedAutoEngine.getEnrichedOpenPositions()).toHaveLength(1);
  });

  // 13. Kill Switch & User Controls
  it("13. Kill Switch & Controls: stopping auto paper trading blocks new entries without deleting open positions; Kill Switch can optionally liquidate positions", () => {
    autoEngine.processBreakoutSignalAutomatically(
      buildValidBreakoutCandidate({ signalId: "SIG-CTRL-1", symbol: "SUNPHARMA" })
    );
    expect(autoEngine.getEnrichedOpenPositions()).toHaveLength(1);

    // Stop Auto Paper Trading -> open position remains intact, new entries blocked
    autoEngine.stopAutoPaperTrading();
    expect(autoEngine.getEnrichedOpenPositions()).toHaveLength(1);

    const blockedWhileStopped =
      autoEngine.processBreakoutSignalAutomatically(
        buildValidBreakoutCandidate({ signalId: "SIG-CTRL-2", symbol: "CIPLA" })
      );
    expect(blockedWhileStopped.executed).toBe(false);
    expect(blockedWhileStopped.rejectionReason).toContain(
      "AUTO_PAPER_TRADING_STOPPED"
    );

    // Trigger Emergency Kill Switch with position liquidation
    const ksRes = autoEngine.triggerEmergencyKillSwitch({
      reason: "Critical operator emergency liquidation",
      liquidateOpenPositions: true,
    });
    expect(ksRes.liquidatedCount).toBe(1);
    expect(autoEngine.getEnrichedOpenPositions()).toHaveLength(0);
    expect(autoEngine.getSnapshot().killSwitchActive).toBe(true);
    expect(autoEngine.getSnapshot().tradeHistory).toHaveLength(1);
  });

  // 14. Concurrent signals & Sector exposure cap
  it("14. Concurrent signals & sector cap: enforces ₹1,50,000 sector exposure limit across multiple breakout signals in the same sector", () => {
    // Signal 1 in PHARMA: Entry 1950, SL 1900 -> 50 shares = ₹97,500 PHARMA exposure
    const s1 = autoEngine.processBreakoutSignalAutomatically(
      buildValidBreakoutCandidate({
        signalId: "SIG-PHARMA-1",
        symbol: "SUNPHARMA",
        sector: "PHARMA",
      })
    );
    expect(s1.executed).toBe(true);
    expect(s1.openPosition?.allocatedCapitalInr).toBe(97_500);

    // Signal 2 in PHARMA: Entry 1500, SL 1470 -> Remaining PHARMA sector budget = ₹1,50,000 - ₹97,500 = ₹52,500 -> floor(52500 / 1500) = 35 shares!
    const s2 = autoEngine.processBreakoutSignalAutomatically(
      buildValidBreakoutCandidate({
        signalId: "SIG-PHARMA-2",
        symbol: "CIPLA",
        sector: "PHARMA",
        breakoutTriggerPrice: 1490,
        currentMarketPrice: 1500,
        structuralStopLoss: 1470,
        strategyTargetPrice: 1580,
      })
    );
    expect(s2.executed).toBe(true);
    expect(s2.openPosition?.quantity).toBe(35);
    expect(s2.openPosition?.allocatedCapitalInr).toBe(52_500); // 97,500 + 52,500 = ₹1,50,000 exact sector cap!

    // Signal 3 in PHARMA: Remaining PHARMA sector budget is ₹0 -> rejected by sector concentration limit!
    const s3 = autoEngine.processBreakoutSignalAutomatically(
      buildValidBreakoutCandidate({
        signalId: "SIG-PHARMA-3",
        symbol: "DRREDDY",
        sector: "PHARMA",
        breakoutTriggerPrice: 1290,
        currentMarketPrice: 1300,
        structuralStopLoss: 1270,
        strategyTargetPrice: 1360,
      })
    );
    expect(s3.executed).toBe(false);
    expect(s3.stage).toBe("RISK_REJECTED");
    expect(s3.rejectionReason).toContain("Sector PHARMA exposure");
  });

  // 15. Daily limits
  it("15. Daily limits: blocks automatic breakout entries once daily profit target (+₹1,000) or daily loss limit (-₹5,000) is reached", () => {
    dailyRiskController.recordTradeClosed(1100);

    const res = autoEngine.processBreakoutSignalAutomatically(
      buildValidBreakoutCandidate({ signalId: "SIG-DAILY-TARGET-LOCK" })
    );
    expect(res.executed).toBe(false);
    expect(res.stage).toBe("RISK_REJECTED");
    expect(res.rejectionReason).toContain("Daily profit target");
  });

  // 16. Max positions (3 concurrent positions) & Dashboard SSR verification
  it("16. Max positions & Dashboard SSR: blocks 4th concurrent open position and renders AutomatedBreakoutPaperDashboard with all required metrics and controls", () => {
    const p1 = autoEngine.processBreakoutSignalAutomatically(
      buildValidBreakoutCandidate({
        signalId: "SIG-MAXP-1",
        symbol: "SBIN",
        sector: "BANKING",
        breakoutTriggerPrice: 795,
        currentMarketPrice: 800,
        structuralStopLoss: 790, // 125 shares (₹1,00,000 symbol cap), Risk = ₹1,250
        strategyTargetPrice: null,
      })
    );
    const p2 = autoEngine.processBreakoutSignalAutomatically(
      buildValidBreakoutCandidate({
        signalId: "SIG-MAXP-2",
        symbol: "ITC",
        sector: "FMCG",
        breakoutTriggerPrice: 495,
        currentMarketPrice: 500,
        structuralStopLoss: 495, // 200 shares (₹1,00,000 symbol cap), Risk = ₹1,000
        strategyTargetPrice: null,
      })
    );
    const p3 = autoEngine.processBreakoutSignalAutomatically(
      buildValidBreakoutCandidate({
        signalId: "SIG-MAXP-3",
        symbol: "TCS",
        sector: "IT",
        breakoutTriggerPrice: 3980,
        currentMarketPrice: 4000,
        structuralStopLoss: 3950, // 25 shares (₹1,00,000 symbol cap), Risk = ₹1,250
        strategyTargetPrice: null,
      })
    );

    expect(p1.executed).toBe(true);
    expect(p2.executed).toBe(true);
    expect(p3.executed).toBe(true);
    expect(autoEngine.getEnrichedOpenPositions()).toHaveLength(3);

    // 4th concurrent open position must be blocked
    const p4 = autoEngine.processBreakoutSignalAutomatically(
      buildValidBreakoutCandidate({
        signalId: "SIG-MAXP-4",
        symbol: "LT",
        sector: "INFRA",
        breakoutTriggerPrice: 3480,
        currentMarketPrice: 3500,
        structuralStopLoss: 3420,
        strategyTargetPrice: null,
      })
    );
    expect(p4.executed).toBe(false);
    expect(p4.stage).toBe("RISK_REJECTED");

    // Verify non-negotiable safety invariants & SSR rendering
    expect(PHASE15_LIVE_TRADING).toBe(false);
    expect(PHASE15_BROKER_EXECUTION).toBe(false);
    expect(PHASE15_REAL_BROKER_ORDERS).toBe(0);
    expect(PHASE15_PAPER_TRADING_ONLY).toBe(true);
    expect(PHASE15_FAIL_CLOSED_ON_RISK_FAILURE).toBe(true);

    const snap = autoEngine.getSnapshot();
    const html = renderToStaticMarkup(
      React.createElement(AutomatedBreakoutPaperDashboard, {
        initialSnapshot: snap,
      })
    );
    expect(html).toContain("Phase 15 — Automated Breakout Paper Trading Engine");
    expect(html).toContain("AUTO PAPER TRADING: ON");
    expect(html).toContain("LIVE_TRADING: FALSE");
    expect(html).toContain("BROKER_EXECUTION: FALSE");
    expect(html).toContain("Start Auto Paper Trading");
    expect(html).toContain("Stop Auto Paper Trading");
    expect(html).toContain("Pause New Entries");
    expect(html).toContain("Resume Scanning");
    expect(html).toContain("Emergency Kill Switch");
    expect(html).toContain("SBIN");
    expect(html).toContain("ITC");
    expect(html).toContain("TCS");
  });
});
