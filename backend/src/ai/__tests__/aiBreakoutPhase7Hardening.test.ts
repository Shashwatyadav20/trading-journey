import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  evaluateFourHourPreBreakout,
  type FourHourCandle,
} from "../../indian/swing/research/strategy03/prebreakout/Strategy03FourHourPreBreakoutScanner";
import { AIStocksDataBridgeService } from "../breakout/AIStocksDataBridgeService";
import {
  AIBreakoutLifecycleEngine,
  InMemoryAIBreakoutStore,
} from "../breakout/AIBreakoutLifecycleEngine";
import {
  buildAIBreakoutStockRecords,
  buildUnifiedAIBreakoutPipelineRows,
  categorizeBreakoutWatchCandidate,
  filterBreakoutWatch,
  filterConfirmedBreakouts,
  filterConviction85Plus,
  filterSetupForming,
} from "../../../../lib/ai/aiBreakoutScannerHelpers";
import { BrokerSafetyLock } from "../../indian/security/BrokerSafetyLock";
import { dailyRiskController } from "../../indian/risk/DailyRiskController";

function buildValid4hBaseCandles(options?: {
  consBars?: number;
  consLow?: number;
  consHigh?: number;
  impulseVolume?: number;
  breakoutClose?: number;
  breakoutVolume?: number;
  breakoutComplete?: boolean;
  includeSupportCluster?: boolean;
}): FourHourCandle[] {
  const consBars = options?.consBars ?? 6;
  const consLow = options?.consLow ?? 106.0;
  const consHigh = options?.consHigh ?? 108.0;
  const impVol = options?.impulseVolume ?? 320_000;
  const includeSupport = options?.includeSupportCluster ?? true;

  const bars: FourHourCandle[] = [];
  let t = Date.parse("2026-10-01T03:45:00.000Z");
  const addBar = (
    open: number,
    high: number,
    low: number,
    close: number,
    volume = 100_000,
    isComplete = true
  ) => {
    bars.push({
      timeframe: "4H",
      timestamp: new Date(t).toISOString(),
      open,
      high,
      low,
      close,
      volume,
      isComplete,
      constituentBarCount: 4,
    });
    t += 4 * 3_600_000;
  };

  // 12 baseline bars
  for (let i = 0; i < 12; i++) {
    if (includeSupport) {
      addBar(101.0, 101.8, 100.4, 101.2, 100_000);
    } else {
      // Strictly descending lows (125 -> 103) so only 1 bar is within 1.5% of the minimum low (reactions.length === 1) and no sweep occurs
      const base = 125 - i * 2;
      addBar(base + 0.5, base + 1.0, base, base + 0.2, 100_000);
    }
  }
  if (includeSupport) {
    // 2 support reactions at 100.0 + liquidity sweep at 99.40 reclaiming 100.80
    addBar(101.0, 101.4, 100.0, 100.9, 110_000);
    addBar(100.9, 101.3, 100.05, 101.0, 115_000);
    addBar(100.8, 101.2, 99.4, 100.8, 150_000);
  } else {
    // Single isolated low at 95.0 (no second reaction within 1.5% of 95.0, no sweep)
    addBar(101.0, 101.5, 100.5, 101.0, 100_000);
    addBar(99.0, 99.5, 98.0, 98.5, 100_000);
    addBar(95.5, 96.2, 95.0, 96.0, 100_000);
  }
  // Bearish OB candle before impulse
  addBar(101.1, 101.3, 100.1, 100.2, 120_000);

  // 3 strong bullish impulse bars
  addBar(100.3, 103.0, 100.2, 102.8, impVol);
  addBar(102.8, 105.6, 102.6, 105.4, impVol + 20_000);
  addBar(105.4, 108.0, 105.2, 107.7, impVol + 40_000);

  // Post-impulse consolidation bars
  for (let i = 0; i < consBars; i++) {
    const mid = Number(((consLow + consHigh) / 2).toFixed(2));
    addBar(mid - 0.2, consHigh, consLow, mid + 0.2, 95_000);
  }

  // Optional breakout bar
  if (options?.breakoutClose !== undefined) {
    addBar(
      consHigh - 0.3,
      options.breakoutClose + 0.5,
      consHigh - 0.5,
      options.breakoutClose,
      options.breakoutVolume ?? 250_000,
      options.breakoutComplete ?? true
    );
  }

  return bars;
}

