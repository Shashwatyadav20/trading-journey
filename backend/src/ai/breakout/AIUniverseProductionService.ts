import fs from "node:fs";
import path from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  getAdminSupabaseClient,
  isSupabaseConfigured,
} from "../../db/supabaseClient";
import type {
  FundamentalMetricsSnapshot,
  Phase20OhlcvCandle,
  Phase23UniverseTelemetry,
} from "../../../../lib/ai/aiStockPatternPhase20Types";
import {
  normalizeNseSymbol,
  type CanonicalNsePriceQuote,
} from "../../../../lib/market/canonicalPriceTypes";
import {
  buildCanonicalNseQuoteFromYahooMeta,
  type YahooMetaLike,
} from "../../market/canonicalNsePrice";
import { evaluateNseMarketSession } from "./AIUniverseScannerEngine";

export interface PersistedUniverseStockRow {
  symbol: string;
  companyName: string;
  exchange: "NSE" | "BSE";
  sector: string | null;
  currentPrice: number | null;
  dataTimestampIso: string | null;
  dataFreshness: "FRESH" | "STALE" | "DATA_INVALID";
  priorityScore: number | null;
  aiConvictionScore: number | null;
  candles: Phase20OhlcvCandle[];
  sourceProvider: string;
  lastScannedAtIso: string;
}

export interface UniverseEquityDescriptor {
  symbol: string;
  companyName: string;
  sector?: string | null;
}

const MAX_PERSISTED_4H_CANDLES = 130;
const DEFAULT_MAX_FRESH_AGE_HOURS = 48;

export function isValidPatternOhlcvCandle(
  c: Phase20OhlcvCandle | null | undefined
): boolean {
  if (!c) return false;
  if (
    !Number.isFinite(c.open) ||
    !Number.isFinite(c.high) ||
    !Number.isFinite(c.low) ||
    !Number.isFinite(c.close) ||
    !Number.isFinite(c.volume)
  ) {
    return false;
  }
  if (c.open <= 0 || c.high <= 0 || c.low <= 0 || c.close <= 0 || c.volume < 0) {
    return false;
  }
  if (c.high < Math.max(c.open, c.close) || c.low > Math.min(c.open, c.close)) {
    return false;
  }
  const ts = c.timestampIso || c.timestampIst || "";
  return Boolean(ts && Number.isFinite(Date.parse(ts)));
}

export function classifyUniverseRowFreshness(params: {
  candles: Phase20OhlcvCandle[];
  lastTimestampIso: string | null;
  referenceNowMs?: number;
  maxFreshAgeHours?: number;
}): {
  freshness: "FRESH" | "STALE" | "DATA_INVALID";
  validCandles: Phase20OhlcvCandle[];
  lastTimestampIso: string | null;
} {
  const validCandles = (params.candles ?? []).filter(isValidPatternOhlcvCandle);
  if (validCandles.length < 6) {
    return {
      freshness: "DATA_INVALID",
      validCandles,
      lastTimestampIso: params.lastTimestampIso,
    };
  }

  const lastCandle = validCandles[validCandles.length - 1];
  const candidateTs =
    params.lastTimestampIso ||
    lastCandle.timestampIst ||
    lastCandle.timestampIso ||
    null;
  const tsMs = candidateTs ? Date.parse(candidateTs) : NaN;
  if (!Number.isFinite(tsMs)) {
    return {
      freshness: "DATA_INVALID",
      validCandles,
      lastTimestampIso: null,
    };
  }

  const refMs = params.referenceNowMs ?? Date.now();
  const maxAge = params.maxFreshAgeHours ?? DEFAULT_MAX_FRESH_AGE_HOURS;
  const ageHours = (refMs - tsMs) / 3_600_000;

  return {
    freshness: ageHours <= maxAge ? "FRESH" : "STALE",
    validCandles,
    lastTimestampIso: candidateTs,
  };
}

export function deduplicateUniverseSymbols<T extends { symbol: string }>(
  rows: T[]
): { unique: T[]; duplicatesRemoved: number } {
  const seen = new Map<string, T>();
  let duplicatesRemoved = 0;
  for (const row of rows) {
    const clean = String(row.symbol || "").trim().toUpperCase();
    if (!clean || !/^[A-Z0-9._&-]+$/.test(clean)) continue;
    if (seen.has(clean)) {
      duplicatesRemoved += 1;
    }
    seen.set(clean, { ...row, symbol: clean });
  }
  return { unique: Array.from(seen.values()), duplicatesRemoved };
}

function toIstParts(ms: number): {
  istDate: string;
  minutesOfDay: number;
  istIso: string;
} {
  const ist = new Date(ms + 330 * 60_000);
  const istIso = ist.toISOString().replace("Z", "+05:30");
  return {
    istDate: istIso.slice(0, 10),
    minutesOfDay: ist.getUTCHours() * 60 + ist.getUTCMinutes(),
    istIso,
  };
}

function buildCompleted4hBarsFrom1h(
  raw1h: Array<{
    timestamp: string;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
  }>
): Phase20OhlcvCandle[] {
  const groups = new Map<
    string,
    Array<{
      timestamp: string;
      open: number;
      high: number;
      low: number;
      close: number;
      volume: number;
    }>
  >();
  for (const bar of raw1h) {
    const ms = Date.parse(bar.timestamp);
    if (!Number.isFinite(ms)) continue;
    const { istDate, minutesOfDay } = toIstParts(ms);
    const block = minutesOfDay < 13 * 60 + 15 ? "AM" : "PM";
    const key = `${istDate}_${block}`;
    const arr = groups.get(key) ?? [];
    arr.push(bar);
    groups.set(key, arr);
  }
  const out: Phase20OhlcvCandle[] = [];
  for (const key of [...groups.keys()].sort()) {
    const bars = groups.get(key)!;
    const isAm = key.endsWith("_AM");
    const isComplete = bars.length >= (isAm ? 4 : 3);
    const firstMs = Date.parse(bars[0].timestamp);
    out.push({
      timestampIso: bars[0].timestamp,
      timestampIst: toIstParts(firstMs).istIso,
      open: bars[0].open,
      high: Math.max(...bars.map((b) => b.high)),
      low: Math.min(...bars.map((b) => b.low)),
      close: bars[bars.length - 1].close,
      volume: bars.reduce((acc, b) => acc + b.volume, 0),
      isComplete,
      timeframe: "4H",
    });
  }
  return out;
}

async function fetchNseEquityCsvUniverse(
  fetchImpl: typeof fetch
): Promise<UniverseEquityDescriptor[]> {
  const urls = [
    "https://nsearchives.nseindia.com/content/equities/EQUITY_L.csv",
    "https://archives.nseindia.com/content/equities/EQUITY_L.csv",
  ];
  for (const url of urls) {
    try {
      const res = await fetchImpl(url, {
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
          Accept: "text/csv,text/plain,*/*",
        },
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) continue;
      const text = await res.text();
      const lines = text.split(/\r?\n/).filter(Boolean);
      const out: UniverseEquityDescriptor[] = [];
      for (let i = 1; i < lines.length; i++) {
        const cols = lines[i].split(",").map((c) => c.trim().replace(/^"|"$/g, ""));
        const sym = (cols[0] || "").toUpperCase();
        const name = cols[1] || sym;
        const series = (cols[2] || "").toUpperCase();
        if (!sym || (series && series !== "EQ" && series !== "BE")) continue;
        out.push({ symbol: sym, companyName: name, sector: null });
      }
      if (out.length > 0) return out;
    } catch {
      // try next URL
    }
  }
  return [];
}

