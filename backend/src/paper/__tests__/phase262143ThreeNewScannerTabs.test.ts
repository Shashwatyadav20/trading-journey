import { describe, expect, it } from "vitest";
import { AIStockPatternAndPaperTradeEngine } from "../../ai/breakout/AIStockPatternAndPaperTradeEngine";
import { BreakoutRetestLifecycleManager } from "../../ai/breakout/BreakoutRetestLifecycleManager";
import {
  selectFundamentalRangeBoxSetups,
  selectImpulse4hTrendlineSetups,
  selectLongTrendlineBreakouts,
} from "../../../../lib/ai/aiStocksPageHelpers";
import type {
  FundamentalMetricsSnapshot,
  Phase20OhlcvCandle,
} from "../../../../lib/ai/aiStockPatternPhase20Types";

function dayBar(
  dayOffset: number,
  o: number,
  h: number,
  l: number,
  c: number,
  v: number
): Phase20OhlcvCandle {
  const baseMs = Date.parse("2026-10-15T09:15:00+05:30");
  const iso = new Date(baseMs + dayOffset * 86_400_000).toISOString();
  return {
    timestampIso: iso,
    timestampIst: iso,
    open: o,
    high: h,
    low: l,
    close: c,
    volume: v,
    isComplete: true,
  };
}

function h4Bar(
  idx: number,
  o: number,
  h: number,
  l: number,
  c: number,
  v: number
): Phase20OhlcvCandle {
  const baseMs = Date.parse("2026-12-01T09:15:00+05:30");
  const iso = new Date(baseMs + idx * 4 * 3600_000).toISOString();
  return {
    timestampIso: iso,
    timestampIst: iso,
    open: o,
    high: h,
    low: l,
    close: c,
    volume: v,
    isComplete: true,
  };
}

function m15Bar(
  iso: string,
  o: number,
  h: number,
  l: number,
  c: number,
  v: number
): Phase20OhlcvCandle {
  return {
    timestampIso: iso,
    timestampIst: iso,
    open: o,
    high: h,
    low: l,
    close: c,
    volume: v,
    isComplete: true,
  };
}

