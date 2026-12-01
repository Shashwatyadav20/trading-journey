import type {
  MarketUniverseEquityItem,
  Top5DiscoveryScanResponse,
  Top5ResearchCandidateSummary,
  UnifiedIntelligenceContextSummary,
  InstitutionalResearchBriefSummary,
} from "@/components/ai/command-center/types";
import type { CompanyResearchReport } from "@/lib/ai/companyResearchEngine";
import {
  calculateAITargetPrice,
  type AIBreakoutLifecycleStage,
  type AIBreakoutPaperTradeRecord,
  type AIBreakoutRejectionReasonCode,
  type AIBreakoutSetupQualityCategory,
  type AIBreakoutSetupRecord,
  type AIStockNormalizedBridgeRecord,
  type AIStockUnifiedLifecycleStatus,
  type AIStocksDatasetSummaryCounts,
} from "./aiBreakoutTypes";

export type AIBreakoutSetupStatus =
  | "CONFIRMED_BREAKOUT"
  | "BREAKOUT_WATCH"
  | "SETUP_FORMING"
  | "RESEARCH_CANDIDATE"
  | "INVALIDATED"
  | "UNIVERSE_UNSCANNED";

export type AIEvidenceQualityFilter =
  | "ALL"
  | "VERIFIED"
  | "PARTIAL"
  | "UNVERIFIED"
  | "MISSING"
  | "CONFLICTED"
  | "FRESH"
  | "STALE";

export type AIBreakoutTabId =
  | "all"
  | "pipeline"
  | "conviction85"
  | "priority4h85"
  | "forming"
  | "watch"
  | "confirmed"
  | "research4h"
  | "phase9edge"
  | "phase11journal"
  | "paper"
  | "closed";

/**
 * Filterable lifecycle stages in the Single AI Breakout Pipeline view.
 */
export type AIBreakoutPipelineStageFilter =
  | "ALL_EVALUATED"
  | "ALL_85_CANDIDATES"
  | "PRIORITY_4H_85"
  | "SETUP_FORMING"
  | "BREAKOUT_WATCH"
  | "BREAKOUT_CONFIRMED"
  | "PAPER_TRADE_PENDING"
  | "PAPER_TRADE_ACTIVE"
  | "CLOSED"
  | "INVALIDATED"
  | "WAIT_INSUFFICIENT_DATA";

export interface AIBreakoutPipelineRow {
  symbol: string;
  companyName: string;
  exchange: string;
  sector: string | null;
  /** Genuine AI Conviction Score (0-100), null if only 4H/fundamental evaluated */
  aiConvictionScore: number | null;
  /** Strategy 03 4H Priority Score (0-100), strictly separate from AI Conviction */
  strategy03Priority4hScore: number | null;
  /** 4H Breakout Setup Technical Score (0-100) */
  breakoutSetupScore: number | null;
  /** Fundamental Research Score (0-100) */
  fundamentalResearchScore: number | null;
  lifecycleStage: AIBreakoutLifecycleStage;
  unifiedLifecycleStatus: AIStockUnifiedLifecycleStatus;
  currentPrice: number | null;
  consolidationLow: number | null;
  consolidationHigh: number | null;
  supportZoneLow: number | null;
  supportZoneHigh: number | null;
  breakoutTriggerPrice: number | null;
  breakoutDistancePct: number | null;
  breakoutConfirmed: boolean;
  confirmationCandleTimestamp: string | null;
  confirmationCandleCompleted: boolean;
  volumeConfirmed: boolean;
  volumeEvidence: string | null;
  entryPrice: number | null;
  aiTargetPrice: number | null;
  aiTargetRationale: string | null;
  aiTargetConfidence: "HIGH" | "MODERATE" | "CONSERVATIVE" | null;
  aiTargetRecalculatedAt: string | null;
  suggestedStopLoss: number | null;
  manualStopLoss: number | null;
  manualStopLossApproved: boolean;
  estimatedQuantity: number | null;
  estimatedRiskInr: number | null;
  estimatedRiskPct: number | null;
  estimatedRewardInr: number | null;
  estimatedRiskReward: number | null;
  expectedDurationDays: string;
  invalidationPrice: number | null;
  invalidationReason: string | null;
  removedFromWatchlist: boolean;
  setupId: string | null;
  activePaperTradeId: string | null;
  exitReason: string | null;
  setupQuality?: AIBreakoutSetupQualityCategory;
  rejectionReason?: AIBreakoutRejectionReasonCode | null;
  lastUpdatedIso: string | null;
  primarySource: string | null;
  stockRecord: AIBreakoutStockRecord | null;
}

export interface AIBreakoutStockRecord {
  symbol: string;
  companyName: string;
  exchange: string;
  sector: string | null;
  industry: string | null;
  marketCapCr: number | null;
  marketCapCategory: string;
  // Strictly separated score semantics (Requirement 2):
  aiConvictionScore: number | null;
  strategy03Priority4hScore: number | null;
  breakoutSetupScore: number | null;
  fundamentalResearchScore: number | null;
  researchQualityScore: number | null;
  businessQualityScore: number | null;
  valuationScore: number | null;
  riskLevel: "LOW" | "MODERATE" | "HIGH" | null;
  evidenceConfidence: "HIGH" | "MODERATE" | "LOW" | "INSUFFICIENT" | null;
  researchConclusion: string | null;
  currentPrice: number | null;
  changePct: number | null;
  trend: "BULLISH" | "BEARISH" | "NEUTRAL" | "UNAVAILABLE";
  setupStatus: AIBreakoutSetupStatus;
  lifecycleStage: AIBreakoutLifecycleStage | null;
  unifiedLifecycleStatus: AIStockUnifiedLifecycleStatus;
  verificationStatus: "VERIFIED" | "PARTIAL" | "UNVERIFIED" | "MISSING" | "CONFLICTED";
  freshnessStatus: "FRESH" | "STALE" | "MISSING" | "UNKNOWN";
  staleWarnings: string[];
  missingInfoCount: number;
  lastUpdatedIso: string | null;
  reportingPeriod: string | null;
  sourceName: string | null;
  sourceUrl: string | null;
  sourcesList?: string[];
  // Technical / Breakout structure
  supportZoneLow: number | null;
  supportZoneHigh: number | null;
  consolidationLow: number | null;
  consolidationHigh: number | null;
  consolidationRangePct?: number | null;
  consolidationBars4h?: number | null;
  consolidationDays?: number | null;
  consolidationTier?: string | null;
  orderBlockLow?: number | null;
  orderBlockHigh?: number | null;
  resistanceLevel: number | null;
  breakoutLevel: number | null;
  invalidationLevel: number | null;
  distanceToBreakoutPct: number | null;
  confirmationTimeframe: string | null;
  confirmationCandleTime: string | null;
  volumeEvidence: string | null;
  rvol?: number | null;
  volumeConfirmed?: boolean;
  scoringReasons?: string[];
  factorScoresSummary?: Record<string, number> | null;
  vwap: number | null;
  ema20: number | null;
  // Trade parameters
  entryPrice?: number | null;
  suggestedStopLoss?: number | null;
  manualStopLoss?: number | null;
  aiTargetPrice?: number | null;
  aiTargetRationale?: string | null;
  aiTargetConfidence?: "HIGH" | "MODERATE" | "CONSERVATIVE" | null;
  estimatedRiskReward?: number | null;
  removedFromWatchlist?: boolean;
  setupId?: string | null;
  activePaperTradeId?: string | null;
  exitReason?: string | null;
  setupQuality?: AIBreakoutSetupQualityCategory;
  rejectionReason?: AIBreakoutRejectionReasonCode | null;
  // Rich detail objects when available
  discoveryCandidate: Top5ResearchCandidateSummary | null;
  companyReport: CompanyResearchReport | null;
  unifiedContext: UnifiedIntelligenceContextSummary | null;
  researchBrief: InstitutionalResearchBriefSummary | null;
  bridgeRecord?: AIStockNormalizedBridgeRecord | null;
}

