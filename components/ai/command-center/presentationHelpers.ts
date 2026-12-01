import type {
  AgentExecutionSummary,
  OrchestratedStructuredResponse,
  UnifiedContextEvidenceReference,
  UnifiedIntelligenceContextSummary,
} from "./types";

const METRIC_LABEL_MAP: Record<string, string> = {
  roe: "Return on Equity (ROE)",
  return_on_equity: "Return on Equity (ROE)",
  roce: "Return on Capital Employed (ROCE)",
  return_on_capital_employed: "Return on Capital Employed (ROCE)",
  debt_to_equity: "Debt-to-Equity Ratio",
  debt_equity: "Debt-to-Equity Ratio",
  total_debt: "Total Debt",
  revenue: "Revenue",
  quarterly_revenue: "Quarterly Revenue",
  quarterly_revenue_growth: "Quarterly Revenue Growth",
  revenue_growth: "Revenue Growth",
  net_profit: "Net Profit",
  ebitda: "EBITDA",
  ebitda_margin: "EBITDA Margin",
  eps: "Earnings Per Share (EPS)",
  operating_cash_flow: "Operating Cash Flow",
  free_cash_flow: "Free Cash Flow",
  promoter_holding: "Promoter Holding",
  promoter_pledge: "Promoter Pledge",
  fii_dii_net_flow: "FII/DII Cash Market Net Flow",
  fii_net_flow: "FII Cash Market Net Flow",
  dii_net_flow: "DII Cash Market Net Flow",
  fii_holding: "FII Holding",
  dii_holding: "DII Holding",
  pe_ratio: "Price-to-Earnings (P/E) Ratio",
  pb_ratio: "Price-to-Book (P/B) Ratio",
  market_cap: "Market Capitalization",
  india_vix: "India VIX",
  nifty_50: "NIFTY 50 Index",
};

const AGENT_DISPLAY_NAMES: Record<string, string> = {
  company_research: "Company Research",
  market_intelligence: "Market Intelligence",
  institutional_intelligence: "Institutional Intelligence",
  news_macro: "News & Macro",
  portfolio_intelligence: "Portfolio Intelligence",
  options_intelligence: "Options Intelligence",
  risk_intelligence: "Risk Intelligence",
  response_synthesizer: "Research Synthesis",
};

const SOURCE_CLASSIFICATION_LABELS: Record<string, string> = {
  VERIFIED_FINANCIAL_PROVIDER: "Recognized Financial Data Provider",
  OFFICIAL_EXCHANGE: "Official Exchange / Regulatory Filing",
  MARKET_DATA_PROVIDER: "Market Data Feed",
  NEWS_AGGREGATOR: "News & Macro Feed",
  UNVERIFIED_WEB: "Unverified External Source",
};

export function formatAgentDisplayName(agentId: string): string {
  const key = agentId.trim().toLowerCase();
  if (AGENT_DISPLAY_NAMES[key]) return AGENT_DISPLAY_NAMES[key];
  return formatMetricLabel(agentId);
}

export function formatProviderClassificationLabel(
  classification: string | null | undefined,
  fallbackTier?: string
): string {
  const raw = (classification || fallbackTier || "").trim();
  if (!raw) return "External Data Source";
  if (SOURCE_CLASSIFICATION_LABELS[raw]) return SOURCE_CLASSIFICATION_LABELS[raw];
  return formatMetricLabel(raw);
}

