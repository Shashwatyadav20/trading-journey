import type { AIBreakoutStockRecord } from "./aiBreakoutScannerHelpers";
import type {
  AIStockNormalizedBridgeRecord,
  AIStockVcpStage,
} from "./aiBreakoutTypes";
import type {
  BreakoutRetestLifecycleRecord,
  Phase20EvaluatedStockPatternRecord,
  Phase20PatternScannerSnapshot,
} from "./aiStockPatternPhase20Types";
import {
  getPendingRetestSymbolSet,
  selectPendingRetestRecords,
  toSimplePriceStatus,
  type SimplePriceStatusLabel,
} from "./waitingForRetestHelpers";

export type AiStocksMainTabId =
  | "overview"
  | "waiting_for_retest"
  | "breakout_setups"
  | "consolidation"
  | "impulse_move"
  | "fundamental_range_box"
  | "vcp_ready"
  | "long_trendline_breakout"
  | "impulse_4h_trendline"
  | "paper_trades"
  | "history";

export interface VcpReadyCardItem {
  symbol: string;
  companyName: string;
  currentPrice: number | null;
  vcpStage: AIStockVcpStage;
  vcpScore: number;
  pivot: number | null;
  distanceBelowPivotPct: number | null;
  contractionsPct: number[];
  volumeDryupRatio: number | null;
  baseLengthBars: number | null;
  barsCount: number;
  passedLiquidityHistory: boolean;
  passedTrendTemplate: boolean;
  passedContractions: boolean;
  passedVolumeDryup: boolean;
  reasons: string[];
  priceStatus: SimplePriceStatusLabel;
}

export const VCP_STAGE_RANK: Record<AIStockVcpStage, number> = {
  READY: 0,
  BREAKOUT: 1,
  FORMING: 2,
  EXTENDED: 3,
  INVALIDATED: 4,
  REJECTED: 5,
};

export function buildVcpReadyCards(
  items: readonly AIStockNormalizedBridgeRecord[]
): VcpReadyCardItem[] {
  const seen = new Set<string>();
  const results: VcpReadyCardItem[] = [];

  for (const item of items) {
    const sym = item.symbol.trim().toUpperCase();
    if (!sym || seen.has(sym)) continue;
    const vcp = item.vcp;
    if (!vcp || vcp.barsCount < 250) continue;

    seen.add(sym);
    const freshness = item.provenance?.dataFreshness;
    const priceStatus: SimplePriceStatusLabel =
      item.currentPrice === null || item.currentPrice === undefined
        ? "Unavailable"
        : freshness === "FRESH"
        ? "Live"
        : freshness === "STALE"
        ? "Stale"
        : "Delayed";

    results.push({
      symbol: sym,
      companyName: item.companyName || sym,
      currentPrice: item.currentPrice ?? null,
      vcpStage: vcp.vcpStage,
      vcpScore: vcp.vcpScore,
      pivot: vcp.pivot,
      distanceBelowPivotPct: vcp.distanceBelowPivotPct,
      contractionsPct: vcp.contractionsPct,
      volumeDryupRatio: vcp.volumeDryupRatio,
      baseLengthBars: vcp.baseLengthBars,
      barsCount: vcp.barsCount,
      passedLiquidityHistory: vcp.passedLiquidityHistory,
      passedTrendTemplate: vcp.passedTrendTemplate,
      passedContractions: vcp.passedContractions,
      passedVolumeDryup: vcp.passedVolumeDryup,
      reasons: vcp.reasons,
      priceStatus,
    });
  }

  return results.sort((a, b) => {
    const ra = VCP_STAGE_RANK[a.vcpStage];
    const rb = VCP_STAGE_RANK[b.vcpStage];
    if (ra !== rb) return ra - rb;
    if (b.vcpScore !== a.vcpScore) return b.vcpScore - a.vcpScore;
    return a.symbol.localeCompare(b.symbol);
  });
}

export interface FundamentalRangeBoxCardItem {
  symbol: string;
  companyName: string;
  currentPrice: number | null;
  marketCapCr: number | null;
  peRatio: number | null;
  earningsGrowthPct: number | null;
  returnOnEquityPct: number | null;
  supportPrice: number | null;
  resistancePrice: number | null;
  boxHeightPct: number | null;
  tradingDaysInBox: number;
  supportTouches: number;
  resistanceTouches: number;
  distanceToResistancePct: number | null;
  isBreakingOutWithVolume: boolean;
  volumeRatio: number | null;
  rangeZoneStatus?:
    | "At Support Zone"
    | "Inside Range"
    | "Near Resistance / Breakout"
    | null;
  priceStatus: SimplePriceStatusLabel;
}

export interface LongTrendlineBreakoutCardItem {
  symbol: string;
  companyName: string;
  currentPrice: number | null;
  status: "Inside Trendline • Near Breakout" | "Fresh Trendline Breakout";
  distanceToTrendlineInr: number | null;
  distanceToTrendlinePct: number | null;
  trendlineSpanDays: number;
  touchpoints: number;
  trendlineBreakoutLevel: number | null;
  volumeRatio: number | null;
  baseLowPrice: number | null;
  stopLossPrice: number | null;
  targetPrice: number | null;
  marketCapCr: number | null;
  peRatio: number | null;
  earningsGrowthPct: number | null;
  priceStatus: SimplePriceStatusLabel;
}

export interface Impulse4hTrendline15mCardItem {
  symbol: string;
  companyName: string;
  currentPrice: number | null;
  status: "Watching 15m Breakout" | "15m Breakout Triggered";
  impulseMovePct: number | null;
  impulseVolumeRatio: number | null;
  pullbackCandles: number;
  retracementPct: number | null;
  trendlineTriggerPrice: number | null;
  trigger15mClosePrice: number | null;
  trigger15mVolumeRatio: number | null;
  stopLossPrice: number | null;
  targetPrice: number | null;
  marketCapCr: number | null;
  peRatio: number | null;
  earningsGrowthPct: number | null;
  priceStatus: SimplePriceStatusLabel;
}

