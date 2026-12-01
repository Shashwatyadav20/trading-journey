"use client";

import React from "react";
import {
  X,
  ShieldCheck,
  AlertTriangle,
  ExternalLink,
  TrendingUp,
  Layers,
  Building2,
  FileText,
  Clock,
  Loader2,
  RefreshCw,
} from "lucide-react";
import type { AIBreakoutStockRecord } from "../../../lib/ai/aiBreakoutScannerHelpers";

interface AIBreakoutStockDetailDrawerProps {
  stock: AIBreakoutStockRecord | null;
  loadingDetail: boolean;
  detailError: string | null;
  onClose: () => void;
  onRefreshDetail: (symbol: string) => void;
}

function fmtNum(val: number | null | undefined, suffix = ""): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "Unavailable";
  return `${val.toLocaleString("en-IN", { maximumFractionDigits: 2 })}${suffix}`;
}

function fmtPrice(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "Unavailable";
  return `₹${val.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fmtRange(low: number | null, high: number | null): string {
  if (low === null && high === null) return "Unavailable";
  if (low !== null && high !== null) return `${fmtPrice(low)} – ${fmtPrice(high)}`;
  return fmtPrice(low ?? high);
}

export function AIBreakoutStockDetailDrawer({
  stock,
  loadingDetail,
  detailError,
  onClose,
  onRefreshDetail,
}: AIBreakoutStockDetailDrawerProps) {
  if (!stock) return null;

  const cand = stock.discoveryCandidate;
  const report = stock.companyReport;
  const brief = stock.researchBrief;

  const missingItems: string[] = [
    ...(cand?.investmentResearchView.missingInformation ?? []),
    ...(brief?.supportedRisks?.map((r) => r.summary) ?? []),
    ...stock.staleWarnings,
  ];
  const uniqueMissing = Array.from(new Set(missingItems));

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/70 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label={`Stock details for ${stock.symbol}`}
    >
      <div className="w-full max-w-3xl bg-[#090d16] border-l border-slate-800 h-full overflow-y-auto shadow-2xl flex flex-col">
        {/* Top Sticky Header */}
        <div className="sticky top-0 z-10 bg-[#0d1322]/95 backdrop-blur-md border-b border-slate-800 px-5 py-4 flex items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2.5 flex-wrap">
              <span className="text-lg font-bold text-slate-100 font-mono">
                {stock.symbol}
              </span>
              <span className="text-[10px] px-2 py-0.5 rounded-full bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 font-mono">
                {stock.exchange} · {stock.marketCapCategory}
              </span>
              <span
                className={`text-[10px] px-2 py-0.5 rounded-full font-mono border ${
                  stock.verificationStatus === "VERIFIED"
                    ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                    : stock.verificationStatus === "PARTIAL"
                    ? "bg-amber-500/15 text-amber-300 border-amber-500/30"
                    : "bg-rose-500/15 text-rose-300 border-rose-500/30"
                }`}
              >
                {stock.verificationStatus}
              </span>
              <span
                className={`text-[10px] px-2 py-0.5 rounded-full font-mono border ${
                  stock.freshnessStatus === "FRESH"
                    ? "bg-emerald-500/10 text-emerald-300 border-emerald-500/30"
                    : stock.freshnessStatus === "STALE"
                    ? "bg-amber-500/15 text-amber-300 border-amber-500/30"
                    : "bg-slate-800 text-slate-400 border-slate-700"
                }`}
              >
                {stock.freshnessStatus}
              </span>
            </div>
            <p className="text-xs text-slate-300">
              {stock.companyName}
              {stock.sector ? ` · ${stock.sector}` : ""}
              {stock.industry ? ` (${stock.industry})` : ""}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onRefreshDetail(stock.symbol)}
              disabled={loadingDetail}
              className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs text-cyan-300 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {loadingDetail ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              <span>Refresh</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close stock detail panel"
              className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-5 space-y-5 text-xs">
          {detailError && (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{detailError}</span>
            </div>
          )}

          {/* 1. Company Overview & Separated Score Semantics */}
          <section className="p-4 rounded-xl bg-[#0d1322] border border-slate-800 space-y-3">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-cyan-300 flex items-center gap-1.5">
                <Building2 className="w-3.5 h-3.5" />
                Company Overview &amp; Separated Score Semantics
              </h3>
              <span className="text-[11px] font-mono text-slate-400">
                Lifecycle: {stock.unifiedLifecycleStatus} · Not an automatic buy signal
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="p-2.5 rounded-lg bg-slate-900/70 border border-slate-800">
                <div className="text-[10px] text-slate-400">AI Conviction Score</div>
                <div className="text-base font-bold font-mono text-cyan-300 mt-0.5">
                  {stock.aiConvictionScore !== null
                    ? `${stock.aiConvictionScore}/100`
                    : "Unscored"}
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-900/70 border border-slate-800">
                <div className="text-[10px] text-slate-400">4H Priority Score</div>
                <div className="text-base font-bold font-mono text-indigo-300 mt-0.5">
                  {stock.strategy03Priority4hScore !== null &&
                  stock.strategy03Priority4hScore !== undefined
                    ? `${stock.strategy03Priority4hScore}/100`
                    : "Unscored"}
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-900/70 border border-slate-800">
                <div className="text-[10px] text-slate-400">Breakout Setup Score</div>
                <div className="text-base font-bold font-mono text-amber-300 mt-0.5">
                  {stock.breakoutSetupScore !== null &&
                  stock.breakoutSetupScore !== undefined
                    ? `${stock.breakoutSetupScore}/100`
                    : "Unscored"}
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-900/70 border border-slate-800">
                <div className="text-[10px] text-slate-400">Fundamental Research</div>
                <div className="text-base font-bold font-mono text-emerald-300 mt-0.5">
                  {stock.fundamentalResearchScore !== null &&
                  stock.fundamentalResearchScore !== undefined
                    ? `${stock.fundamentalResearchScore}/100`
                    : "Unscored"}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
              <div className="p-2 rounded-lg bg-slate-900/60 border border-slate-800">
                <div className="text-[10px] text-slate-400">Current Price (LTP)</div>
                <div className="text-sm font-bold font-mono text-slate-100 mt-0.5">
                  {fmtPrice(stock.currentPrice)}
                </div>
              </div>
              <div className="p-2 rounded-lg bg-slate-900/60 border border-slate-800">
                <div className="text-[10px] text-slate-400">Market Cap</div>
                <div className="text-sm font-bold font-mono text-slate-200 mt-0.5">
                  {fmtNum(stock.marketCapCr, " Cr")}
                </div>
              </div>
              <div className="p-2 rounded-lg bg-slate-900/60 border border-slate-800">
                <div className="text-[10px] text-slate-400">Evidence Confidence</div>
                <div className="text-sm font-bold font-mono text-emerald-300 mt-0.5">
                  {stock.evidenceConfidence ?? "Unavailable"}
                </div>
              </div>
            </div>

            {/* Score Breakdown */}
            {cand?.factorBreakdown ? (
              <div className="space-y-1.5 pt-1">
                <div className="text-[11px] font-semibold text-slate-300">
                  Factor Score Breakdown (Final: {cand.factorBreakdown.finalCompositeScore}/100)
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {cand.factorBreakdown.factors.map((f) => (
                    <div
                      key={f.id}
                      className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-slate-900/60 border border-slate-800/80"
                    >
                      <span className="text-slate-300">{f.label}</span>
                      <span className="font-mono text-cyan-300">
                        {f.points}/{f.maxWeightPct}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ) : stock.scoringReasons && stock.scoringReasons.length > 0 ? (
              <div className="space-y-1.5 pt-1">
                <div className="text-[11px] font-semibold text-slate-300">
                  4H Pre-Breakout Scoring Breakdown
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {stock.scoringReasons.map((sr, i) => (
                    <span
                      key={i}
                      className="px-2 py-0.5 rounded bg-slate-900 border border-slate-800 text-[11px] text-indigo-200 font-mono"
                    >
                      {sr}
                    </span>
                  ))}
                </div>
              </div>
            ) : report?.conviction ? (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
                <div className="px-2.5 py-1.5 rounded-lg bg-slate-900/60 border border-slate-800">
                  <span className="text-slate-400">Fundamentals: </span>
                  <span className="font-mono text-slate-200">
                    {fmtNum(report.conviction.fundamentalScore)}
                  </span>
                </div>
                <div className="px-2.5 py-1.5 rounded-lg bg-slate-900/60 border border-slate-800">
                  <span className="text-slate-400">Institutional: </span>
                  <span className="font-mono text-slate-200">
                    {fmtNum(report.conviction.institutionalScore)}
                  </span>
                </div>
                <div className="px-2.5 py-1.5 rounded-lg bg-slate-900/60 border border-slate-800">
                  <span className="text-slate-400">4H OB / VWAP: </span>
                  <span className="font-mono text-slate-200">
                    {fmtNum(report.conviction.technical4HObVwapScore)}
                  </span>
                </div>
                <div className="px-2.5 py-1.5 rounded-lg bg-slate-900/60 border border-slate-800">
                  <span className="text-slate-400">Sentiment: </span>
                  <span className="font-mono text-slate-200">
                    {fmtNum(report.conviction.sentimentMacroScore)}
                  </span>
                </div>
              </div>
            ) : (
              <div className="text-slate-400">Score breakdown: Unavailable</div>
            )}
          </section>

          {/* 2. Technical Structure, Support/Consolidation/Resistance & Breakout Levels */}
          <section className="p-4 rounded-xl bg-[#0d1322] border border-slate-800 space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-emerald-300 flex items-center gap-1.5">
              <TrendingUp className="w-3.5 h-3.5" />
              Technical Structure &amp; Breakout Setup
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div className="p-2.5 rounded-lg bg-slate-900/70 border border-slate-800">
                <div className="text-[10px] text-slate-400">Support Zone (4H Bullish OB)</div>
                <div className="font-mono text-emerald-300 font-semibold mt-0.5">
                  {fmtRange(stock.supportZoneLow, stock.supportZoneHigh)}
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-900/70 border border-slate-800">
                <div className="text-[10px] text-slate-400">Consolidation Range</div>
                <div className="font-mono text-cyan-300 font-semibold mt-0.5">
                  {fmtRange(stock.consolidationLow, stock.consolidationHigh)}
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-900/70 border border-slate-800">
                <div className="text-[10px] text-slate-400">Resistance / Breakout Level</div>
                <div className="font-mono text-amber-300 font-semibold mt-0.5">
                  {fmtPrice(stock.breakoutLevel)}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div className="p-2.5 rounded-lg bg-slate-900/60 border border-slate-800">
                <div className="text-[10px] text-slate-400">Invalidation Level</div>
                <div className="font-mono text-rose-300 font-semibold mt-0.5">
                  {fmtPrice(stock.invalidationLevel)}
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-900/60 border border-slate-800">
                <div className="text-[10px] text-slate-400">Distance to Breakout</div>
                <div className="font-mono text-slate-200 mt-0.5">
                  {fmtNum(stock.distanceToBreakoutPct, "%")}
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-900/60 border border-slate-800">
                <div className="text-[10px] text-slate-400">VWAP / 20 EMA</div>
                <div className="font-mono text-slate-200 mt-0.5">
                  {fmtPrice(stock.vwap)} / {fmtPrice(stock.ema20)}
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-900/60 border border-slate-800">
                <div className="text-[10px] text-slate-400">Confirmation Status</div>
                <div className="font-mono text-slate-200 mt-0.5">
                  {stock.setupStatus === "CONFIRMED_BREAKOUT"
                    ? `${stock.confirmationTimeframe ?? "Confirmed"} (${stock.confirmationCandleTime ?? "N/A"})`
                    : "Unconfirmed"}
                </div>
                {stock.setupQuality && (
                  <div className="text-[10px] font-mono text-cyan-300 mt-1">
                    Quality: {stock.setupQuality}
                  </div>
                )}
                {stock.rejectionReason && (
                  <div className="text-[10px] font-mono text-rose-300 mt-0.5">
                    Gate: {stock.rejectionReason}
                  </div>
                )}
              </div>
            </div>
          </section>

          {/* 3. Fundamental & Earnings Evidence */}
          <section className="p-4 rounded-xl bg-[#0d1322] border border-slate-800 space-y-2.5">
            <h3 className="text-xs font-bold uppercase tracking-wider text-amber-300 flex items-center gap-1.5">
              <Layers className="w-3.5 h-3.5" />
              Fundamental &amp; Earnings Evidence
            </h3>
            {report ? (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <div className="p-2 rounded-lg bg-slate-900/60 border border-slate-800">
                  <div className="text-[10px] text-slate-400">Trailing P/E</div>
                  <div className="font-mono text-slate-200">{fmtNum(report.fundamentals.trailingPE)}</div>
                </div>
                <div className="p-2 rounded-lg bg-slate-900/60 border border-slate-800">
                  <div className="text-[10px] text-slate-400">ROE %</div>
                  <div className="font-mono text-slate-200">{fmtNum(report.fundamentals.roePct, "%")}</div>
                </div>
                <div className="p-2 rounded-lg bg-slate-900/60 border border-slate-800">
                  <div className="text-[10px] text-slate-400">Rev Growth YoY</div>
                  <div className="font-mono text-slate-200">
                    {fmtNum(report.fundamentals.quarterlyRevenueGrowthPct, "%")}
                  </div>
                </div>
                <div className="p-2 rounded-lg bg-slate-900/60 border border-slate-800">
                  <div className="text-[10px] text-slate-400">Earnings Growth</div>
                  <div className="font-mono text-slate-200">
                    {fmtNum(report.fundamentals.quarterlyEarningsGrowthPct, "%")}
                  </div>
                </div>
              </div>
            ) : (
              <p className="text-slate-400">
                {cand?.whySelected.growthEvidence || "Fundamental metrics: Unavailable (click Refresh to fetch live company report)."}
              </p>
            )}
            {cand?.whySelected.balanceSheetAndCashFlow && (
              <p className="text-slate-300 leading-relaxed">
                <span className="text-slate-400 font-semibold">Balance Sheet &amp; Cash Flow: </span>
                {cand.whySelected.balanceSheetAndCashFlow}
              </p>
            )}
          </section>

          {/* 4. Institutional Ownership Evidence */}
          <section className="p-4 rounded-xl bg-[#0d1322] border border-slate-800 space-y-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-violet-300 flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5" />
              Institutional Ownership Evidence
            </h3>
            {report ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                <div className="p-2 rounded-lg bg-slate-900/60 border border-slate-800">
                  <div className="text-[10px] text-slate-400">Institutions Held</div>
                  <div className="font-mono text-slate-200">
                    {fmtNum(report.institutionalHoldings.institutionsPercentHeld, "%")}
                  </div>
                </div>
                <div className="p-2 rounded-lg bg-slate-900/60 border border-slate-800">
                  <div className="text-[10px] text-slate-400">Promoter / Insiders</div>
                  <div className="font-mono text-slate-200">
                    {fmtNum(report.institutionalHoldings.insidersPromoterPercentHeld, "%")}
                  </div>
                </div>
                <div className="p-2 rounded-lg bg-slate-900/60 border border-slate-800">
                  <div className="text-[10px] text-slate-400">Trend Label</div>
                  <div className="font-mono text-slate-200">
                    {report.institutionalHoldings.trendLabel}
                  </div>
                </div>
              </div>
            ) : (
              <p className="text-slate-300">
                {cand?.institutionalActivity ||
                  cand?.whySelected.institutionalTrends ||
                  "Institutional ownership evidence: Unavailable."}
              </p>
            )}
          </section>

          {/* 5. AI Research Conclusion & Reasons */}
          <section className="p-4 rounded-xl bg-[#0d1322] border border-slate-800 space-y-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-cyan-300 flex items-center gap-1.5">
              <FileText className="w-3.5 h-3.5" />
              AI Research Conclusion &amp; Reasons
            </h3>
            <p className="text-slate-200 font-semibold">
              Conclusion: {brief?.conclusion ?? stock.researchConclusion ?? "Unavailable"}
            </p>
            <p className="text-slate-300 leading-relaxed">
              {cand?.whySelected.summary ??
                brief?.executiveSummary ??
                brief?.conclusionRationale ??
                (report?.catalysts?.length
                  ? `${report.companyName} live research signals (${report.dataTelemetry.feedStatus}):`
                  : "Detailed research summary unavailable for this symbol.")}
            </p>
            {cand?.whySelected.supportingMetrics && cand.whySelected.supportingMetrics.length > 0 ? (
              <ul className="list-disc pl-4 space-y-1 text-slate-300">
                {cand.whySelected.supportingMetrics.map((m, idx) => (
                  <li key={idx}>{m}</li>
                ))}
              </ul>
            ) : report?.catalysts && report.catalysts.length > 0 ? (
              <ul className="list-disc pl-4 space-y-1 text-slate-300">
                {report.catalysts.map((c, idx) => (
                  <li key={idx}>{c}</li>
                ))}
              </ul>
            ) : null}
          </section>

          {/* 6. Sources, Reporting Periods, Freshness & Missing-Data Warnings */}
          <section className="p-4 rounded-xl bg-[#0d1322] border border-slate-800 space-y-2.5">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-slate-400" />
              Provenance, Reporting Period &amp; Missing-Data Warnings
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-slate-300">
              <div>
                <span className="text-slate-400">Source: </span>
                {stock.sourceName ?? "Unavailable"}
                {stock.sourceUrl && (
                  <a
                    href={stock.sourceUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 ml-2 text-cyan-400 hover:underline"
                  >
                    <span>Source Link</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>
              <div>
                <span className="text-slate-400">Reporting Period: </span>
                {stock.reportingPeriod ?? "Unavailable"}
              </div>
              <div>
                <span className="text-slate-400">Last Updated: </span>
                {stock.lastUpdatedIso ?? "Unavailable"}
              </div>
              <div>
                <span className="text-slate-400">Freshness: </span>
                {stock.freshnessStatus}
              </div>
            </div>

            {uniqueMissing.length > 0 && (
              <div className="p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-200 space-y-1">
                <div className="font-semibold flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-300" />
                  <span>Missing / Stale Data Warnings</span>
                </div>
                <ul className="list-disc pl-4 space-y-0.5 text-[11px]">
                  {uniqueMissing.map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
                </ul>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
