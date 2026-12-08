import React from "react";
import fs from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  dashboardDataStore,
  resetDashboardDataStoreForTests,
} from "../../../../lib/stores/dashboardDataStore";
import { DedicatedPaperTradingDeskView } from "../../../../components/paper/DedicatedPaperTradingDeskView";
import { AIStockPatternAndPaperTradeDashboard } from "../../../../components/ai/breakout-scanner/AIStockPatternAndPaperTradeDashboard";
import { PaperTradingOperationsDashboard } from "../../../../components/paper/PaperTradingOperationsDashboard";
import {
  authenticatedFetch,
  ApiClientError,
  resetAuthenticatedFetchStateForTests,
} from "../../../../lib/auth/authenticatedFetch";
import type { Phase15AutomatedPaperSnapshot } from "../../../../lib/paper/automatedBreakoutPaperTypes";
import type { Phase20PatternScannerSnapshot } from "../../../../lib/ai/aiStockPatternPhase20Types";

function makeJwt(expSeconds: number): string {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(
    JSON.stringify({ sub: "11111111-2222-3333-4444-555555555555", exp: expSeconds })
  ).toString("base64url");
  return `${header}.${payload}.sig`;
}

function makePaperDeskSnapshot(symbol = "POWERMECH"): Phase15AutomatedPaperSnapshot {
  return {
    version: "PHASE15_AUTO_BREAKOUT_PAPER_V1",
    generatedAtIso: "2026-12-08T08:00:00.000Z",
    autoPaperTradingEnabled: false,
    entriesPaused: true,
    scannerStatus: "PAUSED",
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
        tradeId: `P13-PAPER-${symbol}-TEST`,
        originatingSignalId: `P20-BRK-${symbol}-TEST`,
        symbol,
        companyName: "Test Company Ltd",
        exchange: "NSE",
        strategy: "Strategy 03 4H Consolidation Breakout",
        side: "LONG",
        status: "OPEN",
        entryPrice: 2514,
        originalEntryPrice: 2514,
        averageEntryPrice: 2514,
        currentMarketPrice: 2527.2,
        lastReliablePrice: 2527.2,
        lastReliablePriceTimestampIso: "2026-12-08T08:00:00.000Z",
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
        lastUpdatedIso: "2026-12-08T08:00:00.000Z",
        dataFreshness: "FRESH",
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
      currentEquityInr: 500_264,
      unrealizedPnlInr: 264,
      realizedPnlInr: 0,
      totalDailyPnlInr: 264,
      overallPaperAccountPnlInr: 264,
      overallPaperAccountPnlPct: 0.05,
      openRiskAtStopInr: 2496,
      openPositionsCount: 1,
      winningTradesCount: 0,
      losingTradesCount: 0,
      breakevenTradesCount: 0,
      totalClosedTradesCount: 0,
      winRatePct: 0,
      profitFactor: null,
    },
  };
}

function makePatternScannerSnapshot(symbol = "RENUKA"): Phase20PatternScannerSnapshot {
  return {
    version: "PHASE20_AI_STOCK_PATTERN_SCANNER_V1",
    phase21Version: "PHASE21_FULL_UNIVERSE_CONSOLIDATION_PAPER_LIFECYCLE_V1",
    generatedAtIso: "2026-12-08T08:00:00.000Z",
    controls: {
      patternDetectionEnabled: true,
      breakoutMonitoringEnabled: true,
      autoPaperTradeEnabled: false,
      entriesPaused: true,
      killSwitchActive: false,
      killSwitchState: "ARMED",
      riskLockState: "RISK_NORMAL",
      dashboardRiskStatus: "NORMAL",
      updatedAtIso: "2026-12-08T08:00:00.000Z",
    },
    overviewCounts: {
      totalUniverseStocksScannedCount: 42,
      aiSelectedStocksCount: 7,
      previousDayBreakoutsCount: 0,
      strongBullishImpulsesCount: 1,
      stocksInConsolidationCount: 1,
      breakoutReadyCount: 0,
      confirmedBreakoutsCount: 0,
      activePaperTradesCount: 1,
      tpHitClosedTradesCount: 0,
      slHitClosedTradesCount: 0,
      invalidatedSetupsCount: 0,
    },
    lifecycleDistributionCounts: {
      NO_PATTERN: 0,
      IMPULSE_DETECTED: 0,
      CONSOLIDATION_FORMING: 0,
      CONSOLIDATION_VALID: 1,
      BREAKOUT_READY: 0,
      BREAKOUT_CONFIRMED: 0,
      PAPER_TRADE_OPEN: 0,
      TP_HIT: 0,
      SL_HIT: 0,
      INVALIDATED: 0,
    },
    paperPnlSummary: {
      totalClosedTradesCount: 0,
      openPositionsCount: 1,
      winningTradesCount: 0,
      losingTradesCount: 0,
      breakevenTradesCount: 0,
      winRatePct: 0,
      totalRealizedPnlInr: 0,
      totalUnrealizedPnlInr: 34.16,
      dailyRealizedPnlInr: 0,
      profitFactor: 0,
      currentEquityInr: 500_034.16,
      accountBalanceInr: 500_000,
    },
    evaluatedStocks: [],
    totalEvaluatedUniverseCount: 42,
    breakoutWatchlist: [],
    autoTradeVisibilityRows: [],
    decisionAuditLog: [],
    safetyInvariants: {
      liveTrading: false,
      brokerExecution: false,
      realBrokerOrders: 0,
      paperTradingOnly: true,
      failClosedOnRiskFailure: true,
    },
  };
}