export function classifyTrendFromReport(
  report: CompanyResearchReport | null
): "BULLISH" | "BEARISH" | "NEUTRAL" | "UNAVAILABLE" {
  if (!report) return "UNAVAILABLE";
  const { vwapAlignment, ema20Alignment } = report.technicals;
  if (vwapAlignment === "UNAVAILABLE" && ema20Alignment === "UNAVAILABLE") {
    return "UNAVAILABLE";
  }
  if (vwapAlignment === "ABOVE_VWAP" && ema20Alignment === "BULLISH") {
    return "BULLISH";
  }
  if (vwapAlignment === "BELOW_VWAP" && ema20Alignment === "BEARISH") {
    return "BEARISH";
  }
  return "NEUTRAL";
}

export function deriveBreakoutStructure(report: CompanyResearchReport | null): {
  setupStatus: AIBreakoutSetupStatus;
  supportZoneLow: number | null;
  supportZoneHigh: number | null;
  consolidationLow: number | null;
  consolidationHigh: number | null;
  resistanceLevel: number | null;
  breakoutLevel: number | null;
  invalidationLevel: number | null;
  distanceToBreakoutPct: number | null;
  confirmationTimeframe: string | null;
  confirmationCandleTime: string | null;
  volumeEvidence: string | null;
} {
  if (!report || report.technicals.ltp === null) {
    return {
      setupStatus: "RESEARCH_CANDIDATE",
      supportZoneLow: null,
      supportZoneHigh: null,
      consolidationLow: null,
      consolidationHigh: null,
      resistanceLevel: null,
      breakoutLevel: null,
      invalidationLevel: null,
      distanceToBreakoutPct: null,
      confirmationTimeframe: null,
      confirmationCandleTime: null,
      volumeEvidence: null,
    };
  }

  const ltp = report.technicals.ltp;
  const ob = report.technicals.orderBlock4H;
  const high52 = report.fundamentals.fiftyTwoWeekHigh;
  const ema20 = report.technicals.ema20;
  const vwap = report.technicals.vwap;
  const candleTime = report.technicals.marketPublishedAt ?? null;

  const supportZoneLow =
    ob.direction === "BULLISH" && ob.bottomPrice !== null ? ob.bottomPrice : null;
  const supportZoneHigh =
    ob.direction === "BULLISH" && ob.topPrice !== null ? ob.topPrice : null;

  const consolidationLow = ob.bottomPrice;
  const consolidationHigh = ob.topPrice;

  const resistanceLevel = high52 ?? (ob.topPrice !== null ? ob.topPrice : null);
  const breakoutLevel = resistanceLevel;

  const invalidationLevel =
    supportZoneLow ??
    (ema20 !== null ? Number(ema20.toFixed(2)) : null) ??
    (vwap !== null ? Number(vwap.toFixed(2)) : null);

  const distanceToBreakoutPct =
    breakoutLevel !== null && breakoutLevel > 0
      ? Number((((breakoutLevel - ltp) / ltp) * 100).toFixed(2))
      : null;

  const hasCompletedCandleTime = Boolean(candleTime);
  const isConfirmed =
    hasCompletedCandleTime &&
    breakoutLevel !== null &&
    ltp >= breakoutLevel &&
    report.technicals.vwapAlignment === "ABOVE_VWAP" &&
    report.technicals.ema20Alignment === "BULLISH";

  const isWatch =
    !isConfirmed &&
    breakoutLevel !== null &&
    distanceToBreakoutPct !== null &&
    distanceToBreakoutPct >= 0 &&
    distanceToBreakoutPct <= 12 &&
    (ob.retestActive ||
      report.technicals.vwapAlignment === "ABOVE_VWAP" ||
      report.technicals.ema20Alignment === "BULLISH");

  const volumeEvidence =
    report.technicals.priceVsVwapPct !== null
      ? `Price vs VWAP: ${report.technicals.priceVsVwapPct >= 0 ? "+" : ""}${report.technicals.priceVsVwapPct.toFixed(2)}%`
      : null;

  return {
    setupStatus: isConfirmed
      ? "CONFIRMED_BREAKOUT"
      : isWatch
      ? "BREAKOUT_WATCH"
      : "RESEARCH_CANDIDATE",
    supportZoneLow,
    supportZoneHigh,
    consolidationLow,
    consolidationHigh,
    resistanceLevel,
    breakoutLevel,
    invalidationLevel,
    distanceToBreakoutPct,
    confirmationTimeframe: isConfirmed ? "4H (Completed Candle)" : null,
    confirmationCandleTime: isConfirmed ? candleTime : null,
    volumeEvidence,
  };
}

export function mapUnifiedStatusToLifecycleStage(
  status: AIStockUnifiedLifecycleStatus,
  persistedSetup?: AIBreakoutSetupRecord | null,
  persistedTrade?: AIBreakoutPaperTradeRecord | null
): AIBreakoutLifecycleStage {
  if (persistedTrade) {
    if (persistedTrade.status === "OPEN") return "PAPER_TRADE_ACTIVE";
    if (persistedTrade.lifecycleOutcome === "STOP_LOSS_HIT") return "STOP_LOSS_HIT";
    if (persistedTrade.lifecycleOutcome === "EXPIRED") return "EXPIRED";
    return "TARGET_HIT";
  }
  if (persistedSetup) {
    return persistedSetup.stage;
  }
  switch (status) {
    case "PAPER_TRADE_ACTIVE":
      return "PAPER_TRADE_ACTIVE";
    case "PAPER_TRADE_PENDING":
      return "PAPER_TRADE_PENDING";
    case "BREAKOUT_CONFIRMED":
      return "BREAKOUT_CONFIRMED";
    case "BREAKOUT_WATCH":
      return "BREAKOUT_WATCH";
    case "SETUP_FORMING":
      return "SETUP_FORMING";
    case "CLOSED":
      return "TARGET_HIT";
    case "INVALIDATED":
      return "SETUP_INVALIDATED";
    case "EXPIRED":
      return "EXPIRED";
    case "WAIT_INSUFFICIENT_DATA":
    case "QUALIFIED":
    default:
      return "QUALIFIED";
  }
}

export function deriveLifecycleStageForRecord(
  record: Pick<
    AIBreakoutStockRecord,
    | "aiConvictionScore"
    | "verificationStatus"
    | "freshnessStatus"
    | "setupStatus"
    | "consolidationLow"
    | "consolidationHigh"
    | "breakoutLevel"
    | "currentPrice"
    | "invalidationLevel"
  >,
  persistedSetup?: AIBreakoutSetupRecord | null,
  persistedTrade?: AIBreakoutPaperTradeRecord | null
): AIBreakoutLifecycleStage | null {
  if (persistedTrade) {
    if (persistedTrade.status === "OPEN") return "PAPER_TRADE_ACTIVE";
    if (persistedTrade.lifecycleOutcome === "TARGET_HIT") return "TARGET_HIT";
    if (persistedTrade.lifecycleOutcome === "STOP_LOSS_HIT") return "STOP_LOSS_HIT";
    if (persistedTrade.lifecycleOutcome === "EXPIRED") return "EXPIRED";
    return (persistedTrade.realizedPnlInr ?? 0) >= 0 ? "TARGET_HIT" : "STOP_LOSS_HIT";
  }
  if (persistedSetup) {
    return persistedSetup.stage;
  }
  if (record.aiConvictionScore === null || record.aiConvictionScore < 85) {
    return null;
  }
  if (
    record.verificationStatus === "MISSING" ||
    record.verificationStatus === "UNVERIFIED" ||
    record.freshnessStatus === "STALE"
  ) {
    return null;
  }
  if (
    record.currentPrice !== null &&
    record.invalidationLevel !== null &&
    record.currentPrice < record.invalidationLevel
  ) {
    return "SETUP_INVALIDATED";
  }
  if (record.setupStatus === "CONFIRMED_BREAKOUT") {
    return "BREAKOUT_CONFIRMED";
  }
  if (record.setupStatus === "BREAKOUT_WATCH") {
    return "BREAKOUT_WATCH";
  }
  if (
    record.consolidationLow !== null &&
    record.consolidationHigh !== null &&
    record.consolidationHigh > record.consolidationLow
  ) {
    return "SETUP_FORMING";
  }
  return "QUALIFIED";
}

