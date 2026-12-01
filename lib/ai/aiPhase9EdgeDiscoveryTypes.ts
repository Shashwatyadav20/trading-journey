/**
 * Phase 9 — 4H Breakout Edge Discovery, Pattern Refinement & Robustness Research Types
 *
 * Strictly browser-safe (zero Node.js or backend imports).
 * Does NOT overwrite or modify Phase 8 types or results.
 *
 * Safety invariants:
 * - AI_BREAKOUT_AUTO_PAPER_ENABLED = false
 * - LIVE_TRADING = false
 * - BROKER_EXECUTION = false
 */

import type { AIBreakoutRejectionReasonCode } from "./aiBreakoutTypes";
import type { RealisticTradingCostConfig } from "./aiImpulseConsolidationResearchTypes";

export type Phase9StrategyQualityClassification =
  | "NO EDGE"
  | "WEAK"
  | "NEUTRAL"
  | "PROMISING"
  | "ROBUST_CANDIDATE"
  | "VALIDATED"
  | "INSUFFICIENT_DATA"
  | "FRAGILE";

export type Phase9CoverageDurationCategory =
  | "LESS_THAN_3_MONTHS"
  | "3_TO_6_MONTHS"
  | "6_TO_12_MONTHS"
  | "1_TO_2_YEARS"
  | "2_TO_3_YEARS"
  | "3_PLUS_YEARS";

export type Phase9MarketRegime =
  | "STRONG_BULLISH"
  | "BULLISH"
  | "NEUTRAL"
  | "BEARISH"
  | "STRONG_BEARISH"
  | "HIGH_VOLATILITY";

export type Phase9RegimePolicyRecommendation =
  | "ALLOWED"
  | "REDUCED_RISK"
  | "BLOCKED";

export type Phase9ImpulseMode =
  | "2_CONSECUTIVE_BULLISH"
  | "3_CONSECUTIVE_BULLISH"
  | "2_OF_3_BULLISH"
  | "2_OR_3_CONSECUTIVE_BULLISH";

export type Phase9EntryModelId =
  | "A_BREAKOUT_4H_CLOSE"
  | "B_NEXT_4H_CANDLE_CONFIRMATION"
  | "C_BREAKOUT_RETEST"
  | "D_BREAKOUT_CLOSE_TRIGGER_DIST_MAX_2PCT"
  | "E_BREAKOUT_CLOSE_STRONG_BODY"
  | "F_BREAKOUT_CLOSE_VOL_EXPANSION";

export type Phase9StopModelId =
  | "CONSOLIDATION_LOW"
  | "STRUCTURAL_SUPPORT"
  | "ATR_BASED"
  | "BASE_LOW_PLUS_BUFFER"
  | "PREVIOUS_SWING_LOW";

export type Phase9ExitModelId =
  | "FIXED_0_5R"
  | "FIXED_1R"
  | "FIXED_1_5R"
  | "FIXED_2R"
  | "FIXED_3R"
  | "PARTIAL_1R_TRAIL_REST"
  | "BREAKEVEN_AFTER_1R"
  | "ATR_TRAILING_STOP"
  | "STRUCTURE_TRAILING_STOP"
  | "TIME_BASED_8_BARS"
  | "BREAKOUT_STRUCTURE_FAILURE_EXIT";

export type Phase9PositionSizingModelId =
  | "EQUAL_ALLOCATION"
  | "FIXED_RISK_PER_TRADE"
  | "ATR_VOLATILITY_SIZING";

export type Phase9VariantId =
  | "V01_2BULL_4CONS"
  | "V02_2BULL_5CONS"
  | "V03_2BULL_6CONS"
  | "V04_3BULL_4CONS"
  | "V05_3BULL_5CONS"
  | "V06_3BULL_6CONS"
  | "V07_STRONG_IMP_4CONS"
  | "V08_STRONG_IMP_5CONS"
  | "V09_HIGHER_LOW_BASE_BREAKOUT"
  | "V10_TIGHT_RANGE_VOL_CONTRACTION"
  | "V11_TIGHT_RANGE_BRK_VOL_EXPANSION"
  | "V12_BULLISH_REGIME_IMP_BASE"
  | "V13_TRIGGER_DISTANCE_FILTER"
  | "V14_SUPPORT_PROXIMITY_FILTER"
  | "V15_ATR_NORMALIZED_CONSOLIDATION"
  | "V16_4H_ORDER_BLOCK_CONFLUENCE"
  | "V17_IMP_5CONS_HIGHER_LOW"
  | "V18_IMP_TIGHT_BASE_TRIG_PROX_VOL"
  | "V19_IMP_TIGHT_BASE_BULLISH_REGIME"
  | "V20_COMBINED_FROZEN_CANDIDATE";

