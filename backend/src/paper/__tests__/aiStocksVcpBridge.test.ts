import { describe, expect, it } from "vitest";
import { AIStocksDataBridgeService } from "../../ai/breakout/AIStocksDataBridgeService";
import { buildVcpReadyCards } from "../../../../lib/ai/aiStocksPageHelpers";
import type {
  AIStockNormalizedBridgeRecord,
  AIStockVcpSummary,
} from "../../../../lib/ai/aiBreakoutTypes";
import type { FOVcpDailyBar } from "../../../../lib/indian/foHedgeChecklistEngine";

function makeBar(
  idx: number,
  open: number,
  high: number,
  low: number,
  close: number,
  volume: number
): FOVcpDailyBar {
  const dt = new Date(Date.UTC(2025, 0, 1 + idx));
  return {
    dateKey: dt.toISOString().slice(0, 10),
    open,
    high,
    low,
    close,
    volume,
  };
}

function interpolateSegment(
  bars: FOVcpDailyBar[],
  startPrice: number,
  endPrice: number,
  count: number,
  volume: number,
  wickPct = 0.002
): void {
  for (let i = 1; i <= count; i++) {
    const prev = bars[bars.length - 1]?.close ?? startPrice;
    const t = i / count;
    const close = Number((startPrice + (endPrice - startPrice) * t).toFixed(2));
    const hi = Number((Math.max(prev, close) * (1 + wickPct)).toFixed(2));
    const lo = Number((Math.min(prev, close) * (1 - wickPct)).toFixed(2));
    bars.push(makeBar(bars.length, prev, hi, lo, close, volume));
  }
}

function buildReadyVcpBars(options?: {
  last5Volume?: number;
  baseVolume?: number;
}): FOVcpDailyBar[] {
  const baseVol = options?.baseVolume ?? 250_000;
  const last5Vol = options?.last5Volume ?? 95_000;
  const bars: FOVcpDailyBar[] = [];

  for (let i = 0; i < 215; i++) {
    const p = 220 + (275 * i) / 214;
    bars.push(
      makeBar(
        i,
        Number((p * 0.996).toFixed(2)),
        Number(Math.min(499, p * 1.006).toFixed(2)),
        Number((p * 0.994).toFixed(2)),
        Number(p.toFixed(2)),
        baseVol
      )
    );
  }
  bars[bars.length - 1] = makeBar(bars.length - 1, 496, 500, 494, 499, baseVol);

  interpolateSegment(bars, 499, 410, 9, baseVol);
  bars[bars.length - 1].low = 410;
  interpolateSegment(bars, 410, 498, 9, baseVol);
  bars[bars.length - 1].high = 498;

  interpolateSegment(bars, 498, 448, 7, baseVol);
  bars[bars.length - 1].low = 448;
  interpolateSegment(bars, 448, 500, 7, baseVol);
  bars[bars.length - 1].high = 500;

  interpolateSegment(bars, 500, 475, 8, baseVol);
  bars[bars.length - 1].low = 475;
  interpolateSegment(bars, 475, 491, 5, last5Vol);

  for (const b of bars) {
    if (b.high > 500) b.high = 500;
  }
  return bars;
}

function buildDowntrendBars(): FOVcpDailyBar[] {
  const bars: FOVcpDailyBar[] = [];
  for (let i = 0; i < 260; i++) {
    const p = 600 - i * 1.1;
    bars.push(makeBar(i, p * 1.005, p * 1.01, p * 0.99, p, 300_000));
  }
  return bars;
}

function makeBridgeRecord(
  symbol: string,
  vcp: AIStockVcpSummary | null
): AIStockNormalizedBridgeRecord {
  return {
    symbol,
    companyName: `${symbol} Ltd`,
    exchange: "NSE",
    sector: "IT",
    industry: "Software",
    marketCapCr: 50000,
    marketCapCategory: "LARGE",
    scores: {
      aiConvictionScore: null,
      strategy03Priority4hScore: null,
      breakoutSetupScore: null,
      fundamentalResearchScore: null,
    },
    aiConvictionScore: null,
    strategy03Priority4hScore: null,
    breakoutSetupScore: null,
    fundamentalResearchScore: null,
    unifiedLifecycleStatus: "QUALIFIED",
    paperEngineStage: null,
    raw4hStatus: null,
    fundamentalDecision: null,
    currentPrice: 500,
    supportZoneLow: null,
    supportZoneHigh: null,
    consolidationLow: null,
    consolidationHigh: null,
    consolidationRangePct: null,
    consolidationBars4h: null,
    consolidationDays: null,
    consolidationTier: null,
    orderBlockLow: null,
    orderBlockHigh: null,
    breakoutTriggerPrice: null,
    breakoutDistancePct: null,
    invalidationPrice: null,
    breakoutConfirmed: false,
    confirmationTimeframe: null,
    confirmationCandleTimestamp: null,
    confirmationCandleCompleted: false,
    volumeConfirmed: false,
    rvol: null,
    volumeEvidence: null,
    scoringReasons: [],
    factorScoresSummary: null,
    missingFields: [],
    entryPrice: null,
    suggestedStopLoss: null,
    manualStopLoss: null,
    manualStopLossApproved: false,
    aiTargetPrice: null,
    aiTargetRationale: null,
    aiTargetConfidence: null,
    aiTargetRecalculatedAt: null,
    estimatedQuantity: null,
    estimatedRiskInr: null,
    estimatedRiskPct: null,
    estimatedRewardInr: null,
    estimatedRiskReward: null,
    expectedDurationDays: "—",
    removedFromPendingWatchlist: false,
    setupId: null,
    activePaperTradeId: null,
    exitReason: null,
    vcp,
    provenance: {
      hasAiDiscoveryEvaluation: false,
      hasFundamentalShadowEvaluation: false,
      hasExpandedLedgerEvaluation: false,
      hasMomentumEvaluation: false,
      has4hPreBreakoutEvaluation: false,
      has4hStateTransition: false,
      hasPaperLifecycleRecord: false,
      sources: ["TEST"],
      primarySource: "TEST",
      lastEvaluatedAtIso: "2026-12-26T00:00:00Z",
      lastMarketCandleTimestampIso: null,
      candleAgeHours: null,
      isLiveMarketData: false,
      dataFreshness: "FRESH",
      freshnessClassification: "FRESH",
      freshnessReason: "test",
      verificationStatus: "VERIFIED",
    },
  };
}