/**
 * Builds the unified list of genuinely AI-evaluated stock records.
 * IMPORTANT (Requirement 1, 2, 3, 4):
 * - Merges the Full Universe Data Bridge records (`bridgeRecords`), Top-5 discovery records, and on-demand company reports.
 * - Never includes raw unscanned NSE/BSE universe equities (`universeItems` are only used to enrich sector/marketCap metadata for already-evaluated symbols, unless no bridge records are passed and caller explicitly tests legacy records).
 * - Deduplicates strictly to 1 record per symbol.
 * - Preserves separate score semantics:
 *   `aiConvictionScore`, `strategy03Priority4hScore`, `breakoutSetupScore`, `fundamentalResearchScore`.
 */
export function buildAIBreakoutStockRecords(params: {
  latestScan: Top5DiscoveryScanResponse | null;
  universeItems?: MarketUniverseEquityItem[];
  bridgeRecords?: AIStockNormalizedBridgeRecord[];
  reportsBySymbol: Record<string, CompanyResearchReport>;
  contextsBySymbol?: Record<
    string,
    {
      unifiedContext?: UnifiedIntelligenceContextSummary;
      researchBrief?: InstitutionalResearchBriefSummary;
    }
  >;
  persistedSetups?: AIBreakoutSetupRecord[];
  persistedTrades?: AIBreakoutPaperTradeRecord[];
}): AIBreakoutStockRecord[] {
  const bySymbol = new Map<string, AIBreakoutStockRecord>();
  const setupBySymbol = new Map<string, AIBreakoutSetupRecord>();
  const tradeBySymbol = new Map<string, AIBreakoutPaperTradeRecord>();
  const universeMetaBySymbol = new Map<string, MarketUniverseEquityItem>();

  for (const u of params.universeItems ?? []) {
    if (u?.symbol) {
      universeMetaBySymbol.set(u.symbol.toUpperCase(), u);
    }
  }
  for (const s of params.persistedSetups ?? []) {
    const sym = s.symbol.toUpperCase();
    if (!setupBySymbol.has(sym)) {
      setupBySymbol.set(sym, s);
    }
  }
  for (const t of params.persistedTrades ?? []) {
    const sym = t.symbol.toUpperCase();
    if (!tradeBySymbol.has(sym) || t.status === "OPEN") {
      tradeBySymbol.set(sym, t);
    }
  }

  const discoveryBySymbol = new Map<string, Top5ResearchCandidateSummary>();
  for (const cand of params.latestScan?.topPicks ?? []) {
    if (cand?.symbol) {
      discoveryBySymbol.set(cand.symbol.toUpperCase(), cand);
    }
  }

  // 1. Seed from the Full Universe Data Bridge (all 2,383+ genuinely evaluated stocks)
  for (const b of params.bridgeRecords ?? []) {
    const sym = b.symbol.toUpperCase();
    const report = params.reportsBySymbol[sym] ?? null;
    const ctx = params.contextsBySymbol?.[sym];
    const cand = discoveryBySymbol.get(sym) ?? null;
    const uMeta = universeMetaBySymbol.get(sym) ?? null;
    const persistedSetup = setupBySymbol.get(sym) ?? null;
    const persistedTrade = tradeBySymbol.get(sym) ?? null;
    const reportTech = report ? deriveBreakoutStructure(report) : null;

    // Preserve strictly separate score semantics (never map 4H Priority Score into AI Conviction)
    const aiConvictionScore =
      cand?.compositeResearchScore ??
      report?.conviction.overallScore ??
      b.aiConvictionScore ??
      null;

    const strategy03Priority4hScore = b.strategy03Priority4hScore ?? null;
    const breakoutSetupScore = b.breakoutSetupScore ?? null;
    const fundamentalResearchScore =
      b.fundamentalResearchScore ??
      cand?.businessQualityScore ??
      report?.conviction.fundamentalScore ??
      null;

    const unifiedStatus: AIStockUnifiedLifecycleStatus = persistedTrade
      ? persistedTrade.status === "OPEN"
        ? "PAPER_TRADE_ACTIVE"
        : persistedTrade.lifecycleOutcome === "EXPIRED"
        ? "EXPIRED"
        : "CLOSED"
      : persistedSetup
      ? persistedSetup.stage === "PAPER_TRADE_ACTIVE"
        ? "PAPER_TRADE_ACTIVE"
        : persistedSetup.stage === "TARGET_HIT" ||
          persistedSetup.stage === "STOP_LOSS_HIT"
        ? "CLOSED"
        : persistedSetup.stage === "SETUP_INVALIDATED"
        ? "INVALIDATED"
        : persistedSetup.stage === "EXPIRED"
        ? "EXPIRED"
        : persistedSetup.stage
      : b.unifiedLifecycleStatus;

    const setupStatus: AIBreakoutSetupStatus =
      unifiedStatus === "BREAKOUT_CONFIRMED" ||
      reportTech?.setupStatus === "CONFIRMED_BREAKOUT"
        ? "CONFIRMED_BREAKOUT"
        : unifiedStatus === "BREAKOUT_WATCH" ||
          reportTech?.setupStatus === "BREAKOUT_WATCH"
        ? "BREAKOUT_WATCH"
        : unifiedStatus === "SETUP_FORMING"
        ? "SETUP_FORMING"
        : unifiedStatus === "INVALIDATED"
        ? "INVALIDATED"
        : "RESEARCH_CANDIDATE";

    const stage = mapUnifiedStatusToLifecycleStage(
      unifiedStatus,
      persistedSetup,
      persistedTrade
    );

    const record: AIBreakoutStockRecord = {
      symbol: sym,
      companyName:
        cand?.companyName ??
        report?.companyName ??
        uMeta?.companyName ??
        b.companyName,
      exchange: cand?.exchange ?? uMeta?.exchange ?? b.exchange ?? "NSE",
      sector:
        cand?.sector ??
        report?.fundamentals.sector ??
        uMeta?.sector ??
        b.sector ??
        null,
      industry:
        cand?.industry ??
        report?.fundamentals.industry ??
        uMeta?.industry ??
        b.industry ??
        null,
      marketCapCr:
        cand?.marketCapCr ??
        report?.fundamentals.marketCapCr ??
        uMeta?.marketCapCr ??
        b.marketCapCr ??
        null,
      marketCapCategory:
        cand?.marketCapCategory ??
        uMeta?.marketCapCategory ??
        b.marketCapCategory ??
        "NSE_EQUITY",
      aiConvictionScore,
      strategy03Priority4hScore,
      breakoutSetupScore,
      fundamentalResearchScore,
      researchQualityScore: cand?.researchQualityScore ?? null,
      businessQualityScore:
        cand?.businessQualityScore ??
        report?.conviction.fundamentalScore ??
        fundamentalResearchScore,
      valuationScore: cand?.valuationAttractivenessScore ?? null,
      riskLevel: cand?.riskLevel ?? null,
      evidenceConfidence:
        cand?.evidenceConfidence ??
        report?.conviction.confidenceClassification ??
        (b.provenance.verificationStatus === "VERIFIED"
          ? "HIGH"
          : b.provenance.verificationStatus === "PARTIAL"
          ? "MODERATE"
          : "LOW"),
      researchConclusion:
        cand?.researchConclusion ??
        report?.conviction.conclusion ??
        b.fundamentalDecision ??
        b.raw4hStatus ??
        "EVALUATED",
      currentPrice: report?.technicals.ltp ?? b.currentPrice ?? null,
      changePct: report?.technicals.changePct ?? null,
      trend: report
        ? classifyTrendFromReport(report)
        : b.raw4hStatus === "BREAKOUT" || b.raw4hStatus === "READY"
        ? "BULLISH"
        : b.raw4hStatus === "INVALIDATED"
        ? "BEARISH"
        : "NEUTRAL",
      setupStatus,
      lifecycleStage: stage,
      unifiedLifecycleStatus: unifiedStatus,
      verificationStatus:
        cand?.dataProvenance.metricVerificationStatus ??
        b.provenance.verificationStatus,
      freshnessStatus:
        cand?.metricVerificationSummary?.freshnessStatus ??
        b.provenance.dataFreshness,
      staleWarnings: cand?.metricVerificationSummary?.staleWarnings ?? [],
      missingInfoCount:
        cand?.metricVerificationSummary?.missingMetricCount ??
        b.missingFields.length,
      lastUpdatedIso:
        report?.technicals.marketPublishedAt ??
        cand?.dataProvenance.retrievalTimestamp ??
        b.provenance.lastEvaluatedAtIso ??
        null,
      reportingPeriod:
        cand?.reportingPeriod ?? report?.fundamentals.reportingPeriod ?? null,
      sourceName:
        cand?.dataProvenance.sourceName ?? b.provenance.primarySource ?? null,
      sourceUrl: cand?.dataProvenance.sourceUrl ?? null,
      sourcesList: b.provenance.sources,
      supportZoneLow: b.supportZoneLow ?? reportTech?.supportZoneLow ?? null,
      supportZoneHigh: b.supportZoneHigh ?? reportTech?.supportZoneHigh ?? null,
      consolidationLow:
        b.consolidationLow ?? reportTech?.consolidationLow ?? null,
      consolidationHigh:
        b.consolidationHigh ?? reportTech?.consolidationHigh ?? null,
      consolidationRangePct: b.consolidationRangePct,
      consolidationBars4h: b.consolidationBars4h,
      consolidationDays: b.consolidationDays,
      consolidationTier: b.consolidationTier,
      orderBlockLow: b.orderBlockLow,
      orderBlockHigh: b.orderBlockHigh,
      resistanceLevel:
        b.breakoutTriggerPrice ?? reportTech?.resistanceLevel ?? null,
      breakoutLevel: b.breakoutTriggerPrice ?? reportTech?.breakoutLevel ?? null,
      invalidationLevel:
        b.invalidationPrice ?? reportTech?.invalidationLevel ?? null,
      distanceToBreakoutPct:
        b.breakoutDistancePct ?? reportTech?.distanceToBreakoutPct ?? null,
      confirmationTimeframe:
        b.confirmationTimeframe ?? reportTech?.confirmationTimeframe ?? null,
      confirmationCandleTime:
        b.confirmationCandleTimestamp ??
        reportTech?.confirmationCandleTime ??
        null,
      volumeEvidence: b.volumeEvidence ?? reportTech?.volumeEvidence ?? null,
      rvol: b.rvol,
      volumeConfirmed: b.volumeConfirmed,
      scoringReasons: b.scoringReasons,
      factorScoresSummary: b.factorScoresSummary,
      vwap: report?.technicals.vwap ?? null,
      ema20: report?.technicals.ema20 ?? null,
      entryPrice: b.entryPrice,
      suggestedStopLoss: b.suggestedStopLoss,
      manualStopLoss: b.manualStopLoss,
      aiTargetPrice: b.aiTargetPrice,
      aiTargetRationale: b.aiTargetRationale,
      aiTargetConfidence: b.aiTargetConfidence,
      estimatedRiskReward: b.estimatedRiskReward,
      removedFromWatchlist:
        unifiedStatus === "PAPER_TRADE_ACTIVE" || b.removedFromPendingWatchlist,
      setupId: persistedSetup?.setupId ?? b.setupId,
      activePaperTradeId:
        persistedTrade?.status === "OPEN"
          ? persistedTrade.tradeId
          : b.activePaperTradeId,
      exitReason: persistedTrade?.exitReason ?? b.exitReason,
      setupQuality: b.setupQuality,
      rejectionReason: persistedSetup?.rejectionReason ?? b.rejectionReason ?? null,
      discoveryCandidate: cand,
      companyReport: report,
      unifiedContext: ctx?.unifiedContext ?? null,
      researchBrief: ctx?.researchBrief ?? null,
      bridgeRecord: b,
    };

    bySymbol.set(sym, record);
  }

  // 2. Include any Top-5 Discovery picks not already in bridgeRecords
  for (const cand of params.latestScan?.topPicks ?? []) {
    const sym = cand.symbol.toUpperCase();
    if (bySymbol.has(sym)) continue;
    const report = params.reportsBySymbol[sym] ?? null;
    const ctx = params.contextsBySymbol?.[sym];
    const tech = deriveBreakoutStructure(report);
    const persistedSetup = setupBySymbol.get(sym) ?? null;
    const persistedTrade = tradeBySymbol.get(sym) ?? null;

    const baseRecord: AIBreakoutStockRecord = {
      symbol: sym,
      companyName: cand.companyName,
      exchange: cand.exchange,
      sector: cand.sector,
      industry: cand.industry,
      marketCapCr: cand.marketCapCr,
      marketCapCategory: cand.marketCapCategory,
      aiConvictionScore: cand.compositeResearchScore,
      strategy03Priority4hScore: null,
      breakoutSetupScore: null,
      fundamentalResearchScore: cand.businessQualityScore,
      researchQualityScore: cand.researchQualityScore,
      businessQualityScore: cand.businessQualityScore,
      valuationScore: cand.valuationAttractivenessScore,
      riskLevel: cand.riskLevel,
      evidenceConfidence: cand.evidenceConfidence,
      researchConclusion: cand.researchConclusion,
      currentPrice: report?.technicals.ltp ?? null,
      changePct: report?.technicals.changePct ?? null,
      trend: classifyTrendFromReport(report),
      setupStatus: tech.setupStatus,
      lifecycleStage: null,
      unifiedLifecycleStatus:
        tech.setupStatus === "CONFIRMED_BREAKOUT"
          ? "BREAKOUT_CONFIRMED"
          : tech.setupStatus === "BREAKOUT_WATCH"
          ? "BREAKOUT_WATCH"
          : "QUALIFIED",
      verificationStatus: cand.dataProvenance.metricVerificationStatus,
      freshnessStatus: cand.metricVerificationSummary?.freshnessStatus ?? "UNKNOWN",
      staleWarnings: cand.metricVerificationSummary?.staleWarnings ?? [],
      missingInfoCount:
        cand.metricVerificationSummary?.missingMetricCount ??
        cand.investmentResearchView.missingInformation.length,
      lastUpdatedIso:
        report?.technicals.marketPublishedAt ??
        cand.dataProvenance.retrievalTimestamp ??
        null,
      reportingPeriod: cand.reportingPeriod,
      sourceName: cand.dataProvenance.sourceName,
      sourceUrl: cand.dataProvenance.sourceUrl ?? null,
      sourcesList: [cand.dataProvenance.sourceName],
      supportZoneLow: tech.supportZoneLow,
      supportZoneHigh: tech.supportZoneHigh,
      consolidationLow: tech.consolidationLow,
      consolidationHigh: tech.consolidationHigh,
      resistanceLevel: tech.resistanceLevel,
      breakoutLevel: tech.breakoutLevel,
      invalidationLevel: tech.invalidationLevel,
      distanceToBreakoutPct: tech.distanceToBreakoutPct,
      confirmationTimeframe: tech.confirmationTimeframe,
      confirmationCandleTime: tech.confirmationCandleTime,
      volumeEvidence: tech.volumeEvidence,
      vwap: report?.technicals.vwap ?? null,
      ema20: report?.technicals.ema20 ?? null,
      discoveryCandidate: cand,
      companyReport: report,
      unifiedContext: ctx?.unifiedContext ?? null,
      researchBrief: ctx?.researchBrief ?? null,
    };

    baseRecord.lifecycleStage = deriveLifecycleStageForRecord(
      baseRecord,
      persistedSetup,
      persistedTrade
    );
    if (baseRecord.lifecycleStage === "PAPER_TRADE_ACTIVE") {
      baseRecord.unifiedLifecycleStatus = "PAPER_TRADE_ACTIVE";
    }
    bySymbol.set(sym, baseRecord);
  }

  // 3. Include any symbols directly researched/enriched via /api/ai/company-research
  for (const [symKey, report] of Object.entries(params.reportsBySymbol)) {
    const sym = symKey.toUpperCase();
    if (bySymbol.has(sym)) continue;
    const ctx = params.contextsBySymbol?.[sym];
    const tech = deriveBreakoutStructure(report);
    const hasMissing =
      report.dataTelemetry.feedStatus === "UNAVAILABLE" ||
      report.conviction.overallScore === null;

    const baseRecord: AIBreakoutStockRecord = {
      symbol: sym,
      companyName: report.companyName,
      exchange: "NSE",
      sector: report.fundamentals.sector,
      industry: report.fundamentals.industry,
      marketCapCr: report.fundamentals.marketCapCr,
      marketCapCategory: "NSE_EQUITY",
      aiConvictionScore: report.conviction.overallScore,
      strategy03Priority4hScore: null,
      breakoutSetupScore: report.conviction.technical4HObVwapScore,
      fundamentalResearchScore: report.conviction.fundamentalScore,
      researchQualityScore: null,
      businessQualityScore: report.conviction.fundamentalScore,
      valuationScore: null,
      riskLevel: null,
      evidenceConfidence: report.conviction.confidenceClassification,
      researchConclusion: report.conviction.conclusion,
      currentPrice: report.technicals.ltp,
      changePct: report.technicals.changePct,
      trend: classifyTrendFromReport(report),
      setupStatus: tech.setupStatus,
      lifecycleStage: null,
      unifiedLifecycleStatus:
        tech.setupStatus === "CONFIRMED_BREAKOUT"
          ? "BREAKOUT_CONFIRMED"
          : tech.setupStatus === "BREAKOUT_WATCH"
          ? "BREAKOUT_WATCH"
          : "QUALIFIED",
      verificationStatus:
        report.dataTelemetry.feedStatus === "LIVE DATA"
          ? "VERIFIED"
          : report.dataTelemetry.feedStatus === "PARTIAL LIVE DATA"
          ? "PARTIAL"
          : "MISSING",
      freshnessStatus:
        report.dataTelemetry.feedStatus === "CACHED DATA" ? "STALE" : "FRESH",
      staleWarnings: report.riskWarnings,
      missingInfoCount: hasMissing ? 1 : 0,
      lastUpdatedIso: report.technicals.marketPublishedAt ?? null,
      reportingPeriod: report.fundamentals.reportingPeriod ?? null,
      sourceName: report.dataTelemetry.fundamentalsSource,
      sourceUrl: null,
      sourcesList: [report.dataTelemetry.fundamentalsSource],
      supportZoneLow: tech.supportZoneLow,
      supportZoneHigh: tech.supportZoneHigh,
      consolidationLow: tech.consolidationLow,
      consolidationHigh: tech.consolidationHigh,
      resistanceLevel: tech.resistanceLevel,
      breakoutLevel: tech.breakoutLevel,
      invalidationLevel: tech.invalidationLevel,
      distanceToBreakoutPct: tech.distanceToBreakoutPct,
      confirmationTimeframe: tech.confirmationTimeframe,
      confirmationCandleTime: tech.confirmationCandleTime,
      volumeEvidence: tech.volumeEvidence,
      vwap: report.technicals.vwap,
      ema20: report.technicals.ema20,
      discoveryCandidate: null,
      companyReport: report,
      unifiedContext: ctx?.unifiedContext ?? null,
      researchBrief: ctx?.researchBrief ?? null,
    };

    baseRecord.lifecycleStage = deriveLifecycleStageForRecord(
      baseRecord,
      setupBySymbol.get(sym),
      tradeBySymbol.get(sym)
    );
    bySymbol.set(sym, baseRecord);
  }

  return Array.from(bySymbol.values());
}

