import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { SupabaseRiskStorageAdapter } from "../paper/SupabasePaperStorageAdapters";
import { DailyRiskController } from "../indian/risk/DailyRiskController";
import { DEFAULT_NIFTY_CONFIG } from "../indian/config/niftyConfig";
import { BrokerSafetyLock } from "../indian/security/BrokerSafetyLock";
import {
  PaperTradingOperationsEngine,
  paperTradingOperationsEngine as defaultPaperOpsEngine,
  type PaperSignalEntryInput,
} from "../paper/PaperTradingOperationsEngine";
import type { PaperMonitoredPosition } from "../../../lib/paper/paperTradingOperationsTypes";
import {
  PHASE14_BROKER_EXECUTION_ENABLED,
  PHASE14_HARD_DAILY_LOSS_LIMIT_INR,
  PHASE14_HARD_DAILY_PROFIT_TARGET_INR,
  PHASE14_HARD_MAX_CONSECUTIVE_LOSSES,
  PHASE14_HARD_MAX_TRADES_PER_DAY,
  PHASE14_LIVE_TRADING_ENABLED,
  type CapitalProtectionSnapshot,
  type CentralizedRiskEvaluationResult,
  type CentralizedRiskLockState,
  type ConfigurableRiskSettings,
  type DashboardRiskStatusBadge,
  type ImmutableRiskAuditEvent,
  type KillSwitchLifecycleState,
  type KillSwitchResetRecord,
  type KillSwitchStateTransitionRecord,
  type KillSwitchStatusSnapshot,
  type KillSwitchTriggerRecord,
  type KillSwitchTriggerSource,
  type Phase14RiskControlSnapshot,
  type PositionAnomalyRecord,
  type RiskAuditEventType,
  type RiskRejectionCode,
  type RiskWatchdogSnapshot,
  type WatchdogComponentHealth,
} from "../../../lib/risk/centralizedRiskTypes";

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export interface CentralizedRiskEntryRequest extends PaperSignalEntryInput {
  sector?: string | null;
  dataFreshness?: "FRESH" | "DATA_STALE" | "DATA_UNAVAILABLE";
  dataAgeSeconds?: number | null;
}

export interface PendingPaperEntryIntent {
  intentId: string;
  signalId: string;
  symbol: string;
  strategy: string;
  createdAtIso: string;
  status: "PENDING" | "CANCELLED_BY_KILL_SWITCH" | "EXECUTED";
}

export interface Phase14PersistedRiskState {
  settings: ConfigurableRiskSettings;
  killSwitch: KillSwitchStatusSnapshot;
  maxDrawdownInr: number;
  maxDrawdownPct: number;
  anomalies: PositionAnomalyRecord[];
  auditLog: ImmutableRiskAuditEvent[];
  consecutiveApiErrors: number;
  unresolvedCriticalErrors: string[];
}

export interface RiskStorageAdapter {
  loadState(): Phase14PersistedRiskState | null;
  saveState(state: Phase14PersistedRiskState): void;
}

export class FileRiskStorageAdapter implements RiskStorageAdapter {
  private readonly filePath: string;

  constructor(filePath?: string) {
    const backendPath = path.resolve(
      process.cwd(),
      "backend/data/research/phase14_centralized_risk_state.json"
    );
    const localPath = path.resolve(
      process.cwd(),
      "data/research/phase14_centralized_risk_state.json"
    );
    this.filePath =
      filePath ??
      (fs.existsSync(path.dirname(backendPath)) ? backendPath : localPath);
  }

  public loadState(): Phase14PersistedRiskState | null {
    try {
      if (!fs.existsSync(this.filePath)) return null;
      return JSON.parse(fs.readFileSync(this.filePath, "utf8")) as Phase14PersistedRiskState;
    } catch {
      return null;
    }
  }

  public saveState(state: Phase14PersistedRiskState): void {
    const dir = path.dirname(this.filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(this.filePath, JSON.stringify(state, null, 2), "utf8");
  }
}

export class InMemoryRiskStorageAdapter implements RiskStorageAdapter {
  private state: Phase14PersistedRiskState | null = null;
  private failOnSave = false;

  public setFailOnSave(fail: boolean): void {
    this.failOnSave = fail;
  }

  public loadState(): Phase14PersistedRiskState | null {
    return this.state ? structuredClone(this.state) : null;
  }

  public saveState(state: Phase14PersistedRiskState): void {
    if (this.failOnSave) {
      throw new Error("Simulated risk persistence write failure");
    }
    this.state = structuredClone(state);
  }
}

export function createDefaultRiskSettings(
  startingCapitalInr = 500_000,
  nowIso = new Date().toISOString()
): ConfigurableRiskSettings {
  return {
    dailyMaxLossInr: Math.abs(PHASE14_HARD_DAILY_LOSS_LIMIT_INR), // ₹5,000
    dailyProfitTargetInr: PHASE14_HARD_DAILY_PROFIT_TARGET_INR, // ₹1,000
    maxTradesPerDay: PHASE14_HARD_MAX_TRADES_PER_DAY, // 3
    maxConsecutiveLosses: PHASE14_HARD_MAX_CONSECUTIVE_LOSSES, // 2
    maxRiskPerTradeInr: null, // Removed: structural SL distance never rejected on fixed rupee risk
    maxRiskPerTradePct: null, // Removed
    maxTotalOpenPositionRiskInr: null, // Unlimited (aggregate ₹5,000 open-risk restriction removed)
    maxTotalOpenPositionRiskPct: null,
    maxPortfolioExposureInr: round2(startingCapitalInr * 0.6), // ₹300,000 (60%)
    maxPortfolioExposurePct: 60.0,
    maxSimultaneousPositions: null, // Unlimited simultaneous positions (old 3-position restriction removed)
    maxSectorExposureInr: round2(startingCapitalInr * 0.3), // ₹150,000 (30%)
    maxSectorExposurePct: 30.0,
    maxSingleSymbolExposureInr: round2(startingCapitalInr * 0.2), // ₹100,000 (20%)
    maxSingleSymbolExposurePct: 20.0,
    maxDataAgeSeconds: 300, // 5 minutes
    updatedAtIso: nowIso,
    updatedBy: "SYSTEM_SAFE_DEFAULTS",
  };
}

export class CentralizedRiskManagementEngine {
  private readonly paperEngine: PaperTradingOperationsEngine;
  private readonly dailyRiskController: DailyRiskController;
  private readonly safetyLock: BrokerSafetyLock;
  private readonly storage: RiskStorageAdapter;

  private settings: ConfigurableRiskSettings;
  private killSwitch: KillSwitchStatusSnapshot;
  private readonly pendingIntents = new Map<string, PendingPaperEntryIntent>();
  private readonly sectorBySymbol = new Map<string, string>();
  private readonly anomalies: PositionAnomalyRecord[] = [];
  private readonly auditLog: ImmutableRiskAuditEvent[] = [];

  private maxDrawdownInr = 0;
  private maxDrawdownPct = 0;
  private consecutiveApiErrors = 0;
  private unresolvedCriticalErrors: string[] = [];

  // Watchdog health overrides for fault injection & testing
  private riskEngineAvailable = true;
  private riskControllerAvailable = true;
  private scannerHealthState: WatchdogComponentHealth = "HEALTHY";
  private apiHealthState: WatchdogComponentHealth = "HEALTHY";

  constructor(options?: {
    paperEngine?: PaperTradingOperationsEngine;
    dailyRiskController?: DailyRiskController;
    safetyLock?: BrokerSafetyLock;
    storage?: RiskStorageAdapter;
    startingCapitalInr?: number;
    autoLoadOnInit?: boolean;
  }) {
    this.paperEngine = options?.paperEngine ?? defaultPaperOpsEngine;
    this.dailyRiskController =
      options?.dailyRiskController ?? new DailyRiskController(DEFAULT_NIFTY_CONFIG);
    this.safetyLock = options?.safetyLock ?? new BrokerSafetyLock();
    this.storage =
      options?.storage ??
      (process.env.NODE_ENV === "production"
        ? new SupabaseRiskStorageAdapter()
        : new FileRiskStorageAdapter());

    const startingCap =
      options?.startingCapitalInr ??
      this.paperEngine.getAccountOverview().startingCapitalInr;
    this.settings = createDefaultRiskSettings(startingCap);

    this.killSwitch = {
      state: "ARMED",
      isActive: false,
      autoEntryProcessingEnabled: true,
      entriesStoppedManually: false,
      manualStopReason: null,
      activeTrigger: null,
      triggerHistory: [],
      resetHistory: [],
      stateTransitions: [],
      pendingIntentsCancelledCount: 0,
    };

    if (options?.autoLoadOnInit !== false) {
      this.recoverPersistedState();
    }
  }

