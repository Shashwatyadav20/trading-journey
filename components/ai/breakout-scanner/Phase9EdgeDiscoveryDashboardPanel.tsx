"use client";

import React, { useEffect, useState } from "react";
import {
  Activity,
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Database,
  Filter,
  Layers,
  Loader2,
  RefreshCw,
  ShieldAlert,
  TrendingUp,
} from "lucide-react";
import type {
  Phase9EdgeDiscoveryReport,
  Phase9StrategyQualityClassification,
} from "../../../lib/ai/aiPhase9EdgeDiscoveryTypes";

type Phase9SectionId =
  | "1_PATTERN_DISCOVERY"
  | "2_PATTERN_VARIANTS"
  | "3_HISTORICAL_BACKTEST"
  | "4_WALK_FORWARD"
  | "5_OUT_OF_SAMPLE"
  | "6_MARKET_REGIME"
  | "7_ROBUSTNESS_SENSITIVITY"
  | "8_PORTFOLIO_SIMULATION"
  | "9_DATA_COVERAGE"
  | "10_FAILED_SIGNALS";

function fmtPct(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "—";
  return `${val >= 0 ? "+" : ""}${val.toFixed(2)}%`;
}

function fmtInr(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "—";
  return `₹${val.toLocaleString("en-IN", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  })}`;
}

function ClassificationBadge({
  classification,
}: {
  classification: Phase9StrategyQualityClassification;
}) {
  const cls =
    classification === "VALIDATED" || classification === "ROBUST_CANDIDATE"
      ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/40"
      : classification === "PROMISING"
      ? "bg-cyan-500/20 text-cyan-300 border-cyan-500/40"
      : classification === "NEUTRAL"
      ? "bg-amber-500/15 text-amber-300 border-amber-500/30"
      : classification === "FRAGILE" ||
        classification === "WEAK" ||
        classification === "NO EDGE"
      ? "bg-rose-500/15 text-rose-300 border-rose-500/30"
      : "bg-slate-800 text-slate-300 border-slate-700";

  return (
    <span
      className={`text-[10px] px-2 py-0.5 rounded-full font-mono font-bold border ${cls}`}
    >
      {classification}
    </span>
  );
}