/**
 * Builds the Single Unified AI Breakout Pipeline List (1 deduplicated lifecycle record per symbol).
 * Guarantees:
 * - Zero fabricated stocks.
 * - Deduplicated by symbol: a stock never appears as duplicate rows across lifecycle stages; its stage updates in place.
 * - Preserves separate score semantics (`aiConvictionScore`, `strategy03Priority4hScore`, `breakoutSetupScore`, `fundamentalResearchScore`).
 * - When a paper trade opens, its stage becomes PAPER_TRADE_ACTIVE and it is automatically excluded from Setup Forming / Breakout Watch / Breakout Confirmed pending watchlists.
 */
export function buildUnifiedAIBreakoutPipelineRows(params: {
  stockRecords: AIBreakoutStockRecord[];
  persistedSetups: AIBreakoutSetupRecord[];
  persistedTrades: AIBreakoutPaperTradeRecord[];
}): AIBreakoutPipelineRow[] {
  const bySymbol = new Map<string, AIBreakoutPipelineRow>();
  const stockBySymbol = new Map<string, AIBreakoutStockRecord>();
  const tradeBySymbol = new Map<string, AIBreakoutPaperTradeRecord>();

  for (const r of params.stockRecords) {
    stockBySymbol.set(r.symbol.toUpperCase(), r);
  }
  for (const t of params.persistedTrades) {
    const sym = t.symbol.toUpperCase();
    if (!tradeBySymbol.has(sym) || t.status === "OPEN") {
      tradeBySymbol.set(sym, t);
    }
  }

  // 1. Seed from durable backend setups (authoritative 85+ paper lifecycle records)
  for (const s of params.persistedSetups) {
    const sym = s.symbol.toUpperCase();
    if (bySymbol.has(sym)) continue;
    const stock = stockBySymbol.get(sym) ?? null;
    const trade = tradeBySymbol.get(sym) ?? null;

    const stage: AIBreakoutLifecycleStage = trade
      ? trade.status === "OPEN"
        ? "PAPER_TRADE_ACTIVE"
        : trade.lifecycleOutcome === "TARGET_HIT"
        ? "TARGET_HIT"
        : trade.lifecycleOutcome === "STOP_LOSS_HIT"
        ? "STOP_LOSS_HIT"
        : trade.lifecycleOutcome === "EXPIRED"
        ? "EXPIRED"
        : (trade.realizedPnlInr ?? 0) >= 0
        ? "TARGET_HIT"
        : "STOP_LOSS_HIT"
      : s.stage;

    const unifiedLifecycleStatus: AIStockUnifiedLifecycleStatus =
      stage === "PAPER_TRADE_ACTIVE"
        ? "PAPER_TRADE_ACTIVE"
        : stage === "TARGET_HIT" || stage === "STOP_LOSS_HIT"
        ? "CLOSED"
        : stage === "SETUP_INVALIDATED"
        ? "INVALIDATED"
        : stage === "EXPIRED"
        ? "EXPIRED"
        : stage;

    bySymbol.set(sym, {
      symbol: sym,
      companyName: s.companyName,
      exchange: s.exchange,
      sector: s.sector,
      aiConvictionScore: s.aiConvictionScore,
      strategy03Priority4hScore: stock?.strategy03Priority4hScore ?? null,
      breakoutSetupScore: stock?.breakoutSetupScore ?? null,
      fundamentalResearchScore: stock?.fundamentalResearchScore ?? null,
      lifecycleStage: stage,
      unifiedLifecycleStatus,
      currentPrice: trade?.currentPrice ?? s.currentPrice ?? stock?.currentPrice ?? null,
      consolidationLow: s.consolidationLow,
      consolidationHigh: s.consolidationHigh,
      supportZoneLow: s.supportZoneLow,
      supportZoneHigh: s.supportZoneHigh,
      breakoutTriggerPrice: s.breakoutTriggerPrice,
      breakoutDistancePct: stock?.distanceToBreakoutPct ?? null,
      breakoutConfirmed: s.breakoutConfirmed,
      confirmationCandleTimestamp: s.confirmationCandleTimestamp,
      confirmationCandleCompleted: s.confirmationCandleCompleted,
      volumeConfirmed: s.volumeConfirmed,
      volumeEvidence: s.volumeEvidence,
      entryPrice: trade?.entryPrice ?? s.entryPrice,
      aiTargetPrice: trade?.aiTargetPrice ?? s.aiTargetPrice,
      aiTargetRationale: trade?.aiTargetRationale ?? s.aiTargetRationale,
      aiTargetConfidence: trade?.aiTargetConfidence ?? s.aiTargetConfidence,
      aiTargetRecalculatedAt: trade?.aiTargetRecalculatedAt ?? s.aiTargetRecalculatedAt,
      suggestedStopLoss: trade?.suggestedStopLoss ?? s.suggestedStopLoss,
      manualStopLoss: trade?.manualStopLoss ?? s.manualStopLoss,
      manualStopLossApproved: Boolean(trade) || s.manualStopLossApproved,
      estimatedQuantity: trade?.quantity ?? s.estimatedQuantity,
      estimatedRiskInr: trade?.riskAmountInr ?? s.estimatedRiskInr,
      estimatedRiskPct: trade?.riskPct ?? s.estimatedRiskPct,
      estimatedRewardInr: trade?.rewardAmountInr ?? s.estimatedRewardInr,
      estimatedRiskReward: trade?.riskRewardRatio ?? s.estimatedRiskReward,
      expectedDurationDays: trade?.expectedDuration ?? s.expectedDurationDays,
      invalidationPrice: s.invalidationPrice,
      invalidationReason: s.invalidationReason,
      removedFromWatchlist: stage === "PAPER_TRADE_ACTIVE" || s.removedFromWatchlist,
      setupId: s.setupId,
      activePaperTradeId: trade?.status === "OPEN" ? trade.tradeId : s.activePaperTradeId,
      exitReason: trade?.exitReason ?? null,
      setupQuality: stock?.setupQuality,
      rejectionReason: s.rejectionReason ?? stock?.rejectionReason ?? null,
      lastUpdatedIso: trade?.updatedAt ?? s.updatedAt,
      primarySource: stock?.sourceName ?? "AI Breakout Paper Lifecycle Ledger",
      stockRecord: stock,
    });
  }

  // 2. Include all genuinely evaluated stock records into the unified 1-record-per-symbol lifecycle tracking
  for (const r of params.stockRecords) {
    const sym = r.symbol.toUpperCase();
    if (bySymbol.has(sym)) continue;
    const trade = tradeBySymbol.get(sym) ?? null;

    const unifiedStatus: AIStockUnifiedLifecycleStatus = trade
      ? trade.status === "OPEN"
        ? "PAPER_TRADE_ACTIVE"
        : trade.lifecycleOutcome === "EXPIRED"
        ? "EXPIRED"
        : "CLOSED"
      : r.unifiedLifecycleStatus ?? "QUALIFIED";

    const stage = mapUnifiedStatusToLifecycleStage(unifiedStatus, null, trade);

    const refEntry = r.entryPrice ?? r.breakoutLevel ?? r.currentPrice;
    const suggestedSl =
      r.suggestedStopLoss ??
      r.invalidationLevel ??
      r.supportZoneLow ??
      r.consolidationLow ??
      (refEntry !== null && refEntry > 0 ? Number((refEntry * 0.968).toFixed(2)) : null);

    const tpCalc =
      r.aiTargetPrice !== undefined && r.aiTargetPrice !== null
        ? null
        : refEntry !== null &&
          suggestedSl !== null &&
          refEntry > 0 &&
          suggestedSl > 0 &&
          suggestedSl < refEntry
        ? calculateAITargetPrice({
            entryPrice: refEntry,
            stopLossPrice: suggestedSl,
            consolidationLow: r.consolidationLow,
            consolidationHigh: r.consolidationHigh,
            supportZoneLow: r.supportZoneLow,
          })
        : null;

    bySymbol.set(sym, {
      symbol: sym,
      companyName: r.companyName,
      exchange: r.exchange,
      sector: r.sector,
      aiConvictionScore: r.aiConvictionScore,
      strategy03Priority4hScore: r.strategy03Priority4hScore ?? null,
      breakoutSetupScore: r.breakoutSetupScore ?? null,
      fundamentalResearchScore: r.fundamentalResearchScore ?? null,
      lifecycleStage: stage,
      unifiedLifecycleStatus: unifiedStatus,
      currentPrice: r.currentPrice,
      consolidationLow: r.consolidationLow,
      consolidationHigh: r.consolidationHigh,
      supportZoneLow: r.supportZoneLow,
      supportZoneHigh: r.supportZoneHigh,
      breakoutTriggerPrice: r.breakoutLevel,
      breakoutDistancePct: r.distanceToBreakoutPct,
      breakoutConfirmed:
        unifiedStatus === "BREAKOUT_CONFIRMED" ||
        r.setupStatus === "CONFIRMED_BREAKOUT",
      confirmationCandleTimestamp: r.confirmationCandleTime,
      confirmationCandleCompleted: Boolean(r.confirmationCandleTime),
      volumeConfirmed:
        Boolean(r.volumeConfirmed) ||
        unifiedStatus === "BREAKOUT_CONFIRMED" ||
        r.setupStatus === "CONFIRMED_BREAKOUT",
      volumeEvidence: r.volumeEvidence,
      entryPrice:
        unifiedStatus === "BREAKOUT_CONFIRMED" ||
        unifiedStatus === "PAPER_TRADE_ACTIVE"
          ? r.entryPrice ?? r.currentPrice
          : null,
      aiTargetPrice: r.aiTargetPrice ?? tpCalc?.targetPrice ?? null,
      aiTargetRationale: r.aiTargetRationale ?? tpCalc?.targetRationale ?? null,
      aiTargetConfidence: r.aiTargetConfidence ?? tpCalc?.targetConfidence ?? null,
      aiTargetRecalculatedAt: tpCalc?.recalculatedAtIso ?? null,
      suggestedStopLoss: suggestedSl,
      manualStopLoss: r.manualStopLoss ?? null,
      manualStopLossApproved: Boolean(r.manualStopLoss),
      estimatedQuantity:
        refEntry !== null && refEntry > 0
          ? Math.max(1, Math.floor(100_000 / refEntry))
          : null,
      estimatedRiskInr: null,
      estimatedRiskPct: null,
      estimatedRewardInr: null,
      estimatedRiskReward: r.estimatedRiskReward ?? tpCalc?.riskRewardRatio ?? null,
      expectedDurationDays: "5–15 Trading Days (4H Swing Breakout)",
      invalidationPrice: r.invalidationLevel,
      invalidationReason: null,
      removedFromWatchlist:
        unifiedStatus === "PAPER_TRADE_ACTIVE" || Boolean(r.removedFromWatchlist),
      setupId: r.setupId ?? null,
      activePaperTradeId: r.activePaperTradeId ?? null,
      exitReason: r.exitReason ?? null,
      setupQuality: r.setupQuality,
      rejectionReason: r.rejectionReason ?? null,
      lastUpdatedIso: r.lastUpdatedIso,
      primarySource: r.sourceName,
      stockRecord: r,
    });
  }

  return Array.from(bySymbol.values()).sort((a, b) => {
    if ((b.aiConvictionScore ?? -1) !== (a.aiConvictionScore ?? -1)) {
      return (b.aiConvictionScore ?? -1) - (a.aiConvictionScore ?? -1);
    }
    if ((b.strategy03Priority4hScore ?? -1) !== (a.strategy03Priority4hScore ?? -1)) {
      return (b.strategy03Priority4hScore ?? -1) - (a.strategy03Priority4hScore ?? -1);
    }
    if ((b.fundamentalResearchScore ?? -1) !== (a.fundamentalResearchScore ?? -1)) {
      return (b.fundamentalResearchScore ?? -1) - (a.fundamentalResearchScore ?? -1);
    }
    return a.symbol.localeCompare(b.symbol);
  });
}

