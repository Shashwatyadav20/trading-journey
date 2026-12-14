import { describe, expect, it } from "vitest";
import { fetchYahoo15mCandlesForSymbol } from "../../ai/breakout/AIUniverseProductionService";
import { BreakoutRetestLifecycleManager } from "../../ai/breakout/BreakoutRetestLifecycleManager";

describe("Phase 26.2.136 — Exchange .NS/.BO Fallback & WAITING_FOR_RETEST 15m Eligibility", () => {
  it("falls back from .NS to .BO in fetchYahoo15mCandlesForSymbol when .NS is unavailable", async () => {
    const nowMs = Date.parse("2026-12-14T04:20:00.000Z");
    const barSec = Math.floor((nowMs - 15 * 60_000) / 1000);
    const requestedUrls: string[] = [];

    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url.includes("SKFINDUS.NS")) {
        return new Response("Not Found", { status: 404 });
      }
      return new Response(
        JSON.stringify({
          chart: {
            result: [
              {
                meta: {
                  symbol: "SKFINDUS.BO",
                  exchangeName: "BSE",
                  regularMarketPrice: 2799.5,
                  regularMarketTime: Math.floor(nowMs / 1000),
                  chartPreviousClose: 2770,
                },
                timestamp: [barSec],
                indicators: {
                  quote: [
                    {
                      open: [2775],
                      high: [2805],
                      low: [2770],
                      close: [2799.5],
                      volume: [12500],
                    },
                  ],
                },
              },
            ],
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    };

    const res = await fetchYahoo15mCandlesForSymbol(
      "SKFINDUS",
      mockFetch,
      5000,
      nowMs
    );

    expect(requestedUrls.some((u) => u.includes("SKFINDUS.NS"))).toBe(true);
    expect(requestedUrls.some((u) => u.includes("SKFINDUS.BO"))).toBe(true);
    expect(res.candles15m.length).toBe(1);
    expect(res.currentPrice).toBe(2799.5);
    expect(res.dataFreshness).toBe("FRESH");
    expect(res.canonicalQuote?.provider).toBe("YAHOO_FINANCE_BSE");
  });

  it("reports hasActivePendingSymbol=true for symbols in RETEST_PENDING so 15m refresh never skips them", () => {
    const mgr = new BreakoutRetestLifecycleManager();
    mgr.evaluate({
      symbol: "SKFINDUS",
      direction: "BULLISH",
      breakoutLevel: 2750,
      retestToleranceInr: 10,
      confirmedBreakout: true,
      confirmedAtIso: "2026-12-09T04:45:00.000Z",
      candles: [
        {
          timestampIso: "2026-12-09T04:30:00.000Z",
          open: 2740,
          high: 2765,
          low: 2738,
          close: 2762,
          volume: 50000,
          isComplete: true,
        },
      ],
      currentLtp: 2770,
      priceStatus: "DELAYED",
      nowIso: "2026-12-09T04:45:00.000Z",
    });

    expect(mgr.hasActivePendingSymbol("SKFINDUS")).toBe(true);
    expect(mgr.hasActivePendingSymbol("SKFINDUS.NS")).toBe(true);
    expect(mgr.hasActivePendingSymbol("NONEXISTENT")).toBe(false);
  });
});

