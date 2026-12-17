import { NextRequest, NextResponse } from "next/server";
import { telegramScannerAlertService } from "../../../../../backend/src/notifications/TelegramScannerAlertService";
import {
  authErrorToResponse,
  verifyNextApiAuth,
} from "../../../../../lib/auth/verifyNextApiAuth";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    await verifyNextApiAuth(req);
    return NextResponse.json({
      ok: true,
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