describe("Phase 26.2.143 — Three New AI Stocks Scanner Tabs", () => {
  it("1. Fundamental Range Box qualifies 10–30D S/R box with strong P/E & earnings growth and rejects weak fundamentals", async () => {
    // 16 trading days oscillating cleanly between Support ~100 and Resistance ~106 (box height ~6%)
    const boxCandles: Phase20OhlcvCandle[] = [
      dayBar(0, 102, 106.0, 100.2, 104, 100_000), // R1, S1
      dayBar(1, 104, 105.0, 101.0, 102, 95_000),
      dayBar(2, 102, 103.5, 100.0, 101, 90_000), // S2
      dayBar(3, 101, 104.5, 100.8, 104, 92_000),
      dayBar(4, 104, 106.1, 103.0, 105, 98_000), // R2
      dayBar(5, 105, 105.5, 101.5, 102, 88_000),
      dayBar(6, 102, 103.0, 100.1, 101, 85_000), // S3
      dayBar(7, 101, 104.0, 101.0, 103.5, 87_000),
      dayBar(8, 103.5, 106.0, 102.5, 104.5, 93_000), // R3
      dayBar(9, 104.5, 105.2, 102.0, 103.0, 91_000),
      dayBar(10, 103, 104.8, 101.5, 104.2, 90_000),
      dayBar(11, 104.2, 105.8, 103.0, 105.0, 110_000),
      dayBar(12, 105.0, 105.9, 103.8, 105.2, 125_000),
    ];

    const strongFundamentals: FundamentalMetricsSnapshot = {
      trailingPE: 24.5,
      forwardPE: 21.0,
      peRatio: 24.5,
      marketCapInr: 250_000_000_000,
      marketCapCr: 25_000,
      epsTrailingTwelveMonths: 42.1,
      earningsGrowthPct: 18.4,
      revenueGrowthPct: 14.2,
      returnOnEquityPct: 19.6,
      debtToEquity: 22.0,
      retrievedAtIso: "2026-12-15T06:00:00.000Z",
    };

    const weakFundamentals: FundamentalMetricsSnapshot = {
      ...strongFundamentals,
      trailingPE: 32.0,
      peRatio: 32.0,
      earningsGrowthPct: -8.5,
      revenueGrowthPct: -2.0,
    };

    const engine = new AIStockPatternAndPaperTradeEngine({
      autoPaperTradeEnabled: false,
    });

    await engine.evaluateStockAndOptionallyTriggerPaperTradeAsync({
      symbol: "FUNDBOX",
      companyName: "Strong Fund Box Ltd",
      exchange: "NSE",
      userId: "user-1",
      requireDurableLifecyclePersistence: false,
      currentPrice: 105.2,
      priceStatus: "LIVE",
      dataFreshness: "FRESH",
      candles: boxCandles,
      fundamentals: strongFundamentals,
    });

    await engine.evaluateStockAndOptionallyTriggerPaperTradeAsync({
      symbol: "WEAKBOX",
      companyName: "Weak Fund Box Ltd",
      exchange: "NSE",
      userId: "user-1",
      requireDurableLifecyclePersistence: false,
      currentPrice: 105.2,
      priceStatus: "LIVE",
      dataFreshness: "FRESH",
      candles: boxCandles,
      fundamentals: weakFundamentals,
    });

    const snap = engine.getSnapshot("2026-12-15T06:00:00.000Z", {
      includeAllUniverseStocks: true,
      userId: "user-1",
    });

    const cards = selectFundamentalRangeBoxSetups({ scannerSnapshot: snap });
    expect(cards.map((c) => c.symbol)).toEqual(["FUNDBOX"]);
    expect(cards[0].peRatio).toBe(24.5);
    expect(cards[0].earningsGrowthPct).toBe(18.4);
    expect(cards[0].supportPrice).toBeGreaterThanOrEqual(99);
    expect(cards[0].resistancePrice).toBeGreaterThanOrEqual(105.5);
  });

  it("2. 1–2M Trendline Breakout qualifies fresh <= +2.0% breakout, near-trendline (<= 2.5% below), and excludes > +2.0% extended stocks", async () => {
    // 26 trading days: peak 140 at day 0, descending trendline slope -1/day:
    // day 0 high 140, day 10 high 130, day 20 high 120, tight base days 21-24 around 112-115,
    // day 25 trendlineLevel = 115.
    const makeTrendlineCandles = (day25Close: number, day25Vol: number): Phase20OhlcvCandle[] => {
      const arr: Phase20OhlcvCandle[] = [];
      for (let d = 0; d <= 25; d++) {
        const line = 140 - d;
        if (d === 0) {
          arr.push(dayBar(d, 136, 140, 134, 138, 100_000));
        } else if (d === 10) {
          arr.push(dayBar(d, 126, 130, 124, 127, 95_000));
        } else if (d === 20) {
          arr.push(dayBar(d, 116, 120, 114, 117, 90_000));
        } else if (d >= 21 && d <= 24) {
          arr.push(dayBar(d, 112, 114.5, 111.5, 113.0, 70_000));
        } else if (d === 25) {
          arr.push(dayBar(d, 113, Math.max(114.5, day25Close + 0.5), 112.5, day25Close, day25Vol));
        } else {
          const mid = Math.max(113, line - 6);
          arr.push(dayBar(d, mid, mid + 2, mid - 2, mid + 0.5, 85_000));
        }
      }
      return arr;
    };

    const lifecycleMgr = new BreakoutRetestLifecycleManager();
    const engine = new AIStockPatternAndPaperTradeEngine({
      lifecycleManager: lifecycleMgr,
      autoPaperTradeEnabled: false,
    });

    // A. Fresh breakout <= +2.0% above 115 (116.5 = +1.30%)
    const freshCandles = makeTrendlineCandles(116.5, 210_000);
    const resFresh = await engine.evaluateStockAndOptionallyTriggerPaperTradeAsync(
      {
        symbol: "TLBREAK",
        companyName: "Trendline Breakout Ltd",
        exchange: "NSE",
        userId: "user-1",
        requireDurableLifecyclePersistence: false,
        currentPrice: 116.5,
        priceStatus: "LIVE",
        dataFreshness: "FRESH",
        candles: freshCandles,
        fundamentals: {
          trailingPE: 22.4,
          forwardPE: 20.1,
          peRatio: 22.4,
          marketCapInr: 180_000_000_000,
          marketCapCr: 18_000,
          epsTrailingTwelveMonths: 34.5,
          earningsGrowthPct: 16.8,
          revenueGrowthPct: 14.0,
          returnOnEquityPct: 18.2,
          debtToEquity: 15.0,
          retrievedAtIso: "2026-12-16T04:00:00.000Z",
        },
      },
      freshCandles[freshCandles.length - 1].timestampIso
    );
    expect(resFresh.record.longTrendlineBreakout?.qualified).toBe(true);
    expect(resFresh.record.longTrendlineBreakout?.status).toBe("Trendline Breakout Triggered");
    expect(resFresh.record.longTrendlineBreakout?.trendlineSpanDays).toBeGreaterThanOrEqual(20);
    expect(resFresh.record.longTrendlineBreakout?.touchpoints).toBeGreaterThanOrEqual(3);
    expect(resFresh.record.longTrendlineBreakout?.volumeRatio).toBeGreaterThanOrEqual(1.2);
    expect(lifecycleMgr.hasActivePendingSymbol("TLBREAK")).toBe(true);

    // B. Inside trendline within 2.5% below 115 (113.5 = 1.30% below) -> Watchlist readiness
    const insideCandles = makeTrendlineCandles(113.5, 80_000);
    const resInside = await engine.evaluateStockAndOptionallyTriggerPaperTradeAsync(
      {
        symbol: "TLINSIDE",
        companyName: "Inside Trendline Ltd",
        exchange: "NSE",
        userId: "user-1",
        requireDurableLifecyclePersistence: false,
        currentPrice: 113.5,
        priceStatus: "LIVE",
        dataFreshness: "FRESH",
        candles: insideCandles,
        fundamentals: {
          trailingPE: 22.4,
          forwardPE: 20.1,
          peRatio: 22.4,
          marketCapInr: 180_000_000_000,
          marketCapCr: 18_000,
          epsTrailingTwelveMonths: 34.5,
          earningsGrowthPct: 16.8,
          revenueGrowthPct: 14.0,
          returnOnEquityPct: 18.2,
          debtToEquity: 15.0,
          retrievedAtIso: "2026-12-16T04:00:00.000Z",
        },
      },
      insideCandles[insideCandles.length - 1].timestampIso
    );
    expect(resInside.record.longTrendlineBreakout?.qualified).toBe(true);
    expect(resInside.record.longTrendlineBreakout?.status).toBe("Watching Trendline Breakout");
    expect(resInside.record.longTrendlineBreakout?.distanceToTrendlinePct).toBeCloseTo(1.3, 1);
    expect(lifecycleMgr.hasActivePendingSymbol("TLINSIDE")).toBe(false);

    // C. Extended > +2.0% post-breakout (121.0 = +5.22% above 115) -> Excluded
    const extCandles = makeTrendlineCandles(121.0, 210_000);
    const resExt = await engine.evaluateStockAndOptionallyTriggerPaperTradeAsync(
      {
        symbol: "TLEXTENDED",
        companyName: "Extended Trendline Ltd",
        exchange: "NSE",
        userId: "user-1",
        requireDurableLifecyclePersistence: false,
        currentPrice: 121.0,
        priceStatus: "LIVE",
        dataFreshness: "FRESH",
        candles: extCandles,
      },
      extCandles[extCandles.length - 1].timestampIso
    );
    expect(resExt.record.longTrendlineBreakout?.detected).toBe(false);

    const snap = engine.getSnapshot("2026-12-15T06:00:00.000Z", {
      includeAllUniverseStocks: true,
      userId: "user-1",
    });
    const tlCards = selectLongTrendlineBreakouts({ scannerSnapshot: snap });
    expect(tlCards.map((c) => c.symbol)).toEqual(["TLBREAK", "TLINSIDE"]);
    expect(tlCards[0].status).toBe("Fresh Trendline Breakout");
    expect(tlCards[1].status).toBe("Inside Trendline • Near Breakout");
  });

  it("3. 4H Impulse Trendline detects 4–5 bar pullback watching 15m, then triggers on 15m breakout close", async () => {
    // 4 quiet pre-impulse bars -> 2 strong full-body green bars (>= 1.8x vol) -> 4 descending pullback bars (<= 50% retrace)
    const candles4h: Phase20OhlcvCandle[] = [
      h4Bar(0, 100, 101, 99, 100.2, 40_000),
      h4Bar(1, 100.2, 101.2, 99.5, 100.5, 38_000),
      h4Bar(2, 100.5, 101.3, 99.8, 100.6, 36_000),
      h4Bar(3, 100.6, 101.5, 100, 100.8, 35_000),
      // 2 full-body green impulse bars: 101 -> 112 (+10.9%, ~4x volume)
      h4Bar(4, 101.0, 106.5, 100.8, 106.0, 160_000),
      h4Bar(5, 106.0, 112.5, 105.8, 112.0, 180_000),
      // 4 tight descending pullback bars (low 108.0 = 39% retracement <= 50%)
      h4Bar(6, 112.0, 112.2, 109.5, 110.5, 45_000),
      h4Bar(7, 110.5, 111.4, 108.8, 109.8, 40_000),
      h4Bar(8, 109.8, 110.6, 108.2, 109.2, 35_000),
      h4Bar(9, 109.2, 110.0, 108.0, 109.0, 32_000),
    ];

    const lifecycleMgr = new BreakoutRetestLifecycleManager();
    const engine = new AIStockPatternAndPaperTradeEngine({
      lifecycleManager: lifecycleMgr,
      autoPaperTradeEnabled: false,
    });

    // Phase A: No 15m breakout yet -> Watching 15m Breakout
    const watchRes = await engine.evaluateStockAndOptionallyTriggerPaperTradeAsync({
      symbol: "IMP4H",
      companyName: "Impulse 4H Ltd",
      exchange: "NSE",
      userId: "user-1",
      requireDurableLifecyclePersistence: false,
      currentPrice: 109.2,
      priceStatus: "LIVE",
      dataFreshness: "FRESH",
      candles: candles4h,
      candles15m: [],
      fundamentals: {
        trailingPE: 22.4,
        forwardPE: 20.1,
        peRatio: 22.4,
        marketCapInr: 180_000_000_000,
        marketCapCr: 18_000,
        epsTrailingTwelveMonths: 34.5,
        earningsGrowthPct: 16.8,
        revenueGrowthPct: 14.0,
        returnOnEquityPct: 18.2,
        debtToEquity: 15.0,
        retrievedAtIso: "2026-12-16T04:00:00.000Z",
      },
    });

    expect(watchRes.record.impulse4hTrendline15m?.qualified).toBe(true);
    expect(watchRes.record.impulse4hTrendline15m?.status).toBe("Watching 15m Breakout");
    expect(watchRes.record.impulse4hTrendline15m?.pullbackCandles).toBe(4);

    // Phase B: 15m candles show baseline + completed 15m close strictly above trendlineTriggerPrice with >= 1.2x RVOL
    const triggerPrice = watchRes.record.impulse4hTrendline15m!.trendlineTriggerPrice!;
    const pbStartMs = Date.parse(candles4h[6].timestampIso);
    const candles15m: Phase20OhlcvCandle[] = [
      m15Bar(new Date(pbStartMs + 15 * 60_000).toISOString(), 109, 109.5, 108.5, 109.0, 10_000),
      m15Bar(new Date(pbStartMs + 30 * 60_000).toISOString(), 109, 109.4, 108.6, 108.9, 10_000),
      m15Bar(new Date(pbStartMs + 45 * 60_000).toISOString(), 108.9, 109.3, 108.5, 109.1, 10_000),
      m15Bar(new Date(pbStartMs + 60 * 60_000).toISOString(), 109.1, 109.6, 108.8, 109.3, 10_000),
      m15Bar(
        new Date(pbStartMs + 75 * 60_000).toISOString(),
        triggerPrice - 0.5,
        triggerPrice + 1.4,
        triggerPrice - 0.6,
        triggerPrice + 1.1,
        22_000
      ),
    ];

    const trigRes = await engine.evaluateStockAndOptionallyTriggerPaperTradeAsync(
      {
        symbol: "IMP4H",
        companyName: "Impulse 4H Ltd",
        exchange: "NSE",
        userId: "user-1",
        requireDurableLifecyclePersistence: false,
        currentPrice: triggerPrice + 1.1,
        priceStatus: "LIVE",
        dataFreshness: "FRESH",
        candles: candles4h,
        candles15m,
        fundamentals: {
          trailingPE: 22.4,
          forwardPE: 20.1,
          peRatio: 22.4,
          marketCapInr: 180_000_000_000,
          marketCapCr: 18_000,
          epsTrailingTwelveMonths: 34.5,
          earningsGrowthPct: 16.8,
          revenueGrowthPct: 14.0,
          returnOnEquityPct: 18.2,
          debtToEquity: 15.0,
          retrievedAtIso: "2026-12-16T04:00:00.000Z",
        },
      },
      candles15m[candles15m.length - 1].timestampIso
    );

    expect(trigRes.record.impulse4hTrendline15m?.status).toBe("15m Breakout Triggered");
    expect(trigRes.record.impulse4hTrendline15m?.trigger15mVolumeRatio).toBeGreaterThanOrEqual(1.2);
    expect(["RETEST_PENDING", "RETEST_CONFIRMED"]).toContain(
      trigRes.record.retestLifecycle?.state
    );

    const snap = engine.getSnapshot("2026-12-15T06:00:00.000Z", {
      includeAllUniverseStocks: true,
      userId: "user-1",
    });
    const tab3Cards = selectImpulse4hTrendlineSetups({ scannerSnapshot: snap });
    expect(tab3Cards.map((c) => c.symbol)).toEqual(["IMP4H"]);
    expect(tab3Cards[0].status).toBe("15m Breakout Triggered");
    // Quick 3%–4% target (default 3.5%) above 15m trigger close
    const close15m = trigRes.record.impulse4hTrendline15m!.trigger15mClosePrice!;
    const tpPct =
      ((trigRes.record.impulse4hTrendline15m!.targetPrice! - close15m) /
        close15m) *
      100;
    expect(tpPct).toBeGreaterThanOrEqual(3.0);
    expect(tpPct).toBeLessThanOrEqual(4.0);
  });

  it("4. Rejects 4H Impulse Trendline when prior price action is a falling breakdown instead of an established bullish trend", async () => {
    // Falling pre-impulse bars (120 -> 100) followed by a bounce
    const fallingCandles: Phase20OhlcvCandle[] = [
      h4Bar(0, 120, 121, 118, 119, 40_000),
      h4Bar(1, 119, 119.5, 114, 115, 42_000),
      h4Bar(2, 115, 115.5, 108, 109, 45_000),
      h4Bar(3, 109, 110, 100, 101, 44_000),
      // Bounce impulse
      h4Bar(4, 101, 106.5, 100.8, 106.0, 160_000),
      h4Bar(5, 106, 112.5, 105.8, 112.0, 180_000),
      // 4 descending pullback bars
      h4Bar(6, 112, 112.2, 109.5, 110.5, 45_000),
      h4Bar(7, 110.5, 111.4, 108.8, 109.8, 40_000),
      h4Bar(8, 109.8, 110.6, 108.2, 109.2, 35_000),
      h4Bar(9, 109.2, 110.0, 108.0, 109.0, 32_000),
    ];

    const engine = new AIStockPatternAndPaperTradeEngine({
      autoPaperTradeEnabled: false,
    });
    const res = await engine.evaluateStockAndOptionallyTriggerPaperTradeAsync({
      symbol: "FALLING",
      companyName: "Falling Prior Trend Ltd",
      exchange: "NSE",
      userId: "user-1",
      requireDurableLifecyclePersistence: false,
      currentPrice: 109.2,
      priceStatus: "LIVE",
      dataFreshness: "FRESH",
      candles: fallingCandles,
    });

    expect(res.record.impulse4hTrendline15m?.qualified).toBe(false);
    const snap = engine.getSnapshot("2026-12-15T06:00:00.000Z", {
      includeAllUniverseStocks: true,
      userId: "user-1",
    });
    expect(selectImpulse4hTrendlineSetups({ scannerSnapshot: snap })).toHaveLength(0);
  });

  it("5. Transitions Watching 15m Breakout to 15m Breakout Triggered when live price breaks above trendlineTriggerPrice", async () => {
    const candles4h: Phase20OhlcvCandle[] = [
      h4Bar(0, 100, 101, 99, 100.2, 40_000),
      h4Bar(1, 100.2, 101.2, 99.5, 100.5, 38_000),
      h4Bar(2, 100.5, 101.3, 99.8, 100.6, 36_000),
      h4Bar(3, 100.6, 101.5, 100, 100.8, 35_000),
      h4Bar(4, 101.0, 106.5, 100.8, 106.0, 160_000),
      h4Bar(5, 106.0, 112.5, 105.8, 112.0, 180_000),
      h4Bar(6, 112.0, 112.2, 109.5, 110.5, 45_000),
      h4Bar(7, 110.5, 111.4, 108.8, 109.8, 40_000),
      h4Bar(8, 109.8, 110.6, 108.2, 109.2, 35_000),
      h4Bar(9, 109.2, 110.0, 108.0, 109.0, 32_000),
    ];

    const engine = new AIStockPatternAndPaperTradeEngine({
      autoPaperTradeEnabled: false,
    });
    const res = await engine.evaluateStockAndOptionallyTriggerPaperTradeAsync({
      symbol: "NAUKRITEST",
      companyName: "Naukri Live Break Ltd",
      exchange: "NSE",
      userId: "user-1",
      requireDurableLifecyclePersistence: false,
      currentPrice: 111.5, // above trendlineTriggerPrice (~110.0)
      priceStatus: "LIVE",
      dataFreshness: "FRESH",
      candles: candles4h,
      fundamentals: {
        trailingPE: 22.4,
        forwardPE: 20.1,
        peRatio: 22.4,
        marketCapInr: 180_000_000_000,
        marketCapCr: 18_000,
        epsTrailingTwelveMonths: 34.5,
        earningsGrowthPct: 16.8,
        revenueGrowthPct: 14.0,
        returnOnEquityPct: 18.2,
        debtToEquity: 15.0,
        retrievedAtIso: "2026-12-16T04:00:00.000Z",
      },
    });

    expect(res.record.impulse4hTrendline15m?.status).toBe("15m Breakout Triggered");
    expect(res.record.impulse4hTrendline15m?.targetPrice).toBeCloseTo(111.5 * 1.035, 1);

    const snap = engine.getSnapshot("2026-12-15T06:00:00.000Z", {
      includeAllUniverseStocks: true,
      userId: "user-1",
    });
    const cards = selectImpulse4hTrendlineSetups({ scannerSnapshot: snap });
    expect(cards).toHaveLength(1);
    expect(cards[0].status).toBe("15m Breakout Triggered");
    expect(cards[0].currentPrice).toBe(111.5);
    expect(cards[0].priceStatus).toBe("Live");
  });

  it("6. CREDITACC-style 4H 1–2M upper-envelope descending trendline (40–130 bars, <= 6% below) qualifies as Inside Trendline • Near Breakout", async () => {
    // 55 4H bars (~27 trading days): outer peaks at idx 2 (high 1080), idx 22 (high 1040), idx 42 (high 1000)
    // Slope = -2.0/bar -> at idx 54 trendlineLevel = 976, currentPrice = 945 (-3.18% below, within 6%)
    const bars: Phase20OhlcvCandle[] = [];
    for (let i = 0; i < 55; i++) {
      const line = 1080 - 2 * (i - 2);
      if (i === 2) {
        bars.push(h4Bar(i, 1065, 1080, 1055, 1070, 90_000));
      } else if (i === 22) {
        bars.push(h4Bar(i, 1025, 1040, 1015, 1028, 85_000));
      } else if (i === 42) {
        bars.push(h4Bar(i, 985, 1000, 975, 988, 80_000));
      } else if (i >= 44 && i <= 54) {
        bars.push(h4Bar(i, 940, 952, 932, 945, 65_000));
      } else {
        const mid = Math.max(945, line - 30);
        bars.push(h4Bar(i, mid, mid + 8, mid - 8, mid + 2, 70_000));
      }
    }

    const engine = new AIStockPatternAndPaperTradeEngine({
      autoPaperTradeEnabled: false,
    });
    const res = await engine.evaluateStockAndOptionallyTriggerPaperTradeAsync(
      {
        symbol: "CREDITACC_SIM",
        companyName: "CreditAccess Sim",
        exchange: "NSE",
        userId: "user-1",
        requireDurableLifecyclePersistence: false,
        currentPrice: 945,
        priceStatus: "LIVE",
        dataFreshness: "FRESH",
        candles: bars,
        fundamentals: {
          trailingPE: 22.4,
          forwardPE: 20.1,
          peRatio: 22.4,
          marketCapInr: 180_000_000_000,
          marketCapCr: 18_000,
          epsTrailingTwelveMonths: 34.5,
          earningsGrowthPct: 16.8,
          revenueGrowthPct: 14.0,
          returnOnEquityPct: 18.2,
          debtToEquity: 15.0,
          retrievedAtIso: "2026-12-16T04:00:00.000Z",
        },
      },
      bars[bars.length - 1].timestampIso
    );

    expect(res.record.longTrendlineBreakout?.qualified).toBe(true);
    expect(res.record.longTrendlineBreakout?.status).toBe("Watching Trendline Breakout");
    expect(res.record.longTrendlineBreakout?.touchpoints).toBeGreaterThanOrEqual(3);
    expect(res.record.longTrendlineBreakout?.distanceToTrendlinePct).toBeLessThanOrEqual(6.0);

    const snap = engine.getSnapshot("2026-12-15T06:00:00.000Z", {
      includeAllUniverseStocks: true,
      userId: "user-1",
    });
    const cards = selectLongTrendlineBreakouts({ scannerSnapshot: snap });
    expect(cards.map((c) => c.symbol)).toEqual(["CREDITACC_SIM"]);
    expect(cards[0].status).toBe("Inside Trendline • Near Breakout");
  });

  it("7. Fundamental Range Box enforces P/E < 30, Market Cap >= ₹15,000 Cr, growing earnings, and excludes > +1.5% breakouts", async () => {
    // 20 trading days oscillating cleanly between Support 200 and Resistance 220 (10% box height)
    const rangeBars: Phase20OhlcvCandle[] = [];
    for (let d = 0; d < 20; d++) {
      const isSup = d % 5 === 0;
      const isRes = d % 5 === 2;
      const low = isSup ? 200 : 204;
      const high = isRes ? 220 : 215;
      const close = isRes ? 217 : isSup ? 203 : 210;
      rangeBars.push(dayBar(d, 208, high, low, close, 90_000));
    }

    const qualifyingFund: FundamentalMetricsSnapshot = {
      trailingPE: 26.4,
      forwardPE: 24.0,
      peRatio: 26.4,
      marketCapInr: 180_000_000_000,
      marketCapCr: 18_000,
      epsTrailingTwelveMonths: 18.5,
      earningsGrowthPct: 16.2,
      revenueGrowthPct: 12.0,
      returnOnEquityPct: null,
      debtToEquity: null,
      retrievedAtIso: "2026-12-15T06:00:00.000Z",
    };

    const engine = new AIStockPatternAndPaperTradeEngine({
      autoPaperTradeEnabled: false,
    });
    // 1) Qualifying large-cap P/E < 30 inside box -> PASS
    const resPass = await engine.evaluateStockAndOptionallyTriggerPaperTradeAsync({
      symbol: "HOLDINGBOX",
      companyName: "Holding Fund Box Ltd",
      exchange: "NSE",
      userId: "user-1",
      requireDurableLifecyclePersistence: false,
      currentPrice: 212,
      priceStatus: "LIVE",
      dataFreshness: "FRESH",
      candles: rangeBars,
      fundamentals: qualifyingFund,
    });
    expect(resPass.record.fundamentalRangeBox?.detected).toBe(true);
    expect(resPass.record.fundamentalRangeBox?.qualified).toBe(true);
    expect(resPass.record.fundamentalRangeBox?.boxHeightPct).toBeGreaterThanOrEqual(4.0);
    expect(resPass.record.fundamentalRangeBox?.boxHeightPct).toBeLessThanOrEqual(18.0);

    // 2) P/E >= 30 -> REJECT
    const resHighPe = await engine.evaluateStockAndOptionallyTriggerPaperTradeAsync({
      symbol: "HIGHPEBOX",
      companyName: "High PE Ltd",
      exchange: "NSE",
      userId: "user-1",
      requireDurableLifecyclePersistence: false,
      currentPrice: 212,
      priceStatus: "LIVE",
      dataFreshness: "FRESH",
      candles: rangeBars,
      fundamentals: { ...qualifyingFund, peRatio: 30.5, trailingPE: 30.5 },
    });
    expect(resHighPe.record.fundamentalRangeBox?.qualified).toBe(false);

    // 3) Market Cap < ₹15,000 Cr -> REJECT
    const resSmallCap = await engine.evaluateStockAndOptionallyTriggerPaperTradeAsync({
      symbol: "SMALLCAPBOX",
      companyName: "Small Cap Ltd",
      exchange: "NSE",
      userId: "user-1",
      requireDurableLifecyclePersistence: false,
      currentPrice: 212,
      priceStatus: "LIVE",
      dataFreshness: "FRESH",
      candles: rangeBars,
      fundamentals: { ...qualifyingFund, marketCapCr: 12_000, marketCapInr: 120_000_000_000 },
    });
    expect(resSmallCap.record.fundamentalRangeBox?.qualified).toBe(false);

    // 4) Already broke out > +1.5% above resistance (220 * 1.03 = 226.6) -> EXCLUDE
    const resExtended = await engine.evaluateStockAndOptionallyTriggerPaperTradeAsync({
      symbol: "EXTBOX",
      companyName: "Extended Box Ltd",
      exchange: "NSE",
      userId: "user-1",
      requireDurableLifecyclePersistence: false,
      currentPrice: 226.6,
      priceStatus: "LIVE",
      dataFreshness: "FRESH",
      candles: rangeBars,
      fundamentals: qualifyingFund,
    });
    expect(resExtended.record.fundamentalRangeBox?.detected).toBe(false);

    const snap = engine.getSnapshot("2026-12-15T06:00:00.000Z", {
      includeAllUniverseStocks: true,
      userId: "user-1",
    });
    const cards = selectFundamentalRangeBoxSetups({ scannerSnapshot: snap });
    expect(cards.map((c) => c.symbol)).toEqual(["HOLDINGBOX"]);
    expect(cards[0].marketCapCr).toBe(18_000);
  });

  it("8. Retains qualified Fundamental Range Box cards after NSE market hours (15:30 IST) and includes them in view=setups snapshot", async () => {
    const rangeBars: Phase20OhlcvCandle[] = [];
    for (let d = 0; d < 20; d++) {
      const isSup = d % 5 === 0;
      const isRes = d % 5 === 2;
      rangeBars.push(dayBar(d, 208, isRes ? 220 : 215, isSup ? 200 : 204, 212, 90_000));
    }
    const qualifyingFund: FundamentalMetricsSnapshot = {
      trailingPE: 24.0,
      forwardPE: 22.0,
      peRatio: 24.0,
      marketCapInr: 300_000_000_000,
      marketCapCr: 30_000,
      epsTrailingTwelveMonths: 25.0,
      earningsGrowthPct: 22.0,
      revenueGrowthPct: 15.0,
      returnOnEquityPct: 18.0,
      debtToEquity: 10.0,
      retrievedAtIso: "2026-12-15T15:20:00.000Z",
    };

    const engine = new AIStockPatternAndPaperTradeEngine({
      autoPaperTradeEnabled: false,
    });
    await engine.evaluateStockAndOptionallyTriggerPaperTradeAsync({
      symbol: "ZOMATOBOX",
      companyName: "Z-Symbol Holding Ltd",
      exchange: "NSE",
      userId: "user-1",
      requireDurableLifecyclePersistence: false,
      currentPrice: 212,
      priceStatus: "DELAYED",
      dataFreshness: "STALE",
      candles: rangeBars,
      fundamentals: qualifyingFund,
    });

    const setupsSnap = engine.getSnapshot("2026-12-15T15:20:00.000Z", {
      view: "setups",
      includeAllUniverseStocks: true,
      userId: "user-1",
    });
    const cards = selectFundamentalRangeBoxSetups({ scannerSnapshot: setupsSnap });
    expect(cards.map((c) => c.symbol)).toEqual(["ZOMATOBOX"]);
    expect(cards[0].currentPrice).toBe(212);
    expect(cards[0].priceStatus).toBe("Stale");
  });
});
