import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    prefetch: vi.fn(),
    back: vi.fn(),
  }),
  usePathname: () => "/ai-breakout-scanner",
}));

vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    ...rest
  }: {
    href: string;
    children: React.ReactNode;
    [key: string]: unknown;
  }) => React.createElement("a", { href, ...rest }, children),
}));

vi.mock("../../../../lib/ai/aiCommandCenterApi", () => ({
  buildAiContext: vi.fn(),
  getMarketUniverse: vi.fn(),
  getTop5DiscoveryHistory: vi.fn(),
  runTop5Discovery: vi.fn(),
}));

import Sidebar, { INDIAN_NAV_ITEMS, INDIAN_TABS } from "../../../../components/layout/Sidebar";
import { AIBreakoutScannerView } from "../../../../components/ai/breakout-scanner/AIBreakoutScannerView";
import { AIStrategies85Panel } from "../../../../components/ai/breakout-scanner/AIStrategies85Panel";
import { AIBreakoutStockDetailDrawer } from "../../../../components/ai/breakout-scanner/AIBreakoutStockDetailDrawer";
import { AIBreakoutPaperTradingPanel } from "../../../../components/ai/breakout-scanner/AIBreakoutPaperTradingPanel";
import {
  AI_BREAKOUT_AUTO_PAPER_ENABLED,
  AI_BREAKOUT_PAPER_LABEL,
  createDefaultAIBreakoutPaperLedger,
} from "../../../../lib/ai/aiBreakoutPaperStore";
import {
  buildAIBreakoutStockRecords,
  filterBreakoutWatch,
  filterConfirmedBreakouts,
  filterConviction85Plus,
} from "../../../../lib/ai/aiBreakoutScannerHelpers";
import type { Top5DiscoveryScanResponse } from "../../../../components/ai/command-center/types";
import type { CompanyResearchReport } from "../../../../lib/ai/companyResearchEngine";

