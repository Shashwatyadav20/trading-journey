import { marketSessionValidator } from "../indian/market/MarketSessionValidator";
import {
  normalizeNseSymbol,
  type CanonicalMarketSession,
  type CanonicalNsePriceQuote,
  type CanonicalPriceStatus,
} from "../../../lib/market/canonicalPriceTypes";

export interface YahooMetaLike {
  symbol?: string;
  exchangeName?: string;
  currency?: string;
  regularMarketPrice?: number;
  regularMarketTime?: number;
  exchangeDataDelayedBy?: number;
  bid?: number;
  ask?: number;
}

const MAX_LIVE_AGE_MS = 2 * 60_000; // 2 minutes (only for verified real-time feeds)
const MAX_DELAYED_OPEN_AGE_MS = 20 * 60_000; // 20 minutes (Yahoo ~15m exchange delay window)
const MAX_OFF_HOURS_RECENT_AGE_MS = 72 * 3_600_000; // Last completed session across weekends

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

/**
 * Classifies canonical quote freshness strictly using:
 * 1. Exchange event timestamp (`quoteTimestampIso`) vs current time (`nowMs`)
 * 2. NSE market session (`MARKET_OPEN` vs closed/weekend/holiday)
 * 3. Explicit real-time delivery proof (`isRealtimeFeed === true` and `exchangeDataDelayedByMinutes === 0`).
 *
 * Yahoo Finance (`YAHOO_FINANCE_NSE`) is delayed (~15 min) and lacks real-time delivery proof,
 * so it NEVER receives `"LIVE"` status even when `regularMarketTime` is within 2 minutes.
 */
export function classifyCanonicalQuoteStatus(params: {
  ltp: number | null;
  quoteTimestampIso: string | null;
  provider?: string;
  isRealtimeFeed?: boolean;
  exchangeDataDelayedByMinutes?: number | null;
  nowMs?: number;
}): {
  status: CanonicalPriceStatus;
  marketSession: CanonicalMarketSession;
} {
  const nowMs = params.nowMs ?? Date.now();
  const marketSession = marketSessionValidator.getMarketSessionStatus(nowMs);

  if (
    typeof params.ltp !== "number" ||
    !Number.isFinite(params.ltp) ||
    params.ltp <= 0 ||
    !params.quoteTimestampIso
  ) {
    return { status: "UNAVAILABLE", marketSession };
  }

  const quoteMs = Date.parse(params.quoteTimestampIso);
  if (!Number.isFinite(quoteMs) || quoteMs > nowMs + 120_000) {
    return { status: "UNAVAILABLE", marketSession };
  }

  const ageMs = Math.max(0, nowMs - quoteMs);
  const hasRealtimeProof =
    params.isRealtimeFeed === true &&
    params.exchangeDataDelayedByMinutes === 0 &&
    !(params.provider ?? "").toUpperCase().includes("YAHOO");

  if (marketSession === "MARKET_OPEN") {
    if (hasRealtimeProof && ageMs <= MAX_LIVE_AGE_MS) {
      return { status: "LIVE", marketSession };
    }
    const delayedWindowMs =
      typeof params.exchangeDataDelayedByMinutes === "number" &&
      params.exchangeDataDelayedByMinutes > 0
        ? Math.max(
            MAX_DELAYED_OPEN_AGE_MS,
            (params.exchangeDataDelayedByMinutes + 5) * 60_000
          )
        : MAX_DELAYED_OPEN_AGE_MS;
    if (ageMs <= delayedWindowMs) {
      return { status: "DELAYED", marketSession };
    }
    return { status: "STALE", marketSession };
  }

  // Outside live market hours, never label a quote as LIVE.
  if (ageMs <= MAX_OFF_HOURS_RECENT_AGE_MS) {
    return { status: "DELAYED", marketSession };
  }
  return { status: "STALE", marketSession };
}

/**
 * Validates Yahoo Finance NSE chart/quote metadata and builds a canonical
 * NSE quote contract. Distinguishes exchange event time (`quoteTimestampIso`)
 * from provider response time (`responseTimestampIso`), never substitutes
 * historical `candleClose` for missing LTP, and never labels Yahoo Finance `LIVE`.
 */
