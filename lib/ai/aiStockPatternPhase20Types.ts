/**
 * Phase 20 & Phase 21 — AI Stock Pattern Detection, Full-Universe Consolidation & Automatic Paper Trade Types
 * -----------------------------------------------------------------------------------------------------------
 * Browser-safe types for:
 * - Step 2A: Previous Day Breakout Detection (APPROACHING, BREAKOUT, CONFIRMED, FAILED, INVALID)
 * - Step 2B: Strong Bullish Impulse Detection (2 or 3 consecutive strong bullish candles: BULLISH_IMPULSE, STRONG_BULLISH_IMPULSE, EXTENDED, INVALID)
 * - Step 2C & Phase 21 Section 1: All-Stocks Consolidation Detection (Consolidation High, Low, Range %, Duration, Consolidation Strength, Volume Contraction, ATR Contraction, Resistance/Breakout Level, Support Level, Pattern Status, Last Updated, Data Freshness)
 * - Phase 21 Section 2: 10-State Consolidation & Paper Trade Lifecycle:
 *     NO_PATTERN -> IMPULSE_DETECTED -> CONSOLIDATION_FORMING -> CONSOLIDATION_VALID -> BREAKOUT_READY -> BREAKOUT_CONFIRMED -> PAPER_TRADE_OPEN -> TP_HIT / SL_HIT / INVALIDATED
 * - Phase 21 Section 5–7: Mandatory SL & TP (2R fallback), Automatic Position Monitoring, Canonical Exit Reasons (STOP_LOSS, TAKE_PROFIT, MANUAL_EXIT, RISK_EXIT), conservative SL-first same-candle tie-breaking, and P&L / Trade History synchronization.
 *
 * STRICT SAFETY INVARIANTS:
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
import type { CanonicalPriceStatus } from "../market/canonicalPriceTypes";
import type {
  Phase15ClosedTradeJournalRecord,
  Phase15EnrichedOpenPosition,
} from "../paper/automatedBreakoutPaperTypes";

export type EntryRejectionCode =
  | "AUTO_PAPER_TRADE_OFF"
  | "NEW_ENTRIES_PAUSED"
  | "RETEST_REQUIRED"
  | "DATA_INVALID_OR_STALE"
  | "DUPLICATE_SIGNAL_REJECTED"
  | "MISSING_STOP_LOSS"
  | "RISK_LIMIT_REJECTED"
  | "KILL_SWITCH_ACTIVE"
  | "PERSISTENCE_UNAVAILABLE"
  | "VOLUME_CONFIRMATION_FAILED";

export interface EntryRejectionDiagnostic {
  code: EntryRejectionCode;
  message: string;
  stage: string;
  timestampIso: string;
}

export const PHASE20_LIVE_TRADING = false as const;
export const PHASE20_BROKER_EXECUTION = false as const;
export const PHASE20_REAL_BROKER_ORDERS = 0 as const;
export const PHASE20_PAPER_TRADING_ONLY = true as const;
export const PHASE20_FAIL_CLOSED_ON_RISK_FAILURE = true as const;
export const PHASE20_AUTO_PAPER_TRADE_DEFAULT = false as const;

export const PHASE21_LIVE_TRADING = false as const;
export const PHASE21_BROKER_EXECUTION = false as const;
export const PHASE21_REAL_BROKER_ORDERS = 0 as const;
export const PHASE21_PAPER_TRADING_ONLY = true as const;
export const PHASE21_FAIL_CLOSED_ON_RISK_FAILURE = true as const;
export const PHASE21_AUTO_PAPER_TRADE_DEFAULT = false as const;

/** Step 2A — Previous Day Breakout States */
export type Phase20PreviousDayBreakoutState =
  | "APPROACHING"
  | "BREAKOUT"
  | "CONFIRMED"
  | "FAILED"
  | "INVALID";

/** Step 2B — Strong Bullish Impulse States */
export type Phase20BullishImpulseState =
  | "BULLISH_IMPULSE"
  | "STRONG_BULLISH_IMPULSE"
  | "BEARISH_IMPULSE"
  | "EXTENDED"
  | "INVALID";

/** Step 2C — Consolidation States */
export type Phase20ConsolidationState =
  | "FORMING"
  | "VALID"
  | "TIGHT"
  | "BREAKOUT_READY"
  | "BREAKOUT"
  | "FAILED"
  | "INVALID";

