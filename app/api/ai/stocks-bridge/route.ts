import { NextRequest, NextResponse } from "next/server";
import {
  aiStocksDataBridgeService,
  type AIStocksBridgeQueryOptions,
} from "../../../../backend/src/ai/breakout/AIStocksDataBridgeService";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  try {
    const sp = req.nextUrl.searchParams;
    const force = sp.get("force") === "true";
    if (force) {
      aiStocksDataBridgeService.invalidateCache();
    }

    const rawSymbols = sp.get("symbols");
    const symbols = rawSymbols
      ? rawSymbols
          .split(",")
          .map((s) =>
            s
              .trim()
              .toUpperCase()
              .replace(/^NSE:/, "")
              .replace(/\.(NS|BO)$/, "")
          )
          .filter(Boolean)
          .slice(0, 50)
      : undefined;

    const query: AIStocksBridgeQueryOptions = {
      tab:
        (sp.get("tab") as AIStocksBridgeQueryOptions["tab"]) ?? "ALL_EVALUATED",
      includeVcp: sp.get("includeVcp") === "true",
      forceVcpRefresh: force,
      symbols,
      vcpStage:
        (sp.get("vcpStage") as AIStocksBridgeQueryOptions["vcpStage"]) ?? "ALL",
      search: sp.get("search") ?? undefined,
      sector: sp.get("sector") ?? undefined,
      lifecycleStatus:
        (sp.get(
          "lifecycleStatus"
        ) as AIStocksBridgeQueryOptions["lifecycleStatus"]) ?? "ALL",
      scoreFilter:
        (sp.get("scoreFilter") as AIStocksBridgeQueryOptions["scoreFilter"]) ??
        "ALL",
      verificationFilter:
        (sp.get(
          "verificationFilter"
        ) as AIStocksBridgeQueryOptions["verificationFilter"]) ?? "ALL",
      sortBy:
        (sp.get("sortBy") as AIStocksBridgeQueryOptions["sortBy"]) ??
        "priority_4h_desc",
      limit: sp.get("limit") ? Number(sp.get("limit")) : 3000,
      offset: sp.get("offset") ? Number(sp.get("offset")) : 0,
    };

    const result = await aiStocksDataBridgeService.queryEvaluatedStocks(query);
    return NextResponse.json(result);
  } catch (err: unknown) {
    return NextResponse.json(
      {
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : "Failed to load AI Stocks Data Bridge",
      },
      { status: 500 }
    );
  }
}

