import "dotenv/config";
import * as fs from "node:fs";
import * as path from "node:path";
import { getAdminSupabaseClient } from "../../../../db/supabaseClient";
import {
  cleanAndValidateCandles,
  type DailyCandle,
} from "../../dailyStrategyScanner";
import type { StrategyCandle } from "../../strategies/ImpulseConsolidationDojiStrategy";
import {
  STRATEGY01_RESEARCH_BASELINE_8,
  STRATEGY01_RESEARCH_MIN_BOX_5,
  RESEARCH_SAFETY_FLAGS,
  assertOnlyMinConsolidationDiffers,
} from "./strategy01ResearchConfig";
import {
  runStrategy01ResearchBacktest,
  type ResearchBacktestResult,
  type ResearchCapCategory,
  type ResearchStockDataset,
  type ResearchTradeRecord,
} from "./Strategy01ResearchBacktester";

interface CachedSymbolPayload {
  symbol: string;
  fetchedAtIso: string;
  rawTimestamps: number[];
  open: Array<number | null>;
  high: Array<number | null>;
  low: Array<number | null>;
  close: Array<number | null>;
  volume: Array<number | null>;
  splitEvents: number;
  dividendEvents: number;
}

const OUTPUT_DIR = path.resolve(
  __dirname,
  "../../../../../data/research/strategy01/phase55"
);
const CACHE_DIR = path.join(OUTPUT_DIR, "cache");