function makeVcpSummary(
  stage: AIStockVcpSummary["vcpStage"],
  score: number,
  barsCount = 260
): AIStockVcpSummary {
  return {
    vcpStage: stage,
    vcpScore: score,
    pivot: 500,
    contractionsPct: [18, 10, 5],
    distanceBelowPivotPct: 1.8,
    volumeDryupRatio: 0.65,
    baseLengthBars: 45,
    barsCount,
    passedLiquidityHistory: barsCount >= 250,
    passedTrendTemplate: stage !== "REJECTED",
    passedContractions: stage === "READY" || stage === "BREAKOUT",
    passedVolumeDryup: stage === "READY" || stage === "BREAKOUT",
    reasons: [],
    evaluatedAtIso: "2026-12-26T00:00:00Z",
  };
}

describe("AI Stocks VCP Ready bridge & card helper", () => {
  it("buildVcpReadyCards filters out <250 bar / missing vcp records and sorts by stage then score desc", () => {
    const cards = buildVcpReadyCards([
      makeBridgeRecord("REJLOW", makeVcpSummary("REJECTED", 20)),
      makeBridgeRecord("SHORTBARS", makeVcpSummary("READY", 99, 180)),
      makeBridgeRecord("MISSING", null),
      makeBridgeRecord("FORM1", makeVcpSummary("FORMING", 75)),
      makeBridgeRecord("BRK1", makeVcpSummary("BREAKOUT", 92)),
      makeBridgeRecord("READY_LOW", makeVcpSummary("READY", 85)),
      makeBridgeRecord("READY_HI", makeVcpSummary("READY", 96)),
    ]);

    expect(cards.map((c) => c.symbol)).toEqual([
      "READY_HI",
      "READY_LOW",
      "BRK1",
      "FORM1",
      "REJLOW",
    ]);
  });

  it("queryEvaluatedStocks(tab='VCP_READY') evaluates injected daily bars, populates counts, and keeps safety invariants locked", async () => {
    const readyBars = buildReadyVcpBars();
    const breakoutBars = [
      ...buildReadyVcpBars(),
      makeBar(260, 492, 514, 491, 512.5, 650_000),
    ];
    const formingBars = buildReadyVcpBars({ last5Volume: 420_000 });
    const rejectedBars = buildDowntrendBars();
    const tooShortBars = buildReadyVcpBars().slice(-150);

    const service = new AIStocksDataBridgeService({
      fetchDailyBars: async (sym) => {
        if (sym === "TESTREADY") return readyBars;
        if (sym === "TESTBRK") return breakoutBars;
        if (sym === "TESTFORM") return formingBars;
        if (sym === "TESTREJ") return rejectedBars;
        if (sym === "TESTSHORT") return tooShortBars;
        return [];
      },
    });

    const res = await service.queryEvaluatedStocks({
      tab: "VCP_READY",
      symbols: ["TESTREADY", "TESTBRK", "TESTFORM", "TESTREJ", "TESTSHORT"],
      limit: 20,
    });

    expect(res.ok).toBe(true);
    expect(res.safetyInvariants).toEqual({
      liveTrading: false,
      brokerExecution: false,
      realBrokerOrders: 0,
      paperTradingOnly: true,
    });

    const bySym = new Map(res.items.map((x) => [x.symbol, x]));
    expect(bySym.get("TESTSHORT")).toBeUndefined();
    expect(bySym.get("TESTREADY")?.vcp?.vcpStage).toBe("READY");
    expect(bySym.get("TESTREADY")?.vcp?.pivot).toBe(500);
    expect(bySym.get("TESTREADY")?.vcp?.contractionsPct.length).toBe(3);
    expect(bySym.get("TESTBRK")?.vcp?.vcpStage).toBe("BREAKOUT");
    expect(bySym.get("TESTFORM")?.vcp?.vcpStage).toBe("FORMING");
    expect(bySym.get("TESTREJ")?.vcp?.vcpStage).toBe("REJECTED");

    expect(res.items.slice(0, 4).map((x) => x.symbol)).toEqual([
      "TESTREADY",
      "TESTBRK",
      "TESTFORM",
      "TESTREJ",
    ]);
    expect(res.counts.vcpReadyCount).toBe(2);
    expect(res.counts.vcpEvaluatedCount).toBe(4);
  });
});