export function filterPipelineRowsByStage(
  rows: AIBreakoutPipelineRow[],
  filter: AIBreakoutPipelineStageFilter
): AIBreakoutPipelineRow[] {
  return rows.filter((r) => {
    switch (filter) {
      case "ALL_EVALUATED":
        return true;
      case "ALL_85_CANDIDATES":
        return r.aiConvictionScore !== null && r.aiConvictionScore >= 85;
      case "PRIORITY_4H_85":
        return (
          r.strategy03Priority4hScore !== null &&
          r.strategy03Priority4hScore >= 85 &&
          !r.removedFromWatchlist
        );
      case "SETUP_FORMING":
        return (
          (r.unifiedLifecycleStatus === "SETUP_FORMING" ||
            r.lifecycleStage === "SETUP_FORMING") &&
          !r.removedFromWatchlist
        );
      case "BREAKOUT_WATCH":
        return (
          (r.unifiedLifecycleStatus === "BREAKOUT_WATCH" ||
            r.lifecycleStage === "BREAKOUT_WATCH") &&
          !r.removedFromWatchlist
        );
      case "BREAKOUT_CONFIRMED":
        return (
          (r.unifiedLifecycleStatus === "BREAKOUT_CONFIRMED" ||
            r.lifecycleStage === "BREAKOUT_CONFIRMED") &&
          !r.removedFromWatchlist
        );
      case "PAPER_TRADE_PENDING":
        return (
          (r.unifiedLifecycleStatus === "PAPER_TRADE_PENDING" ||
            r.lifecycleStage === "PAPER_TRADE_PENDING") &&
          !r.removedFromWatchlist
        );
      case "PAPER_TRADE_ACTIVE":
        return (
          r.unifiedLifecycleStatus === "PAPER_TRADE_ACTIVE" ||
          r.lifecycleStage === "PAPER_TRADE_ACTIVE"
        );
      case "CLOSED":
        return (
          r.unifiedLifecycleStatus === "CLOSED" ||
          r.lifecycleStage === "TARGET_HIT" ||
          r.lifecycleStage === "STOP_LOSS_HIT" ||
          r.lifecycleStage === "EXPIRED"
        );
      case "INVALIDATED":
        return (
          r.unifiedLifecycleStatus === "INVALIDATED" ||
          r.lifecycleStage === "SETUP_INVALIDATED"
        );
      case "WAIT_INSUFFICIENT_DATA":
        return r.unifiedLifecycleStatus === "WAIT_INSUFFICIENT_DATA";
      default:
        return true;
    }
  });
}