/** Step 3 — Consolidation Breakout Confirmation Lifecycle States */
export type Phase20BreakoutLifecycleState =
  | "WATCHING"
  | "CONSOLIDATING"
  | "BREAKOUT_READY"
  | "BREAKOUT_DETECTED"
  | "CONFIRMED"
  | "PAPER_ORDER_CREATED"
  | "FAILED_BREAKOUT"
  | "INVALIDATED"
  | "EXPIRED"
  | "DATA_ERROR";

/**
 * Phase 21 Section 2 — 10-State Consolidation & Paper Trade Lifecycle
 */
export type Phase21ConsolidationLifecycleState =
  | "NO_PATTERN"
  | "IMPULSE_DETECTED"
  | "CONSOLIDATION_FORMING"
  | "CONSOLIDATION_VALID"
  | "BREAKOUT_READY"
  | "BREAKOUT_CONFIRMED"
  | "PAPER_TRADE_OPEN"
  | "TP_HIT"
  | "SL_HIT"
  | "INVALIDATED";

/**
 * Phase 21 Section 6 — Canonical Exit Reasons
 */
export type Phase21CanonicalExitReason =
  | "STOP_LOSS"
  | "TAKE_PROFIT"
  | "MANUAL_EXIT"
  | "RISK_EXIT";

/** Step 5 — Pattern Badges for Stock Cards */
export type Phase20PatternBadge =
  | "PREVIOUS DAY BREAKOUT"
  | "2-CANDLE IMPULSE"
  | "3-CANDLE IMPULSE"
  | "CONSOLIDATION"
  | "TIGHT CONSOLIDATION"
  | "BREAKOUT READY"
  | "BREAKOUT CONFIRMED"
  | "PAPER TRADE ACTIVE"
  | "TP HIT"
  | "SL HIT"
  | "INVALIDATED";

/** Step 9 — Automatic Trade Visibility Statuses */
export type Phase20AutoTradeVisibilityStatus =
  | "WAITING FOR BREAKOUT"
  | "BREAKOUT CONFIRMED"
  | "RISK CHECK"
  | "PAPER ORDER PLACED"
  | "POSITION OPEN"
  | "TARGET HIT"
  | "STOP LOSS HIT"
  | "EXITED"
  | "ORDER REJECTED";

export interface Phase20OhlcvCandle {
  timestampIso: string;
  timestampIst?: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  isComplete: boolean;
  timeframe?: "4H" | "1D" | "1H";
}

export interface Phase20PreviousDayBreakoutResult {
  detected: boolean;
  state: Phase20PreviousDayBreakoutState;
  previousDayDateIst: string | null;
  previousDayHigh: number | null;
  previousDayLow: number | null;
  previousDayClose: number | null;
  currentPrice: number | null;
  breakoutPrice: number | null;
  breakoutPct: number | null;
  volume: number | null;
  relativeVolume: number | null;
  volumeConfirmed: boolean;
  candleCompleted: boolean;
  wickOnlyRejected: boolean;
  confirmationTimestampIso: string | null;
  statusDetail: string;
}

export interface Phase20StrongBullishImpulseResult {
  detected: boolean;
  state: Phase20BullishImpulseState;
  consecutiveBullishCandles: 0 | 2 | 3;
  impulseStartTimestampIso: string | null;
  impulseEndTimestampIso: string | null;
  impulseOriginLow: number | null;
  impulsePeakHigh: number | null;
  impulseMovePct: number;
  avgCandleBodyPct: number;
  avgBodyToRangeRatio: number;
  volumeExpansionRatio: number;
  volumeExpanded: boolean;
  extensionFromStructurePct: number;
  atrPct: number | null;
  impulseCandleIndices: number[];
  statusDetail: string;
}

export interface Phase20ConsolidationResult {
  detected: boolean;
  state: Phase20ConsolidationState;
  consolidationHigh: number | null;
  consolidationLow: number | null;
  candleCount: number;
  consolidationStartTimestampIso: string | null;
  consolidationEndTimestampIso: string | null;
  rangePct: number | null;
  /** Phase 21 Section 1 — Consolidation Strength Score (0–100) based on tightness, volume/ATR contraction, and impulse retention */
  consolidationStrengthScore: number;
  atrContractionRatio: number | null;
  volumeContractionRatio: number | null;
  isTightRange: boolean;
  supportStable: boolean;
  nearBreakoutBase: boolean;
  retainedImpulseFraction: number | null;
  consolidationCandleIndices: number[];
  statusDetail: string;
}

