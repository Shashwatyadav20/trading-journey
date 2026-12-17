import { NextRequest, NextResponse } from "next/server";
import { isTelegramConfigured } from "../../../../../backend/src/alerts/telegram/TelegramClient";
import { telegramScannerAlertService } from "../../../../../backend/src/notifications/TelegramScannerAlertService";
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

export async function GET(req: NextRequest) {
  try {
    await verifyNextApiAuth(req);
    const backendBase = resolveBackendBaseUrl();

    try {
      const upstreamRes = await fetch(
        `${backendBase}/api/notifications/telegram/status`,
        {
          cache: "no-store",
          signal: AbortSignal.timeout(10_000),
        }
      );
      const upstreamJson = (await upstreamRes.json().catch(() => null)) as Record<
        string,
        unknown
      > | null;
      if (upstreamRes.ok && upstreamJson) {
        return NextResponse.json({
          ok: true,
          ...upstreamJson,
          telegram:
            upstreamJson.scannerTelegram ??
            telegramScannerAlertService.getStatus(),
        });
      }
    } catch {
      // Fall back to local state if Render backend is unreachable
    }

    const summary = automatedBreakoutPaperTradingEngine.getTelegramStatusSummary();
    return NextResponse.json({
      ok: true,
      telegramConfigured: isTelegramConfigured(),
      configured: summary.configured,
      totalSentCount: summary.totalSentCount,
      totalFailedCount: summary.totalFailedCount,
      lastAlertDeliveredAtIso: summary.lastAlertDeliveredAtIso,
      lastAttemptAtIso: summary.lastAttemptAtIso,
      lastDeliveryError: summary.lastDeliveryError,
      telegramStatus: summary,
      telegram: telegramScannerAlertService.getStatus(),
    });
  } catch (err) {
    const authResp = authErrorToResponse(err);
    if (authResp) return authResp;
    return NextResponse.json(
      {
        ok: false,
        error:
          err instanceof Error ? err.message : "Telegram status check failed",
      },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    await verifyNextApiAuth(req);
    const body = (await req.json().catch(() => ({}))) as { symbol?: string };
    const result = await telegramScannerAlertService.sendTestAlertAsync(
      typeof body.symbol === "string" && body.symbol.trim()
        ? body.symbol.trim().toUpperCase()
        : "TCS"
    );
    return NextResponse.json({
      ok: true,
      result,
      telegram: telegramScannerAlertService.getStatus(),
    });
  } catch (err) {
    const authResp = authErrorToResponse(err);
    if (authResp) return authResp;
    return NextResponse.json(
      {
        ok: false,
        error:
          err instanceof Error ? err.message : "Telegram test alert failed",
      },
      { status: 500 }
    );
  }
}