  /**
   * Restores Kill Switch state, settings, drawdown, anomalies, and audit log after restart.
   * NEVER silently resets an active Kill Switch on restart.
   */
  public recoverPersistedState(): void {
    const saved = this.storage.loadState();
    if (!saved) return;

    if (saved.settings) {
      this.settings = {
        ...saved.settings,
        // Hard limits can never be loosened
        dailyMaxLossInr: Math.abs(PHASE14_HARD_DAILY_LOSS_LIMIT_INR),
        dailyProfitTargetInr: PHASE14_HARD_DAILY_PROFIT_TARGET_INR,
        maxTradesPerDay: PHASE14_HARD_MAX_TRADES_PER_DAY,
        maxConsecutiveLosses: PHASE14_HARD_MAX_CONSECUTIVE_LOSSES,
      };
    }

    if (saved.killSwitch) {
      // Never auto-reset Kill Switch on restart!
      this.killSwitch = structuredClone(saved.killSwitch);
    }

    this.maxDrawdownInr = saved.maxDrawdownInr ?? 0;
    this.maxDrawdownPct = saved.maxDrawdownPct ?? 0;
    this.consecutiveApiErrors = saved.consecutiveApiErrors ?? 0;
    this.unresolvedCriticalErrors = [...(saved.unresolvedCriticalErrors ?? [])];

    this.anomalies.length = 0;
    for (const a of saved.anomalies ?? []) {
      this.anomalies.push({ ...a });
    }

    this.auditLog.length = 0;
    for (const ev of saved.auditLog ?? []) {
      this.auditLog.push(Object.freeze({ ...ev, riskValuesAtEvent: Object.freeze({ ...ev.riskValuesAtEvent }) }));
    }
  }

  private persistState(): void {
    try {
      this.storage.saveState({
        settings: this.settings,
        killSwitch: this.killSwitch,
        maxDrawdownInr: this.maxDrawdownInr,
        maxDrawdownPct: this.maxDrawdownPct,
        anomalies: this.anomalies,
        auditLog: this.auditLog,
        consecutiveApiErrors: this.consecutiveApiErrors,
        unresolvedCriticalErrors: this.unresolvedCriticalErrors,
      });
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : "Risk state persistence failure";
      if (!this.unresolvedCriticalErrors.includes(msg)) {
        this.unresolvedCriticalErrors.push(msg);
      }
    }
  }

  /**
   * Asserts that live trading and real broker execution are permanently disabled.
   */
  public assertPaperOnlySafety(): void {
    if (
      PHASE14_LIVE_TRADING_ENABLED !== false ||
      PHASE14_BROKER_EXECUTION_ENABLED !== false ||
      this.safetyLock.isLiveTrading() !== false ||
      this.safetyLock.isBrokerExecutionEnabled() !== false ||
      this.safetyLock.getLiveBrokerOrderCount() !== 0
    ) {
      throw new Error(
        "CRITICAL SAFETY VIOLATION: Live trading or broker execution detected in CentralizedRiskManagementEngine."
      );
    }
  }

  /**
   * Updates configurable risk settings on the backend.
   * Rejects any attempt to loosen DailyRiskController hard limits or set invalid/negative bounds.
   */
  public updateRiskSettings(
    updates: Partial<
      Omit<
        ConfigurableRiskSettings,
        | "dailyMaxLossInr"
        | "dailyProfitTargetInr"
        | "maxTradesPerDay"
        | "maxConsecutiveLosses"
        | "updatedAtIso"
        | "updatedBy"
      >
    > & {
      dailyMaxLossInr?: number;
      dailyProfitTargetInr?: number;
      maxTradesPerDay?: number;
      maxConsecutiveLosses?: number;
      actor?: string;
    }
  ): ConfigurableRiskSettings {
    this.assertPaperOnlySafety();

    const nowIso = new Date().toISOString();
    const actor = updates.actor ?? "RISK_DASHBOARD_OPERATOR";
    const cap = this.paperEngine.getAccountOverview().startingCapitalInr;

    // Block any attempt to loosen DailyRiskController hard limits
    if (
      updates.dailyMaxLossInr !== undefined &&
      updates.dailyMaxLossInr > Math.abs(PHASE14_HARD_DAILY_LOSS_LIMIT_INR)
    ) {
      throw new Error(
        `HARD_LIMIT_VIOLATION: Daily maximum loss limit cannot exceed ₹${Math.abs(PHASE14_HARD_DAILY_LOSS_LIMIT_INR)}.`
      );
    }
    if (
      updates.maxTradesPerDay !== undefined &&
      updates.maxTradesPerDay > PHASE14_HARD_MAX_TRADES_PER_DAY
    ) {
      throw new Error(
        `HARD_LIMIT_VIOLATION: Maximum trades per day cannot exceed ${PHASE14_HARD_MAX_TRADES_PER_DAY}.`
      );
    }
    if (
      updates.maxConsecutiveLosses !== undefined &&
      updates.maxConsecutiveLosses > PHASE14_HARD_MAX_CONSECUTIVE_LOSSES
    ) {
      throw new Error(
        `HARD_LIMIT_VIOLATION: Maximum consecutive losses cannot exceed ${PHASE14_HARD_MAX_CONSECUTIVE_LOSSES}.`
      );
    }

    // Validate configurable bounds
    const checkPositive = (val: number | undefined, name: string, maxAllowed: number) => {
      if (val !== undefined) {
        if (!Number.isFinite(val) || val <= 0 || val > maxAllowed) {
          throw new Error(
            `INVALID_RISK_SETTING: ${name} (${String(val)}) must be > 0 and <= ${maxAllowed}.`
          );
        }
      }
    };

    if (updates.maxRiskPerTradeInr !== null && updates.maxRiskPerTradeInr !== undefined) {
      checkPositive(updates.maxRiskPerTradeInr, "maxRiskPerTradeInr", 5_000);
    }
    if (updates.maxRiskPerTradePct !== null && updates.maxRiskPerTradePct !== undefined) {
      checkPositive(updates.maxRiskPerTradePct, "maxRiskPerTradePct", 5.0);
    }
    if (updates.maxTotalOpenPositionRiskInr !== null) {
      checkPositive(updates.maxTotalOpenPositionRiskInr, "maxTotalOpenPositionRiskInr", 15_000);
    }
    if (updates.maxTotalOpenPositionRiskPct !== null) {
      checkPositive(updates.maxTotalOpenPositionRiskPct, "maxTotalOpenPositionRiskPct", 10.0);
    }
    checkPositive(updates.maxPortfolioExposureInr, "maxPortfolioExposureInr", cap);
    checkPositive(updates.maxPortfolioExposurePct, "maxPortfolioExposurePct", 100.0);
    if (updates.maxSimultaneousPositions !== null) {
      checkPositive(updates.maxSimultaneousPositions, "maxSimultaneousPositions", 100);
    }
    checkPositive(updates.maxSectorExposureInr, "maxSectorExposureInr", cap);
    checkPositive(updates.maxSectorExposurePct, "maxSectorExposurePct", 100.0);
    checkPositive(updates.maxSingleSymbolExposureInr, "maxSingleSymbolExposureInr", cap);
    checkPositive(updates.maxSingleSymbolExposurePct, "maxSingleSymbolExposurePct", 100.0);
    checkPositive(updates.maxDataAgeSeconds, "maxDataAgeSeconds", 3600);

    const prevState = JSON.stringify(this.settings);
    this.settings = {
      ...this.settings,
      ...(updates.maxRiskPerTradeInr !== undefined
        ? {
            maxRiskPerTradeInr:
              updates.maxRiskPerTradeInr === null
                ? null
                : round2(updates.maxRiskPerTradeInr),
          }
        : {}),
      ...(updates.maxRiskPerTradePct !== undefined
        ? {
            maxRiskPerTradePct:
              updates.maxRiskPerTradePct === null
                ? null
                : round2(updates.maxRiskPerTradePct),
          }
        : {}),
      ...(updates.maxTotalOpenPositionRiskInr !== undefined
        ? {
            maxTotalOpenPositionRiskInr:
              updates.maxTotalOpenPositionRiskInr === null
                ? null
                : round2(updates.maxTotalOpenPositionRiskInr),
          }
        : {}),
      ...(updates.maxTotalOpenPositionRiskPct !== undefined
        ? {
            maxTotalOpenPositionRiskPct:
              updates.maxTotalOpenPositionRiskPct === null
                ? null
                : round2(updates.maxTotalOpenPositionRiskPct),
          }
        : {}),
      ...(updates.maxPortfolioExposureInr !== undefined
        ? { maxPortfolioExposureInr: round2(updates.maxPortfolioExposureInr) }
        : {}),
      ...(updates.maxPortfolioExposurePct !== undefined
        ? { maxPortfolioExposurePct: round2(updates.maxPortfolioExposurePct) }
        : {}),
      ...(updates.maxSimultaneousPositions !== undefined
        ? {
            maxSimultaneousPositions:
              updates.maxSimultaneousPositions === null
                ? null
                : Math.floor(updates.maxSimultaneousPositions),
          }
        : {}),
      ...(updates.maxSectorExposureInr !== undefined
        ? { maxSectorExposureInr: round2(updates.maxSectorExposureInr) }
        : {}),
      ...(updates.maxSectorExposurePct !== undefined
        ? { maxSectorExposurePct: round2(updates.maxSectorExposurePct) }
        : {}),
      ...(updates.maxSingleSymbolExposureInr !== undefined
        ? { maxSingleSymbolExposureInr: round2(updates.maxSingleSymbolExposureInr) }
        : {}),
      ...(updates.maxSingleSymbolExposurePct !== undefined
        ? { maxSingleSymbolExposurePct: round2(updates.maxSingleSymbolExposurePct) }
        : {}),
      ...(updates.maxDataAgeSeconds !== undefined
        ? { maxDataAgeSeconds: Math.floor(updates.maxDataAgeSeconds) }
        : {}),
      dailyMaxLossInr: Math.abs(PHASE14_HARD_DAILY_LOSS_LIMIT_INR),
      dailyProfitTargetInr: PHASE14_HARD_DAILY_PROFIT_TARGET_INR,
      maxTradesPerDay: PHASE14_HARD_MAX_TRADES_PER_DAY,
      maxConsecutiveLosses: PHASE14_HARD_MAX_CONSECUTIVE_LOSSES,
      updatedAtIso: nowIso,
      updatedBy: actor,
    };

    this.appendImmutableAuditEvent({
      eventType: "RISK_CONFIG_CHANGED",
      severity: "INFO",
      reason: `Risk settings updated by ${actor}. Hard DailyRiskController limits preserved.`,
      relatedTradeId: null,
      relatedSignalId: null,
      symbol: null,
      previousState: prevState,
      newState: JSON.stringify(this.settings),
      nowIso,
    });

    this.persistState();
    return structuredClone(this.settings);
  }

