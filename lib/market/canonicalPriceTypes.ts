/**
 * Phase 26.2.49 — Canonical NSE Live Price Contract (Browser-Safe)
 * -----------------------------------------------------------------
 * Separates live/delayed Last Traded Price (LTP), Bid, Ask, and historical
 * candle close so scanner cards, drawers, and internal charts never confuse
 * historical candle closes with live quotes or label stale prices as LIVE.
 */

export type CanonicalPriceStatus = "LIVE" | "DELAYED" | "STALE" | "UNAVAILABLE";

export type CanonicalMarketSession =
  | "PRE_MARKET"
  | "MARKET_OPEN"
  | "MARKET_CLOSED"
  | "WEEKEND"
  | "HOLIDAY";

export interface CanonicalNsePriceQuote {
  symbol: string;
  exchange: "NSE";
  instrumentId: string;
  ltp: number | null;
  bid: number | null;
  ask: number | null;
  candleClose: number | null;
  candleTimestampIso: string | null;
  quoteTimestampIso: string | null;
  responseTimestampIso?: string | null;
  exchangeDataDelayedByMinutes?: number | null;
  exchangeTimezone: "Asia/Kolkata";
  marketSession: CanonicalMarketSession;
  status: CanonicalPriceStatus;
  provider: string;
  rejectionReason: string | null;
}

export interface MarketDataSymbolRefreshMeta {
  symbol: string;
  lastAttemptAtIso: string | null;
  lastSuccessfulFetchAtIso: string | null;
  lastQuoteTimestampIso: string | null;
  lastCandleTimestampIso: string | null;
  lastError: string | null;
  consecutiveFailures: number;
  nextRetryAtIso: string | null;
  priceStatus: CanonicalPriceStatus;
  dataFreshness: "FRESH" | "STALE" | "DATA_INVALID";
}

export interface MarketDataRefreshSchedulerTelemetry {
  totalUniverseSymbols: number;
  refreshCursor: number;
  staleCursor: number;
  cyclesCompleted: number;
  lastBatchStartedAtIso: string | null;
  lastBatchCompletedAtIso: string | null;
  lastBatchUpdatedCount: number;
  lastBatchFailedCount: number;
  isRunning: boolean;
  schedulerActive: boolean;
  estimatedFullCycleMinutes: number;
}

export function normalizeNseSymbol(rawSymbol: string): string {
  return rawSymbol
    .trim()
    .toUpperCase()
    .replace(/^NSE:/i, "")
    .replace(/\.NS$/i, "")
    .replace(/\.BO$/i, "");
}

export function isTrustedPriceForPaperEntry(
  status: CanonicalPriceStatus | undefined | null,
  ltp: number | null | undefined
): boolean {
  if (typeof ltp !== "number" || !Number.isFinite(ltp) || ltp <= 0) {
    return false;
  }
  return status === "LIVE" || status === "DELAYED";
}

