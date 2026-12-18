import { NextRequest, NextResponse } from "next/server";
import {
  isTelegramConfigured,
  sendTelegramMessage,
} from "../../../../../backend/src/alerts/telegram/TelegramClient";
import { automatedBreakoutPaperTradingEngine } from "../../../../../backend/src/paper/AutomatedBreakoutPaperTradingEngine";
import {
  authErrorToResponse,
  verifyNextApiAuth,
} from "../../../../../lib/auth/verifyNextApiAuth";

export const dynamic = "force-dynamic";

function resolveBackendBaseUrl(): string {
  return (
    process.env.BACKEND_API_URL ||
    process.env.NEXT_PUBLIC_BACKEND_URL ||
    "https://trading-journeyy-backend.onrender.com"
  ).replace(/\/+$/, "");
}

export async function POST(req: NextRequest) {
  try {
    await verifyNextApiAuth(req);
    const authHeader = req.headers.get("authorization") ?? "";
    const backendBase = resolveBackendBaseUrl();

    let renderError: string | null = null;
    try {
      const upstreamRes = await fetch(`${backendBase}/api/ai/telegram/test`, {
        method: "POST",
        headers: {
          Authorization: authHeader,
          "Content-Type": "application/json",
        },
        body: "{}",
        cache: "no-store",
        signal: AbortSignal.timeout(15_000),
      });
      const upstreamJson = (await upstreamRes.json().catch(() => null)) as Record<
        string,
        unknown
      > | null;
      if (upstreamJson) {
        const upstreamSent = Boolean(upstreamRes.ok && upstreamJson.sent);
        if (upstreamSent || !isTelegramConfigured()) {
          return NextResponse.json(upstreamJson, { status: upstreamRes.status });
        }
        renderError =
          typeof upstreamJson.error === "string"
            ? upstreamJson.error
            : `Render HTTP ${upstreamRes.status}`;
      }
    } catch (err) {
      renderError = err instanceof Error ? err.message : "Render unreachable";
    }

    await automatedBreakoutPaperTradingEngine.hydrateFromDurableStorageAsync();
    const nowIso = new Date().toISOString();
    const messageText = [
      `[TEST] AI Stock Swing Paper Trading Connectivity Check`,
      `Strategy: AI Stock Swing Trading`,
      `Source: Controlled Test (No Paper Trade Created or Modified)`,
      `Timestamp: ${nowIso}`,
      `Status: PAPER_TRADING_ONLY (LIVE_TRADING=false)`,
    ].join("\n");
    const result = await sendTelegramMessage(messageText, {
      source: "CONTROLLED_TEST",
      strategy: "AI Stock Swing Trading",
      symbol: "ADOR",
      persistedTradeId: "TEST-CONNECTIVITY-ONLY",
      eventType: "CONTROLLED_TEST_EVENT",
    });
    automatedBreakoutPaperTradingEngine.recordExternalTelegramDelivery({
      symbol: "ADOR",
      eventType: "CONTROLLED_TEST_EVENT",
      messageText,
      sent: result.sent,
      error: result.error ?? result.reason ?? null,
      nowIso,
    });
    await automatedBreakoutPaperTradingEngine.flushPersistenceAsync();
    return NextResponse.json(
      {
        ok: result.sent,
        configured: isTelegramConfigured(),
        sent: result.sent,
        blocked: Boolean(result.blocked),
        reason: result.reason ?? null,
        error: result.error ?? null,
        deliveredVia: renderError ? "vercel_fallback" : "local",
        renderError,
        telegramStatus:
          automatedBreakoutPaperTradingEngine.getTelegramStatusSummary(),
        noTradeCreated: true,
      },
      { status: result.sent ? 200 : result.blocked ? 403 : 503 }
    );
  } catch (err) {
    const authResp = authErrorToResponse(err);
    if (authResp) return authResp;
    return NextResponse.json(
      {
        ok: false,
        sent: false,
        error:
          err instanceof Error ? err.message : "Telegram test alert failed",
      },
      { status: 500 }
    );
  }
}