describe("Phase 26.2.48 — Persistent Dashboard State & Authorization Optimization", () => {
  beforeEach(() => {
    resetDashboardDataStoreForTests();
    resetAuthenticatedFetchStateForTests();
  });

  it("1. Preserves loaded Paper Trading Desk data across unmount/remount tab navigation without refetching", () => {
    dashboardDataStore.setAuthenticatedUser("user-1");
    const snap = makePaperDeskSnapshot("POWERMECH");
    dashboardDataStore.setModuleData("dedicatedPaperDesk", {
      snapshot: snap,
      scannerControls: {
        autoPaperTradeEnabled: false,
        patternDetectionEnabled: true,
        breakoutMonitoringEnabled: true,
        entriesPaused: true,
        killSwitchActive: false,
        killSwitchState: "ARMED",
      },
      fiveMinuteObservation: {
        observationOnly: true,
        paperTradeExecutionDisabled: true,
        schedulerExecutionEnabled: false,
      },
      intradaySeriesBySymbol: {},
      feedConnection: "CONNECTED",
      lastLiveSyncIso: snap.generatedAtIso,
      dataStatus: "LOADED",
      lastManualRefreshIso: snap.generatedAtIso,
    });

    // Simulate returning to the Paper Trading tab with NO initialSnapshot prop
    const html = renderToStaticMarkup(
      React.createElement(DedicatedPaperTradingDeskView)
    );

    expect(html).toContain("POWERMECH");
    expect(html).toContain("P13-PAPER-POWERMECH-TEST");
    expect(html).not.toContain("NOT LOADED");
  });

  it("2. Failed manual refresh preserves previously cached dashboard data while recording error", () => {
    dashboardDataStore.setAuthenticatedUser("user-1");
    const patternSnap = makePatternScannerSnapshot("RENUKA");
    dashboardDataStore.setModuleData("aiPatternScanner", patternSnap);

    // Simulate failed manual refresh
    dashboardDataStore.setModuleError(
      "aiPatternScanner",
      "Temporary 503 network timeout"
    );

    const entry = dashboardDataStore.getModuleEntry<Phase20PatternScannerSnapshot>(
      "aiPatternScanner"
    );
    expect(entry).not.toBeNull();
    expect(entry?.error).toBe("Temporary 503 network timeout");
    expect(entry?.data.totalEvaluatedUniverseCount).toBe(42);
    expect(entry?.data.overviewCounts.aiSelectedStocksCount).toBe(7);

    const html = renderToStaticMarkup(
      React.createElement(AIStockPatternAndPaperTradeDashboard)
    );
    expect(html).toContain("42");
    expect(html).toContain("Temporary 503 network timeout");
  });

  it("3. Clears all cached user dashboard data immediately on logout or user switch", () => {
    dashboardDataStore.setAuthenticatedUser("user-alpha");
    dashboardDataStore.setModuleData("paperOperations", {
      timestampIso: "2026-12-08T08:00:00.000Z",
      accountOverview: {
        startingCapitalInr: 500_000,
        accountBalanceInr: 510_000,
        equityInr: 510_000,
        totalRealizedPnlInr: 10_000,
        totalUnrealizedPnlInr: 0,
        dailyRealizedPnlInr: 0,
        openPositionsCount: 0,
        closedPositionsCount: 1,
        winRatePct: 100,
        profitFactor: 2.0,
        riskUsedPct: 0,
        dailyLossLimitInr: 5000,
        dailyLossRemainingInr: 5000,
        tradesExecutedToday: 0,
        maxTradesPerDay: 3,
        consecutiveLosses: 0,
        maxConsecutiveLosses: 2,
        killSwitchActive: false,
        killSwitchState: "ARMED",
      },
      openPositions: [],
      closedPositions: [],
      systemStatus: {
        operationalState: "HEALTHY",
        operationalReason: "OK",
        unhealthyReasons: [],
        marketDataConnection: "CONNECTED",
        scannerStatus: "PAUSED",
        paperEngineStatus: "PAUSED",
        lastScannerRunIso: null,
        lastMarketUpdateIso: null,
        backendHealth: "HEALTHY",
        databaseHealth: "HEALTHY",
        databaseLastError: null,
        liveTradingEnabled: false,
        brokerExecutionEnabled: false,
        autoPaperEnabled: false,
        realOrdersSentCount: 0,
      },
      alerts: [],
      processedSignalIds: [],
    });

    expect(dashboardDataStore.getModuleEntry("paperOperations")).not.toBeNull();

    // Switching to another user clears user-alpha's data immediately
    dashboardDataStore.setAuthenticatedUser("user-beta");
    expect(dashboardDataStore.getModuleEntry("paperOperations")).toBeNull();

    // Re-populate for user-beta then log out (null)
    dashboardDataStore.setModuleData("paperOperations", { marker: "beta" });
    expect(dashboardDataStore.getModuleEntry("paperOperations")).not.toBeNull();

    dashboardDataStore.setAuthenticatedUser(null);
    expect(dashboardDataStore.getModuleEntry("paperOperations")).toBeNull();

    // Rendering PaperTradingOperationsDashboard after logout falls back to default empty state
    const html = renderToStaticMarkup(
      React.createElement(PaperTradingOperationsDashboard)
    );
    expect(html).not.toContain("beta");
  });

  it("4. Single-flight authenticatedFetch deduplicates concurrent expired-token refreshes and rejects invalid auth", async () => {
    const expiredExp = Math.floor(Date.now() / 1000) - 60;
    const validExp = Math.floor(Date.now() / 1000) + 3600;
    const expiredJwt = makeJwt(expiredExp);
    const freshJwt = makeJwt(validExp);

    const refreshSpy = vi.fn(async () => {
      await new Promise((r) => setTimeout(r, 15));
      return {
        data: { session: { access_token: freshJwt, expires_at: validExp } },
      };
    });
    const fetchSpy = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      expect(new Headers(init?.headers).get("Authorization")).toBe(
        `Bearer ${freshJwt}`
      );
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });

    const auth = {
      getSession: async () => ({
        data: { session: { access_token: expiredJwt, expires_at: expiredExp } },
      }),
      refreshSession: refreshSpy,
    };

    const [r1, r2, r3] = await Promise.all([
      authenticatedFetch("/api/paper/auto-breakout", undefined, {
        auth,
        fetchFn: fetchSpy as unknown as typeof fetch,
      }),
      authenticatedFetch("/api/ai/pattern-scanner", undefined, {
        auth,
        fetchFn: fetchSpy as unknown as typeof fetch,
      }),
      authenticatedFetch("/api/risk/control", undefined, {
        auth,
        fetchFn: fetchSpy as unknown as typeof fetch,
      }),
    ]);

    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(r3.status).toBe(200);
    expect(refreshSpy).toHaveBeenCalledTimes(1);

    // Invalid/missing session fails closed with ApiClientError
    await expect(
      authenticatedFetch(
        "/api/paper/auto-breakout",
        undefined,
        {
          auth: {
            getSession: async () => ({ data: { session: null } }),
            refreshSession: async () => ({ data: { session: null } }),
          },
          fetchFn: fetchSpy as unknown as typeof fetch,
        }
      )
    ).rejects.toBeInstanceOf(ApiClientError);
  });

  it("5. Structural guarantees: RootProviders in app/layout.tsx, non-blocking MainLayout auth reuse, and no localStorage/sessionStorage persistence in dashboardDataStore", () => {
    const myAppRoot = path.resolve(__dirname, "../../../..");
    const appLayoutSrc = fs.readFileSync(
      path.join(myAppRoot, "app/layout.tsx"),
      "utf8"
    );
    const rootProvidersSrc = fs.readFileSync(
      path.join(myAppRoot, "components/providers/RootProviders.tsx"),
      "utf8"
    );
    const mainLayoutSrc = fs.readFileSync(
      path.join(myAppRoot, "components/layout/MainLayout.tsx"),
      "utf8"
    );
    const storeSrc = fs.readFileSync(
      path.join(myAppRoot, "lib/stores/dashboardDataStore.ts"),
      "utf8"
    );

    expect(appLayoutSrc).toContain("<RootProviders>{children}</RootProviders>");
    expect(rootProvidersSrc).toContain("<AuthProvider>{children}</AuthProvider>");
    expect(mainLayoutSrc).toContain("useContext(AuthContext)");
    expect(mainLayoutSrc).toContain("if (approved === null)");
    expect(mainLayoutSrc).not.toContain("if (approvalLoading || approved === null)");
    expect(storeSrc).not.toContain("localStorage.getItem");
    expect(storeSrc).not.toContain("localStorage.setItem");
    expect(storeSrc).not.toContain("sessionStorage.getItem");
    expect(storeSrc).not.toContain("sessionStorage.setItem");
  });
});
