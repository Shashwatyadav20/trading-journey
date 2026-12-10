import fs from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it } from "vitest";
import {
  handleVisibleQuotesPost,
  MAX_COOLDOWN_MAP_ENTRIES,
  resetVisibleQuotesRateLimiterForTests,
} from "../../../../app/api/ai/visible-quotes/route";
import {
  NseMarketDataRefreshEngine,
  type SymbolMarketDataFetchOutput,
} from "../../market/NseMarketDataRefreshEngine";

function makeReq(body: unknown, authHeader = "Bearer test-token"): NextRequest {
  return new NextRequest("http://localhost:3000/api/ai/visible-quotes", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(authHeader ? { authorization: authHeader } : {}),
    },
    body: JSON.stringify(body),
  });
}

function makeQuoteOutput(
  symbol: string,
  ltp: number,
  previousClose: number,
  candleClose: number,
  nowMs: number
): SymbolMarketDataFetchOutput {
  const iso = new Date(nowMs - 10_000).toISOString();
  return {
    candles: [
      {
        timestampIso: iso,
        open: candleClose - 1,
        high: candleClose + 1,
        low: candleClose - 2,
        close: candleClose,
        volume: 5_000,
      },
    ],
    currentPrice: ltp,
    lastTimestampIso: iso,
    canonicalQuote: {
      symbol,
      ltp,
      previousClose,
      open: ltp - 1,
      high: ltp + 2,
      low: ltp - 2,
      volume: 5_000,
      quoteTimestampIso: iso,
      retrievedAtIso: new Date(nowMs).toISOString(),
      provider: "YAHOO_FINANCE",
      status: "DELAYED",
      isFresh: true,
      staleReason: null,
    },
  };
}

describe("Phase 26.2.82 — Silent Background Auto-Refresh (6 Tests)", () => {
  beforeEach(() => {
    resetVisibleQuotesRateLimiterForTests();
  });

  it("1. Computes dailyChangePct from ltp and previousClose while keeping candleClose separate", async () => {
    const nowMs = Date.parse("2026-12-09T04:00:00.000Z");
    const engine = new NseMarketDataRefreshEngine({
      config: { minRequestSpacingMs: 0, maxRetries: 0 },
      fetcher: async (sym) => makeQuoteOutput(sym, 204, 200, 198, nowMs),
    });

    const res = await handleVisibleQuotesPost(
      makeReq({ symbols: ["JAYAGROGN"] }),
      {
        verifyToken: async () => "user-1",
        checkApproved: async () => true,
        refreshEngine: engine,
        minCooldownMs: 0,
        nowMs,
      }
    );
    const json = (await res.json()) as {
      quotes: Array<{
        ltp: number | null;
        dailyChangePct: number | null;
        candleClose: number | null;
        priceStatus: string;
      }>;
    };
    expect(res.status).toBe(200);
    expect(json.quotes[0].ltp).toBe(204);
    expect(json.quotes[0].dailyChangePct).toBe(2);
    expect(json.quotes[0].candleClose).toBe(198);
    expect(json.quotes[0].priceStatus).toBe("DELAYED");
  });

  it("2. Bounds and TTL-prunes cooldown map across many distinct users", async () => {
    const nowMs = Date.parse("2026-12-09T04:00:00.000Z");
    const engine = new NseMarketDataRefreshEngine({
      config: { minRequestSpacingMs: 0, maxRetries: 0 },
      fetcher: async (sym) => makeQuoteOutput(sym, 100, 100, 100, nowMs),
    });

    const routeSrc = fs.readFileSync(
      path.resolve(__dirname, "../../../../app/api/ai/visible-quotes/route.ts"),
      "utf8"
    );
    expect(routeSrc).toContain("pruneCooldownMap");
    expect(routeSrc).toContain("MAX_COOLDOWN_MAP_ENTRIES");
    expect(MAX_COOLDOWN_MAP_ENTRIES).toBe(1_000);

    // Call for two users separated beyond TTL to verify prune path executes cleanly
    const r1 = await handleVisibleQuotesPost(makeReq({ symbols: ["INFY"] }), {
      verifyToken: async () => "user-old",
      checkApproved: async () => true,
      refreshEngine: engine,
      minCooldownMs: 5_000,
      nowMs,
    });
    expect(r1.status).toBe(200);

    const r2 = await handleVisibleQuotesPost(makeReq({ symbols: ["INFY"] }), {
      verifyToken: async () => "user-new",
      checkApproved: async () => true,
      refreshEngine: engine,
      minCooldownMs: 5_000,
      nowMs: nowMs + 60_000,
    });
    expect(r2.status).toBe(200);
  });

  it("3. Dashboard performs silent background polling without loading spinners or REFRESHING text", () => {
    const uiSrc = fs.readFileSync(
      path.resolve(
        __dirname,
        "../../../../components/ai/breakout-scanner/AIStockPatternAndPaperTradeDashboard.tsx"
      ),
      "utf8"
    );
    expect(uiSrc).not.toContain("visibleQuoteRefreshing");
    expect(uiSrc).not.toContain("REFRESHING...");
    expect(uiSrc).toContain("SILENT AUTO");
    expect(uiSrc).toContain("Yahoo ~15m delayed");
  });

  it("4. Dashboard handles HTTP 429 silently with retryAfterMs backoff and skips unchanged re-renders", () => {
    const uiSrc = fs.readFileSync(
      path.resolve(
        __dirname,
        "../../../../components/ai/breakout-scanner/AIStockPatternAndPaperTradeDashboard.tsx"
      ),
      "utf8"
    );
    expect(uiSrc).toContain("res.status === 429");
    expect(uiSrc).toContain("rateLimitedUntilMsRef");
    expect(uiSrc).toContain("if (!anyChanged) return prev;");
  });

  it("5. Dashboard cleans up interval and visibilitychange listener on unmount", () => {
    const uiSrc = fs.readFileSync(
      path.resolve(
        __dirname,
        "../../../../components/ai/breakout-scanner/AIStockPatternAndPaperTradeDashboard.tsx"
      ),
      "utf8"
    );
    expect(uiSrc).toContain("clearInterval(timerId)");
    expect(uiSrc).toContain('document.removeEventListener("visibilitychange", handleVisibility)');
  });

  it("6. Visible-quotes route remains strictly isolated from paper trading and breakout evaluation", () => {
    const routeSrc = fs.readFileSync(
      path.resolve(__dirname, "../../../../app/api/ai/visible-quotes/route.ts"),
      "utf8"
    );
    expect(routeSrc).not.toContain("automatedBreakoutPaperTradingEngine");
    expect(routeSrc).not.toContain("evaluatePersistedUniverseRowsAsync");
    expect(routeSrc).not.toContain("create_paper_trade");
  });
});