export interface ConsolidatingStockCardItem {
  symbol: string;
  companyName: string;
  currentPrice: number | null;
  consolidationLow: number | null;
  consolidationHigh: number | null;
  consolidationRangePct: number | null;
  consolidationDurationCandles: number | null;
  consolidationDurationDays: number | null;
  consolidationDurationLabel: string | null;
  breakoutLevel: number | null;
  distanceToBreakoutInr: number | null;
  distanceToBreakoutPct: number | null;
  impulseMovePct: number | null;
  impulseDurationLabel: string | null;
  priceStatus: SimplePriceStatusLabel;
  setupStatus: string;
  nextStep: string;
}

export interface ImpulseMoveStockCardItem {
  symbol: string;
  companyName: string;
  direction: "BULLISH" | "BEARISH";
  currentPrice: number | null;
  startingPrice: number | null;
  impulseMovePct: number | null;
  impulseDurationCandles: number | null;
  impulseDurationLabel: string | null;
  consolidationRangePct: number | null;
  consolidationDurationLabel: string | null;
  breakoutLevel: number | null;
  priceStatus: SimplePriceStatusLabel;
  setupStatus: string;
  nextStep: string;
}

export interface ConsolidationAndImpulseResult {
  consolidatingStocks: ConsolidatingStockCardItem[];
  impulseMoveStocks: ImpulseMoveStockCardItem[];
  totalCount: number;
}

export interface AiStocksSummaryMetrics {
  stocksFound: number;
  breakoutsConfirmed: number;
  waitingForRetest: number;
  paperTradesOpen: number;
}

export interface AiStocksSetupCardItem {
  symbol: string;
  companyName: string;
  currentPrice: number | null;
  breakoutLevel: number | null;
  confirmationPrice: number | null;
  stopLossPrice: number | null;
  targetPrice: number | null;
  riskRewardRatio: number | null;
  direction: "BULLISH" | "BEARISH";
  priceStatus: SimplePriceStatusLabel;
  setupStatus: string;
  paperTradeStatus: string;
  nextStep: string;
  updatedAtIso: string | null;
}

export type HistoryStatusFilter =
  | "ALL"
  | "COMPLETED"
  | "FAILED"
  | "EXPIRED"
  | "CANCELLED";

export type HistoryDateFilter = "ALL" | "TODAY" | "LAST_7_DAYS";

export interface AiStocksHistoryItem {
  id: string;
  symbol: string;
  companyName: string;
  direction: "BULLISH" | "BEARISH";
  category: "COMPLETED" | "FAILED" | "EXPIRED" | "CANCELLED";
  statusLabel: string;
  breakoutLevel: number | null;
  exitOrLastPrice: number | null;
  pnlInr: number | null;
  reason: string;
  timestampIso: string | null;
}

export function formatSimpleSetupStatus(state?: string | null): string {
  switch (state) {
    case "BREAKOUT_CONFIRMED":
    case "CONFIRMED":
      return "Breakout Confirmed";
    case "RETEST_PENDING":
      return "Waiting for Retest";
    case "RETEST_CONFIRMED":
      return "Retest Confirmed";
    case "RETEST_FAILED":
      return "Failed";
    case "RETEST_EXPIRED":
      return "Expired";
    case "BREAKOUT_READY":
    case "BREAKOUT_WATCH":
      return "Near Breakout";
    case "PAPER_TRADE_OPEN":
    case "OPEN":
      return "Paper Trade Open";
    case "TP_HIT":
    case "TARGET_HIT":
      return "Target Hit";
    case "SL_HIT":
    case "STOP_LOSS_HIT":
      return "Stop Loss Hit";
    case "CONSOLIDATION_VALID":
    case "CONSOLIDATION_FORMING":
    case "SETUP_FORMING":
      return "Building Setup";
    case "IMPULSE_DETECTED":
      return "Strong Move";
    case "INVALIDATED":
      return "Cancelled";
    default:
      return "Watching";
  }
}

function getPendingSet(params: {
  scannerSnapshot?: Phase20PatternScannerSnapshot | null;
  userId?: string | null;
}): {
  pendingRecords: BreakoutRetestLifecycleRecord[];
  pendingSymbols: Set<string>;
} {
  const pendingRecords = selectPendingRetestRecords({
    retestCategoryRecords: params.scannerSnapshot?.retestCategoryRecords,
    evaluatedStocks: params.scannerSnapshot?.evaluatedStocks,
    userId: params.userId,
  });
  return {
    pendingRecords,
    pendingSymbols: getPendingRetestSymbolSet(pendingRecords),
  };
}

