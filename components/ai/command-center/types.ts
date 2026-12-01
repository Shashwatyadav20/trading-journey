export type AITaskTier = "deep" | "balanced" | "fast";

export interface AgentExecutionSummary {
  agentId: string;
  status: "SUCCEEDED" | "FAILED" | "TIMED_OUT";
  latencyMs: number;
  error: string | null;
  generatedAt: string | null;
  evidenceIds: string[];
  missingInformation: string[];
  conflictsCount: number;
}

export type ClaimSupportStatus =
  | "VERIFIED"
  | "PARTIALLY_SUPPORTED"
  | "UNSUPPORTED"
  | "CONFLICTED";

export interface ClaimAuditItem {
  claim: string;
  supportStatus: ClaimSupportStatus;
  evidenceIds: string[];
  note?: string;
}

export interface EvidenceCitationItem {
  evidenceId: string;
  agentId: string;
  timestamp: string | null;
  source?: string | null;
  sourceClassification?: string | null;
  dataPeriod?: string | null;
  freshness?: string | null;
  verificationStatus?: string | null;
  conflictWarning?: boolean;
}

export interface OrchestratedStructuredResponse {
  verificationStatus: "LLM_ORCHESTRATED_UNVERIFIED";
  readOnly: true;
  VERIFIED_FACTS: Array<{ statement: string; evidenceIds: string[] }>;
  UNVERIFIED_INFORMATION: Array<{ statement: string; evidenceIds: string[] }>;
  AI_INTERPRETATIONS: Array<{
    statement: string;
    basis: string;
    evidenceIds: string[];
  }>;
  ASSUMPTIONS: string[];
  CONFLICTING_EVIDENCE: string[];
  MISSING_DATA: string[];
  RISK_WARNINGS: string[];
  CONCLUSION: {
    summary: string;
    evidenceIds: string[];
    partialFailureDisclosed: boolean;
  };
  citations: EvidenceCitationItem[];
  claimAudit?: ClaimAuditItem[];
  partialFailures: Array<{ agentId: string; status: string; error: string }>;
  invalidEvidenceIdsStripped: string[];
}