describe("Phase 7 — Breakout Engine Bug Fix & Signal Quality Hardening", () => {
  it("1. Invalid consolidation blocks breakout: rejects breakout confirmation when consolidation range exceeds tier maximum (consTier === NONE)", () => {
    // 6 post-impulse bars with a wide 14.11% consolidation range (consLow=145.25, consHigh=165.75) -> tier = NONE
    const wideRangeCandles = buildValid4hBaseCandles({
      consBars: 6,
      consLow: 145.25,
      consHigh: 165.75,
      breakoutClose: 166.5, // > 165.75 * 1.001
    });

    const res = evaluateFourHourPreBreakout({
      nseSymbol: "WIDECONS",
      companyName: "Wide Consolidation Test Ltd",
      candles: wideRangeCandles,
      dataProvider: "TEST",
      sourceReference: "TEST_PHASE7_1",
    });

    expect(res.consolidation.tier).toBe("NONE");
    expect(res.consolidation.detected).toBe(false);
    expect(res.status).not.toBe("BREAKOUT");
    expect(res.status).toBe("FORMING");
    expect(res.reason).toBe("INVALID_CONSOLIDATION");
    expect(res.rejectionReason).toBe("INVALID_CONSOLIDATION");
  });

  it("2. J&KBANK permanent regression test: verifies audited J&KBANK (close ₹166.50, trigger ₹165.75, range 14.11%, tier NONE, 4H score 30, AI Conviction null, UNVERIFIED) is NOT BREAKOUT_CONFIRMED, NOT PAPER_TRADE_PENDING, NOT actionable, and carries INVALID_CONSOLIDATION", async () => {
    const liveFile = JSON.parse(
      fs.readFileSync(
        path.resolve(process.cwd(), "data/research/ai_universe_live_scan_results.json"),
        "utf8"
      )
    );
    const jkLive = liveFile.items.find((x: any) => x.nseSymbol === "J&KBANK");
    expect(jkLive).toBeDefined();

    // Prepend 4 baseline 4H bars before the 18 drilldown bars so evaluateFourHourPreBreakout has 10 pre-impulse baseline bars (sStart >= 10)
    const firstDrillBar = jkLive.ohlcv4hDrilldownIst[0];
    const firstMs = Date.parse(firstDrillBar.timestamp);
    const baselinePrefix: FourHourCandle[] = [4, 3, 2, 1].map((idx) => ({
      timeframe: "4H",
      timestamp: new Date(firstMs - idx * 4 * 3_600_000).toISOString(),
      open: 152.0,
      high: 153.2,
      low: 151.0,
      close: 152.4,
      volume: 600_000,
      isComplete: true,
      constituentBarCount: 4,
    }));
    const jkFullCandles: FourHourCandle[] = [
      ...baselinePrefix,
      ...jkLive.ohlcv4hDrilldownIst,
    ];

    const jkReEval = evaluateFourHourPreBreakout({
      nseSymbol: "J&KBANK",
      companyName: jkLive.companyName,
      candles: jkFullCandles,
      dataProvider: jkLive.dataProvider,
      sourceReference: jkLive.sourceReference,
      config: {
        minHistory4hBars: 22,
        maxDataAgeHours: 96,
        minImpulseCandles: 3,
        minBodyExpansion: 1.3,
        minBodyToRange: 0.48,
        minDisplacementPct: 2.0,
        minRvol: 1.15,
        shortConsMinBars: 6,
        shortConsMaxBars: 8,
        shortConsMaxRangePct: 4.5,
        mediumConsMinBars: 9,
        mediumConsMaxBars: 16,
        mediumConsMaxRangePct: 6.5,
        longConsMinBars: 17,
        longConsMaxBars: 30,
        longConsMaxRangePct: 8.0,
        extendedBaseMaxRangePct: 9.5,
        readyMaxBreakoutDistPct: 4.0,
        maxBreakoutRiskDistancePct: 10.0,
      },
    });
    expect(jkReEval.currentPrice).toBe(166.5);
    expect(jkReEval.consolidation.high).toBe(165.75);
    expect(jkReEval.consolidation.low).toBe(145.25);
    expect(jkReEval.consolidation.rangePct).toBe(14.11);
    expect(jkReEval.consolidation.tier).toBe("NONE");
    expect(jkReEval.priorityScore).toBe(30);
    expect(jkReEval.status).not.toBe("BREAKOUT");
    expect(jkReEval.status).toBe("FORMING");
    expect(jkReEval.rejectionReason).toBe("INVALID_CONSOLIDATION");

    // Verify in full Data Bridge and Lifecycle Engine
    const store = new InMemoryAIBreakoutStore();
    const engine = new AIBreakoutLifecycleEngine({ store });
    const bridge = new AIStocksDataBridgeService({ lifecycleEngine: engine });

    const { records, counts } = await bridge.buildUnifiedEvaluatedDataset({
      forceRefresh: true,
      referenceNowIso: "2026-11-27T15:30:00.000+05:30",
    });

    expect(counts.confirmedBreakoutCount).toBe(0);
    expect(counts.setupFormingCount).toBe(1877);

    const jkBridge = records.find((r) => r.symbol === "J&KBANK");
    expect(jkBridge).toBeDefined();
    expect(jkBridge!.currentPrice).toBe(166.5);
    expect(jkBridge!.breakoutTriggerPrice).toBe(165.75);
    expect(jkBridge!.consolidationRangePct).toBe(14.11);
    expect(jkBridge!.consolidationTier).toBe("NONE");
    expect(jkBridge!.strategy03Priority4hScore).toBe(30);
    expect(jkBridge!.aiConvictionScore).toBeNull();
    expect(jkBridge!.provenance.verificationStatus).toBe("UNVERIFIED");
    expect(jkBridge!.unifiedLifecycleStatus).not.toBe("BREAKOUT_CONFIRMED");
    expect(jkBridge!.unifiedLifecycleStatus).not.toBe("PAPER_TRADE_PENDING");
    expect(jkBridge!.unifiedLifecycleStatus).toBe("SETUP_FORMING");
    expect(jkBridge!.breakoutConfirmed).toBe(false);
    expect(jkBridge!.rejectionReason).toBe("INVALID_CONSOLIDATION");

    const jkLifecycle = await engine.evaluateAndAdvanceCandidate({
      symbol: "J&KBANK",
      companyName: jkBridge!.companyName,
      aiConvictionScore: jkBridge!.aiConvictionScore,
      verificationStatus: "UNVERIFIED",
      freshnessStatus: "FRESH",
      currentPrice: 166.5,
      consolidationLow: 145.25,
      consolidationHigh: 165.75,
      consolidationRangePct: 14.11,
      consolidationTier: "NONE",
      breakoutTriggerPrice: 165.75,
    });
    expect(jkLifecycle.eligible).toBe(false);
    expect(jkLifecycle.setup).toBeNull();
    expect(jkLifecycle.verdict.rejectionReasonCode).toBe("INVALID_CONSOLIDATION");
    expect(jkLifecycle.verdict.blockingReasons.join(" ")).toContain(
      "INVALID_CONSOLIDATION"
    );
  });

  it("3. Valid consolidation breakout still works: confirms BREAKOUT when consolidation tier, completed candle, close > trigger, volume, structure, and risk distance all pass", async () => {
    const validBreakoutCandles = buildValid4hBaseCandles({
      consBars: 6,
      consLow: 106.0,
      consHigh: 108.0, // range 1.89% <= 4.5% (SHORT_HIGH_QUALITY)
      breakoutClose: 110.0, // > 108.0 * 1.001, risk distance (110-106)/110 = 3.64% <= 10%
      breakoutVolume: 280_000,
      breakoutComplete: true,
    });

    const scanRes = evaluateFourHourPreBreakout({
      nseSymbol: "VALIDBRK",
      companyName: "Valid Breakout Corp",
      candles: validBreakoutCandles,
      dataProvider: "TEST",
      sourceReference: "TEST_PHASE7_3",
      marketRegime: "BULLISH",
    });

    expect(scanRes.consolidation.tier).toBe("SHORT_HIGH_QUALITY");
    expect(scanRes.status).toBe("BREAKOUT");
    expect(scanRes.reason).toBe("CONFIRMED_4H_BREAKOUT_ALREADY_OCCURRED");
    expect(scanRes.rejectionReason).toBeNull();

    // Also verify in AIBreakoutLifecycleEngine
    const store = new InMemoryAIBreakoutStore();
    const engine = new AIBreakoutLifecycleEngine({ store });
    const lcRes = await engine.evaluateAndAdvanceCandidate({
      symbol: "VALIDBRK",
      companyName: "Valid Breakout Corp",
      aiConvictionScore: 91,
      verificationStatus: "VERIFIED",
      freshnessStatus: "FRESH",
      currentPrice: 110.0,
      supportZoneLow: 100.0,
      supportZoneHigh: 101.8,
      consolidationLow: 106.0,
      consolidationHigh: 108.0,
      consolidationRangePct: 1.89,
      consolidationTier: "SHORT_HIGH_QUALITY",
      breakoutTriggerPrice: 108.0,
      marketRegime: "BULLISH",
      latestCandle: {
        timestampIso: "2026-11-27T13:15:00.000+05:30",
        open: 107.6,
        high: 110.5,
        low: 107.4,
        close: 110.0,
        volume: 280_000,
        avgVolume20: 140_000,
        isComplete: true,
      },
    });
    expect(lcRes.eligible).toBe(true);
    expect(lcRes.setup?.stage).toBe("BREAKOUT_CONFIRMED");
    expect(lcRes.setup?.breakoutConfirmed).toBe(true);
    expect(lcRes.setup?.rejectionReason).toBeNull();
  });

  it("4. Incomplete candle is blocked: rejects intra-bar breakout spike with INCOMPLETE_CANDLE", async () => {
    const incompleteCandles = buildValid4hBaseCandles({
      consBars: 6,
      consLow: 106.0,
      consHigh: 108.0,
      breakoutClose: 110.5,
      breakoutComplete: false, // Incomplete 4H bar!
    });

    const scanRes = evaluateFourHourPreBreakout({
      nseSymbol: "INTRASPIKE",
      companyName: "Intra Spike Ltd",
      candles: incompleteCandles,
      dataProvider: "TEST",
      sourceReference: "TEST_PHASE7_4",
    });

    expect(scanRes.status).not.toBe("BREAKOUT");
    expect(scanRes.rejectionReason).toBe("INCOMPLETE_CANDLE");

    const store = new InMemoryAIBreakoutStore();
    const engine = new AIBreakoutLifecycleEngine({ store });
    const lcRes = await engine.evaluateAndAdvanceCandidate({
      symbol: "INTRASPIKE",
      companyName: "Intra Spike Ltd",
      aiConvictionScore: 89,
      verificationStatus: "VERIFIED",
      freshnessStatus: "FRESH",
      currentPrice: 107.5,
      consolidationLow: 106.0,
      consolidationHigh: 108.0,
      consolidationRangePct: 1.89,
      consolidationTier: "SHORT_HIGH_QUALITY",
      breakoutTriggerPrice: 108.0,
      latestCandle: {
        timestampIso: "2026-11-27T13:15:00.000+05:30",
        open: 107.5,
        high: 111.0,
        low: 107.3,
        close: 110.5,
        volume: 300_000,
        avgVolume20: 150_000,
        isComplete: false,
      },
    });
    expect(lcRes.setup?.stage).toBe("BREAKOUT_WATCH");
    expect(lcRes.setup?.breakoutConfirmed).toBe(false);
    expect(lcRes.setup?.rejectionReason).toBe("INCOMPLETE_CANDLE");
  });

  it("5. Missing volume is blocked: zero or missing breakout candle volume never passes confirmation", async () => {
    const zeroVolCandles = buildValid4hBaseCandles({
      consBars: 6,
      consLow: 106.0,
      consHigh: 108.0,
      breakoutClose: 110.0,
      breakoutVolume: 0, // Missing / zero volume on breakout candle
      breakoutComplete: true,
    });

    const scanRes = evaluateFourHourPreBreakout({
      nseSymbol: "ZEROVOL",
      companyName: "Zero Volume Corp",
      candles: zeroVolCandles,
      dataProvider: "TEST",
      sourceReference: "TEST_PHASE7_5",
    });
    expect(scanRes.status).not.toBe("BREAKOUT");
    expect(scanRes.status).toBe("FORMING");
    expect(scanRes.rejectionReason).toBe("INSUFFICIENT_VOLUME");

    const store = new InMemoryAIBreakoutStore();
    const engine = new AIBreakoutLifecycleEngine({ store });
    const lcRes = await engine.evaluateAndAdvanceCandidate({
      symbol: "ZEROVOL",
      companyName: "Zero Volume Corp",
      aiConvictionScore: 90,
      verificationStatus: "VERIFIED",
      freshnessStatus: "FRESH",
      currentPrice: 107.8,
      consolidationLow: 106.0,
      consolidationHigh: 108.0,
      consolidationTier: "SHORT_HIGH_QUALITY",
      breakoutTriggerPrice: 108.0,
      volumeConfirmed: true, // Even if caller passed volumeConfirmed=true, zero candle volume must block!
      latestCandle: {
        timestampIso: "2026-11-27T13:15:00.000+05:30",
        open: 107.8,
        high: 110.5,
        low: 107.6,
        close: 110.0,
        volume: 0,
        avgVolume20: 150_000,
        isComplete: true,
      },
    });
    expect(lcRes.setup?.stage).toBe("BREAKOUT_WATCH");
    expect(lcRes.setup?.breakoutConfirmed).toBe(false);
    expect(lcRes.setup?.rejectionReason).toBe("INSUFFICIENT_VOLUME");
  });

  it("6. Volume failure is correctly categorized: low RVOL (< threshold) blocks breakout with INSUFFICIENT_VOLUME", async () => {
    const lowRvolCandles = buildValid4hBaseCandles({
      consBars: 6,
      consLow: 106.0,
      consHigh: 108.0,
      impulseVolume: 75_000, // RVOL < 1.15x baseline (100,000)
      breakoutClose: 110.0,
      breakoutVolume: 80_000,
      breakoutComplete: true,
    });

    const scanRes = evaluateFourHourPreBreakout({
      nseSymbol: "LOWRVOL",
      companyName: "Low RVOL Ltd",
      candles: lowRvolCandles,
      dataProvider: "TEST",
      sourceReference: "TEST_PHASE7_6",
    });
    expect(scanRes.impulse.volumeConfirmed).toBe(false);
    expect(scanRes.status).not.toBe("BREAKOUT");
    expect(scanRes.rejectionReason).toBe("INSUFFICIENT_VOLUME");

    const store = new InMemoryAIBreakoutStore();
    const engine = new AIBreakoutLifecycleEngine({ store });
    const lcRes = await engine.evaluateAndAdvanceCandidate({
      symbol: "LOWRVOL",
      companyName: "Low RVOL Ltd",
      aiConvictionScore: 88,
      verificationStatus: "VERIFIED",
      freshnessStatus: "FRESH",
      currentPrice: 107.5,
      consolidationLow: 106.0,
      consolidationHigh: 108.0,
      consolidationTier: "SHORT_HIGH_QUALITY",
      breakoutTriggerPrice: 108.0,
      latestCandle: {
        timestampIso: "2026-11-27T13:15:00.000+05:30",
        open: 107.5,
        high: 110.2,
        low: 107.3,
        close: 109.8,
        volume: 110_000,
        avgVolume20: 100_000, // 1.10x < 1.20x required
        isComplete: true,
      },
    });
    expect(lcRes.setup?.stage).toBe("BREAKOUT_WATCH");
    expect(lcRes.setup?.breakoutConfirmed).toBe(false);
    expect(lcRes.setup?.rejectionReason).toBe("INSUFFICIENT_VOLUME");
  });

  it("7. Stale data is blocked: rejects stale 4H candles and stale lifecycle candidates with STALE_DATA", async () => {
    const candles = buildValid4hBaseCandles({
      consBars: 6,
      consLow: 106.0,
      consHigh: 108.0,
      breakoutClose: 110.0,
    });

    const scanRes = evaluateFourHourPreBreakout({
      nseSymbol: "STALEBRK",
      companyName: "Stale Breakout Corp",
      candles,
      now: new Date("2026-11-27T15:00:00.000Z"), // > 96h after Oct 2026 candles
      dataProvider: "TEST",
      sourceReference: "TEST_PHASE7_7",
    });
    expect(scanRes.status).toBe("WAIT");
    expect(scanRes.rejectionReason).toBe("STALE_DATA");

    const store = new InMemoryAIBreakoutStore();
    const engine = new AIBreakoutLifecycleEngine({ store });
    const lcRes = await engine.evaluateAndAdvanceCandidate({
      symbol: "STALEBRK",
      companyName: "Stale Breakout Corp",
      aiConvictionScore: 93,
      verificationStatus: "VERIFIED",
      freshnessStatus: "STALE",
      currentPrice: 110.0,
      consolidationLow: 106.0,
      consolidationHigh: 108.0,
      breakoutTriggerPrice: 108.0,
    });
    expect(lcRes.eligible).toBe(false);
    expect(lcRes.verdict.rejectionReasonCode).toBe("STALE_DATA");
  });

  it("8. Missing structure is blocked: rejects candidates without valid support/consolidation structure with MISSING_STRUCTURE", async () => {
    // 4H candles with medium consolidation (10 bars) but no support cluster -> supportDetected = false
    const noSupportCandles = buildValid4hBaseCandles({
      consBars: 10,
      consLow: 106.0,
      consHigh: 108.0,
      includeSupportCluster: false,
      breakoutClose: 110.0,
    });

    const scanRes = evaluateFourHourPreBreakout({
      nseSymbol: "NOSUPPORT",
      companyName: "No Support Structure Ltd",
      candles: noSupportCandles,
      dataProvider: "TEST",
      sourceReference: "TEST_PHASE7_8",
    });
    expect(scanRes.supportZone.detected).toBe(false);
    expect(scanRes.status).not.toBe("BREAKOUT");
    expect(scanRes.rejectionReason).toBe("MISSING_STRUCTURE");

    const store = new InMemoryAIBreakoutStore();
    const engine = new AIBreakoutLifecycleEngine({ store });
    const lcRes = await engine.evaluateAndAdvanceCandidate({
      symbol: "NOSTRUCT",
      companyName: "No Structure Corp",
      aiConvictionScore: 90,
      verificationStatus: "VERIFIED",
      freshnessStatus: "FRESH",
      currentPrice: 500,
      // No supportZoneLow, no consolidationLow/High, no breakoutTriggerPrice
    });
    expect(lcRes.eligible).toBe(false);
    expect(lcRes.verdict.rejectionReasonCode).toBe("MISSING_STRUCTURE");
  });

  it("9. Unverified candidate cannot be HIGH_QUALITY: categorizeBreakoutWatchCandidate strictly classifies UNVERIFIED as UNVERIFIED even with 4H score 100 and tight base", () => {
    const unverifiedPerfectTech: any = {
      symbol: "UNVER100",
      companyName: "Unverified Tech 100 Ltd",
      freshnessStatus: "FRESH",
      verificationStatus: "UNVERIFIED",
      consolidationTier: "SHORT_HIGH_QUALITY",
      consolidationRangePct: 2.1,
      rvol: 2.5,
      volumeConfirmed: true,
      orderBlockLow: 98,
      orderBlockHigh: 100,
      strategy03Priority4hScore: 100,
      fundamentalResearchScore: null,
      aiConvictionScore: null,
    };

    const cat = categorizeBreakoutWatchCandidate(unverifiedPerfectTech);
    expect(cat.category).toBe("UNVERIFIED");
    expect(cat.category).not.toBe("HIGH_QUALITY");
  });

  it("10. Invalid risk distance is blocked: rejects breakouts where stop distance from entry is excessive (> maxBreakoutRiskDistancePct) with EXCESSIVE_RISK_DISTANCE", async () => {
    // LONG_CLEAN consolidation (18 bars, 7.8% range) + breakout bar jumps +5% above consHigh -> risk distance > 10%
    const highRiskCandles = buildValid4hBaseCandles({
      consBars: 18,
      consLow: 100.0,
      consHigh: 107.8, // 7.8% range <= 8.0% LONG_CLEAN
      breakoutClose: 114.5, // risk distance = (114.5 - 100.0) / 114.5 = 12.66% > 10%
    });

    const scanRes = evaluateFourHourPreBreakout({
      nseSymbol: "HIGHRISK",
      companyName: "High Risk Distance Ltd",
      candles: highRiskCandles,
      dataProvider: "TEST",
      sourceReference: "TEST_PHASE7_10",
    });
    expect(scanRes.consolidation.tier).toBe("LONG_CLEAN");
    expect(scanRes.status).not.toBe("BREAKOUT");
    expect(scanRes.status).toBe("FORMING");
    expect(scanRes.rejectionReason).toBe("EXCESSIVE_RISK_DISTANCE");

    const store = new InMemoryAIBreakoutStore();
    const engine = new AIBreakoutLifecycleEngine({ store });
    const lcRes = await engine.evaluateAndAdvanceCandidate({
      symbol: "HIGHRISK",
      companyName: "High Risk Distance Ltd",
      aiConvictionScore: 91,
      verificationStatus: "VERIFIED",
      freshnessStatus: "FRESH",
      currentPrice: 114.5,
      supportZoneLow: 95.0,
      consolidationLow: 100.0,
      consolidationHigh: 107.8,
      breakoutTriggerPrice: 107.8,
      maxAllowedRiskDistancePct: 8.0,
    });
    expect(lcRes.eligible).toBe(false);
    expect(lcRes.verdict.rejectionReasonCode).toBe("EXCESSIVE_RISK_DISTANCE");
  });

  it("11. Market regime blocking works: blocks bullish breakouts during BEARISH / STRONGLY_BEARISH regimes with MARKET_REGIME_BLOCK and marks missing regime as WAIT/UNVERIFIED_DATA when required", async () => {
    const validCandles = buildValid4hBaseCandles({
      consBars: 6,
      consLow: 106.0,
      consHigh: 108.0,
      breakoutClose: 110.0,
    });

    const bearishScan = evaluateFourHourPreBreakout({
      nseSymbol: "BEARBLOCK",
      companyName: "Bearish Regime Blocked Ltd",
      candles: validCandles,
      dataProvider: "TEST",
      sourceReference: "TEST_PHASE7_11A",
      marketRegime: "BEARISH",
    });
    expect(bearishScan.status).not.toBe("BREAKOUT");
    expect(bearishScan.status).toBe("FORMING");
    expect(bearishScan.rejectionReason).toBe("MARKET_REGIME_BLOCK");

    const missingRegimeScan = evaluateFourHourPreBreakout({
      nseSymbol: "MISSINGREGIME",
      companyName: "Missing Regime Ltd",
      candles: validCandles,
      dataProvider: "TEST",
      sourceReference: "TEST_PHASE7_11B",
      marketRegime: "UNKNOWN",
      requireMarketRegime: true,
    });
    expect(missingRegimeScan.status).toBe("WAIT");
    expect(missingRegimeScan.rejectionReason).toBe("UNVERIFIED_DATA");

    const store = new InMemoryAIBreakoutStore();
    const engine = new AIBreakoutLifecycleEngine({ store });
    const lcBearish = await engine.evaluateAndAdvanceCandidate({
      symbol: "BEARBLOCK",
      companyName: "Bearish Regime Blocked Ltd",
      aiConvictionScore: 92,
      verificationStatus: "VERIFIED",
      freshnessStatus: "FRESH",
      currentPrice: 110.0,
      consolidationLow: 106.0,
      consolidationHigh: 108.0,
      breakoutTriggerPrice: 108.0,
      marketRegime: "STRONGLY_BEARISH",
    });
    expect(lcBearish.eligible).toBe(false);
    expect(lcBearish.verdict.rejectionReasonCode).toBe("MARKET_REGIME_BLOCK");
  });

  it("12. Duplicate signals remain prevented: same symbol never creates duplicate setups or duplicate open paper trades", async () => {
    const store = new InMemoryAIBreakoutStore();
    const engine = new AIBreakoutLifecycleEngine({ store });

    await engine.evaluateAndAdvanceCandidate({
      symbol: "NODUP7",
      companyName: "No Duplicate Phase 7 Ltd",
      aiConvictionScore: 91,
      verificationStatus: "VERIFIED",
      freshnessStatus: "FRESH",
      currentPrice: 505,
      consolidationLow: 490,
      consolidationHigh: 500,
      supportZoneLow: 488,
      breakoutTriggerPrice: 500,
      latestCandle: {
        timestampIso: "2026-11-27T13:15:00.000+05:30",
        open: 498,
        high: 507,
        low: 497,
        close: 505,
        volume: 500_000,
        avgVolume20: 200_000,
        isComplete: true,
      },
    });

    const repeatEval = await engine.evaluateAndAdvanceCandidate({
      symbol: "NODUP7",
      companyName: "No Duplicate Phase 7 Ltd",
      aiConvictionScore: 91,
      verificationStatus: "VERIFIED",
      freshnessStatus: "FRESH",
      currentPrice: 506,
      consolidationLow: 490,
      consolidationHigh: 500,
      supportZoneLow: 488,
      breakoutTriggerPrice: 500,
      latestCandle: {
        timestampIso: "2026-11-27T13:15:00.000+05:30",
        open: 498,
        high: 507,
        low: 497,
        close: 506,
        volume: 500_000,
        avgVolume20: 200_000,
        isComplete: true,
      },
    });

    const state = await engine.getFullPipelineState();
    expect(state.setups.filter((s) => s.symbol === "NODUP7")).toHaveLength(1);
    expect(repeatEval.setup?.stage).toBe("BREAKOUT_CONFIRMED");
  });

  it("13. Lifecycle cannot bypass confirmation gates: cannot activate paper trade when consolidation is invalid or breakout is unconfirmed", async () => {
    const store = new InMemoryAIBreakoutStore();
    const engine = new AIBreakoutLifecycleEngine({ store });

    // Setup in BREAKOUT_WATCH with wide 14% consolidation range attempts to confirm breakout on candle > trigger
    const watchAttempt = await engine.evaluateAndAdvanceCandidate({
      symbol: "BYPASSATTEMPT",
      companyName: "Bypass Attempt Corp",
      aiConvictionScore: 90,
      verificationStatus: "VERIFIED",
      freshnessStatus: "FRESH",
      currentPrice: 165.0,
      supportZoneLow: 158.0,
      consolidationLow: 145.25,
      consolidationHigh: 165.75, // 14.11% range > 9.5% max
      breakoutTriggerPrice: 165.75,
      latestCandle: {
        timestampIso: "2026-11-27T13:15:00.000+05:30",
        open: 164.8,
        high: 167.0,
        low: 164.5,
        close: 166.5,
        volume: 400_000,
        avgVolume20: 150_000,
        isComplete: true,
      },
    });

    // Blocked from reaching BREAKOUT_CONFIRMED because consolidation range 14.11% > 9.5%
    expect(watchAttempt.setup?.stage).toBe("BREAKOUT_WATCH");
    expect(watchAttempt.setup?.breakoutConfirmed).toBe(false);
    expect(watchAttempt.setup?.rejectionReason).toBe("INVALID_CONSOLIDATION");

    // Attempting to activate paper trade from BREAKOUT_WATCH is strictly rejected
    await expect(
      engine.activatePaperTradeForSetup({
        setupId: watchAttempt.setup!.setupId,
        manualStopLoss: 158.0,
        actor: "TEST",
        allowWhenAutoDisabled: true,
      })
    ).rejects.toThrow(/Cannot activate paper trade from stage BREAKOUT_WATCH/i);
  });

  it("14. Rejection reason & setup quality are persisted and displayed across Data Bridge, Pipeline rows, and UI components, while automation remains OFF", async () => {
    const store = new InMemoryAIBreakoutStore();
    const engine = new AIBreakoutLifecycleEngine({ store });
    const bridge = new AIStocksDataBridgeService({ lifecycleEngine: engine });

    const { records, counts } = await bridge.buildUnifiedEvaluatedDataset({
      forceRefresh: true,
      referenceNowIso: "2026-11-27T15:30:00.000+05:30",
    });

    expect(records).toHaveLength(2403);
    expect(counts.confirmedBreakoutCount).toBe(0);
    expect(counts.setupFormingCount).toBe(1877);
    expect(counts.breakoutWatchCount).toBe(73);

    // Every non-confirmed record has an explicit standardized rejectionReason and setupQuality
    const validCodes = new Set([
      "INVALID_CONSOLIDATION",
      "INCOMPLETE_CANDLE",
      "INSUFFICIENT_VOLUME",
      "STALE_DATA",
      "MISSING_STRUCTURE",
      "UNVERIFIED_DATA",
      "MARKET_REGIME_BLOCK",
      "EXCESSIVE_RISK_DISTANCE",
      "BREAKOUT_NOT_CONFIRMED",
    ]);
    for (const r of records) {
      expect(r.setupQuality).toBeDefined();
      expect(r.rejectionReason).not.toBeNull();
      expect(validCodes.has(r.rejectionReason!)).toBe(true);
    }

    const uiRecords = buildAIBreakoutStockRecords({
      latestScan: null,
      bridgeRecords: records,
      reportsBySymbol: {},
    });
    const jkUi = uiRecords.find((r) => r.symbol === "J&KBANK");
    expect(jkUi?.rejectionReason).toBe("INVALID_CONSOLIDATION");
    expect(jkUi?.setupQuality).toBe("UNVERIFIED");

    const powergridUi = uiRecords.find((r) => r.symbol === "POWERGRID");
    expect(powergridUi?.setupQuality).toBe("HIGH_QUALITY");
    expect(powergridUi?.rejectionReason).toBe("BREAKOUT_NOT_CONFIRMED");

    const pipelineRows = buildUnifiedAIBreakoutPipelineRows({
      stockRecords: uiRecords,
      persistedSetups: [],
      persistedTrades: [],
    });
    const jkPipe = pipelineRows.find((r) => r.symbol === "J&KBANK");
    expect(jkPipe?.rejectionReason).toBe("INVALID_CONSOLIDATION");
    expect(jkPipe?.setupQuality).toBe("UNVERIFIED");

    // Verify false-breakout research artifact exists and contains all 8 research-only filters
    const researchPath = path.resolve(
      process.cwd(),
      "data/research/phase7_false_breakout_research.json"
    );
    expect(fs.existsSync(researchPath)).toBe(true);
    const research = JSON.parse(fs.readFileSync(researchPath, "utf8"));
    expect(research.baselineSignals).toBe(83);
    expect(research.baselineBreakouts).toBe(46);
    expect(research.filters).toHaveLength(9); // Baseline + 8 independent filters

    // Verify UI components render setupQuality and rejectionReason
    const viewSrc = fs.readFileSync(
      path.resolve(
        process.cwd(),
        "../components/ai/breakout-scanner/AIBreakoutScannerView.tsx"
      ),
      "utf8"
    );
    const drawerSrc = fs.readFileSync(
      path.resolve(
        process.cwd(),
        "../components/ai/breakout-scanner/AIBreakoutStockDetailDrawer.tsx"
      ),
      "utf8"
    );
    expect(viewSrc).toContain("SetupQualityAndRejectionBadges");
    expect(drawerSrc).toContain("stock.rejectionReason");

    // Verify safety locks remain strictly OFF
    const state = await engine.getFullPipelineState();
    expect(state.config.autoPaperEnabled).toBe(false);
    expect(state.config.liveTradingEnabled).toBe(false);
    expect(state.config.brokerExecutionEnabled).toBe(false);
    const safetyLock = new BrokerSafetyLock();
    expect(safetyLock.isLiveTrading()).toBe(false);
    expect(safetyLock.isBrokerExecutionEnabled()).toBe(false);
    expect(dailyRiskController.getState().isTradeLocked).toBe(false);
  });
});

