import { NextRequest, NextResponse } from "next/server";
import { FO_UNIVERSE } from "@/lib/indian/foQuantEngine";
import { getServerSupabaseAdminClient } from "@/lib/supabaseServer";
import {
  FO_HEDGE_CHECKLIST_SAFETY_INVARIANTS,
  computeAutoEntrySlTarget,
  computeBetaVsBenchmark,
  computeRsi14,
  computeSimpleMovingAverage,
  detectWeeklyMarketStructure,
  evaluateFoHedgeChecklist,
  evaluateFoPaperJournal,
  evaluateVcpSetup,
  type FODirection,
  type FOHedgeChecklistEvaluationInput,
} from "@/lib/indian/foHedgeChecklistEngine";
import {
  createFoHedgeJournalRows,
  deleteFoHedgeJournalRow,
  journalRowToEngineEntry,
  listFoHedgeJournalRows,
  normalizeJournalCreatePayload,
  patchFoHedgeJournalRow,
} from "@/lib/indian/foHedgeChecklistJournalStore";

export const dynamic = "force-dynamic";

interface DailyBar {
  dateKey: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

type FeedStatus = "LIVE" | "UNAVAILABLE";

let cachedYahooAuth: { cookie: string; crumb: string; expiresAtMs: number } | null =
  null;

const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

async function resolveOptionalUserId(req: NextRequest): Promise<string | null> {
  const authHeader = req.headers.get("authorization") ?? "";
  if (!authHeader.toLowerCase().startsWith("bearer ")) return null;
  const token = authHeader.slice(7).trim();
  if (!token || token === "undefined" || token === "null") return null;
  try {
    const supabase = getServerSupabaseAdminClient();
    const { data, error } = await supabase.auth.getUser(token);
    if (error || !data?.user?.id) return null;
    return data.user.id;
  } catch {
    return null;
  }
}

function resolveYahooSymbol(rawSymbol: string): {
  cleanSymbol: string;
  yahooSymbol: string;
  lotSize: number;
  instrumentType: "INDEX" | "STOCK";
} {
  const cleaned = rawSymbol.trim().toUpperCase().replace(/\.NS$/i, "");
  const match = FO_UNIVERSE.find(
    (u) => u.cleanSymbol.toUpperCase() === cleaned
  );
  if (match) {
    return {
      cleanSymbol: match.cleanSymbol,
      yahooSymbol: match.yahooSymbol,
      lotSize: match.lotSize,
      instrumentType: match.instrumentType,
    };
  }
  if (cleaned === "NIFTY") {
    return {
      cleanSymbol: "NIFTY",
      yahooSymbol: "^NSEI",
      lotSize: 75,
      instrumentType: "INDEX",
    };
  }
  if (cleaned === "BANKNIFTY") {
    return {
      cleanSymbol: "BANKNIFTY",
      yahooSymbol: "^NSEBANK",
      lotSize: 30,
      instrumentType: "INDEX",
    };
  }
  return {
    cleanSymbol: cleaned,
    yahooSymbol: `${cleaned}.NS`,
    lotSize: 250,
    instrumentType: "STOCK",
  };
}

async function fetchYahooDailyBars(
  yahooSymbol: string,
  range = "1y"
): Promise<{ bars: DailyBar[]; livePrice: number | null }> {
  const encoded = encodeURIComponent(yahooSymbol);
  const hosts = ["query1.finance.yahoo.com", "query2.finance.yahoo.com"];

  for (const host of hosts) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const url = `https://${host}/v8/finance/chart/${encoded}?range=${range}&interval=1d&includePrePost=false`;
      const res = await fetch(url, {
        headers: { "User-Agent": BROWSER_UA, Accept: "application/json" },
        signal: controller.signal,
        cache: "no-store",
      });
      if (!res.ok) continue;
      const json = await res.json();
      const result = json?.chart?.result?.[0];
      if (!result) continue;

      const metaPrice = result.meta?.regularMarketPrice;
      const livePrice =
        typeof metaPrice === "number" && Number.isFinite(metaPrice) && metaPrice > 0
          ? round2(metaPrice)
          : null;

      const timestamps: number[] = result.timestamp ?? [];
      const quote = result.indicators?.quote?.[0] ?? {};
      const out: DailyBar[] = [];

      for (let i = 0; i < timestamps.length; i++) {
        const open = quote.open?.[i];
        const high = quote.high?.[i];
        const low = quote.low?.[i];
        const close = quote.close?.[i];
        const volume = quote.volume?.[i] ?? 0;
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
            dateKey: new Date(timestamps[i] * 1000).toISOString().slice(0, 10),
            open: round2(open),
            high: round2(high),
            low: round2(low),
            close: round2(close),
            volume:
              typeof volume === "number" && Number.isFinite(volume) ? volume : 0,
          });
        }
      }
      if (out.length > 0) {
        if (livePrice !== null) {
          const last = out[out.length - 1];
          out[out.length - 1] = {
            ...last,
            close: livePrice,
            high: Math.max(last.high, livePrice),
            low: Math.min(last.low, livePrice),
          };
        }
        return { bars: out, livePrice };
      }
    } catch {
      // Try next host
    } finally {
      clearTimeout(timer);
    }
  }
  return { bars: [], livePrice: null };
}