export interface Phase20ConsolidationBreakoutConfirmation {
  qualified: boolean;
  lifecycleState: Phase20BreakoutLifecycleState;
  setupType?: "BULLISH_BREAKOUT" | "BEARISH_BREAKOUT" | "BULLISH_RETEST" | "BEARISH_RETEST";
  side?: "LONG" | "SHORT";
  consolidationResistance: number | null;
  consolidationSupport: number | null;
  breakoutTriggerPrice: number | null;
  confirmationPrice: number | null;
  distanceFromBreakoutPct: number | null;
  volumeConfirmed: boolean;
  breakoutVolumeRatio: number | null;
  impulseMoveVolumeRatio?: number | null;
  consolidationBaseAvgVolume?: number | null;
  breakoutCandle: Phase20OhlcvCandle | null;
  confirmationTimestampIso: string | null;
  calculatedEntryPrice: number | null;
  calculatedStopLoss: number | null;
  calculatedTargetPrice: number | null;
  calculatedRiskRewardRatio: number | null;
  protectionFlags: {
    wickOnlyBreakoutBlocked: boolean;
    lowVolumeBreakoutBlocked: boolean;
    fakeBreakoutBlocked: boolean;
    staleDataBlocked: boolean;
    incompleteCandleBlocked: boolean;
    overextendedPriceBlocked: boolean;
    duplicateSignalBlocked: boolean;
    missingStopLossBlocked: boolean;
  };
  rejectionReason: string | null;
}

export interface Phase20ChartMarkings {
  candles: Phase20OhlcvCandle[];
  previousDayHigh: number | null;
  previousDayLow: number | null;
  impulseStartIdx: number | null;
  impulseEndIdx: number | null;
  consolidationStartIdx: number | null;
  consolidationEndIdx: number | null;
  consolidationHigh: number | null;
  consolidationLow: number | null;
  breakoutLine: number | null;
  breakoutCandleIdx: number | null;
  entryPrice: number | null;
  stopLossPrice: number | null;
  targetPrice: number | null;
}

export interface Phase20PatternAnalysisSummary {
  patternType: string;
  patternDetectedTimeIso: string | null;
  patternDurationCandles: number;
  impulseStrengthSummary: string;
  consolidationDurationCandles: number;
  consolidationRangePct: number | null;
  consolidationStrengthScore: number;
  volumeBehaviorSummary: string;
  breakoutStatusSummary: string;
  invalidatingCondition: string;
  reasonForQualification: string;
}

export interface Phase20AIExplanation {
  whyStockSelected: string;
  patternDetectedSummary: string;
  whyConsolidationValid: string;
  breakoutConfirmationPriceSummary: string;
  setupInvalidationSummary: string;
  dataQualityAndTimestampSummary: string;
}

/** Phase 26.2.49 — Persistent Breakout-to-Retest Lifecycle States */
export type BreakoutRetestLifecycleState =
  | "BREAKOUT_WATCH"
  | "BREAKOUT_CONFIRMED"
  | "RETEST_PENDING"
  | "RETEST_CONFIRMED"
  | "RETEST_FAILED"
  | "RETEST_EXPIRED";

export type BreakoutRetestDirection = "BULLISH" | "BEARISH";

export interface BreakoutRetestLifecycleRecord {
  cycleId: string;
  userId?: string | null;
  symbol: string;
  direction: BreakoutRetestDirection;
  state: BreakoutRetestLifecycleState;
  breakoutLevel: number;
  retestToleranceInr: number;
  currentLtp: number | null;
  priceStatus: CanonicalPriceStatus;
  quoteTimestampIso: string | null;
  breakoutConfirmedAtIso: string | null;
  breakoutConfirmedSessionDateIst: string | null;
  retestTouchedAtIso: string | null;
  retestConfirmedAtIso: string | null;
  failedAtIso: string | null;
  expiredAtIso: string | null;
  sessionsElapsed: number;
  sessionsRemaining: number;
  maxSessions: number;
  confirmationReason: string | null;
  retestReason: string | null;
  failureReason: string | null;
  expiryReason: string | null;
  updatedAtIso: string;
  version: number;
  breakoutVolumeRatio?: number | null;
  breakoutVolumeConfirmed?: boolean;
  retestVolumeRatio?: number | null;
  retestVolumeConfirmed?: boolean;
  maxPostBreakoutPrice?: number | null;
  maxPostBreakoutMovePct?: number | null;
}