export interface Phase9PatternDiscoveryConfig {
  impulseMode: Phase9ImpulseMode;
  minBodyExpansionRatio: number;
  minBodyToRangeRatio: number;
  maxUpperWickRatio: number;
  minImpulseReturnPct: number;
  maxImpulseReturnPct: number;
  minImpulseAtrMultiple: number;
  maxImpulseAtrMultiple: number;
  minImpulseRvol: number;
  requireProgressiveHigherCloses: boolean;
  requireHigherHighs: boolean;
  requireHigherLows: boolean;
  requireAbove20BarSma: boolean;

  allowedConsolidationLengths: number[]; // e.g. [3, 4, 5, 6, 7, 8]
  consolidationTightnessMode: "TIGHT" | "MODERATE" | "BOTH";
  maxTightRangePct: number;
  maxModerateRangePct: number;
  maxBaseAtrMultiple: number;
  maxBodyCompressionRatio: number;
  maxConsolidationWickRatio: number;
  requireVolumeContraction: boolean;
  maxConsolidationVolRatio: number;
  requireHigherOrEqualLowsInBase: boolean;
  requireStrictHigherLowsInBase: boolean;
  minImpulseRetainedFraction: number;
  maxPullbackDepthFraction: number;
  maxTriggerDistanceAtBaseClosePct: number;

  breakoutBufferPct: number; // 0, 0.10, 0.25, 0.50
  minBreakoutRvol20: number;
  minBreakoutVolVsBaseRatio: number;
  minBreakoutBodyToRangeRatio: number;
  minBreakoutCloseLocationInBar: number; // 0..1 (e.g. >= 0.60 means closes in top 40% of bar)
  maxBreakoutUpperWickRatio: number;
  maxBreakoutExtensionAboveTriggerPct: number;
  maxOpeningGapAboveTriggerPct: number;
  allowedMarketRegimes: Phase9MarketRegime[];
  requireSupportProximity: boolean;
  maxSupportDistancePct: number;
  requireOrderBlockConfluence: boolean;

  entryModel: Phase9EntryModelId;
  stopModel: Phase9StopModelId;
  stopBufferPct: number;
  atrStopMultiple: number;
  maxRiskDistancePct: number;
  minRiskRewardRatio: number;
  exitModel: Phase9ExitModelId;
  forwardHorizonBars: number;
}

export interface Phase9AuditedPhase8Finding {
  uniqueSymbolsCount: number;
  totalCompleted4hCandlesVerified: number;
  incomplete4hCandlesExcluded: number;
  duplicateCandlesAfterMerge: number;
  earliest4hTimestampIst: string;
  latest4hTimestampIst: string;
  median4hBarsPerSymbol: number;
  p10BarsPerSymbol: number;
  p90BarsPerSymbol: number;
  maxBarsPerSymbol: number;
  medianHistoricalSpanDays: number;
  symbolsByMinSpan: {
    atLeast1Month: number;
    atLeast3Months: number;
    atLeast6Months: number;
    atLeast1Year: number;
    atLeast2Years: number;
    atLeast3Years: number;
  };
  symbolsByCoverageCategory: Record<Phase9CoverageDurationCategory, number>;
  symbolsWithDataGapsGt7Days: number;
  symbolsWithUnadjustedCorporateActionJumpsGt25Pct: number;
  corporateActionDiscontinuityExamples: Array<{
    symbol: string;
    timestampUtc: string;
    previousClose: number;
    openPrice: number;
    jumpPct: number;
  }>;
  dataGapExamples: Array<{
    symbol: string;
    fromUtc: string;
    toUtc: string;
    gapDays: number;
  }>;
  sameCandleStopAndTargetResolutionRule: string;
  chronologicalIntegrityVerified: boolean;
  zeroFutureLeakageVerified: boolean;
  tradingCostsVerifiedPct: number;
  auditConclusion: string;
}

export interface Phase9TradeRecord {
  tradeId: string;
  symbol: string;
  companyName: string;
  sector: string;
  signalTimestampIst: string;
  entryTimestampIst: string;
  exitTimestampIst: string;
  marketRegime: Phase9MarketRegime;
  impulseCandles: number;
  impulseReturnPct: number;
  impulseRvol: number;
  consolidationCandles: number;
  consolidationRangePct: number;
  consolidationAtrMultiple: number;
  consolidationTier: "TIGHT" | "MODERATE";
  volumeContractionRatio: number;
  higherLowStructure: boolean;
  breakoutTriggerPrice: number;
  breakoutBufferPct: number;
  breakoutRvol20: number;
  breakoutVolVsBaseRatio: number;
  entryModel: Phase9EntryModelId;
  stopModel: Phase9StopModelId;
  exitModel: Phase9ExitModelId;
  entryPrice: number;
  stopLossPrice: number;
  targetPrice: number;
  riskDistancePct: number;
  riskDistanceAtr: number;
  holdingPeriodBars: number;
  mfePct: number;
  maePct: number;
  mfeR: number;
  maeR: number;
  isSustainedBreakout: boolean;
  isFalseBreakout: boolean;
  stopHit: boolean;
  targetHit: boolean;
  sameBarAmbiguityResolvedToStop: boolean;
  exitReason: string;
  grossReturnPct: number;
  tradingCostPct: number;
  netReturnPct: number;
  grossR: number;
  netR: number;
  coverageCategory: Phase9CoverageDurationCategory;
}