async function getYahooAuthAsync(): Promise<{ cookie: string; crumb: string } | null> {
  const nowMs = Date.now();
  if (cachedYahooAuth && cachedYahooAuth.expiresAtMs > nowMs) {
    return cachedYahooAuth;
  }
  const c1 = new AbortController();
  const t1 = setTimeout(() => c1.abort(), 3000);
  try {
    const r1 = await fetch("https://fc.yahoo.com", {
      headers: { "User-Agent": BROWSER_UA },
      signal: c1.signal,
      cache: "no-store",
    });
    const setCookies =
      typeof r1.headers.getSetCookie === "function"
        ? r1.headers.getSetCookie()
        : r1.headers.get("set-cookie")
        ? [r1.headers.get("set-cookie")!]
        : [];
    const cookie = setCookies.map((c) => c.split(";")[0]).join("; ");
    if (!cookie) return null;

    const c2 = new AbortController();
    const t2 = setTimeout(() => c2.abort(), 3000);
    try {
      const r2 = await fetch("https://query1.finance.yahoo.com/v1/test/getcrumb", {
        headers: { "User-Agent": BROWSER_UA, Cookie: cookie },
        signal: c2.signal,
        cache: "no-store",
      });
      if (!r2.ok) return null;
      const crumb = (await r2.text()).trim();
      if (!crumb) return null;
      cachedYahooAuth = { cookie, crumb, expiresAtMs: nowMs + 60 * 60 * 1000 };
      return cachedYahooAuth;
    } finally {
      clearTimeout(t2);
    }
  } catch {
    return null;
  } finally {
    clearTimeout(t1);
  }
}

