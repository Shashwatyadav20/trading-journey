import {
  selectLongTrendlineBreakouts,
  selectQualifiedConsolidations,
  selectQualifiedImpulseMoves,
} from "../../../../lib/ai/aiStocksPageHelpers";
import { describe, expect, it } from "vitest";
import { AIStockPatternAndPaperTradeEngine } from "../../ai/breakout/AIStockPatternAndPaperTradeEngine";
import { BreakoutRetestLifecycleManager } from "../../ai/breakout/BreakoutRetestLifecycleManager";
import {
  AutomatedBreakoutPaperTradingEngine,
  InMemoryPhase15StorageAdapter,
} from "../AutomatedBreakoutPaperTradingEngine";
import { PaperTradingOperationsEngine } from "../PaperTradingOperationsEngine";
import { CentralizedRiskManagementEngine } from "../../risk/CentralizedRiskManagementEngine";
import {
  mergeTelegramStatusSummary,
  shouldClearTelegramTestErrorFeedback,
  TelegramScannerAlertService,
} from "../../notifications/TelegramScannerAlertService";
import { evaluateTelegramAlertEligibility } from "../../alerts/telegram/TelegramClient";
import {
  detectFundamentalRangeBox,
  detectImpulse4hTrendline15m,
  detectLongTrendlineBreakout,
} from "../../ai/breakout/AdvancedScannerSetupsDetector";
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

const STRONG_TREND_FUND: FundamentalMetricsSnapshot = {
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
};

function buildLongTrendlineCandles(): Phase20OhlcvCandle[] {
  const tlCandles: Phase20OhlcvCandle[] = [];
  for (let d = 0; d <= 25; d++) {
    const line = 140 - d;
    if (d === 0) tlCandles.push(dayBar(d, 136, 140, 134, 138, 100_000));
    else if (d === 10) tlCandles.push(dayBar(d, 126, 130, 124, 127, 95_000));
    else if (d === 20) tlCandles.push(dayBar(d, 116, 120, 114, 117, 90_000));
    else if (d >= 21 && d <= 24)
      tlCandles.push(dayBar(d, 114.2, 115.0, 114.1, 114.5, 70_000));
    else if (d === 25)
      tlCandles.push(dayBar(d, 114.5, 117.0, 114.2, 116.5, 210_000));
    else {
      const mid = Math.max(113, line - 6);
      tlCandles.push(dayBar(d, mid, mid + 2, mid - 2, mid + 0.5, 85_000));
    }
  }
  return tlCandles;
}

