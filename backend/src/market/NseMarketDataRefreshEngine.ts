import crypto from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  getAdminSupabaseClient,
  isSupabaseConfigured,
} from "../db/supabaseClient";
import {
  aiUniverseProductionService,
  fetchYahoo4hCandlesForSymbol,
  type PersistedUniverseStockRow,
} from "../ai/breakout/AIUniverseProductionService";
import {
  normalizeNseSymbol,
  type CanonicalNsePriceQuote,
  type CanonicalPriceStatus,
  type MarketDataRefreshSchedulerTelemetry,
  type MarketDataSymbolRefreshMeta,
} from "../../../lib/market/canonicalPriceTypes";
import type { Phase20OhlcvCandle } from "../../../lib/ai/aiStockPatternPhase20Types";

export interface MarketDataRefreshConfig {
  batchSize: number;
  concurrency: number;
  minRequestSpacingMs: number;
  maxRetries: number;
  baseBackoffMs: number;
  maxBackoffMs: number;
  staleThresholdMs: number;
}

export const DEFAULT_MARKET_DATA_REFRESH_CONFIG: MarketDataRefreshConfig = {
  batchSize: 25,
  concurrency: 3,
  minRequestSpacingMs: 250, // ~4 req/s => ~10-15m continuous, longer with inter-batch intervals
  maxRetries: 2,
  baseBackoffMs: 400,
  maxBackoffMs: 300_000, // 5 min cap to prevent failed-symbol starvation
  staleThresholdMs: 30 * 60_000,
};

export interface SymbolMarketDataFetchOutput {
  candles: Phase20OhlcvCandle[];
  currentPrice: number | null;
  lastTimestampIso: string | null;
  canonicalQuote?: CanonicalNsePriceQuote;
}

export type SymbolMarketDataFetcher = (
  symbol: string
) => Promise<SymbolMarketDataFetchOutput>;

export interface MarketDataRefreshSnapshotStore {
  getExistingRow: (symbol: string) => PersistedUniverseStockRow | null;
  upsertRow: (row: PersistedUniverseStockRow) => void;
  persistRowsToDb?: (rows: PersistedUniverseStockRow[]) => Promise<{
    persisted: boolean;
    error: string | null;
  }>;
}

export interface RefreshSingleSymbolResult {
  symbol: string;
  updated: boolean;
  preservedPreviousOnError: boolean;
  retrievedAtIso: string;
  quote: CanonicalNsePriceQuote | null;
  latestCompleted4hCandle: Phase20OhlcvCandle | null;
  inProgress4hCandle: Phase20OhlcvCandle | null;
  snapshot: PersistedUniverseStockRow | null;
  meta: MarketDataSymbolRefreshMeta;
  persistedToDb: boolean;
  persistenceError: string | null;
}

/**
 * Phase 26.2.58 — Permanent NSE Market Data Freshness Engine
 * -----------------------------------------------------------
 * Strictly market-data ingestion ONLY:
 * - Completely isolated from pattern confirmation, breakout signals,
 *   paper trade creation, Auto Paper Trading, and position mutations.
 * - Maintains persistent rotating batch cursor across all ~2,403 NSE symbols.
 * - Enforces rate limiting, bounded concurrency, exponential backoff retries,
 *   overlapping-run prevention, and concurrent-symbol deduplication.
 * - Never overwrites a valid snapshot with null/invalid/stale responses.
 */
export class NseMarketDataRefreshEngine {
  private readonly config: MarketDataRefreshConfig;
  private readonly getSupabaseClient: () => SupabaseClient | null;
  private readonly fetcher: SymbolMarketDataFetcher;
  private readonly getUniverseSymbols: () => string[];
  private readonly getOpenPositionSymbols: () => string[];
  private readonly sleepFn: (ms: number) => Promise<void>;
  private readonly snapshotStore: MarketDataRefreshSnapshotStore;

  private readonly metaBySymbol = new Map<string, MarketDataSymbolRefreshMeta>();
  private readonly snapshotsBySymbol = new Map<string, PersistedUniverseStockRow>();
  private readonly inFlightSymbols = new Set<string>();

  private refreshCursor = 0;
  private staleCursor = 0;
  private cyclesCompleted = 0;
  private lastBatchStartedAtIso: string | null = null;
  private lastBatchCompletedAtIso: string | null = null;
  private lastBatchUpdatedCount = 0;
  private lastBatchFailedCount = 0;
  private isRunning = false;
  private isShuttingDown = false;
  private lastRequestAtMs = 0;
  private schedulerTimer: ReturnType<typeof setInterval> | null = null;
  private leaseRenewalTimer: ReturnType<typeof setInterval> | null = null;
  private inFlightBatchPromise: Promise<unknown> | null = null;
  private readonly instanceId: string;
  private readonly leaseSeconds: number;
  private readonly leaseRenewalIntervalMs: number;
  private readonly acquireLeaseOverride?: (
    ownerId: string,
    leaseSeconds: number
  ) => Promise<{ acquired: boolean; lockedBy?: string | null; error?: string | null }>;
  private readonly releaseLeaseOverride?: (ownerId: string) => Promise<boolean>;
  private readonly commitBatchAtomicOverride?: (params: {
    ownerId: string;
    refreshCursor: number;
    staleCursor: number;
    cyclesCompleted: number;
    batchStartedAtIso: string;
    batchCompletedAtIso: string;
    updatedCount: number;
    failedCount: number;
    snapshots: PersistedUniverseStockRow[];
    symbolMetas: MarketDataSymbolRefreshMeta[];
  }) => Promise<{ ok: boolean; error: string | null }>;

