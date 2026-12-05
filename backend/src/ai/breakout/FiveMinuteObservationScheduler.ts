/**
 * Phase 26.2.3 — 5-Minute Observation-Only Breakout Scheduler
 * -----------------------------------------------------------
 * Runs on completed NSE 5-minute candle boundaries (+15s buffer) during market hours.
 * STRICT OBSERVATION-ONLY MODE:
 * - Fetches 5m candles for up to 40 eligible fresh symbols (max 3 concurrent, 10s timeout, max 1 retry).
 * - Evaluates 5m strong breakout conditions via `evaluateFiveMinuteStrongBreakout`.
 * - NEVER creates paper trades, NEVER calls paper execution methods, NEVER modifies positions or settings.
 */

import {
  evaluateFiveMinuteStrongBreakout,
  type FiveMinuteBreakoutMonitoringStatus,
} from "./FiveMinuteBreakoutConfirmation";
import { fetchYahoo5mCandlesForSymbol } from "./AIUniverseProductionService";
import { evaluateNseMarketSession } from "./AIUniverseScannerEngine";
import { aiStockPatternAndPaperTradeEngine } from "./AIStockPatternAndPaperTradeEngine";

export const FIVE_MIN_SCHEDULER_MAX_SYMBOLS = 40 as const;
export const FIVE_MIN_SCHEDULER_MAX_CONCURRENCY = 3 as const;
export const FIVE_MIN_SCHEDULER_REQUEST_TIMEOUT_MS = 10_000 as const;
export const FIVE_MIN_SCHEDULER_MAX_RETRIES = 1 as const; // 1 retry = 2 total attempts
export const FIVE_MIN_SCHEDULER_BOUNDARY_BUFFER_MS = 15_000 as const;

export interface FiveMinuteObservationRecord {
  symbol: string;
  breakoutLevel: number;
  confirmationStatus: FiveMinuteBreakoutMonitoringStatus;
  monitoringStatus: FiveMinuteBreakoutMonitoringStatus;
  signalId: string | null;
  timestampIso: string | null;
  volumeRatio: number | null;
  rejectionReason: string | null;
}

export interface FiveMinuteObservationSchedulerStatus {
  observationOnly: true;
  paperTradeExecutionDisabled: true;
  schedulerExecutionEnabled: boolean;
  schedulerRunning: boolean;
  isCycleRunning: boolean;
  lastExecutionAtIso: string | null;
  nextScheduledAtIso: string | null;
  eligibleSymbolCount: number;
  evaluatedSuccessCount: number;
  freshCount: number;
  staleCount: number;
  confirmed5mCount: number;
  weakOrLowVolumeCount: number;
  providerFailureCount: number;
  duplicateSignalCount: number;
  lastCycleDurationMs: number | null;
  lastMarketSessionStatus: string | null;
  recentObservations: FiveMinuteObservationRecord[];
}

export interface EligibleSymbolTarget {
  symbol: string;
  breakoutLevel: number;
}

export function computeNextNse5mBoundaryMs(
  nowMs: number = Date.now(),
  bufferMs: number = FIVE_MIN_SCHEDULER_BOUNDARY_BUFFER_MS
): number {
  const fiveMinMs = 5 * 60_000;
  // NSE 5m candles align on exact 5-minute UTC/IST boundaries (:00, :05, :10, :15, ...)
  const currentBucketFloor = Math.floor(nowMs / fiveMinMs) * fiveMinMs;
  const candidate = currentBucketFloor + fiveMinMs + bufferMs;
  return candidate > nowMs ? candidate : candidate + fiveMinMs;
}

export class FiveMinuteObservationScheduler {
  private timer: NodeJS.Timeout | null = null;
  private schedulerRunning = false;
  private isCycleRunning = false;
  private lastExecutionAtIso: string | null = null;
  private nextScheduledAtIso: string | null = null;
  private eligibleSymbolCount = 0;
  private evaluatedSuccessCount = 0;
  private freshCount = 0;
  private staleCount = 0;
  private confirmed5mCount = 0;
  private weakOrLowVolumeCount = 0;
  private providerFailureCount = 0;
  private duplicateSignalCount = 0;
  private lastCycleDurationMs: number | null = null;
  private lastMarketSessionStatus: string | null = null;
  private recentObservations: FiveMinuteObservationRecord[] = [];
  private readonly observedSignalIds = new Set<string>();

  private readonly schedulerExecutionEnabled: boolean;
  private readonly getEligibleSymbolsImpl: () => EligibleSymbolTarget[];
  private readonly fetch5mCandlesImpl: typeof fetchYahoo5mCandlesForSymbol;
  private readonly evaluateMarketSessionImpl: typeof evaluateNseMarketSession;

