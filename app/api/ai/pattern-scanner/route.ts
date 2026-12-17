import { NextRequest, NextResponse } from "next/server";
import {
  aiStockPatternAndPaperTradeEngine,
  AIStockPatternAndPaperTradeEngine,
  type Phase20StockEvaluationInput,
} from "../../../../backend/src/ai/breakout/AIStockPatternAndPaperTradeEngine";
import { LifecyclePersistenceError } from "../../../../backend/src/ai/breakout/BreakoutRetestLifecycleManager";
import { automatedBreakoutPaperTradingEngine } from "../../../../backend/src/paper/AutomatedBreakoutPaperTradingEngine";
import { fiveMinuteObservationScheduler } from "../../../../backend/src/ai/breakout/FiveMinuteObservationScheduler";
import {
  authErrorToResponse,
  verifyNextApiAuth,
  type VerifyNextApiDeps,
} from "../../../../lib/auth/verifyNextApiAuth";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export interface PatternScannerRouteDeps extends VerifyNextApiDeps {
  engine?: AIStockPatternAndPaperTradeEngine;
  requireDurablePersistence?: boolean;
}

export async function handlePatternScannerGet(
  req: NextRequest,
  authDeps?: PatternScannerRouteDeps
) {
  try {
    const authUser = await verifyNextApiAuth(req, authDeps);
    const engine = authDeps?.engine ?? aiStockPatternAndPaperTradeEngine;
    const requireDurable =
      authDeps?.requireDurablePersistence ??
      engine.getLifecycleManager().hasSupabaseClient();
    const url = new URL(req.url);
    const includeAll = url.searchParams.get("all") === "true";
    const viewMode: "full" | "setups" =
      url.searchParams.get("view") === "setups" ? "setups" : "full";
    const forceReload = url.searchParams.get("refresh") === "true";
    const limitParam = Number(url.searchParams.get("limit") ?? 120);
    const limit =
      Number.isFinite(limitParam) && limitParam > 0
        ? Math.min(limitParam, 2500)
        : 120;

    if (requireDurable) {
      const hydration = await engine.hydrateLifecycleForUserAsync(
        authUser.userId
      );
      if (!hydration.hydrated) {
        return NextResponse.json(
          {
            ok: false,
            code: "LIFECYCLE_PERSISTENCE_UNAVAILABLE",
            error:
              hydration.error ??
              "Durable breakout/retest lifecycle persistence is unavailable.",
          },
          { status: 503 }
        );
      }
    }

    await Promise.all([
      engine.hydrateFromProductionSourcesAsync({
        forceReload,
      }),
      automatedBreakoutPaperTradingEngine.hydrateFromDurableStorageAsync(),
    ]);

    const chartSymbolRaw = url.searchParams.get("chartSymbol");
    if (chartSymbolRaw && chartSymbolRaw.trim()) {
      const cleanChartSym = chartSymbolRaw
        .trim()
        .toUpperCase()
        .replace(/^NSE:/, "")
        .replace(/\.(NS|BO)$/, "");
      const persistedRow = engine.getPersistedRowsBySymbol().get(cleanChartSym);
      const chartSnap = engine.getSnapshot(new Date().toISOString(), {
        includeAllUniverseStocks: true,
        userId: authUser.userId,
      });
      const evaluatedRecord =
        chartSnap.evaluatedStocks.find((s) => s.symbol === cleanChartSym) ?? null;
      const retestRecord =
        chartSnap.retestCategoryRecords?.find(
          (r) => r.symbol === cleanChartSym
        ) ?? null;
      return NextResponse.json({
        ok: true,
        symbol: cleanChartSym,
        candles: persistedRow?.candles ?? [],
        evaluatedRecord,
        retestRecord,
      });
    }

    const paperSnap = automatedBreakoutPaperTradingEngine.getSnapshot();
    engine.updateAutomationControls({
      autoPaperTradeEnabled: paperSnap.autoPaperTradingEnabled,
      entriesPaused: paperSnap.entriesPaused,
    });

    await engine.refreshLiveQuotesForScannerSetupsAsync({
      userId: authUser.userId,
      force: forceReload,
    });

    const snapshot = engine.getSnapshot(new Date().toISOString(), {
      includeAllUniverseStocks: includeAll || viewMode === "setups",
      limit: includeAll || viewMode === "setups" ? undefined : limit,
      userId: authUser.userId,
      view: viewMode,
    });
    const userAutoPaper = automatedBreakoutPaperTradingEngine.getSnapshotForUser(
      authUser.userId
    );
    return NextResponse.json({
      ok: true,
      view: viewMode,
      liveTrading: false,
      brokerExecution: false,
      realBrokerOrders: 0,
      paperTradingOnly: true,
      failClosedOnRiskFailure: true,
      fiveMinuteObservation: fiveMinuteObservationScheduler.getStatus(),
      snapshot: {
        ...snapshot,
        automatedPaperPositions: {
          openPositions: userAutoPaper.openPaperPositions,
          closedPositions: userAutoPaper.tradeHistory,
        },
      },
    });
  } catch (err: unknown) {
    const authResp = authErrorToResponse(err);
    if (authResp) return authResp;
    if (err instanceof LifecyclePersistenceError) {
      return NextResponse.json(
        { ok: false, code: err.code, error: err.message },
        { status: err.statusCode }
      );
    }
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
  authDeps?: PatternScannerRouteDeps
) {
  try {
    const authUser = await verifyNextApiAuth(req, authDeps);
    const engine = authDeps?.engine ?? aiStockPatternAndPaperTradeEngine;
    const requireDurable =
      authDeps?.requireDurablePersistence ??
      engine.getLifecycleManager().hasSupabaseClient();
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
        if (requireDurable) {
          const hydration = await engine.hydrateLifecycleForUserAsync(
            authUser.userId
          );
          if (!hydration.hydrated) {
            return NextResponse.json(
              {
                ok: false,
                code: "LIFECYCLE_PERSISTENCE_UNAVAILABLE",
                error:
                  hydration.error ??
                  "Durable breakout/retest lifecycle persistence is unavailable.",
              },
              { status: 503 }
            );
          }
        }
        // Never trust client-supplied userId; always bind exclusively to verified authUser.userId
        const { userId: _ignoredClientUserId, ...sanitizedInput } =
          body.stockInput as Phase20StockEvaluationInput & { userId?: unknown };
        const result = await engine.evaluateStockAndOptionallyTriggerPaperTradeAsync(
          {
            ...sanitizedInput,
            userId: authUser.userId,
            requireDurableLifecyclePersistence: requireDurable,
          }
        );
        return NextResponse.json({
          ok: true,
          ...result,
          snapshot: engine.getSnapshot(new Date().toISOString(), {
            includeAllUniverseStocks: false,
            limit: 120,
            userId: authUser.userId,
          }),
        });
      }

      case "UPDATE_CONTROLS": {
        const controls = engine.updateAutomationControls({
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
          snapshot: engine.getSnapshot(new Date().toISOString(), {
            includeAllUniverseStocks: false,
            limit: 120,
            userId: authUser.userId,
          }),
        });
      }

      case "MONITOR_PRICE_UPDATE": {
        if (!body.symbol || typeof body.price !== "number") {
          return NextResponse.json(
            { ok: false, error: "symbol and numeric price are required" },
            { status: 400 }
          );
        }
        const monitorRes = engine.monitorPositionPriceUpdate({
          symbol: body.symbol,
          price: body.price,
          high: body.high,
          low: body.low,
          timestampIso: body.timestampIso,
        });
        return NextResponse.json({
          ok: true,
          ...monitorRes,
          snapshot: engine.getSnapshot(new Date().toISOString(), {
            includeAllUniverseStocks: false,
            limit: 120,
            userId: authUser.userId,
          }),
        });
      }

      case "RELOAD_PERSISTED_UNIVERSE": {
        if (requireDurable) {
          await engine.hydrateLifecycleForUserAsync(authUser.userId);
        }
        await engine.hydrateFromProductionSourcesAsync({
          forceReload: true,
        });
        return NextResponse.json({
          ok: true,
          snapshot: engine.getSnapshot(new Date().toISOString(), {
            includeAllUniverseStocks: false,
            limit: 120,
            userId: authUser.userId,
          }),
        });
      }

      case "REFRESH_UNIVERSE": {
        const refreshRes = await engine.refreshProductionUniverseBatchAsync({
          batchSize: 25,
        });
        return NextResponse.json({
          ok: true,
          refresh: refreshRes,
          snapshot: engine.getSnapshot(new Date().toISOString(), {
            includeAllUniverseStocks: false,
            limit: 120,
            userId: authUser.userId,
          }),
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
        const refreshRes = await engine.refreshSymbolsAsync(targetSymbols);
        return NextResponse.json({
          ok: true,
          refresh: refreshRes,
          snapshot: engine.getSnapshot(new Date().toISOString(), {
            includeAllUniverseStocks: false,
            limit: 120,
            userId: authUser.userId,
          }),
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
    if (err instanceof LifecyclePersistenceError) {
      return NextResponse.json(
        { ok: false, code: err.code, error: err.message },
        { status: err.statusCode }
      );
    }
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