export function selectBreakoutSetups(params: {
  scannerSnapshot?: Phase20PatternScannerSnapshot | null;
  confirmedRecords?: readonly AIBreakoutStockRecord[];
  userId?: string | null;
}): AiStocksSetupCardItem[] {
  const { pendingSymbols } = getPendingSet(params);
  const bySymbol = new Map<string, AiStocksSetupCardItem>();

  for (const s of params.scannerSnapshot?.evaluatedStocks ?? []) {
    const sym = s.symbol.trim().toUpperCase();
    if (!sym || pendingSymbols.has(sym)) continue;
    const isConfirmed =
      s.breakoutConfirmation?.qualified ||
      s.consolidationLifecycleState === "BREAKOUT_CONFIRMED" ||
      s.retestLifecycle?.state === "RETEST_CONFIRMED";
    if (!isConfirmed) continue;

    const dir =
      s.breakoutConfirmation?.setupType === "BEARISH_BREAKOUT" ||
      s.breakoutConfirmation?.setupType === "BEARISH_RETEST" ||
      s.retestLifecycle?.direction === "BEARISH"
        ? "BEARISH"
        : "BULLISH";
    const statusKey =
      s.retestLifecycle?.state === "RETEST_CONFIRMED"
        ? "RETEST_CONFIRMED"
        : s.consolidationLifecycleState;

    bySymbol.set(sym, {
      symbol: sym,
      companyName: s.companyName || sym,
      currentPrice: s.ltp ?? s.currentPrice ?? null,
      breakoutLevel:
        s.retestLifecycle?.breakoutLevel ??
        s.breakoutPrice ??
        s.breakoutConfirmation?.breakoutTriggerPrice ??
        null,
      confirmationPrice: s.breakoutConfirmation?.confirmationPrice ?? null,
      stopLossPrice: s.stopLossPrice ?? null,
      targetPrice: s.takeProfitPrice ?? null,
      riskRewardRatio: s.riskRewardRatio ?? null,
      direction: dir,
      priceStatus: toSimplePriceStatus(s.priceStatus, s.dataFreshness),
      setupStatus: formatSimpleSetupStatus(statusKey),
      paperTradeStatus:
        s.paperTradeStatusLabel === "NONE" ? "Not Entered" : s.paperTradeStatusLabel,
      nextStep:
        s.retestLifecycle?.retestReason ??
        s.patternAnalysis?.reasonForQualification ??
        "Breakout confirmed above resistance.",
      updatedAtIso: s.quoteTimestampIso ?? s.dataTimestampIso ?? null,
    });
  }

  for (const rec of params.confirmedRecords ?? []) {
    const sym = rec.symbol.trim().toUpperCase();
    if (!sym || pendingSymbols.has(sym) || bySymbol.has(sym)) continue;
    bySymbol.set(sym, {
      symbol: sym,
      companyName: rec.companyName || sym,
      currentPrice: rec.currentPrice ?? null,
      breakoutLevel: rec.breakoutLevel ?? null,
      confirmationPrice: rec.currentPrice ?? null,
      stopLossPrice: rec.manualStopLoss ?? rec.suggestedStopLoss ?? null,
      targetPrice: rec.aiTargetPrice ?? null,
      riskRewardRatio: null,
      direction: "BULLISH",
      priceStatus: toSimplePriceStatus(undefined, rec.freshnessStatus),
      setupStatus: "Breakout Confirmed",
      paperTradeStatus: "Not Entered",
      nextStep: "Breakout confirmed. Monitoring setup.",
      updatedAtIso:
        (rec as { lastUpdatedAt?: string | null }).lastUpdatedAt ?? null,
    });
  }

  return Array.from(bySymbol.values());
}

export function selectOverviewSetups(params: {
  scannerSnapshot?: Phase20PatternScannerSnapshot | null;
  breakoutWatchRecords?: readonly AIBreakoutStockRecord[];
  conviction85Records?: readonly AIBreakoutStockRecord[];
  userId?: string | null;
  limit?: number;
}): AiStocksSetupCardItem[] {
  const { pendingSymbols } = getPendingSet(params);
  const bySymbol = new Map<string, AiStocksSetupCardItem>();
  const maxItems = params.limit ?? 16;

  const addPatternStock = (s: Phase20EvaluatedStockPatternRecord) => {
    const sym = s.symbol.trim().toUpperCase();
    if (!sym || pendingSymbols.has(sym) || bySymbol.has(sym)) return;
    if (
      s.consolidationLifecycleState === "NO_PATTERN" ||
      s.consolidationLifecycleState === "INVALIDATED"
    ) {
      return;
    }
    const dir =
      s.breakoutConfirmation?.setupType === "BEARISH_BREAKOUT" ||
      s.breakoutConfirmation?.setupType === "BEARISH_RETEST"
        ? "BEARISH"
        : "BULLISH";
    bySymbol.set(sym, {
      symbol: sym,
      companyName: s.companyName || sym,
      currentPrice: s.ltp ?? s.currentPrice ?? null,
      breakoutLevel: s.breakoutPrice ?? null,
      confirmationPrice: s.breakoutConfirmation?.confirmationPrice ?? null,
      stopLossPrice: s.stopLossPrice ?? null,
      targetPrice: s.takeProfitPrice ?? null,
      riskRewardRatio: s.riskRewardRatio ?? null,
      direction: dir,
      priceStatus: toSimplePriceStatus(s.priceStatus, s.dataFreshness),
      setupStatus: formatSimpleSetupStatus(
        s.retestLifecycle?.state ?? s.consolidationLifecycleState
      ),
      paperTradeStatus:
        s.paperTradeStatusLabel === "NONE" ? "Not Entered" : s.paperTradeStatusLabel,
      nextStep:
        s.retestLifecycle?.retestReason ??
        s.retestLifecycle?.confirmationReason ??
        s.patternAnalysis?.reasonForQualification ??
        "Monitoring breakout levels.",
      updatedAtIso: s.quoteTimestampIso ?? s.dataTimestampIso ?? null,
    });
  };

  for (const s of params.scannerSnapshot?.evaluatedStocks ?? []) {
    if (bySymbol.size >= maxItems) break;
    addPatternStock(s);
  }

  for (const rec of [
    ...(params.breakoutWatchRecords ?? []),
    ...(params.conviction85Records ?? []),
  ]) {
    if (bySymbol.size >= maxItems) break;
    const sym = rec.symbol.trim().toUpperCase();
    if (!sym || pendingSymbols.has(sym) || bySymbol.has(sym)) continue;
    bySymbol.set(sym, {
      symbol: sym,
      companyName: rec.companyName || sym,
      currentPrice: rec.currentPrice ?? null,
      breakoutLevel: rec.breakoutLevel ?? null,
      confirmationPrice: null,
      stopLossPrice: rec.manualStopLoss ?? rec.suggestedStopLoss ?? null,
      targetPrice: rec.aiTargetPrice ?? null,
      riskRewardRatio: null,
      direction: "BULLISH",
      priceStatus: toSimplePriceStatus(undefined, rec.freshnessStatus),
      setupStatus: formatSimpleSetupStatus(rec.unifiedLifecycleStatus),
      paperTradeStatus: "Not Entered",
      nextStep: "Watching price action near setup level.",
      updatedAtIso:
        (rec as { lastUpdatedAt?: string | null }).lastUpdatedAt ?? null,
    });
  }

  return Array.from(bySymbol.values());
}