  /**
   * Registers a pending paper-entry intent so that if the Kill Switch triggers prior to execution,
   * all pending intents are automatically cancelled.
   */
  public registerPendingEntryIntent(params: {
    signalId: string;
    symbol: string;
    strategy: string;
    nowIso?: string;
  }): PendingPaperEntryIntent {
    const intent: PendingPaperEntryIntent = {
      intentId: `INTENT-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
      signalId: params.signalId,
      symbol: params.symbol.trim().toUpperCase(),
      strategy: params.strategy,
      createdAtIso: params.nowIso ?? new Date().toISOString(),
      status: "PENDING",
    };
    this.pendingIntents.set(intent.intentId, intent);
    return structuredClone(intent);
  }

  /**
   * Triggers the centralized Emergency Kill Switch.
   * Immediately blocks all new entries, disables automated entry processing,
   * cancels pending paper-entry intents, preserves open position monitoring,
   * logs affected positions, emits a CRITICAL alert, and requires manual acknowledgement + reset.
   */
  public triggerKillSwitch(params: {
    source: KillSwitchTriggerSource;
    reason: string;
    actor?: string;
    nowIso?: string;
  }): KillSwitchStatusSnapshot {
    this.assertPaperOnlySafety();

    const nowIso = params.nowIso ?? new Date().toISOString();
    const actor = params.actor ?? "CENTRALIZED_RISK_ENGINE";
    const prevState = this.killSwitch.state;

    const openPositions = this.paperEngine.getOpenPositions();
    const affectedPositionIds = openPositions.map((p) => p.tradeId);
    const affectedSymbols = Array.from(new Set(openPositions.map((p) => p.symbol)));

    const cancelledIntentIds: string[] = [];
    for (const intent of this.pendingIntents.values()) {
      if (intent.status === "PENDING") {
        intent.status = "CANCELLED_BY_KILL_SWITCH";
        cancelledIntentIds.push(intent.intentId);
        this.killSwitch.pendingIntentsCancelledCount += 1;
      }
    }

    const triggerRecord: KillSwitchTriggerRecord = {
      triggerId: `KS-TRIG-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
      source: params.source,
      reason: params.reason,
      triggeredBy: actor,
      triggeredAtIso: nowIso,
      affectedPositionIds,
      affectedSymbols,
      cancelledPendingIntentIds: cancelledIntentIds,
      acknowledged: false,
      acknowledgedBy: null,
      acknowledgedAtIso: null,
    };

    this.killSwitch.state = "TRIGGERED";
    this.killSwitch.isActive = true;
    this.killSwitch.autoEntryProcessingEnabled = false;
    this.killSwitch.activeTrigger = triggerRecord;
    this.killSwitch.triggerHistory.unshift(triggerRecord);

    const transition: KillSwitchStateTransitionRecord = {
      transitionId: `KS-TX-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
      fromState: prevState,
      toState: "TRIGGERED",
      reason: `[${params.source}] ${params.reason}`,
      actor,
      timestampIso: nowIso,
    };
    this.killSwitch.stateTransitions.unshift(transition);

    this.paperEngine.emitAlert({
      alertType: "ENGINE_STOPPED",
      severity: "CRITICAL",
      title: `EMERGENCY KILL SWITCH TRIGGERED (${params.source})`,
      message: `${params.reason} | All new paper entries blocked. ${openPositions.length} open position(s) remain monitored.`,
      dedupKey: `KILL_SWITCH_TRIGGERED::${triggerRecord.triggerId}`,
      nowIso,
    });

    this.appendImmutableAuditEvent({
      eventType: "KILL_SWITCH_TRIGGERED",
      severity: "CRITICAL",
      reason: `[${params.source}] ${params.reason} (Affected positions: ${affectedPositionIds.length}, Cancelled intents: ${cancelledIntentIds.length})`,
      relatedTradeId: affectedPositionIds[0] ?? null,
      relatedSignalId: null,
      symbol: affectedSymbols[0] ?? null,
      previousState: prevState,
      newState: "TRIGGERED",
      nowIso,
    });

    this.persistState();
    return structuredClone(this.killSwitch);
  }

  /**
   * Operator acknowledges an active Kill Switch trigger, advancing state from TRIGGERED -> RECOVERY_PENDING -> RESET_REQUIRED.
   */
  public acknowledgeKillSwitch(params: {
    actor: string;
    reviewNote?: string;
    nowIso?: string;
  }): KillSwitchStatusSnapshot {
    const nowIso = params.nowIso ?? new Date().toISOString();
    if (!this.killSwitch.isActive || !this.killSwitch.activeTrigger) {
      throw new Error("KILL_SWITCH_NOT_ACTIVE: Kill Switch is not currently triggered.");
    }

    const prevState = this.killSwitch.state;
    this.killSwitch.activeTrigger.acknowledged = true;
    this.killSwitch.activeTrigger.acknowledgedBy = params.actor;
    this.killSwitch.activeTrigger.acknowledgedAtIso = nowIso;

    // Transition TRIGGERED -> RECOVERY_PENDING -> RESET_REQUIRED
    this.killSwitch.stateTransitions.unshift({
      transitionId: `KS-TX-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
      fromState: prevState,
      toState: "RECOVERY_PENDING",
      reason: params.reviewNote ?? "Operator acknowledged Kill Switch trigger; verifying system recovery.",
      actor: params.actor,
      timestampIso: nowIso,
    });

