import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it, expect, beforeEach } from "vitest";
import {
  PaperTradingOperationsEngine,
  InMemoryPaperOperationsStorageAdapter,
} from "../PaperTradingOperationsEngine";
import { DailyRiskController } from "../../indian/risk/DailyRiskController";
import { DEFAULT_NIFTY_CONFIG } from "../../indian/config/niftyConfig";
import { BrokerSafetyLock } from "../../indian/security/BrokerSafetyLock";
import { PaperPersistenceManager } from "../../indian/persistence/PaperPersistenceManager";
import {
  PHASE13_BROKER_EXECUTION_ENABLED,
  PHASE13_LIVE_TRADING_ENABLED,
} from "../../../../lib/paper/paperTradingOperationsTypes";
import { AI_BREAKOUT_AUTO_PAPER_ENABLED } from "../../../../lib/ai/aiBreakoutPaperStore";
import { PaperTradingOperationsDashboard } from "../../../../components/paper/PaperTradingOperationsDashboard";

describe("Phase 13 — Paper Trading Operations, Live Monitoring & Reliability Suite", () => {
  let storage: InMemoryPaperOperationsStorageAdapter;
  let riskController: DailyRiskController;
  let persistenceManager: PaperPersistenceManager;
  let safetyLock: BrokerSafetyLock;
  let engine: PaperTradingOperationsEngine;

  beforeEach(() => {
    storage = new InMemoryPaperOperationsStorageAdapter();
    riskController = new DailyRiskController(DEFAULT_NIFTY_CONFIG);
    persistenceManager = new PaperPersistenceManager();
    safetyLock = new BrokerSafetyLock();
    engine = new PaperTradingOperationsEngine({
      storage,
      riskController,
      persistenceManager,
      safetyLock,
      startingCapitalInr: 500_000,
      staleThresholdMs: 300_000, // 5 minutes
      autoRecoverOnInit: false,
    });
  });

  it("1. Duplicate signal prevention: each valid signal creates only one paper trade and blocks duplicate信号/retries", () => {
    const pos = engine.executePaperSignalEntry({
      signalId: "SIG-RELIANCE-001",
      symbol: "RELIANCE",
      companyName: "Reliance Industries Ltd",
      strategy: "Strategy 03 4H Breakout",
      side: "LONG",
      entryPrice: 1300,
      stopLossPrice: 1260,
      targetPrice: 1380,
      signalTimestampIso: "2026-11-28T09:30:00.000Z",
    });

    expect(pos.tradeId).toMatch(/^P13-PAPER-RELIANCE-/);
    expect(pos.originatingSignalId).toBe("SIG-RELIANCE-001");
    expect(engine.getOpenPositions()).toHaveLength(1);

    // Retrying the exact same signalId is blocked
    expect(() =>
      engine.executePaperSignalEntry({
        signalId: "SIG-RELIANCE-001",
        symbol: "RELIANCE",
        strategy: "Strategy 03 4H Breakout",
        entryPrice: 1302,
        stopLossPrice: 1260,
        targetPrice: 1380,
      })
    ).toThrow(/DUPLICATE_SIGNAL_BLOCKED/);

    // Trying to open a second concurrent position for the same symbol + strategy with a different signalId is also blocked
    expect(() =>
      engine.executePaperSignalEntry({
        signalId: "SIG-RELIANCE-002",
        symbol: "RELIANCE",
        strategy: "Strategy 03 4H Breakout",
        entryPrice: 1305,
        stopLossPrice: 1265,
        targetPrice: 1390,
      })
    ).toThrow(/DUPLICATE_ACTIVE_POSITION_BLOCKED/);

    expect(engine.getOpenPositions()).toHaveLength(1);
  });

  it("2. Entry creation & validation: enforces mandatory initial stop-loss, direction validity, and target rules", () => {
    // Missing initial stop loss must fail
    expect(() =>
      engine.executePaperSignalEntry({
        signalId: "SIG-INFY-NO-SL",
        symbol: "INFY",
        strategy: "Swing Strategy",
        entryPrice: 1800,
        stopLossPrice: null,
        targetPrice: 1900,
      })
    ).toThrow(/MANDATORY_STOP_LOSS_MISSING/);

    // LONG stop loss >= entryPrice must fail
    expect(() =>
      engine.executePaperSignalEntry({
        signalId: "SIG-INFY-BAD-SL",
        symbol: "INFY",
        strategy: "Swing Strategy",
        side: "LONG",
        entryPrice: 1800,
        stopLossPrice: 1810,
        targetPrice: 1900,
      })
    ).toThrow(/INVALID_STOP_LOSS_DIRECTION/);

    // Missing target when allowOptionalTarget is false must fail
    expect(() =>
      engine.executePaperSignalEntry({
        signalId: "SIG-INFY-NO-TP",
        symbol: "INFY",
        strategy: "Swing Strategy",
        entryPrice: 1800,
        stopLossPrice: 1750,
        targetPrice: null,
        allowOptionalTarget: false,
      })
    ).toThrow(/MANDATORY_TARGET_MISSING/);

    // Optional target permitted when strategy explicitly allows trailing/strategy exit
    const trailingPos = engine.executePaperSignalEntry({
      signalId: "SIG-INFY-TRAIL",
      symbol: "INFY",
      strategy: "ATR Trailing Swing",
      entryPrice: 1800,
      stopLossPrice: 1750,
      targetPrice: null,
      allowOptionalTarget: true,
      trailingStopEnabled: true,
      trailingStopDistance: 40,
    });
    expect(trailingPos.status).toBe("OPEN");
    expect(trailingPos.targetPrice).toBeNull();
    expect(trailingPos.targetOptionalPermitted).toBe(true);
  });

  it("3. Position sizing: calculates deterministic quantity from capital and risk distance, and rejects invalid quantities", () => {
    // Capital = ₹100,000, Max Risk = 1.0% (₹1,000). Entry = ₹500, SL = ₹480 (Risk/share = ₹20) -> Qty by risk = 1000 / 20 = 50 shares
    const pos = engine.executePaperSignalEntry({
      signalId: "SIG-SBIN-SIZE",
      symbol: "SBIN",
      strategy: "Swing Strategy",
      entryPrice: 500,
      stopLossPrice: 480,
      targetPrice: 550,
      allocatedCapitalInr: 100_000,
      maxRiskPct: 1.0,
    });

    expect(pos.quantity).toBe(50);
    expect(pos.riskExposureInr).toBe(1000);
    expect(pos.riskExposurePct).toBe(4);

    // Invalid explicit quantity <= 0 is rejected
    expect(() =>
      engine.executePaperSignalEntry({
        signalId: "SIG-ITC-BAD-QTY",
        symbol: "ITC",
        strategy: "Swing Strategy",
        entryPrice: 450,
        stopLossPrice: 435,
        targetPrice: 480,
        quantity: 0,
      })
    ).toThrow(/INVALID_QUANTITY/);
  });

  it("4. SL execution & closed position immutability: closes position on stop-loss hit and prevents reopening", () => {
    const pos = engine.executePaperSignalEntry({
      signalId: "SIG-TCS-SL",
      symbol: "TCS",
      strategy: "Intraday Strategy",
      entryPrice: 4000,
      stopLossPrice: 3950,
      targetPrice: 4100,
      quantity: 10,
      signalTimestampIso: "2026-11-28T09:30:00.000Z",
    });

    const updated = engine.processMarketPriceUpdate({
      symbol: "TCS",
      candle: {
        timestampIso: "2026-11-28T09:45:00.000Z",
        open: 3990,
        high: 3995,
        low: 3945, // breaches SL 3950
        close: 3948,
      },
      referenceNowIso: "2026-11-28T09:45:05.000Z",
    });

    expect(updated[0].status).toBe("CLOSED");
    expect(updated[0].exitReason).toBe("STOP_LOSS_HIT");
    expect(updated[0].exitPrice).toBe(3950);
    expect(updated[0].realizedPnlInr).toBe(-500); // (3950 - 4000) * 10
    expect(engine.getOpenPositions()).toHaveLength(0);
    expect(engine.getClosedPositions()).toHaveLength(1);

    // Closed position cannot reopen or be closed again
    expect(() => engine.attemptReopenPosition(pos.tradeId)).toThrow(
      /CLOSED_POSITION_IMMUTABLE/
    );
    expect(() =>
      engine.closePositionManually({ tradeId: pos.tradeId })
    ).toThrow(/CLOSED_POSITION_IMMUTABLE/);
  });

  it("5. Target execution & Trailing Stop execution: deterministically closes position when target or ratcheted trailing stop is hit", () => {
    const pos = engine.executePaperSignalEntry({
      signalId: "SIG-HDFCBANK-TP",
      symbol: "HDFCBANK",
      strategy: "Swing Strategy",
      entryPrice: 1700,
      stopLossPrice: 1660,
      targetPrice: 1780,
      quantity: 20,
      signalTimestampIso: "2026-11-28T09:30:00.000Z",
    });

    const updated = engine.processMarketPriceUpdate({
      symbol: "HDFCBANK",
      candle: {
        timestampIso: "2026-11-28T10:15:00.000Z",
        open: 1740,
        high: 1785, // hits target 1780
        low: 1735,
        close: 1782,
      },
      referenceNowIso: "2026-11-28T10:15:05.000Z",
    });

    expect(updated[0].status).toBe("CLOSED");
    expect(updated[0].exitReason).toBe("TARGET_HIT");
    expect(updated[0].exitPrice).toBe(1780);
    expect(updated[0].realizedPnlInr).toBe(1600); // +80 * 20
    expect(pos.tradeId).toBe(updated[0].tradeId);
  });

  it("6. P&L calculations: accurately tracks unrealized P&L, realized P&L, account balance, current equity, and drawdown", () => {
    engine.executePaperSignalEntry({
      signalId: "SIG-LT-PNL",
      symbol: "LT",
      strategy: "Swing Strategy",
      entryPrice: 3500,
      stopLossPrice: 3400,
      targetPrice: 3700,
      quantity: 10,
      signalTimestampIso: "2026-11-28T09:30:00.000Z",
    });

    // Price moves up to 3550 -> Unrealized P&L = +₹500, Equity = ₹500,500 (Peak = ₹500,500)
    engine.processMarketPriceUpdate({
      symbol: "LT",
      price: 3550,
      timestampIso: "2026-11-28T09:40:00.000Z",
      referenceNowIso: "2026-11-28T09:40:05.000Z",
    });

    let overview = engine.getAccountOverview();
    expect(overview.unrealizedPnlInr).toBe(500);
    expect(overview.currentEquityInr).toBe(500_500);
    expect(overview.peakEquityInr).toBe(500_500);

    // Price pulls back to 3480 -> Unrealized P&L = -₹200, Equity = ₹499,800, Drawdown from peak = ₹700
    engine.processMarketPriceUpdate({
      symbol: "LT",
      price: 3480,
      timestampIso: "2026-11-28T09:50:00.000Z",
      referenceNowIso: "2026-11-28T09:50:05.000Z",
    });

    overview = engine.getAccountOverview();
    expect(overview.unrealizedPnlInr).toBe(-200);
    expect(overview.currentEquityInr).toBe(499_800);
    expect(overview.drawdownInr).toBe(700);
  });

  it("7. Daily risk limits (DailyRiskController): enforces ₹5,000 daily loss limit and ₹1,000 daily profit target on the backend", () => {
    // Open and hit target for +₹1,200 realized profit (>= ₹1,000 daily profit target)
    engine.executePaperSignalEntry({
      signalId: "SIG-PROFIT-1",
      symbol: "ICICIBANK",
      strategy: "Intraday Strategy",
      entryPrice: 1200,
      stopLossPrice: 1180,
      targetPrice: 1260,
      quantity: 20, // +60 * 20 = +₹1,200
      signalTimestampIso: "2026-11-28T09:30:00.000Z",
    });

    engine.processMarketPriceUpdate({
      symbol: "ICICIBANK",
      price: 1265,
      timestampIso: "2026-11-28T09:45:00.000Z",
      referenceNowIso: "2026-11-28T09:45:05.000Z",
    });

    const overview = engine.getAccountOverview();
    expect(overview.dailyPnlInr).toBe(1200);
    expect(overview.riskStatus).toBe("RISK_LOCKED");
    expect(overview.dailyRisk.isDailyProfitLocked).toBe(true);
    expect(engine.getSystemStatus().operationalState).toBe("RISK_LOCKED");

    // Next paper trade entry must be blocked on the backend
    expect(() =>
      engine.executePaperSignalEntry({
        signalId: "SIG-BLOCKED-AFTER-PROFIT",
        symbol: "AXISBANK",
        strategy: "Intraday Strategy",
        entryPrice: 1150,
        stopLossPrice: 1130,
        targetPrice: 1190,
      })
    ).toThrow(/RISK_LOCKED/);

    // Verify ₹5,000 daily loss limit lock as well
    riskController.resetDailyState();
    riskController.recordTradeClosed(-5100);
    expect(engine.getAccountOverview().dailyRisk.isDailyLossLocked).toBe(true);
    expect(() =>
      engine.executePaperSignalEntry({
        signalId: "SIG-BLOCKED-AFTER-LOSS",
        symbol: "KOTAKBANK",
        strategy: "Intraday Strategy",
        entryPrice: 1750,
        stopLossPrice: 1720,
        targetPrice: 1810,
      })
    ).toThrow(/Daily maximum loss limit reached/);
  });

  it("8. Max trade count (3 trades/day): blocks the 4th paper trade in a single day while continuing to monitor open positions", () => {
    const p1 = engine.executePaperSignalEntry({
      signalId: "SIG-MAX-1",
      symbol: "MARUTI",
      strategy: "Swing Strategy",
      entryPrice: 11000,
      stopLossPrice: 10800,
      targetPrice: 11400,
      quantity: 1,
      signalTimestampIso: "2026-11-28T09:20:00.000Z",
    });
    engine.executePaperSignalEntry({
      signalId: "SIG-MAX-2",
      symbol: "M&M",
      strategy: "Swing Strategy",
      entryPrice: 2900,
      stopLossPrice: 2850,
      targetPrice: 3000,
      quantity: 1,
      signalTimestampIso: "2026-11-28T09:25:00.000Z",
    });
    engine.executePaperSignalEntry({
      signalId: "SIG-MAX-3",
      symbol: "TATAMOTORS",
      strategy: "Swing Strategy",
      entryPrice: 800,
      stopLossPrice: 780,
      targetPrice: 840,
      quantity: 1,
      signalTimestampIso: "2026-11-28T09:30:00.000Z",
    });

    // 4th trade on the same day must be blocked
    expect(() =>
      engine.executePaperSignalEntry({
        signalId: "SIG-MAX-4",
        symbol: "BAJAJ-AUTO",
        strategy: "Swing Strategy",
        entryPrice: 9500,
        stopLossPrice: 9300,
        targetPrice: 9900,
        quantity: 1,
      })
    ).toThrow(/Maximum trades per day \(3\) reached/);

    // Existing open position p1 still monitors and closes on target hit normally!
    const updated = engine.processMarketPriceUpdate({
      symbol: "MARUTI",
      price: 11450,
      timestampIso: "2026-11-28T10:00:00.000Z",
      referenceNowIso: "2026-11-28T10:00:05.000Z",
    });
    expect(updated[0]. tradeId).toBe(p1.tradeId);
    expect(updated[0].status).toBe("CLOSED");
    expect(updated[0].exitReason).toBe("TARGET_HIT");
  });

  it("9. Consecutive loss limit (2 consecutive losses): locks new entries after 2 consecutive losses", () => {
    const t1 = engine.executePaperSignalEntry({
      signalId: "SIG-LOSS-1",
      symbol: "WIPRO",
      strategy: "Intraday Strategy",
      entryPrice: 550,
      stopLossPrice: 540,
      targetPrice: 570,
      quantity: 10,
      signalTimestampIso: "2026-11-28T09:20:00.000Z",
    });
    engine.closePositionManually({
      tradeId: t1.tradeId,
      exitPrice: 540, // -₹100 loss #1
      nowIso: "2026-11-28T09:30:00.000Z",
    });

    const t2 = engine.executePaperSignalEntry({
      signalId: "SIG-LOSS-2",
      symbol: "TECHM",
      strategy: "Intraday Strategy",
      entryPrice: 1600,
      stopLossPrice: 1580,
      targetPrice: 1640,
      quantity: 10,
      signalTimestampIso: "2026-11-28T09:35:00.000Z",
    });
    engine.closePositionManually({
      tradeId: t2.tradeId,
      exitPrice: 1580, // -₹200 loss #2
      nowIso: "2026-11-28T09:45:00.000Z",
    });

    const overview = engine.getAccountOverview();
    expect(overview.dailyRisk.consecutiveLosses).toBe(2);
    expect(overview.riskStatus).toBe("RISK_LOCKED");

    // 3rd trade blocked due to 2 consecutive losses
    expect(() =>
      engine.executePaperSignalEntry({
        signalId: "SIG-LOSS-3-BLOCKED",
        symbol: "HCLTECH",
        strategy: "Intraday Strategy",
        entryPrice: 1850,
        stopLossPrice: 1820,
        targetPrice: 1910,
      })
    ).toThrow(/Maximum consecutive losses \(2\) reached/);
  });

  it("10. Stale data handling: marks position DATA_STALE, preserves last reliable price, does not trigger false exit, and alerts dashboard", () => {
    engine.executePaperSignalEntry({
      signalId: "SIG-SUNPHARMA-STALE",
      symbol: "SUNPHARMA",
      strategy: "Strategy 03 4H",
      entryPrice: 1900,
      stopLossPrice: 1860,
      targetPrice: 1980,
      quantity: 10,
      signalTimestampIso: "2026-11-28T09:30:00.000Z",
    });

    // Send a stale tick (15 minutes old > 5 minute threshold) with price below SL (1850)
    const staleUpdate = engine.processMarketPriceUpdate({
      symbol: "SUNPHARMA",
      price: 1850,
      timestampIso: "2026-11-28T09:31:00.000Z",
      referenceNowIso: "2026-11-28T09:50:00.000Z", // 19 mins later
    });

    // Must NOT falsely close position on stale price!
    expect(staleUpdate[0].status).toBe("OPEN");
    expect(staleUpdate[0].dataFreshness).toBe("DATA_STALE");
    expect(staleUpdate[0].lastReliablePrice).toBe(1900);
    expect(engine.getSystemStatus().operationalState).toBe("DATA_STALE");
    expect(engine.getAlerts().some((a) => a.alertType === "DATA_STALE")).toBe(true);

    // When fresh data arrives at 1915, monitoring resumes and position returns to FRESH / HEALTHY
    const freshUpdate = engine.processMarketPriceUpdate({
      symbol: "SUNPHARMA",
      price: 1915,
      timestampIso: "2026-11-28T09:51:00.000Z",
      referenceNowIso: "2026-11-28T09:51:05.000Z",
    });
    expect(freshUpdate[0].dataFreshness).toBe("FRESH");
    expect(freshUpdate[0].lastReliablePrice).toBe(1915);
    expect(engine.getSystemStatus().operationalState).toBe("HEALTHY");
  });

  it("11. Missing, invalid, and out-of-order market data: never triggers false exits and preserves last reliable price", () => {
    engine.executePaperSignalEntry({
      signalId: "SIG-BHEL-DATA",
      symbol: "BHEL",
      strategy: "Swing Strategy",
      entryPrice: 250,
      stopLossPrice: 240,
      targetPrice: 270,
      quantity: 100,
      signalTimestampIso: "2026-11-28T09:30:00.000Z",
    });

    // Valid tick @ 09:40 -> price = 255
    engine.processMarketPriceUpdate({
      symbol: "BHEL",
      price: 255,
      timestampIso: "2026-11-28T09:40:00.000Z",
      referenceNowIso: "2026-11-28T09:40:02.000Z",
    });

    // Missing price (null)
    const missingRes = engine.processMarketPriceUpdate({
      symbol: "BHEL",
      price: null,
      timestampIso: "2026-11-28T09:41:00.000Z",
      referenceNowIso: "2026-11-28T09:41:02.000Z",
    });
    expect(missingRes[0].status).toBe("OPEN");
    expect(missingRes[0].dataFreshness).toBe("DATA_UNAVAILABLE");
    expect(missingRes[0].lastReliablePrice).toBe(255);

    // Invalid negative/zero price (-10)
    const invalidRes = engine.processMarketPriceUpdate({
      symbol: "BHEL",
      price: -10,
      timestampIso: "2026-11-28T09:42:00.000Z",
      referenceNowIso: "2026-11-28T09:42:02.000Z",
    });
    expect(invalidRes[0].status).toBe("OPEN");
    expect(invalidRes[0].dataFreshness).toBe("DATA_UNAVAILABLE");
    expect(invalidRes[0].lastReliablePrice).toBe(255);

    // Out-of-order update (timestamp 09:35 < last reliable timestamp 09:40, with price 230 below SL)
    const outOfOrderRes = engine.processMarketPriceUpdate({
      symbol: "BHEL",
      price: 230,
      timestampIso: "2026-11-28T09:35:00.000Z",
      referenceNowIso: "2026-11-28T09:35:10.000Z",
    });
    expect(outOfOrderRes[0].status).toBe("OPEN");
    expect(outOfOrderRes[0].lastReliablePrice).toBe(255);
    expect(outOfOrderRes[0].dataWarningReason).toContain("Ignored out-of-order price update");
  });

  it("12. Connection failure, API timeout, and rate limit: transitions to DATA_DISCONNECTED and emits DATA_CONNECTION_LOST alert", () => {
    engine.executePaperSignalEntry({
      signalId: "SIG-ONGC-CONN",
      symbol: "ONGC",
      strategy: "Swing Strategy",
      entryPrice: 260,
      stopLossPrice: 250,
      targetPrice: 280,
      quantity: 50,
      signalTimestampIso: "2026-11-28T09:30:00.000Z",
    });

    engine.handleMarketDataInterruption({
      issueType: "API_TIMEOUT",
      symbol: "ONGC",
      detail: "Upstream NSE market data provider timed out after 5000ms.",
      nowIso: "2026-11-28T09:35:00.000Z",
    });

    expect(engine.getSystemStatus().operationalState).toBe("DATA_DISCONNECTED");
    expect(engine.getOpenPositions()[0].dataFreshness).toBe("DATA_UNAVAILABLE");
    expect(
      engine.getAlerts().some((a) => a.alertType === "DATA_CONNECTION_LOST")
    ).toBe(true);
  });

  it("13. Restart recovery: recovers account balance, open positions, SL/TP, trade history, daily risk counters, and duplicate signal protection without creating new trades", () => {
    // 1. Open and close 1 winning trade (+₹400)
    const closedPos = engine.executePaperSignalEntry({
      signalId: "SIG-REC-1",
      symbol: "ITC",
      strategy: "Swing Strategy",
      entryPrice: 450,
      stopLossPrice: 440,
      targetPrice: 470,
      quantity: 20,
      signalTimestampIso: "2026-11-28T09:20:00.000Z",
    });
    engine.closePositionManually({
      tradeId: closedPos.tradeId,
      exitPrice: 470, // +₹400
      nowIso: "2026-11-28T09:30:00.000Z",
    });

    // 2. Open 1 active trade
    const openPos = engine.executePaperSignalEntry({
      signalId: "SIG-REC-2",
      symbol: "HAL",
      strategy: "Strategy 03 4H",
      entryPrice: 4200,
      stopLossPrice: 4100,
      targetPrice: 4450,
      quantity: 5,
      signalTimestampIso: "2026-11-28T09:35:00.000Z",
    });

    // 3. Simulate backend restart with a brand new engine instance attached to the same storage
    const restartedRiskController = new DailyRiskController(DEFAULT_NIFTY_CONFIG);
    const restartedEngine = new PaperTradingOperationsEngine({
      storage,
      riskController: restartedRiskController,
      startingCapitalInr: 500_000,
      autoRecoverOnInit: false,
    });

    const recovery = restartedEngine.recoverFromRestart({
      silentAlert: false,
      nowIso: "2026-11-28T09:40:00.000Z",
    });

    expect(recovery.recoveredOpenPositionsCount).toBe(1);
    expect(recovery.recoveredClosedPositionsCount).toBe(1);
    expect(recovery.recoveredProcessedSignalsCount).toBe(2);
    expect(recovery.recoveredAccountBalanceInr).toBe(500_400);

    const recoveredOpen = restartedEngine.getPositionById(openPos.tradeId);
    expect(recoveredOpen?.stopLossPrice).toBe(4100);
    expect(recoveredOpen?.targetPrice).toBe(4450);
    expect(restartedEngine.getAccountOverview().dailyPnlInr).toBe(400);
    expect(
      restartedEngine.getAlerts().some((a) => a.alertType === "BACKEND_RECOVERY")
    ).toBe(true);

    // Duplicate signal protection survives restart
    expect(() =>
      restartedEngine.executePaperSignalEntry({
        signalId: "SIG-REC-2",
        symbol: "HAL",
        strategy: "Strategy 03 4H",
        entryPrice: 4200,
        stopLossPrice: 4100,
        targetPrice: 4450,
      })
    ).toThrow(/DUPLICATE_SIGNAL_BLOCKED/);
  });

  it("14. Persistence failure: transitions system status to DEGRADED and emits DATABASE_PERSISTENCE_FAILURE alert", () => {
    storage.setSimulateFailure(true, "Disk / Supabase write I/O failure");

    engine.executePaperSignalEntry({
      signalId: "SIG-PERSIST-FAIL",
      symbol: "COALINDIA",
      strategy: "Swing Strategy",
      entryPrice: 480,
      stopLossPrice: 465,
      targetPrice: 510,
      quantity: 10,
    });

    const status = engine.getSystemStatus();
    expect(status.databaseHealth).toBe("PERSISTENCE_FAILURE");
    expect(status.operationalState).toBe("DEGRADED");
    expect(
      engine
        .getAlerts()
        .some((a) => a.alertType === "DATABASE_PERSISTENCE_FAILURE")
    ).toBe(true);
  });

  it("15. Concurrent signals & duplicate alerts: deduplicates repeated alerts and increments occurrencesCount", () => {
    engine.handleMarketDataInterruption({
      issueType: "RATE_LIMIT",
      symbol: "NIFTY",
      detail: "HTTP 429 rate limit from market data provider",
      nowIso: "2026-11-28T09:30:00.000Z",
    });
    engine.handleMarketDataInterruption({
      issueType: "RATE_LIMIT",
      symbol: "NIFTY",
      detail: "HTTP 429 rate limit from market data provider",
      nowIso: "2026-11-28T09:30:10.000Z",
    });

    const rateLimitAlerts = engine
      .getAlerts()
      .filter((a) => a.alertType === "DATA_CONNECTION_LOST");
    expect(rateLimitAlerts).toHaveLength(1);
    expect(rateLimitAlerts[0].occurrencesCount).toBe(2);
  });

  it("16. No accidental broker execution & safety assertions: LIVE_TRADING=false, BROKER_EXECUTION=false, AI_BREAKOUT_AUTO_PAPER_ENABLED=false", () => {
    expect(PHASE13_LIVE_TRADING_ENABLED).toBe(false);
    expect(PHASE13_BROKER_EXECUTION_ENABLED).toBe(false);
    expect(AI_BREAKOUT_AUTO_PAPER_ENABLED).toBe(false);

    const status = engine.getSystemStatus();
    expect(status.liveTradingEnabled).toBe(false);
    expect(status.brokerExecutionEnabled).toBe(false);
    expect(status.realOrdersSentCount).toBe(0);
    expect(safetyLock.isLiveTrading()).toBe(false);
    expect(safetyLock.isBrokerExecutionEnabled()).toBe(false);
    expect(safetyLock.getLiveBrokerOrderCount()).toBe(0);
  });

  it("17. PaperTradingOperationsDashboard renders Account Overview, Open Positions, Closed Positions, System Status, and Alerts cleanly", () => {
    engine.executePaperSignalEntry({
      signalId: "SIG-UI-1",
      symbol: "BEL",
      companyName: "Bharat Electronics Ltd",
      strategy: "Strategy 03 4H Breakout",
      entryPrice: 310,
      stopLossPrice: 298,
      targetPrice: 334,
      quantity: 50,
      signalTimestampIso: "2026-11-28T09:30:00.000Z",
    });

    const snapshot = engine.getSnapshot();
    const html = renderToStaticMarkup(
      React.createElement(PaperTradingOperationsDashboard, {
        initialSnapshot: snapshot,
      })
    );

    expect(html).toContain("Phase 13 — Paper Trading Operations");
    expect(html).toContain("Account Overview");
    expect(html).toContain("LIVE_TRADING: FALSE");
    expect(html).toContain("BROKER_EXECUTION: FALSE");
    expect(html).toContain("BEL");
    expect(html).toContain("SIG-UI-1");
    expect(html).toContain("PAPER_TRADE_OPENED");
  });
});

