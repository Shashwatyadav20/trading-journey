import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  CentralizedRiskManagementEngine,
  centralizedRiskManagementEngine as defaultRiskEngine,
} from "../risk/CentralizedRiskManagementEngine";
import {
  PaperTradingOperationsEngine,
  paperTradingOperationsEngine as defaultPaperOpsEngine,
} from "./PaperTradingOperationsEngine";
import {
  isTelegramConfigured,
  sendTelegramMessage,
} from "../alerts/telegram/TelegramClient";
import {
  SupabasePhase15StorageAdapter,
  type UnifiedHydratedSnapshot,
} from "./SupabasePaperStorageAdapters";
import { classifyCanonicalQuoteStatus } from "../market/canonicalNsePrice";
import { normalizeNseSymbol } from "../../../lib/market/canonicalPriceTypes";
import {
  PHASE15_BROKER_EXECUTION,
  PHASE15_FAIL_CLOSED_ON_RISK_FAILURE,
  PHASE15_LIVE_TRADING,
  PHASE15_PAPER_TRADING_ONLY,
  PHASE15_REAL_BROKER_ORDERS,
  PHASE22_INITIAL_CAPITAL_ALLOCATION_INR,
  PHASE22_MAX_STOCK_CAPITAL_ALLOCATION_INR,
  PHASE22_OPTIONAL_AVERAGING_CAPITAL_INR,
  SUPPORT_TOUCH_MAX_TOTAL_CAPITAL_INR,
  SUPPORT_TOUCH_MAX_TRANCHES,
  SUPPORT_TOUCH_TRANCHE1_CAPITAL_INR,
  SUPPORT_TOUCH_TRANCHE2_CAPITAL_INR,
  SUPPORT_TOUCH_TRANCHE3_CAPITAL_INR,
  type Phase15ActiveSignalRecord,
  type Phase15AutomatedPaperSnapshot,
  type Phase15BreakoutSignalCandidate,
  type Phase15ClosedTradeJournalRecord,
  type Phase15EnrichedOpenPosition,
  type Phase15EquityCurvePoint,
  type Phase15LifecycleEventRecord,
  type Phase15PaperPerformanceMetrics,
  type Phase15PersistenceStatus,
  type Phase15StopLossSource,
  type Phase15TargetSource,
  type Phase15TradeLifecycleStage,
  type Phase22AveragingTransactionRecord,
  type Phase22CanonicalDeskExitReason,
  type Phase23TelegramAlertEventType,
  type Phase23TelegramDeliveryRecord,
  type Phase23TelegramStatusSummary,
} from "../../../lib/paper/automatedBreakoutPaperTypes";

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function fmtTelegramInr(val: number): string {
  const abs = Math.abs(val);
  const formatted = abs.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return val < 0 ? `-₹${formatted}` : `₹${formatted}`;
}

function fmtTelegramSignedInr(val: number): string {
  const abs = Math.abs(val);
  const formatted = abs.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return val >= 0 ? `+₹${formatted}` : `-₹${formatted}`;
}

function fmtTelegramSignedPct(val: number): string {
  return `${val >= 0 ? "+" : ""}${val.toFixed(2)}%`;
}

function fmtTelegramTime(iso: string): string {
  if (!iso) return "—";
  return iso.replace("T", " ").slice(0, 19);
}

export function formatPaperTradeOpenedTelegramMessage(params: {
  position: Phase15EnrichedOpenPosition;
  paperAccountBalanceInr: number;
  signalLabel?: string;
}): string {
  const pos = params.position;
  const slDist = Math.abs(pos.entryPrice - pos.stopLossPrice);
  const tpDist = Math.abs(pos.targetPrice - pos.entryPrice);
  const rrRatio = slDist > 0 ? round2(tpDist / slDist) : 2;
  const stockDisplay =
    pos.companyName && pos.companyName.toUpperCase() !== pos.symbol.toUpperCase()
      ? `${pos.symbol} (${pos.companyName})`
      : pos.symbol;

  return [
    `🟢 PAPER TRADE OPENED`,
    `Strategy: AI Stock Swing Trading`,
    `Stock: ${stockDisplay}`,
    `Trade Type: ${pos.side} PAPER TRADE`,
    `Signal: ${params.signalLabel ?? "CONFIRMED BREAKOUT"}`,
    `Paper Trade ID: ${pos.tradeId}`,
    `Entry: ${fmtTelegramInr(pos.entryPrice)}`,
    `Average Entry: ${fmtTelegramInr(pos.averageEntryPrice ?? pos.entryPrice)}`,
    `Quantity: ${pos.quantity}`,
    `Investment: ${fmtTelegramInr(pos.allocatedCapitalInr)}`,
    `SL: ${fmtTelegramInr(pos.stopLossPrice)}`,
    `TP: ${fmtTelegramInr(pos.targetPrice)}`,
    `Risk: ${fmtTelegramInr(pos.riskAtStopInr)}`,
    `R:R: 1:${rrRatio}`,
    `Time: ${fmtTelegramTime(pos.openedAtIso)}`,
    `Paper Balance: ${fmtTelegramInr(params.paperAccountBalanceInr)}`,
    `Status: OPEN`,
  ].join("\n");
}

export function formatPaperTradeClosedTelegramMessage(params: {
  journal: Phase15ClosedTradeJournalRecord;
  paperAccountBalanceInr: number;
}): {
  eventType: Phase23TelegramAlertEventType;
  messageText: string;
} {
  const j = params.journal;
  const canonicalReason =
    j.canonicalExitReasonLabel ??
    mapToPhase22CanonicalDeskExitReason(j.exitReason);

  let header = `⚪ MANUAL EXIT`;
  let eventType: Phase23TelegramAlertEventType = "MANUAL_EXIT";

  if (canonicalReason === "TAKE PROFIT") {
    header = `🟢 TAKE PROFIT HIT`;
    eventType = "TAKE_PROFIT_HIT";
  } else if (canonicalReason === "STOP LOSS") {
    header = `🔴 STOP LOSS HIT`;
    eventType = "STOP_LOSS_HIT";
  } else if (canonicalReason === "RISK EXIT") {
    header = `🟠 RISK EXIT`;
    eventType = "RISK_EXIT";
  } else {
    header = `⚪ MANUAL EXIT`;
    eventType = "MANUAL_EXIT";
  }

  const stockDisplay =
    j.companyName && j.companyName.toUpperCase() !== j.symbol.toUpperCase()
      ? `${j.symbol} (${j.companyName})`
      : j.symbol;

  const lines: string[] = [
    header,
    `Strategy: AI Stock Swing Trading`,
    `Stock: ${stockDisplay}`,
    `Paper Trade ID: ${j.tradeId}`,
    `Entry: ${fmtTelegramInr(j.entryPrice)}`,
  ];

  if (canonicalReason === "STOP LOSS") {
    lines.push(`SL: ${fmtTelegramInr(j.stopLossPrice)}`);
  } else if (canonicalReason === "TAKE PROFIT") {
    lines.push(`TP: ${fmtTelegramInr(j.targetPrice)}`);
  }

  lines.push(
    `Exit: ${fmtTelegramInr(j.exitPrice)}`,
    `Quantity: ${j.quantity}`,
    `Invested: ${fmtTelegramInr(j.allocatedCapitalInr)}`,
    `Realized P&L: ${fmtTelegramSignedInr(j.realizedPnlInr)}`,
    `P&L: ${fmtTelegramSignedPct(j.realizedPnlPct)}`,
    `Exit Reason: ${canonicalReason}`,
    `Entry Time: ${fmtTelegramTime(j.openedAtIso)}`,
    `Exit Time: ${fmtTelegramTime(j.closedAtIso)}`,
    `Paper Balance: ${fmtTelegramInr(params.paperAccountBalanceInr)}`,
    `Status: CLOSED`
  );

  return {
    eventType,
    messageText: lines.join("\n"),
  };
}

export function mapToPhase22CanonicalDeskExitReason(
  rawReason: string | null | undefined
): Phase22CanonicalDeskExitReason {
  if (!rawReason) return "MANUAL EXIT";
  const upper = rawReason.toUpperCase();
  if (
    upper.includes("TARGET") ||
    upper.includes("TAKE_PROFIT") ||
    upper.includes("TAKE PROFIT") ||
    upper.includes("TP_HIT")
  ) {
    return "TAKE PROFIT";
  }
  if (
    upper.includes("STOP") ||
    upper.includes("SL_HIT") ||
    upper.includes("TRAILING_STOP")
  ) {
    return "STOP LOSS";
  }
  if (
    upper.includes("KILL_SWITCH") ||
    upper.includes("RISK") ||
    upper.includes("LIQUIDATION")
  ) {
    return "RISK EXIT";
  }
  return "MANUAL EXIT";
}

export interface Phase15TradeMetadataRecord {
  ownerUserId?: string | null;
  sector: string;
  stopLossSource: Phase15StopLossSource;
  targetSource: Phase15TargetSource;
  originalEntryPrice?: number;
  originalQuantity?: number;
  initialInvestedInr?: number;
  averagedCapitalInr?: number;
  averagingCount?: number;
  averagingHistory?: Phase22AveragingTransactionRecord[];
  breakoutTriggerPrice?: number | null;
  consolidationLow?: number | null;
  consolidationHigh?: number | null;
  breakoutTimestampIso?: string | null;
  entryPriceSource?: string | null;
  entryKind?: "BREAKOUT" | "RETEST" | "SUPPORT_TOUCH" | null;
  manualSlOnly?: boolean;
  trancheCount?: number;
  tranche1EntryPrice?: number | null;
  tranche2EntryPrice?: number | null;
  tranche3EntryPrice?: number | null;
  maxTotalCapitalCapInr?: number | null;
  impulseMoveVolumeRatio?: number | null;
  consolidationBaseAvgVolume?: number | null;
}

export interface Phase15PersistedState {
  autoPaperTradingEnabled: boolean;
  entriesPaused: boolean;
  scannerStatus: "ACTIVE" | "PAUSED" | "STOPPED" | "COMPLETED";
  lastScanTimeIso: string | null;
  nextScanTimeIso: string | null;
  activeSignals: Phase15ActiveSignalRecord[];
  tradeMetaByTradeId: Record<string, Phase15TradeMetadataRecord>;
  closedTradeJournals: Phase15ClosedTradeJournalRecord[];
  lifecycleEvents: Phase15LifecycleEventRecord[];
  telegramDeliveries?: Phase23TelegramDeliveryRecord[];
}

export interface Phase15StorageLoadResult {
  status: "VALID_PERSISTED" | "MISSING_STATE" | "CORRUPT_STATE" | "READ_FAILED";
  state: Phase15PersistedState | null;
  error?: string;
}

