import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  calculateRoundTripTradingCostPct,
  computeAtr4hAtIndex,
  computePatternPerformanceMetrics,
  computeStructuralStopLoss,
  DEFAULT_PHASE8_RESEARCH_CONFIG,
  DEFAULT_REALISTIC_TRADING_COST_CONFIG,
  evaluateBreakoutConfirmationAtIndex,
  evaluateBullishImpulseAtIndex,
  evaluateChronologicalWalkForward,
  evaluatePostBreakoutContinuation,
  evaluateTightConsolidationAtIndex,
  scanSymbolChronologicalImpulseConsolidationSetups,
} from "../research/FourHourImpulseConsolidationResearchEngine";
import type { FourHourCandle } from "../../indian/swing/research/strategy03/prebreakout/Strategy03FourHourCandleProvider";
import type { FourHourImpulseResearchConfig } from "../../../../lib/ai/aiImpulseConsolidationResearchTypes";
import { AIStocksDataBridgeService } from "../breakout/AIStocksDataBridgeService";
import {
  AIBreakoutLifecycleEngine,
  InMemoryAIBreakoutStore,
} from "../breakout/AIBreakoutLifecycleEngine";
import { BrokerSafetyLock } from "../../indian/security/BrokerSafetyLock";
import { dailyRiskController } from "../../indian/risk/DailyRiskController";

