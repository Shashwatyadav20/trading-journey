import React from "react";
import fs from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { NseMarketDataRefreshEngine } from "../../market/NseMarketDataRefreshEngine";
import { buildCanonicalNseQuoteFromYahooMeta } from "../../market/canonicalNsePrice";
import { AIStockPatternAndPaperTradeDashboard } from "../../../../components/ai/breakout-scanner/AIStockPatternAndPaperTradeDashboard";
import type { PersistedUniverseStockRow } from "../../ai/breakout/AIUniverseProductionService";
import type { Phase20PatternScannerSnapshot } from "../../../../lib/ai/aiStockPatternPhase20Types";

function makeValidQuoteOutput(symbol: string, ltp: number, nowMs: number) {
  const quoteTsSec = Math.floor((nowMs - 30_000) / 1000);
  const canonicalQuote = buildCanonicalNseQuoteFromYahooMeta({
    requestedSymbol: symbol,
    meta: {
      symbol: `${symbol}.NS`,
      exchangeName: "NSI",
      currency: "INR",
      regularMarketPrice: ltp,
      regularMarketTime: quoteTsSec,
      exchangeDataDelayedBy: 15,
    },
    candleClose: ltp - 1.5,
    candleTimestampIso: new Date((quoteTsSec - 3600) * 1000).toISOString(),
    nowMs,
  });
  return {
    candles: [
      {
        timestampIso: new Date((quoteTsSec - 3600) * 1000).toISOString(),
        open: ltp - 3,
        high: ltp + 1,
        low: ltp - 4,
        close: ltp - 1.5,
        volume: 15_000,
        isComplete: true,
        timeframe: "4H" as const,
      },
    ],
    currentPrice: canonicalQuote.ltp,
    lastTimestampIso: canonicalQuote.quoteTimestampIso,
    canonicalQuote,
  };
}

