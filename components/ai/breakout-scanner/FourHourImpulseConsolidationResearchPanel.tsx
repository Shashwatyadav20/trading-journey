"use client";

import React, { useEffect, useState } from "react";
import {
  Activity,
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Clock,
  Database,
  Eye,
  Filter,
  Layers,
  Loader2,
  RefreshCw,
  ShieldAlert,
  TrendingUp,
} from "lucide-react";
import type {
  FourHourImpulseConsolidationSetupRecord,
  ImpulseConsolidationPatternQuality,
  Phase8ImpulseConsolidationResearchReport,
} from "../../../lib/ai/aiImpulseConsolidationResearchTypes";

interface FourHourImpulseConsolidationResearchPanelProps {
  onSelectSymbol?: (symbol: string) => void;
}

type Phase8SectionSubTab =
  | "ACTIVE_RESEARCH_SETUPS"
  | "BREAKOUT_CONFIRMED"
  | "HISTORICAL_BACKTEST"
  | "FAILED_BREAKOUTS"
  | "INVALID_SETUPS"
  | "INSUFFICIENT_DATA";

function fmtPrice(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "—";
  return `₹${val.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function fmtPct(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "—";
  return `${val >= 0 ? "+" : ""}${val.toFixed(2)}%`;
}

function QualityBadge({ quality }: { quality: ImpulseConsolidationPatternQuality }) {
  const cls =
    quality === "HIGH_QUALITY"
      ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/40"
      : quality === "PROMISING"
      ? "bg-cyan-500/20 text-cyan-300 border-cyan-500/40"
      : quality === "NEUTRAL"
      ? "bg-amber-500/15 text-amber-300 border-amber-500/30"
      : quality === "WEAK"
      ? "bg-rose-500/15 text-rose-300 border-rose-500/30"
      : "bg-slate-800 text-slate-300 border-slate-700";

  return (
    <span className={`text-[10px] px-2 py-0.5 rounded-full font-mono font-bold border ${cls}`}>
      {quality}
    </span>
  );
}

export function FourHourImpulseConsolidationResearchPanel({
  onSelectSymbol,
}: FourHourImpulseConsolidationResearchPanelProps) {
  const [report, setReport] =
    useState<Phase8ImpulseConsolidationResearchReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [subTab, setSubTab] = useState<Phase8SectionSubTab>(
    "HISTORICAL_BACKTEST"
  );

  const loadReport = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/ai/impulse-consolidation-research", {
        cache: "no-store",
      });
      const json = (await res.json()) as {
        ok?: boolean;
        report?: Phase8ImpulseConsolidationResearchReport;
        error?: string;
      };
      if (!res.ok || !json.ok || !json.report) {
        throw new Error(
          json.error ?? "Failed to load Phase 8 4H Impulse Research report"
        );
      }
      setReport(json.report);
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to load Phase 8 4H Impulse Research report"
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
          Loading Phase 8 — 4H Bullish Impulse + Tight Consolidation Breakout
          Research...
        </span>
      </div>
    );
  }

  if (error || !report) {
    return (
      <div className="p-6 rounded-2xl bg-[#0d1322] border border-rose-500/30 text-xs text-rose-300 space-y-3">
        <div className="flex items-center gap-2 font-bold">
          <AlertTriangle className="w-4 h-4" />
          <span>{error ?? "Research report unavailable"}</span>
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

  const base = report.baselineMetrics;
  const cat = report.currentSetupsByCategory;
  const counts = report.categoryCounts;

  const activeList: FourHourImpulseConsolidationSetupRecord[] =
    subTab === "ACTIVE_RESEARCH_SETUPS"
      ? cat.activeResearchSetups
      : subTab === "BREAKOUT_CONFIRMED"
      ? cat.breakoutConfirmedSetups
      : subTab === "FAILED_BREAKOUTS"
      ? cat.failedBreakouts
      : subTab === "INVALID_SETUPS"
      ? cat.invalidSetups
      : subTab === "INSUFFICIENT_DATA"
      ? cat.insufficientDataSetups
      : cat.historicalBacktestSample;

  return (
    <div className="space-y-4 text-xs">
      {/* Top Research Summary Banner */}
      <section className="p-4 rounded-2xl bg-[#0d1322] border border-cyan-500/30 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-sm font-bold text-cyan-300 flex items-center gap-1.5">
                <BarChart3 className="w-4 h-4" />
                <span>
                  Phase 8 — 4H Bullish Impulse (2–3B) + Tight Consolidation
                  (4–5B) Breakout Research
                </span>
              </h2>
              <QualityBadge
                quality={report.walkForwardOverallVerdict.classification}
              />
              <span className="text-[10px] px-2 py-0.5 rounded-full font-mono bg-slate-900 text-amber-300 border border-amber-500/30">
                ISOLATED RESEARCH MODULE · AUTO_PAPER = FALSE · LIVE_TRADING =
                FALSE
              </span>
            </div>
            <p className="text-[11px] text-slate-400 mt-1">
              Evaluates 2–3 consecutive bullish 4H impulse candles followed by
              4–5 tight completed 4H consolidation candles across{" "}
              {report.coverage.totalEligibleUniverseSymbols.toLocaleString()}{" "}
              NSE symbols ({report.coverage.totalCompleted4hCandles.toLocaleString()}{" "}
              completed 4H session blocks). Strictly separated from AI
              Conviction Score.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadReport()}
            className="px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-cyan-300 flex items-center gap-1.5 self-start cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Reload Research</span>
          </button>
        </div>

        {/* Baseline KPI Grid */}
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2.5">
          <div className="p-2.5 rounded-xl bg-slate-900/70 border border-slate-800">
            <div className="text-[10px] text-slate-400">Stocks / 4H Bars</div>
            <div className="text-sm font-bold font-mono text-slate-100 mt-0.5">
              {report.coverage.symbolsWithSufficient4hBars} /{" "}
              {report.coverage.totalCompleted4hCandles.toLocaleString()}
            </div>
            <div className="text-[10px] text-slate-500">
              {report.coverage.symbolsWithMissingOrInsufficient4hBars} missing
            </div>
          </div>

          <div className="p-2.5 rounded-xl bg-slate-900/70 border border-slate-800">
            <div className="text-[10px] text-slate-400">Setups / Breakouts</div>
            <div className="text-sm font-bold font-mono text-cyan-300 mt-0.5">
              {base.totalSignals} / {base.breakouts}
            </div>
            <div className="text-[10px] text-slate-500">
              Sample n = {base.sampleSize}
            </div>
          </div>

          <div className="p-2.5 rounded-xl bg-slate-900/70 border border-slate-800">
            <div className="text-[10px] text-slate-400">
              Sustained vs False Brk
            </div>
            <div className="text-sm font-bold font-mono text-amber-300 mt-0.5">
              {base.sustainedBreakouts} / {base.falseBreakouts} (
              {base.falseBreakoutRatePct}%)
            </div>
            <div className="text-[10px] text-slate-500">
              False breakout rate
            </div>
          </div>

          <div className="p-2.5 rounded-xl bg-slate-900/70 border border-slate-800">
            <div className="text-[10px] text-slate-400">Win / Loss Rate</div>
            <div className="text-sm font-bold font-mono text-slate-100 mt-0.5">
              {base.winRatePct}% / {base.lossRatePct}%
            </div>
            <div className="text-[10px] text-slate-500">
              {base.winCount}W – {base.lossCount}L
            </div>
          </div>

          <div className="p-2.5 rounded-xl bg-slate-900/70 border border-slate-800">
            <div className="text-[10px] text-slate-400">
              Gross / Net Expectancy
            </div>
            <div
              className={`text-sm font-bold font-mono mt-0.5 ${
                base.expectancyNetPctPerTrade >= 0
                  ? "text-emerald-300"
                  : "text-rose-300"
              }`}
            >
              {fmtPct(base.expectancyGrossPctPerTrade)} /{" "}
              {fmtPct(base.expectancyNetPctPerTrade)}
            </div>
            <div className="text-[10px] text-slate-500">
              Net R: {base.expectancyNetR}R/trade
            </div>
          </div>

          <div className="p-2.5 rounded-xl bg-slate-900/70 border border-slate-800">
            <div className="text-[10px] text-slate-400">
              Gross / Net Profit Factor
            </div>
            <div className="text-sm font-bold font-mono text-indigo-300 mt-0.5">
              {base.profitFactorGross} / {base.profitFactorNet}
            </div>
            <div className="text-[10px] text-slate-500">
              Cost: {report.costModel.estimatedRoundTripCostPct}% RT
            </div>
          </div>

          <div className="p-2.5 rounded-xl bg-slate-900/70 border border-slate-800">
            <div className="text-[10px] text-slate-400">
              Max Drawdown / MFE / MAE
            </div>
            <div className="text-sm font-bold font-mono text-rose-300 mt-0.5">
              -{base.maxDrawdownPct}%
            </div>
            <div className="text-[10px] text-slate-500">
              MFE {fmtPct(base.avgMfePct)} · MAE {fmtPct(base.avgMaePct)}
            </div>
          </div>

          <div className="p-2.5 rounded-xl bg-slate-900/70 border border-slate-800">
            <div className="text-[10px] text-slate-400">
              1R / 1.5R / 2R / 3R Hit
            </div>
            <div className="text-sm font-bold font-mono text-emerald-300 mt-0.5">
              {base.hitRate1RPct}% / {base.hitRate2RPct}%
            </div>
            <div className="text-[10px] text-slate-500">
              1.5R: {base.hitRate1_5RPct}% · 3R: {base.hitRate3RPct}%
            </div>
          </div>
        </div>

        {/* Honest Statistical Edge Verdict & J&KBANK Regression Audit */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          <div className="p-3 rounded-xl bg-slate-900/80 border border-slate-800 space-y-1">
            <div className="font-bold text-amber-300 flex items-center gap-1.5">
              <ShieldAlert className="w-3.5 h-3.5" />
              <span>
                Walk-Forward Statistical Verdict:{" "}
                {report.walkForwardOverallVerdict.hasGenuineStatisticalEdge
                  ? "VALIDATED EDGE"
                  : "NO VALIDATED UNFILTERED EDGE (" +
                    report.walkForwardOverallVerdict.classification +
                    ")"}
              </span>
            </div>
            <p className="text-[11px] text-slate-300 leading-relaxed">
              {report.walkForwardOverallVerdict.summaryReason}
            </p>
            <div className="text-[10px] text-slate-400 font-mono">
              Best Variant: {report.walkForwardOverallVerdict.bestVariantId} ·
              Worst Variant: {report.walkForwardOverallVerdict.worstVariantId}
            </div>
          </div>

          <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 space-y-1">
            <div className="font-bold text-rose-300 flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5" />
              <span>
                J&amp;KBANK Chart Reference &amp; Phase 7/8 Regression Gate:
                BLOCKED ({report.jkBankRegressionAudit.rejectionReason})
              </span>
            </div>
            <p className="text-[11px] text-slate-300 leading-relaxed">
              {report.jkBankRegressionAudit.explanation}
            </p>
            <div className="text-[10px] text-rose-200 font-mono">
              Close: {fmtPrice(report.jkBankRegressionAudit.currentPrice)} ·
              Trigger:{" "}
              {fmtPrice(report.jkBankRegressionAudit.breakoutTriggerPrice)} ·
              Range: {report.jkBankRegressionAudit.consolidationRangePct}% ·
              Tier: {report.jkBankRegressionAudit.consolidationTier} · 4H Score:{" "}
              {report.jkBankRegressionAudit.strategy03Priority4hScore} · AI
              Conviction: null ·{" "}
              {report.jkBankRegressionAudit.verificationStatus}
            </div>
          </div>
        </div>
      </section>

      {/* Part 9 Sub-Tab Selector: ACTIVE RESEARCH SETUPS | BREAKOUT CONFIRMED | HISTORICAL BACKTEST | FAILED BREAKOUTS | INVALID SETUPS | INSUFFICIENT DATA */}
      <div className="flex items-center gap-2 flex-wrap">
        {(
          [
            {
              id: "ACTIVE_RESEARCH_SETUPS",
              label: `ACTIVE RESEARCH SETUPS (${counts.activeResearchSetupsCount})`,
            },
            {
              id: "BREAKOUT_CONFIRMED",
              label: `BREAKOUT CONFIRMED (${counts.breakoutConfirmedCount})`,
            },
            {
              id: "HISTORICAL_BACKTEST",
              label: `HISTORICAL BACKTEST (${counts.historicalBacktestTradesCount})`,
            },
            {
              id: "FAILED_BREAKOUTS",
              label: `FAILED BREAKOUTS (${counts.failedBreakoutsCount})`,
            },
            {
              id: "INVALID_SETUPS",
              label: `INVALID SETUPS (${counts.invalidSetupsCount})`,
            },
            {
              id: "INSUFFICIENT_DATA",
              label: `INSUFFICIENT DATA (${counts.insufficientDataCount})`,
            },
          ] as Array<{ id: Phase8SectionSubTab; label: string }>
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setSubTab(t.id)}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold font-mono cursor-pointer border ${
              subTab === t.id
                ? "bg-cyan-500/20 text-cyan-300 border-cyan-500/40"
                : "bg-slate-900 text-slate-400 border-slate-800 hover:text-slate-200"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Setups Table showing all 22 required Part 9 fields */}
      <section className="p-4 rounded-2xl bg-[#0d1322] border border-slate-800 space-y-3">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-200">
            {subTab.replace(/_/g, " ")} ({activeList.length} shown)
          </h3>
          <span className="text-[11px] text-slate-400 font-mono">
            Cost Model: {report.costModel.assumptionsSummary}
          </span>
        </div>

        {activeList.length === 0 ? (
          <div className="p-6 rounded-xl bg-slate-900/60 border border-slate-800 text-center text-slate-400">
            No setups currently in {subTab}. Zero setups are fabricated.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-slate-800">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-900 text-slate-400 border-b border-slate-800 uppercase text-[10px]">
                  <th className="py-2.5 px-2.5">Symbol / Time</th>
                  <th className="py-2.5 px-2.5">Impulse (Candles / Strength)</th>
                  <th className="py-2.5 px-2.5">
                    Consolidation (Len / Range% / High–Low)
                  </th>
                  <th className="py-2.5 px-2.5">4H ATR &amp; Vol. Contraction</th>
                  <th className="py-2.5 px-2.5">
                    Breakout Trigger / Status / Vol &amp; RVOL
                  </th>
                  <th className="py-2.5 px-2.5">Market Regime</th>
                  <th className="py-2.5 px-2.5">
                    Entry / Stop Loss / Targets (1R–3R) / R:R
                  </th>
                  <th className="py-2.5 px-2.5">
                    Outcome (Gross / Net / MFE / MAE)
                  </th>
                  <th className="py-2.5 px-2.5">
                    Quality / Freshness / Verification / Rejection
                  </th>
                  <th className="py-2.5 px-2.5 text-right">View</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {activeList.slice(0, 40).map((s) => (
                  <tr key={s.setupId} className="hover:bg-slate-900/50">
                    <td className="py-2.5 px-2.5">
                      <div className="font-bold font-mono text-slate-100">
                        {s.symbol}
                      </div>
                      <div className="text-[10px] text-slate-400 truncate max-w-[140px]">
                        {s.companyName}
                      </div>
                      <div className="text-[10px] font-mono text-slate-500">
                        {s.signalTimestampIst
                          ? s.signalTimestampIst.slice(0, 16)
                          : "No Signal"}
                      </div>
                    </td>

                    <td className="py-2.5 px-2.5 font-mono">
                      <div className="text-emerald-300 font-bold">
                        {s.impulse.candleCount}B Bullish (
                        {fmtPct(s.impulse.impulseReturnPct)})
                      </div>
                      <div className="text-[10px] text-slate-400">
                        Strength: {s.impulse.strengthScore}/100 · Exp:{" "}
                        {s.impulse.avgBodyExpansionRatio}x · RVOL:{" "}
                        {s.impulse.impulseRvol}x
                      </div>
                    </td>

                    <td className="py-2.5 px-2.5 font-mono">
                      <div className="text-cyan-300 font-bold">
                        {s.consolidation.candleCount}B ·{" "}
                        {s.consolidation.baseRangePct}% (
                        {s.consolidation.consolidationTier})
                      </div>
                      <div className="text-[10px] text-slate-300">
                        High: {fmtPrice(s.consolidation.baseHigh)} · Low:{" "}
                        {fmtPrice(s.consolidation.baseLow)}
                      </div>
                    </td>

                    <td className="py-2.5 px-2.5 font-mono">
                      <div className="text-slate-200">
                        ATR: {fmtPrice(s.atr4h)} (
                        {s.consolidation.baseAtrMultiple}x)
                      </div>
                      <div className="text-[10px] text-slate-400">
                        Vol Ratio: {s.consolidation.volumeContractionRatio}x (
                        {s.consolidation.volumeContracted
                          ? "Contracted"
                          : "Expanded"}
                        )
                      </div>
                    </td>

                    <td className="py-2.5 px-2.5 font-mono">
                      <div className="text-amber-300 font-bold">
                        Trig: {fmtPrice(s.breakout.breakoutTriggerPrice)}
                      </div>
                      <div className="text-[10px] text-slate-300">
                        {s.breakout.confirmed
                          ? `CONFIRMED @ ${fmtPrice(s.breakout.breakoutClose)}`
                          : s.breakout.triggered
                          ? "TRIGGERED (BLOCKED)"
                          : "UNTRIGGERED"}
                      </div>
                      <div className="text-[10px] text-slate-400">
                        Vol:{" "}
                        {s.breakout.breakoutVolume?.toLocaleString() ?? "—"} ·
                        RVOL20: {s.breakout.breakoutRvol20 ?? "—"}x
                      </div>
                    </td>

                    <td className="py-2.5 px-2.5 font-mono">
                      <span className="px-2 py-0.5 rounded bg-slate-900 border border-slate-700 text-[10px] text-slate-200">
                        {s.marketRegime}
                      </span>
                    </td>

                    <td className="py-2.5 px-2.5 font-mono">
                      <div className="text-slate-100">
                        Entry: {fmtPrice(s.entryPrice)} · SL:{" "}
                        <span className="text-rose-300">
                          {fmtPrice(s.stopLossPrice)}
                        </span>
                      </div>
                      <div className="text-[10px] text-emerald-300">
                        1R: {fmtPrice(s.target1R)} · 2R: {fmtPrice(s.target2R)}{" "}
                        · 3R: {fmtPrice(s.target3R)}
                      </div>
                      <div className="text-[10px] text-cyan-300">
                        R:R 1:{s.riskReward2R ?? 2.0}
                      </div>
                    </td>

                    <td className="py-2.5 px-2.5 font-mono">
                      {s.continuation ? (
                        <div>
                          <div
                            className={`font-bold ${
                              s.continuation.netReturnPct > 0
                                ? "text-emerald-300"
                                : "text-rose-300"
                            }`}
                          >
                            Gross {fmtPct(s.continuation.grossReturnPct)} · Net{" "}
                            {fmtPct(s.continuation.netReturnPct)} (
                            {s.continuation.realizedRMultipleNet}R)
                          </div>
                          <div className="text-[10px] text-slate-400">
                            {s.continuation.exitReason} (
                            {s.continuation.holdingPeriodBars}B) · MFE{" "}
                            {fmtPct(s.continuation.mfePct)} · MAE{" "}
                            {fmtPct(s.continuation.maePct)}
                          </div>
                        </div>
                      ) : (
                        <span className="text-slate-500">No Trade Entry</span>
                      )}
                    </td>

                    <td className="py-2.5 px-2.5">
                      <div className="flex items-center gap-1 flex-wrap">
                        <QualityBadge quality={s.setupQuality} />
                        <span className="text-[9px] px-1.5 py-0.5 rounded font-mono bg-slate-900 text-slate-300 border border-slate-700">
                          {s.verificationStatus} · {s.dataFreshness}
                        </span>
                      </div>
                      {s.rejectionReason && (
                        <div className="mt-1">
                          <span className="text-[9px] px-1.5 py-0.5 rounded font-mono bg-rose-500/15 text-rose-300 border border-rose-500/30">
                            {s.rejectionReason}
                          </span>
                        </div>
                      )}
                    </td>

                    <td className="py-2.5 px-2.5 text-right">
                      {onSelectSymbol && (
                        <button
                          type="button"
                          onClick={() => onSelectSymbol(s.symbol)}
                          className="px-2 py-1 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/30 text-cyan-300 font-semibold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Eye className="w-3 h-3" />
                          <span>View</span>
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Part 3: 15 Pattern & Filter Variations Comparison Table */}
      <section className="p-4 rounded-2xl bg-[#0d1322] border border-slate-800 space-y-3">
        <h3 className="text-xs font-bold uppercase tracking-wider text-indigo-300 flex items-center gap-1.5">
          <Filter className="w-3.5 h-3.5" />
          <span>
            Part 3 — All 15 Pattern &amp; Filter Variations (Evaluated
            Independently)
          </span>
        </h3>
        <div className="overflow-x-auto rounded-xl border border-slate-800">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-900 text-slate-400 border-b border-slate-800 uppercase text-[10px]">
                <th className="py-2 px-2.5">Variant / Filter</th>
                <th className="py-2 px-2.5">Signals</th>
                <th className="py-2 px-2.5">Trades (n)</th>
                <th className="py-2 px-2.5">Sustained / False Brk</th>
                <th className="py-2 px-2.5">Win Rate</th>
                <th className="py-2 px-2.5">Gross Exp</th>
                <th className="py-2 px-2.5">Net Exp</th>
                <th className="py-2 px-2.5">Net PF</th>
                <th className="py-2 px-2.5">Max DD</th>
                <th className="py-2 px-2.5">Quality Classification</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/80 font-mono">
              {[base, ...report.variantResults].map((v) => (
                <tr key={v.variantId} className="hover:bg-slate-900/50">
                  <td className="py-2 px-2.5 font-sans">
                    <div className="font-bold text-slate-200">{v.label}</div>
                    <div className="text-[10px] text-slate-400">
                      {v.description}
                    </div>
                  </td>
                  <td className="py-2 px-2.5">{v.totalSignals}</td>
                  <td className="py-2 px-2.5 font-bold text-cyan-300">
                    {v.sampleSize} ({v.sampleSufficiency})
                  </td>
                  <td className="py-2 px-2.5">
                    {v.sustainedBreakouts} / {v.falseBreakouts} (
                    {v.falseBreakoutRatePct}%)
                  </td>
                  <td className="py-2 px-2.5">{v.winRatePct}%</td>
                  <td
                    className={`py-2 px-2.5 ${
                      v.expectancyGrossPctPerTrade >= 0
                        ? "text-emerald-300"
                        : "text-rose-300"
                    }`}
                  >
                    {fmtPct(v.expectancyGrossPctPerTrade)}
                  </td>
                  <td
                    className={`py-2 px-2.5 font-bold ${
                      v.expectancyNetPctPerTrade >= 0
                        ? "text-emerald-300"
                        : "text-rose-300"
                    }`}
                  >
                    {fmtPct(v.expectancyNetPctPerTrade)} ({v.expectancyNetR}R)
                  </td>
                  <td className="py-2 px-2.5">{v.profitFactorNet}</td>
                  <td className="py-2 px-2.5 text-rose-300">
                    -{v.maxDrawdownPct}%
                  </td>
                  <td className="py-2 px-2.5">
                    <QualityBadge quality={v.patternQualityClassification} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Part 4 & Part 6: Walk-Forward Windows + Entry / Stop / Target Models */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <section className="p-4 rounded-2xl bg-[#0d1322] border border-slate-800 space-y-2.5">
          <h3 className="text-xs font-bold uppercase tracking-wider text-amber-300">
            Part 6 — Chronological Walk-Forward Validation (Train / Validation /
            OOS Test)
          </h3>
          <div className="overflow-x-auto rounded-xl border border-slate-800">
            <table className="w-full text-left border-collapse text-xs font-mono">
              <thead>
                <tr className="bg-slate-900 text-slate-400 border-b border-slate-800 uppercase text-[10px]">
                  <th className="py-2 px-2">Window</th>
                  <th className="py-2 px-2">Date Range</th>
                  <th className="py-2 px-2">Trades</th>
                  <th className="py-2 px-2">False Brk</th>
                  <th className="py-2 px-2">Win%</th>
                  <th className="py-2 px-2">Net Exp</th>
                  <th className="py-2 px-2">Net PF</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {report.walkForwardResults.map((w) => (
                  <tr key={w.windowId}>
                    <td className="py-2 px-2 font-sans font-bold text-slate-200">
                      {w.periodType}
                    </td>
                    <td className="py-2 px-2 text-[10px] text-slate-400">
                      {w.startTimestampIst.slice(0, 10)} →{" "}
                      {w.endTimestampIst.slice(0, 10)}
                    </td>
                    <td className="py-2 px-2 text-cyan-300">
                      {w.metrics.sampleSize}
                    </td>
                    <td className="py-2 px-2">
                      {w.metrics.falseBreakoutRatePct}%
                    </td>
                    <td className="py-2 px-2">{w.metrics.winRatePct}%</td>
                    <td
                      className={`py-2 px-2 font-bold ${
                        w.metrics.expectancyNetPctPerTrade >= 0
                          ? "text-emerald-300"
                          : "text-rose-300"
                      }`}
                    >
                      {fmtPct(w.metrics.expectancyNetPctPerTrade)}
                    </td>
                    <td className="py-2 px-2">{w.metrics.profitFactorNet}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="p-4 rounded-2xl bg-[#0d1322] border border-slate-800 space-y-2.5">
          <h3 className="text-xs font-bold uppercase tracking-wider text-emerald-300">
            Part 4 — Entry, Stop Loss &amp; Target Model Comparison
          </h3>
          <div className="overflow-x-auto rounded-xl border border-slate-800">
            <table className="w-full text-left border-collapse text-xs font-mono">
              <thead>
                <tr className="bg-slate-900 text-slate-400 border-b border-slate-800 uppercase text-[10px]">
                  <th className="py-2 px-2">Model</th>
                  <th className="py-2 px-2">Trades</th>
                  <th className="py-2 px-2">Win%</th>
                  <th className="py-2 px-2">Gross Exp</th>
                  <th className="py-2 px-2">Net Exp</th>
                  <th className="py-2 px-2">Net PF</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {[
                  ...report.entryModelComparison.map((e) => e.metrics),
                  ...report.stopModelComparison.map((s) => s.metrics),
                  ...report.targetModelComparison.map((t) => t.metrics),
                ].map((m) => (
                  <tr key={m.variantId}>
                    <td className="py-1.5 px-2 font-sans text-slate-200">
                      {m.label}
                    </td>
                    <td className="py-1.5 px-2 text-cyan-300">
                      {m.sampleSize}
                    </td>
                    <td className="py-1.5 px-2">{m.winRatePct}%</td>
                    <td className="py-1.5 px-2">
                      {fmtPct(m.expectancyGrossPctPerTrade)}
                    </td>
                    <td
                      className={`py-1.5 px-2 font-bold ${
                        m.expectancyNetPctPerTrade >= 0
                          ? "text-emerald-300"
                          : "text-rose-300"
                      }`}
                    >
                      {fmtPct(m.expectancyNetPctPerTrade)}
                    </td>
                    <td className="py-1.5 px-2">{m.profitFactorNet}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}

