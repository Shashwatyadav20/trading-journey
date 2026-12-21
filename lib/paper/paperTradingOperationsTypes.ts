/**
 * Phase 13 — Paper Trading Operations, Live Monitoring & Reliability Types
 * -------------------------------------------------------------------------
 * Browser-safe types shared between backend PaperTradingOperationsEngine,
 * API routes (/api/paper/operations), and the Paper Trading Operations Dashboard.
 *
 * SAFETY INVARIANTS:
 * - LIVE_TRADING = false
 * - BROKER_EXECUTION = false
 * - AI_BREAKOUT_AUTO_PAPER_ENABLED remains false by default
 */

export const PHASE13_LIVE_TRADING_ENABLED = false as const;
export const PHASE13_BROKER_EXECUTION_ENABLED = false as const;
export const AI_BREAKOUT_AUTO_PAPER_ENABLED_DEFAULT = false as const;
export const PHASE13_DEFAULT_STARTING_CAPITAL_INR = 500_000 as const;
export const PHASE13_DEFAULT_STALE_PRICE_THRESHOLD_MS = 5 * 60 * 1000; // 5 minutes

export type PaperOperationalHealthStatus =
  | "HEALTHY"
  | "DEGRADED"
  | "DATA_STALE"
  | "DATA_DISCONNECTED"
  | "PAPER_ENGINE_STOPPED"
  | "RISK_LOCKED"
  | "RECOVERY_IN_PROGRESS";

export type PaperPositionLifecycleStatus =
  | "PENDING"
  | "OPEN"
  | "CLOSING"
  | "CLOSED";

export type PaperPositionDataFreshness =
  | "FRESH"
  | "DATA_STALE"
  | "DATA_UNAVAILABLE";

export type PaperTradeExitReason =
  | "STOP_LOSS_HIT"
  | "TARGET_HIT"
  | "TRAILING_STOP_HIT"
  | "STRATEGY_EXIT_SIGNAL"
  | "MANUAL_CLOSE";

export type PaperOperationalAlertType =
  | "PAPER_TRADE_OPENED"
  | "PAPER_TRADE_CLOSED"
  | "STOP_LOSS_HIT"
  | "TARGET_HIT"
  | "DAILY_RISK_LIMIT_REACHED"
  | "DATA_STALE"
  | "DATA_CONNECTION_LOST"
  | "ENGINE_STOPPED"
  | "BACKEND_RECOVERY"
  | "DATABASE_PERSISTENCE_FAILURE";

export type PaperMarketDataIssueType =
  | "STALE_PRICE"
  | "MISSING_MARKET_DATA"
  | "INVALID_PRICE"
  | "MARKET_DATA_DISCONNECT"
  | "API_TIMEOUT"
  | "RATE_LIMIT"
  | "MISSING_CANDLES"
  | "DELAYED_PRICE_UPDATE"
  | "OUT_OF_ORDER_UPDATE";

export interface PaperDailyRiskSnapshot {
  dateStr: string;
  dailyPnl: number;
  dailyLossLimit: number; // -5000
  dailyProfitTarget: number; // +1000
  tradesCountToday: number;
  openTradesCreatedToday: number;
  maxTradesPerDay: number; // 3
  consecutiveLosses: number;
  maxConsecutiveLosses: number; // 2
  isDailyLossLocked: boolean;
  isDailyProfitLocked: boolean;
  isTradeLocked: boolean;
  lockReason: string | null;
}

export interface PaperAccountOverview {
  accountId: string;
  startingCapitalInr: number;
  paperAccountBalanceInr: number;
  currentEquityInr: number;
  realizedPnlInr: number;
  unrealizedPnlInr: number;
  totalPnlInr: number;
  dailyPnlInr: number;
  peakEquityInr: number;
  drawdownInr: number;
  drawdownPct: number;
  allocatedMarginInr: number;
  availableCapitalInr: number;
  riskStatus: "ALLOWED" | "RISK_LOCKED";
  riskLockReason: string | null;
  dailyRisk: PaperDailyRiskSnapshot;
}

export interface PaperMonitoredPosition {
  tradeId: string;
  originatingSignalId: string;
  idempotencyKey: string;
  symbol: string;
  companyName: string;
  exchange: "NSE" | "BSE" | "NFO";
  strategy: string;
  side: "LONG" | "SHORT";
  status: PaperPositionLifecycleStatus;
  entryPrice: number;
  /** Immutable simulated execution price recorded when the paper trade was opened */
  originalEntryPrice?: number;
  currentPrice: number | null;
  lastReliablePrice: number;
  lastReliablePriceTimestampIso: string;
  lastPriceUpdateTimestampIso: string;
  quantity: number;
  allocatedCapitalInr: number;
  initialStopLossPrice: number;
  stopLossPrice: number;
  manualSlOnly?: boolean;
  trailingStopEnabled: boolean;
  trailingStopDistance: number | null;
  targetPrice: number | null;
  targetOptionalPermitted: boolean;
  unrealizedPnlInr: number;
  unrealizedPnlPct: number;
  realizedPnlInr: number | null;
  realizedPnlPct: number | null;
  riskExposureInr: number;
  riskExposurePct: number;
  entryTimestampIso: string;
  exitTimestampIso: string | null;
  exitPrice: number | null;
  exitReason: PaperTradeExitReason | string | null;
  positionAgeSeconds: number;
  durationSeconds: number;
  dataFreshness: PaperPositionDataFreshness;
  dataWarningReason: string | null;
  updatedAtIso: string;
}

export interface PaperSystemStatus {
  operationalState: PaperOperationalHealthStatus;
  operationalReason: string;
  unhealthyReasons: string[];
  marketDataConnection: "CONNECTED" | "DEGRADED" | "STALE" | "DISCONNECTED";
  scannerStatus: "ACTIVE" | "IDLE" | "COMPLETED" | "DEGRADED";
  paperEngineStatus: "RUNNING" | "STOPPED" | "RECOVERY_IN_PROGRESS";
  lastScannerRunIso: string | null;
  lastMarketUpdateIso: string | null;
  backendHealth: "HEALTHY" | "DEGRADED" | "RECOVERY_IN_PROGRESS";
  databaseHealth: "HEALTHY" | "PERSISTENCE_FAILURE";
  databaseLastError: string | null;
  liveTradingEnabled: false;
  brokerExecutionEnabled: false;
  autoPaperEnabled: boolean;
  realOrdersSentCount: 0;
}

export interface PaperOperationalAlertRecord {
  alertId: string;
  dedupKey: string;
  alertType: PaperOperationalAlertType;
  severity: "INFO" | "WARNING" | "CRITICAL";
  title: string;
  message: string;
  symbol: string | null;
  tradeId: string | null;
  originatingSignalId: string | null;
  createdAtIso: string;
  occurrencesCount: number;
  lastOccurredAtIso: string;
}

export interface PaperTradingOperationsSnapshot {
  version: "PHASE13_PAPER_OPERATIONS_V1";
  generatedAtIso: string;
  accountOverview: PaperAccountOverview;
  openPositions: PaperMonitoredPosition[];
  closedPositions: PaperMonitoredPosition[];
  systemStatus: PaperSystemStatus;
  alerts: PaperOperationalAlertRecord[];
  processedSignalIds: string[];
}