interface YahooChartQuoteSeries {
  open?: Array<number | null>;
  high?: Array<number | null>;
  low?: Array<number | null>;
  close?: Array<number | null>;
  volume?: Array<number | null>;
}

interface YahooChartFetchResponse {
  chart?: {
    result?: Array<{
      meta?: YahooMetaLike;
      timestamp?: number[];
      indicators?: {
        quote?: YahooChartQuoteSeries[];
      };
    }>;
  };
}

async function fetchYahooChartWithExchangeFallback(params: {
  symbol: string;
  range: string;
  interval: string;
  fetchImpl: typeof fetch;
  timeoutMs: number;
}): Promise<{
  result: NonNullable<NonNullable<YahooChartFetchResponse["chart"]>["result"]>[number];
  timestamps: number[];
  quote: YahooChartQuoteSeries;
  provider: "YAHOO_FINANCE_NSE" | "YAHOO_FINANCE_BSE";
  lastStatus: number | null;
}> {
  const clean = normalizeNseSymbol(params.symbol);
  const candidates: Array<{
    suffix: ".NS" | ".BO";
    provider: "YAHOO_FINANCE_NSE" | "YAHOO_FINANCE_BSE";
  }> = [
    { suffix: ".NS", provider: "YAHOO_FINANCE_NSE" },
    { suffix: ".BO", provider: "YAHOO_FINANCE_BSE" },
  ];

  let lastStatus: number | null = null;
  for (const candidate of candidates) {
    const yahooSym = encodeURIComponent(`${clean}${candidate.suffix}`);
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${yahooSym}?range=${params.range}&interval=${params.interval}&includePrePost=false`;
    try {
      const res = await params.fetchImpl(url, {
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
          Accept: "application/json",
        },
        signal: AbortSignal.timeout(params.timeoutMs),
      });
      if (!res.ok) {
        lastStatus = res.status;
        continue;
      }
      const json = (await res.json()) as YahooChartFetchResponse;
      const result = json?.chart?.result?.[0];
      const timestamps = result?.timestamp ?? [];
      const quote = result?.indicators?.quote?.[0];
      if (result && timestamps.length > 0 && quote) {
        return {
          result,
          timestamps,
          quote: quote as never,
          provider: candidate.provider,
          lastStatus: res.status,
        };
      }
    } catch {
      // Try next exchange suffix (.BO fallback)
    }
  }

  throw new Error(
    `Yahoo Finance ${params.interval} HTTP ${lastStatus ?? "NO_DATA"} for ${clean} (.NS/.BO)`
  );
}

export async function fetchYahooLiveQuoteWithFallback(
  symbol: string,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 5_000,
  nowMs = Date.now()
): Promise<{
  symbol: string;
  ltp: number | null;
  previousClose: number | null;
  dailyChangePct: number | null;
  canonicalQuote: CanonicalNsePriceQuote;
  provider: "YAHOO_FINANCE_NSE" | "YAHOO_FINANCE_BSE";
}> {
  const clean = normalizeNseSymbol(symbol);
  const { result, timestamps, quote, provider } =
    await fetchYahooChartWithExchangeFallback({
      symbol: clean,
      range: "1d",
      interval: "5m",
      fetchImpl,
      timeoutMs,
    });

  let lastClose: number | null = null;
  let lastTsIso: string | null = null;
  for (let i = timestamps.length - 1; i >= 0; i--) {
    const c = quote.close?.[i];
    const t = timestamps[i];
    if (typeof c === "number" && Number.isFinite(c) && c > 0 && typeof t === "number") {
      lastClose = Math.round(c * 100) / 100;
      lastTsIso = new Date(t * 1000).toISOString();
      break;
    }
  }

  const canonicalQuote = buildCanonicalNseQuoteFromYahooMeta({
    requestedSymbol: clean,
    meta: result.meta,
    candleClose: lastClose,
    candleTimestampIso: lastTsIso,
    nowMs,
    provider,
  });

  const metaExtras = result.meta as
    | { chartPreviousClose?: number | null; previousClose?: number | null }
    | undefined;
  const prevCloseRaw = metaExtras?.chartPreviousClose ?? metaExtras?.previousClose;
  const previousClose =
    typeof prevCloseRaw === "number" && Number.isFinite(prevCloseRaw) && prevCloseRaw > 0
      ? Math.round(prevCloseRaw * 100) / 100
      : null;
  const ltp = canonicalQuote.ltp;
  const dailyChangePct =
    ltp !== null && previousClose !== null && previousClose > 0
      ? Math.round(((ltp - previousClose) / previousClose) * 10_000) / 100
      : null;

  return {
    symbol: clean,
    ltp,
    previousClose,
    dailyChangePct,
    canonicalQuote,
    provider,
  };
}

const fundamentalsCache = new Map<
  string,
  { expiresAtMs: number; value: FundamentalMetricsSnapshot | null }
>();

let cachedYahooCrumb: { cookie: string; crumb: string; expiresAtMs: number } | null = null;

async function getYahooCrumbAsync(
  fetchImpl: typeof fetch,
  timeoutMs: number,
  nowMs: number
): Promise<{ cookie: string; crumb: string } | null> {
  if (cachedYahooCrumb && cachedYahooCrumb.expiresAtMs > nowMs) {
    return cachedYahooCrumb;
  }
  try {
    const c1 = new AbortController();
    const t1 = setTimeout(() => c1.abort(), timeoutMs);
    const r1 = await fetchImpl("https://fc.yahoo.com", {
      headers: { "User-Agent": "Mozilla/5.0" },
      signal: c1.signal,
    }).finally(() => clearTimeout(t1));
    const setCookie = r1.headers.get("set-cookie") ?? "";
    const cookie = setCookie
      .split(",")
      .map((s) => s.split(";")[0].trim())
      .filter(Boolean)
      .join("; ");
    if (!cookie) return null;

    const c2 = new AbortController();
    const t2 = setTimeout(() => c2.abort(), timeoutMs);
    const r2 = await fetchImpl("https://query1.finance.yahoo.com/v1/test/getcrumb", {
      headers: { "User-Agent": "Mozilla/5.0", Cookie: cookie },
      signal: c2.signal,
    }).finally(() => clearTimeout(t2));
    if (!r2.ok) return null;
    const crumb = (await r2.text()).trim();
    if (!crumb) return null;
    cachedYahooCrumb = { cookie, crumb, expiresAtMs: nowMs + 2 * 60 * 60 * 1000 };
    return cachedYahooCrumb;
  } catch {
    return null;
  }
}

function readYahooRawNumber(field: unknown): number | null {
  if (typeof field === "number" && Number.isFinite(field)) return field;
  if (field && typeof field === "object" && "raw" in field) {
    const raw = (field as { raw?: unknown }).raw;
    if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  }
  return null;
}

export async function fetchYahooFundamentalsWithFallback(
  symbol: string,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 5_000,
  nowMs = Date.now()
): Promise<FundamentalMetricsSnapshot | null> {
  const clean = normalizeNseSymbol(symbol);
  if (!clean) return null;

  const cached = fundamentalsCache.get(clean);
  if (cached && cached.expiresAtMs > nowMs) {
    return cached.value;
  }

  const auth = await getYahooCrumbAsync(fetchImpl, timeoutMs, nowMs);

  for (const suffix of [".NS", ".BO"]) {
    const ticker = `${clean}${suffix}`;
    const crumbParam = auth ? `&crumb=${encodeURIComponent(auth.crumb)}` : "";
    const url = `https://query1.finance.yahoo.com/v10/finance/quoteSummary/${encodeURIComponent(
      ticker
    )}?modules=summaryDetail,defaultKeyStatistics,financialData,price${crumbParam}`;
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      const res = await fetchImpl(url, {
        headers: {
          "User-Agent": "Mozilla/5.0",
          Accept: "application/json",
          ...(auth ? { Cookie: auth.cookie } : {}),
        },
        signal: controller.signal,
      }).finally(() => clearTimeout(timer));
      if (!res.ok) continue;

      const json = (await res.json()) as {
        quoteSummary?: {
          result?: Array<{
            summaryDetail?: Record<string, unknown>;
            defaultKeyStatistics?: Record<string, unknown>;
            financialData?: Record<string, unknown>;
            price?: Record<string, unknown>;
          }>;
        };
      };
      const first = json?.quoteSummary?.result?.[0];
      if (!first) continue;

      const sd = first.summaryDetail ?? {};
      const ks = first.defaultKeyStatistics ?? {};
      const fd = first.financialData ?? {};
      const pr = first.price ?? {};

      const trailingPE = readYahooRawNumber(sd.trailingPE);
      const forwardPE =
        readYahooRawNumber(sd.forwardPE) ?? readYahooRawNumber(ks.forwardPE);
      const peRatio = trailingPE ?? forwardPE;
      const marketCapInr =
        readYahooRawNumber(sd.marketCap) ?? readYahooRawNumber(pr.marketCap);
      const marketCapCr =
        marketCapInr !== null && marketCapInr > 0
          ? Math.round((marketCapInr / 1e7) * 100) / 100
          : null;
      const epsTrailingTwelveMonths = readYahooRawNumber(ks.trailingEps);
      const earningsQtrGrowth =
        readYahooRawNumber(ks.earningsQuarterlyGrowth) ??
        readYahooRawNumber(fd.earningsGrowth);
      const revenueGrowth = readYahooRawNumber(fd.revenueGrowth);
      const roe = readYahooRawNumber(fd.returnOnEquity);
      const debtToEquity = readYahooRawNumber(fd.debtToEquity);

      const snapshot: FundamentalMetricsSnapshot = {
        trailingPE: trailingPE !== null ? Math.round(trailingPE * 100) / 100 : null,
        forwardPE: forwardPE !== null ? Math.round(forwardPE * 100) / 100 : null,
        peRatio: peRatio !== null ? Math.round(peRatio * 100) / 100 : null,
        marketCapInr: marketCapInr !== null ? Math.round(marketCapInr) : null,
        marketCapCr,
        epsTrailingTwelveMonths:
          epsTrailingTwelveMonths !== null
            ? Math.round(epsTrailingTwelveMonths * 100) / 100
            : null,
        earningsGrowthPct:
          earningsQtrGrowth !== null
            ? Math.round(earningsQtrGrowth * 10_000) / 100
            : null,
        revenueGrowthPct:
          revenueGrowth !== null
            ? Math.round(revenueGrowth * 10_000) / 100
            : null,
        returnOnEquityPct:
          roe !== null ? Math.round(roe * 10_000) / 100 : null,
        debtToEquity:
          debtToEquity !== null ? Math.round(debtToEquity * 100) / 100 : null,
        retrievedAtIso: new Date(nowMs).toISOString(),
      };
      fundamentalsCache.set(clean, {
        expiresAtMs: nowMs + 6 * 60 * 60 * 1000,
        value: snapshot,
      });
      return snapshot;
    } catch {
      // try .BO fallback
    }
  }

  fundamentalsCache.set(clean, {
    expiresAtMs: nowMs + 15 * 60 * 1000,
    value: null,
  });
  return null;
}

export async function fetchYahoo4hCandlesForSymbol(
  symbol: string,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 10_000
): Promise<{
  candles: Phase20OhlcvCandle[];
  currentPrice: number | null;
  lastTimestampIso: string | null;
  canonicalQuote?: CanonicalNsePriceQuote;
}> {
  const clean = normalizeNseSymbol(symbol);
  const { result, timestamps, quote, provider } =
    await fetchYahooChartWithExchangeFallback({
      symbol: clean,
      range: "3mo",
      interval: "60m",
      fetchImpl,
      timeoutMs,
    });

  const raw1h = [];
  for (let i = 0; i < timestamps.length; i++) {
    const tSec = timestamps[i];
    const o = quote.open?.[i];
    const h = quote.high?.[i];
    const l = quote.low?.[i];
    const c = quote.close?.[i];
    const v = quote.volume?.[i] ?? 0;
    if (
      typeof tSec === "number" &&
      typeof o === "number" &&
      typeof h === "number" &&
      typeof l === "number" &&
      typeof c === "number" &&
      Number.isFinite(o) &&
      Number.isFinite(h) &&
      Number.isFinite(l) &&
      Number.isFinite(c) &&
      o > 0 &&
      h > 0 &&
      l > 0 &&
      c > 0
    ) {
      raw1h.push({
        timestamp: new Date(tSec * 1000).toISOString(),
        open: o,
        high: h,
        low: l,
        close: c,
        volume: typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0,
      });
    }
  }

  const candles = buildCompleted4hBarsFrom1h(raw1h).slice(
    -MAX_PERSISTED_4H_CANDLES
  );

  const lastCandle = candles[candles.length - 1];
  const canonicalQuote = buildCanonicalNseQuoteFromYahooMeta({
    requestedSymbol: clean,
    meta: result.meta,
    candleClose: lastCandle?.close ?? null,
    candleTimestampIso: lastCandle?.timestampIso ?? null,
    provider,
  });

  return {
    candles,
    currentPrice: canonicalQuote.ltp,
    lastTimestampIso:
      canonicalQuote.quoteTimestampIso ??
      lastCandle?.timestampIst ??
      lastCandle?.timestampIso ??
      null,
    canonicalQuote,
  };
}

export async function fetchYahoo5mCandlesForSymbol(
  symbol: string,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 10_000,
  nowMs = Date.now()
): Promise<{
  candles5m: Array<{
    timestampIso: string;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
    isComplete: boolean;
  }>;
  currentPrice: number | null;
  lastTimestampIso: string | null;
  dataFreshness: "FRESH" | "STALE" | "DATA_INVALID";
  canonicalQuote?: CanonicalNsePriceQuote;
}> {
  const clean = symbol.trim().toUpperCase();
  const yahooSym = encodeURIComponent(`${clean}.NS`);
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${yahooSym}?range=5d&interval=5m&includePrePost=false`;

  const res = await fetchImpl(url, {
    headers: {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
      Accept: "application/json",
    },
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!res.ok) {
    throw new Error(`Yahoo Finance 5m HTTP ${res.status} for ${clean}`);
  }

  const json = (await res.json()) as {
    chart?: {
      result?: Array<{
        meta?: YahooMetaLike;
        timestamp?: number[];
        indicators?: {
          quote?: Array<{
            open?: Array<number | null>;
            high?: Array<number | null>;
            low?: Array<number | null>;
            close?: Array<number | null>;
            volume?: Array<number | null>;
          }>;
        };
      }>;
    };
  };

  const result = json?.chart?.result?.[0];
  const timestamps = result?.timestamp ?? [];
  const quote = result?.indicators?.quote?.[0];
  if (!result || timestamps.length === 0 || !quote) {
    throw new Error(`No 5m OHLCV chart data returned for ${clean}`);
  }

  const candles5m: Array<{
    timestampIso: string;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
    isComplete: boolean;
  }> = [];

  for (let i = 0; i < timestamps.length; i++) {
    const tSec = timestamps[i];
    const o = quote.open?.[i];
    const h = quote.high?.[i];
    const l = quote.low?.[i];
    const c = quote.close?.[i];
    const v = quote.volume?.[i] ?? 0;
    if (
      typeof tSec === "number" &&
      typeof o === "number" &&
      typeof h === "number" &&
      typeof l === "number" &&
      typeof c === "number" &&
      Number.isFinite(o) &&
      Number.isFinite(h) &&
      Number.isFinite(l) &&
      Number.isFinite(c) &&
      o > 0 &&
      h > 0 &&
      l > 0 &&
      c > 0 &&
      h >= l
    ) {
      const barStartMs = tSec * 1000;
      candles5m.push({
        timestampIso: new Date(barStartMs).toISOString(),
        open: Math.round(o * 100) / 100,
        high: Math.round(h * 100) / 100,
        low: Math.round(l * 100) / 100,
        close: Math.round(c * 100) / 100,
        volume: typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0,
        isComplete: nowMs >= barStartMs + 5 * 60_000,
      });
    }
  }

  if (candles5m.length === 0) {
    return {
      candles5m: [],
      currentPrice: null,
      lastTimestampIso: null,
      dataFreshness: "DATA_INVALID",
    };
  }

  const lastBar = candles5m[candles5m.length - 1];
  const lastMs = Date.parse(lastBar.timestampIso);
  const ageHours = (nowMs - lastMs) / 3_600_000;
  const canonicalQuote = buildCanonicalNseQuoteFromYahooMeta({
    requestedSymbol: clean,
    meta: result.meta,
    candleClose: lastBar.close,
    candleTimestampIso: lastBar.timestampIso,
    nowMs,
    provider: "YAHOO_FINANCE_NSE",
  });

  const dataFreshness: "FRESH" | "STALE" | "DATA_INVALID" =
    canonicalQuote.status === "UNAVAILABLE"
      ? "DATA_INVALID"
      : canonicalQuote.status === "STALE" || ageHours > DEFAULT_MAX_FRESH_AGE_HOURS
        ? "STALE"
        : "FRESH";

  return {
    candles5m,
    currentPrice: canonicalQuote.ltp,
    lastTimestampIso: canonicalQuote.quoteTimestampIso ?? lastBar.timestampIso,
    dataFreshness,
    canonicalQuote,
  };
}

