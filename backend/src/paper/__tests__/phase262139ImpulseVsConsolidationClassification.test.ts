import { describe, expect, it } from "vitest";
import {
  detectStrongBullishImpulse,
  detectImpulseConsolidationAndBreakout,
} from "../../ai/breakout/AIStockPatternAndPaperTradeEngine";
import {
  selectQualifiedConsolidations,
  selectQualifiedImpulseMoves,
} from "../../../../lib/ai/aiStocksPageHelpers";
import type {
  Phase20EvaluatedStockPatternRecord,
  Phase20OhlcvCandle,
  Phase20PatternScannerSnapshot,
} from "../../../../lib/ai/aiStockPatternPhase20Types";

function makeCandle(
  idx: number,
  open: number,
  high: number,
  low: number,
  close: number,
  volume: number
): Phase20OhlcvCandle {
  const day = 8 + Math.floor(idx / 2);
  const hour = idx % 2 === 0 ? "04:00:00" : "08:00:00";
  const ts = `2026-12-${String(day).padStart(2, "0")}T${hour}.000Z`;
  return {
    timestampIso: ts,
    timestampIst: ts,
    open,
    high,
    low,
    close,
    volume,
    isComplete: true,
  };
}

describe("Phase 26.2.139 — Impulse Move vs Consolidation Classification", () => {
  it("1. Dead volume base + 2-3 full-body (>= 65%) high-volume (>= 1.8x RVOL, >= 2.5% move) green candles qualify as Impulse Move; wick-heavy / low-vol / red-ended bounces are rejected", () => {
    const base: Phase20OhlcvCandle[] = [];
    // Earlier baseline volume (120k)
    for (let i = 0; i < 4; i++) {
      base.push(makeCandle(i, 100, 101, 99, 100.2, 120_000));
    }
    // 4-bar dead/quiet volume base (75k < 1.0x older avg)
    for (let i = 4; i < 8; i++) {
      base.push(makeCandle(i, 100, 100.6, 99.6, 100.1, 75_000));
    }

    const strongBuyerCandles: Phase20OhlcvCandle[] = [
      ...base,
      // Full buyer bodies (>= 65% body, top wick <= 25%) + strong volume surge (>= 2.0x dead base, >= 1.8x peak RVOL)
      makeCandle(8, 100.1, 103.4, 100.0, 103.0, 210_000),
      makeCandle(9, 103.0, 106.4, 102.8, 106.0, 230_000),
    ];
    const highRes = detectStrongBullishImpulse({ candles: strongBuyerCandles });
    expect(highRes.detected).toBe(true);
    expect(highRes.volumeExpansionRatio).toBeGreaterThanOrEqual(1.8);
    expect(highRes.impulseMovePct).toBeGreaterThanOrEqual(2.5);

    // Wick-heavy / choppy bounce (TVSMOTOR pattern: long upper wicks, body/range < 0.65) -> REJECTED
    const wickHeavyCandles: Phase20OhlcvCandle[] = [
      ...base,
      makeCandle(8, 100.1, 106.0, 99.5, 102.5, 210_000),
      makeCandle(9, 102.5, 108.5, 102.0, 104.8, 230_000),
    ];
    expect(detectStrongBullishImpulse({ candles: wickHeavyCandles }).detected).toBe(false);

    // Followed by a red candle -> REJECTED
    const endedRedCandles: Phase20OhlcvCandle[] = [
      ...strongBuyerCandles,
      makeCandle(10, 106.0, 106.5, 104.5, 105.0, 90_000),
    ];
    expect(detectStrongBullishImpulse({ candles: endedRedCandles }).detected).toBe(false);

    // Low volume -> REJECTED
    const lowVolCandles: Phase20OhlcvCandle[] = [
      ...base,
      makeCandle(8, 100.1, 103.4, 100.0, 103.0, 90_000),
      makeCandle(9, 103.0, 106.4, 102.8, 106.0, 95_000),
    ];
    expect(detectStrongBullishImpulse({ candles: lowVolCandles }).detected).toBe(false);
  });

  it("2. Stock that surged earlier and is now consolidating sideways (LAURUSLABS/NUVOCO pattern) is classified as Consolidation, NOT Impulse Move", () => {
    const candles: Phase20OhlcvCandle[] = [];
    for (let i = 0; i < 6; i++) {
      candles.push(makeCandle(i, 500, 504, 498, 501, 100_000));
    }
    // Prior 2-bar surge with high volume
    candles.push(makeCandle(6, 501, 520, 500, 518, 250_000));
    candles.push(makeCandle(7, 518, 540, 517, 536, 260_000));
    // Followed by 4 sideways consolidating bars (LAURUSLABS / NUVOCO pattern)
    candles.push(makeCandle(8, 536, 539, 530, 533, 80_000));
    candles.push(makeCandle(9, 533, 538, 531, 535, 75_000));
    candles.push(makeCandle(10, 535, 539, 532, 534, 70_000));
    candles.push(makeCandle(11, 534, 538, 531, 535, 72_000));

    // Active real-time impulse check must be false because latest bars are consolidating
    const activeImp = detectStrongBullishImpulse({ candles });
    expect(activeImp.detected).toBe(false);

    // And UI selector must put consolidating stock in Consolidation, never in Impulse Move
    const consStock = {
      symbol: "LAURUSLABS",
      companyName: "Laurus Labs Ltd",
      exchange: "NSE",
      currentPrice: 535,
      ltp: 535,
      dailyChangePct: 0.2,
      priceStatus: "DELAYED",
      dataFreshness: "FRESH",
      dataTimestampIso: candles[11].timestampIso,
      consolidationLifecycleState: "CONSOLIDATION_VALID",
      breakoutPrice: 539,
      stopLossPrice: 530,
      takeProfitPrice: 557,
      riskRewardRatio: 2,
      paperTradeStatusLabel: "NONE",
      activePaperTradeId: null,
      bullishImpulse: {
        detected: true,
        state: "STRONG_BULLISH_IMPULSE",
        consecutiveBullishCandles: 2,
        impulseStartTimestampIso: candles[6].timestampIso,
        impulseEndTimestampIso: candles[7].timestampIso,
        impulseOriginLow: 500,
        impulsePeakHigh: 540,
        impulseMovePct: 6.99,
        avgCandleBodyPct: 3.4,
        avgBodyToRangeRatio: 0.85,
        volumeExpansionRatio: 2.55,
        volumeExpanded: true,
        extensionFromStructurePct: 7.0,
        atrPct: 1.5,
        impulseCandleIndices: [6, 7],
        statusDetail: "Prior impulse",
      },
      consolidation: {
        detected: true,
        state: "TIGHT",
        consolidationHigh: 539,
        consolidationLow: 530,
        candleCount: 4,
        consolidationStartTimestampIso: "2026-12-10T04:00:00.000Z",
        consolidationEndTimestampIso: "2026-12-11T08:00:00.000Z",
        rangePct: 1.7,
        consolidationStrengthScore: 85,
        atrContractionRatio: 0.5,
        volumeContractionRatio: 0.4,
        isTightRange: true,
        supportStable: true,
        nearBreakoutBase: true,
        retainedImpulseFraction: 0.88,
        consolidationCandleIndices: [8, 9, 10, 11],
        statusDetail: "Tight sideways base",
      },
      retestLifecycle: null,
    } as unknown as Phase20EvaluatedStockPatternRecord;

    const snapshot = {
      evaluatedStocks: [consStock],
    } as unknown as Phase20PatternScannerSnapshot;

    expect(
      selectQualifiedConsolidations({ scannerSnapshot: snapshot }).map((c) => c.symbol)
    ).toEqual(["LAURUSLABS"]);
    expect(
      selectQualifiedImpulseMoves({ scannerSnapshot: snapshot })
    ).toHaveLength(0);

    // Also verify detectImpulseConsolidationAndBreakout reference does not throw
    const det = detectImpulseConsolidationAndBreakout({
      symbol: "NUVOCO",
      candles,
      currentPrice: 535,
      dataFreshness: "FRESH",
    });
    expect(det.impulse).toBeDefined();
  });

  it("3. EIHOTEL case: stock already above consolidationHigh (₹372.50/₹380.90 vs ₹365.55 after ₹393 spike) is excluded from Consolidation/Near Breakout; stock below resistance shows positive distance", () => {
    const eihotelSnapshot = {
      evaluatedStocks: [
        {
          symbol: "EIHOTEL",
          companyName: "EIH Ltd",
          exchange: "NSE",
          currentPrice: 380.9,
          ltp: 372.5,
          dailyChangePct: 1.8,
          priceStatus: "DELAYED",
          dataFreshness: "FRESH",
          dataTimestampIso: "2026-12-15T05:30:00.000Z",
          consolidationLifecycleState: "BREAKOUT_READY",
          breakoutPrice: 365.55,
          stopLossPrice: 356,
          takeProfitPrice: 385,
          riskRewardRatio: 2,
          paperTradeStatusLabel: "NONE",
          activePaperTradeId: null,
          bullishImpulse: {
            detected: false,
            state: "NONE",
            consecutiveBullishCandles: 0,
            impulseStartTimestampIso: null,
            impulseEndTimestampIso: null,
            impulseOriginLow: null,
            impulsePeakHigh: null,
            impulseMovePct: 0,
            avgCandleBodyPct: 0,
            avgBodyToRangeRatio: 0,
            volumeExpansionRatio: 0,
            volumeExpanded: false,
            extensionFromStructurePct: 0,
            atrPct: null,
            impulseCandleIndices: [],
            statusDetail: "",
          },
          consolidation: {
            detected: true,
            state: "TIGHT",
            consolidationHigh: 365.55,
            consolidationLow: 356.0,
            candleCount: 5,
            consolidationStartTimestampIso: "2026-12-10T04:00:00.000Z",
            consolidationEndTimestampIso: "2026-12-11T08:00:00.000Z",
            rangePct: 2.68,
            consolidationStrengthScore: 84,
            atrContractionRatio: 0.5,
            volumeContractionRatio: 0.5,
            isTightRange: true,
            supportStable: true,
            nearBreakoutBase: true,
            retainedImpulseFraction: 0.8,
            consolidationCandleIndices: [8, 9, 10, 11, 12],
            statusDetail: "Tight base",
          },
          retestLifecycle: null,
        },
        {
          symbol: "BELOWRES",
          companyName: "Below Resistance Ltd",
          exchange: "NSE",
          currentPrice: 360.0,
          ltp: 360.0,
          dailyChangePct: 0.5,
          priceStatus: "DELAYED",
          dataFreshness: "FRESH",
          dataTimestampIso: "2026-12-15T05:30:00.000Z",
          consolidationLifecycleState: "BREAKOUT_READY",
          breakoutPrice: 365.55,
          stopLossPrice: 356,
          takeProfitPrice: 385,
          riskRewardRatio: 2,
          paperTradeStatusLabel: "NONE",
          activePaperTradeId: null,
          bullishImpulse: {
            detected: false,
            state: "NONE",
            consecutiveBullishCandles: 0,
            impulseStartTimestampIso: null,
            impulseEndTimestampIso: null,
            impulseOriginLow: null,
            impulsePeakHigh: null,
            impulseMovePct: 0,
            avgCandleBodyPct: 0,
            avgBodyToRangeRatio: 0,
            volumeExpansionRatio: 0,
            volumeExpanded: false,
            extensionFromStructurePct: 0,
            atrPct: null,
            impulseCandleIndices: [],
            statusDetail: "",
          },
          consolidation: {
            detected: true,
            state: "TIGHT",
            consolidationHigh: 365.55,
            consolidationLow: 356.0,
            candleCount: 5,
            consolidationStartTimestampIso: "2026-12-10T04:00:00.000Z",
            consolidationEndTimestampIso: "2026-12-11T08:00:00.000Z",
            rangePct: 2.68,
            consolidationStrengthScore: 84,
            atrContractionRatio: 0.5,
            volumeContractionRatio: 0.5,
            isTightRange: true,
            supportStable: true,
            nearBreakoutBase: true,
            retainedImpulseFraction: 0.8,
            consolidationCandleIndices: [8, 9, 10, 11, 12],
            statusDetail: "Tight base",
          },
          retestLifecycle: null,
        },
      ],
    } as unknown as Phase20PatternScannerSnapshot;

    const cons = selectQualifiedConsolidations({ scannerSnapshot: eihotelSnapshot });
    expect(cons.map((c) => c.symbol)).toEqual(["BELOWRES"]);
    expect(cons[0].distanceToBreakoutInr).toBe(5.55);
    expect(cons[0].distanceToBreakoutPct).toBeGreaterThan(0);
  });
});
