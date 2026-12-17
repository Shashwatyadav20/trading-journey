import { FastifyInstance, FastifyPluginAsync } from "fastify";
import { authenticateRequest, getVerifiedUser } from "../auth/middleware";
import {
  AIBreakoutLifecycleEngine,
  aiBreakoutLifecycleEngine,
  type AIBreakoutEligibilityInput,
} from "../ai/breakout/AIBreakoutLifecycleEngine";
import {
  AIStocksDataBridgeService,
  aiStocksDataBridgeService,
  type AIStocksBridgeQueryOptions,
} from "../ai/breakout/AIStocksDataBridgeService";
import { aiStockPatternAndPaperTradeEngine } from "../ai/breakout/AIStockPatternAndPaperTradeEngine";
import {
  isTelegramConfigured,
  sendTelegramMessage,
} from "../alerts/telegram/TelegramClient";
import { automatedBreakoutPaperTradingEngine } from "../paper/AutomatedBreakoutPaperTradingEngine";

export function buildAIBreakoutRoutes(
  engine: AIBreakoutLifecycleEngine = aiBreakoutLifecycleEngine,
  dataBridge: AIStocksDataBridgeService = aiStocksDataBridgeService
): FastifyPluginAsync {
  return async (fastify: FastifyInstance) => {
    /**
     * GET /api/ai/stocks-bridge
     * Full Universe AI Stocks Data Bridge + Automatic Lifecycle endpoint.
     * Returns all genuinely AI-evaluated stocks across persisted research datasets
     * (never capped at 5, never fabricates data, never includes raw unscanned universe listings)
     * with strictly separated score semantics (aiConvictionScore, strategy03Priority4hScore,
     * breakoutSetupScore, fundamentalResearchScore) and deduplicated 1-record-per-symbol lifecycle.
     */
    fastify.get(
      "/api/ai/stocks-bridge",
      { preHandler: [authenticateRequest] },
      async (request, reply) => {
        getVerifiedUser(request);
        const q = (request.query || {}) as Record<string, string | undefined>;
        const queryOpts: AIStocksBridgeQueryOptions = {
          tab: (q.tab as AIStocksBridgeQueryOptions["tab"]) ?? "ALL_EVALUATED",
          search: q.search,
          sector: q.sector,
          lifecycleStatus:
            (q.lifecycleStatus as AIStocksBridgeQueryOptions["lifecycleStatus"]) ??
            "ALL",
          scoreFilter:
            (q.scoreFilter as AIStocksBridgeQueryOptions["scoreFilter"]) ?? "ALL",
          verificationFilter:
            (q.verificationFilter as AIStocksBridgeQueryOptions["verificationFilter"]) ??
            "ALL",
          sortBy:
            (q.sortBy as AIStocksBridgeQueryOptions["sortBy"]) ?? "priority_4h_desc",
          limit: q.limit ? Number(q.limit) : 3000,
          offset: q.offset ? Number(q.offset) : 0,
        };
        const result = await dataBridge.queryEvaluatedStocks(queryOpts);
        return reply.send(result);
      }
    );
    /**
     * GET /api/ai/breakout-pipeline
     * Returns the full AI Breakout lifecycle pipeline state:
     * - config (AI_BREAKOUT_AUTO_PAPER_ENABLED=false default, approvalLocked, liveTradingEnabled=false)
     * - setups (unified 85+ lifecycle pipeline)
     * - trades (open and closed AI BREAKOUT PAPER positions)
     * - transitions (state machine history)
     * - slHistory (manual stop loss change audit trail)
     * - tpHistory (AI target recalculation history)
     * - auditLogs
     */
    fastify.get(
      "/api/ai/breakout-pipeline",
      { preHandler: [authenticateRequest] },
      async (request, reply) => {
        getVerifiedUser(request);
        const state = await engine.getFullPipelineState();
        return reply.send({
          ok: true,
          liveTradingEnabled: false,
          brokerExecutionEnabled: false,
          ...state,
        });
      }
    );

    /**
     * POST /api/ai/breakout-pipeline/evaluate
     * Evaluates or advances a stock candidate through the 9-stage AI Breakout state machine.
     */
    fastify.post(
      "/api/ai/breakout-pipeline/evaluate",
      { preHandler: [authenticateRequest] },
      async (request, reply) => {
        getVerifiedUser(request);
        const body = (request.body || {}) as AIBreakoutEligibilityInput;
        if (!body.symbol || !String(body.symbol).trim()) {
          return reply.status(400).send({
            ok: false,
            error: "symbol is required.",
          });
        }
        try {
          const res = await engine.evaluateAndAdvanceCandidate(body);
          return reply.send({
            ok: true,
            ...res,
          });
        } catch (err: unknown) {
          return reply.status(400).send({
            ok: false,
            error: err instanceof Error ? err.message : "Evaluation failed.",
          });
        }
      }
    );

    /**
     * POST /api/ai/breakout-pipeline/setup/:setupId/manual-sl
     * Sets or updates the user-controlled manual Stop Loss on a pre-trade setup.
     */
    fastify.post(
      "/api/ai/breakout-pipeline/setup/:setupId/manual-sl",
      { preHandler: [authenticateRequest] },
      async (request, reply) => {
        const user = getVerifiedUser(request);
        const { setupId } = request.params as { setupId: string };
        const body = (request.body || {}) as {
          manualStopLoss?: number;
          reason?: string;
        };
        if (typeof body.manualStopLoss !== "number") {
          return reply.status(400).send({
            ok: false,
            error: "Numeric manualStopLoss is required.",
          });
        }
        try {
          const setup = await engine.setSetupManualStopLoss({
            setupId,
            manualStopLoss: body.manualStopLoss,
            actor: user.userId,
            reason: body.reason,
          });
          return reply.send({ ok: true, setup });
        } catch (err: unknown) {
          return reply.status(400).send({
            ok: false,
            error: err instanceof Error ? err.message : "Failed to update manual Stop Loss.",
          });
        }
      }
    );

    /**
     * POST /api/ai/breakout-pipeline/setup/:setupId/activate-paper
     * Activates a BREAKOUT_CONFIRMED setup with a valid manual Stop Loss into an active paper trade.
     */
    fastify.post(
      "/api/ai/breakout-pipeline/setup/:setupId/activate-paper",
      { preHandler: [authenticateRequest] },
      async (request, reply) => {
        const user = getVerifiedUser(request);
        const { setupId } = request.params as { setupId: string };
        const body = (request.body || {}) as {
          manualStopLoss?: number;
          allowWhenAutoDisabled?: boolean;
        };
        try {
          const res = await engine.activatePaperTradeForSetup({
            setupId,
            manualStopLoss: body.manualStopLoss,
            actor: user.userId,
            allowWhenAutoDisabled: Boolean(body.allowWhenAutoDisabled),
          });
          return reply.send({
            ok: true,
            liveTradingEnabled: false,
            brokerExecutionEnabled: false,
            ...res,
          });
        } catch (err: unknown) {
          return reply.status(400).send({
            ok: false,
            error: err instanceof Error ? err.message : "Failed to activate paper trade.",
          });
        }
      }
    );

    /**
     * POST /api/ai/breakout-pipeline/trade/:tradeId/manual-sl
     * Updates the user-controlled manual Stop Loss on an active AI BREAKOUT PAPER position.
     */
    fastify.post(
      "/api/ai/breakout-pipeline/trade/:tradeId/manual-sl",
      { preHandler: [authenticateRequest] },
      async (request, reply) => {
        const user = getVerifiedUser(request);
        const { tradeId } = request.params as { tradeId: string };
        const body = (request.body || {}) as {
          newStopLoss?: number;
          reason?: string;
          explicitUserWidenConfirmed?: boolean;
        };
        if (typeof body.newStopLoss !== "number") {
          return reply.status(400).send({
            ok: false,
            error: "Numeric newStopLoss is required.",
          });
        }
        try {
          const res = await engine.updateActiveTradeManualStopLoss({
            tradeId,
            newStopLoss: body.newStopLoss,
            actor: user.userId,
            reason: body.reason,
            explicitUserWidenConfirmed: Boolean(body.explicitUserWidenConfirmed),
          });
          return reply.send({ ok: true, ...res });
        } catch (err: unknown) {
          return reply.status(400).send({
            ok: false,
            error: err instanceof Error ? err.message : "Failed to update Stop Loss.",
          });
        }
      }
    );

    /**
     * POST /api/ai/breakout-pipeline/trade/:tradeId/recalculate-tp
     * Recalculates AI Target Price with full audit history (old vs new target + rationale).
     */
    fastify.post(
      "/api/ai/breakout-pipeline/trade/:tradeId/recalculate-tp",
      { preHandler: [authenticateRequest] },
      async (request, reply) => {
        const user = getVerifiedUser(request);
        const { tradeId } = request.params as { tradeId: string };
        const body = (request.body || {}) as {
          resistanceLevels?: number[];
          atr?: number;
          reasonForRecalculation?: string;
        };
        try {
          const res = await engine.recalculateAITargetForTrade({
            tradeId,
            resistanceLevels: body.resistanceLevels,
            atr: body.atr,
            reasonForRecalculation:
              body.reasonForRecalculation ?? "Structural volatility / resistance update",
            actor: user.userId,
          });
          return reply.send({ ok: true, ...res });
        } catch (err: unknown) {
          return reply.status(400).send({
            ok: false,
            error: err instanceof Error ? err.message : "Failed to recalculate AI Target.",
          });
        }
      }
    );

    /**
     * POST /api/ai/breakout-pipeline/trade/:tradeId/evaluate-price
     * Evaluates a market price or completed candle against an active paper trade (TP / SL hit check).
     */
    fastify.post(
      "/api/ai/breakout-pipeline/trade/:tradeId/evaluate-price",
      { preHandler: [authenticateRequest] },
      async (request, reply) => {
        getVerifiedUser(request);
        const { tradeId } = request.params as { tradeId: string };
        const body = (request.body || {}) as {
          currentPrice?: number;
          candle?: {
            timestampIso: string;
            open: number;
            high: number;
            low: number;
            close: number;
          };
        };
        try {
          const trade = await engine.evaluateMarketUpdateForActiveTrade({
            tradeId,
            currentPrice: body.currentPrice,
            candle: body.candle,
          });
          return reply.send({ ok: true, trade });
        } catch (err: unknown) {
          return reply.status(400).send({
            ok: false,
            error: err instanceof Error ? err.message : "Failed to evaluate price update.",
          });
        }
      }
    );

    /**
     * POST /api/ai/breakout-pipeline/trade/:tradeId/close
     * Manually closes an active AI BREAKOUT PAPER position.
     */
    fastify.post(
      "/api/ai/breakout-pipeline/trade/:tradeId/close",
      { preHandler: [authenticateRequest] },
      async (request, reply) => {
        const user = getVerifiedUser(request);
        const { tradeId } = request.params as { tradeId: string };
        const body = (request.body || {}) as {
          exitPrice?: number;
          reason?: string;
        };
        try {
          const trade = await engine.closePaperTradeManually({
            tradeId,
            exitPrice: body.exitPrice,
            actor: user.userId,
            reason: body.reason,
          });
          return reply.send({ ok: true, trade });
        } catch (err: unknown) {
          return reply.status(400).send({
            ok: false,
            error: err instanceof Error ? err.message : "Failed to close paper trade.",
          });
        }
      }
    );

    /**
     * POST /api/ai/breakout-pipeline/config
     * Controls paper automation toggle (locked OFF by default; requires explicit unlock + paper-only confirmation).
     */
    fastify.post(
      "/api/ai/breakout-pipeline/config",
      { preHandler: [authenticateRequest] },
      async (request, reply) => {
        const user = getVerifiedUser(request);
        const body = (request.body || {}) as {
          autoPaperEnabled?: boolean;
          unlockApproval?: boolean;
          paperOnlyConfirmation?: boolean;
        };
        if (typeof body.autoPaperEnabled !== "boolean") {
          return reply.status(400).send({
            ok: false,
            error: "Boolean autoPaperEnabled is required.",
          });
        }
        try {
          const config = await engine.setPaperAutomationConfig({
            autoPaperEnabled: body.autoPaperEnabled,
            unlockApproval: body.unlockApproval,
            paperOnlyConfirmation: body.paperOnlyConfirmation,
            actor: user.userId,
          });
          return reply.send({
            ok: true,
            liveTradingEnabled: false,
            brokerExecutionEnabled: false,
            config,
          });
        } catch (err: unknown) {
          return reply.status(403).send({
            ok: false,
            error: err instanceof Error ? err.message : "Paper automation config rejected.",
          });
        }
      }
    );

    /**
     * GET /api/ai/pattern-scanner
     * Phase 20/21/23.1 Pattern Scanner & Paper Lifecycle Snapshot (hydrated from Supabase/persisted universe).
     */
    fastify.get(
      "/api/ai/pattern-scanner",
      { preHandler: [authenticateRequest] },
      async (request, reply) => {
        getVerifiedUser(request);
        const q = (request.query || {}) as Record<string, string | undefined>;
        const includeAll = q.all === "true";
        const limitNum = Number(q.limit ?? 120);
        const limit =
          Number.isFinite(limitNum) && limitNum > 0
            ? Math.min(limitNum, 2500)
            : 120;

        await aiStockPatternAndPaperTradeEngine.hydrateFromProductionSourcesAsync(
          { forceReload: q.refresh === "true" }
        );
        const snapshot = aiStockPatternAndPaperTradeEngine.getSnapshot(
          new Date().toISOString(),
          {
            includeAllUniverseStocks: includeAll,
            limit: includeAll ? undefined : limit,
          }
        );
        return reply.send({
          ok: true,
          liveTrading: false,
          brokerExecution: false,
          realBrokerOrders: 0,
          paperTradingOnly: true,
          failClosedOnRiskFailure: true,
          snapshot,
        });
      }
    );

    /**
     * POST /api/ai/telegram/test
     * Sends one clearly labelled [TEST] Telegram connectivity alert without creating or modifying any paper trade.
     */
    fastify.post(
      "/api/ai/telegram/test",
      { preHandler: [authenticateRequest] },
      async (request, reply) => {
        getVerifiedUser(request);
        const nowIso = new Date().toISOString();
        const messageText = [
          `[TEST] AI Stock Swing Paper Trading Connectivity Check (Render Backend)`,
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
        return reply
          .status(result.sent ? 200 : result.blocked ? 403 : 503)
          .send({
            ok: result.sent,
            configured: isTelegramConfigured(),
            sent: result.sent,
            blocked: Boolean(result.blocked),
            reason: result.reason ?? null,
            error: result.error ?? null,
            telegramStatus:
              automatedBreakoutPaperTradingEngine.getTelegramStatusSummary(),
            noTradeCreated: true,
          });
      }
    );
  };
}

export default buildAIBreakoutRoutes();