export interface FundamentalMetricsSnapshot {
  trailingPE: number | null;
  forwardPE: number | null;
  peRatio: number | null;
  marketCapInr: number | null;
  marketCapCr: number | null;
  epsTrailingTwelveMonths: number | null;
  earningsGrowthPct: number | null;
  revenueGrowthPct: number | null;
  returnOnEquityPct: number | null;
  debtToEquity: number | null;
  retrievedAtIso: string | null;
}

export interface FundamentalRangeBoxResult {
  detected: boolean;
  qualified: boolean;
  supportPrice: number | null;
  resistancePrice: number | null;
  boxHeightPct: number | null;
  tradingDaysInBox: number;
  supportTouches: number;
  resistanceTouches: number;
  distanceToResistancePct: number | null;
  isBreakingOutWithVolume: boolean;
  volumeRatio: number | null;
  rangeZoneStatus?:
    | "At Support Zone"
    | "Inside Range"
    | "Near Resistance / Breakout"
    | null;
  fundamentals: FundamentalMetricsSnapshot | null;
  rejectionReason: string | null;
}

export interface TrendlineOverlayGeometry {
  startTimestampIso: string;
  startPrice: number;
  endTimestampIso: string;
  endPrice: number;
  touchpoints: Array<{ timestampIso: string; price: number }>;
}

export interface LongTrendlineBreakoutResult {
  detected: boolean;
  qualified: boolean;
  status:
    | "Watching Trendline Breakout"
    | "Trendline Breakout Triggered"
    | "NONE";
  trendlineSpanDays: number;
  touchpoints: number;
  trendlineBreakoutLevel: number | null;
  distanceToTrendlineInr: number | null;
  distanceToTrendlinePct: number | null;
  baseLowPrice: number | null;
  breakoutClosePrice: number | null;
  breakoutTimestampIso: string | null;
  volumeRatio: number | null;
  stopLossPrice: number | null;
  targetPrice: number | null;
  fundamentals?: FundamentalMetricsSnapshot | null;
  trendlineOverlay?: TrendlineOverlayGeometry | null;
  rejectionReason: string | null;
}

export interface Impulse4hTrendline15mResult {
  detected: boolean;
  qualified: boolean;
  status: "Watching 15m Breakout" | "15m Breakout Triggered" | "NONE";
  impulseMovePct: number | null;
  impulseVolumeRatio: number | null;
  pullbackCandles: number;
  retracementPct: number | null;
  trendlineTriggerPrice: number | null;
  trigger15mClosePrice: number | null;
  trigger15mTimestampIso: string | null;
  trigger15mVolumeRatio: number | null;
  stopLossPrice: number | null;
  targetPrice: number | null;
  fundamentals?: FundamentalMetricsSnapshot | null;
  trendlineOverlay?: TrendlineOverlayGeometry | null;
  impulseStartTimestampIso?: string | null;
  impulseEndTimestampIso?: string | null;
  rejectionReason: string | null;
}

