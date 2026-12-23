/**
 * Phase 15 — Automated Breakout Paper Trading Engine Types
 * --------------------------------------------------------
 * Browser-safe types for internal automated breakout paper trading,
 * 9-stage trade lifecycle journal, position sizing, MTM/realized P&L analytics,
 * equity curve, and dashboard controls.
 *
 * NON-NEGOTIABLE SAFETY INVARIANTS:
 * - LIVE_TRADING = false
 * - BROKER_EXECUTION = false
 * - REAL_BROKER_ORDERS = 0
 * - PAPER_TRADING_ONLY = true
 * - FAIL_CLOSED_ON_RISK_FAILURE = true
 */

import type {
  CentralizedRiskLockState,
  DashboardRiskStatusBadge,
  KillSwitchLifecycleState,
} from "../risk/centralizedRiskTypes";
import type { PaperPositionDataFreshness } from "./paperTradingOperationsTypes";

export const PHASE15_LIVE_TRADING = false as const;
export const PHASE15_BROKER_EXECUTION = false as const;
export const PHASE15_REAL_BROKER_ORDERS = 0 as const;

export const SUPPORT_TOUCH_TRANCHE1_CAPITAL_INR = 30_000;
export const SUPPORT_TOUCH_TRANCHE2_CAPITAL_INR = 10_000;
export const SUPPORT_TOUCH_TRANCHE3_CAPITAL_INR = 10_000;
export const SUPPORT_TOUCH_MAX_TOTAL_CAPITAL_INR = 50_000;
export const SUPPORT_TOUCH_MAX_TRANCHES = 3;
export const PHASE15_PAPER_TRADING_ONLY = true as const;
export const PHASE15_FAIL_CLOSED_ON_RISK_FAILURE = true as const;

/**
 * Phase 22 — Paper Trade Capital Allocation & Optional Manual Averaging Constants
 * - Initial entry capital allocation target per stock: ₹1,00,000
 * - Optional manual averaging addition per open stock: ₹50,000 (NEVER automatic)
 * - Absolute maximum total capital allocation per stock: ₹1,50,000
 */
export const PHASE22_INITIAL_CAPITAL_ALLOCATION_INR = 100_000 as const;
export const PHASE22_OPTIONAL_AVERAGING_CAPITAL_INR = 50_000 as const;
export const PHASE22_MAX_STOCK_CAPITAL_ALLOCATION_INR = 150_000 as const;

export type Phase22CanonicalDeskExitReason =
  | "TAKE PROFIT"
  | "STOP LOSS"
  | "MANUAL EXIT"
  | "RISK EXIT";

export interface Phase22AveragingTransactionRecord {
  transactionId: string;
  tradeId: string;
  symbol: string;
  timestampIso: string;
  addedPrice: number;
  addedQuantity: number;
  addedInvestedInr: number;
  previousEntryPrice: number;
  previousQuantity: number;
  previousInvestedInr: number;
  newAverageEntryPrice: number;
  newTotalQuantity: number;
  newTotalInvestedInr: number;
  remainingAllocationInr: number;
  stopLossPricePreserved: number;
  targetPricePreserved: number;
  riskAtStopAfterInr: number;
}

export type Phase15TradeLifecycleStage =
  | "SIGNAL_DETECTED"
  | "SIGNAL_VALIDATED"
  | "SIGNAL_REJECTED"
  | "RISK_CHECK"
  | "RISK_REJECTED"
  | "PAPER_ENTRY_EXECUTED"
  | "POSITION_MONITORED"
  | "LEVELS_MODIFIED"
  | "SL_TARGET_OR_EXIT_SIGNAL"
  | "PAPER_EXIT_EXECUTED"
  | "PNL_FINALIZED"
  | "JOURNAL_SAVED";

export type Phase15TargetSource =
  | "STRATEGY_DEFINED_TARGET"
  | "DEFAULT_1_TO_2_RISK_REWARD"
  | "USER_MANUAL_OVERRIDE";

export type Phase15StopLossSource =
  | "STRATEGY_STRUCTURAL_STOP"
  | "SUPPORT_ZONE_LOW"
  | "CONSOLIDATION_LOW"
  | "USER_MANUAL_OVERRIDE";