/**
 * Genuine AI Conviction >= 85 filter ONLY (never mixes Strategy 03 4H Priority Score).
 * Also excludes stale or unverified stocks so actionable AI 85+ lists never include stale/unverified candidates.
 */
export function filterConviction85Plus(
  records: AIBreakoutStockRecord[]
): AIBreakoutStockRecord[] {
  return records
    .filter(
      (r) =>
        r.aiConvictionScore !== null &&
        r.aiConvictionScore >= 85 &&
        r.freshnessStatus !== "STALE" &&
        r.freshnessStatus !== "MISSING" &&
        r.verificationStatus !== "UNVERIFIED" &&
        r.verificationStatus !== "MISSING" &&
        r.verificationStatus !== "CONFLICTED" &&
        r.lifecycleStage !== "PAPER_TRADE_ACTIVE" &&
        r.unifiedLifecycleStatus !== "PAPER_TRADE_ACTIVE"
    )
    .sort((a, b) => (b.aiConvictionScore ?? 0) - (a.aiConvictionScore ?? 0));
}

/**
 * Separately labeled Strategy 03 4H Priority Score >= 85 filter (Requirement 2).
 */
export function filterPriority4h85Plus(
  records: AIBreakoutStockRecord[]
): AIBreakoutStockRecord[] {
  return records
    .filter(
      (r) =>
        r.strategy03Priority4hScore !== null &&
        r.strategy03Priority4hScore >= 85 &&
        r.lifecycleStage !== "PAPER_TRADE_ACTIVE" &&
        r.unifiedLifecycleStatus !== "PAPER_TRADE_ACTIVE"
    )
    .sort(
      (a, b) =>
        (b.strategy03Priority4hScore ?? 0) - (a.strategy03Priority4hScore ?? 0)
    );
}

