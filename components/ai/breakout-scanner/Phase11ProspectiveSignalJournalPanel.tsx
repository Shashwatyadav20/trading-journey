"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  BookOpen,
  Loader2,
  Lock,
  RefreshCw,
  Search,
} from "lucide-react";
import {
  PHASE11_AUTO_PAPER_ENABLED,
  PHASE11_BROKER_EXECUTION_ENABLED,
  PHASE11_EXECUTION_DISCLAIMER,
  PHASE11_LIVE_TRADING_ENABLED,
  type Phase11DataQualityEventRecord,
  type Phase11ExitModelId,
  type Phase11ImmutableSignalSnapshot,
  type Phase11JournalSectionTab,
  type Phase11ProspectiveSignalJournalReport,
  type Phase11SignalOutcomeRecord,
} from "../../../lib/ai/aiPhase11ProspectiveJournalTypes";

type Phase11AnalyticsViewTab =
  | "PROSPECTIVE_RESULTS"
  | "HISTORICAL_BACKTEST_RESULTS"
  | "SIMULATED_EXIT_MODELS"
  | "PAPER_READINESS_SCORECARD";

function fmtInr(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  return `₹${v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fmtPct(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  return `${v >= 0 ? "+" : ""}${v.toFixed(2)}%`;
}

export function Phase11ProspectiveSignalJournalPanel({
  onSelectSymbol,
}: {
  onSelectSymbol?: (symbol: string) => void;
}) {
  const [report, setReport] = useState<Phase11ProspectiveSignalJournalReport | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const [activeSection, setActiveSection] =
    useState<Phase11JournalSectionTab>("B_ACTIVE_OUTCOME_TRACKING");
  const [analyticsTab, setAnalyticsTab] =
    useState<Phase11AnalyticsViewTab>("PROSPECTIVE_RESULTS");

  // Filters
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [patternFilter, setPatternFilter] = useState<string>("ALL");
  const [regimeFilter, setRegimeFilter] = useState<string>("ALL");
  const [freshnessFilter, setFreshnessFilter] = useState<string>("ALL");
  const [prospectiveOnlyFilter, setProspectiveOnlyFilter] = useState<
    "ALL" | "PROSPECTIVE_ONLY" | "HISTORICAL_SEEDED"
  >("ALL");
  const [minRiskReward, setMinRiskReward] = useState<string>("ALL");
  const [dateFilter, setDateFilter] = useState<string>("");
  const [selectedExitModelFilter, setSelectedExitModelFilter] = useState<
    Phase11ExitModelId | "ALL"
  >("ALL");

  const [page, setPage] = useState<number>(1);
  const pageSize = 20;

  const fetchReport = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/ai/phase11-prospective-journal", {
        cache: "no-store",
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        throw new Error(json.error ?? "Failed to fetch Phase 11 report");
      }
      setReport(json.report as Phase11ProspectiveSignalJournalReport);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load Phase 11 journal");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchReport();
  }, []);

  const outcomeRowsForSection = useMemo((): Phase11SignalOutcomeRecord[] => {
    if (!report) return [];
    const js = report.journalSections;
    switch (activeSection) {
      case "B_ACTIVE_OUTCOME_TRACKING":
        return js.activeOutcomeTracking;
      case "C_TARGET_HIT":
        return js.targetHit;
      case "D_STOP_HIT":
        return js.stopHit;
      case "E_BREAKOUT_FAILED":
        return js.breakoutFailed;
      case "F_INVALIDATED":
        return js.invalidated;
      case "G_FINALIZED":
        return js.finalized;
      default:
        return [];
    }
  }, [report, activeSection]);

  const snapshotRowsForSection = useMemo((): Phase11ImmutableSignalSnapshot[] => {
    if (!report) return [];
    const js = report.journalSections;
    if (activeSection === "A_NEW_SIGNALS") return js.newSignals;
    if (activeSection === "H_REJECTED_SETUPS") return js.rejectedSetups;
    return [];
  }, [report, activeSection]);

  const filteredOutcomes = useMemo(() => {
    return outcomeRowsForSection.filter((o) => {
      if (searchQuery.trim()) {
        const q = searchQuery.trim().toUpperCase();
        if (
          !o.symbol.toUpperCase().includes(q) &&
          !o.companyName.toUpperCase().includes(q) &&
          !o.signalId.toUpperCase().includes(q)
        ) {
          return false;
        }
      }
      if (patternFilter !== "ALL" && o.patternVariant !== patternFilter) return false;
      if (regimeFilter !== "ALL" && o.marketRegimeAtSignal !== regimeFilter) return false;
      if (freshnessFilter !== "ALL" && o.dataFreshness !== freshnessFilter) return false;
      if (prospectiveOnlyFilter === "PROSPECTIVE_ONLY" && !o.isProspective) return false;
      if (prospectiveOnlyFilter === "HISTORICAL_SEEDED" && o.isProspective) return false;
      if (minRiskReward !== "ALL") {
        const minRr = Number(minRiskReward);
        if ((o.riskReward ?? 0) < minRr) return false;
      }
      if (dateFilter.trim()) {
        if (!o.lastEvaluatedCandleIst.startsWith(dateFilter.trim())) return false;
      }
      return true;
    });
  }, [
    outcomeRowsForSection,
    searchQuery,
    patternFilter,
    regimeFilter,
    freshnessFilter,
    prospectiveOnlyFilter,
    minRiskReward,
    dateFilter,
  ]);

  const filteredSnapshots = useMemo(() => {
    return snapshotRowsForSection.filter((s) => {
      if (searchQuery.trim()) {
        const q = searchQuery.trim().toUpperCase();
        if (
          !s.symbol.toUpperCase().includes(q) &&
          !s.companyName.toUpperCase().includes(q) &&
          !s.signalId.toUpperCase().includes(q)
        ) {
          return false;
        }
      }
      if (patternFilter !== "ALL" && s.patternVariant !== patternFilter) return false;
      if (regimeFilter !== "ALL" && s.marketRegime !== regimeFilter) return false;
      if (freshnessFilter !== "ALL" && s.dataFreshness !== freshnessFilter) return false;
      if (prospectiveOnlyFilter === "PROSPECTIVE_ONLY" && !s.isProspective) return false;
      if (prospectiveOnlyFilter === "HISTORICAL_SEEDED" && s.isProspective) return false;
      if (minRiskReward !== "ALL") {
        const minRr = Number(minRiskReward);
        if ((s.riskReward ?? 0) < minRr) return false;
      }
      if (dateFilter.trim()) {
        if (!s.completed4hCandleTimestampIst.startsWith(dateFilter.trim())) return false;
      }
      return true;
    });
  }, [
    snapshotRowsForSection,
    searchQuery,
    patternFilter,
    regimeFilter,
    freshnessFilter,
    prospectiveOnlyFilter,
    minRiskReward,
    dateFilter,
  ]);

  if (loading) {
    return (
      <div className="p-8 rounded-2xl bg-[#0d1322] border border-slate-800 flex items-center justify-center gap-2 text-xs text-slate-300">
        <Loader2 className="w-4 h-4 animate-spin text-cyan-400" />
        <span>Loading Phase 11 Prospective 4H Signal Journal &amp; Immutable Ledger...</span>
      </div>
    );
  }

  if (error || !report) {
    return (
      <div className="p-6 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-200 space-y-2">
        <div className="font-bold flex items-center gap-1.5">
          <AlertTriangle className="w-4 h-4 text-rose-400" />
          <span>Phase 11 Prospective Signal Journal Error</span>
        </div>
        <p>{error ?? "Report unavailable"}</p>
      </div>
    );
  }

  const sections: Array<{
    id: Phase11JournalSectionTab;
    label: string;
    count: number;
    badgeClass: string;
  }> = [
    {
      id: "A_NEW_SIGNALS",
      label: "A. NEW SIGNALS (0B Elapsed)",
      count: report.summaryCounts.genuinelyProspectiveSignalsCount,
      badgeClass: "border-cyan-500/40 text-cyan-300",
    },
    {
      id: "B_ACTIVE_OUTCOME_TRACKING",
      label: "B. ACTIVE OUTCOME TRACKING",
      count: report.summaryCounts.activeOutcomeTrackingCount,
      badgeClass: "border-indigo-500/40 text-indigo-300",
    },
    {
      id: "C_TARGET_HIT",
      label: "C. TARGET HIT",
      count: report.summaryCounts.targetHitCount,
      badgeClass: "border-emerald-500/40 text-emerald-300",
    },
    {
      id: "D_STOP_HIT",
      label: "D. STOP HIT",
      count: report.summaryCounts.stopHitCount,
      badgeClass: "border-rose-500/40 text-rose-300",
    },
    {
      id: "E_BREAKOUT_FAILED",
      label: "E. BREAKOUT FAILED",
      count: report.summaryCounts.breakoutFailedCount,
      badgeClass: "border-amber-500/40 text-amber-300",
    },
    {
      id: "F_INVALIDATED",
      label: "F. INVALIDATED",
      count: report.summaryCounts.invalidatedCount,
      badgeClass: "border-rose-500/30 text-rose-200",
    },
    {
      id: "G_FINALIZED",
      label: "G. FINALIZED",
      count: report.summaryCounts.finalizedCount,
      badgeClass: "border-emerald-500/30 text-emerald-200",
    },
    {
      id: "H_REJECTED_SETUPS",
      label: "H. REJECTED SETUPS",
      count: report.summaryCounts.rejectedSetupsCount,
      badgeClass: "border-slate-700 text-slate-300",
    },
    {
      id: "I_DATA_QUALITY_ALERTS",
      label: "I. DATA QUALITY ALERTS",
      count: report.summaryCounts.dataQualityAlertsCount,
      badgeClass: "border-amber-500/30 text-amber-200",
    },
  ];

  const isSnapshotSection =
    activeSection === "A_NEW_SIGNALS" || activeSection === "H_REJECTED_SETUPS";
  const activeCount = isSnapshotSection
    ? filteredSnapshots.length
    : filteredOutcomes.length;
  const totalPages = Math.max(1, Math.ceil(activeCount / pageSize));
  const paginatedOutcomes = filteredOutcomes.slice(
    (page - 1) * pageSize,
    page * pageSize
  );
  const paginatedSnapshots = filteredSnapshots.slice(
    (page - 1) * pageSize,
    page * pageSize
  );

  return (
    <div className="space-y-4">
      {/* Header Banner */}
      <div className="p-4 rounded-2xl bg-[#0d1322] border border-cyan-500/30 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <BookOpen className="w-5 h-5 text-cyan-400" />
              <h2 className="text-sm font-bold text-slate-100">
                Phase 11 — Prospective 4H Signal Journal, Immutable Snapshots &amp; Paper-Readiness Evidence
              </h2>
              <span className="text-[10px] px-2.5 py-0.5 rounded-full font-mono font-bold bg-amber-500/20 text-amber-300 border border-amber-500/40">
                {PHASE11_EXECUTION_DISCLAIMER}
              </span>
              <span className="text-[10px] px-2.5 py-0.5 rounded-full font-mono font-bold bg-rose-500/15 text-rose-300 border border-rose-500/30 flex items-center gap-1">
                <Lock className="w-3 h-3" />
                AUTO PAPER: {PHASE11_AUTO_PAPER_ENABLED ? "ON" : "OFF"} · LIVE:{" "}
                {PHASE11_LIVE_TRADING_ENABLED ? "ON" : "OFF"} · BROKER:{" "}
                {PHASE11_BROKER_EXECUTION_ENABLED ? "ON" : "OFF"}
              </span>
            </div>
            <p className="text-[11px] text-slate-400">
              Tracks 8 independent 4H research candidates and 8 hypothetical exit model ledgers with frozen point-in-time snapshots (`Object.freeze`), zero hindsight rewriting, and strict separation between Genuinely Prospective Signals ({report.summaryCounts.genuinelyProspectiveSignalsCount}) and Historical Backtest Seeded Signals ({report.summaryCounts.historicalSeededSignalsCount}).
            </p>
          </div>
          <button
            type="button"
            onClick={() => void fetchReport()}
            className="px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs text-slate-200 flex items-center gap-1.5 cursor-pointer self-start"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Reload Journal</span>
          </button>
        </div>

        {/* Summary Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2 text-xs">
          <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
            <div className="text-[10px] text-slate-400">Immutable Snapshots</div>
            <div className="text-sm font-bold font-mono text-slate-100">
              {report.summaryCounts.totalSnapshotsCount}
            </div>
            <div className="text-[10px] text-cyan-300 font-mono">Frozen (Object.freeze)</div>
          </div>
          <div className="p-2.5 rounded-xl bg-slate-900/80 border border-cyan-500/30">
            <div className="text-[10px] text-cyan-300">Genuinely Prospective</div>
            <div className="text-sm font-bold font-mono text-cyan-300">
              {report.summaryCounts.genuinelyProspectiveSignalsCount}
            </div>
            <div className="text-[10px] text-slate-400 font-mono">0 Future Bars at Capture</div>
          </div>
          <div className="p-2.5 rounded-xl bg-slate-900/80 border border-indigo-500/30">
            <div className="text-[10px] text-indigo-300">Historical Seeded</div>
            <div className="text-sm font-bold font-mono text-indigo-300">
              {report.summaryCounts.historicalSeededSignalsCount}
            </div>
            <div className="text-[10px] text-slate-400 font-mono">Separately Labeled</div>
          </div>
          <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
            <div className="text-[10px] text-slate-400">Active Outcome Tracking</div>
            <div className="text-sm font-bold font-mono text-amber-300">
              {report.summaryCounts.activeOutcomeTrackingCount}
            </div>
            <div className="text-[10px] text-slate-400 font-mono">&lt; 12 Bars Elapsed</div>
          </div>
          <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
            <div className="text-[10px] text-slate-400">Target / Stop Hit</div>
            <div className="text-sm font-bold font-mono text-emerald-300">
              {report.summaryCounts.targetHitCount} /{" "}
              <span className="text-rose-300">{report.summaryCounts.stopHitCount}</span>
            </div>
            <div className="text-[10px] text-slate-400 font-mono">
              Failed: {report.summaryCounts.breakoutFailedCount}
            </div>
          </div>
          <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
            <div className="text-[10px] text-slate-400">Rejected Setups</div>
            <div className="text-sm font-bold font-mono text-rose-300">
              {report.summaryCounts.rejectedSetupsCount}
            </div>
            <div className="text-[10px] text-slate-400 font-mono">Persisted &amp; Tracked</div>
          </div>
          <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
            <div className="text-[10px] text-slate-400">Exit Model Ledger Rows</div>
            <div className="text-sm font-bold font-mono text-violet-300">
              {report.summaryCounts.exitModelOutcomeRowsCount}
            </div>
            <div className="text-[10px] text-slate-400 font-mono">8 Exit Models × Signals</div>
          </div>
          <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
            <div className="text-[10px] text-slate-400">Completed 4H Candles</div>
            <div className="text-sm font-bold font-mono text-emerald-300">
              {report.dataReliabilitySummary.validCompleted4hCandlesCount.toLocaleString("en-IN")}
            </div>
            <div className="text-[10px] text-slate-400 font-mono">
              Blocked Inc: {report.dataReliabilitySummary.incompleteCandlesBlockedCount}
            </div>
          </div>
        </div>
      </div>

      {/* Separated Results Analytics Tabs (Part 10, 11, 13) */}
      <div className="p-4 rounded-2xl bg-[#0d1322] border border-slate-800 space-y-3">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => setAnalyticsTab("PROSPECTIVE_RESULTS")}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer border ${
                analyticsTab === "PROSPECTIVE_RESULTS"
                  ? "bg-cyan-500/20 text-cyan-300 border-cyan-500/40"
                  : "bg-slate-900 text-slate-400 border-slate-800"
              }`}
            >
              1. PROSPECTIVE RESULTS (Forward Only)
            </button>
            <button
              type="button"
              onClick={() => setAnalyticsTab("HISTORICAL_BACKTEST_RESULTS")}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer border ${
                analyticsTab === "HISTORICAL_BACKTEST_RESULTS"
                  ? "bg-indigo-500/20 text-indigo-300 border-indigo-500/40"
                  : "bg-slate-900 text-slate-400 border-slate-800"
              }`}
            >
              2. HISTORICAL BACKTEST RESULTS (Seeded)
            </button>
            <button
              type="button"
              onClick={() => setAnalyticsTab("SIMULATED_EXIT_MODELS")}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer border ${
                analyticsTab === "SIMULATED_EXIT_MODELS"
                  ? "bg-violet-500/20 text-violet-300 border-violet-500/40"
                  : "bg-slate-900 text-slate-400 border-slate-800"
              }`}
            >
              3. SIMULATED EXIT MODEL RESULTS (Models A–H)
            </button>
            <button
              type="button"
              onClick={() => setAnalyticsTab("PAPER_READINESS_SCORECARD")}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer border ${
                analyticsTab === "PAPER_READINESS_SCORECARD"
                  ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/40"
                  : "bg-slate-900 text-slate-400 border-slate-800"
              }`}
            >
              4. PAPER-READINESS SCORECARD
            </button>
          </div>
          <span className="text-[10px] font-mono text-amber-300">
            Prospective &amp; Historical Backtest numbers are NEVER combined into a single misleading figure.
          </span>
        </div>

        {analyticsTab === "PROSPECTIVE_RESULTS" && (
          <div className="space-y-2">
            <div className="text-xs text-cyan-300 font-semibold">
              Genuinely Prospective Signals (Captured at the Latest Completed 4H Session Block with 0 Future Candles Known at Snapshot Time)
            </div>
            <div className="overflow-x-auto rounded-xl border border-slate-800">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-900 text-slate-400 border-b border-slate-800 text-[10px] uppercase">
                    <th className="py-2 px-3">Research Candidate</th>
                    <th className="py-2 px-3">Prospective Signals</th>
                    <th className="py-2 px-3">Matured (≥1 Bar)</th>
                    <th className="py-2 px-3">Win Rate</th>
                    <th className="py-2 px-3">Avg Return</th>
                    <th className="py-2 px-3">Profit Factor</th>
                    <th className="py-2 px-3">Expectancy</th>
                    <th className="py-2 px-3">Avg MFE / MAE</th>
                    <th className="py-2 px-3">% Reach 1R / 2R / 3R</th>
                    <th className="py-2 px-3">Label</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {report.prospectiveAnalyticsByCandidate.map((c) => (
                    <tr key={c.patternVariant} className="hover:bg-slate-900/50">
                      <td className="py-2 px-3 font-mono font-bold text-slate-100">
                        <div>{c.patternVariant}</div>
                        <div className="text-[10px] text-slate-400 font-normal">
                          {c.patternLabel}
                        </div>
                      </td>
                      <td className="py-2 px-3 font-mono text-cyan-300 font-bold">
                        {c.breakoutConfirmedCount}
                      </td>
                      <td className="py-2 px-3 font-mono">{c.maturedSignalsCount}</td>
                      <td className="py-2 px-3 font-mono">{c.winRatePct}%</td>
                      <td className="py-2 px-3 font-mono">{fmtPct(c.avgReturnPct)}</td>
                      <td className="py-2 px-3 font-mono">{c.profitFactor}</td>
                      <td className="py-2 px-3 font-mono">
                        {fmtPct(c.expectancyPctPerSignal)}
                      </td>
                      <td className="py-2 px-3 font-mono">
                        {fmtPct(c.avgMfePct)} / {fmtPct(c.avgMaePct)}
                      </td>
                      <td className="py-2 px-3 font-mono">
                        {c.hit1RFrequencyPct}% / {c.hit2RFrequencyPct}% /{" "}
                        {c.hit3RFrequencyPct}%
                      </td>
                      <td className="py-2 px-3">
                        <span className="text-[9px] px-1.5 py-0.5 rounded font-mono bg-amber-500/15 text-amber-300 border border-amber-500/30">
                          {PHASE11_EXECUTION_DISCLAIMER}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {analyticsTab === "HISTORICAL_BACKTEST_RESULTS" && (
          <div className="space-y-2">
            <div className="text-xs text-indigo-300 font-semibold">
              Historical Backtest Seeded Signals (Reconstructed Chronologically Bar-by-Bar from Completed 4H Candles — Strictly Separated from Prospective Counts)
            </div>
            <div className="overflow-x-auto rounded-xl border border-slate-800">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-900 text-slate-400 border-b border-slate-800 text-[10px] uppercase">
                    <th className="py-2 px-3">Research Candidate</th>
                    <th className="py-2 px-3">Historical Signals</th>
                    <th className="py-2 px-3">Matured</th>
                    <th className="py-2 px-3">Win Rate</th>
                    <th className="py-2 px-3">Avg / Median Return</th>
                    <th className="py-2 px-3">Profit Factor</th>
                    <th className="py-2 px-3">Expectancy</th>
                    <th className="py-2 px-3">Max DD</th>
                    <th className="py-2 px-3">Avg MFE / MAE</th>
                    <th className="py-2 px-3">% Reach 1R / 2R / 3R</th>
                    <th className="py-2 px-3">Failed Breakouts</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {report.historicalAnalyticsByCandidate.map((c) => (
                    <tr key={c.patternVariant} className="hover:bg-slate-900/50">
                      <td className="py-2 px-3 font-mono font-bold text-slate-100">
                        <div>{c.patternVariant}</div>
                        <div className="text-[10px] text-slate-400 font-normal">
                          {c.patternLabel}
                        </div>
                      </td>
                      <td className="py-2 px-3 font-mono text-indigo-300 font-bold">
                        {c.breakoutConfirmedCount}
                      </td>
                      <td className="py-2 px-3 font-mono">{c.maturedSignalsCount}</td>
                      <td className="py-2 px-3 font-mono">{c.winRatePct}%</td>
                      <td className="py-2 px-3 font-mono">
                        {fmtPct(c.avgReturnPct)} / {fmtPct(c.medianReturnPct)}
                      </td>
                      <td className="py-2 px-3 font-mono font-bold text-cyan-300">
                        {c.profitFactor}
                      </td>
                      <td className="py-2 px-3 font-mono">
                        {fmtPct(c.expectancyPctPerSignal)}
                      </td>
                      <td className="py-2 px-3 font-mono text-rose-300">
                        {c.maxDrawdownPct}%
                      </td>
                      <td className="py-2 px-3 font-mono">
                        {fmtPct(c.avgMfePct)} / {fmtPct(c.avgMaePct)}
                      </td>
                      <td className="py-2 px-3 font-mono">
                        {c.hit1RFrequencyPct}% / {c.hit2RFrequencyPct}% /{" "}
                        {c.hit3RFrequencyPct}%
                      </td>
                      <td className="py-2 px-3 font-mono text-amber-300">
                        {c.failedBreakoutCount}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {analyticsTab === "SIMULATED_EXIT_MODELS" && (
          <div className="space-y-2">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div className="text-xs text-violet-300 font-semibold">
                8 Hypothetical Exit Models Evaluated Across Confirmed Signals (Cost Model: 0.43% Round-Trip Slippage + Brokerage + STT/NSE Charges)
              </div>
              <select
                value={selectedExitModelFilter}
                onChange={(e) =>
                  setSelectedExitModelFilter(e.target.value as Phase11ExitModelId | "ALL")
                }
                className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-200 font-mono"
              >
                <option value="ALL">All 8 Exit Models</option>
                <option value="MODEL_A_FIXED_1R">MODEL_A_FIXED_1R</option>
                <option value="MODEL_B_FIXED_1_5R">MODEL_B_FIXED_1_5R</option>
                <option value="MODEL_C_FIXED_2R">MODEL_C_FIXED_2R</option>
                <option value="MODEL_D_FIXED_3R">MODEL_D_FIXED_3R</option>
                <option value="MODEL_E_1_8_ATR_TRAILING">MODEL_E_1_8_ATR_TRAILING</option>
                <option value="MODEL_F_ATR_TRAILING">MODEL_F_ATR_TRAILING</option>
                <option value="MODEL_G_STRUCTURAL_TRAILING">MODEL_G_STRUCTURAL_TRAILING</option>
                <option value="MODEL_H_BREAKOUT_FAILURE_EXIT">MODEL_H_BREAKOUT_FAILURE_EXIT</option>
              </select>
            </div>
            <div className="overflow-x-auto rounded-xl border border-slate-800">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-900 text-slate-400 border-b border-slate-800 text-[10px] uppercase">
                    <th className="py-2 px-3">Exit Model</th>
                    <th className="py-2 px-3">Description</th>
                    <th className="py-2 px-3">Completed Signals</th>
                    <th className="py-2 px-3">Win Rate</th>
                    <th className="py-2 px-3">Gross Return</th>
                    <th className="py-2 px-3">Net Return (Post-Cost)</th>
                    <th className="py-2 px-3">Net R</th>
                    <th className="py-2 px-3">Net PF</th>
                    <th className="py-2 px-3">Max DD</th>
                    <th className="py-2 px-3">Target / Stop / Trail</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {report.simulatedExitModelLedgers
                    .filter(
                      (m) =>
                        selectedExitModelFilter === "ALL" ||
                        m.exitModelId === selectedExitModelFilter
                    )
                    .map((m) => (
                      <tr key={m.exitModelId} className="hover:bg-slate-900/50">
                        <td className="py-2 px-3 font-mono font-bold text-violet-300">
                          {m.exitModelId}
                        </td>
                        <td className="py-2 px-3 text-slate-300">{m.exitModelLabel}</td>
                        <td className="py-2 px-3 font-mono">{m.completedOutcomesCount}</td>
                        <td className="py-2 px-3 font-mono">{m.winRatePct}%</td>
                        <td className="py-2 px-3 font-mono">{fmtPct(m.avgGrossReturnPct)}</td>
                        <td
                          className={`py-2 px-3 font-mono font-bold ${
                            m.avgNetReturnPct > 0 ? "text-emerald-300" : "text-rose-300"
                          }`}
                        >
                          {fmtPct(m.avgNetReturnPct)}
                        </td>
                        <td className="py-2 px-3 font-mono">{m.avgNetR}R</td>
                        <td className="py-2 px-3 font-mono font-bold text-cyan-300">
                          {m.profitFactorNet}
                        </td>
                        <td className="py-2 px-3 font-mono text-rose-300">
                          {m.maxDrawdownPct}%
                        </td>
                        <td className="py-2 px-3 font-mono">
                          {m.targetHitCount} / {m.stopHitCount} /{" "}
                          {m.trailingOrStructureExitCount}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {analyticsTab === "PAPER_READINESS_SCORECARD" && (
          <div className="space-y-2">
            <div className="text-xs text-emerald-300 font-semibold">
              Phase 11 Paper-Readiness Scorecard — All Criteria Must Pass Prospectively Before Manual Paper-Trading Review
            </div>
            <div className="overflow-x-auto rounded-xl border border-slate-800">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-900 text-slate-400 border-b border-slate-800 text-[10px] uppercase">
                    <th className="py-2 px-3">Candidate</th>
                    <th className="py-2 px-3">Readiness Verdict</th>
                    <th className="py-2 px-3">Prospective Signals (≥30)</th>
                    <th className="py-2 px-3">Matured 20B (≥30)</th>
                    <th className="py-2 px-3">Profit Factor (&gt;1.25)</th>
                    <th className="py-2 px-3">Expectancy (&gt;0)</th>
                    <th className="py-2 px-3">Max DD (&lt;12%)</th>
                    <th className="py-2 px-3">Explanation</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {report.paperReadinessScorecards.map((sc) => (
                    <tr key={sc.candidateId} className="hover:bg-slate-900/50">
                      <td className="py-2 px-3 font-mono font-bold text-slate-100">
                        <div>{sc.candidateId}</div>
                        <div className="text-[10px] text-slate-400 font-normal">
                          Hist Seeded: {sc.historicalBacktestSignals}
                        </div>
                      </td>
                      <td className="py-2 px-3">
                        <span
                          className={`text-[10px] px-2 py-0.5 rounded-full font-mono font-bold border ${
                            sc.readinessStatus === "PAPER_REVIEW_ELIGIBLE"
                              ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/40"
                              : sc.readinessStatus === "RESEARCH_REVIEW_REQUIRED"
                              ? "bg-cyan-500/20 text-cyan-300 border-cyan-500/40"
                              : sc.readinessStatus === "COLLECTING_EVIDENCE"
                              ? "bg-amber-500/20 text-amber-300 border-amber-500/40"
                              : "bg-rose-500/20 text-rose-300 border-rose-500/40"
                          }`}
                        >
                          {sc.readinessStatus}
                        </span>
                      </td>
                      <td className="py-2 px-3 font-mono">
                        {sc.prospectiveSignalsCollected} /{" "}
                        {sc.requiredMinProspectiveSignals}
                      </td>
                      <td className="py-2 px-3 font-mono">
                        {sc.matured20BarProspectiveSignals} /{" "}
                        {sc.requiredMinMatured20BarSignals}
                      </td>
                      <td className="py-2 px-3 font-mono">{sc.profitFactor}</td>
                      <td className="py-2 px-3 font-mono">{fmtPct(sc.expectancyNetPct)}</td>
                      <td className="py-2 px-3 font-mono">{sc.maxDrawdownPct}%</td>
                      <td className="py-2 px-3 text-[11px] text-slate-300 max-w-md">
                        {sc.summaryReason}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* 9 Journal Section Navigation Tabs (Part 12) */}
      <div className="p-4 rounded-2xl bg-[#0d1322] border border-slate-800 space-y-4">
        <div className="flex items-center gap-2 flex-wrap border-b border-slate-800 pb-3">
          {sections.map((sec) => (
            <button
              key={sec.id}
              type="button"
              onClick={() => {
                setActiveSection(sec.id);
                setPage(1);
              }}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold font-mono cursor-pointer border ${
                activeSection === sec.id
                  ? "bg-cyan-500/20 text-cyan-300 border-cyan-500/50"
                  : `bg-slate-900/90 hover:bg-slate-800 ${sec.badgeClass}`
              }`}
            >
              {sec.label} ({sec.count})
            </button>
          ))}
        </div>

        {/* Filters Bar */}
        {activeSection !== "I_DATA_QUALITY_ALERTS" && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-8 gap-2 text-xs">
            <div className="relative lg:col-span-2">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setPage(1);
                }}
                placeholder="Search symbol, company, signal ID..."
                className="w-full pl-8 pr-3 py-1.5 rounded-xl bg-slate-900 border border-slate-700 text-xs text-slate-100"
              />
            </div>

            <select
              value={patternFilter}
              onChange={(e) => {
                setPatternFilter(e.target.value);
                setPage(1);
              }}
              className="px-2.5 py-1.5 rounded-xl bg-slate-900 border border-slate-700 text-xs text-slate-200 font-mono"
            >
              <option value="ALL">Pattern: All 8 Candidates</option>
              <option value="A_PHASE8_BASELINE_IMPULSE_CONSOLIDATION">A: Phase 8 Baseline</option>
              <option value="B_PHASE9_V17_HIGHER_LOW_CONSOLIDATION">B: Phase 9 V17 HL Base</option>
              <option value="C_2BULL_4CANDLE_BASE">C: 2-Bull + 4-Bar Base</option>
              <option value="D_2BULL_5CANDLE_BASE">D: 2-Bull + 5-Bar Base</option>
              <option value="E_3BULL_4CANDLE_BASE">E: 3-Bull + 4-Bar Base</option>
              <option value="F_3BULL_5CANDLE_BASE">F: 3-Bull + 5-Bar Base</option>
              <option value="G_ATR_TRAILING_STOP_MODEL">G: 1.0x ATR Trailing</option>
              <option value="H_1_8_ATR_TRAILING_STOP_MODEL">H: 1.8x ATR Trailing</option>
            </select>

            <select
              value={regimeFilter}
              onChange={(e) => {
                setRegimeFilter(e.target.value);
                setPage(1);
              }}
              className="px-2.5 py-1.5 rounded-xl bg-slate-900 border border-slate-700 text-xs text-slate-200 font-mono"
            >
              <option value="ALL">Regime: All</option>
              <option value="STRONG_BULLISH">STRONG_BULLISH</option>
              <option value="BULLISH">BULLISH</option>
              <option value="NEUTRAL">NEUTRAL</option>
              <option value="BEARISH">BEARISH</option>
              <option value="STRONG_BEARISH">STRONG_BEARISH</option>
              <option value="HIGH_VOLATILITY">HIGH_VOLATILITY</option>
            </select>

            <select
              value={prospectiveOnlyFilter}
              onChange={(e) => {
                setProspectiveOnlyFilter(
                  e.target.value as "ALL" | "PROSPECTIVE_ONLY" | "HISTORICAL_SEEDED"
                );
                setPage(1);
              }}
              className="px-2.5 py-1.5 rounded-xl bg-slate-900 border border-slate-700 text-xs text-slate-200 font-mono"
            >
              <option value="ALL">Cohort: All Snapshots</option>
              <option value="PROSPECTIVE_ONLY">Genuinely Prospective Only</option>
              <option value="HISTORICAL_SEEDED">Historical Seeded Only</option>
            </select>

            <select
              value={freshnessFilter}
              onChange={(e) => {
                setFreshnessFilter(e.target.value);
                setPage(1);
              }}
              className="px-2.5 py-1.5 rounded-xl bg-slate-900 border border-slate-700 text-xs text-slate-200 font-mono"
            >
              <option value="ALL">Data Quality: All</option>
              <option value="FRESH">FRESH</option>
              <option value="STALE">STALE</option>
              <option value="MISSING">MISSING</option>
            </select>

            <select
              value={minRiskReward}
              onChange={(e) => {
                setMinRiskReward(e.target.value);
                setPage(1);
              }}
              className="px-2.5 py-1.5 rounded-xl bg-slate-900 border border-slate-700 text-xs text-slate-200 font-mono"
            >
              <option value="ALL">R:R: Any</option>
              <option value="1.5">R:R ≥ 1.5</option>
              <option value="2">R:R ≥ 2.0</option>
            </select>

            <input
              type="text"
              value={dateFilter}
              onChange={(e) => {
                setDateFilter(e.target.value);
                setPage(1);
              }}
              placeholder="Date (YYYY-MM-DD)"
              className="px-2.5 py-1.5 rounded-xl bg-slate-900 border border-slate-700 text-xs text-slate-200 font-mono"
            />
          </div>
        )}

        {/* Section I: Data Quality Alerts Table */}
        {activeSection === "I_DATA_QUALITY_ALERTS" ? (
          <div className="space-y-3">
            <div className="text-xs text-amber-300 font-semibold">
              Section I — Data Quality &amp; Market Integrity Alerts ({report.summaryCounts.dataQualityAlertsCount} Total Logged Events; Showing Top {report.journalSections.dataQualityAlerts.length})
            </div>
            <div className="overflow-x-auto rounded-xl border border-slate-800">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-900 text-slate-400 border-b border-slate-800 text-[10px] uppercase">
                    <th className="py-2 px-3">Event ID</th>
                    <th className="py-2 px-3">Symbol</th>
                    <th className="py-2 px-3">Status</th>
                    <th className="py-2 px-3">Freshness</th>
                    <th className="py-2 px-3">Candle Timestamp</th>
                    <th className="py-2 px-3">Details</th>
                    <th className="py-2 px-3">Research Label</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {report.journalSections.dataQualityAlerts
                    .slice(0, 50)
                    .map((ev: Phase11DataQualityEventRecord) => (
                      <tr key={ev.qualityEventId} className="hover:bg-slate-900/50">
                        <td className="py-2 px-3 font-mono text-[11px] text-slate-300">
                          {ev.qualityEventId}
                        </td>
                        <td className="py-2 px-3 font-mono font-bold text-slate-100">
                          {ev.symbol}
                        </td>
                        <td className="py-2 px-3 font-mono text-amber-300">
                          {ev.dataQualityStatus}
                        </td>
                        <td className="py-2 px-3 font-mono">{ev.freshness}</td>
                        <td className="py-2 px-3 font-mono text-slate-400">
                          {ev.candleTimestampIst ?? "—"}
                        </td>
                        <td className="py-2 px-3 text-slate-300">{ev.detail}</td>
                        <td className="py-2 px-3">
                          <span className="text-[9px] px-1.5 py-0.5 rounded font-mono bg-amber-500/15 text-amber-300 border border-amber-500/30">
                            {PHASE11_EXECUTION_DISCLAIMER}
                          </span>
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : isSnapshotSection ? (
          /* Sections A (New Signals) and H (Rejected Setups) Table */
          <div className="space-y-3">
            {paginatedSnapshots.length === 0 ? (
              <div className="p-8 rounded-xl bg-slate-900/60 border border-slate-800 text-center text-xs text-slate-400">
                No signal snapshots match the current section (<strong>{activeSection}</strong>) and filter criteria. Zero signals are fabricated.
              </div>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-slate-800">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-900 text-slate-400 border-b border-slate-800 text-[10px] uppercase">
                      <th className="py-2.5 px-2.5">Stock</th>
                      <th className="py-2.5 px-2.5">Pattern &amp; Version</th>
                      <th className="py-2.5 px-2.5">Signal Time (4H)</th>
                      <th className="py-2.5 px-2.5">Entry Ref</th>
                      <th className="py-2.5 px-2.5">Stop / Target (2R)</th>
                      <th className="py-2.5 px-2.5">Base Range / RVOL</th>
                      <th className="py-2.5 px-2.5">Regime</th>
                      <th className="py-2.5 px-2.5">Freshness</th>
                      <th className="py-2.5 px-2.5">Status / Rejection Reason</th>
                      <th className="py-2.5 px-2.5">Execution Guard</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/80">
                    {paginatedSnapshots.map((s) => (
                      <tr key={s.signalId} className="hover:bg-slate-900/50">
                        <td className="py-2.5 px-2.5">
                          <button
                            type="button"
                            onClick={() => onSelectSymbol?.(s.symbol)}
                            className="font-mono font-bold text-cyan-300 hover:underline cursor-pointer text-left"
                          >
                            {s.symbol}
                          </button>
                          <div className="text-[10px] text-slate-400 truncate max-w-[130px]">
                            {s.companyName}
                          </div>
                        </td>
                        <td className="py-2.5 px-2.5 font-mono">
                          <div className="text-slate-200 font-semibold text-[11px]">
                            {s.patternVariant}
                          </div>
                          <div className="text-[10px] text-slate-400">
                            {s.strategyVersion} · {s.parameterVersion}
                          </div>
                        </td>
                        <td className="py-2.5 px-2.5 font-mono text-[11px] text-slate-300">
                          {s.completed4hCandleTimestampIst.slice(0, 16)}
                        </td>
                        <td className="py-2.5 px-2.5 font-mono text-slate-100">
                          {fmtInr(s.entryReferencePrice)}
                        </td>
                        <td className="py-2.5 px-2.5 font-mono">
                          <div className="text-rose-300">SL: {fmtInr(s.stopLossPrice)}</div>
                          <div className="text-emerald-300">
                            T2R: {fmtInr(s.targetLevels.target2R)}
                          </div>
                        </td>
                        <td className="py-2.5 px-2.5 font-mono">
                          <div>
                            {s.consolidationLength}B ({s.consolidationRangePct ?? "—"}%)
                          </div>
                          <div className="text-[10px] text-slate-400">
                            RVOL: {s.rvol ?? "—"}x
                          </div>
                        </td>
                        <td className="py-2.5 px-2.5 font-mono text-[10px] text-indigo-300">
                          {s.marketRegime}
                        </td>
                        <td className="py-2.5 px-2.5 font-mono text-[10px]">
                          <span
                            className={`px-1.5 py-0.5 rounded ${
                              s.dataFreshness === "FRESH"
                                ? "bg-emerald-500/15 text-emerald-300"
                                : "bg-amber-500/15 text-amber-300"
                            }`}
                          >
                            {s.dataFreshness}
                          </span>
                        </td>
                        <td className="py-2.5 px-2.5 font-mono">
                          {s.rejectionReason ? (
                            <span className="text-[10px] px-2 py-0.5 rounded bg-rose-500/15 text-rose-300 border border-rose-500/30">
                              REJECTED: {s.rejectionReason}
                            </span>
                          ) : (
                            <span className="text-[10px] px-2 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
                              {s.lifecycleStage}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-2.5">
                          <span className="text-[9px] px-1.5 py-0.5 rounded font-mono font-bold bg-amber-500/15 text-amber-300 border border-amber-500/30 whitespace-nowrap">
                            {s.executionDisclaimer}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>
                Page {page} of {totalPages} ({filteredSnapshots.length} snapshots in{" "}
                {activeSection})
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 disabled:opacity-40 cursor-pointer"
                >
                  Previous
                </button>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 disabled:opacity-40 cursor-pointer"
                >
                  Next
                </button>
              </div>
            </div>
          </div>
        ) : (
          /* Sections B - G Outcome Tracking Table */
          <div className="space-y-3">
            {paginatedOutcomes.length === 0 ? (
              <div className="p-8 rounded-xl bg-slate-900/60 border border-slate-800 text-center text-xs text-slate-400">
                No signal outcomes match the current section (<strong>{activeSection}</strong>) and filter criteria. Zero signals are fabricated.
              </div>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-slate-800">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-900 text-slate-400 border-b border-slate-800 text-[10px] uppercase">
                      <th className="py-2.5 px-2.5">Stock</th>
                      <th className="py-2.5 px-2.5">Pattern &amp; Version</th>
                      <th className="py-2.5 px-2.5">Last Eval Time (4H)</th>
                      <th className="py-2.5 px-2.5">Entry Ref</th>
                      <th className="py-2.5 px-2.5">Current Price</th>
                      <th className="py-2.5 px-2.5">Price Change</th>
                      <th className="py-2.5 px-2.5">MFE / MAE</th>
                      <th className="py-2.5 px-2.5">Stop / Target (2R)</th>
                      <th className="py-2.5 px-2.5">R:R</th>
                      <th className="py-2.5 px-2.5">4H Bars Elapsed</th>
                      <th className="py-2.5 px-2.5">Regime</th>
                      <th className="py-2.5 px-2.5">Freshness</th>
                      <th className="py-2.5 px-2.5">Outcome Status</th>
                      <th className="py-2.5 px-2.5">Execution Guard</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/80">
                    {paginatedOutcomes.map((o) => (
                      <tr key={o.signalId} className="hover:bg-slate-900/50">
                        <td className="py-2.5 px-2.5">
                          <button
                            type="button"
                            onClick={() => onSelectSymbol?.(o.symbol)}
                            className="font-mono font-bold text-cyan-300 hover:underline cursor-pointer text-left"
                          >
                            {o.symbol}
                          </button>
                          <div className="text-[10px] text-slate-400 truncate max-w-[130px]">
                            {o.companyName}
                          </div>
                          <div className="text-[9px] font-mono text-slate-500">
                            {o.isProspective ? "PROSPECTIVE" : "HIST_SEEDED"}
                          </div>
                        </td>
                        <td className="py-2.5 px-2.5 font-mono">
                          <div className="text-slate-200 font-semibold text-[11px]">
                            {o.patternVariant}
                          </div>
                          <div className="text-[10px] text-slate-400">
                            {o.strategyVersion} · {o.parameterVersion}
                          </div>
                        </td>
                        <td className="py-2.5 px-2.5 font-mono text-[11px] text-slate-300">
                          {o.lastEvaluatedCandleIst.slice(0, 16)}
                        </td>
                        <td className="py-2.5 px-2.5 font-mono text-slate-100">
                          {fmtInr(o.entryReferencePrice)}
                        </td>
                        <td className="py-2.5 px-2.5 font-mono text-slate-200">
                          {fmtInr(o.currentPrice)}
                        </td>
                        <td
                          className={`py-2.5 px-2.5 font-mono font-bold ${
                            o.priceChangePct > 0
                              ? "text-emerald-300"
                              : o.priceChangePct < 0
                              ? "text-rose-300"
                              : "text-slate-300"
                          }`}
                        >
                          {fmtPct(o.priceChangePct)}
                        </td>
                        <td className="py-2.5 px-2.5 font-mono">
                          <div className="text-emerald-300">MFE: {fmtPct(o.mfePct)}</div>
                          <div className="text-rose-300">MAE: {fmtPct(o.maePct)}</div>
                        </td>
                        <td className="py-2.5 px-2.5 font-mono">
                          <div className="text-rose-300">SL: {fmtInr(o.stopLossPrice)}</div>
                          <div className="text-emerald-300">
                            T2R: {fmtInr(o.targetPrice2R)}
                          </div>
                        </td>
                        <td className="py-2.5 px-2.5 font-mono">1:{o.riskReward}</td>
                        <td className="py-2.5 px-2.5 font-mono text-center">
                          {o.candlesElapsed4h}B
                        </td>
                        <td className="py-2.5 px-2.5 font-mono text-[10px] text-indigo-300">
                          {o.marketRegimeAtSignal}
                        </td>
                        <td className="py-2.5 px-2.5 font-mono text-[10px]">
                          <span
                            className={`px-1.5 py-0.5 rounded ${
                              o.dataFreshness === "FRESH"
                                ? "bg-emerald-500/15 text-emerald-300"
                                : "bg-amber-500/15 text-amber-300"
                            }`}
                          >
                            {o.dataFreshness}
                          </span>
                        </td>
                        <td className="py-2.5 px-2.5 font-mono">
                          <span
                            className={`text-[10px] px-2 py-0.5 rounded font-bold border ${
                              o.outcomeStatus === "TARGET_HIT"
                                ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/40"
                                : o.outcomeStatus === "STOP_HIT"
                                ? "bg-rose-500/20 text-rose-300 border-rose-500/40"
                                : o.outcomeStatus === "BREAKOUT_FAILED"
                                ? "bg-amber-500/20 text-amber-300 border-amber-500/40"
                                : "bg-cyan-500/15 text-cyan-300 border-cyan-500/30"
                            }`}
                          >
                            {o.outcomeStatus}
                          </span>
                        </td>
                        <td className="py-2.5 px-2.5">
                          <span className="text-[9px] px-1.5 py-0.5 rounded font-mono font-bold bg-amber-500/15 text-amber-300 border border-amber-500/30 whitespace-nowrap">
                            {o.executionDisclaimer}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {/* Pagination */}
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>
                Page {page} of {totalPages} ({filteredOutcomes.length} outcomes in{" "}
                {activeSection})
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 disabled:opacity-40 cursor-pointer"
                >
                  Previous
                </button>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 disabled:opacity-40 cursor-pointer"
                >
                  Next
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