export async function fetchYahoo15mCandlesForSymbol(
  symbol: string,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 10_000,
  nowMs = Date.now()
): Promise<{
  candles15m: Array<{
    timestampIso: string;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
    isComplete: boolean;
  }>;
  currentPrice: number | null;
  lastTimestampIso: string | null;
  dataFreshness: "FRESH" | "STALE" | "DATA_INVALID";
  canonicalQuote?: CanonicalNsePriceQuote;
}> {
  const clean = normalizeNseSymbol(symbol);
  let fetched: Awaited<ReturnType<typeof fetchYahooChartWithExchangeFallback>>;
  try {
    fetched = await fetchYahooChartWithExchangeFallback({
      symbol: clean,
      range: "5d",
      interval: "15m",
      fetchImpl,
      timeoutMs,
    });
  } catch (err) {
    throw err instanceof Error
      ? err
      : new Error(`Yahoo Finance 15m fetch failed for ${clean}`);
  }

  const { result, timestamps, quote, provider } = fetched;

  const candles15m: Array<{
    timestampIso: string;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
    isComplete: boolean;
  }> = [];

  for (let i = 0; i < timestamps.length; i++) {
    const tSec = timestamps[i];
    const o = quote.open?.[i];
    const h = quote.high?.[i];
    const l = quote.low?.[i];
    const c = quote.close?.[i];
    const v = quote.volume?.[i];

    if (
      typeof tSec === "number" &&
      typeof o === "number" &&
      typeof h === "number" &&
      typeof l === "number" &&
      typeof c === "number" &&
      Number.isFinite(o) &&
      Number.isFinite(h) &&
      Number.isFinite(l) &&
      Number.isFinite(c) &&
      o > 0 &&
      h > 0 &&
      l > 0 &&
      c > 0 &&
      h >= l
    ) {
      const barStartMs = tSec * 1000;
      candles15m.push({
        timestampIso: new Date(barStartMs).toISOString(),
        open: Math.round(o * 100) / 100,
        high: Math.round(h * 100) / 100,
        low: Math.round(l * 100) / 100,
        close: Math.round(c * 100) / 100,
        volume: typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0,
        isComplete: nowMs >= barStartMs + 15 * 60_000,
      });
    }
  }

  if (candles15m.length === 0) {
    return {
      candles15m: [],
      currentPrice: null,
      lastTimestampIso: null,
      dataFreshness: "DATA_INVALID",
    };
  }

  const lastBar = candles15m[candles15m.length - 1];
  const lastMs = Date.parse(lastBar.timestampIso);
  const ageHours = (nowMs - lastMs) / 3_600_000;
  const canonicalQuote = buildCanonicalNseQuoteFromYahooMeta({
    requestedSymbol: clean,
    meta: result.meta,
    candleClose: lastBar.close,
    candleTimestampIso: lastBar.timestampIso,
    nowMs,
    provider,
  });

  const dataFreshness: "FRESH" | "STALE" | "DATA_INVALID" =
    canonicalQuote.status === "UNAVAILABLE"
      ? "DATA_INVALID"
      : canonicalQuote.status === "STALE" || ageHours > DEFAULT_MAX_FRESH_AGE_HOURS
        ? "STALE"
        : "FRESH";

  return {
    candles15m,
    currentPrice: canonicalQuote.ltp,
    lastTimestampIso: canonicalQuote.quoteTimestampIso ?? lastBar.timestampIso,
    dataFreshness,
    canonicalQuote,
  };
}

