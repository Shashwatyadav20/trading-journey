import { describe, expect, it } from "vitest";
import { DailyRiskController } from "../../../risk/DailyRiskController";
import { PaperBrokerAdapter } from "../../../broker/PaperBrokerAdapter";
import {
  detectImpulseConsolidationDojiSetup,
  type StrategyCandle,
} from "../ImpulseConsolidationDojiStrategy";
import {
  calculateStrategy01PositionSize,
  SwingStrategy01Pipeline,
} from "../SwingStrategy01Pipeline";

const BASE_TS = Date.parse("2026-10-01T09:15:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;

function buildSyntheticSetup(opts?: {
  direction?: "LONG" | "SHORT";
  impulseVolMultiplier?: number;
  consolidationCount?: number;
  boxHeightPoints?: number;
  dojiBodyToRange?: number;
  breakoutVolMultiplier?: number;
  breakoutCloseOverride?: number;
  breakoutHighOverride?: number;
  breakoutLowOverride?: number;
  breakoutOpenOverride?: number;
  latestAgeMs?: number;
}): { candles: StrategyCandle[]; niftyCandles: StrategyCandle[]; nowMs: number } {
  const direction = opts?.direction ?? "LONG";
  const impVolMult = opts?.impulseVolMultiplier ?? 2.6;
  const boxLen = opts?.consolidationCount ?? 10;
  const boxHeight = opts?.boxHeightPoints ?? 12; // ~0.8x ATR14 (ATR ~ 15)
  const dojiBodyRatio = opts?.dojiBodyToRange ?? 0.08;
  const boVolMult = opts?.breakoutVolMultiplier ?? 2.1;
  const baseVol = 100_000;

  const candles: StrategyCandle[] = [];
  // 1. 40 baseline candles around 1000 with ~15 daily range (ATR14 ~ 15)
  for (let i = 0; i < 40; i++) {
    const mid = 1000 + (i % 2 === 0 ? 3 : -3);
    candles.push({
      time: BASE_TS + i * DAY_MS,
      open: mid - 4,
      high: mid + 7.5,
      low: mid - 7.5,
      close: mid + 4,
      volume: baseVol,
    });
  }

  // 2. 3-candle directional impulse (> 1.5x ATR14 = 22.5 pts, vol >= 2x)
  let cursorPrice = 1004;
  for (let i = 0; i < 3; i++) {
    const step = direction === "LONG" ? 12 : -12; // total 36 pts (~2.4x ATR)
    const open = cursorPrice;
    const close = open + step;
    const high = Math.max(open, close) + 2;
    const low = Math.min(open, close) - 2;
    candles.push({
      time: BASE_TS + (40 + i) * DAY_MS,
      open,
      high,
      low,
      close,
      volume: baseVol * impVolMult,
    });
    cursorPrice = close;
  }

  // 3. Tight consolidation box (boxLen candles, contracted volume < 0.8x)
  const boxMid = cursorPrice;
  const boxHigh = boxMid + boxHeight / 2;
  const boxLow = boxMid - boxHeight / 2;
  for (let i = 0; i < boxLen; i++) {
    const isFinalDoji = i === boxLen - 1;
    const range = boxHeight * 0.8;
    const body = isFinalDoji ? range * dojiBodyRatio : range * 0.45;
    const open = boxMid - body / 2;
    const close = boxMid + body / 2;
    candles.push({
      time: BASE_TS + (43 + i) * DAY_MS,
      open,
      high: Math.min(boxHigh, boxMid + range / 2),
      low: Math.max(boxLow, boxMid - range / 2),
      close,
      volume: baseVol * 0.55,
    });
  }

  // 4. Breakout candle
  const boTs = BASE_TS + (43 + boxLen) * DAY_MS;
  const defaultOpen = direction === "LONG" ? boxMid + 1 : boxMid - 1;
  const defaultClose = direction === "LONG" ? boxHigh + 6 : boxLow - 6;
  const open = opts?.breakoutOpenOverride ?? defaultOpen;
  const close = opts?.breakoutCloseOverride ?? defaultClose;
  const high =
    opts?.breakoutHighOverride ??
    (direction === "LONG" ? close + 1.5 : Math.max(open, close) + 1.5);
  const low =
    opts?.breakoutLowOverride ??
    (direction === "LONG" ? Math.min(open, close) - 1.5 : close - 1.5);

  candles.push({
    time: boTs,
    open,
    high,
    low,
    close,
    volume: baseVol * boVolMult,
  });

  // Benchmark NIFTY series aligned with direction
  const niftyCandles: StrategyCandle[] = candles.map((c, idx) => {
    const drift = direction === "LONG" ? idx * 5 : -idx * 5;
    const p = 24000 + drift;
    return {
      time: c.time,
      open: p - 20,
      high: p + 40,
      low: p - 40,
      close: p,
      volume: 1_000_000,
    };
  });

  const nowMs = boTs + (opts?.latestAgeMs ?? 60 * 60 * 1000);
  return { candles, niftyCandles, nowMs };
}

describe("Swing Strategy 01 — High Volume Impulse Consolidation Doji Breakout", () => {
  it("1. Detects valid bullish LONG breakout with >=10 consolidation candles and Doji", () => {
    const { candles, niftyCandles, nowMs } = buildSyntheticSetup({ direction: "LONG" });
    const res = detectImpulseConsolidationDojiSetup({
      symbol: "HAL",
      candles,
      niftyCandles,
      nowMs,
    });
    expect(res.status).toBe("SIGNAL");
    expect(res.signal?.direction).toBe("LONG");
    expect(res.signal?.consolidation.candleCount).toBeGreaterThanOrEqual(10);
    expect(res.signal?.doji.isStrictDoji).toBe(true);
    expect(res.signal?.impulse.peakVolumeMultiple).toBeGreaterThanOrEqual(2.0);
    expect(res.signal?.breakout.volumeMultiple).toBeGreaterThanOrEqual(1.5);
    expect(res.signal?.marketContext.alignedWithNifty).toBe(true);
  });

  it("2. Detects valid bearish SHORT breakout symmetrically", () => {
    const { candles, niftyCandles, nowMs } = buildSyntheticSetup({ direction: "SHORT" });
    const res = detectImpulseConsolidationDojiSetup({
      symbol: "VEDL",
      candles,
      niftyCandles,
      nowMs,
    });
    expect(res.status).toBe("SIGNAL");
    expect(res.signal?.direction).toBe("SHORT");
    expect(res.signal?.stopLossPrice).toBeGreaterThan(res.signal!.entryPrice);
    expect(res.signal?.targetPrice).toBeLessThan(res.signal!.entryPrice);
  });

  it("3. Rejects setup with insufficient impulse volume (< 2x VolSMA20)", () => {
    const { candles, niftyCandles, nowMs } = buildSyntheticSetup({
      impulseVolMultiplier: 1.2,
    });
    const res = detectImpulseConsolidationDojiSetup({
      symbol: "TCS",
      candles,
      niftyCandles,
      nowMs,
    });
    expect(res.status).toBe("NO_SIGNAL");
    expect(res.rejectionReasons.some((r) => r.includes("impulse volume"))).toBe(true);
  });

  it("4. Rejects setup with insufficient consolidation candles (< 8)", () => {
    const { candles, niftyCandles, nowMs } = buildSyntheticSetup({
      consolidationCount: 5,
    });
    const res = detectImpulseConsolidationDojiSetup({
      symbol: "BEL",
      candles,
      niftyCandles,
      nowMs,
    });
    expect(res.status).toBe("NO_SIGNAL");
  });

  it("5. Rejects wide consolidation box (> 2.0x ATR14)", () => {
    const { candles, niftyCandles, nowMs } = buildSyntheticSetup({
      boxHeightPoints: 65,
    });
    const res = detectImpulseConsolidationDojiSetup({
      symbol: "TRENT",
      candles,
      niftyCandles,
      nowMs,
    });
    expect(res.status).toBe("NO_SIGNAL");
    expect(res.rejectionReasons.some((r) => r.includes("box height"))).toBe(true);
  });

  it("6. Rejects invalid Doji (large directional body > 0.25 of range)", () => {
    const { candles, niftyCandles, nowMs } = buildSyntheticSetup({
      dojiBodyToRange: 0.78,
    });
    const res = detectImpulseConsolidationDojiSetup({
      symbol: "INFY",
      candles,
      niftyCandles,
      nowMs,
    });
    expect(res.status).toBe("NO_SIGNAL");
    expect(res.rejectionReasons.some((r) => r.includes("Doji"))).toBe(true);
  });

  it("7. Rejects weak breakout volume (< 1.5x VolSMA20)", () => {
    const { candles, niftyCandles, nowMs } = buildSyntheticSetup({
      breakoutVolMultiplier: 1.0,
    });
    const res = detectImpulseConsolidationDojiSetup({
      symbol: "DABUR",
      candles,
      niftyCandles,
      nowMs,
    });
    expect(res.status).toBe("NO_SIGNAL");
    expect(res.rejectionReasons.some((r) => r.includes("breakout volume"))).toBe(true);
  });

  it("8. Rejects false breakout (close inside box) and excessive rejection wick", () => {
    const wickTrap = buildSyntheticSetup({
      direction: "LONG",
      breakoutOpenOverride: 1038,
      breakoutCloseOverride: 1047, // above boxHigh ~1046
      breakoutHighOverride: 1072, // huge upper rejection wick > 45%
      breakoutLowOverride: 1037,
    });
    const resWick = detectImpulseConsolidationDojiSetup({
      symbol: "POLYCAB",
      candles: wickTrap.candles,
      niftyCandles: wickTrap.niftyCandles,
      nowMs: wickTrap.nowMs,
    });
    expect(resWick.status).toBe("NO_SIGNAL");
    expect(
      resWick.rejectionReasons.some(
        (r) => r.includes("rejection wick") || r.includes("directional conviction")
      )
    ).toBe(true);
  });

  it("9. Rejects overextended breakout (> 1.25x ATR14 beyond box boundary)", () => {
    const { candles, niftyCandles, nowMs } = buildSyntheticSetup({
      direction: "LONG",
      breakoutCloseOverride: 1085,
      breakoutHighOverride: 1087,
    });
    const res = detectImpulseConsolidationDojiSetup({
      symbol: "DIXON",
      candles,
      niftyCandles,
      nowMs,
    });
    expect(res.status).toBe("NO_SIGNAL");
    expect(res.rejectionReasons.some((r) => r.includes("Overextended"))).toBe(true);
  });

  it("10. Rejects excessive open gap and stale market data", () => {
    const gapSetup = buildSyntheticSetup({
      direction: "LONG",
      breakoutOpenOverride: 1082,
      breakoutCloseOverride: 1085,
      breakoutHighOverride: 1087,
      breakoutLowOverride: 1080,
    });
    const gapRes = detectImpulseConsolidationDojiSetup({
      symbol: "COFORGE",
      candles: gapSetup.candles,
      niftyCandles: gapSetup.niftyCandles,
      nowMs: gapSetup.nowMs,
    });
    expect(gapRes.status).toBe("NO_SIGNAL");

    const staleSetup = buildSyntheticSetup({
      latestAgeMs: 14 * DAY_MS,
    });
    const staleRes = detectImpulseConsolidationDojiSetup({
      symbol: "COFORGE",
      candles: staleSetup.candles,
      nowMs: staleSetup.nowMs,
    });
    expect(staleRes.status).toBe("STALE_DATA");
  });

  it("11. Enforces AI analyst adverse-news rejection, duplicate signal prevention, and PaperBrokerAdapter execution", async () => {
    const { candles, niftyCandles, nowMs } = buildSyntheticSetup({ direction: "LONG" });
    const riskCtrl = new DailyRiskController();
    const paperBroker = new PaperBrokerAdapter();
    const pipeline = new SwingStrategy01Pipeline({
      riskController: riskCtrl,
      broker: paperBroker,
    });

    const scan = pipeline.scanSwingCandidate({
      symbol: "BANCOINDIA",
      candles,
      niftyCandles,
      nowMs,
    });
    expect(scan.status).toBe("SIGNAL");
    const sig = scan.signal!;

    // Adverse news -> AI Analyst returns REJECT
    const newsBlocked = await pipeline.evaluateAndExecutePaper({
      signal: sig,
      higherTimeframeTrend: "BULLISH",
      newsItems: [
        {
          headline: "SEBI investigation announced",
          publishedAtIso: new Date(nowMs).toISOString(),
          sentiment: "ADVERSE_CATALYST",
          isHighImpactAdverse: true,
        },
      ],
    });
    expect(newsBlocked.executed).toBe(false);
    expect(newsBlocked.verdict.verdict).toBe("REJECT");

    // Clean execution -> PaperBrokerAdapter fills order within ₹3L cap & 3% risk
    const exec1 = await pipeline.evaluateAndExecutePaper({
      signal: sig,
      higherTimeframeTrend: "BULLISH",
    });
    expect(exec1.executed).toBe(true);
    expect(exec1.executionMode).toBe("PAPER");
    expect(exec1.liveTradingEnabled).toBe(false);
    expect(exec1.brokerExecutionEnabled).toBe(false);
    expect(exec1.sizing!.deployedCapitalInr).toBeLessThanOrEqual(300_000);
    expect(exec1.sizing!.plannedRiskPct).toBeLessThanOrEqual(5);
    expect(exec1.paperOrder?.status).toBe("FILLED");

    // Duplicate signal suppressed
    const dupScan = pipeline.scanSwingCandidate({
      symbol: "BANCOINDIA",
      candles,
      niftyCandles,
      nowMs,
    });
    expect(dupScan.status).toBe("NO_SIGNAL");
    expect(dupScan.rejectionReasons[0]).toContain("Duplicate signal");
  });

  it("12. Enforces ₹3L cap, 5% max SL risk ceiling, no SL widening, and DailyRiskController lock", async () => {
    // Reject > 5% risk ceiling
    const overRisk = calculateStrategy01PositionSize({
      entryPrice: 1000,
      stopLossPrice: 970,
      direction: "LONG",
      plannedRiskPct: 6,
    });
    expect(overRisk.sizing).toBeNull();
    expect(overRisk.error).toContain("5% ceiling");

    // Reject SL widening
    const widened = calculateStrategy01PositionSize({
      entryPrice: 1000,
      stopLossPrice: 980,
      direction: "LONG",
      requestedStopLoss: 960,
    });
    expect(widened.sizing).toBeNull();
    expect(widened.error).toContain("SL widening rejected");

    // DailyRiskController lock blocks execution
    const lockedRisk = new DailyRiskController();
    lockedRisk.recordTradeClosed(-10_000); // triggers dailyLossLimit lock
    const { candles, niftyCandles, nowMs } = buildSyntheticSetup({ direction: "LONG" });
    const pipeline = new SwingStrategy01Pipeline({
      riskController: lockedRisk,
      broker: new PaperBrokerAdapter(),
    });
    const sig = pipeline.scanSwingCandidate({
      symbol: "ECLERX",
      candles,
      niftyCandles,
      nowMs,
    }).signal!;
    const blocked = await pipeline.evaluateAndExecutePaper({
      signal: sig,
      higherTimeframeTrend: "BULLISH",
    });
    expect(blocked.executed).toBe(false);
    expect(blocked.rejectionReason).toContain("Daily maximum loss limit reached");
  });
});