  constructor(options?: {
    config?: Partial<MarketDataRefreshConfig>;
    instanceId?: string;
    leaseSeconds?: number;
    leaseRenewalIntervalMs?: number;
    getSupabaseClient?: () => SupabaseClient | null;
    fetcher?: SymbolMarketDataFetcher;
    getUniverseSymbols?: () => string[];
    getOpenPositionSymbols?: () => string[];
    sleepFn?: (ms: number) => Promise<void>;
    snapshotStore?: MarketDataRefreshSnapshotStore;
    acquireLease?: (
      ownerId: string,
      leaseSeconds: number
    ) => Promise<{ acquired: boolean; lockedBy?: string | null; error?: string | null }>;
    releaseLease?: (ownerId: string) => Promise<boolean>;
    commitBatchAtomic?: (params: {
      ownerId: string;
      refreshCursor: number;
      staleCursor: number;
      cyclesCompleted: number;
      batchStartedAtIso: string;
      batchCompletedAtIso: string;
      updatedCount: number;
      failedCount: number;
      snapshots: PersistedUniverseStockRow[];
      symbolMetas: MarketDataSymbolRefreshMeta[];
    }) => Promise<{ ok: boolean; error: string | null }>;
  }) {
    this.instanceId = options?.instanceId ?? `md-worker-${crypto.randomUUID()}`;
    this.leaseSeconds = Math.max(10, Math.min(3600, options?.leaseSeconds ?? 120));
    this.leaseRenewalIntervalMs = Math.max(
      20,
      options?.leaseRenewalIntervalMs ?? Math.floor((this.leaseSeconds * 1000) / 3)
    );
    this.acquireLeaseOverride = options?.acquireLease;
    this.releaseLeaseOverride = options?.releaseLease;
    this.commitBatchAtomicOverride = options?.commitBatchAtomic;
    this.config = {
      ...DEFAULT_MARKET_DATA_REFRESH_CONFIG,
      ...(options?.config ?? {}),
    };
    this.getSupabaseClient =
      options?.getSupabaseClient ??
      (() => (isSupabaseConfigured() ? getAdminSupabaseClient() : null));
    this.fetcher = options?.fetcher ?? fetchYahoo4hCandlesForSymbol;
    this.getUniverseSymbols = options?.getUniverseSymbols ?? (() => []);
    this.getOpenPositionSymbols = options?.getOpenPositionSymbols ?? (() => []);
    this.sleepFn =
      options?.sleepFn ??
      ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.snapshotStore = options?.snapshotStore ?? {
      getExistingRow: (sym) => this.snapshotsBySymbol.get(sym) ?? null,
      upsertRow: (row) => {
        this.snapshotsBySymbol.set(row.symbol, row);
      },
    };
  }

  public clearForTests(): void {
    this.stopScheduler();
    this.metaBySymbol.clear();
    this.snapshotsBySymbol.clear();
    this.inFlightSymbols.clear();
    this.refreshCursor = 0;
    this.staleCursor = 0;
    this.cyclesCompleted = 0;
    this.lastBatchStartedAtIso = null;
    this.lastBatchCompletedAtIso = null;
    this.lastBatchUpdatedCount = 0;
    this.lastBatchFailedCount = 0;
    this.isRunning = false;
    this.isShuttingDown = false;
    this.inFlightBatchPromise = null;
    this.lastRequestAtMs = 0;
  }

  public getInstanceId(): string {
    return this.instanceId;
  }

  public isSchedulerActive(): boolean {
    return this.schedulerTimer !== null;
  }

  /**
   * Starts the background market-data-only batch scheduler when `enabled` is true.
   * Prevents duplicate timers if called multiple times.
   */
  public startScheduler(options?: {
    intervalMs?: number;
    enabled?: boolean;
  }): { started: boolean; reason: string } {
    if (options?.enabled !== true) {
      return {
        started: false,
        reason: "DISABLED_BY_DEFAULT (ENABLE_NSE_MARKET_DATA_SCHEDULER !== 'true')",
      };
    }
    if (this.isShuttingDown) {
      return { started: false, reason: "SHUTTING_DOWN" };
    }
    if (this.schedulerTimer !== null) {
      return { started: false, reason: "ALREADY_STARTED" };
    }
    const intervalMs = Math.max(5_000, options?.intervalMs ?? 30_000);
    this.schedulerTimer = setInterval(() => {
      void this.runBatchAsync().catch(() => undefined);
    }, intervalMs);
    if (typeof this.schedulerTimer.unref === "function") {
      this.schedulerTimer.unref();
    }
    return { started: true, reason: "STARTED" };
  }

  public stopScheduler(): void {
    this.isShuttingDown = true;
    if (this.schedulerTimer !== null) {
      clearInterval(this.schedulerTimer);
      this.schedulerTimer = null;
    }
    if (this.leaseRenewalTimer !== null) {
      clearInterval(this.leaseRenewalTimer);
      this.leaseRenewalTimer = null;
    }
  }

  /**
   * Graceful shutdown: stops scheduling new batches and waits for any in-flight
   * batch up to `timeoutMs`. If timeout is reached, uncommitted cursors remain
   * safely at their pre-batch persisted values for restart recovery.
   */
  public async stopSchedulerAsync(timeoutMs = 10_000): Promise<{
    stopped: boolean;
    clean: boolean;
    timedOut: boolean;
  }> {
    this.stopScheduler();
    const pending = this.inFlightBatchPromise;
    if (!pending) {
      return { stopped: true, clean: true, timedOut: false };
    }
    let timerId: ReturnType<typeof setTimeout> | null = null;
    const timeoutPromise = new Promise<"TIMEOUT">((resolve) => {
      timerId = setTimeout(() => resolve("TIMEOUT"), Math.max(10, timeoutMs));
    });
    const outcome = await Promise.race([
      pending.then(() => "DONE" as const).catch(() => "DONE" as const),
      timeoutPromise,
    ]);
    if (timerId !== null) {
      clearTimeout(timerId);
    }
    return {
      stopped: true,
      clean: outcome === "DONE",
      timedOut: outcome === "TIMEOUT",
    };
  }

