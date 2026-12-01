"use client";

import React from "react";
import type { AIUsageSummaryResponse } from "./types";

interface AIUsageDashboardProps {
  usage: AIUsageSummaryResponse | null;
  loading: boolean;
  error: string | null;
  providerFilter: string;
  dateFilter: string;
  onProviderFilterChange: (provider: string) => void;
  onDateFilterChange: (date: string) => void;
  onRefresh: () => void;
}

export function AIUsageDashboard({
  usage,
  loading,
  error,
  providerFilter,
  dateFilter,
  onProviderFilterChange,
  onDateFilterChange,
  onRefresh,
}: AIUsageDashboardProps) {
  return (
    <div
      data-testid="ai-usage-dashboard"
      className="border-b border-slate-800 bg-slate-900/90 px-4 py-3 text-xs text-slate-200"
    >
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="font-semibold text-slate-100">
          AI Usage &amp; Provider Observability
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filter by provider"
            value={providerFilter}
            onChange={(e) => onProviderFilterChange(e.target.value)}
            className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] text-slate-200"
          >
            <option value="">All Providers</option>
            <option value="gemini">Gemini</option>
            <option value="groq">Groq</option>
            <option value="openai">OpenAI</option>
            <option value="deterministic">Deterministic</option>
          </select>
          <input
            aria-label="Filter by date"
            type="date"
            value={dateFilter}
            onChange={(e) => onDateFilterChange(e.target.value)}
            className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] text-slate-200"
          />
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            className="rounded border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] text-slate-200 hover:bg-slate-700 disabled:opacity-50"
          >
            {loading ? "Loading..." : "Refresh"}
          </button>
        </div>
      </div>

      {error ? (
        <div className="rounded border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-rose-300">
          {error}
        </div>
      ) : loading && !usage ? (
        <div className="py-2 text-slate-400">Loading usage metrics...</div>
      ) : usage ? (
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-5 lg:grid-cols-9">
          <MetricCard label="Total Requests" value={usage.totalRequests} />
          <MetricCard
            label="Live Generations"
            value={usage.successfulLiveGenerations}
          />
          <MetricCard label="Gemini" value={usage.geminiRequests} />
          <MetricCard label="Groq" value={usage.groqRequests} />
          <MetricCard label="Provider Errors" value={usage.providerErrors} />
          <MetricCard label="Rate Limits" value={usage.rateLimitEvents} />
          <MetricCard label="Cache Hit Rate" value={`${usage.cacheHitRate}%`} />
          <MetricCard
            label="Det. Fallbacks"
            value={usage.deterministicFallbackCount}
          />
          <MetricCard
            label="Avg Latency"
            value={`${usage.averageLatencyMs}ms`}
          />
        </div>
      ) : (
        <div className="py-2 text-slate-400">No recorded usage metrics yet.</div>
      )}
    </div>
  );
}

function MetricCard({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-lg border border-slate-800 bg-slate-950/70 px-2.5 py-1.5">
      <div className="text-[10px] text-slate-400">{label}</div>
      <div className="mt-0.5 text-sm font-semibold text-slate-100">{value}</div>
    </div>
  );
}

