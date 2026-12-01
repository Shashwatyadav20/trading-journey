"use client";

import React from "react";
import {
  AlertCircle,
  AlertTriangle,
  Brain,
  CheckCircle,
  HelpCircle,
  Info,
  ShieldAlert,
  Sparkles,
} from "lucide-react";
import type { OrchestratedStructuredResponse } from "./types";
import { EvidenceCitationList } from "./EvidenceCitationList";
import {
  resolveEvidenceLabels,
  stripEvidenceIdsFromText,
} from "./presentationHelpers";

interface Props {
  response: OrchestratedStructuredResponse;
  evidenceLabelMap?: Map<string, string>;
  hideDuplicateSectionsWhenUnifiedContext?: boolean;
}

export function AIResponseSections({
  response,
  evidenceLabelMap,
  hideDuplicateSectionsWhenUnifiedContext = false,
}: Props) {
  const labelMap = evidenceLabelMap ?? new Map<string, string>();
  const conclusionLabels = resolveEvidenceLabels(
    response.CONCLUSION.evidenceIds,
    labelMap
  );

  return (
    <div className="space-y-3 text-xs leading-relaxed text-slate-200">
      <div className="flex items-center justify-between rounded-md border border-slate-700/50 bg-slate-900/70 px-2.5 py-1.5 text-[11px] text-slate-400">
        <span className="flex items-center gap-1.5">
          <Sparkles className="h-3.5 w-3.5 text-cyan-400" />
          Read-Only Intelligence Synthesis
        </span>
        <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-medium text-amber-300">
          {response.partialFailures && response.partialFailures.length > 0
            ? "PARTIAL VERIFICATION"
            : "EVIDENCE-GROUNDED SYNTHESIS"}
        </span>
      </div>

      {/* CONCLUSION */}
      {!hideDuplicateSectionsWhenUnifiedContext && (
        <div className="rounded-lg border border-cyan-500/30 bg-cyan-950/20 p-3">
          <div className="mb-1 flex items-center gap-1.5 font-semibold text-cyan-300">
            <Brain className="h-3.5 w-3.5" />
            CONCLUSION
          </div>
          <p className="text-slate-100">
            {stripEvidenceIdsFromText(response.CONCLUSION.summary)}
          </p>
          {conclusionLabels.length > 0 && (
            <div className="mt-1.5 flex flex-wrap gap-1">
              {conclusionLabels.map((lbl) => (
                <span
                  key={lbl}
                  className="rounded bg-cyan-950/60 px-1.5 py-0.5 text-[10px] text-cyan-200"
                >
                  {lbl}
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {/* VERIFIED FACTS */}
      {response.VERIFIED_FACTS.length > 0 && (
        <div className="rounded-lg border border-emerald-500/25 bg-emerald-950/15 p-3">
          <div className="mb-1.5 flex items-center gap-1.5 font-semibold text-emerald-300">
            <CheckCircle className="h-3.5 w-3.5" />
            VERIFIED FACTS
          </div>
          <ul className="space-y-1.5">
            {response.VERIFIED_FACTS.map((fact, idx) => {
              const factLabels = resolveEvidenceLabels(fact.evidenceIds, labelMap);
              return (
                <li key={idx} className="flex flex-col gap-0.5">
                  <span>• {stripEvidenceIdsFromText(fact.statement)}</span>
                  {factLabels.length > 0 && (
                    <span className="pl-3 text-[10px] text-emerald-400/90">
                      Metrics: {factLabels.join(", ")}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {/* UNVERIFIED INFORMATION */}
      {response.UNVERIFIED_INFORMATION.length > 0 && (
        <div className="rounded-lg border border-amber-500/30 bg-amber-950/15 p-3">
          <div className="mb-1.5 flex items-center justify-between font-semibold text-amber-300">
            <span className="flex items-center gap-1.5">
              <Info className="h-3.5 w-3.5 text-amber-400" />
              UNVERIFIED / UNSUPPORTED CLAIMS
            </span>
            <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-200">
              NOT VERIFIED FACT
            </span>
          </div>
          <ul className="space-y-1 text-slate-300">
            {response.UNVERIFIED_INFORMATION.map((item, idx) => (
              <li key={idx} className="flex items-start justify-between gap-2">
                <span>• {item.statement}</span>
                <span className="shrink-0 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-amber-300">
                  {item.evidenceIds.length > 0 ? "PARTIALLY_SUPPORTED" : "UNSUPPORTED"}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* AI INTERPRETATIONS */}
      {response.AI_INTERPRETATIONS.length > 0 && (
        <div className="rounded-lg border border-indigo-500/25 bg-indigo-950/15 p-3">
          <div className="mb-1.5 flex items-center gap-1.5 font-semibold text-indigo-300">
            <Brain className="h-3.5 w-3.5" />
            AI INTERPRETATIONS (UNVERIFIED)
          </div>
          <ul className="space-y-1.5">
            {response.AI_INTERPRETATIONS.map((interp, idx) => (
              <li key={idx}>
                <div>• {interp.statement}</div>
                {interp.basis && (
                  <div className="pl-3 text-[11px] text-slate-400">
                    Basis: {interp.basis}
                  </div>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* CONFLICTING EVIDENCE */}
      {response.CONFLICTING_EVIDENCE.length > 0 && (
        <div className="rounded-lg border border-amber-500/35 bg-amber-950/20 p-3">
          <div className="mb-1.5 flex items-center gap-1.5 font-semibold text-amber-300">
            <AlertTriangle className="h-3.5 w-3.5" />
            CONFLICTING EVIDENCE
          </div>
          <ul className="space-y-1 text-amber-100">
            {response.CONFLICTING_EVIDENCE.map((c, idx) => (
              <li key={idx}>• {c}</li>
            ))}
          </ul>
        </div>
      )}

      {/* MISSING DATA */}
      {!hideDuplicateSectionsWhenUnifiedContext && response.MISSING_DATA.length > 0 && (
        <div className="rounded-lg border border-amber-500/25 bg-slate-900/70 p-3">
          <div className="mb-1.5 flex items-center gap-1.5 font-semibold text-amber-300">
            <HelpCircle className="h-3.5 w-3.5" />
            MISSING DATA ({response.MISSING_DATA.length})
          </div>
          <ul className="space-y-1 text-slate-300">
            {response.MISSING_DATA.map((m, idx) => (
              <li key={idx}>• {stripEvidenceIdsFromText(m)}</li>
            ))}
          </ul>
        </div>
      )}

      {/* RISK WARNINGS */}
      {!hideDuplicateSectionsWhenUnifiedContext && response.RISK_WARNINGS.length > 0 && (
        <div className="rounded-lg border border-rose-500/30 bg-rose-950/20 p-3">
          <div className="mb-1.5 flex items-center gap-1.5 font-semibold text-rose-300">
            <ShieldAlert className="h-3.5 w-3.5" />
            RISK WARNINGS
          </div>
          <ul className="space-y-1 text-rose-100">
            {response.RISK_WARNINGS.map((w, idx) => (
              <li key={idx}>• {stripEvidenceIdsFromText(w)}</li>
            ))}
          </ul>
        </div>
      )}

      {/* ASSUMPTIONS */}
      {response.ASSUMPTIONS.length > 0 && (
        <div className="rounded-lg border border-slate-700/50 bg-slate-900/40 p-3">
          <div className="mb-1 flex items-center gap-1.5 font-semibold text-slate-300">
            <AlertCircle className="h-3.5 w-3.5 text-slate-400" />
            ASSUMPTIONS
          </div>
          <ul className="space-y-1 text-slate-400">
            {response.ASSUMPTIONS.map((a, idx) => (
              <li key={idx}>• {a}</li>
            ))}
          </ul>
        </div>
      )}

      <EvidenceCitationList citations={response.citations} />
    </div>
  );
}