    this.killSwitch.state = "RESET_REQUIRED";
    this.killSwitch.stateTransitions.unshift({
      transitionId: `KS-TX-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
      fromState: "RECOVERY_PENDING",
      toState: "RESET_REQUIRED",
      reason: "Kill Switch trigger acknowledged; explicit manual reset confirmation required.",
      actor: params.actor,
      timestampIso: nowIso,
    });

    this.appendImmutableAuditEvent({
      eventType: "KILL_SWITCH_ACKNOWLEDGED",
      severity: "WARNING",
      reason: `Kill Switch acknowledged by ${params.actor}: ${params.reviewNote ?? "Trigger reviewed"}`,
      relatedTradeId: null,
      relatedSignalId: null,
      symbol: null,
      previousState: prevState,
      newState: "RESET_REQUIRED",
      nowIso,
    });

    this.persistState();
    return structuredClone(this.killSwitch);
  }

  /**
   * Resets the Kill Switch back to ARMED only when ALL 6 security prerequisites pass:
   * 1. Trigger reason has been reviewed (acknowledged === true & reviewedTriggerReason === true)
   * 2. Risk system is healthy
   * 3. Market data is healthy
   * 4. No unresolved critical system errors exist
   * 5. Position states are reconciled
   * 6. User explicitly confirms reset (explicitConfirmation === true & non-empty resetReason)
   */
  public resetKillSwitch(params: {
    actor: string;
    resetReason: string;
    reviewedTriggerReason: boolean;
    explicitConfirmation: boolean;
    nowIso?: string;
  }): KillSwitchStatusSnapshot {
    this.assertPaperOnlySafety();
    const nowIso = params.nowIso ?? new Date().toISOString();

    if (!this.killSwitch.isActive) {
      throw new Error("KILL_SWITCH_ALREADY_ARMED: Kill Switch is not currently triggered.");
    }

    const rejectReset = (reason: string): never => {
      this.appendImmutableAuditEvent({
        eventType: "KILL_SWITCH_RESET_REJECTED",
        severity: "WARNING",
        reason,
        relatedTradeId: null,
        relatedSignalId: null,
        symbol: null,
        previousState: this.killSwitch.state,
        newState: this.killSwitch.state,
        nowIso,
      });
      this.persistState();
      throw new Error(`KILL_SWITCH_RESET_DENIED: ${reason}`);
    };

    if (!params.explicitConfirmation) {
      rejectReset("Explicit manual confirmation is required to reset the Kill Switch.");
    }
    if (!params.reviewedTriggerReason || !this.killSwitch.activeTrigger?.acknowledged) {
      rejectReset("Trigger reason must be explicitly acknowledged and reviewed before resetting.");
    }
    if (!params.resetReason || params.resetReason.trim().length < 5) {
      rejectReset("A descriptive reset reason (minimum 5 characters) is required.");
    }

    const watchdog = this.evaluateWatchdog(nowIso);
    if (watchdog.riskControllerHealth !== "HEALTHY" || !this.riskEngineAvailable) {
      rejectReset("Risk system is not HEALTHY. Cannot reset Kill Switch while risk engine is degraded.");
    }
    if (watchdog.marketDataHealth !== "HEALTHY") {
      rejectReset("Market data feed is not HEALTHY. Restore fresh market data before resetting Kill Switch.");
    }
    if (this.unresolvedCriticalErrors.length > 0) {
      rejectReset(
        `Unresolved critical system errors exist: ${this.unresolvedCriticalErrors.join("; ")}`
      );
    }
    if (watchdog.positionReconciliationHealth !== "HEALTHY") {
      rejectReset("Open position reconciliation failed. Resolve position anomalies before resetting.");
    }

    const prevState = this.killSwitch.state;
    const triggerReasonReviewed =
      this.killSwitch.activeTrigger?.reason ?? "Reviewed trigger";
    const triggerId = this.killSwitch.activeTrigger?.triggerId ?? null;

    const resetRecord: KillSwitchResetRecord = {
      resetId: `KS-RST-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
      triggerId,
      previousState: prevState,
      newState: "ARMED",
      triggerReasonReviewed,
      resetReason: params.resetReason.trim(),
      confirmedBy: params.actor,
      resetAtIso: nowIso,
    };

    this.killSwitch.state = "ARMED";
    this.killSwitch.isActive = false;
    this.killSwitch.autoEntryProcessingEnabled = true;
    this.killSwitch.activeTrigger = null;
    this.killSwitch.resetHistory.unshift(resetRecord);
    this.killSwitch.stateTransitions.unshift({
      transitionId: `KS-TX-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
      fromState: prevState,
      toState: "ARMED",
      reason: `Manual reset confirmed by ${params.actor}: ${params.resetReason.trim()}`,
      actor: params.actor,
      timestampIso: nowIso,
    });

    this.appendImmutableAuditEvent({
      eventType: "KILL_SWITCH_RESET",
      severity: "INFO",
      reason: `Kill Switch reset to ARMED by ${params.actor}: ${params.resetReason.trim()}`,
      relatedTradeId: null,
      relatedSignalId: null,
      symbol: null,
      previousState: prevState,
      newState: "ARMED",
      nowIso,
    });

    this.persistState();
    return structuredClone(this.killSwitch);
  }

  /**
   * Manual emergency control: STOP NEW ENTRIES or RESUME ENTRIES.
   * Stopping new entries blocks all new trade entries without closing existing open positions.
   */
  public setManualEntryStop(params: {
    stopped: boolean;
    reason?: string;
    actor?: string;
    nowIso?: string;
  }): KillSwitchStatusSnapshot {
    const nowIso = params.nowIso ?? new Date().toISOString();
    const actor = params.actor ?? "OPERATOR";
    const prev = this.killSwitch.entriesStoppedManually ? "ENTRIES_STOPPED" : "ENTRIES_ALLOWED";

    this.killSwitch.entriesStoppedManually = params.stopped;
    this.killSwitch.manualStopReason = params.stopped
      ? params.reason ?? `New entries manually paused by ${actor}.`
      : null;

    this.appendImmutableAuditEvent({
      eventType: params.stopped ? "EMERGENCY_STOP_ENTRIES" : "RESUME_ENTRIES",
      severity: params.stopped ? "WARNING" : "INFO",
      reason:
        this.killSwitch.manualStopReason ??
        `New entries resumed by ${actor}. Existing open positions remain monitored.`,
      relatedTradeId: null,
      relatedSignalId: null,
      symbol: null,
      previousState: prev,
      newState: params.stopped ? "ENTRIES_STOPPED" : "ENTRIES_ALLOWED",
      nowIso,
    });

    this.persistState();
    return structuredClone(this.killSwitch);
  }

  /**
   * Computes real-time Capital Protection metrics across the paper account and all open positions.
   */
  public getCapitalProtectionSnapshot(): CapitalProtectionSnapshot {
    const overview = this.paperEngine.getAccountOverview();
    const openPositions = this.paperEngine.getOpenPositions();

    const startingPaperCapitalInr = overview.startingCapitalInr;
    const realizedPnlInr = overview.realizedPnlInr;
    const unrealizedPnlInr = overview.unrealizedPnlInr;
    const currentEquityInr = overview.currentEquityInr;
    const peakEquityInr = overview.peakEquityInr;

    let openPositionExposureInr = 0;
    let riskAtStopInr = 0;
    const sectorExposureMap: Record<string, number> = {};
    const symbolExposureMap: Record<string, number> = {};

    for (const pos of openPositions) {
      const posExposure = round2(pos.entryPrice * pos.quantity);
      openPositionExposureInr = round2(openPositionExposureInr + posExposure);

      const perShareRisk = Math.max(0, Math.abs(pos.entryPrice - pos.stopLossPrice));
      const posRiskAtStop = round2(perShareRisk * pos.quantity);
      riskAtStopInr = round2(riskAtStopInr + posRiskAtStop);

      const sym = pos.symbol.toUpperCase();
      symbolExposureMap[sym] = round2((symbolExposureMap[sym] ?? 0) + posExposure);

      const sector = this.sectorBySymbol.get(sym) ?? "UNCLASSIFIED";
      sectorExposureMap[sector] = round2((sectorExposureMap[sector] ?? 0) + posExposure);
    }

    const currentCashInr = round2(
      startingPaperCapitalInr + realizedPnlInr - openPositionExposureInr
    );
    const availableCapitalInr = round2(Math.max(0, currentCashInr));
    const openPositionExposurePct =
      startingPaperCapitalInr > 0
        ? round2((openPositionExposureInr / startingPaperCapitalInr) * 100)
        : 0;
    const riskAtStopPct =
      startingPaperCapitalInr > 0
        ? round2((riskAtStopInr / startingPaperCapitalInr) * 100)
        : 0;

    const currentDrawdownInr = overview.drawdownInr;
    const currentDrawdownPct = overview.drawdownPct;
    if (currentDrawdownInr > this.maxDrawdownInr) {
      this.maxDrawdownInr = currentDrawdownInr;
    }
    if (currentDrawdownPct > this.maxDrawdownPct) {
      this.maxDrawdownPct = currentDrawdownPct;
    }

    const dailyRealizedPnlInr = overview.dailyPnlInr;
    const totalDailyPnlInr = round2(dailyRealizedPnlInr + unrealizedPnlInr);
    const dailyMaxLossAbs = Math.abs(PHASE14_HARD_DAILY_LOSS_LIMIT_INR); // 5000
    const dailyLossRemainingInr = round2(
      Math.max(0, dailyMaxLossAbs + Math.min(0, dailyRealizedPnlInr))
    );
    const dailyProfitTargetProgressPct = round2(
      Math.max(
        0,
        Math.min(
          100,
          (Math.max(0, dailyRealizedPnlInr) / PHASE14_HARD_DAILY_PROFIT_TARGET_INR) *
            100
        )
      )
    );

    const exposureBySector: Record<string, { exposureInr: number; exposurePct: number }> =
      {};
    for (const [sec, exp] of Object.entries(sectorExposureMap)) {
      exposureBySector[sec] = {
        exposureInr: exp,
        exposurePct:
          startingPaperCapitalInr > 0
            ? round2((exp / startingPaperCapitalInr) * 100)
            : 0,
      };
    }

    const exposureBySymbol: Record<string, { exposureInr: number; exposurePct: number }> =
      {};
    for (const [sym, exp] of Object.entries(symbolExposureMap)) {
      exposureBySymbol[sym] = {
        exposureInr: exp,
        exposurePct:
          startingPaperCapitalInr > 0
            ? round2((exp / startingPaperCapitalInr) * 100)
            : 0,
      };
    }

    return {
      startingPaperCapitalInr,
      currentCashInr,
      currentEquityInr,
      openPositionExposureInr,
      openPositionExposurePct,
      realizedPnlInr,
      unrealizedPnlInr,
      totalDailyPnlInr,
      dailyRealizedPnlInr,
      dailyLossRemainingInr,
      dailyProfitTargetProgressPct,
      peakEquityInr,
      currentDrawdownInr,
      currentDrawdownPct,
      maxDrawdownInr: this.maxDrawdownInr,
      maxDrawdownPct: this.maxDrawdownPct,
      riskAtStopInr,
      riskAtStopPct,
      availableCapitalInr,
      openPositionsCount: openPositions.length,
      tradesCountToday: Math.max(
        overview.dailyRisk.tradesCountToday,
        overview.dailyRisk.openTradesCreatedToday
      ),
      consecutiveLosses: overview.dailyRisk.consecutiveLosses,
      exposureBySector,
      exposureBySymbol,
    };
  }

  /**
   * Inspects open positions and portfolio metrics for any position/portfolio guardrails anomalies (Section 8).
   * Logs anomalies, emits alerts, and escalates critical anomalies to the Emergency Kill Switch.
   */
  public auditPositionsAndPortfolioGuardrails(
    positionsToInspect?: PaperMonitoredPosition[],
    nowIso = new Date().toISOString()
  ): PositionAnomalyRecord[] {
    const positions = positionsToInspect ?? this.paperEngine.getOpenPositions();
    const cap = this.getCapitalProtectionSnapshot();
    const detected: PositionAnomalyRecord[] = [];
    const seenSymbolStrategy = new Set<string>();

    const recordAnomaly = (params: {
      tradeId: string | null;
      symbol: string;
      anomalyType: PositionAnomalyRecord["anomalyType"];
      severity: "WARNING" | "CRITICAL";
      detail: string;
      escalateToKillSwitch: boolean;
    }) => {
      const anomaly: PositionAnomalyRecord = {
        anomalyId: `ANOM-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
        tradeId: params.tradeId,
        symbol: params.symbol,
        anomalyType: params.anomalyType,
        severity: params.severity,
        escalatedToKillSwitch: params.escalateToKillSwitch,
        detail: params.detail,
        detectedAtIso: nowIso,
      };
      this.anomalies.unshift(anomaly);
      if (this.anomalies.length > 200) this.anomalies.length = 200;
      detected.push(anomaly);

      this.appendImmutableAuditEvent({
        eventType: "POSITION_ANOMALY",
        severity: params.severity,
        reason: `[${params.anomalyType}] ${params.detail}`,
        relatedTradeId: params.tradeId,
        relatedSignalId: null,
        symbol: params.symbol,
        previousState: "PORTFOLIO_GUARDRAIL_CHECK",
        newState: params.escalateToKillSwitch ? "KILL_SWITCH_ESCALATED" : "ANOMALY_LOGGED",
        nowIso,
      });

      if (params.escalateToKillSwitch && !this.killSwitch.isActive) {
        this.triggerKillSwitch({
          source: "ABNORMAL_POSITION_DETECTED",
          reason: `[${params.anomalyType}] ${params.detail}`,
          actor: "PORTFOLIO_GUARDRAIL_WATCHDOG",
          nowIso,
        });
      }
    };

    if (
      this.settings.maxSimultaneousPositions !== null &&
      positions.length > this.settings.maxSimultaneousPositions
    ) {
      recordAnomaly({
        tradeId: null,
        symbol: "PORTFOLIO",
        anomalyType: "EXCESSIVE_SIMULTANEOUS_POSITIONS",
        severity: "WARNING",
        detail: `Open positions count (${positions.length}) exceeds maximum simultaneous positions (${this.settings.maxSimultaneousPositions}).`,
        escalateToKillSwitch: false,
      });
    }

    if (cap.openPositionExposureInr > this.settings.maxPortfolioExposureInr) {
      recordAnomaly({
        tradeId: null,
        symbol: "PORTFOLIO",
        anomalyType: "EXCESSIVE_PORTFOLIO_EXPOSURE",
        severity: "CRITICAL",
        detail: `Open portfolio exposure (₹${cap.openPositionExposureInr}) exceeds maximum portfolio exposure (₹${this.settings.maxPortfolioExposureInr}).`,
        escalateToKillSwitch: true,
      });
    }

    for (const [sec, info] of Object.entries(cap.exposureBySector)) {
      if (sec !== "UNCLASSIFIED" && info.exposureInr > this.settings.maxSectorExposureInr) {
        recordAnomaly({
          tradeId: null,
          symbol: sec,
          anomalyType: "CONCENTRATED_SECTOR_EXPOSURE",
          severity: "WARNING",
          detail: `Sector ${sec} exposure (₹${info.exposureInr}) exceeds sector limit (₹${this.settings.maxSectorExposureInr}).`,
          escalateToKillSwitch: false,
        });
      }
    }

    for (const pos of positions) {
      const key = `${pos.symbol.toUpperCase()}::${pos.strategy}`;
      if (seenSymbolStrategy.has(key)) {
        recordAnomaly({
          tradeId: pos.tradeId,
          symbol: pos.symbol,
          anomalyType: "DUPLICATE_POSITION",
          severity: "CRITICAL",
          detail: `Duplicate open position detected for ${pos.symbol} (${pos.strategy}).`,
          escalateToKillSwitch: true,
        });
      }
      seenSymbolStrategy.add(key);

      if (
        !Number.isFinite(pos.quantity) ||
        pos.quantity <= 0 ||
        !Number.isInteger(pos.quantity)
      ) {
        recordAnomaly({
          tradeId: pos.tradeId,
          symbol: pos.symbol,
          anomalyType: "NEGATIVE_OR_CORRUPTED_QUANTITY",
          severity: "CRITICAL",
          detail: `Corrupted or non-positive position quantity (${String(pos.quantity)}) on ${pos.symbol}.`,
          escalateToKillSwitch: true,
        });
      }

      if (!Number.isFinite(pos.stopLossPrice) || pos.stopLossPrice <= 0) {
        recordAnomaly({
          tradeId: pos.tradeId,
          symbol: pos.symbol,
          anomalyType: "MISSING_STOP_LOSS",
          severity: "CRITICAL",
          detail: `Active position ${pos.tradeId} (${pos.symbol}) is missing a valid stop-loss price.`,
          escalateToKillSwitch: true,
        });
      } else if (
        (pos.side === "LONG" && pos.stopLossPrice >= pos.entryPrice) ||
        (pos.side === "SHORT" && pos.stopLossPrice <= pos.entryPrice)
      ) {
        recordAnomaly({
          tradeId: pos.tradeId,
          symbol: pos.symbol,
          anomalyType: "INVALID_STOP_LOSS_DIRECTION",
          severity: "CRITICAL",
          detail: `Active position ${pos.tradeId} (${pos.symbol}) has invalid stop-loss direction (Side=${pos.side}, Entry=₹${pos.entryPrice}, SL=₹${pos.stopLossPrice}).`,
          escalateToKillSwitch: true,
        });
      }

      const posNotional = round2(pos.entryPrice * pos.quantity);
      if (posNotional > cap.startingPaperCapitalInr) {
        recordAnomaly({
          tradeId: pos.tradeId,
          symbol: pos.symbol,
          anomalyType: "POSITION_INCONSISTENT_WITH_CAPITAL",
          severity: "CRITICAL",
          detail: `Position ${pos.tradeId} notional value (₹${posNotional}) exceeds entire account starting capital (₹${cap.startingPaperCapitalInr}).`,
          escalateToKillSwitch: true,
        });
      } else if (posNotional > this.settings.maxSingleSymbolExposureInr) {
        recordAnomaly({
          tradeId: pos.tradeId,
          symbol: pos.symbol,
          anomalyType: "ABNORMALLY_LARGE_POSITION_SIZE",
          severity: "WARNING",
          detail: `Position ${pos.tradeId} notional value (₹${posNotional}) exceeds max single-symbol exposure (₹${this.settings.maxSingleSymbolExposureInr}).`,
          escalateToKillSwitch: false,
        });
      }

      const expectedRiskInr = round2(
        Math.abs(pos.entryPrice - pos.stopLossPrice) * pos.quantity
      );
      if (Math.abs(expectedRiskInr - pos.riskExposureInr) > 1.0) {
        recordAnomaly({
          tradeId: pos.tradeId,
          symbol: pos.symbol,
          anomalyType: "RISK_CALCULATION_MISMATCH",
          severity: "CRITICAL",
          detail: `Position ${pos.tradeId} risk calculation mismatch: recorded ₹${pos.riskExposureInr} vs expected ₹${expectedRiskInr}.`,
          escalateToKillSwitch: true,
        });
      }
    }

    if (detected.length > 0) {
      this.persistState();
    }
    return detected;
  }