export class AIUniverseProductionService {
  private readonly getSupabaseClient: () => SupabaseClient | null;
  private readonly fetchImpl: typeof fetch;
  private readonly fetchNseUniverseImpl: () => Promise<UniverseEquityDescriptor[]>;
  private readonly fetch4hCandlesImpl: (
    symbol: string
  ) => Promise<{
    candles: Phase20OhlcvCandle[];
    currentPrice: number | null;
    lastTimestampIso: string | null;
  }>;

  private isRefreshLocked = false;
  private isPriority15mLocked = false;
  private schedulerTimer: NodeJS.Timeout | null = null;
  private refreshCursor = 0;
  private staleCursor = 0;

  constructor(deps?: {
    supabaseClient?: SupabaseClient | null;
    fetchImpl?: typeof fetch;
    fetchNseUniverseImpl?: () => Promise<UniverseEquityDescriptor[]>;
    fetch4hCandlesImpl?: (symbol: string) => Promise<{
      candles: Phase20OhlcvCandle[];
      currentPrice: number | null;
      lastTimestampIso: string | null;
    }>;
  }) {
    this.fetchImpl = deps?.fetchImpl ?? fetch;
    this.getSupabaseClient = () => {
      if (deps && "supabaseClient" in deps) {
        return deps.supabaseClient ?? null;
      }
      if (!isSupabaseConfigured()) return null;
      try {
        return getAdminSupabaseClient();
      } catch {
        return null;
      }
    };
    this.fetchNseUniverseImpl =
      deps?.fetchNseUniverseImpl ??
      (() => fetchNseEquityCsvUniverse(this.fetchImpl));
    this.fetch4hCandlesImpl =
      deps?.fetch4hCandlesImpl ??
      ((symbol) => fetchYahoo4hCandlesForSymbol(symbol, this.fetchImpl, 10_000));
  }

