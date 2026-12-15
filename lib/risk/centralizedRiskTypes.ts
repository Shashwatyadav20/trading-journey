/**
 * Phase 14 — Advanced Risk Management, Emergency Kill Switch & Capital Protection Types
 * -------------------------------------------------------------------------------------
 * Browser-safe types shared across CentralizedRiskManagementEngine,
 * /api/risk/control, and the Risk & Emergency Control Dashboard.
 *
 * SAFETY INVARIANTS:
 * - LIVE_TRADING = false
 * - BROKER_EXECUTION = false
 * - Fail-closed on any risk engine or watchdog failure
 * - No automatic Kill Switch reset
 */

export const PHASE14_LIVE_TRADING_ENABLED = false as const;
export const PHASE14_BROKER_EXECUTION_ENABLED = false as const;

/** Hard limits preserved from DailyRiskController */
export const PHASE14_HARD_DAILY_LOSS_LIMIT_INR = -5000 as const;
export const PHASE14_HARD_DAILY_PROFIT_TARGET_INR = 1000 as const;
export const PHASE14_HARD_MAX_TRADES_PER_DAY = 3 as const;
export const PHASE14_HARD_MAX_CONSECUTIVE_LOSSES = 2 as const;

export type KillSwitchLifecycleState =
  | "ARMED"
  | "TRIGGERED"
  | "RECOVERY_PENDING"
  | "RESET_REQUIRED";

export type KillSwitchTriggerSource =
  | "MANUAL_EMERGENCY_BUTTON"
  | "DAILY_MAX_LOSS_REACHED"
  | "RISK_ENGINE_FAILURE"
  | "ABNORMAL_POSITION_DETECTED"
  | "REPEATED_EXECUTION_ERRORS"
  | "DATA_INTEGRITY_FAILURE"
  | "CRITICAL_SYSTEM_FAILURE";

export type CentralizedRiskLockState =
  | "RISK_NORMAL"
  | "RISK_WARNING"
  | "RISK_LIMIT_REACHED"
  | "DAILY_TARGET_REACHED"
  | "KILL_SWITCH_ACTIVE"
  | "SYSTEM_RISK_FAILURE";

export type DashboardRiskStatusBadge =
  | "NORMAL"
  | "WARNING"
  | "LOCKED"
  | "CRITICAL";

export type RiskAuditEventType =
  | "TRADE_ALLOWED"
  | "TRADE_REJECTED"
  | "RISK_LIMIT_REACHED"
  | "DAILY_LOCK_ACTIVATED"
  | "KILL_SWITCH_TRIGGERED"
  | "KILL_SWITCH_ACKNOWLEDGED"
  | "KILL_SWITCH_RESET"
  | "KILL_SWITCH_RESET_REJECTED"
  | "EMERGENCY_STOP_ENTRIES"
  | "RESUME_ENTRIES"
  | "RISK_CONFIG_CHANGED"
  | "POSITION_ANOMALY"
  | "DATA_INTEGRITY_FAILURE"
  | "SYSTEM_HEALTH_CHANGE";

export type RiskRejectionCode =
  | "KILL_SWITCH_ACTIVE"
  | "MANUAL_ENTRY_STOP_ACTIVE"
  | "SYSTEM_RISK_FAILURE"
  | "WATCHDOG_HEALTH_FAILURE"
  | "DAILY_LOSS_LIMIT_REACHED"
  | "DAILY_PROFIT_TARGET_REACHED"
  | "MAX_TRADES_PER_DAY_REACHED"
  | "MAX_CONSECUTIVE_LOSSES_REACHED"
  | "PER_TRADE_RISK_EXCEEDED"
  | "TOTAL_OPEN_RISK_EXCEEDED"
  | "PORTFOLIO_EXPOSURE_EXCEEDED"
  | "INSUFFICIENT_AVAILABLE_CAPITAL"
  | "MAX_SIMULTANEOUS_POSITIONS_EXCEEDED"
  | "SECTOR_CONCENTRATION_EXCEEDED"
  | "SINGLE_SYMBOL_EXPOSURE_EXCEEDED"
  | "DUPLICATE_SYMBOL_STRATEGY_Or_SIGNAL"
  | "STALE_OR_MISSING_MARKET_DATA"
  | "MISSING_OR_INVALID_STOP_LOSS"
  | "POSITION_ANOMALY_DETECTED";

