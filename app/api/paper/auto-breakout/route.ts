import { NextRequest, NextResponse } from "next/server";
import { automatedBreakoutPaperTradingEngine } from "../../../../backend/src/paper/AutomatedBreakoutPaperTradingEngine";
import { aiStockPatternAndPaperTradeEngine } from "../../../../backend/src/ai/breakout/AIStockPatternAndPaperTradeEngine";
import { livePaperMarketFeedService } from "../../../../backend/src/paper/LivePaperMarketFeedService";
import { fiveMinuteObservationScheduler } from "../../../../backend/src/ai/breakout/FiveMinuteObservationScheduler";
import {
  isTelegramConfigured,
  sendTelegramMessage,
} from "../../../../backend/src/alerts/telegram/TelegramClient";
import {
  authErrorToResponse,
  verifyNextApiAuth,
  type VerifyNextApiDeps,
} from "../../../../lib/auth/verifyNextApiAuth";
import type { Phase15BreakoutSignalCandidate } from "../../../../lib/paper/automatedBreakoutPaperTypes";

export const dynamic = "force-dynamic";

export async function handleAutoBreakoutGet(
  req: NextRequest,
  authDeps?: VerifyNextApiDeps
) {
  try {
    const authUser = await verifyNextApiAuth(req, authDeps);
    await automatedBreakoutPaperTradingEngine.hydrateFromDurableStorageAsync();
    const url = new URL(req.url);
    const syncLive = url.searchParams.get("live") !== "0";
    if (syncLive) {
      await livePaperMarketFeedService.syncOpenPositionsLivePrices({
        minIntervalMs: 3000,
      });
    }
    const snapshot = automatedBreakoutPaperTradingEngine.getSnapshotForUser(
      authUser.userId
    );
    const legacySystemPositions =
      automatedBreakoutPaperTradingEngine.getLegacyNullOwnerOpenPositions();
    aiStockPatternAndPaperTradeEngine.updateAutomationControls({
      autoPaperTradeEnabled: snapshot.autoPaperTradingEnabled,
      entriesPaused: snapshot.entriesPaused,
      ...(snapshot.autoPaperTradingEnabled
        ? { patternDetectionEnabled: true, breakoutMonitoringEnabled: true }
        : {}),
    });
    const scannerControls = aiStockPatternAndPaperTradeEngine.getControlState();
    return NextResponse.json({
      ok: true,
      liveTrading: false,
      brokerExecution: false,
      realBrokerOrders: 0,
      snapshot,
      legacySystemPositions,
      scannerControls,
      fiveMinuteObservation: fiveMinuteObservationScheduler.getStatus(),
      intradaySeriesBySymbol: livePaperMarketFeedService.getIntradaySeriesMap(),
      feedStatus: livePaperMarketFeedService.getFeedStatus(),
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
            : "Failed to load Phase 15 Automated Breakout Paper snapshot",
      },
      { status: 500 }
    );
  }
}

export async function GET(req: NextRequest) {
  return handleAutoBreakoutGet(req);
}