  /**
   * Loads universe symbol list from Supabase `market_universe_equities`,
   * falling back to NSE EQUITY_L.csv if Supabase is empty or unavailable.
   */
  public async resolveUniverseSymbols(): Promise<{
    symbols: UniverseEquityDescriptor[];
    source: string;
  }> {
    const sb = this.getSupabaseClient();
    if (sb) {
      try {
        const allRows: UniverseEquityDescriptor[] = [];
        const pageSize = 1000;
        for (let offset = 0; offset < 10_000; offset += pageSize) {
          const { data, error } = await sb
            .from("market_universe_equities")
            .select("nse_symbol, symbol, company_name, sector")
            .eq("listing_status", "ACTIVE")
            .range(offset, offset + pageSize - 1);
          if (error) break;
          const rows = Array.isArray(data) ? data : [];
          for (const r of rows as Array<Record<string, unknown>>) {
            const sym = String(r.nse_symbol || r.symbol || "")
              .trim()
              .toUpperCase();
            if (!sym) continue;
            allRows.push({
              symbol: sym,
              companyName: String(r.company_name || sym),
              sector: r.sector ? String(r.sector) : null,
            });
          }
          if (rows.length < pageSize) break;
        }
        if (allRows.length > 0) {
          const { unique } = deduplicateUniverseSymbols(allRows);
          return {
            symbols: unique,
            source: "SUPABASE_MARKET_UNIVERSE_EQUITIES",
          };
        }
      } catch {
        // Fall through to NSE CSV
      }
    }

    try {
      const nseList = await this.fetchNseUniverseImpl();
      if (nseList.length > 0) {
        const { unique } = deduplicateUniverseSymbols(nseList);
        return {
          symbols: unique,
          source: "NSE_EQUITY_L_CSV",
        };
      }
    } catch {
      // Fall through
    }

    return { symbols: [], source: "UNAVAILABLE" };
  }

  private inFlightSupabaseLoad: Promise<{
    rows: PersistedUniverseStockRow[];
    metadata: Phase23UniverseTelemetry | null;
    error: string | null;
  }> | null = null;
  private lastSupabaseLoadCache: {
    loadedAtMs: number;
    result: {
      rows: PersistedUniverseStockRow[];
      metadata: Phase23UniverseTelemetry | null;
      error: string | null;
    };
  } | null = null;
  private static readonly SUPABASE_LOAD_CACHE_TTL_MS = 30_000;

  private mapSupabaseSnapshotRow(
    r: Record<string, unknown>,
    referenceNowMs: number
  ): PersistedUniverseStockRow {
    const rawCandles = Array.isArray(r.candles_4h)
      ? (r.candles_4h as Phase20OhlcvCandle[])
      : [];
    const lastTs = r.data_timestamp_iso ? String(r.data_timestamp_iso) : null;
    const classified = classifyUniverseRowFreshness({
      candles: rawCandles,
      lastTimestampIso: lastTs,
      referenceNowMs,
    });
    return {
      symbol: String(r.symbol || "").trim().toUpperCase(),
      companyName: String(r.company_name || r.symbol || ""),
      exchange: r.exchange === "BSE" ? "BSE" : "NSE",
      sector: r.sector ? String(r.sector) : null,
      currentPrice:
        typeof r.current_price === "number"
          ? r.current_price
          : Number.isFinite(Number(r.current_price))
          ? Number(r.current_price)
          : null,
      dataTimestampIso: classified.lastTimestampIso,
      dataFreshness: classified.freshness,
      priorityScore:
        typeof r.priority_score === "number" ? r.priority_score : null,
      aiConvictionScore:
        typeof r.ai_conviction_score === "number"
          ? r.ai_conviction_score
          : null,
      candles: classified.validCandles,
      sourceProvider: String(r.source_provider || "SUPABASE_SNAPSHOT"),
      lastScannedAtIso: String(
        r.last_scanned_at || new Date(referenceNowMs).toISOString()
      ),
    };
  }

  /**
   * Loads persisted universe stock snapshots and metadata from Supabase
   * using single-flight deduplication and bounded concurrent pagination.
   */
  public async loadFromSupabase(
    referenceNowMs = Date.now(),
    options?: { forceReload?: boolean; maxConcurrentPages?: number }
  ): Promise<{
    rows: PersistedUniverseStockRow[];
    metadata: Phase23UniverseTelemetry | null;
    error: string | null;
  }> {
    const sb = this.getSupabaseClient();
    if (!sb) {
      return {
        rows: [],
        metadata: null,
        error: "Supabase service credentials are not configured.",
      };
    }

    if (
      !options?.forceReload &&
      this.lastSupabaseLoadCache &&
      Date.now() - this.lastSupabaseLoadCache.loadedAtMs <
        AIUniverseProductionService.SUPABASE_LOAD_CACHE_TTL_MS &&
      this.lastSupabaseLoadCache.result.error === null
    ) {
      return this.lastSupabaseLoadCache.result;
    }

    if (this.inFlightSupabaseLoad && !options?.forceReload) {
      return this.inFlightSupabaseLoad;
    }

    const runLoad = async (): Promise<{
      rows: PersistedUniverseStockRow[];
      metadata: Phase23UniverseTelemetry | null;
      error: string | null;
    }> => {
      try {
        const allRows: PersistedUniverseStockRow[] = [];
        const pageSize = 100;
        const maxConcurrentPages = Math.max(
          1,
          Math.min(3, options?.maxConcurrentPages ?? 2)
        );
        const selectCols =
          "symbol, company_name, exchange, sector, current_price, data_timestamp_iso, data_freshness, priority_score, ai_conviction_score, candles_4h, source_provider, last_scanned_at";

        const [firstPageRes, metaRes] = await Promise.all([
          sb
            .from("ai_universe_stock_snapshots")
            .select(selectCols)
            .order("symbol", { ascending: true })
            .range(0, pageSize - 1),
          sb
            .from("ai_universe_scan_metadata")
            .select("*")
            .eq("id", "AI_UNIVERSE_GLOBAL")
            .maybeSingle(),
        ]);

        if (firstPageRes.error) {
          return {
            rows: [],
            metadata: null,
            error: `Supabase snapshot load failed: ${firstPageRes.error.message}`,
          };
        }

        const firstPage = Array.isArray(firstPageRes.data)
          ? firstPageRes.data
          : [];
        for (const r of firstPage as Array<Record<string, unknown>>) {
          allRows.push(this.mapSupabaseSnapshotRow(r, referenceNowMs));
        }

        const metaTotal = Number(
          (metaRes.data as Record<string, unknown> | null)
            ?.total_universe_symbols ?? 0
        );
        const totalCount =
          Number.isFinite(metaTotal) && metaTotal > 0 ? metaTotal : null;

        if (firstPage.length === pageSize) {
          const upperBound = Math.min(totalCount ?? 10_000, 10_000);
          const remainingOffsets: number[] = [];
          for (let offset = pageSize; offset < upperBound; offset += pageSize) {
            remainingOffsets.push(offset);
          }

          for (let i = 0; i < remainingOffsets.length; i += maxConcurrentPages) {
            const batchOffsets = remainingOffsets.slice(
              i,
              i + maxConcurrentPages
            );
            const batchResults = await Promise.all(
              batchOffsets.map((offset) =>
                sb
                  .from("ai_universe_stock_snapshots")
                  .select(selectCols)
                  .order("symbol", { ascending: true })
                  .range(offset, offset + pageSize - 1)
              )
            );

            let reachedEnd = false;
            for (const pageRes of batchResults) {
              if (pageRes.error) {
                return {
                  rows: [],
                  metadata: null,
                  error: `Supabase snapshot load failed: ${pageRes.error.message}`,
                };
              }
              const page = Array.isArray(pageRes.data) ? pageRes.data : [];
              for (const r of page as Array<Record<string, unknown>>) {
                allRows.push(this.mapSupabaseSnapshotRow(r, referenceNowMs));
              }
              if (page.length < pageSize) {
                reachedEnd = true;
              }
            }
            if (reachedEnd) break;
          }
        }

        const metaRow = metaRes.data;

      const validCount = allRows.filter(
        (r) => r.dataFreshness === "FRESH"
      ).length;
      const staleCount = allRows.filter(
        (r) => r.dataFreshness === "STALE"
      ).length;
      const missingCount = allRows.filter(
        (r) => r.dataFreshness === "DATA_INVALID"
      ).length;
      const totalUniverseSize = Math.max(
        Number((metaRow as Record<string, unknown> | null)?.total_universe_symbols ?? 0),
        allRows.length
      );
      const scanCompletionPct =
        totalUniverseSize > 0
          ? Math.min(100, Math.round((allRows.length / totalUniverseSize) * 1000) / 10)
          : 0;

      const metadata: Phase23UniverseTelemetry = {
        totalUniverseSize,
        totalSymbolsFetched: Number(
          (metaRow as Record<string, unknown> | null)?.total_symbols_fetched ??
            allRows.length
        ),
        totalSymbolsEvaluated: allRows.length,
        validMarketDataCount: validCount,
        missingDataCount: missingCount,
        staleDataCount: staleCount,
        failedSymbolCount: Number(
          (metaRow as Record<string, unknown> | null)?.failed_symbol_count ?? 0
        ),
        scanCompletionPct,
        dataStatus:
          allRows.length === 0
            ? "UNAVAILABLE"
            : validCount === 0 && staleCount > 0
            ? "STALE"
            : scanCompletionPct < 95
            ? "PARTIAL"
            : "READY",
        dataSource: String(
          (metaRow as Record<string, unknown> | null)?.data_source ||
            "SUPABASE_AI_UNIVERSE_SNAPSHOTS"
        ),
        lastSuccessfulScanAtIso: (metaRow as Record<string, unknown> | null)
          ?.last_successful_scan_at
          ? String(
              (metaRow as Record<string, unknown>).last_successful_scan_at
            )
          : allRows[0]?.lastScannedAtIso ?? null,
        lastSuccessfulUniverseUpdateAtIso: (
          metaRow as Record<string, unknown> | null
        )?.last_successful_universe_update_at
          ? String(
              (metaRow as Record<string, unknown>)
                .last_successful_universe_update_at
            )
          : null,
        lastError: (metaRow as Record<string, unknown> | null)?.last_error
          ? String((metaRow as Record<string, unknown>).last_error)
          : null,
      };

        const result = {
          rows: deduplicateUniverseSymbols(allRows).unique,
          metadata,
          error: null,
        };
        this.lastSupabaseLoadCache = { loadedAtMs: Date.now(), result };
        return result;
      } catch (err: unknown) {
        return {
          rows: [],
          metadata: null,
          error:
            err instanceof Error
              ? err.message
              : "Unknown Supabase snapshot load failure",
        };
      }
    };

    const promise = runLoad();
    this.inFlightSupabaseLoad = promise;
    try {
      return await promise;
    } finally {
      if (this.inFlightSupabaseLoad === promise) {
        this.inFlightSupabaseLoad = null;
      }
    }
  }

