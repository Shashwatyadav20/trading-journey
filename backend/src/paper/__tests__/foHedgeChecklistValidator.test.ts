import { describe, expect, it } from "vitest";
import {
  FO_HEDGE_CHECKLIST_STRATEGY_CODE,
  FO_HEDGE_PAPER_JOURNAL_REQUIRED_TRADES,
  buildAutoHedgedPaperTrade,
  calculateFoTradeCosts,
  computeAtr14,
  computeAutoEntrySlTarget,
  computeSimpleMovingAverage,
  detectWeeklyMarketStructure,
  evaluateFoHedgeChecklist,
  evaluateFoPaperJournal,
  evaluateHedgeAndSizing,
  evaluateMarketGate,
  evaluateStockGate,
  mapIndiaVixToHedgeStructure,
  validateFoRiskRules,
  type FOJournalTradeEntry,
} from "../../../../lib/indian/foHedgeChecklistEngine";

import { normalizeJournalCreatePayload } from "../../../../lib/indian/foHedgeChecklistJournalStore";

function makeJournalEntries(
  count: number,
  grossPnlInr: number,
  costsPerTrade = { sttInr: 100, brokerageInr: 40, slippageInr: 60 }
): FOJournalTradeEntry[] {
  return Array.from({ length: count }, (_, idx) => ({
    tradeId: `JRN-${idx + 1}`,
    symbol: "RELIANCE",
    direction: "LONG",
    closedAtIso: "2026-12-22T06:00:00.000Z",
    grossPnlInr,
    riskAmountInr: 10_000,
    ...costsPerTrade,
  }));
}

