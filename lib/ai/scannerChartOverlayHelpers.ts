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

export interface AlignedDiagonalTrendlineOverlay
  extends DiagonalTrendlineOverlay {
  startIdx: number;
  endIdx: number;
  alignedTouchpoints: Array<{ idx: number; timestampIso: string; price: number }>;
}

export function alignTrendlineToVisibleCandles(
  candles: Phase20OhlcvCandle[],
  tl: DiagonalTrendlineOverlay
): AlignedDiagonalTrendlineOverlay {
  if (candles.length === 0) {
    return {
      ...tl,
      startIdx: 0,
      endIdx: 0,
      alignedTouchpoints: [],
    };
  }

  const firstMs = Date.parse(candles[0].timestampIso);
  const lastMs = Date.parse(candles[candles.length - 1].timestampIso);

  const findClosestIdx = (iso: string): number => {
    const target = Date.parse(iso);
    if (!Number.isFinite(target)) return 0;
    let bestIdx = 0;
    let bestDiff = Infinity;
    for (let i = 0; i < candles.length; i++) {
      const diff = Math.abs(Date.parse(candles[i].timestampIso) - target);
      if (diff < bestDiff) {
        bestDiff = diff;
        bestIdx = i;
      }
    }
    return bestIdx;
  };

  const snapToSwingHigh = (
    rawIdx: number,
    expectedPrice: number
  ): { idx: number; price: number } => {
    let bestIdx = Math.max(0, Math.min(candles.length - 1, rawIdx));
    let bestDiff = Math.abs(candles[bestIdx].high - expectedPrice);
    for (const candidate of [rawIdx - 1, rawIdx, rawIdx + 1]) {
      if (candidate < 0 || candidate >= candles.length) continue;
      const diff = Math.abs(candles[candidate].high - expectedPrice);
      if (diff < bestDiff) {
        bestDiff = diff;
        bestIdx = candidate;
      }
    }
    const relDiff = bestDiff / Math.max(0.01, expectedPrice);
    if (relDiff <= 0.035) {
      return { idx: bestIdx, price: candles[bestIdx].high };
    }
    return { idx: rawIdx, price: expectedPrice };
  };

  const endMsRaw = Date.parse(tl.endTimestampIso);
  const endIdx =
    Number.isFinite(endMsRaw) && Number.isFinite(lastMs) && endMsRaw >= lastMs
      ? candles.length - 1
      : findClosestIdx(tl.endTimestampIso);

  const startMsRaw = Date.parse(tl.startTimestampIso);
  let startIdx = 0;
  let startPrice = tl.startPrice;
  let startTimestampIso = candles[0].timestampIso;

  if (
    Number.isFinite(startMsRaw) &&
    Number.isFinite(firstMs) &&
    Number.isFinite(endMsRaw) &&
    startMsRaw < firstMs &&
    endMsRaw > startMsRaw
  ) {
    const frac = Math.max(
      0,
      Math.min(1, (firstMs - startMsRaw) / (endMsRaw - startMsRaw))
    );
    startIdx = 0;
    startPrice =
      Math.round((tl.startPrice + (tl.endPrice - tl.startPrice) * frac) * 100) /
      100;
    startTimestampIso = candles[0].timestampIso;
  } else {
    const rawStartIdx = findClosestIdx(tl.startTimestampIso);
    const snapped = snapToSwingHigh(rawStartIdx, tl.startPrice);
    startIdx = snapped.idx;
    startPrice = snapped.price;
    startTimestampIso = candles[startIdx].timestampIso;
  }

  const finalEndIdx = Math.max(startIdx, endIdx);
  const seenTpIdx = new Set<number>();
  const alignedTouchpoints: Array<{
    idx: number;
    timestampIso: string;
    price: number;
  }> = [];

  for (const tp of tl.touchpoints) {
    const tpMs = Date.parse(tp.timestampIso);
    if (
      Number.isFinite(tpMs) &&
      Number.isFinite(firstMs) &&
      Number.isFinite(lastMs) &&
      (tpMs < firstMs - 2 * 3600_000 || tpMs > lastMs + 2 * 3600_000)
    ) {
      continue;
    }
    const rawIdx = findClosestIdx(tp.timestampIso);
    const snapped = snapToSwingHigh(rawIdx, tp.price);
    if (seenTpIdx.has(snapped.idx)) continue;
    seenTpIdx.add(snapped.idx);
    alignedTouchpoints.push({
      idx: snapped.idx,
      timestampIso: candles[snapped.idx].timestampIso,
      price: snapped.price,
    });
  }

  return {
    ...tl,
    startIdx,
    endIdx: finalEndIdx,
    startTimestampIso,
    startPrice,
    endTimestampIso: candles[finalEndIdx].timestampIso,
    touchpoints: alignedTouchpoints.map(({ timestampIso, price }) => ({
      timestampIso,
      price,
    })),
    alignedTouchpoints,
  };
}