async function fetchYahooEarningsEventAsync(params: {
  yahooSymbol: string;
  instrumentType: "INDEX" | "STOCK";
  holdingDays: number;
}): Promise<{
  hasEarningsOrEventInHoldingWindow: boolean | null;
  nextEarningsDateIso: string | null;
  eventDetail: string | null;
  feedStatus: FeedStatus;
}> {
  if (params.instrumentType === "INDEX") {
    return {
      hasEarningsOrEventInHoldingWindow: false,
      nextEarningsDateIso: null,
      eventDetail: "Index (no single-stock earnings)",
      feedStatus: "LIVE",
    };
  }
  const auth = await getYahooAuthAsync();
  if (!auth) {
    return {
      hasEarningsOrEventInHoldingWindow: null,
      nextEarningsDateIso: null,
      eventDetail: null,
      feedStatus: "UNAVAILABLE",
    };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  try {
    const url = `https://query1.finance.yahoo.com/v10/finance/quoteSummary/${encodeURIComponent(
      params.yahooSymbol
    )}?modules=calendarEvents&crumb=${encodeURIComponent(auth.crumb)}`;
    const res = await fetch(url, {
      headers: {
        "User-Agent": BROWSER_UA,
        Accept: "application/json",
        Cookie: auth.cookie,
      },
      signal: controller.signal,
      cache: "no-store",
    });
    if (!res.ok) {
      return {
        hasEarningsOrEventInHoldingWindow: null,
        nextEarningsDateIso: null,
        eventDetail: null,
        feedStatus: "UNAVAILABLE",
      };
    }
    const json = await res.json();
    const earningsDates: Array<{ raw?: number }> =
      json?.quoteSummary?.result?.[0]?.calendarEvents?.earnings?.earningsDate ??
      [];
    const nowMs = Date.now();
    const upcoming = earningsDates
      .map((e) => (typeof e?.raw === "number" ? e.raw * 1000 : NaN))
      .filter((ms) => Number.isFinite(ms) && ms >= nowMs - 24 * 60 * 60 * 1000)
      .sort((a, b) => a - b);

    if (upcoming.length === 0) {
      return {
        hasEarningsOrEventInHoldingWindow: false,
        nextEarningsDateIso: null,
        eventDetail: "No upcoming earnings reported",
        feedStatus: "LIVE",
      };
    }
    const nextMs = upcoming[0];
    const daysUntil = (nextMs - nowMs) / (24 * 60 * 60 * 1000);
    const windowDays = Math.max(7, params.holdingDays + 2);
    const nextIso = new Date(nextMs).toISOString().slice(0, 10);
    return {
      hasEarningsOrEventInHoldingWindow: daysUntil <= windowDays,
      nextEarningsDateIso: nextIso,
      eventDetail: `Next earnings ${nextIso} (${Math.max(0, Math.round(daysUntil))}d away)`,
      feedStatus: "LIVE",
    };
  } catch {
    return {
      hasEarningsOrEventInHoldingWindow: null,
      nextEarningsDateIso: null,
      eventDetail: null,
      feedStatus: "UNAVAILABLE",
    };
  } finally {
    clearTimeout(timer);
  }
}

function parseNseExpiryDays(expiryStr: string): number | null {
  const ms = Date.parse(expiryStr);
  if (!Number.isFinite(ms)) return null;
  return Math.max(0, Math.ceil((ms - Date.now()) / (24 * 60 * 60 * 1000)));
}

async function fetchNseLiveEnrichmentAsync(params: {
  cleanSymbol: string;
  instrumentType: "INDEX" | "STOCK";
  direction: FODirection;
  spotPrice: number;
}): Promise<{
  fiiCashNetCr: number | null;
  fiiIndexFuturesNetCr: number | null;
  optionOpenInterest: number | null;
  bidAskSpreadPct: number | null;
  daysToExpiry: number | null;
  fiiCashStatus: FeedStatus;
  fiiFutStatus: FeedStatus;
  optionOiStatus: FeedStatus;
}> {
  const empty = {
    fiiCashNetCr: null,
    fiiIndexFuturesNetCr: null,
    optionOpenInterest: null,
    bidAskSpreadPct: null,
    daysToExpiry: null,
    fiiCashStatus: "UNAVAILABLE" as FeedStatus,
    fiiFutStatus: "UNAVAILABLE" as FeedStatus,
    optionOiStatus: "UNAVAILABLE" as FeedStatus,
  };

  const cHome = new AbortController();
  const tHome = setTimeout(() => cHome.abort(), 3000);
  let cookie = "";
  try {
    const rHome = await fetch("https://www.nseindia.com", {
      headers: {
        "User-Agent": BROWSER_UA,
        Accept: "text/html,application/xhtml+xml",
        "Accept-Language": "en-US,en;q=0.9",
      },
      signal: cHome.signal,
      cache: "no-store",
    });
    const setCookies =
      typeof rHome.headers.getSetCookie === "function"
        ? rHome.headers.getSetCookie()
        : rHome.headers.get("set-cookie")
        ? [rHome.headers.get("set-cookie")!]
        : [];
    cookie = setCookies.map((c) => c.split(";")[0]).join("; ");
  } catch {
    return empty;
  } finally {
    clearTimeout(tHome);
  }
  if (!cookie) return empty;

  const nseHeaders = {
    "User-Agent": BROWSER_UA,
    Accept: "application/json",
    Referer: "https://www.nseindia.com/",
    Cookie: cookie,
  };

  const ocUrl =
    params.instrumentType === "INDEX"
      ? `https://www.nseindia.com/api/option-chain-indices?symbol=${encodeURIComponent(params.cleanSymbol)}`
      : `https://www.nseindia.com/api/option-chain-equities?symbol=${encodeURIComponent(params.cleanSymbol)}`;

  const fetchJsonWithTimeout = async (url: string, ms: number): Promise<any | null> => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), ms);
    try {
      const res = await fetch(url, {
        headers: nseHeaders,
        signal: ctrl.signal,
        cache: "no-store",
      });
      if (!res.ok) return null;
      const text = await res.text();
      if (!text.startsWith("{") && !text.startsWith("[")) return null;
      return JSON.parse(text);
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  };

  const [ocJson, fiiJson] = await Promise.all([
    fetchJsonWithTimeout(ocUrl, 3500),
    fetchJsonWithTimeout("https://www.nseindia.com/api/fiidiiTradeReact", 3000),
  ]);

  let fiiCashNetCr: number | null = null;
  let fiiCashStatus: FeedStatus = "UNAVAILABLE";
  if (Array.isArray(fiiJson)) {
    const fiiRow = fiiJson.find((row: any) =>
      String(row?.category ?? "").toUpperCase().includes("FII")
    );
    const rawNet = Number(String(fiiRow?.netValue ?? "").replace(/,/g, ""));
    if (Number.isFinite(rawNet)) {
      fiiCashNetCr = round2(rawNet);
      fiiCashStatus = "LIVE";
    }
  }

  let optionOpenInterest: number | null = null;
  let bidAskSpreadPct: number | null = null;
  let daysToExpiry: number | null = null;
  let optionOiStatus: FeedStatus = "UNAVAILABLE";

  const records = ocJson?.records;
  const dataRows: any[] = Array.isArray(records?.data) ? records.data : [];
  const nearestExpiry: string | null = Array.isArray(records?.expiryDates)
    ? records.expiryDates[0] ?? null
    : null;
  if (nearestExpiry && dataRows.length > 0) {
    daysToExpiry = parseNseExpiryDays(nearestExpiry);
    const expiryRows = dataRows.filter(
      (r) => r?.expiryDate === nearestExpiry && typeof r?.strikePrice === "number"
    );
    if (expiryRows.length > 0) {
      expiryRows.sort(
        (a, b) =>
          Math.abs(a.strikePrice - params.spotPrice) -
          Math.abs(b.strikePrice - params.spotPrice)
      );
      const legKey = params.direction === "SHORT" ? "PE" : "CE";
      const leg = expiryRows[0]?.[legKey];
      if (leg) {
        const oi = Number(leg.openInterest);
        const bid = Number(leg.bidprice);
        const ask = Number(leg.askPrice);
        if (Number.isFinite(oi) && oi >= 0) {
          optionOpenInterest = oi;
          optionOiStatus = "LIVE";
        }
        if (Number.isFinite(bid) && Number.isFinite(ask) && bid >= 0 && ask > 0 && ask >= bid) {
          const mid = (bid + ask) / 2;
          if (mid > 0) {
            bidAskSpreadPct = round2(((ask - bid) / mid) * 100);
          }
        }
      }
    }
  }

  return {
    fiiCashNetCr,
    fiiIndexFuturesNetCr: null, // Not exposed by NSE public fiidiiTradeReact endpoint
    optionOpenInterest,
    bidAskSpreadPct,
    daysToExpiry,
    fiiCashStatus,
    fiiFutStatus: "UNAVAILABLE",
    optionOiStatus,
  };
}

