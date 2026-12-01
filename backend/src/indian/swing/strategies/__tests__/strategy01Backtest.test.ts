import { describe, expect, it } from "vitest";
import { detectImpulseConsolidationDojiSetup, type StrategyCandle } from "../ImpulseConsolidationDojiStrategy";
import {
  runStrategy01HistoricalBacktest,
  Strategy01PaperJournal,
} from "../Strategy01Backtester";

const BASE_TS = Date.parse("2026-01-01T09:15:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;

function makeBreakoutSeries(postOutcome: "TARGET" | "GAP_SL"): StrategyCandle[] {
  const candles: StrategyCandle[] = [];
  for (let i = 0; i < 40; i++) {
    const mid = 1000 + (i % 2 === 0 ? 3 : -3);
    candles.push({
      time: BASE_TS + i * DAY_MS,
      open: mid - 4,
      high: mid + 7.5,
      low: mid - 7.5,
      close: mid + 4,
      volume: 100_000,
    });
  }
  let p = 1004;
  for (let i = 0; i < 3; i++) {
    candles.push({
      time: BASE_TS + (40 + i) * DAY_MS,
      open: p,
      high: p + 14,
      low: p - 2,
      close: p + 12,
      volume: 260_000,
    });
    p += 12;
  }
  const boxMid = p;
  for (let i = 0; i < 10; i++) {
    const range = 9.6;
    const body = i === 9 ? range * 0.08 : range * 0.45;
    candles.push({
      time: BASE_TS + (43 + i) * DAY_MS,
      open: boxMid - body / 2,
      high: boxMid + range / 2,
      low: boxMid - range / 2,
      close: boxMid + body / 2,
      volume: 55_000,
    });
  }
  // Breakout candle at index 53
  candles.push({
    time: BASE_TS + 53 * DAY_MS,
    open: boxMid + 1,
    high: boxMid + 13.5,
    low: boxMid - 0.5,
    close: boxMid + 12,
    volume: 210_000,
  });

  // Entry bar (index 54)
  candles.push({
    time: BASE_TS + 54 * DAY_MS,
    open: boxMid + 13,
    high: boxMid + 18,
    low: boxMid + 10,
    close: boxMid + 16,
    volume: 150_000,
  });

  // Outcome bar (index 55)
  if (postOutcome === "TARGET") {
    candles.push({
      time: BASE_TS + 55 * DAY_MS,
      open: boxMid + 16,
      high: boxMid + 110,
      low: boxMid + 15,
      close: boxMid + 100,
      volume: 180_000,
    });
  } else {
    candles.push({
      time: BASE_TS + 55 * DAY_MS,
      open: boxMid - 30, // Gap down through SL
      high: boxMid - 28,
      low: boxMid - 35,
      close: boxMid - 32,
      volume: 220_000,
    });
  }
  return candles;
}

describe("Phase 2.1 — Strategy 01 Historical Backtester & Paper Journal", () => {
  it("1. Prevents look-ahead bias, enters on next-bar open, and deducts realistic charges & slippage", () => {
    const targetCandles = makeBreakoutSeries("TARGET");
    const gapCandles = makeBreakoutSeries("GAP_SL");

    // Signal at index 53 must be identical regardless of future bars 54..55
    const s1 = detectImpulseConsolidationDojiSetup({
      symbol: "TEST",
      candles: targetCandles.slice(0, 54),
      nowMs: targetCandles[53].time + 60_000,
    });
    const s2 = detectImpulseConsolidationDojiSetup({
      symbol: "TEST",
      candles: gapCandles.slice(0, 54),
      nowMs: gapCandles[53].time + 60_000,
    });
    expect(s1.signal?.entryPrice).toBe(s2.signal?.entryPrice);

    const resTarget = runStrategy01HistoricalBacktest({
      datasets: [{ symbol: "TEST", marketCapCategory: "MID_CAP", candles: targetCandles }],
    });
    expect(resTarget.tradesExecuted).toBe(1);
    expect(resTarget.trades[0].exitReason).toBe("TARGET_HIT");
    expect(resTarget.trades[0].chargesAndSlippageInr).toBeGreaterThan(0);
    expect(resTarget.trades[0].netPnlInr).toBeLessThan(resTarget.trades[0].grossPnlInr);
    expect(resTarget.overall.winRatePct).toBe(100);
  });

  it("2. Models gap-through-SL realistically at worse open price", () => {
    const gapCandles = makeBreakoutSeries("GAP_SL");
    const resGap = runStrategy01HistoricalBacktest({
      datasets: [{ symbol: "GAPCO", marketCapCategory: "SMALL_CAP", candles: gapCandles }],
    });
    expect(resGap.tradesExecuted).toBe(1);
    expect(resGap.trades[0].exitReason).toBe("GAP_STOP_OUT");
    expect(resGap.trades[0].exitPrice).toBeLessThan(resGap.trades[0].stopLossPrice);
    expect(resGap.trades[0].netPnlInr).toBeLessThan(0);
    expect(resGap.byMarketCap.SMALL_CAP.losingTrades).toBe(1);
  });

  it("3. Paper journal records ENTER, WAIT, REJECT, and MISSED setups", () => {
    const candles = makeBreakoutSeries("TARGET").slice(0, 54);
    const sig = detectImpulseConsolidationDojiSetup({
      symbol: "HAL",
      candles,
      nowMs: candles[53].time + 60_000,
    }).signal!;

    const journal = new Strategy01PaperJournal();
    const e1 = journal.recordSignalEvaluation({
      signal: sig,
      higherTimeframeTrend: "BULLISH",
    });
    const e2 = journal.recordSignalEvaluation({
      signal: sig,
      higherTimeframeTrend: "BEARISH",
    });
    const e3 = journal.recordSignalEvaluation({
      signal: sig,
      newsItems: [
        {
          headline: "Adverse regulatory action",
          publishedAtIso: new Date().toISOString(),
          sentiment: "ADVERSE_CATALYST",
          isHighImpactAdverse: true,
        },
      ],
    });
    const e4 = journal.recordSignalEvaluation({
      signal: sig,
      riskAllowed: false,
      riskRejectionReason: "Daily max trades reached",
    });

    expect(e1.status).toBe("FILLED_PAPER");
    expect(e2.status).toBe("WAITING");
    expect(e3.status).toBe("REJECTED_BY_AI");
    expect(e4.status).toBe("MISSED_OR_RISK_BLOCKED");
    expect(journal.getEntries().length).toBe(4);
  });
});