  constructor(deps?: {
    schedulerExecutionEnabled?: unknown;
    getEligibleSymbolsImpl?: () => EligibleSymbolTarget[];
    fetch5mCandlesImpl?: typeof fetchYahoo5mCandlesForSymbol;
    evaluateMarketSessionImpl?: typeof evaluateNseMarketSession;
  }) {
    // Fail-closed: only strictly boolean `true` enables permission; default is false.
    this.schedulerExecutionEnabled = deps?.schedulerExecutionEnabled === true;
    this.getEligibleSymbolsImpl =
      deps?.getEligibleSymbolsImpl ??
      (() => {
        const snap = aiStockPatternAndPaperTradeEngine.getSnapshot(
          new Date().toISOString(),
          { includeAllUniverseStocks: true }
        );
        const targets: EligibleSymbolTarget[] = [];
        for (const stock of snap.evaluatedStocks) {
          if (stock.dataFreshness !== "FRESH") continue;
          if (stock.activePaperTradeId) continue;
          if (
            stock.consolidationLifecycleState !== "BREAKOUT_READY" &&
            stock.consolidationLifecycleState !== "CONSOLIDATION_VALID"
          ) {
            continue;
          }
          const level =
            stock.breakoutConfirmation.breakoutTriggerPrice ??
            stock.consolidation.consolidationHigh;
          if (typeof level === "number" && Number.isFinite(level) && level > 0) {
            targets.push({ symbol: stock.symbol, breakoutLevel: level });
          }
          if (targets.length >= FIVE_MIN_SCHEDULER_MAX_SYMBOLS) break;
        }
        return targets;
      });
    this.fetch5mCandlesImpl =
      deps?.fetch5mCandlesImpl ?? fetchYahoo5mCandlesForSymbol;
    this.evaluateMarketSessionImpl =
      deps?.evaluateMarketSessionImpl ?? evaluateNseMarketSession;
  }

  public evaluateExecutionPermission(globalAutoPaperEnabled: unknown): {
    allowed: boolean;
    reason: string | null;
  } {
    if (this.schedulerExecutionEnabled !== true) {
      return {
        allowed: false,
        reason:
          "SCHEDULER_EXECUTION_DISABLED: Independent backend schedulerExecutionEnabled permission is false.",
      };
    }
    if (globalAutoPaperEnabled !== true) {
      return {
        allowed: false,
        reason:
          "AUTO_PAPER_TRADE_OFF: Global autoPaperTradingEnabled is false.",
      };
    }
    // Phase 26.2.10 strict safety: observationOnly remains enforced in backend.
    return {
      allowed: false,
      reason:
        "OBSERVATION_ONLY_ENFORCED: Phase 26.2.10 keeps paperTradeExecutionDisabled = true.",
    };
  }

  public start(nowMs: number = Date.now()): boolean {
    if (this.schedulerRunning) {
      return false;
    }
    this.schedulerRunning = true;
    this.scheduleNextTick(nowMs);
    return true;
  }

  public stop(): void {
    this.schedulerRunning = false;
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.nextScheduledAtIso = null;
  }

  private scheduleNextTick(nowMs: number = Date.now()): void {
    if (!this.schedulerRunning) return;
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    const nextMs = computeNextNse5mBoundaryMs(nowMs);
    this.nextScheduledAtIso = new Date(nextMs).toISOString();
    const delayMs = Math.max(250, nextMs - nowMs);
    this.timer = setTimeout(() => {
      void this.runCycle().finally(() => {
        if (this.schedulerRunning) {
          this.scheduleNextTick(Date.now());
        }
      });
    }, delayMs);
    this.timer.unref?.();
  }

