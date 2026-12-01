"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  getMarketUniverse,
  refreshMarketUniverse,
  runTop5Discovery,
} from "@/lib/ai/aiCommandCenterApi";
import type {
  MarketCapCategorySummary,
  MarketUniverseStatsSummary,
  Top5DiscoveryScanResponse,
} from "./types";

interface MarketDiscoveryPanelProps {
  onSelectCompanyForResearch?: (symbol: string) => void;
}

export function MarketDiscoveryPanel({
  onSelectCompanyForResearch,
}: MarketDiscoveryPanelProps = {}) {
  const [universeStats, setUniverseStats] =
    useState<MarketUniverseStatsSummary | null>(null);
  const [universeLoading, setUniverseLoading] = useState(false);
  const [universeError, setUniverseError] = useState<string | null>(null);

  const [marketCapFilter, setMarketCapFilter] = useState<
    MarketCapCategorySummary | "ALL"
  >("ALL");
  const [sectorFilter, setSectorFilter] = useState("");
  const [industryFilter, setIndustryFilter] = useState("");
  const [riskProfile, setRiskProfile] = useState<
    "CONSERVATIVE" | "BALANCED" | "AGGRESSIVE"
  >("BALANCED");
  const [minDataQuality, setMinDataQuality] = useState<
    "COMPLETE" | "PARTIAL" | "ANY"
  >("ANY");
  const [minLiquidityCr, setMinLiquidityCr] = useState("");

  const [scanResult, setScanResult] =
    useState<Top5DiscoveryScanResponse | null>(null);
  const [scanLoading, setScanLoading] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);

  const loadUniverseStats = useCallback(async () => {
    setUniverseLoading(true);
    setUniverseError(null);
    try {
      const res = await getMarketUniverse({ limit: 5, offset: 0 });
      setUniverseStats(res.stats);
    } catch (err: unknown) {
      setUniverseError(
        err instanceof Error
          ? err.message
          : "Failed to load NSE/BSE market universe."
      );
    } finally {
      setUniverseLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadUniverseStats();
  }, [loadUniverseStats]);

  const handleRefreshUniverse = async () => {
    setUniverseLoading(true);
    setUniverseError(null);
    try {
      const res = await refreshMarketUniverse();
      setUniverseStats(res.stats);
    } catch (err: unknown) {
      setUniverseError(
        err instanceof Error
          ? err.message
          : "Failed to refresh NSE/BSE exchange listings."
      );
    } finally {
      setUniverseLoading(false);
    }
  };

  const handleRunDiscovery = async (cursorOffset = 0) => {
    setScanLoading(true);
    setScanError(null);
    try {
      const minLiqNum = Number(minLiquidityCr);
      const res = await runTop5Discovery({
        marketCap: "ALL",
        sector: sectorFilter.trim() || undefined,
        industry: industryFilter.trim() || undefined,
        riskProfile,
        minDataQuality,
        minLiquidityCr:
          minLiquidityCr.trim() && Number.isFinite(minLiqNum) && minLiqNum > 0
            ? minLiqNum
            : undefined,
        batchSize: 25,
        cursorOffset,
      });
      setScanResult(res);
    } catch (err: unknown) {
      setScanError(
        err instanceof Error
          ? err.message
          : "Failed to execute market-wide Top 5 discovery scan."
      );
    } finally {
      setScanLoading(false);
    }
  };

  return (
    <section
      data-testid="market-discovery-panel"
      className="mt-4 space-y-3 rounded-xl border border-slate-800 bg-slate-950/75 p-4 text-xs text-slate-200"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2.5">
        <div>
          <h3 className="text-sm font-bold tracking-wide text-cyan-300">
            TOP 5 INSTITUTIONAL RESEARCH PICKS &amp; NSE/BSE UNIVERSE
          </h3>
          <p className="text-[11px] text-slate-400">
            Independent market-wide screening across the eligible NSE/BSE equity
            universe. Advisory research scores only — never price targets or
            probability of returns.
          </p>
        </div>
        <button
          type="button"
          disabled={universeLoading}
          onClick={() => void handleRefreshUniverse()}
          className="rounded border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-50"
        >
          {universeLoading ? "Refreshing Universe..." : "Refresh NSE/BSE Universe"}
        </button>
      </div>

      {universeError && (
        <div className="rounded border border-rose-500/30 bg-rose-950/30 px-3 py-2 text-rose-300">
          {universeError}
        </div>
      )}

      {/* Market Universe Overview */}
      {universeStats && (
        <div className="space-y-2 rounded-lg border border-slate-800 bg-slate-900/60 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <span className="font-semibold text-slate-200">
              Market Universe Overview ({universeStats.refreshStatus})
            </span>
            <span className="text-slate-400">
              Last Updated:{" "}
              {universeStats.lastUpdatedAt
                ? new Date(universeStats.lastUpdatedAt).toLocaleString()
                : "Not refreshed yet"}{" "}
              · Methodology: {universeStats.classificationMethodology}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-9 text-[11px]">
            <div className="rounded border border-slate-800 bg-slate-950/70 p-2">
              <div className="text-[10px] text-slate-400">Total Eligible</div>
              <div className="font-bold text-slate-100">
                {universeStats.totalEligible}
              </div>
            </div>
            <div className="rounded border border-slate-800 bg-slate-950/70 p-2">
              <div className="text-[10px] text-slate-400">NSE Only</div>
              <div className="font-semibold text-cyan-300">
                {universeStats.nseCount}
              </div>
            </div>
            <div className="rounded border border-slate-800 bg-slate-950/70 p-2">
              <div className="text-[10px] text-slate-400">BSE Only</div>
              <div className="font-semibold text-cyan-300">
                {universeStats.bseCount}
              </div>
            </div>
            <div className="rounded border border-slate-800 bg-slate-950/70 p-2">
              <div className="text-[10px] text-slate-400">Dual-Listed</div>
              <div className="font-semibold text-emerald-300">
                {universeStats.dualCount}
              </div>
            </div>
            <div className="rounded border border-slate-800 bg-slate-950/70 p-2">
              <div className="text-[10px] text-slate-400">Large Cap</div>
              <div className="font-semibold text-slate-200">
                {universeStats.largeCapCount}
              </div>
            </div>
            <div className="rounded border border-slate-800 bg-slate-950/70 p-2">
              <div className="text-[10px] text-slate-400">Mid Cap</div>
              <div className="font-semibold text-slate-200">
                {universeStats.midCapCount}
              </div>
            </div>
            <div className="rounded border border-slate-800 bg-slate-950/70 p-2">
              <div className="text-[10px] text-slate-400">Small Cap</div>
              <div className="font-semibold text-slate-200">
                {universeStats.smallCapCount}
              </div>
            </div>
            <div className="rounded border border-slate-800 bg-slate-950/70 p-2">
              <div className="text-[10px] text-slate-400">Sector Coverage</div>
              <div className="font-semibold text-amber-300">
                {universeStats.totalEligible - universeStats.missingSectorCount}/
                {universeStats.totalEligible} ({universeStats.sectorCoveragePct}%)
              </div>
            </div>
            <div className="rounded border border-slate-800 bg-slate-950/70 p-2">
              <div className="text-[10px] text-slate-400">Excluded</div>
              <div className="font-semibold text-rose-300">
                {universeStats.excludedCount}
              </div>
            </div>
          </div>

          {universeStats.sectorDistribution.length > 0 && (
            <div className="flex flex-wrap gap-1.5 text-[10px]">
              <span className="text-slate-400">Top Sectors:</span>
              {universeStats.sectorDistribution.slice(0, 6).map((s) => (
                <span
                  key={s.sector}
                  className="rounded bg-slate-950 px-2 py-0.5 text-slate-300"
                >
                  {s.sector}: {s.count}
                </span>
              ))}
            </div>
          )}

          {universeStats.sourceLimitations.length > 0 && (
            <div className="rounded border border-amber-500/30 bg-amber-950/20 px-2.5 py-1.5 text-[10px] text-amber-200">
              <strong>Universe Source Limitations:</strong>{" "}
              {universeStats.sourceLimitations.join(" · ")}
            </div>
          )}
        </div>
      )}

      {/* Discovery Filters */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6 items-end">
        <div>
          <label className="block text-[10px] text-slate-400">
            Market Cap (Explore Only)
          </label>
          <select
            value={marketCapFilter}
            onChange={(e) =>
              setMarketCapFilter(
                e.target.value as MarketCapCategorySummary | "ALL"
              )
            }
            className="mt-0.5 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100"
          >
            <option value="ALL">All Market Caps</option>
            <option value="LARGE_CAP">Large Cap (1–100)</option>
            <option value="MID_CAP">Mid Cap (101–250)</option>
            <option value="SMALL_CAP">Small Cap (251+)</option>
          </select>
        </div>
        <div>
          <label className="block text-[10px] text-slate-400">
            Sector (optional)
          </label>
          <input
            type="text"
            value={sectorFilter}
            onChange={(e) => setSectorFilter(e.target.value)}
            placeholder="e.g. Technology"
            className="mt-0.5 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100"
          />
        </div>
        <div>
          <label className="block text-[10px] text-slate-400">
            Industry (optional)
          </label>
          <input
            type="text"
            value={industryFilter}
            onChange={(e) => setIndustryFilter(e.target.value)}
            placeholder="e.g. IT Services"
            className="mt-0.5 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100"
          />
        </div>
        <div>
          <label className="block text-[10px] text-slate-400">
            Risk Profile
          </label>
          <select
            value={riskProfile}
            onChange={(e) =>
              setRiskProfile(
                e.target.value as "CONSERVATIVE" | "BALANCED" | "AGGRESSIVE"
              )
            }
            className="mt-0.5 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100"
          >
            <option value="CONSERVATIVE">Conservative</option>
            <option value="BALANCED">Balanced</option>
            <option value="AGGRESSIVE">Aggressive</option>
          </select>
        </div>
        <div>
          <label className="block text-[10px] text-slate-400">
            Min Data Quality
          </label>
          <select
            value={minDataQuality}
            onChange={(e) =>
              setMinDataQuality(
                e.target.value as "COMPLETE" | "PARTIAL" | "ANY"
              )
            }
            className="mt-0.5 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100"
          >
            <option value="ANY">Any</option>
            <option value="PARTIAL">Partial or Complete</option>
            <option value="COMPLETE">Complete Only</option>
          </select>
        </div>
        <div>
          <label className="block text-[10px] text-slate-400">
            Min Mcap/Liquidity (Cr)
          </label>
          <input
            type="number"
            value={minLiquidityCr}
            onChange={(e) => setMinLiquidityCr(e.target.value)}
            placeholder="e.g. 1000"
            className="mt-0.5 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100"
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={scanLoading}
          onClick={() => void handleRunDiscovery(0)}
          className="rounded bg-cyan-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-cyan-500 disabled:opacity-50"
        >
          {scanLoading
            ? "Scanning Market Universe..."
            : "Run Top 5 Discovery Scan"}
        </button>
        {scanResult?.nextCursorOffset !== null &&
          scanResult?.nextCursorOffset !== undefined && (
            <button
              type="button"
              disabled={scanLoading}
              onClick={() =>
                void handleRunDiscovery(scanResult.nextCursorOffset!)
              }
              className="rounded border border-cyan-500/40 bg-cyan-950/30 px-3 py-1.5 text-xs font-medium text-cyan-300 hover:bg-cyan-900/40 disabled:opacity-50"
            >
              Resume Next Batch (from #{scanResult.nextCursorOffset})
            </button>
          )}
      </div>

      {scanError && (
        <div className="rounded border border-rose-500/30 bg-rose-950/30 px-3 py-2 text-rose-300">
          {scanError}
        </div>
      )}

      {/* Full Market Scan Status & Unified Overall Top 5 Cards */}
      {scanResult && (
        <div className="space-y-3">
          {(() => {
            const isFinalPublished =
              scanResult.scanCompleteness === "COMPLETE_SCAN" &&
              scanResult.publishedFinalTop5 === true;
            const remainingCount =
              scanResult.remainingCount ??
              Math.max(
                0,
                scanResult.eligibleAfterFiltersCount - scanResult.scannedCount
              );
            const completionPct =
              scanResult.completionPct ??
              (scanResult.eligibleAfterFiltersCount > 0
                ? Math.round(
                    (scanResult.scannedCount /
                      scanResult.eligibleAfterFiltersCount) *
                      10000
                  ) / 100
                : 0);
            const displayedPicks = scanResult.topPicks;

            return (
              <>
                <div className="space-y-2 rounded border border-slate-800 bg-slate-900/70 px-3 py-2 text-[11px]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`rounded px-2 py-0.5 text-[10px] font-bold tracking-wide ${
                          isFinalPublished
                            ? "bg-emerald-500/20 text-emerald-300"
                            : "bg-amber-500/20 text-amber-300"
                        }`}
                      >
                        {isFinalPublished
                          ? "OVERALL TOP 5"
                          : "PARTIAL SCAN — PROVISIONAL CANDIDATES ONLY"}
                      </span>
                      <span className="font-semibold text-slate-100">
                        {completionPct}% Complete
                      </span>
                    </div>
                    <span className="text-[10px] text-slate-400">
                      Last Updated:{" "}
                      {new Date(scanResult.completedAt).toLocaleString()}
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                    <div
                      className={`h-full transition-all ${
                        isFinalPublished ? "bg-emerald-500" : "bg-cyan-500"
                      }`}
                      style={{ width: `${Math.min(100, Math.max(0, completionPct))}%` }}
                    />
                  </div>
                  <div className="flex flex-wrap gap-3 text-[10px] text-slate-300">
                    <span>
                      Total Eligible:{" "}
                      <strong>{scanResult.eligibleAfterFiltersCount}</strong>
                    </span>
                    <span>
                      Scanned: <strong>{scanResult.scannedCount}</strong>
                    </span>
                    <span>
                      Successful: <strong>{scanResult.succeededCount}</strong>
                    </span>
                    <span>
                      Failed: <strong>{scanResult.failedCount}</strong>
                    </span>
                    {scanResult.excludedCount !== undefined && (
                      <span>
                        Excluded:{" "}
                        <strong>{scanResult.excludedCount}</strong>
                      </span>
                    )}
                    <span>
                      Pending:{" "}
                      <strong>{scanResult.pendingCount ?? remainingCount}</strong>
                    </span>
                    <span>
                      Retry Pending:{" "}
                      <strong>{scanResult.retryPendingCount ?? 0}</strong>
                    </span>
                    <span>
                      Remaining: <strong>{remainingCount}</strong>
                    </span>
                  </div>
                </div>

                {!isFinalPublished && (
                  <div className="rounded border border-amber-500/30 bg-amber-950/20 px-3 py-1.5 text-[11px] text-amber-200">
                    PARTIAL SCAN — PROVISIONAL CANDIDATES ONLY: Only{" "}
                    {scanResult.scannedCount} of{" "}
                    {scanResult.eligibleAfterFiltersCount} eligible stocks have
                    been evaluated ({scanResult.failedCount} failed). Final
                    OVERALL TOP 5 cannot be published until 100% of the eligible
                    universe is evaluated.
                  </div>
                )}

                {displayedPicks.length === 0 ? (
                  <div className="rounded border border-slate-800 bg-slate-900/50 p-4 text-center text-slate-400">
                    No eligible companies met the selected filters in this scan.
                  </div>
                ) : (
                  <div className="space-y-3">
                    {displayedPicks.map((pick) => (
                <div
                  key={pick.isin}
                  className="rounded-lg border border-slate-800 bg-slate-900/70 p-3 space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded bg-cyan-600/25 px-2 py-0.5 text-[11px] font-bold text-cyan-300">
                        #{pick.rank}
                      </span>
                      <span className="text-sm font-bold text-slate-100">
                        {pick.companyName} ({pick.symbol})
                      </span>
                      <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
                        {pick.exchange} · {pick.marketCapCategory}
                      </span>
                      {pick.marketCapCr !== null && (
                        <span className="text-[11px] text-slate-300">
                          MCap: ₹{pick.marketCapCr.toLocaleString("en-IN")} Cr
                        </span>
                      )}
                      {pick.sector && (
                        <span className="text-[10px] text-slate-400">
                          {pick.sector}
                          {pick.industry ? ` / ${pick.industry}` : ""}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                      <span className="rounded bg-indigo-500/20 px-2 py-0.5 font-semibold text-indigo-300">
                        Research Score: {pick.compositeResearchScore}/100
                      </span>
                      <span className="rounded bg-slate-800 px-2 py-0.5 text-slate-200">
                        Confidence: {pick.evidenceConfidence}
                      </span>
                      <span
                        className={`rounded px-2 py-0.5 font-semibold ${
                          pick.riskLevel === "LOW"
                            ? "bg-emerald-500/20 text-emerald-300"
                            : pick.riskLevel === "MODERATE"
                              ? "bg-amber-500/20 text-amber-300"
                              : "bg-rose-500/20 text-rose-300"
                        }`}
                      >
                        Risk: {pick.riskLevel}
                      </span>
                    </div>
                  </div>

                  {/* Separated Score Dimensions */}
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-5 text-[10px]">
                    <div className="rounded bg-slate-950/60 px-2 py-1">
                      <span className="text-slate-400">Research Quality:</span>{" "}
                      <strong className="text-slate-200">
                        {pick.researchQualityScore}/100
                      </strong>
                    </div>
                    <div className="rounded bg-slate-950/60 px-2 py-1">
                      <span className="text-slate-400">Business Quality:</span>{" "}
                      <strong className="text-slate-200">
                        {pick.businessQualityScore}/100
                      </strong>
                    </div>
                    <div className="rounded bg-slate-950/60 px-2 py-1">
                      <span className="text-slate-400">Valuation Score:</span>{" "}
                      <strong className="text-slate-200">
                        {pick.valuationAttractivenessScore}/100
                      </strong>
                    </div>
                    <div className="rounded bg-slate-950/60 px-2 py-1">
                      <span className="text-slate-400">Reporting Period:</span>{" "}
                      <strong className="text-slate-200">
                        {pick.reportingPeriod ?? "Unspecified"}
                      </strong>
                    </div>
                    <div className="rounded bg-slate-950/60 px-2 py-1">
                      <span className="text-slate-400">Conclusion:</span>{" "}
                      <strong className="text-cyan-300">
                        {pick.researchConclusion}
                      </strong>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-2 md:grid-cols-3 text-[11px]">
                    <div className="rounded border border-emerald-500/20 bg-emerald-950/15 p-2 space-y-1">
                      <div className="font-semibold text-emerald-300">
                        WHY SELECTED?
                      </div>
                      <div className="text-slate-200">
                        {pick.whySelected.summary}
                      </div>
                      <div className="text-slate-300">
                        • {pick.whySelected.growthEvidence}
                      </div>
                      <div className="text-slate-300">
                        • {pick.whySelected.balanceSheetAndCashFlow}
                      </div>
                      <div className="text-slate-300">
                        • {pick.whySelected.valuationVsPeers}
                      </div>
                      <div className="text-slate-300">
                        • {pick.whySelected.institutionalTrends}
                      </div>
                    </div>

                    <div className="rounded border border-rose-500/20 bg-rose-950/15 p-2 space-y-1">
                      <div className="font-semibold text-rose-300">RISKS</div>
                      {pick.risks.length === 0 ? (
                        <div className="text-slate-400">
                          No elevated risk flags recorded.
                        </div>
                      ) : (
                        pick.risks.map((r, i) => (
                          <div key={i} className="text-slate-300">
                            • {r}
                          </div>
                        ))
                      )}
                    </div>

                    <div className="rounded border border-slate-800 bg-slate-950/60 p-2 space-y-1">
                      <div className="font-semibold text-cyan-300">
                        INVESTMENT RESEARCH VIEW
                      </div>
                      <div className="text-slate-200">
                        {pick.investmentResearchView.whyConsiderResearching}
                      </div>
                      <div className="text-[10px] text-slate-400">
                        <strong>Thesis Invalidation:</strong>{" "}
                        {pick.investmentResearchView.thesisInvalidationTriggers.join(
                          " · "
                        )}
                      </div>
                      <div className="text-[10px] text-slate-400">
                        <strong>Monitor:</strong>{" "}
                        {pick.investmentResearchView.developmentsToMonitor.join(
                          " · "
                        )}
                      </div>
                      {onSelectCompanyForResearch && (
                        <button
                          type="button"
                          onClick={() =>
                            onSelectCompanyForResearch(pick.symbol)
                          }
                          className="mt-1 rounded border border-cyan-500/40 bg-cyan-950/40 px-2 py-0.5 text-[10px] font-medium text-cyan-300 hover:bg-cyan-900/50"
                        >
                          Open Full Research Report
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/70 pt-1.5 text-[10px] text-slate-400">
                    <span>
                      <strong>Valuation:</strong> {pick.valuationAssessment} ·{" "}
                      <strong>Financials:</strong> {pick.financialStrength}
                      {pick.metricVerificationSummary && (
                        <>
                          {" "}
                          · <strong>Metrics:</strong>{" "}
                          <span className="text-emerald-300">
                            {pick.metricVerificationSummary.verifiedMetricCount} verified
                          </span>
                          ,{" "}
                          <span className="text-amber-300">
                            {pick.metricVerificationSummary.unverifiedMetricCount} unverified
                          </span>
                          ,{" "}
                          <span className="text-slate-400">
                            {pick.metricVerificationSummary.missingMetricCount} missing
                          </span>
                          {" "}· <strong>Freshness:</strong>{" "}
                          {pick.metricVerificationSummary.freshnessStatus}
                        </>
                      )}
                    </span>
                    <span>
                      <strong>Provenance:</strong>{" "}
                      {pick.dataProvenance.sourceName} (
                      <span
                        className={
                          pick.dataProvenance.metricVerificationStatus === "VERIFIED"
                            ? "text-emerald-300 font-semibold"
                            : pick.dataProvenance.metricVerificationStatus === "PARTIAL"
                              ? "text-cyan-300 font-semibold"
                              : "text-amber-300"
                        }
                      >
                        {pick.dataProvenance.metricVerificationStatus}
                      </span>
                      ) ·{" "}
                      <strong>Pub Date:</strong>{" "}
                      {pick.dataProvenance.publicationTimestamp
                        ? new Date(
                            pick.dataProvenance.publicationTimestamp
                          ).toLocaleDateString()
                        : "Unknown"}{" "}
                      · Updated:{" "}
                      {new Date(
                        pick.dataProvenance.retrievalTimestamp
                      ).toLocaleString()}
                    </span>
                  </div>
                  {pick.factorBreakdown && (
                    <details className="rounded border border-slate-800/80 bg-slate-950/60 px-2.5 py-1.5 text-[10px] text-slate-300">
                      <summary className="cursor-pointer font-semibold text-cyan-300">
                        12-Factor Scoring Breakdown (Uncapped:{" "}
                        {pick.factorBreakdown.rawUncappedTotal} → Final:{" "}
                        {pick.factorBreakdown.finalCompositeScore}
                        {pick.factorBreakdown.safeguardCapsApplied.length > 0
                          ? ` · Caps: ${pick.factorBreakdown.safeguardCapsApplied.join(", ")}`
                          : ""}
                        )
                      </summary>
                      <div className="mt-1.5 grid grid-cols-2 gap-1 sm:grid-cols-3">
                        {pick.factorBreakdown.factors.map((fac) => (
                          <div key={fac.id} className="text-slate-400">
                            {fac.label}:{" "}
                            <strong className="text-slate-200">
                              {fac.points}/{fac.maxWeightPct}
                            </strong>
                          </div>
                        ))}
                      </div>
                      {pick.confidenceBreakdown && (
                        <div className="mt-1.5 border-t border-slate-800 pt-1 text-slate-400">
                          <strong>Confidence Dimensions:</strong> Financial:{" "}
                          {pick.confidenceBreakdown.financialDataConfidence} ·
                          Business: {pick.confidenceBreakdown.businessQualityConfidence}{" "}
                          · Valuation:{" "}
                          {pick.confidenceBreakdown.valuationConfidence} · Source:{" "}
                          {pick.confidenceBreakdown.sourceReliabilityConfidence}{" "}
                          · Freshness:{" "}
                          {pick.confidenceBreakdown.evidenceFreshnessConfidence}
                        </div>
                      )}
                    </details>
                  )}
                </div>
                    ))}
                  </div>
                )}
              </>
            );
          })()}

          <div className="text-[10px] italic text-slate-500">
            {scanResult.advisoryDisclaimer}
          </div>
        </div>
      )}
    </section>
  );
}