export function buildAiStocksSummaryMetrics(params: {
  stocksFoundCount: number;
  scannerSnapshot?: Phase20PatternScannerSnapshot | null;
  confirmedRecords?: readonly AIBreakoutStockRecord[];
  openPaperPositionsCount: number;
  userId?: string | null;
}): AiStocksSummaryMetrics {
  const { pendingRecords } = getPendingSet({
    scannerSnapshot: params.scannerSnapshot,
    userId: params.userId,
  });
  const breakoutSetups = selectBreakoutSetups({
    scannerSnapshot: params.scannerSnapshot,
    confirmedRecords: params.confirmedRecords,
    userId: params.userId,
  });

  return {
    stocksFound: params.stocksFoundCount,
    breakoutsConfirmed: breakoutSetups.length,
    waitingForRetest: pendingRecords.length,
    paperTradesOpen: params.openPaperPositionsCount,
  };
}

export function selectHistorySetups(params: {
  scannerSnapshot?: Phase20PatternScannerSnapshot | null;
  closedPaperPositions?: ReadonlyArray<{
    tradeId: string;
    symbol: string;
    companyName?: string;
    side?: string;
    entryPrice?: number;
    exitPrice?: number;
    realizedPnlInr?: number;
    exitReason?: string;
    closedAtIso?: string;
  }>;
  statusFilter?: HistoryStatusFilter;
  dateFilter?: HistoryDateFilter;
  nowMs?: number;
}): AiStocksHistoryItem[] {
  const items: AiStocksHistoryItem[] = [];
  const seenIds = new Set<string>();

  for (const h of params.scannerSnapshot?.retestHistoryRecords ?? []) {
    const id = `LC-${h.cycleId}`;
    if (seenIds.has(id)) continue;
    seenIds.add(id);
    const category: AiStocksHistoryItem["category"] =
      h.state === "RETEST_EXPIRED"
        ? "EXPIRED"
        : h.state === "RETEST_FAILED"
        ? "FAILED"
        : "COMPLETED";
    items.push({
      id,
      symbol: h.symbol,
      companyName: h.symbol,
      direction: h.direction,
      category,
      statusLabel: formatSimpleSetupStatus(h.state),
      breakoutLevel: h.breakoutLevel,
      exitOrLastPrice: h.currentLtp ?? null,
      pnlInr: null,
      reason:
        h.expiryReason ??
        h.failureReason ??
        h.retestReason ??
        h.confirmationReason ??
        "Setup closed.",
      timestampIso: h.expiredAtIso ?? h.failedAtIso ?? h.updatedAtIso ?? null,
    });
  }

  for (const c of params.closedPaperPositions ?? []) {
    const id = `PT-${c.tradeId}`;
    if (seenIds.has(id)) continue;
    seenIds.add(id);
    items.push({
      id,
      symbol: c.symbol,
      companyName: c.companyName ?? c.symbol,
      direction: c.side === "SHORT" ? "BEARISH" : "BULLISH",
      category: "COMPLETED",
      statusLabel: formatSimpleSetupStatus(c.exitReason ?? "CLOSED"),
      breakoutLevel: c.entryPrice ?? null,
      exitOrLastPrice: c.exitPrice ?? null,
      pnlInr: c.realizedPnlInr ?? null,
      reason: c.exitReason ?? "Paper trade closed.",
      timestampIso: c.closedAtIso ?? null,
    });
  }

  for (const s of params.scannerSnapshot?.evaluatedStocks ?? []) {
    if (
      s.consolidationLifecycleState !== "INVALIDATED" &&
      s.consolidationLifecycleState !== "SL_HIT" &&
      s.consolidationLifecycleState !== "TP_HIT"
    ) {
      continue;
    }
    const id = `EV-${s.symbol}-${s.consolidationLifecycleState}`;
    if (seenIds.has(id)) continue;
    seenIds.add(id);
    const category: AiStocksHistoryItem["category"] =
      s.consolidationLifecycleState === "INVALIDATED"
        ? "CANCELLED"
        : s.consolidationLifecycleState === "SL_HIT"
        ? "FAILED"
        : "COMPLETED";
    items.push({
      id,
      symbol: s.symbol,
      companyName: s.companyName || s.symbol,
      direction: "BULLISH",
      category,
      statusLabel: formatSimpleSetupStatus(s.consolidationLifecycleState),
      breakoutLevel: s.breakoutPrice ?? null,
      exitOrLastPrice: s.ltp ?? s.currentPrice ?? null,
      pnlInr: s.realizedPnlInr ?? null,
      reason: s.patternAnalysis?.invalidatingCondition ?? "Setup ended.",
      timestampIso: s.dataTimestampIso ?? null,
    });
  }

  const nowMs = params.nowMs ?? Date.now();
  const todayStr = new Date(nowMs).toISOString().slice(0, 10);
  const sevenDaysMs = 7 * 24 * 3600_000;

  return items.filter((item) => {
    if (
      params.statusFilter &&
      params.statusFilter !== "ALL" &&
      item.category !== params.statusFilter
    ) {
      return false;
    }
    if (params.dateFilter && params.dateFilter !== "ALL" && item.timestampIso) {
      const tsMs = Date.parse(item.timestampIso);
      if (params.dateFilter === "TODAY") {
        if (!item.timestampIso.startsWith(todayStr)) return false;
      } else if (params.dateFilter === "LAST_7_DAYS") {
        if (Number.isFinite(tsMs) && nowMs - tsMs > sevenDaysMs) return false;
      }
    }
    return true;
  });
}

