import fs from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it } from "vitest";
import {
  handleVisibleQuotesPost,
  MAX_VISIBLE_QUOTE_SYMBOLS,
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

function makeYahooDelayedOutput(
  symbol: string,
  ltp: number,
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
      previousClose: ltp - 1,
      open: ltp - 0.5,
      high: ltp + 1,
      low: ltp - 1,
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

describe("Phase 26.2.80 — Visible-Cards Auto-Refresh & /api/ai/visible-quotes (9 Tests)", () => {
  beforeEach(() => {
    resetVisibleQuotesRateLimiterForTests();
  });

  it("1. Rejects unauthenticated requests with 401", async () => {
    const res = await handleVisibleQuotesPost(makeReq({ symbols: ["INFY"] }, ""));
    expect(res.status).toBe(401);
  });

  it("2. Rejects empty symbols list with 400", async () => {
    const res = await handleVisibleQuotesPost(makeReq({ symbols: [] }), {
      verifyToken: async () => "user-1",
      checkApproved: async () => true,
    });
    expect(res.status).toBe(400);
  });

  it("3. Caps symbol batch at maximum 20 symbols", async () => {
    const nowMs = Date.parse("2026-12-09T04:00:00.000Z");
    const symbols = Array.from({ length: 30 }, (_, i) => `SYM${i + 1}`);
    const fetched: string[] = [];
    const engine = new NseMarketDataRefreshEngine({
      config: { minRequestSpacingMs: 0, maxRetries: 0 },
      fetcher: async (sym) => {
        fetched.push(sym);
        return makeYahooDelayedOutput(sym, 100, 95, nowMs);
      },
    });

    const res = await handleVisibleQuotesPost(makeReq({ symbols }), {
      verifyToken: async () => "user-1",
      checkApproved: async () => true,
      refreshEngine: engine,
      minCooldownMs: 0,
      nowMs,
    });
    const json = (await res.json()) as {
      ok: boolean;
      count: number;
      maxSymbols: number;
    };
    expect(res.status).toBe(200);
    expect(json.ok).toBe(true);
    expect(json.count).toBe(MAX_VISIBLE_QUOTE_SYMBOLS);
    expect(fetched.length).toBe(20);
  });

  it("4. Preserves DELAYED status and separates ltp from candleClose", async () => {
    const nowMs = Date.parse("2026-12-09T04:00:00.000Z");
    const engine = new NseMarketDataRefreshEngine({
      config: { minRequestSpacingMs: 0, maxRetries: 0 },
      fetcher: async (sym) => makeYahooDelayedOutput(sym, 244.5, 239.0, nowMs),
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
        symbol: string;
        ltp: number | null;
        candleClose: number | null;
        priceStatus: string;
      }>;
    };
    expect(json.quotes[0].symbol).toBe("JAYAGROGN");
    expect(json.quotes[0].ltp).toBe(244.5);
    expect(json.quotes[0].candleClose).toBe(239.0);
    expect(json.quotes[0].priceStatus).toBe("DELAYED");
  });

  it("5. Never substitutes candleClose for ltp when quote is UNAVAILABLE", async () => {
    const nowMs = Date.parse("2026-12-09T04:00:00.000Z");
    const candleIso = new Date(nowMs - 4 * 3600_000).toISOString();
    const engine = new NseMarketDataRefreshEngine({
      config: { minRequestSpacingMs: 0, maxRetries: 0 },
      fetcher: async (sym) => ({
        candles: [
          {
            timestampIso: candleIso,
            open: 235,
            high: 241,
            low: 234,
            close: 238,
            volume: 1000,
          },
        ],
        currentPrice: null,
        lastTimestampIso: candleIso,
        canonicalQuote: {
          symbol: sym,
          ltp: null,
          previousClose: null,
          open: null,
          high: null,
          low: null,
          volume: null,
          quoteTimestampIso: null,
          retrievedAtIso: new Date(nowMs).toISOString(),
          provider: "YAHOO_FINANCE",
          status: "UNAVAILABLE",
          isFresh: false,
          staleReason: "No live price",
        },
      }),
    });

    const res = await handleVisibleQuotesPost(
      makeReq({ symbols: ["INFY"] }),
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
        candleClose: number | null;
        priceStatus: string;
      }>;
    };
    expect(json.quotes[0].ltp).toBeNull();
    expect(json.quotes[0].candleClose).toBe(238);
    expect(json.quotes[0].priceStatus).toBe("UNAVAILABLE");
  });

  it("6. Enforces per-user cooldown rate limit with 429", async () => {
    const nowMs = Date.parse("2026-12-09T04:00:00.000Z");
    const engine = new NseMarketDataRefreshEngine({
      config: { minRequestSpacingMs: 0, maxRetries: 0 },
      fetcher: async (sym) => makeYahooDelayedOutput(sym, 500, 495, nowMs),
    });

    const first = await handleVisibleQuotesPost(makeReq({ symbols: ["TCS"] }), {
      verifyToken: async () => "user-rl",
      checkApproved: async () => true,
      refreshEngine: engine,
      minCooldownMs: 5_000,
      nowMs,
    });
    expect(first.status).toBe(200);

    const second = await handleVisibleQuotesPost(makeReq({ symbols: ["TCS"] }), {
      verifyToken: async () => "user-rl",
      checkApproved: async () => true,
      refreshEngine: engine,
      minCooldownMs: 5_000,
      nowMs: nowMs + 1_000,
    });
    expect(second.status).toBe(429);
  });

  it("7. Prevents overlapping requests for the same user with 429", async () => {
    const nowMs = Date.parse("2026-12-09T04:00:00.000Z");
    let releaseFetch!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseFetch = resolve;
    });
    const engine = new NseMarketDataRefreshEngine({
      config: { minRequestSpacingMs: 0, maxRetries: 0 },
      fetcher: async (sym) => {
        await gate;
        return makeYahooDelayedOutput(sym, 500, 495, nowMs);
      },
    });

    const p1 = handleVisibleQuotesPost(makeReq({ symbols: ["TCS"] }), {
      verifyToken: async () => "user-ov",
      checkApproved: async () => true,
      refreshEngine: engine,
      minCooldownMs: 0,
      nowMs,
    });
    await new Promise((r) => setTimeout(r, 15));
    const p2 = await handleVisibleQuotesPost(makeReq({ symbols: ["TCS"] }), {
      verifyToken: async () => "user-ov",
      checkApproved: async () => true,
      refreshEngine: engine,
      minCooldownMs: 0,
      nowMs,
    });
    expect(p2.status).toBe(429);
    releaseFetch();
    const r1 = await p1;
    expect(r1.status).toBe(200);
  });

  it("8. Route has zero paper-trading or breakout-evaluation invocations", () => {
    const routeSrc = fs.readFileSync(
      path.resolve(__dirname, "../../../../app/api/ai/visible-quotes/route.ts"),
      "utf8"
    );
    expect(routeSrc).not.toContain("automatedBreakoutPaperTradingEngine");
    expect(routeSrc).not.toContain("evaluatePersistedUniverseRowsAsync");
    expect(routeSrc).not.toContain("create_paper_trade");
  });

  it("9. Frontend dashboard polls max 20 visible cards every 15s, stops when hidden, and retains stale prices on error", () => {
    const uiSrc = fs.readFileSync(
      path.resolve(
        __dirname,
        "../../../../components/ai/breakout-scanner/AIStockPatternAndPaperTradeDashboard.tsx"
      ),
      "utf8"
    );
    expect(uiSrc).toContain("/api/ai/visible-quotes");
    expect(uiSrc).toContain("filteredStockCards.slice(0, 20)");
    expect(uiSrc).toContain("useState<number>(15)");
    expect(uiSrc).toContain("visibilitychange");
    expect(uiSrc).toContain("visibleQuoteInFlightRef");
    expect(uiSrc).toContain("STALE (RETAINED)");
  });
});

