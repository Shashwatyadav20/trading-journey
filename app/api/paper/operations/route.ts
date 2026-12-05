import { NextRequest, NextResponse } from "next/server";
import {
  paperTradingOperationsEngine,
  type PaperMarketPriceTickInput,
  type PaperSignalEntryInput,
} from "../../../../backend/src/paper/PaperTradingOperationsEngine";
import type { PaperMarketDataIssueType } from "../../../../lib/paper/paperTradingOperationsTypes";
import {
  authErrorToResponse,
  verifyNextApiAuth,
} from "../../../../lib/auth/verifyNextApiAuth";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    await verifyNextApiAuth(req);
    const snapshot = paperTradingOperationsEngine.getSnapshot();
    return NextResponse.json({
      ok: true,
      liveTradingEnabled: false,
      brokerExecutionEnabled: false,
      snapshot,
    });
  } catch (err: unknown) {
    const authResp = authErrorToResponse(err);
    if (authResp) return authResp;
    return NextResponse.json(
      {
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : "Failed to load Paper Trading Operations snapshot",
      },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    await verifyNextApiAuth(req);
    const body = (await req.json()) as {
      action?: string;
      entry?: PaperSignalEntryInput;
      tick?: PaperMarketPriceTickInput;
      tradeId?: string;
      exitPrice?: number;
      reason?: string;
      running?: boolean;
      issueType?: PaperMarketDataIssueType;
      symbol?: string;
    };

    switch (body.action) {
      case "EXECUTE_SIGNAL_ENTRY": {
        if (!body.entry) {
          return NextResponse.json(
            { ok: false, error: "entry payload is required" },
            { status: 400 }
          );
        }
        const position = paperTradingOperationsEngine.executePaperSignalEntry(
          body.entry
        );
        return NextResponse.json({
          ok: true,
          position,
          snapshot: paperTradingOperationsEngine.getSnapshot(),
        });
      }

      case "PROCESS_MARKET_TICK": {
        if (!body.tick) {
          return NextResponse.json(
            { ok: false, error: "tick payload is required" },
            { status: 400 }
          );
        }
        const positions = paperTradingOperationsEngine.processMarketPriceUpdate(
          body.tick
        );
        return NextResponse.json({
          ok: true,
          positions,
          snapshot: paperTradingOperationsEngine.getSnapshot(),
        });
      }

      case "CLOSE_POSITION": {
        if (!body.tradeId) {
          return NextResponse.json(
            { ok: false, error: "tradeId is required" },
            { status: 400 }
          );
        }
        const position = paperTradingOperationsEngine.closePositionManually({
          tradeId: body.tradeId,
          exitPrice: body.exitPrice,
          reason: body.reason,
        });
        return NextResponse.json({
          ok: true,
          position,
          snapshot: paperTradingOperationsEngine.getSnapshot(),
        });
      }

      case "REPORT_DATA_INTERRUPTION": {
        if (!body.issueType) {
          return NextResponse.json(
            { ok: false, error: "issueType is required" },
            { status: 400 }
          );
        }
        paperTradingOperationsEngine.handleMarketDataInterruption({
          issueType: body.issueType,
          symbol: body.symbol,
          detail: body.reason ?? `Market data interruption: ${body.issueType}`,
        });
        return NextResponse.json({
          ok: true,
          snapshot: paperTradingOperationsEngine.getSnapshot(),
        });
      }

      case "SET_ENGINE_RUNNING": {
        if (typeof body.running !== "boolean") {
          return NextResponse.json(
            { ok: false, error: "Boolean running is required" },
            { status: 400 }
          );
        }
        paperTradingOperationsEngine.setEngineRunning(body.running, body.reason);
        return NextResponse.json({
          ok: true,
          snapshot: paperTradingOperationsEngine.getSnapshot(),
        });
      }

      case "RECOVER_RESTART": {
        const recovery = paperTradingOperationsEngine.recoverFromRestart();
        return NextResponse.json({
          ok: true,
          recovery,
          snapshot: paperTradingOperationsEngine.getSnapshot(),
        });
      }

      default:
        return NextResponse.json(
          { ok: false, error: `Unknown action: ${String(body.action)}` },
          { status: 400 }
        );
    }
  } catch (err: unknown) {
    const authResp = authErrorToResponse(err);
    if (authResp) return authResp;
    return NextResponse.json(
      {
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : "Paper Trading Operations command failed",
      },
      { status: 400 }
    );
  }
}

