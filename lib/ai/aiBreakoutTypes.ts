/**
 * Pure browser-safe types and deterministic calculations for the AI Breakout
 * Automated Setup Lifecycle, Paper-Trading System, and Full Universe Data Bridge.
 *
 * Zero Node.js (`node:fs`, `node:crypto`, `node:path`) or backend imports so
 * Next.js Turbopack client bundles never pull in server-only modules.
 */

export const AI_BREAKOUT_AUTO_PAPER_ENABLED_DEFAULT = false as const;
export const AI_BREAKOUT_PAPER_IDENTITY_LABEL = "AI BREAKOUT PAPER" as const;

export type AIBreakoutLifecycleStage =
  | "QUALIFIED"
  | "SETUP_FORMING"
  | "BREAKOUT_WATCH"
  | "BREAKOUT_CONFIRMED"
  | "PAPER_TRADE_PENDING"
  | "PAPER_TRADE_ACTIVE"
  | "TARGET_HIT"
  | "STOP_LOSS_HIT"
  | "SETUP_INVALIDATED"
  | "EXPIRED";

export const ACTIVE_WATCHLIST_STAGES: ReadonlySet<AIBreakoutLifecycleStage> = new Set([
  "QUALIFIED",
  "SETUP_FORMING",
  "BREAKOUT_WATCH",
  "BREAKOUT_CONFIRMED",
  "PAPER_TRADE_PENDING",
]);

export const TERMINAL_STAGES: ReadonlySet<AIBreakoutLifecycleStage> = new Set([
  "TARGET_HIT",
  "STOP_LOSS_HIT",
  "SETUP_INVALIDATED",
  "EXPIRED",
]);

export type AIStockUnifiedLifecycleStatus =
  | "QUALIFIED"
  | "SETUP_FORMING"
  | "BREAKOUT_WATCH"
  | "BREAKOUT_CONFIRMED"
  | "PAPER_TRADE_PENDING"
  | "PAPER_TRADE_ACTIVE"
  | "CLOSED"
  | "INVALIDATED"
  | "EXPIRED"
  | "WAIT_INSUFFICIENT_DATA";

export type AIBreakoutRejectionReasonCode =
  | "INVALID_CONSOLIDATION"
  | "INCOMPLETE_CANDLE"
  | "INSUFFICIENT_VOLUME"
  | "STALE_DATA"
  | "MISSING_STRUCTURE"
  | "UNVERIFIED_DATA"
  | "MARKET_REGIME_BLOCK"
  | "EXCESSIVE_RISK_DISTANCE"
  | "BREAKOUT_NOT_CONFIRMED";

export type AIBreakoutSetupQualityCategory =
  | "HIGH_QUALITY"
  | "WATCH"
  | "WEAK_SETUP"
  | "STALE"
  | "UNVERIFIED";

export type AIMarketRegimeInput =
  | "BULLISH"
  | "NEUTRAL"
  | "RANGE"
  | "BEARISH"
  | "STRONGLY_BEARISH"
  | "HIGH_VOLATILITY"
  | "EVENT_RISK"
  | "UNKNOWN";

export interface AIBreakoutPaperConfig {
  configId: string;
  autoPaperEnabled: boolean;
  approvalLocked: boolean;
  paperOnlyConfirmed: boolean;
  liveTradingEnabled: false;
  brokerExecutionEnabled: false;
  paperCapitalPerTradeInr: number;
  maxRiskPerTradePct: number;
  minRiskRewardRatio: number;
  updatedAt: string;
  updatedBy: string;
}

export interface AIBreakoutCandleInput {
  timestampIso: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  avgVolume20?: number | null;
  isComplete: boolean;
  atr?: number | null;
}

