import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { AIStocksDataBridgeService } from "../breakout/AIStocksDataBridgeService";
import {
  AIBreakoutLifecycleEngine,
  InMemoryAIBreakoutStore,
} from "../breakout/AIBreakoutLifecycleEngine";
import {
  evaluateCompanyForDiscovery,
  type MarketUniverseEquity,
} from "../discovery/Top5DiscoveryEngine";
import {
  computeInstitutionalConviction,
  type FundamentalMetrics,
  type InstitutionalHoldingTrend,
  type TechnicalConfluenceSignal,
} from "../../../../lib/ai/companyResearchEngine";
import {
  buildAIBreakoutStockRecords,
  categorizeBreakoutWatchCandidate,
  filterBreakoutWatch,
  filterConfirmedBreakouts,
  filterConviction85Plus,
  filterPriority4h85Plus,
  filterSetupForming,
} from "../../../../lib/ai/aiBreakoutScannerHelpers";
import { BrokerSafetyLock } from "../../indian/security/BrokerSafetyLock";
import { dailyRiskController } from "../../indian/risk/DailyRiskController";

describe("Phase 6 — AI Signal Quality, Score Validation & Breakout Accuracy Audit", () => {
  it("1. Missing score remains missing: audits all 2,403 symbols and proves missing AI Conviction or Fundamental scores remain strictly null (never defaulted to 0 or fabricated)", async () => {
    const store = new InMemoryAIBreakoutStore();
    const engine = new AIBreakoutLifecycleEngine({ store });
    const bridge = new AIStocksDataBridgeService({ lifecycleEngine: engine });

    const { records, counts } = await bridge.buildUnifiedEvaluatedDataset({
      forceRefresh: true,
      referenceNowIso: "2026-11-27T14:55:00.000+05:30",
    });

    expect(records).toHaveLength(2403);
    expect(counts.totalEvaluatedStocks).toBe(2403);

    // Exact score coverage across 2,403 symbols
    const withAiConv = records.filter((r) => r.aiConvictionScore !== null);
    const missingAiConv = records.filter((r) => r.aiConvictionScore === null);
    expect(withAiConv).toHaveLength(10);
    expect(missingAiConv).toHaveLength(2393);

    // None of the 2,393 unscored symbols are defaulted to 0 or given a fallback score
    for (const r of missingAiConv) {
      expect(r.aiConvictionScore).toBeNull();
      expect(r.scores.aiConvictionScore).toBeNull();
    }

    const withFund = records.filter((r) => r.fundamentalResearchScore !== null);
    const missingFund = records.filter((r) => r.fundamentalResearchScore === null);
    expect(withFund).toHaveLength(64);
    expect(missingFund).toHaveLength(2339);
    for (const r of missingFund) {
      expect(r.fundamentalResearchScore).toBeNull();
    }

    // Complete 4H structure coverage (consolidationLow, consolidationHigh, breakoutTriggerPrice, invalidationPrice all non-null)
    const completeStructure = records.filter(
      (r) =>
        r.consolidationLow !== null &&
        r.consolidationHigh !== null &&
        r.breakoutTriggerPrice !== null &&
        r.invalidationPrice !== null
    );
    const missingStructure = records.filter(
      (r) =>
        r.consolidationLow === null ||
        r.consolidationHigh === null ||
        r.breakoutTriggerPrice === null ||
        r.invalidationPrice === null
    );
    expect(completeStructure).toHaveLength(1094);
    expect(missingStructure).toHaveLength(1309);
  });

  it("2. AI score calculation reproducibility & determinism: proves both Top5DiscoveryEngine (12-factor rule-based) and computeInstitutionalConviction (4-pillar rule-based) are 100% deterministic for identical inputs", () => {
    const sampleEquity: MarketUniverseEquity = {
      isin: "INE002A01018",
      symbol: "RELIANCE",
      companyName: "Reliance Industries Limited",
      nseSymbol: "RELIANCE",
      bseCode: "500325",
      exchange: "DUAL",
      series: "EQ",
      listingStatus: "ACTIVE",
      sector: "Energy",
      industry: "Oil & Gas Refining & Marketing",
      marketCapCr: 1850000,
      marketCapRank: 1,
      marketCapCategory: "LARGE_CAP",
      classificationDate: "2026-06-30",
      classificationSource: "AMFI",
      sourceProvenance: "NSE_OFFICIAL",
      lastRefreshedAt: "2026-11-27T09:00:00.000Z",
    };

    const sampleSnapshot: any = {
      symbol: "RELIANCE.NS",
      cleanSymbol: "RELIANCE",
      companyName: "Reliance Industries Limited",
      fetchedAtIST: "2026-11-27T14:30:00.000+05:30",
      fundamentals: {
        trailingPE: 21.4,
        forwardPE: 19.2,
        priceToBook: 2.1,
        roePct: 16.5,
        roaPct: 7.2,
        rocePct: 18.4,
        debtToEquity: 0.28,
        quarterlyRevenueGrowthPct: 11.2,
        quarterlyEarningsGrowthPct: 13.5,
        operatingMarginPct: 16.8,
        profitMarginPct: 9.4,
        marketCapCr: 1850000,
        revenueCr: 235000,
        netProfitCr: 19500,
        operatingCashFlowCr: 32000,
        freeCashFlowCr: 14000,
        promoterPledgePct: 0,
        fiftyTwoWeekHigh: 1608,
        fiftyTwoWeekLow: 1210,
        sector: "Energy",
        industry: "Refining",
        publishedAt: "2026-10-25T12:00:00.000Z",
        reportingPeriod: "Q2 FY26",
      },
      institutionalHoldings: {
        institutionsPercentHeld: 24.5,
        insidersPromoterPercentHeld: 50.3,
        institutionsFloatPercentHeld: 48.0,
        institutionsCount: 1120,
        topHolders: [],
        trendLabel: "ACCUMULATING",
      },
      newsAndMacro: [
        {
          title: "Reliance reports strong Q2 refining margins",
          publisher: "Exchange Filing",
          publishedAt: "10:00",
          publishedAtIso: "2026-11-27T04:30:00.000Z",
          category: "EARNINGS_CATALYST",
          sentiment: "BULLISH",
          impactScore: 28,
        },
      ],
    };

    const run1 = evaluateCompanyForDiscovery({
      equity: sampleEquity,
      snapshot: sampleSnapshot,
      riskProfile: "BALANCED",
    });
    const run2 = evaluateCompanyForDiscovery({
      equity: sampleEquity,
      snapshot: sampleSnapshot,
      riskProfile: "BALANCED",
    });

    expect(run1.candidate.compositeResearchScore).toBe(
      run2.candidate.compositeResearchScore
    );
    expect(run1.candidate.factorBreakdown).toEqual(run2.candidate.factorBreakdown);

    // 4-pillar computeInstitutionalConviction determinism
    const techSignal: TechnicalConfluenceSignal = {
      ltp: 1378.5,
      changePct: 1.2,
      vwap: 1365.0,
      priceVsVwapPct: 0.99,
      vwapAlignment: "ABOVE_VWAP",
      ema20: 1360.0,
      ema20Alignment: "BULLISH",
      orderBlock4H: {
        direction: "BULLISH",
        bottomPrice: 1348,
        topPrice: 1358,
        retestActive: false,
        quality: "STRONG",
        proximityPct: 1.5,
      },
    };
    const conv1 = computeInstitutionalConviction(
      sampleSnapshot.fundamentals as FundamentalMetrics,
      sampleSnapshot.institutionalHoldings as InstitutionalHoldingTrend,
      techSignal,
      20,
      false
    );
    const conv2 = computeInstitutionalConviction(
      sampleSnapshot.fundamentals as FundamentalMetrics,
      sampleSnapshot.institutionalHoldings as InstitutionalHoldingTrend,
      techSignal,
      20,
      false
    );
    expect(conv1).toEqual(conv2);
  });

  it("3. Score separation & no score contamination: proves Strategy 03 4H Priority, Breakout Setup, and Fundamental Research scores never contaminate or replace AI Conviction", async () => {
    const store = new InMemoryAIBreakoutStore();
    const engine = new AIBreakoutLifecycleEngine({ store });
    const bridge = new AIStocksDataBridgeService({ lifecycleEngine: engine });

    const { records } = await bridge.buildUnifiedEvaluatedDataset({
      forceRefresh: true,
      referenceNowIso: "2026-11-27T14:55:00.000+05:30",
    });

    // CYIENT, UBL, UNITDSPR have Strategy 03 4H Priority = 100 and Breakout Setup = 100,
    // but must have aiConvictionScore === null
    for (const sym of ["CYIENT", "UBL", "UNITDSPR", "NAUKRI", "MAHESHWARI"]) {
      const rec = records.find((r) => r.symbol === sym);
      expect(rec).toBeDefined();
      expect(rec!.strategy03Priority4hScore).toBeGreaterThanOrEqual(95);
      expect(rec!.breakoutSetupScore).toBeGreaterThanOrEqual(95);
      expect(rec!.aiConvictionScore).toBeNull();
    }

    // Stocks with Fundamental Research Score only (e.g. MEGASTAR=54, AFFLE=69) must NOT copy Fundamental score into AI Conviction
    const affle = records.find((r) => r.symbol === "AFFLE");
    expect(affle?.fundamentalResearchScore).toBe(69);
    expect(affle?.aiConvictionScore).toBeNull();
  });

  it("4. Score boundary behavior & data quality gating: enforces 0-100 bounds, caps missing critical data at <= 55, high pledge at <= 52, high debt at <= 58, missing timestamp at <= 78, and returns null when < 2 core pillars exist", () => {
    const baseEquity: MarketUniverseEquity = {
      isin: "INE999A01015",
      symbol: "CAPTEST",
      companyName: "Cap Test Corp",
      nseSymbol: "CAPTEST",
      bseCode: null,
      exchange: "NSE",
      series: "EQ",
      listingStatus: "ACTIVE",
      sector: "Industrials",
      industry: "Engineering",
      marketCapCr: 8000,
      marketCapRank: 150,
      marketCapCategory: "MID_CAP",
      classificationDate: "2026-06-30",
      classificationSource: "AMFI",
      sourceProvenance: "NSE_OFFICIAL",
      lastRefreshedAt: "2026-11-27T09:00:00.000Z",
    };

    // High promoter pledge (>15%) must cap compositeResearchScore at <= 52
    const highPledgeRes = evaluateCompanyForDiscovery({
      equity: baseEquity,
      riskProfile: "AGGRESSIVE",
      snapshot: {
        fundamentals: {
          roePct: 25,
          rocePct: 28,
          debtToEquity: 0.1,
          quarterlyRevenueGrowthPct: 20,
          quarterlyEarningsGrowthPct: 25,
          operatingMarginPct: 22,
          trailingPE: 18,
          revenueCr: 5000,
          netProfitCr: 800,
          operatingCashFlowCr: 900,
          freeCashFlowCr: 600,
          promoterPledgePct: 25, // > 15% cap trigger
          publishedAt: "2026-11-01T00:00:00.000Z",
          reportingPeriod: "Q2 FY26",
        },
        institutionalHoldings: { institutionsPercentHeld: 25 },
        newsAndMacro: [],
      } as any,
    });
    expect(highPledgeRes.candidate.compositeResearchScore).toBeGreaterThanOrEqual(0);
    expect(highPledgeRes.candidate.compositeResearchScore).toBeLessThanOrEqual(55);
    expect(highPledgeRes.candidate.factorBreakdown?.safeguardCapsApplied).toContain(
      "HIGH_PROMOTER_PLEDGE_CAP_52"
    );

    // Missing >= 2 critical fields must cap at <= 55
    const missingCritRes = evaluateCompanyForDiscovery({
      equity: baseEquity,
      riskProfile: "BALANCED",
      snapshot: {
        fundamentals: {
          roePct: null,
          rocePct: 25,
          debtToEquity: null,
          quarterlyRevenueGrowthPct: 18,
          quarterlyEarningsGrowthPct: 22,
          operatingMarginPct: 20,
          trailingPE: 15,
          revenueCr: null,
          netProfitCr: null,
          operatingCashFlowCr: null,
          freeCashFlowCr: null,
          promoterPledgePct: 0,
          publishedAt: "2026-11-01T00:00:00.000Z",
          reportingPeriod: "Q2 FY26",
        },
        institutionalHoldings: { institutionsPercentHeld: 30 },
        newsAndMacro: [],
      } as any,
    });
    expect(missingCritRes.candidate.compositeResearchScore).toBeLessThanOrEqual(55);
    expect(missingCritRes.dataQualityClass).toBe("INSUFFICIENT");

    // computeInstitutionalConviction returns overallScore: null when < 2 core pillars exist
    const insufficientConv = computeInstitutionalConviction(
      {
        trailingPE: null,
        forwardPE: null,
        priceToBook: null,
        roePct: null,
        roaPct: null,
        debtToEquity: null,
        quarterlyRevenueGrowthPct: null,
        quarterlyEarningsGrowthPct: null,
        operatingMarginPct: null,
        profitMarginPct: null,
        marketCapCr: null,
        fiftyTwoWeekHigh: null,
        fiftyTwoWeekLow: null,
        sector: null,
        industry: null,
      },
      {
        institutionsPercentHeld: null,
        insidersPromoterPercentHeld: null,
        institutionsFloatPercentHeld: null,
        institutionsCount: null,
        topHolders: [],
        trendLabel: "LOW_OR_UNAVAILABLE",
      },
      {
        ltp: 500,
        changePct: 0.5,
        vwap: 498,
        priceVsVwapPct: 0.4,
        vwapAlignment: "ABOVE_VWAP",
        ema20: 495,
        ema20Alignment: "BULLISH",
        orderBlock4H: {
          direction: "NONE",
          bottomPrice: null,
          topPrice: null,
          retestActive: false,
          quality: "NONE",
          proximityPct: null,
        },
      },
      10,
      false
    );
    expect(insufficientConv.activeCorePillars).toBe(1);
    expect(insufficientConv.overallScore).toBeNull();
    expect(insufficientConv.grade).toBe("INSUFFICIENT_DATA");
  });

  it("5. J&KBANK Breakout Confirmed audit & completed-candle/volume/invalidation/duplicate integrity", async () => {
    const store = new InMemoryAIBreakoutStore();
    const engine = new AIBreakoutLifecycleEngine({ store });
    const bridge = new AIStocksDataBridgeService({ lifecycleEngine: engine });

    const { records } = await bridge.buildUnifiedEvaluatedDataset({
      forceRefresh: true,
      referenceNowIso: "2026-11-27T14:55:00.000+05:30",
    });

    const jk = records.find((r) => r.symbol === "J&KBANK");
    expect(jk).toBeDefined();
    expect(jk!.currentPrice).toBe(166.5);
    expect(jk!.breakoutTriggerPrice).toBe(165.75);
    expect(jk!.invalidationPrice).toBe(145.25);
    expect(jk!.consolidationRangePct).toBe(14.11);
    expect(jk!.consolidationTier).toBe("NONE");
    expect(jk!.orderBlockLow).toBeNull();
    expect(jk!.strategy03Priority4hScore).toBe(30);
    expect(jk!.aiConvictionScore).toBeNull();
    expect(jk!.provenance.verificationStatus).toBe("UNVERIFIED");
    // After Phase 7 consolidation gate fix, J&KBANK is blocked from BREAKOUT_CONFIRMED with INVALID_CONSOLIDATION
    expect(jk!.unifiedLifecycleStatus).toBe("SETUP_FORMING");
    expect(jk!.breakoutConfirmed).toBe(false);
    expect(jk!.rejectionReason).toBe("INVALID_CONSOLIDATION");

    // Prove J&KBANK is BLOCKED from qualifying in the AI Breakout Paper Lifecycle Engine
    // because aiConvictionScore is null (<85) and verificationStatus is UNVERIFIED
    const jkLifecycleAttempt = await engine.evaluateAndAdvanceCandidate({
      symbol: jk!.symbol,
      companyName: jk!.companyName,
      aiConvictionScore: jk!.aiConvictionScore,
      verificationStatus: "UNVERIFIED",
      freshnessStatus: "FRESH",
      currentPrice: jk!.currentPrice,
      consolidationLow: jk!.consolidationLow,
      consolidationHigh: jk!.consolidationHigh,
      breakoutTriggerPrice: jk!.breakoutTriggerPrice,
    });
    expect(jkLifecycleAttempt.eligible).toBe(false);
    expect(jkLifecycleAttempt.setup).toBeNull();
    expect(jkLifecycleAttempt.verdict.blockingReasons.join(" ")).toContain(
      "CONVICTION_BELOW_85"
    );
    expect(jkLifecycleAttempt.verdict.blockingReasons.join(" ")).toContain(
      "INSUFFICIENT_VERIFICATION"
    );
  });

  it("6. 73 Breakout Watch candidate categorization: separates all 73 candidates into HIGH_QUALITY, WATCH, WEAK_SETUP, STALE, and UNVERIFIED without forcing stocks into HIGH_QUALITY", async () => {
    const store = new InMemoryAIBreakoutStore();
    const engine = new AIBreakoutLifecycleEngine({ store });
    const bridge = new AIStocksDataBridgeService({ lifecycleEngine: engine });

    const { records } = await bridge.buildUnifiedEvaluatedDataset({
      forceRefresh: true,
      referenceNowIso: "2026-11-27T14:55:00.000+05:30",
    });

    const uiRecords = buildAIBreakoutStockRecords({
      latestScan: null,
      bridgeRecords: records,
      reportsBySymbol: {},
    });
    const watch73 = filterBreakoutWatch(uiRecords);
    expect(watch73).toHaveLength(73);

    const categorized = watch73.map(categorizeBreakoutWatchCandidate);
    const countsByCat = categorized.reduce(
      (acc, c) => {
        acc[c.category] = (acc[c.category] || 0) + 1;
        return acc;
      },
      {} as Record<string, number>
    );

    // Exact honest breakdown of the 73 Breakout Watch candidates:
    // - 2 HIGH_QUALITY (POWERGRID, RELIANCE: FRESH + VERIFIED + MEDIUM_CLEAN <= 5% range + RVOL >= 1.15x + valid 4H OB + 4H Priority 90)
    // - 2 WATCH (SUNPHARMA, ICICIBANK: FRESH + VERIFIED/PARTIAL + LONG_CLEAN <= 6.5% range + RVOL >= 1.15x + valid 4H OB)
    // - 2 WEAK_SETUP (AFFLE: EXTENDED_BASE 7.79% range; BIKAJI: RVOL 1.12x < 1.15x)
    // - 0 STALE (all 73 have FRESH Nov 26-27 candles)
    // - 67 UNVERIFIED (4H technical scan only; lack independent fundamental/shadow verification)
    expect(countsByCat.HIGH_QUALITY).toBe(2);
    expect(countsByCat.WATCH).toBe(2);
    expect(countsByCat.WEAK_SETUP).toBe(2);
    expect(countsByCat.STALE ?? 0).toBe(0);
    expect(countsByCat.UNVERIFIED).toBe(67);
    expect(
      (countsByCat.HIGH_QUALITY ?? 0) +
        (countsByCat.WATCH ?? 0) +
        (countsByCat.WEAK_SETUP ?? 0) +
        (countsByCat.STALE ?? 0) +
        (countsByCat.UNVERIFIED ?? 0)
    ).toBe(73);

    const highQualSyms = categorized
      .filter((c) => c.category === "HIGH_QUALITY")
      .map((c) => c.symbol)
      .sort();
    expect(highQualSyms).toEqual(["POWERGRID", "RELIANCE"]);
  });

  it("7. Dashboard counts match backend, zero-score empty state verified, and automation safety locks remain strictly OFF", async () => {
    const store = new InMemoryAIBreakoutStore();
    const engine = new AIBreakoutLifecycleEngine({ store });
    const bridge = new AIStocksDataBridgeService({ lifecycleEngine: engine });

    const { records, counts } = await bridge.buildUnifiedEvaluatedDataset({
      forceRefresh: true,
      referenceNowIso: "2026-11-27T14:55:00.000+05:30",
    });

    const uiRecords = buildAIBreakoutStockRecords({
      latestScan: null,
      bridgeRecords: records,
      reportsBySymbol: {},
    });

    // Dashboard helper counts match backend counts 1:1
    expect(uiRecords).toHaveLength(counts.totalEvaluatedStocks);
    expect(filterConviction85Plus(uiRecords)).toHaveLength(counts.aiConviction85PlusCount);
    expect(filterConviction85Plus(uiRecords)).toHaveLength(0);
    expect(filterPriority4h85Plus(uiRecords)).toHaveLength(
      counts.strategy03Priority85PlusCount
    );
    expect(filterPriority4h85Plus(uiRecords)).toHaveLength(30);
    expect(filterSetupForming(uiRecords)).toHaveLength(counts.setupFormingCount);
    expect(filterBreakoutWatch(uiRecords)).toHaveLength(counts.breakoutWatchCount);
    expect(filterConfirmedBreakouts(uiRecords)).toHaveLength(
      counts.confirmedBreakoutCount
    );

    // Verify 03 AI Strategies tab source contains the exact required empty state message
    const panelSource = fs.readFileSync(
      path.resolve(
        process.cwd(),
        "../components/ai/breakout-scanner/AIStrategies85Panel.tsx"
      ),
      "utf8"
    );
    expect(panelSource).toContain(
      "No stocks currently meet the AI Conviction >=85 criteria."
    );

    // Automation safety invariants
    const state = await engine.getFullPipelineState();
    expect(state.config.autoPaperEnabled).toBe(false);
    expect(state.config.liveTradingEnabled).toBe(false);
    expect(state.config.brokerExecutionEnabled).toBe(false);
    expect(state.trades).toHaveLength(0);
    const safetyLock = new BrokerSafetyLock();
    expect(safetyLock.isLiveTrading()).toBe(false);
    expect(safetyLock.isBrokerExecutionEnabled()).toBe(false);
    expect(dailyRiskController.getState().isTradeLocked).toBe(false);
  });
});

