import { NextRequest, NextResponse } from "next/server";
import {
  getSingletonNseMarketDataRefreshEngine,
  type NseMarketDataRefreshEngine,
  type RefreshSingleSymbolResult,
} from "../../../../backend/src/market/NseMarketDataRefreshEngine";
import {
  normalizeNseSymbol,
  type CanonicalPriceStatus,
} from "../../../../lib/market/canonicalPriceTypes";
import {
  authErrorToResponse,
  verifyNextApiAuth,
  type VerifyNextApiDeps,
} from "../../../../lib/auth/verifyNextApiAuth";

export const dynamic = "force-dynamic";

export const MAX_VISIBLE_QUOTE_SYMBOLS = 20;
export const DEFAULT_VISIBLE_QUOTE_MIN_COOLDOWN_MS = 5_000;
export const MAX_COOLDOWN_MAP_ENTRIES = 1_000;

const inFlightUsers = new Set<string>();
const lastRequestMsByUser = new Map<string, number>();

function pruneCooldownMap(nowMs: number, minCooldownMs: number): void {
  const ttlMs = Math.max(minCooldownMs * 2, 30_000);
  for (const [uid, ts] of lastRequestMsByUser.entries()) {
    if (nowMs - ts >= ttlMs) {
      lastRequestMsByUser.delete(uid);
    }
  }
  while (lastRequestMsByUser.size >= MAX_COOLDOWN_MAP_ENTRIES) {
    const oldestKey = lastRequestMsByUser.keys().next().value;
    if (!oldestKey) break;
    lastRequestMsByUser.delete(oldestKey);
  }
}

export interface VisibleQuoteItem {
  symbol: string;
  ltp: number | null;
  dailyChangePct: number | null;
  candleClose: number | null;
  priceStatus: CanonicalPriceStatus;
  dataFreshness: "FRESH" | "STALE" | "DATA_INVALID";
  quoteTimestampIso: string | null;
  retrievedAtIso: string;
  provider: string;
  preservedPreviousOnError: boolean;
  error: string | null;
}

export interface VisibleQuotesRouteDeps extends VerifyNextApiDeps {
  refreshEngine?: Pick<NseMarketDataRefreshEngine, "refreshSingleSymbolAsync">;
  minCooldownMs?: number;
  nowMs?: number;
}

export function resetVisibleQuotesRateLimiterForTests(): void {
  inFlightUsers.clear();
  lastRequestMsByUser.clear();
}

export async function handleVisibleQuotesPost(
  req: NextRequest,
  deps?: VisibleQuotesRouteDeps
) {
  let userIdForCleanup: string | null = null;
  try {
    const authUser = await verifyNextApiAuth(req, deps);
    userIdForCleanup = authUser.userId;

    const body = (await req.json().catch(() => ({}))) as {
      symbols?: unknown;
    };
    const rawList = Array.isArray(body.symbols) ? body.symbols : [];
    const symbols = Array.from(
      new Set(
        rawList
          .map((s) => (typeof s === "string" ? normalizeNseSymbol(s) : ""))
          .filter(Boolean)
      )
    ).slice(0, MAX_VISIBLE_QUOTE_SYMBOLS);

    if (symbols.length === 0) {
      return NextResponse.json(
        { ok: false, error: "At least one valid NSE symbol is required" },
        { status: 400 }
      );
    }

    if (inFlightUsers.has(authUser.userId)) {
      return NextResponse.json(
        { ok: false, error: "Visible quote refresh already in progress" },
        { status: 429 }
      );
    }

    const nowMs = deps?.nowMs ?? Date.now();
    const minCooldownMs =
      deps?.minCooldownMs ?? DEFAULT_VISIBLE_QUOTE_MIN_COOLDOWN_MS;
    pruneCooldownMap(nowMs, minCooldownMs);
    const prevMs = lastRequestMsByUser.get(authUser.userId) ?? 0;
    if (minCooldownMs > 0 && prevMs > 0 && nowMs - prevMs < minCooldownMs) {
      return NextResponse.json(
        {
          ok: false,
          error: "Visible quote refresh rate limit exceeded",
          retryAfterMs: minCooldownMs - (nowMs - prevMs),
        },
        { status: 429 }
      );
    }

    inFlightUsers.add(authUser.userId);
    lastRequestMsByUser.set(authUser.userId, nowMs);

    const refreshEngine =
      deps?.refreshEngine ?? getSingletonNseMarketDataRefreshEngine();

    const quotes: VisibleQuoteItem[] = [];
    // Process in bounded batches of 3 respecting NseMarketDataRefreshEngine rate limits
    for (let i = 0; i < symbols.length; i += 3) {
      const chunk = symbols.slice(i, i + 3);
      const results: RefreshSingleSymbolResult[] = await Promise.all(
        chunk.map((sym) =>
          refreshEngine.refreshSingleSymbolAsync(sym, nowMs, {
            deferBatchPersist: false,
          })
        )
      );
      for (const res of results) {
        const validQuoteLtp =
          res.quote &&
          res.quote.ltp !== null &&
          Number.isFinite(res.quote.ltp) &&
          res.quote.ltp > 0 &&
          res.quote.status !== "UNAVAILABLE"
            ? res.quote.ltp
            : null;
        // Never substitute historical candle close for current LTP
        const ltp =
          validQuoteLtp ??
          (res.preservedPreviousOnError
            ? res.snapshot?.currentPrice ?? null
            : null);

        const prevClose = (res.quote as { previousClose?: number | null } | null)
          ?.previousClose;
        const dailyChangePct =
          validQuoteLtp !== null &&
          prevClose !== null &&
          prevClose !== undefined &&
          Number.isFinite(prevClose) &&
          prevClose > 0
            ? Math.round(((validQuoteLtp - prevClose) / prevClose) * 10_000) /
              100
            : null;

        quotes.push({
          symbol: res.symbol,
          ltp,
          dailyChangePct,
          candleClose: res.latestCompleted4hCandle?.close ?? null,
          priceStatus: res.meta.priceStatus,
          dataFreshness: res.meta.dataFreshness,
          quoteTimestampIso: res.meta.lastQuoteTimestampIso,
          retrievedAtIso: res.retrievedAtIso,
          provider:
            res.quote?.provider ??
            res.snapshot?.sourceProvider ??
            "YAHOO_FINANCE",
          preservedPreviousOnError: res.preservedPreviousOnError,
          error: res.meta.lastError,
        });
      }
    }

    return NextResponse.json({
      ok: true,
      readOnlyQuoteRefresh: true,
      count: quotes.length,
      maxSymbols: MAX_VISIBLE_QUOTE_SYMBOLS,
      retrievedAtIso: new Date(nowMs).toISOString(),
      quotes,
    });
  } catch (err: unknown) {
    const authRes = authErrorToResponse(err);
    if (authRes) return authRes;
    const message =
      err instanceof Error ? err.message : "Failed to refresh visible quotes";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  } finally {
    if (userIdForCleanup) {
      inFlightUsers.delete(userIdForCleanup);
    }
  }
}

export async function POST(req: NextRequest) {
  return handleVisibleQuotesPost(req);
}