  /**
   * Section 9 — System Health Watchdog monitoring all 8 infrastructure subsystems.
   * Fails CLOSED if any critical subsystem or risk validation check cannot be completed.
   */
  public evaluateWatchdog(nowIso = new Date().toISOString()): RiskWatchdogSnapshot {
    const sysStatus = this.paperEngine.getSystemStatus();
    const overview = this.paperEngine.getAccountOverview();
    const openPositions = this.paperEngine.getOpenPositions();

    const detectedIssues: string[] = [];

    // 1. Paper engine health
    const paperEngineHealth: WatchdogComponentHealth =
      sysStatus.paperEngineStatus === "RUNNING" ? "HEALTHY" : "FAILED";
    if (paperEngineHealth !== "HEALTHY") {
      detectedIssues.push(`Paper engine is ${sysStatus.paperEngineStatus}.`);
    }

    // 2. Scanner health
    const scannerHealth: WatchdogComponentHealth =
      this.scannerHealthState !== "HEALTHY"
        ? this.scannerHealthState
        : !sysStatus.lastScannerRunIso
        ? "FAILED"
        : sysStatus.scannerStatus === "DEGRADED"
        ? "WARNING"
        : "HEALTHY";
    if (scannerHealth !== "HEALTHY") {
      detectedIssues.push("Scanner execution is missing or degraded.");
    }

    // 3. Market data health
    const hasStaleOrUnavailable = openPositions.some(
      (p) => p.dataFreshness !== "FRESH"
    );
    const marketDataHealth: WatchdogComponentHealth =
      sysStatus.marketDataConnection === "DISCONNECTED"
        ? "FAILED"
        : sysStatus.marketDataConnection === "STALE"
        ? "WARNING"
        : "HEALTHY";
    if (marketDataHealth !== "HEALTHY") {
      detectedIssues.push(
        `Market data connection is ${sysStatus.marketDataConnection}.`
      );
    } else if (hasStaleOrUnavailable) {
      detectedIssues.push(
        "One or more existing open positions have delayed/stale last tick."
      );
    }

    // 4. API health
    const apiHealth: WatchdogComponentHealth =
      this.apiHealthState !== "HEALTHY"
        ? this.apiHealthState
        : this.consecutiveApiErrors >= 3
        ? "FAILED"
        : this.consecutiveApiErrors > 0
        ? "WARNING"
        : "HEALTHY";
    if (apiHealth !== "HEALTHY") {
      detectedIssues.push(
        `API health degraded (${this.consecutiveApiErrors} consecutive errors).`
      );
    }

    // 5. Persistence health
    const persistenceHealth: WatchdogComponentHealth =
      sysStatus.databaseHealth === "HEALTHY" ? "HEALTHY" : "FAILED";
    if (persistenceHealth !== "HEALTHY") {
      detectedIssues.push(
        `Persistence failure: ${sysStatus.databaseLastError ?? "Database write error"}.`
      );
    }

    // 6. Position reconciliation & account balance sanity
    const invalidBalance =
      !Number.isFinite(overview.paperAccountBalanceInr) ||
      overview.paperAccountBalanceInr <= 0 ||
      !Number.isFinite(overview.currentEquityInr) ||
      overview.currentEquityInr <= 0;
    const criticalPositionAnomaly = openPositions.some(
      (p) =>
        !Number.isFinite(p.quantity) ||
        p.quantity <= 0 ||
        !Number.isFinite(p.stopLossPrice) ||
        p.stopLossPrice <= 0 ||
        Math.abs(
          Math.abs(p.entryPrice - p.stopLossPrice) * p.quantity -
            p.riskExposureInr
        ) > 1.0
    );
    const positionReconciliationHealth: WatchdogComponentHealth =
      invalidBalance || criticalPositionAnomaly ? "FAILED" : "HEALTHY";
    if (invalidBalance) {
      detectedIssues.push(
        `Invalid paper account balance or equity (${overview.paperAccountBalanceInr}).`
      );
    }
    if (criticalPositionAnomaly) {
      detectedIssues.push("Position state or risk reconciliation mismatch.");
    }

    // 7. Risk controller health
    const riskControllerHealth: WatchdogComponentHealth =
      !this.riskEngineAvailable || !this.riskControllerAvailable
        ? "FAILED"
        : "HEALTHY";
    if (riskControllerHealth !== "HEALTHY") {
      detectedIssues.push("Centralized Risk Engine or DailyRiskController is unavailable.");
    }

    // 8. Kill Switch health
    const killSwitchHealth: WatchdogComponentHealth = this.killSwitch.isActive
      ? "WARNING"
      : "HEALTHY";

    const failClosedActive =
      paperEngineHealth === "FAILED" ||
      riskControllerHealth === "FAILED" ||
      positionReconciliationHealth === "FAILED" ||
      apiHealth === "FAILED";

    const overallWatchdogHealth: WatchdogComponentHealth = failClosedActive
      ? "FAILED"
      : marketDataHealth !== "HEALTHY" ||
        scannerHealth !== "HEALTHY" ||
        persistenceHealth !== "HEALTHY" ||
        killSwitchHealth !== "HEALTHY"
      ? "WARNING"
      : "HEALTHY";

    return {
      overallWatchdogHealth,
      failClosedActive,
      paperEngineHealth,
      scannerHealth,
      marketDataHealth,
      apiHealth,
      persistenceHealth,
      positionReconciliationHealth,
      riskControllerHealth,
      killSwitchHealth,
      consecutiveApiErrors: this.consecutiveApiErrors,
      unresolvedCriticalErrors: [...this.unresolvedCriticalErrors],
      detectedIssues,
      lastCheckedAtIso: nowIso,
    };
  }

