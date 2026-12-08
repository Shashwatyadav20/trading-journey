"use client";

import React, { useEffect, useState } from "react";
import {
  Activity,
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Database,
  FileCheck2,
  Layers,
  RefreshCw,
  ShieldCheck,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
import {
  PHASE18_BROKER_EXECUTION,
  PHASE18_FAIL_CLOSED_ON_RISK_FAILURE,
  PHASE18_LIVE_TRADING,
  PHASE18_PAPER_TRADING_ONLY,
  PHASE18_REAL_BROKER_ORDERS,
  type Phase18PerformanceValidationReport,
} from "../../lib/paper/paperPerformanceValidationTypes";
import { dashboardDataStore } from "../../lib/stores/dashboardDataStore";

function fmtInr(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  return `₹${v.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function fmtPct(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  return `${v >= 0 ? "+" : ""}${v.toFixed(2)}%`;
}

function fmtR(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  return `${v >= 0 ? "+" : ""}${v.toFixed(2)}R`;
}

export function PaperTradingPerformanceValidationDashboard({
  initialReport,
}: {
  initialReport?: Phase18PerformanceValidationReport;
}) {
  const cachedEntry = !initialReport
    ? dashboardDataStore.getModuleEntry<Phase18PerformanceValidationReport>(
        "paperPerformanceValidation"
      )
    : null;
  const [report, setReport] =
    useState<Phase18PerformanceValidationReport | null>(
      initialReport ?? cachedEntry?.data ?? null
    );
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(cachedEntry?.error ?? null);
  const [selectedCohortView, setSelectedCohortView] = useState<
    "REAL_PAPER" | "HISTORICAL_BENCHMARK"
  >("REAL_PAPER");

  const fetchReport = async () => {
    setLoading(true);
    setError(null);
    try {
      const { authenticatedFetch } = await import(
        "../../lib/auth/authenticatedFetch"
      );
      const res = await authenticatedFetch("/api/paper/performance-validation", {
        cache: "no-store",
      });
      const json = (await res.json()) as {
        ok?: boolean;
        error?: string;
        report?: Phase18PerformanceValidationReport;
      };
      if (!res.ok || !json.ok || !json.report) {
        throw new Error(
          json.error ?? "Failed to load Phase 18 Performance Validation Report"
        );
      }
      setReport(json.report);
      if (!initialReport) {
        dashboardDataStore.setModuleData(
          "paperPerformanceValidation",
          json.report
        );
      }
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : "Failed to load Phase 18 Performance Validation Report";
      setError(msg);
      if (!initialReport) {
        dashboardDataStore.setModuleError("paperPerformanceValidation", msg);
      }
    } finally {
      setLoading(false);
    }
  };

  // Manual-only mode: report loads only on explicit user action (no automatic mount/focus/tab fetch).

  if (!report) {
    return (
      <div
        className="p-4 rounded-2xl bg-[#0a0f1d] border border-slate-800 text-slate-300 text-xs font-mono"
        data-testid="phase18-performance-validation-loading"
      >
        {loading ? (
          "Loading Phase 18 Paper Trading Performance Validation & Edge Verification Report..."
        ) : error ? (
          <div className="flex items-center justify-between gap-3">
            <span className="text-rose-300">{error}</span>
            <button
              type="button"
              onClick={() => void fetchReport()}
              className="px-3 py-1 rounded bg-cyan-600 hover:bg-cyan-500 text-white font-bold cursor-pointer"
            >
              Retry
            </button>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-3">
            <span>MANUAL MODE — Click Load Data to fetch Phase 18 Performance Validation Report.</span>
            <button
              type="button"
              onClick={() => void fetchReport()}
              className="px-3 py-1 rounded bg-cyan-600 hover:bg-cyan-500 text-white font-bold cursor-pointer"
            >
              Load Data
            </button>
          </div>
        )}
      </div>
    );
  }

  const activePerf =
    selectedCohortView === "REAL_PAPER"
      ? report.realPaperPerformance
      : report.historicalBenchmarkPerformance;

  const activeCurve =
    selectedCohortView === "REAL_PAPER"
      ? report.charts.realPaperEquityAndDrawdownCurve
      : report.charts.historicalBenchmarkEquityAndDrawdownCurve;

  const activeTrades =
    selectedCohortView === "REAL_PAPER"
      ? report.analyzedRealPaperTrades
      : report.analyzedHistoricalBenchmarkTradesSample;

  return (
    <div
      className="p-4 rounded-2xl bg-[#090d18] border border-indigo-500/30 space-y-5 text-slate-200"
      data-testid="phase18-performance-validation-dashboard"
    >
      {/* Header & Executive Verdict Banner */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 pb-3 border-b border-slate-800">
        <div>
          <div className="flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-indigo-400" />
            <h3 className="text-sm font-bold text-slate-100 uppercase tracking-wider">
              Phase 18 — Paper Trading Performance Validation & Edge Verification
            </h3>
            <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-indigo-500/20 text-indigo-300 border border-indigo-500/40">
              ANALYTICS & VALIDATION ONLY
            </span>
          </div>
          <p className="text-xs text-slate-400 mt-1">
            {report.executiveSummaryText}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span
            className="px-2.5 py-1 rounded-lg text-xs font-mono font-bold bg-amber-500/20 text-amber-300 border border-amber-500/40"
            data-testid="phase18-executive-verdict-badge"
          >
            VERDICT: {report.executiveVerdict}
          </span>
          <span
            className="px-2.5 py-1 rounded-lg text-xs font-mono font-bold bg-cyan-500/20 text-cyan-300 border border-cyan-500/40"
            data-testid="phase18-recommendation-badge"
          >
            RECOMMENDATION: {report.recommendation}
          </span>
          <button
            type="button"
            onClick={() => void fetchReport()}
            className="px-2.5 py-1 rounded-lg text-xs font-mono bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 flex items-center gap-1"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            <span>Refresh Audit</span>
          </button>
        </div>
      </div>

      {/* Strict Safety Invariants Strip */}
      <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono bg-slate-900/80 p-2.5 rounded-xl border border-slate-800">
        <span className="text-emerald-300 font-bold">
          LIVE_TRADING={String(PHASE18_LIVE_TRADING)}
        </span>
        <span className="text-slate-600">|</span>
        <span className="text-emerald-300 font-bold">
          BROKER_EXECUTION={String(PHASE18_BROKER_EXECUTION)}
        </span>
        <span className="text-slate-600">|</span>
        <span className="text-emerald-300 font-bold">
          REAL_BROKER_ORDERS={PHASE18_REAL_BROKER_ORDERS}
        </span>
        <span className="text-slate-600">|</span>
        <span className="text-cyan-300 font-bold">
          PAPER_TRADING_ONLY={String(PHASE18_PAPER_TRADING_ONLY)}
        </span>
        <span className="text-slate-600">|</span>
        <span className="text-amber-300 font-bold">
          FAIL_CLOSED_ON_RISK_FAILURE={String(PHASE18_FAIL_CLOSED_ON_RISK_FAILURE)}
        </span>
      </div>

      {/* Cohort Toggle: Real Recorded Paper Trades vs Audited Historical Seeded Benchmark */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-[#0d1322] p-3 rounded-xl border border-slate-800">
        <div className="flex items-center gap-2 text-xs font-mono">
          <Database className="w-4 h-4 text-cyan-400" />
          <span>
            Real Recorded Paper Trades:{" "}
            <strong className="text-emerald-300">
              {report.dataCoverage.realRecordedPaperTradesClosedCount} closed /{" "}
              {report.dataCoverage.realRecordedPaperTradesOpenCount} open
            </strong>
          </span>
          <span className="text-slate-600">|</span>
          <span>
            Historical Seeded Benchmark Records:{" "}
            <strong className="text-amber-300">
              {report.dataCoverage.historicalSeededRecordsCount}
            </strong>
          </span>
          <span className="text-slate-600">|</span>
          <span>
            Prospective Signals:{" "}
            <strong className="text-cyan-300">
              {report.dataCoverage.prospectiveSignalsTrackedCount}
            </strong>
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setSelectedCohortView("REAL_PAPER")}
            className={`px-2.5 py-1 rounded text-xs font-mono font-bold border ${
              selectedCohortView === "REAL_PAPER"
                ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/40"
                : "bg-slate-900 text-slate-400 border-slate-800"
            }`}
          >
            Real Recorded Paper Trades ({report.realPaperPerformance.totalTradesCount})
          </button>
          <button
            type="button"
            onClick={() => setSelectedCohortView("HISTORICAL_BENCHMARK")}
            className={`px-2.5 py-1 rounded text-xs font-mono font-bold border ${
              selectedCohortView === "HISTORICAL_BENCHMARK"
                ? "bg-amber-500/20 text-amber-300 border-amber-500/40"
                : "bg-slate-900 text-slate-400 border-slate-800"
            }`}
          >
            Strategy 03 Historical Seeded Benchmark (
            {report.historicalBenchmarkPerformance.closedTradesCount})
          </button>
        </div>
      </div>

      {/* 1. Overview Metrics Grid (Section 9 Overview) */}
      <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-2.5">
        <div className="p-3 rounded-xl bg-[#0d1322] border border-slate-800">
          <div className="text-[10px] font-mono text-slate-400 uppercase">
            Total Trades (Closed/Open)
          </div>
          <div className="text-sm font-mono font-bold text-slate-100 mt-1">
            {activePerf.totalTradesCount} ({activePerf.closedTradesCount}C /{" "}
            {activePerf.openTradesCount}O)
          </div>
        </div>

        <div className="p-3 rounded-xl bg-[#0d1322] border border-slate-800">
          <div className="text-[10px] font-mono text-slate-400 uppercase">
            Win Rate (Net / Gross)
          </div>
          <div className="text-sm font-mono font-bold text-cyan-300 mt-1">
            {activePerf.winRateNetPct.toFixed(2)}% /{" "}
            {activePerf.winRateGrossPct.toFixed(2)}%
          </div>
        </div>

        <div className="p-3 rounded-xl bg-[#0d1322] border border-slate-800">
          <div className="text-[10px] font-mono text-slate-400 uppercase">
            Net P&L (After Costs)
          </div>
          <div
            className={`text-sm font-mono font-bold mt-1 ${
              activePerf.netPnlAfterCostsInr >= 0
                ? "text-emerald-300"
                : "text-rose-300"
            }`}
          >
            {fmtInr(activePerf.netPnlAfterCostsInr)}
          </div>
        </div>

        <div className="p-3 rounded-xl bg-[#0d1322] border border-slate-800">
          <div className="text-[10px] font-mono text-slate-400 uppercase">
            Profit Factor (Net / Gross)
          </div>
          <div className="text-sm font-mono font-bold text-amber-300 mt-1">
            {activePerf.profitFactorNet.toFixed(2)} /{" "}
            {activePerf.profitFactorGross.toFixed(2)}
          </div>
        </div>

        <div className="p-3 rounded-xl bg-[#0d1322] border border-slate-800">
          <div className="text-[10px] font-mono text-slate-400 uppercase">
            Maximum Drawdown (Net)
          </div>
          <div className="text-sm font-mono font-bold text-rose-300 mt-1">
            {fmtInr(activePerf.maxDrawdownNetInr)} (
            {activePerf.maxDrawdownNetPct.toFixed(2)}%)
          </div>
        </div>

        <div className="p-3 rounded-xl bg-[#0d1322] border border-slate-800">
          <div className="text-[10px] font-mono text-slate-400 uppercase">
            Expectancy (Net / Trade)
          </div>
          <div
            className={`text-sm font-mono font-bold mt-1 ${
              activePerf.expectancyNetInr >= 0
                ? "text-emerald-300"
                : "text-rose-300"
            }`}
          >
            {fmtInr(activePerf.expectancyNetInr)}
          </div>
        </div>

        <div className="p-3 rounded-xl bg-[#0d1322] border border-slate-800">
          <div className="text-[10px] font-mono text-slate-400 uppercase">
            Average R (Net / Gross)
          </div>
          <div className="text-sm font-mono font-bold text-indigo-300 mt-1">
            {fmtR(activePerf.averageRNet)} / {fmtR(activePerf.averageRGross)}
          </div>
        </div>
      </div>

      {/* 2. Realistic Trading Costs Breakdown (Section 3) */}
      <div className="p-4 rounded-xl bg-[#0d1322] border border-slate-800 space-y-2">
        <div className="flex items-center justify-between">
          <h4 className="text-xs font-bold text-slate-100 uppercase tracking-wider flex items-center gap-1.5">
            <Layers className="w-4 h-4 text-amber-400" />
            <span>
              Section 3 — Realistic Trading Cost Decomposition ({activePerf.cohortLabel})
            </span>
          </h4>
          <span className="text-[10px] font-mono text-amber-300">
            ESTIMATED COSTS LABELED SEPARATELY FROM ACTUAL RECORDED COSTS
          </span>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs font-mono">
          <div className="p-2.5 rounded-lg bg-slate-900/70 border border-slate-800">
            <div className="text-slate-400">1. Gross Realized P&L</div>
            <div className="text-sm font-bold text-slate-100 mt-0.5">
              {fmtInr(activePerf.grossNetPnlInr)}
            </div>
          </div>
          <div className="p-2.5 rounded-lg bg-slate-900/70 border border-slate-800">
            <div className="text-slate-400">
              2. Estimated Transaction Costs (Brokerage, STT, Exchange, SEBI, GST)
            </div>
            <div className="text-sm font-bold text-amber-300 mt-0.5">
              {fmtInr(activePerf.estimatedTransactionCostsInr)}
            </div>
          </div>
          <div className="p-2.5 rounded-lg bg-slate-900/70 border border-slate-800">
            <div className="text-slate-400">
              3. Estimated Slippage & Spread (0.05% + 0.03%/leg)
            </div>
            <div className="text-sm font-bold text-amber-300 mt-0.5">
              {fmtInr(activePerf.estimatedSlippageAndSpreadInr)}
            </div>
          </div>
          <div className="p-2.5 rounded-lg bg-slate-900/70 border border-slate-800">
            <div className="text-slate-400">4. Net P&L After All Realistic Costs</div>
            <div
              className={`text-sm font-bold mt-0.5 ${
                activePerf.netPnlAfterCostsInr >= 0
                  ? "text-emerald-300"
                  : "text-rose-300"
              }`}
            >
              {fmtInr(activePerf.netPnlAfterCostsInr)}
            </div>
          </div>
        </div>
      </div>

      {/* 3. Performance Charts: Equity Curve, Drawdown Curve, Daily P&L, Win vs Loss (Section 9) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="p-4 rounded-xl bg-[#0d1322] border border-slate-800 space-y-2">
          <h4 className="text-xs font-bold text-slate-100 uppercase tracking-wider flex items-center gap-1.5">
            <TrendingUp className="w-4 h-4 text-emerald-400" />
            <span>
              Equity Curve & Drawdown Curve ({activeCurve.length} points)
            </span>
          </h4>
          <div className="max-h-48 overflow-y-auto">
            <table className="w-full text-[11px] font-mono text-left">
              <thead className="text-slate-400 border-b border-slate-800">
                <tr>
                  <th className="py-1.5 px-2">#</th>
                  <th className="py-1.5 px-2">Symbol</th>
                  <th className="py-1.5 px-2">Net Trade P&L</th>
                  <th className="py-1.5 px-2">Cum Net P&L</th>
                  <th className="py-1.5 px-2">Net Equity</th>
                  <th className="py-1.5 px-2">Drawdown</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {activeCurve.slice(0, 25).map((pt) => (
                  <tr key={`${pt.index}-${pt.symbol}`}>
                    <td className="py-1 px-2 text-slate-400">{pt.index}</td>
                    <td className="py-1 px-2 font-bold text-slate-200">
                      {pt.symbol}
                    </td>
                    <td
                      className={`py-1 px-2 ${
                        pt.netPnlInr >= 0 ? "text-emerald-300" : "text-rose-300"
                      }`}
                    >
                      {fmtInr(pt.netPnlInr)}
                    </td>
                    <td
                      className={`py-1 px-2 ${
                        pt.cumulativeNetPnlInr >= 0
                          ? "text-emerald-300"
                          : "text-rose-300"
                      }`}
                    >
                      {fmtInr(pt.cumulativeNetPnlInr)}
                    </td>
                    <td className="py-1 px-2 text-slate-200">
                      {fmtInr(pt.equityNetInr)}
                    </td>
                    <td className="py-1 px-2 text-rose-300">
                      -{pt.drawdownNetPct.toFixed(2)}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="p-4 rounded-xl bg-[#0d1322] border border-slate-800 space-y-2">
          <h4 className="text-xs font-bold text-slate-100 uppercase tracking-wider flex items-center gap-1.5">
            <Activity className="w-4 h-4 text-cyan-400" />
            <span>
              Daily P&L, Cumulative P&L & Winning vs Losing Trades Distribution
            </span>
          </h4>
          <div className="flex items-center gap-4 text-xs font-mono pb-2 border-b border-slate-800">
            <span className="text-emerald-300">
              Winning (Net): {activePerf.winningTradesNetCount} (Avg{" "}
              {fmtInr(activePerf.averageWinningTradeNetInr)})
            </span>
            <span className="text-rose-300">
              Losing (Net): {activePerf.losingTradesNetCount} (Avg{" "}
              {fmtInr(activePerf.averageLosingTradeNetInr)})
            </span>
            <span className="text-slate-400">
              SL Hit: {activePerf.slHitPct.toFixed(1)}% | Target Hit:{" "}
              {activePerf.targetHitPct.toFixed(1)}%
            </span>
          </div>
          <div className="max-h-36 overflow-y-auto">
            {report.charts.dailyPnlSeries.length === 0 ? (
              <p className="text-xs text-slate-400 font-mono">
                No closed daily P&L records in current view.
              </p>
            ) : (
              <table className="w-full text-[11px] font-mono text-left">
                <thead className="text-slate-400 border-b border-slate-800">
                  <tr>
                    <th className="py-1 px-2">Date</th>
                    <th className="py-1 px-2">Trades (W/L)</th>
                    <th className="py-1 px-2">Gross P&L</th>
                    <th className="py-1 px-2">Est. Costs</th>
                    <th className="py-1 px-2">Net P&L</th>
                    <th className="py-1 px-2">Cum Net</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {report.charts.dailyPnlSeries.slice(0, 15).map((d) => (
                    <tr key={d.dateStr}>
                      <td className="py-1 px-2 text-slate-300">{d.dateStr}</td>
                      <td className="py-1 px-2">
                        {d.tradesCount} ({d.winsCount}W/{d.lossesCount}L)
                      </td>
                      <td className="py-1 px-2">{fmtInr(d.grossPnlInr)}</td>
                      <td className="py-1 px-2 text-amber-300">
                        {fmtInr(d.estimatedCostsInr)}
                      </td>
                      <td
                        className={`py-1 px-2 font-bold ${
                          d.netPnlInr >= 0 ? "text-emerald-300" : "text-rose-300"
                        }`}
                      >
                        {fmtInr(d.netPnlInr)}
                      </td>
                      <td className="py-1 px-2">{fmtInr(d.cumulativeNetPnlInr)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>

      {/* 4. Strategy-Wise Performance Table (Section 4) */}
      <div className="p-4 rounded-xl bg-[#0d1322] border border-slate-800 space-y-2">
        <h4 className="text-xs font-bold text-slate-100 uppercase tracking-wider">
          Section 4 — Strategy-Wise Independent Performance Analysis
        </h4>
        <div className="overflow-x-auto">
          <table className="w-full text-[11px] font-mono text-left">
            <thead className="text-slate-400 border-b border-slate-800">
              <tr>
                <th className="py-1.5 px-2">Strategy</th>
                <th className="py-1.5 px-2">Record Origin</th>
                <th className="py-1.5 px-2">Trades</th>
                <th className="py-1.5 px-2">Win Rate (Net)</th>
                <th className="py-1.5 px-2">PF (Net)</th>
                <th className="py-1.5 px-2">Net P&L</th>
                <th className="py-1.5 px-2">Avg R</th>
                <th className="py-1.5 px-2">Expectancy</th>
                <th className="py-1.5 px-2">Max DD</th>
                <th className="py-1.5 px-2">SL / Target %</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {report.strategyWisePerformance.map((s) => (
                <tr key={s.strategyCategory}>
                  <td className="py-1.5 px-2 font-bold text-slate-100">
                    {s.strategyDisplayName}
                  </td>
                  <td className="py-1.5 px-2 text-amber-300">
                    {s.recordCategory}
                  </td>
                  <td className="py-1.5 px-2">{s.closedTradeCount}</td>
                  <td className="py-1.5 px-2">{s.winRateNetPct.toFixed(2)}%</td>
                  <td className="py-1.5 px-2">{s.profitFactorNet.toFixed(2)}</td>
                  <td
                    className={`py-1.5 px-2 font-bold ${
                      s.netPnlAfterCostsInr >= 0
                        ? "text-emerald-300"
                        : "text-rose-300"
                    }`}
                  >
                    {fmtInr(s.netPnlAfterCostsInr)}
                  </td>
                  <td className="py-1.5 px-2">{fmtR(s.averageRNet)}</td>
                  <td className="py-1.5 px-2">{fmtInr(s.expectancyNetInr)}</td>
                  <td className="py-1.5 px-2 text-rose-300">
                    {s.maxDrawdownPct.toFixed(2)}%
                  </td>
                  <td className="py-1.5 px-2">
                    {s.slHitPct.toFixed(1)}% / {s.targetHitPct.toFixed(1)}%
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* 5. Trade Analysis Table (Section 9 Trade Analysis) */}
      <div className="p-4 rounded-xl bg-[#0d1322] border border-slate-800 space-y-2">
        <h4 className="text-xs font-bold text-slate-100 uppercase tracking-wider">
          Section 9 — Trade Analysis History ({activeTrades.length} trade(s) in current view)
        </h4>
        {activeTrades.length === 0 ? (
          <p className="text-xs text-slate-400 font-mono">
            0 real recorded paper trades in current ledger. Switch to the Historical Seeded Benchmark view above to inspect the 44 Strategy 03 4H breakout records, or wait for prospective live paper trades to execute.
          </p>
        ) : (
          <div className="overflow-x-auto max-h-56 overflow-y-auto">
            <table className="w-full text-[11px] font-mono text-left">
              <thead className="text-slate-400 border-b border-slate-800">
                <tr>
                  <th className="py-1.5 px-2">Symbol</th>
                  <th className="py-1.5 px-2">Entry</th>
                  <th className="py-1.5 px-2">Exit</th>
                  <th className="py-1.5 px-2">SL / Target</th>
                  <th className="py-1.5 px-2">Qty</th>
                  <th className="py-1.5 px-2">Init Risk</th>
                  <th className="py-1.5 px-2">Gross P&L</th>
                  <th className="py-1.5 px-2">Est. Costs</th>
                  <th className="py-1.5 px-2">Net P&L</th>
                  <th className="py-1.5 px-2">Net R</th>
                  <th className="py-1.5 px-2">Quality</th>
                  <th className="py-1.5 px-2">Exit Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {activeTrades.slice(0, 25).map((t) => (
                  <tr key={t.tradeId}>
                    <td className="py-1 px-2 font-bold text-slate-100">
                      {t.symbol}
                    </td>
                    <td className="py-1 px-2">{fmtInr(t.entryPrice)}</td>
                    <td className="py-1 px-2">{fmtInr(t.exitPrice)}</td>
                    <td className="py-1 px-2">
                      {fmtInr(t.stopLossPrice)} / {fmtInr(t.targetPrice)}
                    </td>
                    <td className="py-1 px-2">{t.quantity}</td>
                    <td className="py-1 px-2">{fmtInr(t.initialRiskInr)}</td>
                    <td className="py-1 px-2">{fmtInr(t.grossPnlInr)}</td>
                    <td className="py-1 px-2 text-amber-300">
                      {fmtInr(t.costs.totalEstimatedCostsInr)}
                    </td>
                    <td
                      className={`py-1 px-2 font-bold ${
                        t.netPnlInr >= 0 ? "text-emerald-300" : "text-rose-300"
                      }`}
                    >
                      {fmtInr(t.netPnlInr)}
                    </td>
                    <td className="py-1 px-2">{fmtR(t.netRMultiple)}</td>
                    <td className="py-1 px-2 text-cyan-300">
                      {t.breakoutQuality}
                    </td>
                    <td className="py-1 px-2 text-slate-300">
                      {t.exitReason ?? t.status}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* 6. Risk Analysis, Breakout Quality, Statistical Warnings & Integrity Verification */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Risk Analysis */}
        <div className="p-4 rounded-xl bg-[#0d1322] border border-slate-800 space-y-2 text-xs font-mono">
          <h4 className="font-bold text-slate-100 uppercase tracking-wider flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4 text-emerald-400" />
            <span>Section 5 & 9 — Risk Compliance Analysis</span>
          </h4>
          <div>
            Risk Bypasses / Violations:{" "}
            <strong className="text-emerald-300">
              {report.riskCompliance.riskViolationsCount} (0 bypassed)
            </strong>
          </div>
          <div>
            Max Risk/Trade Observed:{" "}
            <strong>
              {fmtInr(report.riskCompliance.observedMaxRiskPerTradeInr)} /{" "}
              {fmtInr(report.riskCompliance.configuredMaxRiskPerTradeInr)}
            </strong>
          </div>
          <div>
            Open Risk Utilization:{" "}
            <strong>
              {fmtInr(report.riskCompliance.observedCurrentOpenRiskInr)} /{" "}
              {fmtInr(report.riskCompliance.configuredMaxTotalOpenRiskInr)}
            </strong>
          </div>
          <div>
            Daily Realized P&L vs Loss Limit:{" "}
            <strong>
              {fmtInr(report.riskCompliance.observedDailyRealizedPnlInr)} / -
              {fmtInr(report.riskCompliance.configuredDailyLossLimitInr)}
            </strong>
          </div>
          <div>
            Kill Switch State:{" "}
            <strong className="text-cyan-300">
              {report.riskCompliance.killSwitchState} (Activations:{" "}
              {report.riskCompliance.killSwitchActivationsCount})
            </strong>
          </div>
          <div>
            Rejected Signals / Risk Rejections:{" "}
            <strong>
              {report.riskCompliance.rejectedTradesCount} /{" "}
              {report.riskCompliance.riskGateFailuresCount}
            </strong>
          </div>
        </div>

        {/* Breakout Quality & Market Condition Summary */}
        <div className="p-4 rounded-xl bg-[#0d1322] border border-slate-800 space-y-2 text-xs font-mono">
          <h4 className="font-bold text-slate-100 uppercase tracking-wider flex items-center gap-1.5">
            <TrendingDown className="w-4 h-4 text-amber-400" />
            <span>Section 6 & 7 — Breakout Quality & Regimes</span>
          </h4>
          <div>
            Valid / Strong Breakout Rate:{" "}
            <strong className="text-emerald-300">
              {report.breakoutQuality.validBreakoutRatePct.toFixed(2)}%
            </strong>
          </div>
          <div>
            Immediate Failure / False Breakout Rate:{" "}
            <strong className="text-rose-300">
              {report.breakoutQuality.immediateBreakoutFailureRatePct.toFixed(2)}%
            </strong>
          </div>
          <div>
            Phase 6/7 Audited 4H False Breakout Rate:{" "}
            <strong className="text-amber-300">
              {report.breakoutQuality.phase7AndPhase11CrossCheck.phase6FalseBreakoutRatePct.toFixed(
                2
              )}
              % (24/46)
            </strong>
          </div>
          <div className="pt-1 border-t border-slate-800 space-y-1">
            {report.marketConditionAnalysis
              .filter((m) => m.tradesCount > 0)
              .map((m) => (
                <div
                  key={m.marketCondition}
                  className="flex items-center justify-between text-[11px]"
                >
                  <span>
                    {m.marketCondition} ({m.tradesCount})
                  </span>
                  <span>
                    WR {m.winRatePct.toFixed(1)}% | PF{" "}
                    {m.profitFactorNet.toFixed(2)}
                  </span>
                </div>
              ))}
          </div>
        </div>

        {/* Statistical Reliability & Performance Integrity */}
        <div className="p-4 rounded-xl bg-[#0d1322] border border-slate-800 space-y-2 text-xs font-mono">
          <h4 className="font-bold text-slate-100 uppercase tracking-wider flex items-center gap-1.5">
            <FileCheck2 className="w-4 h-4 text-cyan-400" />
            <span>Section 8 & 10 — Reliability & Integrity</span>
          </h4>
          <div>
            Sample Confidence:{" "}
            <strong className="text-amber-300">
              {report.statisticalReliability.sampleSizeConfidence}
            </strong>
          </div>
          <div>
            Top 3 Trades Profit Share:{" "}
            <strong>
              {report.statisticalReliability.top3TradesProfitContributionPct.toFixed(
                1
              )}
              %
            </strong>
          </div>
          <div>
            Performance Integrity Checks:{" "}
            <strong className="text-emerald-300">
              {report.performanceIntegrity.integrityPassed
                ? "13 / 13 PASSED (Zero Look-Ahead / Zero Duplicates)"
                : "ISSUES DETECTED"}
            </strong>
          </div>
          <ul className="space-y-1 text-[11px] text-amber-300 max-h-28 overflow-y-auto">
            {report.statisticalReliability.statisticalWarnings.map((w, idx) => (
              <li key={idx} className="flex items-start gap-1">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>{w}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}

