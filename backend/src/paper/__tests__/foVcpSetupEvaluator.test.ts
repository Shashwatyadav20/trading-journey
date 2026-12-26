import { describe, expect, it } from "vitest";
import {
  FO_HEDGE_CHECKLIST_SAFETY_INVARIANTS,
  evaluateFoHedgeChecklist,
  evaluateVcpSetup,
  type FOVcpDailyBar,
} from "../../../../lib/indian/foHedgeChecklistEngine";

function makeBar(
  idx: number,
  open: number,
  high: number,
  low: number,
  close: number,
  volume: number
): FOVcpDailyBar {
  const dt = new Date(Date.UTC(2025, 0, 1 + idx));
  return {
    dateKey: dt.toISOString().slice(0, 10),
    open,
    high,
    low,
    close,
    volume,
  };
}

function interpolateSegment(
  bars: FOVcpDailyBar[],
  startPrice: number,
  endPrice: number,
  count: number,
  volume: number,
  wickPct = 0.004
): void {
  for (let i = 1; i <= count; i++) {
    const prev = bars[bars.length - 1]?.close ?? startPrice;
    const t = i / count;
    const close = Number((startPrice + (endPrice - startPrice) * t).toFixed(2));
    const hi = Number((Math.max(prev, close) * (1 + wickPct)).toFixed(2));
    const lo = Number((Math.min(prev, close) * (1 - wickPct)).toFixed(2));
    bars.push(makeBar(bars.length, prev, hi, lo, close, volume));
  }
}

/**
 * Generates a deterministic 260-bar Minervini Stage-2 uptrend ending in a
 * crisp 3-contraction VCP base (~18% -> ~10% -> ~5%) with pivot at ₹500
 * and volume dry-up over the last 5 bars.
 */
function buildReadyVcpBars(options?: {
  last5Volume?: number;
  baseVolume?: number;
  finalTrough?: number;
  finalClose?: number;
  scalePrice?: number;
}): FOVcpDailyBar[] {
  const scale = options?.scalePrice ?? 1;
  const baseVol = options?.baseVolume ?? 250_000;
  const last5Vol = options?.last5Volume ?? 95_000;
  const finalTrough = (options?.finalTrough ?? 475) * scale;
  const finalClose = (options?.finalClose ?? 491) * scale;

  const bars: FOVcpDailyBar[] = [];

  // 215 bars: steady Stage-2 uptrend from 220 -> 495 (strictly below pivot ₹500)
  const uptrendBars = 215;
  for (let i = 0; i < uptrendBars; i++) {
    const p = (220 + (275 * i) / (uptrendBars - 1)) * scale;
    const open = Number((p * 0.996).toFixed(2));
    const high = Number(Math.min(499 * scale, p * 1.006).toFixed(2));
    const low = Number((p * 0.994).toFixed(2));
    const close = Number(p.toFixed(2));
    bars.push(makeBar(i, open, high, low, close, baseVol));
  }

  // Exact left rim peak at 500 * scale
  bars[bars.length - 1] = makeBar(
    bars.length - 1,
    496 * scale,
    500 * scale,
    494 * scale,
    499 * scale,
    baseVol
  );

  // Contraction 1: 500 -> 410 (-18%), then rally back to 498 (18 bars)
  interpolateSegment(bars, 499 * scale, 410 * scale, 9, baseVol, 0.002);
  bars[bars.length - 1].low = 410 * scale;
  interpolateSegment(bars, 410 * scale, 498 * scale, 9, baseVol, 0.002);
  bars[bars.length - 1].high = 498 * scale;

  // Contraction 2: 498 -> 448 (-10.04%), then rally back to 500 (14 bars)
  interpolateSegment(bars, 498 * scale, 448 * scale, 7, baseVol, 0.002);
  bars[bars.length - 1].low = 448 * scale;
  interpolateSegment(bars, 448 * scale, 500 * scale, 7, baseVol, 0.002);
  bars[bars.length - 1].high = 500 * scale;

  // Contraction 3: 500 -> 475 (-5.0%), then tighten near pivot at ~491 (13 bars)
  interpolateSegment(bars, 500 * scale, finalTrough, 8, baseVol, 0.002);
  bars[bars.length - 1].low = finalTrough;
  interpolateSegment(bars, finalTrough, finalClose, 5, last5Vol, 0.002);

  // Ensure no synthetic bar wick exceeds the exact ₹500 pivot
  for (const b of bars) {
    if (b.high > 500 * scale) b.high = 500 * scale;
  }

  return bars;
}

