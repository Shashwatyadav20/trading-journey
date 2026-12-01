import { describe, it, expect } from "vitest";
import {
  DEFAULT_IMPULSE_CONSOLIDATION_DOJI_CONFIG,
  type StrategyCandle,
} from "../../../strategies/ImpulseConsolidationDojiStrategy";
import {
  STRATEGY01_RESEARCH_BASELINE_8,
  STRATEGY01_RESEARCH_MIN_BOX_5,
  RESEARCH_SAFETY_FLAGS,
  assertOnlyMinConsolidationDiffers,
} from "../strategy01ResearchConfig";
import {
  runStrategy01ResearchBacktest,
  type ResearchStockDataset,
} from "../Strategy01ResearchBacktester";

const BASE_TS = Date.UTC(2024, 0, 1, 10, 0, 0);
const DAY_MS = 24 * 60 * 60 * 1000;

function makeDeterministic5CandleSetup(boxMid = 1000): StrategyCandle[] {
  const candles: StrategyCandle[] = [];
  for (let i = 0; i < 40; i++) {
    candles.push({
      time: BASE_TS + i * DAY_MS,
      open: boxMid - 2,
      high: boxMid + 2,
      low: boxMid - 4,
      close: boxMid,
      volume: 100_000,
    });
  }
  // 3-candle impulse
  for (let i = 40; i < 43; i++) {
    const base = boxMid + (i - 40) * 14;
    candles.push({
      time: BASE_TS + i * DAY_MS,
      open: base,
      high: base + 14,
      low: base - 1,
      close: base + 12,
      volume: 260_000,
    });
  }
  // 4 tight consolidation bars + 1 Doji = 5 bars total (< 8 baseline, == 5 experimental)
  for (let i = 43; i < 47; i++) {
    candles.push({
      time: BASE_TS + i * DAY_MS,
      open: boxMid + 38,
      high: boxMid + 42,
      low: boxMid + 34,
      close: boxMid + 39,
      volume: 55_000,
    });
  }
  // Doji
  candles.push({
    time: BASE_TS + 47 * DAY_MS,
    open: boxMid + 39,
    high: boxMid + 42,
    low: boxMid + 35,
    close: boxMid + 39.2,
    volume: 50_000,
  });
  // Breakout bar (index 48)
  candles.push({
    time: BASE_TS + 48 * DAY_MS,
    open: boxMid + 39.5,
    high: boxMid + 47,
    low: boxMid + 39,
    close: boxMid + 46,
    volume: 200_000,
  });
  // Entry bar (index 49)
  candles.push({
    time: BASE_TS + 49 * DAY_MS,
    open: boxMid + 46.5,
    high: boxMid + 50,
    low: boxMid + 45,
    close: boxMid + 48,
    volume: 150_000,
  });
  // Outcome bar hitting target (index 50)
  candles.push({
    time: BASE_TS + 50 * DAY_MS,
    open: boxMid + 48,
    high: boxMid + 120,
    low: boxMid + 47,
    close: boxMid + 115,
    volume: 180_000,
  });
  return candles;
}

describe("Phase 5.5 — Strategy 01 Isolated Research Validation", () => {
  it("1. Preserves baseline config unchanged and proves only minConsolidationCandles differs", () => {
    expect(STRATEGY01_RESEARCH_BASELINE_8).toEqual(DEFAULT_IMPULSE_CONSOLIDATION_DOJI_CONFIG);
    expect(STRATEGY01_RESEARCH_BASELINE_8.minConsolidationCandles).toBe(8);
    expect(STRATEGY01_RESEARCH_MIN_BOX_5.minConsolidationCandles).toBe(5);
    expect(() =>
      assertOnlyMinConsolidationDiffers(
        STRATEGY01_RESEARCH_BASELINE_8,
        STRATEGY01_RESEARCH_MIN_BOX_5
      )
    ).not.toThrow();

    expect(RESEARCH_SAFETY_FLAGS.RESEARCH_ONLY).toBe(true);
    expect(RESEARCH_SAFETY_FLAGS.CAN_ACTIVATE_PRODUCTION).toBe(false);
    expect(RESEARCH_SAFETY_FLAGS.LIVE_TRADING).toBe(false);
    expect(RESEARCH_SAFETY_FLAGS.BROKER_EXECUTION_ENABLED).toBe(false);
  });

  it("2. Produces identical reproducible results and enforces no duplicate entries", () => {
    const ds: ResearchStockDataset[] = [
      { symbol: "TEST5", capCategory: "MID_CAP", candles: makeDeterministic5CandleSetup() },
    ];
    const rBase = runStrategy01ResearchBacktest({
      variantName: "Base8",
      datasets: ds,
      config: STRATEGY01_RESEARCH_BASELINE_8,
    });
    expect(rBase.executedTrades).toBe(0); // 5-candle box rejected by 8-candle baseline

    const rExp1 = runStrategy01ResearchBacktest({
      variantName: "Exp5",
      datasets: ds,
      config: STRATEGY01_RESEARCH_MIN_BOX_5,
    });
    const rExp2 = runStrategy01ResearchBacktest({
      variantName: "Exp5",
      datasets: ds,
      config: STRATEGY01_RESEARCH_MIN_BOX_5,
    });
    expect(rExp1.executedTrades).toBe(1);
    expect(rExp1.trades[0].exitReason).toBe("TARGET_HIT");
    expect(rExp1.trades[0].netPnlInr).toBeLessThan(rExp1.trades[0].grossPnlInr);
    expect(rExp1.overall).toEqual(rExp2.overall);
  });

  it("3. Enforces conservative SL-before-target ordering and chronological walk-forward splits", () => {
    const candles = makeDeterministic5CandleSetup();
    // Replace outcome bar (index 50) so BOTH SL and target are touched -> SL must win
    candles[50] = {
      time: BASE_TS + 50 * DAY_MS,
      open: 1048,
      high: 1150,
      low: 1000, // well below SL
      close: 1140,
      volume: 180_000,
    };
    const res = runStrategy01ResearchBacktest({
      variantName: "ConservativeSL",
      datasets: [{ symbol: "TESTSL", capCategory: "LARGE_CAP", candles }],
      config: STRATEGY01_RESEARCH_MIN_BOX_5,
    });
    expect(res.executedTrades).toBe(1);
    expect(res.trades[0].exitReason).toBe("SL_HIT");
    expect(res.trades[0].netPnlInr).toBeLessThan(0);

    // Chronological walk-forward split verification with 9 synthetic symbols
    const multi: ResearchStockDataset[] = Array.from({ length: 9 }, (_, idx) => ({
      symbol: `SYM${idx}`,
      capCategory: "SMALL_CAP",
      candles: makeDeterministic5CandleSetup().map((c) => ({
        ...c,
        time: c.time + idx * 100 * DAY_MS,
      })),
    }));
    const wfRes = runStrategy01ResearchBacktest({
      variantName: "WFTest",
      datasets: multi,
      config: STRATEGY01_RESEARCH_MIN_BOX_5,
    });
    expect(wfRes.executedTrades).toBe(9);
    expect(wfRes.walkForward).toHaveLength(3);
    expect(wfRes.walkForward[0].endDate! <= wfRes.walkForward[1].startDate!).toBe(true);
    expect(wfRes.walkForward[1].endDate! <= wfRes.walkForward[2].startDate!).toBe(true);
  });
});

