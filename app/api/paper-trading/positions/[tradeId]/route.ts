import { NextRequest, NextResponse } from "next/server";
import { automatedBreakoutPaperTradingEngine } from "../../../../../backend/src/paper/AutomatedBreakoutPaperTradingEngine";
import {
  authErrorToResponse,
  verifyNextApiAuth,
} from "../../../../../lib/auth/verifyNextApiAuth";

export const dynamic = "force-dynamic";

function parseOptionalNumericLevel(
  raw: unknown,
  fieldName: string
): { provided: boolean; value: number | null; error?: string } {
  if (raw === undefined || raw === null || raw === "") {
    return { provided: false, value: null };
  }
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw <= 0) {
    return {
      provided: true,
      value: null,
      error: `${fieldName} must be a positive finite number.`,
    };
  }
  return { provided: true, value: raw };
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ tradeId: string }> }
) {
  try {
    const authUser = await verifyNextApiAuth(req);
    const { tradeId: rawTradeId } = await context.params;
    const tradeId = decodeURIComponent(String(rawTradeId ?? "")).trim();
    if (!tradeId) {
      return NextResponse.json(
        { ok: false, error: "tradeId is required." },
        { status: 400 }
      );
    }

    let rawBody: unknown;
    try {
      rawBody = await req.json();
    } catch {
      return NextResponse.json(
        { ok: false, error: "Invalid JSON body." },
        { status: 400 }
      );
    }
    if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody)) {
      return NextResponse.json(
        { ok: false, error: "Request body must be a JSON object." },
        { status: 400 }
      );
    }

    const body = rawBody as {
      stopLoss?: unknown;
      stopLossPrice?: unknown;
      targetPrice?: unknown;
    };

    const slParsed = parseOptionalNumericLevel(
      body.stopLoss !== undefined ? body.stopLoss : body.stopLossPrice,
      "stopLoss"
    );
    if (slParsed.error) {
      return NextResponse.json(
        { ok: false, error: slParsed.error },
        { status: 400 }
      );
    }
    const tpParsed = parseOptionalNumericLevel(body.targetPrice, "targetPrice");
    if (tpParsed.error) {
      return NextResponse.json(
        { ok: false, error: tpParsed.error },
        { status: 400 }
      );
    }
    if (!slParsed.provided && !tpParsed.provided) {
      return NextResponse.json(
        {
          ok: false,
          error: "Provide at least one of stopLoss or targetPrice.",
        },
        { status: 400 }
      );
    }

    await automatedBreakoutPaperTradingEngine.hydrateFromDurableStorageAsync();

    const fullSnap = automatedBreakoutPaperTradingEngine.getSnapshot();
    const existsOpen = fullSnap.openPaperPositions.some(
      (p) => p.tradeId === tradeId
    );
    const existsClosed = fullSnap.tradeHistory.some(
      (j) => j.tradeId === tradeId
    );
    if (!existsOpen && !existsClosed) {
      return NextResponse.json(
        { ok: false, error: `POSITION_NOT_FOUND: ${tradeId} not found.` },
        { status: 404 }
      );
    }
    if (
      !automatedBreakoutPaperTradingEngine.isTradeOwnedByUser(
        tradeId,
        authUser.userId
      )
    ) {
      return NextResponse.json(
        {
          ok: false,
          error: "Forbidden: position does not belong to current user.",
        },
        { status: 403 }
      );
    }

    const updated =
      await automatedBreakoutPaperTradingEngine.updateOpenPositionLevelsAsync({
        tradeId,
        stopLoss: slParsed.provided ? slParsed.value : undefined,
        targetPrice: tpParsed.provided ? tpParsed.value : undefined,
        actorUserId: authUser.userId,
      });

    return NextResponse.json({
      ok: true,
      position: updated.position,
      previousStopLoss: updated.previousStopLoss,
      previousTarget: updated.previousTarget,
      persistedToSupabase: updated.persistedToSupabase,
      snapshot: automatedBreakoutPaperTradingEngine.getSnapshotForUser(
        authUser.userId
      ),
      legacySystemPositions:
        automatedBreakoutPaperTradingEngine.getLegacyNullOwnerOpenPositions(),
      safetyInvariants: {
        liveTrading: false,
        brokerExecution: false,
        realBrokerOrders: 0,
        paperTradingOnly: true,
      },
    });
  } catch (err: unknown) {
    const authResp = authErrorToResponse(err);
    if (authResp) return authResp;
    const msg =
      err instanceof Error ? err.message : "Failed to update SL/TP levels.";
    const status = msg.includes("POSITION_NOT_FOUND")
      ? 404
      : msg.includes("POSITION_NOT_OPEN") ||
        msg.includes("INVALID_") ||
        msg.includes("NO_LEVELS_PROVIDED")
      ? 400
      : 500;
    return NextResponse.json({ ok: false, error: msg }, { status });
  }
}

