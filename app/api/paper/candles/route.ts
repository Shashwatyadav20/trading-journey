import { NextRequest, NextResponse } from "next/server";
import {
  authErrorToResponse,
  verifyNextApiAuth,
  type VerifyNextApiDeps,
} from "../../../../lib/auth/verifyNextApiAuth";

export const dynamic = "force-dynamic";

export type PaperChartTimeframe = "1m" | "5m" | "15m" | "1H" | "4H" | "1D";

export interface PaperOhlcvBar {
  time: number; // UNIX epoch seconds (required by lightweight-charts)
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

const TIMEFRAME_CONFIG: Record<
  PaperChartTimeframe,
  { range: string; interval: string; resample4h?: boolean }
> = {
  "1m": { range: "1d", interval: "1m" },
  "5m": { range: "5d", interval: "5m" },
  "15m": { range: "10d", interval: "15m" },
  "1H": { range: "1mo", interval: "60m" },
  "4H": { range: "3mo", interval: "60m", resample4h: true },
  "1D": { range: "6mo", interval: "1d" },
};

function resample1hToNse4h(bars: PaperOhlcvBar[]): PaperOhlcvBar[] {
  const groups = new Map<string, PaperOhlcvBar[]>();
  for (const bar of bars) {
    // Convert UTC seconds to IST (+05:30)
    const istDateObj = new Date((bar.time + 330 * 60) * 1000);
    const istDate = istDateObj.toISOString().slice(0, 10);
    const mins = istDateObj.getUTCHours() * 60 + istDateObj.getUTCMinutes();
    const block = mins < 13 * 60 + 15 ? "AM" : "PM";
    const key = `${istDate}_${block}`;
    const arr = groups.get(key) ?? [];
    arr.push(bar);
    groups.set(key, arr);
  }
  const out: PaperOhlcvBar[] = [];
  for (const key of [...groups.keys()].sort()) {
    const group = groups.get(key)!;
    out.push({
      time: group[0].time,
      open: group[0].open,
      high: Math.max(...group.map((g) => g.high)),
      low: Math.min(...group.map((g) => g.low)),
      close: group[group.length - 1].close,
      volume: group.reduce((acc, g) => acc + g.volume, 0),
    });
  }
  return out;
}

export async function handlePaperCandlesGet(
  req: NextRequest,
  authDeps?: VerifyNextApiDeps
) {
  try {
    await verifyNextApiAuth(req, authDeps);
    const { searchParams } = new URL(req.url);
    const rawSymbol = (searchParams.get("symbol") || "").trim().toUpperCase();
    const cleanSymbol = rawSymbol.replace(/\.NS$/i, "").replace(/\.BO$/i, "");
    const rawTf = searchParams.get("timeframe");
    if (rawTf && !(rawTf in TIMEFRAME_CONFIG)) {
      return NextResponse.json(
        {
          ok: false,
          error: `Unsupported timeframe '${rawTf}'. Supported: 1m, 5m, 15m, 1H, 4H, 1D`,
          candles: [],
        },
        { status: 400 }
      );
    }
    const timeframe: PaperChartTimeframe = (rawTf as PaperChartTimeframe) || "15m";

    if (!cleanSymbol) {
      return NextResponse.json(
        { ok: false, error: "symbol query parameter is required", candles: [] },
        { status: 400 }
      );
    }

    const cfg = TIMEFRAME_CONFIG[timeframe];
    const yahooSym = encodeURIComponent(`${cleanSymbol}.NS`);
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${yahooSym}?range=${cfg.range}&interval=${cfg.interval}&includePrePost=false`;

    const res = await fetch(url, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(8000),
      cache: "no-store",
    });

    if (!res.ok) {
      return NextResponse.json(
        {
          ok: false,
          symbol: cleanSymbol,
          timeframe,
          error: `Market data provider returned HTTP ${res.status} for ${cleanSymbol}`,
          candles: [],
        },
        { status: 502 }
      );
    }

    const json = (await res.json()) as {
      chart?: {
        result?: Array<{
          meta?: { regularMarketPrice?: number };
          timestamp?: number[];
          indicators?: {
            quote?: Array<{
              open?: Array<number | null>;
              high?: Array<number | null>;
              low?: Array<number | null>;
              close?: Array<number | null>;
              volume?: Array<number | null>;
            }>;
          };
        }>;
      };
    };

    const result = json?.chart?.result?.[0];
    const timestamps = result?.timestamp ?? [];
    const quote = result?.indicators?.quote?.[0];

    if (!result || timestamps.length === 0 || !quote) {
      return NextResponse.json(
        {
          ok: false,
          symbol: cleanSymbol,
          timeframe,
          error: `No market candles available for ${cleanSymbol} (${timeframe})`,
          candles: [],
        },
        { status: 404 }
      );
    }

    const rawBars: PaperOhlcvBar[] = [];
    const seenTimes = new Set<number>();

    for (let i = 0; i < timestamps.length; i++) {
      const t = timestamps[i];
      const o = quote.open?.[i];
      const h = quote.high?.[i];
      const l = quote.low?.[i];
      const c = quote.close?.[i];
      const v = quote.volume?.[i] ?? 0;

      if (
        typeof t === "number" &&
        typeof o === "number" &&
        typeof h === "number" &&
        typeof l === "number" &&
        typeof c === "number" &&
        Number.isFinite(o) &&
        Number.isFinite(h) &&
        Number.isFinite(l) &&
        Number.isFinite(c) &&
        o > 0 &&
        h > 0 &&
        l > 0 &&
        c > 0 &&
        !seenTimes.has(t)
      ) {
        seenTimes.add(t);
        rawBars.push({
          time: t,
          open: Math.round(o * 100) / 100,
          high: Math.round(h * 100) / 100,
          low: Math.round(l * 100) / 100,
          close: Math.round(c * 100) / 100,
          volume: typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0,
        });
      }
    }

    rawBars.sort((a, b) => a.time - b.time);
    const candles = cfg.resample4h ? resample1hToNse4h(rawBars) : rawBars;

    return NextResponse.json({
      ok: true,
      symbol: cleanSymbol,
      timeframe,
      source: "YAHOO_FINANCE_LIVE",
      currentPrice: result.meta?.regularMarketPrice ?? candles[candles.length - 1]?.close ?? null,
      candles: candles.slice(-220),
    });
  } catch (err: unknown) {
    const authResp = authErrorToResponse(err);
    if (authResp) return authResp;
    return NextResponse.json(
      {
        ok: false,
        error:
          err instanceof Error && err.name === "AbortError"
            ? "Market candle request timed out."
            : err instanceof Error
            ? err.message
            : "Failed to load market candles",
        candles: [],
      },
      { status: 500 }
    );
  }
}

export async function GET(req: NextRequest) {
  return handlePaperCandlesGet(req);
}
