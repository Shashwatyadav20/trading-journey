import type {
  BreakoutRetestLifecycleRecord,
  Phase20BreakoutWatchlistRow,
  Phase20EvaluatedStockPatternRecord,
} from "./aiStockPatternPhase20Types";

export type SimplePriceStatusLabel = "Live" | "Delayed" | "Stale" | "Unavailable";

export interface WaitingForRetestCardView {
  cycleId: string;
  userId: string | null;
  symbol: string;
  companyName: string;
  direction: "BULLISH" | "BEARISH";
  currentPrice: number | null;
  priceStatus: SimplePriceStatusLabel;
  quoteTimestampIso: string | null;
  breakoutLevel: number;
  retestToleranceInr: number;
  retestZoneLow: number;
  retestZoneHigh: number;
  distanceToZoneInr: number | null;
  distanceToZonePct: number | null;
  isInsideRetestZone: boolean;
  lastCompleted15mCandleIso: string | null;
  entryCondition: string;
  stopLossPrice: number | null;
  targetPrice: number | null;
  riskRewardRatio: number | null;
  paperTradeStatus: "Not Entered" | "Entry Triggered";
  nextStep: string;
  sessionsRemaining: number;
  maxSessions: number;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function toSimplePriceStatus(
  priceStatus?: string | null,
  dataFreshness?: string | null
): SimplePriceStatusLabel {
  if (priceStatus === "LIVE") return "Live";
  if (priceStatus === "STALE" || dataFreshness === "STALE") return "Stale";
  if (priceStatus === "UNAVAILABLE" || dataFreshness === "DATA_INVALID") {
    return "Unavailable";
  }
  return "Delayed";
}

/**
 * Extracts all active RETEST_PENDING records from persisted lifecycle data,
 * scoped strictly by authenticated userId (when provided) and keyed by cycleId
 * so separate cycles are preserved without cross-user leakage or duplication.
 */
const EXCLUDED_RETEST_TERMINAL_STATES = new Set<string>([
  "RETEST_EXPIRED",
  "EXPIRED",
  "OVEREXTENDED",
  "ENTERED",
  "CONSUMED",
  "COMPLETED",
  "INVALIDATED",
  "RETEST_FAILED",
]);

function isEligiblePendingRetestRecord(
  r: BreakoutRetestLifecycleRecord
): boolean {
  if (EXCLUDED_RETEST_TERMINAL_STATES.has(String(r.state))) return false;
  if (r.state !== "RETEST_PENDING") return false;
  if (r.expiredAtIso !== null && r.expiredAtIso !== undefined) return false;
  if (r.failedAtIso !== null && r.failedAtIso !== undefined) return false;
  if (
    typeof r.maxPostBreakoutMovePct === "number" &&
    Number.isFinite(r.maxPostBreakoutMovePct) &&
    r.maxPostBreakoutMovePct >= 3.0
  ) {
    return false;
  }
  if (
    typeof r.currentLtp === "number" &&
    Number.isFinite(r.currentLtp) &&
    r.currentLtp > 0 &&
    typeof r.breakoutLevel === "number" &&
    Number.isFinite(r.breakoutLevel) &&
    r.breakoutLevel > 0
  ) {
    if (r.direction === "BULLISH" && r.currentLtp <= r.breakoutLevel * 0.98) {
      return false;
    }
    if (r.direction === "BEARISH" && r.currentLtp >= r.breakoutLevel * 1.02) {
      return false;
    }
  }
  return true;
}

export function selectPendingRetestRecords(params: {
  retestCategoryRecords?: BreakoutRetestLifecycleRecord[] | null;
  evaluatedStocks?: Phase20EvaluatedStockPatternRecord[] | null;
  userId?: string | null;
}): BreakoutRetestLifecycleRecord[] {
  const byCycleId = new Map<string, BreakoutRetestLifecycleRecord>();
  const terminalCycleIds = new Set<string>();
  const matchesUser = (r: BreakoutRetestLifecycleRecord) => {
    if (!params.userId) return true;
    return r.userId === params.userId;
  };

  for (const r of params.retestCategoryRecords ?? []) {
    if (!matchesUser(r)) continue;
    if (!isEligiblePendingRetestRecord(r)) {
      terminalCycleIds.add(r.cycleId);
      continue;
    }
    byCycleId.set(r.cycleId, r);
  }

  for (const s of params.evaluatedStocks ?? []) {
    const r = s.retestLifecycle;
    if (!r || !matchesUser(r)) continue;
    if (terminalCycleIds.has(r.cycleId)) continue;
    if (isEligiblePendingRetestRecord(r)) {
      if (!byCycleId.has(r.cycleId)) {
        byCycleId.set(r.cycleId, r);
      }
    }
  }

  return Array.from(byCycleId.values());
}

/**
 * Builds a Set of normalized uppercase symbols currently in RETEST_PENDING
 * so they can be excluded from other active lists and shown exclusively in
 * the Waiting for Retest tab.
 */
export function getPendingRetestSymbolSet(
  pendingRecords: readonly BreakoutRetestLifecycleRecord[]
): Set<string> {
  const set = new Set<string>();
  for (const r of pendingRecords) {
    if (r.state === "RETEST_PENDING") {
      set.add(r.symbol.trim().toUpperCase());
    }
  }
  return set;
}

export function excludePendingRetestFromStocks(
  stocks: readonly Phase20EvaluatedStockPatternRecord[],
  pendingSymbols: ReadonlySet<string>
): Phase20EvaluatedStockPatternRecord[] {
  return stocks.filter(
    (s) => !pendingSymbols.has(s.symbol.trim().toUpperCase())
  );
}

export function excludePendingRetestFromWatchlist(
  rows: readonly Phase20BreakoutWatchlistRow[],
  pendingSymbols: ReadonlySet<string>
): Phase20BreakoutWatchlistRow[] {
  return rows.filter(
    (r) => !pendingSymbols.has(r.symbol.trim().toUpperCase())
  );
}

export function buildWaitingForRetestCards(params: {
  pendingRecords: readonly BreakoutRetestLifecycleRecord[];
  evaluatedStocks?: readonly Phase20EvaluatedStockPatternRecord[];
}): WaitingForRetestCardView[] {
  const stockBySymbol = new Map<string, Phase20EvaluatedStockPatternRecord>();
  for (const s of params.evaluatedStocks ?? []) {
    stockBySymbol.set(s.symbol.trim().toUpperCase(), s);
  }

  const cards: WaitingForRetestCardView[] = params.pendingRecords.map((rec) => {
    const stock = stockBySymbol.get(rec.symbol.trim().toUpperCase()) ?? null;
    const currentPrice =
      stock?.ltp ?? stock?.currentPrice ?? rec.currentLtp ?? null;
    const priceStatus = toSimplePriceStatus(
      stock?.priceStatus ?? rec.priceStatus,
      stock?.dataFreshness
    );
    const breakoutLevel = round2(rec.breakoutLevel);
    const tol = Math.max(0.05, round2(rec.retestToleranceInr));
    const retestZoneLow = round2(
      rec.direction === "BULLISH" ? breakoutLevel - tol * 1.5 : breakoutLevel - tol
    );
    const retestZoneHigh = round2(
      rec.direction === "BULLISH" ? breakoutLevel + tol : breakoutLevel + tol * 1.5
    );

    const isInsideRetestZone =
      currentPrice !== null &&
      Number.isFinite(currentPrice) &&
      currentPrice >= retestZoneLow &&
      currentPrice <= retestZoneHigh;

    let distanceToZoneInr: number | null = null;
    let distanceToZonePct: number | null = null;
    if (currentPrice !== null && Number.isFinite(currentPrice) && currentPrice > 0) {
      if (isInsideRetestZone) {
        distanceToZoneInr = 0;
        distanceToZonePct = 0;
      } else {
        const nearestEdge =
          currentPrice > retestZoneHigh ? retestZoneHigh : retestZoneLow;
        distanceToZoneInr = round2(Math.abs(currentPrice - nearestEdge));
        distanceToZonePct = round2(
          (Math.abs(currentPrice - nearestEdge) / currentPrice) * 100
        );
      }
    }

    const paperTradeTriggered = Boolean(
      stock?.activePaperTradeId ||
        stock?.paperTradeStatusLabel === "OPEN"
    );

    let nextStep = "Waiting for price to return to the retest zone.";
    if (rec.retestTouchedAtIso || isInsideRetestZone) {
      nextStep =
        "Price has entered the retest zone. Waiting for 15-minute candle confirmation.";
    } else if (
      rec.direction === "BULLISH" &&
      currentPrice !== null &&
      currentPrice > retestZoneHigh
    ) {
      nextStep =
        "Price is above breakout level. Waiting for price to return to the retest zone.";
    } else if (
      rec.direction === "BEARISH" &&
      currentPrice !== null &&
      currentPrice < retestZoneLow
    ) {
      nextStep =
        "Price is below breakdown level. Waiting for price to return to the retest zone.";
    }

    const entryCondition =
      rec.direction === "BULLISH"
        ? `15m candle close above ₹${breakoutLevel.toFixed(2)} after touching ₹${retestZoneLow.toFixed(2)}–₹${retestZoneHigh.toFixed(2)}`
        : `15m candle close below ₹${breakoutLevel.toFixed(2)} after touching ₹${retestZoneLow.toFixed(2)}–₹${retestZoneHigh.toFixed(2)}`;

    return {
      cycleId: rec.cycleId,
      userId: rec.userId ?? null,
      symbol: rec.symbol,
      companyName: stock?.companyName ?? rec.symbol,
      direction: rec.direction,
      currentPrice,
      priceStatus,
      quoteTimestampIso:
        stock?.quoteTimestampIso ?? rec.quoteTimestampIso ?? null,
      breakoutLevel,
      retestToleranceInr: tol,
      retestZoneLow,
      retestZoneHigh,
      distanceToZoneInr,
      distanceToZonePct,
      isInsideRetestZone,
      lastCompleted15mCandleIso:
        stock?.dataTimestampIso ?? rec.breakoutConfirmedAtIso ?? null,
      entryCondition,
      stopLossPrice: stock?.stopLossPrice ?? null,
      targetPrice: stock?.takeProfitPrice ?? null,
      riskRewardRatio: stock?.riskRewardRatio ?? null,
      paperTradeStatus: paperTradeTriggered ? "Entry Triggered" : "Not Entered",
      nextStep,
      sessionsRemaining: rec.sessionsRemaining,
      maxSessions: rec.maxSessions,
    };
  });
  return cards.filter(
    (card) =>
      card.currentPrice !== null &&
      Number.isFinite(card.currentPrice) &&
      card.currentPrice > 0 &&
      card.priceStatus !== "Unavailable"
  );
}

