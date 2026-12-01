/**
 * Phase 11 — Prospective 4H Signal Tracking, Immutable Signal Journal & Paper-Readiness Evidence Types
 *
 * Strictly browser-safe (zero Node.js or backend imports).
 * Every record carries the mandatory non-execution disclaimer:
 *   "RESEARCH ONLY — NOT EXECUTED"
 *
 * Safety invariants:
 * - AI_BREAKOUT_AUTO_PAPER_ENABLED = false
 * - LIVE_TRADING = false
 * - BROKER_EXECUTION = false
 */

export const PHASE11_EXECUTION_DISCLAIMER =
  "RESEARCH ONLY — NOT EXECUTED" as const;
export const PHASE11_RESEARCH_ONLY_LABEL = PHASE11_EXECUTION_DISCLAIMER;
export const PHASE11_AUTO_PAPER_ENABLED = false as const;
export const PHASE11_LIVE_TRADING_ENABLED = false as const;
export const PHASE11_BROKER_EXECUTION_ENABLED = false as const;

export type Phase11ResearchCandidateId =
  | "A_PHASE8_BASELINE_IMPULSE_CONSOLIDATION"
  | "B_PHASE9_V17_HIGHER_LOW_CONSOLIDATION"
  | "C_2BULL_4CANDLE_BASE"
  | "D_2BULL_5CANDLE_BASE"
  | "E_3BULL_4CANDLE_BASE"
  | "F_3BULL_5CANDLE_BASE"
  | "G_ATR_TRAILING_STOP_MODEL"
  | "H_1_8_ATR_TRAILING_STOP_MODEL";

export type Phase11SignalLifecycleStage =
  | "PATTERN_DETECTED"
  | "SETUP_VALIDATED"
  | "BREAKOUT_CONFIRMED"
  | "SIGNAL_SNAPSHOT_CREATED"
  | "OUTCOME_TRACKING"
  | "FINALIZED_OUTCOME"
  | "REJECTED_SETUP";

export type Phase11RejectionReasonCode =
  | "INVALID_CONSOLIDATION"
  | "WEAK_IMPULSE"
  | "EXCESSIVE_RANGE"
  | "INSUFFICIENT_VOLUME"
  | "STALE_DATA"
  | "INCOMPLETE_CANDLE"
  | "MISSING_STRUCTURE"
  | "EXCESSIVE_RISK_DISTANCE"
  | "MARKET_REGIME_BLOCK"
  | "BREAKOUT_NOT_CONFIRMED"
  | "UNVERIFIED_DATA"
  | "MISSING_HISTORY";

export type Phase11MarketRegime =
  | "STRONG_BULLISH"
  | "BULLISH"
  | "NEUTRAL"
  | "BEARISH"
  | "STRONG_BEARISH"
  | "HIGH_VOLATILITY"
  | "UNKNOWN";

export type Phase11ExitModelId =
  | "MODEL_A_FIXED_1R"
  | "MODEL_B_FIXED_1_5R"
  | "MODEL_C_FIXED_2R"
  | "MODEL_D_FIXED_3R"
  | "MODEL_E_1_8_ATR_TRAILING"
  | "MODEL_F_ATR_TRAILING"
  | "MODEL_G_STRUCTURAL_TRAILING"
  | "MODEL_H_BREAKOUT_FAILURE_EXIT";

export type Phase11OutcomeStatus =
  | "NEW_SIGNAL"
  | "ACTIVE_TRACKING"
  | "TARGET_HIT"
  | "STOP_HIT"
  | "BREAKOUT_FAILED"
  | "INVALIDATED"
  | "TIME_EXIT_FINALIZED";

export type Phase11PaperReadinessStatus =
  | "NOT_READY"
  | "COLLECTING_EVIDENCE"
  | "INSUFFICIENT_SAMPLE"
  | "RESEARCH_REVIEW_REQUIRED"
  | "PAPER_REVIEW_ELIGIBLE";

export type Phase11DataQualityStatus =
  | "VALID"
  | "STALE_DATA"
  | "INCOMPLETE_CANDLE"
  | "INVALID_OHLC_BOUNDS"
  | "NON_POSITIVE_PRICE"
  | "INVALID_VOLUME"
  | "OUT_OF_ORDER_TIMESTAMP"
  | "DUPLICATE_CANDLE"
  | "CORPORATE_ACTION_ANOMALY"
  | "MISSING_HISTORY"
  | "PROVIDER_ERROR";