export interface Phase20EvaluatedStockPatternRecord {
  symbol: string;
  companyName: string;
  exchange: string;
  sector: string | null;
  currentPrice: number | null;
  ltp?: number | null;
  priceStatus?: CanonicalPriceStatus;
  quoteTimestampIso?: string | null;
  retrievedAtIso?: string | null;
  candleClose?: number | null;
  bid?: number | null;
  ask?: number | null;
  priceSource?: string | null;
  latestCompleted4hCandle?: Phase20OhlcvCandle | null;
  inProgress4hCandle?: Phase20OhlcvCandle | null;
  retestLifecycle?: BreakoutRetestLifecycleRecord | null;
  dailyChangePct: number | null;
  dataFreshness: "FRESH" | "STALE" | "DATA_INVALID";
  dataTimestampIso: string | null;
  /** Strictly independent scores — never merged or substituted */
  aiStockScore: number | null;
  aiConvictionScore: number | null;
  breakoutSetupScore: number | null;
  fundamentalResearchScore: number | null;
  primaryPatternDetected: string;
  primaryPatternStatus: Phase20BreakoutLifecycleState;
  /** Phase 21 Section 2 — Explicit 10-State Consolidation & Paper Trade Lifecycle */
  consolidationLifecycleState: Phase21ConsolidationLifecycleState;
  patternBadges: Phase20PatternBadge[];
  badgeColorTone: "GREEN" | "YELLOW" | "BLUE" | "RED";
  volume: number | null;
  relativeVolume: number | null;
  consolidationStatus: Phase20ConsolidationState;
  consolidationStrengthScore: number;
  breakoutPrice: number | null;
  distanceFromBreakoutPct: number | null;
  supportPrice: number | null;
  resistancePrice: number | null;
  entryPrice: number | null;
  stopLossPrice: number | null;
  takeProfitPrice: number | null;
  riskRewardRatio: number | null;
  previousDayBreakout: Phase20PreviousDayBreakoutResult;
  bullishImpulse: Phase20StrongBullishImpulseResult;
  consolidation: Phase20ConsolidationResult;
  breakoutConfirmation: Phase20ConsolidationBreakoutConfirmation;
  chartMarkings: Phase20ChartMarkings;
  patternAnalysis: Phase20PatternAnalysisSummary;
  aiExplanation: Phase20AIExplanation;
  activePaperTradeId: string | null;
  closedPaperTradeId: string | null;
  autoTradeVisibilityStatus: Phase20AutoTradeVisibilityStatus;
  paperTradeStatusLabel: "NONE" | "OPEN" | "TP_HIT" | "SL_HIT" | "EXITED" | "REJECTED";
  canonicalExitReason: Phase21CanonicalExitReason | null;
  unrealizedPnlInr: number | null;
  unrealizedPnlPct: number | null;
  realizedPnlInr: number | null;
  realizedPnlPct: number | null;
  entryRejectionDiagnostic?: EntryRejectionDiagnostic | null;
  fundamentals?: FundamentalMetricsSnapshot | null;
  fundamentalRangeBox?: FundamentalRangeBoxResult | null;
  longTrendlineBreakout?: LongTrendlineBreakoutResult | null;
  impulse4hTrendline15m?: Impulse4hTrendline15mResult | null;
}

export interface Phase20TopOverviewCounts {
  /** Total AI Stock Universe Symbols Scanned (e.g. all 2,403 symbols) */
  totalUniverseStocksScannedCount: number;
  aiSelectedStocksCount: number;
  previousDayBreakoutsCount: number;
  strongBullishImpulsesCount: number;
  stocksInConsolidationCount: number;
  breakoutReadyCount: number;
  confirmedBreakoutsCount: number;
  activePaperTradesCount: number;
  tpHitClosedTradesCount: number;
  slHitClosedTradesCount: number;
  invalidatedSetupsCount: number;
}

export interface Phase20BreakoutWatchlistRow {
  symbol: string;
  companyName: string;
  currentPrice: number;
  impulseMovePct: number;
  impulseCandleCount: 2 | 3;
  consolidationHigh: number;
  consolidationLow: number;
  consolidationDurationCandles: number;
  consolidationRangePct: number;
  consolidationStrengthScore: number;
  volumeContractionRatio: number | null;
  atrContractionRatio: number | null;
  volume: number;
  relativeVolume: number | null;
  breakoutLevel: number;
  supportLevel: number;
  entryPrice: number | null;
  stopLossPrice: number | null;
  takeProfitPrice: number | null;
  riskRewardRatio: number | null;
  distanceFromBreakoutPct: number;
  patternStatus: Phase20BreakoutLifecycleState;
  consolidationLifecycleState: Phase21ConsolidationLifecycleState;
  consolidationState: Phase20ConsolidationState;
  paperTradeStatusLabel: "NONE" | "OPEN" | "TP_HIT" | "SL_HIT" | "EXITED" | "REJECTED";
  unrealizedPnlInr: number | null;
  realizedPnlInr: number | null;
  dataStatus: "FRESH" | "STALE" | "DATA_INVALID";
  dataTimestampIso: string | null;
  aiStockScore: number | null;
  aiConvictionScore: number | null;
}