  public seedExistingSnapshotForTests(row: PersistedUniverseStockRow): void {
    const clean = normalizeNseSymbol(row.symbol);
    this.snapshotsBySymbol.set(clean, { ...row, symbol: clean });
  }

  public getSnapshot(symbol: string): PersistedUniverseStockRow | null {
    return this.snapshotStore.getExistingRow(normalizeNseSymbol(symbol));
  }

  public getSymbolMeta(symbol: string): MarketDataSymbolRefreshMeta | null {
    return this.metaBySymbol.get(normalizeNseSymbol(symbol)) ?? null;
  }

  public getTelemetry(): MarketDataRefreshSchedulerTelemetry {
    const total = this.getUniverseSymbols().length;
    const reqsPerMin =
      this.config.minRequestSpacingMs > 0
        ? (60_000 / this.config.minRequestSpacingMs) *
          Math.max(1, this.config.concurrency)
        : 240;
    const estMins =
      total > 0 ? Math.round((total / Math.max(1, reqsPerMin)) * 10) / 10 : 0;

    return {
      totalUniverseSymbols: total,
      refreshCursor: this.refreshCursor,
      staleCursor: this.staleCursor,
      cyclesCompleted: this.cyclesCompleted,
      lastBatchStartedAtIso: this.lastBatchStartedAtIso,
      lastBatchCompletedAtIso: this.lastBatchCompletedAtIso,
      lastBatchUpdatedCount: this.lastBatchUpdatedCount,
      lastBatchFailedCount: this.lastBatchFailedCount,
      isRunning: this.isRunning,
      schedulerActive: this.schedulerTimer !== null,
      estimatedFullCycleMinutes: estMins,
    };
  }

  /**
   * Restores refresh cursor and per-symbol metadata from Supabase after restart.
   */
  public async hydrateStateAsync(): Promise<{
    hydrated: boolean;
    restoredMetaCount: number;
    error: string | null;
  }> {
    const sb = this.getSupabaseClient();
    if (!sb) {
      return { hydrated: false, restoredMetaCount: 0, error: "Supabase unavailable" };
    }
    try {
      const { data: stateRow, error: stateErr } = await sb
        .from("ai_market_data_refresh_state")
        .select("*")
        .eq("id", "GLOBAL_NSE")
        .maybeSingle();
      if (stateErr) {
        return { hydrated: false, restoredMetaCount: 0, error: stateErr.message };
      }
      if (stateRow && typeof stateRow === "object") {
        const sr = stateRow as Record<string, unknown>;
        this.refreshCursor = Number(sr.refresh_cursor ?? 0);
        this.staleCursor = Number(sr.stale_cursor ?? 0);
        this.cyclesCompleted = Number(sr.cycles_completed ?? 0);
        this.lastBatchStartedAtIso = sr.last_batch_started_at
          ? String(sr.last_batch_started_at)
          : null;
        this.lastBatchCompletedAtIso = sr.last_batch_completed_at
          ? String(sr.last_batch_completed_at)
          : null;
      }

      const { data: metaRows, error: metaErr } = await sb
        .from("ai_market_data_symbol_meta")
        .select("*");
      if (metaErr) {
        return { hydrated: false, restoredMetaCount: 0, error: metaErr.message };
      }
      let restored = 0;
      for (const r of (metaRows ?? []) as Array<Record<string, unknown>>) {
        const sym = normalizeNseSymbol(String(r.symbol ?? ""));
        if (!sym) continue;
        this.metaBySymbol.set(sym, {
          symbol: sym,
          lastAttemptAtIso: r.last_attempt_at ? String(r.last_attempt_at) : null,
          lastSuccessfulFetchAtIso: r.last_successful_fetch_at
            ? String(r.last_successful_fetch_at)
            : null,
          lastQuoteTimestampIso: r.last_quote_timestamp
            ? String(r.last_quote_timestamp)
            : null,
          lastCandleTimestampIso: r.last_candle_timestamp
            ? String(r.last_candle_timestamp)
            : null,
          lastError: r.last_error ? String(r.last_error) : null,
          consecutiveFailures: Number(r.consecutive_failures ?? 0),
          nextRetryAtIso: r.next_retry_at ? String(r.next_retry_at) : null,
          priceStatus: (String(r.price_status ?? "UNAVAILABLE") as CanonicalPriceStatus),
          dataFreshness: (String(r.data_freshness ?? "STALE") as "FRESH" | "STALE" | "DATA_INVALID"),
        });
        restored += 1;
      }

      return { hydrated: true, restoredMetaCount: restored, error: null };
    } catch (err: unknown) {
      return {
        hydrated: false,
        restoredMetaCount: 0,
        error: err instanceof Error ? err.message : "Hydration error",
      };
    }
  }