  /**
   * Persists a batch of universe stock snapshots and metadata to Supabase.
   */
  public async persistRowsToSupabase(params: {
    rows: PersistedUniverseStockRow[];
    telemetry: Phase23UniverseTelemetry;
  }): Promise<{ ok: boolean; persistedCount: number; error: string | null }> {
    const sb = this.getSupabaseClient();
    if (!sb) {
      return {
        ok: false,
        persistedCount: 0,
        error: "Supabase service credentials are not configured.",
      };
    }

    try {
      const deduped = deduplicateUniverseSymbols(params.rows).unique;
      const chunkSize = 200;
      let persistedCount = 0;

      for (let i = 0; i < deduped.length; i += chunkSize) {
        const chunk = deduped.slice(i, i + chunkSize).map((r) => ({
          symbol: r.symbol,
          company_name: r.companyName,
          exchange: r.exchange,
          sector: r.sector,
          current_price: r.currentPrice,
          data_timestamp_iso: r.dataTimestampIso,
          data_freshness: r.dataFreshness,
          priority_score: r.priorityScore,
          ai_conviction_score: r.aiConvictionScore,
          candles_4h: r.candles.slice(-MAX_PERSISTED_4H_CANDLES),
          source_provider: r.sourceProvider,
          last_scanned_at: r.lastScannedAtIso,
          updated_at: new Date().toISOString(),
        }));

        const { error } = await sb
          .from("ai_universe_stock_snapshots")
          .upsert(chunk, { onConflict: "symbol" });
        if (error) {
          return {
            ok: false,
            persistedCount,
            error: `Supabase upsert failed: ${error.message}`,
          };
        }
        persistedCount += chunk.length;
      }

      const { error: metaError } = await sb
        .from("ai_universe_scan_metadata")
        .upsert(
          {
            id: "AI_UNIVERSE_GLOBAL",
            total_universe_symbols: params.telemetry.totalUniverseSize,
            total_symbols_fetched: params.telemetry.totalSymbolsFetched,
            total_symbols_evaluated: params.telemetry.totalSymbolsEvaluated,
            valid_market_data_count: params.telemetry.validMarketDataCount,
            missing_data_count: params.telemetry.missingDataCount,
            stale_data_count: params.telemetry.staleDataCount,
            failed_symbol_count: params.telemetry.failedSymbolCount,
            scan_completion_pct: params.telemetry.scanCompletionPct,
            scan_status:
              params.telemetry.dataStatus === "REFRESHING"
                ? "REFRESHING"
                : params.telemetry.dataStatus,
            last_successful_scan_at: params.telemetry.lastSuccessfulScanAtIso,
            last_successful_universe_update_at:
              params.telemetry.lastSuccessfulUniverseUpdateAtIso,
            last_error: params.telemetry.lastError,
            data_source: params.telemetry.dataSource,
            updated_at: new Date().toISOString(),
          },
          { onConflict: "id" }
        );

      if (metaError) {
        return {
          ok: false,
          persistedCount,
          error: `Metadata upsert failed: ${metaError.message}`,
        };
      }

      return { ok: true, persistedCount, error: null };
    } catch (err: unknown) {
      return {
        ok: false,
        persistedCount: 0,
        error: err instanceof Error ? err.message : "Failed to persist snapshots",
      };
    }
  }