export interface Phase15BreakoutSignalCandidate {
  signalId: string;
  ownerUserId?: string | null;
  symbol: string;
  companyName?: string;
  exchange?: "NSE" | "BSE";
  sector?: string | null;
  strategyName?: string;
  side?: "LONG" | "SHORT";
  /** Breakout trigger level (e.g. consolidationHigh) */
  breakoutTriggerPrice: number;
  /** Current market / confirmation candle close price */
  currentMarketPrice: number;
  /** Optional explicit execution price (defaults to currentMarketPrice) */
  executionPrice?: number | null;
  /** Source of the simulated entry execution price (e.g. COMPLETED_BREAKOUT_CANDLE_CLOSE) */
  entryPriceSource?: string | null;
  /** Completed confirmation candle timestamp */
  confirmationTimestampIso: string;
  /** Live market quote timestamp (used for freshness checks when available; falls back to confirmationTimestampIso) */
  quoteTimestampIso?: string | null;
  /** Snapshot market data timestamp (fallback before confirmationTimestampIso) */
  dataTimestampIso?: string | null;
  candleCompleted: boolean;
  volumeConfirmed: boolean;
  volumeRatio?: number | null;
  impulseMoveVolumeRatio?: number | null;
  consolidationBaseAvgVolume?: number | null;
  breakoutVolumeRatio?: number | null;
  breakoutVolumeConfirmed?: boolean;
  retestVolumeRatio?: number | null;
  retestVolumeConfirmed?: boolean;
  /** Optional entry signal classification (defaults to standard breakout/retest rules) */
  entryKind?: "BREAKOUT" | "RETEST" | "SUPPORT_TOUCH" | null;
  /** When true (e.g., SUPPORT_TOUCH entries), skips the >= 1.2x volume/RVOL validation gate */
  skipVolumeValidation?: boolean;
  /** Optional per-strategy initial tranche capital cap (e.g. ₹30,000 for SUPPORT_TOUCH) */
  initialCapitalAllocationInr?: number | null;
  /** Optional per-strategy hard total capital cap (e.g. ₹50,000 for SUPPORT_TOUCH) */
  maxTotalCapitalAllocationInr?: number | null;
  /** When true (e.g., SUPPORT_TOUCH), disables automatic SL closing so SL is user-managed */
  manualSlOnly?: boolean;
  consolidationTier?: string | null;
  consolidationRangePct?: number | null;
  consolidationLow?: number | null;
  consolidationHigh?: number | null;
  supportZoneLow?: number | null;
  /** Strategy's structural stop-loss price (if explicitly calculated by strategy) */
  structuralStopLoss?: number | null;
  /** Strategy-defined target price (if available; falls back to 1:2 R:R if omitted/null) */
  strategyTargetPrice?: number | null;
  dataFreshness: "FRESH" | "DATA_STALE" | "DATA_UNAVAILABLE";
  dataAgeSeconds?: number | null;
  signalExpiresAtIso?: string | null;
  isFalseBreakoutFlagged?: boolean;
  /** Phase 17 Verified Scanner Quality Gate Extensions (optional for backward compatibility) */
  marketRegime?:
    | "STRONGLY_BULLISH"
    | "BULLISH"
    | "NEUTRAL"
    | "BEARISH"
    | "STRONGLY_BEARISH"
    | "HIGH_VOLATILITY"
    | "EVENT_RISK"
    | "UNKNOWN"
    | null;
  maxAllowedRiskDistancePct?: number | null;
  marketCapCr?: number | null;
  avgDailyTurnoverCr?: number | null;
  /** Strictly independent scores — never combined or conflated */
  aiConvictionScore?: number | null;
  strategy03Priority4hScore?: number | null;
  breakoutSetupScore?: number | null;
  fundamentalResearchScore?: number | null;
}

export interface Phase15LifecycleEventRecord {
  readonly eventId: string;
  readonly signalId: string;
  readonly tradeId: string | null;
  readonly symbol: string;
  readonly stage: Phase15TradeLifecycleStage;
  readonly timestampIso: string;
  readonly detail: string;
  readonly metadata: Record<string, unknown>;
}