describe("FO_HEDGE_CHECKLIST — Gate, Hedge Sizing & Journal Validator", () => {
  it("1. Market Gate requires 2 of 3 (Nifty vs 50/200 DMA, weekly HH-HL/LH-LL, FII cash & futures flow)", () => {
    const passLong = evaluateMarketGate({
      direction: "LONG",
      niftyDailyClose: 24800,
      nifty50Dma: 24300,
      nifty200Dma: 23900,
      weeklyStructure: "HH_HL",
      fiiCashNetCr: -500, // FII fails, 2/3 still passes
      fiiIndexFuturesNetCr: -200,
    });
    expect(passLong.passed).toBe(true);
    expect(passLong.score).toBe(2);

    const failLong = evaluateMarketGate({
      direction: "LONG",
      niftyDailyClose: 24800,
      nifty50Dma: 24300,
      nifty200Dma: 23900,
      weeklyStructure: "SIDEWAYS",
      fiiCashNetCr: 500,
      fiiIndexFuturesNetCr: -100, // mixed flow fails
    });
    expect(failLong.passed).toBe(false);
    expect(failLong.score).toBe(1);

    const passShort = evaluateMarketGate({
      direction: "SHORT",
      niftyDailyClose: 23500,
      nifty50Dma: 24100,
      nifty200Dma: 24300,
      weeklyStructure: "LH_LL",
      fiiCashNetCr: -1200,
      fiiIndexFuturesNetCr: -800,
    });
    expect(passShort.passed).toBe(true);
    expect(passShort.score).toBe(3);

    expect(computeSimpleMovingAverage([10, 20, 30, 40], 2)).toBe(35);
    expect(
      detectWeeklyMarketStructure([
        { high: 100, low: 90, close: 95 },
        { high: 102, low: 92, close: 99 },
        { high: 108, low: 96, close: 106 },
        { high: 112, low: 100, close: 110 },
      ])
    ).toBe("HH_HL");
    expect(
      detectWeeklyMarketStructure([
        { high: 112, low: 100, close: 108 },
        { high: 110, low: 98, close: 101 },
        { high: 105, low: 94, close: 96 },
        { high: 103, low: 90, close: 92 },
      ])
    ).toBe("LH_LL");
  });

  it("2. Stock Gate enforces 6/7 score + hard vetoes on R:R < 1:2 and Event in holding window", () => {
    const baseValid = {
      symbol: "RELIANCE",
      direction: "LONG" as const,
      spotPrice: 1300,
      dma50: 1250,
      dma200: 1200,
      stockReturn1MPct: 6.5,
      niftyReturn1MPct: 2.0,
      stockReturn3MPct: 14.0,
      niftyReturn3MPct: 5.0,
      currentVolume: 2_000_000,
      avgVolume20d: 1_200_000, // 1.67x >= 1.5x
      rsi14: 61,
      optionOpenInterest: 2500,
      bidAskSpreadPct: 0.2,
      hasEarningsOrEventInHoldingWindow: false,
      entryPrice: 1300,
      stopLossPrice: 1270, // risk 30
      targetPrice: 1365, // reward 65 => R:R 2.17
    };

    const pass6of7 = evaluateStockGate({ ...baseValid, rsi14: 72 }); // only RSI fails -> 6/7
    expect(pass6of7.passed).toBe(true);
    expect(pass6of7.score).toBe(6);
    expect(pass6of7.hardVetoes).toHaveLength(0);

    // Hard veto 1: R:R < 1:2 blocks even with 6/7 score
    const vetoRr = evaluateStockGate({ ...baseValid, targetPrice: 1345 }); // 45/30 = 1.5
    expect(vetoRr.score).toBe(6);
    expect(vetoRr.passed).toBe(false);
    expect(vetoRr.hardVetoes).toContain("HARD_VETO_RR_BELOW_1_TO_2");

    // Hard veto 2: Event in holding window blocks even with 6/7 score
    const vetoEvent = evaluateStockGate({
      ...baseValid,
      hasEarningsOrEventInHoldingWindow: true,
    });
    expect(vetoEvent.score).toBe(6);
    expect(vetoEvent.passed).toBe(false);
    expect(vetoEvent.hardVetoes).toContain("HARD_VETO_EVENT_IN_HOLDING_WINDOW");

    // Low score (5/7) fails without veto
    const failScore = evaluateStockGate({
      ...baseValid,
      rsi14: 75,
      currentVolume: 1_000_000, // 0.83x < 1.5x
    });
    expect(failScore.score).toBe(5);
    expect(failScore.passed).toBe(false);
  });

  it("3. Maps India VIX bands accurately and computes lots = (portfolioValue * beta) / contractValue", () => {
    expect(mapIndiaVixToHedgeStructure(12.5).structure).toBe("PROTECTIVE_PUT");
    expect(mapIndiaVixToHedgeStructure(16.0).structure).toBe("PUT_SPREAD");
    expect(mapIndiaVixToHedgeStructure(23.4).structure).toBe("COLLAR");

    const sizing = evaluateHedgeAndSizing({
      indiaVix: 15.8,
      portfolioValueInr: 2_500_000,
      portfolioBeta: 1.2,
      indexSpotPrice: 24_000,
      indexLotSize: 75, // contractValue = 1,800,000 => rawLots = 3,000,000 / 1,800,000 = 1.67 => 2 lots
    });
    expect(sizing.valid).toBe(true);
    expect(sizing.vixMapping?.structure).toBe("PUT_SPREAD");
    expect(sizing.contractValueInr).toBe(1_800_000);
    expect(sizing.rawLots).toBe(1.67);
    expect(sizing.recommendedLots).toBe(2);
  });

  it("4. Risk guardrails enforce max 1% risk, block averaging losing F&O legs, and block stock F&O into expiry", () => {
    const ok = validateFoRiskRules({
      accountCapitalInr: 2_500_000,
      maxRiskInr: 25_000, // exactly 1.0%
      instrumentType: "STOCK",
      daysToExpiry: 10,
      holdingDaysPlanned: 4,
      isAveragingAction: false,
    });
    expect(ok.passed).toBe(true);

    const riskViol = validateFoRiskRules({
      accountCapitalInr: 2_500_000,
      maxRiskInr: 30_000, // 1.2% > 1%
      instrumentType: "INDEX",
      daysToExpiry: 1,
    });
    expect(riskViol.passed).toBe(false);
    expect(riskViol.violations).toContain("MAX_1PCT_RISK_PER_TRADE_EXCEEDED");

    const avgViol = validateFoRiskRules({
      accountCapitalInr: 2_500_000,
      maxRiskInr: 10_000,
      instrumentType: "INDEX",
      daysToExpiry: 7,
      isAveragingAction: true,
      currentUnrealizedPnlInr: -4500,
    });
    expect(avgViol.passed).toBe(false);
    expect(avgViol.violations).toContain("BLOCK_AVERAGING_LOSING_FO_LEG");

    const expiryViol = validateFoRiskRules({
      accountCapitalInr: 2_500_000,
      maxRiskInr: 10_000,
      instrumentType: "STOCK",
      daysToExpiry: 1,
    });
    expect(expiryViol.passed).toBe(false);
    expect(expiryViol.violations).toContain("BLOCK_STOCK_FO_HOLD_INTO_EXPIRY");

    // Index F&O is cash-settled and exempt from physical expiry rule
    const indexOk = validateFoRiskRules({
      accountCapitalInr: 2_500_000,
      maxRiskInr: 10_000,
      instrumentType: "INDEX",
      daysToExpiry: 1,
    });
    expect(indexOk.passed).toBe(true);
  });

  it("5. Deducts STT, brokerage, and slippage in expectancy and enforces 50-trade paper journal gate", () => {
    const costs = calculateFoTradeCosts({
      instrumentKind: "OPTION",
      sellTurnoverInr: 100_000,
      totalTurnoverInr: 200_000,
    });
    expect(costs.sttInr).toBe(100);
    expect(costs.brokerageInr).toBe(40);
    expect(costs.slippageInr).toBe(100);
    expect(costs.totalCostsInr).toBe(240);

    // 49 trades with positive expectancy -> gate PENDING
    const pending = evaluateFoPaperJournal(makeJournalEntries(49, 1000));
    expect(pending.journalGate.requiredTrades).toBe(
      FO_HEDGE_PAPER_JOURNAL_REQUIRED_TRADES
    );
    expect(pending.journalGate.gatePassed).toBe(false);
    expect(pending.journalGate.remainingTrades).toBe(1);
    expect(pending.expectancyNetInr).toBe(800); // 1000 gross - 200 costs

    // 50 trades where costs erase gross profit -> gate BLOCKED
    const negativeAfterCosts = evaluateFoPaperJournal(makeJournalEntries(50, 150));
    expect(negativeAfterCosts.expectancyNetInr).toBe(-50); // 150 - 200
    expect(negativeAfterCosts.journalGate.gatePassed).toBe(false);

    // 50 trades with positive net expectancy -> gate PASSED
    const passed = evaluateFoPaperJournal(makeJournalEntries(50, 1000));
    expect(passed.expectancyNetInr).toBe(800);
    expect(passed.expectancyR).toBe(0.08);
    expect(passed.totalTransactionCostsInr).toBe(10_000);
    expect(passed.journalGate.gatePassed).toBe(true);
  });

  it("6. Master orchestrator approves valid paper setup and keeps liveTrading/brokerExecution/realBrokerOrders locked", () => {
    const res = evaluateFoHedgeChecklist({
      market: {
        direction: "LONG",
        niftyDailyClose: 24800,
        nifty50Dma: 24300,
        nifty200Dma: 23900,
        weeklyStructure: "HH_HL",
        fiiCashNetCr: 1200,
        fiiIndexFuturesNetCr: 600,
      },
      stock: {
        symbol: "RELIANCE",
        direction: "LONG",
        spotPrice: 1300,
        dma50: 1250,
        dma200: 1200,
        stockReturn1MPct: 5.5,
        niftyReturn1MPct: 1.5,
        stockReturn3MPct: 12,
        niftyReturn3MPct: 4,
        currentVolume: 2_500_000,
        avgVolume20d: 1_500_000,
        rsi14: 58,
        optionOpenInterest: 3000,
        bidAskSpreadPct: 0.15,
        hasEarningsOrEventInHoldingWindow: false,
        entryPrice: 1300,
        stopLossPrice: 1270,
        targetPrice: 1370,
      },
      hedge: {
        indiaVix: 12.8,
        portfolioValueInr: 2_500_000,
        portfolioBeta: 1.0,
        indexSpotPrice: 24800,
        indexLotSize: 75,
      },
      risk: {
        accountCapitalInr: 2_500_000,
        maxRiskInr: 20_000,
        instrumentType: "STOCK",
        daysToExpiry: 12,
        holdingDaysPlanned: 5,
      },
      journalEntries: makeJournalEntries(50, 1000),
    });

    expect(res.strategyCode).toBe(FO_HEDGE_CHECKLIST_STRATEGY_CODE);
    expect(res.overallApproved).toBe(true);
    expect(res.blockingReasons).toHaveLength(0);
    expect(res.safetyInvariants).toEqual({
      liveTrading: false,
      brokerExecution: false,
      realBrokerOrders: 0,
      paperTradingOnly: true,
    });
  });

  it("7. Auto-computes ATR(14) SL (1.5×ATR / 20d swing fallback) & 1:2.2 R:R Target and labels missing feeds as Live Feed N/A", () => {
    // 20 daily bars with steady ₹20 range (ATR14 = 20)
    const bars = Array.from({ length: 20 }, (_, i) => ({
      high: 1010 + i,
      low: 990 + i,
      close: 1000 + i,
    }));
    const atr = computeAtr14(bars);
    expect(atr).toBe(20);
    expect(computeAtr14(bars.slice(0, 10))).toBeNull();

    const longAuto = computeAutoEntrySlTarget({
      direction: "LONG",
      spotPrice: 1020,
      bars,
    });
    expect(longAuto?.slMethod).toBe("ATR_14_1_5X");
    expect(longAuto?.stopLossPrice).toBe(990); // 1020 - 1.5*20
    expect(longAuto?.targetPrice).toBe(1086); // 1020 + 30*2.2
    expect(longAuto?.riskRewardRatio).toBe(2.2);

    const shortAuto = computeAutoEntrySlTarget({
      direction: "SHORT",
      spotPrice: 1020,
      bars,
    });
    expect(shortAuto?.slMethod).toBe("ATR_14_1_5X");
    expect(shortAuto?.stopLossPrice).toBe(1050); // 1020 + 1.5*20
    expect(shortAuto?.targetPrice).toBe(954); // 1020 - 30*2.2
    expect(shortAuto?.riskRewardRatio).toBe(2.2);

    // Fallback to 20d swing when < 15 bars
    const swingAuto = computeAutoEntrySlTarget({
      direction: "LONG",
      spotPrice: 1020,
      bars: bars.slice(0, 5),
    });
    expect(swingAuto?.slMethod).toBe("SWING_20D");
    expect(swingAuto?.stopLossPrice).toBe(990);

    // Auto-computed levels pass R:R >= 1:2 gate without HARD_VETO_RR_BELOW_1_TO_2
    const mkt = evaluateMarketGate({
      direction: "LONG",
      niftyDailyClose: 25000,
      nifty50Dma: 24500,
      nifty200Dma: 24000,
      weeklyStructure: "HH_HL",
      fiiCashNetCr: null,
      fiiIndexFuturesNetCr: null,
    });
    expect(mkt.checks.find((c) => c.id === "MKT_FII_FLOW")?.valueLabel).toBe(
      "Live Feed N/A"
    );

    const stk = evaluateStockGate({
      symbol: "RELIANCE",
      direction: "LONG",
      spotPrice: 1020,
      dma50: 1000,
      dma200: 980,
      stockReturn1MPct: 4,
      niftyReturn1MPct: 1,
      stockReturn3MPct: 10,
      niftyReturn3MPct: 3,
      currentVolume: 2000,
      avgVolume20d: 1000,
      rsi14: 60,
      optionOpenInterest: null,
      bidAskSpreadPct: null,
      hasEarningsOrEventInHoldingWindow: null,
      entryPrice: longAuto!.entryPrice,
      stopLossPrice: longAuto!.stopLossPrice,
      targetPrice: longAuto!.targetPrice,
    });
    expect(stk.hardVetoes).not.toContain("HARD_VETO_RR_BELOW_1_TO_2");
    expect(stk.riskRewardRatio).toBe(2.2);
    expect(stk.checks.find((c) => c.id === "STK_OI_SPREAD")?.valueLabel).toBe(
      "Live Feed N/A"
    );
    expect(stk.checks.find((c) => c.id === "STK_NO_EVENT")?.valueLabel).toBe(
      "Live Feed N/A"
    );
  });

  it("8. buildAutoHedgedPaperTrade builds linked PRIMARY + VIX-band HEDGE legs when eligible and fails closed when blocked", () => {
    const evalForVix = (indiaVix: number, overrides?: { rrBad?: boolean; mktBad?: boolean }) =>
      evaluateFoHedgeChecklist({
        market: {
          direction: "LONG",
          niftyDailyClose: 25000,
          nifty50Dma: 24500,
          nifty200Dma: 24000,
          weeklyStructure: overrides?.mktBad ? "SIDEWAYS" : "HH_HL",
          fiiCashNetCr: overrides?.mktBad ? -500 : 1200,
          fiiIndexFuturesNetCr: overrides?.mktBad ? -300 : 800,
        },
        stock: {
          symbol: "RELIANCE",
          direction: "LONG",
          spotPrice: 1300,
          dma50: 1250,
          dma200: 1200,
          stockReturn1MPct: 6,
          niftyReturn1MPct: 2,
          stockReturn3MPct: 14,
          niftyReturn3MPct: 5,
          currentVolume: 2_500_000,
          avgVolume20d: 1_500_000,
          rsi14: 60,
          optionOpenInterest: 3000,
          bidAskSpreadPct: 0.2,
          hasEarningsOrEventInHoldingWindow: false,
          entryPrice: 1300,
          stopLossPrice: 1270,
          targetPrice: overrides?.rrBad ? 1330 : 1366,
        },
        hedge: {
          indiaVix,
          portfolioValueInr: 2_500_000,
          portfolioBeta: 1.2,
          indexSpotPrice: 25000,
          indexLotSize: 75,
        },
        risk: {
          accountCapitalInr: 2_500_000,
          maxRiskInr: 20_000,
          instrumentType: "STOCK",
          daysToExpiry: 12,
          holdingDaysPlanned: 5,
        },
      });

    // All 3 VIX bands
    const lowVix = buildAutoHedgedPaperTrade({
      evaluation: evalForVix(12.5),
      symbol: "RELIANCE",
      direction: "LONG",
      entryPrice: 1300,
      stopLossPrice: 1270,
      targetPrice: 1366,
      indiaVix: 12.5,
      riskAmountInr: 20_000,
      hedgeSpotPrice: 25000,
      nowIso: "2026-12-22T09:00:00.000Z",
    });
    expect(lowVix.eligible).toBe(true);
    expect(lowVix.primaryLeg?.hedgeGroupId).toBe(lowVix.hedgeGroupId);
    expect(lowVix.hedgeLeg?.hedgeGroupId).toBe(lowVix.hedgeGroupId);
    expect(lowVix.primaryLeg?.status).toBe("OPEN");
    expect(lowVix.hedgeLeg?.status).toBe("OPEN");
    expect(lowVix.hedgeLeg?.hedgeStructure).toBe("PROTECTIVE_PUT");
    expect(lowVix.hedgeLeg?.direction).toBe("SHORT");
    expect(lowVix.hedgeLeg?.lots).toBe(2); // (2.5M * 1.2) / 1.875M = 1.6 -> 2
    expect(lowVix.safetyInvariants).toEqual({
      liveTrading: false,
      brokerExecution: false,
      realBrokerOrders: 0,
      paperTradingOnly: true,
    });

    // Store normalization keeps hedgeGroupId inside notes and locks paper_only=true
    for (const leg of lowVix.legs) {
      const norm = normalizeJournalCreatePayload(leg, null);
      expect(norm.ok).toBe(true);
      if (norm.ok) {
        expect(norm.payload.paper_only).toBe(true);
        expect(norm.payload.notes).toContain(`[hedgeGroupId=${lowVix.hedgeGroupId}]`);
      }
    }

    const midVix = buildAutoHedgedPaperTrade({
      evaluation: evalForVix(16.2),
      symbol: "RELIANCE",
      direction: "LONG",
      entryPrice: 1300,
      stopLossPrice: 1270,
      targetPrice: 1366,
      indiaVix: 16.2,
      riskAmountInr: 20_000,
    });
    expect(midVix.hedgeLeg?.hedgeStructure).toBe("PUT_SPREAD");

    const highVix = buildAutoHedgedPaperTrade({
      evaluation: evalForVix(22.4),
      symbol: "RELIANCE",
      direction: "LONG",
      entryPrice: 1300,
      stopLossPrice: 1270,
      targetPrice: 1366,
      indiaVix: 22.4,
      riskAmountInr: 20_000,
    });
    expect(highVix.hedgeLeg?.hedgeStructure).toBe("COLLAR");

    // Blocked when R:R < 1:2 veto fires
    const rrBlocked = buildAutoHedgedPaperTrade({
      evaluation: evalForVix(15, { rrBad: true }),
      symbol: "RELIANCE",
      direction: "LONG",
      entryPrice: 1300,
      stopLossPrice: 1270,
      targetPrice: 1330,
      indiaVix: 15,
      riskAmountInr: 20_000,
    });
    expect(rrBlocked.eligible).toBe(false);
    expect(rrBlocked.legs).toHaveLength(0);

    // Blocked when Market Gate < 2/3
    const mktBlocked = buildAutoHedgedPaperTrade({
      evaluation: evalForVix(15, { mktBad: true }),
      symbol: "RELIANCE",
      direction: "LONG",
      entryPrice: 1300,
      stopLossPrice: 1270,
      targetPrice: 1366,
      indiaVix: 15,
      riskAmountInr: 20_000,
    });
    expect(mktBlocked.eligible).toBe(false);
    expect(mktBlocked.legs).toHaveLength(0);
  });
});

