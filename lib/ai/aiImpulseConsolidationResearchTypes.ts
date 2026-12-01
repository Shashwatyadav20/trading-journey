/**
 * Phase 8 — Isolated 4H Bullish Impulse + Tight Consolidation Breakout Research Types
 *
 * Strictly browser-safe (zero Node.js or backend imports) so both the backend research
 * engine and Next.js frontend dashboard can share exact type definitions.
 *
 * IMPORTANT:
 * - This research module is 100% isolated from AI Conviction scoring, Strategy 01/02/03
 *   production/paper execution, and live broker integration.
 * - AI_BREAKOUT_AUTO_PAPER_ENABLED = false, LIVE_TRADING = false, BROKER_EXECUTION = false.
 */

import type {
  AIBreakoutRejectionReasonCode,
  AIMarketRegimeInput,
} from "./aiBreakoutTypes";

export type ImpulseConsolidationPatternQuality =
  | "HIGH_QUALITY"
  | "PROMISING"
  | "NEUTRAL"
  | "WEAK"
  | "INSUFFICIENT_DATA";

export type ImpulseConsolidationSetupStatus =
  | "ACTIVE_RESEARCH_SETUP"
  | "BREAKOUT_CONFIRMED"
  | "FAILED_BREAKOUT"
  | "INVALID_SETUP"
  | "INSUFFICIENT_DATA";

export type ImpulseConsolidationEntryModel =
  | "A_BREAKOUT_CLOSE"
  | "B_NEXT_CANDLE_HOLD"
  | "C_BREAKOUT_RETEST";

export type ImpulseConsolidationStopModel =
  | "CONSOLIDATION_LOW"
  | "STRUCTURAL_SUPPORT"
  | "ATR_BASED"
  | "BUFFER_BELOW_INVALIDATION";

export type ImpulseConsolidationTargetModel =
  | "1R"
  | "1.5R"
  | "2R"
  | "3R"
  | "TRAILING_STOP";

export type ImpulseConsolidationVariantId =
  | "V01_2BULL_4CONS"
  | "V02_2BULL_5CONS"
  | "V03_3BULL_4CONS"
  | "V04_3BULL_5CONS"
  | "V05_IMPULSE_STRENGTH"
  | "V06_TIGHT_BASE"
  | "V07_VOLUME_CONTRACTION"
  | "V08_BREAKOUT_VOL_EXPANSION"
  | "V09_RVOL_THRESHOLD"
  | "V10_TRIGGER_DISTANCE"
  | "V11_ATR_NORMALIZED_BASE"
  | "V12_MARKET_REGIME_FILTER"
  | "V13_HIGHER_LOW_STRUCTURE"
  | "V14_SUPPORT_PROXIMITY"
  | "V15_ORDER_BLOCK_CONFLUENCE";

export interface FourHourImpulseResearchConfig {
  /** Allowed consecutive bullish 4H impulse candle counts (e.g. [2, 3]) */
  allowedImpulseCandleCounts: number[];
  /** Minimum average body expansion vs prior 10-bar average body */
  minBodyExpansionRatio: number;
  /** Minimum body-to-total-range ratio for each impulse bar */
  minBodyToRangeRatio: number;
  /** Minimum cumulative impulse return % from impulse open/low to impulse close */
  minImpulseReturnPct: number;
  /** Maximum cumulative impulse return % (rejects climactic over-extended spikes) */
  maxImpulseReturnPct: number;
  /** Minimum impulse relative volume vs prior 10-bar baseline */
  minImpulseRvol: number;
  /** Require each impulse candle to make a higher high and higher low than the previous impulse bar */
  requireHigherHighHigherLow: boolean;
  /** Minimum impulse displacement in multiples of 14-bar 4H ATR */
  minImpulseAtrMultiple: number;
  /** Maximum impulse displacement in multiples of 14-bar 4H ATR (rejects over-extended impulse) */
  maxImpulseAtrMultiple: number;

  /** Allowed post-impulse consolidation 4H candle counts (e.g. [4, 5]) */
  allowedConsolidationBarCounts: number[];
  /** Maximum allowed consolidation range % ((baseHigh - baseLow) / baseLow * 100) */
  maxConsolidationRangePct: number;
  /** Maximum allowed consolidation range in multiples of 14-bar 4H ATR */
  maxConsolidationAtrMultiple: number;
  /** Maximum ratio of average consolidation candle body to average impulse candle body */
  maxBodyCompressionRatio: number;
  /** Maximum single-candle upper/lower wick ratio inside consolidation */
  maxWickToRangeRatio: number;
  /** Require average consolidation volume < average impulse volume (volume contraction) */
  requireVolumeContraction: boolean;
  /** Maximum consolidation-to-impulse volume ratio when volume contraction is required */
  maxConsolidationToImpulseVolRatio: number;
  /** Require consolidation low to stay strictly above impulse origin low */
  requireAboveImpulseOrigin: boolean;
  /** Minimum fraction of impulse gain retained by consolidation low (e.g. 0.35 = max 65% retracement) */
  minImpulseRetainedFraction: number;
  /** Require higher lows inside the second half of the consolidation base */
  requireHigherLowsInBase: boolean;
  /** Maximum distance from current close to breakout trigger % for active pre-breakout watch */
  maxDistanceFromTriggerPct: number;