  private async persistSchedulerAndMetaAsync(
    updatedMetas: MarketDataSymbolRefreshMeta[]
  ): Promise<{ persisted: boolean; error: string | null }> {
    const sb = this.getSupabaseClient();
    if (!sb) {
      return { persisted: false, error: null };
    }
    try {
      const { error: stateErr } = await sb
        .from("ai_market_data_refresh_state")
        .upsert(
          {
            id: "GLOBAL_NSE",
            refresh_cursor: this.refreshCursor,
            stale_cursor: this.staleCursor,
            cycles_completed: this.cyclesCompleted,
            last_batch_started_at: this.lastBatchStartedAtIso,
            last_batch_completed_at: this.lastBatchCompletedAtIso,
            last_batch_updated_count: this.lastBatchUpdatedCount,
            last_batch_failed_count: this.lastBatchFailedCount,
            updated_at: new Date().toISOString(),
          },
          { onConflict: "id" }
        );
      if (stateErr) {
        return { persisted: false, error: stateErr.message };
      }

      if (updatedMetas.length > 0) {
        const payload = updatedMetas.map((m) => ({
          symbol: m.symbol,
          last_attempt_at: m.lastAttemptAtIso,
          last_successful_fetch_at: m.lastSuccessfulFetchAtIso,
          last_quote_timestamp: m.lastQuoteTimestampIso,
          last_candle_timestamp: m.lastCandleTimestampIso,
          last_error: m.lastError,
          consecutive_failures: m.consecutiveFailures,
          next_retry_at: m.nextRetryAtIso,
          price_status: m.priceStatus,
          data_freshness: m.dataFreshness,
          updated_at: new Date().toISOString(),
        }));
        const { error: metaErr } = await sb
          .from("ai_market_data_symbol_meta")
          .upsert(payload, { onConflict: "symbol" });
        if (metaErr) {
          return { persisted: false, error: metaErr.message };
        }
      }

      return { persisted: true, error: null };
    } catch (err: unknown) {
      return {
        persisted: false,
        error: err instanceof Error ? err.message : "State persistence failed",
      };
    }
  }

  private async applyRateLimitAsync(): Promise<void> {
    if (this.config.minRequestSpacingMs <= 0) return;
    const now = Date.now();
    const elapsed = now - this.lastRequestAtMs;
    if (elapsed < this.config.minRequestSpacingMs) {
      await this.sleepFn(this.config.minRequestSpacingMs - elapsed);
    }
    this.lastRequestAtMs = Date.now();
  }

  private async fetchWithBackoffAsync(
    symbol: string
  ): Promise<{ output: SymbolMarketDataFetchOutput | null; error: string | null }> {
    let lastErr: string | null = null;
    for (let attempt = 0; attempt <= this.config.maxRetries; attempt++) {
      try {
        await this.applyRateLimitAsync();
        const out = await this.fetcher(symbol);
        return { output: out, error: null };
      } catch (err: unknown) {
        lastErr = err instanceof Error ? err.message : String(err);
        if (attempt < this.config.maxRetries) {
          const backoff = this.config.baseBackoffMs * Math.pow(2, attempt);
          await this.sleepFn(backoff);
        }
      }
    }
    return { output: null, error: lastErr ?? "Fetch failed" };
  }

