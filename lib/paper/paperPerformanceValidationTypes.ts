/**
 * Phase 18 — Paper Trading Performance Validation & Edge Verification Types
 * -------------------------------------------------------------------------
 * Browser-safe types for evidence-based evaluation of the Trading Journey
 * automated paper trading system, realistic Indian equity transaction cost
 * modeling, strategy-wise performance, risk compliance verification,
 * breakout quality classification, market regime attribution, statistical
 * reliability & concentration warnings, and performance integrity verification.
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

export const PHASE18_LIVE_TRADING = false as const;
export const PHASE18_BROKER_EXECUTION = false as const;
export const PHASE18_REAL_BROKER_ORDERS = 0 as const;
export const PHASE18_PAPER_TRADING_ONLY = true as const;
export const PHASE18_FAIL_CLOSED_ON_RISK_FAILURE = true as const;

export type Phase18ExecutiveVerdict =
  | "EDGE VERIFIED — preliminary evidence only"
  | "POSITIVE PERFORMANCE — insufficient statistical evidence"
  | "NO EDGE DETECTED"
  | "NEGATIVE PERFORMANCE"
  | "INSUFFICIENT DATA"
  | "VALIDATION FAILED";

export type Phase18Recommendation =
  | "CONTINUE PAPER TRADING"
  | "CONTINUE DATA COLLECTION"
  | "INVESTIGATE STRATEGY"
  | "DISABLE WEAK STRATEGY"
  | "VALIDATION FAILED";

export type Phase18RecordCategory =
  | "REAL_RECORDED_PAPER_TRADE"
  | "HISTORICAL_SEEDED_RECORD"
  | "SIMULATED_TEST_RECORD"
  | "PROSPECTIVE_TRADE"
  | "INCOMPLETE_TRADE"
  | "INVALID_OR_CORRUPTED_RECORD";

export type Phase18BreakoutQualityClassification =
  | "STRONG_BREAKOUT"
  | "VALID_BREAKOUT"
  | "WEAK_BREAKOUT"
  | "FALSE_BREAKOUT"
  | "FAILED_FOLLOW_THROUGH"
  | "INSUFFICIENT_DATA";

export type Phase18MarketConditionBucket =
  | "STRONG_BULLISH"
  | "STRONG_BEARISH"
  | "RANGE_BOUND"
  | "HIGH_VOLATILITY"
  | "LOW_VOLATILITY"
  | "UNKNOWN";

export type Phase18StrategyCategory =
  | "STRATEGY_01"
  | "STRATEGY_02"
  | "STRATEGY_03"
  | "INTRADAY"
  | "SWING"
  | "FNO";

export interface Phase18DataCoverageSummary {
  inspectedAtIso: string;
  realRecordedPaperTradesClosedCount: number;
  realRecordedPaperTradesOpenCount: number;
  realRecordedPaperTradesTotalCount: number;
  historicalSeededRecordsCount: number;
  simulatedTestRecordsCount: number;
  prospectiveSignalsTrackedCount: number;
  rejectedScannerSignalsCount: number;
  incompleteOrOpenTradesCount: number;
  invalidOrCorruptedRecordsCount: number;
  dataSourcesInspected: Array<{
    sourceId: string;
    filePath: string;
    exists: boolean;
    category: Phase18RecordCategory;
    recordsCount: number;
    description: string;
  }>;
}

export interface Phase18CostModelAssumptions {
  brokeragePerOrderMaxInr: number;
  brokeragePctPerLeg: number;
  sttPctPerLegDelivery: number;
  sttSellPctIntraday: number;
  exchangeChargesPctPerLeg: number;
  sebiChargesPctPerLeg: number;
  stampDutyBuyPct: number;
  gstPctOnBrokerageAndExchange: number;
  slippagePctPerLeg: number;
  spreadPctPerLeg: number;
  estimatedRoundTripCostPct: number;
  costLabelNote: string;
}

export interface Phase18TradeCostBreakdown {
  grossPnlInr: number;
  actualRecordedChargesInr: number | null;
  estimatedBrokerageInr: number;
  estimatedSttInr: number;
  estimatedExchangeChargesInr: number;
  estimatedSebiAndStampInr: number;
  estimatedGstInr: number;
  estimatedTransactionChargesInr: number;
  estimatedSlippageInr: number;
  estimatedSpreadInr: number;
  totalEstimatedCostsInr: number;
  netPnlAfterEstimatedCostsInr: number;
  costSourceLabel: "ACTUAL_PLUS_ESTIMATED_SLIPPAGE" | "ESTIMATED_MODEL_COSTS";
}

export interface Phase18AnalyzedTradeRecord {
  tradeId: string;
  signalId: string;
  symbol: string;
  companyName: string;
  sector: string;
  strategyName: string;
  strategyCategory: Phase18StrategyCategory;
  recordCategory: Phase18RecordCategory;
  side: "LONG" | "SHORT";
  status: "OPEN" | "CLOSED";
  entryPrice: number;
  exitPrice: number | null;
  stopLossPrice: number;
  targetPrice: number | null;
  quantity: number;
  allocatedCapitalInr: number;
  initialRiskInr: number;
  initialRiskPct: number;
  grossPnlInr: number;
  grossPnlPct: number;
  costs: Phase18TradeCostBreakdown;
  netPnlInr: number;
  netPnlPct: number;
  grossRMultiple: number;
  netRMultiple: number;
  outcomeGross: "WIN" | "LOSS" | "BREAKEVEN" | "OPEN";
  outcomeNet: "WIN" | "LOSS" | "BREAKEVEN" | "OPEN";
  exitReason: string | null;
  openedAtIso: string;
  closedAtIso: string | null;
  holdingDurationSeconds: number;
  holdingDurationHours: number;
  marketCondition: Phase18MarketConditionBucket;
  breakoutQuality: Phase18BreakoutQualityClassification;
  volumeConfirmed: boolean | null;
  consolidationRangePct: number | null;
  distanceFromTriggerPct: number | null;
  aiConvictionScore: number | null;
  strategy03Priority4hScore: number | null;
  breakoutSetupScore: number | null;
  fundamentalResearchScore: number | null;
}

export interface Phase18OverallTradingPerformance {
  cohortLabel: string;
  recordCategory: Phase18RecordCategory;
  totalTradesCount: number;
  closedTradesCount: number;
  openTradesCount: number;
  winningTradesGrossCount: number;
  losingTradesGrossCount: number;
  breakevenTradesGrossCount: number;
  winningTradesNetCount: number;
  losingTradesNetCount: number;
  breakevenTradesNetCount: number;
  winRateGrossPct: number;
  winRateNetPct: number;
  grossProfitInr: number;
  grossLossInr: number;
  grossNetPnlInr: number;
  estimatedTransactionCostsInr: number;
  estimatedSlippageAndSpreadInr: number;
  totalEstimatedCostsInr: number;
  netPnlAfterCostsInr: number;
  averageProfitPerTradeGrossInr: number;
  averageProfitPerTradeNetInr: number;
  averageWinningTradeGrossInr: number;
  averageLosingTradeGrossInr: number;
  averageWinningTradeNetInr: number;
  averageLosingTradeNetInr: number;
  largestWinningTradeGrossInr: number;
  largestLosingTradeGrossInr: number;
  largestWinningTradeNetInr: number;
  largestLosingTradeNetInr: number;
  profitFactorGross: number;
  profitFactorNet: number;
  expectancyGrossInr: number;
  expectancyNetInr: number;
  averageRGross: number;
  averageRNet: number;
  maxDrawdownGrossInr: number;
  maxDrawdownGrossPct: number;
  maxDrawdownNetInr: number;
  maxDrawdownNetPct: number;
  averageHoldingDurationSeconds: number;
  averageHoldingDurationHours: number;
  maxConsecutiveWinningStreak: number;
  maxConsecutiveLosingStreak: number;
  slHitPct: number;
  targetHitPct: number;
  unrealizedPnlExcludedFromRealizedInr: number;
}

export interface Phase18StrategyPerformanceRow {
  strategyCategory: Phase18StrategyCategory;
  strategyDisplayName: string;
  dataOriginNote: string;
  recordCategory: Phase18RecordCategory;
  tradeCount: number;
  closedTradeCount: number;
  openTradeCount: number;
  winRateGrossPct: number;
  winRateNetPct: number;
  profitFactorGross: number;
  profitFactorNet: number;
  grossPnlInr: number;
  estimatedTransactionCostsInr: number;
  estimatedSlippageInr: number;
  netPnlAfterCostsInr: number;
  averageRGross: number;
  averageRNet: number;
  expectancyGrossInr: number;
  expectancyNetInr: number;
  maxDrawdownInr: number;
  maxDrawdownPct: number;
  averageWinningTradeInr: number;
  averageLosingTradeInr: number;
  slHitPct: number;
  targetHitPct: number;
  sampleSufficiency: "SUFFICIENT" | "PRELIMINARY_SMALL_SAMPLE" | "INSUFFICIENT_DATA";
}

export interface Phase18RiskComplianceReport {
  allTradesCompliedWithRiskControls: boolean;
  anyTradeBypassedRiskControls: boolean;
  riskViolationsCount: number;
  configuredMaxRiskPerTradeInr: number;
  observedMaxRiskPerTradeInr: number;
  configuredMaxTotalOpenRiskInr: number;
  observedCurrentOpenRiskInr: number;
  configuredDailyLossLimitInr: number;
  observedDailyRealizedPnlInr: number;
  configuredDailyProfitTargetInr: number;
  configuredMaxOpenPositions: number;
  observedOpenPositionsCount: number;
  configuredMaxConsecutiveLosses: number;
  observedMaxConsecutiveLosses: number;
  configuredMaxSectorExposureInr: number;
  observedMaxSectorExposureInr: number;
  configuredMaxSymbolExposureInr: number;
  observedMaxSymbolExposureInr: number;
  configuredMaxPortfolioExposureInr: number;
  observedPortfolioExposureInr: number;
  killSwitchState: KillSwitchLifecycleState;
  killSwitchActive: boolean;
  killSwitchActivationsCount: number;
  rejectedTradesCount: number;
  riskGateFailuresCount: number;
  rejectedByReasonBreakdown: Record<string, number>;
  auditTrailVerified: boolean;
  violationDetails: string[];
}

export interface Phase18BreakoutQualityReport {
  totalBreakoutCandidatesAnalyzed: number;
  validBreakoutRatePct: number;
  falseBreakoutRatePct: number;
  breakoutFollowThroughRatePct: number;
  immediateBreakoutFailureRatePct: number;
  overextendedEntriesRejectedOrFlaggedCount: number;
  volumeConfirmedRatePct: number;
  tightOrCleanConsolidationRatePct: number;
  trendAlignedRatePct: number;
  avgDistanceFromBreakoutLevelPct: number | null;
  classificationCounts: Record<Phase18BreakoutQualityClassification, number>;
  phase7AndPhase11CrossCheck: {
    phase6BaselineBreakouts: number;
    phase6FalseBreakouts: number;
    phase6FalseBreakoutRatePct: number;
    phase11HistoricalConfirmedBreakouts: number;
    phase11HistoricalTargetHits: number;
    phase11HistoricalStopHits: number;
    phase11HistoricalFailedBreakouts: number;
    phase11ProspectiveConfirmedBreakouts: number;
  };
}

export interface Phase18MarketConditionPerformanceRow {
  marketCondition: Phase18MarketConditionBucket;
  conditionLabel: string;
  tradesCount: number;
  winRatePct: number;
  grossPnlInr: number;
  netPnlAfterCostsInr: number;
  profitFactorNet: number;
  maxDrawdownPct: number;
  expectancyNetInr: number;
  averageRNet: number;
  sampleSufficiency: "SUFFICIENT" | "INSUFFICIENT_SAMPLE";
  note: string;
}

export interface Phase18StatisticalReliabilityReport {
  totalRealPaperClosedTrades: number;
  minimumRequiredForPreliminaryEdge: number;
  minimumRequiredForStatisticalSignificance: number;
  sampleSizeConfidence: "NONE_ZERO_TRADES" | "VERY_LOW_SUB_10" | "LOW_SUB_30" | "MODERATE_30_TO_99" | "HIGH_100_PLUS";
  returnVarianceInr2: number;
  returnStdDevInr: number;
  rMultipleVariance: number;
  rMultipleStdDev: number;
  top3TradesProfitContributionPct: number;
  top1StockSymbol: string | null;
  top1StockProfitContributionPct: number;
  top1TradingDayDate: string | null;
  top1TradingDayProfitContributionPct: number;
  top1MarketCondition: Phase18MarketConditionBucket | null;
  top1MarketConditionTradeSharePct: number;
  profitFactorStability: "UNSTABLE_INSUFFICIENT_SAMPLE" | "UNSTABLE_BELOW_1" | "MARGINAL" | "STABLE";
  statisticalWarnings: string[];
}

export interface Phase18PerformanceIntegrityReport {
  integrityPassed: boolean;
  noLookAheadBiasVerified: boolean;
  noFutureCandleLeakageVerified: boolean;
  noFutureVolumeLeakageVerified: boolean;
  noIncorrectEntryPricesVerified: boolean;
  noIncorrectExitPricesVerified: boolean;
  noDuplicateTradesVerified: boolean;
  noDuplicatePnlVerified: boolean;
  correctOpenVsClosedClassificationVerified: boolean;
  correctSlAndTargetExecutionVerified: boolean;
  correctPositionSizingVerified: boolean;
  correctRealizedAndUnrealizedPnlSeparationVerified: boolean;
  restartAndRecoveryConsistencyVerified: boolean;
  independentScoresNeverCombinedVerified: boolean;
  issuesFound: string[];
}

export interface Phase18ChartSeriesPoint {
  index: number;
  label: string;
  timestampIso: string;
  tradeId: string | null;
  symbol: string;
  grossPnlInr: number;
  netPnlInr: number;
  cumulativeGrossPnlInr: number;
  cumulativeNetPnlInr: number;
  equityGrossInr: number;
  equityNetInr: number;
  drawdownGrossInr: number;
  drawdownGrossPct: number;
  drawdownNetInr: number;
  drawdownNetPct: number;
}

export interface Phase18DailyPnlBar {
  dateStr: string;
  tradesCount: number;
  winsCount: number;
  lossesCount: number;
  grossPnlInr: number;
  estimatedCostsInr: number;
  netPnlInr: number;
  cumulativeNetPnlInr: number;
}

export interface Phase18PerformanceValidationReport {
  version: "PHASE18_PERFORMANCE_VALIDATION_V1";
  generatedAtIso: string;
  executiveVerdict: Phase18ExecutiveVerdict;
  recommendation: Phase18Recommendation;
  executiveSummaryText: string;
  dataCoverage: Phase18DataCoverageSummary;
  costModel: Phase18CostModelAssumptions;
  realPaperPerformance: Phase18OverallTradingPerformance;
  historicalBenchmarkPerformance: Phase18OverallTradingPerformance;
  strategyWisePerformance: Phase18StrategyPerformanceRow[];
  riskCompliance: Phase18RiskComplianceReport;
  breakoutQuality: Phase18BreakoutQualityReport;
  marketConditionAnalysis: Phase18MarketConditionPerformanceRow[];
  statisticalReliability: Phase18StatisticalReliabilityReport;
  performanceIntegrity: Phase18PerformanceIntegrityReport;
  charts: {
    realPaperEquityAndDrawdownCurve: Phase18ChartSeriesPoint[];
    historicalBenchmarkEquityAndDrawdownCurve: Phase18ChartSeriesPoint[];
    dailyPnlSeries: Phase18DailyPnlBar[];
  };
  analyzedRealPaperTrades: Phase18AnalyzedTradeRecord[];
  analyzedHistoricalBenchmarkTradesSample: Phase18AnalyzedTradeRecord[];
  majorWeaknesses: string[];
  actionableRecommendations: string[];
  riskLockState: CentralizedRiskLockState;
  dashboardRiskStatus: DashboardRiskStatusBadge;
  safetyInvariants: {
    liveTrading: false;
    brokerExecution: false;
    realBrokerOrders: 0;
    paperTradingOnly: true;
    failClosedOnRiskFailure: true;
  };
}

