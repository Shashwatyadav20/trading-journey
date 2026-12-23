/**
 * Phase 26.2.15 / 26.2.17 — Durable Supabase Storage Adapters
 * -------------------------------------------------------------
 * Server-side only (uses getAdminSupabaseClient with service-role key).
 * Never falls back to local filesystem in production.
 * Supports optimistic locking (VERSION_CONFLICT), unified 5-table hydration,
 * and atomic entry/closure RPCs.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  getAdminSupabaseClient,
  isSupabaseConfigured,
} from "../db/supabaseClient";
import type {
  Phase15PersistedState,
  Phase15StorageAdapter,
  Phase15StorageLoadResult,
} from "./AutomatedBreakoutPaperTradingEngine";
import type {
  PaperOperationsStorageAdapter,
  PaperTradingOperationsPersistedData,
} from "./PaperTradingOperationsEngine";
import type {
  Phase14PersistedRiskState,
  RiskStorageAdapter,
} from "../risk/CentralizedRiskManagementEngine";
import type { PaperMonitoredPosition } from "../../../lib/paper/paperTradingOperationsTypes";

export interface SupabasePaperAdapterOptions {
  engineKey?: string;
  client?: SupabaseClient;
  failClosedIfUnconfigured?: boolean;
}

export interface UnifiedHydratedSnapshot {
  openPositions: PaperMonitoredPosition[];
  processedSignals: Array<[string, string]>;
  closedTradeIds: string[];
}

function resolveSupabaseClient(
  opts?: SupabasePaperAdapterOptions
): { client: SupabaseClient | null; error: string | null } {
  if (opts?.client) {
    return { client: opts.client, error: null };
  }
  if (!isSupabaseConfigured()) {
    return {
      client: null,
      error:
        "Supabase durable persistence is not configured; local filesystem fallback is disabled.",
    };
  }
  try {
    return { client: getAdminSupabaseClient(), error: null };
  } catch (err) {
    return {
      client: null,
      error:
        err instanceof Error
          ? err.message
          : "Failed to initialize Supabase admin client",
    };
  }
}

export class SupabasePhase15StorageAdapter implements Phase15StorageAdapter {
  private readonly engineKey: string;
  private readonly opts?: SupabasePaperAdapterOptions;
  private cachedState: Phase15PersistedState | null = null;
  private unifiedHydrated: UnifiedHydratedSnapshot | null = null;
  private hydrated = false;
  private hasPersistedRow = false;
  private lastReadError: string | null = null;
  private lastWriteError: string | null = null;
  private pendingWrite: Promise<void> = Promise.resolve();
  private stateVersion = 1;
  private legacyNullOwnerTradeIds = new Set<string>();

  constructor(opts?: SupabasePaperAdapterOptions) {
    this.engineKey = opts?.engineKey ?? "PHASE15_GLOBAL";
    this.opts = opts;
    if (!opts?.client && !isSupabaseConfigured()) {
      this.lastReadError =
        "Supabase durable persistence is not configured; local filesystem fallback is disabled.";
    }
  }

  public getLegacyNullOwnerTradeIds(): string[] {
    return Array.from(this.legacyNullOwnerTradeIds);
  }

  public isLegacyNullOwnerTrade(tradeId: string): boolean {
    return this.legacyNullOwnerTradeIds.has(tradeId);
  }

  public getLastWriteError(): string | null {
    return this.lastWriteError;
  }

  public getStateVersion(): number {
    return this.stateVersion;
  }

  public getUnifiedHydratedState(): UnifiedHydratedSnapshot | null {
    return this.unifiedHydrated ? structuredClone(this.unifiedHydrated) : null;
  }

  public async flushPendingWrites(): Promise<void> {
    await this.pendingWrite;
  }

  public async hydrateFromSupabase(): Promise<Phase15StorageLoadResult> {
    const { client, error: clientErr } = resolveSupabaseClient(this.opts);
    if (!client) {
      this.hydrated = false;
      this.lastReadError = clientErr ?? "Supabase client unavailable";
      return {
        status: "READ_FAILED",
        state: null,
        error: this.lastReadError,
      };
    }

    try {
      const { data: stateRow, error: stateErr } = await client
        .from("paper_engine_state")
        .select("*")
        .eq("engine_key", this.engineKey)
        .maybeSingle();

      if (stateErr) {
        this.hydrated = false;
        this.lastReadError = stateErr.message;
        return { status: "READ_FAILED", state: null, error: stateErr.message };
      }

      if (!stateRow) {
        this.hydrated = true;
        this.hasPersistedRow = false;
        this.lastReadError = null;
        this.cachedState = null;
        this.unifiedHydrated = null;
        return { status: "MISSING_STATE", state: null };
      }

      const [positionsRes, journalsRes, signalsRes, eventsRes] =
        await Promise.all([
          client
            .from("paper_positions")
            .select("*")
            .eq("engine_key", this.engineKey)
            .order("opened_at", { ascending: true }),
          client
            .from("paper_trade_journal")
            .select("*")
            .eq("engine_key", this.engineKey)
            .order("closed_at", { ascending: false }),
          client
            .from("paper_processed_signals")
            .select("*")
            .eq("engine_key", this.engineKey),
          client
            .from("paper_audit_events")
            .select("*")
            .eq("engine_key", this.engineKey)
            .order("created_at", { ascending: true }),
        ]);

      for (const res of [positionsRes, journalsRes, signalsRes, eventsRes]) {
        if (res?.error) {
          this.hydrated = false;
          this.lastReadError = res.error.message;
          return {
            status: "READ_FAILED",
            state: null,
            error: res.error.message,
          };
        }
      }

      const positionRows = Array.isArray(positionsRes?.data)
        ? positionsRes.data
        : [];
      const journalRows = Array.isArray(journalsRes?.data)
        ? journalsRes.data
        : [];
      const signalRows = Array.isArray(signalsRes?.data)
        ? signalsRes.data
        : [];
      const eventRows = Array.isArray(eventsRes?.data) ? eventsRes.data : [];

      // Unified consistency checks: closed positions must match journal records, no duplicate open symbols
      const journalTradeIds = new Set(
        journalRows.map((j) => String(j.trade_id))
      );
      const openSymbolSet = new Set<string>();
      const openPositions: PaperMonitoredPosition[] = [];
      const hydratedLegacyNullOwnerTradeIds = new Set<string>();

      for (const p of positionRows) {
        const tradeId = String(p.trade_id);
        const symbol = String(p.symbol);
        if (p.status === "CLOSED") {
          if (!journalTradeIds.has(tradeId)) {
            this.lastReadError = `INCONSISTENT_DB_STATE: Closed position ${tradeId} missing journal record`;
            return {
              status: "CORRUPT_STATE",
              state: null,
              error: this.lastReadError,
            };
          }
          continue;
        }
        if (p.status === "OPEN") {
          const rawOwnerUserId =
            typeof p.user_id === "string" && p.user_id.trim().length > 0
              ? p.user_id.trim()
              : null;
          if (rawOwnerUserId === null) {
            hydratedLegacyNullOwnerTradeIds.add(tradeId);
          }
          const ownerScope = rawOwnerUserId ?? "LEGACY";
          const scopedSymbolKey = `${ownerScope}::${symbol}`;
          if (openSymbolSet.has(scopedSymbolKey)) {
            this.lastReadError = `INCONSISTENT_DB_STATE: Duplicate open symbol ${symbol}`;
            return {
              status: "CORRUPT_STATE",
              state: null,
              error: this.lastReadError,
            };
          }
          openSymbolSet.add(scopedSymbolKey);
          const openedIso = String(p.opened_at);
          const updatedIso = String(p.updated_at ?? p.opened_at);
          openPositions.push({
            tradeId,
            originatingSignalId: String(p.signal_id),
            idempotencyKey: `IDEMP-${String(p.signal_id)}`,
            symbol,
            companyName: String(p.company_name ?? ""),
            exchange: "NSE",
            strategy: String(p.strategy ?? "AI_BREAKOUT_5M"),
            side: p.side === "SHORT" ? "SHORT" : "LONG",
            status: "OPEN",
            entryPrice: Number(p.entry_price),
            originalEntryPrice: Number(p.entry_price),
            currentPrice: Number(p.current_market_price),
            lastReliablePrice: Number(p.current_market_price),
            lastReliablePriceTimestampIso: updatedIso,
            lastPriceUpdateTimestampIso: updatedIso,
            quantity: Number(p.quantity),
            allocatedCapitalInr: Number(p.allocated_capital_inr),
            initialStopLossPrice: Number(p.stop_loss_price),
            stopLossPrice: Number(p.stop_loss_price),
            manualSlOnly:
              p.metadata &&
              typeof p.metadata === "object" &&
              typeof (p.metadata as Record<string, unknown>).manualSlOnly ===
                "boolean"
                ? ((p.metadata as Record<string, unknown>).manualSlOnly as boolean)
                : undefined,
            trailingStopEnabled: false,
            trailingStopDistance: null,
            targetPrice: Number(p.target_price),
            targetOptionalPermitted: false,
            unrealizedPnlInr: Number(p.unrealized_pnl_inr ?? 0),
            unrealizedPnlPct: 0,
            realizedPnlInr: null,
            realizedPnlPct: null,
            riskExposureInr: Number(p.risk_at_stop_inr ?? 0),
            riskExposurePct: 0,
            entryTimestampIso: openedIso,
            exitTimestampIso: null,
            exitPrice: null,
            exitReason: null,
            positionAgeSeconds: 0,
            durationSeconds: 0,
            dataFreshness: "FRESH",
            dataWarningReason: null,
            updatedAtIso: updatedIso,
          });
        }
      }

      const processedSignals: Array<[string, string]> = signalRows.map((s) => [
        String(s.signal_id),
        String(s.trade_id ?? ""),
      ]);

      this.unifiedHydrated = {
        openPositions,
        processedSignals,
        closedTradeIds: Array.from(journalTradeIds),
      };

      const meta = (stateRow.phase15_meta ?? {}) as Record<string, unknown>;
      const rawTradeMeta =
        meta.tradeMetaByTradeId &&
        typeof meta.tradeMetaByTradeId === "object"
          ? ({
              ...(meta.tradeMetaByTradeId as Phase15PersistedState["tradeMetaByTradeId"]),
            } as Phase15PersistedState["tradeMetaByTradeId"])
          : {};
      for (const p of positionRows) {
        const tid = String(p.trade_id);
        const posMeta = (p.metadata ?? {}) as Record<string, unknown>;
        const dbOwner = p.user_id
          ? String(p.user_id)
          : typeof posMeta.ownerUserId === "string" && posMeta.ownerUserId
          ? posMeta.ownerUserId
          : null;
        if (rawTradeMeta[tid]) {
          rawTradeMeta[tid] = {
            ...rawTradeMeta[tid],
            ownerUserId: dbOwner ?? rawTradeMeta[tid].ownerUserId ?? null,
          };
        } else if (dbOwner) {
          rawTradeMeta[tid] = {
            ownerUserId: dbOwner,
            sector: String(p.sector ?? "Unknown"),
            stopLossSource: "CONSOLIDATION_LOW",
            targetSource: "DEFAULT_1_TO_2_RISK_REWARD",
          };
        }
      }
      const persisted: Phase15PersistedState = {
        autoPaperTradingEnabled: stateRow.auto_paper_trading_enabled,
        entriesPaused: Boolean(stateRow.entries_paused),
        scannerStatus: stateRow.scanner_status ?? "STOPPED",
        lastScanTimeIso: stateRow.last_scan_time_iso ?? null,
        nextScanTimeIso: stateRow.next_scan_time_iso ?? null,
        activeSignals: Array.isArray(meta.activeSignals)
          ? (meta.activeSignals as Phase15PersistedState["activeSignals"])
          : [],
        tradeMetaByTradeId: rawTradeMeta,
        closedTradeJournals: journalRows.map((j) => {
          const jMeta = (j.metadata as Record<string, unknown> | null) ?? null;
          const journalOwner = j.user_id
            ? String(j.user_id)
            : typeof jMeta?.ownerUserId === "string" && jMeta.ownerUserId
            ? jMeta.ownerUserId
            : null;
          return {
          journalId: String(j.journal_id),
          tradeId: String(j.trade_id),
          signalId: String(j.signal_id),
          ownerUserId: journalOwner,
          symbol: String(j.symbol),
          companyName: String(j.company_name ?? ""),
          sector: String(j.sector ?? "Unknown"),
          strategy: String(j.strategy ?? ""),
          side: j.side === "SHORT" ? "SHORT" : "LONG",
          entryPrice: Number(j.entry_price),
          exitPrice: Number(j.exit_price),
          stopLossPrice: Number(j.stop_loss_price),
          stopLossSource:
            ((j.metadata as Record<string, unknown> | null)
              ?.stopLossSource as Phase15PersistedState["closedTradeJournals"][number]["stopLossSource"]) ??
            "CONSOLIDATION_LOW",
          targetPrice: Number(j.target_price),
          targetSource:
            ((j.metadata as Record<string, unknown> | null)
              ?.targetSource as Phase15PersistedState["closedTradeJournals"][number]["targetSource"]) ??
            "TWO_R_FALLBACK",
          quantity: Number(j.quantity),
          allocatedCapitalInr: Number(j.allocated_capital_inr),
          realizedPnlInr: Number(j.realized_pnl_inr),
          realizedPnlPct: Number(j.realized_pnl_pct),
          outcome:
            j.outcome === "WIN" || j.outcome === "LOSS"
              ? j.outcome
              : "BREAKEVEN",
          exitReason: String(j.exit_reason ?? ""),
          openedAtIso: String(j.opened_at),
          closedAtIso: String(j.closed_at),
          durationSeconds: Number(
            (j.metadata as Record<string, unknown> | null)?.durationSeconds ?? 0
          ),
          lifecycleCompleted: true,
          };
        }),
        lifecycleEvents: eventRows.map((ev) => ({
          eventId: String(ev.event_id),
          signalId: String(ev.signal_id ?? ""),
          tradeId: ev.trade_id ? String(ev.trade_id) : null,
          symbol: String(ev.symbol),
          stage:
            ev.stage as Phase15PersistedState["lifecycleEvents"][number]["stage"],
          timestampIso: String(ev.created_at),
          detail: String(ev.detail ?? ""),
          metadata: (ev.metadata as Record<string, unknown>) ?? {},
        })),
        telegramDeliveries: Array.isArray(meta.telegramDeliveries)
          ? (meta.telegramDeliveries as Phase15PersistedState["telegramDeliveries"])
          : [],
      };

      this.stateVersion = Number(stateRow.version ?? 1);
      this.hasPersistedRow = true;
      this.legacyNullOwnerTradeIds = hydratedLegacyNullOwnerTradeIds;
      this.cachedState = persisted;
      this.hydrated = true;
      this.lastReadError = null;
      if (this.lastWriteError?.startsWith("VERSION_CONFLICT")) {
        this.lastWriteError = null;
      }
      return { status: "VALID_PERSISTED", state: structuredClone(persisted) };
    } catch (err) {
      this.hydrated = false;
      this.lastReadError =
        err instanceof Error ? err.message : "Supabase read failed";
      return {
        status: "READ_FAILED",
        state: null,
        error: this.lastReadError,
      };
    }
  }

  public loadStateWithStatus(): Phase15StorageLoadResult {
    if (this.lastReadError) {
      return { status: "READ_FAILED", state: null, error: this.lastReadError };
    }
    if (!this.hydrated) {
      return {
        status: "READ_FAILED",
        state: null,
        error: "Supabase state not yet hydrated",
      };
    }
    if (!this.cachedState) {
      return { status: "MISSING_STATE", state: null };
    }
    return {
      status: "VALID_PERSISTED",
      state: structuredClone(this.cachedState),
    };
  }

  public loadState(): Phase15PersistedState | null {
    return this.loadStateWithStatus().state;
  }

  public async saveStateWithOptimisticLock(
    state: Phase15PersistedState,
    opts?: { suppressConflictLastError?: boolean }
  ): Promise<{ ok: boolean; error?: string; version?: number }> {
    const { client, error: clientErr } = resolveSupabaseClient(this.opts);
    if (!client) {
      this.lastWriteError = clientErr ?? "Supabase client unavailable";
      return { ok: false, error: this.lastWriteError };
    }

    const expectedVersion = this.stateVersion;
    const nextVersion = expectedVersion + 1;
    const payload = {
      auto_paper_trading_enabled: state.autoPaperTradingEnabled,
      entries_paused: state.entriesPaused,
      scanner_status: state.scannerStatus,
      last_scan_time_iso: state.lastScanTimeIso,
      next_scan_time_iso: state.nextScanTimeIso,
      phase15_meta: {
        activeSignals: state.activeSignals,
        tradeMetaByTradeId: state.tradeMetaByTradeId,
        telegramDeliveries: state.telegramDeliveries ?? [],
      },
      version: nextVersion,
      updated_at: new Date().toISOString(),
    };

    if (this.hasPersistedRow) {
      const { data, error } = await client
        .from("paper_engine_state")
        .update(payload)
        .eq("engine_key", this.engineKey)
        .eq("version", expectedVersion)
        .select("version");

      if (error) {
        this.lastWriteError = error.message;
        return { ok: false, error: error.message };
      }
      if (!data || data.length === 0) {
        const conflictMsg = `VERSION_CONFLICT: Expected version ${expectedVersion}, but state was modified concurrently.`;
        if (!opts?.suppressConflictLastError) {
          this.lastWriteError = conflictMsg;
        }
        return { ok: false, error: conflictMsg };
      }
      this.stateVersion = Number(data[0].version ?? nextVersion);
      this.cachedState = structuredClone(state);
      this.lastWriteError = null;
      return { ok: true, version: this.stateVersion };
    }

    const tableRef = client.from("paper_engine_state") as unknown as {
      insert?: (row: Record<string, unknown>) => Promise<{ error: { message: string } | null }>;
      upsert?: (
        row: Record<string, unknown>,
        opts?: { onConflict?: string }
      ) => Promise<{ error: { message: string } | null }>;
    };
    const writeRes =
      typeof tableRef.insert === "function"
        ? await tableRef.insert({
            engine_key: this.engineKey,
            ...payload,
            version: 1,
          })
        : typeof tableRef.upsert === "function"
        ? await tableRef.upsert(
            {
              engine_key: this.engineKey,
              ...payload,
              version: 1,
            },
            { onConflict: "engine_key" }
          )
        : { error: { message: "Insert/upsert unavailable on storage client" } };
    const { error } = writeRes;
    if (error) {
      this.lastWriteError = error.message;
      return { ok: false, error: error.message };
    }
    this.hasPersistedRow = true;
    this.stateVersion = 1;
    this.cachedState = structuredClone(state);
    this.lastWriteError = null;
    return { ok: true, version: 1 };
  }

  public async saveStateWithRetry(
    state: Phase15PersistedState,
    opts?: {
      maxRetries?: number;
      baseDelayMs?: number;
      previousCachedState?: Phase15PersistedState | null;
      preserveRemoteControlFlags?: boolean;
      initialConflictError?: string;
    }
  ): Promise<{ ok: boolean; error?: string; version?: number; attempts: number }> {
    const maxRetries = Math.max(0, opts?.maxRetries ?? 6);
    const baseDelayMs = Math.max(1, opts?.baseDelayMs ?? 40);
    const baselineState =
      opts?.previousCachedState !== undefined
        ? opts.previousCachedState
        : this.cachedState;

    const firstRes: { ok: boolean; error?: string; version?: number } =
      opts?.initialConflictError
        ? { ok: false, error: opts.initialConflictError }
        : await this.saveStateWithOptimisticLock(state, {
            suppressConflictLastError: true,
          });
    if (firstRes.ok || !firstRes.error?.startsWith("VERSION_CONFLICT")) {
      return { ...firstRes, attempts: 1 };
    }

    const { client, error: clientErr } = resolveSupabaseClient(this.opts);
    if (!client) {
      this.lastWriteError = clientErr ?? "Supabase client unavailable";
      return { ok: false, error: this.lastWriteError, attempts: 1 };
    }

    let currentCandidate = structuredClone(state);
    let lastRes: { ok: boolean; error?: string; version?: number } = firstRes;

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      if (attempt > 1) {
        const delayMs =
          baseDelayMs * Math.pow(2, attempt - 2) + Math.floor(Math.random() * 15);
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }

      const { data: fresh, error: readErr } = await client
        .from("paper_engine_state")
        .select(
          "version, auto_paper_trading_enabled, entries_paused, scanner_status, phase15_meta"
        )
        .eq("engine_key", this.engineKey)
        .maybeSingle();

      if (readErr || !fresh) {
        this.lastWriteError = readErr?.message ?? "Failed to re-read paper_engine_state on conflict";
        return { ok: false, error: this.lastWriteError, attempts: attempt + 1 };
      }

      this.hasPersistedRow = true;
      this.stateVersion = Number(fresh.version ?? this.stateVersion);

      const freshMeta = (fresh.phase15_meta ?? {}) as Partial<Phase15PersistedState>;
      const mergedSignalsMap = new Map(
        (Array.isArray(freshMeta.activeSignals) ? freshMeta.activeSignals : []).map((s) => [
          s.signalId,
          s,
        ])
      );
      for (const s of currentCandidate.activeSignals) {
        mergedSignalsMap.set(s.signalId, s);
      }

      const mergedDeliveriesMap = new Map(
        (Array.isArray(freshMeta.telegramDeliveries) ? freshMeta.telegramDeliveries : []).map(
          (d) => [d.dedupKey, d]
        )
      );
      for (const d of currentCandidate.telegramDeliveries ?? []) {
        mergedDeliveriesMap.set(d.dedupKey, d);
      }

      const preserveRemote = Boolean(opts?.preserveRemoteControlFlags);
      const explicitAutoChange =
        !preserveRemote &&
        baselineState !== null &&
        currentCandidate.autoPaperTradingEnabled !==
          baselineState.autoPaperTradingEnabled;
      const explicitPauseChange =
        !preserveRemote &&
        baselineState !== null &&
        currentCandidate.entriesPaused !== baselineState.entriesPaused;
      const explicitScannerChange =
        !preserveRemote &&
        baselineState !== null &&
        currentCandidate.scannerStatus !== baselineState.scannerStatus;

      const resolvedAuto = explicitAutoChange
        ? currentCandidate.autoPaperTradingEnabled
        : Boolean(fresh.auto_paper_trading_enabled);
      const resolvedPaused = explicitPauseChange
        ? currentCandidate.entriesPaused
        : Boolean(fresh.entries_paused);
      const resolvedScanner =
        explicitAutoChange || explicitPauseChange || explicitScannerChange
          ? currentCandidate.scannerStatus
          : ((fresh.scanner_status as Phase15PersistedState["scannerStatus"]) ??
              currentCandidate.scannerStatus);

      currentCandidate = {
        ...currentCandidate,
        autoPaperTradingEnabled: resolvedAuto,
        entriesPaused: resolvedPaused,
        scannerStatus: resolvedScanner,
        activeSignals: Array.from(mergedSignalsMap.values()),
        tradeMetaByTradeId: {
          ...(freshMeta.tradeMetaByTradeId ?? {}),
          ...currentCandidate.tradeMetaByTradeId,
        },
        telegramDeliveries: Array.from(mergedDeliveriesMap.values()),
      };

      lastRes = await this.saveStateWithOptimisticLock(currentCandidate, {
        suppressConflictLastError: true,
      });
      if (lastRes.ok || !lastRes.error?.startsWith("VERSION_CONFLICT")) {
        return { ...lastRes, attempts: attempt + 1 };
      }
    }

    this.lastWriteError = lastRes.error ?? "Supabase write failed";
    return { ...lastRes, attempts: maxRetries + 1 };
  }

  public saveState(
    state: Phase15PersistedState,
    opts?: { preserveRemoteControlFlags?: boolean }
  ): void {
    const { client, error: clientErr } = resolveSupabaseClient(this.opts);
    if (!client) {
      this.lastWriteError = clientErr ?? "Supabase client unavailable";
      throw new Error(this.lastWriteError);
    }
    const previousCached = this.cachedState;
    this.cachedState = structuredClone(state);
    this.pendingWrite = this.pendingWrite
      .then(async () => {
        const firstRes = await this.saveStateWithOptimisticLock(state, {
          suppressConflictLastError: true,
        });
        if (!firstRes.ok && firstRes.error?.startsWith("VERSION_CONFLICT")) {
          const retryRes = await this.saveStateWithRetry(state, {
            previousCachedState: previousCached,
            preserveRemoteControlFlags: opts?.preserveRemoteControlFlags,
            initialConflictError: firstRes.error,
          });
          if (!retryRes.ok) {
            this.lastWriteError = retryRes.error ?? "Supabase write failed";
          }
        }
      })
      .catch((err) => {
        this.lastWriteError =
          err instanceof Error ? err.message : "Supabase write failed";
      });
  }

  public async saveStateAsync(
    state: Phase15PersistedState
  ): Promise<{ ok: boolean; error?: string; version?: number }> {
    const { client, error: clientErr } = resolveSupabaseClient(this.opts);
    if (!client) {
      this.lastWriteError = clientErr ?? "Supabase client unavailable";
      return { ok: false, error: this.lastWriteError };
    }
    let result: { ok: boolean; error?: string; version?: number } = {
      ok: false,
      error: "WRITE_NOT_EXECUTED",
    };
    const previousCached = this.cachedState;
    const run = this.pendingWrite.then(async () => {
      const firstRes = await this.saveStateWithOptimisticLock(state, {
        suppressConflictLastError: true,
      });
      if (!firstRes.ok && firstRes.error?.startsWith("VERSION_CONFLICT")) {
        const retryRes = await this.saveStateWithRetry(state, {
          previousCachedState: previousCached,
          initialConflictError: firstRes.error,
        });
        result = {
          ok: retryRes.ok,
          error: retryRes.error,
          version: retryRes.version,
        };
      } else {
        result = firstRes;
      }
      if (!result.ok) {
        this.lastWriteError = result.error ?? "Supabase write failed";
      }
    });
    this.pendingWrite = run.catch((err) => {
      const msg = err instanceof Error ? err.message : "Supabase write failed";
      this.lastWriteError = msg;
      result = { ok: false, error: msg };
    });
    await this.pendingWrite;
    return result;
  }

  public async createPaperTradeAtomic(params: {
    userId?: string | null;
    tradeId: string;
    signalId: string;
    symbol: string;
    companyName: string;
    sector: string;
    strategy: string;
    side: "LONG" | "SHORT";
    entryPrice: number;
    stopLossPrice: number;
    targetPrice: number;
    quantity: number;
    allocatedCapitalInr: number;
    riskAtStopInr: number;
    dataFreshness: string;
    maxSimultaneousPositions?: number | null;
    openedAtIso?: string;
    metadata?: Record<string, unknown>;
  }): Promise<{ ok: boolean; reason?: string; tradeId?: string; version?: number }> {
    const cleanUserId =
      typeof params.userId === "string" ? params.userId.trim() : "";
    if (!cleanUserId) {
      return { ok: false, reason: "USER_ID_REQUIRED" };
    }

    const { client, error: clientErr } = resolveSupabaseClient(this.opts);
    if (!client) {
      this.lastWriteError = clientErr ?? "Supabase client unavailable";
      return { ok: false, reason: "SUPABASE_UNAVAILABLE" };
    }

    const { data, error } = await client.rpc("create_paper_trade_atomic", {
      p_engine_key: this.engineKey,
      p_user_id: cleanUserId,
      p_trade_id: params.tradeId,
      p_signal_id: params.signalId,
      p_symbol: params.symbol,
      p_company_name: params.companyName,
      p_sector: params.sector,
      p_strategy: params.strategy,
      p_side: params.side,
      p_entry_price: params.entryPrice,
      p_stop_loss_price: params.stopLossPrice,
      p_target_price: params.targetPrice,
      p_quantity: params.quantity,
      p_allocated_capital_inr: params.allocatedCapitalInr,
      p_risk_at_stop_inr: params.riskAtStopInr,
      p_data_freshness: params.dataFreshness,
      p_max_simultaneous_positions: params.maxSimultaneousPositions ?? null,
      p_opened_at: params.openedAtIso ?? new Date().toISOString(),
      p_metadata: params.metadata ?? {},
    });

    if (error) {
      this.lastWriteError = error.message;
      return { ok: false, reason: error.message };
    }
    const res = (data ?? { ok: false, reason: "EMPTY_RPC_RESPONSE" }) as {
      ok: boolean;
      reason?: string;
      tradeId?: string;
      version?: number;
    };
    if (res.ok && typeof res.version === "number") {
      this.stateVersion = res.version;
    }
    this.lastWriteError = null;
    return res;
  }

  public async closePaperTradeAtomic(params: {
    userId?: string | null;
    tradeId: string;
    journalId: string;
    exitPrice: number;
    exitReason: string;
    closedAtIso?: string;
    metadata?: Record<string, unknown>;
  }): Promise<{
    ok: boolean;
    idempotent?: boolean;
    reason?: string;
    tradeId?: string;
    journalId?: string;
    realizedPnlInr?: number;
    outcome?: string;
    version?: number;
  }> {
    const cleanUserId =
      typeof params.userId === "string" ? params.userId.trim() : "";
    if (!cleanUserId) {
      return { ok: false, reason: "USER_ID_REQUIRED" };
    }

    const { client, error: clientErr } = resolveSupabaseClient(this.opts);
    if (!client) {
      this.lastWriteError = clientErr ?? "Supabase client unavailable";
      return { ok: false, reason: "SUPABASE_UNAVAILABLE" };
    }

    const { data, error } = await client.rpc("close_paper_trade_atomic", {
      p_engine_key: this.engineKey,
      p_user_id: cleanUserId,
      p_trade_id: params.tradeId,
      p_journal_id: params.journalId,
      p_exit_price: params.exitPrice,
      p_exit_reason: params.exitReason,
      p_closed_at: params.closedAtIso ?? new Date().toISOString(),
      p_metadata: params.metadata ?? {},
    });

    if (error) {
      this.lastWriteError = error.message;
      return { ok: false, reason: error.message };
    }
    const res = (data ?? { ok: false, reason: "EMPTY_RPC_RESPONSE" }) as {
      ok: boolean;
      idempotent?: boolean;
      reason?: string;
      tradeId?: string;
      journalId?: string;
      realizedPnlInr?: number;
      outcome?: string;
      version?: number;
    };
    if (res.ok && typeof res.version === "number") {
      this.stateVersion = res.version;
    }
    this.lastWriteError = null;
    return res;
  }

  public async closeLegacyNullOwnerPaperTradeAtomic(params: {
    tradeId: string;
    journalId: string;
    exitPrice: number;
    exitReason: string;
    operatorActor: string;
    closedAtIso?: string;
    metadata?: Record<string, unknown>;
  }): Promise<{
    ok: boolean;
    idempotent?: boolean;
    reason?: string;
    tradeId?: string;
    journalId?: string;
    legacyNullOwner?: boolean;
    realizedPnlInr?: number;
    outcome?: string;
    version?: number;
  }> {
    const cleanActor =
      typeof params.operatorActor === "string"
        ? params.operatorActor.trim()
        : "";
    if (!cleanActor) {
      return { ok: false, reason: "OPERATOR_ACTOR_REQUIRED" };
    }

    if (!this.legacyNullOwnerTradeIds.has(params.tradeId)) {
      return { ok: false, reason: "NOT_VERIFIED_LEGACY_NULL_OWNER_POSITION" };
    }

    const { client, error: clientErr } = resolveSupabaseClient(this.opts);
    if (!client) {
      this.lastWriteError = clientErr ?? "Supabase client unavailable";
      return { ok: false, reason: "SUPABASE_UNAVAILABLE" };
    }

    const { data, error } = await client.rpc(
      "close_legacy_null_owner_paper_trade_atomic",
      {
        p_engine_key: this.engineKey,
        p_trade_id: params.tradeId,
        p_journal_id: params.journalId,
        p_exit_price: params.exitPrice,
        p_exit_reason: params.exitReason,
        p_operator_actor: cleanActor,
        p_closed_at: params.closedAtIso ?? new Date().toISOString(),
        p_metadata: params.metadata ?? {},
      }
    );

    if (error) {
      this.lastWriteError = error.message;
      return { ok: false, reason: error.message };
    }

    const res = (data ?? { ok: false, reason: "EMPTY_RPC_RESPONSE" }) as {
      ok: boolean;
      idempotent?: boolean;
      reason?: string;
      tradeId?: string;
      journalId?: string;
      legacyNullOwner?: boolean;
      realizedPnlInr?: number;
      outcome?: string;
      version?: number;
    };
    if (res.ok) {
      this.legacyNullOwnerTradeIds.delete(params.tradeId);
      if (typeof res.version === "number") {
        this.stateVersion = res.version;
      }
      this.lastWriteError = null;
    }
    return res;
  }

  public async updatePaperPositionLevels(params: {
    tradeId: string;
    stopLossPrice: number;
    targetPrice: number;
    riskAtStopInr: number;
    metadataPatch?: Record<string, unknown>;
    updatedAtIso?: string;
  }): Promise<{ ok: boolean; reason?: string }> {
    const { client, error: clientErr } = resolveSupabaseClient(this.opts);
    if (!client) {
      this.lastWriteError = clientErr ?? "Supabase client unavailable";
      return { ok: false, reason: "SUPABASE_UNAVAILABLE" };
    }

    const { data: existing, error: readErr } = await client
      .from("paper_positions")
      .select("metadata,status")
      .eq("engine_key", this.engineKey)
      .eq("trade_id", params.tradeId)
      .maybeSingle();

    if (readErr) {
      this.lastWriteError = readErr.message;
      return { ok: false, reason: readErr.message };
    }
    if (!existing) {
      return { ok: false, reason: "POSITION_NOT_FOUND" };
    }
    if (existing.status !== "OPEN") {
      return { ok: false, reason: "POSITION_NOT_OPEN" };
    }

    const prevMeta =
      existing.metadata && typeof existing.metadata === "object"
        ? (existing.metadata as Record<string, unknown>)
        : {};
    const mergedMeta = {
      ...prevMeta,
      ...(params.metadataPatch ?? {}),
    };

    const { error: updErr } = await client
      .from("paper_positions")
      .update({
        stop_loss_price: params.stopLossPrice,
        target_price: params.targetPrice,
        risk_at_stop_inr: params.riskAtStopInr,
        metadata: mergedMeta,
        updated_at: params.updatedAtIso ?? new Date().toISOString(),
      })
      .eq("engine_key", this.engineKey)
      .eq("trade_id", params.tradeId)
      .eq("status", "OPEN");

    if (updErr) {
      this.lastWriteError = updErr.message;
      return { ok: false, reason: updErr.message };
    }
    this.lastWriteError = null;
    return { ok: true };
  }
}

export class SupabasePaperOperationsStorageAdapter
  implements PaperOperationsStorageAdapter
{
  private readonly engineKey: string;
  private readonly opts?: SupabasePaperAdapterOptions;
  private cachedSnapshot: PaperTradingOperationsPersistedData | null = null;
  private hydrated = false;
  private lastError: string | null = null;
  private pendingWrite: Promise<void> = Promise.resolve();

  constructor(opts?: SupabasePaperAdapterOptions) {
    this.engineKey = opts?.engineKey ?? "PHASE15_GLOBAL";
    this.opts = opts;
  }

  public getLastError(): string | null {
    return this.lastError;
  }

  public async flushPendingWrites(): Promise<void> {
    await this.pendingWrite;
  }

  public async hydrateFromSupabase(): Promise<PaperTradingOperationsPersistedData | null> {
    const { client, error: clientErr } = resolveSupabaseClient(this.opts);
    if (!client) {
      this.lastError = clientErr ?? "Supabase client unavailable";
      return null;
    }

    const { data, error } = await client
      .from("paper_engine_state")
      .select("phase13_state, starting_capital_inr, peak_equity_inr")
      .eq("engine_key", this.engineKey)
      .maybeSingle();

    if (error) {
      this.lastError = error.message;
      return null;
    }

    this.hydrated = true;
    this.lastError = null;
    const p13 = data?.phase13_state as PaperTradingOperationsPersistedData | null;
    this.cachedSnapshot =
      p13 && typeof p13 === "object" && Object.keys(p13).length > 0 ? p13 : null;
    return this.cachedSnapshot ? structuredClone(this.cachedSnapshot) : null;
  }

  public loadSnapshot(): PaperTradingOperationsPersistedData | null {
    if (!this.hydrated || !this.cachedSnapshot) return null;
    return structuredClone(this.cachedSnapshot);
  }

  public saveSnapshot(data: PaperTradingOperationsPersistedData): void {
    this.cachedSnapshot = structuredClone(data);
    const { client, error: clientErr } = resolveSupabaseClient(this.opts);
    if (!client) {
      this.lastError = clientErr ?? "Supabase client unavailable";
      throw new Error(this.lastError);
    }

    this.pendingWrite = this.pendingWrite
      .then(async () => {
        const { error } = await client.from("paper_engine_state").upsert(
          {
            engine_key: this.engineKey,
            starting_capital_inr: data.startingCapitalInr,
            peak_equity_inr: data.peakEquityInr,
            phase13_state: data,
            updated_at: new Date().toISOString(),
          },
          { onConflict: "engine_key" }
        );
        if (error) {
          this.lastError = error.message;
          throw new Error(error.message);
        }
        this.lastError = null;
      })
      .catch((err) => {
        this.lastError =
          err instanceof Error ? err.message : "Supabase write failed";
      });
  }
}

export class SupabaseRiskStorageAdapter implements RiskStorageAdapter {
  private readonly engineKey: string;
  private readonly opts?: SupabasePaperAdapterOptions;
  private cachedState: Phase14PersistedRiskState | null = null;
  private hydrated = false;
  private lastError: string | null = null;
  private pendingWrite: Promise<void> = Promise.resolve();

  constructor(opts?: SupabasePaperAdapterOptions) {
    this.engineKey = opts?.engineKey ?? "PHASE15_GLOBAL";
    this.opts = opts;
  }

  public getLastError(): string | null {
    return this.lastError;
  }

  public async flushPendingWrites(): Promise<void> {
    await this.pendingWrite;
  }

  public async hydrateFromSupabase(): Promise<Phase14PersistedRiskState | null> {
    const { client, error: clientErr } = resolveSupabaseClient(this.opts);
    if (!client) {
      this.lastError = clientErr ?? "Supabase client unavailable";
      return null;
    }

    const { data, error } = await client
      .from("paper_engine_state")
      .select("phase14_state")
      .eq("engine_key", this.engineKey)
      .maybeSingle();

    if (error) {
      this.lastError = error.message;
      return null;
    }

    this.hydrated = true;
    this.lastError = null;
    const p14 = data?.phase14_state as Phase14PersistedRiskState | null;
    this.cachedState =
      p14 && typeof p14 === "object" && Object.keys(p14).length > 0 ? p14 : null;
    return this.cachedState ? structuredClone(this.cachedState) : null;
  }

  public loadState(): Phase14PersistedRiskState | null {
    if (!this.hydrated || !this.cachedState) return null;
    return structuredClone(this.cachedState);
  }

  public saveState(state: Phase14PersistedRiskState): void {
    this.cachedState = structuredClone(state);
    const { client, error: clientErr } = resolveSupabaseClient(this.opts);
    if (!client) {
      this.lastError = clientErr ?? "Supabase client unavailable";
      throw new Error(this.lastError);
    }

    this.pendingWrite = this.pendingWrite
      .then(async () => {
        const { error } = await client.from("paper_engine_state").upsert(
          {
            engine_key: this.engineKey,
            kill_switch_active: state.killSwitch.isActive,
            kill_switch_state: state.killSwitch.state,
            risk_settings: state.settings,
            phase14_state: state,
            updated_at: new Date().toISOString(),
          },
          { onConflict: "engine_key" }
        );
        if (error) {
          this.lastError = error.message;
          throw new Error(error.message);
        }
        this.lastError = null;
      })
      .catch((err) => {
        this.lastError =
          err instanceof Error ? err.message : "Supabase write failed";
      });
  }
}