  /** Breakout confirmation buffer above consolidation high (e.g. 0.001 = +0.10%) */
  breakoutBufferPct: number;
  /** Minimum breakout candle volume vs 20-bar average volume */
  minBreakoutBarRvol: number;
  /** Require breakout bar volume > average consolidation bar volume */
  requireBreakoutVolAboveConsolidation: boolean;
  /** Block bullish breakouts during BEARISH / STRONGLY_BEARISH / EVENT_RISK / HIGH_VOLATILITY regimes */
  enforceMarketRegimeFilter: boolean;
  /** Require nearby 4H support cluster (support distance <= maxSupportDistancePct) */
  requireSupportProximity: boolean;
  maxSupportDistancePct: number;
  /** Require valid un-invalidated 4H Bullish Order Block confluence */
  requireOrderBlockConfluence: boolean;
  /** Maximum allowed stop/risk distance % from entry to structural stop */
  maxRiskDistancePct: number;
  /** Minimum required risk/reward ratio to 2R target */
  minRiskRewardRatio: number;
  /** Maximum forward 4H candles to evaluate post-breakout continuation */
  forwardEvaluationBars: number;

  /** Entry, Stop, and Target selection */
  entryModel: ImpulseConsolidationEntryModel;
  stopModel: ImpulseConsolidationStopModel;
  stopBufferPct: number;
  atrStopMultiple: number;
  targetModel: ImpulseConsolidationTargetModel;
}

export interface RealisticTradingCostConfig {
  /** Brokerage % per leg (e.g. 0.03% or capped ₹20 approximated on ₹1L notional = 0.02%) */
  brokeragePctPerLeg: number;
  /** NSE Exchange transaction charge % per leg (~0.00325%) */
  exchangeChargesPctPerLeg: number;
  /** SEBI turnover fee % per leg (~0.0001%) */
  sebiChargesPctPerLeg: number;
  /** Stamp duty % on buy leg (~0.015% delivery / 0.003% intraday; 0.015% default for swing) */
  stampDutyBuyPct: number;
  /** STT % (0.10% buy + 0.10% sell for equity delivery swing, or configurable) */
  sttPctPerLeg: number;
  /** GST % on (brokerage + exchange + SEBI charges) = 18% */
  gstRatePct: number;
  /** Estimated execution slippage % per leg (e.g. 0.05%) */
  slippagePctPerLeg: number;
  /** Estimated bid/ask spread cost % per leg (e.g. 0.03%) */
  bidAskSpreadPctPerLeg: number;
}

export interface FourHourImpulseMetrics {
  detected: boolean;
  candleCount: number;
  startTimestampIst: string;
  endTimestampIst: string;
  originLow: number;
  impulseHigh: number;
  impulseClose: number;
  impulseReturnPct: number;
  avgBodyExpansionRatio: number;
  minBodyToRangeRatio: number;
  impulseRvol: number;
  higherHighHigherLow: boolean;
  impulseAtrMultiple: number;
  isExcessivelyExtended: boolean;
  strengthScore: number;
}

export interface FourHourConsolidationMetrics {
  detected: boolean;
  candleCount: number;
  startTimestampIst: string;
  endTimestampIst: string;
  baseHigh: number;
  baseLow: number;
  baseRangePct: number;
  baseAtrMultiple: number;
  bodyCompressionRatio: number;
  maxWickRatio: number;
  volumeContractionRatio: number;
  volumeContracted: boolean;
  priceStabilityScore: number;
  higherLowsInBase: boolean;
  aboveImpulseOrigin: boolean;
  impulseRetainedFraction: number;
  isTooWideOrVolatile: boolean;
  distanceFromTriggerPct: number;
  consolidationTier: "TIGHT_4B" | "TIGHT_5B" | "CONTROLLED_BASE" | "NONE";
}

export interface FourHourBreakoutConfirmationMetrics {
  triggered: boolean;
  confirmed: boolean;
  breakoutTriggerPrice: number;
  breakoutBufferPct: number;
  breakoutCandleTimestampIst: string | null;
  breakoutCandleComplete: boolean;
  breakoutClose: number | null;
  breakoutVolume: number | null;
  breakoutRvol20: number | null;
  breakoutVolVsConsolidationRatio: number | null;
  marketRegime: AIMarketRegimeInput;
  supportDetected: boolean;
  supportLow: number | null;
  supportDistancePct: number | null;
  orderBlockDetected: boolean;
  orderBlockLow: number | null;
  orderBlockHigh: number | null;
  riskDistancePct: number | null;
  rejectionReason: AIBreakoutRejectionReasonCode | null;
}