function formatDurationLabel(params: {
  startIso?: string | null;
  endIso?: string | null;
  candlesCount?: number | null;
}): string | null {
  const { startIso, endIso, candlesCount } = params;
  if (startIso && endIso) {
    const startMs = Date.parse(startIso);
    const endMs = Date.parse(endIso);
    if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs >= startMs) {
      const hours = (endMs - startMs) / 3_600_000;
      const tradingDays = Math.max(0.5, Math.round((hours / 6.25) * 10) / 10);
      if (candlesCount && candlesCount > 0) {
        return `${tradingDays}d (${candlesCount} bars)`;
      }
      return `${tradingDays}d`;
    }
  }
  if (candlesCount && candlesCount > 0) {
    return `${candlesCount} bars`;
  }
  return null;
}

function countTradingDaysInclusiveIst(
  startIso: string,
  endIso: string
): number | null {
  const startMs = Date.parse(startIso);
  const endMs = Date.parse(endIso);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) {
    return null;
  }
  const istOffsetMs = 330 * 60_000;
  const startDay = Math.floor((startMs + istOffsetMs) / 86_400_000);
  const endDay = Math.floor((endMs + istOffsetMs) / 86_400_000);
  let count = 0;
  for (let d = startDay; d <= endDay; d++) {
    const dow = new Date(d * 86_400_000).getUTCDay();
    if (dow !== 0 && dow !== 6) {
      count += 1;
    }
  }
  return count;
}

/**
 * Strict qualification for Consolidation tab:
 * - Explicitly detected by scanner (`consolidation.detected === true`)
 * - Valid state (not FAILED/INVALID) and active consolidation/ready lifecycle
 * - Excludes RETEST_PENDING, INVALIDATED, SL_HIT, TP_HIT, PAPER_TRADE_OPEN
 * - Requires valid start/end timestamps spanning 2–4 trading days & >= 3 bars
 * - Requires valid consolidationHigh > consolidationLow > 0 and rangePct > 0
 * - Never falls back to broad universe/discovery or breakoutWatchRecords
 */
export function selectQualifiedConsolidations(params: {
  scannerSnapshot?: Phase20PatternScannerSnapshot | null;
  userId?: string | null;
}): ConsolidatingStockCardItem[] {
  const { pendingSymbols } = getPendingSet(params);
  const openPaperSymbols = new Set<string>(
    (params.scannerSnapshot?.automatedPaperPositions?.openPositions ?? []).map(
      (p) => p.symbol.trim().toUpperCase()
    )
  );
  const seenKeys = new Set<string>();
  const results: ConsolidatingStockCardItem[] = [];

  for (const s of params.scannerSnapshot?.evaluatedStocks ?? []) {
    const sym = s.symbol.trim().toUpperCase();
    if (
      !sym ||
      pendingSymbols.has(sym) ||
      openPaperSymbols.has(sym) ||
      s.activePaperTradeId ||
      s.paperTradeStatusLabel === "OPEN"
    ) {
      continue;
    }
    if (s.dataFreshness === "DATA_INVALID" || s.priceStatus === "UNAVAILABLE") {
      continue;
    }
    if (
      params.userId &&
      s.retestLifecycle?.userId &&
      s.retestLifecycle.userId !== params.userId
    ) {
      continue;
    }

    const dedupKey = `${params.userId ?? "ANON"}::${sym}::${
      s.retestLifecycle?.cycleId ?? "SETUP"
    }`;
    if (seenKeys.has(dedupKey) || seenKeys.has(`${params.userId ?? "ANON"}::${sym}`)) {
      continue;
    }

    const lc = s.consolidationLifecycleState;
    if (
      lc !== "CONSOLIDATION_FORMING" &&
      lc !== "CONSOLIDATION_VALID" &&
      lc !== "BREAKOUT_READY"
    ) {
      continue;
    }

    const cons = s.consolidation;
    if (
      !cons ||
      !cons.detected ||
      cons.state === "FAILED" ||
      cons.state === "INVALID"
    ) {
      continue;
    }

    if (
      !cons.consolidationStartTimestampIso ||
      !cons.consolidationEndTimestampIso ||
      !Number.isFinite(cons.candleCount) ||
      cons.candleCount < 3 ||
      cons.candleCount > 10
    ) {
      continue;
    }

    const tradingDays = countTradingDaysInclusiveIst(
      cons.consolidationStartTimestampIso,
      cons.consolidationEndTimestampIso
    );
    if (tradingDays === null || tradingDays < 2 || tradingDays > 4) {
      continue;
    }

    if (
      cons.consolidationHigh === null ||
      cons.consolidationLow === null ||
      !Number.isFinite(cons.consolidationHigh) ||
      !Number.isFinite(cons.consolidationLow) ||
      cons.consolidationHigh <= 0 ||
      cons.consolidationLow <= 0 ||
      cons.consolidationHigh <= cons.consolidationLow ||
      cons.rangePct === null ||
      !Number.isFinite(cons.rangePct) ||
      cons.rangePct <= 0
    ) {
      continue;
    }

    seenKeys.add(dedupKey);
    seenKeys.add(`${params.userId ?? "ANON"}::${sym}`);

    const currentPrice = s.ltp ?? s.currentPrice ?? null;
    const breakoutLevel = cons.consolidationHigh;
    if (
      currentPrice !== null &&
      Number.isFinite(currentPrice) &&
      currentPrice > breakoutLevel
    ) {
      // Already above consolidation resistance (e.g. EIHOTEL); exclude from Consolidation / Near Breakout
      continue;
    }
    let distanceToBreakoutInr: number | null = null;
    let distanceToBreakoutPct: number | null = null;
    if (
      currentPrice !== null &&
      Number.isFinite(currentPrice) &&
      currentPrice > 0
    ) {
      distanceToBreakoutInr =
        Math.max(0, Math.round((breakoutLevel - currentPrice) * 100) / 100);
      distanceToBreakoutPct =
        Math.max(
          0,
          Math.round(((breakoutLevel - currentPrice) / currentPrice) * 10_000) /
            100
        );
    }

    const hasImpulse = Boolean(s.bullishImpulse?.detected);
    results.push({
      symbol: sym,
      companyName: s.companyName || sym,
      currentPrice,
      consolidationLow: cons.consolidationLow,
      consolidationHigh: cons.consolidationHigh,
      consolidationRangePct: cons.rangePct,
      consolidationDurationCandles: cons.candleCount,
      consolidationDurationDays: tradingDays,
      consolidationDurationLabel: `${tradingDays} trading days (${cons.candleCount} bars)`,
      breakoutLevel,
      distanceToBreakoutInr,
      distanceToBreakoutPct,
      impulseMovePct: hasImpulse ? s.bullishImpulse.impulseMovePct : null,
      impulseDurationLabel: hasImpulse
        ? formatDurationLabel({
            startIso: s.bullishImpulse.impulseStartTimestampIso,
            endIso: s.bullishImpulse.impulseEndTimestampIso,
            candlesCount: s.bullishImpulse.consecutiveBullishCandles,
          })
        : null,
      priceStatus: toSimplePriceStatus(s.priceStatus, s.dataFreshness),
      setupStatus: formatSimpleSetupStatus(lc),
      nextStep:
        lc === "BREAKOUT_READY"
          ? "Near breakout level. Waiting for a completed 15-minute close above resistance."
          : "Consolidating in a tight 2–4 day range. Monitoring for breakout readiness.",
    });
  }

  return results;
}