  /**
   * Dedicated symbol-only refresh (e.g., JAYAGROGN.NS).
   * Preserves valid existing snapshot if provider returns invalid/stale/unavailable quote.
   */
  public async refreshSingleSymbolAsync(
    rawSymbol: string,
    nowMs = Date.now(),
    options?: { deferBatchPersist?: boolean }
  ): Promise<RefreshSingleSymbolResult> {
    const symbol = normalizeNseSymbol(rawSymbol);
    const retrievedAtIso = new Date(nowMs).toISOString();
    const existingRow = this.snapshotStore.getExistingRow(symbol);
    const prevMeta = this.metaBySymbol.get(symbol);

    if (this.inFlightSymbols.has(symbol)) {
      const meta: MarketDataSymbolRefreshMeta = prevMeta ?? {
        symbol,
        lastAttemptAtIso: retrievedAtIso,
        lastSuccessfulFetchAtIso: null,
        lastQuoteTimestampIso: existingRow?.dataTimestampIso ?? null,
        lastCandleTimestampIso: null,
        lastError: "REFRESH_IN_PROGRESS",
        consecutiveFailures: 0,
        nextRetryAtIso: null,
        priceStatus: "UNAVAILABLE",
        dataFreshness: existingRow?.dataFreshness ?? "STALE",
      };
      return {
        symbol,
        updated: false,
        preservedPreviousOnError: true,
        retrievedAtIso,
        quote: null,
        latestCompleted4hCandle: null,
        inProgress4hCandle: null,
        snapshot: existingRow,
        meta,
        persistedToDb: false,
        persistenceError: null,
      };
    }

    this.inFlightSymbols.add(symbol);
    try {
      const { output, error } = await this.fetchWithBackoffAsync(symbol);
      const quote = output?.canonicalQuote ?? null;
      const validLtp =
        quote &&
        quote.ltp !== null &&
        Number.isFinite(quote.ltp) &&
        quote.ltp > 0 &&
        quote.status !== "UNAVAILABLE"
          ? quote.ltp
          : null;

      const completed4h = (output?.candles ?? []).filter(
        (c) => c.isComplete !== false
      );
      const inProgress4h = (output?.candles ?? []).filter(
        (c) => c.isComplete === false
      );
      const latestCompleted4hCandle =
        completed4h.length > 0 ? completed4h[completed4h.length - 1] : null;
      const inProgress4hCandle =
        inProgress4h.length > 0 ? inProgress4h[inProgress4h.length - 1] : null;

      const isFreshQuote =
        quote !== null &&
        validLtp !== null &&
        (quote.status === "LIVE" || quote.status === "DELAYED");

      if (!output || error || !quote || validLtp === null || quote.status === "STALE" || quote.status === "UNAVAILABLE") {
        const failures = (prevMeta?.consecutiveFailures ?? 0) + 1;
        const rawCooldownMs =
          this.config.baseBackoffMs * Math.pow(2, Math.min(failures, 10));
        const cooldownMs = Math.min(this.config.maxBackoffMs, rawCooldownMs);
        const nextStatus: CanonicalPriceStatus =
          quote?.status ?? "UNAVAILABLE";
        const nextFreshness: "FRESH" | "STALE" | "DATA_INVALID" =
          existingRow ? "STALE" : "DATA_INVALID";

        // Preserve previous valid snapshot; only downgrade freshness, never overwrite price with null/bad data
        const preservedRow: PersistedUniverseStockRow | null = existingRow
          ? {
              ...existingRow,
              dataFreshness: nextFreshness,
              lastScannedAtIso: retrievedAtIso,
            }
          : null;
        if (preservedRow && !options?.deferBatchPersist) {
          this.snapshotStore.upsertRow(preservedRow);
        }

        const failMeta: MarketDataSymbolRefreshMeta = {
          symbol,
          lastAttemptAtIso: retrievedAtIso,
          lastSuccessfulFetchAtIso: prevMeta?.lastSuccessfulFetchAtIso ?? null,
          lastQuoteTimestampIso:
            prevMeta?.lastQuoteTimestampIso ?? existingRow?.dataTimestampIso ?? null,
          lastCandleTimestampIso:
            latestCompleted4hCandle?.timestampIso ??
            prevMeta?.lastCandleTimestampIso ??
            null,
          lastError:
            error ?? quote?.rejectionReason ?? `Quote status: ${nextStatus}`,
          consecutiveFailures: failures,
          nextRetryAtIso: new Date(nowMs + cooldownMs).toISOString(),
          priceStatus: nextStatus,
          dataFreshness: nextFreshness,
        };
        if (!options?.deferBatchPersist) {
          this.metaBySymbol.set(symbol, failMeta);
        }
        const dbRes = options?.deferBatchPersist
          ? { persisted: false, error: null }
          : await this.persistSchedulerAndMetaAsync([failMeta]);

        return {
          symbol,
          updated: false,
          preservedPreviousOnError: Boolean(existingRow),
          retrievedAtIso,
          quote,
          latestCompleted4hCandle,
          inProgress4hCandle,
          snapshot: preservedRow,
          meta: failMeta,
          persistedToDb: dbRes.persisted,
          persistenceError: dbRes.error,
        };
      }

      // Valid fresh/delayed quote received -> update snapshot & advance timestamp
      const nextRow: PersistedUniverseStockRow = {
        symbol,
        companyName: existingRow?.companyName ?? symbol,
        exchange: existingRow?.exchange ?? "NSE",
        sector: existingRow?.sector ?? null,
        currentPrice: validLtp,
        dataTimestampIso: quote.quoteTimestampIso ?? retrievedAtIso,
        dataFreshness: isFreshQuote ? "FRESH" : "STALE",
        priorityScore: existingRow?.priorityScore ?? null,
        aiConvictionScore: existingRow?.aiConvictionScore ?? null,
        candles: output.candles,
        sourceProvider: quote.provider,
        lastScannedAtIso: retrievedAtIso,
      };
      if (!options?.deferBatchPersist) {
        this.snapshotStore.upsertRow(nextRow);
      }

      let snapPersisted = true;
      let persistenceError: string | null = null;
      if (!options?.deferBatchPersist && this.snapshotStore.persistRowsToDb) {
        const snapDb = await this.snapshotStore.persistRowsToDb([nextRow]);
        snapPersisted = snapDb.persisted;
        persistenceError = snapDb.error;
      }

      const okMeta: MarketDataSymbolRefreshMeta = {
        symbol,
        lastAttemptAtIso: retrievedAtIso,
        lastSuccessfulFetchAtIso: retrievedAtIso,
        lastQuoteTimestampIso: quote.quoteTimestampIso,
        lastCandleTimestampIso: latestCompleted4hCandle?.timestampIso ?? null,
        lastError: null,
        consecutiveFailures: 0,
        nextRetryAtIso: null,
        priceStatus: quote.status,
        dataFreshness: isFreshQuote ? "FRESH" : "STALE",
      };
      if (!options?.deferBatchPersist) {
        this.metaBySymbol.set(symbol, okMeta);
      }
      const metaDb = options?.deferBatchPersist
        ? { persisted: false, error: null }
        : await this.persistSchedulerAndMetaAsync([okMeta]);

      // Atomic standalone reporting: never report persistedToDb=true if snapshot or metadata failed
      const bothPersisted = options?.deferBatchPersist
        ? false
        : this.snapshotStore.persistRowsToDb
        ? snapPersisted && metaDb.persisted
        : metaDb.persisted;

      return {
        symbol,
        updated: true,
        preservedPreviousOnError: false,
        retrievedAtIso,
        quote,
        latestCompleted4hCandle,
        inProgress4hCandle,
        snapshot: nextRow,
        meta: okMeta,
        persistedToDb: bothPersisted,
        persistenceError: persistenceError ?? metaDb.error,
      };
    } finally {
      this.inFlightSymbols.delete(symbol);
    }
  }

  private async acquireDistributedLeaseAsync(): Promise<{
    acquired: boolean;
    lockedBy?: string | null;
    error?: string | null;
  }> {
    if (this.acquireLeaseOverride) {
      return this.acquireLeaseOverride(this.instanceId, this.leaseSeconds);
    }
    const sb = this.getSupabaseClient();
    if (!sb) {
      return { acquired: true, lockedBy: this.instanceId, error: null };
    }
    try {
      const { data, error } = await sb.rpc(
        "acquire_market_data_scheduler_lease",
        {
          p_owner_id: this.instanceId,
          p_lease_seconds: this.leaseSeconds,
        }
      );
      if (error) {
        return { acquired: false, error: error.message };
      }
      const res = (data ?? {}) as {
        acquired?: boolean;
        locked_by?: string | null;
      };
      return {
        acquired: res.acquired === true,
        lockedBy: res.locked_by ?? null,
        error: null,
      };
    } catch (err: unknown) {
      return {
        acquired: false,
        error: err instanceof Error ? err.message : "Lease acquire error",
      };
    }
  }