export function buildCanonicalNseQuoteFromYahooMeta(params: {
  requestedSymbol: string;
  meta?: YahooMetaLike | null;
  candleClose?: number | null;
  candleTimestampIso?: string | null;
  nowMs?: number;
  provider?: string;
}): CanonicalNsePriceQuote {
  const nowMs = params.nowMs ?? Date.now();
  const responseTimestampIso = new Date(nowMs).toISOString();
  const clean = normalizeNseSymbol(params.requestedSymbol);
  const marketSession = marketSessionValidator.getMarketSessionStatus(nowMs);
  const provider = params.provider ?? "YAHOO_FINANCE_NSE";
  const candleClose =
    typeof params.candleClose === "number" &&
    Number.isFinite(params.candleClose) &&
    params.candleClose > 0
      ? round2(params.candleClose)
      : null;

  const baseInvalid = (rejectionReason: string): CanonicalNsePriceQuote => ({
    symbol: clean,
    exchange: "NSE",
    instrumentId: clean ? `NSE:${clean}` : "NSE:INVALID",
    ltp: null,
    bid: null,
    ask: null,
    candleClose,
    candleTimestampIso: params.candleTimestampIso ?? null,
    quoteTimestampIso: null,
    responseTimestampIso,
    exchangeDataDelayedByMinutes: null,
    exchangeTimezone: "Asia/Kolkata",
    marketSession,
    status: "UNAVAILABLE",
    provider,
    rejectionReason,
  });

  if (!clean || !/^[A-Z0-9&-]{1,24}$/.test(clean)) {
    return baseInvalid(`INVALID_SYMBOL:${params.requestedSymbol}`);
  }

  const meta = params.meta;
  if (!meta) {
    return baseInvalid("MISSING_PROVIDER_META");
  }

  // Validate instrument identity if returned by provider
  if (meta.symbol) {
    const metaClean = normalizeNseSymbol(meta.symbol);
    if (metaClean !== clean) {
      return baseInvalid(
        `INSTRUMENT_MISMATCH:expected=${clean},got=${meta.symbol}`
      );
    }
  }

  if (meta.exchangeName) {
    const ex = meta.exchangeName.trim().toUpperCase();
    const allowBseFallback =
      provider.toUpperCase().includes("BSE") ||
      Boolean(meta.symbol && meta.symbol.trim().toUpperCase().endsWith(".BO"));
    const isNse = ex === "NSI" || ex === "NSE";
    const isBse = allowBseFallback && (ex === "BSE" || ex === "BOM");
    if (!isNse && !isBse) {
      return baseInvalid(`EXCHANGE_MISMATCH:expected=NSI/NSE,got=${ex}`);
    }
  }

  if (meta.currency && meta.currency.trim().toUpperCase() !== "INR") {
    return baseInvalid(`CURRENCY_MISMATCH:expected=INR,got=${meta.currency}`);
  }

  const rawLtp = meta.regularMarketPrice;
  const rawTimeSec = meta.regularMarketTime;
  if (
    typeof rawLtp !== "number" ||
    !Number.isFinite(rawLtp) ||
    rawLtp <= 0
  ) {
    return baseInvalid("MISSING_REGULAR_MARKET_PRICE");
  }

  if (
    typeof rawTimeSec !== "number" ||
    !Number.isFinite(rawTimeSec) ||
    rawTimeSec <= 0
  ) {
    return baseInvalid("MISSING_REGULAR_MARKET_TIME");
  }

  const ltp = round2(rawLtp);
  const quoteTimestampIso = new Date(rawTimeSec * 1000).toISOString();
  const delayedByMinutes =
    typeof meta.exchangeDataDelayedBy === "number" &&
    Number.isFinite(meta.exchangeDataDelayedBy)
      ? meta.exchangeDataDelayedBy
      : 15; // Yahoo NSE is delayed ~15m by default unless explicitly proven otherwise

  const { status } = classifyCanonicalQuoteStatus({
    ltp,
    quoteTimestampIso,
    provider,
    isRealtimeFeed: false,
    exchangeDataDelayedByMinutes: delayedByMinutes,
    nowMs,
  });

  const bid =
    typeof meta.bid === "number" && Number.isFinite(meta.bid) && meta.bid > 0
      ? round2(meta.bid)
      : null;
  const ask =
    typeof meta.ask === "number" && Number.isFinite(meta.ask) && meta.ask > 0
      ? round2(meta.ask)
      : null;

  return {
    symbol: clean,
    exchange: "NSE",
    instrumentId: `NSE:${clean}`,
    ltp,
    bid,
    ask,
    candleClose,
    candleTimestampIso: params.candleTimestampIso ?? null,
    quoteTimestampIso,
    responseTimestampIso,
    exchangeDataDelayedByMinutes: delayedByMinutes,
    exchangeTimezone: "Asia/Kolkata",
    marketSession,
    status,
    provider,
    rejectionReason: status === "STALE" ? "STALE_QUOTE_TIMESTAMP" : null,
  };
}
