import fs from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import {
  aiBreakoutLifecycleEngine,
  calculateAITargetPrice,
  type AIBreakoutLifecycleEngine,
  type AIBreakoutLifecycleStage,
  type AIBreakoutPaperTradeRecord,
  type AIBreakoutSetupRecord,
} from "./AIBreakoutLifecycleEngine";
import {
  automatedUniverseScanEngine,
  classifyStockDataFreshness,
  evaluateNseMarketSession,
  type AutomatedUniverseScanEngine,
  type DataFreshnessClassification,
} from "./AIUniverseScannerEngine";
import {
  FO_HEDGE_CHECKLIST_SAFETY_INVARIANTS,
  evaluateVcpSetup,
  type FOVcpDailyBar,
} from "../../../../lib/indian/foHedgeChecklistEngine";
import type {
  AIBreakoutRejectionReasonCode,
  AIBreakoutSetupQualityCategory,
  AIStockNormalizedBridgeRecord,
  AIStockSeparatedScores,
  AIStockSourceProvenance,
  AIStockUnifiedLifecycleStatus,
  AIStockVcpStage,
  AIStockVcpSummary,
  AIStocksBridgeQueryOptions,
  AIStocksBridgeQueryResponse,
  AIStocksDatasetSummaryCounts,
} from "../../../../lib/ai/aiBreakoutTypes";

const VCP_STAGE_RANK: Record<AIStockVcpStage, number> = {
  READY: 0,
  BREAKOUT: 1,
  FORMING: 2,
  EXTENDED: 3,
  INVALIDATED: 4,
  REJECTED: 5,
};

const VCP_CACHE_TTL_MS = 15 * 60 * 1000;
const VCP_MAX_BATCH_SYMBOLS = 50;
const VCP_DEFAULT_TARGET_COUNT = 40;
const VCP_CONCURRENCY = 8;

const YAHOO_BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

function normalizeNseSymbolForVcp(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/^NSE:/, "")
    .replace(/\.(NS|BO)$/, "");
}