  private async releaseDistributedLeaseAsync(): Promise<void> {
    if (this.releaseLeaseOverride) {
      try {
        const released = await this.releaseLeaseOverride(this.instanceId);
        if (!released) {
          console.warn(
            `[MarketDataRefreshEngine] Lease release returned false for ${this.instanceId}; TTL expiry will recover if abandoned.`
          );
        }
      } catch (err: unknown) {
        console.warn(
          `[MarketDataRefreshEngine] Lease release threw error for ${this.instanceId}: ${
            err instanceof Error ? err.message : String(err)
          }`
        );
      }
      return;
    }
    const sb = this.getSupabaseClient();
    if (!sb) return;
    try {
      const { data, error } = await sb.rpc("release_market_data_scheduler_lease", {
        p_owner_id: this.instanceId,
      });
      if (error) {
        console.warn(
          `[MarketDataRefreshEngine] Failed to release lease for ${this.instanceId}: ${error.message}`
        );
        return;
      }
      if (data !== true) {
        console.warn(
          `[MarketDataRefreshEngine] Lease release returned false for ${this.instanceId} (expired or owned by another instance; TTL expiry will recover).`
        );
      }
    } catch (err: unknown) {
      console.warn(
        `[MarketDataRefreshEngine] Lease release exception for ${this.instanceId}: ${
          err instanceof Error ? err.message : String(err)
        }`
      );
    }
  }