describe("Phase 26.2.58 — Permanent NSE Market Data Freshness Engine (16 Tests)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("1. All-symbol batch cursor progresses and increments cyclesCompleted on wrap", async () => {
    const universe = ["AAA", "BBB", "CCC", "DDD", "EEE"];
    const nowMs = Date.parse("2026-12-08T05:00:00.000Z");
    const engine = new NseMarketDataRefreshEngine({
      config: { batchSize: 2, concurrency: 1, minRequestSpacingMs: 0, maxRetries: 0 },
      getUniverseSymbols: () => universe,
      fetcher: async (sym) => makeValidQuoteOutput(sym, 100, nowMs),
    });

    const b1 = await engine.runBatchAsync({ nowMs });
    expect(b1.processedSymbols).toEqual(["AAA", "BBB"]);
    expect(b1.telemetry.refreshCursor).toBe(2);
    expect(b1.telemetry.cyclesCompleted).toBe(0);

    const b2 = await engine.runBatchAsync({ nowMs });
    expect(b2.processedSymbols).toEqual(["CCC", "DDD"]);
    expect(b2.telemetry.refreshCursor).toBe(4);

    const b3 = await engine.runBatchAsync({ nowMs });
    expect(b3.processedSymbols).toEqual(["EEE", "AAA"]);
    expect(b3.telemetry.refreshCursor).toBe(1);
    expect(b3.telemetry.cyclesCompleted).toBe(1);
  });

  it("2. Full-universe coverage visits every symbol across rotating batches", async () => {
    const universe = ["S1", "S2", "S3", "S4", "S5", "S6"];
    const nowMs = Date.parse("2026-12-08T05:00:00.000Z");
    const visited = new Set<string>();
    const engine = new NseMarketDataRefreshEngine({
      config: { batchSize: 2, concurrency: 2, minRequestSpacingMs: 0, maxRetries: 0 },
      getUniverseSymbols: () => universe,
      fetcher: async (sym) => {
        visited.add(sym);
        return makeValidQuoteOutput(sym, 200, nowMs);
      },
    });

    await engine.runBatchAsync({ nowMs });
    await engine.runBatchAsync({ nowMs });
    await engine.runBatchAsync({ nowMs });

    expect(Array.from(visited).sort()).toEqual(universe);
  });

  it("3. Restart recovery restores persistent refreshCursor and symbol metadata", async () => {
    const fakeSb = {
      from: (table: string) => ({
        select: () =>
          table === "ai_market_data_refresh_state"
            ? {
                eq: () => ({
                  maybeSingle: async () => ({
                    data: {
                      id: "GLOBAL_NSE",
                      refresh_cursor: 42,
                      cycles_completed: 3,
                      last_batch_started_at: "2026-12-08T04:00:00.000Z",
                      last_batch_completed_at: "2026-12-08T04:01:00.000Z",
                    },
                    error: null,
                  }),
                }),
              }
            : Promise.resolve({
                data: [
                  {
                    symbol: "JAYAGROGN",
                    last_attempt_at: "2026-12-08T04:00:00.000Z",
                    last_successful_fetch_at: "2026-12-08T04:00:00.000Z",
                    last_quote_timestamp: "2026-12-08T03:45:00.000Z",
                    last_candle_timestamp: "2026-12-07T07:45:00.000Z",
                    last_error: null,
                    consecutive_failures: 0,
                    next_retry_at: null,
                    price_status: "DELAYED",
                    data_freshness: "FRESH",
                  },
                ],
                error: null,
              }),
      }),
    };

    const engine = new NseMarketDataRefreshEngine({
      getSupabaseClient: () => fakeSb as never,
      getUniverseSymbols: () => Array.from({ length: 100 }, (_, i) => `SYM${i}`),
    });
    const res = await engine.hydrateStateAsync();
    expect(res.hydrated).toBe(true);
    expect(res.restoredMetaCount).toBe(1);
    expect(engine.getTelemetry().refreshCursor).toBe(42);
    expect(engine.getTelemetry().cyclesCompleted).toBe(3);
    expect(engine.getSymbolMeta("JAYAGROGN")?.priceStatus).toBe("DELAYED");
  });

  it("4. Duplicate concurrent refreshes of same symbol and overlapping batch runs are prevented", async () => {
    const nowMs = Date.parse("2026-12-08T05:00:00.000Z");
    let fetchCalls = 0;
    const engine = new NseMarketDataRefreshEngine({
      config: { batchSize: 1, concurrency: 1, minRequestSpacingMs: 0, maxRetries: 0 },
      getUniverseSymbols: () => ["JAYAGROGN"],
      fetcher: async (sym) => {
        fetchCalls += 1;
        await new Promise((r) => setTimeout(r, 30));
        return makeValidQuoteOutput(sym, 244.49, nowMs);
      },
    });

    const [s1, s2] = await Promise.all([
      engine.refreshSingleSymbolAsync("JAYAGROGN", nowMs),
      engine.refreshSingleSymbolAsync("JAYAGROGN", nowMs),
    ]);
    expect(fetchCalls).toBe(1);
    expect([s1.updated, s2.updated].filter(Boolean)).toHaveLength(1);

    const [b1, b2] = await Promise.all([
      engine.runBatchAsync({ nowMs }),
      engine.runBatchAsync({ nowMs }),
    ]);
    expect([b1.executed, b2.executed].sort()).toEqual([false, true]);
  });

  it("5. Provider rate limiting enforces minRequestSpacingMs via sleepFn", async () => {
    const sleepCalls: number[] = [];
    const nowMs = Date.parse("2026-12-08T05:00:00.000Z");
    const engine = new NseMarketDataRefreshEngine({
      config: { batchSize: 2, concurrency: 1, minRequestSpacingMs: 250, maxRetries: 0 },
      getUniverseSymbols: () => ["A", "B"],
      sleepFn: async (ms) => {
        sleepCalls.push(ms);
      },
      fetcher: async (sym) => makeValidQuoteOutput(sym, 100, nowMs),
    });

    await engine.runBatchAsync({ nowMs });
    expect(sleepCalls.length).toBeGreaterThanOrEqual(1);
    expect(sleepCalls.some((ms) => ms > 0 && ms <= 250)).toBe(true);
  });

  it("6. Bounded retry with exponential backoff recovers transient failure", async () => {
    const sleepCalls: number[] = [];
    const nowMs = Date.parse("2026-12-08T05:00:00.000Z");
    let attempts = 0;
    const engine = new NseMarketDataRefreshEngine({
      config: {
        batchSize: 1,
        concurrency: 1,
        minRequestSpacingMs: 0,
        maxRetries: 2,
        baseBackoffMs: 100,
      },
      sleepFn: async (ms) => {
        sleepCalls.push(ms);
      },
      fetcher: async (sym) => {
        attempts += 1;
        if (attempts < 3) {
          throw new Error("Transient 503");
        }
        return makeValidQuoteOutput(sym, 244.49, nowMs);
      },
    });

    const res = await engine.refreshSingleSymbolAsync("JAYAGROGN", nowMs);
    expect(res.updated).toBe(true);
    expect(attempts).toBe(3);
    expect(sleepCalls).toEqual([100, 200]);
  });

  it("7. Failed-symbol isolation allows remaining batch symbols to succeed", async () => {
    const nowMs = Date.parse("2026-12-08T05:00:00.000Z");
    const engine = new NseMarketDataRefreshEngine({
      config: { batchSize: 3, concurrency: 1, minRequestSpacingMs: 0, maxRetries: 0 },
      getUniverseSymbols: () => ["GOOD1", "BAD", "GOOD2"],
      fetcher: async (sym) => {
        if (sym === "BAD") throw new Error("Yahoo 404");
        return makeValidQuoteOutput(sym, 500, nowMs);
      },
    });

    const batch = await engine.runBatchAsync({ nowMs });
    expect(batch.updatedCount).toBe(2);
    expect(batch.failedCount).toBe(1);
    expect(engine.getSnapshot("GOOD1")?.currentPrice).toBe(500);
    expect(engine.getSnapshot("GOOD2")?.currentPrice).toBe(500);
    expect(engine.getSymbolMeta("BAD")?.lastError).toContain("Yahoo 404");
  });

  it("8. Stale quote rejection prevents marking old quote as FRESH despite recent retrieval", async () => {
    const nowMs = Date.parse("2026-12-08T05:00:00.000Z");
    const oldQuoteSec = Math.floor(Date.parse("2026-11-27T07:45:00.000Z") / 1000);
    const engine = new NseMarketDataRefreshEngine({
      config: { minRequestSpacingMs: 0, maxRetries: 0 },
      fetcher: async (sym) => {
        const canonicalQuote = buildCanonicalNseQuoteFromYahooMeta({
          requestedSymbol: sym,
          meta: {
            symbol: `${sym}.NS`,
            exchangeName: "NSI",
            currency: "INR",
            regularMarketPrice: 220.49,
            regularMarketTime: oldQuoteSec,
          },
          candleClose: 220.49,
          nowMs,
        });
        return {
          candles: [],
          currentPrice: canonicalQuote.ltp,
          lastTimestampIso: canonicalQuote.quoteTimestampIso,
          canonicalQuote,
        };
      },
    });

    const res = await engine.refreshSingleSymbolAsync("JAYAGROGN", nowMs);
    expect(res.updated).toBe(false);
    expect(res.quote?.status).toBe("STALE");
    expect(res.meta.dataFreshness).not.toBe("FRESH");
  });

  it("9. Historical candle close is never substituted for missing LTP", async () => {
    const nowMs = Date.parse("2026-12-08T05:00:00.000Z");
    const engine = new NseMarketDataRefreshEngine({
      config: { minRequestSpacingMs: 0, maxRetries: 0 },
      fetcher: async (sym) => {
        const canonicalQuote = buildCanonicalNseQuoteFromYahooMeta({
          requestedSymbol: sym,
          meta: {
            symbol: `${sym}.NS`,
            exchangeName: "NSI",
            currency: "INR",
          },
          candleClose: 241.4,
          nowMs,
        });
        return {
          candles: [],
          currentPrice: canonicalQuote.ltp,
          lastTimestampIso: null,
          canonicalQuote,
        };
      },
    });

    const res = await engine.refreshSingleSymbolAsync("JAYAGROGN", nowMs);
    expect(res.updated).toBe(false);
    expect(res.quote?.ltp).toBeNull();
    expect(res.quote?.candleClose).toBe(241.4);
    expect(res.quote?.status).toBe("UNAVAILABLE");
  });

  it("10. Yahoo delayed quote is always classified DELAYED, never LIVE", async () => {
    const nowMs = Date.parse("2026-12-08T05:00:00.000Z"); // MARKET_OPEN
    const engine = new NseMarketDataRefreshEngine({
      config: { minRequestSpacingMs: 0, maxRetries: 0 },
      fetcher: async (sym) => makeValidQuoteOutput(sym, 244.49, nowMs),
    });

    const res = await engine.refreshSingleSymbolAsync("JAYAGROGN", nowMs);
    expect(res.updated).toBe(true);
    expect(res.quote?.status).toBe("DELAYED");
    expect(res.quote?.status).not.toBe("LIVE");
  });

  it("11. Invalid/failed quote preserves previous valid snapshot and marks it STALE", async () => {
    const nowMs = Date.parse("2026-12-08T05:00:00.000Z");
    const prevRow: PersistedUniverseStockRow = {
      symbol: "JAYAGROGN",
      companyName: "Jayant Agro",
      exchange: "NSE",
      sector: "Chemicals",
      currentPrice: 241.4,
      dataTimestampIso: "2026-12-07T07:45:00.000Z",
      dataFreshness: "FRESH",
      priorityScore: 50,
      aiConvictionScore: null,
      candles: [],
      sourceProvider: "YAHOO_FINANCE_NSE",
      lastScannedAtIso: "2026-12-07T07:45:00.000Z",
    };

    const engine = new NseMarketDataRefreshEngine({
      config: { minRequestSpacingMs: 0, maxRetries: 0 },
      fetcher: async () => {
        throw new Error("Network timeout");
      },
    });
    engine.seedExistingSnapshotForTests(prevRow);

    const res = await engine.refreshSingleSymbolAsync("JAYAGROGN", nowMs);
    expect(res.updated).toBe(false);
    expect(res.preservedPreviousOnError).toBe(true);
    expect(res.snapshot?.currentPrice).toBe(241.4);
    expect(res.snapshot?.dataFreshness).toBe("STALE");
    expect(res.meta.priceStatus).toBe("UNAVAILABLE");
  });

  it("12. Persistence failure is captured cleanly without crashing batch", async () => {
    const nowMs = Date.parse("2026-12-08T05:00:00.000Z");
    const engine = new NseMarketDataRefreshEngine({
      config: { minRequestSpacingMs: 0, maxRetries: 0 },
      fetcher: async (sym) => makeValidQuoteOutput(sym, 244.49, nowMs),
      snapshotStore: {
        getExistingRow: () => null,
        upsertRow: () => undefined,
        persistRowsToDb: async () => ({
          persisted: false,
          error: "DB_WRITE_DENIED",
        }),
      },
    });

    const res = await engine.refreshSingleSymbolAsync("JAYAGROGN", nowMs);
    expect(res.updated).toBe(true);
    expect(res.persistedToDb).toBe(false);
    expect(res.persistenceError).toBe("DB_WRITE_DENIED");
  });

  it("13. Data refresh engine is strictly isolated from paper trade creation and execution", () => {
    const src = fs.readFileSync(
      path.resolve(__dirname, "../../market/NseMarketDataRefreshEngine.ts"),
      "utf8"
    );
    expect(src).not.toContain("AutomatedBreakoutPaperTradingEngine");
    expect(src).not.toContain("create_paper_trade_atomic");
    expect(src).not.toContain("processBreakoutSignalAutomatically");
    expect(src).not.toContain("evaluateStockAndOptionallyTriggerPaperTrade");
  });

  it("14. Open-position symbols are prioritized for display-only refresh without modifying positions", async () => {
    const nowMs = Date.parse("2026-12-08T05:00:00.000Z");
    const openPositions = ["ADOR", "POWERMECH", "RENUKA"];
    const engine = new NseMarketDataRefreshEngine({
      config: { batchSize: 4, concurrency: 2, minRequestSpacingMs: 0, maxRetries: 0 },
      getUniverseSymbols: () => ["AAA", "BBB", "ADOR", "POWERMECH", "RENUKA", "CCC"],
      getOpenPositionSymbols: () => [...openPositions],
      fetcher: async (sym) => makeValidQuoteOutput(sym, 1500, nowMs),
    });

    const batch = await engine.runBatchAsync({ nowMs });
    expect(batch.processedSymbols.slice(0, 3)).toEqual(openPositions);
    expect(openPositions).toEqual(["ADOR", "POWERMECH", "RENUKA"]);
  });

  it("15. Migration SQL enforces RLS read-only for authenticated and write access for service_role only", () => {
    const sqlPath = path.resolve(
      __dirname,
      "../../../supabase/migrations/20261208_phase26258_market_data_refresh_engine.sql"
    );
    const sql = fs.readFileSync(sqlPath, "utf8");
    expect(sql).toContain("ENABLE ROW LEVEL SECURITY");
    expect(sql).toContain("FOR SELECT");
    expect(sql).toContain("TO authenticated");
    expect(sql).toContain("GRANT SELECT, INSERT, UPDATE ON public.ai_market_data_refresh_state TO service_role");
    expect(sql).not.toContain("GRANT INSERT ON public.ai_market_data_refresh_state TO authenticated");
  });

  it("16. Frontend renders stale-data warning banner, provider name, and manual Refresh Quote button", () => {
    const snap: Phase20PatternScannerSnapshot = {
      version: "PHASE20_AI_STOCK_PATTERN_SCANNER_V1",
      phase21Version: "PHASE21_FULL_UNIVERSE_CONSOLIDATION_PAPER_LIFECYCLE_V1",
      generatedAtIso: "2026-12-08T05:00:00.000Z",
      controls: {
        patternDetectionEnabled: true,
        breakoutMonitoringEnabled: true,
        autoPaperTradeEnabled: false,
        entriesPaused: true,
        killSwitchActive: false,
        killSwitchState: "ARMED",
        riskLockState: "RISK_NORMAL",
        dashboardRiskStatus: "NORMAL",
        updatedAtIso: "2026-12-08T05:00:00.000Z",
      },
      overviewCounts: {
        totalUniverseStocksScannedCount: 1,
        aiSelectedStocksCount: 1,
        previousDayBreakoutsCount: 0,
        strongBullishImpulsesCount: 0,
        stocksInConsolidationCount: 0,
        breakoutReadyCount: 0,
        confirmedBreakoutsCount: 0,
        activePaperTradesCount: 0,
        tpHitClosedTradesCount: 0,
        slHitClosedTradesCount: 0,
        invalidatedSetupsCount: 0,
      },
      lifecycleDistributionCounts: {
        NO_PATTERN: 1,
        IMPULSE_DETECTED: 0,
        CONSOLIDATION_FORMING: 0,
        CONSOLIDATION_VALID: 0,
        BREAKOUT_READY: 0,
        BREAKOUT_CONFIRMED: 0,
        PAPER_TRADE_OPEN: 0,
        TP_HIT: 0,
        SL_HIT: 0,
        INVALIDATED: 0,
      },
      paperPnlSummary: {
        totalClosedTradesCount: 0,
        openPositionsCount: 0,
        winningTradesCount: 0,
        losingTradesCount: 0,
        breakevenTradesCount: 0,
        winRatePct: 0,
        totalRealizedPnlInr: 0,
        totalUnrealizedPnlInr: 0,
        dailyRealizedPnlInr: 0,
        profitFactor: 0,
        currentEquityInr: 500_000,
        accountBalanceInr: 500_000,
      },
      evaluatedStocks: [
        {
          symbol: "JAYAGROGN",
          companyName: "Jayant Agro Organics",
          exchange: "NSE",
          sector: "Chemicals",
          currentPrice: 220.49,
          ltp: 220.49,
          priceStatus: "STALE",
          quoteTimestampIso: "2026-11-27T07:45:00.000Z",
          retrievedAtIso: "2026-12-08T05:00:00.000Z",
          priceSource: "YAHOO_FINANCE_NSE",
          dailyChangePct: 0,
          dataFreshness: "STALE",
          dataTimestampIso: "2026-11-27T07:45:00.000Z",
          aiStockScore: 45,
          aiConvictionScore: null,
          breakoutSetupScore: 45,
          fundamentalResearchScore: null,
          primaryPatternDetected: "Forming",
          primaryPatternStatus: "WATCHING",
          consolidationLifecycleState: "NO_PATTERN",
          patternBadges: [],
          badgeColorTone: "BLUE",
          volume: 1461,
          relativeVolume: 1.0,
          consolidationStatus: "INVALID",
          consolidationStrengthScore: 0,
          breakoutPrice: 245.2,
          distanceFromBreakoutPct: -10,
          supportPrice: 216,
          resistancePrice: 245.2,
          entryPrice: null,
          stopLossPrice: null,
          takeProfitPrice: null,
          riskRewardRatio: null,
          previousDayBreakout: {
            detected: false,
            state: "INVALID",
            previousDayDateIst: null,
            previousDayHigh: null,
            previousDayLow: null,
            previousDayClose: null,
            currentPrice: 220.49,
            breakoutPrice: null,
            breakoutPct: null,
            volume: null,
            relativeVolume: null,
            volumeConfirmed: false,
            candleCompleted: false,
            statusDetail: "",
          },
          bullishImpulse: {
            detected: false,
            state: "INVALID",
            consecutiveBullishCandles: 0,
            impulseStartTimestampIso: null,
            impulseEndTimestampIso: null,
            impulseGainPct: 0,
            volumeExpansionRatio: 0,
            impulseCandleIndices: [],
            statusDetail: "",
          },
          consolidation: {
            detected: false,
            state: "INVALID",
            consolidationHigh: 245.2,
            consolidationLow: 216,
            candleCount: 0,
            consolidationStartTimestampIso: null,
            consolidationEndTimestampIso: null,
            rangePct: 13.52,
            consolidationStrengthScore: 0,
            atrContractionRatio: null,
            volumeContractionRatio: null,
            isTightRange: false,
            supportStable: false,
            nearBreakoutBase: false,
            retainedImpulseFraction: null,
            consolidationCandleIndices: [],
            statusDetail: "",
          },
          breakoutConfirmation: {
            qualified: false,
            lifecycleState: "WATCHING",
            consolidationResistance: 245.2,
            consolidationSupport: 216,
            breakoutTriggerPrice: 245.2,
            confirmationPrice: null,
            distanceFromBreakoutPct: -10,
            volumeConfirmed: false,
            breakoutVolumeRatio: null,
            breakoutCandle: null,
            confirmationTimestampIso: null,
            calculatedEntryPrice: null,
            calculatedStopLoss: null,
            calculatedTargetPrice: null,
            calculatedRiskRewardRatio: null,
            protectionFlags: {
              wickOnlyBreakoutBlocked: false,
              lowVolumeBreakoutBlocked: false,
              fakeBreakoutBlocked: false,
              staleDataBlocked: true,
              incompleteCandleBlocked: false,
              overextendedPriceBlocked: false,
              duplicateSignalBlocked: false,
              missingStopLossBlocked: false,
            },
            rejectionReason: "STALE_DATA",
          },
          chartMarkings: {
            candles: [],
            previousDayHigh: null,
            previousDayLow: null,
            consolidationHigh: null,
            consolidationLow: null,
            breakoutTriggerPrice: null,
            entryPrice: null,
            stopLossPrice: null,
            takeProfitPrice: null,
            impulseCandleIndices: [],
            consolidationCandleIndices: [],
            breakoutCandleIndex: null,
          },
          patternAnalysis: {
            patternName: "Forming",
            patternStatus: "WATCHING",
            patternDetectedTimeIso: null,
            patternDurationCandles: 0,
            impulseStrengthSummary: "",
            consolidationDurationCandles: 0,
            consolidationRangePct: null,
            consolidationStrengthScore: 0,
            volumeBehaviorSummary: "",
            breakoutStatusSummary: "",
            invalidatingCondition: "",
            reasonForQualification: "",
          },
          aiExplanation: {
            whyStockSelected: "",
            patternDetectedSummary: "",
            whyConsolidationValid: "",
            breakoutConfirmationPriceSummary: "",
            setupInvalidationSummary: "",
            dataQualityAndTimestampSummary: "",
          },
          activePaperTradeId: null,
          closedPaperTradeId: null,
          autoTradeVisibilityStatus: "ORDER REJECTED",
          paperTradeStatusLabel: "NONE",
          canonicalExitReason: null,
          unrealizedPnlInr: null,
          unrealizedPnlPct: null,
          realizedPnlInr: null,
          realizedPnlPct: null,
        },
      ],
      totalEvaluatedUniverseCount: 1,
      breakoutWatchlist: [],
      autoTradeVisibilityRows: [],
      decisionAuditLog: [],
      safetyInvariants: {
        liveTrading: false,
        brokerExecution: false,
        realBrokerOrders: 0,
        paperTradingOnly: true,
        failClosedOnRiskFailure: true,
      },
    };

    const html = renderToStaticMarkup(
      React.createElement(AIStockPatternAndPaperTradeDashboard, {
        initialSnapshot: snap,
      })
    );
    expect(html).toContain("stale-price-warning-banner");
    expect(html).toContain("Refresh Quote");
    expect(html).toContain("YAHOO_FINANCE_NSE");
    expect(html).toContain("STALE");
  });
});