function buildPhase8TestSeries(options?: {
  impulseLen?: 2 | 3;
  weakImpulse?: boolean;
  consLen?: 4 | 5;
  consLow?: number;
  consHigh?: number;
  consVolume?: number;
  wicksWide?: boolean;
  breakoutClose?: number;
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
  const consHigh = options?.consHigh ?? 109.2; // ~2.06% tight base
  const consVol = options?.consVolume ?? 85_000;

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

  // 12 baseline bars + support cluster at 100.0 + bearish OB bar
  for (let i = 0; i < 9; i++) {
    pushBar(100.8, 101.6, 100.2, 101.1, 100_000);
  }
  pushBar(101.0, 101.4, 100.0, 100.8, 110_000);
  pushBar(100.9, 101.3, 100.05, 101.0, 115_000);
  pushBar(101.1, 101.3, 99.9, 100.2, 120_000); // Bearish 4H OB bar

  // Bullish Impulse (2 or 3 consecutive bullish 4H candles)
  if (options?.weakImpulse) {
    // Small weak green candles with tiny body & low volume
    for (let i = 0; i < impulseLen; i++) {
      pushBar(100.2 + i * 0.1, 101.5, 99.8, 100.3 + i * 0.1, 60_000);
    }
  } else if (impulseLen === 2) {
    pushBar(100.3, 104.8, 100.2, 104.5, 280_000);
    pushBar(104.5, 109.0, 104.3, 108.6, 320_000);
  } else {
    pushBar(100.3, 103.4, 100.2, 103.1, 260_000);
    pushBar(103.1, 106.2, 102.9, 105.9, 290_000);
    pushBar(105.9, 109.1, 105.7, 108.7, 330_000);
  }

  // Consolidation Base (4 or 5 completed 4H candles)
  for (let i = 0; i < consLen; i++) {
    const mid = Number(((consLow + consHigh) / 2).toFixed(2));
    if (options?.wicksWide) {
      // Excessive wicks with tiny body (wick-to-range ratio > 0.90)
      pushBar(mid, consHigh + 3.0, consLow - 3.0, mid + 0.05, consVol);
    } else {
      const stepLow = Number((consLow + i * 0.15).toFixed(2));
      pushBar(mid - 0.25, consHigh, stepLow, mid + 0.25, consVol);
    }
  }

  // Breakout candle
  if (options?.breakoutClose !== undefined) {
    pushBar(
      consHigh - 0.2,
      options.breakoutClose + 0.4,
      consHigh - 0.4,
      options.breakoutClose,
      options.breakoutVolume ?? 290_000,
      options.breakoutComplete ?? true
    );
  }

  // Optional post-breakout bars
  for (const pb of options?.postBreakoutBars ?? []) {
    pushBar(pb.open, pb.high, pb.low, pb.close, pb.volume ?? 220_000, true);
  }

  return bars;
}

describe("Phase 8 — 4H Bullish Impulse + Tight Consolidation Breakout Research & Walk-Forward Validation (26 Tests)", () => {
  it("1. 2 bullish impulse candles: detects valid 2-candle strong bullish 4H impulse", () => {
    const candles = buildPhase8TestSeries({ impulseLen: 2, consLen: 4 });
    const impEndIdx = 13; // 12 pre-bars + 2 impulse bars -> indices 12..13
    const atr = computeAtr4hAtIndex(candles, impEndIdx, 14);
    const imp = evaluateBullishImpulseAtIndex({
      candles,
      impEndIndex: impEndIdx,
      impulseLen: 2,
      atr4h: atr,
      config: DEFAULT_PHASE8_RESEARCH_CONFIG,
    });
    expect(imp.detected).toBe(true);
    expect(imp.candleCount).toBe(2);
    expect(imp.impulseReturnPct).toBeGreaterThan(5.0);
    expect(imp.higherHighHigherLow).toBe(true);
  });

  it("2. 3 bullish impulse candles: detects valid 3-candle strong bullish 4H impulse", () => {
    const candles = buildPhase8TestSeries({ impulseLen: 3, consLen: 4 });
    const impEndIdx = 14; // 12 pre-bars + 3 impulse bars -> indices 12..14
    const atr = computeAtr4hAtIndex(candles, impEndIdx, 14);
    const imp = evaluateBullishImpulseAtIndex({
      candles,
      impEndIndex: impEndIdx,
      impulseLen: 3,
      atr4h: atr,
      config: DEFAULT_PHASE8_RESEARCH_CONFIG,
    });
    expect(imp.detected).toBe(true);
    expect(imp.candleCount).toBe(3);
    expect(imp.impulseReturnPct).toBeGreaterThan(5.0);
    expect(imp.higherHighHigherLow).toBe(true);
  });

  it("3. Weak impulse rejection: rejects small weak green candles with low body expansion and low RVOL", () => {
    const candles = buildPhase8TestSeries({
      impulseLen: 2,
      weakImpulse: true,
      consLen: 4,
    });
    const impEndIdx = 13;
    const atr = computeAtr4hAtIndex(candles, impEndIdx, 14);
    const imp = evaluateBullishImpulseAtIndex({
      candles,
      impEndIndex: impEndIdx,
      impulseLen: 2,
      atr4h: atr,
      config: DEFAULT_PHASE8_RESEARCH_CONFIG,
    });
    expect(imp.detected).toBe(false);
  });

  it("4. 4-candle base: detects valid tight 4-candle post-impulse consolidation (TIGHT_4B)", () => {
    const candles = buildPhase8TestSeries({ impulseLen: 2, consLen: 4 });
    const impEndIdx = 13;
    const atrImp = computeAtr4hAtIndex(candles, impEndIdx, 14);
    const imp = evaluateBullishImpulseAtIndex({
      candles,
      impEndIndex: impEndIdx,
      impulseLen: 2,
      atr4h: atrImp,
      config: DEFAULT_PHASE8_RESEARCH_CONFIG,
    });
    const atrCons = computeAtr4hAtIndex(candles, impEndIdx + 4, 14);
    const cons = evaluateTightConsolidationAtIndex({
      candles,
      impEndIndex: impEndIdx,
      consLen: 4,
      impulse: imp,
      atr4h: atrCons,
      config: DEFAULT_PHASE8_RESEARCH_CONFIG,
    });
    expect(cons.detected).toBe(true);
    expect(cons.candleCount).toBe(4);
    expect(cons.consolidationTier).toBe("TIGHT_4B");
    expect(cons.baseRangePct).toBeLessThanOrEqual(3.8);
  });

  it("5. 5-candle base: detects valid tight 5-candle post-impulse consolidation (TIGHT_5B)", () => {
    const candles = buildPhase8TestSeries({ impulseLen: 2, consLen: 5 });
    const impEndIdx = 13;
    const atrImp = computeAtr4hAtIndex(candles, impEndIdx, 14);
    const imp = evaluateBullishImpulseAtIndex({
      candles,
      impEndIndex: impEndIdx,
      impulseLen: 2,
      atr4h: atrImp,
      config: DEFAULT_PHASE8_RESEARCH_CONFIG,
    });
    const atrCons = computeAtr4hAtIndex(candles, impEndIdx + 5, 14);
    const cons = evaluateTightConsolidationAtIndex({
      candles,
      impEndIndex: impEndIdx,
      consLen: 5,
      impulse: imp,
      atr4h: atrCons,
      config: DEFAULT_PHASE8_RESEARCH_CONFIG,
    });
    expect(cons.detected).toBe(true);
    expect(cons.candleCount).toBe(5);
    expect(cons.consolidationTier).toBe("TIGHT_5B");
    expect(cons.baseRangePct).toBeLessThanOrEqual(4.0);
  });

  it("6. Invalid wide consolidation: rejects 4-5 candle consolidation when range exceeds maxConsolidationRangePct", () => {
    const candles = buildPhase8TestSeries({
      impulseLen: 2,
      consLen: 4,
      consLow: 100.5,
      consHigh: 112.5, // ~11.94% range > 4.5% max
    });
    const impEndIdx = 13;
    const imp = evaluateBullishImpulseAtIndex({
      candles,
      impEndIndex: impEndIdx,
      impulseLen: 2,
      atr4h: computeAtr4hAtIndex(candles, impEndIdx, 14),
      config: DEFAULT_PHASE8_RESEARCH_CONFIG,
    });
    const cons = evaluateTightConsolidationAtIndex({
      candles,
      impEndIndex: impEndIdx,
      consLen: 4,
      impulse: imp,
      atr4h: computeAtr4hAtIndex(candles, impEndIdx + 4, 14),
      config: DEFAULT_PHASE8_RESEARCH_CONFIG,
    });
    expect(cons.detected).toBe(false);
    expect(cons.isTooWideOrVolatile).toBe(true);
    expect(cons.consolidationTier).toBe("NONE");
  });

  it("7. Invalid volatility: rejects erratic high-wick consolidation candles", () => {
    const candles = buildPhase8TestSeries({
      impulseLen: 2,
      consLen: 4,
      wicksWide: true,
    });
    const impEndIdx = 13;
    const imp = evaluateBullishImpulseAtIndex({
      candles,
      impEndIndex: impEndIdx,
      impulseLen: 2,
      atr4h: computeAtr4hAtIndex(candles, impEndIdx, 14),
      config: DEFAULT_PHASE8_RESEARCH_CONFIG,
    });
    const cons = evaluateTightConsolidationAtIndex({
      candles,
      impEndIndex: impEndIdx,
      consLen: 4,
      impulse: imp,
      atr4h: computeAtr4hAtIndex(candles, impEndIdx + 4, 14),
      config: DEFAULT_PHASE8_RESEARCH_CONFIG,
    });
    expect(cons.detected).toBe(false);
    expect(cons.isTooWideOrVolatile).toBe(true);
  });

  it("8. Volume contraction: verifies consolidation volume dry-up detection and enforcement when requireVolumeContraction=true", () => {
    const contractedCandles = buildPhase8TestSeries({
      impulseLen: 2,
      consLen: 4,
      consVolume: 80_000, // < 300,000 impulse avg vol
    });
    const expandedVolCandles = buildPhase8TestSeries({
      impulseLen: 2,
      consLen: 4,
      consVolume: 420_000, // > 300,000 impulse avg vol
    });

    const strictCfg: FourHourImpulseResearchConfig = {
      ...DEFAULT_PHASE8_RESEARCH_CONFIG,
      requireVolumeContraction: true,
      maxConsolidationToImpulseVolRatio: 0.75,
    };

    const impEndIdx = 13;
    const imp1 = evaluateBullishImpulseAtIndex({
      candles: contractedCandles,
      impEndIndex: impEndIdx,
      impulseLen: 2,
      atr4h: computeAtr4hAtIndex(contractedCandles, impEndIdx, 14),
      config: strictCfg,
    });
    const cons1 = evaluateTightConsolidationAtIndex({
      candles: contractedCandles,
      impEndIndex: impEndIdx,
      consLen: 4,
      impulse: imp1,
      atr4h: computeAtr4hAtIndex(contractedCandles, impEndIdx + 4, 14),
      config: strictCfg,
    });
    expect(cons1.volumeContracted).toBe(true);
    expect(cons1.detected).toBe(true);

    const cons2 = evaluateTightConsolidationAtIndex({
      candles: expandedVolCandles,
      impEndIndex: impEndIdx,
      consLen: 4,
      impulse: imp1,
      atr4h: computeAtr4hAtIndex(expandedVolCandles, impEndIdx + 4, 14),
      config: strictCfg,
    });
    expect(cons2.volumeContracted).toBe(false);
    expect(cons2.detected).toBe(false);
  });

  it("9. Breakout volume expansion: requires breakout bar volume above threshold and rejects low breakout volume with INSUFFICIENT_VOLUME", () => {
    const lowBrkVolCandles = buildPhase8TestSeries({
      impulseLen: 2,
      consLen: 4,
      breakoutClose: 110.2,
      breakoutVolume: 40_000, // Below 1.15x 20-bar average
      breakoutComplete: true,
    });

    const impEndIdx = 13;
    const consEndIdx = 17;
    const imp = evaluateBullishImpulseAtIndex({
      candles: lowBrkVolCandles,
      impEndIndex: impEndIdx,
      impulseLen: 2,
      atr4h: computeAtr4hAtIndex(lowBrkVolCandles, impEndIdx, 14),
      config: DEFAULT_PHASE8_RESEARCH_CONFIG,
    });
    const cons = evaluateTightConsolidationAtIndex({
      candles: lowBrkVolCandles,
      impEndIndex: impEndIdx,
      consLen: 4,
      impulse: imp,
      atr4h: computeAtr4hAtIndex(lowBrkVolCandles, consEndIdx, 14),
      config: DEFAULT_PHASE8_RESEARCH_CONFIG,
    });
    const brk = evaluateBreakoutConfirmationAtIndex({
      candles: lowBrkVolCandles,
      impStartIndex: 12,
      consEndIndex: consEndIdx,
      impulse: imp,
      consolidation: cons,
      marketRegime: "BULLISH",
      dataFreshness: "FRESH",
      config: DEFAULT_PHASE8_RESEARCH_CONFIG,
    });
    expect(brk.triggered).toBe(true);
    expect(brk.confirmed).toBe(false);
    expect(brk.rejectionReason).toBe("INSUFFICIENT_VOLUME");
  });

  it("10. Completed breakout candle: confirms breakout when completed 4H candle closes above consolidation high + buffer with volume", () => {
    const candles = buildPhase8TestSeries({
      impulseLen: 2,
      consLen: 4,
      breakoutClose: 110.2,
      breakoutVolume: 310_000,
      breakoutComplete: true,
    });
    const impEndIdx = 13;
    const consEndIdx = 17;
    const imp = evaluateBullishImpulseAtIndex({
      candles,
      impEndIndex: impEndIdx,
      impulseLen: 2,
      atr4h: computeAtr4hAtIndex(candles, impEndIdx, 14),
      config: DEFAULT_PHASE8_RESEARCH_CONFIG,
    });
    const cons = evaluateTightConsolidationAtIndex({
      candles,
      impEndIndex: impEndIdx,
      consLen: 4,
      impulse: imp,
      atr4h: computeAtr4hAtIndex(candles, consEndIdx, 14),
      config: DEFAULT_PHASE8_RESEARCH_CONFIG,
    });
    const brk = evaluateBreakoutConfirmationAtIndex({
      candles,
      impStartIndex: 12,
      consEndIndex: consEndIdx,
      impulse: imp,
      consolidation: cons,
      marketRegime: "BULLISH",
      dataFreshness: "FRESH",
      config: DEFAULT_PHASE8_RESEARCH_CONFIG,
    });
    expect(brk.confirmed).toBe(true);
    expect(brk.breakoutCandleComplete).toBe(true);
    expect(brk.rejectionReason).toBeNull();
  });

  it("11. Incomplete breakout candle: never confirms breakout on an incomplete 4H candle (INCOMPLETE_CANDLE)", () => {
    const candles = buildPhase8TestSeries({
      impulseLen: 2,
      consLen: 4,
      breakoutClose: 110.5,
      breakoutVolume: 350_000,
      breakoutComplete: false, // Incomplete 4H bar!
    });
    const impEndIdx = 13;
    const consEndIdx = 17;
    const imp = evaluateBullishImpulseAtIndex({
      candles,
      impEndIndex: impEndIdx,
      impulseLen: 2,
      atr4h: computeAtr4hAtIndex(candles, impEndIdx, 14),
      config: DEFAULT_PHASE8_RESEARCH_CONFIG,
    });
    const cons = evaluateTightConsolidationAtIndex({
      candles,
      impEndIndex: impEndIdx,
      consLen: 4,
      impulse: imp,
      atr4h: computeAtr4hAtIndex(candles, consEndIdx, 14),
      config: DEFAULT_PHASE8_RESEARCH_CONFIG,
    });
    const brk = evaluateBreakoutConfirmationAtIndex({
      candles,
      impStartIndex: 12,
      consEndIndex: consEndIdx,
      impulse: imp,
      consolidation: cons,
      marketRegime: "BULLISH",
      dataFreshness: "FRESH",
      config: DEFAULT_PHASE8_RESEARCH_CONFIG,
    });
    expect(brk.triggered).toBe(true);
    expect(brk.confirmed).toBe(false);
    expect(brk.rejectionReason).toBe("INCOMPLETE_CANDLE");
  });

  it("12. Breakout buffer: rejects close that exceeds baseHigh but fails configurable breakoutBufferPct", () => {
    const candles = buildPhase8TestSeries({
      impulseLen: 2,
      consLen: 4,
      consLow: 107.0,
      consHigh: 109.2,
      breakoutClose: 109.3, // +0.09% above 109.2, below +0.50% custom buffer
      breakoutVolume: 320_000,
      breakoutComplete: true,
    });
    const cfgWithBuffer: FourHourImpulseResearchConfig = {
      ...DEFAULT_PHASE8_RESEARCH_CONFIG,
      breakoutBufferPct: 0.5, // Requires 109.2 * 1.005 = 109.75
    };
    const impEndIdx = 13;
    const consEndIdx = 17;
    const imp = evaluateBullishImpulseAtIndex({
      candles,
      impEndIndex: impEndIdx,
      impulseLen: 2,
      atr4h: computeAtr4hAtIndex(candles, impEndIdx, 14),
      config: cfgWithBuffer,
    });
    const cons = evaluateTightConsolidationAtIndex({
      candles,
      impEndIndex: impEndIdx,
      consLen: 4,
      impulse: imp,
      atr4h: computeAtr4hAtIndex(candles, consEndIdx, 14),
      config: cfgWithBuffer,
    });
    const brk = evaluateBreakoutConfirmationAtIndex({
      candles,
      impStartIndex: 12,
      consEndIndex: consEndIdx,
      impulse: imp,
      consolidation: cons,
      marketRegime: "BULLISH",
      dataFreshness: "FRESH",
      config: cfgWithBuffer,
    });
    expect(brk.triggered).toBe(false);
    expect(brk.confirmed).toBe(false);
    expect(brk.rejectionReason).toBe("BREAKOUT_NOT_CONFIRMED");
  });

  it("13. Retest entry (Entry Model C): accurately reconstructs breakout pullback retest entry from completed historical candles", () => {
    const candles = buildPhase8TestSeries({
      impulseLen: 2,
      consLen: 4,
      consLow: 107.0,
      consHigh: 109.2,
      breakoutClose: 110.2,
      postBreakoutBars: [
        // Bar 1 after breakout pulls back to 109.25 (within +0.35% of 109.20 baseHigh) and closes at 109.60 >= 109.20
        { open: 110.1, high: 110.4, low: 109.25, close: 109.6 },
        // Bar 2 rallies to 2R target
        { open: 109.7, high: 115.5, low: 109.5, close: 115.2 },
      ],
    });
    const retestCfg: FourHourImpulseResearchConfig = {
      ...DEFAULT_PHASE8_RESEARCH_CONFIG,
      entryModel: "C_BREAKOUT_RETEST",
    };
    const res = scanSymbolChronologicalImpulseConsolidationSetups({
      symbol: "RETESTSYM",
      companyName: "Retest Entry Corp",
      candles,
      config: retestCfg,
    });
    expect(res.historicalSetups).toHaveLength(1);
    const cont = res.historicalSetups[0].continuation!;
    expect(cont.entryModel).toBe("C_BREAKOUT_RETEST");
    expect(cont.entryTriggered).toBe(true);
    expect(cont.entryPrice).toBe(109.6);
    expect(cont.targetHit).toBe(true);
  });

  it("14. Structural stop loss: computes Consolidation Low, Structural Support, ATR-based, and Buffer stops without ever widening stop automatically", () => {
    const slCons = computeStructuralStopLoss({
      entryPrice: 110.0,
      consolidationLow: 107.0,
      supportLow: 100.0,
      atr4h: 1.5,
      stopModel: "CONSOLIDATION_LOW",
      stopBufferPct: 0.25,
      atrStopMultiple: 1.5,
    });
    const slSup = computeStructuralStopLoss({
      entryPrice: 110.0,
      consolidationLow: 107.0,
      supportLow: 104.5,
      atr4h: 1.5,
      stopModel: "STRUCTURAL_SUPPORT",
      stopBufferPct: 0.25,
      atrStopMultiple: 1.5,
    });
    const slBuf = computeStructuralStopLoss({
      entryPrice: 110.0,
      consolidationLow: 107.0,
      supportLow: 100.0,
      atr4h: 1.5,
      stopModel: "BUFFER_BELOW_INVALIDATION",
      stopBufferPct: 0.5,
      atrStopMultiple: 1.5,
    });
    expect(slCons).toBe(107.0);
    expect(slSup).toBe(104.5);
    expect(slBuf).toBe(106.47);
  });

  it("15. Excessive risk rejection: rejects breakout when stop distance exceeds maxRiskDistancePct (EXCESSIVE_RISK_DISTANCE)", () => {
    const candles = buildPhase8TestSeries({
      impulseLen: 2,
      consLen: 4,
      consLow: 107.0,
      consHigh: 109.2,
      breakoutClose: 120.5, // Huge gap breakout: risk distance (120.5 - 107.0)/120.5 = 11.20% > 8.5% max
      breakoutVolume: 350_000,
    });
    const res = scanSymbolChronologicalImpulseConsolidationSetups({
      symbol: "EXCRISK",
      companyName: "Excessive Risk Corp",
      candles,
    });
    expect(res.historicalSetups).toHaveLength(1);
    expect(res.historicalSetups[0].breakout.confirmed).toBe(false);
    expect(res.historicalSetups[0].breakout.rejectionReason).toBe(
      "EXCESSIVE_RISK_DISTANCE"
    );
  });

  it("16. False breakout: classifies breakout that drops back below consolidation high and hits stop before 1R as isFalseBreakout=true", () => {
    const candles = buildPhase8TestSeries({
      impulseLen: 2,
      consLen: 4,
      consLow: 107.0,
      consHigh: 109.2,
      breakoutClose: 110.0,
      postBreakoutBars: [
        { open: 109.9, high: 110.1, low: 108.0, close: 108.3 },
        { open: 108.2, high: 108.5, low: 106.5, close: 106.8 }, // Breaches 107.0 stop loss
      ],
    });
    const res = scanSymbolChronologicalImpulseConsolidationSetups({
      symbol: "FALSEBRK",
      companyName: "False Breakout Ltd",
      candles,
    });
    const cont = res.historicalSetups[0].continuation!;
    expect(cont.isFalseBreakout).toBe(true);
    expect(cont.isSustainedBreakout).toBe(false);
    expect(cont.stopLossHit).toBe(true);
    expect(res.historicalSetups[0].setupStatus).toBe("FAILED_BREAKOUT");
  });

  it("17. Continuation: classifies multi-bar follow-through above trigger reaching >= 1R without stop hit as isSustainedBreakout=true", () => {
    const candles = buildPhase8TestSeries({
      impulseLen: 2,
      consLen: 4,
      consLow: 107.0,
      consHigh: 109.2,
      breakoutClose: 110.0, // riskPerShare = 3.0 -> 1R = 113.0, 2R = 116.0
      postBreakoutBars: [
        { open: 110.1, high: 113.5, low: 109.8, close: 113.2 },
        { open: 113.2, high: 114.8, low: 112.9, close: 114.5 },
      ],
    });
    const res = scanSymbolChronologicalImpulseConsolidationSetups({
      symbol: "CONTBRK",
      companyName: "Continuation Breakout Ltd",
      candles,
    });
    const cont = res.historicalSetups[0].continuation!;
    expect(cont.isSustainedBreakout).toBe(true);
    expect(cont.isFalseBreakout).toBe(false);
    expect(cont.reached1RBeforeStop).toBe(true);
    expect(cont.reached1_5RBeforeStop).toBe(true);
    expect(cont.grossReturnPct).toBeGreaterThan(cont.netReturnPct);
  });

  it("18. Stop hit: records STOP_LOSS_HIT, barsToStop, and negative gross/net R when price breaches structural stop loss", () => {
    const candles = buildPhase8TestSeries({
      impulseLen: 2,
      consLen: 4,
      consLow: 107.0,
      consHigh: 109.2,
      breakoutClose: 110.0,
      postBreakoutBars: [
        { open: 109.8, high: 110.2, low: 106.8, close: 106.9 },
      ],
    });
    const res = scanSymbolChronologicalImpulseConsolidationSetups({
      symbol: "STOPHIT",
      companyName: "Stop Hit Corp",
      candles,
    });
    const cont = res.historicalSetups[0].continuation!;
    expect(cont.stopLossHit).toBe(true);
    expect(cont.exitReason).toBe("STOP_LOSS_HIT");
    expect(cont.barsToStop).toBe(1);
    expect(cont.exitPrice).toBe(107.0);
    expect(cont.realizedRMultipleNet).toBeLessThan(-1.0);
  });

  it("19. Target hit: records TARGET_HIT, barsToTarget, and positive gross/net return when price reaches configured R target", () => {
    const candles = buildPhase8TestSeries({
      impulseLen: 2,
      consLen: 4,
      consLow: 107.0,
      consHigh: 109.2,
      breakoutClose: 110.0, // Stop = 107.0, Risk = 3.0 -> 2R Target = 116.0
      postBreakoutBars: [
        { open: 110.2, high: 113.5, low: 110.0, close: 113.2 },
        { open: 113.3, high: 116.5, low: 113.0, close: 116.2 },
      ],
    });
    const res = scanSymbolChronologicalImpulseConsolidationSetups({
      symbol: "TARGETHIT",
      companyName: "Target Hit Corp",
      candles,
    });
    const cont = res.historicalSetups[0].continuation!;
    expect(cont.targetHit).toBe(true);
    expect(cont.exitReason).toBe("TARGET_HIT");
    expect(cont.barsToTarget).toBe(2);
    expect(cont.exitPrice).toBe(116.0);
    expect(cont.reached2RBeforeStop).toBe(true);
    expect(cont.netReturnPct).toBeGreaterThan(0);
  });

  it("20. Duplicate signal prevention: prevents repeated entries from the same consolidation base", () => {
    const candles = buildPhase8TestSeries({
      impulseLen: 2,
      consLen: 4,
      consLow: 107.0,
      consHigh: 109.2,
      breakoutClose: 110.0,
      postBreakoutBars: [
        { open: 110.1, high: 112.0, low: 109.8, close: 111.5 },
        { open: 111.5, high: 113.0, low: 111.0, close: 112.5 },
      ],
    });
    const res = scanSymbolChronologicalImpulseConsolidationSetups({
      symbol: "NODUPBASE",
      companyName: "No Duplicate Base Corp",
      candles,
    });
    const confirmedCount = res.historicalSetups.filter(
      (s) => s.breakout.confirmed
    ).length;
    expect(confirmedCount).toBe(1);
  });

  it("21. Look-ahead bias prevention: signal generation at bar T produces identical impulse, consolidation, and breakout confirmation regardless of future bars after T", () => {
    const seriesWithRallyAfter = buildPhase8TestSeries({
      impulseLen: 2,
      consLen: 4,
      breakoutClose: 110.2,
      postBreakoutBars: [
        { open: 110.2, high: 125.0, low: 110.0, close: 124.0 },
      ],
    });
    const seriesWithCrashAfter = buildPhase8TestSeries({
      impulseLen: 2,
      consLen: 4,
      breakoutClose: 110.2,
      postBreakoutBars: [
        { open: 110.2, high: 110.3, low: 85.0, close: 86.0 },
      ],
    });

    const runRally = scanSymbolChronologicalImpulseConsolidationSetups({
      symbol: "LOOKAHEAD",
      companyName: "Lookahead Test",
      candles: seriesWithRallyAfter,
    });
    const runCrash = scanSymbolChronologicalImpulseConsolidationSetups({
      symbol: "LOOKAHEAD",
      companyName: "Lookahead Test",
      candles: seriesWithCrashAfter,
    });

    // Signal detection at breakout candle T must be 100% identical (zero future candle leakage into signal detection!)
    expect(runRally.historicalSetups[0].signalTimestampIst).toBe(
      runCrash.historicalSetups[0].signalTimestampIst
    );
    expect(runRally.historicalSetups[0].impulse).toEqual(
      runCrash.historicalSetups[0].impulse
    );
    expect(runRally.historicalSetups[0].consolidation).toEqual(
      runCrash.historicalSetups[0].consolidation
    );
    expect(runRally.historicalSetups[0].breakout).toEqual(
      runCrash.historicalSetups[0].breakout
    );
  });

  it("22. Chronological walk-forward validation: partitions trades into strictly chronological non-overlapping TRAIN, VALIDATION, and OUT_OF_SAMPLE_TEST periods without shuffling", () => {
    const reportPath = path.resolve(
      process.cwd(),
      "data/research/phase8_impulse_consolidation_research.json"
    );
    expect(fs.existsSync(reportPath)).toBe(true);
    const report = JSON.parse(fs.readFileSync(reportPath, "utf8"));
    const wf = report.walkForwardResults;
    expect(wf).toHaveLength(3);
    expect(wf[0].periodType).toBe("TRAIN");
    expect(wf[1].periodType).toBe("VALIDATION");
    expect(wf[2].periodType).toBe("OUT_OF_SAMPLE_TEST");

    // Chronological ordering: Train end <= Validation start <= Validation end <= Test start
    expect(wf[0].endTimestampIst <= wf[1].startTimestampIst).toBe(true);
    expect(wf[1].endTimestampIst <= wf[2].startTimestampIst).toBe(true);
  });

  it("23. Missing historical data: cleanly reports symbols with < 25 completed 4H bars as INSUFFICIENT_DATA without fabricating bars or scores", () => {
    const shortCandles = buildPhase8TestSeries({
      impulseLen: 2,
      consLen: 4,
    }).slice(0, 10);
    const res = scanSymbolChronologicalImpulseConsolidationSetups({
      symbol: "MISSINGHIST",
      companyName: "Missing History Ltd",
      candles: shortCandles,
    });
    expect(res.historicalSetups).toHaveLength(0);
    expect(res.latestSnapshotSetup).toBeNull();

    const emptyMetrics = computePatternPerformanceMetrics({
      variantId: "EMPTY_TEST",
      label: "Empty Test",
      description: "Empty sample test",
      setups: [],
    });
    expect(emptyMetrics.sampleSize).toBe(0);
    expect(emptyMetrics.sampleSufficiency).toBe("INSUFFICIENT_SAMPLE");
    expect(emptyMetrics.patternQualityClassification).toBe("INSUFFICIENT_DATA");
  });

  it("24. J&KBANK Phase 7 & Phase 8 regression: J&KBANK (range 14.11%, tier NONE, 4H Priority 30, AI Conviction null, UNVERIFIED) remains strictly blocked with INVALID_CONSOLIDATION", async () => {
    const reportPath = path.resolve(
      process.cwd(),
      "data/research/phase8_impulse_consolidation_research.json"
    );
    const report = JSON.parse(fs.readFileSync(reportPath, "utf8"));
    expect(report.jkBankRegressionAudit.symbol).toBe("J&KBANK");
    expect(report.jkBankRegressionAudit.consolidationRangePct).toBe(14.11);
    expect(report.jkBankRegressionAudit.consolidationTier).toBe("NONE");
    expect(report.jkBankRegressionAudit.aiConvictionScore).toBeNull();
    expect(report.jkBankRegressionAudit.strategy03Priority4hScore).toBe(30);
    expect(report.jkBankRegressionAudit.verificationStatus).toBe("UNVERIFIED");
    expect(report.jkBankRegressionAudit.rejectionReason).toBe(
      "INVALID_CONSOLIDATION"
    );
    expect(report.jkBankRegressionAudit.blockedInPhase7).toBe(true);
    expect(report.jkBankRegressionAudit.blockedInPhase8).toBe(true);

    // Also verify live Data Bridge still blocks J&KBANK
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

  it("25. Paper trading disabled: AI_BREAKOUT_AUTO_PAPER_ENABLED remains false and 0 paper trades are auto-activated", async () => {
    const store = new InMemoryAIBreakoutStore();
    const engine = new AIBreakoutLifecycleEngine({ store });
    const state = await engine.getFullPipelineState();
    expect(state.config.autoPaperEnabled).toBe(false);
    expect(state.config.approvalLocked).toBe(true);
    expect(state.trades).toHaveLength(0);

    const reportPath = path.resolve(
      process.cwd(),
      "data/research/phase8_impulse_consolidation_research.json"
    );
    const report = JSON.parse(fs.readFileSync(reportPath, "utf8"));
    expect(report.automationSafety.autoPaperEnabled).toBe(false);
    expect(report.automationSafety.productionFiltersModified).toBe(false);
  });

  it("26. Live trading disabled: LIVE_TRADING and BROKER_EXECUTION remain permanently false across engine, safety lock, and risk controller", async () => {
    const store = new InMemoryAIBreakoutStore();
    const engine = new AIBreakoutLifecycleEngine({ store });
    const state = await engine.getFullPipelineState();
    expect(state.config.liveTradingEnabled).toBe(false);
    expect(state.config.brokerExecutionEnabled).toBe(false);

    const safetyLock = new BrokerSafetyLock();
    expect(safetyLock.isLiveTrading()).toBe(false);
    expect(safetyLock.isBrokerExecutionEnabled()).toBe(false);
    expect(dailyRiskController.getState().isTradeLocked).toBe(false);

    const rtCost = calculateRoundTripTradingCostPct(
      DEFAULT_REALISTIC_TRADING_COST_CONFIG
    );
    expect(rtCost).toBeGreaterThan(0.4);
    expect(rtCost).toBeLessThan(0.5);
  });
});