  private async commitBatchAtomicAsync(params: {
    batchStartedAtIso: string;
    batchCompletedAtIso: string;
    updatedCount: number;
    failedCount: number;
    snapshots: PersistedUniverseStockRow[];
    symbolMetas: MarketDataSymbolRefreshMeta[];
  }): Promise<{ ok: boolean; error: string | null }> {
    if (this.commitBatchAtomicOverride) {
      return this.commitBatchAtomicOverride({
        ownerId: this.instanceId,
        refreshCursor: this.refreshCursor,
        staleCursor: this.staleCursor,
        cyclesCompleted: this.cyclesCompleted,
        ...params,
      });
    }
    const sb = this.getSupabaseClient();
    if (!sb) {
      return { ok: true, error: null };
    }
    try {
      const snapPayload = params.snapshots.map((r) => ({
        symbol: r.symbol,
        company_name: r.companyName,
        exchange: r.exchange,
        sector: r.sector,
        current_price: r.currentPrice,
        data_timestamp_iso: r.dataTimestampIso,
        data_freshness: r.dataFreshness,
        priority_score: r.priorityScore,
        ai_conviction_score: r.aiConvictionScore,
        candles_4h: r.candles,
        source_provider: r.sourceProvider,
        last_scanned_at: r.lastScannedAtIso,
      }));
      const metaPayload = params.symbolMetas.map((m) => ({
        symbol: m.symbol,
        last_attempt_at: m.lastAttemptAtIso,
        last_successful_fetch_at: m.lastSuccessfulFetchAtIso,
        last_quote_timestamp: m.lastQuoteTimestampIso,
        last_candle_timestamp: m.lastCandleTimestampIso,
        last_error: m.lastError,
        consecutive_failures: m.consecutiveFailures,
        next_retry_at: m.nextRetryAtIso,
        price_status: m.priceStatus,
        data_freshness: m.dataFreshness,
      }));
      const { data, error } = await sb.rpc("commit_market_data_refresh_batch_atomic", {
        p_owner_id: this.instanceId,
        p_refresh_cursor: this.refreshCursor,
        p_stale_cursor: this.staleCursor,
        p_cycles_completed: this.cyclesCompleted,
        p_batch_started_at: params.batchStartedAtIso,
        p_batch_completed_at: params.batchCompletedAtIso,
        p_updated_count: params.updatedCount,
        p_failed_count: params.failedCount,
        p_snapshots: snapPayload,
        p_symbol_metas: metaPayload,
      });
      if (error) {
        return { ok: false, error: error.message };
      }
      const resObj =
        data && typeof data === "object"
          ? (data as Record<string, unknown>)
          : null;
      if (!resObj || resObj.ok !== true) {
        return {
          ok: false,
          error: "ATOMIC_COMMIT_INVALID_RESPONSE",
        };
      }
      return { ok: true, error: null };
    } catch (err: unknown) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : "Atomic batch commit failed",
      };
    }
  }

  /**
   * Executes one bounded rotating batch across the NSE universe.
   * Priority:
   * 1. User-requested symbols
   * 2. Open-position symbols (market-data display only)
   * 3. Stale symbols beyond freshness threshold
   * 4. Remaining universe symbols via persistent rotating refreshCursor
   */
  public async runBatchAsync(options?: {
    prioritizedSymbols?: string[];
    batchSize?: number;
    nowMs?: number;
  }): Promise<{
    executed: boolean;
    persisted?: boolean;
    persistenceError?: string | null;
    skippedReason?: "ALREADY_RUNNING" | "SHUTTING_DOWN" | "LEASE_HELD_BY_OTHER_INSTANCE" | "LEASE_LOST_DURING_BATCH";
    processedSymbols: string[];
    updatedCount: number;
    failedCount: number;
    telemetry: MarketDataRefreshSchedulerTelemetry;
  }> {
    if (this.isShuttingDown) {
      return {
        executed: false,
        skippedReason: "SHUTTING_DOWN",
        processedSymbols: [],
        updatedCount: 0,
        failedCount: 0,
        telemetry: this.getTelemetry(),
      };
    }
    if (this.isRunning) {
      return {
        executed: false,
        skippedReason: "ALREADY_RUNNING",
        processedSymbols: [],
        updatedCount: 0,
        failedCount: 0,
        telemetry: this.getTelemetry(),
      };
    }

    const runPromise = this.executeBatchInternalAsync(options);
    this.inFlightBatchPromise = runPromise;
    try {
      return await runPromise;
    } finally {
      if (this.inFlightBatchPromise === runPromise) {
        this.inFlightBatchPromise = null;
      }
    }
  }

  private async executeBatchInternalAsync(options?: {
    prioritizedSymbols?: string[];
    batchSize?: number;
    nowMs?: number;
  }): Promise<{
    executed: boolean;
    persisted?: boolean;
    persistenceError?: string | null;
    skippedReason?: "ALREADY_RUNNING" | "SHUTTING_DOWN" | "LEASE_HELD_BY_OTHER_INSTANCE" | "LEASE_LOST_DURING_BATCH";
    processedSymbols: string[];
    updatedCount: number;
    failedCount: number;
    telemetry: MarketDataRefreshSchedulerTelemetry;
  }> {
    this.isRunning = true;
    let leaseAcquired = false;
    const prevRefreshCursor = this.refreshCursor;
    const prevStaleCursor = this.staleCursor;
    const prevCyclesCompleted = this.cyclesCompleted;

    try {
      const leaseRes = await this.acquireDistributedLeaseAsync();
      if (!leaseRes.acquired) {
        return {
          executed: false,
          skippedReason: "LEASE_HELD_BY_OTHER_INSTANCE",
          persistenceError: leaseRes.error ?? null,
          processedSymbols: [],
          updatedCount: 0,
          failedCount: 0,
          telemetry: this.getTelemetry(),
        };
      }
      leaseAcquired = true;
      let leaseLost = false;
      let activeRenewalPromise: Promise<void> | null = null;
      const runRenewalCheck = async () => {
        if (leaseLost || this.isShuttingDown) return;
        const renewRes = await this.acquireDistributedLeaseAsync();
        if (!renewRes.acquired || (renewRes.lockedBy && renewRes.lockedBy !== this.instanceId)) {
          leaseLost = true;
          if (this.leaseRenewalTimer !== null) {
            clearInterval(this.leaseRenewalTimer);
            this.leaseRenewalTimer = null;
          }
          console.warn(
            `[MarketDataRefreshEngine] Lost distributed lease during batch for ${this.instanceId} (lockedBy=${renewRes.lockedBy ?? "unknown"}, err=${renewRes.error ?? "none"}).`
          );
        }
      };

      this.leaseRenewalTimer = setInterval(() => {
        if (activeRenewalPromise || leaseLost || this.isShuttingDown) return;
        activeRenewalPromise = runRenewalCheck().finally(() => {
          activeRenewalPromise = null;
        });
      }, this.leaseRenewalIntervalMs);
      if (typeof this.leaseRenewalTimer.unref === "function") {
        this.leaseRenewalTimer.unref();
      }

      const nowMs = options?.nowMs ?? Date.now();
      const batchStartedAtIso = new Date(nowMs).toISOString();
      this.lastBatchStartedAtIso = batchStartedAtIso;
      const universe = Array.from(
        new Set(this.getUniverseSymbols().map(normalizeNseSymbol).filter(Boolean))
      );
      const batchSize = options?.batchSize ?? this.config.batchSize;

      const selected: string[] = [];
      const selectedSet = new Set<string>();
      const pushUnique = (sym: string) => {
        const clean = normalizeNseSymbol(sym);
        if (!clean || selectedSet.has(clean) || selected.length >= batchSize) {
          return;
        }
        const meta = this.metaBySymbol.get(clean);
        if (meta?.nextRetryAtIso && Date.parse(meta.nextRetryAtIso) > nowMs) {
          return;
        }
        selectedSet.add(clean);
        selected.push(clean);
      };

      // Priority 1: User-requested symbols
      for (const s of options?.prioritizedSymbols ?? []) {
        pushUnique(s);
      }

      // Priority 2: Open-position symbols (display-only)
      for (const s of this.getOpenPositionSymbols()) {
        pushUnique(s);
      }

      // Priority 3: Starvation-free stale symbols via rotating staleCursor
      if (universe.length > 0 && selected.length < batchSize) {
        if (this.staleCursor >= universe.length) {
          this.staleCursor = 0;
        }
        let staleScanned = 0;
        while (selected.length < batchSize && staleScanned < universe.length) {
          const sym = universe[this.staleCursor];
          this.staleCursor += 1;
          if (this.staleCursor >= universe.length) {
            this.staleCursor = 0;
          }
          staleScanned += 1;

          const row = this.snapshotStore.getExistingRow(sym);
          const meta = this.metaBySymbol.get(sym);
          const lastOkMs = meta?.lastSuccessfulFetchAtIso
            ? Date.parse(meta.lastSuccessfulFetchAtIso)
            : row?.dataTimestampIso
            ? Date.parse(row.dataTimestampIso)
            : 0;
          const isStale =
            (row && row.dataFreshness !== "FRESH") ||
            (lastOkMs > 0 && nowMs - lastOkMs > this.config.staleThresholdMs);
          if (isStale) {
            pushUnique(sym);
          }
        }
      }

      // Priority 4: Remaining universe via rotating cursor
      if (universe.length > 0 && selected.length < batchSize) {
        if (this.refreshCursor >= universe.length) {
          this.refreshCursor = 0;
        }
        let scanned = 0;
        while (selected.length < batchSize && scanned < universe.length) {
          const sym = universe[this.refreshCursor];
          this.refreshCursor += 1;
          if (this.refreshCursor >= universe.length) {
            this.refreshCursor = 0;
            this.cyclesCompleted += 1;
          }
          pushUnique(sym);
          scanned += 1;
        }
      }

      // Process selected symbols with bounded concurrency (stage in-memory + DB commit until atomic batch end)
      let updatedCount = 0;
      let failedCount = 0;
      const updatedMetas: MarketDataSymbolRefreshMeta[] = [];
      const updatedSnapshots: PersistedUniverseStockRow[] = [];
      const stagedCacheSnapshots: PersistedUniverseStockRow[] = [];

      const concurrency = Math.max(1, this.config.concurrency);
      for (let i = 0; i < selected.length; i += concurrency) {
        if (leaseLost) {
          break;
        }
        const chunk = selected.slice(i, i + concurrency);
        const results = await Promise.all(
          chunk.map((sym) =>
            this.refreshSingleSymbolAsync(sym, nowMs, {
              deferBatchPersist: true,
            })
          )
        );
        for (const res of results) {
          updatedMetas.push(res.meta);
          if (res.snapshot) {
            stagedCacheSnapshots.push(res.snapshot);
          }
          if (res.updated && res.snapshot) {
            updatedCount += 1;
            updatedSnapshots.push(res.snapshot);
          } else {
            failedCount += 1;
          }
        }
      }

      if (this.leaseRenewalTimer !== null) {
        clearInterval(this.leaseRenewalTimer);
        this.leaseRenewalTimer = null;
      }
      if (activeRenewalPromise) {
        await activeRenewalPromise;
      }
      if (!leaseLost && selected.length > 0) {
        await runRenewalCheck();
      }

      if (leaseLost) {
        this.refreshCursor = prevRefreshCursor;
        this.staleCursor = prevStaleCursor;
        this.cyclesCompleted = prevCyclesCompleted;
        return {
          executed: true,
          persisted: false,
          skippedReason: "LEASE_LOST_DURING_BATCH",
          persistenceError: "LEASE_LOST_DURING_BATCH",
          processedSymbols: updatedMetas.map((m) => m.symbol),
          updatedCount,
          failedCount,
          telemetry: this.getTelemetry(),
        };
      }

      const batchCompletedAtIso = new Date().toISOString();

      const commitRes = await this.commitBatchAtomicAsync({
        batchStartedAtIso,
        batchCompletedAtIso,
        updatedCount,
        failedCount,
        snapshots: updatedSnapshots,
        symbolMetas: updatedMetas,
      });

      if (!commitRes.ok) {
        // Roll back cursors on persistence failure so next run/restart retries cleanly
        this.refreshCursor = prevRefreshCursor;
        this.staleCursor = prevStaleCursor;
        this.cyclesCompleted = prevCyclesCompleted;
        return {
          executed: true,
          persisted: false,
          persistenceError: commitRes.error ?? "ATOMIC_BATCH_COMMIT_FAILED",
          processedSymbols: selected,
          updatedCount,
          failedCount,
          telemetry: this.getTelemetry(),
        };
      }

      // Publish staged snapshots, metadata, and telemetry ONLY after confirmed atomic commit success
      for (const row of stagedCacheSnapshots) {
        this.snapshotStore.upsertRow(row);
      }
      for (const meta of updatedMetas) {
        this.metaBySymbol.set(meta.symbol, meta);
      }
      this.lastBatchCompletedAtIso = batchCompletedAtIso;
      this.lastBatchUpdatedCount = updatedCount;
      this.lastBatchFailedCount = failedCount;

      return {
        executed: true,
        persisted: true,
        persistenceError: null,
        processedSymbols: selected,
        updatedCount,
        failedCount,
        telemetry: this.getTelemetry(),
      };
    } finally {
      if (this.leaseRenewalTimer !== null) {
        clearInterval(this.leaseRenewalTimer);
        this.leaseRenewalTimer = null;
      }
      if (leaseAcquired) {
        await this.releaseDistributedLeaseAsync();
      }
      this.isRunning = false;
    }
  }
}