export interface ConfigurableRiskSettings {
  /** Preserved hard DailyRiskController limits (cannot be loosened) */
  readonly dailyMaxLossInr: number; // 5000 (enforced at -5000)
  readonly dailyProfitTargetInr: number; // 1000
  readonly maxTradesPerDay: number; // 3
  readonly maxConsecutiveLosses: number; // 2
  /** Configurable portfolio & per-trade guardrails with safe defaults */
  maxRiskPerTradeInr: number | null; // null = removed (no fixed rupee risk cap)
  maxRiskPerTradePct: number | null; // null = removed
  maxTotalOpenPositionRiskInr: number | null; // null = unlimited (aggregate ₹5k open-risk cap removed)
  maxTotalOpenPositionRiskPct: number | null; // null = unlimited
  maxPortfolioExposureInr: number; // default ₹300,000
  maxPortfolioExposurePct: number; // default 60%
  maxSimultaneousPositions: number | null; // null = unlimited (old 3-position cap removed)
  maxSectorExposureInr: number; // default ₹150,000
  maxSectorExposurePct: number; // default 30%
  maxSingleSymbolExposureInr: number; // default ₹100,000
  maxSingleSymbolExposurePct: number; // default 20%
  maxDataAgeSeconds: number; // default 300s (5m)
  updatedAtIso: string;
  updatedBy: string;
}

export interface KillSwitchTriggerRecord {
  triggerId: string;
  source: KillSwitchTriggerSource;
  reason: string;
  triggeredBy: string;
  triggeredAtIso: string;
  affectedPositionIds: string[];
  affectedSymbols: string[];
  cancelledPendingIntentIds: string[];
  acknowledged: boolean;
  acknowledgedBy: string | null;
  acknowledgedAtIso: string | null;
}

export interface KillSwitchResetRecord {
  resetId: string;
  triggerId: string | null;
  previousState: KillSwitchLifecycleState;
  newState: "ARMED";
  triggerReasonReviewed: string;
  resetReason: string;
  confirmedBy: string;
  resetAtIso: string;
}

export interface KillSwitchStateTransitionRecord {
  transitionId: string;
  fromState: KillSwitchLifecycleState;
  toState: KillSwitchLifecycleState;
  reason: string;
  actor: string;
  timestampIso: string;
}

export interface KillSwitchStatusSnapshot {
  state: KillSwitchLifecycleState;
  isActive: boolean;
  autoEntryProcessingEnabled: boolean;
  entriesStoppedManually: boolean;
  manualStopReason: string | null;
  activeTrigger: KillSwitchTriggerRecord | null;
  triggerHistory: KillSwitchTriggerRecord[];
  resetHistory: KillSwitchResetRecord[];
  stateTransitions: KillSwitchStateTransitionRecord[];
  pendingIntentsCancelledCount: number;
}

export interface CapitalProtectionSnapshot {
  startingPaperCapitalInr: number;
  currentCashInr: number;
  currentEquityInr: number;
  openPositionExposureInr: number;
  openPositionExposurePct: number;
  realizedPnlInr: number;
  unrealizedPnlInr: number;
  totalDailyPnlInr: number;
  dailyRealizedPnlInr: number;
  dailyLossRemainingInr: number;
  dailyProfitTargetProgressPct: number;
  peakEquityInr: number;
  currentDrawdownInr: number;
  currentDrawdownPct: number;
  maxDrawdownInr: number;
  maxDrawdownPct: number;
  riskAtStopInr: number;
  riskAtStopPct: number;
  availableCapitalInr: number;
  openPositionsCount: number;
  tradesCountToday: number;
  consecutiveLosses: number;
  exposureBySector: Record<string, { exposureInr: number; exposurePct: number }>;
  exposureBySymbol: Record<string, { exposureInr: number; exposurePct: number }>;
}

