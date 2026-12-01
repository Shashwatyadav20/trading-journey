"use client";

import React from "react";
import type {
  AgentExecutionSummary,
  OrchestratedStructuredResponse,
  UnifiedContextEvidenceReference,
  UnifiedIntelligenceContextSummary,
} from "./types";
import {
  assessReportingPeriodConsistency,
  buildEvidenceLabelMap,
  formatAgentDisplayName,
  formatMetricLabel,
  formatProviderClassificationLabel,
  getReconciledFreshness,
  groupEvidenceReferences,
  partitionMissingInformation,
  resolveEvidenceLabels,
  resolveSynthesisPresentationStatus,
  sanitizeUserFacingError,
  stripEvidenceIdsFromText,
} from "./presentationHelpers";

interface InstitutionalResearchReportProps {
  context: UnifiedIntelligenceContextSummary;
  agentExecutions?: AgentExecutionSummary[] | null;
  structuredResponse?: OrchestratedStructuredResponse | null;
}

function EvidenceMetricRow({ refItem }: { refItem: UnifiedContextEvidenceReference }) {
  const label = formatMetricLabel(refItem.claim);
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-800/80 bg-slate-950/60 px-2.5 py-1.5 text-[11px]">
      <div className="space-y-0.5">
        <div className="font-medium text-slate-200">
          {label}:{" "}
          <span className="font-semibold text-cyan-300">
            {refItem.value !== null && refItem.value !== undefined
              ? `${String(refItem.value)}${refItem.unit ? ` ${refItem.unit}` : ""}`
              : "Unavailable"}
          </span>
        </div>
        <div className="text-[10px] text-slate-400">
          Source: {refItem.sourceName}
          {refItem.reportingPeriod ? ` · Period: ${refItem.reportingPeriod}` : ""}
          {" · "}
          {refItem.publicationTimestamp
            ? `Published: ${new Date(refItem.publicationTimestamp).toLocaleDateString()}`
            : "Publication timestamp unknown"}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
        <span
          className={`rounded px-1.5 py-0.5 font-medium ${
            refItem.verificationStatus === "VERIFIED"
              ? "bg-emerald-500/15 text-emerald-300"
              : refItem.verificationStatus === "CONFLICTED"
                ? "bg-rose-500/15 text-rose-300"
                : "bg-slate-800 text-slate-300"
          }`}
        >
          Metric: {refItem.verificationStatus}
        </span>
        <span
          className={`rounded px-1.5 py-0.5 font-medium ${
            refItem.granularFreshness === "FRESH"
              ? "bg-emerald-500/15 text-emerald-300"
              : refItem.granularFreshness === "AGING"
                ? "bg-amber-500/15 text-amber-300"
                : refItem.granularFreshness === "UNKNOWN"
                  ? "bg-slate-800 text-slate-400"
                  : "bg-rose-500/15 text-rose-300"
          }`}
        >
          {refItem.granularFreshness}
        </span>
      </div>
    </div>
  );
}

