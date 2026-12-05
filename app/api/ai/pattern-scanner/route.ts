import { NextRequest, NextResponse } from "next/server";
import {
  aiStockPatternAndPaperTradeEngine,
  type Phase20StockEvaluationInput,
} from "../../../../backend/src/ai/breakout/AIStockPatternAndPaperTradeEngine";
import { automatedBreakoutPaperTradingEngine } from "../../../../backend/src/paper/AutomatedBreakoutPaperTradingEngine";
import { fiveMinuteObservationScheduler } from "../../../../backend/src/ai/breakout/FiveMinuteObservationScheduler";
import {
  authErrorToResponse,
  verifyNextApiAuth,
  type VerifyNextApiDeps,
} from "../../../../lib/auth/verifyNextApiAuth";

export const dynamic = "force-dynamic";

export async function handlePatternScannerGet(
  req: NextRequest,
  authDeps?: VerifyNextApiDeps
) {
  try {
    await verifyNextApiAuth(req, authDeps);
    const url = new URL(req.url);
    const includeAll = url.searchParams.get("all") === "true";
    const forceReload = url.searchParams.get("refresh") === "true";
    const limitParam = Number(url.searchParams.get("limit") ?? 120);
    const limit =
      Number.isFinite(limitParam) && limitParam > 0
        ? Math.min(limitParam, 2500)
        : 120;

    await Promise.all([
      aiStockPatternAndPaperTradeEngine.hydrateFromProductionSourcesAsync({
        forceReload,
      }),
      automatedBreakoutPaperTradingEngine.hydrateFromDurableStorageAsync(),
    ]);

    const paperSnap = automatedBreakoutPaperTradingEngine.getSnapshot();
    aiStockPatternAndPaperTradeEngine.updateAutomationControls({
      autoPaperTradeEnabled: paperSnap.autoPaperTradingEnabled,
      entriesPaused: paperSnap.entriesPaused,
    });

    const snapshot = aiStockPatternAndPaperTradeEngine.getSnapshot(
      new Date().toISOString(),
      {
        includeAllUniverseStocks: includeAll,
        limit: includeAll ? undefined : limit,
      }
    );
    return NextResponse.json({
      ok: true,
      liveTrading: false,
      brokerExecution: false,
      realBrokerOrders: 0,
      paperTradingOnly: true,
      failClosedOnRiskFailure: true,
      fiveMinuteObservation: fiveMinuteObservationScheduler.getStatus(),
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
            : "Failed to load Phase 20 AI Stock Pattern Detection snapshot",
      },
      { status: 500 }
    );
  }
}

export async function GET(req: NextRequest) {
  return handlePatternScannerGet(req);
}