describe("Phase 26.2.145 — Trendline Fundamentals, Telegram Alerts & Auto Paper Entry", () => {
  it("1. Trendline setups enforce Market Cap >= ₹10,000 Cr, 0 < P/E < 30, and YoY Growth >= 8%", () => {
    const tlCandles: Phase20OhlcvCandle[] = [];
    for (let d = 0; d <= 25; d++) {
      const line = 140 - d;
      if (d === 0) tlCandles.push(dayBar(d, 136, 140, 134, 138, 100_000));
      else if (d === 10) tlCandles.push(dayBar(d, 126, 130, 124, 127, 95_000));
      else if (d === 20) tlCandles.push(dayBar(d, 116, 120, 114, 117, 90_000));
      else if (d >= 21 && d <= 24)
        tlCandles.push(dayBar(d, 114.2, 115.0, 114.1, 114.5, 70_000));
      else if (d === 25)
        tlCandles.push(dayBar(d, 114.5, 117.0, 114.2, 116.5, 210_000));
      else {
        const mid = Math.max(113, line - 6);
        tlCandles.push(dayBar(d, mid, mid + 2, mid - 2, mid + 0.5, 85_000));
      }
    }

    // Pass: >= 10,000 Cr, P/E < 30, Growth >= 8%
    expect(
      detectLongTrendlineBreakout({
        candles: tlCandles,
        currentPrice: 116.5,
        fundamentals: STRONG_TREND_FUND,
      }).qualified
    ).toBe(true);

    // Reject: Market Cap < 10,000 Cr
    expect(
      detectLongTrendlineBreakout({
        candles: tlCandles,
        currentPrice: 116.5,
        fundamentals: { ...STRONG_TREND_FUND, marketCapCr: 8_500 },
      }).qualified
    ).toBe(false);

    // Reject: P/E >= 30
    expect(
      detectLongTrendlineBreakout({
        candles: tlCandles,
        currentPrice: 116.5,
        fundamentals: { ...STRONG_TREND_FUND, peRatio: 31.2, trailingPE: 31.2 },
      }).qualified
    ).toBe(false);

    // Reject: YoY Growth < 8%
    expect(
      detectLongTrendlineBreakout({
        candles: tlCandles,
        currentPrice: 116.5,
        fundamentals: { ...STRONG_TREND_FUND, earningsGrowthPct: 5.5 },
      }).qualified
    ).toBe(false);

    // Also verify 4H Impulse Trendline rejects weak growth (< 8%) and accepts strong fundamentals
    const imp4hCandles: Phase20OhlcvCandle[] = [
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
    expect(
      detectImpulse4hTrendline15m({
        candles4h: imp4hCandles,
        currentPrice: 111.5,
        fundamentals: STRONG_TREND_FUND,
      }).qualified
    ).toBe(true);
    expect(
      detectImpulse4hTrendline15m({
        candles4h: imp4hCandles,
        currentPrice: 111.5,
        fundamentals: { ...STRONG_TREND_FUND, earningsGrowthPct: 4.0 },
      }).qualified
    ).toBe(false);
  });

  it("2. TelegramScannerAlertService sends SUPPORT_TOUCH, BREAKOUT & RETEST_CONFIRMED once per cooldown without spam", async () => {
    const sentMessages: Array<{ text: string; eventType?: string }> = [];
    const tg = new TelegramScannerAlertService({
      cooldownMs: 60 * 60 * 1000,
      isConfiguredFn: () => true,
      sendFn: async (text, ctx) => {
        sentMessages.push({ text, eventType: ctx.eventType });
        return { sent: true };
      },
    });

    const nowMs = Date.parse("2026-12-16T05:00:00.000Z");
    const r1 = await tg.sendScannerAlertAsync({
      eventType: "SUPPORT_TOUCH",
      symbol: "ICICIBANK",
      strategy: "Fundamental Range Box",
      price: 1612,
      level: 1605,
      resistancePrice: 1681,
      fundamentals: STRONG_TREND_FUND,
      nowMs,
    });
    expect(r1.sent).toBe(true);

    // Duplicate SUPPORT_TOUCH within cooldown -> deduped
    const rDup = await tg.sendScannerAlertAsync({
      eventType: "SUPPORT_TOUCH",
      symbol: "ICICIBANK",
      strategy: "Fundamental Range Box",
      price: 1614,
      level: 1605,
      resistancePrice: 1681,
      fundamentals: STRONG_TREND_FUND,
      nowMs: nowMs + 60_000,
    });
    expect(rDup.sent).toBe(false);
    expect(rDup.deduped).toBe(true);

    // Breakout + Retest Confirmed
    await tg.sendScannerAlertAsync({
      eventType: "CONSOLIDATION_OR_TRENDLINE_BREAKOUT",
      symbol: "ICICIBANK",
      strategy: "1–2M Trendline Breakout",
      price: 1685,
      level: 1681,
      stopLossPrice: 1605,
      targetPrice: 1744,
      volumeRatio: 1.8,
      fundamentals: STRONG_TREND_FUND,
      nowMs,
    });
    await tg.sendScannerAlertAsync({
      eventType: "RETEST_CONFIRMED",
      symbol: "ICICIBANK",
      strategy: "Waiting for Retest Hold",
      price: 1683,
      level: 1681,
      stopLossPrice: 1605,
      targetPrice: 1744,
      volumeRatio: 1.4,
      fundamentals: STRONG_TREND_FUND,
      nowMs,
    });

    expect(sentMessages.map((m) => m.eventType)).toEqual([
      "SUPPORT_TOUCH",
      "CONSOLIDATION_OR_TRENDLINE_BREAKOUT",
      "RETEST_CONFIRMED",
    ]);
  });

  it("3. Tighter Range Box tags At Support Zone and confirmed Trendline Breakout triggers automatic paper trade (liveTrading=false)", async () => {
    const rangeBars: Phase20OhlcvCandle[] = [];
    for (let d = 0; d < 20; d++) {
      const isSup = d % 5 === 0;
      const isRes = d % 5 === 2;
      rangeBars.push(
        dayBar(
          d,
          208,
          isRes ? 220 : 215,
          isSup ? 200 : 204,
          isRes ? 218 : isSup ? 202 : 210,
          90_000
        )
      );
    }
    const atSupBox = detectFundamentalRangeBox({
      candles: rangeBars,
      currentPrice: 201.5, // within +1.2% of support 200
      fundamentals: STRONG_TREND_FUND,
    });
    expect(atSupBox.qualified).toBe(true);
    expect(atSupBox.rangeZoneStatus).toBe("At Support Zone");

    const tlCandles: Phase20OhlcvCandle[] = [];
    for (let d = 0; d <= 25; d++) {
      const line = 140 - d;
      if (d === 0) tlCandles.push(dayBar(d, 136, 140, 134, 138, 100_000));
      else if (d === 10) tlCandles.push(dayBar(d, 126, 130, 124, 127, 95_000));
      else if (d === 20) tlCandles.push(dayBar(d, 116, 120, 114, 117, 90_000));
      else if (d >= 21 && d <= 24)
        tlCandles.push(dayBar(d, 114.2, 115.0, 114.1, 114.5, 70_000));
      else if (d === 25)
        tlCandles.push(dayBar(d, 114.5, 117.0, 114.2, 116.5, 210_000));
      else {
        const mid = Math.max(113, line - 6);
        tlCandles.push(dayBar(d, mid, mid + 2, mid - 2, mid + 0.5, 85_000));
      }
    }

    const alerts: string[] = [];
    const tg = new TelegramScannerAlertService({
      isConfiguredFn: () => true,
      sendFn: async (_t, ctx) => {
        alerts.push(ctx.eventType ?? "");
        return { sent: true };
      },
    });
    const paperOps = new PaperTradingOperationsEngine({
      autoRecoverOnInit: false,
    });
    const riskEngine = new CentralizedRiskManagementEngine({
      paperEngine: paperOps,
      autoLoadOnInit: false,
      storage: {
        loadState: () => null,
        saveState: () => undefined,
      } as never,
    });
    const memStorage = new InMemoryPhase15StorageAdapter() as InMemoryPhase15StorageAdapter & {
      createPaperTradeAtomic?: (p: { tradeId: string }) => Promise<{
        ok: boolean;
        tradeId: string;
        duplicateSignal: boolean;
      }>;
      closePaperTradeAtomic?: () => Promise<{ ok: boolean }>;
    };
    memStorage.createPaperTradeAtomic = async (p: { tradeId: string }) => ({
      ok: true,
      tradeId: p.tradeId,
      duplicateSignal: false,
    });
    memStorage.closePaperTradeAtomic = async () => ({ ok: true });
    const autoPaper = new AutomatedBreakoutPaperTradingEngine({
      paperOpsEngine: paperOps,
      riskEngine,
      autoPaperTradingEnabled: true,
      entriesPaused: false,
      storage: memStorage,
    });
    const engine = new AIStockPatternAndPaperTradeEngine({
      autoPaperEngine: autoPaper,
      paperOpsEngine: paperOps,
      riskEngine,
      lifecycleManager: new BreakoutRetestLifecycleManager(),
      telegramAlertService: tg,
      autoPaperTradeEnabled: true,
    });

    const evalRes = await engine.evaluateStockAndOptionallyTriggerPaperTradeAsync(
      {
        symbol: `AUTO_TL_${Date.now()}`,
        companyName: "Auto Trendline Ltd",
        exchange: "NSE",
        userId: "user-1",
        requireDurableLifecyclePersistence: false,
        currentPrice: 116.5,
        priceStatus: "LIVE",
        dataFreshness: "FRESH",
        candles: tlCandles,
        fundamentals: STRONG_TREND_FUND,
      },
      tlCandles[tlCandles.length - 1].timestampIso
    );

    expect(evalRes.paperTradeTriggered, evalRes.paperRejectionReason ?? "none").toBe(true);
    expect(evalRes.paperTradeId).toBeTruthy();
    expect(autoPaper.getSnapshot().safetyInvariants.liveTrading).toBe(false);
    expect(autoPaper.getSnapshot().safetyInvariants.brokerExecution).toBe(false);
    expect(autoPaper.getSnapshot().safetyInvariants.realBrokerOrders).toBe(0);

    // Wait one microtask for fire-and-forget alert promises
    await new Promise((r) => setTimeout(r, 10));
    expect(alerts).toContain("CONSOLIDATION_OR_TRENDLINE_BREAKOUT");
    expect(alerts).toContain("PAPER_TRADE_ENTERED");
  });

  it("4. selectLongTrendlineBreakouts excludes < ₹10,000 Cr and selectQualifiedConsolidations retains persisted below-breakout setups during STALE/DELAYED market ticks", () => {
    const snap = {
      evaluatedStocks: [
        {
          symbol: "BIGTL",
          companyName: "Big Cap Trendline",
          exchange: "NSE",
          currentPrice: 500,
          ltp: 500,
          priceStatus: "LIVE",
          dataFreshness: "FRESH",
          consolidationLifecycleState: "NO_PATTERN",
          longTrendlineBreakout: {
            detected: true,
            qualified: true,
            status: "Watching Trendline Breakout",
            trendlineSpanDays: 28,
            touchpoints: 4,
            trendlineBreakoutLevel: 510,
            distanceToTrendlineInr: 10,
            distanceToTrendlinePct: 1.96,
            volumeRatio: 1.4,
            baseLowPrice: 480,
            stopLossPrice: 480,
            targetPrice: 540,
            fundamentals: STRONG_TREND_FUND,
            rejectionReason: null,
          },
        },
        {
          symbol: "SMALLTL",
          companyName: "Small Cap Trendline",
          exchange: "NSE",
          currentPrice: 200,
          ltp: 200,
          priceStatus: "LIVE",
          dataFreshness: "FRESH",
          consolidationLifecycleState: "NO_PATTERN",
          longTrendlineBreakout: {
            detected: true,
            qualified: true,
            status: "Watching Trendline Breakout",
            trendlineSpanDays: 28,
            touchpoints: 4,
            trendlineBreakoutLevel: 205,
            distanceToTrendlineInr: 5,
            distanceToTrendlinePct: 2.4,
            volumeRatio: 1.4,
            baseLowPrice: 190,
            stopLossPrice: 190,
            targetPrice: 220,
            fundamentals: { ...STRONG_TREND_FUND, marketCapCr: 4500 },
            rejectionReason: null,
          },
        },
        {
          symbol: "CONS_STALE",
          companyName: "Persisted Consolidation",
          exchange: "NSE",
          currentPrice: 362.5,
          ltp: 362.5,
          priceStatus: "DELAYED",
          dataFreshness: "STALE",
          consolidationLifecycleState: "CONSOLIDATION_VALID",
          consolidation: {
            detected: true,
            state: "VALID",
            consolidationHigh: 365,
            consolidationLow: 350,
            consolidationStartTimestampIso: "2026-12-12T04:00:00.000Z",
            consolidationEndTimestampIso: "2026-12-15T08:00:00.000Z",
            candleCount: 5,
            rangePct: 4.29,
          },
          bullishImpulse: {
            detected: false,
            consecutiveBullishCandles: 0,
            impulseMovePct: 3.5,
            avgBodyToRangeRatio: 0,
            volumeExpansionRatio: 0,
          },
          retestLifecycle: null,
        },
      ],
      retestCategoryRecords: [],
      automatedPaperPositions: { openPositions: [], closedPositions: [] },
    } as never;

    const tlCards = selectLongTrendlineBreakouts({ scannerSnapshot: snap });
    expect(tlCards.map((c) => c.symbol)).toEqual(["BIGTL"]);
    expect(tlCards[0].marketCapCr).toBe(18_000);

    const consCards = selectQualifiedConsolidations({ scannerSnapshot: snap });
    expect(consCards.map((c) => c.symbol)).toEqual(["CONS_STALE"]);
    expect(consCards[0].currentPrice).toBe(362.5);
  });

  it("5. Rejects ₹1,000 Cr trendline setups while Consolidation and Impulse Move remain pure pattern-only (no Market Cap / P/E gate)", () => {
    const tlCandles = buildLongTrendlineCandles();
    const res1000Cr = detectLongTrendlineBreakout({
      candles: tlCandles,
      currentPrice: 116.5,
      fundamentals: { ...STRONG_TREND_FUND, marketCapCr: 1000 },
    });
    expect(res1000Cr.detected).toBe(true);
    expect(res1000Cr.qualified).toBe(false);
    expect(res1000Cr.rejectionReason).toContain("MARKET_CAP_BELOW_10000_CR");

    const resMissingFund = detectLongTrendlineBreakout({
      candles: tlCandles,
      currentPrice: 116.5,
    });
    expect(resMissingFund.qualified).toBe(false);

    const snap = {
      evaluatedStocks: [
        {
          symbol: "UTKARSHBNK",
          companyName: "Utkarsh Small Finance Bank",
          exchange: "NSE",
          currentPrice: 35,
          ltp: 35,
          priceStatus: "LIVE",
          dataFreshness: "FRESH",
          consolidationLifecycleState: "NO_PATTERN",
          longTrendlineBreakout: {
            detected: true,
            qualified: true,
            status: "Watching Trendline Breakout",
            trendlineSpanDays: 28,
            touchpoints: 4,
            trendlineBreakoutLevel: 36,
            distanceToTrendlineInr: 1,
            distanceToTrendlinePct: 2.77,
            volumeRatio: 1.4,
            baseLowPrice: 33,
            stopLossPrice: 33,
            targetPrice: 39,
            fundamentals: { ...STRONG_TREND_FUND, marketCapCr: 1200 },
            rejectionReason: null,
          },
        },
        {
          symbol: "TL_1000CR",
          companyName: "Small 1000 Cr Trendline",
          exchange: "NSE",
          currentPrice: 500,
          ltp: 500,
          priceStatus: "LIVE",
          dataFreshness: "FRESH",
          consolidationLifecycleState: "NO_PATTERN",
          longTrendlineBreakout: {
            detected: true,
            qualified: true,
            status: "Watching Trendline Breakout",
            trendlineSpanDays: 28,
            touchpoints: 4,
            trendlineBreakoutLevel: 510,
            distanceToTrendlineInr: 10,
            distanceToTrendlinePct: 1.96,
            volumeRatio: 1.4,
            baseLowPrice: 480,
            stopLossPrice: 480,
            targetPrice: 540,
            fundamentals: { ...STRONG_TREND_FUND, marketCapCr: 1000 },
            rejectionReason: null,
          },
        },
        {
          symbol: "TL_10000CR",
          companyName: "Large 10000 Cr Trendline",
          exchange: "NSE",
          currentPrice: 500,
          ltp: 500,
          priceStatus: "LIVE",
          dataFreshness: "FRESH",
          consolidationLifecycleState: "NO_PATTERN",
          longTrendlineBreakout: {
            detected: true,
            qualified: true,
            status: "Watching Trendline Breakout",
            trendlineSpanDays: 28,
            touchpoints: 4,
            trendlineBreakoutLevel: 510,
            distanceToTrendlineInr: 10,
            distanceToTrendlinePct: 1.96,
            volumeRatio: 1.4,
            baseLowPrice: 480,
            stopLossPrice: 480,
            targetPrice: 540,
            fundamentals: { ...STRONG_TREND_FUND, marketCapCr: 10500 },
            rejectionReason: null,
          },
        },
        {
          symbol: "CONS_1000CR",
          companyName: "Small Cap Consolidation",
          exchange: "NSE",
          currentPrice: 362.5,
          ltp: 362.5,
          priceStatus: "LIVE",
          dataFreshness: "FRESH",
          fundamentals: { ...STRONG_TREND_FUND, marketCapCr: 1000, peRatio: 95 },
          consolidationLifecycleState: "CONSOLIDATION_VALID",
          consolidation: {
            detected: true,
            state: "VALID",
            consolidationHigh: 365,
            consolidationLow: 350,
            consolidationStartTimestampIso: "2026-12-12T04:00:00.000Z",
            consolidationEndTimestampIso: "2026-12-15T08:00:00.000Z",
            candleCount: 5,
            rangePct: 4.29,
          },
          bullishImpulse: {
            detected: false,
            consecutiveBullishCandles: 0,
            impulseMovePct: 3.5,
            avgBodyToRangeRatio: 0,
            volumeExpansionRatio: 0,
          },
          retestLifecycle: null,
        },
        {
          symbol: "IMP_1000CR",
          companyName: "Small Cap Impulse",
          exchange: "NSE",
          currentPrice: 220,
          ltp: 220,
          priceStatus: "LIVE",
          dataFreshness: "FRESH",
          fundamentals: {
            ...STRONG_TREND_FUND,
            marketCapCr: 1000,
            peRatio: null,
            trailingPE: null,
            forwardPE: null,
          },
          consolidationLifecycleState: "IMPULSE_DETECTED",
          consolidation: { detected: false },
          bullishImpulse: {
            detected: true,
            consecutiveBullishCandles: 2,
            impulseMovePct: 5.5,
            impulseOriginLow: 208,
            impulseStartTimestampIso: "2026-12-15T04:00:00.000Z",
            impulseEndTimestampIso: "2026-12-15T08:00:00.000Z",
            avgBodyToRangeRatio: 0.78,
            volumeExpansionRatio: 2.3,
          },
          retestLifecycle: null,
        },
      ],
      retestCategoryRecords: [],
      automatedPaperPositions: { openPositions: [], closedPositions: [] },
    } as never;

    const tlCards = selectLongTrendlineBreakouts({ scannerSnapshot: snap });
    expect(tlCards.map((c) => c.symbol)).toEqual(["TL_10000CR"]);

    const consCards = selectQualifiedConsolidations({ scannerSnapshot: snap });
    expect(consCards.map((c) => c.symbol)).toEqual(["CONS_1000CR"]);

    const impCards = selectQualifiedImpulseMoves({ scannerSnapshot: snap });
    expect(impCards.map((c) => c.symbol)).toEqual(["IMP_1000CR"]);
  });

  it("6. Classifies <= 1.5% above Range Box Support as At Support Zone and dispatches deduplicated SUPPORT_TOUCH Telegram alert", async () => {
    const rangeBars: Phase20OhlcvCandle[] = [];
    for (let d = 0; d < 20; d++) {
      const isSup = d % 5 === 0;
      const isRes = d % 5 === 2;
      rangeBars.push(
        dayBar(
          d,
          208,
          isRes ? 220 : 215,
          isSup ? 200 : 204,
          isRes ? 218 : isSup ? 202 : 210,
          90_000
        )
      );
    }
    // Verify 1.4% above support (202.8 vs 200) is classified At Support Zone
    const detectedAt14Pct = detectFundamentalRangeBox({
      candles: rangeBars,
      currentPrice: 202.8,
      fundamentals: { ...STRONG_TREND_FUND, marketCapCr: 22_000 },
    });
    expect(detectedAt14Pct.qualified).toBe(true);
    expect(detectedAt14Pct.rangeZoneStatus).toBe("At Support Zone");

    const dispatched: Array<{ text: string; eventType?: string }> = [];
    const tg = new TelegramScannerAlertService({
      isConfiguredFn: () => true,
      sendFn: async (text, ctx) => {
        dispatched.push({ text, eventType: ctx.eventType });
        return { sent: true };
      },
    });
    const engine = new AIStockPatternAndPaperTradeEngine({
      lifecycleManager: new BreakoutRetestLifecycleManager(),
      telegramAlertService: tg,
      autoPaperTradeEnabled: false,
    });

    const evalIso = rangeBars[rangeBars.length - 1].timestampIso;
    await engine.evaluateStockAndOptionallyTriggerPaperTradeAsync(
      {
        symbol: "RANGE_SUP_TEST",
        companyName: "Range Support Co",
        exchange: "NSE",
        userId: "user-1",
        requireDurableLifecyclePersistence: false,
        currentPrice: 202.8,
        priceStatus: "LIVE",
        dataFreshness: "FRESH",
        candles: rangeBars,
        fundamentals: { ...STRONG_TREND_FUND, marketCapCr: 22_000 },
      },
      evalIso
    );
    await new Promise((r) => setTimeout(r, 10));

    expect(dispatched).toHaveLength(1);
    expect(dispatched[0].eventType).toBe("SUPPORT_TOUCH");
    expect(dispatched[0].text).toContain("RANGE_SUP_TEST");
    expect(dispatched[0].text).toContain("Support:");
    expect(dispatched[0].text).toContain("Resistance:");
    expect(dispatched[0].text).toContain("MCap");
    expect(dispatched[0].text).toContain("P/E");
    expect(dispatched[0].text).toContain("YoY Growth");

    // Repeat evaluation at same support within cooldown -> deduped
    await engine.evaluateStockAndOptionallyTriggerPaperTradeAsync(
      {
        symbol: "RANGE_SUP_TEST",
        companyName: "Range Support Co",
        exchange: "NSE",
        userId: "user-1",
        requireDurableLifecyclePersistence: false,
        currentPrice: 202.5,
        priceStatus: "LIVE",
        dataFreshness: "FRESH",
        candles: rangeBars,
        fundamentals: { ...STRONG_TREND_FUND, marketCapCr: 22_000 },
      },
      new Date(Date.parse(evalIso) + 60_000).toISOString()
    );
    await new Promise((r) => setTimeout(r, 10));
    expect(dispatched).toHaveLength(1);
    expect(tg.getStatus().skippedDuplicateCount).toBe(1);
  });

  it("7. recordExternalTelegramDelivery updates counts and clears stale lastDeliveryError once a newer delivery succeeds", () => {
    const paperOps = new PaperTradingOperationsEngine({
      autoRecoverOnInit: false,
    });
    const riskEngine = new CentralizedRiskManagementEngine({
      paperEngine: paperOps,
      autoLoadOnInit: false,
      storage: {
        loadState: () => null,
        saveState: () => undefined,
      } as never,
    });
    const autoPaper = new AutomatedBreakoutPaperTradingEngine({
      paperOpsEngine: paperOps,
      riskEngine,
      autoPaperTradingEnabled: true,
      entriesPaused: false,
      storage: new InMemoryPhase15StorageAdapter(),
    });

    autoPaper.recordExternalTelegramDelivery({
      symbol: "ADOR",
      eventType: "CONTROLLED_TEST_EVENT",
      messageText: "Old failed check",
      sent: false,
      error: "Telegram API HTTP error: 401 (Unauthorized)",
      nowIso: "2026-12-16T08:58:44.000Z",
    });

    const failedSummary = autoPaper.getTelegramStatusSummary();
    expect(failedSummary.totalFailedCount).toBe(1);
    expect(failedSummary.totalSentCount).toBe(0);
    expect(failedSummary.lastDeliveryError).toBe(
      "Telegram API HTTP error: 401 (Unauthorized)"
    );

    autoPaper.recordExternalTelegramDelivery({
      symbol: "ADOR",
      eventType: "CONTROLLED_TEST_EVENT",
      messageText: "Fresh successful test",
      sent: true,
      error: null,
      nowIso: "2026-12-17T09:00:00.000Z",
    });

    const recoveredSummary = autoPaper.getTelegramStatusSummary();
    expect(recoveredSummary.totalFailedCount).toBe(1);
    expect(recoveredSummary.totalSentCount).toBe(1);
    expect(recoveredSummary.lastAlertDeliveredAtIso).toBe(
      "2026-12-17T09:00:00.000Z"
    );
    expect(recoveredSummary.lastDeliveryError).toBeNull();
  });

  it("8. Handles slight dip below support (-0.11% like OIL ₹419.20 vs ₹419.65) as At Support Zone and passes Telegram policy check", async () => {
    const rangeBars: Phase20OhlcvCandle[] = [];
    for (let d = 0; d < 20; d++) {
      const isSup = d % 5 === 0;
      const isRes = d % 5 === 2;
      rangeBars.push(
        dayBar(
          d,
          208,
          isRes ? 220 : 215,
          isSup ? 200 : 204,
          isRes ? 218 : isSup ? 202 : 210,
          90_000
        )
      );
    }

    // -0.11% slight dip below 200.00 -> 199.78
    const box = detectFundamentalRangeBox({
      candles: rangeBars,
      currentPrice: 199.78,
      fundamentals: { ...STRONG_TREND_FUND, marketCapCr: 69_407.36 },
    });
    expect(box.detected).toBe(true);
    expect(box.qualified).toBe(true);
    expect(box.rangeZoneStatus).toBe("At Support Zone");

    let forwarded = 0;
    let policyRejection: string | null = null;
    const tg = new TelegramScannerAlertService({
      isConfiguredFn: () => true,
      sendFn: async (text, ctx) => {
        const policy = evaluateTelegramAlertEligibility(text, ctx);
        if (!policy.allowed) {
          policyRejection = policy.reason ?? "POLICY_REJECTED";
          return { sent: false, blocked: true, reason: policy.reason };
        }
        forwarded += 1;
        return { sent: true };
      },
    });
    const engine = new AIStockPatternAndPaperTradeEngine({
      lifecycleManager: new BreakoutRetestLifecycleManager(),
      telegramAlertService: tg,
      autoPaperTradeEnabled: false,
    });

    await engine.evaluateStockAndOptionallyTriggerPaperTradeAsync(
      {
        symbol: "OIL",
        companyName: "Oil India Limited",
        exchange: "NSE",
        userId: "user-1",
        requireDurableLifecyclePersistence: false,
        currentPrice: 199.78,
        priceStatus: "LIVE",
        dataFreshness: "FRESH",
        candles: rangeBars,
        fundamentals: { ...STRONG_TREND_FUND, marketCapCr: 69_407.36 },
      },
      rangeBars[rangeBars.length - 1].timestampIso
    );
    await new Promise((r) => setTimeout(r, 10));
    expect(policyRejection).toBeNull();
    expect(forwarded).toBe(1);
    expect(tg.getStatus().sentCount).toBe(1);
    expect(tg.getStatus().lastError).toBeNull();
  });

  it("9. Merges newer scanner deliveries cleanly and updates AutomatedBreakoutPaperTradingEngine to clear stale 401 lastDeliveryError", async () => {
    const merged = mergeTelegramStatusSummary(
      {
        status: "CONNECTED",
        configured: true,
        lastAlertDeliveredAtIso: "2026-12-16T08:58:44.000Z",
        lastAttemptAtIso: "2026-12-18T06:50:11.630Z",
        lastDeliveryError: "Telegram API HTTP error: 401 (Unauthorized)",
        totalSentCount: 2,
        totalFailedCount: 5,
      },
      {
        configured: true,
        sentCount: 2,
        lastSentAtIso: "2026-12-18T06:52:00.000Z",
        lastError: null,
      }
    );
    expect(merged.lastDeliveryError).toBeNull();
    expect(merged.lastAlertDeliveredAtIso).toBe("2026-12-18T06:52:00.000Z");
    expect(merged.totalSentCount).toBe(2);

    const paperOps = new PaperTradingOperationsEngine({
      autoRecoverOnInit: false,
    });
    const riskEngine = new CentralizedRiskManagementEngine({
      paperEngine: paperOps,
      autoLoadOnInit: false,
      storage: {
        loadState: () => null,
        saveState: () => undefined,
      } as never,
    });
    const autoPaper = new AutomatedBreakoutPaperTradingEngine({
      paperOpsEngine: paperOps,
      riskEngine,
      autoPaperTradingEnabled: true,
      entriesPaused: false,
      storage: new InMemoryPhase15StorageAdapter(),
    });
    autoPaper.recordExternalTelegramDelivery({
      symbol: "ADOR",
      eventType: "CONTROLLED_TEST_EVENT",
      messageText: "Earlier 401",
      sent: false,
      error: "Telegram API HTTP error: 401 (Unauthorized)",
      nowIso: "2026-12-18T06:50:11.630Z",
    });
    expect(autoPaper.getTelegramStatusSummary().lastDeliveryError).toContain(
      "401"
    );

    const tg = new TelegramScannerAlertService({
      isConfiguredFn: () => true,
      sendFn: async () => ({ sent: true }),
    });
    new AIStockPatternAndPaperTradeEngine({
      autoPaperEngine: autoPaper,
      paperOpsEngine: paperOps,
      riskEngine,
      lifecycleManager: new BreakoutRetestLifecycleManager(),
      telegramAlertService: tg,
      autoPaperTradeEnabled: false,
    });

    await tg.sendScannerAlertAsync({
      eventType: "SUPPORT_TOUCH",
      symbol: "HDFCBANK",
      strategy: "Fundamental Range Box",
      price: 864,
      level: 862,
      resistancePrice: 895,
      fundamentals: STRONG_TREND_FUND,
      nowMs: Date.parse("2026-12-18T06:52:00.000Z"),
    });

    const summaryAfter = autoPaper.getTelegramStatusSummary();
    expect(summaryAfter.totalSentCount).toBe(1);
    expect(summaryAfter.lastAlertDeliveredAtIso).toBe(
      "2026-12-18T06:52:00.000Z"
    );
    expect(summaryAfter.lastDeliveryError).toBeNull();
    expect(autoPaper.getSnapshot().safetyInvariants.liveTrading).toBe(false);
    expect(autoPaper.getSnapshot().safetyInvariants.brokerExecution).toBe(
      false
    );
    expect(autoPaper.getSnapshot().safetyInvariants.realBrokerOrders).toBe(0);
  });

  it("10. Clears lastDeliveryError on equal-timestamp or newer SENT deliveries and clears stale UI 401 feedback badge", () => {
    const paperOps = new PaperTradingOperationsEngine({
      autoRecoverOnInit: false,
    });
    const riskEngine = new CentralizedRiskManagementEngine({
      paperEngine: paperOps,
      autoLoadOnInit: false,
      storage: {
        loadState: () => null,
        saveState: () => undefined,
      } as never,
    });
    const autoPaper = new AutomatedBreakoutPaperTradingEngine({
      paperOpsEngine: paperOps,
      riskEngine,
      autoPaperTradingEnabled: true,
      entriesPaused: false,
      storage: new InMemoryPhase15StorageAdapter(),
    });

    const ts = "2026-12-18T06:56:14.024Z";
    // Record FAILED first and SENT with identical timestamp second -> SENT must win and clear lastDeliveryError
    autoPaper.recordExternalTelegramDelivery({
      symbol: "ADOR",
      eventType: "CONTROLLED_TEST_EVENT",
      messageText: "Transient 401",
      sent: false,
      error: "Telegram API HTTP error: 401 (Unauthorized)",
      nowIso: ts,
      dedupKey: "TEST::FAIL_SAME_TS",
    });
    autoPaper.recordExternalTelegramDelivery({
      symbol: "CONCORDBIO",
      eventType: "SCANNER_ALERT",
      messageText: "Recovered delivery",
      sent: true,
      error: null,
      nowIso: ts,
      dedupKey: "SCANNER::SUCCESS_SAME_TS",
    });

    const summary = autoPaper.getTelegramStatusSummary();
    expect(summary.totalSentCount).toBe(1);
    expect(summary.lastAlertDeliveredAtIso).toBe(ts);
    expect(summary.lastDeliveryError).toBeNull();

    // UI stale error badge check
    expect(
      shouldClearTelegramTestErrorFeedback(
        {
          kind: "error",
          recordedAtIso: "2026-12-18T06:56:06.227Z",
        },
        summary
      )
    ).toBe(true);
    expect(
      shouldClearTelegramTestErrorFeedback(
        {
          kind: "error",
          recordedAtIso: "2026-12-18T06:56:06.227Z",
        },
        {
          ...summary,
          lastDeliveryError: "Telegram API HTTP error: 401 (Unauthorized)",
        }
      )
    ).toBe(false);
  });
});