export type Phase11JournalSectionTab =
  | "A_NEW_SIGNALS"
  | "B_ACTIVE_OUTCOME_TRACKING"
  | "C_TARGET_HIT"
  | "D_STOP_HIT"
  | "E_BREAKOUT_FAILED"
  | "F_INVALIDATED"
  | "G_FINALIZED"
  | "H_REJECTED_SETUPS"
  | "I_DATA_QUALITY_ALERTS";

export interface Phase11ImmutableSignalSnapshot {
  readonly signalId: string;
  readonly idempotencyKey: string;
  readonly symbol: string;
  readonly companyName: string;
  readonly exchange: "NSE" | "BSE";
  readonly patternVariant: Phase11ResearchCandidateId;
  readonly patternLabel: string;
  readonly strategyVersion: string;
  readonly parameterVersion: string;
  /** True ONLY when captured at the latest live/forward scan edge with 0 post-signal bars at capture time */
  readonly isProspective: boolean;
  readonly signalOriginType:
    | "PROSPECTIVE_LIVE"
    | "HISTORICAL_BACKTEST_SEED"
    | "REJECTED_SETUP";
  readonly lifecycleStage: Phase11SignalLifecycleStage;
  readonly detectionTimestampIso: string;
  readonly signalTimestampIso: string;
  readonly completed4hCandleTimestampIst: string;
  readonly entryModel: string;
  readonly entryReferencePrice: number | null;
  readonly actualNextCandleEntryPrice: number | null;
  readonly consolidationLength: number;
  readonly consolidationHigh: number | null;
  readonly consolidationLow: number | null;
  readonly consolidationRangePct: number | null;
  readonly impulseCandleCount: number;
  readonly impulseReturnPct: number | null;
  readonly impulseStrength: number | null;
  readonly atr4h: number | null;
  readonly atrNormalizedBaseRange: number | null;
  readonly volume: number | null;
  readonly rvol: number | null;
  readonly breakoutVolume: number | null;
  readonly breakoutTrigger: number | null;
  readonly breakoutBufferPct: number;
  readonly supportLow: number | null;
  readonly supportHigh: number | null;
  readonly resistanceLevel: number | null;
  readonly orderBlockLow: number | null;
  readonly orderBlockHigh: number | null;
  readonly marketRegime: Phase11MarketRegime;
  readonly stopLossReference: string;
  readonly stopLossPrice: number | null;
  readonly riskDistancePct: number | null;
  readonly targetLevels: {
    readonly target0_5R: number | null;
    readonly target1R: number | null;
    readonly target1_5R: number | null;
    readonly target2R: number | null;
    readonly target3R: number | null;
  };
  readonly riskReward: number | null;
  readonly dataSource: string;
  readonly dataTimestampIso: string;
  readonly dataFreshness: "FRESH" | "STALE" | "MISSING";
  readonly verificationStatus: "VERIFIED" | "PARTIAL" | "UNVERIFIED" | "MISSING";
  readonly rejectionReason: Phase11RejectionReasonCode | null;
  readonly rejectionRule: string | null;
  readonly executionDisclaimer: typeof PHASE11_EXECUTION_DISCLAIMER;
  readonly immutable: true;
}

export interface Phase11SignalLifecycleEvent {
  readonly eventId: string;
  readonly signalId: string;
  readonly symbol: string;
  readonly patternVariant: Phase11ResearchCandidateId;
  readonly fromStage: Phase11SignalLifecycleStage | null;
  readonly toStage: Phase11SignalLifecycleStage;
  readonly eventType:
    | "PATTERN_DETECTED"
    | "SETUP_VALIDATED"
    | "BREAKOUT_CONFIRMED"
    | "SIGNAL_SNAPSHOT_CREATED"
    | "OUTCOME_UPDATED"
    | "REGIME_SHIFT_OBSERVED"
    | "TARGET_REACHED"
    | "STOP_REACHED"
    | "BREAKOUT_FAILED"
    | "STRUCTURAL_INVALIDATION"
    | "TIME_EXIT_FINALIZED"
    | "SETUP_REJECTED";
  readonly candleTimestampIst: string;
  readonly marketRegimeAtEvent: Phase11MarketRegime;
  readonly detail: string;
  readonly createdAtIso: string;
}

