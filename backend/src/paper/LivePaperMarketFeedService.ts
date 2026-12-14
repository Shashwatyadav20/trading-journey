import {
  AutomatedBreakoutPaperTradingEngine,
  automatedBreakoutPaperTradingEngine as defaultAutoPaperEngine,
} from "./AutomatedBreakoutPaperTradingEngine";
import {
  buildCanonicalNseQuoteFromYahooMeta,
  type YahooMetaLike,
} from "../market/canonicalNsePrice";
import {
  normalizeNseSymbol,
  type CanonicalNsePriceQuote,
} from "../../../lib/market/canonicalPriceTypes";

export interface LiveIntradayPricePoint {
  timestampIso: string;
  price: number;
}

export interface LiveQuoteFetchResult {
  symbol: string;
  price: number;
  timestampIso: string;
  intradayPoints: LiveIntradayPricePoint[];
  source: string;
  canonicalQuote?: CanonicalNsePriceQuote;
}

export type LivePaperQuoteFetcher = (
  symbol: string
) => Promise<LiveQuoteFetchResult>;

export async function fetchYahooLiveQuoteForNseSymbol(
  symbol: string,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 6000
): Promise<LiveQuoteFetchResult> {
  const clean = symbol.trim().toUpperCase().replace(/\.NS$/i, "");
  const yahooSym = encodeURIComponent(`${clean}.NS`);
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${yahooSym}?range=1d&interval=5m&includePrePost=false`;

  const res = await fetchImpl(url, {
    headers: {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
      Accept: "application/json",
    },
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!res.ok) {
    throw new Error(`Yahoo Finance HTTP ${res.status} for ${clean}`);
  }

  const json = (await res.json()) as {
    chart?: {
      result?: Array<{
        meta?: YahooMetaLike;
        timestamp?: number[];
        indicators?: {
          quote?: Array<{
            close?: Array<number | null>;
          }>;
        };
      }>;
    };
  };

  const result = json?.chart?.result?.[0];
  const timestamps = result?.timestamp ?? [];
  const closes = result?.indicators?.quote?.[0]?.close ?? [];
  const intradayPoints: LiveIntradayPricePoint[] = [];

  for (let i = 0; i < timestamps.length; i++) {
    const tSec = timestamps[i];
    const c = closes[i];
    if (
      typeof tSec === "number" &&
      typeof c === "number" &&
      Number.isFinite(c) &&
      c > 0
    ) {
      intradayPoints.push({
        timestampIso: new Date(tSec * 1000).toISOString(),
        price: Math.round(c * 100) / 100,
      });
    }
  }

  const lastBar = intradayPoints[intradayPoints.length - 1];
  const canonicalQuote = buildCanonicalNseQuoteFromYahooMeta({
    requestedSymbol: clean,
    meta: result?.meta,
    candleClose: lastBar?.price ?? null,
    candleTimestampIso: lastBar?.timestampIso ?? null,
    provider: "YAHOO_FINANCE_NSE",
  });

  if (
    canonicalQuote.status === "UNAVAILABLE" ||
    canonicalQuote.ltp === null ||
    !canonicalQuote.quoteTimestampIso
  ) {
    throw new Error(
      `No valid canonical live market price returned for ${clean}: ${
        canonicalQuote.rejectionReason ?? "UNAVAILABLE"
      }`
    );
  }

  const price = canonicalQuote.ltp;
  const timestampIso = canonicalQuote.quoteTimestampIso;

  // Append latest market price point if newer than last bar
  if (!lastBar || timestampIso > lastBar.timestampIso) {
    intradayPoints.push({ timestampIso, price });
  }

  return {
    symbol: clean,
    price,
    timestampIso,
    intradayPoints: intradayPoints.slice(-120),
    source: canonicalQuote.provider,
    canonicalQuote,
  };
}

export class LivePaperMarketFeedService {
  private readonly autoPaperEngine: AutomatedBreakoutPaperTradingEngine;
  private readonly quoteFetcher: LivePaperQuoteFetcher;
  private readonly intradaySeriesBySymbol = new Map<
    string,
    LiveIntradayPricePoint[]
  >();
  private readonly lastFetchAtMsBySymbol = new Map<string, number>();
  private isSyncing = false;
  private monitorTimer: NodeJS.Timeout | null = null;
  private connectionStatus: "CONNECTED" | "RECONNECTING" | "DISCONNECTED" =
    "CONNECTED";
  private lastError: string | null = null;
  private lastSyncAtIso: string | null = null;

  constructor(deps?: {
    autoPaperEngine?: AutomatedBreakoutPaperTradingEngine;
    quoteFetcher?: LivePaperQuoteFetcher;
  }) {
    this.autoPaperEngine = deps?.autoPaperEngine ?? defaultAutoPaperEngine;
    this.quoteFetcher =
      deps?.quoteFetcher ??
      ((symbol) => fetchYahooLiveQuoteForNseSymbol(symbol, fetch, 6000));
  }

  public getSubscribedSymbols(): string[] {
    const open = this.autoPaperEngine.getEnrichedOpenPositions();
    const unique = new Set<string>();
    for (const p of open) {
      const clean = normalizeNseSymbol(p.symbol);
      if (clean) unique.add(clean);
    }
    return Array.from(unique);
  }

  public getIntradaySeriesMap(): Record<string, LiveIntradayPricePoint[]> {
    const out: Record<string, LiveIntradayPricePoint[]> = {};
    for (const [sym, pts] of this.intradaySeriesBySymbol.entries()) {
      out[sym] = [...pts];
    }
    return out;
  }

  public getFeedStatus() {
    return {
      connectionStatus: this.connectionStatus,
      subscribedSymbols: this.getSubscribedSymbols(),
      lastSyncAtIso: this.lastSyncAtIso,
      lastError: this.lastError,
    };
  }

  /**
   * Refreshes live prices for all unique open position symbols without duplicate subscriptions.
   * Recalculates P&L and triggers SL/TP exits automatically via PaperTradingOperationsEngine.
   */
  public async syncOpenPositionsLivePrices(options?: {
    minIntervalMs?: number;
    referenceNowIso?: string;
  }): Promise<{
    syncedSymbols: string[];
    failedSymbols: string[];
    exitedTradeIds: string[];
    connectionStatus: "CONNECTED" | "RECONNECTING" | "DISCONNECTED";
  }> {
    const symbols = this.getSubscribedSymbols();
    if (symbols.length === 0) {
      this.connectionStatus = "CONNECTED";
      this.lastError = null;
      return {
        syncedSymbols: [],
        failedSymbols: [],
        exitedTradeIds: [],
        connectionStatus: this.connectionStatus,
      };
    }

    if (this.isSyncing) {
      return {
        syncedSymbols: [],
        failedSymbols: [],
        exitedTradeIds: [],
        connectionStatus: this.connectionStatus,
      };
    }

    const minIntervalMs = options?.minIntervalMs ?? 3000;
    const nowMs = options?.referenceNowIso
      ? Date.parse(options.referenceNowIso)
      : Date.now();
    const nowIso = options?.referenceNowIso ?? new Date(nowMs).toISOString();

    this.isSyncing = true;
    const syncedSymbols: string[] = [];
    const failedSymbols: string[] = [];
    const exitedTradeIds: string[] = [];

    try {
      for (const sym of symbols) {
        const prevFetch = this.lastFetchAtMsBySymbol.get(sym) ?? 0;
        if (nowMs - prevFetch < minIntervalMs) {
          continue;
        }
        this.lastFetchAtMsBySymbol.set(sym, nowMs);

        try {
          const quote = await this.quoteFetcher(sym);
          if (!Number.isFinite(quote.price) || quote.price <= 0) {
            throw new Error(`Invalid live price ${String(quote.price)} for ${sym}`);
          }

          if (quote.intradayPoints.length > 0) {
            this.intradaySeriesBySymbol.set(sym, quote.intradayPoints);
          } else {
            const existingPts = this.intradaySeriesBySymbol.get(sym) ?? [];
            const nextPts = [
              ...existingPts,
              { timestampIso: quote.timestampIso, price: quote.price },
            ].slice(-120);
            this.intradaySeriesBySymbol.set(sym, nextPts);
          }

          const monitorRes =
            await this.autoPaperEngine.monitorPositionMarketUpdateAsync({
              symbol: sym,
              price: quote.price,
              timestampIso: quote.timestampIso,
              referenceNowIso: nowIso,
              exchange: "NSE",
              provider: quote.canonicalQuote?.provider ?? quote.source,
              canonicalStatus: quote.canonicalQuote?.status,
            });
          syncedSymbols.push(sym);
          for (const closed of monitorRes.newlyClosedJournals ?? []) {
            exitedTradeIds.push(closed.tradeId);
          }
        } catch (err: unknown) {
          failedSymbols.push(sym);
          this.lastError =
            err instanceof Error ? err.message : `Live price fetch failed for ${sym}`;
          this.autoPaperEngine.reportMarketDataInterruption({
            issueType: "MARKET_DATA_DISCONNECT",
            symbol: sym,
            detail: this.lastError,
            nowIso,
          });
        }
      }

      if (syncedSymbols.length > 0) {
        await this.autoPaperEngine.flushPendingTelegramAlerts();
        this.lastSyncAtIso = nowIso;
      }

      if (failedSymbols.length === symbols.length && symbols.length > 0) {
        this.connectionStatus = "DISCONNECTED";
      } else if (failedSymbols.length > 0) {
        this.connectionStatus = "RECONNECTING";
      } else if (syncedSymbols.length > 0) {
        this.connectionStatus = "CONNECTED";
        this.lastError = null;
      }

      return {
        syncedSymbols,
        failedSymbols,
        exitedTradeIds,
        connectionStatus: this.connectionStatus,
      };
    } finally {
      this.isSyncing = false;
    }
  }

  public startBackgroundMonitor(intervalMs = 15_000): boolean {
    if (this.monitorTimer !== null) return false;
    const interval = Math.max(5000, intervalMs);
    this.monitorTimer = setInterval(() => {
      if (this.getSubscribedSymbols().length === 0) return;
      void this.syncOpenPositionsLivePrices({ minIntervalMs: 4000 });
    }, interval);
    this.monitorTimer.unref?.();
    return true;
  }

  public stopBackgroundMonitor(): void {
    if (this.monitorTimer !== null) {
      clearInterval(this.monitorTimer);
      this.monitorTimer = null;
    }
  }

  public isBackgroundMonitorRunning(): boolean {
    return this.monitorTimer !== null;
  }
}

export const livePaperMarketFeedService = new LivePaperMarketFeedService();
