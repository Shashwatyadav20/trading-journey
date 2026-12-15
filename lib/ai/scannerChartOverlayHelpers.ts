import type {
  BreakoutRetestLifecycleRecord,
  Phase20EvaluatedStockPatternRecord,
  Phase20OhlcvCandle,
} from "./aiStockPatternPhase20Types";
import type { AiStocksMainTabId } from "./aiStocksPageHelpers";

export interface HorizontalLineOverlay {
  id: string;
  label: string;
  price: number;
  kind:
    | "RESISTANCE"
    | "SUPPORT"
    | "BREAKOUT"
    | "STOP_LOSS"
    | "TARGET"
    | "LIVE"
    | "IMPULSE_START";
}

export interface BoxOverlay {
  id: string;
  label: string;
  startTimestampIso: string;
  endTimestampIso: string;
  lowPrice: number;
  highPrice: number;
  tone: "CONSOLIDATION" | "RETEST_ZONE" | "RANGE_BOX" | "IMPULSE";
}

export interface DiagonalTrendlineOverlay {
  id: string;
  label: string;
  startTimestampIso: string;
  startPrice: number;
  endTimestampIso: string;
  endPrice: number;
  touchpoints: Array<{ timestampIso: string; price: number }>;
}

export interface ScannerChartOverlayGeometry {
  horizontalLines: HorizontalLineOverlay[];
  boxes: BoxOverlay[];
  trendlines: DiagonalTrendlineOverlay[];
}