export function formatMetricLabel(rawClaim: string): string {
  const trimmed = rawClaim.trim();
  if (!trimmed) return "Financial Evidence";
  const normalized = trimmed
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (METRIC_LABEL_MAP[normalized]) {
    return METRIC_LABEL_MAP[normalized];
  }
  // If already contains spaces and mixed case, strip any raw ev_ IDs and return
  if (trimmed.includes(" ") && /[A-Z]/.test(trimmed)) {
    return stripEvidenceIdsFromText(trimmed);
  }
  return trimmed
    .replace(/[_-]+/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

/**
 * Removes raw internal evidence IDs such as [ev_c18fa51f409e] or ev_20a9727598cc
 * from any user-facing prose without altering underlying evidence records.
 */
export function stripEvidenceIdsFromText(text: string): string {
  if (!text) return "";
  return text
    .replace(/\[\s*ev_[a-zA-Z0-9_-]+\s*\]/g, "")
    .replace(/\(\s*ev_[a-zA-Z0-9_-]+(?:\s*,\s*ev_[a-zA-Z0-9_-]+)*\s*\)/g, "")
    .replace(/\bev_[a-zA-Z0-9_-]+\b/g, "")
    .replace(/\s{2,}/g, " ")
    .replace(/\s+([,.;:])/g, "$1")
    .trim();
}

export function buildEvidenceLabelMap(
  context?: UnifiedIntelligenceContextSummary | null
): Map<string, string> {
  const map = new Map<string, string>();
  if (!context) return map;

  for (const ref of context.evidenceReferences ?? []) {
    if (ref.evidenceId && ref.claim) {
      map.set(ref.evidenceId, formatMetricLabel(ref.claim));
    }
  }
  for (const b of context.crossAgentSynthesis?.evidenceMatrix.bullishEvidence ?? []) {
    if (b.evidenceId && b.claim && !map.has(b.evidenceId)) {
      map.set(b.evidenceId, formatMetricLabel(b.claim));
    }
  }
  for (const b of context.crossAgentSynthesis?.evidenceMatrix.bearishEvidence ?? []) {
    if (b.evidenceId && b.claim && !map.has(b.evidenceId)) {
      map.set(b.evidenceId, formatMetricLabel(b.claim));
    }
  }
  for (const n of context.crossAgentSynthesis?.evidenceMatrix.neutralEvidence ?? []) {
    if (n.evidenceId && n.claim && !map.has(n.evidenceId)) {
      map.set(n.evidenceId, formatMetricLabel(n.claim));
    }
  }
  return map;
}

export function resolveEvidenceLabels(
  evidenceIds: string[],
  labelMap: Map<string, string>
): string[] {
  const seen = new Set<string>();
  const labels: string[] = [];
  for (const id of evidenceIds) {
    const label = labelMap.get(id);
    if (label && !seen.has(label)) {
      seen.add(label);
      labels.push(label);
    }
  }
  return labels;
}

export function sanitizeUserFacingError(
  error?: string | null,
  status?: string | null
): string {
  const combined = `${status ?? ""} ${error ?? ""}`.toLowerCase();
  if (
    combined.includes("429") ||
    combined.includes("rate_limit") ||
    combined.includes("rate limit") ||
    combined.includes("quota")
  ) {
    return "AI provider temporarily rate-limited";
  }
  if (combined.includes("timeout") || combined.includes("timed_out") || combined.includes("deadline")) {
    return "AI provider request timed out";
  }
  if (combined.includes("no_data") || combined.includes("no data")) {
    return "No data returned for this module";
  }
  if (
    combined.includes("failed") ||
    combined.includes("error") ||
    combined.includes("unavailable") ||
    combined.includes("econn") ||
    combined.includes("http") ||
    combined.includes("stack")
  ) {
    return "AI provider temporarily unavailable";
  }
  return "Partial research available";
}

export interface SynthesisPresentationStatus {
  label: string;
  isPartialOrDeterministic: boolean;
  warningMessage: string | null;
}

export function resolveSynthesisPresentationStatus(params: {
  unifiedContext?: UnifiedIntelligenceContextSummary | null;
  agentExecutions?: AgentExecutionSummary[] | null;
  structuredResponse?: OrchestratedStructuredResponse | null;
}): SynthesisPresentationStatus {
  const { unifiedContext, agentExecutions, structuredResponse } = params;

  const ctxAgents = unifiedContext?.agentExecutions ?? [];
  const hasDeterministicCtx = ctxAgents.some(
    (a) => a.generationMode === "DETERMINISTIC"
  );
  const hasFailedOrLimitedCtx = ctxAgents.some(
    (a) =>
      a.executionStatus === "RATE_LIMITED" ||
      a.executionStatus === "TIMEOUT" ||
      a.executionStatus === "PROVIDER_ERROR" ||
      a.executionStatus === "NO_DATA"
  );
  const hasPartialCtx =
    unifiedContext?.contextStatus === "PARTIAL" ||
    unifiedContext?.contextStatus === "INSUFFICIENT_DATA" ||
    ctxAgents.some((a) => a.executionStatus === "PARTIAL");

  const hasFailedExec = (agentExecutions ?? []).some(
    (e) => e.status !== "SUCCEEDED"
  );
  const hasPartialFailures =
    (structuredResponse?.partialFailures?.length ?? 0) > 0;
  if (
    hasDeterministicCtx ||
    hasFailedOrLimitedCtx ||
    hasFailedExec ||
    hasPartialFailures
  ) {
    return {
      label: "PARTIAL — DETERMINISTIC ASSESSMENT",
      isPartialOrDeterministic: true,
      warningMessage:
        "AI synthesis or one or more specialist providers were temporarily unavailable or rate-limited. This assessment is derived deterministically from collected evidence and is not a complete AI-synthesized report.",
    };
  }

  if (hasPartialCtx) {
    return {
      label: "PARTIAL — EVIDENCE ASSESSMENT",
      isPartialOrDeterministic: true,
      warningMessage:
        "Partial research available. Review missing information and data freshness before relying on these findings.",
    };
  }

  return {
    label: "AI-SYNTHESIZED ASSESSMENT",
    isPartialOrDeterministic: false,
    warningMessage: null,
  };
}

export interface ReconciledFreshness {
  freshCount: number;
  agingCount: number;
  staleCount: number;
  expiredCount: number;
  unknownCount: number;
  reconciledTotal: number;
}

export function getReconciledFreshness(
  context: UnifiedIntelligenceContextSummary
): ReconciledFreshness {
  const fs = context.freshnessSummary;
  const freshCount = fs?.freshCount ?? 0;
  const agingCount = fs?.agingCount ?? 0;
  const staleCount = fs?.staleCount ?? 0;
  const expiredCount = fs?.expiredCount ?? 0;
  const unknownCount = fs?.unknownCount ?? 0;
  const reconciledTotal =
    freshCount + agingCount + staleCount + expiredCount + unknownCount;
  return {
    freshCount,
    agingCount,
    staleCount,
    expiredCount,
    unknownCount,
    reconciledTotal,
  };
}

export function extractReportingPeriod(
  context?: UnifiedIntelligenceContextSummary | null
): string | null {
  if (!context?.evidenceReferences) return null;
  const periods = new Set<string>();
  for (const ref of context.evidenceReferences) {
    if (ref.reportingPeriod && ref.reportingPeriod.trim()) {
      periods.add(ref.reportingPeriod.trim());
    }
  }
  if (periods.size === 0) return null;
  return Array.from(periods).join(", ");
}

export interface PartitionedMissingInfo {
  missingFinancialMetrics: string[];
  agentExecutionLimitations: string[];
}

export function partitionMissingInformation(
  items: string[]
): PartitionedMissingInfo {
  const missingFinancialMetrics: string[] = [];
  const agentExecutionLimitations: string[] = [];

  for (const raw of items) {
    const item = raw.trim();
    if (!item) continue;
    const isAgentLimitation =
      /\b(ai synthesis|synthesis incomplete|agent|rate.?limit|timed?\s*out|unavailable|skipped|failed|incomplete\b)/i.test(
        item
      ) &&
      !/\b(roce|roe|pledge|promoter|revenue|profit|ebitda|debt|cash flow|eps|fii|dii|margin|holding)\b/i.test(
        item
      );
    if (isAgentLimitation) {
      agentExecutionLimitations.push(item);
    } else {
      missingFinancialMetrics.push(item);
    }
  }

  return { missingFinancialMetrics, agentExecutionLimitations };
}

export type CoverageStatus = "VERIFIED" | "PARTIAL" | "UNKNOWN";

export interface ReportingPeriodAudit {
  periodSummary: string;
  metricVerificationStatus: "VERIFIED" | "PARTIAL" | "UNVERIFIED" | "UNKNOWN";
  metricVerificationLabel: string;
  reportingPeriodCoverage: CoverageStatus;
  publicationTimestampCoverage: CoverageStatus;
  warning: string | null;
}

export function assessReportingPeriodConsistency(
  context?: UnifiedIntelligenceContextSummary | null
): ReportingPeriodAudit {
  const { financialMetrics } = groupEvidenceReferences(
    context?.evidenceReferences ?? []
  );
  const periods = Array.from(
    new Set(
      financialMetrics
        .map((r) => r.reportingPeriod?.trim())
        .filter((p): p is string => Boolean(p))
    )
  );
  const withPeriodCount = financialMetrics.filter(
    (r) => Boolean(r.reportingPeriod && r.reportingPeriod.trim())
  ).length;
  const withPubTsCount = financialMetrics.filter(
    (r) => Boolean(r.publicationTimestamp)
  ).length;
  const verifiedCount = financialMetrics.filter(
    (r) => r.verificationStatus === "VERIFIED"
  ).length;
  const unverifiedCount = financialMetrics.filter(
    (r) => r.verificationStatus === "UNVERIFIED"
  ).length;

  const reportingPeriodCoverage: CoverageStatus =
    financialMetrics.length === 0 || withPeriodCount === 0
      ? "UNKNOWN"
      : withPeriodCount === financialMetrics.length && periods.length === 1
        ? "VERIFIED"
        : "PARTIAL";

  const publicationTimestampCoverage: CoverageStatus =
    financialMetrics.length === 0 || withPubTsCount === 0
      ? "UNKNOWN"
      : withPubTsCount === financialMetrics.length
        ? "VERIFIED"
        : "PARTIAL";

  const metricVerificationStatus: ReportingPeriodAudit["metricVerificationStatus"] =
    financialMetrics.length === 0
      ? "UNKNOWN"
      : verifiedCount === financialMetrics.length
        ? "VERIFIED"
        : verifiedCount === 0
          ? "UNVERIFIED"
          : "PARTIAL";

  const metricVerificationLabel =
    financialMetrics.length === 0
      ? "No metrics collected"
      : unverifiedCount === financialMetrics.length
        ? `${unverifiedCount} metrics UNVERIFIED`
        : `${verifiedCount} VERIFIED, ${unverifiedCount} UNVERIFIED`;

  let warning: string | null = null;
  if (financialMetrics.length === 0) {
    warning =
      "No company financial metrics were collected; reporting period cannot be verified.";
  } else if (periods.length > 1) {
    warning = `Mixed financial reporting periods detected (${periods.join(", ")}).`;
  } else if (reportingPeriodCoverage === "UNKNOWN") {
    warning = "Financial reporting period metadata is unavailable.";
  }

  return {
    periodSummary: periods.length > 0 ? periods.join(", ") : "Unspecified",
    metricVerificationStatus,
    metricVerificationLabel,
    reportingPeriodCoverage,
    publicationTimestampCoverage,
    warning,
  };
}

export function groupEvidenceReferences(
  refs: UnifiedContextEvidenceReference[] = []
): {
  financialMetrics: UnifiedContextEvidenceReference[];
  institutionalActivity: UnifiedContextEvidenceReference[];
  newsAndMacro: UnifiedContextEvidenceReference[];
} {
  const financialMetrics: UnifiedContextEvidenceReference[] = [];
  const institutionalActivity: UnifiedContextEvidenceReference[] = [];
  const newsAndMacro: UnifiedContextEvidenceReference[] = [];

  for (const ref of refs) {
    const agent = (ref.agentSource || "").toLowerCase();
    const cat = (ref.category || "").toLowerCase();
    const claim = (ref.claim || "").toLowerCase();

    if (
      agent.includes("institutional") ||
      cat.includes("institutional") ||
      cat.includes("fii") ||
      cat.includes("dii") ||
      claim.includes("fii") ||
      claim.includes("dii") ||
      claim.includes("promoter")
    ) {
      institutionalActivity.push(ref);
    } else if (
      agent.includes("news") ||
      agent.includes("macro") ||
      cat.includes("news") ||
      cat.includes("macro")
    ) {
      newsAndMacro.push(ref);
    } else {
      financialMetrics.push(ref);
    }
  }

  return { financialMetrics, institutionalActivity, newsAndMacro };
}
