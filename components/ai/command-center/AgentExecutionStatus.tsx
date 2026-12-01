"use client";

import React from "react";
import { AlertTriangle, CheckCircle2, Clock, XCircle } from "lucide-react";
import type { AgentExecutionSummary } from "./types";
import {
  formatAgentDisplayName,
  sanitizeUserFacingError,
} from "./presentationHelpers";

interface Props {
  executions: AgentExecutionSummary[];
  partialFailures?: Array<{ agentId: string; status: string; error: string }>;
}

const AGENT_LABELS: Record<string, string> = {
  company_research: "Company Research",
  market_intelligence: "Market Intelligence",
  institutional_intelligence: "Institutional Intelligence",
  news_macro: "News & Macro",
  portfolio_intelligence: "Portfolio Intelligence",
  options_intelligence: "Options Intelligence",
  risk_intelligence: "Risk Intelligence",
};

export function AgentExecutionStatus({ executions, partialFailures }: Props) {
  if (!executions || executions.length === 0) return null;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-1.5">
        {executions.map((exec) => {
          const label = AGENT_LABELS[exec.agentId] || formatAgentDisplayName(exec.agentId);
          const isOk = exec.status === "SUCCEEDED";
          const isTimeout = exec.status === "TIMED_OUT";
          const sanitizedError = exec.error
            ? sanitizeUserFacingError(exec.error, exec.status)
            : null;

          return (
            <span
              key={exec.agentId}
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
                isOk
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                  : isTimeout
                    ? "border-amber-500/30 bg-amber-500/10 text-amber-300"
                    : "border-rose-500/30 bg-rose-500/10 text-rose-300"
              }`}
              title={sanitizedError || `${label}: ${exec.status}`}
            >
              {isOk ? (
                <CheckCircle2 className="h-3 w-3" />
              ) : isTimeout ? (
                <Clock className="h-3 w-3" />
              ) : (
                <XCircle className="h-3 w-3" />
              )}
              <span>{label}</span>
            </span>
          );
        })}
      </div>

      {partialFailures && partialFailures.length > 0 && (
        <div className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
          <div>
            <span className="font-semibold">Partial Research Available: </span>
            {partialFailures
              .map(
                (f) =>
                  `${AGENT_LABELS[f.agentId] || formatAgentDisplayName(f.agentId)}: ${sanitizeUserFacingError(f.error, f.status)}`
              )
              .join(" • ")}
          </div>
        </div>
      )}
    </div>
  );
}