describe("NSE VCP READY setup evaluator (evaluateVcpSetup)", () => {
  it("classifies a clean Stage-2 tightening 3-contraction VCP near pivot with dry-up volume as READY", () => {
    const bars = buildReadyVcpBars();
    const res = evaluateVcpSetup(bars);

    expect(bars.length).toBe(260);
    expect(res.passedLiquidityHistory).toBe(true);
    expect(res.passedTrendTemplate).toBe(true);
    expect(res.passedContractions).toBe(true);
    expect(res.passedVolumeDryup).toBe(true);
    expect(res.contractionsPct.length).toBe(3);
    expect(res.contractionShrinkRatios.every((r) => r <= 0.8)).toBe(true);
    expect(res.finalContractionPct).not.toBeNull();
    expect(res.finalContractionPct!).toBeLessThanOrEqual(8.0);
    expect(res.pivot).toBe(500);
    expect(res.distanceBelowPivotPct).toBeGreaterThanOrEqual(0);
    expect(res.distanceBelowPivotPct).toBeLessThanOrEqual(5.0);
    expect(res.volumeDryupRatio).not.toBeNull();
    expect(res.volumeDryupRatio!).toBeLessThan(1.0);
    expect(res.vcpStage).toBe("READY");
    expect(res.vcpScore).toBeGreaterThanOrEqual(85);
    expect(res.safetyInvariants).toEqual(FO_HEDGE_CHECKLIST_SAFETY_INVARIANTS);
  });

  it("classifies a fresh close 1-5% above pivot as BREAKOUT using the prior base pivot & dry-up", () => {
    const bars = buildReadyVcpBars();
    bars.push(makeBar(bars.length, 492, 514, 491, 512.5, 650_000)); // +2.5% above ₹500

    const res = evaluateVcpSetup(bars);

    expect(res.vcpStage).toBe("BREAKOUT");
    expect(res.pivot).toBe(500);
    expect(res.distanceBelowPivotPct).toBe(-2.5);
    expect(res.passedVolumeDryup).toBe(true);
    expect(res.breakoutVolumeRatio).toBeGreaterThan(1.5);
    expect(res.vcpScore).toBeGreaterThanOrEqual(80);
  });

  it("classifies a move > 5% above pivot as EXTENDED", () => {
    const bars = buildReadyVcpBars();
    bars.push(makeBar(bars.length, 492, 528, 491, 526, 600_000));
    bars.push(makeBar(bars.length, 526, 548, 524, 545, 580_000)); // +9.0% above ₹500

    const res = evaluateVcpSetup(bars);

    expect(res.vcpStage).toBe("EXTENDED");
    expect(res.pivot).toBe(500);
    expect(res.distanceBelowPivotPct).toBe(-9);
  });

  it("classifies < 250 daily bars as REJECTED", () => {
    const bars = buildReadyVcpBars().slice(-180);
    const res = evaluateVcpSetup(bars);

    expect(res.vcpStage).toBe("REJECTED");
    expect(res.passedLiquidityHistory).toBe(false);
    expect(res.vcpScore).toBeLessThanOrEqual(35);
    expect(res.reasons.some((r) => r.includes("250"))).toBe(true);
  });

  it("classifies penny stocks (< ₹20) as REJECTED", () => {
    const bars = buildReadyVcpBars({ scalePrice: 0.03, baseVolume: 50_000_000, last5Volume: 20_000_000 });
    const res = evaluateVcpSetup(bars);

    expect(res.vcpStage).toBe("REJECTED");
    expect(res.passedLiquidityHistory).toBe(false);
    expect(res.reasons.some((r) => r.includes("₹20"))).toBe(true);
  });

  it("classifies illiquid stocks (20d avg value < ₹2 Cr) as REJECTED", () => {
    const bars = buildReadyVcpBars({ baseVolume: 20_000, last5Volume: 10_000 });
    const res = evaluateVcpSetup(bars);

    expect(res.vcpStage).toBe("REJECTED");
    expect(res.passedLiquidityHistory).toBe(false);
    expect(res.avgValue20dCr!).toBeLessThan(2.0);
  });

  it("classifies a broken Minervini trend template (downtrend) as REJECTED", () => {
    const bars: FOVcpDailyBar[] = [];
    for (let i = 0; i < 260; i++) {
      const p = 600 - i * 1.1;
      bars.push(makeBar(i, p * 1.005, p * 1.01, p * 0.99, p, 300_000));
    }
    const res = evaluateVcpSetup(bars);

    expect(res.passedLiquidityHistory).toBe(true);
    expect(res.passedTrendTemplate).toBe(false);
    expect(res.vcpStage).toBe("REJECTED");
    expect(res.vcpScore).toBeLessThanOrEqual(35);
  });

  it("classifies Stage-2 base without volume dry-up or with wide final contraction as FORMING", () => {
    const loudVolBars = buildReadyVcpBars({ baseVolume: 250_000, last5Volume: 420_000 });
    const loudRes = evaluateVcpSetup(loudVolBars);
    expect(loudRes.vcpStage).toBe("FORMING");
    expect(loudRes.passedVolumeDryup).toBe(false);

    const wideFinalBars = buildReadyVcpBars({ finalTrough: 452, finalClose: 482 });
    const wideRes = evaluateVcpSetup(wideFinalBars);
    expect(wideRes.vcpStage).toBe("FORMING");
    expect(wideRes.finalContractionPct!).toBeGreaterThan(8.0);
  });

  it("classifies a breakdown below the final contraction low as INVALIDATED", () => {
    const bars = buildReadyVcpBars({ finalTrough: 475, finalClose: 491 });
    bars.push(makeBar(bars.length, 488, 489, 463, 465, 500_000)); // below 475 * 0.99 = 470.25

    const res = evaluateVcpSetup(bars);
    expect(res.vcpStage).toBe("INVALIDATED");
    expect(res.vcpScore).toBeLessThanOrEqual(40);
  });

  it("keeps FO_HEDGE_CHECKLIST 6/7 Stock Gate score, hard vetoes, and paper-only invariants untouched", () => {
    const evalRes = evaluateFoHedgeChecklist({
      market: {
        direction: "LONG",
        niftyDailyClose: 25200,
        nifty50Dma: 24700,
        nifty200Dma: 23500,
        weeklyStructure: "HH_HL",
        fiiCashNetCr: 1500,
        fiiIndexFuturesNetCr: 800,
      },
      stock: {
        symbol: "RELIANCE",
        direction: "LONG",
        spotPrice: 500,
        dma50: 475,
        dma200: 430,
        stockReturn1MPct: 6,
        niftyReturn1MPct: 2,
        stockReturn3MPct: 14,
        niftyReturn3MPct: 5,
        currentVolume: 2_000_000,
        avgVolume20d: 1_000_000,
        rsi14: 61,
        optionOpenInterest: 50_000,
        bidAskSpreadPct: 0.12,
        hasEarningsOrEventInHoldingWindow: true, // HARD VETO
        entryPrice: 500,
        stopLossPrice: 490,
        targetPrice: 515, // R:R = 1.5 < 2.0 -> HARD VETO
      },
      hedge: {
        indiaVix: 13.5,
        portfolioValueInr: 2_500_000,
        portfolioBeta: 1.0,
        indexSpotPrice: 25200,
        indexLotSize: 75,
      },
      risk: {
        accountCapitalInr: 2_500_000,
        maxRiskInr: 15_000,
        instrumentType: "STOCK",
        daysToExpiry: 15,
        holdingDaysPlanned: 5,
      },
      journalEntries: [],
    });

    expect(evalRes.stockGate.score).toBe(5);
    expect(evalRes.stockGate.passed).toBe(false);
    expect(evalRes.stockGate.hardVetoes).toContain("HARD_VETO_EVENT_IN_HOLDING_WINDOW");
    expect(evalRes.stockGate.hardVetoes).toContain("HARD_VETO_RR_BELOW_1_TO_2");
    expect(evalRes.safetyInvariants).toEqual({
      liveTrading: false,
      brokerExecution: false,
      realBrokerOrders: 0,
      paperTradingOnly: true,
    });
  });
});