export interface AIBreakoutEligibilityInput {
  symbol: string;
  companyName: string;
  exchange?: string;
  sector?: string | null;
  industry?: string | null;
  aiConvictionScore: number | null;
  verificationStatus: "VERIFIED" | "PARTIAL" | "UNVERIFIED" | "MISSING";
  freshnessStatus: "FRESH" | "STALE" | "UNKNOWN";
  missingCriticalFields?: string[];
  conflictingFields?: string[];
  staleWarnings?: string[];
  currentPrice: number | null;
  marketCapCr?: number | null;
  avgDailyTurnoverCr?: number | null;
  supportZoneLow?: number | null;
  supportZoneHigh?: number | null;
  consolidationLow?: number | null;
  consolidationHigh?: number | null;
  consolidationRangePct?: number | null;
  consolidationBars4h?: number | null;
  consolidationTier?: string | null;
  breakoutTriggerPrice?: number | null;
  resistanceLevels?: number[];
  atr?: number | null;
  volumeRatio?: number | null;
  volumeConfirmed?: boolean;
  latestCandle?: AIBreakoutCandleInput | null;
  manualStopLoss?: number | null;
  setupMaxAgeHours?: number;
  evaluatedAtIso?: string;
  marketRegime?: AIMarketRegimeInput | null;
  requireMarketRegime?: boolean;
  maxAllowedRiskDistancePct?: number;
}

export interface AIBreakoutEligibilityVerdict {
  eligible: boolean;
  reasons: string[];
  blockingReasons: string[];
  rejectionReasonCode?: AIBreakoutRejectionReasonCode | null;
}

export interface AIBreakoutTargetCalculation {
  targetPrice: number;
  targetRationale: string;
  rewardFromEntryInr: number;
  rewardFromEntryPct: number;
  riskRewardRatio: number;
  targetConfidence: "HIGH" | "MODERATE" | "CONSERVATIVE";
  recalculatedAtIso: string;
  components: {
    boxProjectionTarget: number | null;
    atrProjectionTarget: number | null;
    resistanceTarget: number | null;
    minRrTarget: number;
  };
}

export interface AIBreakoutStopLossChangeRecord {
  changeId: string;
  setupId: string | null;
  tradeId: string | null;
  symbol: string;
  previousSl: number | null;
  newSl: number;
  entryPrice: number;
  currentPrice: number;
  quantity: number;
  newRiskAmountInr: number;
  newRiskPct: number;
  newRiskRewardRatio: number;
  changedBy: string;
  reason: string;
  changedAt: string;
}

export interface AIBreakoutTargetChangeRecord {
  changeId: string;
  setupId: string | null;
  tradeId: string | null;
  symbol: string;
  previousTp: number | null;
  newTp: number;
  entryPrice: number;
  rationale: string;
  confidence: "HIGH" | "MODERATE" | "CONSERVATIVE";
  newRewardAmountInr: number;
  newRiskRewardRatio: number;
  recalculatedAt: string;
}

export interface AIBreakoutStateTransitionRecord {
  transitionId: string;
  setupId: string;
  symbol: string;
  fromStage: AIBreakoutLifecycleStage | null;
  toStage: AIBreakoutLifecycleStage;
  reason: string;
  candleTimestamp: string | null;
  snapshot: Record<string, unknown>;
  transitionedAt: string;
}