  public async runCycle(options?: {
    nowMs?: number;
    bypassMarketHoursForTest?: boolean;
  }): Promise<{
    executed: boolean;
    skippedReason?: "CYCLE_IN_PROGRESS" | "MARKET_CLOSED";
    status: FiveMinuteObservationSchedulerStatus;
  }> {
    if (this.isCycleRunning) {
      return {
        executed: false,
        skippedReason: "CYCLE_IN_PROGRESS",
        status: this.getStatus(),
      };
    }

    const nowMs = options?.nowMs ?? Date.now();
    const session = this.evaluateMarketSessionImpl(new Date(nowMs));
    this.lastMarketSessionStatus = session.status;

    if (!session.isMarketOpen && !options?.bypassMarketHoursForTest) {
      this.lastExecutionAtIso = new Date(nowMs).toISOString();
      return {
        executed: false,
        skippedReason: "MARKET_CLOSED",
        status: this.getStatus(),
      };
    }

    this.isCycleRunning = true;
    const startMs = Date.now();
    const cycleObservations: FiveMinuteObservationRecord[] = [];
    let evalSuccess = 0;
    let fresh = 0;
    let stale = 0;
    let confirmed = 0;
    let weakOrLowVol = 0;
    let failures = 0;
    let duplicates = 0;

    try {
      const targets = this.getEligibleSymbolsImpl().slice(
        0,
        FIVE_MIN_SCHEDULER_MAX_SYMBOLS
      );
      this.eligibleSymbolCount = targets.length;

      let cursor = 0;
      const workerCount = Math.min(
        FIVE_MIN_SCHEDULER_MAX_CONCURRENCY,
        Math.max(1, targets.length)
      );

      const processTarget = async (target: EligibleSymbolTarget) => {
        let live5m: Awaited<ReturnType<typeof fetchYahoo5mCandlesForSymbol>> | null =
          null;
        let lastErr: string | null = null;

        for (
          let attempt = 0;
          attempt <= FIVE_MIN_SCHEDULER_MAX_RETRIES;
          attempt++
        ) {
          try {
            live5m = await this.fetch5mCandlesImpl(
              target.symbol,
              fetch,
              FIVE_MIN_SCHEDULER_REQUEST_TIMEOUT_MS,
              nowMs
            );
            break;
          } catch (err: unknown) {
            lastErr =
              err instanceof Error
                ? err.message
                : `5m provider error for ${target.symbol}`;
          }
        }

        if (!live5m) {
          failures += 1;
          cycleObservations.push({
            symbol: target.symbol,
            breakoutLevel: target.breakoutLevel,
            confirmationStatus: "DATA_STALE",
            monitoringStatus: "DATA_STALE",
            signalId: null,
            timestampIso: null,
            volumeRatio: null,
            rejectionReason: lastErr ?? "Provider fetch failed",
          });
          return;
        }

        evalSuccess += 1;
        if (live5m.dataFreshness === "FRESH") {
          fresh += 1;
        } else {
          stale += 1;
        }

        // STRICT OBSERVATION-ONLY: Only evaluate 5m breakout conditions; NEVER execute paper trades.
        const evalRes = evaluateFiveMinuteStrongBreakout({
          symbol: target.symbol,
          breakoutLevel: target.breakoutLevel,
          candles5m: live5m.candles5m,
          dataFreshness: live5m.dataFreshness,
          executionPrice: live5m.currentPrice,
          autoPaperTradeEnabled: false,
        });

        let signalId: string | null = null;
        if (evalRes.confirmed5m && evalRes.confirmationTimestampIso) {
          signalId = `SIG-5M-${target.symbol}-${evalRes.confirmationTimestampIso
            .replace(/[^0-9A-Za-z]/g, "")
            .slice(0, 14)}`;
          if (this.observedSignalIds.has(signalId)) {
            duplicates += 1;
          } else {
            this.observedSignalIds.add(signalId);
            confirmed += 1;
          }
        } else if (
          evalRes.monitoringStatus === "WEAK_BREAKOUT" ||
          evalRes.monitoringStatus === "LOW_VOLUME_BREAKOUT"
        ) {
          weakOrLowVol += 1;
        }

        cycleObservations.push({
          symbol: target.symbol,
          breakoutLevel: target.breakoutLevel,
          confirmationStatus: evalRes.confirmationStatus,
          monitoringStatus: evalRes.monitoringStatus,
          signalId,
          timestampIso: evalRes.confirmationTimestampIso,
          volumeRatio: evalRes.volumeRatio,
          rejectionReason: evalRes.rejectionReason,
        });
      };

      const workers = Array.from({ length: workerCount }, async () => {
        while (cursor < targets.length) {
          const idx = cursor++;
          const target = targets[idx];
          if (target) {
            await processTarget(target);
          }
        }
      });

      await Promise.all(workers);

      this.lastExecutionAtIso = new Date(nowMs).toISOString();
      this.evaluatedSuccessCount = evalSuccess;
      this.freshCount = fresh;
      this.staleCount = stale;
      this.confirmed5mCount += confirmed;
      this.weakOrLowVolumeCount = weakOrLowVol;
      this.providerFailureCount = failures;
      this.duplicateSignalCount += duplicates;
      this.lastCycleDurationMs = Math.max(0, Date.now() - startMs);
      this.recentObservations = [
        ...cycleObservations,
        ...this.recentObservations,
      ].slice(0, 50);

      return {
        executed: true,
        status: this.getStatus(),
      };
    } finally {
      this.isCycleRunning = false;
    }
  }

  public getStatus(): FiveMinuteObservationSchedulerStatus {
    return {
      observationOnly: true,
      paperTradeExecutionDisabled: true,
      schedulerExecutionEnabled: this.schedulerExecutionEnabled,
      schedulerRunning: this.schedulerRunning,
      isCycleRunning: this.isCycleRunning,
      lastExecutionAtIso: this.lastExecutionAtIso,
      nextScheduledAtIso: this.nextScheduledAtIso,
      eligibleSymbolCount: this.eligibleSymbolCount,
      evaluatedSuccessCount: this.evaluatedSuccessCount,
      freshCount: this.freshCount,
      staleCount: this.staleCount,
      confirmed5mCount: this.confirmed5mCount,
      weakOrLowVolumeCount: this.weakOrLowVolumeCount,
      providerFailureCount: this.providerFailureCount,
      duplicateSignalCount: this.duplicateSignalCount,
      lastCycleDurationMs: this.lastCycleDurationMs,
      lastMarketSessionStatus: this.lastMarketSessionStatus,
      recentObservations: [...this.recentObservations],
    };
  }
}

export const fiveMinuteObservationScheduler =
  new FiveMinuteObservationScheduler();
