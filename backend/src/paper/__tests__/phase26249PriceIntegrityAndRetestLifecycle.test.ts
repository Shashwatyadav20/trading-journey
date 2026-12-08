import { describe, it, expect, beforeEach } from "vitest";
import {
  buildCanonicalNseQuoteFromYahooMeta,
  classifyCanonicalQuoteStatus,
} from "../../market/canonicalNsePrice";
import { isTrustedPriceForPaperEntry } from "../../../../lib/market/canonicalPriceTypes";
import { fetchYahoo4hCandlesForSymbol } from "../../ai/breakout/AIUniverseProductionService";
import { fetchYahooLiveQuoteForNseSymbol } from "../LivePaperMarketFeedService";
import {
  BreakoutRetestLifecycleManager,
  countNseTradingSessionsBetween,
} from "../../ai/breakout/BreakoutRetestLifecycleManager";
import { AIStockPatternAndPaperTradeEngine } from "../../ai/breakout/AIStockPatternAndPaperTradeEngine";
import { AutomatedBreakoutPaperTradingEngine } from "../AutomatedBreakoutPaperTradingEngine";
import type { Phase20OhlcvCandle } from "../../../../lib/ai/aiStockPatternPhase20Types";

function makeCandle(
  timestampIso: string,
  open: number,
  high: number,
  low: number,
  close: number,
  isComplete = true
): Phase20OhlcvCandle {
  return {
    timestampIso,
    open,
    high,
    low,
    close,
    volume: 150_000,
    isComplete,
    timeframe: "4H",
  };
}