export function filterSetupForming(
  records: AIBreakoutStockRecord[]
): AIBreakoutStockRecord[] {
  return records.filter(
    (r) =>
      (r.unifiedLifecycleStatus === "SETUP_FORMING" ||
        r.setupStatus === "SETUP_FORMING") &&
      r.lifecycleStage !== "PAPER_TRADE_ACTIVE" &&
      r.unifiedLifecycleStatus !== "PAPER_TRADE_ACTIVE" &&
      !r.removedFromWatchlist
  );
}

export type BreakoutWatchAuditQualityCategory =
  | "HIGH_QUALITY"
  | "WATCH"
  | "WEAK_SETUP"
  | "STALE"
  | "UNVERIFIED";

export interface BreakoutWatchQualityCategorization {
  symbol: string;
  category: BreakoutWatchAuditQualityCategory;
  freshnessStatus: AIBreakoutStockRecord["freshnessStatus"];
  verificationStatus: AIBreakoutStockRecord["verificationStatus"];
  consolidationTier: string | null;
  consolidationRangePct: number | null;
  rvol: number | null;
  volumeConfirmed: boolean;
  hasOrderBlock: boolean;
  strategy03Priority4hScore: number | null;
  fundamentalResearchScore: number | null;
  aiConvictionScore: number | null;
  falseBreakoutRisk: "LOW" | "MODERATE" | "HIGH";
  auditReasons: string[];
}