export interface Phase11SignalOutcomeRecord {
  signalId: string;
  symbol: string;
  companyName: string;
  patternVariant: Phase11ResearchCandidateId;
  strategyVersion: string;
  parameterVersion: string;
  isProspective: boolean;
  signalOriginType:
    | "PROSPECTIVE_LIVE"
    | "HISTORICAL_BACKTEST_SEED"
    | "REJECTED_SETUP";
  outcomeStatus: Phase11OutcomeStatus;
  candlesElapsed4h: number;
  entryReferencePrice: number;
  actualNextCandleEntryPrice: number | null;
  currentPrice: number;
  priceChangePct: number;
  stopLossPrice: number;
  targetPrice2R: number;
  riskReward: number;
  marketRegimeAtSignal: Phase11MarketRegime;
  latestMarketRegime: Phase11MarketRegime;
  dataFreshness: "FRESH" | "STALE" | "MISSING";
  priceAfter1Candle: number | null;
  priceAfter2Candles: number | null;
  priceAfter4Candles: number | null;
  priceAfter8Candles: number | null;
  priceAfter12Candles: number | null;
  priceAfter20Candles: number | null;
  priceAfter30Candles: number | null;
  highestPriceAfterSignal: number;
  lowestPriceAfterSignal: number;
  maxReturnPct: number;
  minReturnPct: number;
  mfePct: number;
  maePct: number;
  mfeR: number;
  maeR: number;
  hit0_5R: boolean;
  hit1R: boolean;
  hit1_5R: boolean;
  hit2R: boolean;
  hit3R: boolean;
  stopHit: boolean;
  targetHit: boolean;
  breakoutFailure: boolean;
  structuralInvalidation: boolean;
  trailingStopResultPct: number;
  timeBasedExitResultPct: number;
  barsToTarget: number | null;
  barsToFailure: number | null;
  realizedReturnPct: number;
  realizedR: number;
  lastEvaluatedCandleIst: string;
  updatedAtIso: string;
  executionDisclaimer: typeof PHASE11_EXECUTION_DISCLAIMER;
}

export interface Phase11ExitModelOutcomeRecord {
  outcomeId: string;
  signalId: string;
  symbol: string;
  patternVariant: Phase11ResearchCandidateId;
  exitModelId: Phase11ExitModelId;
  exitModelLabel: string;
  isProspective: boolean;
  status:
    | "ACTIVE"
    | "TARGET_HIT"
    | "STOP_HIT"
    | "TRAILING_EXIT"
    | "STRUCTURE_FAILURE_EXIT"
    | "TIME_EXIT";
  entryPrice: number;
  stopPrice: number;
  targetPrice: number | null;
  exitPrice: number;
  exitCandleTimestampIst: string;
  holdingBars4h: number;
  grossReturnPct: number;
  netReturnPct: number;
  grossR: number;
  netR: number;
  mfePct: number;
  maePct: number;
  executionDisclaimer: typeof PHASE11_EXECUTION_DISCLAIMER;
}

export interface Phase11DataQualityEventRecord {
  qualityEventId: string;
  symbol: string;
  source: string;
  candleTimestampIst: string | null;
  fetchTimestampIso: string;
  freshness: "FRESH" | "STALE" | "MISSING";
  missingCandleCount: number;
  duplicateCount: number;
  dataQualityStatus: Phase11DataQualityStatus;
  providerError: string | null;
  retryCount: number;
  historicalCoverageBars: number;
  detail: string;
  createdAtIso: string;
}

export interface Phase11PatternResearchAnalytics {
  patternVariant: Phase11ResearchCandidateId;
  patternLabel: string;
  analyticsCategory:
    | "PROSPECTIVE_RESULTS"
    | "HISTORICAL_BACKTEST_RESULTS"
    | "SIMULATED_EXIT_MODEL_RESULTS";
  signalsGenerated: number;
  signalsRejected: number;
  breakoutConfirmedCount: number;
  maturedSignalsCount: number;
  pendingZeroBarProspectiveCount: number;
  targetHitCount: number;
  stopHitCount: number;
  failedBreakoutCount: number;
  winRatePct: number;
  avgMfePct: number;
  avgMaePct: number;
  avgReturnPct: number;
  avgR: number;
  medianReturnPct: number;
  expectancyPctPerSignal: number;
  expectancyR: number;
  profitFactor: number;
  maxDrawdownPct: number;
  hit1RFrequencyPct: number;
  hit2RFrequencyPct: number;
  hit3RFrequencyPct: number;
  avgBarsToTarget: number | null;
  avgBarsToFailure: number | null;
  sampleSize: number;
  performanceByMarketRegime: Array<{
    regime: Phase11MarketRegime;
    signalsCount: number;
    winRatePct: number;
    avgReturnPct: number;
  }>;
  performanceByMonth: Array<{
    month: string;
    signalsCount: number;
    winRatePct: number;
    avgReturnPct: number;
  }>;
  topStocks: Array<{
    symbol: string;
    signalsCount: number;
    avgReturnPct: number;
  }>;
}