describe("Phase 26.2.49 — Canonical Price Integrity & Breakout-to-Retest Lifecycle (16 Tests)", () => {
  let manager: BreakoutRetestLifecycleManager;

  beforeEach(() => {
    manager = new BreakoutRetestLifecycleManager(() => null);
    manager.clearAllForTests();
  });

  it("1. Same canonical LTP is used by scanner card/4H fetch and live chart quote fetcher", async () => {
    const nowMs = Date.now();
    const quoteTimeSec = Math.floor((nowMs - 30_000) / 1000);
    const mockFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          chart: {
            result: [
              {
                meta: {
                  symbol: "RAYMOND.NS",
                  exchangeName: "NSI",
                  currency: "INR",
                  regularMarketPrice: 1386.5,
                  regularMarketTime: quoteTimeSec,
                },
                timestamp: [quoteTimeSec - 3600, quoteTimeSec - 60],
                indicators: {
                  quote: [
                    {
                      open: [1355, 1360],
                      high: [1365, 1388],
                      low: [1350, 1358],
                      close: [1358.3, 1384.0],
                      volume: [10000, 12000],
                    },
                  ],
                },
              },
            ],
          },
        }),
        { status: 200 }
      );

    const card4h = await fetchYahoo4hCandlesForSymbol("RAYMOND", mockFetch);
    const chartLive = await fetchYahooLiveQuoteForNseSymbol("RAYMOND", mockFetch);

    expect(card4h.currentPrice).toBe(1386.5);
    expect(chartLive.price).toBe(1386.5);
    expect(card4h.canonicalQuote?.ltp).toBe(chartLive.canonicalQuote?.ltp);
    expect(card4h.canonicalQuote?.candleClose).not.toBe(card4h.currentPrice);
  });

  it("2. Historical candle close is never mistaken for live LTP when regularMarketPrice is missing", async () => {
    const nowMs = Date.parse("2026-12-08T05:00:00.000Z");
    const candleSec = Math.floor((nowMs - 3600_000) / 1000);
    const quote = buildCanonicalNseQuoteFromYahooMeta({
      requestedSymbol: "RAYMOND",
      meta: {
        symbol: "RAYMOND.NS",
        exchangeName: "NSI",
        currency: "INR",
        // regularMarketPrice intentionally omitted
      },
      candleClose: 1358.3,
      candleTimestampIso: new Date(candleSec * 1000).toISOString(),
      nowMs,
    });

    expect(quote.ltp).toBeNull();
    expect(quote.candleClose).toBe(1358.3);
    expect(quote.status).toBe("UNAVAILABLE");
    expect(quote.rejectionReason).toBe("MISSING_REGULAR_MARKET_PRICE");

    const mockNoLtpFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          chart: {
            result: [
              {
                meta: { symbol: "RAYMOND.NS", exchangeName: "NSI", currency: "INR" },
                timestamp: [candleSec],
                indicators: { quote: [{ close: [1358.3] }] },
              },
            ],
          },
        }),
        { status: 200 }
      );

    await expect(
      fetchYahooLiveQuoteForNseSymbol("RAYMOND", mockNoLtpFetch)
    ).rejects.toThrow(/No valid canonical live market price/);
  });

  it("3. Stale prices are identified correctly and closed-session prices are never labeled LIVE", () => {
    const openNowMs = Date.parse("2026-12-08T05:00:00.000Z"); // 10:30 IST
    const staleOpen = classifyCanonicalQuoteStatus({
      ltp: 1358.3,
      quoteTimestampIso: new Date(openNowMs - 45 * 60_000).toISOString(),
      nowMs: openNowMs,
    });
    expect(staleOpen.status).toBe("STALE");

    const closedNowMs = Date.parse("2026-12-08T13:00:00.000Z"); // 18:30 IST (MARKET_CLOSED)
    const closedQuote = classifyCanonicalQuoteStatus({
      ltp: 1386.5,
      quoteTimestampIso: new Date(closedNowMs - 10_000).toISOString(),
      nowMs: closedNowMs,
    });
    expect(closedQuote.marketSession).toBe("MARKET_CLOSED");
    expect(closedQuote.status).toBe("DELAYED");
    expect(closedQuote.status).not.toBe("LIVE");
  });

  it("4. Invalid or mismatched instrument prices fail closed", () => {
    const nowMs = Date.parse("2026-12-08T05:00:00.000Z");
    const tsSec = Math.floor(nowMs / 1000);

    const mismatchedSym = buildCanonicalNseQuoteFromYahooMeta({
      requestedSymbol: "RAYMOND",
      meta: {
        symbol: "INFY.NS",
        exchangeName: "NSI",
        currency: "INR",
        regularMarketPrice: 1850,
        regularMarketTime: tsSec,
      },
      nowMs,
    });
    expect(mismatchedSym.ltp).toBeNull();
    expect(mismatchedSym.status).toBe("UNAVAILABLE");
    expect(mismatchedSym.rejectionReason).toContain("INSTRUMENT_MISMATCH");

    const mismatchedEx = buildCanonicalNseQuoteFromYahooMeta({
      requestedSymbol: "RAYMOND",
      meta: {
        symbol: "RAYMOND",
        exchangeName: "NASDAQ",
        currency: "USD",
        regularMarketPrice: 15,
        regularMarketTime: tsSec,
      },
      nowMs,
    });
    expect(mismatchedEx.ltp).toBeNull();
    expect(mismatchedEx.status).toBe("UNAVAILABLE");
  });

  it("5. Confirmed breakout leaves Breakout category", () => {
    manager.evaluate({
      symbol: "RAYMOND",
      direction: "BULLISH",
      breakoutLevel: 1400,
      isBreakoutConfirmed: false,
      candles: [makeCandle("2026-12-08T04:00:00.000Z", 1380, 1398, 1375, 1395)],
      currentLtp: 1395,
      priceStatus: "LIVE",
      quoteTimestampIso: "2026-12-08T04:00:00.000Z",
      nowIso: "2026-12-08T04:00:00.000Z",
    });
    expect(manager.getCategoryViews().breakoutCategory.map((r) => r.symbol)).toContain("RAYMOND");

    // Breakout confirms -> leaves Breakout category immediately
    manager.evaluate({
      symbol: "RAYMOND",
      direction: "BULLISH",
      breakoutLevel: 1400,
      isBreakoutConfirmed: true,
      breakoutConfirmedAtIso: "2026-12-08T08:00:00.000Z",
      candles: [makeCandle("2026-12-08T08:00:00.000Z", 1396, 1418, 1395, 1415)],
      currentLtp: 1415,
      priceStatus: "LIVE",
      quoteTimestampIso: "2026-12-08T08:00:00.000Z",
      nowIso: "2026-12-08T08:00:00.000Z",
    });

    expect(manager.getCategoryViews().breakoutCategory.map((r) => r.symbol)).not.toContain("RAYMOND");
  });

  it("6. Confirmed breakout enters Retest category as RETEST_PENDING", () => {
    const rec = manager.evaluate({
      symbol: "POWERMECH",
      direction: "BULLISH",
      breakoutLevel: 2500,
      isBreakoutConfirmed: true,
      breakoutConfirmedAtIso: "2026-12-08T08:00:00.000Z",
      candles: [makeCandle("2026-12-08T08:00:00.000Z", 2490, 2530, 2488, 2520)],
      currentLtp: 2520,
      priceStatus: "LIVE",
      quoteTimestampIso: "2026-12-08T08:00:00.000Z",
      nowIso: "2026-12-08T08:00:00.000Z",
    });

    expect(rec.state).toBe("RETEST_PENDING");
    const views = manager.getCategoryViews();
    expect(views.retestCategory.map((r) => r.symbol)).toContain("POWERMECH");
    expect(views.breakoutCategory.map((r) => r.symbol)).not.toContain("POWERMECH");
  });

  it("7. Repeated scans do not recreate the same breakout", () => {
    const first = manager.evaluate({
      symbol: "ADOR",
      direction: "BULLISH",
      breakoutLevel: 1460,
      isBreakoutConfirmed: true,
      breakoutConfirmedAtIso: "2026-12-08T08:00:00.000Z",
      candles: [makeCandle("2026-12-08T08:00:00.000Z", 1455, 1475, 1450, 1470)],
      currentLtp: 1470,
      priceStatus: "LIVE",
      quoteTimestampIso: "2026-12-08T08:00:00.000Z",
      nowIso: "2026-12-08T08:00:00.000Z",
    });

    const second = manager.evaluate({
      symbol: "ADOR",
      direction: "BULLISH",
      breakoutLevel: 1460,
      isBreakoutConfirmed: true,
      breakoutConfirmedAtIso: "2026-12-08T08:00:00.000Z",
      candles: [makeCandle("2026-12-08T08:00:00.000Z", 1455, 1475, 1450, 1470)],
      currentLtp: 1472,
      priceStatus: "LIVE",
      quoteTimestampIso: "2026-12-08T08:30:00.000Z",
      nowIso: "2026-12-08T08:30:00.000Z",
    });

    expect(second.cycleId).toBe(first.cycleId);
    expect(manager.getCategoryViews().retestCategory).toHaveLength(1);
    expect(manager.getCategoryViews().breakoutCategory).toHaveLength(0);
  });

  it("8. Retest level touch without completed-candle confirmation is not successful", () => {
    const confirmed = manager.evaluate({
      symbol: "TRENT",
      direction: "BULLISH",
      breakoutLevel: 5000,
      isBreakoutConfirmed: true,
      breakoutConfirmedAtIso: "2026-12-08T06:00:00.000Z",
      candles: [makeCandle("2026-12-08T06:00:00.000Z", 4980, 5060, 4975, 5045)],
      currentLtp: 5045,
      priceStatus: "LIVE",
      quoteTimestampIso: "2026-12-08T06:00:00.000Z",
      nowIso: "2026-12-08T06:00:00.000Z",
    });
    expect(confirmed.state).toBe("RETEST_PENDING");

    // Incomplete candle touches level -> stays RETEST_PENDING
    const touchedIncomplete = manager.evaluate({
      symbol: "TRENT",
      direction: "BULLISH",
      breakoutLevel: 5000,
      isBreakoutConfirmed: false,
      candles: [
        makeCandle("2026-12-08T06:00:00.000Z", 4980, 5060, 4975, 5045, true),
        makeCandle("2026-12-08T09:00:00.000Z", 5040, 5045, 5002, 5015, false),
      ],
      currentLtp: 5015,
      priceStatus: "LIVE",
      quoteTimestampIso: "2026-12-08T09:00:00.000Z",
      nowIso: "2026-12-08T09:00:00.000Z",
    });
    expect(touchedIncomplete.state).toBe("RETEST_PENDING");
    expect(touchedIncomplete.retestConfirmedAtIso).toBeNull();
  });

  it("9. Valid retest transitions correctly (RETEST_PENDING -> RETEST_CONFIRMED)", () => {
    manager.evaluate({
      symbol: "DIXON",
      direction: "BULLISH",
      breakoutLevel: 10000,
      isBreakoutConfirmed: true,
      breakoutConfirmedAtIso: "2026-12-08T06:00:00.000Z",
      candles: [makeCandle("2026-12-08T06:00:00.000Z", 9950, 10120, 9940, 10090, true)],
      currentLtp: 10090,
      priceStatus: "LIVE",
      quoteTimestampIso: "2026-12-08T06:00:00.000Z",
      nowIso: "2026-12-08T06:00:00.000Z",
    });

    const retested = manager.evaluate({
      symbol: "DIXON",
      direction: "BULLISH",
      breakoutLevel: 10000,
      isBreakoutConfirmed: false,
      candles: [
        makeCandle("2026-12-08T06:00:00.000Z", 9950, 10120, 9940, 10090, true),
        makeCandle("2026-12-09T06:00:00.000Z", 10020, 10140, 10005, 10110, true),
      ],
      currentLtp: 10110,
      priceStatus: "LIVE",
      quoteTimestampIso: "2026-12-09T06:00:00.000Z",
      nowIso: "2026-12-09T06:00:00.000Z",
    });

    expect(retested.state).toBe("RETEST_CONFIRMED");
    expect(retested.retestConfirmedAtIso).toBe("2026-12-09T06:00:00.000Z");
  });

  it("10. Failed breakout is classified separately as RETEST_FAILED", () => {
    manager.evaluate({
      symbol: "BEL",
      direction: "BULLISH",
      breakoutLevel: 300,
      isBreakoutConfirmed: true,
      breakoutConfirmedAtIso: "2026-12-08T06:00:00.000Z",
      candles: [makeCandle("2026-12-08T06:00:00.000Z", 298, 304, 297, 303, true)],
      currentLtp: 303,
      priceStatus: "LIVE",
      quoteTimestampIso: "2026-12-08T06:00:00.000Z",
      nowIso: "2026-12-08T06:00:00.000Z",
    });

    const failed = manager.evaluate({
      symbol: "BEL",
      direction: "BULLISH",
      breakoutLevel: 300,
      isBreakoutConfirmed: false,
      candles: [
        makeCandle("2026-12-08T06:00:00.000Z", 298, 304, 297, 303, true),
        makeCandle("2026-12-09T06:00:00.000Z", 301, 302, 290, 291, true),
      ],
      currentLtp: 291,
      priceStatus: "LIVE",
      quoteTimestampIso: "2026-12-09T06:00:00.000Z",
      nowIso: "2026-12-09T06:00:00.000Z",
    });

    expect(failed.state).toBe("RETEST_FAILED");
    const views = manager.getCategoryViews();
    expect(views.retestCategory.map((r) => r.symbol)).not.toContain("BEL");
    expect(views.retestHistory.map((r) => r.symbol)).toContain("BEL");
  });

  it("11. Five NSE trading sessions expiry works correctly", () => {
    // Tue 2026-12-08 -> Wed 09 (1), Thu 10 (2), Fri 11 (3), Mon 14 (4), Tue 15 (5)
    expect(countNseTradingSessionsBetween("2026-12-08", "2026-12-14")).toBe(4);
    expect(countNseTradingSessionsBetween("2026-12-08", "2026-12-15")).toBe(5);

    manager.evaluate({
      symbol: "INFY",
      direction: "BULLISH",
      breakoutLevel: 1900,
      isBreakoutConfirmed: true,
      breakoutConfirmedAtIso: "2026-12-08T06:00:00.000Z",
      candles: [makeCandle("2026-12-08T06:00:00.000Z", 1890, 1920, 1885, 1915, true)],
      currentLtp: 1915,
      priceStatus: "LIVE",
      quoteTimestampIso: "2026-12-08T06:00:00.000Z",
      nowIso: "2026-12-08T06:00:00.000Z",
    });

    // Session 4 -> still RETEST_PENDING
    const day4 = manager.evaluate({
      symbol: "INFY",
      direction: "BULLISH",
      breakoutLevel: 1900,
      isBreakoutConfirmed: false,
      candles: [],
      currentLtp: 1930,
      priceStatus: "LIVE",
      quoteTimestampIso: "2026-12-14T06:00:00.000Z",
      nowIso: "2026-12-14T06:00:00.000Z",
    });
    expect(day4.state).toBe("RETEST_PENDING");
    expect(day4.sessionsRemaining).toBe(1);

    // Session 5 -> RETEST_EXPIRED
    const day5 = manager.evaluate({
      symbol: "INFY",
      direction: "BULLISH",
      breakoutLevel: 1900,
      isBreakoutConfirmed: false,
      candles: [],
      currentLtp: 1935,
      priceStatus: "LIVE",
      quoteTimestampIso: "2026-12-15T06:00:00.000Z",
      nowIso: "2026-12-15T06:00:00.000Z",
    });
    expect(day5.state).toBe("RETEST_EXPIRED");
    expect(day5.sessionsRemaining).toBe(0);
  });

  it("12. Weekends and official NSE holidays do not count toward 5-session expiry", () => {
    // Dec 2026: 2026-12-25 (Fri) is Christmas (in NSE_TRADING_HOLIDAYS), 26-27 Sat/Sun
    // Confirmed Wed 2026-12-23:
    // Thu 24 (1), Fri 25 HOLIDAY (0), Sat 26 (0), Sun 27 (0), Mon 28 (2), Tue 29 (3), Wed 30 (4), Thu 31 (5)
    expect(countNseTradingSessionsBetween("2026-12-23", "2026-12-28")).toBe(2);
    expect(countNseTradingSessionsBetween("2026-12-23", "2026-12-30")).toBe(4);
    expect(countNseTradingSessionsBetween("2026-12-23", "2026-12-31")).toBe(5);
  });

  it("13. Repeated scans do not reset the expiry timer", () => {
    const first = manager.evaluate({
      symbol: "RENUKA",
      direction: "BULLISH",
      breakoutLevel: 20,
      isBreakoutConfirmed: true,
      breakoutConfirmedAtIso: "2026-12-08T06:00:00.000Z",
      candles: [makeCandle("2026-12-08T06:00:00.000Z", 19.5, 20.5, 19.4, 20.4, true)],
      currentLtp: 20.4,
      priceStatus: "LIVE",
      quoteTimestampIso: "2026-12-08T06:00:00.000Z",
      nowIso: "2026-12-08T06:00:00.000Z",
    });

    // Re-scan 3 sessions later with same confirmed timestamp -> confirmedAtIso preserved
    const rescan = manager.evaluate({
      symbol: "RENUKA",
      direction: "BULLISH",
      breakoutLevel: 20,
      isBreakoutConfirmed: true,
      breakoutConfirmedAtIso: "2026-12-11T06:00:00.000Z",
      candles: [makeCandle("2026-12-11T06:00:00.000Z", 20.1, 20.8, 20.0, 20.7, true)],
      currentLtp: 20.7,
      priceStatus: "LIVE",
      quoteTimestampIso: "2026-12-11T06:00:00.000Z",
      nowIso: "2026-12-11T06:00:00.000Z",
    });

    expect(rescan.breakoutConfirmedAtIso).toBe(first.breakoutConfirmedAtIso);
    expect(rescan.sessionsElapsed).toBe(3);
    expect(rescan.sessionsRemaining).toBe(2);
  });

  it("14. Expired stocks disappear from active Retest category but remain in history", () => {
    manager.evaluate({
      symbol: "TATAMOTORS",
      direction: "BULLISH",
      breakoutLevel: 800,
      isBreakoutConfirmed: true,
      breakoutConfirmedAtIso: "2026-12-01T06:00:00.000Z",
      candles: [makeCandle("2026-12-01T06:00:00.000Z", 795, 812, 792, 810, true)],
      currentLtp: 810,
      priceStatus: "LIVE",
      quoteTimestampIso: "2026-12-01T06:00:00.000Z",
      nowIso: "2026-12-01T06:00:00.000Z",
    });

    // 5+ trading sessions later -> expires
    manager.evaluate({
      symbol: "TATAMOTORS",
      direction: "BULLISH",
      breakoutLevel: 800,
      isBreakoutConfirmed: false,
      candles: [],
      currentLtp: 825,
      priceStatus: "LIVE",
      quoteTimestampIso: "2026-12-08T06:00:00.000Z",
      nowIso: "2026-12-08T06:00:00.000Z",
    });

    const views = manager.getCategoryViews();
    expect(views.retestCategory.map((r) => r.symbol)).not.toContain("TATAMOTORS");
    expect(views.retestHistory.map((r) => r.symbol)).toContain("TATAMOTORS");
    expect(views.retestHistory[0].state).toBe("RETEST_EXPIRED");
  });

  it("15. A genuinely new breakout after expiry creates a new lifecycle event", () => {
    const first = manager.evaluate({
      symbol: "SBIN",
      direction: "BULLISH",
      breakoutLevel: 850,
      isBreakoutConfirmed: true,
      breakoutConfirmedAtIso: "2026-12-01T06:00:00.000Z",
      candles: [makeCandle("2026-12-01T06:00:00.000Z", 845, 860, 842, 858, true)],
      currentLtp: 858,
      priceStatus: "LIVE",
      quoteTimestampIso: "2026-12-01T06:00:00.000Z",
      nowIso: "2026-12-01T06:00:00.000Z",
    });

    // Expires on 2026-12-08 (5 trading sessions)
    manager.evaluate({
      symbol: "SBIN",
      direction: "BULLISH",
      breakoutLevel: 850,
      isBreakoutConfirmed: false,
      candles: [],
      currentLtp: 865,
      priceStatus: "LIVE",
      quoteTimestampIso: "2026-12-08T06:00:00.000Z",
      nowIso: "2026-12-08T06:00:00.000Z",
    });

    // New independent breakout on 2026-12-10 at higher level 880
    const second = manager.evaluate({
      symbol: "SBIN",
      direction: "BULLISH",
      breakoutLevel: 880,
      isBreakoutConfirmed: true,
      breakoutConfirmedAtIso: "2026-12-10T06:00:00.000Z",
      candles: [makeCandle("2026-12-10T06:00:00.000Z", 875, 892, 874, 890, true)],
      currentLtp: 890,
      priceStatus: "LIVE",
      quoteTimestampIso: "2026-12-10T06:00:00.000Z",
      nowIso: "2026-12-10T06:00:00.000Z",
    });

    expect(second.cycleId).not.toBe(first.cycleId);
    expect(second.state).toBe("RETEST_PENDING");
    expect(manager.getCategoryViews().retestCategory.map((r) => r.symbol)).toContain("SBIN");
    expect(manager.getCategoryViews().retestHistory.map((r) => r.cycleId)).toContain(first.cycleId);
  });

  it("16. Existing paper positions and risk controls remain unchanged, and stale/unavailable prices fail closed for paper entries", () => {
    expect(isTrustedPriceForPaperEntry("LIVE", 1386.5)).toBe(true);
    expect(isTrustedPriceForPaperEntry("DELAYED", 1386.5)).toBe(true);
    expect(isTrustedPriceForPaperEntry("STALE", 1386.5)).toBe(false);
    expect(isTrustedPriceForPaperEntry("UNAVAILABLE", null)).toBe(false);

    const isolatedAutoPaper = new AutomatedBreakoutPaperTradingEngine({
      enableDiskPersistence: false,
    });
    isolatedAutoPaper.stopAutoPaperTrading("2026-12-08T06:00:00.000Z");
    const engine = new AIStockPatternAndPaperTradeEngine({
      autoPaperEngine: isolatedAutoPaper,
    });
    const beforeOpenCount = isolatedAutoPaper.getSnapshot().openPaperPositions.length;

    // Even if autoPaperTrading is enabled, STALE or UNAVAILABLE prices must NOT open a position
    isolatedAutoPaper.startAutoPaperTrading("2026-12-08T06:00:00.000Z");
    const staleEval = engine.evaluateStockAndOptionallyTriggerPaperTrade({
      symbol: "RAYMOND",
      companyName: "Raymond Ltd",
      exchange: "NSE",
      currentPrice: 1358.3,
      priceStatus: "STALE",
      dataFreshness: "STALE",
      dataTimestampIso: "2026-12-07T06:00:00.000Z",
      candles: [
        makeCandle("2026-12-07T06:00:00.000Z", 1340, 1365, 1335, 1358.3, true),
      ],
    });
    expect(staleEval.paperTradeTriggered).toBe(false);
    expect(isolatedAutoPaper.getSnapshot().openPaperPositions.length).toBe(beforeOpenCount);

    isolatedAutoPaper.stopAutoPaperTrading("2026-12-08T06:00:00.000Z");
    const snap = engine.getSnapshot();
    expect(snap.safetyInvariants).toEqual({
      liveTrading: false,
      brokerExecution: false,
      realBrokerOrders: 0,
      paperTradingOnly: true,
      failClosedOnRiskFailure: true,
    });
    expect(snap.controls.autoPaperTradeEnabled).toBe(false);
  });

  it("17. Backend restart & lifecycle restoration preserves original breakout timestamp and expiry", async () => {
    const storedRows: Array<Record<string, unknown>> = [
      {
        cycle_id: "BRK-RAYMOND-BULLISH-2026-12-08T06:00:00.000Z-1400",
        user_id: "user-1",
        symbol: "RAYMOND",
        direction: "BULLISH",
        state: "RETEST_PENDING",
        breakout_level: 1400,
        retest_tolerance_inr: 12.5,
        breakout_confirmed_at: "2026-12-08T06:00:00.000Z",
        breakout_confirmed_session_date_ist: "2026-12-08",
        sessions_elapsed: 0,
        sessions_remaining: 5,
        max_sessions: 5,
        version: 1,
        updated_at: "2026-12-08T06:00:00.000Z",
      },
    ];

    const fakeSupabase = {
      from: () => ({
        select: () => ({
          order: () => ({
            eq: async () => ({ data: storedRows, error: null }),
          }),
        }),
        update: () => ({
          eq: () => ({
            eq: () => ({
              eq: () => ({
                select: async () => ({
                  data: [{ cycle_id: storedRows[0].cycle_id }],
                  error: null,
                }),
              }),
            }),
          }),
        }),
      }),
    };

    const restartedMgr = new BreakoutRetestLifecycleManager(
      () => fakeSupabase as never
    );
    const hydrateRes = await restartedMgr.hydrateFromSupabaseAsync(
      "user-1",
      "2026-12-10T06:00:00.000Z"
    );

    expect(hydrateRes.hydrated).toBe(true);
    expect(hydrateRes.restoredCount).toBe(1);
    const views = restartedMgr.getCategoryViews("user-1");
    expect(views.retestCategory).toHaveLength(1);
    expect(views.retestCategory[0].breakoutConfirmedAtIso).toBe(
      "2026-12-08T06:00:00.000Z"
    );
    expect(views.retestCategory[0].sessionsElapsed).toBe(2);
    expect(views.retestCategory[0].sessionsRemaining).toBe(3);
  });

  it("18. Duplicate prevention after backend restart does not recreate breakout or reset expiry", async () => {
    const storedRows: Array<Record<string, unknown>> = [
      {
        cycle_id: "BRK-RAYMOND-BULLISH-2026-12-08T06:00:00.000Z-1400",
        user_id: "user-1",
        symbol: "RAYMOND",
        direction: "BULLISH",
        state: "RETEST_PENDING",
        breakout_level: 1400,
        retest_tolerance_inr: 12.5,
        breakout_confirmed_at: "2026-12-08T06:00:00.000Z",
        breakout_confirmed_session_date_ist: "2026-12-08",
        sessions_elapsed: 0,
        sessions_remaining: 5,
        max_sessions: 5,
        version: 1,
        updated_at: "2026-12-08T06:00:00.000Z",
      },
    ];

    const fakeSupabase = {
      from: () => ({
        select: () => ({
          order: () => ({
            eq: async () => ({ data: storedRows, error: null }),
          }),
        }),
        update: () => ({
          eq: () => ({
            eq: () => ({
              eq: () => ({
                select: async () => ({
                  data: [{ cycle_id: storedRows[0].cycle_id }],
                  error: null,
                }),
              }),
            }),
          }),
        }),
      }),
    };

    const restartedMgr = new BreakoutRetestLifecycleManager(
      () => fakeSupabase as never
    );
    await restartedMgr.hydrateFromSupabaseAsync(
      "user-1",
      "2026-12-10T06:00:00.000Z"
    );

    // Repeated scan tries to confirm same breakout again
    const afterScan = restartedMgr.evaluate({
      userId: "user-1",
      symbol: "RAYMOND",
      direction: "BULLISH",
      breakoutLevel: 1400,
      isBreakoutConfirmed: true,
      breakoutConfirmedAtIso: "2026-12-10T06:00:00.000Z",
      candles: [],
      currentLtp: 1420,
      priceStatus: "DELAYED",
      quoteTimestampIso: "2026-12-10T06:00:00.000Z",
      nowIso: "2026-12-10T06:00:00.000Z",
    });

    expect(afterScan.cycleId).toBe(
      "BRK-RAYMOND-BULLISH-2026-12-08T06:00:00.000Z-1400"
    );
    expect(afterScan.breakoutConfirmedAtIso).toBe("2026-12-08T06:00:00.000Z");
    expect(afterScan.sessionsElapsed).toBe(2);
    expect(restartedMgr.getCategoryViews("user-1").breakoutCategory).toHaveLength(0);
  });

  it("19. Five-session expiry triggers immediately on restoration after restart", async () => {
    const storedRows: Array<Record<string, unknown>> = [
      {
        cycle_id: "BRK-INFY-BULLISH-2026-12-01T06:00:00.000Z-1900",
        user_id: "user-1",
        symbol: "INFY",
        direction: "BULLISH",
        state: "RETEST_PENDING",
        breakout_level: 1900,
        retest_tolerance_inr: 15,
        breakout_confirmed_at: "2026-12-01T06:00:00.000Z",
        breakout_confirmed_session_date_ist: "2026-12-01",
        sessions_elapsed: 0,
        sessions_remaining: 5,
        max_sessions: 5,
        version: 1,
        updated_at: "2026-12-01T06:00:00.000Z",
      },
    ];

    const fakeSupabase = {
      from: () => ({
        select: () => ({
          order: () => ({
            eq: async () => ({ data: storedRows, error: null }),
          }),
        }),
        update: () => ({
          eq: () => ({
            eq: () => ({
              eq: () => ({
                select: async () => ({
                  data: [{ cycle_id: storedRows[0].cycle_id }],
                  error: null,
                }),
              }),
            }),
          }),
        }),
      }),
    };

    const restartedMgr = new BreakoutRetestLifecycleManager(
      () => fakeSupabase as never
    );
    await restartedMgr.hydrateFromSupabaseAsync(
      "user-1",
      "2026-12-08T06:00:00.000Z" // 5 NSE sessions later
    );

    const views = restartedMgr.getCategoryViews("user-1");
    expect(views.retestCategory).toHaveLength(0);
    expect(views.retestHistory).toHaveLength(1);
    expect(views.retestHistory[0].state).toBe("RETEST_EXPIRED");
  });

  it("20. Persistence unavailable fails closed without creating duplicate breakout cycles", async () => {
    const failingMgr = new BreakoutRetestLifecycleManager(() => null);
    const hydrateRes = await failingMgr.hydrateFromSupabaseAsync("user-1");
    expect(hydrateRes.hydrated).toBe(false);
    expect(failingMgr.getPersistenceStatus().healthy).toBe(false);

    const res = await failingMgr.evaluateAndPersistAsync(
      {
        userId: "user-1",
        symbol: "RAYMOND",
        direction: "BULLISH",
        breakoutLevel: 1400,
        isBreakoutConfirmed: true,
        breakoutConfirmedAtIso: "2026-12-08T06:00:00.000Z",
        candles: [],
        currentLtp: 1410,
        priceStatus: "DELAYED",
        quoteTimestampIso: "2026-12-08T06:00:00.000Z",
        nowIso: "2026-12-08T06:00:00.000Z",
      },
      { requireDurablePersistence: true }
    );

    expect(res.blockedByPersistence).toBe(true);
    expect(res.persisted).toBe(false);
    expect(res.record).toBeNull();
    expect(failingMgr.getCategoryViews("user-1").retestCategory).toHaveLength(0);
  });

  it("21. Delayed Yahoo Finance data NEVER receives LIVE status even if regularMarketTime is within 2 minutes", () => {
    const openNowMs = Date.parse("2026-12-08T05:00:00.000Z"); // 10:30 IST (MARKET_OPEN)
    const quoteTimeSec = Math.floor((openNowMs - 10_000) / 1000); // 10 seconds ago

    const quote = buildCanonicalNseQuoteFromYahooMeta({
      requestedSymbol: "RAYMOND",
      meta: {
        symbol: "RAYMOND.NS",
        exchangeName: "NSI",
        currency: "INR",
        regularMarketPrice: 1386.5,
        regularMarketTime: quoteTimeSec,
        exchangeDataDelayedBy: 15,
      },
      nowMs: openNowMs,
      provider: "YAHOO_FINANCE_NSE",
    });

    expect(quote.status).toBe("DELAYED");
    expect(quote.status).not.toBe("LIVE");
    expect(quote.quoteTimestampIso).not.toBe(quote.responseTimestampIso);
    expect(quote.exchangeDataDelayedByMinutes).toBe(15);
  });

  it("22. User-scoped lifecycle isolation prevents cross-user data exposure", () => {
    manager.evaluate({
      userId: "user-alpha",
      symbol: "RAYMOND",
      direction: "BULLISH",
      breakoutLevel: 1400,
      isBreakoutConfirmed: true,
      breakoutConfirmedAtIso: "2026-12-08T06:00:00.000Z",
      candles: [],
      currentLtp: 1415,
      priceStatus: "DELAYED",
      quoteTimestampIso: "2026-12-08T06:00:00.000Z",
      nowIso: "2026-12-08T06:00:00.000Z",
    });

    expect(manager.getCategoryViews("user-alpha").retestCategory).toHaveLength(1);
    expect(manager.getCategoryViews("user-beta").retestCategory).toHaveLength(0);
  });
});