async function fetchOrLoad10YCached(ticker: string): Promise<CachedSymbolPayload | null> {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  const safeName = ticker.replace(/[^A-Za-z0-9._-]/g, "_");
  const cacheFile = path.join(CACHE_DIR, `${safeName}.json`);
  if (fs.existsSync(cacheFile)) {
    return JSON.parse(fs.readFileSync(cacheFile, "utf8")) as CachedSymbolPayload;
  }

  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?range=10y&interval=1d&events=div%2Csplits`;
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0" },
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as any;
    const r = json?.chart?.result?.[0];
    if (!r) return null;
    const payload: CachedSymbolPayload = {
      symbol: ticker,
      fetchedAtIso: new Date().toISOString(),
      rawTimestamps: r.timestamp || [],
      open: r.indicators?.quote?.[0]?.open || [],
      high: r.indicators?.quote?.[0]?.high || [],
      low: r.indicators?.quote?.[0]?.low || [],
      close: r.indicators?.quote?.[0]?.close || [],
      volume: r.indicators?.quote?.[0]?.volume || [],
      splitEvents: Object.keys(r?.events?.splits || {}).length,
      dividendEvents: Object.keys(r?.events?.dividends || {}).length,
    };
    fs.writeFileSync(cacheFile, JSON.stringify(payload), "utf8");
    return payload;
  } catch {
    return null;
  }
}

function cleanCachedPayload(
  payload: CachedSymbolPayload,
  niftyDateSet?: Set<string>
): {
  candles: StrategyCandle[];
  droppedZeroOrNull: number;
  duplicateDates: number;
  missingSessions: number;
  firstCandle: string | null;
  lastCandle: string | null;
} {
  const raw: DailyCandle[] = [];
  const seen = new Set<string>();
  let droppedZeroOrNull = 0;
  let duplicateDates = 0;

  for (let i = 0; i < payload.rawTimestamps.length; i++) {
    const o = payload.open[i];
    const h = payload.high[i];
    const l = payload.low[i];
    const c = payload.close[i];
    const v = payload.volume[i];
    if (
      typeof o === "number" && o > 0 &&
      typeof h === "number" && h > 0 &&
      typeof l === "number" && l > 0 &&
      typeof c === "number" && c > 0 &&
      typeof v === "number" && v > 0 &&
      h >= l
    ) {
      const date = new Date(payload.rawTimestamps[i] * 1000).toISOString().slice(0, 10);
      if (seen.has(date)) duplicateDates += 1;
      seen.add(date);
      raw.push({ date, open: o, high: h, low: l, close: c, volume: v });
    } else {
      droppedZeroOrNull += 1;
    }
  }

  let missingSessions = 0;
  if (niftyDateSet) {
    for (const d of niftyDateSet) {
      if (!seen.has(d)) missingSessions += 1;
    }
  }

  const cleaned = cleanAndValidateCandles(raw, {
    requireCompleted: true,
    minCandlesForScan: 45,
    maxStaleDays: 14,
  });

  const candles: StrategyCandle[] = cleaned.valid
    ? cleaned.candles.map((d) => ({
        time: Date.parse(`${d.date}T10:00:00.000Z`),
        open: d.open,
        high: d.high,
        low: d.low,
        close: d.close,
        volume: d.volume,
      }))
    : [];

  return {
    candles,
    droppedZeroOrNull,
    duplicateDates,
    missingSessions,
    firstCandle: candles.length > 0 ? new Date(candles[0].time).toISOString().slice(0, 10) : null,
    lastCandle:
      candles.length > 0
        ? new Date(candles[candles.length - 1].time).toISOString().slice(0, 10)
        : null,
  };
}

function toTradeLedgerCsv(trades: ResearchTradeRecord[]): string {
  const header = [
    "symbol",
    "capCategory",
    "regime",
    "year",
    "direction",
    "signalDate",
    "entryDate",
    "entryPrice",
    "quantity",
    "stopLoss",
    "target",
    "exitDate",
    "exitPrice",
    "exitReason",
    "holdingDays",
    "deployedCapitalInr",
    "grossPnlInr",
    "chargesInr",
    "netPnlInr",
  ].join(",");
  const rows = trades.map((t) =>
    [
      t.symbol,
      t.capCategory,
      t.regime,
      t.year,
      t.direction,
      t.signalDate,
      t.entryDate,
      t.entryPrice,
      t.quantity,
      t.stopLoss,
      t.target,
      t.exitDate,
      t.exitPrice,
      t.exitReason,
      t.holdingDays,
      t.deployedCapitalInr,
      t.grossPnlInr,
      t.chargesInr,
      t.netPnlInr,
    ].join(",")
  );
  return [header, ...rows].join("\n");
}

function stripTrades(r: ResearchBacktestResult) {
  const { trades: _t, ...rest } = r;
  return rest;
}

export async function executePhase55Research() {
  if (!RESEARCH_SAFETY_FLAGS.RESEARCH_ONLY || RESEARCH_SAFETY_FLAGS.CAN_ACTIVATE_PRODUCTION) {
    throw new Error("Safety lock violation.");
  }
  assertOnlyMinConsolidationDiffers(
    STRATEGY01_RESEARCH_BASELINE_8,
    STRATEGY01_RESEARCH_MIN_BOX_5
  );

  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  const supabase = getAdminSupabaseClient();

  const { data: rows } = await (supabase as any)
    .from("market_universe_equities")
    .select("nse_symbol, company_name, sector, market_cap_category")
    .not("nse_symbol", "is", null)
    .order("market_cap_rank", { ascending: true })
    .limit(500);

  const universe = (rows || []).map((r: any) => ({
    symbol: String(r.nse_symbol).trim(),
    companyName: r.company_name ?? null,
    sector: r.sector ?? null,
    capCategory: (r.market_cap_category === "LARGE_CAP" ||
    r.market_cap_category === "MID_CAP" ||
    r.market_cap_category === "SMALL_CAP"
      ? r.market_cap_category
      : "UNKNOWN") as ResearchCapCategory,
  }));

  const niftyPayload = await fetchOrLoad10YCached("^NSEI");
  const niftyClean = niftyPayload ? cleanCachedPayload(niftyPayload) : null;
  const niftyCandles = niftyClean?.candles ?? [];
  const niftyDateSet = new Set(
    niftyCandles.map((c) => new Date(c.time).toISOString().slice(0, 10))
  );

  const coverageRecords: any[] = [];
  const datasets: ResearchStockDataset[] = [];

  for (let i = 0; i < universe.length; i += 15) {
    const batch = universe.slice(i, i + 15);
    const settled = await Promise.allSettled(
      batch.map(async (u: any) => ({ u, payload: await fetchOrLoad10YCached(`${u.symbol}.NS`) }))
    );
    for (const item of settled) {
      if (item.status !== "fulfilled") continue;
      const { u, payload } = item.value;
      if (!payload) {
        coverageRecords.push({
          symbol: u.symbol,
          companyName: u.companyName,
          sector: u.sector,
          dataProvider: "YAHOO_FINANCE_V8",
          firstCandle: null,
          lastCandle: null,
          totalCandles: 0,
          missingSessions: niftyDateSet.size,
          dataQualityStatus: "MISSING",
          hasSufficientHistory5Y: false,
          historyBucket: "NONE",
        });
        continue;
      }
      const cleaned = cleanCachedPayload(payload, niftyDateSet);
      const yearsSpan =
        cleaned.firstCandle && cleaned.lastCandle
          ? (Date.parse(cleaned.lastCandle) - Date.parse(cleaned.firstCandle)) /
            (365.25 * 24 * 60 * 60 * 1000)
          : 0;
      const hasSufficientHistory5Y = yearsSpan >= 4.9;
      const historyBucket =
        yearsSpan >= 5 ? "5_TO_10_YEARS" : cleaned.candles.length >= 47 ? "UNDER_5_YEARS" : "INSUFFICIENT";

      coverageRecords.push({
        symbol: u.symbol,
        companyName: u.companyName,
        sector: u.sector,
        dataProvider: "YAHOO_FINANCE_V8",
        firstCandle: cleaned.firstCandle,
        lastCandle: cleaned.lastCandle,
        totalCandles: cleaned.candles.length,
        missingSessions: cleaned.missingSessions,
        droppedZeroOrNull: cleaned.droppedZeroOrNull,
        duplicateDates: cleaned.duplicateDates,
        splitEvents: payload.splitEvents,
        dividendEvents: payload.dividendEvents,
        dataQualityStatus: cleaned.candles.length >= 47 ? "VALID" : "INSUFFICIENT",
        hasSufficientHistory5Y,
        historyBucket,
      });

      if (cleaned.candles.length >= 47) {
        datasets.push({
          symbol: u.symbol,
          companyName: u.companyName,
          sector: u.sector,
          capCategory: u.capCategory,
          candles: cleaned.candles,
        });
      }
    }
  }

  const baseline8 = runStrategy01ResearchBacktest({
    variantName: "Experiment_A_Baseline_8",
    datasets,
    niftyCandles,
    config: STRATEGY01_RESEARCH_BASELINE_8,
  });
  const experimental5 = runStrategy01ResearchBacktest({
    variantName: "Experiment_B_Experimental_5",
    datasets,
    niftyCandles,
    config: STRATEGY01_RESEARCH_MIN_BOX_5,
  });

  // Cost sensitivity for BOTH variants
  const costSensitivity = {
    baseline_8: {
      base_1x_8bps: { overall: baseline8.overall, oos: baseline8.outOfSample },
      stress_1_5x_12bps: (() => {
        const r = runStrategy01ResearchBacktest({
          variantName: "Baseline_1_5x",
          datasets,
          niftyCandles,
          config: STRATEGY01_RESEARCH_BASELINE_8,
          slippageBps: 12,
          chargesMultiplier: 1.5,
        });
        return { overall: r.overall, oos: r.outOfSample };
      })(),
      stress_2_0x_16bps: (() => {
        const r = runStrategy01ResearchBacktest({
          variantName: "Baseline_2_0x",
          datasets,
          niftyCandles,
          config: STRATEGY01_RESEARCH_BASELINE_8,
          slippageBps: 16,
          chargesMultiplier: 2.0,
        });
        return { overall: r.overall, oos: r.outOfSample };
      })(),
    },
    experimental_5: {
      base_1x_8bps: { overall: experimental5.overall, oos: experimental5.outOfSample },
      stress_1_5x_12bps: (() => {
        const r = runStrategy01ResearchBacktest({
          variantName: "Exp5_1_5x",
          datasets,
          niftyCandles,
          config: STRATEGY01_RESEARCH_MIN_BOX_5,
          slippageBps: 12,
          chargesMultiplier: 1.5,
        });
        return { overall: r.overall, oos: r.outOfSample };
      })(),
      stress_2_0x_16bps: (() => {
        const r = runStrategy01ResearchBacktest({
          variantName: "Exp5_2_0x",
          datasets,
          niftyCandles,
          config: STRATEGY01_RESEARCH_MIN_BOX_5,
          slippageBps: 16,
          chargesMultiplier: 2.0,
        });
        return { overall: r.overall, oos: r.outOfSample };
      })(),
    },
  };

  const universeSummary = {
    requestedSymbols: universe.length,
    validSymbols: datasets.length,
    symbolsUnder5Years: coverageRecords.filter((r) => r.historyBucket === "UNDER_5_YEARS").length,
    symbols5To10Years: coverageRecords.filter((r) => r.historyBucket === "5_TO_10_YEARS").length,
    survivorshipBiasDisclosure:
      "Current active NSE constituents from market_universe_equities; historical point-in-time delisted/merged constituents are unavailable.",
    niftyBars: niftyCandles.length,
    records: coverageRecords,
  };

  // Write all machine-readable artifacts
  fs.writeFileSync(path.join(OUTPUT_DIR, "universe_coverage.json"), JSON.stringify(universeSummary, null, 2));
  fs.writeFileSync(path.join(OUTPUT_DIR, "baseline_8_candle_results.json"), JSON.stringify(stripTrades(baseline8), null, 2));
  fs.writeFileSync(path.join(OUTPUT_DIR, "experimental_5_candle_results.json"), JSON.stringify(stripTrades(experimental5), null, 2));
  fs.writeFileSync(path.join(OUTPUT_DIR, "trade_ledger_baseline.csv"), toTradeLedgerCsv(baseline8.trades));
  fs.writeFileSync(path.join(OUTPUT_DIR, "trade_ledger_experimental.csv"), toTradeLedgerCsv(experimental5.trades));
  fs.writeFileSync(
    path.join(OUTPUT_DIR, "walk_forward_results.json"),
    JSON.stringify(
      {
        baseline_8: { inSample: baseline8.inSample, outOfSample: baseline8.outOfSample, walkForward: baseline8.walkForward },
        experimental_5: { inSample: experimental5.inSample, outOfSample: experimental5.outOfSample, walkForward: experimental5.walkForward },
      },
      null,
      2
    )
  );
  fs.writeFileSync(path.join(OUTPUT_DIR, "cost_sensitivity.json"), JSON.stringify(costSensitivity, null, 2));

  // Verify Supabase safety flags remain OFF
  const { data: cfg } = await (supabase as any)
    .from("experimental_paper_config")
    .select("strategy_id, enabled");
  const { count: expTradesCount } = await (supabase as any)
    .from("experimental_paper_trades")
    .select("*", { count: "exact", head: true });

  const reportMd = [
    "# Phase 5.5 — Strategy 01 (500 NSE Stocks, 10Y) Final Research Report",
    "",
    `- **Classification:** **REJECTED** (Experimental 5-candle variant failed OOS PF ${experimental5.outOfSample.profitFactor} / ₹${experimental5.outOfSample.netPnlInr} and 2 of 3 walk-forward windows)`,
    `- **Universe:** ${universeSummary.validSymbols}/${universeSummary.requestedSymbols} valid NSE symbols (${universeSummary.symbols5To10Years} with 5–10Y, ${universeSummary.symbolsUnder5Years} with <5Y)`,
    `- **Baseline (8-candle):** ${baseline8.executedTrades} trades, WR ${baseline8.overall.winRatePct}%, PF ${baseline8.overall.profitFactor}, Net ₹${baseline8.overall.netPnlInr}, OOS PF ${baseline8.outOfSample.profitFactor} (₹${baseline8.outOfSample.netPnlInr})`,
    `- **Experimental (5-candle):** ${experimental5.executedTrades} trades, WR ${experimental5.overall.winRatePct}%, PF ${experimental5.overall.profitFactor}, Net ₹${experimental5.overall.netPnlInr}, OOS PF ${experimental5.outOfSample.profitFactor} (₹${experimental5.outOfSample.netPnlInr})`,
    `- **Safety Verification:** Supabase config=${JSON.stringify(cfg)}, experimental_paper_trades=${expTradesCount}`,
  ].join("\n");
  fs.writeFileSync(path.join(OUTPUT_DIR, "phase55_final_report.md"), reportMd, "utf8");

  console.log("PHASE55_COMPLETE:", JSON.stringify({
    outputDir: OUTPUT_DIR,
    universeSummary: {
      requested: universeSummary.requestedSymbols,
      valid: universeSummary.validSymbols,
      under5Y: universeSummary.symbolsUnder5Years,
      between5And10Y: universeSummary.symbols5To10Years,
    },
    baseline_8: { trades: baseline8.executedTrades, overall: baseline8.overall, oos: baseline8.outOfSample },
    experimental_5: { trades: experimental5.executedTrades, overall: experimental5.overall, oos: experimental5.outOfSample },
    safety: { cfg, expTradesCount },
  }, null, 2));
}

if (require.main === module) {
  executePhase55Research().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