/**
 * Strict qualification for Impulse Move tab:
 * - Requires actual scanner impulse detection (`bullishImpulse.detected === true`)
 * - Never qualifies on dailyChangePct alone
 * - Excludes RETEST_PENDING, INVALIDATED, SL_HIT, TP_HIT
 * - Deduplicates by user + symbol
 */
export function selectQualifiedImpulseMoves(params: {
  scannerSnapshot?: Phase20PatternScannerSnapshot | null;
  userId?: string | null;
}): ImpulseMoveStockCardItem[] {
  const { pendingSymbols } = getPendingSet(params);
  const openPaperSymbols = new Set<string>(
    (params.scannerSnapshot?.automatedPaperPositions?.openPositions ?? []).map(
      (p) => p.symbol.trim().toUpperCase()
    )
  );
  const seenSymbols = new Set<string>();
  const results: ImpulseMoveStockCardItem[] = [];

  for (const s of params.scannerSnapshot?.evaluatedStocks ?? []) {
    const sym = s.symbol.trim().toUpperCase();
    if (
      !sym ||
      pendingSymbols.has(sym) ||
      openPaperSymbols.has(sym) ||
      s.activePaperTradeId ||
      s.paperTradeStatusLabel === "OPEN" ||
      seenSymbols.has(sym)
    ) {
      continue;
    }
    if (
      params.userId &&
      s.retestLifecycle?.userId &&
      s.retestLifecycle.userId !== params.userId
    ) {
      continue;
    }

    const lc = s.consolidationLifecycleState;
    if (
      lc === "INVALIDATED" ||
      lc === "SL_HIT" ||
      lc === "TP_HIT" ||
      lc === "CONSOLIDATION_FORMING" ||
      lc === "CONSOLIDATION_VALID" ||
      lc === "BREAKOUT_READY" ||
      lc === "BREAKOUT_CONFIRMED" ||
      s.consolidation?.detected
    ) {
      continue;
    }

    if (s.dataFreshness !== "FRESH") {
      continue;
    }

    const imp = s.bullishImpulse;
    if (
      !imp ||
      !imp.detected ||
      !Number.isFinite(imp.impulseMovePct) ||
      imp.impulseMovePct < 2.5 ||
      imp.consecutiveBullishCandles < 2 ||
      imp.consecutiveBullishCandles > 3 ||
      (imp.avgBodyToRangeRatio > 0 && imp.avgBodyToRangeRatio < 0.65) ||
      (imp.volumeExpansionRatio > 0 && imp.volumeExpansionRatio < 1.8)
    ) {
      continue;
    }

    seenSymbols.add(sym);
    const currentPrice = s.ltp ?? s.currentPrice ?? null;
    const breakoutLevel =
      s.consolidation?.consolidationHigh ?? s.breakoutPrice ?? null;
    const liveImpulseMovePct =
      s.ltp !== null &&
      s.ltp !== undefined &&
      Number.isFinite(s.ltp) &&
      s.ltp > 0 &&
      s.ltp !== s.currentPrice &&
      imp.impulseOriginLow !== null &&
      Number.isFinite(imp.impulseOriginLow) &&
      imp.impulseOriginLow > 0
        ? Math.round(
            ((s.ltp - imp.impulseOriginLow) / imp.impulseOriginLow) * 10_000
          ) / 100
        : imp.impulseMovePct;

    results.push({
      symbol: sym,
      companyName: s.companyName || sym,
      direction: "BULLISH",
      currentPrice,
      startingPrice: imp.impulseOriginLow ?? null,
      impulseMovePct: liveImpulseMovePct,
      impulseDurationCandles: imp.consecutiveBullishCandles,
      impulseDurationLabel: formatDurationLabel({
        startIso: imp.impulseStartTimestampIso,
        endIso: imp.impulseEndTimestampIso,
        candlesCount: imp.consecutiveBullishCandles,
      }),
      consolidationRangePct: s.consolidation?.detected
        ? s.consolidation.rangePct ?? null
        : null,
      consolidationDurationLabel: s.consolidation?.detected
        ? formatDurationLabel({
            startIso: s.consolidation.consolidationStartTimestampIso,
            endIso: s.consolidation.consolidationEndTimestampIso,
            candlesCount: s.consolidation.candleCount,
          })
        : null,
      breakoutLevel,
      priceStatus: toSimplePriceStatus(s.priceStatus, s.dataFreshness),
      setupStatus: formatSimpleSetupStatus(lc),
      nextStep:
        "Strong impulse move detected. Monitoring for consolidation or breakout.",
    });
  }

  return results;
}