let _singletonRefreshEngine: NseMarketDataRefreshEngine | null = null;

/**
 * Returns the single production NseMarketDataRefreshEngine instance,
 * strictly isolated from trading execution and paper-entry evaluation.
 */
export function getSingletonNseMarketDataRefreshEngine(options?: {
  getUniverseSymbols?: () => string[];
  getOpenPositionSymbols?: () => string[];
  getExistingRow?: (symbol: string) => PersistedUniverseStockRow | null;
  upsertRow?: (row: PersistedUniverseStockRow) => void;
}): NseMarketDataRefreshEngine {
  if (!_singletonRefreshEngine) {
    const localRows = new Map<string, PersistedUniverseStockRow>();
    _singletonRefreshEngine = new NseMarketDataRefreshEngine({
      getUniverseSymbols: options?.getUniverseSymbols ?? (() => []),
      getOpenPositionSymbols: options?.getOpenPositionSymbols ?? (() => []),
      snapshotStore: {
        getExistingRow: (sym) =>
          options?.getExistingRow?.(sym) ?? localRows.get(sym) ?? null,
        upsertRow: (row) => {
          localRows.set(row.symbol, row);
          options?.upsertRow?.(row);
        },
        persistRowsToDb: async (rows) => {
          const tel = _singletonRefreshEngine!.getTelemetry();
          const res = await aiUniverseProductionService.persistRowsToSupabase({
            rows,
            telemetry: {
              totalUniverseSize: tel.totalUniverseSymbols,
              totalSymbolsFetched: rows.length,
              totalSymbolsEvaluated: tel.totalUniverseSymbols,
              validMarketDataCount: rows.filter(
                (r) => r.dataFreshness === "FRESH"
              ).length,
              missingDataCount: rows.filter(
                (r) => r.dataFreshness === "DATA_INVALID"
              ).length,
              staleDataCount: rows.filter((r) => r.dataFreshness === "STALE")
                .length,
              failedSymbolCount: tel.lastBatchFailedCount,
              scanCompletionPct: 100,
              dataStatus: "READY",
              dataSource: "NSE_MARKET_DATA_REFRESH_ENGINE",
              lastSuccessfulScanAtIso: tel.lastBatchCompletedAtIso,
              lastSuccessfulUniverseUpdateAtIso: tel.lastBatchCompletedAtIso,
              lastError: null,
            },
          });
          return { persisted: res.ok, error: res.error };
        },
      },
    });
  }
  return _singletonRefreshEngine;
}

export function resetSingletonNseMarketDataRefreshEngineForTests(): void {
  if (_singletonRefreshEngine) {
    _singletonRefreshEngine.clearForTests();
    _singletonRefreshEngine = null;
  }
}