export interface Phase11ExitModelLedgerSummary {
  exitModelId: Phase11ExitModelId;
  exitModelLabel: string;
  analyticsCategory: "SIMULATED_EXIT_MODEL_RESULTS";
  totalTrackedSignals: number;
  completedOutcomesCount: number;
  winRatePct: number;
  avgGrossReturnPct: number;
  avgNetReturnPct: number;
  avgNetR: number;
  profitFactorNet: number;
  maxDrawdownPct: number;
  targetHitCount: number;
  stopHitCount: number;
  trailingOrStructureExitCount: number;
  executionDisclaimer: typeof PHASE11_EXECUTION_DISCLAIMER;
}

export interface Phase11PaperReadinessScorecard {
  candidateId: Phase11ResearchCandidateId;
  candidateLabel: string;
  readinessStatus: Phase11PaperReadinessStatus;
  prospectiveSignalsCollected: number;
  requiredMinProspectiveSignals: number;
  matured20BarProspectiveSignals: number;
  requiredMinMatured20BarSignals: number;
  historicalBacktestSignals: number;
  checklist: {
    sufficientSignalSample: boolean;
    freshDataVerified: boolean;
    sufficientHistoricalCoverage: boolean;
    multiRegimeCoverage: boolean;
    outOfSamplePositiveEvidence: boolean;
    prospectiveTrackingActive: boolean;
    profitFactorAboveThreshold: boolean;
    positiveNetExpectancy: boolean;
    acceptableDrawdown: boolean;
    parameterStabilityVerified: boolean;
    failedSignalReportingComplete: boolean;
  };
  profitFactor: number;
  expectancyNetPct: number;
  maxDrawdownPct: number;
  summaryReason: string;
  manualApprovalRequiredNote: "PAPER_REVIEW_ELIGIBLE does NOT mean automatic approval. Only the user can authorize the next stage. AI_BREAKOUT_AUTO_PAPER_ENABLED = false.";
}

export interface Phase11ProspectiveSignalJournalReport {
  generatedAtIso: string;
  engineVersion: "PHASE11_PROSPECTIVE_SIGNAL_JOURNAL_V1";
  executionDisclaimer: typeof PHASE11_EXECUTION_DISCLAIMER;
  automationSafety: {
    autoPaperEnabled: false;
    liveTradingEnabled: false;
    brokerExecutionEnabled: false;
    realOrdersExecuted: 0;
    automaticPaperTradesCreated: 0;
    productionStrategiesModified: false;
  };
  databaseArchitecture: {
    migrationFile: string;
    tables: string[];
    rollbackStrategy: string;
    persistenceMode: "SUPABASE_PLUS_LOCAL_IMMUTABLE_JOURNAL";
  };
  summaryCounts: {
    totalSnapshotsCount: number;
    genuinelyProspectiveSignalsCount: number;
    historicalSeededSignalsCount: number;
    rejectedSetupsCount: number;
    activeOutcomeTrackingCount: number;
    targetHitCount: number;
    stopHitCount: number;
    breakoutFailedCount: number;
    invalidatedCount: number;
    finalizedCount: number;
    dataQualityAlertsCount: number;
    exitModelOutcomeRowsCount: number;
  };
  dataReliabilitySummary: {
    totalSymbolsInspected: number;
    validCompleted4hCandlesCount: number;
    incompleteCandlesBlockedCount: number;
    staleSymbolsBlockedCount: number;
    missingHistorySymbolsBlockedCount: number;
    corporateActionAnomaliesDetectedCount: number;
    duplicateCandlesPreventedCount: number;
    invalidOhlcPreventedCount: number;
    indianExchangeCalendarEnforced: true;
  };
  prospectiveAnalyticsByCandidate: Phase11PatternResearchAnalytics[];
  historicalAnalyticsByCandidate: Phase11PatternResearchAnalytics[];
  simulatedExitModelLedgers: Phase11ExitModelLedgerSummary[];
  paperReadinessScorecards: Phase11PaperReadinessScorecard[];
  journalSections: {
    newSignals: Phase11ImmutableSignalSnapshot[];
    activeOutcomeTracking: Phase11SignalOutcomeRecord[];
    targetHit: Phase11SignalOutcomeRecord[];
    stopHit: Phase11SignalOutcomeRecord[];
    breakoutFailed: Phase11SignalOutcomeRecord[];
    invalidated: Phase11SignalOutcomeRecord[];
    finalized: Phase11SignalOutcomeRecord[];
    rejectedSetups: Phase11ImmutableSignalSnapshot[];
    dataQualityAlerts: Phase11DataQualityEventRecord[];
  };
  rejectionReasonsSummary: Array<{
    rejectionReason: Phase11RejectionReasonCode;
    count: number;
    percentage: number;
    sampleSymbols: string[];
    ruleDescription: string;
  }>;
}