function getExcludedOpenPaperSymbols(
  scannerSnapshot?: Phase20PatternScannerSnapshot | null
): Set<string> {
  return new Set<string>(
    (scannerSnapshot?.automatedPaperPositions?.openPositions ?? []).map((p) =>
      p.symbol.trim().toUpperCase()
    )
  );
}

export function selectFundamentalRangeBoxSetups(params: {
  scannerSnapshot?: Phase20PatternScannerSnapshot | null;
  userId?: string | null;
}): FundamentalRangeBoxCardItem[] {
  const openPaperSymbols = getExcludedOpenPaperSymbols(params.scannerSnapshot);
  const seen = new Set<string>();
  const results: FundamentalRangeBoxCardItem[] = [];

  for (const s of params.scannerSnapshot?.evaluatedStocks ?? []) {
    const sym = s.symbol.trim().toUpperCase();
    if (
      !sym ||
      seen.has(sym) ||
      openPaperSymbols.has(sym) ||
      s.activePaperTradeId ||
      s.paperTradeStatusLabel === "OPEN" ||
      s.consolidationLifecycleState === "PAPER_TRADE_OPEN"
    ) {
      continue;
    }
    if (s.dataFreshness === "DATA_INVALID" || s.priceStatus === "UNAVAILABLE") {
      continue;
    }
    const box = s.fundamentalRangeBox;
    if (!box || !box.detected || !box.qualified) continue;
    const price = s.ltp ?? s.currentPrice ?? null;
    if (price === null || !Number.isFinite(price) || price <= 0) continue;
    if (
      (box.resistancePrice !== null && price > box.resistancePrice * 1.015) ||
      (box.supportPrice !== null && price < box.supportPrice * 0.985)
    ) {
      continue;
    }

    seen.add(sym);
    const f = box.fundamentals ?? s.fundamentals ?? null;
    results.push({
      symbol: sym,
      companyName: s.companyName || sym,
      currentPrice: price,
      marketCapCr:
        f?.marketCapCr ??
        (f?.marketCapInr ? Math.round((f.marketCapInr / 1e7) * 100) / 100 : null),
      peRatio: f?.peRatio ?? f?.trailingPE ?? f?.forwardPE ?? null,
      earningsGrowthPct: f?.earningsGrowthPct ?? f?.revenueGrowthPct ?? null,
      returnOnEquityPct: f?.returnOnEquityPct ?? null,
      supportPrice: box.supportPrice,
      resistancePrice: box.resistancePrice,
      boxHeightPct: box.boxHeightPct,
      tradingDaysInBox: box.tradingDaysInBox,
      supportTouches: box.supportTouches,
      resistanceTouches: box.resistanceTouches,
      distanceToResistancePct: box.distanceToResistancePct,
      isBreakingOutWithVolume: box.isBreakingOutWithVolume,
      volumeRatio: box.volumeRatio,
      rangeZoneStatus: box.rangeZoneStatus ?? null,
      priceStatus: toSimplePriceStatus(s.priceStatus, s.dataFreshness),
    });
  }

  return results.sort(
    (a, b) =>
      (a.distanceToResistancePct ?? 999) - (b.distanceToResistancePct ?? 999)
  );
}