export interface Phase9StrategyPerformanceMetrics {
  strategyId: string;
  label: string;
  parametersSummary: string;
  signalsDetected: number;
  validSetups: number;
  breakoutsConfirmed: number;
  tradesExecuted: number;
  falseBreakouts: number;
  sustainedBreakouts: number;
  falseBreakoutRatePct: number;
  winCount: number;
  lossCount: number;
  winRatePct: number;
  lossRatePct: number;
  avgWinGrossPct: number;
  avgLossGrossPct: number;
  avgWinNetPct: number;
  avgLossNetPct: number;
  expectancyGrossPct: number;
  expectancyNetPct: number;
  expectancyGrossR: number;
  expectancyNetR: number;
  grossProfitSumPct: number;
  grossLossSumPct: number;
  netProfitSumPct: number;
  netLossSumPct: number;
  cumulativeGrossReturnPct: number;
  cumulativeNetReturnPct: number;
  totalCostsPct: number;
  costPerTradePct: number;
  costImpactOnExpectancyPct: number;
  profitFactorGross: number;
  profitFactorNet: number;
  maxDrawdownPct: number;
  avgDrawdownPct: number;
  sharpeRatio: number | null;
  sortinoRatio: number | null;
  avgMfePct: number;
  avgMaePct: number;
  avgHoldingPeriodBars: number;
  medianHoldingPeriodBars: number;
  stopHitRatePct: number;
  targetHitRatePct: number;
  maxConsecutiveWins: number;
  maxConsecutiveLosses: number;
  sampleSize: number;
  sampleSufficiency: "SUFFICIENT_SAMPLE" | "INSUFFICIENT_SAMPLE";
  historicalDataCoverageNote: string;
  qualityClassification: Phase9StrategyQualityClassification;
  robustnessVerdict: "ROBUST" | "MODERATE" | "FRAGILE" | "INSUFFICIENT_SAMPLE";
}

export interface Phase9WalkForwardSplitResult {
  strategyId: string;
  label: string;
  trainMetrics: Phase9StrategyPerformanceMetrics;
  validationMetrics: Phase9StrategyPerformanceMetrics;
  finalOutOfSampleMetrics: Phase9StrategyPerformanceMetrics;
  trainToValRankScore: number;
  frozenBeforeFinalOos: true;
  passedTrainAndValidation: boolean;
  passedFinalOutOfSample: boolean;
  overallClassification: Phase9StrategyQualityClassification;
}

export interface Phase9SensitivitySweepRow {
  parameterName: string;
  testedValue: string;
  tradesCount: number;
  winRatePct: number;
  falseBreakoutRatePct: number;
  expectancyGrossPct: number;
  expectancyNetPct: number;
  profitFactorNet: number;
  maxDrawdownPct: number;
}

export interface Phase9SensitivityAnalysisSummary {
  parameterGroup: string;
  baseValue: string;
  rows: Phase9SensitivitySweepRow[];
  netExpectancyMinPct: number;
  netExpectancyMaxPct: number;
  netExpectancySpreadPct: number;
  isFragile: boolean;
  stabilityVerdict: string;
}

export interface Phase9PortfolioSimulationResult {
  sizingModel: Phase9PositionSizingModelId;
  label: string;
  startingCapitalInr: number;
  endingCapitalGrossInr: number;
  endingCapitalNetInr: number;
  totalGrossProfitInr: number;
  totalTradingCostsInr: number;
  totalNetProfitInr: number;
  totalNetReturnPct: number;
  maxSimultaneousPositionsAllowed: number;
  maxSimultaneousPositionsObserved: number;
  maxPerSectorPositionsAllowed: number;
  totalCandidateSignals: number;
  executedTradesCount: number;
  skippedDueToMaxPositionsCount: number;
  skippedDueToSectorCapCount: number;
  skippedDueToInsufficientCashCount: number;
  maxPortfolioDrawdownPct: number;
  avgPortfolioDrawdownPct: number;
  avgDailyExposurePct: number;
  winRatePct: number;
  profitFactorNet: number;
  sharpeRatio: number | null;
}