  /**
   * Simulates or clears fault conditions on the Risk Engine / Watchdog for testing fail-closed behavior.
   */
  public setWatchdogFaultState(params: {
    riskEngineAvailable?: boolean;
    riskControllerAvailable?: boolean;
    consecutiveApiErrors?: number;
    scannerHealthState?: WatchdogComponentHealth;
    unresolvedCriticalErrors?: string[];
    nowIso?: string;
  }): void {
    const nowIso = params.nowIso ?? new Date().toISOString();
    if (params.riskEngineAvailable !== undefined) {
      this.riskEngineAvailable = params.riskEngineAvailable;
      if (!params.riskEngineAvailable && !this.killSwitch.isActive) {
        this.triggerKillSwitch({
          source: "RISK_ENGINE_FAILURE",
          reason: "Centralized Risk Engine reported unavailable — failing closed.",
          actor: "RISK_WATCHDOG",
          nowIso,
        });
      }
    }
    if (params.riskControllerAvailable !== undefined) {
      this.riskControllerAvailable = params.riskControllerAvailable;
    }
    if (params.consecutiveApiErrors !== undefined) {
      this.consecutiveApiErrors = params.consecutiveApiErrors;
      if (params.consecutiveApiErrors >= 3 && !this.killSwitch.isActive) {
        this.triggerKillSwitch({
          source: "REPEATED_EXECUTION_ERRORS",
          reason: `Detected ${params.consecutiveApiErrors} repeated execution/API errors.`,
          actor: "RISK_WATCHDOG",
          nowIso,
        });
      }
    }
    if (params.scannerHealthState !== undefined) {
      this.scannerHealthState = params.scannerHealthState;
    }
    if (params.unresolvedCriticalErrors !== undefined) {
      this.unresolvedCriticalErrors = [...params.unresolvedCriticalErrors];
    }
    this.persistState();
  }

  /**
   * Computes the current centralized risk lock state (Section 7) and maps it to the 4 dashboard statuses (Section 10).
   */
  public getRiskLockState(nowIso = new Date().toISOString()): {
    riskLockState: CentralizedRiskLockState;
    dashboardRiskStatus: DashboardRiskStatusBadge;
    reason: string;
  } {
    const watchdog = this.evaluateWatchdog(nowIso);
    const cap = this.getCapitalProtectionSnapshot();
    const overview = this.paperEngine.getAccountOverview();
    const dr = overview.dailyRisk;

    if (!this.riskEngineAvailable || !this.riskControllerAvailable || watchdog.failClosedActive) {
      return {
        riskLockState: "SYSTEM_RISK_FAILURE",
        dashboardRiskStatus: "CRITICAL",
        reason:
          watchdog.detectedIssues.join(" | ") ||
          "System risk validation dependency failed — FAIL CLOSED active.",
      };
    }

    if (this.killSwitch.isActive) {
      return {
        riskLockState: "KILL_SWITCH_ACTIVE",
        dashboardRiskStatus: "CRITICAL",
        reason:
          this.killSwitch.activeTrigger?.reason ??
          "Emergency Kill Switch is ACTIVE. All new paper entries are blocked.",
      };
    }

    if (dr.isDailyProfitLocked || dr.dailyPnl >= PHASE14_HARD_DAILY_PROFIT_TARGET_INR) {
      return {
        riskLockState: "DAILY_TARGET_REACHED",
        dashboardRiskStatus: "LOCKED",
        reason:
          dr.lockReason ??
          `Daily net profit target reached (+₹${PHASE14_HARD_DAILY_PROFIT_TARGET_INR}). New entries locked for today.`,
      };
    }

    const openRiskLimitReached =
      this.settings.maxTotalOpenPositionRiskInr !== null &&
      cap.riskAtStopInr >= this.settings.maxTotalOpenPositionRiskInr;
    const positionCountLimitReached =
      this.settings.maxSimultaneousPositions !== null &&
      cap.openPositionsCount >= this.settings.maxSimultaneousPositions;

    if (
      this.killSwitch.entriesStoppedManually ||
      dr.isDailyLossLocked ||
      dr.dailyPnl <= PHASE14_HARD_DAILY_LOSS_LIMIT_INR ||
      dr.isTradeLocked ||
      cap.tradesCountToday >= this.settings.maxTradesPerDay ||
      cap.consecutiveLosses >= this.settings.maxConsecutiveLosses ||
      openRiskLimitReached ||
      positionCountLimitReached
    ) {
      const reason = this.killSwitch.entriesStoppedManually
        ? this.killSwitch.manualStopReason ?? "New entries stopped manually by operator."
        : dr.lockReason ??
          (openRiskLimitReached
            ? `Total open-position risk-at-stop (₹${cap.riskAtStopInr}) reached limit (₹${this.settings.maxTotalOpenPositionRiskInr}).`
            : `Maximum simultaneous positions (${this.settings.maxSimultaneousPositions}) reached.`);
      return {
        riskLockState: "RISK_LIMIT_REACHED",
        dashboardRiskStatus: "LOCKED",
        reason,
      };
    }

    // Check warning thresholds (>= 70% of daily loss limit, >= 70% of open risk if configured, or 1 consecutive loss)
    if (
      cap.dailyLossRemainingInr <= this.settings.dailyMaxLossInr * 0.3 ||
      (this.settings.maxTotalOpenPositionRiskInr !== null &&
        cap.riskAtStopInr >= this.settings.maxTotalOpenPositionRiskInr * 0.7) ||
      cap.consecutiveLosses >= 1 ||
      watchdog.overallWatchdogHealth === "WARNING"
    ) {
      return {
        riskLockState: "RISK_WARNING",
        dashboardRiskStatus: "WARNING",
        reason:
          "Approaching risk threshold (consecutive loss or elevated portfolio risk/data warning).",
      };
    }

    return {
      riskLockState: "RISK_NORMAL",
      dashboardRiskStatus: "NORMAL",
      reason: "All daily, per-trade, and portfolio risk guardrails are within normal limits.",
    };
  }

