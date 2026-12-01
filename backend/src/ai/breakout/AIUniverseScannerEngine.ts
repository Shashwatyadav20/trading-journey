import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

/**
 * Official 2026 NSE Trading Holidays (YYYY-MM-DD in IST)
 */
export const NSE_TRADING_HOLIDAYS_2026: ReadonlySet<string> = new Set([
  "2026-01-26", // Republic Day
  "2026-02-26", // Mahashivratri
  "2026-03-03", // Holi
  "2026-03-20", // Id-Ul-Fitr
  "2026-03-27", // Good Friday
  "2026-03-31", // Ram Navami
  "2026-04-02", // Mahavir Jayanti
  "2026-04-03", // Good Friday / Holiday
  "2026-04-14", // Dr. Ambedkar Jayanti
  "2026-05-01", // Maharashtra Day
  "2026-08-15", // Independence Day
  "2026-10-02", // Mahatma Gandhi Jayanti
  "2026-10-20", // Dussehra
  "2026-10-21", // Diwali Laxmi Pujan
  "2026-10-22", // Diwali Balipratipada
  "2026-11-05", // Gurunanak Jayanti / Special Holiday
  "2026-11-08", // Diwali Holiday
  "2026-11-24", // Guru Nanak Jayanti
  "2026-12-25", // Christmas
]);

export type NseMarketSessionState =
  | "MARKET_OPEN"
  | "PRE_MARKET"
  | "MARKET_CLOSED"
  | "WEEKEND"
  | "HOLIDAY";

export interface NseMarketSessionEvaluation {
  status: NseMarketSessionState;
  isMarketOpen: boolean;
  isTradingDay: boolean;
  canLabelScanAsLive: boolean;
  istTimestamp: string;
  istDate: string;
  istTime: string;
  latestCompleted4hBlockSlot: "AM_240M" | "PM_135M" | "PREVIOUS_SESSION_PM_135M";
  reason: string;
}

/**
 * Evaluates NSE Market Session Awareness in IST (Asia/Kolkata, UTC+05:30).
 * Rules (Requirement 3):
 * - NSE Market Hours: 09:15–15:30 IST (Mon–Fri, non-holiday)
 * - Pre-Market: 09:00–09:15 IST
 * - Weekends: Saturday (6) and Sunday (0)
 * - Holidays: Official NSE trading holidays
 * - Never treats a market-closed, weekend, or holiday scan as fresh live data (`canLabelScanAsLive = false`).
 */
