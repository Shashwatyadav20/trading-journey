import { NextRequest, NextResponse } from "next/server";
import { isTelegramConfigured } from "../../../../../backend/src/alerts/telegram/TelegramClient";
import {
  mergeTelegramStatusSummary,
  telegramScannerAlertService,
  type ScannerTelegramStatusLike,
} from "../../../../../backend/src/notifications/TelegramScannerAlertService";
import { automatedBreakoutPaperTradingEngine } from "../../../../../backend/src/paper/AutomatedBreakoutPaperTradingEngine";
import type { Phase23TelegramStatusSummary } from "../../../../../lib/paper/automatedBreakoutPaperTypes";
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

    const localScannerStatus = telegramScannerAlertService.getStatus();
    const localEngineSummary =
      automatedBreakoutPaperTradingEngine.getTelegramStatusSummary();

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
        const upstreamSummary =
          (upstreamJson.telegramStatus as Phase23TelegramStatusSummary | null) ??
          null;
        const upstreamScanner =
          (upstreamJson.scannerTelegram as ScannerTelegramStatusLike | null) ??
          null;
        const step1 = mergeTelegramStatusSummary(
          upstreamSummary,
          upstreamScanner
        );
        const merged = mergeTelegramStatusSummary(step1, localScannerStatus);
        return NextResponse.json({
          ok: true,
          ...upstreamJson,
          telegramConfigured: merged.configured,
          configured: merged.configured,
          totalSentCount: Math.max(
            merged.totalSentCount,
            localEngineSummary.totalSentCount
          ),
          totalFailedCount: merged.totalFailedCount,
          lastAlertDeliveredAtIso: merged.lastAlertDeliveredAtIso,
          lastAttemptAtIso: merged.lastAttemptAtIso,
          lastDeliveryError: merged.lastDeliveryError,
          telegramStatus: merged,
          telegram: upstreamScanner ?? localScannerStatus,
        });
      }
    } catch {
      // Fall back to local state if Render backend is unreachable
    }

    const mergedLocal = mergeTelegramStatusSummary(
      localEngineSummary,
      localScannerStatus
    );
    return NextResponse.json({
      ok: true,
      telegramConfigured: isTelegramConfigured() || mergedLocal.configured,
      configured: mergedLocal.configured,
      totalSentCount: mergedLocal.totalSentCount,
      totalFailedCount: mergedLocal.totalFailedCount,
      lastAlertDeliveredAtIso: mergedLocal.lastAlertDeliveredAtIso,
      lastAttemptAtIso: mergedLocal.lastAttemptAtIso,
      lastDeliveryError: mergedLocal.lastDeliveryError,
      telegramStatus: mergedLocal,
      telegram: localScannerStatus,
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