export function computeNonOverlappingLabelPositions(
  items: Array<{ id: string; rawY: number }>,
  minY: number,
  maxY: number,
  minGapPx = 15
): Record<string, number> {
  if (items.length === 0) return {};
  const lo = Math.min(minY, maxY);
  const hi = Math.max(minY, maxY);

  const sorted = items
    .map((item) => ({
      id: item.id,
      y: Math.max(lo, Math.min(hi, item.rawY)),
    }))
    .sort((a, b) => (a.y !== b.y ? a.y - b.y : a.id.localeCompare(b.id)));

  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].y - sorted[i - 1].y < minGapPx) {
      sorted[i].y = sorted[i - 1].y + minGapPx;
    }
  }

  if (sorted[sorted.length - 1].y > hi) {
    sorted[sorted.length - 1].y = hi;
    for (let i = sorted.length - 2; i >= 0; i--) {
      if (sorted[i + 1].y - sorted[i].y < minGapPx) {
        sorted[i].y = sorted[i + 1].y - minGapPx;
      }
    }
    for (let i = 0; i < sorted.length; i++) {
      if (sorted[i].y < lo) sorted[i].y = lo;
    }
  }

  const out: Record<string, number> = {};
  for (const item of sorted) {
    out[item.id] = Math.round(item.y * 10) / 10;
  }
  return out;
}

export function selectChartDisplayCandles(params: {
  candles: Phase20OhlcvCandle[];
  viewMode: "full" | "focused";
  evaluatedRecord?: Phase20EvaluatedStockPatternRecord | null;
  retestRecord?: BreakoutRetestLifecycleRecord | null;
  activeTab?: AiStocksMainTabId;
}): Phase20OhlcvCandle[] {
  const { candles, viewMode, evaluatedRecord, retestRecord, activeTab } = params;
  if (candles.length === 0) return [];
  if (viewMode === "full") {
    return candles.slice(-140);
  }

  const tlStart = evaluatedRecord?.longTrendlineBreakout?.trendlineOverlay?.startTimestampIso;
  const impTlStart =
    evaluatedRecord?.impulse4hTrendline15m?.impulseStartTimestampIso ??
    evaluatedRecord?.impulse4hTrendline15m?.trendlineOverlay?.startTimestampIso;
  const consStart = evaluatedRecord?.consolidation?.consolidationStartTimestampIso;
  const retestStart =
    retestRecord?.breakoutConfirmedAtIso ??
    evaluatedRecord?.retestLifecycle?.breakoutConfirmedAtIso;
  const impStart = evaluatedRecord?.bullishImpulse?.impulseStartTimestampIso;

  let anchorIso: string | null = null;
  if (activeTab === "long_trendline_breakout") {
    anchorIso = tlStart ?? null;
  } else if (activeTab === "impulse_4h_trendline") {
    anchorIso = impTlStart ?? null;
  } else if (activeTab === "consolidation") {
    anchorIso = consStart ?? impStart ?? null;
  } else if (activeTab === "waiting_for_retest") {
    anchorIso = retestStart ?? null;
  } else if (activeTab === "impulse_move") {
    anchorIso = impStart ?? null;
  } else if (activeTab === "fundamental_range_box") {
    const days = evaluatedRecord?.fundamentalRangeBox?.tradingDaysInBox || 20;
    const focusedLen = Math.min(70, Math.max(35, days * 2 + 8));
    return candles.slice(-focusedLen);
  } else {
    anchorIso = tlStart ?? impTlStart ?? consStart ?? retestStart ?? impStart ?? null;
  }

  if (!anchorIso) {
    return candles.slice(-45);
  }

  const anchorMs = Date.parse(anchorIso);
  if (!Number.isFinite(anchorMs)) {
    return candles.slice(-45);
  }

  let anchorIdx = 0;
  let bestDiff = Infinity;
  for (let i = 0; i < candles.length; i++) {
    const diff = Math.abs(Date.parse(candles[i].timestampIso) - anchorMs);
    if (diff < bestDiff) {
      bestDiff = diff;
      anchorIdx = i;
    }
  }

  const paddedStart = Math.max(0, anchorIdx - 6);
  const minWindowStart = Math.max(0, candles.length - 35);
  const finalStart = Math.min(paddedStart, minWindowStart);
  return candles.slice(finalStart);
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
      trendlines.push(
        alignTrendlineToVisibleCandles(candles, {
          id: "long-trendline",
          label: `${tl.trendlineSpanDays}D Descending Trendline`,
          startTimestampIso: tl.trendlineOverlay.startTimestampIso,
          startPrice: tl.trendlineOverlay.startPrice,
          endTimestampIso: tl.trendlineOverlay.endTimestampIso,
          endPrice: tl.trendlineOverlay.endPrice,
          touchpoints: tl.trendlineOverlay.touchpoints,
        })
      );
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
      trendlines.push(
        alignTrendlineToVisibleCandles(candles, {
          id: "impulse-4h-trendline",
          label: `${impTl.pullbackCandles}-Bar 4H Pullback Trendline`,
          startTimestampIso: impTl.trendlineOverlay.startTimestampIso,
          startPrice: impTl.trendlineOverlay.startPrice,
          endTimestampIso: impTl.trendlineOverlay.endTimestampIso,
          endPrice: impTl.trendlineOverlay.endPrice,
          touchpoints: impTl.trendlineOverlay.touchpoints,
        })
      );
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