export async function handlePatternScannerPost(
  req: NextRequest,
  authDeps?: VerifyNextApiDeps
) {
  try {
    await verifyNextApiAuth(req, authDeps);
    const rawBody: unknown = await req.json();
    if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody)) {
      return NextResponse.json(
        { ok: false, error: "Request body must be a JSON object" },
        { status: 400 }
      );
    }
    const body = rawBody as {
      action?: string;
      stockInput?: Phase20StockEvaluationInput;
      symbol?: string;
      symbols?: string[];
      price?: number;
      high?: number;
      low?: number;
      timestampIso?: string;
      patternDetectionEnabled?: boolean;
      breakoutMonitoringEnabled?: boolean;
      autoPaperTradeEnabled?: boolean;
      entriesPaused?: boolean;
      triggerKillSwitch?: boolean;
      killSwitchReason?: string;
      liquidateOpenPositionsOnKillSwitch?: boolean;
    };

    switch (body.action) {
      case "EVALUATE_STOCK": {
        if (!body.stockInput) {
          return NextResponse.json(
            { ok: false, error: "stockInput payload is required" },
            { status: 400 }
          );
        }
        const result =
          aiStockPatternAndPaperTradeEngine.evaluateStockAndOptionallyTriggerPaperTrade(
            body.stockInput
          );
        return NextResponse.json({
          ok: true,
          ...result,
          snapshot: aiStockPatternAndPaperTradeEngine.getSnapshot(
            new Date().toISOString(),
            { includeAllUniverseStocks: false, limit: 120 }
          ),
        });
      }

      case "UPDATE_CONTROLS": {
        const controls =
          aiStockPatternAndPaperTradeEngine.updateAutomationControls({
            patternDetectionEnabled: body.patternDetectionEnabled,
            breakoutMonitoringEnabled: body.breakoutMonitoringEnabled,
            autoPaperTradeEnabled: body.autoPaperTradeEnabled,
            entriesPaused: body.entriesPaused,
            triggerKillSwitch: body.triggerKillSwitch,
            killSwitchReason: body.killSwitchReason,
            liquidateOpenPositionsOnKillSwitch:
              body.liquidateOpenPositionsOnKillSwitch,
          });
        return NextResponse.json({
          ok: true,
          controls,
          snapshot: aiStockPatternAndPaperTradeEngine.getSnapshot(
            new Date().toISOString(),
            { includeAllUniverseStocks: false, limit: 120 }
          ),
        });
      }

      case "MONITOR_PRICE_UPDATE": {
        if (!body.symbol || typeof body.price !== "number") {
          return NextResponse.json(
            { ok: false, error: "symbol and numeric price are required" },
            { status: 400 }
          );
        }
        const monitorRes =
          aiStockPatternAndPaperTradeEngine.monitorPositionPriceUpdate({
            symbol: body.symbol,
            price: body.price,
            high: body.high,
            low: body.low,
            timestampIso: body.timestampIso,
          });
        return NextResponse.json({
          ok: true,
          ...monitorRes,
          snapshot: aiStockPatternAndPaperTradeEngine.getSnapshot(
            new Date().toISOString(),
            { includeAllUniverseStocks: false, limit: 120 }
          ),
        });
      }

      case "RELOAD_PERSISTED_UNIVERSE": {
        await aiStockPatternAndPaperTradeEngine.hydrateFromProductionSourcesAsync({
          forceReload: true,
        });
        return NextResponse.json({
          ok: true,
          snapshot: aiStockPatternAndPaperTradeEngine.getSnapshot(
            new Date().toISOString(),
            { includeAllUniverseStocks: false, limit: 120 }
          ),
        });
      }

      case "REFRESH_UNIVERSE": {
        const refreshRes =
          await aiStockPatternAndPaperTradeEngine.refreshProductionUniverseBatchAsync(
            { batchSize: 25 }
          );
        return NextResponse.json({
          ok: true,
          refresh: refreshRes,
          snapshot: aiStockPatternAndPaperTradeEngine.getSnapshot(
            new Date().toISOString(),
            { includeAllUniverseStocks: false, limit: 120 }
          ),
        });
      }

      case "REFRESH_SYMBOL": {
        const targetSymbols = Array.isArray(body.symbols)
          ? body.symbols
          : body.symbol
          ? [body.symbol]
          : [];
        if (targetSymbols.length === 0) {
          return NextResponse.json(
            { ok: false, error: "symbol or symbols array is required" },
            { status: 400 }
          );
        }
        const refreshRes =
          await aiStockPatternAndPaperTradeEngine.refreshSymbolsAsync(
            targetSymbols
          );
        return NextResponse.json({
          ok: true,
          refresh: refreshRes,
          snapshot: aiStockPatternAndPaperTradeEngine.getSnapshot(
            new Date().toISOString(),
            { includeAllUniverseStocks: false, limit: 120 }
          ),
        });
      }

      default:
        return NextResponse.json(
          {
            ok: false,
            error: `Unsupported Phase 20 action: ${String(body.action)}`,
          },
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
            : "Phase 20 AI Stock Pattern action failed",
      },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  return handlePatternScannerPost(req);
}

