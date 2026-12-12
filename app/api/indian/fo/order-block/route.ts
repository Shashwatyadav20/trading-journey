import { NextRequest, NextResponse } from "next/server";
import {
  type FOCandle,
  type FOOrderBlockConfig,
  type FOOrderBlockSymbol,
  evaluateMultiTfOrderBlockStrategy,
  getIstClock,
  sanitizeOrderBlockConfig,
} from "@/lib/indian/foOrderBlockEngine";

export const dynamic = "force-dynamic";

const YAHOO_SPOT_SYMBOL: Record<FOOrderBlockSymbol, string> = {
  NIFTY: "^NSEI",
  BANKNIFTY: "^NSEBANK",
  SENSEX: "^BSESN",
};

function normalizeSymbol(raw?: string | null): FOOrderBlockSymbol {
  const s = (raw ?? "NIFTY").trim().toUpperCase();
  if (s === "BANKNIFTY" || s === "SENSEX") return s;
  return "NIFTY";
}

async function fetchYahooIntradayCandles(
  yahooSymbol: string,
  interval: "15m" | "60m",
  range = "60d"
): Promise<FOCandle[]> {
  const encoded = encodeURIComponent(yahooSymbol);
  const hosts = ["query1.finance.yahoo.com", "query2.finance.yahoo.com"];
  const intervalMs = interval === "15m" ? 15 * 60 * 1000 : 60 * 60 * 1000;
  const nowMs = Date.now();

  for (const host of hosts) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    try {
      const url = `https://${host}/v8/finance/chart/${encoded}?range=${range}&interval=${interval}&includePrePost=false`;
      const res = await fetch(url, {
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
          Accept: "application/json",
        },
        signal: controller.signal,
        cache: "no-store",
      });
      if (!res.ok) continue;
      const json = await res.json();
      const result = json?.chart?.result?.[0];
      if (!result) continue;

      const timestamps: number[] = result.timestamp ?? [];
      const quote = result.indicators?.quote?.[0] ?? {};
      const out: FOCandle[] = [];

      for (let i = 0; i < timestamps.length; i++) {
        const tsMs = timestamps[i] * 1000;
        const open = quote.open?.[i];
        const high = quote.high?.[i];
        const low = quote.low?.[i];
        const close = quote.close?.[i];
        if (
          typeof open === "number" &&
          typeof high === "number" &&
          typeof low === "number" &&
          typeof close === "number" &&
          open > 0 &&
          close > 0 &&
          high >= low
        ) {
          out.push({
            timestampIso: new Date(tsMs).toISOString(),
            open: Math.round(open * 100) / 100,
            high: Math.round(high * 100) / 100,
            low: Math.round(low * 100) / 100,
            close: Math.round(close * 100) / 100,
            isComplete: tsMs + intervalMs <= nowMs,
          });
        }
      }
      if (out.length > 0) return out;
    } catch {
      // Try next Yahoo host
    } finally {
      clearTimeout(timer);
    }
  }
  return [];
}

/** Aggregates closed 1H NSE session candles into 4H blocks (max 4 hourly bars per IST day). */
function aggregate1hTo4hCandles(candles1h: FOCandle[]): FOCandle[] {
  const closed = candles1h.filter((c) => c.isComplete !== false);
  const byDay = new Map<string, FOCandle[]>();
  for (const c of closed) {
    const { dateKey } = getIstClock(Date.parse(c.timestampIso));
    const arr = byDay.get(dateKey) ?? [];
    arr.push(c);
    byDay.set(dateKey, arr);
  }

  const out: FOCandle[] = [];
  for (const [, dayBars] of Array.from(byDay.entries()).sort(([a], [b]) =>
    a.localeCompare(b)
  )) {
    for (let i = 0; i < dayBars.length; i += 4) {
      const chunk = dayBars.slice(i, i + 4);
      if (chunk.length === 0) continue;
      out.push({
        timestampIso: chunk[0].timestampIso,
        open: chunk[0].open,
        high: Math.max(...chunk.map((b) => b.high)),
        low: Math.min(...chunk.map((b) => b.low)),
        close: chunk[chunk.length - 1].close,
        isComplete: true,
      });
    }
  }
  return out;
}

async function runOrderBlockEvaluation(
  symbol: FOOrderBlockSymbol,
  config?: Partial<FOOrderBlockConfig>
) {
  const yahooSym = YAHOO_SPOT_SYMBOL[symbol];
  const [candles15m, candles1h] = await Promise.all([
    fetchYahooIntradayCandles(yahooSym, "15m", "60d"),
    fetchYahooIntradayCandles(yahooSym, "60m", "60d"),
  ]);

  if (candles15m.length < 30 || candles1h.length < 25) {
    return NextResponse.json(
      {
        ok: false,
        dataAvailable: false,
        symbol,
        error: `Real-market Yahoo Finance candles unavailable for ${symbol} (${yahooSym}). Zero mock fallback applied.`,
      },
      { status: 503 }
    );
  }

  const candles4h = aggregate1hTo4hCandles(candles1h);
  const evaluation = evaluateMultiTfOrderBlockStrategy({
    symbol,
    candlesByTimeframe: {
      "15m": candles15m,
      "1H": candles1h,
      "4H": candles4h,
    },
    config,
  });

  return NextResponse.json({
    ok: true,
    dataAvailable: true,
    source: "YAHOO_FINANCE_REAL_SPOT",
    candleCounts: {
      "15m": candles15m.length,
      "1H": candles1h.length,
      "4H": candles4h.length,
    },
    evaluation,
  });
}

export async function GET(req: NextRequest) {
  const symbol = normalizeSymbol(req.nextUrl.searchParams.get("symbol"));
  return runOrderBlockEvaluation(symbol);
}

export async function POST(req: NextRequest) {
  try {
    const raw: unknown = await req.json();
    const body =
      raw && typeof raw === "object" && !Array.isArray(raw)
        ? (raw as { symbol?: string; config?: Partial<FOOrderBlockConfig> })
        : {};
    const symbol = normalizeSymbol(body.symbol);
    const config = sanitizeOrderBlockConfig(body.config);
    return runOrderBlockEvaluation(symbol, config);
  } catch (err: unknown) {
    return NextResponse.json(
      {
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : "Invalid F&O Order Block request",
      },
      { status: 400 }
    );
  }
}