export function Phase9EdgeDiscoveryDashboardPanel() {
  const [report, setReport] = useState<Phase9EdgeDiscoveryReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [section, setSection] =
    useState<Phase9SectionId>("1_PATTERN_DISCOVERY");

  const loadReport = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/ai/phase9-edge-discovery", {
        cache: "no-store",
      });
      const json = (await res.json()) as {
        ok?: boolean;
        report?: Phase9EdgeDiscoveryReport;
        error?: string;
      };
      if (!res.ok || !json.ok || !json.report) {
        throw new Error(
          json.error ?? "Failed to load Phase 9 Edge Discovery report"
        );
      }
      setReport(json.report);
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to load Phase 9 Edge Discovery report"
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadReport();
  }, []);

  if (loading) {
    return (
      <div className="p-10 rounded-2xl bg-[#0d1322] border border-slate-800 flex items-center justify-center gap-2.5 text-xs text-slate-300">
        <Loader2 className="w-4 h-4 animate-spin text-cyan-400" />
        <span>
          Loading Phase 9 — 4H Breakout Edge Discovery, Pattern Refinement &amp;
          Robustness Research...
        </span>
      </div>
    );
  }

  if (error || !report) {
    return (
      <div className="p-6 rounded-2xl bg-[#0d1322] border border-rose-500/30 text-xs text-rose-300 space-y-3">
        <div className="flex items-center gap-2 font-bold">
          <AlertTriangle className="w-4 h-4" />
          <span>{error ?? "Phase 9 report unavailable"}</span>
        </div>
        <button
          type="button"
          onClick={() => void loadReport()}
          className="px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-cyan-300 cursor-pointer"
        >
          Retry
        </button>
      </div>
    );
  }

  const frozen = report.frozenCandidateEvaluation;
  const audit = report.phase8Audit;

  const SECTIONS: Array<{ id: Phase9SectionId; label: string }> = [
    { id: "1_PATTERN_DISCOVERY", label: "1. Pattern Discovery" },
    { id: "2_PATTERN_VARIANTS", label: "2. Pattern Variants (V01–V20)" },
    { id: "3_HISTORICAL_BACKTEST", label: "3. Historical Backtest (Entry/SL/Exit)" },
    { id: "4_WALK_FORWARD", label: "4. Walk-Forward" },
    { id: "5_OUT_OF_SAMPLE", label: "5. Out-of-Sample" },
    { id: "6_MARKET_REGIME", label: "6. Market Regime" },
    { id: "7_ROBUSTNESS_SENSITIVITY", label: "7. Robustness / Sensitivity" },
    { id: "8_PORTFOLIO_SIMULATION", label: "8. Portfolio Simulation" },
    { id: "9_DATA_COVERAGE", label: "9. Data Coverage" },
    { id: "10_FAILED_SIGNALS", label: "10. Failed Signals" },
  ];

  return (
    <div className="space-y-4 text-xs">
      {/* Top Banner with Clear Data-Type Distinction Labels */}
      <section className="p-4 rounded-2xl bg-[#0d1322] border border-indigo-500/30 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-sm font-bold text-indigo-300 flex items-center gap-1.5">
                <BarChart3 className="w-4 h-4" />
                <span>
                  Phase 9 — 4H Breakout Edge Discovery, Pattern Refinement &amp;
                  Robustness Research
                </span>
              </h2>
              <ClassificationBadge
                classification={report.finalVerdict.verdict}
              />
              <span className="text-[10px] px-2 py-0.5 rounded-full font-mono bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
                RESEARCH RESULTS
              </span>
              <span className="text-[10px] px-2 py-0.5 rounded-full font-mono bg-violet-500/15 text-violet-300 border border-violet-500/30">
                SIMULATED PORTFOLIO RESULTS
              </span>
              <span className="text-[10px] px-2 py-0.5 rounded-full font-mono bg-amber-500/15 text-amber-300 border border-amber-500/30">
                HISTORICAL DATA (NOT LIVE TRADING PERFORMANCE)
              </span>
            </div>
            <p className="text-[11px] text-slate-400">
              Anti-Overfitting Protocol:{" "}
              {report.antiOverfittingProtocol.totalParameterCombinationsTested}{" "}
              configurations tested across{" "}
              {audit.uniqueSymbolsCount.toLocaleString()} NSE symbols (
              {audit.totalCompleted4hCandlesVerified.toLocaleString()} completed
              4H candles; median {audit.median4hBarsPerSymbol} bars /{" "}
              {audit.medianHistoricalSpanDays} days). Final Out-of-Sample window
              kept untouched until V20 parameter freeze.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadReport()}
            className="px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-cyan-300 flex items-center gap-1.5 self-start cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Reload Phase 9</span>
          </button>
        </div>

        {/* Verdict & Anti-Overfitting Summary */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          <div className="p-3 rounded-xl bg-slate-900/80 border border-slate-800 space-y-1.5">
            <div className="font-bold text-amber-300 flex items-center gap-1.5">
              <ShieldAlert className="w-3.5 h-3.5" />
              <span>
                Final Phase 9 Edge Verdict: {report.finalVerdict.verdict} (
                {report.finalVerdict.hasValidatedStatisticalEdge
                  ? "VALIDATED STATISTICAL EDGE"
                  : "NO VALIDATED STATISTICAL EDGE"}
                )
              </span>
            </div>
            <p className="text-[11px] text-slate-300 leading-relaxed">
              {report.finalVerdict.headlineConclusion}
            </p>
            <div className="text-[10px] font-mono text-slate-400">
              Best Train: {frozen.bestTrainingCandidateId} · Best Validation:{" "}
              {frozen.bestValidationCandidateId} · Worst:{" "}
              {frozen.worstCandidateId}
            </div>
          </div>

          <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 space-y-1.5">
            <div className="font-bold text-rose-300 flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5" />
              <span>
                J&amp;KBANK Phase 7 Regression Lock:{" "}
                {report.jkBankRegression.phase7RejectionReason} · Safety Locks:
                AUTO_PAPER = FALSE · LIVE_TRADING = FALSE
              </span>
            </div>
            <p className="text-[11px] text-slate-300 leading-relaxed">
              Audited Nov 27 J&amp;KBANK 8-bar setup (
              {report.jkBankRegression.phase7ConsolidationRangePct}% range,
              tier={report.jkBankRegression.phase7ConsolidationTier}, 4H
              Priority {report.jkBankRegression.phase7Priority4hScore}, AI
              Conviction null,{" "}
              {report.jkBankRegression.phase7VerificationStatus}) remains
              strictly blocked with{" "}
              {report.jkBankRegression.phase7RejectionReason}. Earlier valid
              Nov 25 3I4C structure (
              {report.jkBankRegression.historicalValid3I4CSignalTimestampIst?.slice(
                0,
                16
              )}
              ) is discovered separately with zero hardcoded rules.
            </p>
          </div>
        </div>
      </section>

      {/* 10 Section Navigation Pills */}
      <div className="flex items-center gap-1.5 flex-wrap">
        {SECTIONS.map((s) => (
          <button
            key={s.id}
            type="button"
            onClick={() => setSection(s.id)}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold font-mono cursor-pointer border ${
              section === s.id
                ? "bg-indigo-500/20 text-indigo-300 border-indigo-500/40"
                : "bg-slate-900 text-slate-400 border-slate-800 hover:text-slate-200"
            }`}
          >
            {s.label}
          </button>
        ))}
      </div>

      {/* SECTION 1: PATTERN DISCOVERY OVERVIEW */}
      {section === "1_PATTERN_DISCOVERY" && (
        <section className="p-4 rounded-2xl bg-[#0d1322] border border-slate-800 space-y-4">
          <h3 className="text-xs font-bold uppercase tracking-wider text-cyan-300">
            1. Pattern Discovery &amp; Conditions Analysis (RESEARCH RESULTS)
          </h3>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 space-y-1.5">
              <div className="font-bold text-emerald-300">
                Conditions That Improved Signal Quality
              </div>
              <ul className="list-disc pl-4 space-y-1 text-[11px] text-slate-300">
                {report.finalVerdict.conditionsThatPassed.map((c, idx) => (
                  <li key={idx}>{c}</li>
                ))}
              </ul>
            </div>
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 space-y-1.5">
              <div className="font-bold text-rose-300">
                Conditions That Failed Validation
              </div>
              <ul className="list-disc pl-4 space-y-1 text-[11px] text-slate-300">
                {report.finalVerdict.conditionsThatFailed.map((c, idx) => (
                  <li key={idx}>{c}</li>
                ))}
              </ul>
            </div>
          </div>

          <div className="p-3 rounded-xl bg-slate-900/70 border border-slate-800 space-y-1">
            <div className="font-bold text-slate-200">
              Multiple-Testing &amp; Anti-Overfitting Protocol
            </div>
            <p className="text-[11px] text-slate-400">
              {report.antiOverfittingProtocol.multipleTestingHaircutNote}
            </p>
          </div>
        </section>
      )}

      {/* SECTION 2: PATTERN VARIANTS (V01-V20) */}
      {section === "2_PATTERN_VARIANTS" && (
        <section className="p-4 rounded-2xl bg-[#0d1322] border border-slate-800 space-y-3">
          <h3 className="text-xs font-bold uppercase tracking-wider text-indigo-300">
            2. All 20 Independent Pattern Variants (V01–V20) — Full &amp; OOS
            Metrics
          </h3>
          <div className="overflow-x-auto rounded-xl border border-slate-800">
            <table className="w-full text-left border-collapse text-xs font-mono">
              <thead>
                <tr className="bg-slate-900 text-slate-400 border-b border-slate-800 uppercase text-[10px]">
                  <th className="py-2 px-2">Variant ID &amp; Parameters</th>
                  <th className="py-2 px-2">Train Exp</th>
                  <th className="py-2 px-2">Val Exp</th>
                  <th className="py-2 px-2">Final OOS (n / Win% / Net Exp)</th>
                  <th className="py-2 px-2">
                    Total Signals / Trades (Sample Size)
                  </th>
                  <th className="py-2 px-2">Overall Classification</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {report.variantsDiscovery.map((v) => {
                  const totalTrades =
                    v.trainMetrics.sampleSize +
                    v.validationMetrics.sampleSize +
                    v.finalOutOfSampleMetrics.sampleSize;
                  return (
                    <tr key={v.strategyId} className="hover:bg-slate-900/50">
                      <td className="py-2 px-2 font-sans">
                        <div className="font-bold text-slate-100">
                          {v.label}
                        </div>
                        <div className="text-[10px] text-slate-400">
                          {v.trainMetrics.parametersSummary}
                        </div>
                      </td>
                      <td
                        className={`py-2 px-2 ${
                          v.trainMetrics.expectancyNetPct >= 0
                            ? "text-emerald-300"
                            : "text-rose-300"
                        }`}
                      >
                        {fmtPct(v.trainMetrics.expectancyNetPct)} (n=
                        {v.trainMetrics.sampleSize})
                      </td>
                      <td
                        className={`py-2 px-2 ${
                          v.validationMetrics.expectancyNetPct >= 0
                            ? "text-emerald-300"
                            : "text-rose-300"
                        }`}
                      >
                        {fmtPct(v.validationMetrics.expectancyNetPct)} (n=
                        {v.validationMetrics.sampleSize})
                      </td>
                      <td
                        className={`py-2 px-2 font-bold ${
                          v.finalOutOfSampleMetrics.expectancyNetPct >= 0
                            ? "text-emerald-300"
                            : "text-rose-300"
                        }`}
                      >
                        n={v.finalOutOfSampleMetrics.sampleSize} ·{" "}
                        {v.finalOutOfSampleMetrics.winRatePct}% ·{" "}
                        {fmtPct(v.finalOutOfSampleMetrics.expectancyNetPct)}{" "}
                        (PF {v.finalOutOfSampleMetrics.profitFactorNet})
                      </td>
                      <td className="py-2 px-2 text-cyan-300">
                        n={totalTrades}
                      </td>
                      <td className="py-2 px-2">
                        <ClassificationBadge
                          classification={v.overallClassification}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* SECTION 3: HISTORICAL BACKTEST (ENTRY, STOP LOSS, EXIT MODELS) */}
      {section === "3_HISTORICAL_BACKTEST" && (
        <section className="p-4 rounded-2xl bg-[#0d1322] border border-slate-800 space-y-4">
          <h3 className="text-xs font-bold uppercase tracking-wider text-emerald-300">
            3. Entry (A–F), Stop Loss (1–5), and Exit / Profit Management (1–11)
            Models (HISTORICAL DATA)
          </h3>
          <div className="overflow-x-auto rounded-xl border border-slate-800">
            <table className="w-full text-left border-collapse text-xs font-mono">
              <thead>
                <tr className="bg-slate-900 text-slate-400 border-b border-slate-800 uppercase text-[10px]">
                  <th className="py-2 px-2">Model Name</th>
                  <th className="py-2 px-2">Trades (n)</th>
                  <th className="py-2 px-2">False Brk%</th>
                  <th className="py-2 px-2">Win%</th>
                  <th className="py-2 px-2">Gross Exp</th>
                  <th className="py-2 px-2">Net Exp</th>
                  <th className="py-2 px-2">Net PF</th>
                  <th className="py-2 px-2">Max DD</th>
                  <th className="py-2 px-2">Classification</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {[
                  ...report.entryModelComparison,
                  ...report.stopModelComparison,
                  ...report.exitModelComparison,
                ].map((m) => (
                  <tr key={m.strategyId} className="hover:bg-slate-900/50">
                    <td className="py-1.5 px-2 font-sans font-bold text-slate-200">
                      {m.label}
                    </td>
                    <td className="py-1.5 px-2 text-cyan-300">
                      {m.sampleSize}
                    </td>
                    <td className="py-1.5 px-2">{m.falseBreakoutRatePct}%</td>
                    <td className="py-1.5 px-2">{m.winRatePct}%</td>
                    <td
                      className={`py-1.5 px-2 ${
                        m.expectancyGrossPct >= 0
                          ? "text-emerald-300"
                          : "text-rose-300"
                      }`}
                    >
                      {fmtPct(m.expectancyGrossPct)}
                    </td>
                    <td
                      className={`py-1.5 px-2 font-bold ${
                        m.expectancyNetPct >= 0
                          ? "text-emerald-300"
                          : "text-rose-300"
                      }`}
                    >
                      {fmtPct(m.expectancyNetPct)} ({m.expectancyNetR}R)
                    </td>
                    <td className="py-1.5 px-2">{m.profitFactorNet}</td>
                    <td className="py-1.5 px-2 text-rose-300">
                      -{m.maxDrawdownPct}%
                    </td>
                    <td className="py-1.5 px-2">
                      <ClassificationBadge
                        classification={m.qualityClassification}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* SECTION 4 & 5: WALK-FORWARD & UNTOUCHED FINAL OUT-OF-SAMPLE */}
      {(section === "4_WALK_FORWARD" || section === "5_OUT_OF_SAMPLE") && (
        <section className="p-4 rounded-2xl bg-[#0d1322] border border-slate-800 space-y-3">
          <h3 className="text-xs font-bold uppercase tracking-wider text-amber-300">
            4 &amp; 5. Chronological Walk-Forward &amp; Untouched Final
            Out-of-Sample Evaluation (Frozen Candidate:{" "}
            {frozen.selectedVariantId})
          </h3>
          <p className="text-[11px] text-slate-400">
            {frozen.selectionBasisOnTrainAndVal}
          </p>
          <div className="overflow-x-auto rounded-xl border border-slate-800">
            <table className="w-full text-left border-collapse text-xs font-mono">
              <thead>
                <tr className="bg-slate-900 text-slate-400 border-b border-slate-800 uppercase text-[10px]">
                  <th className="py-2 px-2">Chronological Window</th>
                  <th className="py-2 px-2">Trades (n)</th>
                  <th className="py-2 px-2">False Brk%</th>
                  <th className="py-2 px-2">Win Rate</th>
                  <th className="py-2 px-2">Gross Exp</th>
                  <th className="py-2 px-2">Net Exp</th>
                  <th className="py-2 px-2">Net PF</th>
                  <th className="py-2 px-2">Max DD</th>
                  <th className="py-2 px-2">Quality</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {[
                  frozen.trainMetrics,
                  frozen.validationMetrics,
                  frozen.untouchedFinalOosMetrics,
                  frozen.fullSampleMetrics,
                ].map((m) => (
                  <tr key={m.strategyId}>
                    <td className="py-2 px-2 font-sans font-bold text-slate-200">
                      {m.label}
                    </td>
                    <td className="py-2 px-2 text-cyan-300">{m.sampleSize}</td>
                    <td className="py-2 px-2">{m.falseBreakoutRatePct}%</td>
                    <td className="py-2 px-2">{m.winRatePct}%</td>
                    <td className="py-2 px-2">
                      {fmtPct(m.expectancyGrossPct)}
                    </td>
                    <td
                      className={`py-2 px-2 font-bold ${
                        m.expectancyNetPct >= 0
                          ? "text-emerald-300"
                          : "text-rose-300"
                      }`}
                    >
                      {fmtPct(m.expectancyNetPct)} ({m.expectancyNetR}R)
                    </td>
                    <td className="py-2 px-2">{m.profitFactorNet}</td>
                    <td className="py-2 px-2 text-rose-300">
                      -{m.maxDrawdownPct}%
                    </td>
                    <td className="py-2 px-2">
                      <ClassificationBadge
                        classification={m.qualityClassification}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* SECTION 6: MARKET REGIME */}
      {section === "6_MARKET_REGIME" && (
        <section className="p-4 rounded-2xl bg-[#0d1322] border border-slate-800 space-y-3">
          <h3 className="text-xs font-bold uppercase tracking-wider text-cyan-300">
            6. Point-in-Time 4H Market Regime Performance &amp; Policy
            Recommendations
          </h3>
          <div className="overflow-x-auto rounded-xl border border-slate-800">
            <table className="w-full text-left border-collapse text-xs font-mono">
              <thead>
                <tr className="bg-slate-900 text-slate-400 border-b border-slate-800 uppercase text-[10px]">
                  <th className="py-2 px-2">Market Regime</th>
                  <th className="py-2 px-2">Policy</th>
                  <th className="py-2 px-2">Trades (n)</th>
                  <th className="py-2 px-2">False Brk%</th>
                  <th className="py-2 px-2">Win%</th>
                  <th className="py-2 px-2">Net Exp</th>
                  <th className="py-2 px-2">Net PF</th>
                  <th className="py-2 px-2">Rationale</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {report.marketRegimeAnalysis.map((r) => (
                  <tr key={r.regime}>
                    <td className="py-2 px-2 font-bold text-slate-100">
                      {r.regime}
                    </td>
                    <td className="py-2 px-2">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                          r.policyRecommendation === "ALLOWED"
                            ? "bg-emerald-500/20 text-emerald-300"
                            : r.policyRecommendation === "REDUCED_RISK"
                            ? "bg-amber-500/20 text-amber-300"
                            : "bg-rose-500/20 text-rose-300"
                        }`}
                      >
                        {r.policyRecommendation}
                      </span>
                    </td>
                    <td className="py-2 px-2 text-cyan-300">
                      {r.metrics.sampleSize}
                    </td>
                    <td className="py-2 px-2">
                      {r.metrics.falseBreakoutRatePct}%
                    </td>
                    <td className="py-2 px-2">{r.metrics.winRatePct}%</td>
                    <td
                      className={`py-2 px-2 font-bold ${
                        r.metrics.expectancyNetPct >= 0
                          ? "text-emerald-300"
                          : "text-rose-300"
                      }`}
                    >
                      {fmtPct(r.metrics.expectancyNetPct)}
                    </td>
                    <td className="py-2 px-2">{r.metrics.profitFactorNet}</td>
                    <td className="py-2 px-2 font-sans text-[11px] text-slate-300">
                      {r.rationale}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* SECTION 7: ROBUSTNESS & PARAMETER SENSITIVITY */}
      {section === "7_ROBUSTNESS_SENSITIVITY" && (
        <section className="p-4 rounded-2xl bg-[#0d1322] border border-slate-800 space-y-4">
          <h3 className="text-xs font-bold uppercase tracking-wider text-amber-300">
            7. Robustness &amp; Parameter Sensitivity Sweeps (Fragility
            Detection)
          </h3>
          {report.sensitivityAndRobustness.map((grp) => (
            <div
              key={grp.parameterGroup}
              className="p-3 rounded-xl bg-slate-900/60 border border-slate-800 space-y-2"
            >
              <div className="flex items-center justify-between flex-wrap gap-2">
                <span className="font-bold text-slate-100">
                  {grp.parameterGroup} (Base: {grp.baseValue})
                </span>
                <span
                  className={`text-[10px] px-2 py-0.5 rounded font-mono font-bold ${
                    grp.isFragile
                      ? "bg-rose-500/20 text-rose-300 border border-rose-500/40"
                      : "bg-slate-800 text-slate-300 border border-slate-700"
                  }`}
                >
                  {grp.stabilityVerdict}
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs font-mono">
                  <thead>
                    <tr className="text-slate-400 border-b border-slate-800 text-[10px]">
                      <th className="py-1.5 px-2">Tested Value</th>
                      <th className="py-1.5 px-2">Trades (n)</th>
                      <th className="py-1.5 px-2">False Brk%</th>
                      <th className="py-1.5 px-2">Win Rate</th>
                      <th className="py-1.5 px-2">Gross Exp</th>
                      <th className="py-1.5 px-2">Net Exp</th>
                      <th className="py-1.5 px-2">Net PF</th>
                      <th className="py-1.5 px-2">Max DD</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {grp.rows.map((r) => (
                      <tr key={r.testedValue}>
                        <td className="py-1.5 px-2 font-bold text-slate-200">
                          {r.testedValue}
                        </td>
                        <td className="py-1.5 px-2 text-cyan-300">
                          {r.tradesCount}
                        </td>
                        <td className="py-1.5 px-2">
                          {r.falseBreakoutRatePct}%
                        </td>
                        <td className="py-1.5 px-2">{r.winRatePct}%</td>
                        <td className="py-1.5 px-2">
                          {fmtPct(r.expectancyGrossPct)}
                        </td>
                        <td
                          className={`py-1.5 px-2 font-bold ${
                            r.expectancyNetPct >= 0
                              ? "text-emerald-300"
                              : "text-rose-300"
                          }`}
                        >
                          {fmtPct(r.expectancyNetPct)}
                        </td>
                        <td className="py-1.5 px-2">{r.profitFactorNet}</td>
                        <td className="py-1.5 px-2 text-rose-300">
                          -{r.maxDrawdownPct}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
        </section>
      )}

      {/* SECTION 8: PORTFOLIO SIMULATION */}
      {section === "8_PORTFOLIO_SIMULATION" && (
        <section className="p-4 rounded-2xl bg-[#0d1322] border border-slate-800 space-y-3">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-violet-300">
              8. Portfolio-Level Backtest Simulation (SIMULATED PORTFOLIO
              RESULTS — NOT LIVE TRADING)
            </h3>
            <span className="text-[11px] font-mono text-slate-400">
              Starting Capital: ₹10,00,000 · Max 5 Concurrent Positions · Max 2
              Per Sector
            </span>
          </div>
          <div className="overflow-x-auto rounded-xl border border-slate-800">
            <table className="w-full text-left border-collapse text-xs font-mono">
              <thead>
                <tr className="bg-slate-900 text-slate-400 border-b border-slate-800 uppercase text-[10px]">
                  <th className="py-2 px-2">Position Sizing Model</th>
                  <th className="py-2 px-2">Executed / Signals</th>
                  <th className="py-2 px-2">Max Concurrent</th>
                  <th className="py-2 px-2">Ending Gross Equity</th>
                  <th className="py-2 px-2">Total Costs</th>
                  <th className="py-2 px-2">Ending Net Equity</th>
                  <th className="py-2 px-2">Net Return%</th>
                  <th className="py-2 px-2">Max Portfolio DD</th>
                  <th className="py-2 px-2">Net PF</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {report.portfolioSimulations.map((p) => (
                  <tr key={p.sizingModel}>
                    <td className="py-2 px-2 font-sans font-bold text-slate-200">
                      {p.label}
                    </td>
                    <td className="py-2 px-2 text-cyan-300">
                      {p.executedTradesCount} / {p.totalCandidateSignals}{" "}
                      (Skipped: {p.skippedDueToMaxPositionsCount} cap,{" "}
                      {p.skippedDueToSectorCapCount} sector)
                    </td>
                    <td className="py-2 px-2">
                      {p.maxSimultaneousPositionsObserved} /{" "}
                      {p.maxSimultaneousPositionsAllowed}
                    </td>
                    <td className="py-2 px-2">
                      {fmtInr(p.endingCapitalGrossInr)}
                    </td>
                    <td className="py-2 px-2 text-amber-300">
                      {fmtInr(p.totalTradingCostsInr)}
                    </td>
                    <td className="py-2 px-2 font-bold text-slate-100">
                      {fmtInr(p.endingCapitalNetInr)}
                    </td>
                    <td
                      className={`py-2 px-2 font-bold ${
                        p.totalNetReturnPct >= 0
                          ? "text-emerald-300"
                          : "text-rose-300"
                      }`}
                    >
                      {fmtPct(p.totalNetReturnPct)}
                    </td>
                    <td className="py-2 px-2 text-rose-300">
                      -{p.maxPortfolioDrawdownPct}%
                    </td>
                    <td className="py-2 px-2">{p.profitFactorNet}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* SECTION 9: DATA COVERAGE AUDIT */}
      {section === "9_DATA_COVERAGE" && (
        <section className="p-4 rounded-2xl bg-[#0d1322] border border-slate-800 space-y-3">
          <h3 className="text-xs font-bold uppercase tracking-wider text-cyan-300">
            9. Independent Historical 4H Data Coverage Audit (2,403 NSE Symbols)
          </h3>
          <p className="text-[11px] text-slate-300 leading-relaxed">
            {audit.auditConclusion}
          </p>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 font-mono">
            {Object.entries(audit.symbolsByCoverageCategory).map(
              ([cat, cnt]) => (
                <div
                  key={cat}
                  className="p-2.5 rounded-xl bg-slate-900/70 border border-slate-800"
                >
                  <div className="text-[10px] text-slate-400">{cat}</div>
                  <div className="text-sm font-bold text-cyan-300 mt-0.5">
                    {cnt} symbols
                  </div>
                </div>
              )
            )}
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <div className="p-3 rounded-xl bg-slate-900/60 border border-slate-800 space-y-1">
              <div className="font-bold text-amber-300">
                Detected Unadjusted Corporate Action Split Jumps (&gt;25%
                Single-Bar Discontinuity:{" "}
                {audit.symbolsWithUnadjustedCorporateActionJumpsGt25Pct}{" "}
                Symbols)
              </div>
              {audit.corporateActionDiscontinuityExamples.map((ex, i) => (
                <div key={i} className="text-[11px] font-mono text-slate-300">
                  {ex.symbol} @ {ex.timestampUtc.slice(0, 10)}: Prev ₹
                  {ex.previousClose} → Open ₹{ex.openPrice} ({ex.jumpPct}%)
                </div>
              ))}
            </div>
            <div className="p-3 rounded-xl bg-slate-900/60 border border-slate-800 space-y-1">
              <div className="font-bold text-slate-200">
                Cumulative Minimum Historical Span Counts
              </div>
              <div className="text-[11px] font-mono text-slate-300 space-y-0.5">
                <div>
                  ≥ 1 Month (30d): {audit.symbolsByMinSpan.atLeast1Month} /{" "}
                  {audit.uniqueSymbolsCount}
                </div>
                <div>
                  ≥ 3 Months (90d): {audit.symbolsByMinSpan.atLeast3Months} /{" "}
                  {audit.uniqueSymbolsCount}
                </div>
                <div>
                  ≥ 6 Months (180d): {audit.symbolsByMinSpan.atLeast6Months} /{" "}
                  {audit.uniqueSymbolsCount}
                </div>
                <div>
                  ≥ 1 Year (365d): {audit.symbolsByMinSpan.atLeast1Year} /{" "}
                  {audit.uniqueSymbolsCount}
                </div>
                <div>
                  ≥ 2 Years (730d): {audit.symbolsByMinSpan.atLeast2Years} /{" "}
                  {audit.uniqueSymbolsCount}
                </div>
                <div>
                  ≥ 3 Years (1095d): {audit.symbolsByMinSpan.atLeast3Years} /{" "}
                  {audit.uniqueSymbolsCount}
                </div>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* SECTION 10: FAILED SIGNALS */}
      {section === "10_FAILED_SIGNALS" && (
        <section className="p-4 rounded-2xl bg-[#0d1322] border border-slate-800 space-y-3">
          <h3 className="text-xs font-bold uppercase tracking-wider text-rose-300">
            10. Failed &amp; Rejected Signals Breakdown
          </h3>
          <div className="overflow-x-auto rounded-xl border border-slate-800">
            <table className="w-full text-left border-collapse text-xs font-mono">
              <thead>
                <tr className="bg-slate-900 text-slate-400 border-b border-slate-800 uppercase text-[10px]">
                  <th className="py-2 px-2.5">Rejection Code</th>
                  <th className="py-2 px-2.5">Rejected Count</th>
                  <th className="py-2 px-2.5">% of Rejections</th>
                  <th className="py-2 px-2.5">Sample Symbols</th>
                  <th className="py-2 px-2.5">Gate Explanation</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {report.failedSignalsBreakdown.map((f) => (
                  <tr key={f.rejectionCode}>
                    <td className="py-2 px-2.5 font-bold text-rose-300">
                      {f.rejectionCode}
                    </td>
                    <td className="py-2 px-2.5 text-slate-100">
                      {f.count.toLocaleString()}
                    </td>
                    <td className="py-2 px-2.5 text-amber-300">
                      {f.percentageOfRejected}%
                    </td>
                    <td className="py-2 px-2.5 text-cyan-300">
                      {f.sampleSymbols.join(", ")}
                    </td>
                    <td className="py-2 px-2.5 font-sans text-slate-300">
                      {f.explanation}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}

