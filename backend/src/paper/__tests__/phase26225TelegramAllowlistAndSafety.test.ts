import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  evaluateTelegramAlertEligibility,
  sendTelegramMessage,
} from "../../alerts/telegram/TelegramClient";

describe("Phase 26.2.25 — Central Telegram AI Stock Swing Allowlist & Exclusions", () => {
  const origToken = process.env.TELEGRAM_BOT_TOKEN;
  const origChat = process.env.TELEGRAM_CHAT_ID;
  const origFetch = globalThis.fetch;

  beforeEach(() => {
    process.env.TELEGRAM_BOT_TOKEN = "test-bot-token";
    process.env.TELEGRAM_CHAT_ID = "test-chat-id";
  });

  afterEach(() => {
    if (origToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = origToken;
    if (origChat === undefined) delete process.env.TELEGRAM_CHAT_ID;
    else process.env.TELEGRAM_CHAT_ID = origChat;
    globalThis.fetch = origFetch;
  });

  it("1. Allows persisted AI Stock Swing Trading NSE equity alerts (e.g. ADOR, POWERMECH, RENUKA)", async () => {
    const fetchSpy = vi.fn(async () =>
      new Response(JSON.stringify({ ok: true }), { status: 200 })
    );
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    const res = await sendTelegramMessage("🟢 PAPER TRADE OPENED\nStock: ADOR", {
      source: "AI_STOCK_SWING_PAPER",
      strategy: "AI Stock Swing Trading",
      symbol: "ADOR",
      persistedTradeId: "P13-PAPER-ADOR-2D86BD7E",
      eventType: "PAPER_TRADE_OPENED",
    });

    expect(res.sent).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("2. Explicitly excludes XAUUSD / Gold even if caller claims AI Stock Swing", async () => {
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    const r1 = await sendTelegramMessage("Touch alert XAU/USD", {
      source: "AI_STOCK_SWING_PAPER",
      strategy: "AI Stock Swing Trading",
      symbol: "XAUUSD",
      persistedTradeId: "T-1",
      eventType: "PAPER_TRADE_OPENED",
    });
    expect(r1.sent).toBe(false);
    expect(r1.blocked).toBe(true);

    const r2 = evaluateTelegramAlertEligibility("GOLD breakout", {
      source: "AI_STOCK_SWING_PAPER",
      strategy: "AI Stock Swing Trading",
      symbol: "GOLD",
      persistedTradeId: "T-2",
      eventType: "PAPER_TRADE_OPENED",
    });
    expect(r2.allowed).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("3. Explicitly excludes BTC / Bitcoin, ETH / Ethereum, and crypto pairs", async () => {
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    for (const sym of ["BTC", "BTCUSD", "BTC/USD", "ETH", "ETHUSD", "SOL", "DOGEUSDT"]) {
      const res = await sendTelegramMessage(`Alert for ${sym}`, {
        source: "AI_STOCK_SWING_PAPER",
        strategy: "AI Stock Swing Trading",
        symbol: sym,
        persistedTradeId: "T-CRYPTO",
        eventType: "PAPER_TRADE_OPENED",
      });
      expect(res.sent).toBe(false);
      expect(res.blocked).toBe(true);
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("4. Explicitly excludes Forex pairs and Index/F&O instruments", async () => {
    for (const sym of ["EUR/USD", "GBPUSD", "USD/JPY", "NIFTY", "BANKNIFTY", "RELIANCEFUT"]) {
      const check = evaluateTelegramAlertEligibility(`Signal on ${sym}`, {
        source: "AI_STOCK_SWING_PAPER",
        strategy: "AI Stock Swing Trading",
        symbol: sym,
        persistedTradeId: "T-FX",
        eventType: "PAPER_TRADE_OPENED",
      });
      expect(check.allowed).toBe(false);
    }
  });

  it("5. Rejects alerts missing AI Stock Swing context, unknown strategy, or missing persistedTradeId", async () => {
    const noCtx = await sendTelegramMessage("Bare message without context");
    expect(noCtx.sent).toBe(false);
    expect(noCtx.blocked).toBe(true);

    const noTrade = evaluateTelegramAlertEligibility("Shortlisted stock ADOR", {
      source: "AI_STOCK_SWING_PAPER",
      strategy: "AI Stock Swing Trading",
      symbol: "ADOR",
      persistedTradeId: "",
      eventType: "PAPER_TRADE_OPENED",
    });
    expect(noTrade.allowed).toBe(false);

    const wrongStrategy = evaluateTelegramAlertEligibility("Intraday signal ADOR", {
      source: "AI_STOCK_SWING_PAPER",
      strategy: "SCALP_CRYPTO",
      symbol: "ADOR",
      persistedTradeId: "T-1",
      eventType: "PAPER_TRADE_OPENED",
    });
    expect(wrongStrategy.allowed).toBe(false);
  });

  it("6. Handles Telegram HTTP/network failure safely without throwing", async () => {
    globalThis.fetch = vi.fn(async () =>
      new Response(JSON.stringify({ ok: false, description: "Unauthorized" }), { status: 401 })
    ) as unknown as typeof fetch;

    const res = await sendTelegramMessage("🟢 PAPER TRADE OPENED\nStock: ADOR", {
      source: "AI_STOCK_SWING_PAPER",
      strategy: "AI Stock Swing Trading",
      symbol: "ADOR",
      persistedTradeId: "P13-PAPER-ADOR-2D86BD7E",
      eventType: "PAPER_TRADE_OPENED",
    });
    expect(res.sent).toBe(false);
    expect(res.blocked).toBeUndefined();
    expect(res.error).toContain("401");
    expect(res.error).toContain("Unauthorized");
  });

  it("7. Sends plain text without Markdown parse_mode so underscores like PAPER_TRADING_ONLY never fail Telegram entity parsing", async () => {
    let capturedBody: Record<string, unknown> = {};
    globalThis.fetch = vi.fn(async (_url: string | URL, init?: RequestInit) => {
      capturedBody = JSON.parse(String(init?.body ?? "{}"));
      return new Response(JSON.stringify({ ok: true, result: { message_id: 42 } }), { status: 200 });
    }) as unknown as typeof fetch;

    const res = await sendTelegramMessage(
      "[TEST] AI Stock Swing Paper Trading Connectivity Check\nStatus: PAPER_TRADING_ONLY (LIVE_TRADING=false)",
      {
        source: "CONTROLLED_TEST",
        strategy: "AI Stock Swing Trading",
        symbol: "ADOR",
        persistedTradeId: "TEST-CONNECTIVITY-ONLY",
        eventType: "CONTROLLED_TEST_EVENT",
      }
    );
    expect(res.sent).toBe(true);
    expect(capturedBody.parse_mode).toBeUndefined();
  });
});