export interface Phase15StorageAdapter {
  loadState(): Phase15PersistedState | null;
  loadStateWithStatus?(): Phase15StorageLoadResult;
  saveState(
    state: Phase15PersistedState,
    opts?: { preserveRemoteControlFlags?: boolean }
  ): void;
  saveStateAsync?(
    state: Phase15PersistedState
  ): Promise<{ ok: boolean; error?: string; version?: number }>;
  flushPendingWrites?(): Promise<void>;
  getLastWriteError?(): string | null;
  hydrateFromSupabase?(): Promise<Phase15StorageLoadResult>;
  getUnifiedHydratedState?(): UnifiedHydratedSnapshot | null;
  createPaperTradeAtomic?(params: {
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
  }): Promise<{ ok: boolean; reason?: string; tradeId?: string; version?: number }>;
  closePaperTradeAtomic?(params: {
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
  }>;
  isLegacyNullOwnerTrade?(tradeId: string): boolean;
  closeLegacyNullOwnerPaperTradeAtomic?(params: {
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
  }>;
  updatePaperPositionLevels?(params: {
    tradeId: string;
    stopLossPrice: number;
    targetPrice: number;
    riskAtStopInr: number;
    metadataPatch?: Record<string, unknown>;
    updatedAtIso?: string;
  }): Promise<{ ok: boolean; reason?: string }>;
}

export class FilePhase15StorageAdapter implements Phase15StorageAdapter {
  private readonly filePath: string;

  constructor(filePath?: string) {
    const backendPath = path.resolve(
      process.cwd(),
      "backend/data/research/phase15_auto_breakout_paper_state.json"
    );
    const localPath = path.resolve(
      process.cwd(),
      "data/research/phase15_auto_breakout_paper_state.json"
    );
    this.filePath =
      filePath ??
      (fs.existsSync(path.dirname(backendPath)) ? backendPath : localPath);
  }

  public loadStateWithStatus(): Phase15StorageLoadResult {
    try {
      if (!fs.existsSync(this.filePath)) {
        return { status: "MISSING_STATE", state: null };
      }
      const raw = fs.readFileSync(this.filePath, "utf8");
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch (parseErr) {
        return {
          status: "CORRUPT_STATE",
          state: null,
          error:
            parseErr instanceof Error ? parseErr.message : "Invalid JSON",
        };
      }
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return {
          status: "CORRUPT_STATE",
          state: null,
          error: "Persisted state root is not an object",
        };
      }
      return {
        status: "VALID_PERSISTED",
        state: parsed as Phase15PersistedState,
      };
    } catch (readErr) {
      return {
        status: "READ_FAILED",
        state: null,
        error:
          readErr instanceof Error ? readErr.message : "Persistence read failed",
      };
    }
  }

  public loadState(): Phase15PersistedState | null {
    return this.loadStateWithStatus().state;
  }

  public saveState(state: Phase15PersistedState): void {
    const dir = path.dirname(this.filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(this.filePath, JSON.stringify(state, null, 2), "utf8");
  }
}

export class InMemoryPhase15StorageAdapter implements Phase15StorageAdapter {
  private state: Phase15PersistedState | null = null;

  public loadStateWithStatus(): Phase15StorageLoadResult {
    if (!this.state) {
      return { status: "MISSING_STATE", state: null };
    }
    return { status: "VALID_PERSISTED", state: structuredClone(this.state) };
  }

  public loadState(): Phase15PersistedState | null {
    return this.state ? structuredClone(this.state) : null;
  }

  public saveState(state: Phase15PersistedState): void {
    this.state = structuredClone(state);
  }
}

export class AutomatedBreakoutPaperTradingEngine {
  private readonly paperEngine: PaperTradingOperationsEngine;
  private readonly riskEngine: CentralizedRiskManagementEngine;
  private readonly storage: Phase15StorageAdapter;

  private autoPaperTradingEnabled = false;
  private persistenceStatus: Phase15PersistenceStatus = "MISSING_STATE";
  private persistenceError: string | null = null;
  private entriesPaused = false;
  private scannerStatus: "ACTIVE" | "PAUSED" | "STOPPED" | "COMPLETED" = "STOPPED";
  private lastScanTimeIso: string | null = "2026-11-28T09:15:00.000Z";
  private nextScanTimeIso: string | null = "2026-11-28T13:15:00.000Z";

  private readonly activeSignalsById = new Map<string, Phase15ActiveSignalRecord>();
  private readonly tradeMetaByTradeId = new Map<
    string,
    Phase15TradeMetadataRecord
  >();
  private readonly closedJournalsByTradeId = new Map<
    string,
    Phase15ClosedTradeJournalRecord
  >();
  private readonly lifecycleEvents: Phase15LifecycleEventRecord[] = [];
  private readonly inFlightSignalLocks = new Set<string>();
  private readonly telegramDeliveriesByDedupKey = new Map<
    string,
    Phase23TelegramDeliveryRecord
  >();
  private readonly pendingTelegramDispatchPromises = new Set<
    Promise<Phase23TelegramDeliveryRecord | null>
  >();
  private readonly inFlightTelegramDedupKeys = new Set<string>();

  constructor(options?: {
    paperEngine?: PaperTradingOperationsEngine;
    riskEngine?: CentralizedRiskManagementEngine;
    storage?: Phase15StorageAdapter;
    autoPaperTradingEnabled?: boolean;
    autoRecoverOnInit?: boolean;
  }) {
    this.paperEngine = options?.paperEngine ?? defaultPaperOpsEngine;
    this.riskEngine = options?.riskEngine ?? defaultRiskEngine;
    this.storage =
      options?.storage ??
      (process.env.NODE_ENV === "production"
        ? new SupabasePhase15StorageAdapter()
        : new FilePhase15StorageAdapter());
    if (options?.autoPaperTradingEnabled !== undefined) {
      this.autoPaperTradingEnabled = options.autoPaperTradingEnabled;
      this.scannerStatus = this.autoPaperTradingEnabled ? "ACTIVE" : "STOPPED";
      this.persistenceStatus = "EXPLICIT_OVERRIDE";
      this.persistenceError = null;
    }

    if (options?.autoRecoverOnInit !== false) {
      this.recoverFromRestart();
    }
  }

  /**
   * Asserts non-negotiable Phase 15 paper-only safety invariants.
   */
  public assertPaperOnlyInvariants(): void {
    if (
      PHASE15_LIVE_TRADING !== false ||
      PHASE15_BROKER_EXECUTION !== false ||
      PHASE15_REAL_BROKER_ORDERS !== 0 ||
      PHASE15_PAPER_TRADING_ONLY !== true ||
      PHASE15_FAIL_CLOSED_ON_RISK_FAILURE !== true
    ) {
      throw new Error(
        "CRITICAL SAFETY VIOLATION: Phase 15 Automated Breakout Paper Trading Engine is strictly internal paper-only."
      );
    }
    this.paperEngine.assertPaperSafetyInvariants();
    this.riskEngine.assertPaperOnlySafety();
  }

  /**
   * Restores persisted signals, trade metadata, closed journals, and open positions on restart.
   */
  public recoverFromRestart(): {
    recoveredOpenPositionsCount: number;
    recoveredClosedJournalsCount: number;
    recoveredSignalsCount: number;
  } {
    this.assertPaperOnlyInvariants();
    this.paperEngine.recoverFromRestart({ silentAlert: true });
    this.riskEngine.recoverPersistedState();

    let loadResult: Phase15StorageLoadResult;
    try {
      if (typeof this.storage.loadStateWithStatus === "function") {
        loadResult = this.storage.loadStateWithStatus();
      } else {
        const raw = this.storage.loadState();
        loadResult = raw
          ? { status: "VALID_PERSISTED", state: raw }
          : { status: "MISSING_STATE", state: null };
      }
    } catch (err) {
      loadResult = {
        status: "READ_FAILED",
        state: null,
        error: err instanceof Error ? err.message : "Persistence read failed",
      };
    }

    const saved = loadResult.state;
    if (
      loadResult.status !== "VALID_PERSISTED" ||
      !saved ||
      typeof saved !== "object" ||
      Array.isArray(saved)
    ) {
      // Fail-closed: missing, corrupt, or unreadable state disables automatic execution
      // and never overwrites existing persisted state on disk.
      this.autoPaperTradingEnabled = false;
      this.entriesPaused = true;
      this.scannerStatus = "STOPPED";
      const resolvedStatus =
        loadResult.status === "VALID_PERSISTED"
          ? "CORRUPT_STATE"
          : loadResult.status;
      this.persistenceStatus = resolvedStatus;
      this.persistenceError =
        loadResult.error ??
        (resolvedStatus === "MISSING_STATE"
          ? "Authoritative paper_engine_state row is missing"
          : "Persisted engine state is corrupt or unreadable");
      return {
        recoveredOpenPositionsCount: this.paperEngine.getOpenPositions().length,
        recoveredClosedJournalsCount: this.closedJournalsByTradeId.size,
        recoveredSignalsCount: this.activeSignalsById.size,
      };
    }

    const hasValidToggle = typeof saved.autoPaperTradingEnabled === "boolean";
    if (!hasValidToggle) {
      this.autoPaperTradingEnabled = false;
      this.entriesPaused = true;
      this.scannerStatus = "STOPPED";
      this.persistenceStatus = "INVALID_CONFIG";
      this.persistenceError =
        "Persisted autoPaperTradingEnabled is missing or non-boolean";
    } else {
      this.autoPaperTradingEnabled = saved.autoPaperTradingEnabled;
      this.persistenceStatus = "VALID_PERSISTED";
      this.persistenceError = null;
      this.scannerStatus =
        saved.scannerStatus ??
        (this.autoPaperTradingEnabled ? "ACTIVE" : "STOPPED");
    }

    this.entriesPaused =
      typeof saved.entriesPaused === "boolean" ? saved.entriesPaused : false;
    this.lastScanTimeIso = saved.lastScanTimeIso ?? this.lastScanTimeIso;
    this.nextScanTimeIso = saved.nextScanTimeIso ?? this.nextScanTimeIso;

    this.activeSignalsById.clear();
    for (const sig of Array.isArray(saved.activeSignals) ? saved.activeSignals : []) {
      this.activeSignalsById.set(sig.signalId, { ...sig });
    }

    this.tradeMetaByTradeId.clear();
    if (saved.tradeMetaByTradeId && typeof saved.tradeMetaByTradeId === "object") {
      for (const [tid, meta] of Object.entries(saved.tradeMetaByTradeId)) {
        this.tradeMetaByTradeId.set(tid, { ...meta });
      }
    }
    for (const pos of this.paperEngine.getOpenPositions()) {
      const meta = this.tradeMetaByTradeId.get(pos.tradeId);
      if (meta?.manualSlOnly === false) {
        this.paperEngine.setPositionManualSlOnly(pos.tradeId, false);
      } else if (
        meta?.manualSlOnly === true ||
        meta?.entryKind === "SUPPORT_TOUCH" ||
        pos.strategy === "FUNDAMENTAL_RANGE_BOX_SUPPORT_TOUCH"
      ) {
        this.paperEngine.setPositionManualSlOnly(pos.tradeId, true);
      }
    }

    this.closedJournalsByTradeId.clear();
    for (const j of Array.isArray(saved.closedTradeJournals)
      ? saved.closedTradeJournals
      : []) {
      this.closedJournalsByTradeId.set(j.tradeId, { ...j });
    }

    this.lifecycleEvents.length = 0;
    for (const ev of Array.isArray(saved.lifecycleEvents)
      ? saved.lifecycleEvents
      : []) {
      this.lifecycleEvents.push(
        Object.freeze({ ...ev, metadata: Object.freeze({ ...ev.metadata }) })
      );
    }

    this.telegramDeliveriesByDedupKey.clear();
    for (const rec of Array.isArray(saved.telegramDeliveries)
      ? saved.telegramDeliveries
      : []) {
      this.telegramDeliveriesByDedupKey.set(rec.dedupKey, { ...rec });
    }

    return {
      recoveredOpenPositionsCount: this.paperEngine.getOpenPositions().length,
      recoveredClosedJournalsCount: this.closedJournalsByTradeId.size,
      recoveredSignalsCount: this.activeSignalsById.size,
    };
  }

  private lastHydratedAtMs = 0;
  private controlPersistenceChain: Promise<unknown> = Promise.resolve();

  public async hydrateFromDurableStorageAsync(): Promise<void> {
    if (typeof this.storage.hydrateFromSupabase === "function") {
      await this.storage.hydrateFromSupabase();
      this.recoverFromRestart();
      const unified = this.storage.getUnifiedHydratedState?.();
      if (unified) {
        this.paperEngine.reconcileUnifiedStateFromSupabase(unified);
      }
      this.lastHydratedAtMs = Date.now();
    }
  }

  public async syncPersistedControlStateAsync(opts?: {
    maxAgeMs?: number;
    force?: boolean;
  }): Promise<{ ok: boolean; staleDetected: boolean; error: string | null }> {
    if (typeof this.storage.hydrateFromSupabase !== "function") {
      return { ok: true, staleDetected: false, error: null };
    }
    const maxAgeMs = opts?.maxAgeMs ?? 5_000;
    if (!opts?.force && Date.now() - this.lastHydratedAtMs < maxAgeMs) {
      return { ok: true, staleDetected: false, error: null };
    }

    const prevAuto = this.autoPaperTradingEnabled;
    const prevPaused = this.entriesPaused;
    const prevScanner = this.scannerStatus;

    try {
      const loadRes = await this.storage.hydrateFromSupabase();
      if (loadRes.status !== "VALID_PERSISTED") {
        const errMsg =
          loadRes.status === "MISSING_STATE"
            ? "Authoritative paper_engine_state row is missing"
            : loadRes.error ??
              `Authoritative persisted state unreadable (${loadRes.status})`;
        this.persistenceStatus =
          loadRes.status === "MISSING_STATE"
            ? "MISSING_STATE"
            : loadRes.status === "CORRUPT_STATE"
            ? "CORRUPT_STATE"
            : "READ_FAILED";
        this.persistenceError = errMsg;
        // Fail closed: never allow automated entries when authoritative state is missing or unreadable.
        this.autoPaperTradingEnabled = false;
        this.entriesPaused = true;
        this.scannerStatus = "STOPPED";
        return { ok: false, staleDetected: false, error: errMsg };
      }

      this.recoverFromRestart();
      if (this.persistenceStatus !== "VALID_PERSISTED") {
        this.autoPaperTradingEnabled = false;
        this.entriesPaused = true;
        this.scannerStatus = "STOPPED";
        const cfgErr =
          this.persistenceError ??
          `Persisted engine configuration invalid (${this.persistenceStatus})`;
        this.persistenceError = cfgErr;
        return { ok: false, staleDetected: false, error: cfgErr };
      }
      const unified = this.storage.getUnifiedHydratedState?.();
      if (unified) {
        this.paperEngine.reconcileUnifiedStateFromSupabase(unified);
      }
      this.lastHydratedAtMs = Date.now();

      const staleDetected =
        prevAuto !== this.autoPaperTradingEnabled ||
        prevPaused !== this.entriesPaused ||
        prevScanner !== this.scannerStatus;

      return { ok: true, staleDetected, error: null };
    } catch (err) {
      const errMsg =
        err instanceof Error ? err.message : "Persisted state sync failed";
      this.persistenceStatus = "READ_FAILED";
      this.persistenceError = errMsg;
      this.autoPaperTradingEnabled = false;
      this.entriesPaused = true;
      this.scannerStatus = "STOPPED";
      return { ok: false, staleDetected: false, error: errMsg };
    }
  }

  private buildPersistedStatePayload(): Phase15PersistedState {
    const metaObj: Phase15PersistedState["tradeMetaByTradeId"] = {};
    for (const [k, v] of this.tradeMetaByTradeId.entries()) {
      metaObj[k] = v;
    }
    return {
      autoPaperTradingEnabled: this.autoPaperTradingEnabled,
      entriesPaused: this.entriesPaused,
      scannerStatus: this.scannerStatus,
      lastScanTimeIso: this.lastScanTimeIso,
      nextScanTimeIso: this.nextScanTimeIso,
      activeSignals: Array.from(this.activeSignalsById.values()),
      tradeMetaByTradeId: metaObj,
      closedTradeJournals: Array.from(this.closedJournalsByTradeId.values()),
      lifecycleEvents: this.lifecycleEvents,
      telegramDeliveries: Array.from(this.telegramDeliveriesByDedupKey.values()),
    };
  }

  public async flushPersistenceAsync(): Promise<{
    ok: boolean;
    error: string | null;
  }> {
    try {
      if (typeof this.storage.flushPendingWrites === "function") {
        await this.storage.flushPendingWrites();
      }
      const err = this.storage.getLastWriteError?.() ?? null;
      if (err) {
        this.persistenceStatus = "WRITE_FAILED";
        this.persistenceError = err;
        return { ok: false, error: err };
      }
      if (this.persistenceStatus === "WRITE_FAILED") {
        this.persistenceStatus = "VALID_PERSISTED";
        this.persistenceError = null;
      }
      return { ok: true, error: null };
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Persistence flush failed";
      this.persistenceStatus = "WRITE_FAILED";
      this.persistenceError = msg;
      return { ok: false, error: msg };
    }
  }

  private async persistControlStateAsync(): Promise<{
    ok: boolean;
    error: string | null;
  }> {
    const payload = this.buildPersistedStatePayload();
    if (typeof this.storage.saveStateAsync === "function") {
      const res = await this.storage.saveStateAsync(payload);
      if (!res.ok) {
        const msg = res.error ?? "Supabase control persistence failed";
        this.persistenceStatus = "WRITE_FAILED";
        this.persistenceError = msg;
        return { ok: false, error: msg };
      }
      this.persistenceStatus = "VALID_PERSISTED";
      this.persistenceError = null;
      this.lastHydratedAtMs = Date.now();
      return { ok: true, error: null };
    }
    this.persistState();
    const flushed = await this.flushPersistenceAsync();
    if (flushed.ok) {
      this.lastHydratedAtMs = Date.now();
    }
    return flushed;
  }

  private enqueueControlMutation<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.controlPersistenceChain.then(fn, fn);
    this.controlPersistenceChain = next.catch(() => undefined);
    return next;
  }

  private persistState(opts?: { preserveRemoteControlFlags?: boolean }): void {
    try {
      const metaObj: Phase15PersistedState["tradeMetaByTradeId"] = {};
      for (const [k, v] of this.tradeMetaByTradeId.entries()) {
        metaObj[k] = v;
      }
      this.storage.saveState(
        {
          autoPaperTradingEnabled: this.autoPaperTradingEnabled,
          entriesPaused: this.entriesPaused,
          scannerStatus: this.scannerStatus,
          lastScanTimeIso: this.lastScanTimeIso,
          nextScanTimeIso: this.nextScanTimeIso,
          activeSignals: Array.from(this.activeSignalsById.values()),
          tradeMetaByTradeId: metaObj,
          closedTradeJournals: Array.from(this.closedJournalsByTradeId.values()),
          lifecycleEvents: this.lifecycleEvents,
          telegramDeliveries: Array.from(this.telegramDeliveriesByDedupKey.values()),
        },
        opts
      );
      const asyncWriteErr = this.storage.getLastWriteError?.();
      if (asyncWriteErr) {
        this.persistenceStatus = "WRITE_FAILED";
        this.persistenceError = asyncWriteErr;
      } else if (this.persistenceStatus === "WRITE_FAILED") {
        this.persistenceStatus = "VALID_PERSISTED";
        this.persistenceError = null;
      }
    } catch (err) {
      this.persistenceStatus = "WRITE_FAILED";
      this.persistenceError =
        err instanceof Error ? err.message : "Persistence write failed";
    }
  }

  private recordLifecycleEvent(params: {
    signalId: string;
    tradeId: string | null;
    symbol: string;
    stage: Phase15TradeLifecycleStage;
    detail: string;
    metadata?: Record<string, unknown>;
    nowIso?: string;
  }): Phase15LifecycleEventRecord {
    const nowIso = params.nowIso ?? new Date().toISOString();
    const ev: Phase15LifecycleEventRecord = Object.freeze({
      eventId: `P15-EV-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
      signalId: params.signalId,
      tradeId: params.tradeId,
      symbol: params.symbol,
      stage: params.stage,
      timestampIso: nowIso,
      detail: params.detail,
      metadata: Object.freeze({ ...(params.metadata ?? {}) }),
    });
    this.lifecycleEvents.unshift(ev);
    if (this.lifecycleEvents.length > 500) {
      this.lifecycleEvents.length = 500;
    }
    return ev;
  }

  /**
   * Section 3 — Automatically calculates structural Stop Loss for a breakout candidate.
   * Uses the existing strategy's structural stop-loss hierarchy:
   * 1. Explicit structuralStopLoss from strategy
   * 2. supportZoneLow
   * 3. consolidationLow
   * Rejects the setup if no valid Stop Loss exists or if SL direction is invalid.
   */
  public calculateAutomaticStopLoss(params: {
    side: "LONG" | "SHORT";
    entryPrice: number;
    structuralStopLoss?: number | null;
    supportZoneLow?: number | null;
    consolidationLow?: number | null;
  }): {
    valid: boolean;
    stopLossPrice: number | null;
    source: Phase15StopLossSource | null;
    rejectionReason: string | null;
  } {
    const { side, entryPrice } = params;
    let candidateSl: number | null = null;
    let source: Phase15StopLossSource | null = null;

    if (
      params.structuralStopLoss !== null &&
      params.structuralStopLoss !== undefined &&
      Number.isFinite(params.structuralStopLoss) &&
      params.structuralStopLoss > 0
    ) {
      candidateSl = round2(params.structuralStopLoss);
      source = "STRATEGY_STRUCTURAL_STOP";
    } else if (
      params.supportZoneLow !== null &&
      params.supportZoneLow !== undefined &&
      Number.isFinite(params.supportZoneLow) &&
      params.supportZoneLow > 0
    ) {
      candidateSl = round2(params.supportZoneLow);
      source = "SUPPORT_ZONE_LOW";
    } else if (
      params.consolidationLow !== null &&
      params.consolidationLow !== undefined &&
      Number.isFinite(params.consolidationLow) &&
      params.consolidationLow > 0
    ) {
      candidateSl = round2(params.consolidationLow);
      source = "CONSOLIDATION_LOW";
    }

    if (candidateSl === null || !Number.isFinite(candidateSl) || candidateSl <= 0) {
      return {
        valid: false,
        stopLossPrice: null,
        source: null,
        rejectionReason:
          "MISSING_STRUCTURAL_STOP_LOSS: Setup does not provide a valid structural Stop Loss.",
      };
    }

    if (side === "LONG" && candidateSl >= entryPrice) {
      return {
        valid: false,
        stopLossPrice: null,
        source: null,
        rejectionReason: `INVALID_STOP_LOSS_DIRECTION: For LONG entry (₹${entryPrice}), Stop Loss (₹${candidateSl}) must be strictly below Entry Price.`,
      };
    }

    if (side === "SHORT" && candidateSl <= entryPrice) {
      return {
        valid: false,
        stopLossPrice: null,
        source: null,
        rejectionReason: `INVALID_STOP_LOSS_DIRECTION: For SHORT entry (₹${entryPrice}), Stop Loss (₹${candidateSl}) must be strictly above Entry Price.`,
      };
    }

    return {
      valid: true,
      stopLossPrice: candidateSl,
      source,
      rejectionReason: null,
    };
  }

  /**
   * Section 4 — Automatically calculates the take-profit target using the required hierarchy:
   * 1. Existing strategy-defined target, if available and valid for side.
   * 2. Risk/Reward target of 1:2 when no strategy target is defined:
   *    Entry = ₹100, Stop Loss = ₹98 -> Risk = ₹2 -> Target = ₹104.
   */
  public calculateAutomaticTarget(params: {
    side: "LONG" | "SHORT";
    entryPrice: number;
    stopLossPrice: number;
    strategyTargetPrice?: number | null;
    preferredRiskRewardRatio?: 2 | 3;
    allowDirectResistanceTarget?: boolean;
  }): {
    targetPrice: number;
    source: Phase15TargetSource;
    riskPerShare: number;
    rewardPerShare: number;
    riskRewardRatio: number;
    adequateRiskReward: boolean;
    rejectionReason: string | null;
  } {
    const { side, entryPrice, stopLossPrice, strategyTargetPrice } = params;
    const riskPerShare = round2(Math.abs(entryPrice - stopLossPrice));

    if (strategyTargetPrice !== null && strategyTargetPrice !== undefined) {
      if (!Number.isFinite(strategyTargetPrice) || strategyTargetPrice <= 0) {
        return {
          targetPrice: 0,
          source: "STRATEGY_DEFINED_TARGET",
          riskPerShare,
          rewardPerShare: 0,
          riskRewardRatio: 0,
          adequateRiskReward: false,
          rejectionReason:
            "INVALID_EXPLICIT_TARGET: Explicit strategyTargetPrice must be a finite positive number.",
        };
      }

      const validDirection =
        side === "LONG"
          ? strategyTargetPrice > entryPrice
          : strategyTargetPrice < entryPrice;
      if (!validDirection) {
        return {
          targetPrice: round2(strategyTargetPrice),
          source: "STRATEGY_DEFINED_TARGET",
          riskPerShare,
          rewardPerShare: 0,
          riskRewardRatio: 0,
          adequateRiskReward: false,
          rejectionReason:
            side === "LONG"
              ? `INVALID_TARGET_DIRECTION: LONG target ₹${round2(strategyTargetPrice)} must be strictly above entry ₹${entryPrice}.`
              : `INVALID_TARGET_DIRECTION: SHORT target ₹${round2(strategyTargetPrice)} must be strictly below entry ₹${entryPrice}.`,
        };
      }

      const target = round2(strategyTargetPrice);
      const rewardPerShare = round2(Math.abs(target - entryPrice));
      const rr = riskPerShare > 0 ? round2(rewardPerShare / riskPerShare) : 0;
      const adequate = params.allowDirectResistanceTarget === true ? true : rr >= 1.5;
      return {
        targetPrice: target,
        source: "STRATEGY_DEFINED_TARGET",
        riskPerShare,
        rewardPerShare,
        riskRewardRatio: rr,
        adequateRiskReward: adequate,
        rejectionReason: adequate
          ? null
          : `INADEQUATE_RISK_REWARD: Technical target yields 1:${rr} (< 1:1.5 minimum).`,
      };
    }

    const rrMult = params.preferredRiskRewardRatio === 3 ? 3 : 2;
    const rewardPerShare = round2(riskPerShare * rrMult);
    const targetPrice =
      side === "LONG"
        ? round2(entryPrice + rewardPerShare)
        : round2(entryPrice - rewardPerShare);

    return {
      targetPrice,
      source: "DEFAULT_1_TO_2_RISK_REWARD",
      riskPerShare,
      rewardPerShare,
      riskRewardRatio: rrMult,
      adequateRiskReward: riskPerShare > 0,
      rejectionReason: riskPerShare > 0 ? null : "ZERO_RISK_PER_SHARE",
    };
  }

  /**
   * Section 5 — Calculates automatic position quantity constrained by all Phase 14 risk caps:
   * - ₹2,500 per-trade risk cap (and maxRiskPerTradePct)
   * - ₹5,000 total open risk cap
   * - ₹1,00,000 single-symbol exposure cap
   * - ₹1,50,000 sector exposure cap
   * - ₹3,00,000 total portfolio exposure cap
   * - Available paper capital
   * Returns 0 if no positive integer share quantity can fit within the remaining risk/exposure budgets.
   */
  public calculateAutomaticPositionQuantity(params: {
    symbol: string;
    sector?: string | null;
    entryPrice: number;
    stopLossPrice: number;
    initialCapitalAllocationInr?: number | null;
  }): {
    quantity: number;
    limitingFactor: string;
  } {
    const { entryPrice, stopLossPrice } = params;
    const symbol = params.symbol.trim().toUpperCase();
    const sector = (params.sector || "UNCLASSIFIED").trim().toUpperCase();

    if (
      !Number.isFinite(entryPrice) ||
      entryPrice <= 0 ||
      !Number.isFinite(stopLossPrice) ||
      stopLossPrice <= 0
    ) {
      return { quantity: 0, limitingFactor: "INVALID_PRICE_OR_STOP" };
    }

    const riskPerShare = Math.abs(entryPrice - stopLossPrice);
    if (riskPerShare <= 0) {
      return { quantity: 0, limitingFactor: "ZERO_STOP_DISTANCE" };
    }

    const settings = this.riskEngine.getSettings();
    const cap = this.riskEngine.getCapitalProtectionSnapshot();

    if (
      settings.maxSimultaneousPositions !== null &&
      cap.openPositionsCount >= settings.maxSimultaneousPositions
    ) {
      return { quantity: 0, limitingFactor: "MAX_SIMULTANEOUS_POSITIONS_REACHED" };
    }

    if (cap.dailyLossRemainingInr <= 0) {
      return { quantity: 0, limitingFactor: "DAILY_LOSS_BUDGET_CAP" };
    }

    // 1. Optional per-trade risk cap (only if explicitly configured; null = removed)
    const hasPerTradeRiskCap =
      settings.maxRiskPerTradeInr !== null || settings.maxRiskPerTradePct !== null;
    const maxPerTradeRiskInr = hasPerTradeRiskCap
      ? Math.min(
          settings.maxRiskPerTradeInr ?? Number.MAX_SAFE_INTEGER,
          settings.maxRiskPerTradePct !== null
            ? (cap.startingPaperCapitalInr * settings.maxRiskPerTradePct) / 100
            : Number.MAX_SAFE_INTEGER
        )
      : Number.MAX_SAFE_INTEGER;
    const qtyByPerTradeRisk = hasPerTradeRiskCap
      ? Math.floor(maxPerTradeRiskInr / riskPerShare)
      : Number.MAX_SAFE_INTEGER;

    // 3. Remaining total open risk cap (only if explicitly configured; null = removed)
    const hasTotalOpenRiskCap =
      settings.maxTotalOpenPositionRiskInr !== null ||
      settings.maxTotalOpenPositionRiskPct !== null;
    const maxTotalOpenRiskInr = hasTotalOpenRiskCap
      ? Math.min(
          settings.maxTotalOpenPositionRiskInr ?? Number.MAX_SAFE_INTEGER,
          settings.maxTotalOpenPositionRiskPct !== null
            ? (cap.startingPaperCapitalInr * settings.maxTotalOpenPositionRiskPct) / 100
            : Number.MAX_SAFE_INTEGER
        )
      : Number.MAX_SAFE_INTEGER;
    const remainingOpenRiskInr = hasTotalOpenRiskCap
      ? Math.max(0, maxTotalOpenRiskInr - cap.riskAtStopInr)
      : Number.MAX_SAFE_INTEGER;
    const qtyByTotalOpenRisk = hasTotalOpenRiskCap
      ? Math.floor(remainingOpenRiskInr / riskPerShare)
      : Number.MAX_SAFE_INTEGER;

    // 3. Remaining single-symbol exposure cap (Initial entry capped at ₹1,00,000 for breakout/retest, or explicit per-strategy cap e.g. ₹30,000 Tranche 1 for SUPPORT_TOUCH)
    const targetInitialCap =
      typeof params.initialCapitalAllocationInr === "number" &&
      Number.isFinite(params.initialCapitalAllocationInr) &&
      params.initialCapitalAllocationInr > 0
        ? params.initialCapitalAllocationInr
        : PHASE22_INITIAL_CAPITAL_ALLOCATION_INR;
    const maxSymbolExpInr = Math.min(
      targetInitialCap,
      settings.maxSingleSymbolExposureInr,
      (cap.startingPaperCapitalInr * settings.maxSingleSymbolExposurePct) / 100
    );
    const currentSymbolExpInr = cap.exposureBySymbol[symbol]?.exposureInr ?? 0;
    const remainingSymbolExpInr = Math.max(0, maxSymbolExpInr - currentSymbolExpInr);
    const qtyBySingleSymbol = Math.floor(remainingSymbolExpInr / entryPrice);

    // 4. Remaining sector exposure cap (default ₹1,50,000)
    const maxSectorExpInr = Math.min(
      settings.maxSectorExposureInr,
      (cap.startingPaperCapitalInr * settings.maxSectorExposurePct) / 100
    );
    const currentSectorExpInr =
      sector !== "UNCLASSIFIED"
        ? cap.exposureBySector[sector]?.exposureInr ?? 0
        : 0;
    const remainingSectorExpInr =
      sector !== "UNCLASSIFIED"
        ? Math.max(0, maxSectorExpInr - currentSectorExpInr)
        : Number.MAX_SAFE_INTEGER;
    const qtyBySector =
      sector !== "UNCLASSIFIED"
        ? Math.floor(remainingSectorExpInr / entryPrice)
        : Number.MAX_SAFE_INTEGER;

    // 5. Remaining total portfolio exposure cap (default ₹3,00,000)
    const maxPortfolioExpInr = Math.min(
      settings.maxPortfolioExposureInr,
      (cap.startingPaperCapitalInr * settings.maxPortfolioExposurePct) / 100
    );
    const remainingPortfolioExpInr = Math.max(
      0,
      maxPortfolioExpInr - cap.openPositionExposureInr
    );
    const qtyByPortfolioExp = Math.floor(remainingPortfolioExpInr / entryPrice);

    // 6. Available cash capital
    const qtyByAvailableCash = Math.floor(cap.availableCapitalInr / entryPrice);

    const candidates: Array<{ qty: number; label: string }> = [
      ...(hasPerTradeRiskCap
        ? [{ qty: qtyByPerTradeRisk, label: "PER_TRADE_RISK_CAP" }]
        : []),
      ...(hasTotalOpenRiskCap
        ? [{ qty: qtyByTotalOpenRisk, label: "TOTAL_OPEN_RISK_CAP" }]
        : []),
      { qty: qtyBySingleSymbol, label: "SINGLE_SYMBOL_EXPOSURE_CAP" },
      { qty: qtyBySector, label: "SECTOR_EXPOSURE_CAP" },
      { qty: qtyByPortfolioExp, label: "PORTFOLIO_EXPOSURE_CAP" },
      { qty: qtyByAvailableCash, label: "AVAILABLE_CAPITAL_CAP" },
    ];

    candidates.sort((a, b) => a.qty - b.qty);
    const smallest = candidates[0];
    return {
      quantity: Math.max(0, smallest.qty),
      limitingFactor: smallest.label,
    };
  }

  /**
   * Sections 1, 2, 3, 4, 5, 9 — Automatically processes a Breakout Scanner signal candidate
   * through the full lifecycle:
   * SIGNAL_DETECTED -> SIGNAL_VALIDATED -> RISK_CHECK -> PAPER_ENTRY_EXECUTED -> POSITION_MONITORED
   */
  private validateSignalCandidateRules(
    candidate: Phase15BreakoutSignalCandidate,
    execPrice: number,
    referenceNowIso: string
  ): string | null {
    const signalId = (candidate.signalId || "").trim();
    const side = candidate.side ?? "LONG";

    // Idempotency / duplicate signal check
    const existingPaperSnap = this.paperEngine.getSnapshot();
    if (existingPaperSnap.processedSignalIds.includes(signalId)) {
      return `DUPLICATE_SIGNAL_REJECTED: Signal ${signalId} has already been processed.`;
    }

    if (candidate.isFalseBreakoutFlagged) {
      return "FALSE_BREAKOUT_REJECTED: Signal flagged as false breakout by scanner.";
    }
    if (
      candidate.signalExpiresAtIso &&
      Date.parse(referenceNowIso) > Date.parse(candidate.signalExpiresAtIso)
    ) {
      return `EXPIRED_SIGNAL_REJECTED: Signal expired at ${candidate.signalExpiresAtIso}.`;
    }
    if (
      candidate.dataFreshness !== "FRESH" ||
      (candidate.dataAgeSeconds !== undefined &&
        candidate.dataAgeSeconds !== null &&
        candidate.dataAgeSeconds > 300)
    ) {
      return `STALE_SIGNAL_DATA_REJECTED: Market data freshness is ${candidate.dataFreshness}.`;
    }
    if (!candidate.candleCompleted) {
      return "INCOMPLETE_CANDLE_REJECTED: Breakout candle is not yet completed.";
    }
    const isSupportTouchEntry =
      candidate.entryKind === "SUPPORT_TOUCH" ||
      candidate.strategyName === "FUNDAMENTAL_RANGE_BOX_SUPPORT_TOUCH";
    if (
      candidate.consolidationTier === "NONE" ||
      (candidate.consolidationRangePct !== null &&
        candidate.consolidationRangePct !== undefined &&
        candidate.consolidationRangePct > 9.5)
    ) {
      return `INVALID_CONSOLIDATION_REJECTED: Consolidation tier=${candidate.consolidationTier ?? "N/A"}, range=${candidate.consolidationRangePct ?? "N/A"}%.`;
    }
    if (
      !Number.isFinite(execPrice) ||
      execPrice <= 0 ||
      !Number.isFinite(candidate.breakoutTriggerPrice) ||
      candidate.breakoutTriggerPrice <= 0
    ) {
      return `BREAKOUT_PRICE_NOT_CONFIRMED: Invalid execution price ₹${execPrice} or trigger ₹${candidate.breakoutTriggerPrice}.`;
    }
    if (isSupportTouchEntry) {
      const supportMin = candidate.breakoutTriggerPrice * 0.985;
      const supportMax = candidate.breakoutTriggerPrice * 1.015;
      if (execPrice < supportMin || execPrice > supportMax) {
        return `SUPPORT_ZONE_PRICE_OUT_OF_BAND: Execution price ₹${execPrice} is outside support band [₹${round2(supportMin)}, ₹${round2(supportMax)}].`;
      }
    } else if (
      (side === "LONG" && execPrice <= candidate.breakoutTriggerPrice) ||
      (side === "SHORT" && execPrice >= candidate.breakoutTriggerPrice)
    ) {
      return `BREAKOUT_PRICE_NOT_CONFIRMED: Execution price ₹${execPrice} did not clear trigger ₹${candidate.breakoutTriggerPrice}.`;
    } else if (
      (side === "LONG" && execPrice > candidate.breakoutTriggerPrice * 1.05) ||
      (side === "SHORT" && execPrice < candidate.breakoutTriggerPrice * 0.95)
    ) {
      const extPct = round2(
        (Math.abs(execPrice - candidate.breakoutTriggerPrice) /
          candidate.breakoutTriggerPrice) *
          100
      );
      return `BREAKOUT_OVEREXTENDED_REJECTED: Execution price ₹${execPrice} is +${extPct}% past breakout level ₹${candidate.breakoutTriggerPrice} (> 5% max extension).`;
    }
    if (
      side === "LONG" &&
      candidate.marketRegime &&
      (candidate.marketRegime === "BEARISH" ||
        candidate.marketRegime === "STRONGLY_BEARISH" ||
        candidate.marketRegime === "HIGH_VOLATILITY" ||
        candidate.marketRegime === "EVENT_RISK")
    ) {
      return `MARKET_REGIME_BLOCK: Market regime ${candidate.marketRegime} is hostile for long breakout entry.`;
    }
    if (
      (candidate.marketCapCr !== undefined &&
        candidate.marketCapCr !== null &&
        candidate.marketCapCr < 100) ||
      (candidate.avgDailyTurnoverCr !== undefined &&
        candidate.avgDailyTurnoverCr !== null &&
        candidate.avgDailyTurnoverCr < 0.25)
    ) {
      return `INSUFFICIENT_LIQUIDITY: Candidate failed minimum liquidity gate (marketCapCr=${candidate.marketCapCr ?? "N/A"}, avgDailyTurnoverCr=${candidate.avgDailyTurnoverCr ?? "N/A"}).`;
    }
    return null;
  }

  /**
   * Resolves the effective market-data timestamp for risk freshness validation.
   * Prefers live quote/snapshot timestamps so valid historical retest setups
   * (where confirmationTimestampIso can be days old) are evaluated against fresh quotes.
   */
  private resolveEffectiveDataTimestampIso(
    candidate: Phase15BreakoutSignalCandidate
  ): string {
    const quoteTs =
      typeof candidate.quoteTimestampIso === "string" &&
      candidate.quoteTimestampIso.trim().length > 0
        ? candidate.quoteTimestampIso.trim()
        : null;
    if (quoteTs) return quoteTs;
    const dataTs =
      typeof candidate.dataTimestampIso === "string" &&
      candidate.dataTimestampIso.trim().length > 0
        ? candidate.dataTimestampIso.trim()
        : null;
    if (dataTs) return dataTs;
    return candidate.confirmationTimestampIso;
  }

  private isSupportTouchCandidate(
    candidate: Phase15BreakoutSignalCandidate
  ): boolean {
    return (
      candidate.entryKind === "SUPPORT_TOUCH" ||
      candidate.strategyName === "FUNDAMENTAL_RANGE_BOX_SUPPORT_TOUCH"
    );
  }

  private isSupportTouchPosition(
    pos: { strategy: string; manualSlOnly?: boolean },
    meta?: Phase15TradeMetadataRecord | null
  ): boolean {
    return (
      meta?.entryKind === "SUPPORT_TOUCH" ||
      pos.strategy === "FUNDAMENTAL_RANGE_BOX_SUPPORT_TOUCH"
    );
  }

  public updateOpenPositionStopLoss(params: {
    tradeId: string;
    stopLossPrice: number;
    nowIso?: string;
  }): Phase15EnrichedOpenPosition {
    this.assertPaperOnlyInvariants();
    const updated = this.paperEngine.updatePositionStopLoss(params);
    this.persistState();
    return this.enrichOpenPosition(updated);
  }

  public async updateOpenPositionLevelsAsync(params: {
    tradeId: string;
    stopLoss?: number | null;
    targetPrice?: number | null;
    actorUserId?: string | null;
    nowIso?: string;
  }): Promise<{
    position: Phase15EnrichedOpenPosition;
    previousStopLoss: number;
    previousTarget: number | null;
    persistedToSupabase: boolean;
  }> {
    this.assertPaperOnlyInvariants();
    const hasSlUpdate = params.stopLoss !== undefined && params.stopLoss !== null;
    const hasTpUpdate =
      params.targetPrice !== undefined && params.targetPrice !== null;

    if (!hasSlUpdate && !hasTpUpdate) {
      throw new Error(
        "NO_LEVELS_PROVIDED: Provide at least one of stopLoss or targetPrice."
      );
    }
    if (
      hasSlUpdate &&
      (typeof params.stopLoss !== "number" ||
        !Number.isFinite(params.stopLoss) ||
        params.stopLoss <= 0)
    ) {
      throw new Error(
        "INVALID_STOP_LOSS: Stop loss must be a positive finite number."
      );
    }
    if (
      hasTpUpdate &&
      (typeof params.targetPrice !== "number" ||
        !Number.isFinite(params.targetPrice) ||
        params.targetPrice <= 0)
    ) {
      throw new Error(
        "INVALID_TARGET_PRICE: Target price must be a positive finite number."
      );
    }

    const nowIso = params.nowIso ?? new Date().toISOString();
    const existingMeta = this.tradeMetaByTradeId.get(params.tradeId);

    // If the user explicitly sets an SL on a manualSlOnly trade, enable automatic SL monitoring
    const nextManualSlOnly = hasSlUpdate
      ? false
      : existingMeta?.manualSlOnly;

    const result = this.paperEngine.updatePositionLevels({
      tradeId: params.tradeId,
      stopLossPrice: hasSlUpdate ? params.stopLoss : undefined,
      targetPrice: hasTpUpdate ? params.targetPrice : undefined,
      manualSlOnly: hasSlUpdate ? false : undefined,
      nowIso,
    });

    const updatedPos = result.position;
    const nextStopLossSource: Phase15StopLossSource = hasSlUpdate
      ? "USER_MANUAL_OVERRIDE"
      : existingMeta?.stopLossSource ?? "STRATEGY_STRUCTURAL_STOP";
    const nextTargetSource: Phase15TargetSource = hasTpUpdate
      ? "USER_MANUAL_OVERRIDE"
      : existingMeta?.targetSource ?? "STRATEGY_DEFINED_TARGET";

    this.tradeMetaByTradeId.set(params.tradeId, {
      ...(existingMeta ?? {
        sector: "UNKNOWN",
        stopLossSource: nextStopLossSource,
        targetSource: nextTargetSource,
      }),
      stopLossSource: nextStopLossSource,
      targetSource: nextTargetSource,
      manualSlOnly: nextManualSlOnly,
    });

    this.recordLifecycleEvent({
      signalId: updatedPos.originatingSignalId,
      tradeId: updatedPos.tradeId,
      symbol: updatedPos.symbol,
      stage: "LEVELS_MODIFIED",
      detail: `Modified levels for ${updatedPos.symbol}: SL ₹${result.previousStopLoss} -> ₹${updatedPos.stopLossPrice}, TP ₹${result.previousTarget ?? "—"} -> ₹${updatedPos.targetPrice ?? "—"}.`,
      metadata: {
        previousStopLoss: result.previousStopLoss,
        newStopLoss: updatedPos.stopLossPrice,
        previousTarget: result.previousTarget,
        newTarget: updatedPos.targetPrice,
        stopLossSource: nextStopLossSource,
        targetSource: nextTargetSource,
        manualSlOnly: updatedPos.manualSlOnly ?? false,
        actorUserId: params.actorUserId ?? null,
      },
      nowIso,
    });

    let persistedToSupabase = false;
    if (typeof this.storage.updatePaperPositionLevels === "function") {
      const dbRes = await this.storage.updatePaperPositionLevels({
        tradeId: updatedPos.tradeId,
        stopLossPrice: updatedPos.stopLossPrice,
        targetPrice: updatedPos.targetPrice ?? updatedPos.entryPrice,
        riskAtStopInr: updatedPos.riskExposureInr,
        metadataPatch: {
          stopLossSource: nextStopLossSource,
          targetSource: nextTargetSource,
          manualSlOnly: nextManualSlOnly ?? false,
          levelsModifiedAtIso: nowIso,
          levelsModifiedBy: params.actorUserId ?? null,
        },
        updatedAtIso: nowIso,
      });
      if (!dbRes.ok) {
        throw new Error(
          dbRes.reason ?? "SUPABASE_LEVEL_UPDATE_FAILED"
        );
      }
      persistedToSupabase = true;
    }

    this.persistState();
    await this.flushPersistenceAsync().catch(() => undefined);

    return {
      position: this.enrichOpenPosition(updatedPos),
      previousStopLoss: result.previousStopLoss,
      previousTarget: result.previousTarget,
      persistedToSupabase,
    };
  }

  private evaluateSupportTouchAutoAveraging(
    symbol: string,
    livePrice: number,
    nowIso: string
  ): void {
    if (!Number.isFinite(livePrice) || livePrice <= 0) return;
    const riskSnap = this.riskEngine.getSnapshot(nowIso);
    if (riskSnap.killSwitch.isActive) return;

    const cleanSym = normalizeNseSymbol(symbol);
    const openForSymbol = this.paperEngine
      .getOpenPositions()
      .filter((p) => normalizeNseSymbol(p.symbol) === cleanSym);

    for (const pos of openForSymbol) {
      const meta = this.tradeMetaByTradeId.get(pos.tradeId);
      if (!this.isSupportTouchPosition(pos, meta) || pos.side !== "LONG") {
        continue;
      }

      const trancheCount = meta?.trancheCount ?? 1;
      const maxCap =
        meta?.maxTotalCapitalCapInr ?? SUPPORT_TOUCH_MAX_TOTAL_CAPITAL_INR;
      if (
        trancheCount >= SUPPORT_TOUCH_MAX_TRANCHES ||
        pos.allocatedCapitalInr >= maxCap
      ) {
        continue;
      }

      const execPrice = round2(livePrice);
      const t1Entry =
        meta?.tranche1EntryPrice ?? meta?.originalEntryPrice ?? pos.entryPrice;
      const t2Entry = meta?.tranche2EntryPrice ?? null;

      let nextTranche: 2 | 3 | null = null;
      let trancheBudget = 0;
      if (trancheCount === 1 && execPrice <= t1Entry * 0.99) {
        nextTranche = 2;
        trancheBudget = Math.min(
          SUPPORT_TOUCH_TRANCHE2_CAPITAL_INR,
          Math.max(0, maxCap - pos.allocatedCapitalInr)
        );
      } else if (
        trancheCount === 2 &&
        t2Entry !== null &&
        execPrice <= t2Entry * 0.99
      ) {
        nextTranche = 3;
        trancheBudget = Math.min(
          SUPPORT_TOUCH_TRANCHE3_CAPITAL_INR,
          Math.max(0, maxCap - pos.allocatedCapitalInr)
        );
      }

      if (nextTranche === null || trancheBudget < execPrice) {
        continue;
      }

      const addedQuantity = Math.floor(trancheBudget / execPrice);
      if (addedQuantity < 1) {
        continue;
      }

      const addedInvestedInr = round2(addedQuantity * execPrice);
      const previousEntryPrice = pos.entryPrice;
      const previousQuantity = pos.quantity;
      const previousInvestedInr = pos.allocatedCapitalInr;
      const newTotalInvestedInr = round2(previousInvestedInr + addedInvestedInr);
      if (newTotalInvestedInr > maxCap) {
        continue;
      }

      const newTotalQuantity = previousQuantity + addedQuantity;
      const newAverageEntryPrice = round2(
        newTotalInvestedInr / newTotalQuantity
      );
      const newPositionRiskAtStopInr = round2(
        Math.max(0, newAverageEntryPrice - pos.stopLossPrice) * newTotalQuantity
      );
      const newPositionRiskPct =
        newAverageEntryPrice > 0
          ? round2(
              (Math.max(0, newAverageEntryPrice - pos.stopLossPrice) /
                newAverageEntryPrice) *
                100
            )
          : 0;

      const updatedRawPos = this.paperEngine.applyApprovedPositionAveraging({
        tradeId: pos.tradeId,
        addedPrice: execPrice,
        addedQuantity,
        newAverageEntryPrice,
        newTotalQuantity,
        newTotalInvestedInr,
        newRiskExposureInr: newPositionRiskAtStopInr,
        newRiskExposurePct: newPositionRiskPct,
        allowManualSlOnly: true,
        nowIso,
      });

      const origEntry = meta?.originalEntryPrice ?? previousEntryPrice;
      const origQty = meta?.originalQuantity ?? previousQuantity;
      const initInvested =
        meta?.initialInvestedInr ?? round2(origEntry * origQty);
      const newAveragedCapitalInr = round2(
        (meta?.averagedCapitalInr ?? 0) + addedInvestedInr
      );
      const remainingAllocationInr = round2(
        Math.max(0, maxCap - newTotalInvestedInr)
      );

      const txRecord: Phase22AveragingTransactionRecord = {
        transactionId: `P22-SUP-T${nextTranche}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
        tradeId: pos.tradeId,
        symbol: pos.symbol,
        timestampIso: nowIso,
        addedPrice: execPrice,
        addedQuantity,
        addedInvestedInr,
        previousEntryPrice,
        previousQuantity,
        previousInvestedInr,
        newAverageEntryPrice,
        newTotalQuantity,
        newTotalInvestedInr,
        remainingAllocationInr,
        stopLossPricePreserved: updatedRawPos.stopLossPrice,
        targetPricePreserved: updatedRawPos.targetPrice ?? 0,
        riskAtStopAfterInr: newPositionRiskAtStopInr,
      };

      const nextMeta: Phase15TradeMetadataRecord = {
        ...(meta ?? {
          sector: "UNCLASSIFIED",
          stopLossSource: "STRATEGY_STRUCTURAL_STOP" as const,
          targetSource: "STRATEGY_DEFINED_TARGET" as const,
        }),
        entryKind: "SUPPORT_TOUCH",
        manualSlOnly: true,
        originalEntryPrice: origEntry,
        originalQuantity: origQty,
        initialInvestedInr: initInvested,
        averagedCapitalInr: newAveragedCapitalInr,
        averagingCount: (meta?.averagingCount ?? 0) + 1,
        averagingHistory: [...(meta?.averagingHistory ?? []), txRecord],
        trancheCount: nextTranche,
        tranche1EntryPrice: t1Entry,
        tranche2EntryPrice: nextTranche === 2 ? execPrice : t2Entry,
        tranche3EntryPrice:
          nextTranche === 3 ? execPrice : meta?.tranche3EntryPrice ?? null,
        maxTotalCapitalCapInr: maxCap,
      };
      this.tradeMetaByTradeId.set(pos.tradeId, nextMeta);

      this.recordLifecycleEvent({
        signalId: pos.originatingSignalId,
        tradeId: pos.tradeId,
        symbol: pos.symbol,
        stage: "POSITION_MONITORED",
        detail: `SUPPORT_TOUCH Tranche ${nextTranche} auto-average (+₹${addedInvestedInr.toFixed(
          2
        )}) executed for ${pos.symbol}: Added ${addedQuantity} shares @ ₹${execPrice.toFixed(
          2
        )}. Avg Entry: ₹${newAverageEntryPrice.toFixed(
          2
        )}, Total Qty: ${newTotalQuantity}, Total Invested: ₹${newTotalInvestedInr.toFixed(
          2
        )} / ₹${maxCap.toFixed(2)}.`,
        metadata: { ...txRecord, tranche: nextTranche },
        nowIso,
      });

      this.persistState();
    }
  }

  public async processBreakoutSignalAutomaticallyAsync(
    candidate: Phase15BreakoutSignalCandidate,
    nowIso?: string
  ): Promise<
    ReturnType<
      AutomatedBreakoutPaperTradingEngine["processBreakoutSignalAutomatically"]
    >
  > {
    const referenceNowIso = nowIso ?? new Date().toISOString();
    const symbol = candidate.symbol.trim().toUpperCase();
    const signalId = candidate.signalId;
    const companyName = candidate.companyName ?? symbol;
    const sector = candidate.sector ?? "Unknown";
    const strategyName = candidate.strategyName ?? "AI_BREAKOUT_5M";
    const side = candidate.side ?? "LONG";
    const execPrice = round2(
      candidate.executionPrice ?? candidate.currentMarketPrice
    );

    if (typeof this.storage.createPaperTradeAtomic !== "function") {
      return {
        executed: false,
        stage: "SIGNAL_REJECTED",
        rejectionReason:
          "ATOMIC_STORAGE_UNAVAILABLE: createPaperTradeAtomic is required for fail-closed paper execution.",
        signalRecord: {
          signalId,
          symbol,
          companyName,
          strategyName,
          breakoutTriggerPrice: candidate.breakoutTriggerPrice,
          confirmationPrice: execPrice,
          confirmationTimestampIso: candidate.confirmationTimestampIso,
          calculatedStopLoss: null,
          stopLossSource: null,
          calculatedTarget: null,
          targetSource: null,
          calculatedQuantity: 0,
          currentStage: "SIGNAL_REJECTED",
          statusReason: "ATOMIC_STORAGE_UNAVAILABLE",
          tradeId: null,
          updatedAtIso: referenceNowIso,
        },
        openPosition: null,
      };
    }

    await this.syncPersistedControlStateAsync({ maxAgeMs: 1_000 });

    if (
      this.persistenceStatus === "MISSING_STATE" ||
      this.persistenceStatus === "READ_FAILED" ||
      this.persistenceStatus === "WRITE_FAILED" ||
      this.persistenceStatus === "CORRUPT_STATE" ||
      this.persistenceStatus === "INVALID_CONFIG"
    ) {
      return {
        executed: false,
        stage: "SIGNAL_REJECTED",
        rejectionReason: `PERSISTENCE_FAIL_CLOSED (${this.persistenceStatus}): Automatic paper entries blocked.`,
        signalRecord: {
          signalId,
          symbol,
          companyName,
          strategyName,
          breakoutTriggerPrice: candidate.breakoutTriggerPrice,
          confirmationPrice: execPrice,
          confirmationTimestampIso: candidate.confirmationTimestampIso,
          calculatedStopLoss: null,
          stopLossSource: null,
          calculatedTarget: null,
          targetSource: null,
          calculatedQuantity: 0,
          currentStage: "SIGNAL_REJECTED",
          statusReason: `PERSISTENCE_FAIL_CLOSED (${this.persistenceStatus})`,
          tradeId: null,
          updatedAtIso: referenceNowIso,
        },
        openPosition: null,
      };
    }

    if (!this.autoPaperTradingEnabled || this.entriesPaused) {
      return this.processBreakoutSignalAutomatically(candidate, nowIso);
    }

    const preRpcRuleErr = this.validateSignalCandidateRules(
      candidate,
      execPrice,
      referenceNowIso
    );
    if (preRpcRuleErr) {
      return this.processBreakoutSignalAutomatically(candidate, nowIso);
    }

    const slCalc = this.calculateAutomaticStopLoss({
      side,
      entryPrice: execPrice,
      structuralStopLoss: candidate.structuralStopLoss,
      supportZoneLow: candidate.supportZoneLow,
      consolidationLow: candidate.consolidationLow,
    });
    if (!slCalc.valid || slCalc.stopLossPrice === null || !slCalc.source) {
      return this.processBreakoutSignalAutomatically(candidate, nowIso);
    }

    const isSupportTouch = this.isSupportTouchCandidate(candidate);
    const tpCalc = this.calculateAutomaticTarget({
      side,
      entryPrice: execPrice,
      stopLossPrice: slCalc.stopLossPrice,
      strategyTargetPrice: candidate.strategyTargetPrice,
      allowDirectResistanceTarget: isSupportTouch,
    });
    if (tpCalc.adequateRiskReward !== true) {
      return this.processBreakoutSignalAutomatically(candidate, nowIso);
    }

    const sizing = this.calculateAutomaticPositionQuantity({
      symbol,
      sector,
      entryPrice: execPrice,
      stopLossPrice: slCalc.stopLossPrice,
      initialCapitalAllocationInr: isSupportTouch
        ? candidate.initialCapitalAllocationInr ??
          SUPPORT_TOUCH_TRANCHE1_CAPITAL_INR
        : candidate.initialCapitalAllocationInr,
    });
    if (sizing.quantity < 1) {
      return this.processBreakoutSignalAutomatically(candidate, nowIso);
    }

    // Evaluate centralized risk rules without creating a local position first
    const riskEval = this.riskEngine.evaluatePaperTradeEntryRisk({
      signalId,
      symbol,
      companyName,
      exchange: candidate.exchange ?? "NSE",
      sector,
      strategy: strategyName,
      side,
      entryPrice: execPrice,
      stopLossPrice: slCalc.stopLossPrice,
      targetPrice: tpCalc.targetPrice,
      quantity: sizing.quantity,
      dataFreshness: candidate.dataFreshness,
      dataAgeSeconds: candidate.dataAgeSeconds,
      signalTimestampIso: referenceNowIso,
      dataTimestampIso: this.resolveEffectiveDataTimestampIso(candidate),
    });
    if (!riskEval.allowed) {
      return this.processBreakoutSignalAutomatically(candidate, nowIso);
    }

    const tradeId = `P13-PAPER-${symbol}-${crypto
      .createHash("sha1")
      .update(`${signalId}:${symbol}:${referenceNowIso}`)
      .digest("hex")
      .slice(0, 8)
      .toUpperCase()}`;

    // Authoritative atomic DB creation BEFORE local materialization (fail-closed on timeout/error/invalid response)
    let rpcRes: { ok: boolean; reason?: string; tradeId?: string; version?: number } | null =
      null;
    try {
      rpcRes = await this.storage.createPaperTradeAtomic({
        userId: candidate.ownerUserId ?? null,
        tradeId,
        signalId,
        symbol,
        companyName,
        sector,
        strategy: strategyName,
        side,
        entryPrice: execPrice,
        stopLossPrice: slCalc.stopLossPrice,
        targetPrice: tpCalc.targetPrice,
        quantity: sizing.quantity,
        allocatedCapitalInr: round2(execPrice * sizing.quantity),
        riskAtStopInr: round2(
          Math.abs(execPrice - slCalc.stopLossPrice) * sizing.quantity
        ),
        dataFreshness: candidate.dataFreshness,
        maxSimultaneousPositions:
          this.riskEngine.getSettings().maxSimultaneousPositions ?? null,
        openedAtIso: referenceNowIso,
        metadata: {
          stopLossSource: slCalc.source,
          targetSource: tpCalc.source,
          entryKind: isSupportTouch
            ? "SUPPORT_TOUCH"
            : candidate.entryKind ?? null,
          manualSlOnly: isSupportTouch || candidate.manualSlOnly === true,
          impulseMoveVolumeRatio: candidate.impulseMoveVolumeRatio ?? null,
          consolidationBaseAvgVolume: candidate.consolidationBaseAvgVolume ?? null,
          ...(isSupportTouch
            ? {
                trancheCount: 1,
                tranche1EntryPrice: execPrice,
                maxTotalCapitalCapInr:
                  candidate.maxTotalCapitalAllocationInr ??
                  SUPPORT_TOUCH_MAX_TOTAL_CAPITAL_INR,
              }
            : {}),
        },
      });
    } catch (rpcErr) {
      rpcRes = {
        ok: false,
        reason: `ATOMIC_RPC_ERROR: ${
          rpcErr instanceof Error ? rpcErr.message : String(rpcErr)
        }`,
      };
    }

    if (!rpcRes || typeof rpcRes !== "object" || rpcRes.ok !== true) {
      // Handle database rejection/timeout without creating any local phantom trade,
      // while persisting the rejected signal record & lifecycle event for observability.
      const rejectionReason = rpcRes?.reason ?? "ATOMIC_RPC_REJECTED";
      this.recordLifecycleEvent({
        signalId,
        tradeId: null,
        symbol,
        stage: "RISK_REJECTED",
        detail: rejectionReason,
        metadata: {
          reason: rejectionReason,
          sl: slCalc.stopLossPrice,
          tp: tpCalc.targetPrice,
          qty: sizing.quantity,
        },
        nowIso: referenceNowIso,
      });
      const rejectedRecord: Phase15ActiveSignalRecord = {
        signalId,
        symbol,
        companyName,
        strategyName,
        breakoutTriggerPrice: candidate.breakoutTriggerPrice,
        confirmationPrice: execPrice,
        confirmationTimestampIso: candidate.confirmationTimestampIso,
        calculatedStopLoss: slCalc.stopLossPrice,
        stopLossSource: slCalc.source,
        calculatedTarget: tpCalc.targetPrice,
        targetSource: tpCalc.source,
        calculatedQuantity: 0,
        currentStage: "RISK_REJECTED",
        statusReason: rejectionReason,
        tradeId: null,
        updatedAtIso: referenceNowIso,
        impulseMoveVolumeRatio: candidate.impulseMoveVolumeRatio ?? null,
        consolidationBaseAvgVolume: candidate.consolidationBaseAvgVolume ?? null,
        aiConvictionScore: candidate.aiConvictionScore ?? null,
        strategy03Priority4hScore: candidate.strategy03Priority4hScore ?? null,
        breakoutSetupScore: candidate.breakoutSetupScore ?? null,
        fundamentalResearchScore: candidate.fundamentalResearchScore ?? null,
      };
      this.activeSignalsById.set(signalId, rejectedRecord);
      this.persistState();
      return {
        executed: false,
        stage: "RISK_REJECTED",
        rejectionReason,
        signalRecord: rejectedRecord,
        openPosition: null,
      };
    }

    const persistedTradeId = rpcRes.tradeId ?? tradeId;
    try {
      const localRes = this.processBreakoutSignalAutomatically(
        {
          ...candidate,
          preferredTradeId: persistedTradeId,
        } as Phase15BreakoutSignalCandidate,
        nowIso
      );
      if (localRes.executed && localRes.openPosition) {
        return localRes;
      }
    } catch {
      // Fall through to durable storage reconciliation below
    }

    // Reconcile durable DB state if post-RPC local materialization failed or rejected
    await this.hydrateFromDurableStorageAsync().catch(() => undefined);
    const reconciledPos =
      this.getSnapshot().openPaperPositions.find(
        (p) => p.tradeId === persistedTradeId || p.symbol === symbol
      ) ?? null;

    if (reconciledPos) {
      return {
        executed: true,
        stage: "POSITION_MONITORED",
        rejectionReason: null,
        signalRecord: {
          signalId,
          symbol,
          companyName,
          strategyName,
          breakoutTriggerPrice: candidate.breakoutTriggerPrice,
          confirmationPrice: execPrice,
          confirmationTimestampIso: candidate.confirmationTimestampIso,
          calculatedStopLoss: slCalc.stopLossPrice,
          stopLossSource: slCalc.source,
          calculatedTarget: tpCalc.targetPrice,
          targetSource: tpCalc.source,
          calculatedQuantity: reconciledPos.quantity,
          currentStage: "POSITION_MONITORED",
          statusReason: `Reconciled durable paper trade ${reconciledPos.tradeId} after post-RPC materialization fallback.`,
          tradeId: reconciledPos.tradeId,
          updatedAtIso: referenceNowIso,
          impulseMoveVolumeRatio: candidate.impulseMoveVolumeRatio ?? null,
          consolidationBaseAvgVolume: candidate.consolidationBaseAvgVolume ?? null,
        },
        openPosition: reconciledPos,
      };
    }

    return {
      executed: false,
      stage: "RISK_REJECTED",
      rejectionReason: `POST_RPC_MATERIALIZATION_RECONCILIATION_PENDING: Trade ${persistedTradeId} was persisted in Supabase; local state queued for sync.`,
      signalRecord: {
        signalId,
        symbol,
        companyName,
        strategyName,
        breakoutTriggerPrice: candidate.breakoutTriggerPrice,
        confirmationPrice: execPrice,
        confirmationTimestampIso: candidate.confirmationTimestampIso,
        calculatedStopLoss: slCalc.stopLossPrice,
        stopLossSource: slCalc.source,
        calculatedTarget: tpCalc.targetPrice,
        targetSource: tpCalc.source,
        calculatedQuantity: 0,
        currentStage: "RISK_REJECTED",
        statusReason: "POST_RPC_MATERIALIZATION_RECONCILIATION_PENDING",
        tradeId: persistedTradeId,
        updatedAtIso: referenceNowIso,
        impulseMoveVolumeRatio: candidate.impulseMoveVolumeRatio ?? null,
        consolidationBaseAvgVolume: candidate.consolidationBaseAvgVolume ?? null,
      },
      openPosition: null,
    };
  }

  public async closePaperPositionManuallyAsync(params: {
    tradeId: string;
    exitPrice?: number;
    reason?: string;
    nowIso?: string;
  }): Promise<Phase15ClosedTradeJournalRecord> {
    if (typeof this.storage.closePaperTradeAtomic === "function") {
      const pos = this.paperEngine
        .getOpenPositions()
        .find((p) => p.tradeId === params.tradeId);
      const exitPrice = params.exitPrice ?? pos?.currentPrice ?? 0;
      const reason = params.reason ?? "Manual exit from Paper Trading Desk";
      const journalId = `JRN-${params.tradeId}`;
      const closeMeta = this.tradeMetaByTradeId.get(params.tradeId);
      const rpcRes = await this.storage.closePaperTradeAtomic({
        userId: closeMeta?.ownerUserId ?? null,
        tradeId: params.tradeId,
        journalId,
        exitPrice,
        exitReason: reason,
        closedAtIso: params.nowIso ?? new Date().toISOString(),
      });
      if (!rpcRes.ok) {
        throw new Error(rpcRes.reason ?? "ATOMIC_CLOSURE_REJECTED");
      }
    }
    return this.closePaperPositionManually(params);
  }

  public processBreakoutSignalAutomatically(
    candidate: Phase15BreakoutSignalCandidate,
    referenceNowIso = candidate.confirmationTimestampIso || new Date().toISOString()
  ): {
    executed: boolean;
    stage: Phase15TradeLifecycleStage;
    rejectionReason: string | null;
    signalRecord: Phase15ActiveSignalRecord;
    openPosition: Phase15EnrichedOpenPosition | null;
  } {
    this.assertPaperOnlyInvariants();

    const signalId = (candidate.signalId || "").trim();
    const symbol = (candidate.symbol || "").trim().toUpperCase();
    const companyName = candidate.companyName ?? symbol;
    const strategyName = candidate.strategyName ?? "AI Breakout 4H Automated";
    const side = candidate.side ?? "LONG";
    const sector = (candidate.sector || "UNCLASSIFIED").trim().toUpperCase();
    const execPrice = round2(
      candidate.executionPrice ?? candidate.currentMarketPrice
    );

    if (!signalId || !symbol) {
      throw new Error("INVALID_SIGNAL_PAYLOAD: signalId and symbol are required.");
    }

    if (this.inFlightSignalLocks.has(signalId)) {
      throw new Error(
        `CONCURRENT_SIGNAL_LOCK: Signal ${signalId} is already being processed.`
      );
    }

    this.inFlightSignalLocks.add(signalId);
    try {
      this.lastScanTimeIso = referenceNowIso;

      // Stage 1: SIGNAL_DETECTED
      this.recordLifecycleEvent({
        signalId,
        tradeId: null,
        symbol,
        stage: "SIGNAL_DETECTED",
        detail: `Breakout candidate detected for ${symbol} (${strategyName}) at ₹${execPrice} (Trigger: ₹${candidate.breakoutTriggerPrice}).`,
        metadata: {
          breakoutTriggerPrice: candidate.breakoutTriggerPrice,
          currentMarketPrice: candidate.currentMarketPrice,
          confirmationTimestampIso: candidate.confirmationTimestampIso,
          impulseMoveVolumeRatio: candidate.impulseMoveVolumeRatio ?? null,
          consolidationBaseAvgVolume: candidate.consolidationBaseAvgVolume ?? null,
        },
        nowIso: referenceNowIso,
      });

      const failSignal = (
        stage: "SIGNAL_REJECTED" | "RISK_REJECTED",
        reason: string,
        sl: number | null = null,
        slSource: Phase15StopLossSource | null = null,
        tp: number | null = null,
        tpSource: Phase15TargetSource | null = null,
        qty = 0
      ) => {
        this.recordLifecycleEvent({
          signalId,
          tradeId: null,
          symbol,
          stage,
          detail: reason,
          metadata: { reason, sl, tp, qty },
          nowIso: referenceNowIso,
        });

        const rec: Phase15ActiveSignalRecord = {
          signalId,
          symbol,
          companyName,
          strategyName,
          breakoutTriggerPrice: candidate.breakoutTriggerPrice,
          confirmationPrice: execPrice,
          confirmationTimestampIso: candidate.confirmationTimestampIso,
          calculatedStopLoss: sl,
          stopLossSource: slSource,
          calculatedTarget: tp,
          targetSource: tpSource,
          calculatedQuantity: qty,
          currentStage: stage,
          statusReason: reason,
          tradeId: null,
          updatedAtIso: referenceNowIso,
          impulseMoveVolumeRatio: candidate.impulseMoveVolumeRatio ?? null,
          consolidationBaseAvgVolume: candidate.consolidationBaseAvgVolume ?? null,
          aiConvictionScore: candidate.aiConvictionScore ?? null,
          strategy03Priority4hScore: candidate.strategy03Priority4hScore ?? null,
          breakoutSetupScore: candidate.breakoutSetupScore ?? null,
          fundamentalResearchScore: candidate.fundamentalResearchScore ?? null,
        };
        this.activeSignalsById.set(signalId, rec);
        this.persistState();
        return {
          executed: false,
          stage,
          rejectionReason: reason,
          signalRecord: rec,
          openPosition: null,
        };
      };

      const asyncWriteErr = this.storage.getLastWriteError?.();
      if (
        asyncWriteErr ||
        this.persistenceStatus === "READ_FAILED" ||
        this.persistenceStatus === "WRITE_FAILED" ||
        this.persistenceStatus === "CORRUPT_STATE" ||
        this.persistenceStatus === "INVALID_CONFIG"
      ) {
        if (asyncWriteErr) {
          this.persistenceStatus = "WRITE_FAILED";
          this.persistenceError = asyncWriteErr;
        }
        return failSignal(
          "SIGNAL_REJECTED",
          `PERSISTENCE_FAIL_CLOSED (${this.persistenceStatus}): Automatic paper entries blocked until durable storage is healthy.`
        );
      }

      // Check engine automation toggle & pause controls
      if (!this.autoPaperTradingEnabled) {
        return failSignal(
          "SIGNAL_REJECTED",
          "AUTO_PAPER_TRADING_STOPPED: Automated paper trading is currently OFF."
        );
      }
      if (this.entriesPaused) {
        return failSignal(
          "SIGNAL_REJECTED",
          "NEW_ENTRIES_PAUSED: Operator paused new paper entries."
        );
      }

      const ruleRejection = this.validateSignalCandidateRules(
        candidate,
        execPrice,
        referenceNowIso
      );
      if (ruleRejection) {
        return failSignal("SIGNAL_REJECTED", ruleRejection);
      }

      // Section 3: Automatic Stop Loss Calculation
      const slCalc = this.calculateAutomaticStopLoss({
        side,
        entryPrice: execPrice,
        structuralStopLoss: candidate.structuralStopLoss,
        supportZoneLow: candidate.supportZoneLow,
        consolidationLow: candidate.consolidationLow,
      });

      if (!slCalc.valid || slCalc.stopLossPrice === null || slCalc.source === null) {
        return failSignal(
          "SIGNAL_REJECTED",
          slCalc.rejectionReason ?? "MISSING_OR_INVALID_STOP_LOSS"
        );
      }

      // 3. Overextension / Excessive Risk Distance Gate (default max 10.0% risk distance from entry to SL)
      const riskDistancePct = round2(
        (Math.abs(execPrice - slCalc.stopLossPrice) / execPrice) * 100
      );
      const maxAllowedRiskDistancePct =
        candidate.maxAllowedRiskDistancePct ?? 10.0;
      if (riskDistancePct > maxAllowedRiskDistancePct) {
        return failSignal(
          "SIGNAL_REJECTED",
          `EXCESSIVE_RISK_DISTANCE: Stop-loss distance ${riskDistancePct.toFixed(2)}% exceeds maximum allowed ${maxAllowedRiskDistancePct.toFixed(2)}% (overextended entry).`,
          slCalc.stopLossPrice,
          slCalc.source
        );
      }

      // Section 4: Automatic Target Calculation (1. Strategy target -> 2. 1:2 Risk/Reward fallback)
      const isSupportTouch = this.isSupportTouchCandidate(candidate);
      const tpCalc = this.calculateAutomaticTarget({
        side,
        entryPrice: execPrice,
        stopLossPrice: slCalc.stopLossPrice,
        strategyTargetPrice: candidate.strategyTargetPrice,
        allowDirectResistanceTarget: isSupportTouch,
      });
      if (tpCalc.adequateRiskReward !== true) {
        const rrReason =
          tpCalc.rejectionReason ??
          `INADEQUATE_RISK_REWARD: Calculated R:R 1:${tpCalc.riskRewardRatio} is below minimum 1:1.5.`;
        this.recordLifecycleEvent({
          signalId,
          tradeId: null,
          symbol,
          stage: "SIGNAL_REJECTED",
          detail: `${rrReason} (Entry ₹${execPrice}, SL ₹${slCalc.stopLossPrice}, Target ₹${tpCalc.targetPrice}, R:R 1:${tpCalc.riskRewardRatio})`,
          metadata: {
            entryPrice: execPrice,
            stopLossPrice: slCalc.stopLossPrice,
            targetPrice: tpCalc.targetPrice,
            riskRewardRatio: tpCalc.riskRewardRatio,
          },
          nowIso: referenceNowIso,
        });
        return failSignal(
          "SIGNAL_REJECTED",
          rrReason,
          slCalc.stopLossPrice,
          slCalc.source
        );
      }

      // Stage 2: SIGNAL_VALIDATED
      this.recordLifecycleEvent({
        signalId,
        tradeId: null,
        symbol,
        stage: "SIGNAL_VALIDATED",
        detail: `Validated breakout confirmation for ${symbol}: Entry ₹${execPrice}, Auto SL ₹${slCalc.stopLossPrice} (${slCalc.source}), Auto Target ₹${tpCalc.targetPrice} (${tpCalc.source}, R:R 1:${tpCalc.riskRewardRatio}).`,
        metadata: {
          entryPrice: execPrice,
          stopLossPrice: slCalc.stopLossPrice,
          stopLossSource: slCalc.source,
          targetPrice: tpCalc.targetPrice,
          targetSource: tpCalc.source,
        },
        nowIso: referenceNowIso,
      });

      // Section 5: Automatic Position Sizing
      const sizing = this.calculateAutomaticPositionQuantity({
        symbol,
        sector,
        entryPrice: execPrice,
        stopLossPrice: slCalc.stopLossPrice,
        initialCapitalAllocationInr: isSupportTouch
          ? candidate.initialCapitalAllocationInr ??
            SUPPORT_TOUCH_TRANCHE1_CAPITAL_INR
          : candidate.initialCapitalAllocationInr,
      });

      // Stage 3: RISK_CHECK via Phase 14 CentralizedRiskManagementEngine
      // If sizing.quantity === 0 (because a cap was already reached), pass quantity=1 to evaluatePaperTradeEntryRisk so the centralized risk engine records the exact cap rejection reason!
      const requestedQtyForRiskEval = Math.max(1, sizing.quantity);
      const riskEval = this.riskEngine.evaluatePaperTradeEntryRisk({
        signalId,
        symbol,
        companyName,
        exchange: candidate.exchange ?? "NSE",
        sector,
        strategy: strategyName,
        side,
        entryPrice: execPrice,
        stopLossPrice: slCalc.stopLossPrice,
        manualSlOnly: isSupportTouch || candidate.manualSlOnly === true,
        targetPrice: tpCalc.targetPrice,
        quantity: requestedQtyForRiskEval,
        dataFreshness: candidate.dataFreshness,
        dataAgeSeconds: candidate.dataAgeSeconds,
        signalTimestampIso: referenceNowIso,
        dataTimestampIso: this.resolveEffectiveDataTimestampIso(candidate),
      });

      this.recordLifecycleEvent({
        signalId,
        tradeId: null,
        symbol,
        stage: "RISK_CHECK",
        detail: riskEval.allowed
          ? `Phase 14 Centralized Risk Check PASSED: Qty ${sizing.quantity}, Risk-at-stop ₹${riskEval.proposedTradeRiskAtStopInr}, Exposure ₹${riskEval.proposedTradeExposureInr}.`
          : `Phase 14 Centralized Risk Check REJECTED [${riskEval.rejectionCode}]: ${riskEval.rejectionReason}`,
        metadata: {
          allowed: riskEval.allowed,
          rejectionCode: riskEval.rejectionCode,
          proposedTradeRiskAtStopInr: riskEval.proposedTradeRiskAtStopInr,
          proposedTradeExposureInr: riskEval.proposedTradeExposureInr,
          auditEventId: riskEval.auditEventId,
        },
        nowIso: referenceNowIso,
      });

      if (!riskEval.allowed || sizing.quantity < 1) {
        return failSignal(
          "RISK_REJECTED",
          riskEval.rejectionReason ??
            `RISK_LIMIT_REACHED: Position sizing constrained to 0 by ${sizing.limitingFactor}.`,
          slCalc.stopLossPrice,
          slCalc.source,
          tpCalc.targetPrice,
          tpCalc.source,
          0
        );
      }

      // Stage 4: PAPER_ENTRY_EXECUTED
      const execResult = this.riskEngine.validateAndExecutePaperTrade({
        preferredTradeId: (candidate as { preferredTradeId?: string })
          .preferredTradeId,
        signalId,
        symbol,
        companyName,
        exchange: candidate.exchange ?? "NSE",
        sector,
        strategy: strategyName,
        side,
        entryPrice: execPrice,
        stopLossPrice: slCalc.stopLossPrice,
        manualSlOnly: isSupportTouch || candidate.manualSlOnly === true,
        targetPrice: tpCalc.targetPrice,
        quantity: sizing.quantity,
        dataFreshness: candidate.dataFreshness,
        dataAgeSeconds: candidate.dataAgeSeconds,
        signalTimestampIso: referenceNowIso,
        dataTimestampIso: this.resolveEffectiveDataTimestampIso(candidate),
      });

      if (!execResult.position) {
        return failSignal(
          "RISK_REJECTED",
          execResult.evaluation.rejectionReason ?? "Risk check blocked execution.",
          slCalc.stopLossPrice,
          slCalc.source,
          tpCalc.targetPrice,
          tpCalc.source,
          0
        );
      }

      const pos = execResult.position;
      const isManualSlOnly = isSupportTouch || candidate.manualSlOnly === true;
      if (isManualSlOnly) {
        this.paperEngine.setPositionManualSlOnly(pos.tradeId, true);
      }
      this.tradeMetaByTradeId.set(pos.tradeId, {
        ownerUserId: candidate.ownerUserId ?? null,
        sector,
        stopLossSource: slCalc.source,
        targetSource: tpCalc.source,
        originalEntryPrice: pos.entryPrice,
        originalQuantity: pos.quantity,
        initialInvestedInr: pos.allocatedCapitalInr,
        averagedCapitalInr: 0,
        averagingCount: 0,
        averagingHistory: [],
        breakoutTriggerPrice: candidate.breakoutTriggerPrice,
        consolidationLow: candidate.consolidationLow ?? null,
        consolidationHigh: candidate.consolidationHigh ?? null,
        breakoutTimestampIso: candidate.confirmationTimestampIso,
        entryPriceSource:
          candidate.entryPriceSource ??
          (typeof candidate.executionPrice === "number"
            ? "COMPLETED_BREAKOUT_CANDLE_CLOSE"
            : "MARKET_PRICE"),
        entryKind: isSupportTouch
          ? "SUPPORT_TOUCH"
          : candidate.entryKind ?? null,
        manualSlOnly: isManualSlOnly,
        impulseMoveVolumeRatio: candidate.impulseMoveVolumeRatio ?? null,
        consolidationBaseAvgVolume: candidate.consolidationBaseAvgVolume ?? null,
        ...(isSupportTouch
          ? {
              trancheCount: 1,
              tranche1EntryPrice: pos.entryPrice,
              tranche2EntryPrice: null,
              tranche3EntryPrice: null,
              maxTotalCapitalCapInr:
                candidate.maxTotalCapitalAllocationInr ??
                SUPPORT_TOUCH_MAX_TOTAL_CAPITAL_INR,
            }
          : {}),
      });

      this.recordLifecycleEvent({
        signalId,
        tradeId: pos.tradeId,
        symbol,
        stage: "PAPER_ENTRY_EXECUTED",
        detail: `Opened internal paper position ${pos.tradeId} for ${symbol}: ${pos.quantity} shares @ ₹${pos.entryPrice.toFixed(2)}, SL ₹${pos.stopLossPrice.toFixed(2)}, Target ₹${(pos.targetPrice ?? tpCalc.targetPrice).toFixed(2)}.`,
        metadata: {
          tradeId: pos.tradeId,
          entryPrice: pos.entryPrice,
          quantity: pos.quantity,
          stopLossPrice: pos.stopLossPrice,
          targetPrice: pos.targetPrice,
          impulseMoveVolumeRatio: candidate.impulseMoveVolumeRatio ?? null,
          consolidationBaseAvgVolume: candidate.consolidationBaseAvgVolume ?? null,
        },
        nowIso: referenceNowIso,
      });

      // Stage 5: POSITION_MONITORED
      this.recordLifecycleEvent({
        signalId,
        tradeId: pos.tradeId,
        symbol,
        stage: "POSITION_MONITORED",
        detail: `Position ${pos.tradeId} (${symbol}) entered active real-time price, SL, and Target monitoring.`,
        metadata: { tradeId: pos.tradeId },
        nowIso: referenceNowIso,
      });

      const signalRecord: Phase15ActiveSignalRecord = {
        signalId,
        symbol,
        companyName,
        strategyName,
        breakoutTriggerPrice: candidate.breakoutTriggerPrice,
        confirmationPrice: execPrice,
        confirmationTimestampIso: candidate.confirmationTimestampIso,
        calculatedStopLoss: slCalc.stopLossPrice,
        stopLossSource: slCalc.source,
        calculatedTarget: tpCalc.targetPrice,
        targetSource: tpCalc.source,
        calculatedQuantity: pos.quantity,
        currentStage: "POSITION_MONITORED",
        statusReason: `Active paper trade ${pos.tradeId} opened and monitored.`,
        tradeId: pos.tradeId,
        updatedAtIso: referenceNowIso,
        impulseMoveVolumeRatio: candidate.impulseMoveVolumeRatio ?? null,
        consolidationBaseAvgVolume: candidate.consolidationBaseAvgVolume ?? null,
        aiConvictionScore: candidate.aiConvictionScore ?? null,
        strategy03Priority4hScore: candidate.strategy03Priority4hScore ?? null,
        breakoutSetupScore: candidate.breakoutSetupScore ?? null,
        fundamentalResearchScore: candidate.fundamentalResearchScore ?? null,
      };
      this.activeSignalsById.set(signalId, signalRecord);

      this.persistState();
      const enriched = this.enrichOpenPosition(pos);
      const overview = this.paperEngine.getAccountOverview();
      this.enqueuePaperTelegramAlert({
        dedupKey: `OPEN::${pos.tradeId}`,
        tradeId: pos.tradeId,
        symbol: pos.symbol,
        companyName: pos.companyName,
        eventType: "PAPER_TRADE_OPENED",
        messageText: formatPaperTradeOpenedTelegramMessage({
          position: enriched,
          paperAccountBalanceInr: overview.paperAccountBalanceInr,
          signalLabel: "CONFIRMED BREAKOUT",
        }),
        nowIso: referenceNowIso,
      });

      return {
        executed: true,
        stage: "POSITION_MONITORED",
        rejectionReason: null,
        signalRecord,
        openPosition: enriched,
      };
    } finally {
      this.inFlightSignalLocks.delete(signalId);
    }
  }

  /**
   * Section 6 — Continuously monitors open paper positions on market price/candle updates
   * and completes the lifecycle when an exit condition triggers:
   * SL_TARGET_OR_EXIT_SIGNAL -> PAPER_EXIT_EXECUTED -> PNL_FINALIZED -> JOURNAL_SAVED
   */
  public async monitorPositionMarketUpdateAsync(params: {
    symbol: string;
    price?: number | null;
    candle?: {
      timestampIso: string;
      open: number;
      high: number;
      low: number;
      close: number;
      isComplete?: boolean;
    } | null;
    timestampIso?: string;
    referenceNowIso?: string;
    strategyExitSignal?: boolean;
    strategyExitReason?: string;
    sessionExitRequired?: boolean;
    exchange?: string;
    provider?: string;
    isRealtimeFeed?: boolean;
    exchangeDataDelayedByMinutes?: number | null;
    canonicalStatus?: "LIVE" | "DELAYED" | "STALE" | "UNAVAILABLE";
  }): Promise<{
    openPositions: Phase15EnrichedOpenPosition[];
    newlyClosedJournals: Phase15ClosedTradeJournalRecord[];
  }> {
    const symbol = normalizeNseSymbol(params.symbol);
    const referenceNowIso = params.referenceNowIso ?? new Date().toISOString();
    const referenceNowMs = Date.parse(referenceNowIso);
    const effectiveNowMs = Number.isFinite(referenceNowMs)
      ? referenceNowMs
      : Date.now();
    const openForSymbol = this.paperEngine
      .getOpenPositions()
      .filter((p) => normalizeNseSymbol(p.symbol) === symbol);

    let blockedLegacyPosition = false;
    let hasNonLegacyPosition = false;

    for (const pos of openForSymbol) {
      const ownership = this.classifyPositionOwnership(pos.tradeId);
      if (ownership === "LEGACY_NULL_OWNER") {
        const freshness = this.validateLegacyMarketDataFreshness(
          pos,
          params,
          effectiveNowMs
        );
        if (!freshness.valid) {
          blockedLegacyPosition = true;
          this.recordLegacyMonitorDiagnostic({
            tradeId: pos.tradeId,
            symbol: pos.symbol,
            originatingSignalId: pos.originatingSignalId,
            status: freshness.status,
            reason: freshness.reason,
            nowIso: new Date(effectiveNowMs).toISOString(),
          });
          continue;
        }
      } else {
        hasNonLegacyPosition = true;
      }

      if (typeof this.storage.closePaperTradeAtomic !== "function") {
        continue;
      }

      const nowIso =
        params.referenceNowIso ??
        params.candle?.timestampIso ??
        params.timestampIso ??
        new Date(effectiveNowMs).toISOString();

      const monitorMeta = this.tradeMetaByTradeId.get(pos.tradeId);
      const isManualSlOnly =
        pos.manualSlOnly === false || monitorMeta?.manualSlOnly === false
          ? false
          : pos.manualSlOnly === true ||
            monitorMeta?.manualSlOnly === true ||
            this.isSupportTouchPosition(pos, monitorMeta);

      let triggeredExitPrice: number | null = null;
      let triggeredExitReason: string | null = null;

      if (params.candle) {
        const { low, high, close } = params.candle;
        if (pos.side === "LONG") {
          if (!isManualSlOnly && low <= pos.stopLossPrice) {
            triggeredExitPrice = pos.stopLossPrice;
            triggeredExitReason = "STOP_LOSS_HIT";
          } else if (
            pos.targetPrice !== null &&
            high >= pos.targetPrice
          ) {
            triggeredExitPrice = pos.targetPrice;
            triggeredExitReason = "TARGET_HIT";
          } else if (params.strategyExitSignal || params.sessionExitRequired) {
            triggeredExitPrice = close;
            triggeredExitReason = params.sessionExitRequired
              ? "Market/session close exit rule triggered"
              : params.strategyExitReason ?? "STRATEGY_EXIT_SIGNAL";
          }
        } else {
          if (!isManualSlOnly && high >= pos.stopLossPrice) {
            triggeredExitPrice = pos.stopLossPrice;
            triggeredExitReason = "STOP_LOSS_HIT";
          } else if (
            pos.targetPrice !== null &&
            low <= pos.targetPrice
          ) {
            triggeredExitPrice = pos.targetPrice;
            triggeredExitReason = "TARGET_HIT";
          } else if (params.strategyExitSignal || params.sessionExitRequired) {
            triggeredExitPrice = close;
            triggeredExitReason = params.sessionExitRequired
              ? "Market/session close exit rule triggered"
              : params.strategyExitReason ?? "STRATEGY_EXIT_SIGNAL";
          }
        }
      } else if (
        typeof params.price === "number" &&
        Number.isFinite(params.price) &&
        params.price > 0
      ) {
        const px = params.price;
        if (pos.side === "LONG") {
          if (!isManualSlOnly && px <= pos.stopLossPrice) {
            triggeredExitPrice = px;
            triggeredExitReason = "STOP_LOSS_HIT";
          } else if (pos.targetPrice !== null && px >= pos.targetPrice) {
            triggeredExitPrice = px;
            triggeredExitReason = "TARGET_HIT";
          } else if (params.strategyExitSignal || params.sessionExitRequired) {
            triggeredExitPrice = px;
            triggeredExitReason = params.sessionExitRequired
              ? "Market/session close exit rule triggered"
              : params.strategyExitReason ?? "STRATEGY_EXIT_SIGNAL";
          }
        } else {
          if (!isManualSlOnly && px >= pos.stopLossPrice) {
            triggeredExitPrice = px;
            triggeredExitReason = "STOP_LOSS_HIT";
          } else if (pos.targetPrice !== null && px <= pos.targetPrice) {
            triggeredExitPrice = px;
            triggeredExitReason = "TARGET_HIT";
          } else if (params.strategyExitSignal || params.sessionExitRequired) {
            triggeredExitPrice = px;
            triggeredExitReason = params.sessionExitRequired
              ? "Market/session close exit rule triggered"
              : params.strategyExitReason ?? "STRATEGY_EXIT_SIGNAL";
          }
        }
      }

      if (triggeredExitPrice !== null && triggeredExitReason !== null) {
        const rpcRes =
          ownership === "LEGACY_NULL_OWNER" &&
          typeof this.storage.closeLegacyNullOwnerPaperTradeAtomic === "function"
            ? await this.storage.closeLegacyNullOwnerPaperTradeAtomic({
                tradeId: pos.tradeId,
                journalId: `JRN-${pos.tradeId}`,
                exitPrice: triggeredExitPrice,
                exitReason: triggeredExitReason,
                operatorActor: "SERVER_SL_TP_MONITOR",
                closedAtIso: nowIso,
              })
            : await this.storage.closePaperTradeAtomic({
                userId: monitorMeta?.ownerUserId ?? null,
                tradeId: pos.tradeId,
                journalId: `JRN-${pos.tradeId}`,
                exitPrice: triggeredExitPrice,
                exitReason: triggeredExitReason,
                closedAtIso: nowIso,
              });
        if (!rpcRes.ok) {
          throw new Error(rpcRes.reason ?? "ATOMIC_SL_TP_CLOSURE_REJECTED");
        }
      }
    }

    const quotePrice =
      typeof params.price === "number" &&
      Number.isFinite(params.price) &&
      params.price > 0
        ? params.price
        : params.candle &&
            Number.isFinite(params.candle.close) &&
            params.candle.close > 0
          ? params.candle.close
          : null;

    if (blockedLegacyPosition && !hasNonLegacyPosition) {
      if (quotePrice !== null) {
        this.paperEngine.syncMarketPriceSnapshot({
          symbol,
          price: quotePrice,
          timestampIso:
            params.timestampIso ??
            params.candle?.timestampIso ??
            new Date(effectiveNowMs).toISOString(),
          freshness: "DATA_STALE",
        });
      }
      return {
        openPositions: this.getEnrichedOpenPositions(),
        newlyClosedJournals: [],
      };
    }

    const result = this.monitorPositionMarketUpdate(params);
    await this.syncPersistedControlStateAsync({ maxAgeMs: 5_000 });
    return result;
  }

  public monitorPositionMarketUpdate(params: {
    symbol: string;
    price?: number | null;
    candle?: {
      timestampIso: string;
      open: number;
      high: number;
      low: number;
      close: number;
      isComplete?: boolean;
    } | null;
    timestampIso?: string;
    referenceNowIso?: string;
    strategyExitSignal?: boolean;
    strategyExitReason?: string;
    sessionExitRequired?: boolean;
  }): {
    openPositions: Phase15EnrichedOpenPosition[];
    newlyClosedJournals: Phase15ClosedTradeJournalRecord[];
  } {
    this.assertPaperOnlyInvariants();
    const nowIso =
      params.referenceNowIso ??
      params.candle?.timestampIso ??
      params.timestampIso ??
      new Date().toISOString();

    const symbol = normalizeNseSymbol(params.symbol);
    const openBeforeIds = new Set(
      this.paperEngine
        .getOpenPositions()
        .filter((p) => normalizeNseSymbol(p.symbol) === symbol)
        .map((p) => p.tradeId)
    );

    const exitSig = Boolean(params.strategyExitSignal || params.sessionExitRequired);
    const exitReasonText = params.sessionExitRequired
      ? "Market/session close exit rule triggered"
      : params.strategyExitReason;

    const updatedRaw = this.paperEngine.processMarketPriceUpdate({
      symbol,
      price: params.price,
      candle: params.candle,
      timestampIso: params.timestampIso,
      referenceNowIso: nowIso,
      strategyExitSignal: exitSig,
      strategyExitReason: exitReasonText,
    });

    const autoAvgQuotePrice =
      typeof params.price === "number" &&
      Number.isFinite(params.price) &&
      params.price > 0
        ? params.price
        : params.candle &&
            Number.isFinite(params.candle.close) &&
            params.candle.close > 0
          ? params.candle.close
          : null;
    if (
      autoAvgQuotePrice !== null &&
      updatedRaw.some((p) => p.status === "OPEN" && p.dataFreshness === "FRESH")
    ) {
      this.evaluateSupportTouchAutoAveraging(symbol, autoAvgQuotePrice, nowIso);
    }

    const quotePrice =
      typeof params.price === "number" &&
      Number.isFinite(params.price) &&
      params.price > 0
        ? params.price
        : params.candle &&
            Number.isFinite(params.candle.close) &&
            params.candle.close > 0
          ? params.candle.close
          : null;
    if (
      quotePrice !== null &&
      updatedRaw.some((p) => p.status === "OPEN" && p.dataFreshness !== "FRESH")
    ) {
      this.paperEngine.syncMarketPriceSnapshot({
        symbol,
        price: quotePrice,
        timestampIso:
          params.timestampIso ?? params.candle?.timestampIso ?? nowIso,
      });
    }

    const newlyClosedJournals: Phase15ClosedTradeJournalRecord[] = [];
    for (const pos of updatedRaw) {
      if (openBeforeIds.has(pos.tradeId) && pos.status === "CLOSED") {
        const journal = this.finalizeClosedPositionLifecycle(pos.tradeId, nowIso);
        if (journal) {
          newlyClosedJournals.push(journal);
        }
      }
    }

    this.persistState({ preserveRemoteControlFlags: true });
    return {
      openPositions: this.getEnrichedOpenPositions(),
      newlyClosedJournals,
    };
  }

  private finalizeClosedPositionLifecycle(
    tradeId: string,
    nowIso: string,
    exitReasonOverride?: string
  ): Phase15ClosedTradeJournalRecord | null {
    // Ensure exit lifecycle is recorded exactly once per tradeId
    const existingJournal = this.closedJournalsByTradeId.get(tradeId);
    if (existingJournal) {
      return existingJournal;
    }

    const pos = this.paperEngine.getPositionById(tradeId);
    if (!pos || pos.status !== "CLOSED") return null;

    const meta = this.tradeMetaByTradeId.get(tradeId) ?? {
      sector: "UNCLASSIFIED",
      stopLossSource: "STRATEGY_STRUCTURAL_STOP" as const,
      targetSource: "DEFAULT_1_TO_2_RISK_REWARD" as const,
    };

    const exitPrice = pos.exitPrice ?? pos.lastReliablePrice;
    const realizedPnlInr = pos.realizedPnlInr ?? 0;
    const realizedPnlPct = pos.realizedPnlPct ?? 0;
    const exitReason = exitReasonOverride ?? pos.exitReason ?? "MANUAL_CLOSE";

    // Stage 6: SL_TARGET_OR_EXIT_SIGNAL
    this.recordLifecycleEvent({
      signalId: pos.originatingSignalId,
      tradeId: pos.tradeId,
      symbol: pos.symbol,
      stage: "SL_TARGET_OR_EXIT_SIGNAL",
      detail: `Exit trigger ${exitReason} detected for ${pos.symbol} at ₹${exitPrice.toFixed(2)}.`,
      metadata: { exitReason, exitPrice },
      nowIso,
    });

    // Stage 7: PAPER_EXIT_EXECUTED
    this.recordLifecycleEvent({
      signalId: pos.originatingSignalId,
      tradeId: pos.tradeId,
      symbol: pos.symbol,
      stage: "PAPER_EXIT_EXECUTED",
      detail: `Simulated paper exit executed for ${pos.tradeId} (${pos.symbol}): ${pos.quantity} shares closed @ ₹${exitPrice.toFixed(2)}.`,
      metadata: { tradeId: pos.tradeId, exitPrice, quantity: pos.quantity },
      nowIso,
    });

    // Stage 8: PNL_FINALIZED
    this.recordLifecycleEvent({
      signalId: pos.originatingSignalId,
      tradeId: pos.tradeId,
      symbol: pos.symbol,
      stage: "PNL_FINALIZED",
      detail: `Finalized Realized P&L for ${pos.symbol}: ${realizedPnlInr >= 0 ? "+" : ""}₹${realizedPnlInr.toFixed(2)} (${realizedPnlPct >= 0 ? "+" : ""}${realizedPnlPct.toFixed(2)}%).`,
      metadata: { realizedPnlInr, realizedPnlPct },
      nowIso,
    });

    const outcome: Phase15ClosedTradeJournalRecord["outcome"] =
      realizedPnlInr > 0 ? "WIN" : realizedPnlInr < 0 ? "LOSS" : "BREAKEVEN";

    const origEntry = meta.originalEntryPrice ?? pos.entryPrice;
    const origQty = meta.originalQuantity ?? pos.quantity;
    const initInv = meta.initialInvestedInr ?? round2(origEntry * origQty);
    const avgCap = meta.averagedCapitalInr ?? 0;

    const journal: Phase15ClosedTradeJournalRecord = {
      journalId: `P15-JRN-${pos.tradeId}`,
      tradeId: pos.tradeId,
      signalId: pos.originatingSignalId,
      symbol: pos.symbol,
      companyName: pos.companyName,
      sector: meta.sector,
      strategy: pos.strategy,
      side: pos.side,
      entryPrice: pos.entryPrice,
      exitPrice,
      stopLossPrice: pos.stopLossPrice,
      stopLossSource: meta.stopLossSource,
      targetPrice: pos.targetPrice ?? round2(pos.entryPrice + Math.abs(pos.entryPrice - pos.stopLossPrice) * 2),
      targetSource: meta.targetSource,
      quantity: pos.quantity,
      allocatedCapitalInr: pos.allocatedCapitalInr,
      realizedPnlInr,
      realizedPnlPct,
      outcome,
      exitReason,
      canonicalExitReasonLabel: mapToPhase22CanonicalDeskExitReason(exitReason),
      openedAtIso: pos.entryTimestampIso,
      closedAtIso: pos.exitTimestampIso ?? nowIso,
      durationSeconds: pos.durationSeconds,
      lifecycleCompleted: true,
      originalEntryPrice: origEntry,
      originalQuantity: origQty,
      initialInvestedInr: initInv,
      averagedCapitalInr: avgCap,
      totalInvestedInr: pos.allocatedCapitalInr,
      averageEntryPrice: pos.entryPrice,
      averagingCount: meta.averagingCount ?? 0,
      averagingHistory: [...(meta.averagingHistory ?? [])],
      breakoutTriggerPrice: meta.breakoutTriggerPrice ?? null,
      consolidationLow: meta.consolidationLow ?? null,
      consolidationHigh: meta.consolidationHigh ?? null,
      breakoutTimestampIso: meta.breakoutTimestampIso ?? null,
      entryPriceSource: meta.entryPriceSource ?? null,
      ownerUserId: meta.ownerUserId ?? null,
    };

    this.closedJournalsByTradeId.set(pos.tradeId, journal);

    // Stage 9: JOURNAL_SAVED
    this.recordLifecycleEvent({
      signalId: pos.originatingSignalId,
      tradeId: pos.tradeId,
      symbol: pos.symbol,
      stage: "JOURNAL_SAVED",
      detail: `Immutable trade journal ${journal.journalId} saved for ${pos.symbol}.`,
      metadata: { journalId: journal.journalId, outcome },
      nowIso,
    });

    const sigRec = this.activeSignalsById.get(pos.originatingSignalId);
    if (sigRec) {
      sigRec.currentStage = "JOURNAL_SAVED";
      sigRec.statusReason = `Trade closed (${exitReason}) with Realized P&L ₹${realizedPnlInr.toFixed(2)}.`;
      sigRec.updatedAtIso = nowIso;
    }

    const overview = this.paperEngine.getAccountOverview();
    const formattedClose = formatPaperTradeClosedTelegramMessage({
      journal,
      paperAccountBalanceInr: overview.paperAccountBalanceInr,
    });
    this.enqueuePaperTelegramAlert({
      dedupKey: `CLOSE::${pos.tradeId}`,
      tradeId: pos.tradeId,
      symbol: pos.symbol,
      companyName: pos.companyName,
      eventType: formattedClose.eventType,
      messageText: formattedClose.messageText,
      nowIso: journal.closedAtIso,
    });

    return journal;
  }

  /**
   * Section 11 — User Controls:
   * - Start Auto Paper Trading
   * - Stop Auto Paper Trading (prevents new entries without deleting existing positions)
   * - Pause new entries
   * - Resume scanning
   * - Close paper position manually
   * - Emergency Kill Switch (with optional position liquidation if requested)
   */
  public startAutoPaperTrading(nowIso = new Date().toISOString()): void {
    this.autoPaperTradingEnabled = true;
    this.persistenceStatus = "VALID_PERSISTED";
    this.persistenceError = null;
    this.entriesPaused = false;
    this.scannerStatus = "ACTIVE";
    this.paperEngine.setEngineRunning(true, "Auto Paper Trading Started", nowIso);
    this.riskEngine.setManualEntryStop({
      stopped: false,
      reason: "Operator started Auto Paper Trading",
      actor: "AUTO_PAPER_CONTROLLER",
      nowIso,
    });
    this.lastHydratedAtMs = Date.now();
    this.persistState();
  }

  public startAutoPaperTradingAsync(
    nowIso = new Date().toISOString()
  ): Promise<{ ok: boolean; error: string | null }> {
    return this.enqueueControlMutation(async () => {
      this.autoPaperTradingEnabled = true;
      this.persistenceStatus = "VALID_PERSISTED";
      this.persistenceError = null;
      this.entriesPaused = false;
      this.scannerStatus = "ACTIVE";
      this.paperEngine.setEngineRunning(true, "Auto Paper Trading Started", nowIso);
      this.riskEngine.setManualEntryStop({
        stopped: false,
        reason: "Operator started Auto Paper Trading",
        actor: "AUTO_PAPER_CONTROLLER",
        nowIso,
      });
      return this.persistControlStateAsync();
    });
  }

  public stopAutoPaperTrading(nowIso = new Date().toISOString()): void {
    // Prevents new entries but never deletes existing open positions
    this.autoPaperTradingEnabled = false;
    this.persistenceStatus = "VALID_PERSISTED";
    this.persistenceError = null;
    this.scannerStatus = "STOPPED";
    this.lastHydratedAtMs = Date.now();
    this.persistState();
  }

  public stopAutoPaperTradingAsync(
    nowIso = new Date().toISOString()
  ): Promise<{ ok: boolean; error: string | null }> {
    return this.enqueueControlMutation(async () => {
      this.autoPaperTradingEnabled = false;
      this.persistenceStatus = "VALID_PERSISTED";
      this.persistenceError = null;
      this.scannerStatus = "STOPPED";
      return this.persistControlStateAsync();
    });
  }

  public pauseNewEntries(reason?: string, nowIso = new Date().toISOString()): void {
    this.entriesPaused = true;
    this.scannerStatus = "PAUSED";
    this.riskEngine.setManualEntryStop({
      stopped: true,
      reason: reason ?? "Operator paused new paper entries",
      actor: "AUTO_PAPER_CONTROLLER",
      nowIso,
    });
    this.lastHydratedAtMs = Date.now();
    this.persistState();
  }

  public pauseNewEntriesAsync(
    reason?: string,
    nowIso = new Date().toISOString()
  ): Promise<{ ok: boolean; error: string | null }> {
    return this.enqueueControlMutation(async () => {
      this.entriesPaused = true;
      this.scannerStatus = "PAUSED";
      this.riskEngine.setManualEntryStop({
        stopped: true,
        reason: reason ?? "Operator paused new paper entries",
        actor: "AUTO_PAPER_CONTROLLER",
        nowIso,
      });
      return this.persistControlStateAsync();
    });
  }

  public resumeScanning(nowIso = new Date().toISOString()): void {
    this.entriesPaused = false;
    this.scannerStatus = "ACTIVE";
    this.riskEngine.setManualEntryStop({
      stopped: false,
      reason: "Operator resumed breakout scanning and paper entries",
      actor: "AUTO_PAPER_CONTROLLER",
      nowIso,
    });
    this.lastHydratedAtMs = Date.now();
    this.persistState();
  }

  public resumeScanningAsync(
    nowIso = new Date().toISOString()
  ): Promise<{ ok: boolean; error: string | null }> {
    return this.enqueueControlMutation(async () => {
      this.entriesPaused = false;
      this.scannerStatus = "ACTIVE";
      this.riskEngine.setManualEntryStop({
        stopped: false,
        reason: "Operator resumed breakout scanning and paper entries",
        actor: "AUTO_PAPER_CONTROLLER",
        nowIso,
      });
      return this.persistControlStateAsync();
    });
  }

  public closePaperPositionManually(params: {
    tradeId: string;
    exitPrice?: number;
    reason?: string;
    nowIso?: string;
  }): Phase15ClosedTradeJournalRecord {
    const nowIso = params.nowIso ?? new Date().toISOString();
    const closed = this.paperEngine.closePositionManually({
      tradeId: params.tradeId,
      exitPrice: params.exitPrice,
      reason: params.reason ?? "Manual position close from Auto Paper Dashboard",
      nowIso,
    });
    const journal = this.finalizeClosedPositionLifecycle(closed.tradeId, nowIso);
    this.persistState();
    return journal!;
  }

  /**
   * Phase 22 — Optional Manual Averaging ("AVERAGE / ADD ₹50,000") for an OPEN paper position.
   * Rules enforced:
   * - Never triggers automatically; only runs when explicitly called by the user.
   * - Maximum total capital allocation per stock: ₹1,50,000 (Initial ₹1,00,000 + Optional ₹50,000).
   * - Rejects if position is closed, SL hit, TP hit, already averaged, Kill Switch active,
   *   entries paused, market data stale, or if resulting total position risk / portfolio exposure
   *   / sector exposure / available capital would violate any Phase 14 risk limit.
   * - Preserves original entry price, original quantity, and mandatory SL (never loosens SL).
   * - Recalculates weighted average entry price, total quantity, total invested capital,
   *   current market value, unrealized P&L, and P&L %.
   */
  public averageOpenPaperPosition(params: {
    tradeId: string;
    currentMarketPrice?: number | null;
    additionalAllocationCapInr?: number;
    nowIso?: string;
  }): {
    averaged: boolean;
    rejectionCode: string | null;
    rejectionReason: string | null;
    transaction: Phase22AveragingTransactionRecord | null;
    openPosition: Phase15EnrichedOpenPosition | null;
  } {
    this.assertPaperOnlyInvariants();
    const nowIso = params.nowIso ?? new Date().toISOString();

    const pos = this.paperEngine.getPositionById(params.tradeId);
    if (!pos) {
      return {
        averaged: false,
        rejectionCode: "POSITION_NOT_FOUND",
        rejectionReason: `Open paper position ${params.tradeId} was not found.`,
        transaction: null,
        openPosition: null,
      };
    }

    if (pos.status !== "OPEN") {
      return {
        averaged: false,
        rejectionCode: "POSITION_NOT_OPEN",
        rejectionReason: `Cannot average position ${pos.tradeId} (${pos.symbol}) because status is ${pos.status} (${pos.exitReason ?? "CLOSED"}).`,
        transaction: null,
        openPosition: null,
      };
    }

    const meta: Phase15TradeMetadataRecord = this.tradeMetaByTradeId.get(
      pos.tradeId
    ) ?? {
      sector: "UNCLASSIFIED",
      stopLossSource: "STRATEGY_STRUCTURAL_STOP",
      targetSource: "DEFAULT_1_TO_2_RISK_REWARD",
      originalEntryPrice: pos.entryPrice,
      originalQuantity: pos.quantity,
      initialInvestedInr: pos.allocatedCapitalInr,
      averagedCapitalInr: 0,
      averagingCount: 0,
      averagingHistory: [],
    };

    if ((meta.averagingCount ?? 0) >= 1) {
      return {
        averaged: false,
        rejectionCode: "AVERAGING_ALREADY_USED",
        rejectionReason: `Optional ₹50,000 averaging has already been used for ${pos.symbol}. Maximum 1 averaging addition per stock.`,
        transaction: null,
        openPosition: this.enrichOpenPosition(pos),
      };
    }

    if (pos.allocatedCapitalInr >= PHASE22_MAX_STOCK_CAPITAL_ALLOCATION_INR) {
      return {
        averaged: false,
        rejectionCode: "MAX_STOCK_ALLOCATION_REACHED",
        rejectionReason: `Total invested capital on ${pos.symbol} (₹${pos.allocatedCapitalInr}) has already reached the ₹1,50,000 maximum per-stock allocation cap.`,
        transaction: null,
        openPosition: this.enrichOpenPosition(pos),
      };
    }

    // Check Kill Switch, manual entry stop, engine health, and DailyRiskController
    const riskSnap = this.riskEngine.getSnapshot(nowIso);
    if (riskSnap.killSwitch.isActive) {
      return {
        averaged: false,
        rejectionCode: "KILL_SWITCH_ACTIVE",
        rejectionReason: `Emergency Kill Switch is ACTIVE (${riskSnap.killSwitch.state}). Averaging is blocked.`,
        transaction: null,
        openPosition: this.enrichOpenPosition(pos),
      };
    }

    if (this.entriesPaused || riskSnap.killSwitch.entriesStoppedManually) {
      return {
        averaged: false,
        rejectionCode: "ENTRIES_PAUSED",
        rejectionReason:
          riskSnap.killSwitch.manualStopReason ??
          "New entries and position additions are currently paused.",
        transaction: null,
        openPosition: this.enrichOpenPosition(pos),
      };
    }

    const sysStatus = this.paperEngine.getSystemStatus();
    if (sysStatus.paperEngineStatus !== "RUNNING") {
      return {
        averaged: false,
        rejectionCode: "PAPER_ENGINE_STOPPED",
        rejectionReason: `Paper Trading Engine is ${sysStatus.paperEngineStatus}. Averaging is blocked.`,
        transaction: null,
        openPosition: this.enrichOpenPosition(pos),
      };
    }

    if (
      riskSnap.watchdog.failClosedActive ||
      riskSnap.riskLockState === "SYSTEM_RISK_FAILURE"
    ) {
      return {
        averaged: false,
        rejectionCode: "SYSTEM_RISK_FAILURE",
        rejectionReason: `Risk watchdog fail-closed active: ${riskSnap.riskStateReason}`,
        transaction: null,
        openPosition: this.enrichOpenPosition(pos),
      };
    }

    const acctOverview = this.paperEngine.getAccountOverview();
    if (
      acctOverview.dailyRisk.isDailyLossLocked ||
      acctOverview.dailyRisk.isTradeLocked
    ) {
      return {
        averaged: false,
        rejectionCode: "DAILY_RISK_LOCKED",
        rejectionReason:
          acctOverview.dailyRisk.lockReason ??
          "Daily risk controller has locked trading for today.",
        transaction: null,
        openPosition: this.enrichOpenPosition(pos),
      };
    }

    if (pos.dataFreshness !== "FRESH") {
      return {
        averaged: false,
        rejectionCode: "STALE_MARKET_DATA",
        rejectionReason: `Market data for ${pos.symbol} is ${pos.dataFreshness}. Fresh price data is required before averaging.`,
        transaction: null,
        openPosition: this.enrichOpenPosition(pos),
      };
    }

    const execPrice = round2(
      params.currentMarketPrice !== undefined &&
        params.currentMarketPrice !== null
        ? params.currentMarketPrice
        : pos.currentPrice ?? pos.lastReliablePrice
    );

    if (!Number.isFinite(execPrice) || execPrice <= 0) {
      return {
        averaged: false,
        rejectionCode: "INVALID_PRICE",
        rejectionReason: `Invalid current market price (${String(execPrice)}) for ${pos.symbol}.`,
        transaction: null,
        openPosition: this.enrichOpenPosition(pos),
      };
    }

    // Prevent averaging if SL or TP has already been reached/breached at execPrice
    if (
      (pos.side === "LONG" && execPrice <= pos.stopLossPrice) ||
      (pos.side === "SHORT" && execPrice >= pos.stopLossPrice)
    ) {
      return {
        averaged: false,
        rejectionCode: "STOP_LOSS_BREACHED",
        rejectionReason: `Current price ₹${execPrice} has already breached Stop Loss ₹${pos.stopLossPrice}. Averaging is blocked.`,
        transaction: null,
        openPosition: this.enrichOpenPosition(pos),
      };
    }

    const targetPrice =
      pos.targetPrice ??
      round2(pos.entryPrice + Math.abs(pos.entryPrice - pos.stopLossPrice) * 2);

    if (
      (pos.side === "LONG" && execPrice >= targetPrice) ||
      (pos.side === "SHORT" && execPrice <= targetPrice)
    ) {
      return {
        averaged: false,
        rejectionCode: "TAKE_PROFIT_REACHED",
        rejectionReason: `Current price ₹${execPrice} has already reached Take Profit ₹${targetPrice}. Averaging is blocked.`,
        transaction: null,
        openPosition: this.enrichOpenPosition(pos),
      };
    }

    // Calculate additional shares within ₹50,000 optional averaging cap and ₹1,50,000 total per-stock cap
    const requestedAddInr =
      params.additionalAllocationCapInr !== undefined
        ? params.additionalAllocationCapInr
        : PHASE22_OPTIONAL_AVERAGING_CAPITAL_INR;

    if (
      !Number.isFinite(requestedAddInr) ||
      requestedAddInr <= 0 ||
      requestedAddInr > PHASE22_OPTIONAL_AVERAGING_CAPITAL_INR
    ) {
      return {
        averaged: false,
        rejectionCode: "AVERAGING_CAP_EXCEEDED",
        rejectionReason: `Requested averaging capital (₹${requestedAddInr}) exceeds the ₹${PHASE22_OPTIONAL_AVERAGING_CAPITAL_INR} optional averaging limit.`,
        transaction: null,
        openPosition: this.enrichOpenPosition(pos),
      };
    }

    const remainingToMaxCapInr = round2(
      Math.max(
        0,
        PHASE22_MAX_STOCK_CAPITAL_ALLOCATION_INR - pos.allocatedCapitalInr
      )
    );
    const effectiveAddBudgetInr = Math.min(requestedAddInr, remainingToMaxCapInr);
    const addedQuantity = Math.floor(effectiveAddBudgetInr / execPrice);

    if (addedQuantity < 1) {
      return {
        averaged: false,
        rejectionCode: "INSUFFICIENT_ALLOCATION_FOR_ONE_SHARE",
        rejectionReason: `Remaining allocation budget (₹${effectiveAddBudgetInr}) is insufficient to buy 1 share of ${pos.symbol} at ₹${execPrice}.`,
        transaction: null,
        openPosition: this.enrichOpenPosition(pos),
      };
    }

    const addedInvestedInr = round2(addedQuantity * execPrice);
    const previousEntryPrice = pos.entryPrice;
    const previousQuantity = pos.quantity;
    const previousInvestedInr = pos.allocatedCapitalInr;

    const newTotalQuantity = previousQuantity + addedQuantity;
    const newTotalInvestedInr = round2(previousInvestedInr + addedInvestedInr);

    if (newTotalInvestedInr > PHASE22_MAX_STOCK_CAPITAL_ALLOCATION_INR) {
      return {
        averaged: false,
        rejectionCode: "MAX_STOCK_ALLOCATION_150K_EXCEEDED",
        rejectionReason: `Total invested capital after averaging (₹${newTotalInvestedInr}) would exceed the ₹1,50,000 maximum per-stock allocation cap.`,
        transaction: null,
        openPosition: this.enrichOpenPosition(pos),
      };
    }

    // Weighted average entry price calculation
    const newAverageEntryPrice = round2(
      (previousEntryPrice * previousQuantity + execPrice * addedQuantity) /
        newTotalQuantity
    );

    // Existing mandatory Stop Loss is preserved (never loosened)
    if (
      (pos.side === "LONG" && pos.stopLossPrice >= newAverageEntryPrice) ||
      (pos.side === "SHORT" && pos.stopLossPrice <= newAverageEntryPrice)
    ) {
      return {
        averaged: false,
        rejectionCode: "INVALID_STOP_LOSS_DIRECTION",
        rejectionReason: `Preserved Stop Loss ₹${pos.stopLossPrice} is invalid for new average entry price ₹${newAverageEntryPrice}.`,
        transaction: null,
        openPosition: this.enrichOpenPosition(pos),
      };
    }

    // Validate resulting total position risk and portfolio/sector/cash limits BEFORE accepting
    const newRiskPerShare = Math.abs(newAverageEntryPrice - pos.stopLossPrice);
    const newPositionRiskAtStopInr = round2(newRiskPerShare * newTotalQuantity);
    const newPositionRiskPct = round2(
      (newRiskPerShare / newAverageEntryPrice) * 100
    );

    const capBefore = riskSnap.capitalProtection;
    const settings = riskSnap.settings;

    if (addedInvestedInr > capBefore.availableCapitalInr) {
      return {
        averaged: false,
        rejectionCode: "INSUFFICIENT_AVAILABLE_CAPITAL",
        rejectionReason: `Additional averaging capital (₹${addedInvestedInr}) exceeds available paper capital (₹${capBefore.availableCapitalInr}).`,
        transaction: null,
        openPosition: this.enrichOpenPosition(pos),
      };
    }

    if (
      settings.maxRiskPerTradeInr !== null ||
      settings.maxRiskPerTradePct !== null
    ) {
      const maxAllowedPerTradeRiskInr = Math.min(
        settings.maxRiskPerTradeInr ?? Number.MAX_SAFE_INTEGER,
        settings.maxRiskPerTradePct !== null
          ? round2(
              (capBefore.startingPaperCapitalInr * settings.maxRiskPerTradePct) /
                100
            )
          : Number.MAX_SAFE_INTEGER
      );
      if (newPositionRiskAtStopInr > maxAllowedPerTradeRiskInr) {
        return {
          averaged: false,
          rejectionCode: "PER_TRADE_RISK_EXCEEDED",
          rejectionReason: `Resulting total position risk-at-stop (₹${newPositionRiskAtStopInr}) exceeds per-trade risk limit (₹${maxAllowedPerTradeRiskInr}).`,
          transaction: null,
          openPosition: this.enrichOpenPosition(pos),
        };
      }
    }

    if (
      settings.maxTotalOpenPositionRiskInr !== null ||
      settings.maxTotalOpenPositionRiskPct !== null
    ) {
      const maxAllowedTotalOpenRiskInr = Math.min(
        settings.maxTotalOpenPositionRiskInr ?? Number.MAX_SAFE_INTEGER,
        settings.maxTotalOpenPositionRiskPct !== null
          ? round2(
              (capBefore.startingPaperCapitalInr *
                settings.maxTotalOpenPositionRiskPct) /
                100
            )
          : Number.MAX_SAFE_INTEGER
      );
      const portfolioRiskAtStopAfterInr = round2(
        capBefore.riskAtStopInr - pos.riskExposureInr + newPositionRiskAtStopInr
      );
      if (portfolioRiskAtStopAfterInr > maxAllowedTotalOpenRiskInr) {
        return {
          averaged: false,
          rejectionCode: "TOTAL_OPEN_RISK_EXCEEDED",
          rejectionReason: `Resulting portfolio open risk-at-stop (₹${portfolioRiskAtStopAfterInr}) exceeds total open risk limit (₹${maxAllowedTotalOpenRiskInr}).`,
          transaction: null,
          openPosition: this.enrichOpenPosition(pos),
        };
      }
    }

    const maxAllowedPortfolioExpInr = Math.min(
      settings.maxPortfolioExposureInr,
      round2(
        (capBefore.startingPaperCapitalInr *
          settings.maxPortfolioExposurePct) /
          100
      )
    );
    const portfolioExposureAfterInr = round2(
      capBefore.openPositionExposureInr + addedInvestedInr
    );
    if (portfolioExposureAfterInr > maxAllowedPortfolioExpInr) {
      return {
        averaged: false,
        rejectionCode: "PORTFOLIO_EXPOSURE_EXCEEDED",
        rejectionReason: `Resulting portfolio exposure (₹${portfolioExposureAfterInr}) exceeds max portfolio exposure limit (₹${maxAllowedPortfolioExpInr}).`,
        transaction: null,
        openPosition: this.enrichOpenPosition(pos),
      };
    }

    const sector = (meta.sector || "UNCLASSIFIED").toUpperCase();
    if (sector !== "UNCLASSIFIED") {
      const existingSectorExp =
        capBefore.exposureBySector[sector]?.exposureInr ?? 0;
      const maxAllowedSectorExpInr = Math.min(
        settings.maxSectorExposureInr,
        round2(
          (capBefore.startingPaperCapitalInr *
            settings.maxSectorExposurePct) /
            100
        )
      );
      if (round2(existingSectorExp + addedInvestedInr) > maxAllowedSectorExpInr) {
        return {
          averaged: false,
          rejectionCode: "SECTOR_CONCENTRATION_EXCEEDED",
          rejectionReason: `Resulting ${sector} sector exposure (₹${round2(
            existingSectorExp + addedInvestedInr
          )}) exceeds sector concentration limit (₹${maxAllowedSectorExpInr}).`,
          transaction: null,
          openPosition: this.enrichOpenPosition(pos),
        };
      }
    }

    // Apply approved averaging update in PaperTradingOperationsEngine
    const updatedRawPos = this.paperEngine.applyApprovedPositionAveraging({
      tradeId: pos.tradeId,
      addedPrice: execPrice,
      addedQuantity,
      newAverageEntryPrice,
      newTotalQuantity,
      newTotalInvestedInr,
      newRiskExposureInr: newPositionRiskAtStopInr,
      newRiskExposurePct: newPositionRiskPct,
      nowIso,
    });

    const origEntry = meta.originalEntryPrice ?? previousEntryPrice;
    const origQty = meta.originalQuantity ?? previousQuantity;
    const initInvested =
      meta.initialInvestedInr ?? round2(origEntry * origQty);
    const newAveragedCapitalInr = round2(
      (meta.averagedCapitalInr ?? 0) + addedInvestedInr
    );
    const remainingAllocationInr = round2(
      Math.max(0, PHASE22_MAX_STOCK_CAPITAL_ALLOCATION_INR - newTotalInvestedInr)
    );

    const txRecord: Phase22AveragingTransactionRecord = {
      transactionId: `P22-AVG-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
      tradeId: pos.tradeId,
      symbol: pos.symbol,
      timestampIso: nowIso,
      addedPrice: execPrice,
      addedQuantity,
      addedInvestedInr,
      previousEntryPrice,
      previousQuantity,
      previousInvestedInr,
      newAverageEntryPrice,
      newTotalQuantity,
      newTotalInvestedInr,
      remainingAllocationInr,
      stopLossPricePreserved: updatedRawPos.stopLossPrice,
      targetPricePreserved: targetPrice,
      riskAtStopAfterInr: newPositionRiskAtStopInr,
    };

    const nextMeta: Phase15TradeMetadataRecord = {
      ...meta,
      originalEntryPrice: origEntry,
      originalQuantity: origQty,
      initialInvestedInr: initInvested,
      averagedCapitalInr: newAveragedCapitalInr,
      averagingCount: (meta.averagingCount ?? 0) + 1,
      averagingHistory: [...(meta.averagingHistory ?? []), txRecord],
    };
    this.tradeMetaByTradeId.set(pos.tradeId, nextMeta);

    this.recordLifecycleEvent({
      signalId: pos.originatingSignalId,
      tradeId: pos.tradeId,
      symbol: pos.symbol,
      stage: "POSITION_MONITORED",
      detail: `Optional manual averaging (+₹${addedInvestedInr.toFixed(
        2
      )}) executed for ${pos.symbol}: Added ${addedQuantity} shares @ ₹${execPrice.toFixed(
        2
      )}. Weighted Avg Entry: ₹${newAverageEntryPrice.toFixed(
        2
      )}, Total Qty: ${newTotalQuantity}, Total Invested: ₹${newTotalInvestedInr.toFixed(
        2
      )} (SL ₹${updatedRawPos.stopLossPrice.toFixed(2)} preserved).`,
      metadata: { ...txRecord },
      nowIso,
    });

    this.persistState();
    const enriched = this.enrichOpenPosition(updatedRawPos);
    return {
      averaged: true,
      rejectionCode: null,
      rejectionReason: null,
      transaction: txRecord,
      openPosition: enriched,
    };
  }

  public triggerEmergencyKillSwitch(params: {
    reason: string;
    liquidateOpenPositions?: boolean;
    actor?: string;
    nowIso?: string;
  }): {
    liquidatedCount: number;
  } {
    const nowIso = params.nowIso ?? new Date().toISOString();
    this.autoPaperTradingEnabled = false;
    this.entriesPaused = true;
    this.scannerStatus = "STOPPED";

    this.riskEngine.triggerKillSwitch({
      source: "MANUAL_EMERGENCY_BUTTON",
      reason: params.reason,
      actor: params.actor ?? "AUTO_PAPER_EMERGENCY_CONTROL",
      nowIso,
    });

    let liquidatedCount = 0;
    if (params.liquidateOpenPositions) {
      const openList = this.paperEngine.getOpenPositions();
      for (const pos of openList) {
        this.paperEngine.closePositionManually({
          tradeId: pos.tradeId,
          exitPrice: pos.lastReliablePrice,
          reason: `KILL_SWITCH_LIQUIDATION: ${params.reason}`,
          nowIso,
        });
        this.finalizeClosedPositionLifecycle(
          pos.tradeId,
          nowIso,
          `KILL_SWITCH_LIQUIDATION: ${params.reason}`
        );
        liquidatedCount += 1;
      }
    }

    this.persistState();
    return { liquidatedCount };
  }

  private enrichOpenPosition(
    pos: ReturnType<PaperTradingOperationsEngine["getOpenPositions"]>[number]
  ): Phase15EnrichedOpenPosition {
    const meta: Phase15TradeMetadataRecord = this.tradeMetaByTradeId.get(
      pos.tradeId
    ) ?? {
      sector: "UNCLASSIFIED",
      stopLossSource: "STRATEGY_STRUCTURAL_STOP" as const,
      targetSource: "DEFAULT_1_TO_2_RISK_REWARD" as const,
    };
    const ltp = pos.currentPrice ?? pos.lastReliablePrice;
    const target =
      pos.targetPrice ??
      round2(pos.entryPrice + Math.abs(pos.entryPrice - pos.stopLossPrice) * 2);

    const diffPerUnit =
      pos.side === "SHORT" ? pos.entryPrice - ltp : ltp - pos.entryPrice;
    const computedUnrealizedPnlInr =
      ltp > 0 && pos.entryPrice > 0
        ? round2(diffPerUnit * pos.quantity)
        : pos.unrealizedPnlInr;
    const computedUnrealizedPnlPct =
      ltp > 0 && pos.entryPrice > 0
        ? round2((diffPerUnit / pos.entryPrice) * 100)
        : pos.unrealizedPnlPct;

    const slDistInr = round2(Math.abs(ltp - pos.stopLossPrice));
    const slDistPct = ltp > 0 ? round2((slDistInr / ltp) * 100) : 0;
    const tpDistInr = round2(Math.abs(target - ltp));
    const tpDistPct = ltp > 0 ? round2((tpDistInr / ltp) * 100) : 0;

    const origEntryPrice = meta.originalEntryPrice ?? pos.entryPrice;
    const origQty = meta.originalQuantity ?? pos.quantity;
    const initialInvestedInr =
      meta.initialInvestedInr ?? round2(origEntryPrice * origQty);
    const averagedCapitalInr = meta.averagedCapitalInr ?? 0;
    const isSupPos = this.isSupportTouchPosition(pos, meta);
    const effectiveMaxCap = isSupPos
      ? meta.maxTotalCapitalCapInr ?? SUPPORT_TOUCH_MAX_TOTAL_CAPITAL_INR
      : PHASE22_MAX_STOCK_CAPITAL_ALLOCATION_INR;
    const totalInvestedInr = pos.allocatedCapitalInr;
    const remainingAllocationInr = round2(
      Math.max(0, effectiveMaxCap - totalInvestedInr)
    );
    const averagingCount = meta.averagingCount ?? 0;
    const averagingHistory = [...(meta.averagingHistory ?? [])];
    const currentMarketValueInr = round2(ltp * pos.quantity);

    const riskSnap = this.riskEngine.getSnapshot();
    let canAverage = true;
    let averagingBlockReason: string | null = null;

    if (isSupPos) {
      canAverage = false;
      averagingBlockReason =
        totalInvestedInr >= effectiveMaxCap ||
        (meta.trancheCount ?? 1) >= SUPPORT_TOUCH_MAX_TRANCHES
          ? "Maximum ₹50,000 SUPPORT_TOUCH cap reached"
          : "Auto 3-tranche ₹50,000 SUPPORT_TOUCH scaling active";
    } else if (averagingCount >= 1) {
      canAverage = false;
      averagingBlockReason = "Optional ₹50,000 averaging already used";
    } else if (totalInvestedInr >= PHASE22_MAX_STOCK_CAPITAL_ALLOCATION_INR) {
      canAverage = false;
      averagingBlockReason = "Maximum ₹1,50,000 stock allocation reached";
    } else if (riskSnap.killSwitch.isActive) {
      canAverage = false;
      averagingBlockReason = "Emergency Kill Switch is ACTIVE";
    } else if (this.entriesPaused || riskSnap.killSwitch.entriesStoppedManually) {
      canAverage = false;
      averagingBlockReason = "New entries / additions are paused";
    } else if (pos.dataFreshness !== "FRESH") {
      canAverage = false;
      averagingBlockReason = `Market data is ${pos.dataFreshness}`;
    } else if (remainingAllocationInr < ltp) {
      canAverage = false;
      averagingBlockReason = "Remaining allocation < 1 share price";
    } else if (riskSnap.capitalProtection.availableCapitalInr < ltp) {
      canAverage = false;
      averagingBlockReason = "Insufficient available paper capital";
    }

    return {
      tradeId: pos.tradeId,
      signalId: pos.originatingSignalId,
      symbol: pos.symbol,
      companyName: pos.companyName,
      sector: meta.sector,
      strategy: pos.strategy,
      side: pos.side,
      entryPrice: pos.entryPrice,
      currentMarketPrice: ltp,
      lastReliablePrice: pos.lastReliablePrice,
      stopLossPrice: pos.stopLossPrice,
      stopLossSource: meta.stopLossSource,
      targetPrice: target,
      targetSource: meta.targetSource,
      quantity: pos.quantity,
      allocatedCapitalInr: pos.allocatedCapitalInr,
      riskAtStopInr: pos.riskExposureInr,
      riskAtStopPct: pos.riskExposurePct,
      unrealizedPnlInr: computedUnrealizedPnlInr,
      unrealizedPnlPct: computedUnrealizedPnlPct,
      stopLossDistanceInr: slDistInr,
      stopLossDistancePct: slDistPct,
      targetDistanceInr: tpDistInr,
      targetDistancePct: tpDistPct,
      positionStatus: "OPEN",
      dataFreshness: pos.dataFreshness,
      openedAtIso: pos.entryTimestampIso,
      lastUpdatedIso: pos.updatedAtIso,
      initialCapitalAllocationTargetInr: isSupPos
        ? SUPPORT_TOUCH_TRANCHE1_CAPITAL_INR
        : PHASE22_INITIAL_CAPITAL_ALLOCATION_INR,
      optionalAveragingAllocationTargetInr: isSupPos
        ? SUPPORT_TOUCH_TRANCHE2_CAPITAL_INR
        : PHASE22_OPTIONAL_AVERAGING_CAPITAL_INR,
      maxStockAllocationCapInr: effectiveMaxCap,
      originalEntryPrice: origEntryPrice,
      originalQuantity: origQty,
      initialInvestedInr,
      averagedCapitalInr,
      totalInvestedInr,
      remainingAllocationInr,
      averageEntryPrice: pos.entryPrice,
      totalQuantity: pos.quantity,
      currentMarketValueInr,
      averagingCount,
      averagingHistory,
      canAverage,
      averagingBlockReason,
      breakoutTriggerPrice: meta.breakoutTriggerPrice ?? null,
      consolidationLow: meta.consolidationLow ?? null,
      consolidationHigh: meta.consolidationHigh ?? null,
      breakoutTimestampIso: meta.breakoutTimestampIso ?? null,
      entryPriceSource: meta.entryPriceSource ?? null,
      ownerUserId: meta.ownerUserId ?? null,
      manualSlOnly:
        pos.manualSlOnly === false || meta.manualSlOnly === false
          ? false
          : pos.manualSlOnly === true || meta.manualSlOnly === true || isSupPos,
      ...(isSupPos
        ? {
            trancheCount: meta.trancheCount ?? 1,
            maxTranches: SUPPORT_TOUCH_MAX_TRANCHES,
            tranche1EntryPrice: meta.tranche1EntryPrice ?? origEntryPrice,
            tranche2EntryPrice: meta.tranche2EntryPrice ?? null,
            tranche3EntryPrice: meta.tranche3EntryPrice ?? null,
            maxTotalCapitalCapInr: effectiveMaxCap,
          }
        : {}),
    };
  }

  public getEnrichedOpenPositions(): Phase15EnrichedOpenPosition[] {
    return this.paperEngine
      .getOpenPositions()
      .map((p) => this.enrichOpenPosition(p));
  }

  public reportMarketDataInterruption(params: {
    issueType: "MARKET_DATA_DISCONNECT" | "API_TIMEOUT" | "RATE_LIMIT";
    symbol?: string;
    detail: string;
    nowIso?: string;
  }): void {
    this.paperEngine.handleMarketDataInterruption(params);
  }

  /**
   * Section 7 — Computes real-time Paper P&L, win rate, average profit/loss,
   * profit factor, drawdown, and chronological equity curve strictly from actual paper trade records.
   */
  public getPerformanceMetrics(): Phase15PaperPerformanceMetrics {
    // Sync any positions closed directly on paperEngine
    for (const closedPos of this.paperEngine.getClosedPositions()) {
      if (!this.closedJournalsByTradeId.has(closedPos.tradeId)) {
        this.finalizeClosedPositionLifecycle(
          closedPos.tradeId,
          closedPos.exitTimestampIso ?? closedPos.updatedAtIso
        );
      }
    }

    const overview = this.paperEngine.getAccountOverview();
    const cap = this.riskEngine.getCapitalProtectionSnapshot();
    const settings = this.riskEngine.getSettings();

    const journalsChronological = Array.from(this.closedJournalsByTradeId.values()).sort(
      (a, b) => a.closedAtIso.localeCompare(b.closedAtIso)
    );

    const wins = journalsChronological.filter((j) => j.realizedPnlInr > 0);
    const losses = journalsChronological.filter((j) => j.realizedPnlInr < 0);
    const breakevens = journalsChronological.filter((j) => j.realizedPnlInr === 0);

    const totalClosed = journalsChronological.length;
    const winRatePct =
      totalClosed > 0 ? round2((wins.length / totalClosed) * 100) : 0;

    const grossProfitSum = round2(
      wins.reduce((acc, j) => acc + j.realizedPnlInr, 0)
    );
    const grossLossAbsSum = round2(
      Math.abs(losses.reduce((acc, j) => acc + j.realizedPnlInr, 0))
    );

    const averageProfitInr =
      wins.length > 0 ? round2(grossProfitSum / wins.length) : 0;
    const averageLossInr =
      losses.length > 0
        ? round2(losses.reduce((acc, j) => acc + j.realizedPnlInr, 0) / losses.length)
        : 0;
    const profitFactor =
      grossLossAbsSum > 0
        ? round2(grossProfitSum / grossLossAbsSum)
        : grossProfitSum > 0
        ? 99.99
        : 0;

    // Build chronological Equity Curve from actual closed trades + current live MTM point
    const equityCurve: Phase15EquityCurvePoint[] = [];
    let runningRealized = 0;
    let runningPeak = overview.startingCapitalInr;
    let maxCurveDrawdownInr = 0;
    let maxCurveDrawdownPct = 0;

    equityCurve.push({
      pointIndex: 0,
      timestampIso: "INITIAL_CAPITAL",
      tradeId: null,
      symbol: "INITIAL",
      realizedPnlInr: 0,
      cumulativeRealizedPnlInr: 0,
      equityInr: overview.startingCapitalInr,
      peakEquityInr: overview.startingCapitalInr,
      drawdownInr: 0,
      drawdownPct: 0,
    });

    journalsChronological.forEach((j, idx) => {
      runningRealized = round2(runningRealized + j.realizedPnlInr);
      const eq = round2(overview.startingCapitalInr + runningRealized);
      if (eq > runningPeak) runningPeak = eq;
      const ddInr = round2(Math.max(0, runningPeak - eq));
      const ddPct = runningPeak > 0 ? round2((ddInr / runningPeak) * 100) : 0;
      if (ddInr > maxCurveDrawdownInr) maxCurveDrawdownInr = ddInr;
      if (ddPct > maxCurveDrawdownPct) maxCurveDrawdownPct = ddPct;

      equityCurve.push({
        pointIndex: idx + 1,
        timestampIso: j.closedAtIso,
        tradeId: j.tradeId,
        symbol: j.symbol,
        realizedPnlInr: j.realizedPnlInr,
        cumulativeRealizedPnlInr: runningRealized,
        equityInr: eq,
        peakEquityInr: runningPeak,
        drawdownInr: ddInr,
        drawdownPct: ddPct,
      });
    });

    const maxDrawdownInr = round2(
      Math.max(cap.maxDrawdownInr, overview.drawdownInr, maxCurveDrawdownInr)
    );
    const maxDrawdownPct = round2(
      Math.max(cap.maxDrawdownPct, overview.drawdownPct, maxCurveDrawdownPct)
    );

    const riskUtilizationPct =
      settings.maxTotalOpenPositionRiskInr !== null &&
      settings.maxTotalOpenPositionRiskInr > 0
        ? round2((cap.riskAtStopInr / settings.maxTotalOpenPositionRiskInr) * 100)
        : 0;
    const exposureUtilizationPct =
      settings.maxPortfolioExposureInr > 0
        ? round2(
            (cap.openPositionExposureInr / settings.maxPortfolioExposureInr) * 100
          )
        : 0;

    const overallPaperAccountPnlInr = overview.totalPnlInr;
    const overallPaperAccountPnlPct =
      overview.startingCapitalInr > 0
        ? round2(
            (overallPaperAccountPnlInr / overview.startingCapitalInr) * 100
          )
        : 0;

    return {
      startingCapitalInr: overview.startingCapitalInr,
      accountBalanceInr: overview.paperAccountBalanceInr,
      currentEquityInr: overview.currentEquityInr,
      availableCapitalInr: cap.availableCapitalInr,
      allocatedCapitalInr: cap.openPositionExposureInr,
      openRiskAtStopInr: cap.riskAtStopInr,
      riskUtilizationPct,
      exposureUtilizationPct,
      realizedPnlInr: overview.realizedPnlInr,
      unrealizedPnlInr: overview.unrealizedPnlInr,
      totalDailyPnlInr: cap.totalDailyPnlInr,
      dailyRealizedPnlInr: cap.dailyRealizedPnlInr,
      overallPaperAccountPnlInr,
      overallPaperAccountPnlPct,
      totalClosedTradesCount: totalClosed,
      todaysTradesCount: cap.tradesCountToday,
      openPositionsCount: cap.openPositionsCount,
      winningTradesCount: wins.length,
      losingTradesCount: losses.length,
      breakevenTradesCount: breakevens.length,
      winRatePct,
      averageProfitInr,
      averageLossInr,
      profitFactor,
      peakEquityInr: overview.peakEquityInr,
      currentDrawdownInr: overview.drawdownInr,
      currentDrawdownPct: overview.drawdownPct,
      maxDrawdownInr,
      maxDrawdownPct,
      equityCurve,
    };
  }

  /**
   * Phase 23 — Enqueues an idempotent Telegram notification for an automatic paper trade event.
   * Rules enforced:
   * - Reuses existing TelegramClient (`sendTelegramMessage`, `isTelegramConfigured`).
   * - Never resends if `dedupKey` already has `status === "SENT"` (including after restart).
   * - Never throws or interferes with paper trading, SL/TP monitoring, risk engine, or persistence.
   * - Supports bounded safe retry if delivery fails.
   */
  private enqueuePaperTelegramAlert(params: {
    dedupKey: string;
    tradeId: string;
    symbol: string;
    companyName: string;
    eventType: Phase23TelegramAlertEventType;
    messageText: string;
    nowIso?: string;
  }): Promise<Phase23TelegramDeliveryRecord | null> {
    const existing = this.telegramDeliveriesByDedupKey.get(params.dedupKey);
    if (existing && existing.status === "SENT") {
      return Promise.resolve(existing);
    }
    if (this.inFlightTelegramDedupKeys.has(params.dedupKey)) {
      return Promise.resolve(existing ?? null);
    }

    const nowIso = params.nowIso ?? new Date().toISOString();
    this.inFlightTelegramDedupKeys.add(params.dedupKey);

    const task = (async (): Promise<Phase23TelegramDeliveryRecord | null> => {
      try {
        const current = this.telegramDeliveriesByDedupKey.get(params.dedupKey);
        if (current && current.status === "SENT") {
          return current;
        }

        const firstAttemptAtIso = current?.firstAttemptAtIso ?? nowIso;
        let attemptCount = (current?.attemptCount ?? 0) + 1;

        const alertCtx = {
          source: "AI_STOCK_SWING_PAPER" as const,
          strategy: "AI Stock Swing Trading",
          symbol: params.symbol,
          persistedTradeId: params.tradeId,
          eventType: params.eventType,
        };
        let sendRes = await sendTelegramMessage(params.messageText, alertCtx);

        // Safe bounded immediate retry (1 retry) when configured but transient network/API failure occurs
        if (!sendRes.sent && !sendRes.blocked && isTelegramConfigured() && attemptCount < 2) {
          attemptCount += 1;
          sendRes = await sendTelegramMessage(params.messageText, alertCtx);
        }

        const record: Phase23TelegramDeliveryRecord = {
          dedupKey: params.dedupKey,
          tradeId: params.tradeId,
          symbol: params.symbol,
          companyName: params.companyName,
          eventType: params.eventType,
          messageText: params.messageText,
          status: sendRes.sent ? "SENT" : "FAILED",
          attemptCount,
          firstAttemptAtIso,
          lastAttemptAtIso: nowIso,
          deliveredAtIso: sendRes.sent ? nowIso : null,
          lastError: sendRes.sent ? null : sendRes.error ?? "Telegram delivery failed",
        };

        this.telegramDeliveriesByDedupKey.set(params.dedupKey, record);
        this.persistState();
        return record;
      } catch (err: unknown) {
        const current = this.telegramDeliveriesByDedupKey.get(params.dedupKey);
        const fallbackRecord: Phase23TelegramDeliveryRecord = {
          dedupKey: params.dedupKey,
          tradeId: params.tradeId,
          symbol: params.symbol,
          companyName: params.companyName,
          eventType: params.eventType,
          messageText: params.messageText,
          status: "FAILED",
          attemptCount: (current?.attemptCount ?? 0) + 1,
          firstAttemptAtIso: current?.firstAttemptAtIso ?? nowIso,
          lastAttemptAtIso: nowIso,
          deliveredAtIso: null,
          lastError:
            err instanceof Error ? err.message : "Unexpected Telegram alert error",
        };
        this.telegramDeliveriesByDedupKey.set(params.dedupKey, fallbackRecord);
        this.persistState();
        return fallbackRecord;
      } finally {
        this.inFlightTelegramDedupKeys.delete(params.dedupKey);
      }
    })();

    this.pendingTelegramDispatchPromises.add(task);
    void task.finally(() => {
      this.pendingTelegramDispatchPromises.delete(task);
    });
    return task;
  }

  /**
   * Waits for any in-flight asynchronous Telegram dispatches to settle.
   */
  public async flushPendingTelegramAlerts(): Promise<void> {
    if (this.pendingTelegramDispatchPromises.size === 0) return;
    await Promise.allSettled(Array.from(this.pendingTelegramDispatchPromises));
  }

  /**
   * Safe retry for previously failed Telegram notifications without resending any `SENT` record.
   */
  public async retryFailedTelegramAlerts(
    nowIso = new Date().toISOString()
  ): Promise<{
    retriedCount: number;
    newlySentCount: number;
    stillFailedCount: number;
  }> {
    await this.flushPendingTelegramAlerts();
    const failedList = Array.from(
      this.telegramDeliveriesByDedupKey.values()
    ).filter((r) => r.status === "FAILED");

    let newlySentCount = 0;
    let stillFailedCount = 0;

    for (const failedRec of failedList) {
      const updated = await this.enqueuePaperTelegramAlert({
        dedupKey: failedRec.dedupKey,
        tradeId: failedRec.tradeId,
        symbol: failedRec.symbol,
        companyName: failedRec.companyName,
        eventType: failedRec.eventType,
        messageText: failedRec.messageText,
        nowIso,
      });
      if (updated?.status === "SENT") {
        newlySentCount += 1;
      } else {
        stillFailedCount += 1;
      }
    }

    return {
      retriedCount: failedList.length,
      newlySentCount,
      stillFailedCount,
    };
  }

  public recordExternalTelegramDelivery(params: {
    symbol: string;
    eventType?: Phase23TelegramAlertEventType;
    messageText: string;
    sent: boolean;
    error?: string | null;
    nowIso?: string;
    dedupKey?: string;
    tradeId?: string;
    companyName?: string;
  }): Phase23TelegramDeliveryRecord {
    const nowIso = params.nowIso ?? new Date().toISOString();
    const cleanSym = params.symbol.trim().toUpperCase() || "ADOR";
    const dedupKey = params.dedupKey ?? `TEST::${cleanSym}::${nowIso}`;
    const record: Phase23TelegramDeliveryRecord = {
      dedupKey,
      tradeId: params.tradeId ?? "TEST-CONNECTIVITY-ONLY",
      symbol: cleanSym,
      companyName: params.companyName ?? cleanSym,
      eventType: params.eventType ?? "CONTROLLED_TEST_EVENT",
      messageText: params.messageText,
      status: params.sent ? "SENT" : "FAILED",
      attemptCount: 1,
      firstAttemptAtIso: nowIso,
      lastAttemptAtIso: nowIso,
      deliveredAtIso: params.sent ? nowIso : null,
      lastError: params.sent ? null : params.error ?? "Telegram delivery failed",
    };
    this.telegramDeliveriesByDedupKey.set(record.dedupKey, record);
    this.persistState();
    return record;
  }

  public getTelegramStatusSummary(): Phase23TelegramStatusSummary {
    const configured = isTelegramConfigured();
    const records = Array.from(this.telegramDeliveriesByDedupKey.values());
    const sentRecords = records
      .filter((r) => r.status === "SENT" && r.deliveredAtIso)
      .sort((a, b) =>
        (b.deliveredAtIso ?? "").localeCompare(a.deliveredAtIso ?? "")
      );
    const failedRecords = records
      .filter((r) => r.status === "FAILED")
      .sort((a, b) => b.lastAttemptAtIso.localeCompare(a.lastAttemptAtIso));
    const allSortedByAttempt = [...records].sort((a, b) =>
      b.lastAttemptAtIso.localeCompare(a.lastAttemptAtIso)
    );

    const latestAttempt = allSortedByAttempt[0] ?? null;
    const latestSentIso = sentRecords[0]?.deliveredAtIso ?? null;
    const latestFailedIso = failedRecords[0]?.lastAttemptAtIso ?? null;
    const latestError =
      latestFailedIso && (!latestSentIso || latestFailedIso > latestSentIso)
        ? failedRecords[0].lastError
        : null;

    return {
      status: configured ? "CONNECTED" : "DISCONNECTED",
      configured,
      lastAlertDeliveredAtIso: sentRecords[0]?.deliveredAtIso ?? null,
      lastAttemptAtIso: latestAttempt?.lastAttemptAtIso ?? null,
      lastDeliveryError: latestError,
      totalSentCount: sentRecords.length,
      totalFailedCount: failedRecords.length,
    };
  }

  public getTelegramDeliveryHistory(): Phase23TelegramDeliveryRecord[] {
    return Array.from(this.telegramDeliveriesByDedupKey.values()).sort((a, b) =>
      b.lastAttemptAtIso.localeCompare(a.lastAttemptAtIso)
    );
  }

  public getSnapshot(nowIso = new Date().toISOString()): Phase15AutomatedPaperSnapshot {
    this.assertPaperOnlyInvariants();
    const riskSnap = this.riskEngine.getSnapshot(nowIso);
    const performance = this.getPerformanceMetrics();
    const tradeHistory = Array.from(this.closedJournalsByTradeId.values()).sort(
      (a, b) => b.closedAtIso.localeCompare(a.closedAtIso)
    );

    return {
      version: "PHASE15_AUTO_BREAKOUT_PAPER_V1",
      generatedAtIso: nowIso,
      autoPaperTradingEnabled:
        this.autoPaperTradingEnabled && !riskSnap.killSwitch.isActive,
      persistenceStatus: this.persistenceStatus,
      persistenceError: this.persistenceError,
      persistenceHealthy:
        this.persistenceStatus === "VALID_PERSISTED" ||
        this.persistenceStatus === "EXPLICIT_OVERRIDE",
      entriesPaused:
        this.entriesPaused || riskSnap.killSwitch.entriesStoppedManually,
      scannerStatus:
        riskSnap.killSwitch.isActive ||
        this.persistenceStatus === "MISSING_STATE" ||
        this.persistenceStatus === "CORRUPT_STATE" ||
        this.persistenceStatus === "READ_FAILED" ||
        this.persistenceStatus === "INVALID_CONFIG"
          ? "STOPPED"
          : this.entriesPaused
          ? "PAUSED"
          : this.scannerStatus,
      lastScanTimeIso: this.lastScanTimeIso,
      nextScanTimeIso: this.nextScanTimeIso,
      killSwitchState: riskSnap.killSwitch.state,
      killSwitchActive: riskSnap.killSwitch.isActive,
      riskLockState: riskSnap.riskLockState,
      dashboardRiskStatus: riskSnap.dashboardRiskStatus,
      activeBreakoutSignals: Array.from(this.activeSignalsById.values()),
      openPaperPositions: this.getEnrichedOpenPositions(),
      tradeHistory,
      lifecycleEvents: [...this.lifecycleEvents],
      performance,
      telegramStatus: this.getTelegramStatusSummary(),
      telegramDeliveryHistory: this.getTelegramDeliveryHistory(),
      safetyInvariants: {
        liveTrading: false,
        brokerExecution: false,
        realBrokerOrders: 0,
        paperTradingOnly: true,
        failClosedOnRiskFailure: true,
      },
    };
  }

  public isTradeOwnedByUser(tradeId: string, userId: string): boolean {
    const meta = this.tradeMetaByTradeId.get(tradeId);
    if (meta?.ownerUserId) {
      return meta.ownerUserId === userId;
    }
    const closed = this.closedJournalsByTradeId.get(tradeId);
    if (closed?.ownerUserId) {
      return closed.ownerUserId === userId;
    }
    return false;
  }

  public getSnapshotForUser(
    userId: string,
    nowIso = new Date().toISOString()
  ): Phase15AutomatedPaperSnapshot {
    const full = this.getSnapshot(nowIso);
    const scopedOpen = full.openPaperPositions.filter(
      (p) => p.ownerUserId === userId
    );
    const scopedHistory = full.tradeHistory.filter(
      (j) => j.ownerUserId === userId
    );
    return {
      ...full,
      openPaperPositions: scopedOpen,
      tradeHistory: scopedHistory,
    };
  }

  public getLegacyNullOwnerOpenPositions(): Phase15EnrichedOpenPosition[] {
    return this.getEnrichedOpenPositions().filter(
      (p) => this.classifyPositionOwnership(p.tradeId) === "LEGACY_NULL_OWNER"
    );
  }

  public classifyPositionOwnership(
    tradeId: string
  ): "USER_OWNED" | "LEGACY_NULL_OWNER" | "UNVERIFIED_MISSING_OWNER" {
    const meta = this.tradeMetaByTradeId.get(tradeId);
    if (
      typeof meta?.ownerUserId === "string" &&
      meta.ownerUserId.trim().length > 0
    ) {
      return "USER_OWNED";
    }
    if (
      typeof this.storage.isLegacyNullOwnerTrade === "function" &&
      this.storage.isLegacyNullOwnerTrade(tradeId)
    ) {
      return "LEGACY_NULL_OWNER";
    }
    return "UNVERIFIED_MISSING_OWNER";
  }

  public async closeLegacyNullOwnerPaperPositionAsync(params: {
    tradeId: string;
    operatorActor: string;
    exitPrice?: number;
    reason?: string;
    nowIso?: string;
  }): Promise<Phase15ClosedTradeJournalRecord> {
    const cleanActor =
      typeof params.operatorActor === "string"
        ? params.operatorActor.trim()
        : "";
    if (!cleanActor) {
      throw new Error("OPERATOR_ACTOR_REQUIRED");
    }

    const ownership = this.classifyPositionOwnership(params.tradeId);
    if (ownership === "USER_OWNED") {
      throw new Error("USER_OWNED_POSITION_REQUIRES_USER_RPC");
    }
    if (ownership !== "LEGACY_NULL_OWNER") {
      throw new Error("NOT_VERIFIED_LEGACY_NULL_OWNER_POSITION");
    }
    if (typeof this.storage.closeLegacyNullOwnerPaperTradeAtomic !== "function") {
      throw new Error("LEGACY_ATOMIC_CLOSURE_UNAVAILABLE");
    }

    const pos = this.paperEngine
      .getOpenPositions()
      .find((p) => p.tradeId === params.tradeId);
    if (!pos) {
      throw new Error("POSITION_NOT_FOUND");
    }

    const exitPrice =
      params.exitPrice ?? pos.currentPrice ?? pos.lastReliablePrice;
    if (!Number.isFinite(exitPrice) || exitPrice <= 0) {
      throw new Error("INVALID_EXIT_PRICE");
    }
    const reason =
      params.reason ?? "Explicit server/operator legacy NULL-owner closure";
    const nowIso = params.nowIso ?? new Date().toISOString();

    const rpcRes = await this.storage.closeLegacyNullOwnerPaperTradeAtomic({
      tradeId: params.tradeId,
      journalId: `JRN-${params.tradeId}`,
      exitPrice,
      exitReason: reason,
      operatorActor: cleanActor,
      closedAtIso: nowIso,
    });
    if (!rpcRes.ok) {
      throw new Error(rpcRes.reason ?? "LEGACY_ATOMIC_CLOSURE_REJECTED");
    }

    return this.closePaperPositionManually({
      tradeId: params.tradeId,
      exitPrice,
      reason,
      nowIso,
    });
  }

  private legacyMonitorDiagnostics: Array<{
    tradeId: string;
    symbol: string;
    status: "STALE" | "UNAVAILABLE";
    reason: string;
    timestampIso: string;
  }> = [];

  public getLegacyMonitorDiagnostics() {
    return [...this.legacyMonitorDiagnostics];
  }

  private recordLegacyMonitorDiagnostic(params: {
    tradeId: string;
    symbol: string;
    originatingSignalId: string;
    status: "STALE" | "UNAVAILABLE";
    reason: string;
    nowIso: string;
  }): void {
    this.legacyMonitorDiagnostics.push({
      tradeId: params.tradeId,
      symbol: params.symbol,
      status: params.status,
      reason: params.reason,
      timestampIso: params.nowIso,
    });
    if (this.legacyMonitorDiagnostics.length > 200) {
      this.legacyMonitorDiagnostics.shift();
    }
    this.recordLifecycleEvent({
      signalId: params.originatingSignalId,
      tradeId: params.tradeId,
      symbol: params.symbol,
      stage: "POSITION_MONITORED",
      detail: `Legacy monitor rejected quote (${params.status}): ${params.reason}`,
    });
  }

  public validateLegacyMarketDataFreshness(
    pos: { symbol: string; exchange: string },
    params: {
      symbol: string;
      exchange?: string;
      price?: number | null;
      candle?: {
        timestampIso: string;
        open: number;
        high: number;
        low: number;
        close: number;
      } | null;
      timestampIso?: string;
      provider?: string;
      isRealtimeFeed?: boolean;
      exchangeDataDelayedByMinutes?: number | null;
      canonicalStatus?: "LIVE" | "DELAYED" | "STALE" | "UNAVAILABLE";
    },
    nowMs = Date.now()
  ):
    | { valid: true; status: "LIVE" | "DELAYED" }
    | { valid: false; status: "STALE" | "UNAVAILABLE"; reason: string } {
    const reqSymbol = normalizeNseSymbol(params.symbol);
    const posSymbol = normalizeNseSymbol(pos.symbol);
    if (!reqSymbol || reqSymbol !== posSymbol) {
      return {
        valid: false,
        status: "UNAVAILABLE",
        reason: `SYMBOL_MISMATCH:expected=${posSymbol},got=${reqSymbol}`,
      };
    }

    const expectedExchange = (pos.exchange || "NSE").trim().toUpperCase();
    const rawExchange = (params.exchange ?? expectedExchange).trim().toUpperCase();
    const normalizedExchange = rawExchange === "NSI" ? "NSE" : rawExchange;
    if (normalizedExchange !== expectedExchange) {
      return {
        valid: false,
        status: "UNAVAILABLE",
        reason: `EXCHANGE_MISMATCH:expected=${expectedExchange},got=${rawExchange}`,
      };
    }

    const candidatePrice = params.candle ? params.candle.close : params.price;
    if (
      typeof candidatePrice !== "number" ||
      !Number.isFinite(candidatePrice) ||
      candidatePrice <= 0
    ) {
      return {
        valid: false,
        status: "UNAVAILABLE",
        reason: "INVALID_OR_UNAVAILABLE_PRICE",
      };
    }

    if (params.candle) {
      const { open, high, low, close } = params.candle;
      if (
        !Number.isFinite(open) ||
        !Number.isFinite(high) ||
        !Number.isFinite(low) ||
        !Number.isFinite(close) ||
        open <= 0 ||
        high <= 0 ||
        low <= 0 ||
        close <= 0
      ) {
        return {
          valid: false,
          status: "UNAVAILABLE",
          reason: "INVALID_CANDLE_PRICES",
        };
      }
    }

    const quoteTimestampIso =
      params.candle?.timestampIso ?? params.timestampIso ?? null;
    if (typeof quoteTimestampIso !== "string" || !quoteTimestampIso.trim()) {
      return {
        valid: false,
        status: "UNAVAILABLE",
        reason: "MISSING_QUOTE_TIMESTAMP",
      };
    }

    const quoteMs = Date.parse(quoteTimestampIso);
    if (!Number.isFinite(quoteMs)) {
      return {
        valid: false,
        status: "UNAVAILABLE",
        reason: "INVALID_QUOTE_TIMESTAMP",
      };
    }

    if (quoteMs > nowMs) {
      return {
        valid: false,
        status: "UNAVAILABLE",
        reason: "FUTURE_DATED_QUOTE_TIMESTAMP",
      };
    }

    if (
      params.canonicalStatus === "STALE" ||
      params.canonicalStatus === "UNAVAILABLE"
    ) {
      return {
        valid: false,
        status: params.canonicalStatus,
        reason: `CANONICAL_STATUS_${params.canonicalStatus}`,
      };
    }

    const classified = classifyCanonicalQuoteStatus({
      ltp: candidatePrice,
      quoteTimestampIso,
      provider: params.provider,
      isRealtimeFeed: params.isRealtimeFeed,
      exchangeDataDelayedByMinutes: params.exchangeDataDelayedByMinutes,
      nowMs,
    });

    if (classified.status === "STALE" || classified.status === "UNAVAILABLE") {
      return {
        valid: false,
        status: classified.status,
        reason: `CANONICAL_QUOTE_${classified.status}`,
      };
    }

    return { valid: true, status: classified.status };
  }
}

export const automatedBreakoutPaperTradingEngine =
  new AutomatedBreakoutPaperTradingEngine();