  /**
   * Loads from local `ai_universe_live_scan_results.json` if present (dev/seed fallback).
   */
  public loadFromLocalPersistedFile(
    referenceNowMs = Date.now()
  ): PersistedUniverseStockRow[] {
    const candidatesPaths = [
      path.resolve(
        process.cwd(),
        "data/research/ai_universe_live_scan_results.json"
      ),
      path.resolve(
        process.cwd(),
        "backend/data/research/ai_universe_live_scan_results.json"
      ),
    ];

    let scanFilePath: string | null = null;
    for (const p of candidatesPaths) {
      if (fs.existsSync(/*turbopackIgnore: true*/ p)) {
        scanFilePath = p;
        break;
      }
    }
    if (!scanFilePath) return [];

    try {
      const raw = JSON.parse(
        fs.readFileSync(/*turbopackIgnore: true*/ scanFilePath, "utf8")
      ) as {
        items?: Array<Record<string, unknown>>;
      };
      const items = raw.items ?? [];
      const rows: PersistedUniverseStockRow[] = [];

      for (const item of items) {
        const symbol = String(item.nseSymbol || "").trim().toUpperCase();
        if (!symbol) continue;
        const rawCandles =
          (item.ohlcv4hDrilldownIst as Array<Record<string, unknown>>) ?? [];
        const candles: Phase20OhlcvCandle[] = rawCandles
          .slice(-MAX_PERSISTED_4H_CANDLES)
          .map((c) => ({
            timestampIso: String(c.timestamp || c.timestampIst || ""),
            timestampIst: String(c.timestampIst || c.timestamp || ""),
            open: Number(c.open),
            high: Number(c.high),
            low: Number(c.low),
            close: Number(c.close),
            volume: Number(c.volume),
            isComplete: Boolean(c.isComplete ?? true),
            timeframe: "4H",
          }));

        const lastTs = String(
          item.lastUpdatedIst ||
            candles[candles.length - 1]?.timestampIst ||
            candles[candles.length - 1]?.timestampIso ||
            ""
        );
        const classified = classifyUniverseRowFreshness({
          candles,
          lastTimestampIso: lastTs || null,
          referenceNowMs,
        });
        const priorityScore = Number(item.priorityScore ?? 0);

        rows.push({
          symbol,
          companyName: String(item.companyName || symbol),
          exchange: "NSE",
          sector: null,
          currentPrice: Number.isFinite(Number(item.currentPrice))
            ? Number(item.currentPrice)
            : classified.validCandles[classified.validCandles.length - 1]
                ?.close ?? null,
          dataTimestampIso: classified.lastTimestampIso,
          dataFreshness: classified.freshness,
          priorityScore: priorityScore > 0 ? priorityScore : null,
          aiConvictionScore: null,
          candles: classified.validCandles,
          sourceProvider: "LOCAL_PERSISTED_UNIVERSE_FILE",
          lastScannedAtIso: new Date(referenceNowMs).toISOString(),
        });
      }

      return deduplicateUniverseSymbols(rows).unique;
    } catch {
      return [];
    }
  }