export async function handleAutoBreakoutPost(
  req: NextRequest,
  authDeps?: VerifyNextApiDeps
) {
  try {
    const authUser = await verifyNextApiAuth(req, authDeps);
    await automatedBreakoutPaperTradingEngine.hydrateFromDurableStorageAsync();
    const rawBody: unknown = await req.json();
    if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody)) {
      return NextResponse.json(
        { ok: false, error: "Request body must be a JSON object" },
        { status: 400 }
      );
    }
    const body = rawBody as {
      action?: string;
      serviceRoleKey?: unknown;
      supabaseServiceRoleKey?: unknown;
      candidate?: Phase15BreakoutSignalCandidate;
      symbol?: string;
      price?: number | null;
      candle?: {
        timestampIso: string;
        open: number;
        high: number;
        low: number;
        close: number;
        isComplete?: boolean;
      } | null;
      tradeId?: string;
      exitPrice?: number;
      stopLoss?: number | null;
      stopLossPrice?: number | null;
      targetPrice?: number | null;
      currentMarketPrice?: number;
      additionalAllocationCapInr?: number;
      reason?: string;
      liquidateOpenPositions?: boolean;
      strategyExitSignal?: boolean;
      sessionExitRequired?: boolean;
    };

    if (
      body.serviceRoleKey !== undefined ||
      body.supabaseServiceRoleKey !== undefined
    ) {
      return NextResponse.json(
        { ok: false, error: "Client-provided service-role credentials are rejected" },
        { status: 400 }
      );
    }

    if (typeof body.action !== "string" || !body.action.trim()) {
      return NextResponse.json(
        { ok: false, error: "Valid action string is required" },
        { status: 400 }
      );
    }

    switch (body.action) {
      case "PROCESS_BREAKOUT_SIGNAL": {
        if (!body.candidate) {
          return NextResponse.json(
            { ok: false, error: "candidate payload is required" },
            { status: 400 }
          );
        }
        const sym = body.candidate.symbol?.trim().toUpperCase();
        const trustedSector = sym
          ? aiStockPatternAndPaperTradeEngine
            .getPersistedRowsBySymbol()
            .get(sym)?.sector
          : null;
        const sanitizedCandidate: Phase15BreakoutSignalCandidate = {
          ...body.candidate,
          ownerUserId: authUser.userId,
          sector: trustedSector ?? body.candidate.sector,
        };
        const result =
          await automatedBreakoutPaperTradingEngine.processBreakoutSignalAutomaticallyAsync(
            sanitizedCandidate
          );
        await automatedBreakoutPaperTradingEngine.flushPendingTelegramAlerts();
        return NextResponse.json({
          ok: true,
          ...result,
          snapshot: automatedBreakoutPaperTradingEngine.getSnapshotForUser(
            authUser.userId
          ),
        });
      }

      case "MONITOR_PRICE_UPDATE": {
        if (!body.symbol) {
          return NextResponse.json(
            { ok: false, error: "symbol is required" },
            { status: 400 }
          );
        }
        const result =
          await automatedBreakoutPaperTradingEngine.monitorPositionMarketUpdateAsync({
            symbol: body.symbol,
            price: body.price,
            candle: body.candle,
            strategyExitSignal: body.strategyExitSignal,
            sessionExitRequired: body.sessionExitRequired,
          });
        await automatedBreakoutPaperTradingEngine.flushPendingTelegramAlerts();
        return NextResponse.json({
          ok: true,
          ...result,
          snapshot: automatedBreakoutPaperTradingEngine.getSnapshot(),
        });
      }

      case "START_AUTO_PAPER_TRADING": {
        const persistRes =
          await automatedBreakoutPaperTradingEngine.startAutoPaperTradingAsync();
        if (!persistRes.ok) {
          return NextResponse.json(
            {
              ok: false,
              error: persistRes.error ?? "Failed to persist START_AUTO_PAPER_TRADING",
            },
            { status: 500 }
          );
        }
        aiStockPatternAndPaperTradeEngine.updateAutomationControls({
          autoPaperTradeEnabled: true,
          patternDetectionEnabled: true,
          breakoutMonitoringEnabled: true,
          entriesPaused: false,
        });
        return NextResponse.json({
          ok: true,
          snapshot: automatedBreakoutPaperTradingEngine.getSnapshot(),
          scannerControls: aiStockPatternAndPaperTradeEngine.getControlState(),
        });
      }

      case "STOP_AUTO_PAPER_TRADING": {
        const persistRes =
          await automatedBreakoutPaperTradingEngine.stopAutoPaperTradingAsync();
        if (!persistRes.ok) {
          return NextResponse.json(
            {
              ok: false,
              error: persistRes.error ?? "Failed to persist STOP_AUTO_PAPER_TRADING",
            },
            { status: 500 }
          );
        }
        aiStockPatternAndPaperTradeEngine.updateAutomationControls({
          autoPaperTradeEnabled: false,
        });
        return NextResponse.json({
          ok: true,
          snapshot: automatedBreakoutPaperTradingEngine.getSnapshot(),
          scannerControls: aiStockPatternAndPaperTradeEngine.getControlState(),
        });
      }

      case "PAUSE_NEW_ENTRIES": {
        const persistRes =
          await automatedBreakoutPaperTradingEngine.pauseNewEntriesAsync(
            body.reason
          );
        if (!persistRes.ok) {
          return NextResponse.json(
            {
              ok: false,
              error: persistRes.error ?? "Failed to persist PAUSE_NEW_ENTRIES",
            },
            { status: 500 }
          );
        }
        aiStockPatternAndPaperTradeEngine.updateAutomationControls({
          entriesPaused: true,
        });
        return NextResponse.json({
          ok: true,
          snapshot: automatedBreakoutPaperTradingEngine.getSnapshotForUser(
            authUser.userId
          ),
          scannerControls: aiStockPatternAndPaperTradeEngine.getControlState(),
        });
      }

      case "RESUME_SCANNING": {
        const persistRes =
          await automatedBreakoutPaperTradingEngine.resumeScanningAsync();
        if (!persistRes.ok) {
          return NextResponse.json(
            {
              ok: false,
              error: persistRes.error ?? "Failed to persist RESUME_SCANNING",
            },
            { status: 500 }
          );
        }
        aiStockPatternAndPaperTradeEngine.updateAutomationControls({
          entriesPaused: false,
        });
        return NextResponse.json({
          ok: true,
          snapshot: automatedBreakoutPaperTradingEngine.getSnapshotForUser(
            authUser.userId
          ),
          scannerControls: aiStockPatternAndPaperTradeEngine.getControlState(),
        });
      }

      case "CLOSE_POSITION_MANUALLY": {
        if (!body.tradeId) {
          return NextResponse.json(
            { ok: false, error: "tradeId is required" },
            { status: 400 }
          );
        }
        if (
          !automatedBreakoutPaperTradingEngine.isTradeOwnedByUser(
            body.tradeId,
            authUser.userId
          )
        ) {
          return NextResponse.json(
            { ok: false, error: "Forbidden: position does not belong to current user" },
            { status: 403 }
          );
        }
        const journal =
          await automatedBreakoutPaperTradingEngine.closePaperPositionManuallyAsync({
            tradeId: body.tradeId,
            exitPrice: body.exitPrice,
            reason: body.reason,
          });
        await automatedBreakoutPaperTradingEngine.flushPendingTelegramAlerts();
        return NextResponse.json({
          ok: true,
          journal,
          snapshot: automatedBreakoutPaperTradingEngine.getSnapshotForUser(
            authUser.userId
          ),
          scannerControls: aiStockPatternAndPaperTradeEngine.getControlState(),
        });
      }

      case "UPDATE_POSITION_LEVELS": {
        if (!body.tradeId) {
          return NextResponse.json(
            { ok: false, error: "tradeId is required" },
            { status: 400 }
          );
        }
        if (
          !automatedBreakoutPaperTradingEngine.isTradeOwnedByUser(
            body.tradeId,
            authUser.userId
          )
        ) {
          return NextResponse.json(
            { ok: false, error: "Forbidden: position does not belong to current user" },
            { status: 403 }
          );
        }
        try {
          const updated =
            await automatedBreakoutPaperTradingEngine.updateOpenPositionLevelsAsync({
              tradeId: body.tradeId,
              stopLoss:
                body.stopLoss !== undefined ? body.stopLoss : body.stopLossPrice,
              targetPrice: body.targetPrice,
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
            scannerControls: aiStockPatternAndPaperTradeEngine.getControlState(),
          });
        } catch (err: unknown) {
          const msg =
            err instanceof Error ? err.message : "Failed to update SL/TP levels";
          return NextResponse.json({ ok: false, error: msg }, { status: 400 });
        }
      }

      case "AVERAGE_OPEN_POSITION": {
        if (!body.tradeId) {
          return NextResponse.json(
            { ok: false, error: "tradeId is required" },
            { status: 400 }
          );
        }
        const avgRes =
          automatedBreakoutPaperTradingEngine.averageOpenPaperPosition({
            tradeId: body.tradeId,
            currentMarketPrice: body.currentMarketPrice,
            additionalAllocationCapInr: body.additionalAllocationCapInr,
          });
        return NextResponse.json(
          {
            ok: avgRes.averaged,
            ...avgRes,
            error: avgRes.rejectionReason ?? undefined,
            snapshot: automatedBreakoutPaperTradingEngine.getSnapshot(),
            scannerControls: aiStockPatternAndPaperTradeEngine.getControlState(),
          },
          { status: avgRes.averaged ? 200 : 400 }
        );
      }

      case "EMERGENCY_KILL_SWITCH": {
        const res =
          automatedBreakoutPaperTradingEngine.triggerEmergencyKillSwitch({
            reason:
              body.reason ??
              "Emergency Kill Switch triggered from Phase 15 Automated Paper Dashboard",
            liquidateOpenPositions: Boolean(body.liquidateOpenPositions),
          });
        await automatedBreakoutPaperTradingEngine.flushPendingTelegramAlerts();
        return NextResponse.json({
          ok: true,
          ...res,
          snapshot: automatedBreakoutPaperTradingEngine.getSnapshot(),
        });
      }

      case "RETRY_FAILED_TELEGRAM_ALERTS": {
        const retryRes =
          await automatedBreakoutPaperTradingEngine.retryFailedTelegramAlerts();
        await automatedBreakoutPaperTradingEngine.flushPersistenceAsync();
        return NextResponse.json({
          ok: true,
          ...retryRes,
          snapshot: automatedBreakoutPaperTradingEngine.getSnapshot(),
        });
      }

      case "SEND_TELEGRAM_TEST_ALERT": {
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
        return NextResponse.json(
          {
            ok: result.sent,
            configured: isTelegramConfigured(),
            sent: result.sent,
            blocked: Boolean(result.blocked),
            reason: result.reason ?? null,
            error: result.error ?? null,
            noTradeCreated: true,
          },
          { status: result.sent ? 200 : result.blocked ? 403 : 503 }
        );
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
            : "Phase 15 Automated Breakout Paper command failed",
      },
      { status: 400 }
    );
  }
}

export async function POST(req: NextRequest) {
  return handleAutoBreakoutPost(req);
}

