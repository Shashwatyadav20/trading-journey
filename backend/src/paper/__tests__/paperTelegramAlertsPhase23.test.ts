/**
 * Phase 23 — Integrate Automatic Paper Trading Events with Existing Telegram Alert System Tests
 * ---------------------------------------------------------------------------------------------
 * Verifies all 10 required Phase 23 scenarios:
 * 1. Telegram alert sent when new paper trade opens (`🟢 PAPER TRADE OPENED`) with all required fields.
 * 2. Telegram alert sent when Take Profit hits (`🟢 TAKE PROFIT HIT`) with realized profit, P&L %, exit reason, and updated balance.
 * 3. Telegram alert sent when Stop Loss hits (`🔴 STOP LOSS HIT`) with SL price, exit price, realized loss, P&L %, exit reason, and updated balance.
 * 4. Telegram alert sent for manual exit (`⚪ MANUAL EXIT`) with realized P&L, exit reason `MANUAL EXIT`, and `Status: CLOSED`.
 * 5. Telegram alert sent for risk exit (`🟠 RISK EXIT` via Kill Switch liquidation) with realized P&L, exit reason `RISK EXIT`, and `Status: CLOSED`.
 * 6. Duplicate notification prevention: monitoring ticks, repeated snapshot reads, and retry calls never resend an already-delivered `OPEN` or `CLOSE` notification.
 * 7. Restart persistence: recovering a new engine instance from persisted storage never resends historical `OPEN` or `CLOSE` notifications.
 * 8. Telegram delivery failure isolation & safe retry: API failure or missing credentials records `lastDeliveryError` without throwing or interrupting trading, SL/TP exits, or persistence, and `retryFailedTelegramAlerts()` safely delivers once restored.
 * 9. Existing Indian Market / Pine Telegram alert pipeline (`PineAlertPipeline` + `TelegramClient`) continues working unchanged alongside Paper Trading alerts.
 * 10. Existing Paper Trading lifecycle (entry, ₹1,00,000 allocation, optional ₹50,000 averaging, SL/TP monitoring, P&L accounting, and UI Telegram status indicator) works without regression and never exposes bot tokens or chat IDs.
 */

import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
import { PineAlertPipeline } from "../../alerts/pine/PineAlertPipeline";
import { DedicatedPaperTradingDeskView } from "../../../../components/paper/DedicatedPaperTradingDeskView";
import type { Phase15BreakoutSignalCandidate } from "../../../../lib/paper/automatedBreakoutPaperTypes";

function makeBreakoutCandidate(
  overrides: Partial<Phase15BreakoutSignalCandidate> = {}
): Phase15BreakoutSignalCandidate {
  return {
    signalId: "SIG-P23-BEL-001",
    symbol: "BEL",
    companyName: "Bharat Electronics Ltd",
    exchange: "NSE",
    sector: "DEFENSE",
    strategyName: "Strategy 03 4H Breakout",
    side: "LONG",
    breakoutTriggerPrice: 318,
    currentMarketPrice: 320,
    executionPrice: 320,
    confirmationTimestampIso: "2026-11-28T09:30:00.000Z",
    candleCompleted: true,
    volumeConfirmed: true,
    volumeRatio: 1.75,
    consolidationTier: "TIGHT",
    consolidationRangePct: 3.1,
    consolidationLow: 310,
    consolidationHigh: 318,
    supportZoneLow: 312,
    structuralStopLoss: 312, // Risk/share = ₹8 -> 312 shares @ ₹320 = ₹99,840 (~₹1,00,000 initial allocation)
    strategyTargetPrice: 336, // Target = ₹336 (1:2 R:R)
    dataFreshness: "FRESH",
    dataAgeSeconds: 5,
    ...overrides,
  };
}