describe("Phase 2 — AI Breakout Scanner Frontend UI & Safety", () => {
  it("1. registers AI Breakout Scanner once in Sidebar navigation without duplicating or removing existing desks", () => {
    const matches = INDIAN_NAV_ITEMS.filter((i) => i.id === "im-ai-breakout-scanner");
    expect(matches).toHaveLength(1);
    expect(matches[0]).toMatchObject({
      id: "im-ai-breakout-scanner",
      label: "AI Stocks",
      href: "/ai-breakout-scanner",
    });
    expect(INDIAN_TABS.filter((t) => t === "im-ai-breakout-scanner")).toHaveLength(1);
    expect(INDIAN_NAV_ITEMS.some((i) => i.id === "im-institutional-swing")).toBe(true);
    expect(INDIAN_NAV_ITEMS.some((i) => i.id === "im-intraday-desk")).toBe(true);
    expect(INDIAN_NAV_ITEMS.some((i) => i.id === "im-fo-quant-desk")).toBe(true);

    const html = renderToStaticMarkup(
      React.createElement(Sidebar, {
        marketMode: "indian",
        onSelectMarketMode: () => {},
        activeTab: "im-overview",
        onSelectTab: () => {},
        mobileOpen: false,
        onCloseMobile: () => {},
        collapsed: false,
        onToggleCollapse: () => {},
      })
    );
    expect(html).toContain("AI Stocks");
  });

  it("2. enforces AI_BREAKOUT_AUTO_PAPER_ENABLED=false by default with zero fabricated trades", () => {
    expect(AI_BREAKOUT_AUTO_PAPER_ENABLED).toBe(false);
    const ledger = createDefaultAIBreakoutPaperLedger();
    expect(ledger.autoPaperEnabled).toBe(false);
    expect(ledger.brokerExecutionEnabled).toBe(false);
    expect(ledger.openPositions).toHaveLength(0);
    expect(ledger.closedPositions).toHaveLength(0);

    const paperHtml = renderToStaticMarkup(
      React.createElement(AIBreakoutPaperTradingPanel, { ledger })
    );
    expect(paperHtml).toContain(AI_BREAKOUT_PAPER_LABEL);
    expect(paperHtml).toContain("AUTO PAPER EXECUTION: OFF");
    expect(paperHtml).toContain("AI_BREAKOUT_AUTO_PAPER_ENABLED=false");
  });

  it("3. renders AI Stocks sections and 03 AI Strategies (>=85) panel", () => {
    const html = renderToStaticMarkup(React.createElement(AIBreakoutScannerView));
    expect(html).toContain("AI Stocks");
    expect(html).toContain("AI Conviction 85+");
    expect(html).toContain("All AI Evaluated Stocks");
    expect(html).toContain("Breakout Watch");
    expect(html).toContain("Confirmed Breakout");
    expect(html).toContain("Paper Trade Active");
    expect(html).toContain("AUTO PAPER: OFF");

    const panelHtml = renderToStaticMarkup(React.createElement(AIStrategies85Panel));
    expect(panelHtml).toContain("03 AI Strategies");
    expect(panelHtml).toContain("AI Conviction ≥ 85");
  });

  it("4. classifies Conviction 85+, Breakout Watch, and Confirmed Breakout strictly from real data", () => {
    const scan: Top5DiscoveryScanResponse = {
      ok: true,
      scanId: "scan_1",
      userId: "u1",
      status: "COMPLETED",
      scanCompleteness: "COMPLETE_SCAN",
      filters: { marketCap: "ALL", riskProfile: "BALANCED", minDataQuality: "ANY" },
      totalUniverseCount: 2,
      eligibleAfterFiltersCount: 2,
      scannedCount: 2,
      succeededCount: 2,
      failedCount: 0,
      cursorOffset: 0,
      nextCursorOffset: null,
      failedSymbols: [],
      methodology: { version: "1.0", factors: [], disclaimer: "" },
      startedAt: "2026-11-19T09:00:00Z",
      completedAt: "2026-11-19T09:05:00Z",
      advisoryDisclaimer: "Research only",
      topPicks: [
        {
          rank: 1,
          symbol: "RELIANCE",
          companyName: "Reliance Industries Ltd",
          exchange: "NSE",
          isin: "INE002A01018",
          marketCapCr: 1800000,
          marketCapCategory: "LARGE_CAP",
          sector: "Energy",
          industry: "Oil & Gas",
          reportingPeriod: "Q2 FY27",
          compositeResearchScore: 88,
          researchQualityScore: 86,
          businessQualityScore: 85,
          valuationAttractivenessScore: 78,
          riskLevel: "LOW",
          evidenceConfidence: "HIGH",
          researchConclusion: "POSITIVE",
          valuationAssessment: "FAIR",
          financialStrength: "STRONG",
          institutionalActivity: "ACCUMULATING",
          whySelected: {
            summary: "Strong balance sheet",
            supportingMetrics: ["ROE 14%"],
            growthEvidence: "Steady",
            balanceSheetAndCashFlow: "Healthy",
            valuationVsPeers: "Inline",
            institutionalTrends: "FII steady",
            competitiveAdvantages: "Scale",
          },
          risks: [],
          investmentResearchView: {
            whyConsiderResearching: "Scale",
            thesisInvalidationTriggers: [],
            developmentsToMonitor: [],
            missingInformation: [],
          },
          dataProvenance: {
            sourceName: "NSE/Yahoo",
            retrievalTimestamp: "2026-11-19T09:05:00Z",
            publicationTimestamp: "2026-11-19T09:00:00Z",
            metricVerificationStatus: "VERIFIED",
          },
        },
      ],
    };

    const report: CompanyResearchReport = {
      symbol: "RELIANCE",
      cleanSymbol: "RELIANCE",
      companyName: "Reliance Industries Ltd",
      fetchedAtIST: "14:30 IST",
      fundamentals: {
        trailingPE: 24,
        forwardPE: 21,
        priceToBook: 2.3,
        roePct: 14,
        roaPct: 8,
        debtToEquity: 0.4,
        quarterlyRevenueGrowthPct: 12,
        quarterlyEarningsGrowthPct: 15,
        operatingMarginPct: 18,
        profitMarginPct: 11,
        marketCapCr: 1800000,
        fiftyTwoWeekHigh: 1300,
        fiftyTwoWeekLow: 1100,
        sector: "Energy",
        industry: "Oil & Gas",
      },
      institutionalHoldings: {
        institutionsPercentHeld: 35,
        insidersPromoterPercentHeld: 50,
        institutionsFloatPercentHeld: 70,
        institutionsCount: 400,
        topHolders: [],
        trendLabel: "HIGH_INSTITUTIONAL",
      },
      technicals: {
        ltp: 1305,
        changePct: 1.4,
        vwap: 1290,
        priceVsVwapPct: 1.16,
        vwapAlignment: "ABOVE_VWAP",
        ema20: 1280,
        ema20Alignment: "BULLISH",
        orderBlock4H: {
          direction: "BULLISH",
          bottomPrice: 1260,
          topPrice: 1285,
          retestActive: false,
          quality: "STRONG",
          proximityPct: 1.5,
        },
        marketPublishedAt: "2026-11-19T08:45:00Z",
      },
      newsAndMacro: [],
      newsSentimentScore: 20,
      sentimentLabel: "BULLISH",
      catalysts: [],
      riskWarnings: [],
      macroFlags: {
        hasRbiMention: false,
        hasCpiInflationMention: false,
        hasSebiRegulatoryMention: false,
      },
      conviction: {
        overallScore: 88,
        grade: "POSITIVE",
        conclusion: "POSITIVE",
        confidenceClassification: "HIGH",
        isCalculatedHeuristic: true,
        activeCorePillars: 4,
        fundamentalScore: 85,
        institutionalScore: 82,
        technical4HObVwapScore: 90,
        sentimentMacroScore: 70,
      },
      dataTelemetry: {
        fundamentalsSource: "YAHOO_QUOTE_SUMMARY_LIVE",
        technicalsSource: "YAHOO_4H_VWAP_LIVE",
        newsSource: "GOOGLE_NEWS_RSS_AND_YAHOO_LIVE",
        feedStatus: "LIVE DATA",
        zeroMockIntegrity: true,
      },
    };

    const records = buildAIBreakoutStockRecords({
      latestScan: scan,
      universeItems: [],
      reportsBySymbol: { RELIANCE: report },
    });

    expect(filterConviction85Plus(records)).toHaveLength(1);
    expect(filterConfirmedBreakouts(records)).toHaveLength(1);
    expect(filterBreakoutWatch(records)).toHaveLength(0);

    const drawerHtml = renderToStaticMarkup(
      React.createElement(AIBreakoutStockDetailDrawer, {
        stock: records[0],
        loadingDetail: false,
        detailError: null,
        onClose: () => {},
        onRefreshDetail: () => {},
      })
    );
    expect(drawerHtml).toContain("RELIANCE");
    expect(drawerHtml).toContain("Support Zone (4H Bullish OB)");
    expect(drawerHtml).toContain("Consolidation Range");
    expect(drawerHtml).toContain("Invalidation Level");
  });
});