export interface FourHourContinuationOutcome {
  evaluatedBarsCount: number;
  entryModel: ImpulseConsolidationEntryModel;
  stopModel: ImpulseConsolidationStopModel;
  targetModel: ImpulseConsolidationTargetModel;
  entryTriggered: boolean;
  entryTimestampIst: string | null;
  entryPrice: number;
  stopLossPrice: number;
  riskPerShare: number;
  riskDistancePct: number;
  target1R: number;
  target1_5R: number;
  target2R: number;
  target3R: number;
  chosenTargetPrice: number;
  riskRewardRatio: number;
  mfePct: number;
  maePct: number;
  mfeR: number;
  maeR: number;
  maxDrawdownPct: number;
  reached1RBeforeStop: boolean;
  reached1_5RBeforeStop: boolean;
  reached2RBeforeStop: boolean;
  reached3RBeforeStop: boolean;
  stopLossHit: boolean;
  targetHit: boolean;
  isSustainedBreakout: boolean;
  isFalseBreakout: boolean;
  isBreakoutFailure: boolean;
  barsToTarget: number | null;
  barsToStop: number | null;
  holdingPeriodBars: number;
  exitTimestampIst: string | null;
  exitPrice: number;
  exitReason:
    | "TARGET_HIT"
    | "STOP_LOSS_HIT"
    | "TRAILING_STOP_EXIT"
    | "HORIZON_CLOSE"
    | "ENTRY_NOT_TRIGGERED";
  grossReturnPct: number;
  totalRoundTripCostPct: number;
  netReturnPct: number;
  realizedRMultipleGross: number;
  realizedRMultipleNet: number;
}

export interface FourHourImpulseConsolidationSetupRecord {
  setupId: string;
  symbol: string;
  companyName: string;
  timeframe: "4H";
  setupStatus: ImpulseConsolidationSetupStatus;
  setupQuality: ImpulseConsolidationPatternQuality;
  signalTimestampIst: string;
  latestCandleTimestampIst: string;
  currentPrice: number;
  atr4h: number;
  marketRegime: AIMarketRegimeInput;
  volatilityBucket: "LOW_VOL" | "NORMAL_VOL" | "HIGH_VOL";
  impulse: FourHourImpulseMetrics;
  consolidation: FourHourConsolidationMetrics;
  breakout: FourHourBreakoutConfirmationMetrics;
  entryPrice: number | null;
  stopLossPrice: number | null;
  target1R: number | null;
  target1_5R: number | null;
  target2R: number | null;
  target3R: number | null;
  riskReward2R: number | null;
  continuation: FourHourContinuationOutcome | null;
  dataFreshness: "FRESH" | "STALE" | "MISSING";
  verificationStatus: "VERIFIED" | "PARTIAL" | "UNVERIFIED" | "MISSING";
  rejectionReason: AIBreakoutRejectionReasonCode | null;
  rejectionDetail: string | null;
}

export interface PatternPerformanceSummaryMetrics {
  variantId: string;
  label: string;
  description: string;
  totalSignals: number;
  validSetups: number;
  breakouts: number;
  entriesTriggered: number;
  sustainedBreakouts: number;
  falseBreakouts: number;
  falseBreakoutRatePct: number;
  winCount: number;
  lossCount: number;
  winRatePct: number;
  lossRatePct: number;
  avgWinGrossPct: number;
  avgLossGrossPct: number;
  avgWinNetPct: number;
  avgLossNetPct: number;
  rewardToRiskRatio: number;
  expectancyGrossPctPerTrade: number;
  expectancyNetPctPerTrade: number;
  expectancyNetR: number;
  profitFactorGross: number;
  profitFactorNet: number;
  cumulativeGrossReturnPct: number;
  cumulativeNetReturnPct: number;
  maxDrawdownPct: number;
  avgDrawdownPct: number;
  sharpeRatio: number | null;
  sortinoRatio: number | null;
  avgMfePct: number;
  avgMaePct: number;
  avgHoldingPeriodBars: number;
  maxConsecutiveWins: number;
  maxConsecutiveLosses: number;
  stopLossFrequencyPct: number;
  targetHitRatePct: number;
  hitRate1RPct: number;
  hitRate1_5RPct: number;
  hitRate2RPct: number;
  hitRate3RPct: number;
  sampleSize: number;
  sampleSufficiency: "SUFFICIENT_SAMPLE" | "INSUFFICIENT_SAMPLE";
  patternQualityClassification: ImpulseConsolidationPatternQuality;
}