describe("Phase 23 — Automatic Paper Trading Telegram Alert Integration", () => {
  const ORIGINAL_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
  const ORIGINAL_CHAT = process.env.TELEGRAM_CHAT_ID;

  let dailyRisk: DailyRiskController;
  let safetyLock: BrokerSafetyLock;
  let paperStorage: InMemoryPaperOperationsStorageAdapter;
  let riskStorage: InMemoryRiskStorageAdapter;
  let phase15Storage: InMemoryPhase15StorageAdapter;
  let paperOpsEngine: PaperTradingOperationsEngine;
  let riskEngine: CentralizedRiskManagementEngine;
  let autoEngine: AutomatedBreakoutPaperTradingEngine;
  let fetchMock: ReturnType<typeof vi.fn>;
  let sentTelegramPayloads: Array<{ url: string; text: string; parseMode: string }>;

  beforeEach(() => {
    process.env.TELEGRAM_BOT_TOKEN = "TEST_BOT_TOKEN_SECRET_999";
    process.env.TELEGRAM_CHAT_ID = "TEST_CHAT_ID_SECRET_888";

    sentTelegramPayloads = [];
    fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) => {
      const bodyObj = init?.body ? JSON.parse(String(init.body)) : {};
      sentTelegramPayloads.push({
        url: String(url),
        text: String(bodyObj.text ?? ""),
        parseMode: String(bodyObj.parse_mode ?? ""),
      });
      return new Response(JSON.stringify({ ok: true, result: { message_id: 101 } }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    dailyRisk = new DailyRiskController(DEFAULT_NIFTY_CONFIG);
    safetyLock = new BrokerSafetyLock();
    paperStorage = new InMemoryPaperOperationsStorageAdapter();
    riskStorage = new InMemoryRiskStorageAdapter();
    phase15Storage = new InMemoryPhase15StorageAdapter();

    paperOpsEngine = new PaperTradingOperationsEngine({
      riskController: dailyRisk,
      safetyLock,
      storage: paperStorage,
      startingCapitalInr: 500_000,
      autoRecoverOnInit: false,
    });
    riskEngine = new CentralizedRiskManagementEngine({
      paperEngine: paperOpsEngine,
      dailyRiskController: dailyRisk,
      safetyLock,
      storage: riskStorage,
      startingCapitalInr: 500_000,
      autoLoadOnInit: false,
    });
    autoEngine = new AutomatedBreakoutPaperTradingEngine({
      paperEngine: paperOpsEngine,
      riskEngine,
      storage: phase15Storage,
      autoPaperTradingEnabled: true,
      autoRecoverOnInit: false,
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    if (ORIGINAL_TOKEN !== undefined) {
      process.env.TELEGRAM_BOT_TOKEN = ORIGINAL_TOKEN;
    } else {
      delete process.env.TELEGRAM_BOT_TOKEN;
    }
    if (ORIGINAL_CHAT !== undefined) {
      process.env.TELEGRAM_CHAT_ID = ORIGINAL_CHAT;
    } else {
      delete process.env.TELEGRAM_CHAT_ID;
    }
  });

  it("1. Sends NEW PAPER TRADE OPENED Telegram alert immediately when a breakout paper trade is created, persisted, and confirmed OPEN", async () => {
    const res = autoEngine.processBreakoutSignalAutomatically(
      makeBreakoutCandidate(),
      "2026-11-28T09:30:05.000Z"
    );
    await autoEngine.flushPendingTelegramAlerts();

    expect(res.executed).toBe(true);
    expect(res.openPosition).not.toBeNull();
    expect(sentTelegramPayloads).toHaveLength(1);

    const msg = sentTelegramPayloads[0]!.text;
    expect(msg).toContain("🟢 PAPER TRADE OPENED");
    expect(msg).toContain("Stock: BEL (Bharat Electronics Ltd)");
    expect(msg).toContain("Trade Type: LONG PAPER TRADE");
    expect(msg).toContain("Signal: CONFIRMED BREAKOUT");
    expect(msg).toContain("Entry: ₹320.00");
    expect(msg).toContain("Average Entry: ₹320.00");
    expect(msg).toContain("Quantity: 312");
    expect(msg).toContain("Investment: ₹99,840.00");
    expect(msg).toContain("SL: ₹312.00");
    expect(msg).toContain("TP: ₹336.00");
    expect(msg).toContain("Risk: ₹2,496.00");
    expect(msg).toContain("R:R: 1:2");
    expect(msg).toContain("Time: 2026-11-28 09:30:05");
    expect(msg).toContain("Paper Balance: ₹5,00,000.00");
    expect(msg).toContain("Status: OPEN");

    // Verify no bot token or chat ID is leaked in snapshot or message
    const snap = autoEngine.getSnapshot("2026-11-28T09:30:06.000Z");
    const snapJson = JSON.stringify(snap);
    expect(snapJson).not.toContain("TEST_BOT_TOKEN_SECRET_999");
    expect(snapJson).not.toContain("TEST_CHAT_ID_SECRET_888");
    expect(snap.telegramStatus?.status).toBe("CONNECTED");
    expect(snap.telegramStatus?.totalSentCount).toBe(1);
    expect(snap.telegramStatus?.lastDeliveryError).toBeNull();
  });

  it("2. Sends TAKE PROFIT HIT Telegram alert immediately when an open paper position hits Take Profit", async () => {
    const openRes = autoEngine.processBreakoutSignalAutomatically(
      makeBreakoutCandidate(),
      "2026-11-28T09:30:05.000Z"
    );
    await autoEngine.flushPendingTelegramAlerts();
    expect(openRes.executed).toBe(true);
    expect(sentTelegramPayloads).toHaveLength(1);

    // Price reaches Take Profit (₹336.00)
    const monitorRes = autoEngine.monitorPositionMarketUpdate({
      symbol: "BEL",
      price: 336,
      timestampIso: "2026-11-28T14:20:00.000Z",
      referenceNowIso: "2026-11-28T14:20:00.000Z",
    });
    await autoEngine.flushPendingTelegramAlerts();

    expect(monitorRes.newlyClosedJournals).toHaveLength(1);
    expect(sentTelegramPayloads).toHaveLength(2);

    const tpMsg = sentTelegramPayloads[1]!.text;
    // 312 shares * (336 - 320) = +₹4,992.00 (+5.00%)
    expect(tpMsg).toContain("🟢 TAKE PROFIT HIT");
    expect(tpMsg).toContain("Stock: BEL (Bharat Electronics Ltd)");
    expect(tpMsg).toContain("Entry: ₹320.00");
    expect(tpMsg).toContain("TP: ₹336.00");
    expect(tpMsg).toContain("Exit: ₹336.00");
    expect(tpMsg).toContain("Quantity: 312");
    expect(tpMsg).toContain("Invested: ₹99,840.00");
    expect(tpMsg).toContain("Realized P&L: +₹4,992.00");
    expect(tpMsg).toContain("P&L: +5.00%");
    expect(tpMsg).toContain("Exit Reason: TAKE PROFIT");
    expect(tpMsg).toContain("Entry Time: 2026-11-28 09:30:05");
    expect(tpMsg).toContain("Exit Time: 2026-11-28 14:20:00");
    expect(tpMsg).toContain("Paper Balance: ₹5,04,992.00");
    expect(tpMsg).toContain("Status: CLOSED");
  });

  it("3. Sends STOP LOSS HIT Telegram alert immediately when an open paper position hits Stop Loss", async () => {
    const openRes = autoEngine.processBreakoutSignalAutomatically(
      makeBreakoutCandidate({
        signalId: "SIG-P23-HAL-001",
        symbol: "HAL",
        companyName: "Hindustan Aeronautics Ltd",
      }),
      "2026-11-28T09:30:05.000Z"
    );
    await autoEngine.flushPendingTelegramAlerts();
    expect(openRes.executed).toBe(true);
    expect(sentTelegramPayloads).toHaveLength(1);

    // Price drops to Stop Loss (₹312.00)
    const monitorRes = autoEngine.monitorPositionMarketUpdate({
      symbol: "HAL",
      price: 312,
      timestampIso: "2026-11-28T11:45:00.000Z",
      referenceNowIso: "2026-11-28T11:45:00.000Z",
    });
    await autoEngine.flushPendingTelegramAlerts();

    expect(monitorRes.newlyClosedJournals).toHaveLength(1);
    expect(sentTelegramPayloads).toHaveLength(2);

    const slMsg = sentTelegramPayloads[1]!.text;
    // 312 shares * (312 - 320) = -₹2,496.00 (-2.50%)
    expect(slMsg).toContain("🔴 STOP LOSS HIT");
    expect(slMsg).toContain("Stock: HAL (Hindustan Aeronautics Ltd)");
    expect(slMsg).toContain("Entry: ₹320.00");
    expect(slMsg).toContain("SL: ₹312.00");
    expect(slMsg).toContain("Exit: ₹312.00");
    expect(slMsg).toContain("Quantity: 312");
    expect(slMsg).toContain("Invested: ₹99,840.00");
    expect(slMsg).toContain("Realized P&L: -₹2,496.00");
    expect(slMsg).toContain("P&L: -2.50%");
    expect(slMsg).toContain("Exit Reason: STOP LOSS");
    expect(slMsg).toContain("Entry Time: 2026-11-28 09:30:05");
    expect(slMsg).toContain("Exit Time: 2026-11-28 11:45:00");
    expect(slMsg).toContain("Paper Balance: ₹4,97,504.00");
    expect(slMsg).toContain("Status: CLOSED");
  });

  it("4. Sends MANUAL EXIT Telegram alert when a position is closed manually", async () => {
    const openRes = autoEngine.processBreakoutSignalAutomatically(
      makeBreakoutCandidate({
        signalId: "SIG-P23-LT-001",
        symbol: "LT",
        companyName: "Larsen & Toubro Ltd",
      }),
      "2026-11-28T09:30:05.000Z"
    );
    await autoEngine.flushPendingTelegramAlerts();
    const tradeId = openRes.openPosition!.tradeId;

    const journal = autoEngine.closePaperPositionManually({
      tradeId,
      exitPrice: 325,
      reason: "Manual operator exit from Paper Trading Desk",
      nowIso: "2026-11-28T12:15:00.000Z",
    });
    await autoEngine.flushPendingTelegramAlerts();

    expect(journal.canonicalExitReasonLabel).toBe("MANUAL EXIT");
    expect(sentTelegramPayloads).toHaveLength(2);

    const manualMsg = sentTelegramPayloads[1]!.text;
    // 312 shares * (325 - 320) = +₹1,560.00 (+1.56%)
    expect(manualMsg).toContain("⚪ MANUAL EXIT");
    expect(manualMsg).toContain("Stock: LT (Larsen & Toubro Ltd)");
    expect(manualMsg).toContain("Entry: ₹320.00");
    expect(manualMsg).toContain("Exit: ₹325.00");
    expect(manualMsg).toContain("Quantity: 312");
    expect(manualMsg).toContain("Realized P&L: +₹1,560.00");
    expect(manualMsg).toContain("P&L: +1.56%");
    expect(manualMsg).toContain("Exit Reason: MANUAL EXIT");
    expect(manualMsg).toContain("Paper Balance: ₹5,01,560.00");
    expect(manualMsg).toContain("Status: CLOSED");
  });

  it("5. Sends RISK EXIT Telegram alert when Kill Switch liquidates an open paper position", async () => {
    const openRes = autoEngine.processBreakoutSignalAutomatically(
      makeBreakoutCandidate({
        signalId: "SIG-P23-SBIN-001",
        symbol: "SBIN",
        companyName: "State Bank of India",
      }),
      "2026-11-28T09:30:05.000Z"
    );
    await autoEngine.flushPendingTelegramAlerts();
    expect(openRes.executed).toBe(true);

    // Update live price to ₹316 (still above SL ₹312) then trigger Kill Switch with liquidation
    autoEngine.monitorPositionMarketUpdate({
      symbol: "SBIN",
      price: 316,
      timestampIso: "2026-11-28T13:00:00.000Z",
      referenceNowIso: "2026-11-28T13:00:00.000Z",
    });

    const ksRes = autoEngine.triggerEmergencyKillSwitch({
      reason: "Portfolio risk lock emergency liquidation",
      liquidateOpenPositions: true,
      nowIso: "2026-11-28T13:05:00.000Z",
    });
    await autoEngine.flushPendingTelegramAlerts();

    expect(ksRes.liquidatedCount).toBe(1);
    expect(sentTelegramPayloads).toHaveLength(2);

    const riskMsg = sentTelegramPayloads[1]!.text;
    expect(riskMsg).toContain("🟠 RISK EXIT");
    expect(riskMsg).toContain("Stock: SBIN (State Bank of India)");
    expect(riskMsg).toContain("Exit: ₹316.00");
    expect(riskMsg).toContain("Realized P&L: -₹1,248.00");
    expect(riskMsg).toContain("Exit Reason: RISK EXIT");
    expect(riskMsg).toContain("Status: CLOSED");
  });

  it("6. Prevents duplicate Telegram notifications on repeated monitoring ticks, snapshot calls, or duplicate signal submissions", async () => {
    const candidate = makeBreakoutCandidate();
    autoEngine.processBreakoutSignalAutomatically(
      candidate,
      "2026-11-28T09:30:05.000Z"
    );
    await autoEngine.flushPendingTelegramAlerts();
    expect(sentTelegramPayloads).toHaveLength(1);

    // Re-submitting identical signal or polling non-exit price updates must send 0 new Telegram messages
    autoEngine.processBreakoutSignalAutomatically(
      candidate,
      "2026-11-28T09:31:00.000Z"
    );
    autoEngine.monitorPositionMarketUpdate({
      symbol: "BEL",
      price: 324,
      timestampIso: "2026-11-28T10:00:00.000Z",
    });
    autoEngine.monitorPositionMarketUpdate({
      symbol: "BEL",
      price: 329,
      timestampIso: "2026-11-28T11:00:00.000Z",
    });
    autoEngine.getSnapshot("2026-11-28T11:01:00.000Z");
    await autoEngine.flushPendingTelegramAlerts();
    expect(sentTelegramPayloads).toHaveLength(1);

    // Hit Take Profit once -> sends 1 CLOSE message
    autoEngine.monitorPositionMarketUpdate({
      symbol: "BEL",
      price: 336,
      timestampIso: "2026-11-28T14:20:00.000Z",
    });
    await autoEngine.flushPendingTelegramAlerts();
    expect(sentTelegramPayloads).toHaveLength(2);

    // Further price ticks on closed symbol or retry calls must NOT resend
    autoEngine.monitorPositionMarketUpdate({
      symbol: "BEL",
      price: 340,
      timestampIso: "2026-11-28T14:25:00.000Z",
    });
    await autoEngine.retryFailedTelegramAlerts("2026-11-28T14:26:00.000Z");
    await autoEngine.flushPendingTelegramAlerts();
    expect(sentTelegramPayloads).toHaveLength(2);
  });

  it("7. Persists notification delivery state across backend restarts so historical OPEN/CLOSE alerts are never resent", async () => {
    autoEngine.processBreakoutSignalAutomatically(
      makeBreakoutCandidate(),
      "2026-11-28T09:30:05.000Z"
    );
    await autoEngine.flushPendingTelegramAlerts();
    autoEngine.monitorPositionMarketUpdate({
      symbol: "BEL",
      price: 336,
      timestampIso: "2026-11-28T14:20:00.000Z",
    });
    await autoEngine.flushPendingTelegramAlerts();
    expect(sentTelegramPayloads).toHaveLength(2);

    // Simulate backend restart using the same persisted storage adapters
    const restartedEngine = new AutomatedBreakoutPaperTradingEngine({
      paperEngine: paperOpsEngine,
      riskEngine,
      storage: phase15Storage,
      autoRecoverOnInit: true,
    });
    await restartedEngine.flushPendingTelegramAlerts();
    await restartedEngine.retryFailedTelegramAlerts("2026-11-28T15:00:00.000Z");

    // Zero additional Telegram deliveries after restart
    expect(sentTelegramPayloads).toHaveLength(2);
    const snap = restartedEngine.getSnapshot("2026-11-28T15:01:00.000Z");
    expect(snap.telegramStatus?.totalSentCount).toBe(2);
    expect(snap.telegramDeliveryHistory).toHaveLength(2);
  });

  it("8. Isolates Telegram delivery failures so trading, SL/TP exits, and persistence never fail, and supports safe retry without duplication", async () => {
    // Simulate Telegram API 503 outage
    fetchMock.mockImplementation(async () => {
      return new Response("Service Temporarily Unavailable", { status: 503 });
    });

    const openRes = autoEngine.processBreakoutSignalAutomatically(
      makeBreakoutCandidate(),
      "2026-11-28T09:30:05.000Z"
    );
    await autoEngine.flushPendingTelegramAlerts();

    // Trade MUST still open and be persisted despite Telegram HTTP 503
    expect(openRes.executed).toBe(true);
    expect(autoEngine.getEnrichedOpenPositions()).toHaveLength(1);

    const failedSnap = autoEngine.getSnapshot("2026-11-28T09:30:10.000Z");
    expect(failedSnap.telegramStatus?.totalFailedCount).toBe(1);
    expect(failedSnap.telegramStatus?.lastDeliveryError).toContain("503");

    // Restore Telegram API and run safe retry
    fetchMock.mockImplementation(async (url: string | URL, init?: RequestInit) => {
      const bodyObj = init?.body ? JSON.parse(String(init.body)) : {};
      sentTelegramPayloads.push({
        url: String(url),
        text: String(bodyObj.text ?? ""),
        parseMode: String(bodyObj.parse_mode ?? ""),
      });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });

    const retryRes = await autoEngine.retryFailedTelegramAlerts(
      "2026-11-28T09:35:00.000Z"
    );
    expect(retryRes.retriedCount).toBe(1);
    expect(retryRes.newlySentCount).toBe(1);
    expect(retryRes.stillFailedCount).toBe(0);
    expect(sentTelegramPayloads).toHaveLength(1);

    // Calling retry again must not resend the now-SENT record
    const secondRetry = await autoEngine.retryFailedTelegramAlerts(
      "2026-11-28T09:36:00.000Z"
    );
    expect(secondRetry.retriedCount).toBe(0);
    expect(sentTelegramPayloads).toHaveLength(1);
  });

  it("9. Keeps existing Indian Market / Pine Telegram alert pipeline functioning normally without conflict", async () => {
    const pinePipeline = new PineAlertPipeline();

    // 1) Fire an Indian Market / Pine liquidity sweep alert via existing PineAlertPipeline.dispatchSignal
    await pinePipeline.dispatchSignal({
      signalId: "SIG-PINE-NIFTY-001",
      instrument: "NIFTY",
      timeframe: "15m",
      strategy: "LIQUIDITY_SWEEP",
      direction: "BUY",
      referenceLevel: "PDL @ 24500.00",
      referenceLevelType: "PDL",
      triggerPrice: 24502,
      timestamp: "2026-11-28T09:30:00.000Z",
      notes: "Downside sweep of PDL @ 24500.00",
    });

    // 2) Fire an Automatic Paper Trade OPEN alert via AutomatedBreakoutPaperTradingEngine
    autoEngine.processBreakoutSignalAutomatically(
      makeBreakoutCandidate(),
      "2026-11-28T09:30:05.000Z"
    );
    await autoEngine.flushPendingTelegramAlerts();

    // Wait a microtask tick for PineAlertPipeline promise chain
    await new Promise((resolve) => setTimeout(resolve, 20));

    // Phase 26.2.25: Pine/Index (NIFTY) alert is centrally blocked; only AI Stock Swing paper alerts are delivered.
    expect(sentTelegramPayloads.length).toBe(1);
    const hasPineAlert = sentTelegramPayloads.some((p) =>
      p.text.includes("NIFTY")
    );
    const hasPaperAlert = sentTelegramPayloads.some((p) =>
      p.text.includes("🟢 PAPER TRADE OPENED")
    );
    expect(hasPineAlert).toBe(false);
    expect(hasPaperAlert).toBe(true);
  });

  it("10. Renders the Telegram Alerts status indicator on the Dedicated Paper Trading Desk UI without exposing secrets", async () => {
    autoEngine.processBreakoutSignalAutomatically(
      makeBreakoutCandidate(),
      "2026-11-28T09:30:05.000Z"
    );
    await autoEngine.flushPendingTelegramAlerts();

    const snap = autoEngine.getSnapshot("2026-11-28T09:31:00.000Z");
    const html = renderToStaticMarkup(
      React.createElement(DedicatedPaperTradingDeskView, {
        initialSnapshot: snap,
        initialScannerStatus: {
          autoPaperTradeEnabled: true,
          patternDetectionEnabled: true,
          breakoutMonitoringEnabled: true,
          entriesPaused: false,
          killSwitchActive: false,
          killSwitchState: "ARMED",
        },
      })
    );

    expect(html).toContain("phase23-telegram-status-indicator");
    expect(html).toContain("Telegram Alerts: CONNECTED");
    expect(html).toContain("Last alert delivery: 2026-11-28 09:30:05");
    expect(html).not.toContain("TEST_BOT_TOKEN_SECRET_999");
    expect(html).not.toContain("TEST_CHAT_ID_SECRET_888");
  });
});
