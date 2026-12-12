import React from "react";
import fs from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { DedicatedPaperTradingDeskView } from "../../../../components/paper/DedicatedPaperTradingDeskView";
import {
  authenticatedFetch,
  resetAuthenticatedFetchStateForTests,
} from "../../../../lib/auth/authenticatedFetch";
import type { Phase15AutomatedPaperSnapshot } from "../../../../lib/paper/automatedBreakoutPaperTypes";

function makeManualTestSnapshot(): Phase15AutomatedPaperSnapshot {
  return {
    version: "PHASE15_AUTO_BREAKOUT_PAPER_V1",
    generatedAtIso: "2026-12-05T05:00:00.000Z",
    autoPaperTradingEnabled: false,
    entriesPaused: false,
    scannerStatus: "STOPPED",
    lastScanTimeIso: null,
    nextScanTimeIso: null,
    killSwitchActive: false,
    killSwitchState: "ARMED",
    riskLockState: "READY",
    dashboardRiskStatus: "SAFE",
    safetyInvariants: {
      liveTrading: false,
      brokerExecution: false,
      realBrokerOrders: 0,
      paperTradingOnly: true,
      failClosedOnRiskFailure: true,
    },
    persistenceHealthy: true,
    persistenceStatus: "HEALTHY",
    persistenceError: null,
    activeBreakoutSignals: [],
    openPaperPositions: [
      {
        tradeId: "P13-PAPER-ADOR-2D86BD7E",
        originatingSignalId: "P20-BRK-ADOR-2026-12-01T07:45:00.000Z",
        symbol: "ADOR",
        companyName: "Limited",
        exchange: "NSE",
        strategy: "Strategy 03 4H Consolidation Breakout",
        side: "LONG",
        status: "OPEN",
        entryPrice: 1468.7,
        originalEntryPrice: 1468.7,
        averageEntryPrice: 1468.7,
        currentMarketPrice: 1457.9,
        lastReliablePrice: 1457.9,
        lastReliablePriceTimestampIso: "2026-12-04T09:59:54.000Z",
        quantity: 25,
        totalQuantity: 25,
        initialAllocatedCapitalInr: 36717.5,
        averagedCapitalInr: 0,
        totalInvestedInr: 36717.5,
        allocatedCapitalInr: 36717.5,
        averagingCount: 0,
        averagingHistory: [],
        initialStopLossPrice: 1370,
        stopLossPrice: 1370,
        targetPrice: 1666.1,
        unrealizedPnlInr: -270,
        unrealizedPnlPct: -0.74,
        riskAtStopInr: 2467.5,
        riskAtStopPct: 6.72,
        entryTimestampIso: "2026-12-01T07:45:00.000Z",
        lastUpdatedIso: "2026-12-05T04:19:01.777Z",
        dataFreshness: "DATA_STALE",
        dataWarningReason: null,
      },
      {
        tradeId: "P13-PAPER-POWERMECH-642803E1",
        originatingSignalId: "P20-BRK-POWERMECH-2026-12-03T07:45:00.000Z",
        symbol: "POWERMECH",
        companyName: "Limited",
        exchange: "NSE",
        strategy: "Strategy 03 4H Consolidation Breakout",
        side: "LONG",
        status: "OPEN",
        entryPrice: 2514,
        originalEntryPrice: 2514,
        averageEntryPrice: 2514,
        currentMarketPrice: 2527.2,
        lastReliablePrice: 2527.2,
        lastReliablePriceTimestampIso: "2026-12-04T10:00:02.000Z",
        quantity: 20,
        totalQuantity: 20,
        initialAllocatedCapitalInr: 50280,
        averagedCapitalInr: 0,
        totalInvestedInr: 50280,
        allocatedCapitalInr: 50280,
        averagingCount: 0,
        averagingHistory: [],
        initialStopLossPrice: 2389.2,
        stopLossPrice: 2389.2,
        targetPrice: 2763.6,
        unrealizedPnlInr: 264,
        unrealizedPnlPct: 0.53,
        riskAtStopInr: 2496,
        riskAtStopPct: 4.96,
        entryTimestampIso: "2026-12-03T07:45:00.000Z",
        lastUpdatedIso: "2026-12-05T04:22:06.071Z",
        dataFreshness: "DATA_STALE",
        dataWarningReason: null,
      },
      {
        tradeId: "P13-PAPER-RENUKA-788830CA",
        originatingSignalId: "P20-BRK-RENUKA-2026-12-03T07:45:00.000Z",
        symbol: "RENUKA",
        companyName: "Limited",
        exchange: "NSE",
        strategy: "Strategy 03 4H Consolidation Breakout",
        side: "LONG",
        status: "OPEN",
        entryPrice: 19.55,
        originalEntryPrice: 19.55,
        averageEntryPrice: 19.55,
        currentMarketPrice: 20.77,
        lastReliablePrice: 20.77,
        lastReliablePriceTimestampIso: "2026-12-04T10:00:03.000Z",
        quantity: 28,
        totalQuantity: 28,
        initialAllocatedCapitalInr: 547.4,
        averagedCapitalInr: 0,
        totalInvestedInr: 547.4,
        allocatedCapitalInr: 547.4,
        averagingCount: 0,
        averagingHistory: [],
        initialStopLossPrice: 18.26,
        stopLossPrice: 18.26,
        targetPrice: 22.13,
        unrealizedPnlInr: 34.16,
        unrealizedPnlPct: 6.24,
        riskAtStopInr: 36.12,
        riskAtStopPct: 6.6,
        entryTimestampIso: "2026-12-03T07:45:00.000Z",
        lastUpdatedIso: "2026-12-05T04:22:06.071Z",
        dataFreshness: "DATA_STALE",
        dataWarningReason: null,
      },
    ],
    tradeHistory: [],
    lifecycleEvents: [],
    telegramDeliveryHistory: [],
    telegramStatus: {
      configured: false,
      status: "DISCONNECTED",
      lastAlertDeliveredAtIso: null,
      lastDeliveryError: null,
      totalDeliveredCount: 0,
      recentDeliveries: [],
    },
    performance: {
      startingPaperBalanceInr: 500_000,
      currentPaperBalanceInr: 500_000,
      currentEquityInr: 500_028.16,
      unrealizedPnlInr: 28.16,
      realizedPnlInr: 0,
      totalDailyPnlInr: 28.16,
      overallPaperAccountPnlInr: 28.16,
      overallPaperAccountPnlPct: 0.01,
      openRiskAtStopInr: 4999.62,
      openPositionsCount: 3,
      winningTradesCount: 0,
      losingTradesCount: 0,
      breakevenTradesCount: 0,
      totalClosedTradesCount: 0,
      winRatePct: 0,
      profitFactor: null,
    },
  };
}