export interface WalkForwardWindowResult {
  windowId: string;
  windowLabel: string;
  periodType: "TRAIN" | "VALIDATION" | "OUT_OF_SAMPLE_TEST" | "ROLLING_WINDOW";
  startTimestampIst: string;
  endTimestampIst: string;
  dominantRegime: AIMarketRegimeInput;
  metrics: PatternPerformanceSummaryMetrics;
}

export interface Phase8HistoricalCoverageSummary {
  totalEligibleUniverseSymbols: number;
  symbolsWith4hData: number;
  symbolsWithSufficient4hBars: number;
  symbolsWithMissingOrInsufficient4hBars: number;
  totalCompleted4hCandles: number;
  incomplete4hCandlesExcluded: number;
  freshSymbolsCount: number;
  staleSymbolsCount: number;
  verifiedOrPartialSymbolsCount: number;
  unverifiedSymbolsCount: number;
  earliest4hCandleTimestampIst: string;
  latest4hCandleTimestampIst: string;
  medianBarsPerSymbol: number;
  avgBarsPerSymbol: number;
}

export interface Phase8ImpulseConsolidationResearchReport {
  generatedAtIso: string;
  engineVersion: "PHASE8_4H_IMPULSE_CONSOLIDATION_V1";
  automationSafety: {
    autoPaperEnabled: false;
    liveTradingEnabled: false;
    brokerExecutionEnabled: false;
    productionFiltersModified: false;
  };
  costModel: RealisticTradingCostConfig & {
    estimatedRoundTripCostPct: number;
    assumptionsSummary: string;
  };
  coverage: Phase8HistoricalCoverageSummary;
  jkBankRegressionAudit: {
    symbol: "J&KBANK";
    currentPrice: number;
    breakoutTriggerPrice: number;
    consolidationLow: number;
    consolidationRangePct: number;
    consolidationTier: string;
    strategy03Priority4hScore: number;
    aiConvictionScore: null;
    verificationStatus: "UNVERIFIED";
    rejectionReason: "INVALID_CONSOLIDATION";
    blockedInPhase7: true;
    blockedInPhase8: true;
    explanation: string;
  };
  baselineMetrics: PatternPerformanceSummaryMetrics;
  variantResults: PatternPerformanceSummaryMetrics[];
  entryModelComparison: Array<{
    entryModel: ImpulseConsolidationEntryModel;
    metrics: PatternPerformanceSummaryMetrics;
  }>;
  stopModelComparison: Array<{
    stopModel: ImpulseConsolidationStopModel;
    metrics: PatternPerformanceSummaryMetrics;
  }>;
  targetModelComparison: Array<{
    targetModel: ImpulseConsolidationTargetModel;
    metrics: PatternPerformanceSummaryMetrics;
  }>;
  performanceByMarketRegime: Array<{
    regime: AIMarketRegimeInput;
    metrics: PatternPerformanceSummaryMetrics;
  }>;
  performanceByMonth: Array<{
    monthKey: string;
    metrics: PatternPerformanceSummaryMetrics;
  }>;
  performanceByVolatilityBucket: Array<{
    volatilityBucket: "LOW_VOL" | "NORMAL_VOL" | "HIGH_VOL";
    metrics: PatternPerformanceSummaryMetrics;
  }>;
  topPerformingStocks: Array<{
    symbol: string;
    companyName: string;
    tradesCount: number;
    winRatePct: number;
    avgNetReturnPct: number;
    avgNetR: number;
  }>;
  worstPerformingStocks: Array<{
    symbol: string;
    companyName: string;
    tradesCount: number;
    winRatePct: number;
    avgNetReturnPct: number;
    avgNetR: number;
  }>;
  walkForwardResults: WalkForwardWindowResult[];
  walkForwardOverallVerdict: {
    classification: ImpulseConsolidationPatternQuality;
    hasGenuineStatisticalEdge: boolean;
    bestVariantId: string;
    worstVariantId: string;
    summaryReason: string;
    sampleSizeLimitations: string[];
  };
  currentSetupsByCategory: {
    activeResearchSetups: FourHourImpulseConsolidationSetupRecord[];
    breakoutConfirmedSetups: FourHourImpulseConsolidationSetupRecord[];
    failedBreakouts: FourHourImpulseConsolidationSetupRecord[];
    invalidSetups: FourHourImpulseConsolidationSetupRecord[];
    insufficientDataSetups: FourHourImpulseConsolidationSetupRecord[];
    historicalBacktestSample: FourHourImpulseConsolidationSetupRecord[];
  };
  categoryCounts: {
    activeResearchSetupsCount: number;
    breakoutConfirmedCount: number;
    historicalBacktestTradesCount: number;
    failedBreakoutsCount: number;
    invalidSetupsCount: number;
    insufficientDataCount: number;
  };
}