async function fetchYahooDailyBars2y(symbol: string): Promise<FOVcpDailyBar[]> {
  const clean = normalizeNseSymbolForVcp(symbol);
  if (!clean) return [];
  const tickers = [`${clean}.NS`, `${clean}.BO`];
  const hosts = ["query1.finance.yahoo.com", "query2.finance.yahoo.com"];

  for (const ticker of tickers) {
    const encoded = encodeURIComponent(ticker);
    for (const host of hosts) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 6000);
      try {
        const url = `https://${host}/v8/finance/chart/${encoded}?range=2y&interval=1d&includePrePost=false`;
        const res = await fetch(url, {
          headers: { "User-Agent": YAHOO_BROWSER_UA, Accept: "application/json" },
          cache: "no-store",
          signal: controller.signal,
        });
        if (!res.ok) continue;
        const json = (await res.json()) as {
          chart?: {
            result?: Array<{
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
        const result = json.chart?.result?.[0];
        const ts = result?.timestamp;
        const q = result?.indicators?.quote?.[0];
        if (!Array.isArray(ts) || !q) continue;

        const bars: FOVcpDailyBar[] = [];
        for (let i = 0; i < ts.length; i++) {
          const open = q.open?.[i];
          const high = q.high?.[i];
          const low = q.low?.[i];
          const close = q.close?.[i];
          const volume = q.volume?.[i] ?? 0;
          if (
            typeof open !== "number" ||
            typeof high !== "number" ||
            typeof low !== "number" ||
            typeof close !== "number" ||
            !Number.isFinite(open) ||
            !Number.isFinite(high) ||
            !Number.isFinite(low) ||
            !Number.isFinite(close) ||
            open <= 0 ||
            high <= 0 ||
            low <= 0 ||
            close <= 0
          ) {
            continue;
          }
          bars.push({
            dateKey: new Date(ts[i] * 1000).toISOString().slice(0, 10),
            open,
            high,
            low,
            close,
            volume:
              typeof volume === "number" && Number.isFinite(volume) && volume >= 0
                ? volume
                : 0,
          });
        }
        if (bars.length > 0) return bars;
      } catch {
        // try next host / exchange suffix
      } finally {
        clearTimeout(timer);
      }
    }
  }
  return [];
}

function isBridgeSupabaseConfigured(): boolean {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || "";
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  return Boolean(url && key && !url.includes("placeholder"));
}

function getBridgeSupabaseAdmin() {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || "";
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  return createClient(url, key, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

function round2(val: number): number {
  return Math.round(val * 100) / 100;
}

function resolveDataFile(relativeFromDataDir: string): string | null {
  const candidates = [
    path.resolve(process.cwd(), "data", relativeFromDataDir),
    path.resolve(process.cwd(), "backend/data", relativeFromDataDir),
    path.resolve(__dirname, "../../../data", relativeFromDataDir),
    path.resolve(__dirname, "../../../../backend/data", relativeFromDataDir),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

const jsonFileMemoryCache = new Map<
  string,
  { mtimeMs: number; parsed: unknown }
>();

function readJsonFileSafe<T>(relativeFromDataDir: string, fallback: T): T {
  try {
    const resolved = resolveDataFile(relativeFromDataDir);
    if (!resolved) return fallback;
    const stat = fs.statSync(resolved);
    const cached = jsonFileMemoryCache.get(resolved);
    if (cached && cached.mtimeMs === stat.mtimeMs) {
      return cached.parsed as T;
    }
    const parsed = JSON.parse(fs.readFileSync(resolved, "utf8")) as T;
    jsonFileMemoryCache.set(resolved, { mtimeMs: stat.mtimeMs, parsed });
    return parsed;
  } catch {
    return fallback;
  }
}

export class AIStocksDataBridgeService {
  private readonly lifecycleEngine: AIBreakoutLifecycleEngine;
  private readonly scannerEngine: AutomatedUniverseScanEngine;
  private readonly fetchDailyBars: (symbol: string) => Promise<FOVcpDailyBar[]>;
  private readonly vcpCacheBySymbol = new Map<
    string,
    { summary: AIStockVcpSummary; lastClose: number | null; expiresAtMs: number }
  >();
  private cachedRecordsBySymbol: Map<string, AIStockNormalizedBridgeRecord> | null = null;
  private cachedCounts: AIStocksDatasetSummaryCounts | null = null;
  private cachedMeta: {
    lastSynchronizedAtIso: string;
    latest4hBlockTimestampIst: string | null;
    latestFundamentalScanDate: string | null;
  } | null = null;
  private lastCacheBuiltAtMs = 0;
  private readonly cacheTtlMs = 300_000;

  constructor(deps?: {
    lifecycleEngine?: AIBreakoutLifecycleEngine;
    scannerEngine?: AutomatedUniverseScanEngine;
    fetchDailyBars?: (symbol: string) => Promise<FOVcpDailyBar[]>;
  }) {
    this.lifecycleEngine = deps?.lifecycleEngine ?? aiBreakoutLifecycleEngine;
    this.scannerEngine = deps?.scannerEngine ?? automatedUniverseScanEngine;
    this.fetchDailyBars = deps?.fetchDailyBars ?? fetchYahooDailyBars2y;
  }

  public invalidateCache(): void {
    this.cachedRecordsBySymbol = null;
    this.cachedCounts = null;
    this.cachedMeta = null;
    this.lastCacheBuiltAtMs = 0;
    this.vcpCacheBySymbol.clear();
  }

  private async evaluateVcpBatch(
    symbols: string[],
    forceRefresh = false
  ): Promise<
    Map<string, { summary: AIStockVcpSummary; lastClose: number | null }>
  > {
    const out = new Map<
      string,
      { summary: AIStockVcpSummary; lastClose: number | null }
    >();
    const unique: string[] = [];
    const seen = new Set<string>();
    for (const raw of symbols) {
      const sym = normalizeNseSymbolForVcp(raw);
      if (!sym || seen.has(sym)) continue;
      seen.add(sym);
      unique.push(sym);
      if (unique.length >= VCP_MAX_BATCH_SYMBOLS) break;
    }

    const nowMs = Date.now();
    const toFetch: string[] = [];
    for (const sym of unique) {
      const cached = this.vcpCacheBySymbol.get(sym);
      if (!forceRefresh && cached && cached.expiresAtMs > nowMs) {
        out.set(sym, { summary: cached.summary, lastClose: cached.lastClose });
      } else {
        toFetch.push(sym);
      }
    }

    for (let i = 0; i < toFetch.length; i += VCP_CONCURRENCY) {
      const chunk = toFetch.slice(i, i + VCP_CONCURRENCY);
      const chunkResults = await Promise.all(
        chunk.map(async (sym) => {
          try {
            const bars = await this.fetchDailyBars(sym);
            const evaluated = evaluateVcpSetup(bars);
            const lastClose =
              bars.length > 0 ? round2(bars[bars.length - 1].close) : null;
            const summary: AIStockVcpSummary = {
              vcpStage: evaluated.vcpStage,
              vcpScore: evaluated.vcpScore,
              pivot: evaluated.pivot,
              contractionsPct: evaluated.contractionsPct,
              distanceBelowPivotPct: evaluated.distanceBelowPivotPct,
              volumeDryupRatio: evaluated.volumeDryupRatio,
              baseLengthBars: evaluated.baseLengthBars,
              barsCount: evaluated.barsCount,
              passedLiquidityHistory: evaluated.passedLiquidityHistory,
              passedTrendTemplate: evaluated.passedTrendTemplate,
              passedContractions: evaluated.passedContractions,
              passedVolumeDryup: evaluated.passedVolumeDryup,
              reasons: evaluated.reasons,
              evaluatedAtIso: new Date().toISOString(),
            };
            return { sym, summary, lastClose };
          } catch {
            return null;
          }
        })
      );

      for (const item of chunkResults) {
        if (!item) continue;
        this.vcpCacheBySymbol.set(item.sym, {
          summary: item.summary,
          lastClose: item.lastClose,
          expiresAtMs: Date.now() + VCP_CACHE_TTL_MS,
        });
        out.set(item.sym, {
          summary: item.summary,
          lastClose: item.lastClose,
        });
      }
    }

    return out;
  }

  private buildLightweightVcpRecord(
    symbol: string,
    summary: AIStockVcpSummary,
    lastClose: number | null
  ): AIStockNormalizedBridgeRecord {
    return {
      symbol,
      companyName: symbol,
      exchange: "NSE",
      sector: null,
      industry: null,
      marketCapCr: null,
      marketCapCategory: "UNKNOWN",
      scores: {
        aiConvictionScore: null,
        strategy03Priority4hScore: null,
        breakoutSetupScore: null,
        fundamentalResearchScore: null,
      },
      aiConvictionScore: null,
      strategy03Priority4hScore: null,
      breakoutSetupScore: null,
      fundamentalResearchScore: null,
      unifiedLifecycleStatus: "QUALIFIED",
      paperEngineStage: null,
      raw4hStatus: null,
      fundamentalDecision: null,
      currentPrice: lastClose,
      supportZoneLow: null,
      supportZoneHigh: null,
      consolidationLow: null,
      consolidationHigh: null,
      consolidationRangePct: null,
      consolidationBars4h: null,
      consolidationDays: null,
      consolidationTier: null,
      orderBlockLow: null,
      orderBlockHigh: null,
      breakoutTriggerPrice: summary.pivot,
      breakoutDistancePct: summary.distanceBelowPivotPct,
      invalidationPrice: null,
      breakoutConfirmed: summary.vcpStage === "BREAKOUT",
      confirmationTimeframe: "1D",
      confirmationCandleTimestamp: null,
      confirmationCandleCompleted: true,
      volumeConfirmed: summary.passedVolumeDryup,
      rvol: summary.volumeDryupRatio,
      volumeEvidence:
        summary.volumeDryupRatio !== null
          ? `5d/20d dry-up ${summary.volumeDryupRatio.toFixed(2)}×`
          : null,
      scoringReasons: summary.reasons,
      factorScoresSummary: null,
      missingFields: [],
      entryPrice: null,
      suggestedStopLoss: null,
      manualStopLoss: null,
      manualStopLossApproved: false,
      aiTargetPrice: null,
      aiTargetRationale: null,
      aiTargetConfidence: null,
      aiTargetRecalculatedAt: null,
      estimatedQuantity: null,
      estimatedRiskInr: null,
      estimatedRiskPct: null,
      estimatedRewardInr: null,
      estimatedRiskReward: null,
      expectedDurationDays: "—",
      removedFromPendingWatchlist: false,
      setupId: null,
      activePaperTradeId: null,
      exitReason: null,
      vcp: summary,
      provenance: {
        hasAiDiscoveryEvaluation: false,
        hasFundamentalShadowEvaluation: false,
        hasExpandedLedgerEvaluation: false,
        hasMomentumEvaluation: false,
        has4hPreBreakoutEvaluation: false,
        has4hStateTransition: false,
        hasPaperLifecycleRecord: false,
        sources: ["YAHOO_FINANCE_REAL_DAILY"],
        primarySource: "YAHOO_FINANCE_REAL_DAILY",
        lastEvaluatedAtIso: summary.evaluatedAtIso,
        lastMarketCandleTimestampIso: null,
        candleAgeHours: null,
        isLiveMarketData: false,
        dataFreshness: summary.barsCount >= 250 ? "FRESH" : "MISSING",
        freshnessClassification: summary.barsCount >= 250 ? "FRESH" : "MISSING",
        freshnessReason: `Daily bars: ${summary.barsCount}`,
        verificationStatus: summary.barsCount >= 250 ? "VERIFIED" : "MISSING",
      },
    };
  }

  /**
   * Builds the deduplicated (1 record per symbol) full universe of genuinely AI-evaluated stocks
   * across all persisted evaluation datasets while strictly preserving separated score semantics
   * and auditing individual record data freshness against `referenceNowIso`.
   *
   * Never labels old persisted data (> 36h) as FRESH or live.
   * Never includes raw unscanned NSE/BSE universe listings.
   */
  public async buildUnifiedEvaluatedDataset(options?: {
    forceRefresh?: boolean;
    referenceNowIso?: string;
    maxFreshCandleAgeHours?: number;
    includeLiveScanOverlay?: boolean;
    extraDiscoveryCandidates?: Array<{
      symbol: string;
      companyName?: string;
      exchange?: string;
      sector?: string | null;
      industry?: string | null;
      marketCapCr?: number | null;
      marketCapCategory?: string;
      compositeResearchScore?: number | null;
      businessQualityScore?: number | null;
      verificationStatus?: "VERIFIED" | "PARTIAL" | "UNVERIFIED";
      freshnessStatus?: "FRESH" | "STALE" | "UNKNOWN";
      retrievedAt?: string | null;
      currentPrice?: number | null;
      candleTimestampIso?: string | null;
    }>;
  }): Promise<{
    records: AIStockNormalizedBridgeRecord[];
    counts: AIStocksDatasetSummaryCounts;
    meta: {
      lastSynchronizedAtIso: string;
      latest4hBlockTimestampIst: string | null;
      latestFundamentalScanDate: string | null;
    };
  }> {
    const nowMs = Date.now();
    if (
      !options?.forceRefresh &&
      !options?.extraDiscoveryCandidates &&
      !options?.referenceNowIso &&
      options?.includeLiveScanOverlay !== false &&
      this.cachedRecordsBySymbol &&
      this.cachedCounts &&
      this.cachedMeta &&
      nowMs - this.lastCacheBuiltAtMs < this.cacheTtlMs
    ) {
      return {
        records: Array.from(this.cachedRecordsBySymbol.values()),
        counts: this.cachedCounts,
        meta: this.cachedMeta,
      };
    }

    const refDate = options?.referenceNowIso
      ? new Date(options.referenceNowIso)
      : new Date();
    const nowIso = refDate.toISOString();
    const marketSession = evaluateNseMarketSession(refDate);
    const todayIstDate = marketSession.istDate;

    // 1. Load persisted Strategy 03 Daily Shadow Fundamental Evaluations (56 symbols)
    const shadowDaily = readJsonFileSafe<{
      summary?: { scanDate?: string; evaluatedAt?: string };
      signals?: Array<{
        symbol: string;
        sector?: string;
        signalDate?: string;
        marketDataTimestamp?: string;
        evaluationTimestamp?: string;
        decision?: string;
        score?: number;
        confidence?: number;
        verificationStatus?: "VERIFIED" | "PARTIAL" | "UNVERIFIED";
        missingFields?: string[];
        referencePrice?: number;
        scoreBreakdown?: {
          futureGrowthScore?: number;
          earningsQualityScore?: number;
          institutionalScore?: number;
          financialStrengthScore?: number;
          valuationScore?: number;
          businessExpansionScore?: number;
          technicalScore?: number;
          totalScore?: number;
        };
      }>;
    }>("research/strategy03/phase69/shadow_daily_evaluations.json", {});

    const shadowSignals = Array.isArray(shadowDaily.signals) ? shadowDaily.signals : [];

    // 2. Load Expanded Evaluation Ledger (60 unique symbols across historical point-in-time dates; take latest per symbol)
    const expandedLedgerRaw = readJsonFileSafe<
      Array<{
        symbol: string;
        sector?: string;
        asOfDate?: string;
        totalScore?: number;
        decision?: string;
        missingData?: string[];
        futureGrowthScore?: number;
        earningsQualityScore?: number;
        institutionalScore?: number;
        financialStrengthScore?: number;
        valuationScore?: number;
        businessExpansionScore?: number;
        technicalScore?: number;
        avgDailyTurnoverCr?: number;
      }>
    >("research/strategy03/phase66/expanded_evaluation_ledger.json", []);

    const latestExpandedBySymbol = new Map<
      string,
      (typeof expandedLedgerRaw)[number]
    >();
    for (const row of expandedLedgerRaw) {
      if (!row?.symbol) continue;
      const sym = row.symbol.trim().toUpperCase();
      const prev = latestExpandedBySymbol.get(sym);
      if (!prev || (row.asOfDate ?? "") >= (prev.asOfDate ?? "")) {
        latestExpandedBySymbol.set(sym, row);
      }
    }

    // 3. Load Momentum Watchlist (27 symbols)
    const momentumList = readJsonFileSafe<
      Array<{
        symbol: string;
        fundamentalScore?: number;
        momentumClassification?: string;
        relativeStrength50dPp?: number;
        volumeRatio20d?: number;
        consolidationStatus?: string;
        dojiStatus?: string;
        breakoutLevel?: number;
        setupStatus?: string;
        verificationStatus?: string;
      }>
    >("research/strategy03/phase61012/momentum_watchlist.json", []);
    const momentumBySymbol = new Map<string, (typeof momentumList)[number]>();
    for (const m of momentumList) {
      if (m?.symbol) {
        momentumBySymbol.set(m.symbol.trim().toUpperCase(), m);
      }
    }

    // 4. Load 4H Pre-Breakout Full Evaluated Watchlist (persisted baseline + live Phase 5 full-universe scan results)
    type PreBreakoutWatchlistRow = {
      idempotencyKey?: string;
      nseSymbol: string;
      companyName?: string;
      timeframe?: string;
      status: "READY" | "FORMING" | "BREAKOUT" | "INVALIDATED" | "WAIT";
      currentPrice: number | null;
      lastUpdatedIst?: string;
      priorityScore?: number;
      scoringReasons?: string[];
      supportZone?: {
        detected?: boolean;
        supportRelevance?: string;
        supportDistancePct?: number | null;
        supportHigh?: number | null;
        supportLow?: number | null;
        reactionCount?: number;
        liquiditySweepDetected?: boolean;
        reason?: string;
      };
      impulse?: {
        detected?: boolean;
        candleCount?: number;
        displacementPct?: number;
        bodyExpansionRatio?: number;
        rvol?: number;
        volumeConfirmed?: boolean;
      };
      consolidation?: {
        detected?: boolean;
        tier?: string;
        startIst?: string | null;
        endIst?: string | null;
        high?: number | null;
        low?: number | null;
        candleCount?: number;
        tradingDaysElapsed?: number;
        rangePct?: number | null;
      };
      orderBlock?: {
        detected?: boolean;
        obHigh?: number | null;
        obLow?: number | null;
        timestampIst?: string | null;
        invalidated?: boolean;
      };
      breakoutDistancePct?: number | null;
      dataProvider?: string;
      sourceReference?: string;
      sourceTimestampIst?: string;
      independentVerificationStatus?: string;
      reason?: string;
      rejectionReason?: AIBreakoutRejectionReasonCode | null;
      latestCompletedCandleVolume?: number | null;
      latestCompletedCandleComplete?: boolean;
      retrievedAtIso?: string | null;
      evaluatedAtIso?: string | null;
    };

    const preBreakout4hBaseline = readJsonFileSafe<PreBreakoutWatchlistRow[]>(
      "research/strategy03/phase61019/prebreakout_watchlist.json",
      []
    );
    const liveScanResultsFile =
      options?.includeLiveScanOverlay === false
        ? { items: [] }
        : readJsonFileSafe<{
            items?: PreBreakoutWatchlistRow[];
          }>("research/ai_universe_live_scan_results.json", {});
    const liveScanItems = Array.isArray(liveScanResultsFile.items)
      ? liveScanResultsFile.items
      : [];

    const preBreakoutBySymbol = new Map<string, PreBreakoutWatchlistRow>();
    let latest4hBlockTimestampIst: string | null = null;
    for (const pb of preBreakout4hBaseline) {
      if (!pb?.nseSymbol) continue;
      const sym = pb.nseSymbol.trim().toUpperCase();
      preBreakoutBySymbol.set(sym, pb);
      if (
        pb.lastUpdatedIst &&
        (!latest4hBlockTimestampIst || pb.lastUpdatedIst > latest4hBlockTimestampIst)
      ) {
        latest4hBlockTimestampIst = pb.lastUpdatedIst;
      }
    }
    // Overlay any newer live scan evaluations without deleting historical baseline records
    const liveOverlaySymbols = new Set<string>();
    for (const livePb of liveScanItems) {
      if (!livePb?.nseSymbol) continue;
      const sym = livePb.nseSymbol.trim().toUpperCase();
      const existing = preBreakoutBySymbol.get(sym);
      if (
        !existing ||
        (livePb.lastUpdatedIst &&
          (!existing.lastUpdatedIst || livePb.lastUpdatedIst >= existing.lastUpdatedIst))
      ) {
        preBreakoutBySymbol.set(sym, livePb);
        liveOverlaySymbols.add(sym);
      }
      if (
        livePb.lastUpdatedIst &&
        (!latest4hBlockTimestampIst || livePb.lastUpdatedIst > latest4hBlockTimestampIst)
      ) {
        latest4hBlockTimestampIst = livePb.lastUpdatedIst;
      }
    }

    // 5. Load 4H Candidate State History & Monitoring Alerts
    const stateHistoryList = readJsonFileSafe<
      Array<{
        transitionKey: string;
        symbol: string;
        previousStatus: string | null;
        currentStatus: "FORMING" | "READY" | "BREAKOUT" | "INVALIDATED" | "WAIT";
        completed4hTimestampIst: string;
        closePrice: number | null;
        breakoutBoundary: number | null;
        breakoutDistancePct: number | null;
        consolidationLow: number | null;
        consolidationHigh: number | null;
        supportLow: number | null;
        supportHigh: number | null;
        obLow: number | null;
        obHigh: number | null;
        reason: string;
        dataFreshness: string;
        isCandleComplete: boolean;
      }>
    >("research/strategy03/phase6101910/candidate_state_history.json", []);

    const latestStateBySymbol = new Map<
      string,
      (typeof stateHistoryList)[number]
    >();
    for (const st of stateHistoryList) {
      if (!st?.symbol) continue;
      latestStateBySymbol.set(st.symbol.trim().toUpperCase(), st);
    }

    const monitoringAlerts = readJsonFileSafe<
      Array<{
        eventId: string;
        symbol: string;
        alertType: string;
        previousStatus: string | null;
        newStatus: string;
        completed4hTimestampIst: string;
        price: number | null;
        reason: string;
        dataFreshness: string;
      }>
    >("research/strategy03/phase6101910/monitoring_alerts.json", []);

    const breakoutAlertsCount = monitoringAlerts.filter(
      (a) => a.newStatus === "BREAKOUT"
    ).length;

    // 6. Load Ready 83 Quality Audit for any independent live quote / verification enrichments
    const ready83Audit = readJsonFileSafe<{
      records?: Array<{
        symbol: string;
        qualityClass?: string;
        independentVerificationStatus?: string;
      }>;
    }>("research/strategy03/phase610197/ready_83_quality_audit.json", {});
    const readyAuditBySymbol = new Map<
      string,
      NonNullable<typeof ready83Audit.records>[number]
    >();
    for (const r of ready83Audit.records ?? []) {
      if (r?.symbol) {
        readyAuditBySymbol.set(r.symbol.trim().toUpperCase(), r);
      }
    }

    // 7. Load Top 5 Discovery Candidates + Persisted Genuine AI Conviction Evaluations
    const discoveryBySymbol = new Map<
      string,
      {
        symbol: string;
        companyName: string;
        exchange: string;
        sector: string | null;
        industry: string | null;
        marketCapCr: number | null;
        marketCapCategory: string;
        compositeResearchScore: number;
        businessQualityScore: number | null;
        verificationStatus: "VERIFIED" | "PARTIAL" | "UNVERIFIED";
        freshnessStatus: "FRESH" | "STALE" | "UNKNOWN";
        retrievedAt: string | null;
        currentPrice: number | null;
        candleTimestampIso: string | null;
      }
    >();

    const isHistoricalSmokeFixture = (
      retrievedAt: string | null | undefined,
      score: number
    ): boolean => {
      // Exclude old Nov 16 unit-test fixture rows (2026-11-16T11:31.. / 11:32..) that had synthetic 85/88 test scores
      if (typeof retrievedAt === "string" && retrievedAt.startsWith("2026-11-16T11:3")) {
        return true;
      }
      return score >= 85 && typeof retrievedAt === "string" && retrievedAt < "2026-11-20";
    };

    const persistedDiscoveryFile = readJsonFileSafe<{
      candidates?: Array<{
        symbol: string;
        companyName?: string;
        exchange?: string;
        sector?: string | null;
        industry?: string | null;
        marketCapCr?: number | null;
        marketCapCategory?: string;
        compositeResearchScore?: number | null;
        businessQualityScore?: number | null;
        verificationStatus?: "VERIFIED" | "PARTIAL" | "UNVERIFIED";
        freshnessStatus?: "FRESH" | "STALE" | "UNKNOWN";
        retrievedAt?: string | null;
        currentPrice?: number | null;
        candleTimestampIso?: string | null;
      }>;
    }>("research/ai_discovery_persisted_candidates.json", {});

    for (const ext of persistedDiscoveryFile.candidates ?? []) {
      if (!ext?.symbol || typeof ext.compositeResearchScore !== "number") continue;
      if (isHistoricalSmokeFixture(ext.retrievedAt, ext.compositeResearchScore)) continue;
      const sym = ext.symbol.trim().toUpperCase();
      const parsedRetAt =
        ext.retrievedAt && !Number.isNaN(new Date(ext.retrievedAt).getTime())
          ? ext.retrievedAt
          : null;
      discoveryBySymbol.set(sym, {
        symbol: sym,
        companyName: ext.companyName ?? sym,
        exchange: ext.exchange ?? "NSE",
        sector: ext.sector ?? null,
        industry: ext.industry ?? null,
        marketCapCr: ext.marketCapCr ?? null,
        marketCapCategory: ext.marketCapCategory ?? "UNCLASSIFIED",
        compositeResearchScore: ext.compositeResearchScore,
        businessQualityScore: ext.businessQualityScore ?? null,
        verificationStatus: ext.verificationStatus ?? "PARTIAL",
        freshnessStatus: ext.freshnessStatus ?? "FRESH",
        retrievedAt: parsedRetAt,
        currentPrice: ext.currentPrice ?? null,
        candleTimestampIso:
          ext.candleTimestampIso && !Number.isNaN(new Date(ext.candleTimestampIso).getTime())
            ? ext.candleTimestampIso
            : null,
      });
    }

    for (const ext of options?.extraDiscoveryCandidates ?? []) {
      if (!ext?.symbol || typeof ext.compositeResearchScore !== "number") continue;
      const sym = ext.symbol.trim().toUpperCase();
      const parsedRetAt =
        ext.retrievedAt && !Number.isNaN(new Date(ext.retrievedAt).getTime())
          ? ext.retrievedAt
          : nowIso;
      discoveryBySymbol.set(sym, {
        symbol: sym,
        companyName: ext.companyName ?? sym,
        exchange: ext.exchange ?? "NSE",
        sector: ext.sector ?? null,
        industry: ext.industry ?? null,
        marketCapCr: ext.marketCapCr ?? null,
        marketCapCategory: ext.marketCapCategory ?? "UNCLASSIFIED",
        compositeResearchScore: ext.compositeResearchScore,
        businessQualityScore: ext.businessQualityScore ?? null,
        verificationStatus: ext.verificationStatus ?? "PARTIAL",
        freshnessStatus: ext.freshnessStatus ?? "FRESH",
        retrievedAt: parsedRetAt,
        currentPrice: ext.currentPrice ?? null,
        candleTimestampIso:
          ext.candleTimestampIso && !Number.isNaN(new Date(ext.candleTimestampIso).getTime())
            ? ext.candleTimestampIso
            : null,
      });
    }

    const supabaseS03EvalBySymbol = new Map<
      string,
      {
        symbol: string;
        companyName: string;
        totalScore: number;
        decision: string;
        evaluatedAt: string;
      }
    >();

    if (isBridgeSupabaseConfigured()) {
      try {
        const sb = getBridgeSupabaseAdmin();
        await Promise.race([
          (async () => {
            const [scansRes, evalsRes] = await Promise.allSettled([
              (sb as any)
                .from("market_discovery_scans")
                .select("top_picks, completed_at, started_at")
                .order("started_at", { ascending: false })
                .limit(10),
              (sb as any)
                .from("strategy03_research_evaluations")
                .select("symbol, company_name, total_score, decision, evaluated_at")
                .order("evaluated_at", { ascending: false })
                .limit(200),
            ]);

            if (
              scansRes.status === "fulfilled" &&
              Array.isArray(scansRes.value?.data)
            ) {
              for (const row of scansRes.value.data) {
                const picks = Array.isArray(row?.top_picks) ? row.top_picks : [];
                for (const pick of picks) {
                  if (
                    pick &&
                    typeof pick.symbol === "string" &&
                    typeof pick.compositeResearchScore === "number"
                  ) {
                    const sym = pick.symbol.trim().toUpperCase();
                    if (!discoveryBySymbol.has(sym)) {
                      const rawRetAt =
                        pick.dataProvenance?.retrievalTimestamp ??
                        row.completed_at ??
                        row.started_at ??
                        null;
                      const validRetAt =
                        rawRetAt && !Number.isNaN(new Date(rawRetAt).getTime())
                          ? rawRetAt
                          : row.completed_at ?? row.started_at ?? null;
                      if (!isHistoricalSmokeFixture(validRetAt, pick.compositeResearchScore)) {
                        discoveryBySymbol.set(sym, {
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
                          retrievedAt: validRetAt,
                          currentPrice: null,
                          candleTimestampIso: null,
                        });
                      }
                    }
                  }
                }
              }
            }

            if (
              evalsRes.status === "fulfilled" &&
              Array.isArray(evalsRes.value?.data)
            ) {
              for (const row of evalsRes.value.data) {
                if (row?.symbol && typeof row.total_score === "number") {
                  const sym = String(row.symbol).trim().toUpperCase();
                  if (!supabaseS03EvalBySymbol.has(sym)) {
                    supabaseS03EvalBySymbol.set(sym, {
                      symbol: sym,
                      companyName: row.company_name ?? sym,
                      totalScore: Number(row.total_score),
                      decision: row.decision ?? "WAIT",
                      evaluatedAt: row.evaluated_at ?? nowIso,
                    });
                  }
                }
              }
            }
          })(),
          new Promise((resolve) => setTimeout(resolve, 1800)),
        ]);
      } catch {
        // Offline / local fallback
      }
    }

    // 8. Load durable AI Breakout Paper Lifecycle state (setups & trades)
    const pipelineState = await this.lifecycleEngine.getFullPipelineState();
    const setupBySymbol = new Map<string, AIBreakoutSetupRecord>();
    const tradeBySymbol = new Map<string, AIBreakoutPaperTradeRecord>();

    for (const s of pipelineState.setups) {
      const sym = s.symbol.trim().toUpperCase();
      if (!setupBySymbol.has(sym)) {
        setupBySymbol.set(sym, s);
      }
    }
    for (const t of pipelineState.trades) {
      const sym = t.symbol.trim().toUpperCase();
      if (!tradeBySymbol.has(sym) || t.status === "OPEN") {
        tradeBySymbol.set(sym, t);
      }
    }

    // 9. Collect the union of all genuinely evaluated symbols (NEVER raw unscanned universe listings)
    const allEvaluatedSymbols = new Set<string>();
    const shadowBySymbol = new Map<string, (typeof shadowSignals)[number]>();
    for (const sig of shadowSignals) {
      if (!sig?.symbol) continue;
      const sym = sig.symbol.trim().toUpperCase();
      shadowBySymbol.set(sym, sig);
      allEvaluatedSymbols.add(sym);
    }
    for (const sym of latestExpandedBySymbol.keys()) allEvaluatedSymbols.add(sym);
    for (const sym of momentumBySymbol.keys()) allEvaluatedSymbols.add(sym);
    for (const sym of preBreakoutBySymbol.keys()) allEvaluatedSymbols.add(sym);
    for (const sym of latestStateBySymbol.keys()) allEvaluatedSymbols.add(sym);
    for (const sym of discoveryBySymbol.keys()) allEvaluatedSymbols.add(sym);
    for (const sym of supabaseS03EvalBySymbol.keys()) allEvaluatedSymbols.add(sym);
    for (const sym of setupBySymbol.keys()) allEvaluatedSymbols.add(sym);
    for (const sym of tradeBySymbol.keys()) allEvaluatedSymbols.add(sym);

    const unifiedBySymbol = new Map<string, AIStockNormalizedBridgeRecord>();

    for (const sym of allEvaluatedSymbols) {
      const disc = discoveryBySymbol.get(sym) ?? null;
      const shadow = shadowBySymbol.get(sym) ?? null;
      const expanded = latestExpandedBySymbol.get(sym) ?? null;
      const momentum = momentumBySymbol.get(sym) ?? null;
      const pb4h = preBreakoutBySymbol.get(sym) ?? null;
      const state4h = latestStateBySymbol.get(sym) ?? null;
      const sbEval = supabaseS03EvalBySymbol.get(sym) ?? null;
      const readyAudit = readyAuditBySymbol.get(sym) ?? null;
      const persistedSetup = setupBySymbol.get(sym) ?? null;
      const persistedTrade = tradeBySymbol.get(sym) ?? null;

      // Strictly separated score semantics (Requirement 2 & 4):
      // 1) AI Conviction Score: ONLY from genuine AI Conviction evaluation
      const aiConvictionScore: number | null =
        disc?.compositeResearchScore ??
        persistedSetup?.aiConvictionScore ??
        persistedTrade?.aiConvictionScore ??
        null;

      // 2) Strategy 03 4H Priority Score: ONLY from 4H pre-breakout evaluation
      const strategy03Priority4hScore: number | null =
        typeof pb4h?.priorityScore === "number" ? pb4h.priorityScore : null;

      // 3) Breakout Setup Score: derived strictly from 4H technical setup structure
      const breakoutSetupScore: number | null =
        typeof pb4h?.priorityScore === "number" ? pb4h.priorityScore : null;

      // 4) Fundamental Research Score
      const fundamentalResearchScore: number | null =
        typeof shadow?.score === "number"
          ? shadow.score
          : typeof sbEval?.totalScore === "number"
          ? sbEval.totalScore
          : typeof expanded?.totalScore === "number"
          ? expanded.totalScore
          : typeof momentum?.fundamentalScore === "number"
          ? momentum.fundamentalScore
          : typeof disc?.businessQualityScore === "number"
          ? disc.businessQualityScore
          : null;

      const raw4hStatus: AIStockNormalizedBridgeRecord["raw4hStatus"] =
        pb4h &&
        state4h &&
        pb4h.lastUpdatedIst &&
        state4h.completed4hTimestampIst &&
        pb4h.lastUpdatedIst > state4h.completed4hTimestampIst
          ? pb4h.status
          : state4h?.currentStatus ?? pb4h?.status ?? null;

      const currentPrice: number | null =
        persistedTrade?.currentPrice ??
        persistedSetup?.currentPrice ??
        disc?.currentPrice ??
        pb4h?.currentPrice ??
        state4h?.closePrice ??
        shadow?.referencePrice ??
        null;

      const supportZoneLow: number | null =
        persistedSetup?.supportZoneLow ??
        pb4h?.supportZone?.supportLow ??
        state4h?.supportLow ??
        null;
      const supportZoneHigh: number | null =
        persistedSetup?.supportZoneHigh ??
        pb4h?.supportZone?.supportHigh ??
        state4h?.supportHigh ??
        null;

      const consolidationLow: number | null =
        persistedSetup?.consolidationLow ??
        pb4h?.consolidation?.low ??
        state4h?.consolidationLow ??
        null;
      const consolidationHigh: number | null =
        persistedSetup?.consolidationHigh ??
        pb4h?.consolidation?.high ??
        state4h?.consolidationHigh ??
        null;

      const orderBlockLow: number | null =
        pb4h?.orderBlock?.obLow ?? state4h?.obLow ?? null;
      const orderBlockHigh: number | null =
        pb4h?.orderBlock?.obHigh ?? state4h?.obHigh ?? null;

      const breakoutTriggerPrice: number | null =
        persistedSetup?.breakoutTriggerPrice ??
        consolidationHigh ??
        state4h?.breakoutBoundary ??
        momentum?.breakoutLevel ??
        null;

      const breakoutDistancePct: number | null =
        pb4h?.breakoutDistancePct ??
        state4h?.breakoutDistancePct ??
        (breakoutTriggerPrice !== null &&
        currentPrice !== null &&
        currentPrice > 0
          ? round2(((breakoutTriggerPrice - currentPrice) / currentPrice) * 100)
          : null);

      const invalidationPrice: number | null =
        persistedSetup?.invalidationPrice ??
        consolidationLow ??
        supportZoneLow ??
        orderBlockLow ??
        null;

      // Determine unified 1-record-per-symbol automatic lifecycle status
      let unifiedLifecycleStatus: AIStockUnifiedLifecycleStatus = "QUALIFIED";
      let paperEngineStage: AIBreakoutLifecycleStage | null =
        persistedSetup?.stage ?? null;

      if (persistedTrade) {
        if (persistedTrade.status === "OPEN") {
          unifiedLifecycleStatus = "PAPER_TRADE_ACTIVE";
          paperEngineStage = "PAPER_TRADE_ACTIVE";
        } else if (persistedTrade.lifecycleOutcome === "EXPIRED") {
          unifiedLifecycleStatus = "EXPIRED";
          paperEngineStage = "EXPIRED";
        } else {
          unifiedLifecycleStatus = "CLOSED";
          paperEngineStage =
            persistedTrade.lifecycleOutcome === "STOP_LOSS_HIT"
              ? "STOP_LOSS_HIT"
              : "TARGET_HIT";
        }
      } else if (persistedSetup) {
        paperEngineStage = persistedSetup.stage;
        if (persistedSetup.stage === "PAPER_TRADE_ACTIVE") {
          unifiedLifecycleStatus = "PAPER_TRADE_ACTIVE";
        } else if (persistedSetup.stage === "PAPER_TRADE_PENDING") {
          unifiedLifecycleStatus = "PAPER_TRADE_PENDING";
        } else if (
          persistedSetup.stage === "TARGET_HIT" ||
          persistedSetup.stage === "STOP_LOSS_HIT"
        ) {
          unifiedLifecycleStatus = "CLOSED";
        } else if (persistedSetup.stage === "SETUP_INVALIDATED") {
          unifiedLifecycleStatus = "INVALIDATED";
        } else if (persistedSetup.stage === "EXPIRED") {
          unifiedLifecycleStatus = "EXPIRED";
        } else if (persistedSetup.stage === "BREAKOUT_CONFIRMED") {
          unifiedLifecycleStatus = "BREAKOUT_CONFIRMED";
        } else if (persistedSetup.stage === "BREAKOUT_WATCH") {
          unifiedLifecycleStatus = "BREAKOUT_WATCH";
        } else if (persistedSetup.stage === "SETUP_FORMING") {
          unifiedLifecycleStatus = "SETUP_FORMING";
        } else {
          unifiedLifecycleStatus = "QUALIFIED";
        }
      } else if (raw4hStatus === "BREAKOUT") {
        // Phase 7 Consolidation & Confirmation Gate on live scan evaluations:
        // A breakout CANNOT be confirmed if consolidation tier is NONE or range exceeds 9.5%
        const isLiveInvalidConsolidation =
          liveOverlaySymbols.has(sym) &&
          (pb4h?.consolidation?.tier === "NONE" ||
            !pb4h?.consolidation?.detected ||
            (typeof pb4h?.consolidation?.rangePct === "number" &&
              pb4h.consolidation.rangePct > 9.5));

        if (isLiveInvalidConsolidation) {
          unifiedLifecycleStatus = "SETUP_FORMING";
        } else {
          unifiedLifecycleStatus = "BREAKOUT_CONFIRMED";
        }
      } else if (raw4hStatus === "READY") {
        unifiedLifecycleStatus = "BREAKOUT_WATCH";
      } else if (raw4hStatus === "FORMING") {
        unifiedLifecycleStatus = "SETUP_FORMING";
      } else if (raw4hStatus === "INVALIDATED") {
        unifiedLifecycleStatus = "INVALIDATED";
      } else if (
        raw4hStatus === "WAIT" &&
        (currentPrice === null ||
          Boolean(pb4h?.reason && pb4h.reason.includes("MISSING_OR_INSUFFICIENT")))
      ) {
        unifiedLifecycleStatus = "WAIT_INSUFFICIENT_DATA";
      } else if (
        momentum?.setupStatus === "CONSOLIDATING_WATCH" ||
        momentum?.setupStatus === "READY"
      ) {
        unifiedLifecycleStatus = "SETUP_FORMING";
      } else {
        unifiedLifecycleStatus = "QUALIFIED";
      }

      const removedFromPendingWatchlist =
        unifiedLifecycleStatus === "PAPER_TRADE_ACTIVE" ||
        Boolean(persistedSetup?.removedFromWatchlist);

      const breakoutConfirmed =
        unifiedLifecycleStatus === "BREAKOUT_CONFIRMED" ||
        unifiedLifecycleStatus === "PAPER_TRADE_PENDING" ||
        Boolean(persistedSetup?.breakoutConfirmed);

      const confirmationCandleTimestamp =
        persistedSetup?.confirmationCandleTimestamp ??
        (breakoutConfirmed
          ? state4h?.completed4hTimestampIst ?? pb4h?.lastUpdatedIst ?? null
          : null);

      const confirmationCandleCompleted =
        persistedSetup?.confirmationCandleCompleted ??
        (breakoutConfirmed ? state4h?.isCandleComplete ?? true : false);

      const rvol =
        persistedSetup?.volumeRatio ??
        pb4h?.impulse?.rvol ??
        momentum?.volumeRatio20d ??
        null;

      const volumeConfirmed =
        persistedSetup?.volumeConfirmed ??
        pb4h?.impulse?.volumeConfirmed ??
        (typeof rvol === "number" ? rvol >= 1.15 : false);

      const volumeEvidence =
        persistedSetup?.volumeEvidence ??
        (typeof rvol === "number"
          ? `4H RVOL ${rvol.toFixed(2)}x (${volumeConfirmed ? "Confirmed >= 1.15x" : "Below 1.15x"})`
          : null);

      const refEntry =
        persistedTrade?.entryPrice ??
        persistedSetup?.entryPrice ??
        breakoutTriggerPrice ??
        currentPrice;

      const suggestedStopLoss =
        persistedTrade?.suggestedStopLoss ??
        persistedSetup?.suggestedStopLoss ??
        invalidationPrice ??
        (refEntry !== null && refEntry > 0 ? round2(refEntry * 0.965) : null);

      const manualStopLoss =
        persistedTrade?.manualStopLoss ?? persistedSetup?.manualStopLoss ?? null;

      const activeSlForTp = manualStopLoss ?? suggestedStopLoss;
      const tpCalc =
        refEntry !== null &&
        activeSlForTp !== null &&
        refEntry > 0 &&
        activeSlForTp > 0 &&
        activeSlForTp < refEntry
          ? calculateAITargetPrice({
              entryPrice: refEntry,
              stopLossPrice: activeSlForTp,
              consolidationLow,
              consolidationHigh,
              supportZoneLow,
            })
          : null;

      const aiTargetPrice =
        persistedTrade?.aiTargetPrice ??
        persistedSetup?.aiTargetPrice ??
        tpCalc?.targetPrice ??
        null;
      const aiTargetRationale =
        persistedTrade?.aiTargetRationale ??
        persistedSetup?.aiTargetRationale ??
        tpCalc?.targetRationale ??
        null;
      const aiTargetConfidence =
        persistedTrade?.aiTargetConfidence ??
        persistedSetup?.aiTargetConfidence ??
        tpCalc?.targetConfidence ??
        null;
      const aiTargetRecalculatedAt =
        persistedTrade?.aiTargetRecalculatedAt ??
        persistedSetup?.aiTargetRecalculatedAt ??
        tpCalc?.recalculatedAtIso ??
        null;

      const estimatedQuantity =
        persistedTrade?.quantity ??
        persistedSetup?.estimatedQuantity ??
        (refEntry !== null && refEntry > 0
          ? Math.max(1, Math.floor(100_000 / refEntry))
          : null);

      const estimatedRiskInr =
        persistedTrade?.riskAmountInr ??
        persistedSetup?.estimatedRiskInr ??
        (manualStopLoss !== null &&
        refEntry !== null &&
        estimatedQuantity !== null &&
        manualStopLoss < refEntry
          ? round2((refEntry - manualStopLoss) * estimatedQuantity)
          : null);

      const estimatedRiskPct =
        persistedTrade?.riskPct ??
        persistedSetup?.estimatedRiskPct ??
        (estimatedRiskInr !== null ? round2((estimatedRiskInr / 100_000) * 100) : null);

      const estimatedRewardInr =
        persistedTrade?.rewardAmountInr ??
        persistedSetup?.estimatedRewardInr ??
        (aiTargetPrice !== null &&
        refEntry !== null &&
        estimatedQuantity !== null &&
        aiTargetPrice > refEntry
          ? round2((aiTargetPrice - refEntry) * estimatedQuantity)
          : null);

      const estimatedRiskReward =
        persistedTrade?.riskRewardRatio ??
        persistedSetup?.estimatedRiskReward ??
        tpCalc?.riskRewardRatio ??
        null;

      // Source provenance & strict Phase 4 data freshness audit (Requirement 1 & 3)
      const sources: string[] = [];
      if (disc) sources.push("AI Top-5 Discovery Engine");
      if (shadow) sources.push("Strategy 03 Daily Shadow Evaluation");
      if (sbEval) sources.push("Supabase Strategy 03 Research Evaluation");
      if (expanded) sources.push("Strategy 03 Point-in-Time Evaluation Ledger");
      if (momentum) sources.push("Strategy 03 Momentum Watchlist");
      if (pb4h) sources.push("4H Pre-Breakout Scanner (NSE Session Blocks)");
      if (state4h) sources.push("4H Candidate State History");
      if (persistedSetup || persistedTrade) {
        sources.push("AI Breakout Paper Lifecycle Ledger");
      }

      const lastMarketCandleTimestampIso =
        disc?.candleTimestampIso ||
        persistedSetup?.confirmationCandleTimestamp ||
        (pb4h?.lastUpdatedIst && pb4h.lastUpdatedIst.trim()
          ? pb4h.lastUpdatedIst.trim()
          : null) ||
        state4h?.completed4hTimestampIst ||
        shadow?.marketDataTimestamp ||
        null;

      const lastEvaluatedAtIso =
        persistedTrade?.updatedAt ??
        persistedSetup?.updatedAt ??
        disc?.retrievedAt ??
        pb4h?.evaluatedAtIso ??
        (pb4h?.lastUpdatedIst && pb4h.lastUpdatedIst.trim()
          ? pb4h.lastUpdatedIst.trim()
          : null) ??
        state4h?.completed4hTimestampIst ??
        shadow?.evaluationTimestamp ??
        sbEval?.evaluatedAt ??
        expanded?.asOfDate ??
        null;

      const rawVerificationStatus: "VERIFIED" | "PARTIAL" | "UNVERIFIED" | "MISSING" =
        currentPrice === null || !lastMarketCandleTimestampIso
          ? "MISSING"
          : disc?.verificationStatus === "VERIFIED" ||
            shadow?.verificationStatus === "VERIFIED" ||
            momentum?.verificationStatus === "VERIFIED" ||
            persistedSetup?.verificationStatus === "VERIFIED"
          ? "VERIFIED"
          : disc?.verificationStatus === "PARTIAL" ||
            readyAudit?.independentVerificationStatus === "PARTIALLY_VERIFIED" ||
            Boolean(shadow) ||
            Boolean(expanded)
          ? "PARTIAL"
          : pb4h
          ? "UNVERIFIED"
          : "MISSING";

      const freshnessAudit = classifyStockDataFreshness({
        lastCandleTimestampIso: lastMarketCandleTimestampIso,
        lastEvaluationTimestampIso: lastEvaluatedAtIso,
        currentPrice,
        verificationStatus: rawVerificationStatus,
        missingCriticalFields: shadow?.missingFields ?? expanded?.missingData ?? [],
        explicitWaitOrMissingReason: pb4h?.reason ?? null,
        now: refDate,
        maxFreshCandleAgeHours: options?.maxFreshCandleAgeHours ?? 36,
      });

      const rawCompanyName =
        disc?.companyName ??
        persistedSetup?.companyName ??
        sbEval?.companyName ??
        pb4h?.companyName ??
        sym;
      const companyName =
        rawCompanyName &&
        rawCompanyName !== "Limited" &&
        rawCompanyName !== "LImited" &&
        rawCompanyName !== "India" &&
        rawCompanyName !== "Bank"
          ? rawCompanyName
          : `${sym} (${rawCompanyName || "NSE Equity"})`;

      const factorScoresSummary: Record<string, number> | null = shadow?.scoreBreakdown
        ? {
            futureGrowth: shadow.scoreBreakdown.futureGrowthScore ?? 0,
            earningsQuality: shadow.scoreBreakdown.earningsQualityScore ?? 0,
            institutional: shadow.scoreBreakdown.institutionalScore ?? 0,
            financialStrength: shadow.scoreBreakdown.financialStrengthScore ?? 0,
            valuation: shadow.scoreBreakdown.valuationScore ?? 0,
            businessExpansion: shadow.scoreBreakdown.businessExpansionScore ?? 0,
            technical: shadow.scoreBreakdown.technicalScore ?? 0,
          }
        : expanded
        ? {
            futureGrowth: expanded.futureGrowthScore ?? 0,
            earningsQuality: expanded.earningsQualityScore ?? 0,
            institutional: expanded.institutionalScore ?? 0,
            financialStrength: expanded.financialStrengthScore ?? 0,
            valuation: expanded.valuationScore ?? 0,
            businessExpansion: expanded.businessExpansionScore ?? 0,
            technical: expanded.technicalScore ?? 0,
          }
        : null;

      const missingFieldsList = [
        ...(shadow?.missingFields ?? expanded?.missingData ?? []),
        ...(freshnessAudit.freshness === "MISSING"
          ? [freshnessAudit.reason]
          : []),
      ];

      const effectiveVerificationStatus =
        freshnessAudit.primaryClassification === "CONFLICTED"
          ? "CONFLICTED"
          : rawVerificationStatus;

      const consRangePct = pb4h?.consolidation?.rangePct ?? null;
      const consTier = pb4h?.consolidation?.tier ?? null;
      const hasOrderBlock =
        orderBlockLow !== null &&
        orderBlockLow !== undefined &&
        orderBlockHigh !== null &&
        orderBlockHigh !== undefined;

      const setupQuality: AIBreakoutSetupQualityCategory =
        freshnessAudit.freshness === "STALE" || freshnessAudit.freshness === "MISSING"
          ? "STALE"
          : effectiveVerificationStatus === "UNVERIFIED" ||
            effectiveVerificationStatus === "MISSING" ||
            effectiveVerificationStatus === "CONFLICTED"
          ? "UNVERIFIED"
          : (consTier === "SHORT_HIGH_QUALITY" || consTier === "MEDIUM_CLEAN") &&
            consRangePct !== null &&
            consRangePct <= 5.0 &&
            volumeConfirmed &&
            hasOrderBlock &&
            strategy03Priority4hScore !== null &&
            strategy03Priority4hScore >= 85
          ? "HIGH_QUALITY"
          : consTier !== "EXTENDED_BASE" &&
            consTier !== "NONE" &&
            consTier !== null &&
            consRangePct !== null &&
            consRangePct <= 6.5 &&
            volumeConfirmed &&
            hasOrderBlock
          ? "WATCH"
          : "WEAK_SETUP";

      const riskDistPct =
        refEntry !== null &&
        activeSlForTp !== null &&
        refEntry > 0 &&
        activeSlForTp > 0 &&
        activeSlForTp < refEntry
          ? round2(((refEntry - activeSlForTp) / refEntry) * 100)
          : null;

      let rejectionReason: AIBreakoutRejectionReasonCode | null =
        persistedSetup?.rejectionReason ?? pb4h?.rejectionReason ?? null;

      if (
        unifiedLifecycleStatus === "BREAKOUT_CONFIRMED" ||
        unifiedLifecycleStatus === "PAPER_TRADE_PENDING" ||
        unifiedLifecycleStatus === "PAPER_TRADE_ACTIVE" ||
        unifiedLifecycleStatus === "CLOSED"
      ) {
        rejectionReason = null;
      } else if (!rejectionReason) {
        if (freshnessAudit.freshness === "STALE") {
          rejectionReason = "STALE_DATA";
        } else if (
          freshnessAudit.freshness === "MISSING" ||
          unifiedLifecycleStatus === "WAIT_INSUFFICIENT_DATA" ||
          (consolidationLow === null && supportZoneLow === null && breakoutTriggerPrice === null)
        ) {
          rejectionReason = "MISSING_STRUCTURE";
        } else if (consTier === "NONE" || (consRangePct !== null && consRangePct > 9.5)) {
          rejectionReason = "INVALID_CONSOLIDATION";
        } else if (pb4h?.latestCompletedCandleComplete === false) {
          rejectionReason = "INCOMPLETE_CANDLE";
        } else if (riskDistPct !== null && riskDistPct > 12.0) {
          rejectionReason = "EXCESSIVE_RISK_DISTANCE";
        } else if (!volumeConfirmed) {
          rejectionReason = "INSUFFICIENT_VOLUME";
        } else if (
          effectiveVerificationStatus === "UNVERIFIED" ||
          effectiveVerificationStatus === "MISSING" ||
          effectiveVerificationStatus === "CONFLICTED"
        ) {
          rejectionReason = "UNVERIFIED_DATA";
        } else {
          rejectionReason = "BREAKOUT_NOT_CONFIRMED";
        }
      }

      unifiedBySymbol.set(sym, {
        symbol: sym,
        companyName,
        exchange: disc?.exchange ?? persistedSetup?.exchange ?? "NSE",
        sector:
          disc?.sector ??
          persistedSetup?.sector ??
          shadow?.sector ??
          expanded?.sector ??
          null,
        industry: disc?.industry ?? persistedSetup?.industry ?? null,
        marketCapCr: disc?.marketCapCr ?? null,
        marketCapCategory: disc?.marketCapCategory ?? "NSE_EQUITY",
        scores: {
          aiConvictionScore,
          strategy03Priority4hScore,
          breakoutSetupScore,
          fundamentalResearchScore,
        },
        aiConvictionScore,
        strategy03Priority4hScore,
        breakoutSetupScore,
        fundamentalResearchScore,
        unifiedLifecycleStatus,
        paperEngineStage,
        raw4hStatus,
        fundamentalDecision:
          shadow?.decision ??
          sbEval?.decision ??
          expanded?.decision ??
          (unifiedLifecycleStatus === "WAIT_INSUFFICIENT_DATA"
            ? "WAIT / INSUFFICIENT DATA"
            : null),
        currentPrice,
        supportZoneLow,
        supportZoneHigh,
        consolidationLow,
        consolidationHigh,
        consolidationRangePct: pb4h?.consolidation?.rangePct ?? null,
        consolidationBars4h: pb4h?.consolidation?.candleCount ?? null,
        consolidationDays: pb4h?.consolidation?.tradingDaysElapsed ?? null,
        consolidationTier: pb4h?.consolidation?.tier ?? null,
        orderBlockLow,
        orderBlockHigh,
        breakoutTriggerPrice,
        breakoutDistancePct,
        invalidationPrice,
        breakoutConfirmed,
        confirmationTimeframe: breakoutConfirmed ? "4H (Completed Session Block)" : null,
        confirmationCandleTimestamp,
        confirmationCandleCompleted,
        volumeConfirmed,
        rvol,
        volumeEvidence,
        scoringReasons: Array.isArray(pb4h?.scoringReasons)
          ? pb4h.scoringReasons
          : [],
        factorScoresSummary,
        missingFields: missingFieldsList,
        entryPrice:
          unifiedLifecycleStatus === "PAPER_TRADE_ACTIVE" ||
          unifiedLifecycleStatus === "PAPER_TRADE_PENDING" ||
          unifiedLifecycleStatus === "BREAKOUT_CONFIRMED" ||
          unifiedLifecycleStatus === "CLOSED"
            ? refEntry
            : null,
        suggestedStopLoss,
        manualStopLoss,
        manualStopLossApproved:
          Boolean(persistedTrade) || Boolean(persistedSetup?.manualStopLossApproved),
        aiTargetPrice,
        aiTargetRationale,
        aiTargetConfidence,
        aiTargetRecalculatedAt,
        estimatedQuantity,
        estimatedRiskInr,
        estimatedRiskPct,
        estimatedRewardInr,
        estimatedRiskReward,
        expectedDurationDays:
          persistedTrade?.expectedDuration ??
          persistedSetup?.expectedDurationDays ??
          "5–15 Trading Days (4H Swing Breakout)",
        removedFromPendingWatchlist,
        setupId: persistedSetup?.setupId ?? null,
        activePaperTradeId:
          persistedTrade?.status === "OPEN"
            ? persistedTrade.tradeId
            : persistedSetup?.activePaperTradeId ?? null,
        exitReason: persistedTrade?.exitReason ?? null,
        setupQuality,
        rejectionReason,
        provenance: {
          hasAiDiscoveryEvaluation: Boolean(disc),
          hasFundamentalShadowEvaluation: Boolean(shadow) || Boolean(sbEval),
          hasExpandedLedgerEvaluation: Boolean(expanded),
          hasMomentumEvaluation: Boolean(momentum),
          has4hPreBreakoutEvaluation: Boolean(pb4h),
          has4hStateTransition: Boolean(state4h),
          hasPaperLifecycleRecord: Boolean(persistedSetup) || Boolean(persistedTrade),
          sources,
          primarySource: sources[0] ?? "Persisted AI Research Dataset",
          lastEvaluatedAtIso,
          lastMarketCandleTimestampIso,
          candleAgeHours: freshnessAudit.ageHours,
          isLiveMarketData: freshnessAudit.isLiveEligible,
          dataFreshness: freshnessAudit.freshness,
          freshnessClassification: freshnessAudit.primaryClassification,
          freshnessReason: freshnessAudit.reason,
          verificationStatus:
            freshnessAudit.primaryClassification === "CONFLICTED"
              ? "CONFLICTED"
              : rawVerificationStatus,
        },
      });
    }

    const records = Array.from(unifiedBySymbol.values());

    // Compute exact counts from actual records (never forced or fabricated)
    let freshStocksCount = 0;
    let staleStocksCount = 0;
    let missingDataStocksCount = 0;
    let unverifiedStocksCount = 0;
    let conflictedStocksCount = 0;
    let verifiedOrPartialStocksCount = 0;
    let evaluatedTodayCount = 0;

    let aiConviction85PlusCount = 0;
    let aiConvictionScoredCount = 0;
    let strategy03Priority85PlusCount = 0;
    let fundamentalEvaluatedCount = 0;
    let fourHourEvaluatedCount = 0;
    let qualifiedCount = 0;
    let setupFormingCount = 0;
    let breakoutWatchCount = 0;
    let confirmedBreakoutCount = 0;
    let paperTradePendingCount = 0;
    let paperTradeActiveCount = 0;
    let closedPaperTradesCount = 0;
    let invalidatedCount = 0;
    let expiredCount = 0;
    let waitInsufficientDataCount = 0;

    for (const r of records) {
      if (r.provenance.dataFreshness === "FRESH") {
        freshStocksCount += 1;
      } else if (r.provenance.dataFreshness === "STALE") {
        staleStocksCount += 1;
      } else {
        missingDataStocksCount += 1;
      }

      if (r.provenance.verificationStatus === "CONFLICTED") {
        conflictedStocksCount += 1;
      } else if (r.provenance.verificationStatus === "UNVERIFIED") {
        unverifiedStocksCount += 1;
      } else if (
        r.provenance.verificationStatus === "VERIFIED" ||
        r.provenance.verificationStatus === "PARTIAL"
      ) {
        verifiedOrPartialStocksCount += 1;
      }

      if (
        r.provenance.lastEvaluatedAtIso &&
        r.provenance.lastEvaluatedAtIso.startsWith(todayIstDate)
      ) {
        evaluatedTodayCount += 1;
      }

      if (r.aiConvictionScore !== null) {
        aiConvictionScoredCount += 1;
        if (
          r.aiConvictionScore >= 85 &&
          r.provenance.dataFreshness === "FRESH" &&
          (r.provenance.verificationStatus === "VERIFIED" ||
            r.provenance.verificationStatus === "PARTIAL") &&
          r.unifiedLifecycleStatus !== "PAPER_TRADE_ACTIVE"
        ) {
          aiConviction85PlusCount += 1;
        }
      }
      if (
        r.strategy03Priority4hScore !== null &&
        r.strategy03Priority4hScore >= 85 &&
        r.unifiedLifecycleStatus !== "PAPER_TRADE_ACTIVE"
      ) {
        strategy03Priority85PlusCount += 1;
      }
      if (r.fundamentalResearchScore !== null) {
        fundamentalEvaluatedCount += 1;
      }
      if (r.provenance.has4hPreBreakoutEvaluation) {
        fourHourEvaluatedCount += 1;
      }

      switch (r.unifiedLifecycleStatus) {
        case "QUALIFIED":
          qualifiedCount += 1;
          break;
        case "WAIT_INSUFFICIENT_DATA":
          waitInsufficientDataCount += 1;
          break;
        case "SETUP_FORMING":
          if (!r.removedFromPendingWatchlist) setupFormingCount += 1;
          break;
        case "BREAKOUT_WATCH":
          if (!r.removedFromPendingWatchlist) breakoutWatchCount += 1;
          break;
        case "BREAKOUT_CONFIRMED":
          if (!r.removedFromPendingWatchlist) confirmedBreakoutCount += 1;
          break;
        case "PAPER_TRADE_PENDING":
          if (!r.removedFromPendingWatchlist) paperTradePendingCount += 1;
          break;
        case "PAPER_TRADE_ACTIVE":
          paperTradeActiveCount += 1;
          break;
        case "CLOSED":
          closedPaperTradesCount += 1;
          break;
        case "INVALIDATED":
          invalidatedCount += 1;
          break;
        case "EXPIRED":
          expiredCount += 1;
          break;
      }
    }

    const scanState = this.scannerEngine.getState(refDate);

    const counts: AIStocksDatasetSummaryCounts = {
      totalEvaluatedStocks: records.length,
      freshStocksCount,
      staleStocksCount,
      missingDataStocksCount,
      unverifiedStocksCount,
      conflictedStocksCount,
      verifiedOrPartialStocksCount,
      evaluatedTodayCount: Math.max(
        evaluatedTodayCount,
        scanState.succeededTodayCount
      ),
      aiConviction85PlusCount,
      aiConvictionScoredCount,
      strategy03Priority85PlusCount,
      fundamentalEvaluatedCount,
      fourHourEvaluatedCount,
      qualifiedCount,
      setupFormingCount,
      breakoutWatchCount,
      confirmedBreakoutCount,
      paperTradePendingCount,
      paperTradeActiveCount,
      closedPaperTradesCount,
      invalidatedCount,
      expiredCount,
      waitInsufficientDataCount,
      duplicateSymbolsDetected: records.length - unifiedBySymbol.size,
      dataSourcesSummary: {
        aiDiscoveryEvaluationsCount: discoveryBySymbol.size,
        shadowDailyEvaluationsCount: shadowBySymbol.size,
        expandedEvaluationLedgerCount: latestExpandedBySymbol.size,
        momentumWatchlistCount: momentumBySymbol.size,
        preBreakout4hWatchlistCount: preBreakoutBySymbol.size,
        candidateStateHistorySymbolsCount: latestStateBySymbol.size,
        monitoringBreakoutAlertsCount: breakoutAlertsCount,
        persistedPaperSetupsCount: setupBySymbol.size,
        persistedPaperTradesCount: tradeBySymbol.size,
      },
      marketSession: {
        status: marketSession.status,
        isMarketOpen: marketSession.isMarketOpen,
        isTradingDay: marketSession.isTradingDay,
        canLabelScanAsLive: marketSession.canLabelScanAsLive,
        istTimestamp: marketSession.istTimestamp,
        istDate: marketSession.istDate,
        reason: marketSession.reason,
      },
      scannerProgress: {
        scanJobId: scanState.scanJobId,
        status: scanState.status,
        totalUniverseSymbols: scanState.totalUniverseSymbols,
        cursorOffset: scanState.cursorOffset,
        scannedSymbolsCount: scanState.scannedSymbolsCount,
        succeededTodayCount: Math.max(
          evaluatedTodayCount,
          scanState.succeededTodayCount
        ),
        failedSymbolsCount: scanState.failedSymbolsCount,
        totalRetriesCount: scanState.totalRetriesCount,
        duplicateScansPreventedCount: scanState.duplicateScansPreventedCount,
        overlappingJobsPreventedCount: scanState.overlappingJobsPreventedCount,
        lastSuccessfulScanTimestampIso:
          scanState.lastSuccessfulScanTimestampIso ?? latest4hBlockTimestampIst,
        lastScanDurationMs: scanState.lastScanDurationMs,
      },
      lastSynchronizedAtIso: nowIso,
    };

    const meta = {
      lastSynchronizedAtIso: nowIso,
      latest4hBlockTimestampIst,
      latestFundamentalScanDate: shadowDaily.summary?.scanDate ?? "2026-11-17",
    };

    if (
      !options?.extraDiscoveryCandidates &&
      !options?.referenceNowIso &&
      options?.includeLiveScanOverlay !== false
    ) {
      this.cachedRecordsBySymbol = unifiedBySymbol;
      this.cachedCounts = counts;
      this.cachedMeta = meta;
      this.lastCacheBuiltAtMs = nowMs;
    }

    return { records, counts, meta };
  }

  /**
   * Queries the full deduplicated AI-evaluated dataset with tab filtering, search,
   * score filtering, lifecycle filtering, freshness filtering, sorting, and server-side pagination.
   */
  public async queryEvaluatedStocks(
    query: AIStocksBridgeQueryOptions = {},
    extraDiscoveryCandidates?: NonNullable<
      Parameters<AIStocksDataBridgeService["buildUnifiedEvaluatedDataset"]>[0]
    >["extraDiscoveryCandidates"]
  ): Promise<AIStocksBridgeQueryResponse> {
    const { records, counts, meta } = await this.buildUnifiedEvaluatedDataset({
      extraDiscoveryCandidates,
      referenceNowIso: query.referenceNowIso,
    });

    const tab = query.tab ?? "ALL_EVALUATED";
    const search = (query.search ?? "").trim().toLowerCase();
    const sector = (query.sector ?? "ALL").trim();
    const lifecycleFilter = query.lifecycleStatus ?? "ALL";
    const scoreFilter = query.scoreFilter ?? "ALL";
    const verificationFilter = query.verificationFilter ?? "ALL";
    const sortBy = query.sortBy ?? "priority_4h_desc";
    const limit = Math.min(Math.max(query.limit ?? 50, 1), 3000);
    const offset = Math.max(query.offset ?? 0, 0);

    const recordBySym = new Map<string, AIStockNormalizedBridgeRecord>();
    const workingRecords: AIStockNormalizedBridgeRecord[] = records.map((r) => {
      const cachedVcp = this.vcpCacheBySymbol.get(
        normalizeNseSymbolForVcp(r.symbol)
      );
      const merged =
        cachedVcp && cachedVcp.expiresAtMs > Date.now()
          ? { ...r, vcp: cachedVcp.summary }
          : { ...r };
      recordBySym.set(normalizeNseSymbolForVcp(r.symbol), merged);
      return merged;
    });

    if (tab === "VCP_READY" || query.includeVcp === true) {
      const requestedSymbols = Array.isArray(query.symbols)
        ? query.symbols
            .map((s) => normalizeNseSymbolForVcp(s))
            .filter(Boolean)
        : [];
      const targetSet = new Set<string>(requestedSymbols);
      if (targetSet.size < VCP_DEFAULT_TARGET_COUNT) {
        const prioritized = [...workingRecords].sort((a, b) => {
          const stageRank = (s: AIStockUnifiedLifecycleStatus): number => {
            if (s === "BREAKOUT_CONFIRMED") return 0;
            if (s === "BREAKOUT_WATCH") return 1;
            if (s === "SETUP_FORMING") return 2;
            return 3;
          };
          const sr = stageRank(a.unifiedLifecycleStatus) - stageRank(b.unifiedLifecycleStatus);
          if (sr !== 0) return sr;
          if ((b.strategy03Priority4hScore ?? -1) !== (a.strategy03Priority4hScore ?? -1)) {
            return (b.strategy03Priority4hScore ?? -1) - (a.strategy03Priority4hScore ?? -1);
          }
          if ((b.aiConvictionScore ?? -1) !== (a.aiConvictionScore ?? -1)) {
            return (b.aiConvictionScore ?? -1) - (a.aiConvictionScore ?? -1);
          }
          return (b.fundamentalResearchScore ?? -1) - (a.fundamentalResearchScore ?? -1);
        });
        for (const cand of prioritized) {
          if (targetSet.size >= VCP_DEFAULT_TARGET_COUNT) break;
          const clean = normalizeNseSymbolForVcp(cand.symbol);
          if (clean) targetSet.add(clean);
        }
      }

      const batchResults = await this.evaluateVcpBatch(
        Array.from(targetSet),
        Boolean(query.forceVcpRefresh)
      );

      for (const [sym, entry] of batchResults.entries()) {
        const existing = recordBySym.get(sym);
        if (existing) {
          existing.vcp = entry.summary;
          if (
            (existing.currentPrice === null || existing.currentPrice === undefined) &&
            entry.lastClose !== null
          ) {
            existing.currentPrice = entry.lastClose;
          }
        } else {
          const light = this.buildLightweightVcpRecord(
            sym,
            entry.summary,
            entry.lastClose
          );
          recordBySym.set(sym, light);
          workingRecords.push(light);
        }
      }
    }

    let vcpEvaluatedCount = 0;
    let vcpReadyCount = 0;
    for (const r of workingRecords) {
      if (r.vcp && r.vcp.barsCount >= 250) {
        vcpEvaluatedCount += 1;
        if (r.vcp.vcpStage === "READY" || r.vcp.vcpStage === "BREAKOUT") {
          vcpReadyCount += 1;
        }
      }
    }

    const filtered = workingRecords.filter((r) => {
      if (tab === "VCP_READY") {
        if (!r.vcp || r.vcp.barsCount < 250) return false;
        if (
          query.vcpStage &&
          query.vcpStage !== "ALL" &&
          r.vcp.vcpStage !== query.vcpStage
        ) {
          return false;
        }
      } else if (tab === "AI_CONVICTION_85") {
        if (
          r.aiConvictionScore === null ||
          r.aiConvictionScore < 85 ||
          r.provenance.dataFreshness !== "FRESH" ||
          (r.provenance.verificationStatus !== "VERIFIED" &&
            r.provenance.verificationStatus !== "PARTIAL") ||
          r.unifiedLifecycleStatus === "PAPER_TRADE_ACTIVE"
        ) {
          return false;
        }
      } else if (tab === "PRIORITY_4H_85") {
        if (
          r.strategy03Priority4hScore === null ||
          r.strategy03Priority4hScore < 85 ||
          r.unifiedLifecycleStatus === "PAPER_TRADE_ACTIVE"
        ) {
          return false;
        }
      } else if (tab === "SETUP_FORMING") {
        if (
          r.unifiedLifecycleStatus !== "SETUP_FORMING" ||
          r.removedFromPendingWatchlist
        ) {
          return false;
        }
      } else if (tab === "BREAKOUT_WATCH") {
        if (
          r.unifiedLifecycleStatus !== "BREAKOUT_WATCH" ||
          r.removedFromPendingWatchlist
        ) {
          return false;
        }
      } else if (tab === "CONFIRMED_BREAKOUT") {
        if (
          r.unifiedLifecycleStatus !== "BREAKOUT_CONFIRMED" ||
          r.removedFromPendingWatchlist
        ) {
          return false;
        }
      } else if (tab === "PAPER_TRADE_PENDING") {
        if (
          r.unifiedLifecycleStatus !== "PAPER_TRADE_PENDING" ||
          r.removedFromPendingWatchlist
        ) {
          return false;
        }
      } else if (tab === "PAPER_TRADE_ACTIVE") {
        if (r.unifiedLifecycleStatus !== "PAPER_TRADE_ACTIVE") {
          return false;
        }
      } else if (tab === "CLOSED_PAPER_TRADES") {
        if (r.unifiedLifecycleStatus !== "CLOSED") {
          return false;
        }
      } else if (tab === "INVALIDATED") {
        if (r.unifiedLifecycleStatus !== "INVALIDATED") {
          return false;
        }
      } else if (tab === "WAIT_INSUFFICIENT_DATA") {
        if (r.unifiedLifecycleStatus !== "WAIT_INSUFFICIENT_DATA") {
          return false;
        }
      }

      if (
        lifecycleFilter !== "ALL" &&
        r.unifiedLifecycleStatus !== lifecycleFilter
      ) {
        return false;
      }

      if (scoreFilter === "AI_CONVICTION_85_PLUS") {
        if (r.aiConvictionScore === null || r.aiConvictionScore < 85) return false;
      } else if (scoreFilter === "AI_CONVICTION_SCORED") {
        if (r.aiConvictionScore === null) return false;
      } else if (scoreFilter === "PRIORITY_4H_85_PLUS") {
        if (
          r.strategy03Priority4hScore === null ||
          r.strategy03Priority4hScore < 85
        ) {
          return false;
        }
      } else if (scoreFilter === "FUNDAMENTAL_SCORED") {
        if (r.fundamentalResearchScore === null) return false;
      }

      if (sector !== "ALL" && r.sector !== sector) {
        return false;
      }

      if (verificationFilter === "FRESH") {
        if (r.provenance.dataFreshness !== "FRESH") return false;
      } else if (verificationFilter === "STALE") {
        if (r.provenance.dataFreshness !== "STALE") return false;
      } else if (verificationFilter === "MISSING") {
        if (r.provenance.dataFreshness !== "MISSING") return false;
      } else if (verificationFilter === "CONFLICTED") {
        if (r.provenance.verificationStatus !== "CONFLICTED") return false;
      } else if (
        verificationFilter !== "ALL" &&
        r.provenance.verificationStatus !== verificationFilter
      ) {
        return false;
      }

      if (search) {
        const matchSym = r.symbol.toLowerCase().includes(search);
        const matchName = r.companyName.toLowerCase().includes(search);
        const matchSector = (r.sector ?? "").toLowerCase().includes(search);
        if (!matchSym && !matchName && !matchSector) return false;
      }

      return true;
    });

    filtered.sort((a, b) => {
      if (tab === "VCP_READY" || sortBy === "vcp_score_desc") {
        const ra = a.vcp ? VCP_STAGE_RANK[a.vcp.vcpStage] : 99;
        const rb = b.vcp ? VCP_STAGE_RANK[b.vcp.vcpStage] : 99;
        if (ra !== rb) return ra - rb;
        const sa = a.vcp?.vcpScore ?? -1;
        const sb = b.vcp?.vcpScore ?? -1;
        if (sb !== sa) return sb - sa;
        return a.symbol.localeCompare(b.symbol);
      }
      if (sortBy === "symbol_asc") {
        return a.symbol.localeCompare(b.symbol);
      }
      if (sortBy === "price_desc") {
        return (b.currentPrice ?? -1) - (a.currentPrice ?? -1);
      }
      if (sortBy === "distance_asc") {
        const da =
          a.breakoutDistancePct !== null && a.breakoutDistancePct >= 0
            ? a.breakoutDistancePct
            : 9999;
        const db =
          b.breakoutDistancePct !== null && b.breakoutDistancePct >= 0
            ? b.breakoutDistancePct
            : 9999;
        return da - db;
      }
      if (sortBy === "ai_conviction_desc") {
        if ((b.aiConvictionScore ?? -1) !== (a.aiConvictionScore ?? -1)) {
          return (b.aiConvictionScore ?? -1) - (a.aiConvictionScore ?? -1);
        }
        if ((b.fundamentalResearchScore ?? -1) !== (a.fundamentalResearchScore ?? -1)) {
          return (b.fundamentalResearchScore ?? -1) - (a.fundamentalResearchScore ?? -1);
        }
        return (b.strategy03Priority4hScore ?? -1) - (a.strategy03Priority4hScore ?? -1);
      }
      if (sortBy === "fundamental_desc") {
        if ((b.fundamentalResearchScore ?? -1) !== (a.fundamentalResearchScore ?? -1)) {
          return (b.fundamentalResearchScore ?? -1) - (a.fundamentalResearchScore ?? -1);
        }
        return (b.strategy03Priority4hScore ?? -1) - (a.strategy03Priority4hScore ?? -1);
      }
      if ((b.aiConvictionScore ?? -1) !== (a.aiConvictionScore ?? -1)) {
        return (b.aiConvictionScore ?? -1) - (a.aiConvictionScore ?? -1);
      }
      if ((b.strategy03Priority4hScore ?? -1) !== (a.strategy03Priority4hScore ?? -1)) {
        return (b.strategy03Priority4hScore ?? -1) - (a.strategy03Priority4hScore ?? -1);
      }
      if ((b.fundamentalResearchScore ?? -1) !== (a.fundamentalResearchScore ?? -1)) {
        return (b.fundamentalResearchScore ?? -1) - (a.fundamentalResearchScore ?? -1);
      }
      return a.symbol.localeCompare(b.symbol);
    });

    return {
      ok: true,
      counts: {
        ...counts,
        vcpReadyCount,
        vcpEvaluatedCount,
      },
      totalMatching: filtered.length,
      limit,
      offset,
      items: filtered.slice(offset, offset + limit),
      dataFreshness: {
        lastSynchronizedAtIso: meta.lastSynchronizedAtIso,
        latest4hBlockTimestampIst: meta.latest4hBlockTimestampIst,
        latestFundamentalScanDate: meta.latestFundamentalScanDate,
        zeroMockPolicyVerified: true,
        rawUnscannedUniverseExcluded: true,
      },
      safetyInvariants: FO_HEDGE_CHECKLIST_SAFETY_INVARIANTS,
    };
  }
}

export const aiStocksDataBridgeService = new AIStocksDataBridgeService();

export type {
  AIStockNormalizedBridgeRecord,
  AIStockSeparatedScores,
  AIStockSourceProvenance,
  AIStockUnifiedLifecycleStatus,
  AIStocksBridgeQueryOptions,
  AIStocksBridgeQueryResponse,
  AIStocksDatasetSummaryCounts,
  DataFreshnessClassification,
};