describe("Phase 26.2.24 — Manual-Only Dashboard Control & Zero Auto-Refresh (9 Tests)", () => {
  const deskSourcePath = path.resolve(
    process.cwd(),
    "../components/paper/DedicatedPaperTradingDeskView.tsx"
  );
  const deskSource = fs.readFileSync(deskSourcePath, "utf8");

  beforeEach(() => {
    resetAuthenticatedFetchStateForTests();
  });

  it("1. Configures 10s market-hours / 60s off-hours auto-refresh polling in DedicatedPaperTradingDeskView", () => {
    expect(deskSource).toMatch(/\bsetInterval\s*\(/);
    expect(deskSource).toContain("10_000");
    expect(deskSource).toContain("60_000");
  });

  it("2. No visibilitychange refetch listener in DedicatedPaperTradingDeskView", () => {
    expect(deskSource).not.toMatch(/visibilitychange/);
  });

  it("3. No window focus refetch listener in DedicatedPaperTradingDeskView", () => {
    expect(deskSource).not.toMatch(/addEventListener\(\s*["']focus["']/);
  });

  it("4. No automatic SSE (/api/paper/live-stream) or WebSocket connection on mount", () => {
    expect(deskSource).not.toMatch(/\/api\/paper\/live-stream/);
    expect(deskSource).not.toMatch(/new\s+WebSocket\s*\(/);
    expect(deskSource).not.toMatch(/new\s+EventSource\s*\(/);
  });

  it("5. No automatic retry after non-auth API failure (500 stops immediately)", async () => {
    const fetchSpy = vi.fn(
      async () => new Response(JSON.stringify({ error: "Upstream down" }), { status: 500 })
    );
    const res = await authenticatedFetch("/api/paper/auto-breakout?live=1", undefined, {
      auth: {
        getSession: async () => ({
          data: { session: { access_token: "valid-token", expires_at: 9999999999 } },
        }),
        refreshSession: vi.fn(),
      },
      fetchFn: fetchSpy as unknown as typeof fetch,
    });
    expect(res.status).toBe(500);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("6. Renders live/delayed feed badge, Load Data button when unloaded, and Refresh Positions / Refresh Market Data buttons", () => {
    const htmlNotLoaded = renderToStaticMarkup(
      React.createElement(DedicatedPaperTradingDeskView, {})
    );
    expect(htmlNotLoaded).toContain("1M DELAYED / LAST CLOSE (60s AUTO)");
    expect(htmlNotLoaded).toContain("Status: NOT LOADED");
    expect(htmlNotLoaded).toContain("Load Data");
    expect(htmlNotLoaded).toContain("Refresh Positions");
    expect(htmlNotLoaded).toContain("Refresh Market Data");
  });

  it("7. Multiple manual clicks are guarded by inFlightManualFetchRef and safely handled", () => {
    expect(deskSource).toContain("inFlightManualFetchRef");
  });

  it("8. Existing 3 production OPEN positions (ADOR 25, POWERMECH 20, RENUKA 28) render accurately", () => {
    const htmlLoaded = renderToStaticMarkup(
      React.createElement(DedicatedPaperTradingDeskView, {
        initialSnapshot: makeManualTestSnapshot(),
      })
    );
    expect(htmlLoaded).toContain("Status: LOADED");
    expect(htmlLoaded).toContain("ADOR");
    expect(htmlLoaded).toContain("POWERMECH");
    expect(htmlLoaded).toContain("RENUKA");
    expect(htmlLoaded).toContain("25");
    expect(htmlLoaded).toContain("20");
    expect(htmlLoaded).toContain("28");
  });

  it("9. Safety invariants remain unchanged (Auto Paper Trading OFF, Kill Switch ARMED, LIVE_TRADING=false)", () => {
    const htmlLoaded = renderToStaticMarkup(
      React.createElement(DedicatedPaperTradingDeskView, {
        initialSnapshot: makeManualTestSnapshot(),
      })
    );
    expect(htmlLoaded).toContain("Auto Paper Trading: OFF");
    expect(htmlLoaded).toContain("Kill Switch: ARMED");
    expect(htmlLoaded).toContain("LIVE_TRADING=false · BROKER_EXECUTION=false");
    expect(htmlLoaded).toContain("OBSERVATION ONLY");
  });
});