export interface AIConversationSummary {
  id: string;
  userId: string;
  title: string;
  lastIntent: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface UnifiedContextAgentExecution {
  agentName: string;
  executionStatus:
    | "SUCCESS"
    | "PARTIAL"
    | "NO_DATA"
    | "RATE_LIMITED"
    | "TIMEOUT"
    | "PROVIDER_ERROR"
    | "SKIPPED";
  providerUsed: string | null;
  generationMode: "LIVE_AI" | "DETERMINISTIC" | "CACHED" | "NONE";
  cacheHit: boolean;
  error?: string | null;
  evidenceCount: number;
  freshnessSummary: {
    freshCount: number;
    staleCount: number;
    expiredCount: number;
    unknownCount: number;
    label: "FRESH" | "DELAYED" | "STALE_OR_EXPIRED" | "NO_DATA";
  };
}

export interface UnifiedContextEvidenceReference {
  evidenceId: string;
  agentSource: string;
  provider: string | null;
  sourceName: string;
  sourceUrl: string | null;
  sourceTier: string;
  sourceClassification: string | null;
  publicationTimestamp: string | null;
  retrievalTimestamp: string;
  reportingPeriod: string | null;
  verificationStatus: "VERIFIED" | "UNVERIFIED" | "CONFLICTED";
  freshnessStatus: "FRESH" | "STALE" | "EXPIRED";
  granularFreshness: "FRESH" | "AGING" | "STALE" | "EXPIRED" | "UNKNOWN";
  confidenceLimitations: string[];
  symbol: string;
  category: string;
  claim: string;
  value: number | string | boolean | null;
  unit: string | null;
  currency: string | null;
}

export interface UnifiedContextSourceProvenance {
  sourceName: string;
  sourceTier: string;
  sourceClassification: string | null;
  sourceUrl: string | null;
  evidenceCount: number;
  agentSources: string[];
}

export interface CrossAgentResearchSynthesisSummary {
  symbol: string;
  contextId: string;
  synthesizedAt: string;
  readOnly: true;
  alignments: Array<{
    dimension: string;
    title: string;
    status: string;
    relationshipType: string;
    causationDisclaimer: string;
    summary: string;
    evidenceIds: string[];
    agentsInvolved: string[];
  }>;
  evidenceMatrix: {
    bullishEvidence: Array<{
      evidenceId: string;
      claim: string;
      value: number | string | boolean | null;
      unit: string | null;
      rationale: string;
      sourceName: string;
      freshnessStatus: string;
    }>;
    bearishEvidence: Array<{
      evidenceId: string;
      claim: string;
      value: number | string | boolean | null;
      unit: string | null;
      rationale: string;
      sourceName: string;
      freshnessStatus: string;
    }>;
    neutralEvidence: Array<{
      evidenceId: string;
      claim: string;
      value: number | string | boolean | null;
      unit: string | null;
      rationale: string;
      sourceName: string;
      freshnessStatus: string;
    }>;
    conflictingEvidence: Array<{
      conflictKey: string;
      claim: string;
      evidenceIds: string[];
      resolutionReason: string | null;
    }>;
    missingEvidence: string[];
    directionalSummary: string;
  };
  riskFindings: Array<{
    category: string;
    severity: "HIGH" | "MODERATE" | "LOW";
    description: string;
    evidenceIds: string[];
    sources: string[];
  }>;
  conclusion: {
    fundamentalAssessment: { summary: string; evidenceIds: string[]; status: string };
    institutionalAssessment: { summary: string; evidenceIds: string[]; status: string };
    marketAssessment: { summary: string; evidenceIds: string[]; status: string };
    newsAndMacroAssessment: { summary: string; evidenceIds: string[]; status: string };
    riskAssessment: { summary: string; evidenceIds: string[]; activeRiskCategories: string[] };
    bullishArguments: Array<{ argument: string; evidenceIds: string[] }>;
    bearishArguments: Array<{ argument: string; evidenceIds: string[] }>;
    unresolvedConflicts: Array<{ conflictKey: string; claim: string; evidenceIds: string[]; reason: string }>;
    missingInformation: string[];
    overallEvidenceQuality: string;
    explicitLimitations: string[];
    advisoryDisclaimer: string;
  };
  historicalComparison: {
    status: "COMPARED" | "NO_HISTORICAL_CONTEXT";
    previousContextId: string | null;
    previousTimestamp: string | null;
    currentTimestamp: string;
    metricDeltas: Array<{
      claim: string;
      previousValue: number | string | boolean | null;
      currentValue: number | string | boolean | null;
      unit: string | null;
      direction: string;
    }>;
    newConflictsCount: number;
    summary: string;
  };
}

export interface ScorecardPillarResultSummary {
  pillar:
    | "FUNDAMENTAL_QUALITY"
    | "INSTITUTIONAL_ACTIVITY"
    | "MARKET_ALIGNMENT"
    | "NEWS_AND_MACRO_ENVIRONMENT"
    | "FINANCIAL_RISK"
    | "EVIDENCE_QUALITY";
  title: string;
  assessment:
    | "STRONG"
    | "CONSTRUCTIVE"
    | "MIXED"
    | "WEAK"
    | "HIGH_RISK"
    | "CONFLICTED"
    | "INSUFFICIENT_DATA"
    | "INSUFFICIENT_CURRENT_EVIDENCE";
  supportingEvidenceIds: string[];
  opposingEvidenceIds: string[];
  missingData: string[];
  conflicts: string[];
  freshnessLimitations: string[];
  explanation: string;
}

export interface ResearchIntelligenceScorecardSummary {
  symbol: string;
  contextId: string;
  generatedAt: string;
  readOnly: true;
  overallStatus: "COMPLETE" | "PARTIAL" | "INSUFFICIENT_DATA";
  pillars: ScorecardPillarResultSummary[];
  supportedRisks: Array<{
    category: string;
    severity: "HIGH" | "MODERATE" | "LOW";
    summary: string;
    evidenceIds: string[];
    missingDataNotAssumedZeroRisk: boolean;
  }>;
  historicalChanges: {
    status: "COMPARED" | "NO_HISTORICAL_CONTEXT";
    previousContextId: string | null;
    previousTimestamp: string | null;
    currentTimestamp: string;
    improvedEvidence: Array<{
      claim: string;
      previousValue: number | string | boolean | null;
      currentValue: number | string | boolean | null;
      unit: string | null;
      previousEvidenceId: string;
      currentEvidenceId: string;
      explanation: string;
    }>;
    deterioratedEvidence: Array<{
      claim: string;
      previousValue: number | string | boolean | null;
      currentValue: number | string | boolean | null;
      unit: string | null;
      previousEvidenceId: string;
      currentEvidenceId: string;
      explanation: string;
    }>;
    newConflicts: Array<{
      conflictKey: string;
      claim: string;
      reason: string | null;
    }>;
    resolvedConflicts: Array<{
      conflictKey: string;
      claim: string;
    }>;
    newMissingInformation: string[];
    summary: string;
  };
  researchLimitations: string[];
  advisoryDisclaimer: string;
}

export interface BriefEvidencePresentationItemSummary {
  evidenceId: string;
  source: string;
  publishedAt: string | null;
  retrievedAt: string;
  freshness: string;
  observedFact: string;
  interpretation: string;
  limitations: string[];
}

export interface InstitutionalResearchBriefSummary {
  symbol: string;
  contextId: string;
  generatedAt: string;
  readOnly: true;
  conclusion:
    | "POSITIVE"
    | "CAUTIOUSLY_POSITIVE"
    | "NEUTRAL"
    | "CAUTIOUSLY_NEGATIVE"
    | "NEGATIVE"
    | "INSUFFICIENT_EVIDENCE";
  conclusionRationale: string;
  confidenceClassification: "HIGH" | "MODERATE" | "LOW" | "INSUFFICIENT";
  confidenceExplanation: string;
  executiveSummary: string;
  fundamentalAssessment: ScorecardPillarResultSummary;
  institutionalAssessment: ScorecardPillarResultSummary;
  marketAssessment: ScorecardPillarResultSummary;
  newsAndMacroAssessment: ScorecardPillarResultSummary;
  financialRiskAssessment: ScorecardPillarResultSummary;
  evidenceQualityAssessment: ScorecardPillarResultSummary;
  supportedRisks: Array<{
    category: string;
    severity: "HIGH" | "MODERATE" | "LOW";
    summary: string;
    evidenceIds: string[];
    missingDataNotAssumedZeroRisk: boolean;
  }>;
  bullishEvidence: BriefEvidencePresentationItemSummary[];
  bearishEvidence: BriefEvidencePresentationItemSummary[];
  neutralEvidence: BriefEvidencePresentationItemSummary[];
  strongestSupportingEvidence: BriefEvidencePresentationItemSummary[];
  strongestOpposingEvidence: BriefEvidencePresentationItemSummary[];
  unresolvedConflicts: Array<{
    conflictKey: string;
    claim: string;
    evidenceIds: string[];
    reason: string;
  }>;
  missingInformation: string[];
  historicalChanges: ResearchIntelligenceScorecardSummary["historicalChanges"];
  peerComparison: {
    status: "COMPARED" | "NO_PEER_CONTEXT" | "UNRANKED_INCOMPARABLE";
    companyRank: number | null;
    totalRankedPeers: number;
    evidenceTier: string | null;
    rankedPeers: Array<{
      rank: number;
      symbol: string;
      evidenceTier: string;
      supportingPillarCount: number;
      weakOrRiskPillarCount: number;
      availableEvidenceCount: number;
      rankingReasons: string[];
    }>;
    unrankedPeers: Array<{
      symbol: string;
      unrankedReasons: string[];
    }>;
    unrankedReasonsForSymbol: string[];
    methodologyNote: string;
    summary: string;
  };
  researchLimitations: string[];
  advisoryDisclaimer: string;
}

export interface PeerCompanyComparisonRowSummary {
  symbol: string;
  exchange: string;
  contextId: string;
  isTarget: boolean;
  reportingPeriod: string | null;
  reportingBasis: "CONSOLIDATED" | "STANDALONE" | "MIXED_CONFLICT" | "UNSPECIFIED";
  conclusion: InstitutionalResearchBriefSummary["conclusion"];
  confidenceClassification: InstitutionalResearchBriefSummary["confidenceClassification"];
  evidenceQuality: "COMPLETE" | "PARTIAL" | "INSUFFICIENT_DATA";
  availableEvidenceCount: number;
  missingDataCount: number;
  conflictsCount: number;
  pillarAssessments: Record<
    ScorecardPillarResultSummary["pillar"],
    ScorecardPillarResultSummary["assessment"]
  >;
  rank: number | null;
  rankingTier: string | null;
  unrankedReasons: string[];
}

export interface MultiCompanyPeerResearchSummaryResponse {
  ok: boolean;
  targetSymbol: string;
  peerSymbols: string[];
  generatedAt: string;
  readOnly: true;
  peerComparisonStatus: "COMPARED" | "NO_PEER_CONTEXT" | "UNRANKED_INCOMPARABLE";
  targetBrief: InstitutionalResearchBriefSummary;
  targetValidation: {
    symbol: string;
    historicalResearch: {
      status: "COMPARED" | "NO_HISTORICAL_CONTEXT";
      previousConclusion: string | null;
      currentConclusion: string;
      changedPillarAssessments: Array<{
        pillar: string;
        title: string;
        previousAssessment: string;
        currentAssessment: string;
      }>;
      summary: string;
    };
  };
  comparisonRows: PeerCompanyComparisonRowSummary[];
  rankedCompanies: Array<{
    rank: number;
    symbol: string;
    evidenceTier: string;
    supportingPillarCount: number;
    weakOrRiskPillarCount: number;
    availableEvidenceCount: number;
    rankingReasons: string[];
  }>;
  unrankedCompanies: Array<{
    symbol: string;
    unrankedReasons: string[];
    missingData: string[];
    conflicts: string[];
  }>;
  advisoryDisclaimer: string;
}

export interface PortfolioHoldingResearchItemSummary {
  positionId: string;
  symbol: string;
  instrument: string;
  side: "BUY" | "SELL";
  quantity: number;
  entryPrice: number;
  currentPrice: number | null;
  exposure: number | null;
  allocationPct: number | null;
  unrealizedPnL: number | null;
  positionStatus: string;
  ownershipContext: string;
  researchStatus: "RESEARCH_AVAILABLE" | "RESEARCH_UNAVAILABLE";
  contextId: string | null;
  lastResearchTimestamp: string | null;
  researchConclusion:
    | InstitutionalResearchBriefSummary["conclusion"]
    | "RESEARCH_UNAVAILABLE";
  confidenceClassification:
    | InstitutionalResearchBriefSummary["confidenceClassification"]
    | "RESEARCH_UNAVAILABLE";
  fundamentalAssessment:
    | ScorecardPillarResultSummary["assessment"]
    | "RESEARCH_UNAVAILABLE";
  institutionalAssessment:
    | ScorecardPillarResultSummary["assessment"]
    | "RESEARCH_UNAVAILABLE";
  financialRiskAssessment:
    | ScorecardPillarResultSummary["assessment"]
    | "RESEARCH_UNAVAILABLE";
  financialRisks: Array<{
    category: string;
    severity: "HIGH" | "MODERATE" | "LOW";
    summary: string;
    evidenceIds: string[];
  }>;
  missingEvidence: string[];
  researchBrief: InstitutionalResearchBriefSummary | null;
}

export interface PortfolioResearchIntelligenceSummaryResponse {
  ok: boolean;
  userId: string;
  generatedAt: string;
  readOnly: true;
  totalHoldings: number;
  researchedHoldingsCount: number;
  unavailableHoldingsCount: number;
  totalExposure: number;
  unrealizedPnL: number | null;
  realizedPnL: number;
  maxPositionConcentrationPct: number | null;
  missingPriceInstruments: string[];
  invalidHoldings: Array<{ positionId: string; instrument: string; reason: string }>;
  holdings: PortfolioHoldingResearchItemSummary[];
  advisoryDisclaimer: string;
}

export interface ResearchHistoryEntrySummary {
  contextId: string;
  symbol: string;
  exchange: string;
  researchTimestamp: string;
  previousContextId: string | null;
  previousResearchTimestamp: string | null;
  historicalStatus: "COMPARED" | "NO_HISTORICAL_CONTEXT";
  previousConclusion: InstitutionalResearchBriefSummary["conclusion"] | null;
  currentConclusion: InstitutionalResearchBriefSummary["conclusion"];
  confidenceClassification: InstitutionalResearchBriefSummary["confidenceClassification"];
  changedPillarAssessments: Array<{
    pillar: string;
    title: string;
    previousAssessment: string;
    currentAssessment: string;
  }>;
  newFinancialRisks: Array<{
    category: string;
    severity: "HIGH" | "MODERATE" | "LOW";
    summary: string;
  }>;
  resolvedConflicts: Array<{ conflictKey: string; claim: string }>;
  newConflicts: Array<{ conflictKey: string; claim: string; reason: string | null }>;
  improvedEvidence: Array<{
    claim: string;
    previousValue: number | string | boolean | null;
    currentValue: number | string | boolean | null;
    unit: string | null;
    explanation: string;
  }>;
  deterioratedEvidence: Array<{
    claim: string;
    previousValue: number | string | boolean | null;
    currentValue: number | string | boolean | null;
    unit: string | null;
    explanation: string;
  }>;
  newMissingInformation: string[];
  summary: string;
}

export interface ResearchHistorySummaryResponse {
  ok: boolean;
  userId: string;
  symbolFilter: string | null;
  readOnly: true;
  total: number;
  limit: number;
  offset: number;
  entries: ResearchHistoryEntrySummary[];
  advisoryDisclaimer: string;
}

export interface UnifiedIntelligenceContextSummary {
  contextId: string;
  symbol: string;
  companyName: string | null;
  exchange: string;
  createdAt: string;
  marketTimestamp: string | null;
  contextStatus: "COMPLETE" | "PARTIAL" | "INSUFFICIENT_DATA";
  evidenceReferences?: UnifiedContextEvidenceReference[];
  sourceProvenance?: UnifiedContextSourceProvenance[];
  crossAgentSynthesis?: CrossAgentResearchSynthesisSummary;
  researchScorecard?: ResearchIntelligenceScorecardSummary;
  researchBrief?: InstitutionalResearchBriefSummary;
  freshnessSummary: {
    freshCount: number;
    agingCount: number;
    staleCount: number;
    expiredCount: number;
    unknownCount: number;
    hasMixedFreshness: boolean;
    explicitWarning: string | null;
  };
  conflicts: Array<{ conflictKey: string; claim: string; resolutionReason: string | null }>;
  missingData: string[];
  agentExecutions: UnifiedContextAgentExecution[];
  qualityAssessment: {
    availableEvidenceCount: number;
    missingDataCount: number;
    staleEvidenceCount: number;
    expiredEvidenceCount: number;
    conflictedEvidenceCount: number;
    completedAgentsCount: number;
    failedAgentsCount: number;
    skippedAgentsCount: number;
    qualityClassification: "COMPLETE" | "PARTIAL" | "INSUFFICIENT_DATA";
  };
}

export interface AIMessageItem {
  id: string;
  conversationId: string;
  role: "user" | "assistant";
  content: string;
  structuredResponse: OrchestratedStructuredResponse | null;
  agentExecutions: AgentExecutionSummary[] | null;
  unifiedContext?: UnifiedIntelligenceContextSummary | null;
  tokenUsage: {
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
  } | null;
  createdAt: string;
}

export interface AIConversationDetailResponse {
  ok: boolean;
  conversation: AIConversationSummary;
  messages: AIMessageItem[];
  totalMessages: number;
}

export type AIResponseStatus =
  | "LIVE_AI"
  | "CACHED_EVIDENCE"
  | "PARTIAL"
  | "RATE_LIMITED"
  | "DETERMINISTIC_FALLBACK"
  | "NO_DATA";

export type AIProviderHealthStatus =
  | "AVAILABLE"
  | "COOLDOWN"
  | "RATE_LIMITED"
  | "UNREACHABLE"
  | "NOT_CONFIGURED";

export interface AIProviderRateLimitState {
  provider: string;
  status: AIProviderHealthStatus;
  concurrencyLimit: number;
  activeRequests: number;
  queuedRequests: number;
  inCooldown: boolean;
  cooldownUntil: string | null;
  cooldownRemainingMs: number;
  consecutive429s: number;
  lastErrorCode: string | null;
  lastSuccessAt: string | null;
}

export interface AIHealthResponse {
  ok: boolean;
  primaryProvider: string;
  primaryModel: string;
  primaryReachable: boolean | null;
  primaryError: string | null;
  fallbackProvider: string | null;
  fallbackModel: string | null;
  fallbackReachable: boolean | null;
  fallbackError: string | null;
  fallbackConfigured: boolean;
  lastSuccessfulProvider?: string | null;
  rateLimitStates?: Record<string, AIProviderRateLimitState>;
  stagingConfig?: {
    stagingMode: boolean;
    maxConcurrentRequests: number;
    maxAgentsPerRequest: number;
    maxProviderAttempts: number;
    cacheEnabled: boolean;
    usageTrackingEnabled: boolean;
  };
  livePing?: {
    executed: boolean;
    reachable: boolean;
    provider: string;
    fallbackUsed?: boolean;
    model: string;
    latencyMs?: number;
  };
  timestamp: string;
}

export interface AIUsageRecordSummary {
  id: string;
  timestamp: string;
  date: string;
  provider: string;
  model: string;
  agent: string;
  success: boolean;
  errorCategory: string;
  latencyMs: number;
  inputTokens: number | null;
  outputTokens: number | null;
  cacheHit: boolean;
  fallbackUsed: boolean;
  deterministicFallback: boolean;
  responseStatus: string;
}

export interface AIUsageSummaryResponse {
  ok: boolean;
  totalRequests: number;
  successfulLiveGenerations: number;
  geminiRequests: number;
  groqRequests: number;
  openaiRequests: number;
  providerErrors: number;
  rateLimitEvents: number;
  cacheHits: number;
  cacheHitRate: number;
  deterministicFallbackCount: number;
  averageLatencyMs: number;
  recentRecords: AIUsageRecordSummary[];
}

export interface AIChatApiResponse {
  ok: boolean;
  conversationId: string;
  userMessageId: string;
  assistantMessageId: string;
  query: string;
  routing: {
    intent: string;
    workflowName: string;
    selectedAgents: string[];
    extractedSymbol: string | null;
    rationale: string;
  };
  agentExecutions: AgentExecutionSummary[];
  synthesized: OrchestratedStructuredResponse;
  unifiedContext?: UnifiedIntelligenceContextSummary;
  responseStatus?: AIResponseStatus;
  cacheSummary?: {
    hits: number;
    misses: number;
    total: number;
  };
  evidenceCount?: number;
  provider?: string;
  fallbackUsed?: boolean;
  model: string;
  tier: AITaskTier;
  tokenUsage: {
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
  };
  totalLatencyMs: number;
  generatedAt: string;
}

export type MarketCapCategorySummary =
  | "LARGE_CAP"
  | "MID_CAP"
  | "SMALL_CAP"
  | "UNCLASSIFIED";

export interface MarketUniverseStatsSummary {
  totalEligible: number;
  nseCount: number;
  bseCount: number;
  dualCount: number;
  largeCapCount: number;
  midCapCount: number;
  smallCapCount: number;
  unclassifiedCapCount: number;
  missingSectorCount: number;
  sectorCoveragePct?: number;
  excludedCount: number;
  lastUpdatedAt: string | null;
  refreshStatus: "COMPLETED" | "PARTIAL" | "FAILED" | "UNINITIALIZED";
  classificationMethodology: string;
  classificationDate: string | null;
  sourceLimitations: string[];
  sectorDistribution: Array<{ sector: string; count: number }>;
  exclusionBreakdown: Array<{ reason: string; count: number }>;
}

export interface MarketUniverseEquityItem {
  isin: string;
  symbol: string;
  companyName: string;
  nseSymbol: string | null;
  bseCode: string | null;
  exchange: "NSE" | "BSE" | "DUAL";
  series: string | null;
  listingStatus: "ACTIVE" | "SUSPENDED" | "EXCLUDED";
  sector: string | null;
  industry: string | null;
  marketCapCr: number | null;
  marketCapRank: number | null;
  marketCapCategory: MarketCapCategorySummary;
  classificationDate: string | null;
  classificationSource: string | null;
  sourceProvenance: string;
  lastRefreshedAt: string;
}

export interface MarketUniverseQueryResponse {
  ok: boolean;
  stats: MarketUniverseStatsSummary;
  totalMatching: number;
  limit: number;
  offset: number;
  items: MarketUniverseEquityItem[];
}

export interface AutoPeerMetricRow {
  symbol: string;
  companyName: string;
  exchange: string;
  marketCapCategory: MarketCapCategorySummary;
  marketCapCr: number | null;
  sector: string | null;
  industry: string | null;
  reportingPeriod: string | null;
  reportingBasis: "CONSOLIDATED" | "STANDALONE" | "UNSPECIFIED";
  revenueGrowthPct: number | null;
  netProfitGrowthPct: number | null;
  ebitdaGrowthPct: number | null;
  ebitdaMarginPct: number | null;
  operatingMarginPct: number | null;
  epsGrowthPct: number | null;
  roePct: number | null;
  rocePct: number | null;
  roaPct: number | null;
  debtToEquity: number | null;
  interestCoverage: number | null;
  operatingCashFlowCr: number | null;
  freeCashFlowCr: number | null;
  peRatio: number | null;
  pbRatio: number | null;
  evToEbitda: number | null;
  pegRatio: number | null;
  promoterHoldingPct: number | null;
  promoterPledgePct: number | null;
  fiiHoldingPct: number | null;
  diiHoldingPct: number | null;
  earningsConsistency: string;
  cashFlowQuality: string;
  debtRisk: string;
  governanceDisclosures: string;
  sourceName: string;
  retrievalTimestamp: string;
  publicationTimestamp: string | null;
  verificationStatus: "VERIFIED" | "UNVERIFIED";
  freshnessStatus: "FRESH" | "STALE" | "UNKNOWN";
  missingMetrics: string[];
}

export interface AutoPeerComparisonResponse {
  ok: boolean;
  targetSymbol: string;
  discoveredSector: string | null;
  discoveredIndustry: string | null;
  discoveredMarketCapCategory: MarketCapCategorySummary;
  selectedPeerSymbols: string[];
  selectionMode:
    | "AUTO_INDUSTRY_CAP"
    | "AUTO_INDUSTRY_ANY_CAP"
    | "AUTO_SECTOR_FALLBACK"
    | "MANUAL_OVERRIDE"
    | "NO_SUITABLE_PEERS";
  exceptions: string[];
  comparablePeriodValid: boolean;
  comparableBasisValid: boolean;
  compatibilityWarnings: string[];
  rows: AutoPeerMetricRow[];
  metricRankings: Array<{
    metric: string;
    label: string;
    comparable: boolean;
    incompatibilityReason: string | null;
    strongestSymbol: string | null;
    weakestSymbol: string | null;
    rankings: Array<{
      rank: number;
      symbol: string;
      value: number | null;
      reportingPeriod: string | null;
      reportingBasis: string;
    }>;
  }>;
  generatedAt: string;
  readOnly: true;
}

export interface Top5ResearchCandidateSummary {
  rank: number;
  symbol: string;
  companyName: string;
  exchange: string;
  isin: string;
  marketCapCr: number | null;
  marketCapCategory: MarketCapCategorySummary;
  sector: string | null;
  industry: string | null;
  reportingPeriod: string | null;
  compositeResearchScore: number;
  researchQualityScore: number;
  businessQualityScore: number;
  valuationAttractivenessScore: number;
  riskLevel: "LOW" | "MODERATE" | "HIGH";
  evidenceConfidence: "HIGH" | "MODERATE" | "LOW" | "INSUFFICIENT";
  researchConclusion: string;
  valuationAssessment: string;
  financialStrength: string;
  institutionalActivity: string;
  whySelected: {
    summary: string;
    supportingMetrics: string[];
    growthEvidence: string;
    balanceSheetAndCashFlow: string;
    valuationVsPeers: string;
    institutionalTrends: string;
    competitiveAdvantages: string;
  };
  risks: string[];
  investmentResearchView: {
    whyConsiderResearching: string;
    thesisInvalidationTriggers: string[];
    developmentsToMonitor: string[];
    missingInformation: string[];
  };
  dataProvenance: {
    sourceName: string;
    sourceUrl?: string | null;
    retrievalTimestamp: string;
    publicationTimestamp: string | null;
    metricVerificationStatus: "UNVERIFIED" | "PARTIAL" | "VERIFIED";
  };
  factorBreakdown?: {
    factors: Array<{ id: string; label: string; points: number; maxWeightPct: number }>;
    rawUncappedTotal: number;
    safeguardCapsApplied: string[];
    finalCompositeScore: number;
  };
  confidenceBreakdown?: {
    financialDataConfidence: string;
    businessQualityConfidence: string;
    valuationConfidence: string;
    sourceReliabilityConfidence: string;
    evidenceFreshnessConfidence: string;
    overallResearchConfidence: string;
  };
  metricVerificationSummary?: {
    verifiedMetricCount: number;
    unverifiedMetricCount: number;
    missingMetricCount: number;
    freshnessStatus: "FRESH" | "STALE" | "UNKNOWN";
    staleWarnings: string[];
    officialFilingHeadline?: string | null;
  };
}

export interface Top5DiscoveryScanResponse {
  ok: boolean;
  scanId: string;
  userId: string;
  status: "COMPLETED" | "PARTIAL" | "FAILED";
  scanCompleteness: "COMPLETE_SCAN" | "PARTIAL_SCAN";
  publishedFinalTop5?: boolean;
  publicationLabel?: "OVERALL TOP 5" | "PARTIAL SCAN — PROVISIONAL CANDIDATES ONLY";
  completionPct?: number;
  filters: {
    marketCap: MarketCapCategorySummary | "ALL";
    sector?: string;
    industry?: string;
    riskProfile: "CONSERVATIVE" | "BALANCED" | "AGGRESSIVE";
    minDataQuality: "COMPLETE" | "PARTIAL" | "ANY";
    minLiquidityCr?: number;
  };
  totalUniverseCount: number;
  eligibleAfterFiltersCount: number;
  scannedCount: number;
  succeededCount: number;
  failedCount: number;
  excludedCount?: number;
  pendingCount?: number;
  retryPendingCount?: number;
  remainingCount?: number;
  cursorOffset: number;
  nextCursorOffset: number | null;
  failedSymbols: Array<{ symbol: string; reason: string }>;
  methodology: {
    version: string;
    factors: Array<{ id: string; label: string; weightPct: number }>;
    disclaimer: string;
  };
  topPicks: Top5ResearchCandidateSummary[];
  version?: number;
  rankingHistory?: Array<{
    version: number;
    publishedAt: string;
    label: string;
    diffsFromPrevious?: Array<{
      symbol: string;
      previousRank: number | null;
      newRank: number;
      rankChange: string;
      previousScore: number | null;
      newScore: number;
      scoreChange: number | null;
      reasonForChange: string;
    }>;
  }>;
  startedAt: string;
  completedAt: string;
  advisoryDisclaimer: string;
}

export interface Top5DiscoveryHistoryResponse {
  ok: boolean;
  total: number;
  limit: number;
  offset: number;
  scans: Top5DiscoveryScanResponse[];
}

