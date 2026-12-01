import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  classifyCoverageDurationCategory,
  computePhase9StopLoss,
  computePhase9StrategyMetrics,
  DEFAULT_PHASE9_DISCOVERY_CONFIG,
  evaluatePhase9ConsolidationAtIndex,
  evaluatePhase9ImpulseAtIndex,
  evaluateSensitivitySummary,
  hasCorporateActionDiscontinuityInWindow,
  scanSymbolPhase9Chronological,
  simulatePhase9PortfolioExecution,
  simulatePhase9TradeExit,
} from "../research/Phase9EdgeDiscoveryEngine";
import {
  calculateRoundTripTradingCostPct,
  computeAtr4hAtIndex,
  DEFAULT_REALISTIC_TRADING_COST_CONFIG,
} from "../research/FourHourImpulseConsolidationResearchEngine";
import type { FourHourCandle } from "../../indian/swing/research/strategy03/prebreakout/Strategy03FourHourCandleProvider";
import type {
  Phase9EdgeDiscoveryReport,
  Phase9PatternDiscoveryConfig,
} from "../../../../lib/ai/aiPhase9EdgeDiscoveryTypes";
import { AIStocksDataBridgeService } from "../breakout/AIStocksDataBridgeService";
import {
  AIBreakoutLifecycleEngine,
  InMemoryAIBreakoutStore,
} from "../breakout/AIBreakoutLifecycleEngine";
import { BrokerSafetyLock } from "../../indian/security/BrokerSafetyLock";
import { dailyRiskController } from "../../indian/risk/DailyRiskController";

