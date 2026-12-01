import { FastifyInstance, FastifyPluginAsync } from "fastify";
import { authenticateRequest, getVerifiedUser } from "../auth/middleware";
import {
  ExperimentalPaperTradeManager,
  experimentalPaperTradeManager,
  type ExperimentalStrategyId,
} from "../indian/experimentalPaper/ExperimentalPaperTradeManager";

export function buildExperimentalPaperRoutes(
  manager: ExperimentalPaperTradeManager = experimentalPaperTradeManager
): FastifyPluginAsync {
  return async (fastify: FastifyInstance) => {
    fastify.get(
      "/api/indian/experimental-paper/status",
      { preHandler: [authenticateRequest] },
      async (request, reply) => {
        getVerifiedUser(request);
        const status = await manager.getStatus();
        return reply.send({ success: true, ...status });
      }
    );

    fastify.get(
      "/api/indian/experimental-paper/trades",
      { preHandler: [authenticateRequest] },
      async (request, reply) => {
        getVerifiedUser(request);
        const query = (request.query || {}) as {
          strategyId?: ExperimentalStrategyId;
          status?: "OPEN" | "CLOSED" | "EXPIRED_SETTLED";
        };
        const trades = await manager.listTrades({
          strategyId: query.strategyId,
          status: query.status,
        });
        const realizedPnlInr =
          Math.round(
            trades
              .filter((t) => t.status !== "OPEN")
              .reduce((s, t) => s + t.realizedPnlInr, 0) * 100
          ) / 100;
        const unrealizedPnlInr =
          Math.round(
            trades
              .filter((t) => t.status === "OPEN")
              .reduce((s, t) => s + t.unrealizedPnlInr, 0) * 100
          ) / 100;
        const totalChargesInr =
          Math.round(trades.reduce((s, t) => s + t.chargesInr, 0) * 100) / 100;
        return reply.send({
          success: true,
          experimentalPaperMode: true,
          totals: {
            openCount: trades.filter((t) => t.status === "OPEN").length,
            closedCount: trades.filter((t) => t.status !== "OPEN").length,
            realizedPnlInr,
            unrealizedPnlInr,
            totalChargesInr,
          },
          trades,
        });
      }
    );

    fastify.post(
      "/api/indian/experimental-paper/toggle",
      { preHandler: [authenticateRequest] },
      async (request, reply) => {
        const user = getVerifiedUser(request);
        const body = (request.body || {}) as {
          strategyId?: ExperimentalStrategyId;
          enabled?: boolean;
        };
        const strategyId: ExperimentalStrategyId = body.strategyId ?? "STRATEGY_01";
        if (strategyId !== "STRATEGY_01" && strategyId !== "STRATEGY_02") {
          return reply.status(400).send({
            success: false,
            error: `Invalid strategyId: ${String(strategyId)}`,
          });
        }
        if (typeof body.enabled !== "boolean") {
          return reply.status(400).send({
            success: false,
            error: "Boolean field `enabled` is required.",
          });
        }
        try {
          const config = await manager.setStrategyEnabled(
            strategyId,
            body.enabled,
            user.userId
          );
          return reply.send({
            success: true,
            liveTrading: false,
            brokerExecutionEnabled: false,
            config,
          });
        } catch (err: any) {
          return reply.status(403).send({
            success: false,
            error: err?.message ?? "Toggle rejected.",
          });
        }
      }
    );

    fastify.post(
      "/api/indian/experimental-paper/trades/:id/emergency-close",
      { preHandler: [authenticateRequest] },
      async (request, reply) => {
        const user = getVerifiedUser(request);
        const { id } = request.params as { id: string };
        const body = (request.body || {}) as { marketPrice?: number };
        const existing = await manager.listTrades();
        const found = existing.find((t) => t.tradeId === id);
        if (!found) {
          return reply.status(404).send({
            success: false,
            error: `Experimental paper trade ${id} not found.`,
          });
        }
        const marketPrice =
          typeof body.marketPrice === "number" && body.marketPrice > 0
            ? body.marketPrice
            : found.currentPrice;
        try {
          const closed = await manager.emergencyCloseTrade({
            tradeId: id,
            marketPrice,
            actor: user.userId,
          });
          return reply.send({ success: true, trade: closed });
        } catch (err: any) {
          return reply.status(400).send({
            success: false,
            error: err?.message ?? "Emergency close failed.",
          });
        }
      }
    );
  };
}

export default buildExperimentalPaperRoutes();