export interface Phase9FailedSignalSummary {
  rejectionCode: AIBreakoutRejectionReasonCode | "GAP_RISK_EXCEEDED" | "CORPORATE_ACTION_DISCONTINUITY_SKIPPED";
  count: number;
  percentageOfRejected: number;
  sampleSymbols: string[];
  explanation: string;
}

export interface Phase9EdgeDiscoveryReport {
  generatedAtIso: string;
  engineVersion: "PHASE9_4H_EDGE_DISCOVERY_V1";
  automationSafety: {
    autoPaperEnabled: false;
    liveTradingEnabled: false;
    brokerExecutionEnabled: false;
    productionStrategiesModified: false;
    productionRiskControllersModified: false;
    gitCommitExecuted: false;
    gitPushExecuted: false;
    deploymentExecuted: false;
  };
  antiOverfittingProtocol: {
    chronologicalSplitOnly: true;
    trainPeriodDescription: string;
    validationPeriodDescription: string;
    finalOosPeriodDescription: string;
    finalOosTouchedOnlyOnceAfterFreeze: true;
    totalVariantsEvaluated: number;
    totalEntryModelsEvaluated: number;
    totalStopModelsEvaluated: number;
    totalExitModelsEvaluated: number;
    totalSensitivityPointsEvaluated: number;
    totalParameterCombinationsTested: number;
    multipleTestingHaircutNote: string;
  };
  phase8Audit: Phase9AuditedPhase8Finding;
  costModel: RealisticTradingCostConfig & {
    estimatedRoundTripCostPct: number;
    assumptionsSummary: string;
  };
  jkBankRegression: {
    symbol: "J&KBANK";
    phase7Nov27SetupBlocked: true;
    phase7ConsolidationRangePct: 14.11;
    phase7ConsolidationTier: "NONE";
    phase7Priority4hScore: 30;
    phase7AiConvictionScore: null;
    phase7VerificationStatus: "UNVERIFIED";
    phase7RejectionReason: "INVALID_CONSOLIDATION";
    historicalValid3I4CDiscoveredSeparately: boolean;
    historicalValid3I4CSignalTimestampIst: string | null;
    zeroHardcodedJkBankRulesVerified: true;
  };
  variantsDiscovery: Phase9WalkForwardSplitResult[];
  entryModelComparison: Phase9StrategyPerformanceMetrics[];
  stopModelComparison: Phase9StrategyPerformanceMetrics[];
  exitModelComparison: Phase9StrategyPerformanceMetrics[];
  marketRegimeAnalysis: Array<{
    regime: Phase9MarketRegime;
    metrics: Phase9StrategyPerformanceMetrics;
    policyRecommendation: Phase9RegimePolicyRecommendation;
    rationale: string;
  }>;
  performanceByYear: Array<{
    year: string;
    metrics: Phase9StrategyPerformanceMetrics;
  }>;
  performanceByMonth: Array<{
    month: string;
    metrics: Phase9StrategyPerformanceMetrics;
  }>;
  performanceBySector: Array<{
    sector: string;
    metrics: Phase9StrategyPerformanceMetrics;
  }>;
  topStocks: Array<{
    symbol: string;
    companyName: string;
    sector: string;
    tradesCount: number;
    winRatePct: number;
    netReturnSumPct: number;
    avgNetExpectancyPct: number;
  }>;
  worstStocks: Array<{
    symbol: string;
    companyName: string;
    sector: string;
    tradesCount: number;
    winRatePct: number;
    netReturnSumPct: number;
    avgNetExpectancyPct: number;
  }>;
  sensitivityAndRobustness: Phase9SensitivityAnalysisSummary[];
  portfolioSimulations: Phase9PortfolioSimulationResult[];
  failedSignalsBreakdown: Phase9FailedSignalSummary[];
  frozenCandidateEvaluation: {
    selectedVariantId: string;
    selectedVariantLabel: string;
    selectionBasisOnTrainAndVal: string;
    bestTrainingCandidateId: string;
    bestValidationCandidateId: string;
    worstCandidateId: string;
    fragileCandidateIds: string[];
    trainMetrics: Phase9StrategyPerformanceMetrics;
    validationMetrics: Phase9StrategyPerformanceMetrics;
    untouchedFinalOosMetrics: Phase9StrategyPerformanceMetrics;
    fullSampleMetrics: Phase9StrategyPerformanceMetrics;
  };
  finalVerdict: {
    verdict: Phase9StrategyQualityClassification;
    hasValidatedStatisticalEdge: boolean;
    headlineConclusion: string;
    conditionsThatPassed: string[];
    conditionsThatFailed: string[];
    recommendationsForFutureDataCollection: string[];
  };
}