function getIsoWeekKey(dateKey: string): string {
  const d = new Date(`${dateKey}T00:00:00Z`);
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, "0")}`;
}

function aggregateWeeklyBars(daily: DailyBar[]) {
  const byWeek = new Map<string, DailyBar[]>();
  for (const bar of daily) {
    const wk = getIsoWeekKey(bar.dateKey);
    const arr = byWeek.get(wk) ?? [];
    arr.push(bar);
    byWeek.set(wk, arr);
  }
  return Array.from(byWeek.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([, bars]) => ({
      high: Math.max(...bars.map((b) => b.high)),
      low: Math.min(...bars.map((b) => b.low)),
      close: bars[bars.length - 1].close,
    }));
}

function calcReturnPct(closes: number[], lookbackBars: number): number | null {
  if (closes.length <= lookbackBars) return null;
  const curr = closes[closes.length - 1];
  const prev = closes[closes.length - 1 - lookbackBars];
  if (!prev || prev <= 0) return null;
  return round2(((curr - prev) / prev) * 100);
}

export async function GET(req: NextRequest) {
  if (req.nextUrl.searchParams.get("mode") === "journal") {
    const userId = await resolveOptionalUserId(req);
    const listed = await listFoHedgeJournalRows({ userId });
    const entries = listed.rows.map(journalRowToEngineEntry);
    const summary = evaluateFoPaperJournal(entries);
    return NextResponse.json({
      ok: true,
      persistenceMode: listed.persistenceMode,
      tableAvailable: listed.tableAvailable,
      userScoped: userId !== null,
      rows: listed.rows,
      entries,
      summary,
      warning: listed.error ?? null,
      safetyInvariants: FO_HEDGE_CHECKLIST_SAFETY_INVARIANTS,
    });
  }

  const rawSym = req.nextUrl.searchParams.get("symbol") ?? "RELIANCE";
  const direction: FODirection =
    (req.nextUrl.searchParams.get("direction") ?? "LONG").toUpperCase() === "SHORT"
      ? "SHORT"
      : "LONG";
  const rawHold = Number(req.nextUrl.searchParams.get("holdingDays") ?? 5);
  const holdingDays =
    Number.isFinite(rawHold) && rawHold > 0 ? Math.min(30, Math.round(rawHold)) : 5;
  const resolved = resolveYahooSymbol(rawSym);

  const [niftyRes, vixRes, stockRes, earningsRes] = await Promise.all([
    fetchYahooDailyBars("^NSEI", "2y"),
    fetchYahooDailyBars("^INDIAVIX", "3mo"),
    fetchYahooDailyBars(resolved.yahooSymbol, "2y"),
    fetchYahooEarningsEventAsync({
      yahooSymbol: resolved.yahooSymbol,
      instrumentType: resolved.instrumentType,
      holdingDays,
    }),
  ]);

  const niftyBars = niftyRes.bars;
  const vixBars = vixRes.bars;
  const stockBars = stockRes.bars;

  if (niftyBars.length < 50 || stockBars.length < 50) {
    return NextResponse.json(
      {
        ok: false,
        dataAvailable: false,
        symbol: resolved.cleanSymbol,
        error: `Real-market daily candles unavailable from Yahoo Finance for ${resolved.cleanSymbol} / NIFTY. Zero mock fallback applied.`,
        safetyInvariants: FO_HEDGE_CHECKLIST_SAFETY_INVARIANTS,
      },
      { status: 503 }
    );
  }

  const niftyCloses = niftyBars.map((b) => b.close);
  const stockCloses = stockBars.map((b) => b.close);
  const stockVols = stockBars.map((b) => b.volume);

  const weeklyNifty = aggregateWeeklyBars(niftyBars);
  const completedWeeklyNifty =
    weeklyNifty.length >= 5 ? weeklyNifty.slice(0, -1) : weeklyNifty;

  const avgVol20dSlice =
    stockVols.length >= 21
      ? stockVols.slice(-21, -1)
      : stockVols.slice(Math.max(0, stockVols.length - 20));
  const avgVolume20d =
    avgVol20dSlice.length > 0
      ? Math.round(
          avgVol20dSlice.reduce((a, b) => a + b, 0) / avgVol20dSlice.length
        )
      : null;

  const latestVix =
    vixRes.livePrice ?? (vixBars.length > 0 ? vixBars[vixBars.length - 1].close : null);
  const niftyDailyClose =
    niftyRes.livePrice ?? niftyCloses[niftyCloses.length - 1];
  const spotPrice =
    stockRes.livePrice ?? stockCloses[stockCloses.length - 1];

  const nseEnrichment = await fetchNseLiveEnrichmentAsync({
    cleanSymbol: resolved.cleanSymbol,
    instrumentType: resolved.instrumentType,
    direction,
    spotPrice,
  });

  const autoTradeLevels = {
    LONG: computeAutoEntrySlTarget({
      direction: "LONG",
      spotPrice,
      bars: stockBars,
      atrMultiplier: 1.5,
      targetRR: 2.2,
    }),
    SHORT: computeAutoEntrySlTarget({
      direction: "SHORT",
      spotPrice,
      bars: stockBars,
      atrMultiplier: 1.5,
      targetRR: 2.2,
    }),
  };

  const niftyLotSize = 75;
  const indexContractValueInr = round2(niftyDailyClose * niftyLotSize);
  const stockContractValueInr = round2(spotPrice * resolved.lotSize);
  const vcp = evaluateVcpSetup(stockBars);

  return NextResponse.json({
    ok: true,
    dataAvailable: true,
    source: "YAHOO_FINANCE_REAL_DAILY",
    fetchedAtIso: new Date().toISOString(),
    marketSnapshot: {
      niftyDailyClose,
      nifty50Dma: computeSimpleMovingAverage(niftyCloses, 50),
      nifty200Dma: computeSimpleMovingAverage(niftyCloses, 200),
      weeklyStructure: detectWeeklyMarketStructure(completedWeeklyNifty),
      indiaVix: latestVix,
      niftyReturn1MPct: calcReturnPct(niftyCloses, 21),
      niftyReturn3MPct: calcReturnPct(niftyCloses, 63),
      niftyLotSize,
      indexContractValueInr,
    },
    stockSnapshot: {
      symbol: resolved.cleanSymbol,
      yahooSymbol: resolved.yahooSymbol,
      instrumentType: resolved.instrumentType,
      lotSize: resolved.lotSize,
      stockContractValueInr,
      spotPrice,
      dma50: computeSimpleMovingAverage(stockCloses, 50),
      dma200: computeSimpleMovingAverage(stockCloses, 200),
      stockReturn1MPct: calcReturnPct(stockCloses, 21),
      stockReturn3MPct: calcReturnPct(stockCloses, 63),
      currentVolume: stockVols[stockVols.length - 1] ?? null,
      avgVolume20d,
      rsi14: computeRsi14(stockCloses),
      beta: computeBetaVsBenchmark(stockCloses, niftyCloses, 60),
      vcpScore: vcp.vcpScore,
      vcpStage: vcp.vcpStage,
      contractionsPct: vcp.contractionsPct,
      pivot: vcp.pivot,
      volumeDryupRatio: vcp.volumeDryupRatio,
      vcp,
    },
    vcp,
    vcpScore: vcp.vcpScore,
    vcpStage: vcp.vcpStage,
    contractionsPct: vcp.contractionsPct,
    pivot: vcp.pivot,
    volumeDryupRatio: vcp.volumeDryupRatio,
    autoTradeLevels,
    liveEnrichment: {
      fiiCashNetCr: nseEnrichment.fiiCashNetCr,
      fiiIndexFuturesNetCr: nseEnrichment.fiiIndexFuturesNetCr,
      optionOpenInterest: nseEnrichment.optionOpenInterest,
      bidAskSpreadPct: nseEnrichment.bidAskSpreadPct,
      daysToExpiry: nseEnrichment.daysToExpiry,
      hasEarningsOrEventInHoldingWindow:
        earningsRes.hasEarningsOrEventInHoldingWindow,
      nextEarningsDateIso: earningsRes.nextEarningsDateIso,
      eventDetail: earningsRes.eventDetail,
    },
    feedAvailability: {
      marketTechnicals: "LIVE" as FeedStatus,
      stockTechnicals: "LIVE" as FeedStatus,
      indiaVix: latestVix !== null ? ("LIVE" as FeedStatus) : ("UNAVAILABLE" as FeedStatus),
      fiiCashNetCr: nseEnrichment.fiiCashStatus,
      fiiIndexFuturesNetCr: nseEnrichment.fiiFutStatus,
      optionOiSpread: nseEnrichment.optionOiStatus,
      earningsEvent: earningsRes.feedStatus,
    },
    safetyInvariants: FO_HEDGE_CHECKLIST_SAFETY_INVARIANTS,
  });
}

export async function POST(req: NextRequest) {
  try {
    const raw: unknown = await req.json();
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return NextResponse.json(
        { ok: false, error: "Invalid FO_HEDGE_CHECKLIST payload." },
        { status: 400 }
      );
    }
    const obj = raw as Record<string, unknown>;

    if (
      obj.action === "CREATE_JOURNAL_ENTRY" ||
      obj.action === "SYNC_JOURNAL_ENTRIES"
    ) {
      const userId = await resolveOptionalUserId(req);
      const rawList =
        obj.action === "SYNC_JOURNAL_ENTRIES"
          ? Array.isArray(obj.journalEntries)
            ? obj.journalEntries
            : []
          : [obj.entry ?? obj];

      const validRows = [];
      for (const item of rawList) {
        const norm = normalizeJournalCreatePayload(item, userId);
        if (!norm.ok) {
          if (obj.action === "CREATE_JOURNAL_ENTRY") {
            return NextResponse.json(
              { ok: false, error: norm.error },
              { status: 400 }
            );
          }
          continue;
        }
        validRows.push(norm.payload);
      }

      const createdRes = await createFoHedgeJournalRows({
        userId,
        rows: validRows,
      });
      const listed = await listFoHedgeJournalRows({ userId });
      const entries = listed.rows.map(journalRowToEngineEntry);
      const summary = evaluateFoPaperJournal(entries);

      return NextResponse.json(
        {
          ok: true,
          persistenceMode: createdRes.persistenceMode,
          tableAvailable: createdRes.tableAvailable,
          created: createdRes.created.map(journalRowToEngineEntry),
          entries,
          summary,
          warning: createdRes.error ?? null,
          safetyInvariants: FO_HEDGE_CHECKLIST_SAFETY_INVARIANTS,
        },
        { status: createdRes.persistenceMode === "SUPABASE_DURABLE" ? 201 : 200 }
      );
    }

    const body = raw as FOHedgeChecklistEvaluationInput;
    if (!body.market || !body.stock || !body.hedge || !body.risk) {
      return NextResponse.json(
        {
          ok: false,
          error: "Payload must include market, stock, hedge, and risk sections.",
        },
        { status: 400 }
      );
    }
    const evaluation = evaluateFoHedgeChecklist(body);
    return NextResponse.json({
      ok: true,
      evaluation,
    });
  } catch (err: unknown) {
    return NextResponse.json(
      {
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : "Failed to evaluate FO_HEDGE_CHECKLIST.",
      },
      { status: 400 }
    );
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const raw: unknown = await req.json();
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return NextResponse.json(
        { ok: false, error: "Invalid PATCH payload." },
        { status: 400 }
      );
    }
    const obj = raw as Record<string, unknown>;
    const id = String(obj.id ?? "").trim();
    if (!id) {
      return NextResponse.json(
        { ok: false, error: "Journal entry id is required for PATCH." },
        { status: 400 }
      );
    }

    const userId = await resolveOptionalUserId(req);
    const patched = await patchFoHedgeJournalRow({
      id,
      userId,
      rawPatch: obj,
    });
    if (patched.validationError) {
      return NextResponse.json(
        { ok: false, error: patched.validationError },
        { status: 400 }
      );
    }
    if (patched.notFound) {
      return NextResponse.json(
        { ok: false, error: "Journal entry not found." },
        { status: 404 }
      );
    }

    const listed = await listFoHedgeJournalRows({ userId });
    const entries = listed.rows.map(journalRowToEngineEntry);
    const summary = evaluateFoPaperJournal(entries);

    return NextResponse.json({
      ok: true,
      persistenceMode: patched.persistenceMode,
      tableAvailable: patched.tableAvailable,
      entry: patched.row ? journalRowToEngineEntry(patched.row) : null,
      entries,
      summary,
      warning: patched.error ?? null,
      safetyInvariants: FO_HEDGE_CHECKLIST_SAFETY_INVARIANTS,
    });
  } catch (err: unknown) {
    return NextResponse.json(
      {
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : "Failed to update FO_HEDGE_CHECKLIST journal entry.",
      },
      { status: 400 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  const id = (req.nextUrl.searchParams.get("id") ?? "").trim();
  if (!id) {
    return NextResponse.json(
      { ok: false, error: "Journal entry id query param is required." },
      { status: 400 }
    );
  }

  const userId = await resolveOptionalUserId(req);
  const delRes = await deleteFoHedgeJournalRow({ id, userId });
  const listed = await listFoHedgeJournalRows({ userId });
  const entries = listed.rows.map(journalRowToEngineEntry);
  const summary = evaluateFoPaperJournal(entries);

  return NextResponse.json({
    ok: true,
    deleted: delRes.deleted,
    persistenceMode: delRes.persistenceMode,
    tableAvailable: delRes.tableAvailable,
    entries,
    summary,
    warning: delRes.error ?? null,
    safetyInvariants: FO_HEDGE_CHECKLIST_SAFETY_INVARIANTS,
  });
}