export interface Phase20AutoTradeVisibilityRow {
  recordId: string;
  signalId: string;
  tradeId: string | null;
  symbol: string;
  companyName: string;
  pattern: string;
  consolidationLifecycleState: Phase21ConsolidationLifecycleState;
  breakoutLevel: number;
  entryPrice: number | null;
  stopLossPrice: number | null;
  targetPrice: number | null;
  riskRewardRatio: number | null;
  quantity: number;
  riskInr: number | null;
  orderStatus: Phase20AutoTradeVisibilityStatus;
  canonicalExitReason: Phase21CanonicalExitReason | null;
  rejectionReason: string | null;
  entryTimestampIso: string | null;
  currentPrice: number | null;
  unrealizedPnlInr: number | null;
  unrealizedPnlPct: number | null;
  realizedPnlInr: number | null;
  realizedPnlPct: number | null;
  exitStatus: string | null;
}

export interface Phase20AutomationControlState {
  patternDetectionEnabled: boolean;
  breakoutMonitoringEnabled: boolean;
  /** Default OFF unless explicitly enabled by the user (Step 10 & Phase 21 Section 9) */
  autoPaperTradeEnabled: boolean;
  entriesPaused: boolean;
  killSwitchActive: boolean;
  killSwitchState: KillSwitchLifecycleState;
  riskLockState: CentralizedRiskLockState;
  dashboardRiskStatus: DashboardRiskStatusBadge;
  updatedAtIso: string;
}

export interface Phase21PaperPnlSummary {
  totalClosedTradesCount: number;
  openPositionsCount: number;
  winningTradesCount: number;
  losingTradesCount: number;
  breakevenTradesCount: number;
  winRatePct: number;
  totalRealizedPnlInr: number;
  totalUnrealizedPnlInr: number;
  dailyRealizedPnlInr: number;
  profitFactor: number;
  currentEquityInr: number;
  accountBalanceInr: number;
}

export interface Phase23UniverseTelemetry {
  totalUniverseSize: number;
  totalSymbolsFetched: number;
  totalSymbolsEvaluated: number;
  validMarketDataCount: number;
  missingDataCount: number;
  staleDataCount: number;
  failedSymbolCount: number;
  scanCompletionPct: number;
  dataStatus: "READY" | "REFRESHING" | "PARTIAL" | "STALE" | "UNAVAILABLE";
  dataSource: string;
  lastSuccessfulScanAtIso: string | null;
  lastSuccessfulUniverseUpdateAtIso: string | null;
  lastError: string | null;
}

export interface Phase20PatternScannerSnapshot {
  version: "PHASE20_AI_STOCK_PATTERN_SCANNER_V1";
  phase21Version: "PHASE21_FULL_UNIVERSE_CONSOLIDATION_PAPER_LIFECYCLE_V1";
  generatedAtIso: string;
  controls: Phase20AutomationControlState;
  overviewCounts: Phase20TopOverviewCounts;
  lifecycleDistributionCounts: Record<Phase21ConsolidationLifecycleState, number>;
  paperPnlSummary: Phase21PaperPnlSummary;
  universeTelemetry?: Phase23UniverseTelemetry;
  /** Returned stocks in current page/query (default includes active patterns + paginated universe) */
  evaluatedStocks: Phase20EvaluatedStockPatternRecord[];
  totalEvaluatedUniverseCount: number;
  breakoutCategoryRecords?: BreakoutRetestLifecycleRecord[];
  retestCategoryRecords?: BreakoutRetestLifecycleRecord[];
  retestHistoryRecords?: BreakoutRetestLifecycleRecord[];
  automatedPaperPositions?: {
    openPositions: Phase15EnrichedOpenPosition[];
    closedPositions: Phase15ClosedTradeJournalRecord[];
  };
  breakoutWatchlist: Phase20BreakoutWatchlistRow[];
  autoTradeVisibilityRows: Phase20AutoTradeVisibilityRow[];
  decisionAuditLog: Array<{
    logId: string;
    timestampIso: string;
    symbol: string;
    stage: string;
    decision: "APPROVED" | "REJECTED" | "INFO";
    detail: string;
  }>;
  safetyInvariants: {
    liveTrading: false;
    brokerExecution: false;
    realBrokerOrders: 0;
    paperTradingOnly: true;
    failClosedOnRiskFailure: true;
  };
}