export function buildScannerChartOverlays(params: {
  candles: Phase20OhlcvCandle[];
  evaluatedRecord?: Phase20EvaluatedStockPatternRecord | null;
  retestRecord?: BreakoutRetestLifecycleRecord | null;
  activeTab?: AiStocksMainTabId;
  livePrice?: number | null;
}): ScannerChartOverlayGeometry {
  const { candles, evaluatedRecord, retestRecord, activeTab } = params;
  const horizontalLines: HorizontalLineOverlay[] = [];
  const boxes: BoxOverlay[] = [];
  const trendlines: DiagonalTrendlineOverlay[] = [];

  const firstTs = candles[0]?.timestampIso ?? new Date().toISOString();
  const lastTs =
    candles[candles.length - 1]?.timestampIso ?? new Date().toISOString();

  const effectiveLivePrice =
    params.livePrice ??
    evaluatedRecord?.ltp ??
    evaluatedRecord?.currentPrice ??
    retestRecord?.currentLtp ??
    null;

  if (
    effectiveLivePrice !== null &&
    Number.isFinite(effectiveLivePrice) &&
    effectiveLivePrice > 0
  ) {
    horizontalLines.push({
      id: "live-price",
      label: "Live Price",
      price: effectiveLivePrice,
      kind: "LIVE",
    });
  }

  // 1. Waiting for Retest overlay (Breakout Level + Retest Zone Band + SL)
  const retest = retestRecord ?? evaluatedRecord?.retestLifecycle ?? null;
  if (
    retest &&
    (activeTab === "waiting_for_retest" ||
      retest.state === "RETEST_PENDING" ||
      retest.state === "RETEST_CONFIRMED")
  ) {
    if (retest.breakoutLevel > 0) {
      horizontalLines.push({
        id: "retest-breakout",
        label: "Breakout Level",
        price: retest.breakoutLevel,
        kind: "BREAKOUT",
      });
    }
    const tol = retest.retestToleranceInr ?? 0;
    const retestExt = retest as BreakoutRetestLifecycleRecord & {
      retestZoneLow?: number | null;
      retestZoneHigh?: number | null;
      stopLossPrice?: number | null;
    };
    const zoneLow =
      retestExt.retestZoneLow ??
      (retest.breakoutLevel > 0 ? retest.breakoutLevel - tol : null);
    const zoneHigh =
      retestExt.retestZoneHigh ??
      (retest.breakoutLevel > 0 ? retest.breakoutLevel + tol : null);
    if (
      zoneLow !== null &&
      zoneHigh !== null &&
      Number.isFinite(zoneLow) &&
      Number.isFinite(zoneHigh) &&
      zoneHigh > zoneLow
    ) {
      boxes.push({
        id: "retest-zone-band",
        label: "Retest Zone",
        startTimestampIso: retest.breakoutConfirmedAtIso ?? firstTs,
        endTimestampIso: lastTs,
        lowPrice: zoneLow,
        highPrice: zoneHigh,
        tone: "RETEST_ZONE",
      });
    }
    const retestSl = retestExt.stopLossPrice ?? evaluatedRecord?.stopLossPrice ?? null;
    if (typeof retestSl === "number" && Number.isFinite(retestSl) && retestSl > 0) {
      horizontalLines.push({
        id: "retest-sl",
        label: "Stop Loss",
        price: retestSl,
        kind: "STOP_LOSS",
      });
    }
  }

  // 2. Consolidation / Near Breakout overlay
  const cons = evaluatedRecord?.consolidation;
  if (
    cons?.detected &&
    cons.consolidationLow !== null &&
    cons.consolidationHigh !== null &&
    (activeTab === "consolidation" ||
      activeTab === "overview" ||
      activeTab === "breakout_setups" ||
      !activeTab)
  ) {
    horizontalLines.push({
      id: "cons-res",
      label: "Resistance / Breakout",
      price: cons.consolidationHigh,
      kind: "RESISTANCE",
    });
    horizontalLines.push({
      id: "cons-sup",
      label: "Consolidation Support",
      price: cons.consolidationLow,
      kind: "SUPPORT",
    });
    boxes.push({
      id: "cons-box",
      label: "Consolidation Base",
      startTimestampIso: cons.consolidationStartTimestampIso ?? firstTs,
      endTimestampIso: cons.consolidationEndTimestampIso ?? lastTs,
      lowPrice: cons.consolidationLow,
      highPrice: cons.consolidationHigh,
      tone: "CONSOLIDATION",
    });
  }

  // 3. Fundamental Range Box overlay
  const rangeBox = evaluatedRecord?.fundamentalRangeBox;
  if (
    rangeBox?.detected &&
    rangeBox.supportPrice !== null &&
    rangeBox.resistancePrice !== null &&
    (activeTab === "fundamental_range_box" || !activeTab)
  ) {
    horizontalLines.push({
      id: "range-res",
      label: "Box Resistance",
      price: rangeBox.resistancePrice,
      kind: "RESISTANCE",
    });
    horizontalLines.push({
      id: "range-sup",
      label: "Box Support",
      price: rangeBox.supportPrice,
      kind: "SUPPORT",
    });
    boxes.push({
      id: "fund-range-box",
      label: `${rangeBox.tradingDaysInBox}D Fundamental Range Box`,
      startTimestampIso: firstTs,
      endTimestampIso: lastTs,
      lowPrice: rangeBox.supportPrice,
      highPrice: rangeBox.resistancePrice,
      tone: "RANGE_BOX",
    });
  }

  // 4. 1–2M Trendline Breakout overlay
  const tl = evaluatedRecord?.longTrendlineBreakout;
  if (
    tl?.detected &&
    (activeTab === "long_trendline_breakout" || !activeTab)
  ) {
    if (tl.trendlineOverlay) {
      trendlines.push({
        id: "long-trendline",
        label: `${tl.trendlineSpanDays}D Descending Trendline`,
        startTimestampIso: tl.trendlineOverlay.startTimestampIso,
        startPrice: tl.trendlineOverlay.startPrice,
        endTimestampIso: tl.trendlineOverlay.endTimestampIso,
        endPrice: tl.trendlineOverlay.endPrice,
        touchpoints: tl.trendlineOverlay.touchpoints,
      });
    }
    if (tl.trendlineBreakoutLevel !== null && tl.trendlineBreakoutLevel > 0) {
      horizontalLines.push({
        id: "tl-trigger",
        label: "Trendline Trigger",
        price: tl.trendlineBreakoutLevel,
        kind: "BREAKOUT",
      });
    }
    if (tl.stopLossPrice !== null && tl.stopLossPrice > 0) {
      horizontalLines.push({
        id: "tl-sl",
        label: "Stop Loss",
        price: tl.stopLossPrice,
        kind: "STOP_LOSS",
      });
    }
    if (tl.targetPrice !== null && tl.targetPrice > 0) {
      horizontalLines.push({
        id: "tl-tp",
        label: "Target",
        price: tl.targetPrice,
        kind: "TARGET",
      });
    }
  }

  // 5. 4H Impulse Trendline (15m Breakout) overlay
  const impTl = evaluatedRecord?.impulse4hTrendline15m;
  if (
    impTl?.detected &&
    (activeTab === "impulse_4h_trendline" || !activeTab)
  ) {
    if (impTl.trendlineOverlay) {
      trendlines.push({
        id: "impulse-4h-trendline",
        label: `${impTl.pullbackCandles}-Bar 4H Pullback Trendline`,
        startTimestampIso: impTl.trendlineOverlay.startTimestampIso,
        startPrice: impTl.trendlineOverlay.startPrice,
        endTimestampIso: impTl.trendlineOverlay.endTimestampIso,
        endPrice: impTl.trendlineOverlay.endPrice,
        touchpoints: impTl.trendlineOverlay.touchpoints,
      });
    }
    if (impTl.trendlineTriggerPrice !== null && impTl.trendlineTriggerPrice > 0) {
      horizontalLines.push({
        id: "imp-tl-trigger",
        label: "15m Trigger Level",
        price: impTl.trendlineTriggerPrice,
        kind: "BREAKOUT",
      });
    }
    if (impTl.stopLossPrice !== null && impTl.stopLossPrice > 0) {
      horizontalLines.push({
        id: "imp-tl-sl",
        label: "Stop Loss",
        price: impTl.stopLossPrice,
        kind: "STOP_LOSS",
      });
    }
    if (impTl.targetPrice !== null && impTl.targetPrice > 0) {
      horizontalLines.push({
        id: "imp-tl-tp",
        label: "Quick Target (+3.5%)",
        price: impTl.targetPrice,
        kind: "TARGET",
      });
    }
    if (
      impTl.impulseStartTimestampIso &&
      impTl.impulseEndTimestampIso &&
      impTl.stopLossPrice !== null &&
      impTl.trendlineOverlay
    ) {
      boxes.push({
        id: "imp-tl-impulse-bars",
        label: "4H Impulse Candles",
        startTimestampIso: impTl.impulseStartTimestampIso,
        endTimestampIso: impTl.impulseEndTimestampIso,
        lowPrice: impTl.stopLossPrice,
        highPrice: impTl.trendlineOverlay.startPrice,
        tone: "IMPULSE",
      });
    }
  }

  // 6. Impulse Move overlay
  const imp = evaluatedRecord?.bullishImpulse;
  if (imp?.detected && (activeTab === "impulse_move" || !activeTab)) {
    if (
      imp.impulseOriginLow !== null &&
      imp.impulseOriginLow !== undefined &&
      imp.impulseOriginLow > 0
    ) {
      horizontalLines.push({
        id: "impulse-origin",
        label: "Impulse Origin",
        price: imp.impulseOriginLow,
        kind: "IMPULSE_START",
      });
    }
    const impulseTop =
      effectiveLivePrice ??
      evaluatedRecord?.consolidation?.consolidationHigh ??
      null;
    if (
      imp.impulseStartTimestampIso &&
      imp.impulseEndTimestampIso &&
      imp.impulseOriginLow !== null &&
      imp.impulseOriginLow !== undefined &&
      impulseTop !== null &&
      impulseTop > imp.impulseOriginLow
    ) {
      boxes.push({
        id: "impulse-bars",
        label: "Bullish Impulse Bars",
        startTimestampIso: imp.impulseStartTimestampIso,
        endTimestampIso: imp.impulseEndTimestampIso,
        lowPrice: imp.impulseOriginLow,
        highPrice: impulseTop,
        tone: "IMPULSE",
      });
    }
  }

  return { horizontalLines, boxes, trendlines };
}