/**
 * Phase 6 — Categorizes a BREAKOUT_WATCH candidate into:
 * - STALE: freshnessStatus === "STALE" or "MISSING"
 * - UNVERIFIED: verificationStatus === "UNVERIFIED" or "MISSING" or "CONFLICTED"
 * - HIGH_QUALITY: FRESH + (VERIFIED | PARTIAL) + tight consolidation (<= 5.0% range) + RVOL >= 1.15x + valid 4H Order Block + 4H Priority >= 85
 * - WATCH: FRESH + (VERIFIED | PARTIAL) + valid consolidation (<= 6.5% range) + RVOL >= 1.15x
 * - WEAK_SETUP: FRESH + (VERIFIED | PARTIAL) with wide range (> 6.5%), EXTENDED_BASE, or weak RVOL (< 1.15x)
 *
 * Never forces stocks into HIGH_QUALITY.
 */
export function categorizeBreakoutWatchCandidate(
  record: AIBreakoutStockRecord
): BreakoutWatchQualityCategorization {
  const reasons: string[] = [];
  const rangePct = record.consolidationRangePct ?? null;
  const rvol = record.rvol ?? null;
  const volConfirmed = Boolean(record.volumeConfirmed) || (rvol !== null && rvol >= 1.15);
  const hasOb =
    record.orderBlockLow !== null &&
    record.orderBlockLow !== undefined &&
    record.orderBlockHigh !== null &&
    record.orderBlockHigh !== undefined;
  const tier = record.consolidationTier ?? null;
  const pScore = record.strategy03Priority4hScore ?? null;

  if (record.freshnessStatus === "STALE" || record.freshnessStatus === "MISSING") {
    reasons.push(`Data freshness is ${record.freshnessStatus}`);
    return {
      symbol: record.symbol,
      category: "STALE",
      freshnessStatus: record.freshnessStatus,
      verificationStatus: record.verificationStatus,
      consolidationTier: tier,
      consolidationRangePct: rangePct,
      rvol,
      volumeConfirmed: volConfirmed,
      hasOrderBlock: hasOb,
      strategy03Priority4hScore: pScore,
      fundamentalResearchScore: record.fundamentalResearchScore,
      aiConvictionScore: record.aiConvictionScore,
      falseBreakoutRisk: "HIGH",
      auditReasons: reasons,
    };
  }

  if (
    record.verificationStatus === "UNVERIFIED" ||
    record.verificationStatus === "MISSING" ||
    record.verificationStatus === "CONFLICTED"
  ) {
    reasons.push(
      `Verification status is ${record.verificationStatus} (4H technical scan only; lacks independent fundamental/shadow verification)`
    );
    return {
      symbol: record.symbol,
      category: "UNVERIFIED",
      freshnessStatus: record.freshnessStatus,
      verificationStatus: record.verificationStatus,
      consolidationTier: tier,
      consolidationRangePct: rangePct,
      rvol,
      volumeConfirmed: volConfirmed,
      hasOrderBlock: hasOb,
      strategy03Priority4hScore: pScore,
      fundamentalResearchScore: record.fundamentalResearchScore,
      aiConvictionScore: record.aiConvictionScore,
      falseBreakoutRisk:
        !volConfirmed || (rangePct !== null && rangePct > 6.5) ? "HIGH" : "MODERATE",
      auditReasons: reasons,
    };
  }

  const isTightBase =
    (tier === "SHORT_HIGH_QUALITY" || tier === "MEDIUM_CLEAN") &&
    rangePct !== null &&
    rangePct <= 5.0;

  if (
    isTightBase &&
    volConfirmed &&
    hasOb &&
    pScore !== null &&
    pScore >= 85
  ) {
    reasons.push(
      `FRESH + ${record.verificationStatus}, tight ${tier} base (${rangePct}%), RVOL ${rvol ?? "N/A"}x, valid 4H Bullish OB, 4H Priority ${pScore}/100`
    );
    return {
      symbol: record.symbol,
      category: "HIGH_QUALITY",
      freshnessStatus: record.freshnessStatus,
      verificationStatus: record.verificationStatus,
      consolidationTier: tier,
      consolidationRangePct: rangePct,
      rvol,
      volumeConfirmed: volConfirmed,
      hasOrderBlock: hasOb,
      strategy03Priority4hScore: pScore,
      fundamentalResearchScore: record.fundamentalResearchScore,
      aiConvictionScore: record.aiConvictionScore,
      falseBreakoutRisk: "LOW",
      auditReasons: reasons,
    };
  }

  if (
    tier !== "EXTENDED_BASE" &&
    tier !== "NONE" &&
    rangePct !== null &&
    rangePct <= 6.5 &&
    volConfirmed &&
    hasOb
  ) {
    reasons.push(
      `FRESH + ${record.verificationStatus}, ${tier} base (${rangePct}%), RVOL ${rvol ?? "N/A"}x, valid 4H Bullish OB`
    );
    return {
      symbol: record.symbol,
      category: "WATCH",
      freshnessStatus: record.freshnessStatus,
      verificationStatus: record.verificationStatus,
      consolidationTier: tier,
      consolidationRangePct: rangePct,
      rvol,
      volumeConfirmed: volConfirmed,
      hasOrderBlock: hasOb,
      strategy03Priority4hScore: pScore,
      fundamentalResearchScore: record.fundamentalResearchScore,
      aiConvictionScore: record.aiConvictionScore,
      falseBreakoutRisk: "MODERATE",
      auditReasons: reasons,
    };
  }

  if (tier === "EXTENDED_BASE") {
    reasons.push(`Extended base duration (${record.consolidationBars4h ?? 0} bars / ${rangePct ?? "N/A"}% range)`);
  }
  if (!volConfirmed) {
    reasons.push(`Weak impulse volume (RVOL ${rvol ?? "N/A"}x < 1.15x)`);
  }
  if (rangePct !== null && rangePct > 6.5) {
    reasons.push(`Wide consolidation range (${rangePct}% > 6.5%)`);
  }
  if (!hasOb) {
    reasons.push("Missing 4H Bullish Order Block");
  }

  return {
    symbol: record.symbol,
    category: "WEAK_SETUP",
    freshnessStatus: record.freshnessStatus,
    verificationStatus: record.verificationStatus,
    consolidationTier: tier,
    consolidationRangePct: rangePct,
    rvol,
    volumeConfirmed: volConfirmed,
    hasOrderBlock: hasOb,
    strategy03Priority4hScore: pScore,
    fundamentalResearchScore: record.fundamentalResearchScore,
    aiConvictionScore: record.aiConvictionScore,
    falseBreakoutRisk: "HIGH",
    auditReasons: reasons,
  };
}

export function filterBreakoutWatch(
  records: AIBreakoutStockRecord[]
): AIBreakoutStockRecord[] {
  return records.filter(
    (r) =>
      (r.setupStatus === "BREAKOUT_WATCH" ||
        r.unifiedLifecycleStatus === "BREAKOUT_WATCH") &&
      r.lifecycleStage !== "PAPER_TRADE_ACTIVE" &&
      r.unifiedLifecycleStatus !== "PAPER_TRADE_ACTIVE" &&
      !r.removedFromWatchlist
  );
}

export function filterConfirmedBreakouts(
  records: AIBreakoutStockRecord[]
): AIBreakoutStockRecord[] {
  return records.filter(
    (r) =>
      (r.setupStatus === "CONFIRMED_BREAKOUT" ||
        r.unifiedLifecycleStatus === "BREAKOUT_CONFIRMED") &&
      r.confirmationCandleTime !== null &&
      r.breakoutLevel !== null &&
      r.lifecycleStage !== "PAPER_TRADE_ACTIVE" &&
      r.unifiedLifecycleStatus !== "PAPER_TRADE_ACTIVE" &&
      !r.removedFromWatchlist
  );
}

export type {
  AIBreakoutRejectionReasonCode,
  AIBreakoutSetupQualityCategory,
  AIStockNormalizedBridgeRecord,
  AIStockUnifiedLifecycleStatus,
  AIStocksDatasetSummaryCounts,
};