export interface Phase15EnrichedOpenPosition {
  tradeId: string;
  signalId: string;
  symbol: string;
  companyName: string;
  sector: string;
  strategy: string;
  side: "LONG" | "SHORT";
  entryPrice: number;
  currentMarketPrice: number;
  lastReliablePrice: number;
  stopLossPrice: number;
  stopLossSource: Phase15StopLossSource;
  targetPrice: number;
  targetSource: Phase15TargetSource;
  quantity: number;
  allocatedCapitalInr: number;
  riskAtStopInr: number;
  riskAtStopPct: number;
  unrealizedPnlInr: number;
  unrealizedPnlPct: number;
  stopLossDistanceInr: number;
  stopLossDistancePct: number;
  targetDistanceInr: number;
  targetDistancePct: number;
  positionStatus: "OPEN";
  dataFreshness: PaperPositionDataFreshness;
  openedAtIso: string;
  lastUpdatedIso: string;
  /** Phase 22 — Capital Allocation & Optional Averaging Fields */
  initialCapitalAllocationTargetInr: number;
  optionalAveragingAllocationTargetInr: number;
  maxStockAllocationCapInr: number;
  originalEntryPrice: number;
  originalQuantity: number;
  initialInvestedInr: number;
  averagedCapitalInr: number;
  totalInvestedInr: number;
  remainingAllocationInr: number;
  averageEntryPrice: number;
  totalQuantity: number;
  currentMarketValueInr: number;
  averagingCount: number;
  averagingHistory: Phase22AveragingTransactionRecord[];
  canAverage: boolean;
  averagingBlockReason: string | null;
  /** Immutable breakout & consolidation snapshot captured at trade creation */
  breakoutTriggerPrice?: number | null;
  consolidationLow?: number | null;
  consolidationHigh?: number | null;
  breakoutTimestampIso?: string | null;
  entryPriceSource?: string | null;
  ownerUserId?: string | null;
  /** SUPPORT_TOUCH 3-tranche scaling & manual-SL metadata */
  manualSlOnly?: boolean;
  trancheCount?: number;
  maxTranches?: number;
  tranche1EntryPrice?: number | null;
  tranche2EntryPrice?: number | null;
  tranche3EntryPrice?: number | null;
  maxTotalCapitalCapInr?: number | null;
}

export interface Phase15ClosedTradeJournalRecord {
  journalId: string;
  tradeId: string;
  signalId: string;
  ownerUserId?: string | null;
  symbol: string;
  companyName: string;
  sector: string;
  strategy: string;
  side: "LONG" | "SHORT";
  entryPrice: number;
  exitPrice: number;
  stopLossPrice: number;
  stopLossSource: Phase15StopLossSource;
  targetPrice: number;
  targetSource: Phase15TargetSource;
  quantity: number;
  allocatedCapitalInr: number;
  realizedPnlInr: number;
  realizedPnlPct: number;
  outcome: "WIN" | "LOSS" | "BREAKEVEN";
  exitReason: string;
  canonicalExitReasonLabel?: Phase22CanonicalDeskExitReason;
  openedAtIso: string;
  closedAtIso: string;
  durationSeconds: number;
  lifecycleCompleted: true;
  /** Phase 22 — Preserved Original Entry & Averaging Audit Details */
  originalEntryPrice?: number;
  originalQuantity?: number;
  initialInvestedInr?: number;
  averagedCapitalInr?: number;
  totalInvestedInr?: number;
  averageEntryPrice?: number;
  averagingCount?: number;
  averagingHistory?: Phase22AveragingTransactionRecord[];
  breakoutTriggerPrice?: number | null;
  consolidationLow?: number | null;
  consolidationHigh?: number | null;
  breakoutTimestampIso?: string | null;
  entryPriceSource?: string | null;
}

export interface Phase15EquityCurvePoint {
  pointIndex: number;
  timestampIso: string;
  tradeId: string | null;
  symbol: string;
  realizedPnlInr: number;
  cumulativeRealizedPnlInr: number;
  equityInr: number;
  peakEquityInr: number;
  drawdownInr: number;
  drawdownPct: number;
}

export interface Phase15PaperPerformanceMetrics {
  startingCapitalInr: number;
  accountBalanceInr: number;
  currentEquityInr: number;
  availableCapitalInr: number;
  allocatedCapitalInr: number;
  openRiskAtStopInr: number;
  riskUtilizationPct: number;
  exposureUtilizationPct: number;
  realizedPnlInr: number;
  unrealizedPnlInr: number;
  totalDailyPnlInr: number;
  dailyRealizedPnlInr: number;
  overallPaperAccountPnlInr: number;
  overallPaperAccountPnlPct: number;
  totalClosedTradesCount: number;
  todaysTradesCount: number;
  openPositionsCount: number;
  winningTradesCount: number;
  losingTradesCount: number;
  breakevenTradesCount: number;
  winRatePct: number;
  averageProfitInr: number;
  averageLossInr: number;
  profitFactor: number;
  peakEquityInr: number;
  currentDrawdownInr: number;
  currentDrawdownPct: number;
  maxDrawdownInr: number;
  maxDrawdownPct: number;
  equityCurve: Phase15EquityCurvePoint[];
}