  /**
   * Section 2 — Centralized Risk Engine evaluation of every paper-trade entry request before execution.
   * Evaluates all 12 mandatory checks and fails closed on any failure.
   */
  public evaluatePaperTradeEntryRisk(
    request: CentralizedRiskEntryRequest
  ): CentralizedRiskEvaluationResult {
    this.assertPaperOnlySafety();

    const nowIso = request.signalTimestampIso ?? new Date().toISOString();
    const symbol = (request.symbol || "").trim().toUpperCase();
    const strategy = (request.strategy || "").trim();
    const side = request.side ?? "LONG";
    const sector = (request.sector || "UNCLASSIFIED").trim().toUpperCase();

    const capBefore = this.getCapitalProtectionSnapshot();
    const watchdog = this.evaluateWatchdog(nowIso);
    const failedChecks: string[] = [];
    const passedChecks: string[] = [];
    let primaryRejectionCode: RiskRejectionCode | null = null;
    let primaryRejectionReason: string | null = null;

    const addFailure = (code: RiskRejectionCode, reason: string) => {
      failedChecks.push(`[${code}] ${reason}`);
      if (!primaryRejectionCode) {
        primaryRejectionCode = code;
        primaryRejectionReason = reason;
      }
    };

    // 1. Kill-switch status
    if (this.killSwitch.isActive) {
      addFailure(
        "KILL_SWITCH_ACTIVE",
        `Emergency Kill Switch is ${this.killSwitch.state}: ${this.killSwitch.activeTrigger?.reason ?? "Entries locked"}.`
      );
    } else {
      passedChecks.push("KILL_SWITCH_STATUS_ARMED");
    }

    // 2. Manual entry stop status
    if (this.killSwitch.entriesStoppedManually) {
      addFailure(
        "MANUAL_ENTRY_STOP_ACTIVE",
        this.killSwitch.manualStopReason ?? "Operator manually paused new paper entries."
      );
    } else {
      passedChecks.push("MANUAL_ENTRY_CONTROL_OPEN");
    }

    // 3. System health & Risk Engine availability (Fail-Closed)
    if (!this.riskEngineAvailable || !this.riskControllerAvailable) {
      addFailure(
        "SYSTEM_RISK_FAILURE",
        "Centralized Risk Engine or DailyRiskController is unavailable — failing closed."
      );
    } else if (watchdog.failClosedActive) {
      addFailure(
        "WATCHDOG_HEALTH_FAILURE",
        `System Health Watchdog failed closed: ${watchdog.detectedIssues.join("; ")}`
      );
    } else {
      passedChecks.push("SYSTEM_HEALTH_WATCHDOG_PASSED");
    }

    // 4. Daily risk validation (DailyRiskController: -₹5,000 loss, +₹1,000 profit, 3 max trades, 2 consecutive losses)
    const overview = this.paperEngine.getAccountOverview();
    const dr = overview.dailyRisk;
    if (dr.isDailyLossLocked || dr.dailyPnl <= PHASE14_HARD_DAILY_LOSS_LIMIT_INR) {
      if (!this.killSwitch.isActive) {
        this.triggerKillSwitch({
          source: "DAILY_MAX_LOSS_REACHED",
          reason: `Daily maximum loss limit reached (₹${dr.dailyPnl} <= -₹${this.settings.dailyMaxLossInr}).`,
          actor: "DAILY_RISK_CONTROLLER",
          nowIso,
        });
      }
      addFailure(
        "DAILY_LOSS_LIMIT_REACHED",
        `Daily maximum loss limit reached (₹${dr.dailyPnl}).`
      );
    } else if (
      dr.isDailyProfitLocked ||
      dr.dailyPnl >= PHASE14_HARD_DAILY_PROFIT_TARGET_INR
    ) {
      addFailure(
        "DAILY_PROFIT_TARGET_REACHED",
        `Daily profit target (+₹${this.settings.dailyProfitTargetInr}) reached.`
      );
    } else if (capBefore.tradesCountToday >= this.settings.maxTradesPerDay) {
      addFailure(
        "MAX_TRADES_PER_DAY_REACHED",
        `Maximum trades per day (${this.settings.maxTradesPerDay}) reached.`
      );
    } else if (capBefore.consecutiveLosses >= this.settings.maxConsecutiveLosses) {
      addFailure(
        "MAX_CONSECUTIVE_LOSSES_REACHED",
        `Maximum consecutive losses (${this.settings.maxConsecutiveLosses}) reached.`
      );
    } else {
      passedChecks.push("DAILY_RISK_CONTROLLER_PASSED");
    }

    // 5. Market data freshness validation
    const isStaleByFlag =
      request.dataFreshness !== undefined && request.dataFreshness !== "FRESH";
    const isStaleByAge =
      request.dataAgeSeconds !== undefined &&
      request.dataAgeSeconds !== null &&
      request.dataAgeSeconds > this.settings.maxDataAgeSeconds;
    const isStaleByTimestamp =
      request.dataTimestampIso !== undefined &&
      Date.parse(nowIso) - Date.parse(request.dataTimestampIso) >
        this.settings.maxDataAgeSeconds * 1000;

    if (
      isStaleByFlag ||
      isStaleByAge ||
      isStaleByTimestamp ||
      watchdog.marketDataHealth !== "HEALTHY"
    ) {
      addFailure(
        "STALE_OR_MISSING_MARKET_DATA",
        `Market data for ${symbol} is stale or unavailable. Fresh market data is required for entry.`
      );
    } else {
      passedChecks.push("MARKET_DATA_FRESHNESS_VERIFIED");
    }

    // 6. Stop-loss validation
    const entryPrice = Number(request.entryPrice);
    const slPrice =
      request.stopLossPrice !== null && request.stopLossPrice !== undefined
        ? Number(request.stopLossPrice)
        : NaN;

    if (!Number.isFinite(entryPrice) || entryPrice <= 0) {
      addFailure("POSITION_ANOMALY_DETECTED", `Invalid entry price (${String(request.entryPrice)}).`);
    }

    const isSlValid =
      Number.isFinite(slPrice) &&
      slPrice > 0 &&
      ((side === "LONG" && slPrice < entryPrice) ||
        (side === "SHORT" && slPrice > entryPrice));

    if (!isSlValid) {
      addFailure(
        "MISSING_OR_INVALID_STOP_LOSS",
        `Mandatory initial stop-loss is missing or invalid for ${side} entry on ${symbol} (Entry=${String(request.entryPrice)}, SL=${String(request.stopLossPrice)}).`
      );
    } else {
      passedChecks.push("STOP_LOSS_VALIDATED");
    }

    // 7. Determine quantity and proposed risk/exposure
    let quantity = 0;
    if (request.quantity !== undefined && request.quantity !== null) {
      if (
        !Number.isFinite(request.quantity) ||
        request.quantity <= 0 ||
        !Number.isInteger(request.quantity)
      ) {
        addFailure(
          "POSITION_ANOMALY_DETECTED",
          `Invalid or negative position quantity (${String(request.quantity)}).`
        );
      } else {
        quantity = request.quantity;
      }
    } else if (isSlValid && entryPrice > 0) {
      quantity = this.paperEngine.calculatePositionQuantity({
        entryPrice,
        stopLossPrice: slPrice,
        allocatedCapitalInr: request.allocatedCapitalInr,
        maxRiskPct: request.maxRiskPct,
      });
    }

    const proposedTradeExposureInr =
      entryPrice > 0 && quantity > 0 ? round2(entryPrice * quantity) : 0;
    const proposedTradeRiskAtStopInr =
      isSlValid && quantity > 0
        ? round2(Math.abs(entryPrice - slPrice) * quantity)
        : 0;

    // 8. Duplicate symbol/strategy & duplicate signal ID protection
    const openPositions = this.paperEngine.getOpenPositions();
    const snap = this.paperEngine.getSnapshot();
    const isDupSignal = snap.processedSignalIds.includes(request.signalId);
    const isDupSymbolStrategy = openPositions.some(
      (p) => p.symbol === symbol && p.strategy === strategy
    );
    if (isDupSignal || isDupSymbolStrategy) {
      addFailure(
        "DUPLICATE_SYMBOL_STRATEGY_Or_SIGNAL",
        `Duplicate signal (${request.signalId}) or active position for ${symbol} (${strategy}) blocked.`
      );
    } else {
      passedChecks.push("DUPLICATE_PROTECTION_PASSED");
    }

    // 9. Position count limit (only if explicitly configured; null = unlimited)
    if (
      this.settings.maxSimultaneousPositions !== null &&
      openPositions.length + 1 > this.settings.maxSimultaneousPositions
    ) {
      addFailure(
        "MAX_SIMULTANEOUS_POSITIONS_EXCEEDED",
        `Opening ${symbol} would result in ${openPositions.length + 1} open positions (limit: ${this.settings.maxSimultaneousPositions}).`
      );
    } else {
      passedChecks.push("POSITION_COUNT_LIMIT_PASSED");
    }

    // 10. Maximum per-position risk (only if explicitly configured; null = removed) & single-symbol exposure
    if (
      this.settings.maxRiskPerTradeInr !== null ||
      this.settings.maxRiskPerTradePct !== null
    ) {
      const maxAllowedPerTradeRiskInr = Math.min(
        this.settings.maxRiskPerTradeInr ?? Number.MAX_SAFE_INTEGER,
        this.settings.maxRiskPerTradePct !== null
          ? round2(
              (capBefore.startingPaperCapitalInr *
                this.settings.maxRiskPerTradePct) /
                100
            )
          : Number.MAX_SAFE_INTEGER
      );
      if (proposedTradeRiskAtStopInr > maxAllowedPerTradeRiskInr) {
        addFailure(
          "PER_TRADE_RISK_EXCEEDED",
          `Proposed trade risk-at-stop (₹${proposedTradeRiskAtStopInr}) exceeds per-trade risk limit (₹${maxAllowedPerTradeRiskInr}).`
        );
      } else {
        passedChecks.push("PER_TRADE_RISK_PASSED");
      }
    } else {
      passedChecks.push("PER_TRADE_RISK_PASSED");
    }

    const existingSymExposure =
      capBefore.exposureBySymbol[symbol]?.exposureInr ?? 0;
    const symbolExposureAfterInr = round2(
      existingSymExposure + proposedTradeExposureInr
    );
    const maxAllowedSymbolExpInr = Math.min(
      this.settings.maxSingleSymbolExposureInr,
      round2(
        (capBefore.startingPaperCapitalInr *
          this.settings.maxSingleSymbolExposurePct) /
          100
      )
    );
    if (symbolExposureAfterInr > maxAllowedSymbolExpInr) {
      addFailure(
        "SINGLE_SYMBOL_EXPOSURE_EXCEEDED",
        `Proposed exposure on ${symbol} (₹${symbolExposureAfterInr}) exceeds single-symbol limit (₹${maxAllowedSymbolExpInr}).`
      );
    } else {
      passedChecks.push("SINGLE_SYMBOL_EXPOSURE_PASSED");
    }

    // 11. Maximum total open-position risk (only if explicitly configured; null = removed), portfolio exposure, and available capital
    const portfolioRiskAtStopAfterInr = round2(
      capBefore.riskAtStopInr + proposedTradeRiskAtStopInr
    );
    if (
      this.settings.maxTotalOpenPositionRiskInr !== null ||
      this.settings.maxTotalOpenPositionRiskPct !== null
    ) {
      const maxAllowedTotalOpenRiskInr = Math.min(
        this.settings.maxTotalOpenPositionRiskInr ?? Number.MAX_SAFE_INTEGER,
        this.settings.maxTotalOpenPositionRiskPct !== null
          ? round2(
              (capBefore.startingPaperCapitalInr *
                this.settings.maxTotalOpenPositionRiskPct) /
                100
            )
          : Number.MAX_SAFE_INTEGER
      );
      if (portfolioRiskAtStopAfterInr > maxAllowedTotalOpenRiskInr) {
        addFailure(
          "TOTAL_OPEN_RISK_EXCEEDED",
          `Portfolio risk-at-stop after trade (₹${portfolioRiskAtStopAfterInr}) exceeds total open-position risk limit (₹${maxAllowedTotalOpenRiskInr}).`
        );
      } else {
        passedChecks.push("TOTAL_OPEN_RISK_PASSED");
      }
    } else {
      passedChecks.push("TOTAL_OPEN_RISK_PASSED");
    }

    const portfolioExposureAfterInr = round2(
      capBefore.openPositionExposureInr + proposedTradeExposureInr
    );
    const maxAllowedPortfolioExpInr = Math.min(
      this.settings.maxPortfolioExposureInr,
      round2(
        (capBefore.startingPaperCapitalInr *
          this.settings.maxPortfolioExposurePct) /
          100
      )
    );
    if (portfolioExposureAfterInr > maxAllowedPortfolioExpInr) {
      addFailure(
        "PORTFOLIO_EXPOSURE_EXCEEDED",
        `Portfolio exposure after trade (₹${portfolioExposureAfterInr}) exceeds max portfolio exposure (₹${maxAllowedPortfolioExpInr}).`
      );
    } else {
      passedChecks.push("PORTFOLIO_EXPOSURE_PASSED");
    }

    if (proposedTradeExposureInr > capBefore.availableCapitalInr) {
      addFailure(
        "INSUFFICIENT_AVAILABLE_CAPITAL",
        `Proposed trade capital (₹${proposedTradeExposureInr}) exceeds available paper capital (₹${capBefore.availableCapitalInr}).`
      );
    } else {
      passedChecks.push("AVAILABLE_CAPITAL_PASSED");
    }

    // 12. Sector concentration limit
    if (sector !== "UNCLASSIFIED") {
      const existingSectorExp =
        capBefore.exposureBySector[sector]?.exposureInr ?? 0;
      const sectorExpAfterInr = round2(
        existingSectorExp + proposedTradeExposureInr
      );
      const maxAllowedSectorExpInr = Math.min(
        this.settings.maxSectorExposureInr,
        round2(
          (capBefore.startingPaperCapitalInr *
            this.settings.maxSectorExposurePct) /
            100
        )
      );
      if (sectorExpAfterInr > maxAllowedSectorExpInr) {
        addFailure(
          "SECTOR_CONCENTRATION_EXCEEDED",
          `Sector ${sector} exposure after trade (₹${sectorExpAfterInr}) exceeds sector concentration limit (₹${maxAllowedSectorExpInr}).`
        );
      } else {
        passedChecks.push("SECTOR_CONCENTRATION_PASSED");
      }
    }

    const allowed = failedChecks.length === 0;
    const stateAfter = this.getRiskLockState(nowIso);

    const auditEvent = this.appendImmutableAuditEvent({
      eventType: allowed ? "TRADE_ALLOWED" : "TRADE_REJECTED",
      severity: allowed ? "INFO" : "WARNING",
      reason: allowed
        ? `Approved paper entry for ${symbol} (${strategy}): Risk-at-stop ₹${proposedTradeRiskAtStopInr}, Exposure ₹${proposedTradeExposureInr}.`
        : `Rejected paper entry for ${symbol} (${strategy}) [${primaryRejectionCode}]: ${primaryRejectionReason}`,
      relatedTradeId: null,
      relatedSignalId: request.signalId,
      symbol,
      proposedTradeRiskInr: proposedTradeRiskAtStopInr,
      previousState: stateAfter.riskLockState,
      newState: stateAfter.riskLockState,
      nowIso,
    });

    this.persistState();

    return {
      allowed,
      rejectionCode: primaryRejectionCode,
      rejectionReason: primaryRejectionReason,
      failedChecks,
      passedChecks,
      riskLockState: stateAfter.riskLockState,
      dashboardRiskStatus: stateAfter.dashboardRiskStatus,
      proposedTradeRiskAtStopInr,
      proposedTradeExposureInr,
      portfolioRiskAtStopBeforeInr: capBefore.riskAtStopInr,
      portfolioRiskAtStopAfterInr,
      portfolioExposureBeforeInr: capBefore.openPositionExposureInr,
      portfolioExposureAfterInr,
      availableCapitalBeforeInr: capBefore.availableCapitalInr,
      availableCapitalAfterInr: round2(
        Math.max(0, capBefore.availableCapitalInr - proposedTradeExposureInr)
      ),
      auditEventId: auditEvent.eventId,
    };
  }