  /**
   * Controlled batch refresh of live OHLCV data with scan lock, retry, timeout,
   * and last-known-good preservation on partial/full failure.
   */
  public async refreshUniverseBatch(params: {
    existingRowsBySymbol: Map<string, PersistedUniverseStockRow>;
    batchSize?: number;
    maxRetries?: number;
    nowMs?: number;
    prioritizedSymbols?: string[];
    prioritizeStale?: boolean;
  }): Promise<{
    executed: boolean;
    skippedReason?: "LOCKED";
    updatedRows: PersistedUniverseStockRow[];
    failedSymbols: string[];
    telemetry: Phase23UniverseTelemetry;
  }> {
    if (this.isRefreshLocked) {
      const existingList = Array.from(params.existingRowsBySymbol.values());
      const validCount = existingList.filter(
        (r) => r.dataFreshness === "FRESH"
      ).length;
      const staleCount = existingList.filter(
        (r) => r.dataFreshness === "STALE"
      ).length;
      const missingCount = existingList.filter(
        (r) => r.dataFreshness === "DATA_INVALID"
      ).length;
      return {
        executed: false,
        skippedReason: "LOCKED",
        updatedRows: [],
        failedSymbols: [],
        telemetry: {
          totalUniverseSize: existingList.length,
          totalSymbolsFetched: 0,
          totalSymbolsEvaluated: existingList.length,
          validMarketDataCount: validCount,
          missingDataCount: missingCount,
          staleDataCount: staleCount,
          failedSymbolCount: 0,
          scanCompletionPct: existingList.length > 0 ? 100 : 0,
          dataStatus: existingList.length > 0 ? "REFRESHING" : "UNAVAILABLE",
          dataSource: "IN_PROGRESS",
          lastSuccessfulScanAtIso: null,
          lastSuccessfulUniverseUpdateAtIso: null,
          lastError: null,
        },
      };
    }

    this.isRefreshLocked = true;
    const nowMs = params.nowMs ?? Date.now();
    const batchSize = Math.max(1, Math.min(params.batchSize ?? 25, 100));
    const maxRetries = Math.max(1, Math.min(params.maxRetries ?? 2, 3));

    try {
      const { symbols: universeList, source: universeSource } =
        await this.resolveUniverseSymbols();
      const targetSymbols: UniverseEquityDescriptor[] =
        universeList.length > 0
          ? universeList
          : Array.from(params.existingRowsBySymbol.values()).map((r) => ({
              symbol: r.symbol,
              companyName: r.companyName,
              sector: r.sector,
            }));

      const totalUniverseSize = targetSymbols.length;
      if (totalUniverseSize === 0) {
        return {
          executed: true,
          updatedRows: [],
          failedSymbols: [],
          telemetry: {
            totalUniverseSize: 0,
            totalSymbolsFetched: 0,
            totalSymbolsEvaluated: 0,
            validMarketDataCount: 0,
            missingDataCount: 0,
            staleDataCount: 0,
            failedSymbolCount: 0,
            scanCompletionPct: 0,
            dataStatus: "UNAVAILABLE",
            dataSource: universeSource,
            lastSuccessfulScanAtIso: null,
            lastSuccessfulUniverseUpdateAtIso: null,
            lastError: "No universe symbols available from Supabase or NSE.",
          },
        };
      }

      let slice: UniverseEquityDescriptor[];
      const requestedPriority = (params.prioritizedSymbols ?? [])
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean);

      if (requestedPriority.length > 0) {
        const bySym = new Map(targetSymbols.map((t) => [t.symbol, t]));
        slice = Array.from(new Set(requestedPriority))
          .slice(0, batchSize)
          .map((sym) => {
            const found = bySym.get(sym);
            if (found) return found;
            const existing = params.existingRowsBySymbol.get(sym);
            return {
              symbol: sym,
              companyName: existing?.companyName ?? sym,
              sector: existing?.sector ?? null,
            };
          });
      } else {
        if (this.refreshCursor >= totalUniverseSize) {
          this.refreshCursor = 0;
        }
        const prioritizeStale = params.prioritizeStale !== false;
        const staleCandidates = prioritizeStale
          ? targetSymbols.filter((t) => {
              const ex = params.existingRowsBySymbol.get(t.symbol);
              return ex && ex.dataFreshness !== "FRESH";
            })
          : [];
        if (staleCandidates.length > 0) {
          if (this.staleCursor >= staleCandidates.length) {
            this.staleCursor = 0;
          }
          slice = staleCandidates.slice(
            this.staleCursor,
            this.staleCursor + batchSize
          );
          if (slice.length < batchSize && staleCandidates.length > slice.length) {
            const needed = batchSize - slice.length;
            const wrap = staleCandidates
              .slice(0, this.staleCursor)
              .slice(0, needed);
            slice = [...slice, ...wrap];
          }
        } else {
          this.staleCursor = 0;
          slice = targetSymbols.slice(
            this.refreshCursor,
            this.refreshCursor + batchSize
          );
          this.refreshCursor =
            this.refreshCursor + slice.length >= totalUniverseSize
              ? 0
              : this.refreshCursor + slice.length;
        }
      }

      const updatedRows: PersistedUniverseStockRow[] = [];
      const failedSymbols: string[] = [];
      let lastError: string | null = null;

      let sliceIdx = 0;
      const workerCount = Math.min(4, Math.max(1, slice.length));
      const processItem = async (item: UniverseEquityDescriptor) => {
        let fetched: {
          candles: Phase20OhlcvCandle[];
          currentPrice: number | null;
          lastTimestampIso: string | null;
        } | null = null;

        for (let attempt = 1; attempt <= maxRetries; attempt++) {
          try {
            fetched = await this.fetch4hCandlesImpl(item.symbol);
            break;
          } catch (err: unknown) {
            lastError =
              err instanceof Error ? err.message : `Failed ${item.symbol}`;
          }
        }

        if (fetched && fetched.candles.length > 0) {
          const classified = classifyUniverseRowFreshness({
            candles: fetched.candles,
            lastTimestampIso: fetched.lastTimestampIso,
            referenceNowMs: nowMs,
          });
          const existing = params.existingRowsBySymbol.get(item.symbol);
          const row: PersistedUniverseStockRow = {
            symbol: item.symbol,
            companyName: item.companyName || existing?.companyName || item.symbol,
            exchange: "NSE",
            sector: item.sector ?? existing?.sector ?? null,
            currentPrice: fetched.currentPrice ?? existing?.currentPrice ?? null,
            dataTimestampIso: classified.lastTimestampIso,
            dataFreshness: classified.freshness,
            priorityScore: existing?.priorityScore ?? null,
            aiConvictionScore: existing?.aiConvictionScore ?? null,
            candles: classified.validCandles,
            sourceProvider: "YAHOO_FINANCE_4H_LIVE",
            lastScannedAtIso: new Date(nowMs).toISOString(),
          };
          updatedRows.push(row);
          params.existingRowsBySymbol.set(item.symbol, row);
        } else {
          failedSymbols.push(item.symbol);
          // Preserve last-known-good snapshot if one exists
          const existing = params.existingRowsBySymbol.get(item.symbol);
          if (existing) {
            const rechecked = classifyUniverseRowFreshness({
              candles: existing.candles,
              lastTimestampIso: existing.dataTimestampIso,
              referenceNowMs: nowMs,
            });
            params.existingRowsBySymbol.set(item.symbol, {
              ...existing,
              dataFreshness: rechecked.freshness,
            });
          }
        }
      };

      await Promise.all(
        Array.from({ length: workerCount }, async () => {
          while (sliceIdx < slice.length) {
            const idx = sliceIdx++;
            const item = slice[idx];
            if (item) await processItem(item);
          }
        })
      );

      // Advance staleCursor by the number of items from this batch that remained non-FRESH
      // so neither failing head-of-line items nor newly-FRESH items cause skipping or starvation.
      if (requestedPriority.length === 0) {
        const remainingStaleAfter = targetSymbols.filter((t) => {
          const ex = params.existingRowsBySymbol.get(t.symbol);
          return ex && ex.dataFreshness !== "FRESH";
        }).length;
        if (remainingStaleAfter > 0) {
          const stillNonFreshFromSlice = slice.filter((t) => {
            const ex = params.existingRowsBySymbol.get(t.symbol);
            return ex && ex.dataFreshness !== "FRESH";
          }).length;
          this.staleCursor =
            (this.staleCursor + stillNonFreshFromSlice) % remainingStaleAfter;
        } else {
          this.staleCursor = 0;
        }
      }

      const allAfter = Array.from(params.existingRowsBySymbol.values());
      const validCount = allAfter.filter(
        (r) => r.dataFreshness === "FRESH"
      ).length;
      const staleCount = allAfter.filter(
        (r) => r.dataFreshness === "STALE"
      ).length;
      const missingCount = Math.max(
        0,
        totalUniverseSize - validCount - staleCount
      );
      const evaluatedCount = allAfter.length;
      const scanCompletionPct =
        totalUniverseSize > 0
          ? Math.min(
              100,
              Math.round((evaluatedCount / totalUniverseSize) * 1000) / 10
            )
          : 0;
      const nowIso = new Date(nowMs).toISOString();

      const telemetry: Phase23UniverseTelemetry = {
        totalUniverseSize,
        totalSymbolsFetched: updatedRows.length,
        totalSymbolsEvaluated: evaluatedCount,
        validMarketDataCount: validCount,
        missingDataCount: missingCount,
        staleDataCount: staleCount,
        failedSymbolCount: failedSymbols.length,
        scanCompletionPct,
        dataStatus:
          evaluatedCount === 0
            ? "UNAVAILABLE"
            : validCount === 0 && staleCount > 0
            ? "STALE"
            : failedSymbols.length > 0 || scanCompletionPct < 100
            ? "PARTIAL"
            : "READY",
        dataSource: `${universeSource}+YAHOO_FINANCE_4H`,
        lastSuccessfulScanAtIso:
          updatedRows.length > 0 ? nowIso : allAfter[0]?.lastScannedAtIso ?? null,
        lastSuccessfulUniverseUpdateAtIso: nowIso,
        lastError:
          failedSymbols.length > 0
            ? `${failedSymbols.length}/${slice.length} symbol(s) failed refresh (${lastError ?? "provider error"}); last-known-good data preserved.`
            : null,
      };

      if (updatedRows.length > 0) {
        await this.persistRowsToSupabase({ rows: updatedRows, telemetry });
      }

      return {
        executed: true,
        updatedRows,
        failedSymbols,
        telemetry,
      };
    } finally {
      this.isRefreshLocked = false;
    }
  }

  /**
   * Starts a single guarded background refresh scheduler (used by Render server.ts).
   */
  public startBackgroundRefreshScheduler(params: {
    onBatchRefreshed: (rows: PersistedUniverseStockRow[], telemetry: Phase23UniverseTelemetry) => void | Promise<void>;
    onPriority15mCycle?: () => void | Promise<void>;
    getExistingRowsBySymbol: () => Map<string, PersistedUniverseStockRow>;
    intervalMs?: number;
    batchSize?: number;
  }): boolean {
    if (this.schedulerTimer !== null) {
      return false;
    }
    const interval = Math.max(15_000, params.intervalMs ?? 120_000);
    this.schedulerTimer = setInterval(() => {
      const session = evaluateNseMarketSession(new Date());
      // Run during active market, if universe is incomplete, or if stale snapshots remain
      const existing = params.getExistingRowsBySymbol();
      const staleCount = Array.from(existing.values()).filter(
        (r) => r.dataFreshness !== "FRESH"
      ).length;
      if (!session.isMarketOpen && existing.size >= 2000 && staleCount === 0) {
        return;
      }
      if (params.onPriority15mCycle && !this.isPriority15mLocked) {
        this.isPriority15mLocked = true;
        void Promise.resolve(params.onPriority15mCycle())
          .catch(() => undefined)
          .finally(() => {
            this.isPriority15mLocked = false;
          });
      }
      void this.refreshUniverseBatch({
        existingRowsBySymbol: existing,
        batchSize: params.batchSize ?? 25,
      }).then(async (res) => {
        if (res.executed && res.updatedRows.length > 0) {
          await params.onBatchRefreshed(res.updatedRows, res.telemetry);
        }
      });
    }, interval);
    this.schedulerTimer.unref?.();
    return true;
  }

  public stopBackgroundRefreshScheduler(): void {
    if (this.schedulerTimer !== null) {
      clearInterval(this.schedulerTimer);
      this.schedulerTimer = null;
    }
  }

  public getRefreshCursorState(): {
    staleCursor: number;
    refreshCursor: number;
    isRefreshLocked: boolean;
    schedulerRunning: boolean;
  } {
    return {
      staleCursor: this.staleCursor,
      refreshCursor: this.refreshCursor,
      isRefreshLocked: this.isRefreshLocked,
      schedulerRunning: this.schedulerTimer !== null,
    };
  }
}

export const aiUniverseProductionService = new AIUniverseProductionService();