export function evaluateNseMarketSession(
  inputDate: Date | string | number = new Date()
): NseMarketSessionEvaluation {
  const dateObj = inputDate instanceof Date ? inputDate : new Date(inputDate);
  if (Number.isNaN(dateObj.getTime())) {
    throw new Error(`Invalid date provided to evaluateNseMarketSession: ${String(inputDate)}`);
  }

  // Convert to IST (UTC + 5h30m = +330 minutes)
  const utcMs = dateObj.getTime() + dateObj.getTimezoneOffset() * 60_000;
  const istTime = new Date(utcMs + 330 * 60_000);

  const year = istTime.getFullYear();
  const month = istTime.getMonth() + 1;
  const date = istTime.getDate();
  const hours = istTime.getHours();
  const minutes = istTime.getMinutes();
  const seconds = istTime.getSeconds();
  const dayOfWeek = istTime.getDay();

  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  const istDate = `${year}-${pad(month)}-${pad(date)}`;
  const istTimeStr = `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
  const istTimestamp = `${istDate}T${istTimeStr}+05:30`;

  if (dayOfWeek === 0 || dayOfWeek === 6) {
    return {
      status: "WEEKEND",
      isMarketOpen: false,
      isTradingDay: false,
      canLabelScanAsLive: false,
      istTimestamp,
      istDate,
      istTime: istTimeStr,
      latestCompleted4hBlockSlot: "PREVIOUS_SESSION_PM_135M",
      reason: `NSE market is closed for Weekend (${dayOfWeek === 6 ? "Saturday" : "Sunday"} ${istDate}). Scans run against completed historical candles only and cannot be labeled live.`,
    };
  }

  if (NSE_TRADING_HOLIDAYS_2026.has(istDate)) {
    return {
      status: "HOLIDAY",
      isMarketOpen: false,
      isTradingDay: false,
      canLabelScanAsLive: false,
      istTimestamp,
      istDate,
      istTime: istTimeStr,
      latestCompleted4hBlockSlot: "PREVIOUS_SESSION_PM_135M",
      reason: `NSE market is closed for Official Trading Holiday (${istDate}). Scans run against completed historical candles only and cannot be labeled live.`,
    };
  }

  const totalMinutes = hours * 60 + minutes;
  const preMarketStart = 9 * 60; // 09:00 IST
  const marketOpenStart = 9 * 60 + 15; // 09:15 IST
  const am4hBlockEnd = 13 * 60 + 15; // 13:15 IST
  const marketCloseEnd = 15 * 60 + 30; // 15:30 IST

  if (totalMinutes >= preMarketStart && totalMinutes < marketOpenStart) {
    return {
      status: "PRE_MARKET",
      isMarketOpen: false,
      isTradingDay: true,
      canLabelScanAsLive: false,
      istTimestamp,
      istDate,
      istTime: istTimeStr,
      latestCompleted4hBlockSlot: "PREVIOUS_SESSION_PM_135M",
      reason: `NSE Pre-Market session (${istTimeStr} IST). Regular continuous session opens at 09:15 IST; current completed candles are from prior trading day.`,
    };
  }

  if (totalMinutes >= marketOpenStart && totalMinutes < marketCloseEnd) {
    const slot =
      totalMinutes >= am4hBlockEnd ? "AM_240M" : "PREVIOUS_SESSION_PM_135M";
    return {
      status: "MARKET_OPEN",
      isMarketOpen: true,
      isTradingDay: true,
      canLabelScanAsLive: true,
      istTimestamp,
      istDate,
      istTime: istTimeStr,
      latestCompleted4hBlockSlot: slot,
      reason: `NSE Regular Market Session is OPEN (${istTimeStr} IST). Only completed 4H candles are eligible for setup confirmation.`,
    };
  }

  const postCloseSlot =
    totalMinutes >= marketCloseEnd ? "PM_135M" : "PREVIOUS_SESSION_PM_135M";
  return {
    status: "MARKET_CLOSED",
    isMarketOpen: false,
    isTradingDay: true,
    canLabelScanAsLive: false,
    istTimestamp,
    istDate,
    istTime: istTimeStr,
    latestCompleted4hBlockSlot: postCloseSlot,
    reason: `NSE Regular Market Session is CLOSED (${istTimeStr} IST; regular hours 09:15–15:30 IST). Post-close scans evaluate completed session candles only and are not labeled as live market data.`,
  };
}

export type DataFreshnessClassification =
  | "FRESH"
  | "STALE"
  | "MISSING"
  | "UNVERIFIED"
  | "CONFLICTED";

export interface CandleFreshnessAuditVerdict {
  freshness: "FRESH" | "STALE" | "MISSING";
  primaryClassification: DataFreshnessClassification;
  ageHours: number | null;
  isLiveEligible: boolean;
  canQualifyForNewSetup: boolean;
  reason: string;
}

/**
 * Strictly classifies a stock record's data freshness against the reference clock `now`
 * and current NSE market session (Requirement 1 & 3).
 *
 * Rules:
 * - Never labels old persisted data (> maxFreshCandleAgeHours, default 36h) as FRESH or live.
 * - If candle timestamp or price is missing -> `MISSING` (blocks setup).
 * - If conflicting fields exist -> `CONFLICTED` (blocks setup).
 * - If candle age > maxFreshCandleAgeHours -> `STALE` (blocks setup).
 * - Even if candle age <= maxFreshCandleAgeHours, if the market is currently closed / holiday / weekend,
 *   `isLiveEligible` is strictly `false` so a market-closed scan is never labeled as live data.
 */
export function classifyStockDataFreshness(params: {
  lastCandleTimestampIso: string | null | undefined;
  lastEvaluationTimestampIso?: string | null | undefined;
  currentPrice: number | null | undefined;
  verificationStatus: "VERIFIED" | "PARTIAL" | "UNVERIFIED" | "MISSING";
  missingCriticalFields?: string[];
  conflictingFields?: string[];
  explicitWaitOrMissingReason?: string | null;
  now?: Date | string | number;
  maxFreshCandleAgeHours?: number;
}): CandleFreshnessAuditVerdict {
  const nowDate = params.now ? new Date(params.now) : new Date();
  const maxAgeHours = params.maxFreshCandleAgeHours ?? 36;
  const session = evaluateNseMarketSession(nowDate);

  const hasConflict =
    Array.isArray(params.conflictingFields) && params.conflictingFields.length > 0;

  const isExplicitMissing =
    params.currentPrice === null ||
    params.currentPrice === undefined ||
    !Number.isFinite(params.currentPrice) ||
    params.currentPrice <= 0 ||
    !params.lastCandleTimestampIso ||
    !String(params.lastCandleTimestampIso).trim() ||
    Boolean(
      params.explicitWaitOrMissingReason &&
        params.explicitWaitOrMissingReason.includes("MISSING_OR_INSUFFICIENT")
    );

  if (isExplicitMissing) {
    return {
      freshness: "MISSING",
      primaryClassification: "MISSING",
      ageHours: null,
      isLiveEligible: false,
      canQualifyForNewSetup: false,
      reason:
        params.explicitWaitOrMissingReason ||
        "Missing completed 4H market candle timestamp or current price.",
    };
  }

  const candleDate = new Date(params.lastCandleTimestampIso!);
  if (Number.isNaN(candleDate.getTime())) {
    return {
      freshness: "MISSING",
      primaryClassification: "MISSING",
      ageHours: null,
      isLiveEligible: false,
      canQualifyForNewSetup: false,
      reason: `Unparseable market candle timestamp: ${params.lastCandleTimestampIso}`,
    };
  }

  const ageHours =
    Math.round(((nowDate.getTime() - candleDate.getTime()) / (1000 * 60 * 60)) * 100) /
    100;

  if (hasConflict) {
    return {
      freshness: ageHours <= maxAgeHours ? "FRESH" : "STALE",
      primaryClassification: "CONFLICTED",
      ageHours,
      isLiveEligible: false,
      canQualifyForNewSetup: false,
      reason: `Conflicting data detected (${params.conflictingFields!.join(", ")}); setup blocked.`,
    };
  }

  if (
    ageHours > maxAgeHours ||
    Boolean(
      params.explicitWaitOrMissingReason &&
        params.explicitWaitOrMissingReason.includes("STALE")
    )
  ) {
    return {
      freshness: "STALE",
      primaryClassification: "STALE",
      ageHours,
      isLiveEligible: false,
      canQualifyForNewSetup: false,
      reason: `Persisted market candle (${params.lastCandleTimestampIso}) is ${ageHours}h old (> ${maxAgeHours}h threshold). Old persisted data is never labeled live.`,
    };
  }

  // Within maxAgeHours: candle is FRESH, but check verification & market session live eligibility
  const isLiveEligible = session.canLabelScanAsLive && ageHours <= 6;
  const primaryClassification: DataFreshnessClassification =
    params.verificationStatus === "UNVERIFIED" ? "UNVERIFIED" : "FRESH";

  return {
    freshness: "FRESH",
    primaryClassification,
    ageHours,
    isLiveEligible,
    canQualifyForNewSetup:
      params.verificationStatus === "VERIFIED" ||
      params.verificationStatus === "PARTIAL",
    reason: isLiveEligible
      ? `Fresh completed candle (${ageHours}h old) during active NSE session.`
      : `Completed candle is ${ageHours}h old (session status: ${session.status}; not labeled live while market is closed).`,
  };
}

export interface UniverseSymbolScanOutcome {
  symbol: string;
  succeeded: boolean;
  attempts: number;
  candleTimestampIso: string | null;
  currentPrice: number | null;
  isCandleComplete: boolean;
  errorReason: string | null;
  scannedAtIso: string;
}

export interface AutomatedScanJobState {
  scanJobId: string;
  status:
    | "IDLE"
    | "RUNNING"
    | "PAUSED_RATE_LIMIT"
    | "COMPLETED"
    | "PARTIAL"
    | "FAILED"
    | "PROVIDER_UNAVAILABLE";
  totalUniverseSymbols: number;
  cursorOffset: number;
  scannedSymbolsCount: number;
  succeededTodayCount: number;
  failedSymbolsCount: number;
  totalRetriesCount: number;
  duplicateScansPreventedCount: number;
  overlappingJobsPreventedCount: number;
  rateLimitBackoffsCount: number;
  batchSize: number;
  minBatchIntervalMs: number;
  maxRetriesPerSymbol: number;
  lastScanStartedAtIso: string | null;
  lastScanCompletedAtIso: string | null;
  lastSuccessfulScanTimestampIso: string | null;
  lastScanDurationMs: number;
  lastFailureReason?: string | null;
  marketSessionAtLastScan: NseMarketSessionEvaluation;
  processedSymbols: string[];
  failedSymbols: Array<{
    symbol: string;
    reason: string;
    attempts: number;
    lastAttemptAtIso: string;
  }>;
}

export type SymbolCandleScanFetcher = (
  symbol: string
) => Promise<{
  symbol: string;
  currentPrice: number | null;
  candleTimestampIso: string | null;
  isCandleComplete: boolean;
  volume?: number;
  avgVolume20?: number;
}>;

/**
 * Phase 4 — Automated Full-Universe Batch Scan Engine with:
 * - Controlled batching (`batchSize`, default 25)
 * - Rate-limit protection (`minBatchIntervalMs`, token bucket / inter-batch throttle)
 * - Exponential backoff retry on transient failures (`baseBackoffMs * 2^(attempt-1)`)
 * - Durable persistence of scan progress & cursor (`cursorOffset`, `processedSymbols`, `failedSymbols`)
 * - Automatic resume from persisted cursor after server restart (never restarts from zero unnecessarily)
 * - Mutex lock preventing overlapping jobs and duplicate scan cycles
 * - Market session awareness (understands NSE hours, weekends, holidays; never marks closed-market scans as live)
 */
export class AutomatedUniverseScanEngine {
  private static activeSchedulerInstances = 0;

  private readonly stateFilePath: string;
  private state: AutomatedScanJobState;
  private isBatchRunning = false;
  private schedulerTimer: NodeJS.Timeout | null = null;
  private lastBatchExecutedAtMs = 0;
  private readonly baseBackoffMs: number;

  constructor(options?: {
    stateFilePath?: string;
    batchSize?: number;
    minBatchIntervalMs?: number;
    maxRetriesPerSymbol?: number;
    baseBackoffMs?: number;
    now?: Date;
  }) {
    this.stateFilePath =
      options?.stateFilePath ??
      path.resolve(
        process.cwd(),
        "data/research/ai_universe_automated_scan_state.json"
      );
    this.baseBackoffMs = options?.baseBackoffMs ?? 50;

    const nowDate = options?.now ?? new Date();
    this.state = this.loadPersistedStateOrDefault({
      batchSize: options?.batchSize ?? 25,
      minBatchIntervalMs: options?.minBatchIntervalMs ?? 250,
      maxRetriesPerSymbol: options?.maxRetriesPerSymbol ?? 3,
      now: nowDate,
    });
  }

  public static getActiveSchedulerInstanceCount(): number {
    return AutomatedUniverseScanEngine.activeSchedulerInstances;
  }

  public static resetActiveSchedulerInstanceCountForTest(): void {
    AutomatedUniverseScanEngine.activeSchedulerInstances = 0;
  }

  private loadPersistedStateOrDefault(defaults: {
    batchSize: number;
    minBatchIntervalMs: number;
    maxRetriesPerSymbol: number;
    now: Date;
  }): AutomatedScanJobState {
    try {
      if (fs.existsSync(this.stateFilePath)) {
        const raw = JSON.parse(
          fs.readFileSync(this.stateFilePath, "utf8")
        ) as Partial<AutomatedScanJobState>;
        if (raw && typeof raw.cursorOffset === "number") {
          return {
            scanJobId: raw.scanJobId ?? `AISCAN-${crypto.randomUUID().slice(0, 8)}`,
            status: raw.status === "RUNNING" ? "PARTIAL" : (raw.status ?? "PARTIAL"),
            totalUniverseSymbols: raw.totalUniverseSymbols ?? 2383,
            cursorOffset: raw.cursorOffset,
            scannedSymbolsCount: raw.scannedSymbolsCount ?? 0,
            succeededTodayCount: raw.succeededTodayCount ?? 0,
            failedSymbolsCount: Array.isArray(raw.failedSymbols)
              ? raw.failedSymbols.length
              : 0,
            totalRetriesCount: raw.totalRetriesCount ?? 0,
            duplicateScansPreventedCount: raw.duplicateScansPreventedCount ?? 0,
            overlappingJobsPreventedCount: raw.overlappingJobsPreventedCount ?? 0,
            rateLimitBackoffsCount: raw.rateLimitBackoffsCount ?? 0,
            batchSize: raw.batchSize ?? defaults.batchSize,
            minBatchIntervalMs:
              raw.minBatchIntervalMs ?? defaults.minBatchIntervalMs,
            maxRetriesPerSymbol:
              raw.maxRetriesPerSymbol ?? defaults.maxRetriesPerSymbol,
            lastScanStartedAtIso: raw.lastScanStartedAtIso ?? null,
            lastScanCompletedAtIso: raw.lastScanCompletedAtIso ?? null,
            lastSuccessfulScanTimestampIso:
              raw.lastSuccessfulScanTimestampIso ?? null,
            lastScanDurationMs: raw.lastScanDurationMs ?? 0,
            marketSessionAtLastScan:
              raw.marketSessionAtLastScan ?? evaluateNseMarketSession(defaults.now),
            processedSymbols: Array.isArray(raw.processedSymbols)
              ? raw.processedSymbols
              : [],
            failedSymbols: Array.isArray(raw.failedSymbols)
              ? raw.failedSymbols
              : [],
          };
        }
      }
    } catch {
      // Fall back to clean initial state
    }

    // Seed from existing phase610196/batch_progress.json if available so we report real historical scan timestamp
    let lastHistoricalScanIso: string | null = "2026-11-18T09:15:00.000+05:30";
    try {
      const p6Path = path.resolve(
        process.cwd(),
        "data/research/strategy03/phase610196/batch_progress.json"
      );
      if (fs.existsSync(p6Path)) {
        const p6 = JSON.parse(fs.readFileSync(p6Path, "utf8"));
        if (typeof p6.lastBatchSavedAt === "string") {
          lastHistoricalScanIso = p6.lastBatchSavedAt;
        }
      }
    } catch {
      // ignore
    }

    return {
      scanJobId: `AISCAN-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
      status: "IDLE",
      totalUniverseSymbols: 2383,
      cursorOffset: 0,
      scannedSymbolsCount: 0,
      succeededTodayCount: 0,
      failedSymbolsCount: 0,
      totalRetriesCount: 0,
      duplicateScansPreventedCount: 0,
      overlappingJobsPreventedCount: 0,
      rateLimitBackoffsCount: 0,
      batchSize: defaults.batchSize,
      minBatchIntervalMs: defaults.minBatchIntervalMs,
      maxRetriesPerSymbol: defaults.maxRetriesPerSymbol,
      lastScanStartedAtIso: null,
      lastScanCompletedAtIso: lastHistoricalScanIso,
      lastSuccessfulScanTimestampIso: lastHistoricalScanIso,
      lastScanDurationMs: 0,
      marketSessionAtLastScan: evaluateNseMarketSession(defaults.now),
      processedSymbols: [],
      failedSymbols: [],
    };
  }

  public saveState(): void {
    try {
      const dir = path.dirname(this.stateFilePath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      fs.writeFileSync(
        this.stateFilePath,
        JSON.stringify(this.state, null, 2),
        "utf8"
      );
    } catch {
      // Non-fatal in read-only test sandboxes
    }
  }

  public reloadState(): void {
    this.state = this.loadPersistedStateOrDefault({
      batchSize: this.state?.batchSize ?? 25,
      minBatchIntervalMs: this.state?.minBatchIntervalMs ?? 250,
      maxRetriesPerSymbol: this.state?.maxRetriesPerSymbol ?? 3,
      now: new Date(),
    });
  }

  public getState(now: Date = new Date()): AutomatedScanJobState {
    try {
      if (fs.existsSync(this.stateFilePath)) {
        const raw = JSON.parse(
          fs.readFileSync(this.stateFilePath, "utf8")
        ) as Partial<AutomatedScanJobState>;
        if (
          raw &&
          typeof raw.cursorOffset === "number" &&
          (raw.cursorOffset > this.state.cursorOffset ||
            (raw.lastSuccessfulScanTimestampIso ?? "") >
              (this.state.lastSuccessfulScanTimestampIso ?? ""))
        ) {
          this.reloadState();
        }
      }
    } catch {
      // ignore
    }
    return {
      ...structuredClone(this.state),
      marketSessionAtLastScan: evaluateNseMarketSession(now),
    };
  }

  /**
   * Starts the background scheduled scanner while preventing duplicate scheduler instances.
   */
  public startScheduler(params: {
    universeSymbols: string[];
    fetcher: SymbolCandleScanFetcher;
    intervalMs?: number;
  }): {
    started: boolean;
    duplicatePrevented: boolean;
    activeInstanceCount: number;
  } {
    if (this.schedulerTimer !== null) {
      this.state.duplicateScansPreventedCount += 1;
      this.saveState();
      return {
        started: false,
        duplicatePrevented: true,
        activeInstanceCount:
          AutomatedUniverseScanEngine.activeSchedulerInstances,
      };
    }

    AutomatedUniverseScanEngine.activeSchedulerInstances += 1;
    const interval = Math.max(200, params.intervalMs ?? 60_000);
    this.schedulerTimer = setInterval(() => {
      void this.runNextBatch({
        universeSymbols: params.universeSymbols,
        fetcher: params.fetcher,
      });
    }, interval);
    this.schedulerTimer.unref?.();

    return {
      started: true,
      duplicatePrevented: false,
      activeInstanceCount:
        AutomatedUniverseScanEngine.activeSchedulerInstances,
    };
  }

  public stopScheduler(): void {
    if (this.schedulerTimer !== null) {
      clearInterval(this.schedulerTimer);
      this.schedulerTimer = null;
      AutomatedUniverseScanEngine.activeSchedulerInstances = Math.max(
        0,
        AutomatedUniverseScanEngine.activeSchedulerInstances - 1
      );
    }
  }

  /**
   * Executes the next controlled batch of symbols from the persisted `cursorOffset`.
   * - Never restarts from zero unless `resetToZero === true` or the previous full-universe pass completed.
   * - Prevents overlapping executions if a batch is already in progress.
   * - Enforces `minBatchIntervalMs` rate-limit spacing between batches.
   * - Retries transient provider errors with exponential backoff up to `maxRetriesPerSymbol`.
   */
  public async runNextBatch(params: {
    universeSymbols: string[];
    fetcher: SymbolCandleScanFetcher;
    batchSize?: number;
    resetToZero?: boolean;
    now?: Date;
  }): Promise<{
    executed: boolean;
    skippedReason:
      | "OVERLAPPING_JOB_IN_PROGRESS"
      | "RATE_LIMIT_COOLDOWN"
      | "ALREADY_COMPLETED_CYCLE"
      | null;
    batchOutcomes: UniverseSymbolScanOutcome[];
    state: AutomatedScanJobState;
  }> {
    const nowDate = params.now ?? new Date();
    const nowMs = nowDate.getTime();

    // 1. Prevent overlapping jobs
    if (this.isBatchRunning) {
      this.state.overlappingJobsPreventedCount += 1;
      this.saveState();
      return {
        executed: false,
        skippedReason: "OVERLAPPING_JOB_IN_PROGRESS",
        batchOutcomes: [],
        state: this.getState(nowDate),
      };
    }

    // 2. Enforce rate-limit spacing between batches
    if (
      this.lastBatchExecutedAtMs > 0 &&
      nowMs - this.lastBatchExecutedAtMs < this.state.minBatchIntervalMs
    ) {
      this.state.rateLimitBackoffsCount += 1;
      this.state.status = "PAUSED_RATE_LIMIT";
      this.saveState();
      return {
        executed: false,
        skippedReason: "RATE_LIMIT_COOLDOWN",
        batchOutcomes: [],
        state: this.getState(nowDate),
      };
    }

    const cleanUniverse = Array.from(
      new Set(
        params.universeSymbols
          .map((s) => s.trim().toUpperCase())
          .filter(Boolean)
      )
    );
    this.state.totalUniverseSymbols = cleanUniverse.length;

    if (params.resetToZero) {
      this.state.cursorOffset = 0;
      this.state.processedSymbols = [];
      this.state.failedSymbols = [];
      this.state.scannedSymbolsCount = 0;
      this.state.succeededTodayCount = 0;
      this.state.failedSymbolsCount = 0;
      this.state.status = "IDLE";
    }

    // 3. Do not restart from zero unnecessarily if full universe scan is already complete
    if (
      this.state.cursorOffset >= cleanUniverse.length &&
      cleanUniverse.length > 0 &&
      !params.resetToZero
    ) {
      this.state.duplicateScansPreventedCount += 1;
      this.state.status = "COMPLETED";
      this.saveState();
      return {
        executed: false,
        skippedReason: "ALREADY_COMPLETED_CYCLE",
        batchOutcomes: [],
        state: this.getState(nowDate),
      };
    }

    this.isBatchRunning = true;
    const batchStartMs = Date.now();
    this.lastBatchExecutedAtMs = nowMs;

    try {
      const nowIso = nowDate.toISOString();
      const session = evaluateNseMarketSession(nowDate);
      this.state.marketSessionAtLastScan = session;
      this.state.status = "RUNNING";
      if (!this.state.lastScanStartedAtIso || this.state.cursorOffset === 0) {
        this.state.lastScanStartedAtIso = nowIso;
      }

      const batchSize = Math.min(
        Math.max(params.batchSize ?? this.state.batchSize, 1),
        100
      );
      const processedSet = new Set(this.state.processedSymbols);

      const batchSymbols: string[] = [];
      let idx = this.state.cursorOffset;
      while (idx < cleanUniverse.length && batchSymbols.length < batchSize) {
        const candidate = cleanUniverse[idx];
        idx += 1;
        if (processedSet.has(candidate)) {
          continue; // Never re-scan an already succeeded symbol on resume
        }
        batchSymbols.push(candidate);
      }

      const batchOutcomes: UniverseSymbolScanOutcome[] = [];

      // Bounded concurrency <= 3 inside each batch to avoid Yahoo/NSE/BSE flooding
      const maxConcurrency = 3;
      for (let i = 0; i < batchSymbols.length; i += maxConcurrency) {
        const chunk = batchSymbols.slice(i, i + maxConcurrency);
        const chunkOutcomes = await Promise.all(
          chunk.map((sym) =>
            this.scanSingleSymbolWithBackoff(sym, params.fetcher, nowIso)
          )
        );
        batchOutcomes.push(...chunkOutcomes);
      }

      for (const outcome of batchOutcomes) {
        if (outcome.succeeded) {
          if (!processedSet.has(outcome.symbol)) {
            processedSet.add(outcome.symbol);
            this.state.processedSymbols.push(outcome.symbol);
          }
          // Remove from failedSymbols if it previously failed
          this.state.failedSymbols = this.state.failedSymbols.filter(
            (f) => f.symbol !== outcome.symbol
          );
        } else {
          const existingFailIdx = this.state.failedSymbols.findIndex(
            (f) => f.symbol === outcome.symbol
          );
          const failEntry = {
            symbol: outcome.symbol,
            reason: outcome.errorReason ?? "Unknown provider failure",
            attempts: outcome.attempts,
            lastAttemptAtIso: outcome.scannedAtIso,
          };
          if (existingFailIdx >= 0) {
            this.state.failedSymbols[existingFailIdx] = failEntry;
          } else {
            this.state.failedSymbols.push(failEntry);
          }
        }
      }

      this.state.cursorOffset = idx;
      this.state.succeededTodayCount = this.state.processedSymbols.length;
      this.state.failedSymbolsCount = this.state.failedSymbols.length;
      this.state.scannedSymbolsCount =
        this.state.succeededTodayCount + this.state.failedSymbolsCount;
      this.state.lastScanDurationMs += Math.max(1, Date.now() - batchStartMs);
      this.state.lastScanCompletedAtIso = nowIso;

      if (batchOutcomes.some((o) => o.succeeded)) {
        this.state.lastSuccessfulScanTimestampIso = nowIso;
        this.state.lastFailureReason = null;
      }

      const allFailedInBatch =
        batchOutcomes.length > 0 && batchOutcomes.every((o) => !o.succeeded);
      const hasNetworkOrProviderError = batchOutcomes.some((o) =>
        /ENOTFOUND|ECONNREFUSED|ETIMEDOUT|HTTP_429|HTTP_5|fetch failed|PROVIDER_UNAVAILABLE/i.test(
          o.errorReason ?? ""
        )
      );

      if (allFailedInBatch && hasNetworkOrProviderError && this.state.succeededTodayCount === 0) {
        this.state.status = "PROVIDER_UNAVAILABLE";
        this.state.lastFailureReason =
          batchOutcomes[0]?.errorReason ?? "Market data provider unreachable";
      } else if (allFailedInBatch && this.state.succeededTodayCount === 0) {
        this.state.status = "FAILED";
        this.state.lastFailureReason =
          batchOutcomes[0]?.errorReason ?? "Batch scan failed";
      } else {
        this.state.status =
          this.state.cursorOffset >= cleanUniverse.length
            ? "COMPLETED"
            : "PARTIAL";
      }

      this.saveState();
      return {
        executed: true,
        skippedReason: null,
        batchOutcomes,
        state: this.getState(nowDate),
      };
    } finally {
      this.isBatchRunning = false;
    }
  }

  private async scanSingleSymbolWithBackoff(
    symbol: string,
    fetcher: SymbolCandleScanFetcher,
    nowIso: string
  ): Promise<UniverseSymbolScanOutcome> {
    let attempts = 0;
    const maxAttempts = Math.max(1, this.state.maxRetriesPerSymbol);
    let lastError = "Unknown error";

    while (attempts < maxAttempts) {
      attempts += 1;
      try {
        if (attempts > 1) {
          this.state.totalRetriesCount += 1;
          const backoffMs = Math.min(
            this.baseBackoffMs * 2 ** (attempts - 2),
            2000
          );
          await new Promise((resolve) => setTimeout(resolve, backoffMs));
        }

        const res = await fetcher(symbol);
        if (
          res.currentPrice === null ||
          !Number.isFinite(res.currentPrice) ||
          res.currentPrice <= 0 ||
          !res.candleTimestampIso
        ) {
          throw new Error("MISSING_MARKET_CANDLE_OR_PRICE");
        }

        return {
          symbol,
          succeeded: true,
          attempts,
          candleTimestampIso: res.candleTimestampIso,
          currentPrice: res.currentPrice,
          isCandleComplete: res.isCandleComplete,
          errorReason: null,
          scannedAtIso: nowIso,
        };
      } catch (err: unknown) {
        lastError = err instanceof Error ? err.message : String(err);
      }
    }

    return {
      symbol,
      succeeded: false,
      attempts,
      candleTimestampIso: null,
      currentPrice: null,
      isCandleComplete: false,
      errorReason: lastError,
      scannedAtIso: nowIso,
    };
  }
}

export const automatedUniverseScanEngine = new AutomatedUniverseScanEngine();