  /**
   * Evaluates a paper trade request through the Centralized Risk Engine AND executes it
   * in the PaperTradingOperationsEngine only if all 12 risk checks pass.
   */
  public validateAndExecutePaperTrade(request: CentralizedRiskEntryRequest): {
    evaluation: CentralizedRiskEvaluationResult;
    position: PaperMonitoredPosition | null;
  } {
    const evaluation = this.evaluatePaperTradeEntryRisk(request);
    if (!evaluation.allowed) {
      return { evaluation, position: null };
    }

    const sym = request.symbol.trim().toUpperCase();
    if (request.sector) {
      this.sectorBySymbol.set(sym, request.sector.trim().toUpperCase());
    }

    const position = this.paperEngine.executePaperSignalEntry({
      ...request,
      quantity:
        request.quantity ??
        Math.max(
          1,
          Math.round(evaluation.proposedTradeExposureInr / request.entryPrice)
        ),
    });

    return { evaluation, position };
  }

  /**
   * Appends an immutable (`Object.freeze`) event to the risk audit log.
   */
  private appendImmutableAuditEvent(params: {
    eventType: RiskAuditEventType;
    severity: "INFO" | "WARNING" | "CRITICAL";
    reason: string;
    relatedTradeId: string | null;
    relatedSignalId: string | null;
    symbol: string | null;
    proposedTradeRiskInr?: number;
    previousState: string;
    newState: string;
    nowIso?: string;
  }): ImmutableRiskAuditEvent {
    const nowIso = params.nowIso ?? new Date().toISOString();
    const cap = this.getCapitalProtectionSnapshot();

    const riskValues = Object.freeze({
      dailyPnlInr: cap.dailyRealizedPnlInr,
      openRiskAtStopInr: cap.riskAtStopInr,
      portfolioExposureInr: cap.openPositionExposureInr,
      availableCapitalInr: cap.availableCapitalInr,
      ...(params.proposedTradeRiskInr !== undefined
        ? { proposedTradeRiskInr: params.proposedTradeRiskInr }
        : {}),
    });

    const event: ImmutableRiskAuditEvent = Object.freeze({
      eventId: `RISK-EV-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
      timestampIso: nowIso,
      eventType: params.eventType,
      severity: params.severity,
      reason: params.reason,
      relatedTradeId: params.relatedTradeId,
      relatedSignalId: params.relatedSignalId,
      symbol: params.symbol,
      riskValuesAtEvent: riskValues,
      previousState: params.previousState,
      newState: params.newState,
    });

    this.auditLog.unshift(event);
    if (this.auditLog.length > 500) {
      this.auditLog.length = 500;
    }
    return event;
  }

  public getAuditLog(): ImmutableRiskAuditEvent[] {
    return [...this.auditLog];
  }

  public getKillSwitchStatus(): KillSwitchStatusSnapshot {
    return structuredClone(this.killSwitch);
  }

  public getSettings(): ConfigurableRiskSettings {
    return structuredClone(this.settings);
  }

  public getSnapshot(nowIso = new Date().toISOString()): Phase14RiskControlSnapshot {
    this.assertPaperOnlySafety();
    const lockInfo = this.getRiskLockState(nowIso);
    return {
      version: "PHASE14_CENTRALIZED_RISK_V1",
      generatedAtIso: nowIso,
      riskLockState: lockInfo.riskLockState,
      dashboardRiskStatus: lockInfo.dashboardRiskStatus,
      riskStateReason: lockInfo.reason,
      settings: this.getSettings(),
      killSwitch: this.getKillSwitchStatus(),
      capitalProtection: this.getCapitalProtectionSnapshot(),
      watchdog: this.evaluateWatchdog(nowIso),
      anomalies: [...this.anomalies],
      auditLog: this.getAuditLog(),
      safetyInvariants: {
        liveTradingEnabled: false,
        brokerExecutionEnabled: false,
        realBrokerOrdersCount: 0,
        autoKillSwitchResetAllowed: false,
        failClosedOnRiskFailure: true,
      },
    };
  }
}

export const centralizedRiskManagementEngine =
  new CentralizedRiskManagementEngine();