export interface Phase15ActiveSignalRecord {
  signalId: string;
  symbol: string;
  companyName: string;
  strategyName: string;
  breakoutTriggerPrice: number;
  confirmationPrice: number;
  confirmationTimestampIso: string;
  calculatedStopLoss: number | null;
  stopLossSource: Phase15StopLossSource | null;
  calculatedTarget: number | null;
  targetSource: Phase15TargetSource | null;
  calculatedQuantity: number;
  currentStage: Phase15TradeLifecycleStage;
  statusReason: string;
  tradeId: string | null;
  updatedAtIso: string;
  impulseMoveVolumeRatio?: number | null;
  consolidationBaseAvgVolume?: number | null;
  /** Strictly separated score metadata (never mixed or averaged) */
  aiConvictionScore?: number | null;
  strategy03Priority4hScore?: number | null;
  breakoutSetupScore?: number | null;
  fundamentalResearchScore?: number | null;
}

export type Phase23TelegramAlertEventType =
  | "PAPER_TRADE_OPENED"
  | "TAKE_PROFIT_HIT"
  | "STOP_LOSS_HIT"
  | "MANUAL_EXIT"
  | "RISK_EXIT"
  | "CONTROLLED_TEST_EVENT"
  | "SCANNER_ALERT";

export interface Phase23TelegramDeliveryRecord {
  dedupKey: string;
  tradeId: string;
  symbol: string;
  companyName: string;
  eventType: Phase23TelegramAlertEventType;
  messageText: string;
  status: "SENT" | "FAILED";
  attemptCount: number;
  firstAttemptAtIso: string;
  lastAttemptAtIso: string;
  deliveredAtIso: string | null;
  lastError: string | null;
}

export interface Phase23TelegramStatusSummary {
  status: "CONNECTED" | "DISCONNECTED";
  configured: boolean;
  lastAlertDeliveredAtIso: string | null;
  lastAttemptAtIso: string | null;
  lastDeliveryError: string | null;
  totalSentCount: number;
  totalFailedCount: number;
}

export type Phase15PersistenceStatus =
  | "VALID_PERSISTED"
  | "MISSING_STATE"
  | "CORRUPT_STATE"
  | "INVALID_CONFIG"
  | "READ_FAILED"
  | "WRITE_FAILED"
  | "EXPLICIT_OVERRIDE";

export interface Phase15AutomatedPaperSnapshot {
  version: "PHASE15_AUTO_BREAKOUT_PAPER_V1";
  generatedAtIso: string;
  autoPaperTradingEnabled: boolean;
  persistenceStatus?: Phase15PersistenceStatus;
  persistenceError?: string | null;
  persistenceHealthy?: boolean;
  entriesPaused: boolean;
  scannerStatus: "ACTIVE" | "PAUSED" | "STOPPED" | "COMPLETED";
  lastScanTimeIso: string | null;
  nextScanTimeIso: string | null;
  killSwitchState: KillSwitchLifecycleState;
  killSwitchActive: boolean;
  riskLockState: CentralizedRiskLockState;
  dashboardRiskStatus: DashboardRiskStatusBadge;
  activeBreakoutSignals: Phase15ActiveSignalRecord[];
  openPaperPositions: Phase15EnrichedOpenPosition[];
  tradeHistory: Phase15ClosedTradeJournalRecord[];
  lifecycleEvents: Phase15LifecycleEventRecord[];
  performance: Phase15PaperPerformanceMetrics;
  telegramStatus?: Phase23TelegramStatusSummary;
  telegramDeliveryHistory?: Phase23TelegramDeliveryRecord[];
  safetyInvariants: {
    liveTrading: false;
    brokerExecution: false;
    realBrokerOrders: 0;
    paperTradingOnly: true;
    failClosedOnRiskFailure: true;
  };
}