export interface AIBreakoutSetupRecord {
  setupId: string;
  idempotencyKey: string;
  symbol: string;
  companyName: string;
  exchange: string;
  sector: string | null;
  industry: string | null;
  aiConvictionScore: number;
  stage: AIBreakoutLifecycleStage;
  currentPrice: number;
  supportZoneLow: number | null;
  supportZoneHigh: number | null;
  consolidationLow: number | null;
  consolidationHigh: number | null;
  breakoutTriggerPrice: number | null;
  invalidationPrice: number | null;
  breakoutConfirmed: boolean;
  confirmationCandleTimestamp: string | null;
  confirmationCandleCompleted: boolean;
  volumeConfirmed: boolean;
  volumeRatio: number | null;
  volumeEvidence: string | null;
  entryPrice: number | null;
  suggestedStopLoss: number | null;
  manualStopLoss: number | null;
  manualStopLossApproved: boolean;
  aiTargetPrice: number | null;
  aiTargetRationale: string | null;
  aiTargetConfidence: "HIGH" | "MODERATE" | "CONSERVATIVE" | null;
  aiTargetRecalculatedAt: string | null;
  estimatedQuantity: number | null;
  estimatedRiskInr: number | null;
  estimatedRiskPct: number | null;
  estimatedRewardInr: number | null;
  estimatedRiskReward: number | null;
  expectedDurationDays: string;
  invalidationConditions: string[];
  verificationStatus: "VERIFIED" | "PARTIAL" | "UNVERIFIED" | "MISSING";
  freshnessStatus: "FRESH" | "STALE" | "UNKNOWN";
  activePaperTradeId: string | null;
  invalidationReason: string | null;
  rejectionReason?: AIBreakoutRejectionReasonCode | null;
  removedFromWatchlist: boolean;
  setupSnapshot: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface AIBreakoutPaperTradeRecord {
  tradeId: string;
  idempotencyKey: string;
  setupId: string;
  label: typeof AI_BREAKOUT_PAPER_IDENTITY_LABEL;
  strategyName: string;
  symbol: string;
  companyName: string;
  exchange: string;
  side: "LONG";
  aiConvictionScore: number;
  entryPrice: number;
  currentPrice: number;
  exitPrice: number | null;
  quantity: number;
  allocatedCapitalInr: number;
  suggestedStopLoss: number;
  manualStopLoss: number;
  aiTargetPrice: number;
  aiTargetRationale: string;
  aiTargetConfidence: "HIGH" | "MODERATE" | "CONSERVATIVE";
  aiTargetRecalculatedAt: string;
  riskAmountInr: number;
  riskPct: number;
  rewardAmountInr: number;
  rewardPct: number;
  riskRewardRatio: number;
  expectedDuration: string;
  invalidationConditions: string[];
  unrealizedPnlInr: number;
  unrealizedPnlPct: number;
  realizedPnlInr: number | null;
  realizedPnlPct: number | null;
  status: "OPEN" | "CLOSED";
  lifecycleOutcome: "PAPER_TRADE_ACTIVE" | "TARGET_HIT" | "STOP_LOSS_HIT" | "MANUAL_CLOSE" | "EXPIRED";
  openedAt: string;
  closedAt: string | null;
  exitReason: string | null;
  setupSnapshot: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface AIBreakoutAuditLogRecord {
  eventId: string;
  setupId: string | null;
  tradeId: string | null;
  symbol: string | null;
  eventType: string;
  actor: string;
  detail: string;
  payload: Record<string, unknown>;
  createdAt: string;
}

export interface AIBreakoutPersistentState {
  config: AIBreakoutPaperConfig;
  setups: AIBreakoutSetupRecord[];
  transitions: AIBreakoutStateTransitionRecord[];
  trades: AIBreakoutPaperTradeRecord[];
  slHistory: AIBreakoutStopLossChangeRecord[];
  tpHistory: AIBreakoutTargetChangeRecord[];
  auditLogs: AIBreakoutAuditLogRecord[];
}

export interface AIStockSeparatedScores {
  aiConvictionScore: number | null;
  strategy03Priority4hScore: number | null;
  breakoutSetupScore: number | null;
  fundamentalResearchScore: number | null;
}

export type DataFreshnessClassification =
  | "FRESH"
  | "STALE"
  | "MISSING"
  | "UNVERIFIED"
  | "CONFLICTED";

export interface AIStockSourceProvenance {
  hasAiDiscoveryEvaluation: boolean;
  hasFundamentalShadowEvaluation: boolean;
  hasExpandedLedgerEvaluation: boolean;
  hasMomentumEvaluation: boolean;
  has4hPreBreakoutEvaluation: boolean;
  has4hStateTransition: boolean;
  hasPaperLifecycleRecord: boolean;
  sources: string[];
  primarySource: string;
  lastEvaluatedAtIso: string | null;
  lastMarketCandleTimestampIso: string | null;
  candleAgeHours: number | null;
  isLiveMarketData: boolean;
  dataFreshness: "FRESH" | "STALE" | "MISSING" | "UNKNOWN";
  freshnessClassification: DataFreshnessClassification;
  freshnessReason: string;
  verificationStatus: "VERIFIED" | "PARTIAL" | "UNVERIFIED" | "MISSING" | "CONFLICTED";
}

export type AIStockVcpStage =
  | "REJECTED"
  | "FORMING"
  | "READY"
  | "BREAKOUT"
  | "EXTENDED"
  | "INVALIDATED";

export interface AIStockVcpSummary {
  vcpStage: AIStockVcpStage;
  vcpScore: number;
  pivot: number | null;
  contractionsPct: number[];
  distanceBelowPivotPct: number | null;
  volumeDryupRatio: number | null;
  baseLengthBars: number | null;
  barsCount: number;
  passedLiquidityHistory: boolean;
  passedTrendTemplate: boolean;
  passedContractions: boolean;
  passedVolumeDryup: boolean;
  reasons: string[];
  evaluatedAtIso: string;
}

export interface AIStockNormalizedBridgeRecord {
  symbol: string;
  companyName: string;
  exchange: string;
  sector: string | null;
  industry: string | null;
  marketCapCr: number | null;
  marketCapCategory: string;
  scores: AIStockSeparatedScores;
  aiConvictionScore: number | null;
  strategy03Priority4hScore: number | null;
  breakoutSetupScore: number | null;
  fundamentalResearchScore: number | null;
  unifiedLifecycleStatus: AIStockUnifiedLifecycleStatus;
  paperEngineStage: AIBreakoutLifecycleStage | null;
  raw4hStatus: "READY" | "FORMING" | "BREAKOUT" | "INVALIDATED" | "WAIT" | null;
  fundamentalDecision: string | null;
  currentPrice: number | null;
  supportZoneLow: number | null;
  supportZoneHigh: number | null;
  consolidationLow: number | null;
  consolidationHigh: number | null;
  consolidationRangePct: number | null;
  consolidationBars4h: number | null;
  consolidationDays: number | null;
  consolidationTier: string | null;
  orderBlockLow: number | null;
  orderBlockHigh: number | null;
  breakoutTriggerPrice: number | null;
  breakoutDistancePct: number | null;
  invalidationPrice: number | null;
  breakoutConfirmed: boolean;
  confirmationTimeframe: string | null;
  confirmationCandleTimestamp: string | null;
  confirmationCandleCompleted: boolean;
  volumeConfirmed: boolean;
  rvol: number | null;
  volumeEvidence: string | null;
  scoringReasons: string[];
  factorScoresSummary: Record<string, number> | null;
  missingFields: string[];
  entryPrice: number | null;
  suggestedStopLoss: number | null;
  manualStopLoss: number | null;
  manualStopLossApproved: boolean;
  aiTargetPrice: number | null;
  aiTargetRationale: string | null;
  aiTargetConfidence: "HIGH" | "MODERATE" | "CONSERVATIVE" | null;
  aiTargetRecalculatedAt: string | null;
  estimatedQuantity: number | null;
  estimatedRiskInr: number | null;
  estimatedRiskPct: number | null;
  estimatedRewardInr: number | null;
  estimatedRiskReward: number | null;
  expectedDurationDays: string;
  removedFromPendingWatchlist: boolean;
  setupId: string | null;
  activePaperTradeId: string | null;
  exitReason: string | null;
  setupQuality?: AIBreakoutSetupQualityCategory;
  rejectionReason?: AIBreakoutRejectionReasonCode | null;
  vcp?: AIStockVcpSummary | null;
  provenance: AIStockSourceProvenance;
}

export interface AIStocksDatasetSummaryCounts {
  totalEvaluatedStocks: number;
  freshStocksCount: number;
  staleStocksCount: number;
  missingDataStocksCount: number;
  unverifiedStocksCount: number;
  conflictedStocksCount: number;
  verifiedOrPartialStocksCount: number;
  evaluatedTodayCount: number;
  aiConviction85PlusCount: number;
  aiConvictionScoredCount: number;
  strategy03Priority85PlusCount: number;
  fundamentalEvaluatedCount: number;
  fourHourEvaluatedCount: number;
  qualifiedCount: number;
  setupFormingCount: number;
  breakoutWatchCount: number;
  confirmedBreakoutCount: number;
  paperTradePendingCount: number;
  paperTradeActiveCount: number;
  closedPaperTradesCount: number;
  invalidatedCount: number;
  expiredCount: number;
  waitInsufficientDataCount: number;
  vcpReadyCount?: number;
  vcpEvaluatedCount?: number;
  duplicateSymbolsDetected: number;
  dataSourcesSummary: {
    aiDiscoveryEvaluationsCount: number;
    shadowDailyEvaluationsCount: number;
    expandedEvaluationLedgerCount: number;
    momentumWatchlistCount: number;
    preBreakout4hWatchlistCount: number;
    candidateStateHistorySymbolsCount: number;
    monitoringBreakoutAlertsCount: number;
    persistedPaperSetupsCount: number;
    persistedPaperTradesCount: number;
  };
  marketSession: {
    status: "MARKET_OPEN" | "PRE_MARKET" | "MARKET_CLOSED" | "WEEKEND" | "HOLIDAY";
    isMarketOpen: boolean;
    isTradingDay: boolean;
    canLabelScanAsLive: boolean;
    istTimestamp: string;
    istDate: string;
    reason: string;
  };
  scannerProgress: {
    scanJobId: string;
    status: string;
    totalUniverseSymbols: number;
    cursorOffset: number;
    scannedSymbolsCount: number;
    succeededTodayCount: number;
    failedSymbolsCount: number;
    totalRetriesCount: number;
    duplicateScansPreventedCount: number;
    overlappingJobsPreventedCount: number;
    lastSuccessfulScanTimestampIso: string | null;
    lastScanDurationMs: number;
  };
  lastSynchronizedAtIso: string;
}

export interface AIStocksBridgeQueryOptions {
  tab?:
    | "ALL_EVALUATED"
    | "AI_CONVICTION_85"
    | "PRIORITY_4H_85"
    | "SETUP_FORMING"
    | "BREAKOUT_WATCH"
    | "CONFIRMED_BREAKOUT"
    | "PAPER_TRADE_PENDING"
    | "PAPER_TRADE_ACTIVE"
    | "CLOSED_PAPER_TRADES"
    | "INVALIDATED"
    | "WAIT_INSUFFICIENT_DATA"
    | "VCP_READY";
  includeVcp?: boolean;
  forceVcpRefresh?: boolean;
  symbols?: string[];
  vcpStage?: AIStockVcpStage | "ALL";
  search?: string;
  sector?: string;
  lifecycleStatus?: AIStockUnifiedLifecycleStatus | "ALL";
  scoreFilter?:
    | "ALL"
    | "AI_CONVICTION_85_PLUS"
    | "AI_CONVICTION_SCORED"
    | "PRIORITY_4H_85_PLUS"
    | "FUNDAMENTAL_SCORED";
  verificationFilter?:
    | "ALL"
    | "FRESH"
    | "STALE"
    | "MISSING"
    | "UNVERIFIED"
    | "CONFLICTED"
    | "VERIFIED"
    | "PARTIAL";
  sortBy?:
    | "ai_conviction_desc"
    | "priority_4h_desc"
    | "fundamental_desc"
    | "symbol_asc"
    | "price_desc"
    | "distance_asc"
    | "vcp_score_desc";
  limit?: number;
  offset?: number;
  referenceNowIso?: string;
}

export interface AIStocksBridgeQueryResponse {
  ok: true;
  counts: AIStocksDatasetSummaryCounts;
  totalMatching: number;
  limit: number;
  offset: number;
  items: AIStockNormalizedBridgeRecord[];
  dataFreshness: {
    lastSynchronizedAtIso: string;
    latest4hBlockTimestampIst: string | null;
    latestFundamentalScanDate: string | null;
    zeroMockPolicyVerified: true;
    rawUnscannedUniverseExcluded: true;
  };
  safetyInvariants?: {
    liveTrading: false;
    brokerExecution: false;
    realBrokerOrders: 0;
    paperTradingOnly: true;
  };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Pure deterministic calculation of AI Target Price (TP) from actual technical structure.
 */
export function calculateAITargetPrice(params: {
  entryPrice: number;
  stopLossPrice: number;
  consolidationLow?: number | null;
  consolidationHigh?: number | null;
  supportZoneLow?: number | null;
  resistanceLevels?: number[];
  atr?: number | null;
  minRiskRewardRatio?: number;
  nowIso?: string;
}): AIBreakoutTargetCalculation {
  const entry = round2(params.entryPrice);
  const sl = round2(params.stopLossPrice);
  const riskPerShare = Math.max(0.05, round2(entry - sl));
  const minRr = params.minRiskRewardRatio ?? 1.8;
  const nowIso = params.nowIso ?? new Date().toISOString();

  let boxProjectionTarget: number | null = null;
  if (
    params.consolidationHigh !== null &&
    params.consolidationHigh !== undefined &&
    params.consolidationLow !== null &&
    params.consolidationLow !== undefined &&
    params.consolidationHigh > params.consolidationLow
  ) {
    const boxHeight = params.consolidationHigh - params.consolidationLow;
    boxProjectionTarget = round2(entry + Math.max(boxHeight * 1.5, riskPerShare * minRr));
  }

  let atrProjectionTarget: number | null = null;
  if (params.atr !== null && params.atr !== undefined && params.atr > 0) {
    atrProjectionTarget = round2(entry + Math.max(params.atr * 3, riskPerShare * minRr));
  }

  const validResistances = (params.resistanceLevels ?? [])
    .filter((r) => Number.isFinite(r) && r > entry + riskPerShare * 1.2)
    .sort((a, b) => a - b);
  const resistanceTarget = validResistances.length > 0 ? round2(validResistances[0]) : null;

  const minRrTarget = round2(entry + riskPerShare * Math.max(2.0, minRr));

  const candidateTargets = [
    resistanceTarget,
    boxProjectionTarget,
    atrProjectionTarget,
  ].filter((v): v is number => v !== null && Number.isFinite(v) && v > entry);

  let chosenTarget = minRrTarget;
  const rationaleParts: string[] = [];

  if (candidateTargets.length > 0) {
    const avgStructural =
      candidateTargets.reduce((sum, v) => sum + v, 0) / candidateTargets.length;
    chosenTarget = round2(Math.max(avgStructural, entry + riskPerShare * minRr));
  }

  if (boxProjectionTarget !== null) {
    rationaleParts.push(
      `Consolidation range measured-move projection (₹${boxProjectionTarget.toFixed(2)})`
    );
  }
  if (atrProjectionTarget !== null) {
    rationaleParts.push(
      `3x ATR volatility expansion projection (₹${atrProjectionTarget.toFixed(2)})`
    );
  }
  if (resistanceTarget !== null) {
    rationaleParts.push(
      `Next overhead structural resistance (₹${resistanceTarget.toFixed(2)})`
    );
  }
  if (rationaleParts.length === 0) {
    rationaleParts.push(
      `Structural 2.0R risk-reward expansion above breakout trigger (₹${minRrTarget.toFixed(2)})`
    );
  }

  const rewardFromEntryInr = round2(chosenTarget - entry);
  const rewardFromEntryPct = round2((rewardFromEntryInr / entry) * 100);
  const riskRewardRatio = round2(rewardFromEntryInr / riskPerShare);

  const targetConfidence: AIBreakoutTargetCalculation["targetConfidence"] =
    boxProjectionTarget !== null && (resistanceTarget !== null || atrProjectionTarget !== null)
      ? "HIGH"
      : boxProjectionTarget !== null || resistanceTarget !== null
      ? "MODERATE"
      : "CONSERVATIVE";

  return {
    targetPrice: chosenTarget,
    targetRationale: `${rationaleParts.join(" + ")} → R:R 1:${riskRewardRatio}`,
    rewardFromEntryInr,
    rewardFromEntryPct,
    riskRewardRatio,
    targetConfidence,
    recalculatedAtIso: nowIso,
    components: {
      boxProjectionTarget,
      atrProjectionTarget,
      resistanceTarget,
      minRrTarget,
    },
  };
}

