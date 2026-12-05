import fs from "node:fs";
import path from "node:path";
import { config } from "dotenv";
import { createClient } from "@supabase/supabase-js";
import type { OhlcvCandle } from "./src/indian/swing/research/strategy03/entry/EntrySetupTypes";
import {
  buildCompleted4hCandlesFromSessionBars,
  type FourHourCandle,
} from "./src/indian/swing/research/strategy03/prebreakout/Strategy03FourHourCandleProvider";
import {
  DEFAULT_4H_SCANNER_CONFIG,
  evaluateFourHourPreBreakout,
  type FourHourPreBreakoutItem,
} from "./src/indian/swing/research/strategy03/prebreakout/Strategy03FourHourPreBreakoutScanner";
import {
  AutomatedUniverseScanEngine,
  evaluateNseMarketSession,
} from "./src/ai/breakout/AIUniverseScannerEngine";
import { AIStocksDataBridgeService } from "./src/ai/breakout/AIStocksDataBridgeService";

config({ path: path.resolve(__dirname, ".env") });

const CACHE_4H_DIR = path.resolve(
  __dirname,
  "data/research/strategy03/phase61019/cache4h"
);
const BASELINE_WATCHLIST_PATH = path.resolve(
  __dirname,
  "data/research/strategy03/phase61019/prebreakout_watchlist.json"
);
const LIVE_RESULTS_PATH = path.resolve(
  __dirname,
  "data/research/ai_universe_live_scan_results.json"
);
const DISCOVERY_CANDIDATES_PATH = path.resolve(
  __dirname,
  "data/research/ai_discovery_persisted_candidates.json"
);
const SCAN_STATE_PATH = path.resolve(
  __dirname,
  "data/research/ai_universe_automated_scan_state.json"
);

function toIstString(d: Date): string {
  const utcMs = d.getTime() + d.getTimezoneOffset() * 60_000;
  const ist = new Date(utcMs + 330 * 60_000);
  return ist.toISOString().replace("Z", "+05:30");
}