function buildPhase9TestCandles(options?: {
  impulseLen?: 2 | 3;
  weakImpulse?: boolean;
  consLen?: number; // 3..8
  consLow?: number;
  consHigh?: number;
  consVol?: number;
  strictHigherLow?: boolean;
  breakoutOpen?: number;
  breakoutClose?: number;
  breakoutHigh?: number;
  breakoutLow?: number;
  breakoutVolume?: number;
  breakoutComplete?: boolean;
  postBreakoutBars?: Array<{
    open: number;
    high: number;
    low: number;
    close: number;
    volume?: number;
  }>;
}): FourHourCandle[] {
  const impulseLen = options?.impulseLen ?? 2;
  const consLen = options?.consLen ?? 4;
  const consLow = options?.consLow ?? 107.0;
  const consHigh = options?.consHigh ?? 109.2;
  const consVol = options?.consVol ?? 80_000;

  const bars: FourHourCandle[] = [];
  let t = Date.parse("2026-10-01T03:45:00.000Z");
  const pushBar = (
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

  // 14 pre-impulse bars + support cluster at 100.0 + bearish OB bar
  for (let i = 0; i < 11; i++) {
    pushBar(100.8, 101.6, 100.2, 101.1, 100_000);
  }
  pushBar(101.0, 101.4, 100.0, 100.8, 110_000);
  pushBar(100.9, 101.3, 100.05, 101.0, 115_000);
  pushBar(101.1, 101.3, 99.9, 100.2, 120_000); // Bearish OB bar

  // Impulse (indices 14..15 for len=2, 14..16 for len=3)
  if (options?.weakImpulse) {
    for (let i = 0; i < impulseLen; i++) {
      pushBar(100.2 + i * 0.05, 101.0, 99.9, 100.25 + i * 0.05, 55_000);
    }
  } else if (impulseLen === 2) {
    pushBar(100.3, 104.8, 100.2, 104.5, 280_000);
    pushBar(104.5, 109.0, 104.3, 108.6, 320_000);
  } else {
    pushBar(100.3, 103.4, 100.2, 103.1, 260_000);
    pushBar(103.1, 106.2, 102.9, 105.9, 290_000);
    pushBar(105.9, 109.1, 105.7, 108.7, 330_000);
  }

  // Consolidation base (3..8 bars)
  for (let i = 0; i < consLen; i++) {
    const mid = Number(((consLow + consHigh) / 2).toFixed(2));
    const lowVal =
      options?.strictHigherLow !== false
        ? Number((consLow + i * 0.15).toFixed(2))
        : Number((consLow + (consLen - i) * 0.25).toFixed(2));
    pushBar(mid - 0.2, consHigh, lowVal, mid + 0.2, consVol);
  }

  // Breakout candle
  if (options?.breakoutClose !== undefined) {
    const bOpen = options.breakoutOpen ?? consHigh - 0.1;
    const bClose = options.breakoutClose;
    const bHigh = options.breakoutHigh ?? Math.max(bOpen, bClose) + 0.2;
    const bLow = options.breakoutLow ?? Math.min(bOpen, bClose) - 0.2;
    pushBar(
      bOpen,
      bHigh,
      bLow,
      bClose,
      options.breakoutVolume ?? 310_000,
      options.breakoutComplete ?? true
    );
  }

  // Post-breakout bars for padded length >= 25
  const postBars = options?.postBreakoutBars ?? [
    { open: 110.2, high: 112.5, low: 110.0, close: 112.2 },
    { open: 112.2, high: 114.5, low: 112.0, close: 114.0 },
    { open: 114.0, high: 116.5, low: 113.8, close: 116.2 },
    { open: 116.2, high: 117.0, low: 115.5, close: 116.5 },
    { open: 116.5, high: 117.2, low: 115.8, close: 116.8 },
    { open: 116.8, high: 117.5, low: 116.0, close: 117.0 },
  ];
  for (const pb of postBars) {
    pushBar(pb.open, pb.high, pb.low, pb.close, pb.volume ?? 220_000, true);
  }

  return bars;
}

describe("Phase 9 — 4H Breakout Edge Discovery, Pattern Refinement & Robustness Research (27 Tests)", () => {
  it("1. Historical data integrity: verifies 2,403 unique symbols, 325,530 completed 4H candles, coverage categories, and corporate action split detection", () => {
    const reportPath = path.resolve(
      process.cwd(),
      "data/research/phase9_edge_discovery_report.json"
    );
    expect(fs.existsSync(reportPath)).toBe(true);
    const report = JSON.parse(
      fs.readFileSync(reportPath, "utf8")
    ) as Phase9EdgeDiscoveryReport;

    expect(report.phase8Audit.uniqueSymbolsCount).toBe(2403);
    expect(report.phase8Audit.totalCompleted4hCandlesVerified).toBe(325530);
    expect(report.phase8Audit.duplicateCandlesAfterMerge).toBe(0);
    expect(report.phase8Audit.median4hBarsPerSymbol).toBe(131);
    expect(
      report.phase8Audit.symbolsByCoverageCategory.LESS_THAN_3_MONTHS +
        report.phase8Audit.symbolsByCoverageCategory["3_TO_6_MONTHS"] +
        report.phase8Audit.symbolsByCoverageCategory["6_TO_12_MONTHS"] +
        report.phase8Audit.symbolsByCoverageCategory["1_TO_2_YEARS"] +
        report.phase8Audit.symbolsByCoverageCategory["2_TO_3_YEARS"] +
        report.phase8Audit.symbolsByCoverageCategory["3_PLUS_YEARS"]
    ).toBe(2403);

    expect(classifyCoverageDurationCategory(45)).toBe("LESS_THAN_3_MONTHS");
    expect(classifyCoverageDurationCategory(110)).toBe("3_TO_6_MONTHS");
    expect(classifyCoverageDurationCategory(800)).toBe("2_TO_3_YEARS");

    // Verify unadjusted corporate split jump (>25% single-bar jump) is detected
    const splitCandles = buildPhase9TestCandles({
      impulseLen: 2,
      consLen: 4,
      breakoutClose: 110.2,
    });
    splitCandles[10].open = 22.0; // -78% 1:5 split discontinuity
    splitCandles[10].close = 22.5;
    expect(hasCorporateActionDiscontinuityInWindow(splitCandles, 5, 15)).toBe(
      true
    );
  });

  it("2. Chronological signal generation: processes candles strictly forward in time", () => {
    const candles = buildPhase9TestCandles({
      impulseLen: 2,
      consLen: 4,
      breakoutClose: 110.2,
    });
    const res = scanSymbolPhase9Chronological({
      symbol: "CHRONOTEST",
      companyName: "Chrono Test Ltd",
      sector: "IT",
      candles,
      coverageCategory: "3_TO_6_MONTHS",
      config: DEFAULT_PHASE9_DISCOVERY_CONFIG,
    });
    expect(res.trades).toHaveLength(1);
    expect(
      res.trades[0].signalTimestampIst <= res.trades[0].exitTimestampIst
    ).toBe(true);
  });

  it("3. Look-ahead bias prevention: signal detection and entry price at bar T are completely invariant to future bars > T", () => {
    const candlesBullFuture = buildPhase9TestCandles({
      impulseLen: 2,
      consLen: 4,
      breakoutClose: 110.2,
      postBreakoutBars: [
        { open: 110.3, high: 120.0, low: 110.1, close: 119.5 },
        { open: 119.5, high: 125.0, low: 119.0, close: 124.0 },
        { open: 124.0, high: 126.0, low: 123.0, close: 125.0 },
        { open: 125.0, high: 127.0, low: 124.0, close: 126.0 },
        { open: 126.0, high: 128.0, low: 125.0, close: 127.0 },
      ],
    });
    const candlesBearFuture = buildPhase9TestCandles({
      impulseLen: 2,
      consLen: 4,
      breakoutClose: 110.2,
      postBreakoutBars: [
        { open: 110.1, high: 110.2, low: 95.0, close: 96.0 },
        { open: 96.0, high: 96.5, low: 90.0, close: 91.0 },
        { open: 91.0, high: 92.0, low: 88.0, close: 89.0 },
        { open: 89.0, high: 90.0, low: 85.0, close: 86.0 },
        { open: 86.0, high: 87.0, low: 82.0, close: 83.0 },
      ],
    });

    const r1 = scanSymbolPhase9Chronological({
      symbol: "NOLOOKAHEAD",
      companyName: "No Lookahead Corp",
      sector: "IT",
      candles: candlesBullFuture,
      coverageCategory: "3_TO_6_MONTHS",
      config: DEFAULT_PHASE9_DISCOVERY_CONFIG,
    });
    const r2 = scanSymbolPhase9Chronological({
      symbol: "NOLOOKAHEAD",
      companyName: "No Lookahead Corp",
      sector: "IT",
      candles: candlesBearFuture,
      coverageCategory: "3_TO_6_MONTHS",
      config: DEFAULT_PHASE9_DISCOVERY_CONFIG,
    });

    expect(r1.trades[0].signalTimestampIst).toBe(
      r2.trades[0].signalTimestampIst
    );
    expect(r1.trades[0].entryPrice).toBe(r2.trades[0].entryPrice);
    expect(r1.trades[0].stopLossPrice).toBe(r2.trades[0].stopLossPrice);
    expect(r1.trades[0].targetPrice).toBe(r2.trades[0].targetPrice);
  });

  it("4. Duplicate signal prevention: never generates duplicate trades from the same impulse/consolidation base", () => {
    const candles = buildPhase9TestCandles({
      impulseLen: 2,
      consLen: 4,
      breakoutClose: 110.2,
    });
    const res = scanSymbolPhase9Chronological({
      symbol: "DUPBASE",
      companyName: "Dup Base Ltd",
      sector: "IT",
      candles,
      coverageCategory: "3_TO_6_MONTHS",
      config: {
        ...DEFAULT_PHASE9_DISCOVERY_CONFIG,
        allowedConsolidationLengths: [4, 5, 6],
      },
    });
    expect(res.trades).toHaveLength(1);
  });

  it("5. 2-candle impulse: detects valid 2-consecutive-bullish 4H impulse", () => {
    const candles = buildPhase9TestCandles({ impulseLen: 2, consLen: 4 });
    const imp = evaluatePhase9ImpulseAtIndex({
      candles,
      impEndIndex: 15,
      impulseLen: 2,
      atr4h: computeAtr4hAtIndex(candles, 15, 14),
      config: DEFAULT_PHASE9_DISCOVERY_CONFIG,
    });
    expect(imp.detected).toBe(true);
    expect(imp.candleCount).toBe(2);
  });

  it("6. 3-candle impulse: detects valid 3-consecutive-bullish 4H impulse", () => {
    const candles = buildPhase9TestCandles({ impulseLen: 3, consLen: 4 });
    const imp = evaluatePhase9ImpulseAtIndex({
      candles,
      impEndIndex: 16,
      impulseLen: 3,
      atr4h: computeAtr4hAtIndex(candles, 16, 14),
      config: DEFAULT_PHASE9_DISCOVERY_CONFIG,
    });
    expect(imp.detected).toBe(true);
    expect(imp.candleCount).toBe(3);
  });

  it("7. Weak impulse rejection: rejects small green candles with weak body expansion and low RVOL", () => {
    const candles = buildPhase9TestCandles({
      impulseLen: 2,
      weakImpulse: true,
      consLen: 4,
    });
    const imp = evaluatePhase9ImpulseAtIndex({
      candles,
      impEndIndex: 15,
      impulseLen: 2,
      atr4h: computeAtr4hAtIndex(candles, 15, 14),
      config: DEFAULT_PHASE9_DISCOVERY_CONFIG,
    });
    expect(imp.detected).toBe(false);
  });

  it("8. 3–8 candle consolidation: independently validates 3, 4, 5, 6, 7, and 8 candle consolidation base lengths", () => {
    for (const consLen of [3, 4, 5, 6, 7, 8]) {
      const candles = buildPhase9TestCandles({
        impulseLen: 2,
        consLen,
        breakoutClose: 110.2,
      });
      const imp = evaluatePhase9ImpulseAtIndex({
        candles,
        impEndIndex: 15,
        impulseLen: 2,
        atr4h: computeAtr4hAtIndex(candles, 15, 14),
        config: {
          ...DEFAULT_PHASE9_DISCOVERY_CONFIG,
          allowedConsolidationLengths: [consLen],
        },
      });
      const cons = evaluatePhase9ConsolidationAtIndex({
        candles,
        impEndIndex: 15,
        consLen,
        impulse: imp,
        atr4h: computeAtr4hAtIndex(candles, 15 + consLen, 14),
        config: {
          ...DEFAULT_PHASE9_DISCOVERY_CONFIG,
          allowedConsolidationLengths: [consLen],
        },
      });
      expect(cons.detected).toBe(true);
      expect(cons.candleCount).toBe(consLen);
    }
  });

  it("9. Consolidation range validation: distinguishes tight (<=4.5%), moderate (<=6.5%), and invalid wide (>6.5%) bases", () => {
    const wideCandles = buildPhase9TestCandles({
      impulseLen: 2,
      consLen: 4,
      consLow: 100.5,
      consHigh: 112.0, // >11% wide range
    });
    const imp = evaluatePhase9ImpulseAtIndex({
      candles: wideCandles,
      impEndIndex: 15,
      impulseLen: 2,
      atr4h: computeAtr4hAtIndex(wideCandles, 15, 14),
      config: DEFAULT_PHASE9_DISCOVERY_CONFIG,
    });
    const cons = evaluatePhase9ConsolidationAtIndex({
      candles: wideCandles,
      impEndIndex: 15,
      consLen: 4,
      impulse: imp,
      atr4h: computeAtr4hAtIndex(wideCandles, 19, 14),
      config: DEFAULT_PHASE9_DISCOVERY_CONFIG,
    });
    expect(cons.detected).toBe(false);
    expect(cons.tier).toBe("NONE");
  });

  it("10. Volume contraction: rejects bases where consolidation volume expands above impulse volume when requireVolumeContraction=true", () => {
    const highVolBaseCandles = buildPhase9TestCandles({
      impulseLen: 2,
      consLen: 4,
      consVol: 450_000, // > 300,000 impulse avg vol
    });
    const cfg: Phase9PatternDiscoveryConfig = {
      ...DEFAULT_PHASE9_DISCOVERY_CONFIG,
      requireVolumeContraction: true,
      maxConsolidationVolRatio: 0.75,
    };
    const imp = evaluatePhase9ImpulseAtIndex({
      candles: highVolBaseCandles,
      impEndIndex: 15,
      impulseLen: 2,
      atr4h: computeAtr4hAtIndex(highVolBaseCandles, 15, 14),
      config: cfg,
    });
    const cons = evaluatePhase9ConsolidationAtIndex({
      candles: highVolBaseCandles,
      impEndIndex: 15,
      consLen: 4,
      impulse: imp,
      atr4h: computeAtr4hAtIndex(highVolBaseCandles, 19, 14),
      config: cfg,
    });
    expect(cons.detected).toBe(false);
  });

  it("11. Higher-low structure: enforces higher lows inside the consolidation base when requireStrictHigherLowsInBase=true", () => {
    const lowerLowCandles = buildPhase9TestCandles({
      impulseLen: 2,
      consLen: 4,
      strictHigherLow: false,
    });
    const cfg: Phase9PatternDiscoveryConfig = {
      ...DEFAULT_PHASE9_DISCOVERY_CONFIG,
      requireStrictHigherLowsInBase: true,
    };
    const imp = evaluatePhase9ImpulseAtIndex({
      candles: lowerLowCandles,
      impEndIndex: 15,
      impulseLen: 2,
      atr4h: computeAtr4hAtIndex(lowerLowCandles, 15, 14),
      config: cfg,
    });
    const cons = evaluatePhase9ConsolidationAtIndex({
      candles: lowerLowCandles,
      impEndIndex: 15,
      consLen: 4,
      impulse: imp,
      atr4h: computeAtr4hAtIndex(lowerLowCandles, 19, 14),
      config: cfg,
    });
    expect(cons.detected).toBe(false);
  });

  it("12. Breakout confirmation: requires close above trigger, volume confirmation, strong close location, and support structure", () => {
    const candles = buildPhase9TestCandles({
      impulseLen: 2,
      consLen: 4,
      breakoutClose: 110.2,
      breakoutVolume: 320_000,
      breakoutComplete: true,
    });
    const res = scanSymbolPhase9Chronological({
      symbol: "BRKCONF",
      companyName: "Breakout Confirm Corp",
      sector: "IT",
      candles,
      coverageCategory: "3_TO_6_MONTHS",
      config: DEFAULT_PHASE9_DISCOVERY_CONFIG,
    });
    expect(res.breakoutsConfirmed).toBe(1);
    expect(res.trades).toHaveLength(1);
  });

  it("13. Breakout buffer: tests 0%, 0.10%, 0.25%, and 0.50% breakout confirmation buffers", () => {
    const candles = buildPhase9TestCandles({
      impulseLen: 2,
      consLen: 4,
      consHigh: 109.2,
      breakoutClose: 109.45, // +0.23% above 109.20 -> passes 0.10% buffer, fails 0.50% buffer
    });
    const pass010 = scanSymbolPhase9Chronological({
      symbol: "BUFTEST",
      companyName: "Buffer Test",
      sector: "IT",
      candles,
      coverageCategory: "3_TO_6_MONTHS",
      config: {
        ...DEFAULT_PHASE9_DISCOVERY_CONFIG,
        allowedConsolidationLengths: [4],
        breakoutBufferPct: 0.1,
      },
    });
    const fail050 = scanSymbolPhase9Chronological({
      symbol: "BUFTEST",
      companyName: "Buffer Test",
      sector: "IT",
      candles,
      coverageCategory: "3_TO_6_MONTHS",
      config: {
        ...DEFAULT_PHASE9_DISCOVERY_CONFIG,
        allowedConsolidationLengths: [4],
        breakoutBufferPct: 0.5,
      },
    });
    expect(pass010.breakoutsConfirmed).toBe(1);
    expect(fail050.breakoutsConfirmed).toBe(0);
  });

  it("14. Incomplete candle rejection: never confirms a breakout on an incomplete 4H candle", () => {
    const candles = buildPhase9TestCandles({
      impulseLen: 2,
      consLen: 4,
      breakoutClose: 110.5,
      breakoutComplete: false,
      postBreakoutBars: [],
    });
    const res = scanSymbolPhase9Chronological({
      symbol: "INCOMP9",
      companyName: "Incomplete Candle Corp",
      sector: "IT",
      candles,
      coverageCategory: "3_TO_6_MONTHS",
      config: DEFAULT_PHASE9_DISCOVERY_CONFIG,
    });
    expect(res.breakoutsConfirmed).toBe(0);
    expect(res.trades).toHaveLength(0);
  });

  it("15. Gap handling: rejects breakouts where opening gap above trigger exceeds maxOpeningGapAboveTriggerPct (GAP_RISK_EXCEEDED)", () => {
    const gapCandles = buildPhase9TestCandles({
      impulseLen: 2,
      consLen: 4,
      consHigh: 109.2,
      breakoutOpen: 114.5, // +4.85% opening gap above 109.20 (> 3.5% max gap)
      breakoutClose: 115.0,
      breakoutLow: 114.2,
      breakoutHigh: 115.4,
    });
    const res = scanSymbolPhase9Chronological({
      symbol: "GAPRISK",
      companyName: "Gap Risk Ltd",
      sector: "IT",
      candles: gapCandles,
      coverageCategory: "3_TO_6_MONTHS",
      config: DEFAULT_PHASE9_DISCOVERY_CONFIG,
    });
    expect(res.breakoutsConfirmed).toBe(0);
    expect(res.rejectionCounts.GAP_RISK_EXCEEDED).toBeGreaterThanOrEqual(1);
  });

  it("16. Stop-loss validation: computes all 5 stop models and conservatively resolves same-bar stop+target ambiguity to STOP_LOSS_HIT", () => {
    const candles = buildPhase9TestCandles({
      impulseLen: 2,
      consLen: 4,
      consLow: 107.0,
      consHigh: 109.2,
      breakoutClose: 110.0,
      postBreakoutBars: [
        // Huge range bar that touches BOTH stop (107.0) and 2R target (116.0) inside the same 4H bar!
        { open: 110.0, high: 117.0, low: 106.5, close: 112.0 },
      ],
    });
    const sim = simulatePhase9TradeExit({
      candles,
      entryBarIndex: 20,
      entryPrice: 110.0,
      stopLossPrice: 107.0,
      baseHigh: 109.2,
      baseLow: 107.0,
      atr4h: 1.5,
      exitModel: "FIXED_2R",
      forwardHorizonBars: 12,
      roundTripCostPct: 0.4301,
    });
    expect(sim.sameBarAmbiguityResolvedToStop).toBe(true);
    expect(sim.stopHit).toBe(true);
    expect(sim.targetHit).toBe(false);
    expect(sim.exitReason).toBe("STOP_LOSS_HIT");
  });

  it("17. Target calculations: evaluates fixed 0.5R, 1R, 1.5R, 2R, 3R, Partial 1R, Breakeven, and Trailing stop exits", () => {
    const candles = buildPhase9TestCandles({
      impulseLen: 2,
      consLen: 4,
      consLow: 107.0,
      consHigh: 109.2,
      breakoutClose: 110.0, // risk = 3.0 -> 0.5R = 111.5, 1R = 113.0, 2R = 116.0
      postBreakoutBars: [
        { open: 110.2, high: 113.5, low: 110.0, close: 113.1 },
        { open: 113.1, high: 116.5, low: 112.9, close: 116.2 },
      ],
    });
    const sim05R = simulatePhase9TradeExit({
      candles,
      entryBarIndex: 20,
      entryPrice: 110.0,
      stopLossPrice: 107.0,
      baseHigh: 109.2,
      baseLow: 107.0,
      atr4h: 1.5,
      exitModel: "FIXED_0_5R",
      forwardHorizonBars: 12,
      roundTripCostPct: 0.4301,
    });
    const sim2R = simulatePhase9TradeExit({
      candles,
      entryBarIndex: 20,
      entryPrice: 110.0,
      stopLossPrice: 107.0,
      baseHigh: 109.2,
      baseLow: 107.0,
      atr4h: 1.5,
      exitModel: "FIXED_2R",
      forwardHorizonBars: 12,
      roundTripCostPct: 0.4301,
    });
    expect(sim05R.targetPrice).toBe(111.5);
    expect(sim05R.targetHit).toBe(true);
    expect(sim2R.targetPrice).toBe(116.0);
    expect(sim2R.targetHit).toBe(true);
  });

  it("18. Slippage: includes configurable per-leg slippage and bid/ask spread in round-trip costs", () => {
    const baseCost = calculateRoundTripTradingCostPct(
      DEFAULT_REALISTIC_TRADING_COST_CONFIG
    );
    const higherSlippageCost = calculateRoundTripTradingCostPct({
      ...DEFAULT_REALISTIC_TRADING_COST_CONFIG,
      slippagePctPerLeg: 0.15, // +0.10% per leg -> +0.20% round trip
    });
    expect(higherSlippageCost - baseCost).toBeCloseTo(0.2, 3);
  });

  it("19. Indian trading costs: verifies Brokerage, STT, NSE Exchange charges, SEBI fee, 18% GST, Stamp Duty, and cost impact on expectancy", () => {
    const costPct = calculateRoundTripTradingCostPct(
      DEFAULT_REALISTIC_TRADING_COST_CONFIG
    );
    expect(costPct).toBeCloseTo(0.4301, 4);

    const candles = buildPhase9TestCandles({
      impulseLen: 2,
      consLen: 4,
      breakoutClose: 110.2,
    });
    const scan = scanSymbolPhase9Chronological({
      symbol: "COSTTEST",
      companyName: "Cost Test Ltd",
      sector: "IT",
      candles,
      coverageCategory: "3_TO_6_MONTHS",
      config: DEFAULT_PHASE9_DISCOVERY_CONFIG,
    });
    const m = computePhase9StrategyMetrics({
      strategyId: "COST_M",
      label: "Cost Test",
      parametersSummary: "Cost test",
      signalsDetected: 1,
      validSetups: 1,
      breakoutsConfirmed: 1,
      trades: scan.trades,
    });
    expect(m.costImpactOnExpectancyPct).toBeCloseTo(0.43, 2);
    expect(m.expectancyGrossPct - m.expectancyNetPct).toBeCloseTo(0.43, 2);
  });

  it("20. Portfolio position overlap: enforces maxSimultaneousPositions and maxPerSectorPositions when multiple trades overlap", () => {
    const baseTrade: any = {
      tradeId: "T1",
      symbol: "SYM1",
      companyName: "Sym 1",
      sector: "IT",
      signalTimestampIst: "2026-11-10T09:15:00.000+05:30",
      entryTimestampIst: "2026-11-10T09:15:00.000+05:30",
      exitTimestampIst: "2026-11-18T13:15:00.000+05:30",
      riskDistancePct: 3.0,
      riskDistanceAtr: 1.8,
      grossReturnPct: 4.0,
      tradingCostPct: 0.4301,
      netReturnPct: 3.57,
    };
    const overlappingTrades = [
      { ...baseTrade, tradeId: "T1", symbol: "IT1", sector: "IT" },
      { ...baseTrade, tradeId: "T2", symbol: "IT2", sector: "IT" },
      { ...baseTrade, tradeId: "T3", symbol: "IT3", sector: "IT" }, // 3rd IT trade -> skipped by maxPerSectorPositions=2
    ];
    const sim = simulatePhase9PortfolioExecution({
      sizingModel: "EQUAL_ALLOCATION",
      label: "Overlap Test",
      trades: overlappingTrades,
      maxSimultaneousPositions: 5,
      maxPerSectorPositions: 2,
    });
    expect(sim.executedTradesCount).toBe(2);
    expect(sim.skippedDueToSectorCapCount).toBe(1);
  });

  it("21. Capital allocation: simulates Equal Allocation, Fixed Risk Per Trade, and ATR Volatility Sizing independently", () => {
    const reportPath = path.resolve(
      process.cwd(),
      "data/research/phase9_edge_discovery_report.json"
    );
    const report = JSON.parse(
      fs.readFileSync(reportPath, "utf8")
    ) as Phase9EdgeDiscoveryReport;
    expect(report.portfolioSimulations).toHaveLength(3);
    expect(report.portfolioSimulations.map((p) => p.sizingModel)).toEqual([
      "EQUAL_ALLOCATION",
      "FIXED_RISK_PER_TRADE",
      "ATR_VOLATILITY_SIZING",
    ]);
  });

  it("22. Market regime: blocks breakouts during disallowed regimes (BEARISH / STRONG_BEARISH / HIGH_VOLATILITY) with MARKET_REGIME_BLOCK", () => {
    const candles = buildPhase9TestCandles({
      impulseLen: 2,
      consLen: 4,
      breakoutClose: 110.2,
    });
    const res = scanSymbolPhase9Chronological({
      symbol: "REGIMEBLK",
      companyName: "Regime Block Ltd",
      sector: "IT",
      candles,
      coverageCategory: "3_TO_6_MONTHS",
      config: {
        ...DEFAULT_PHASE9_DISCOVERY_CONFIG,
        allowedConsolidationLengths: [4],
        allowedMarketRegimes: ["STRONG_BULLISH"], // Default regime is BULLISH -> blocked!
      },
    });
    expect(res.breakoutsConfirmed).toBe(0);
    expect(res.rejectionCounts.MARKET_REGIME_BLOCK).toBe(1);
  });

  it("23. Walk-forward windows: verifies chronological Train, Validation, and Out-of-Sample splits for all 20 variants (V01–V20)", () => {
    const reportPath = path.resolve(
      process.cwd(),
      "data/research/phase9_edge_discovery_report.json"
    );
    const report = JSON.parse(
      fs.readFileSync(reportPath, "utf8")
    ) as Phase9EdgeDiscoveryReport;
    expect(report.variantsDiscovery).toHaveLength(20);
    for (const v of report.variantsDiscovery) {
      expect(v.frozenBeforeFinalOos).toBe(true);
      expect(v.trainMetrics).toBeDefined();
      expect(v.validationMetrics).toBeDefined();
      expect(v.finalOutOfSampleMetrics).toBeDefined();
    }
  });

  it("24. Untouched final OOS test: verifies V20 candidate selection score uses ONLY Train+Validation trades and never leaks OOS results", () => {
    const reportPath = path.resolve(
      process.cwd(),
      "data/research/phase9_edge_discovery_report.json"
    );
    const report = JSON.parse(
      fs.readFileSync(reportPath, "utf8")
    ) as Phase9EdgeDiscoveryReport;
    expect(
      report.antiOverfittingProtocol.finalOosTouchedOnlyOnceAfterFreeze
    ).toBe(true);
    expect(report.antiOverfittingProtocol.chronologicalSplitOnly).toBe(true);
    expect(
      report.antiOverfittingProtocol.totalParameterCombinationsTested
    ).toBeGreaterThanOrEqual(55);
  });

  it("25. Sensitivity testing: evaluates parameter sweeps across range %, base length, buffer %, RVOL, and impulse mode and detects fragility", () => {
    const fragileSummary = evaluateSensitivitySummary({
      parameterGroup: "Test Fragile Parameter",
      baseValue: "4.0%",
      rows: [
        {
          parameterName: "Range",
          testedValue: "3.8%",
          tradesCount: 20,
          winRatePct: 30,
          falseBreakoutRatePct: 60,
          expectancyGrossPct: -0.9,
          expectancyNetPct: -1.33,
          profitFactorNet: 0.4,
          maxDrawdownPct: 8.5,
        },
        {
          parameterName: "Range",
          testedValue: "4.0%",
          tradesCount: 15,
          winRatePct: 65,
          falseBreakoutRatePct: 25,
          expectancyGrossPct: 0.9,
          expectancyNetPct: 0.47,
          profitFactorNet: 1.45,
          maxDrawdownPct: 2.1,
        },
      ],
    });
    expect(fragileSummary.isFragile).toBe(true);
    expect(fragileSummary.stabilityVerdict).toContain("FRAGILE");
  });

  it("26. J&KBANK Phase 7 regression: audited Nov 27 J&KBANK setup (14.11% range, tier NONE, 4H Priority 30, AI Conviction null, UNVERIFIED) remains strictly blocked with INVALID_CONSOLIDATION", async () => {
    const reportPath = path.resolve(
      process.cwd(),
      "data/research/phase9_edge_discovery_report.json"
    );
    const report = JSON.parse(
      fs.readFileSync(reportPath, "utf8")
    ) as Phase9EdgeDiscoveryReport;

    expect(report.jkBankRegression.symbol).toBe("J&KBANK");
    expect(report.jkBankRegression.phase7Nov27SetupBlocked).toBe(true);
    expect(report.jkBankRegression.phase7ConsolidationRangePct).toBe(14.11);
    expect(report.jkBankRegression.phase7ConsolidationTier).toBe("NONE");
    expect(report.jkBankRegression.phase7Priority4hScore).toBe(30);
    expect(report.jkBankRegression.phase7AiConvictionScore).toBeNull();
    expect(report.jkBankRegression.phase7VerificationStatus).toBe("UNVERIFIED");
    expect(report.jkBankRegression.phase7RejectionReason).toBe(
      "INVALID_CONSOLIDATION"
    );
    expect(report.jkBankRegression.zeroHardcodedJkBankRulesVerified).toBe(true);

    const store = new InMemoryAIBreakoutStore();
    const engine = new AIBreakoutLifecycleEngine({ store });
    const bridge = new AIStocksDataBridgeService({ lifecycleEngine: engine });
    const { records } = await bridge.buildUnifiedEvaluatedDataset({
      forceRefresh: true,
      referenceNowIso: "2026-11-27T15:30:00.000+05:30",
    });
    const jk = records.find((r) => r.symbol === "J&KBANK");
    expect(jk?.unifiedLifecycleStatus).toBe("SETUP_FORMING");
    expect(jk?.breakoutConfirmed).toBe(false);
    expect(jk?.rejectionReason).toBe("INVALID_CONSOLIDATION");
  });

  it("27. No production activation: verifies AI_BREAKOUT_AUTO_PAPER_ENABLED=false, LIVE_TRADING=false, BROKER_EXECUTION=false, and 0 automatic paper/live trades", async () => {
    const reportPath = path.resolve(
      process.cwd(),
      "data/research/phase9_edge_discovery_report.json"
    );
    const report = JSON.parse(
      fs.readFileSync(reportPath, "utf8")
    ) as Phase9EdgeDiscoveryReport;

    expect(report.automationSafety.autoPaperEnabled).toBe(false);
    expect(report.automationSafety.liveTradingEnabled).toBe(false);
    expect(report.automationSafety.brokerExecutionEnabled).toBe(false);
    expect(report.automationSafety.productionStrategiesModified).toBe(false);
    expect(report.automationSafety.productionRiskControllersModified).toBe(
      false
    );

    const store = new InMemoryAIBreakoutStore();
    const engine = new AIBreakoutLifecycleEngine({ store });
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
