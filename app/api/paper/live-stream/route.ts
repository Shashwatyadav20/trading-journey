import { NextRequest } from "next/server";
import { automatedBreakoutPaperTradingEngine } from "../../../../backend/src/paper/AutomatedBreakoutPaperTradingEngine";
import { aiStockPatternAndPaperTradeEngine } from "../../../../backend/src/ai/breakout/AIStockPatternAndPaperTradeEngine";
import { livePaperMarketFeedService } from "../../../../backend/src/paper/LivePaperMarketFeedService";
import {
  authErrorToResponse,
  verifyNextApiAuth,
  type VerifyNextApiDeps,
} from "../../../../lib/auth/verifyNextApiAuth";

export const dynamic = "force-dynamic";

export async function handleLiveStreamGet(
  req: NextRequest,
  authDeps?: VerifyNextApiDeps
) {
  try {
    await verifyNextApiAuth(req, authDeps);
  } catch (err) {
    const authResp = authErrorToResponse(err);
    if (authResp) return authResp;
    return new Response("Unauthorized", { status: 401 });
  }

  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      let closed = false;

      const sendSnapshot = async (syncLive: boolean) => {
        if (closed) return;
        try {
          if (syncLive) {
            await livePaperMarketFeedService.syncOpenPositionsLivePrices({
              minIntervalMs: 3000,
            });
          }
          if (closed) return;
          const payload = {
            ok: true,
            liveTrading: false,
            brokerExecution: false,
            snapshot: automatedBreakoutPaperTradingEngine.getSnapshot(),
            scannerControls: aiStockPatternAndPaperTradeEngine.getControlState(),
            intradaySeriesBySymbol:
              livePaperMarketFeedService.getIntradaySeriesMap(),
            feedStatus: livePaperMarketFeedService.getFeedStatus(),
            serverTimestampIso: new Date().toISOString(),
          };
          controller.enqueue(
            encoder.encode(`event: paper_update\ndata: ${JSON.stringify(payload)}\n\n`)
          );
        } catch (err: unknown) {
          if (closed) return;
          const errPayload = {
            ok: false,
            error:
              err instanceof Error ? err.message : "Live paper stream error",
            feedStatus: livePaperMarketFeedService.getFeedStatus(),
          };
          controller.enqueue(
            encoder.encode(`event: paper_error\ndata: ${JSON.stringify(errPayload)}\n\n`)
          );
        }
      };

      await sendSnapshot(true);

      const timer = setInterval(() => {
        void sendSnapshot(true);
      }, 5000);

      req.signal.addEventListener("abort", () => {
        closed = true;
        clearInterval(timer);
        try {
          controller.close();
        } catch {
          // already closed
        }
      });
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}

export async function GET(req: NextRequest) {
  return handleLiveStreamGet(req);
}
