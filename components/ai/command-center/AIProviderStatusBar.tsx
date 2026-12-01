"use client";

import React from "react";
import type {
  AIHealthResponse,
  AIProviderHealthStatus,
  AIResponseStatus,
} from "./types";

interface AIProviderStatusBarProps {
  health: AIHealthResponse | null;
  healthLoading: boolean;
  healthError: string | null;
  lastResponseStatus: AIResponseStatus | null;
  lastLatencyMs: number | null;
  lastCacheHitCount: number | null;
  lastCacheTotalCount: number | null;
  showUsage: boolean;
  onToggleUsage: () => void;
  onRefreshStatus: () => void;
}

const PROVIDER_BADGE: Record<AIProviderHealthStatus, string> = {
  AVAILABLE: "border-emerald-500/40 bg-emerald-500/10 text-emerald-300",
  COOLDOWN: "border-amber-500/40 bg-amber-500/10 text-amber-300",
  RATE_LIMITED: "border-rose-500/40 bg-rose-500/10 text-rose-300",
  UNREACHABLE: "border-rose-500/40 bg-rose-500/10 text-rose-300",
  NOT_CONFIGURED: "border-slate-700 bg-slate-800/70 text-slate-400",
};

const RESPONSE_LABEL: Record<
  AIResponseStatus,
  { text: string; className: string }
> = {
  LIVE_AI: {
    text: "LIVE AI",
    className: "border-emerald-500/40 bg-emerald-500/15 text-emerald-300",
  },
  CACHED_EVIDENCE: {
    text: "CACHED EVIDENCE",
    className: "border-cyan-500/40 bg-cyan-500/15 text-cyan-300",
  },
  PARTIAL: {
    text: "PARTIAL",
    className: "border-amber-500/40 bg-amber-500/15 text-amber-300",
  },
  RATE_LIMITED: {
    text: "RATE LIMITED",
    className: "border-rose-500/40 bg-rose-500/15 text-rose-300",
  },
  DETERMINISTIC_FALLBACK: {
    text: "DETERMINISTIC FALLBACK",
    className: "border-amber-500/40 bg-amber-500/10 text-amber-200",
  },
  NO_DATA: {
    text: "NO DATA",
    className: "border-slate-600 bg-slate-800 text-slate-300",
  },
};

export function AIProviderStatusBar({
  health,
  healthLoading,
  healthError,
  lastResponseStatus,
  lastLatencyMs,
  lastCacheHitCount,
  lastCacheTotalCount,
  showUsage,
  onToggleUsage,
  onRefreshStatus,
}: AIProviderStatusBarProps) {
  const primaryName = health?.primaryProvider ?? "gemini";
  const fallbackName = health?.fallbackProvider ?? "groq";
  const primaryState = health?.rateLimitStates?.[primaryName];
  const fallbackState = fallbackName
    ? health?.rateLimitStates?.[fallbackName]
    : undefined;

  const primaryStatus: AIProviderHealthStatus =
    primaryState?.status ?? (health ? "AVAILABLE" : "NOT_CONFIGURED");
  const fallbackStatus: AIProviderHealthStatus =
    fallbackState?.status ??
    (health?.fallbackConfigured ? "AVAILABLE" : "NOT_CONFIGURED");

  const activeCooldownMs = Math.max(
    primaryState?.cooldownRemainingMs ?? 0,
    fallbackState?.cooldownRemainingMs ?? 0
  );

  const responseBadge = lastResponseStatus
    ? RESPONSE_LABEL[lastResponseStatus]
    : null;

  return (
    <div
      data-testid="ai-provider-status-bar"
      className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 bg-slate-900/70 px-4 py-2 text-[11px] text-slate-300"
    >
      <div className="flex flex-wrap items-center gap-2">
        {healthLoading && !health ? (
          <span className="text-slate-400">Checking provider status...</span>
        ) : healthError ? (
          <span className="text-rose-300">{healthError}</span>
        ) : (
          <>
            <span
              className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-medium ${PROVIDER_BADGE[primaryStatus]}`}
            >
              Primary ({primaryName}): {primaryStatus}
            </span>

            {fallbackName && (
              <span
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-medium ${PROVIDER_BADGE[fallbackStatus]}`}
              >
                Fallback ({fallbackName}): {fallbackStatus}
              </span>
            )}

            {activeCooldownMs > 0 && (
              <span className="rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-amber-300">
                Cooldown: {Math.ceil(activeCooldownMs / 1000)}s
              </span>
            )}

            {health?.lastSuccessfulProvider && (
              <span className="text-slate-400">
                Last OK:{" "}
                <span className="font-medium text-slate-200">
                  {health.lastSuccessfulProvider}
                </span>
              </span>
            )}
          </>
        )}

        {responseBadge && (
          <span
            data-testid="ai-response-status-badge"
            className={`rounded-md border px-2 py-0.5 font-semibold tracking-wide ${responseBadge.className}`}
          >
            {responseBadge.text}
          </span>
        )}

        {lastCacheHitCount !== null &&
          lastCacheTotalCount !== null &&
          lastCacheTotalCount > 0 && (
            <span className="text-slate-400">
              Cache: {lastCacheHitCount}/{lastCacheTotalCount}
            </span>
          )}

        {lastLatencyMs !== null && (
          <span className="text-slate-400">{lastLatencyMs}ms</span>
        )}
      </div>

      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onRefreshStatus}
          disabled={healthLoading}
          className="rounded border border-slate-700 bg-slate-800/80 px-2 py-0.5 text-[11px] text-slate-300 hover:border-slate-600 hover:text-white disabled:opacity-50"
        >
          Refresh
        </button>
        <button
          type="button"
          onClick={onToggleUsage}
          className="rounded border border-indigo-500/40 bg-indigo-500/10 px-2 py-0.5 text-[11px] font-medium text-indigo-300 hover:bg-indigo-500/20"
        >
          {showUsage ? "Hide Usage" : "Usage"}
        </button>
      </div>
    </div>
  );
}

