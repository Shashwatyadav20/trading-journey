import { describe, expect, it } from "vitest";
import { AIStockPatternAndPaperTradeEngine } from "../../ai/breakout/AIStockPatternAndPaperTradeEngine";
import { BreakoutRetestLifecycleManager } from "../../ai/breakout/BreakoutRetestLifecycleManager";
import {
  selectQualifiedConsolidations,
  selectQualifiedImpulseMoves,
} from "../../../../lib/ai/aiStocksPageHelpers";
import { buildWaitingForRetestCards } from "../../../../lib/ai/waitingForRetestHelpers";
import type { Phase20OhlcvCandle } from "../../../../lib/ai/aiStockPatternPhase20Types";

function makeBar(iso: string, o: number, h: number, l: number, c: number, v: number): Phase20OhlcvCandle {
  return { timestampIso: iso, timestampIst: iso, open: o, high: h, low: l, close: c, volume: v, isComplete: true };
}

describe("Phase 26.2.140 — Live .NS/.BO Price Overlay Across All 5 Scanner Tabs", () => {
  it("updates currentPrice, ltp, impulseMovePct, distanceToBreakoutPct, and Waiting for Retest prices from live quotes", async () => {
    const lifecycleMgr = new BreakoutRetestLifecycleManager();
    const engine = new AIStockPatternAndPaperTradeEngine({
      lifecycleManager: lifecycleMgr,
      autoPaperTradeEnabled: false,
    });

    // 1. Seed a stock in Consolidation (old candle close = 535, breakout = 540)
    const consCandles: Phase20OhlcvCandle[] = [];
    for (let i = 0; i < 6; i++) {
      consCandles.push(makeBar(`2026-12-08T0${4 + i}:00:00.000Z`, 500, 504, 498, 501, 100_000));
    }
    consCandles.push(makeBar("2026-12-10T04:00:00.000Z", 501, 520, 500, 518, 250_000));
    consCandles.push(makeBar("2026-12-10T08:00:00.000Z", 518, 540, 517, 536, 260_000));
    consCandles.push(makeBar("2026-12-11T04:00:00.000Z", 536, 539, 530, 533, 80_000));
    consCandles.push(makeBar("2026-12-11T08:00:00.000Z", 533, 539, 531, 535, 75_000));
    consCandles.push(makeBar("2026-12-14T04:00:00.000Z", 535, 540, 532, 535, 70_000));

    await engine.evaluatePersistedUniverseRowsAsync(
      [
        {
          symbol: "LAURUSLABS",
          companyName: "Laurus Labs Ltd",
          exchange: "NSE",
          sector: "Pharma",
          currentPrice: 535,
          dataTimestampIso: "2026-12-14T08:00:00.000Z",
          dataFreshness: "FRESH",
          priorityScore: 80,
          aiConvictionScore: null,
          candles: consCandles,
          sourceProvider: "TEST",
        },
      ],
      null,
      "2026-12-15T05:30:00.000Z",
      { skip15mFetch: true, requireDurablePersistence: false }
    );

    // 2. Seed an active Waiting for Retest stock (RPEL)
    lifecycleMgr.evaluate({
      symbol: "RPEL",
      direction: "BULLISH",
      breakoutLevel: 2138,
      isBreakoutConfirmed: true,
      breakoutConfirmedAtIso: "2026-12-14T04:00:00.000Z",
      candles: consCandles,
      currentLtp: 2140,
      priceStatus: "DELAYED",
      quoteTimestampIso: "2026-12-14T04:00:00.000Z",
      nowIso: "2026-12-15T05:30:00.000Z",
    });

    const nowMs = Date.parse("2026-12-15T05:30:00.000Z"); // 11:00 IST (market open)
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      const isRpel = url.includes("RPEL");
      const price = isRpel ? 2155.5 : 538.5;
      const sym = isRpel ? "RPEL.NS" : "LAURUSLABS.NS";
      return new Response(
        JSON.stringify({
          chart: {
            result: [
              {
                meta: {
                  symbol: sym,
                  exchangeName: "NSI",
                  regularMarketPrice: price,
                  regularMarketTime: Math.floor(nowMs / 1000),
                  chartPreviousClose: isRpel ? 2130 : 530,
                },
                timestamp: [Math.floor(nowMs / 1000) - 300],
                indicators: { quote: [{ close: [price] }] },
              },
            ],
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    };

    const overlayRes = await engine.refreshLiveQuotesForScannerSetupsAsync({
      force: true,
      fetchImpl: mockFetch,
      nowMs,
    });

    expect(overlayRes.updatedCount).toBe(2);
    expect(overlayRes.failedSymbols).toEqual([]);

    const snap = engine.getSnapshot("2026-12-15T05:30:00.000Z", {
      includeAllUniverseStocks: true,
    });

    // Consolidation card uses live 538.50 price & updated distance to 540 breakout
    const consCards = selectQualifiedConsolidations({ scannerSnapshot: snap });
    expect(consCards.length).toBe(1);
    expect(consCards[0].currentPrice).toBe(538.5);
    expect(consCards[0].distanceToBreakoutInr).toBe(1.5);

    // Waiting for Retest card uses live 2155.50 price
    const retestCards = buildWaitingForRetestCards({
      pendingRecords: snap.retestCategoryRecords ?? [],
      evaluatedStocks: snap.evaluatedStocks,
    });
    expect(retestCards.length).toBe(1);
    expect(retestCards[0].currentPrice).toBe(2155.5);

    // Ensure selectQualifiedImpulseMoves dynamically reflects live price if an impulse is active
    const impCards = selectQualifiedImpulseMoves({
      scannerSnapshot: {
        ...snap,
        evaluatedStocks: [
          {
            ...snap.evaluatedStocks[0],
            symbol: "IMPULSE1",
            consolidationLifecycleState: "IMPULSE_DETECTED",
            currentPrice: 106,
            ltp: 110,
            consolidation: { ...snap.evaluatedStocks[0].consolidation, detected: false },
            bullishImpulse: {
              ...snap.evaluatedStocks[0].bullishImpulse,
              detected: true,
              consecutiveBullishCandles: 2,
              impulseOriginLow: 100,
              impulseMovePct: 6.0,
              avgBodyToRangeRatio: 0.75,
              volumeExpansionRatio: 2.2,
              volumeExpanded: true,
            },
          } as never,
        ],
      },
    });
    expect(impCards.length).toBe(1);
    expect(impCards[0].currentPrice).toBe(110);
    expect(impCards[0].impulseMovePct).toBe(10);
  });
});

