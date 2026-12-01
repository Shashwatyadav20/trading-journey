import { NextRequest, NextResponse } from "next/server";
import {
  aiBreakoutLifecycleEngine,
  type AIBreakoutEligibilityInput,
} from "../../../../backend/src/ai/breakout/AIBreakoutLifecycleEngine";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await aiBreakoutLifecycleEngine.recoverStateOnRestart();
    const state = await aiBreakoutLifecycleEngine.getFullPipelineState();
    return NextResponse.json({
      ok: true,
      liveTradingEnabled: false,
      brokerExecutionEnabled: false,
      ...state,
    });
  } catch (err: unknown) {
    return NextResponse.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : "Failed to load AI Breakout pipeline state",
      },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      action?: string;
      candidate?: AIBreakoutEligibilityInput;
      setupId?: string;
      tradeId?: string;
      manualStopLoss?: number;
      newStopLoss?: number;
      exitPrice?: number;
      currentPrice?: number;
      candle?: {
        timestampIso: string;
        open: number;
        high: number;
        low: number;
        close: number;
      };
      resistanceLevels?: number[];
      atr?: number;
      reason?: string;
      explicitUserWidenConfirmed?: boolean;
      allowWhenAutoDisabled?: boolean;
      autoPaperEnabled?: boolean;
      unlockApproval?: boolean;
      paperOnlyConfirmation?: boolean;
      actor?: string;
    };

    const actor = body.actor || "USER_TERMINAL";

    switch (body.action) {
      case "EVALUATE_CANDIDATE": {
        if (!body.candidate) {
          return NextResponse.json({ ok: false, error: "candidate is required" }, { status: 400 });
        }
        const res = await aiBreakoutLifecycleEngine.evaluateAndAdvanceCandidate(body.candidate);
        const state = await aiBreakoutLifecycleEngine.getFullPipelineState();
        return NextResponse.json({ ok: true, ...res, state });
      }

      case "SET_SETUP_MANUAL_SL": {
        if (!body.setupId || typeof body.manualStopLoss !== "number") {
          return NextResponse.json(
            { ok: false, error: "setupId and numeric manualStopLoss are required" },
            { status: 400 }
          );
        }
        const setup = await aiBreakoutLifecycleEngine.setSetupManualStopLoss({
          setupId: body.setupId,
          manualStopLoss: body.manualStopLoss,
          actor,
          reason: body.reason,
        });
        const state = await aiBreakoutLifecycleEngine.getFullPipelineState();
        return NextResponse.json({ ok: true, setup, state });
      }

      case "ACTIVATE_PAPER_TRADE": {
        if (!body.setupId) {
          return NextResponse.json({ ok: false, error: "setupId is required" }, { status: 400 });
        }
        const res = await aiBreakoutLifecycleEngine.activatePaperTradeForSetup({
          setupId: body.setupId,
          manualStopLoss: body.manualStopLoss,
          actor,
          allowWhenAutoDisabled: Boolean(body.allowWhenAutoDisabled),
        });
        const state = await aiBreakoutLifecycleEngine.getFullPipelineState();
        return NextResponse.json({ ok: true, ...res, state });
      }

      case "UPDATE_ACTIVE_TRADE_SL": {
        if (!body.tradeId || typeof body.newStopLoss !== "number") {
          return NextResponse.json(
            { ok: false, error: "tradeId and numeric newStopLoss are required" },
            { status: 400 }
          );
        }
        const res = await aiBreakoutLifecycleEngine.updateActiveTradeManualStopLoss({
          tradeId: body.tradeId,
          newStopLoss: body.newStopLoss,
          actor,
          reason: body.reason,
          explicitUserWidenConfirmed: Boolean(body.explicitUserWidenConfirmed),
        });
        const state = await aiBreakoutLifecycleEngine.getFullPipelineState();
        return NextResponse.json({ ok: true, ...res, state });
      }

      case "RECALCULATE_AI_TP": {
        if (!body.tradeId) {
          return NextResponse.json({ ok: false, error: "tradeId is required" }, { status: 400 });
        }
        const res = await aiBreakoutLifecycleEngine.recalculateAITargetForTrade({
          tradeId: body.tradeId,
          resistanceLevels: body.resistanceLevels,
          atr: body.atr,
          reasonForRecalculation: body.reason ?? "User requested structural AI TP recalculation",
          actor,
        });
        const state = await aiBreakoutLifecycleEngine.getFullPipelineState();
        return NextResponse.json({ ok: true, ...res, state });
      }

      case "EVALUATE_ACTIVE_TRADE_PRICE": {
        if (!body.tradeId) {
          return NextResponse.json({ ok: false, error: "tradeId is required" }, { status: 400 });
        }
        const trade = await aiBreakoutLifecycleEngine.evaluateMarketUpdateForActiveTrade({
          tradeId: body.tradeId,
          currentPrice: body.currentPrice,
          candle: body.candle,
        });
        const state = await aiBreakoutLifecycleEngine.getFullPipelineState();
        return NextResponse.json({ ok: true, trade, state });
      }

      case "CLOSE_PAPER_TRADE": {
        if (!body.tradeId) {
          return NextResponse.json({ ok: false, error: "tradeId is required" }, { status: 400 });
        }
        const trade = await aiBreakoutLifecycleEngine.closePaperTradeManually({
          tradeId: body.tradeId,
          exitPrice: body.exitPrice,
          actor,
          reason: body.reason,
        });
        const state = await aiBreakoutLifecycleEngine.getFullPipelineState();
        return NextResponse.json({ ok: true, trade, state });
      }

      case "SET_AUTOMATION_CONFIG": {
        if (typeof body.autoPaperEnabled !== "boolean") {
          return NextResponse.json(
            { ok: false, error: "Boolean autoPaperEnabled is required" },
            { status: 400 }
          );
        }
        const config = await aiBreakoutLifecycleEngine.setPaperAutomationConfig({
          autoPaperEnabled: body.autoPaperEnabled,
          unlockApproval: body.unlockApproval,
          paperOnlyConfirmation: body.paperOnlyConfirmation,
          actor,
        });
        const state = await aiBreakoutLifecycleEngine.getFullPipelineState();
        return NextResponse.json({ ok: true, config, state });
      }

      default:
        return NextResponse.json(
          { ok: false, error: `Unknown action: ${String(body.action)}` },
          { status: 400 }
        );
    }
  } catch (err: unknown) {
    return NextResponse.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : "AI Breakout pipeline operation failed",
      },
      { status: 400 }
    );
  }
}