export type WatchdogComponentHealth = "HEALTHY" | "WARNING" | "FAILED";

export interface RiskWatchdogSnapshot {
  overallWatchdogHealth: WatchdogComponentHealth;
  failClosedActive: boolean;
  paperEngineHealth: WatchdogComponentHealth;
  scannerHealth: WatchdogComponentHealth;
  marketDataHealth: WatchdogComponentHealth;
  apiHealth: WatchdogComponentHealth;
  persistenceHealth: WatchdogComponentHealth;
  positionReconciliationHealth: WatchdogComponentHealth;
  riskControllerHealth: WatchdogComponentHealth;
  killSwitchHealth: WatchdogComponentHealth;
  consecutiveApiErrors: number;
  unresolvedCriticalErrors: string[];
  detectedIssues: string[];
  lastCheckedAtIso: string;
}

export interface PositionAnomalyRecord {
  anomalyId: string;
  tradeId: string | null;
  symbol: string;
  anomalyType:
    | "EXCESSIVE_SIMULTANEOUS_POSITIONS"
    | "EXCESSIVE_PORTFOLIO_EXPOSURE"
    | "CONCENTRATED_SECTOR_EXPOSURE"
    | "DUPLICATE_POSITION"
    | "MISSING_STOP_LOSS"
    | "INVALID_STOP_LOSS_DIRECTION"
    | "ABNORMALLY_LARGE_POSITION_SIZE"
    | "POSITION_INCONSISTENT_WITH_CAPITAL"
    | "NEGATIVE_OR_CORRUPTED_QUANTITY"
    | "RISK_CALCULATION_MISMATCH";
  severity: "WARNING" | "CRITICAL";
  escalatedToKillSwitch: boolean;
  detail: string;
  detectedAtIso: string;
}

export interface ImmutableRiskAuditEvent {
  readonly eventId: string;
  readonly timestampIso: string;
  readonly eventType: RiskAuditEventType;
  readonly severity: "INFO" | "WARNING" | "CRITICAL";
  readonly reason: string;
  readonly relatedTradeId: string | null;
  readonly relatedSignalId: string | null;
  readonly symbol: string | null;
  readonly riskValuesAtEvent: {
    readonly dailyPnlInr: number;
    readonly openRiskAtStopInr: number;
    readonly portfolioExposureInr: number;
    readonly availableCapitalInr: number;
    readonly proposedTradeRiskInr?: number;
  };
  readonly previousState: string;
  readonly newState: string;
}

export interface CentralizedRiskEvaluationResult {
  allowed: boolean;
  rejectionCode: RiskRejectionCode | null;
  rejectionReason: string | null;
  failedChecks: string[];
  passedChecks: string[];
  riskLockState: CentralizedRiskLockState;
  dashboardRiskStatus: DashboardRiskStatusBadge;
  proposedTradeRiskAtStopInr: number;
  proposedTradeExposureInr: number;
  portfolioRiskAtStopBeforeInr: number;
  portfolioRiskAtStopAfterInr: number;
  portfolioExposureBeforeInr: number;
  portfolioExposureAfterInr: number;
  availableCapitalBeforeInr: number;
  availableCapitalAfterInr: number;
  auditEventId: string;
}

export interface Phase14RiskControlSnapshot {
  version: "PHASE14_CENTRALIZED_RISK_V1";
  generatedAtIso: string;
  riskLockState: CentralizedRiskLockState;
  dashboardRiskStatus: DashboardRiskStatusBadge;
  riskStateReason: string;
  settings: ConfigurableRiskSettings;
  killSwitch: KillSwitchStatusSnapshot;
  capitalProtection: CapitalProtectionSnapshot;
  watchdog: RiskWatchdogSnapshot;
  anomalies: PositionAnomalyRecord[];
  auditLog: ImmutableRiskAuditEvent[];
  safetyInvariants: {
    liveTradingEnabled: false;
    brokerExecutionEnabled: false;
    realBrokerOrdersCount: 0;
    autoKillSwitchResetAllowed: false;
    failClosedOnRiskFailure: true;
  };
}

