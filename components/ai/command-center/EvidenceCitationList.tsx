"use client";

import React, { useState } from "react";
import { ChevronDown, ChevronRight, FileCheck2 } from "lucide-react";
import type { EvidenceCitationItem } from "./types";
import {
  formatAgentDisplayName,
  formatProviderClassificationLabel,
} from "./presentationHelpers";

interface Props {
  citations: EvidenceCitationItem[];
}

export function EvidenceCitationList({ citations }: Props) {
  const [expanded, setExpanded] = useState(false);

  if (!citations || citations.length === 0) return null;

  return (
    <div className="rounded-lg border border-slate-700/60 bg-slate-900/60">
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        className="flex w-full items-center justify-between px-3 py-2 text-left text-xs font-medium text-slate-300 hover:bg-slate-800/50"
      >
        <span className="flex items-center gap-1.5">
          <FileCheck2 className="h-3.5 w-3.5 text-cyan-400" />
          Source Citations ({citations.length})
        </span>
        {expanded ? (
          <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
        )}
      </button>

      {expanded && (
        <div className="divide-y divide-slate-800/80 border-t border-slate-800/80 px-3 py-1.5">
          {citations.map((c) => (
            <div
              key={`${c.agentId}-${c.evidenceId}`}
              className="flex flex-wrap items-center justify-between gap-2 py-1.5 text-[11px]"
            >
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-medium text-slate-200">
                  {c.source || formatAgentDisplayName(c.agentId)}
                </span>
                {c.sourceClassification && (
                  <span className="rounded border border-slate-700 bg-slate-800/80 px-1.5 py-0.5 text-[10px] text-slate-300">
                    Provider: {formatProviderClassificationLabel(c.sourceClassification)}
                  </span>
                )}
                {c.dataPeriod && (
                  <span className="text-[10px] text-slate-400">
                    Period: {c.dataPeriod}
                  </span>
                )}
                {c.freshness && (
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                      c.freshness === "FRESH"
                        ? "bg-emerald-500/15 text-emerald-300"
                        : c.freshness === "AGING"
                          ? "bg-amber-500/15 text-amber-300"
                          : "bg-rose-500/15 text-rose-300"
                    }`}
                  >
                    {c.freshness}
                  </span>
                )}
                {c.verificationStatus && (
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                      c.verificationStatus === "VERIFIED"
                        ? "bg-emerald-500/15 text-emerald-300"
                        : c.verificationStatus === "CONFLICTED"
                          ? "bg-rose-500/15 text-rose-300"
                          : "bg-slate-800 text-slate-400"
                    }`}
                  >
                    Metric: {c.verificationStatus}
                  </span>
                )}
                {c.conflictWarning && (
                  <span className="rounded bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-rose-300">
                    CONFLICT
                  </span>
                )}
              </div>
              <span className="text-slate-500">
                {c.timestamp
                  ? `Published: ${new Date(c.timestamp).toLocaleString()}`
                  : "Publication timestamp unknown"}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