export function selectLongTrendlineBreakouts(params: {
  scannerSnapshot?: Phase20PatternScannerSnapshot | null;
  userId?: string | null;
}): LongTrendlineBreakoutCardItem[] {
  const openPaperSymbols = getExcludedOpenPaperSymbols(params.scannerSnapshot);
  const seen = new Set<string>();
  const results: LongTrendlineBreakoutCardItem[] = [];

  for (const s of params.scannerSnapshot?.evaluatedStocks ?? []) {
    const sym = s.symbol.trim().toUpperCase();
    if (
      !sym ||
      seen.has(sym) ||
      openPaperSymbols.has(sym) ||
      s.activePaperTradeId ||
      s.paperTradeStatusLabel === "OPEN" ||
      s.consolidationLifecycleState === "PAPER_TRADE_OPEN"
    ) {
      continue;
    }
    if (s.dataFreshness === "DATA_INVALID" || s.priceStatus === "UNAVAILABLE") {
      continue;
    }
    const tl = s.longTrendlineBreakout;
    if (!tl || !tl.detected || !tl.qualified || tl.status === "NONE") continue;
    const price = s.ltp ?? s.currentPrice ?? null;
    if (price === null || !Number.isFinite(price) || price <= 0) continue;

    const lvl = tl.trendlineBreakoutLevel;
    if (lvl !== null && lvl > 0 && price > lvl * 1.025) {
      continue; // exclude extended > +2.5% post-breakout stocks
    }
    const distInr =
      lvl !== null && lvl > 0
        ? Math.round((lvl - price) * 100) / 100
        : tl.distanceToTrendlineInr ?? null;
    const distPct =
      lvl !== null && lvl > 0
        ? Math.round(((lvl - price) / lvl) * 10_000) / 100
        : tl.distanceToTrendlinePct ?? null;
    const isFreshBreakout =
      tl.status === "Trendline Breakout Triggered" ||
      (lvl !== null && lvl > 0 && price > lvl);

    const tlFund = tl.fundamentals ?? s.fundamentals ?? null;
    const tlMcapCr =
      tlFund?.marketCapCr ??
      (tlFund?.marketCapInr !== null &&
      tlFund?.marketCapInr !== undefined &&
      Number.isFinite(tlFund.marketCapInr)
        ? Math.round((tlFund.marketCapInr / 1e7) * 100) / 100
        : null);
    const tlPe = tlFund?.peRatio ?? tlFund?.trailingPE ?? tlFund?.forwardPE ?? null;
    const tlGrowth = tlFund?.earningsGrowthPct ?? null;
    if (
      tlMcapCr === null ||
      !Number.isFinite(tlMcapCr) ||
      tlMcapCr < 10000 ||
      tlPe === null ||
      !Number.isFinite(tlPe) ||
      tlPe <= 0 ||
      tlPe >= 30 ||
      tlGrowth === null ||
      !Number.isFinite(tlGrowth) ||
      tlGrowth < 8
    ) {
      continue;
    }
    seen.add(sym);
    results.push({
      symbol: sym,
      companyName: s.companyName || sym,
      currentPrice: price,
      status: isFreshBreakout
        ? "Fresh Trendline Breakout"
        : "Inside Trendline • Near Breakout",
      distanceToTrendlineInr: distInr,
      distanceToTrendlinePct: distPct,
      trendlineSpanDays: tl.trendlineSpanDays,
      touchpoints: tl.touchpoints,
      trendlineBreakoutLevel: tl.trendlineBreakoutLevel,
      volumeRatio: tl.volumeRatio,
      baseLowPrice: tl.baseLowPrice,
      stopLossPrice: tl.stopLossPrice,
      targetPrice: tl.targetPrice,
      marketCapCr: tlMcapCr,
      peRatio: tlPe,
      earningsGrowthPct: tlGrowth,
      priceStatus: toSimplePriceStatus(s.priceStatus, s.dataFreshness),
    });
  }

  return results.sort((a, b) => {
    if (a.status !== b.status) {
      return a.status === "Fresh Trendline Breakout" ? -1 : 1;
    }
    return (
      Math.abs(a.distanceToTrendlinePct ?? 999) -
      Math.abs(b.distanceToTrendlinePct ?? 999)
    );
  });
}

export function selectImpulse4hTrendlineSetups(params: {
  scannerSnapshot?: Phase20PatternScannerSnapshot | null;
  userId?: string | null;
}): Impulse4hTrendline15mCardItem[] {
  const openPaperSymbols = getExcludedOpenPaperSymbols(params.scannerSnapshot);
  const seen = new Set<string>();
  const results: Impulse4hTrendline15mCardItem[] = [];

  for (const s of params.scannerSnapshot?.evaluatedStocks ?? []) {
    const sym = s.symbol.trim().toUpperCase();
    if (
      !sym ||
      seen.has(sym) ||
      openPaperSymbols.has(sym) ||
      s.activePaperTradeId ||
      s.paperTradeStatusLabel === "OPEN" ||
      s.consolidationLifecycleState === "PAPER_TRADE_OPEN"
    ) {
      continue;
    }
    if (s.dataFreshness === "DATA_INVALID" || s.priceStatus === "UNAVAILABLE") {
      continue;
    }
    const setup = s.impulse4hTrendline15m;
    if (
      !setup ||
      !setup.detected ||
      !setup.qualified ||
      setup.status === "NONE"
    ) {
      continue;
    }
    const price = s.ltp ?? s.currentPrice ?? null;
    if (price === null || !Number.isFinite(price) || price <= 0) continue;

    seen.add(sym);
    const liveTriggered =
      setup.trendlineTriggerPrice !== null &&
      setup.trendlineTriggerPrice > 0 &&
      price > setup.trendlineTriggerPrice;
    const effectiveStatus =
      setup.status === "15m Breakout Triggered" || liveTriggered
        ? "15m Breakout Triggered"
        : "Watching 15m Breakout";
    const setupFund = setup.fundamentals ?? s.fundamentals ?? null;
    results.push({
      symbol: sym,
      companyName: s.companyName || sym,
      currentPrice: price,
      status: effectiveStatus,
      impulseMovePct: setup.impulseMovePct,
      impulseVolumeRatio: setup.impulseVolumeRatio,
      pullbackCandles: setup.pullbackCandles,
      retracementPct: setup.retracementPct,
      trendlineTriggerPrice: setup.trendlineTriggerPrice,
      trigger15mClosePrice:
        setup.trigger15mClosePrice ?? (liveTriggered ? price : null),
      trigger15mVolumeRatio: setup.trigger15mVolumeRatio,
      stopLossPrice: setup.stopLossPrice,
      targetPrice: setup.targetPrice,
      marketCapCr: setupFund?.marketCapCr ?? null,
      peRatio: setupFund?.peRatio ?? setupFund?.trailingPE ?? setupFund?.forwardPE ?? null,
      earningsGrowthPct: setupFund?.earningsGrowthPct ?? null,
      priceStatus: toSimplePriceStatus(s.priceStatus, s.dataFreshness),
    });
  }

  return results.sort((a, b) => {
    if (a.status !== b.status) {
      return a.status === "15m Breakout Triggered" ? -1 : 1;
    }
    return (b.impulseMovePct ?? 0) - (a.impulseMovePct ?? 0);
  });
}