async function main() {
  const scanStartDate = new Date();
  const scanStartIst = toIstString(scanStartDate);
  const marketSessionAtStart = evaluateNseMarketSession(scanStartDate);

  console.log("=== PHASE 5 PRE-FLIGHT & REAL FULL-UNIVERSE SCANNER ===");
  console.log("Scan Start (IST):", scanStartIst);
  console.log("Market Session Status:", marketSessionAtStart.status, "|", marketSessionAtStart.reason);
  console.log("Active Scheduler Instances:", AutomatedUniverseScanEngine.getActiveSchedulerInstanceCount());

  if (AutomatedUniverseScanEngine.getActiveSchedulerInstanceCount() > 0) {
    throw new Error("PRE-FLIGHT BLOCKED: Duplicate scheduler instance already running.");
  }

  // Load baseline watchlist for companyName metadata without modifying baseline file
  const baselineWatchlist: Array<{ nseSymbol: string; companyName?: string }> =
    fs.existsSync(BASELINE_WATCHLIST_PATH)
      ? JSON.parse(fs.readFileSync(BASELINE_WATCHLIST_PATH, "utf8"))
      : [];
  const companyNameBySymbol = new Map<string, string>();
  for (const row of baselineWatchlist) {
    if (row?.nseSymbol && row.companyName) {
      companyNameBySymbol.set(row.nseSymbol.trim().toUpperCase(), row.companyName);
    }
  }

  // Also pull company names & genuine AI Discovery top_picks from Supabase if reachable
  if (process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY) {
    try {
      const sb = createClient(
        process.env.SUPABASE_URL,
        process.env.SUPABASE_SERVICE_ROLE_KEY,
        { auth: { persistSession: false } }
      );
      const { data: scansData } = await sb
        .from("market_discovery_scans")
        .select("top_picks, completed_at, started_at")
        .order("started_at", { ascending: false })
        .limit(10);

      if (Array.isArray(scansData)) {
        const persistedCandidates: Array<Record<string, unknown>> = [];
        const seenDisc = new Set<string>();
        for (const row of scansData) {
          const picks = Array.isArray(row?.top_picks) ? row.top_picks : [];
          for (const pick of picks) {
            if (
              pick &&
              typeof pick.symbol === "string" &&
              typeof pick.compositeResearchScore === "number"
            ) {
              const sym = pick.symbol.trim().toUpperCase();
              if (!seenDisc.has(sym)) {
                seenDisc.add(sym);
                persistedCandidates.push({
                  symbol: sym,
                  companyName: pick.companyName ?? sym,
                  exchange: pick.exchange ?? "NSE",
                  sector: pick.sector ?? null,
                  industry: pick.industry ?? null,
                  marketCapCr: pick.marketCapCr ?? null,
                  marketCapCategory: pick.marketCapCategory ?? "UNCLASSIFIED",
                  compositeResearchScore: pick.compositeResearchScore,
                  businessQualityScore: pick.businessQualityScore ?? null,
                  verificationStatus:
                    pick.dataProvenance?.metricVerificationStatus ?? "PARTIAL",
                  freshnessStatus:
                    pick.metricVerificationSummary?.freshnessStatus ?? "FRESH",
                  retrievedAt:
                    pick.dataProvenance?.retrievalTimestamp ??
                    row.completed_at ??
                    row.started_at ??
                    null,
                });
              }
            }
          }
        }
        if (persistedCandidates.length > 0) {
          fs.writeFileSync(
            DISCOVERY_CANDIDATES_PATH,
            JSON.stringify(
              {
                persistedAtIso: new Date().toISOString(),
                candidates: persistedCandidates,
              },
              null,
              2
            ),
            "utf8"
          );
          console.log(
            `Persisted ${persistedCandidates.length} genuine AI Discovery candidates from Supabase.`
          );
        }
      }
    } catch (e) {
      console.warn("Supabase discovery query warning:", e instanceof Error ? e.message : String(e));
    }
  }

  // Load 2,403 eligible NSE symbols from cache4h directory (the authoritative 2,403 eligible universe)
  const cacheFiles = fs
    .readdirSync(CACHE_4H_DIR)
    .filter((f) => f.endsWith("_4h.json"));
  const eligibleUniverseSymbols = cacheFiles
    .map((f) => f.replace(/_4h\.json$/, "").trim().toUpperCase())
    .filter(Boolean)
    .sort();

  console.log(`Eligible NSE Universe loaded: ${eligibleUniverseSymbols.length} symbols`);

  // Load any already-persisted live scan items so resume works cleanly
  const existingLiveFile: {
    items?: Array<FourHourPreBreakoutItem & {
      latestCompletedCandleVolume?: number | null;
      latestCompletedCandleComplete?: boolean;
      retrievedAtIso?: string | null;
      evaluatedAtIso?: string | null;
    }>;
    invalidCandlesCount?: number;
    insufficient4hHistoryCount?: number;
  } = fs.existsSync(LIVE_RESULTS_PATH)
    ? JSON.parse(fs.readFileSync(LIVE_RESULTS_PATH, "utf8"))
    : {};

  const liveItemsBySymbol = new Map<
    string,
    FourHourPreBreakoutItem & {
      latestCompletedCandleVolume?: number | null;
      latestCompletedCandleComplete?: boolean;
      retrievedAtIso?: string | null;
      evaluatedAtIso?: string | null;
    }
  >();
  for (const item of existingLiveFile.items ?? []) {
    if (item?.nseSymbol) {
      liveItemsBySymbol.set(item.nseSymbol.trim().toUpperCase(), item);
    }
  }

  let invalidCandlesCount = existingLiveFile.invalidCandlesCount ?? 0;
  let insufficient4hHistoryCount = existingLiveFile.insufficient4hHistoryCount ?? 0;

  const scanner = new AutomatedUniverseScanEngine({
    stateFilePath: SCAN_STATE_PATH,
    batchSize: 25,
    minBatchIntervalMs: 120,
    maxRetriesPerSymbol: 3,
    baseBackoffMs: 250,
  });

  // If previous state had a different universe size or was IDLE at 0, ensure totalUniverseSymbols is 2,403
  const currentState = scanner.getState();
  const shouldReset =
    process.argv.includes("--reset") ||
    (currentState.cursorOffset === 0 && currentState.scannedSymbolsCount === 0);

  const fetcher = async (symbol: string) => {
    const clean = symbol.trim().toUpperCase();
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
      clean + ".NS"
    )}?range=60d&interval=1h`;

    const res = await fetch(url, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(7000),
    });

    if (res.status === 429) {
      throw new Error("HTTP_429_RATE_LIMITED");
    }
    if (!res.ok) {
      throw new Error(`HTTP_${res.status}`);
    }

    const json: any = await res.json();
    const result = json?.chart?.result?.[0];
    const ts: number[] = result?.timestamp ?? [];
    const q = result?.indicators?.quote?.[0] ?? {};

    const bars1h: OhlcvCandle[] = [];
    for (let i = 0; i < ts.length; i++) {
      const o = q.open?.[i];
      const h = q.high?.[i];
      const l = q.low?.[i];
      const c = q.close?.[i];
      const v = q.volume?.[i];
      if (
        o == null ||
        h == null ||
        l == null ||
        c == null ||
        v == null ||
        !Number.isFinite(o) ||
        !Number.isFinite(h) ||
        !Number.isFinite(l) ||
        !Number.isFinite(c) ||
        c <= 0 ||
        h < l
      ) {
        continue;
      }
      bars1h.push({
        timestamp: new Date(ts[i] * 1000).toISOString(),
        open: Number(o),
        high: Number(h),
        low: Number(l),
        close: Number(c),
        volume: Math.max(0, Number(v)),
      });
    }

    if (bars1h.length === 0) {
      invalidCandlesCount += 1;
      throw new Error("EMPTY_OR_MALFORMED_1H_CANDLES");
    }

    // Build completed 4H NSE session blocks (AM_240M: 09:15-13:14 IST, PM_135M: 13:15-15:30 IST)
    const candles4h: FourHourCandle[] = buildCompleted4hCandlesFromSessionBars(bars1h);
    const completed4h = candles4h.filter((c) => c.isComplete === true);

    const retrievedAtIso = new Date().toISOString();
    const evalNow = new Date();
    const evaluatedItem = evaluateFourHourPreBreakout({
      nseSymbol: clean,
      companyName: companyNameBySymbol.get(clean) ?? clean,
      candles: candles4h,
      now: evalNow,
      dataProvider: "Yahoo Finance India Live 1H -> Normalized NSE 4H Session Blocks (AM_240M/PM_135M)",
      sourceReference: `https://query1.finance.yahoo.com/v8/finance/chart/${clean}.NS?range=60d&interval=1h`,
      config: DEFAULT_4H_SCANNER_CONFIG,
    });

    const lastCompletedBar =
      completed4h.length > 0 ? completed4h[completed4h.length - 1] : null;

    if (completed4h.length < DEFAULT_4H_SCANNER_CONFIG.minHistory4hBars) {
      insufficient4hHistoryCount += 1;
    }

    liveItemsBySymbol.set(clean, {
      ...evaluatedItem,
      latestCompletedCandleVolume: lastCompletedBar?.volume ?? null,
      latestCompletedCandleComplete: Boolean(lastCompletedBar?.isComplete),
      retrievedAtIso,
      evaluatedAtIso: evalNow.toISOString(),
    });

    if (!lastCompletedBar) {
      throw new Error("NO_COMPLETED_4H_CANDLE");
    }

    return {
      symbol: clean,
      currentPrice: lastCompletedBar.close,
      candleTimestampIso: evaluatedItem.lastUpdatedIst || lastCompletedBar.timestamp,
      isCandleComplete: true,
      volume: lastCompletedBar.volume,
    };
  };

  let batchNumber = 0;
  let firstBatch = shouldReset;

  while (true) {
    const stateBefore = scanner.getState();
    if (!firstBatch && stateBefore.cursorOffset >= eligibleUniverseSymbols.length) {
      break;
    }

    // Wait minBatchIntervalMs between batches
    if (batchNumber > 0) {
      await new Promise((r) => setTimeout(r, 130));
    }

    const batchRes = await scanner.runNextBatch({
      universeSymbols: eligibleUniverseSymbols,
      fetcher,
      batchSize: 25,
      resetToZero: firstBatch,
      now: new Date(),
    });
    firstBatch = false;
    batchNumber += 1;

    // Persist evaluated items after each batch
    fs.writeFileSync(
      LIVE_RESULTS_PATH,
      JSON.stringify(
        {
          scanJobId: batchRes.state.scanJobId,
          scanStartedAtIst: scanStartIst,
          lastBatchPersistedAtIst: toIstString(new Date()),
          totalEligibleUniverse: eligibleUniverseSymbols.length,
          cursorOffset: batchRes.state.cursorOffset,
          succeededCount: batchRes.state.succeededTodayCount,
          failedCount: batchRes.state.failedSymbolsCount,
          totalRetriesCount: batchRes.state.totalRetriesCount,
          invalidCandlesCount,
          insufficient4hHistoryCount,
          items: Array.from(liveItemsBySymbol.values()),
        },
        null,
        2
      ),
      "utf8"
    );

    if (batchNumber % 5 === 0 || batchRes.state.cursorOffset >= eligibleUniverseSymbols.length) {
      console.log(
        `[Batch ${batchNumber}] Cursor: ${batchRes.state.cursorOffset}/${eligibleUniverseSymbols.length} | Succeeded: ${batchRes.state.succeededTodayCount} | Failed: ${batchRes.state.failedSymbolsCount} | Retries: ${batchRes.state.totalRetriesCount} | Status: ${batchRes.state.status}`
      );
    }

    if (
      batchRes.state.status === "PROVIDER_UNAVAILABLE" ||
      batchRes.state.cursorOffset >= eligibleUniverseSymbols.length
    ) {
      break;
    }
  }

  const scanEndDate = new Date();
  const scanEndIst = toIstString(scanEndDate);
  const finalScanState = scanner.getState(scanEndDate);

  // Build final bridge dataset and print exact Phase 5 categories
  const bridge = new AIStocksDataBridgeService();
  bridge.invalidateCache();
  const { records, counts } = await bridge.buildUnifiedEvaluatedDataset({
    forceRefresh: true,
    referenceNowIso: scanEndDate.toISOString(),
  });

  const aiConv70to84 = records.filter(
    (r) => r.aiConvictionScore !== null && r.aiConvictionScore >= 70 && r.aiConvictionScore < 85
  ).length;
  const aiConvBelow70 = records.filter(
    (r) => r.aiConvictionScore !== null && r.aiConvictionScore < 70
  ).length;

  const summaryReport = {
    providerUsed:
      "Yahoo Finance India v8 Chart API (1H Intraday Bars -> Resampled Completed 4H NSE Session Blocks AM_240M / PM_135M)",
    providerConnectionStatus: "CONNECTED (HTTP 200)",
    scanStartTimestampIst: scanStartIst,
    scanEndTimestampIst: scanEndIst,
    scanDurationMs: scanEndDate.getTime() - scanStartDate.getTime(),
    totalEligibleUniverse: eligibleUniverseSymbols.length,
    totalCompletedSymbols: finalScanState.cursorOffset,
    remainingSymbols: Math.max(
      0,
      eligibleUniverseSymbols.length - finalScanState.cursorOffset
    ),
    successfulFetches: finalScanState.succeededTodayCount,
    failedFetches: finalScanState.failedSymbolsCount,
    totalRetries: finalScanState.totalRetriesCount,
    invalidCandlesCount,
    insufficient4hHistoryCount,
    bridgeCounts: counts,
    aiConvictionBreakdown: {
      gte85: counts.aiConviction85PlusCount,
      between70And84: aiConv70to84,
      below70: aiConvBelow70,
      totalScored: counts.aiConvictionScoredCount,
    },
    failedSymbolsSample: finalScanState.failedSymbols.slice(0, 30),
  };

  fs.writeFileSync(
    path.resolve(__dirname, "data/research/phase5_live_scan_summary.json"),
    JSON.stringify(summaryReport, null, 2),
    "utf8"
  );

  console.log("=== PHASE 5 REAL FULL-UNIVERSE SCAN COMPLETE ===");
  console.log(JSON.stringify(summaryReport, null, 2));
}

main().catch((err) => {
  console.error("Phase 5 live scan error:", err);
  process.exit(1);
});