export function InstitutionalResearchReport({
  context,
  agentExecutions,
  structuredResponse,
}: InstitutionalResearchReportProps) {
  const brief = context.researchBrief;
  const scorecard = context.researchScorecard;
  const labelMap = buildEvidenceLabelMap(context);
  const periodAudit = assessReportingPeriodConsistency(context);
  const synthesisStatus = resolveSynthesisPresentationStatus({
    unifiedContext: context,
    agentExecutions,
    structuredResponse,
  });
  const reconciled = getReconciledFreshness(context);
  const grouped = groupEvidenceReferences(context.evidenceReferences ?? []);
  const unverifiedMetricCount = (context.evidenceReferences ?? []).filter(
    (r) => r.verificationStatus === "UNVERIFIED"
  ).length;

  const pillars =
    scorecard?.pillars ??
    (brief
      ? [
          brief.fundamentalAssessment,
          brief.institutionalAssessment,
          brief.marketAssessment,
          brief.newsAndMacroAssessment,
          brief.financialRiskAssessment,
          brief.evidenceQualityAssessment,
        ]
      : []);

  const missingItems = Array.from(
    new Set([
      ...(brief?.missingInformation ?? []),
      ...(context.missingData ?? []),
    ])
  ).map((m) => stripEvidenceIdsFromText(m));

  const limitations = Array.from(
    new Set([
      ...(brief?.researchLimitations ?? []),
      ...(scorecard?.researchLimitations ?? []),
    ])
  ).map((l) => stripEvidenceIdsFromText(l));

  const instAgent = context.agentExecutions.find((a) =>
    a.agentName.toLowerCase().includes("institutional")
  );
  const newsAgent = context.agentExecutions.find((a) =>
    a.agentName.toLowerCase().includes("news")
  );

  return (
    <div className="space-y-3 text-xs text-slate-200">
      {/* 1. Company Name and Reporting Period */}
      <section className="rounded-lg border border-slate-800 bg-slate-950/80 p-3 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-bold text-slate-100">
              {context.companyName ? `${context.companyName} (${context.symbol})` : context.symbol}
            </h3>
            <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-medium text-cyan-300">
              {context.exchange}
            </span>
            <span className="rounded bg-slate-900 px-2 py-0.5 text-[10px] text-slate-300">
              Reporting Period: {periodAudit.periodSummary}
            </span>
          </div>
          <span
            className={`rounded border px-2 py-0.5 text-[10px] font-semibold ${
              synthesisStatus.isPartialOrDeterministic
                ? "border-amber-500/40 bg-amber-500/15 text-amber-200"
                : "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
            }`}
          >
            {synthesisStatus.label}
          </span>
        </div>

        {periodAudit.warning && (
          <div className="rounded border border-amber-500/30 bg-amber-950/20 px-2.5 py-1.5 text-[11px] text-amber-200">
            {periodAudit.warning}
          </div>
        )}

        <div className="flex flex-wrap gap-1.5 text-[10px]">
          <span
            className={`rounded border px-2 py-0.5 ${
              periodAudit.metricVerificationStatus === "VERIFIED"
                ? "border-emerald-500/30 bg-emerald-950/25 text-emerald-300"
                : "border-slate-700 bg-slate-900 text-slate-300"
            }`}
          >
            Metric Verification: {periodAudit.metricVerificationLabel}
          </span>
          <span
            className={`rounded border px-2 py-0.5 ${
              periodAudit.reportingPeriodCoverage === "VERIFIED"
                ? "border-emerald-500/30 bg-emerald-950/25 text-emerald-300"
                : "border-amber-500/30 bg-amber-950/25 text-amber-200"
            }`}
          >
            Reporting Period Coverage: {periodAudit.reportingPeriodCoverage}
          </span>
          <span
            className={`rounded border px-2 py-0.5 ${
              periodAudit.publicationTimestampCoverage === "VERIFIED"
                ? "border-emerald-500/30 bg-emerald-950/25 text-emerald-300"
                : "border-slate-700 bg-slate-900 text-slate-300"
            }`}
          >
            Publication Timestamp Coverage: {periodAudit.publicationTimestampCoverage}
          </span>
        </div>

        {synthesisStatus.warningMessage && (
          <div className="rounded border border-amber-500/35 bg-amber-950/25 px-2.5 py-1.5 text-[11px] text-amber-200">
            {synthesisStatus.warningMessage}
          </div>
        )}

        {context.agentExecutions.length > 0 && (
          <div className="flex flex-wrap gap-1.5 text-[10px]">
            {context.agentExecutions.map((agent) => {
              const ok = agent.executionStatus === "SUCCESS";
              const partial = agent.executionStatus === "PARTIAL";
              return (
                <span
                  key={agent.agentName}
                  className={`rounded border px-2 py-0.5 ${
                    ok
                      ? "border-emerald-500/30 bg-emerald-950/25 text-emerald-300"
                      : partial
                        ? "border-amber-500/30 bg-amber-950/25 text-amber-200"
                        : "border-rose-500/30 bg-rose-950/25 text-rose-200"
                  }`}
                >
                  {formatAgentDisplayName(agent.agentName)}:{" "}
                  {ok
                    ? "Complete"
                    : partial
                      ? "Partial research available"
                      : sanitizeUserFacingError(agent.error, agent.executionStatus)}
                </span>
              );
            })}
          </div>
        )}
      </section>

      {/* 2. Research Conclusion and Confidence */}
      <section className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 space-y-1.5">
        <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
          2. Research Conclusion &amp; Evidence Quality
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {brief ? (
            <>
              <span
                className={`rounded px-2 py-0.5 text-[11px] font-semibold ${
                  brief.conclusion === "POSITIVE" ||
                  brief.conclusion === "CAUTIOUSLY_POSITIVE"
                    ? "bg-emerald-500/20 text-emerald-300"
                    : brief.conclusion === "NEGATIVE" ||
                        brief.conclusion === "CAUTIOUSLY_NEGATIVE"
                      ? "bg-rose-500/20 text-rose-300"
                      : brief.conclusion === "INSUFFICIENT_EVIDENCE"
                        ? "bg-slate-700/60 text-slate-300"
                        : "bg-amber-500/20 text-amber-300"
                }`}
              >
                Assessment: {brief.conclusion}
              </span>
              <span className="rounded bg-indigo-500/20 px-2 py-0.5 text-[11px] font-semibold text-indigo-300">
                Evidence Quality: {brief.confidenceClassification}
              </span>
            </>
          ) : (
            <span className="rounded bg-amber-500/20 px-2 py-0.5 text-[11px] font-semibold text-amber-200">
              Context Status: {context.contextStatus}
            </span>
          )}
        </div>
        {brief && (
          <p className="text-[11px] text-slate-400">
            <strong className="text-slate-300">
              Evidence Quality Basis (not probability of returns):
            </strong>{" "}
            {stripEvidenceIdsFromText(brief.confidenceExplanation)}
            {(reconciled.expiredCount > 0 || unverifiedMetricCount > 0) && (
              <span className="text-amber-300">
                {" "}
                ({reconciled.expiredCount} expired record(s) and{" "}
                {unverifiedMetricCount} unverified metric(s) limit confidence.)
              </span>
            )}
          </p>
        )}
        <p className="text-[10px] text-slate-500">
          Advisory research assessment only — not a guaranteed investment
          recommendation or probability of returns.
        </p>
      </section>

      {/* 3. Executive Summary */}
      {(brief?.executiveSummary || context.crossAgentSynthesis?.conclusion) && (
        <section className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 space-y-1">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
            3. Executive Summary
          </div>
          <p className="text-slate-200 leading-relaxed">
            {stripEvidenceIdsFromText(
              brief?.executiveSummary ??
                context.crossAgentSynthesis?.conclusion.fundamentalAssessment.summary ??
                ""
            )}
          </p>
        </section>
      )}

      {/* 4. Six Institutional Pillars */}
      {pillars.length > 0 && (
        <section className="space-y-2">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
            4. Six Institutional Pillars
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {pillars.map((pillar) => {
              const supportingMetrics = resolveEvidenceLabels(
                pillar.supportingEvidenceIds,
                labelMap
              );
              const opposingMetrics = resolveEvidenceLabels(
                pillar.opposingEvidenceIds,
                labelMap
              );
              return (
                <div
                  key={pillar.pillar}
                  className="rounded-lg border border-slate-800 bg-slate-950/70 p-2.5 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="font-semibold text-slate-200">
                      {pillar.title}
                    </span>
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                        pillar.assessment === "STRONG" ||
                        pillar.assessment === "CONSTRUCTIVE"
                          ? "bg-emerald-500/20 text-emerald-300"
                          : pillar.assessment === "WEAK" ||
                              pillar.assessment === "HIGH_RISK"
                            ? "bg-rose-500/20 text-rose-300"
                            : pillar.assessment === "CONFLICTED"
                              ? "bg-amber-500/20 text-amber-300"
                              : pillar.assessment === "INSUFFICIENT_DATA" ||
                                  pillar.assessment === "INSUFFICIENT_CURRENT_EVIDENCE"
                                ? "bg-slate-700/60 text-slate-300"
                                : "bg-indigo-500/20 text-indigo-300"
                      }`}
                    >
                      {pillar.assessment}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-300">
                    {stripEvidenceIdsFromText(pillar.explanation)}
                  </p>
                  {pillar.pillar === "EVIDENCE_QUALITY" ? (
                    (() => {
                      const partitioned = partitionMissingInformation(
                        pillar.missingData
                      );
                      return (
                        <div className="space-y-0.5 text-[10px] text-slate-400">
                          <div>
                            Verified &amp; Fresh: {pillar.supportingEvidenceIds.length} ·
                            Flagged (Stale/Expired/Unverified):{" "}
                            {pillar.opposingEvidenceIds.length} · Missing Metrics:{" "}
                            {partitioned.missingFinancialMetrics.length} (see Sections 10 &amp; 11)
                          </div>
                          {partitioned.agentExecutionLimitations.length > 0 && (
                            <div className="text-amber-300">
                              Agent Execution Limitations:{" "}
                              {partitioned.agentExecutionLimitations.length}
                            </div>
                          )}
                        </div>
                      );
                    })()
                  ) : (
                    <>
                      {supportingMetrics.length > 0 && (
                        <div className="text-[10px] text-emerald-300">
                          Supporting:{" "}
                          {supportingMetrics.slice(0, 3).join(", ")}
                          {supportingMetrics.length > 3
                            ? ` (+${supportingMetrics.length - 3} more)`
                            : ""}
                        </div>
                      )}
                      {opposingMetrics.length > 0 && (
                        <div className="text-[10px] text-rose-300">
                          Opposing: {opposingMetrics.slice(0, 3).join(", ")}
                          {opposingMetrics.length > 3
                            ? ` (+${opposingMetrics.length - 3} more)`
                            : ""}
                        </div>
                      )}
                      {pillar.missingData.length > 0 && (
                        <div className="text-[10px] text-amber-300">
                          Missing: {pillar.missingData.slice(0, 2).join(", ")}
                          {pillar.missingData.length > 2
                            ? ` (+${pillar.missingData.length - 2} more)`
                            : ""}
                        </div>
                      )}
                    </>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* 5. Key Positive Factors & 6. Key Negative Factors and Risks */}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <section className="rounded-lg border border-emerald-500/20 bg-emerald-950/15 p-3 space-y-1.5">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-emerald-300">
            5. Key Positive Factors (
            {brief?.strongestSupportingEvidence.length ?? 0})
          </div>
          {!brief || brief.strongestSupportingEvidence.length === 0 ? (
            <div className="text-[11px] text-slate-400">
              No strong positive evidence recorded.
            </div>
          ) : (
            brief.strongestSupportingEvidence.map((ev) => {
              const metricName = labelMap.get(ev.evidenceId);
              return (
                <div
                  key={ev.evidenceId}
                  className="rounded border border-emerald-500/15 bg-slate-950/50 p-2 text-[11px] space-y-0.5"
                >
                  {metricName && (
                    <div className="text-[10px] font-semibold text-emerald-300">
                      {metricName}
                    </div>
                  )}
                  <div className="font-medium text-slate-200">
                    {stripEvidenceIdsFromText(ev.observedFact)}
                  </div>
                  <div className="text-emerald-200/90">
                    {stripEvidenceIdsFromText(ev.interpretation)}
                  </div>
                </div>
              );
            })
          )}
        </section>

        <section className="rounded-lg border border-rose-500/20 bg-rose-950/15 p-3 space-y-1.5">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-rose-300">
            6. Key Negative Factors &amp; Risks
          </div>
          {brief?.strongestOpposingEvidence.map((ev) => {
            const metricName = labelMap.get(ev.evidenceId);
            return (
              <div
                key={ev.evidenceId}
                className="rounded border border-rose-500/15 bg-slate-950/50 p-2 text-[11px] space-y-0.5"
              >
                {metricName && (
                  <div className="text-[10px] font-semibold text-rose-300">
                    {metricName}
                  </div>
                )}
                <div className="font-medium text-slate-200">
                  {stripEvidenceIdsFromText(ev.observedFact)}
                </div>
                <div className="text-rose-200/90">
                  {stripEvidenceIdsFromText(ev.interpretation)}
                </div>
              </div>
            );
          })}
          {(brief?.supportedRisks ?? []).map((risk, idx) => (
            <div
              key={`${risk.category}-${idx}`}
              className="rounded border border-amber-500/20 bg-amber-950/20 px-2 py-1.5 text-[11px] text-slate-200"
            >
              <span className="font-semibold text-amber-300">
                [{risk.severity}] {formatMetricLabel(risk.category)}:
              </span>{" "}
              {stripEvidenceIdsFromText(risk.summary)}
            </div>
          ))}
          {context.conflicts.map((c) => (
            <div
              key={c.conflictKey}
              className="rounded border border-amber-500/25 bg-slate-950/60 px-2 py-1 text-[11px] text-amber-200"
            >
              <strong>Conflict — {formatMetricLabel(c.claim)}:</strong>{" "}
              {c.resolutionReason ?? "Unresolved source discrepancy"}
            </div>
          ))}
          {(!brief || brief.strongestOpposingEvidence.length === 0) &&
            (brief?.supportedRisks.length ?? 0) === 0 &&
            context.conflicts.length === 0 && (
              <div className="text-[11px] text-slate-400">
                No negative factors or material risks recorded.
              </div>
            )}
        </section>
      </div>

      {/* 7. Financial Metrics and Evidence */}
      <section className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 space-y-2">
        <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
          7. Financial Metrics &amp; Evidence ({grouped.financialMetrics.length})
        </div>
        {grouped.financialMetrics.length === 0 ? (
          <div className="text-[11px] text-slate-400">
            No company financial metrics collected for this session.
          </div>
        ) : (
          <div className="space-y-1.5">
            {grouped.financialMetrics.map((refItem) => (
              <EvidenceMetricRow key={refItem.evidenceId} refItem={refItem} />
            ))}
          </div>
        )}
      </section>

      {/* 8. Institutional Activity */}
      <section className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 space-y-2">
        <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
          8. Institutional Activity ({grouped.institutionalActivity.length})
        </div>
        {grouped.institutionalActivity.length > 0 ? (
          <div className="space-y-1.5">
            {grouped.institutionalActivity.map((refItem) => (
              <EvidenceMetricRow key={refItem.evidenceId} refItem={refItem} />
            ))}
          </div>
        ) : (
          <div className="text-[11px] text-slate-400">
            {instAgent && instAgent.executionStatus !== "SUCCESS"
              ? `Institutional Intelligence: ${sanitizeUserFacingError(instAgent.error, instAgent.executionStatus)}.`
              : "No institutional FII/DII or promoter activity records available."}
          </div>
        )}
      </section>

      {/* 9. News and Macro Environment */}
      <section className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 space-y-2">
        <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
          9. News &amp; Macro Environment ({grouped.newsAndMacro.length})
        </div>
        {grouped.newsAndMacro.length > 0 ? (
          <div className="space-y-1.5">
            {grouped.newsAndMacro.map((refItem) => (
              <EvidenceMetricRow key={refItem.evidenceId} refItem={refItem} />
            ))}
          </div>
        ) : (
          <div className="text-[11px] text-slate-400">
            {newsAgent && newsAgent.executionStatus !== "SUCCESS"
              ? `News & Macro: ${sanitizeUserFacingError(newsAgent.error, newsAgent.executionStatus)}.`
              : "No news or macro environment records available."}
          </div>
        )}
      </section>

      {/* 10. Missing Information */}
      <section className="rounded-lg border border-amber-500/20 bg-slate-950/70 p-3 space-y-1.5">
        <div className="text-[11px] font-semibold uppercase tracking-wide text-amber-300">
          10. Missing Information ({missingItems.length})
        </div>
        {missingItems.length === 0 ? (
          <div className="text-[11px] text-slate-400">
            No missing financial metrics reported.
          </div>
        ) : (
          <ul className="space-y-0.5 text-[11px] text-slate-300">
            {missingItems.map((item, idx) => (
              <li key={idx}>• {item}</li>
            ))}
          </ul>
        )}
        <div className="text-[10px] text-slate-500">
          Missing financial metrics are never assumed to be zero or positive.
        </div>
      </section>

      {/* 11. Data Quality and Research Limitations */}
      <section className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 space-y-2">
        <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
          11. Data Quality &amp; Research Limitations
        </div>

        {/* Reconciled Freshness Breakdown */}
        <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-200">
          <span className="rounded bg-emerald-500/15 px-2 py-0.5 text-emerald-300">
            Fresh: {reconciled.freshCount}
          </span>
          {reconciled.agingCount > 0 && (
            <span className="rounded bg-cyan-500/15 px-2 py-0.5 text-cyan-300">
              Aging: {reconciled.agingCount}
            </span>
          )}
          <span className="rounded bg-amber-500/15 px-2 py-0.5 text-amber-300">
            Stale: {reconciled.staleCount}
          </span>
          <span className="rounded bg-rose-500/15 px-2 py-0.5 text-rose-300">
            Expired: {reconciled.expiredCount}
          </span>
          <span className="rounded bg-slate-800 px-2 py-0.5 text-slate-300">
            Unknown Timestamp: {reconciled.unknownCount}
          </span>
          <span className="font-semibold text-slate-100">
            = {reconciled.reconciledTotal} Evidence Records
          </span>
        </div>

        {context.freshnessSummary.explicitWarning && (
          <div className="rounded border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-[10px] text-amber-200">
            {context.freshnessSummary.explicitWarning}
          </div>
        )}

        {/* Source Provenance (Provider Classification vs Metric Verification) */}
        {context.sourceProvenance && context.sourceProvenance.length > 0 && (
          <div className="space-y-1 text-[10px]">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-slate-400">Data Providers:</span>
              {context.sourceProvenance.map((src) => (
                <span
                  key={`${src.sourceName}-${src.sourceTier}`}
                  className="rounded bg-slate-900 px-1.5 py-0.5 text-slate-300"
                >
                  {src.sourceName} (
                  {formatProviderClassificationLabel(
                    src.sourceClassification,
                    src.sourceTier
                  )}{" "}
                  · {src.evidenceCount})
                </span>
              ))}
            </div>
            <div className="text-slate-500">
              Provider classification identifies the data source type and does not
              automatically mark every individual metric as verified.
            </div>
          </div>
        )}

        {limitations.length > 0 && (
          <div className="text-[10px] text-slate-400">
            <strong className="text-slate-300">Limitations:</strong>{" "}
            {limitations.join(" • ")}
          </div>
        )}

        {brief?.advisoryDisclaimer && (
          <div className="text-[10px] italic text-slate-500">
            {brief.advisoryDisclaimer}
          </div>
        )}
      </section>
    </div>
  );
}

