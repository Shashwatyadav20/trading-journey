"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  buildAiContext,
  getAiPortfolioResearch,
  getAiResearchHistory,
  getTop5DiscoveryHistory,
} from "@/lib/ai/aiCommandCenterApi";
import type {
  AITaskTier,
  PortfolioResearchIntelligenceSummaryResponse,
  ResearchHistorySummaryResponse,
  Top5DiscoveryHistoryResponse,
  UnifiedIntelligenceContextSummary,
} from "./types";
import { AIMultiCompanyPeerComparison } from "./AIMultiCompanyPeerComparison";
import { InstitutionalResearchReport } from "./InstitutionalResearchReport";
import { MarketDiscoveryPanel } from "./MarketDiscoveryPanel";
import { AI_SELECTED_SYMBOL_STORAGE_KEY } from "../AIResearchCommandCenter";

export type TerminalTab = "DASHBOARD" | "PEERS" | "PORTFOLIO" | "HISTORY";

export const TERMINAL_TABS: ReadonlyArray<{
  id: TerminalTab;
  label: string;
}> = [
  { id: "DASHBOARD", label: "1. Research Dashboard" },
  { id: "PEERS", label: "2. Peer Comparison (Up to 6)" },
  { id: "PORTFOLIO", label: "3. Portfolio Intelligence" },
  { id: "HISTORY", label: "4. Research History" },
];

export interface AIInstitutionalResearchTerminalProps {
  initialSymbol?: string;
  initialTab?: TerminalTab;
  activeTab?: TerminalTab;
  onTabChange?: (tab: TerminalTab) => void;
  onSymbolChange?: (symbol: string) => void;
}

export function AIInstitutionalResearchTerminal({
  initialSymbol,
  initialTab = "DASHBOARD",
  activeTab: controlledActiveTab,
  onTabChange,
  onSymbolChange,
}: AIInstitutionalResearchTerminalProps = {}) {
  const [internalTab, setInternalTab] = useState<TerminalTab>(initialTab);
  const activeTab = controlledActiveTab ?? internalTab;
  const setActiveTab = (nextTab: TerminalTab) => {
    if (controlledActiveTab === undefined) {
      setInternalTab(nextTab);
    }
    onTabChange?.(nextTab);
  };

  // 1. Company Research Dashboard state
  const [searchSymbol, setSearchSymbol] = useState(
    initialSymbol && initialSymbol.trim() ? initialSymbol.trim().toUpperCase() : "TCS"
  );
  const [searchPeriod, setSearchPeriod] = useState("");
  const [searchTier, setSearchTier] = useState<AITaskTier>("balanced");
  const [dashboardLoading, setDashboardLoading] = useState(false);
  const [dashboardError, setDashboardError] = useState<string | null>(null);
  const [dashboardContext, setDashboardContext] =
    useState<UnifiedIntelligenceContextSummary | null>(null);

  useEffect(() => {
    if (initialSymbol && initialSymbol.trim()) {
      setSearchSymbol(initialSymbol.trim().toUpperCase());
    }
  }, [initialSymbol]);

  // 3. Portfolio Research Intelligence state
  const [portfolioData, setPortfolioData] =
    useState<PortfolioResearchIntelligenceSummaryResponse | null>(null);
  const [portfolioLoading, setPortfolioLoading] = useState(false);
  const [portfolioError, setPortfolioError] = useState<string | null>(null);

  // 4. Research History state
  const [historySymbol, setHistorySymbol] = useState("");
  const [historyOffset, setHistoryOffset] = useState(0);
  const historyLimit = 10;
  const [historyData, setHistoryData] =
    useState<ResearchHistorySummaryResponse | null>(null);
  const [discoveryHistoryData, setDiscoveryHistoryData] =
    useState<Top5DiscoveryHistoryResponse | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);

  const handleSearchCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanSym = searchSymbol.trim().toUpperCase();
    if (!cleanSym) {
      setDashboardError("Please enter an NSE or BSE symbol.");
      return;
    }
    try {
      localStorage.setItem(AI_SELECTED_SYMBOL_STORAGE_KEY, cleanSym);
    } catch {
      // ignore storage errors
    }
    onSymbolChange?.(cleanSym);
    setDashboardLoading(true);
    setDashboardError(null);
    try {
      const res = await buildAiContext({
        symbol: cleanSym,
        requestedPeriod: searchPeriod.trim() || undefined,
        tier: searchTier,
      });
      setDashboardContext(res.unifiedContext ?? res.context);
    } catch (err: unknown) {
      setDashboardError(
        err instanceof Error
          ? err.message
          : "Failed to load institutional company research."
      );
    } finally {
      setDashboardLoading(false);
    }
  };

  const loadPortfolioResearch = useCallback(async (refreshMissing = false) => {
    setPortfolioLoading(true);
    setPortfolioError(null);
    try {
      const res = await getAiPortfolioResearch({
        refreshMissing,
        tier: "fast",
      });
      setPortfolioData(res);
    } catch (err: unknown) {
      setPortfolioError(
        err instanceof Error
          ? err.message
          : "Failed to load portfolio research intelligence."
      );
    } finally {
      setPortfolioLoading(false);
    }
  }, []);

  const loadResearchHistory = useCallback(
    async (offsetVal = historyOffset, symFilter = historySymbol) => {
      setHistoryLoading(true);
      setHistoryError(null);
      try {
        const [res, discRes] = await Promise.all([
          getAiResearchHistory({
            symbol: symFilter.trim() || undefined,
            limit: historyLimit,
            offset: offsetVal,
          }),
          getTop5DiscoveryHistory({ limit: 5, offset: 0 }).catch(() => null),
        ]);
        setHistoryData(res);
        if (discRes) setDiscoveryHistoryData(discRes);
      } catch (err: unknown) {
        setHistoryError(
          err instanceof Error
            ? err.message
            : "Failed to load authenticated research history."
        );
      } finally {
        setHistoryLoading(false);
      }
    },
    [historyOffset, historySymbol]
  );

  useEffect(() => {
    if (activeTab === "PORTFOLIO" && !portfolioData && !portfolioLoading) {
      void loadPortfolioResearch(false);
    } else if (activeTab === "HISTORY" && !historyData && !historyLoading) {
      void loadResearchHistory(0, historySymbol);
    }
  }, [
    activeTab,
    portfolioData,
    portfolioLoading,
    loadPortfolioResearch,
    historyData,
    historyLoading,
    loadResearchHistory,
    historySymbol,
  ]);

  return (
    <div className="border-b border-slate-800 bg-slate-900/90 text-xs text-slate-200">
      {/* Terminal Navigation Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-950/80 px-4 py-2">
        <div className="flex items-center gap-2">
          <span className="font-semibold tracking-wide text-cyan-300">
            INSTITUTIONAL RESEARCH TERMINAL
          </span>
          <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400">
            READ-ONLY • ADVISORY ONLY
          </span>
        </div>
        <div className="flex flex-wrap gap-1">
          {TERMINAL_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              data-testid={`terminal-tab-${tab.id}`}
              onClick={() => setActiveTab(tab.id)}
              className={`rounded px-2.5 py-1 text-[11px] font-medium transition-colors ${
                activeTab === tab.id
                  ? "bg-cyan-600 text-white"
                  : "bg-slate-900 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* TAB 1: INSTITUTIONAL RESEARCH DASHBOARD */}
      {activeTab === "DASHBOARD" && (
        <div className="p-4 space-y-3">
          <form
            onSubmit={handleSearchCompany}
            className="flex flex-wrap items-end gap-2"
          >
            <div>
              <label className="block text-[10px] text-slate-400">
                NSE / BSE Symbol
              </label>
              <input
                type="text"
                value={searchSymbol}
                onChange={(e) => {
                  const val = e.target.value;
                  setSearchSymbol(val);
                  const clean = val.trim().toUpperCase();
                  if (clean) {
                    try {
                      localStorage.setItem(AI_SELECTED_SYMBOL_STORAGE_KEY, clean);
                    } catch {
                      // ignore storage errors
                    }
                    onSymbolChange?.(clean);
                  }
                }}
                placeholder="e.g. TCS, RELIANCE.NS, SBIN.BO"
                className="mt-0.5 w-44 rounded border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-slate-100"
              />
            </div>
            <div>
              <label className="block text-[10px] text-slate-400">
                Reporting Period (optional)
              </label>
              <input
                type="text"
                value={searchPeriod}
                onChange={(e) => setSearchPeriod(e.target.value)}
                placeholder="e.g. Q2FY27"
                className="mt-0.5 w-28 rounded border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-slate-100"
              />
            </div>
            <div>
              <label className="block text-[10px] text-slate-400">
                Analysis Depth
              </label>
              <select
                value={searchTier}
                onChange={(e) => setSearchTier(e.target.value as AITaskTier)}
                className="mt-0.5 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100"
              >
                <option value="fast">Fast</option>
                <option value="balanced">Balanced</option>
                <option value="deep">Deep</option>
              </select>
            </div>
            <button
              type="submit"
              disabled={dashboardLoading}
              className="rounded bg-cyan-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-cyan-500 disabled:opacity-50"
            >
              {dashboardLoading
                ? "Generating Research Brief..."
                : "Analyze Company"}
            </button>
          </form>

          {dashboardError && (
            <div className="rounded border border-rose-500/30 bg-rose-950/30 px-3 py-2 text-rose-300">
              {dashboardError}
            </div>
          )}

          {!dashboardContext && !dashboardLoading && !dashboardError && (
            <div className="rounded border border-slate-800 bg-slate-950/50 p-4 text-center text-slate-400">
              Enter an NSE or BSE company symbol above to generate a server-verified
              Institutional Research Brief & Six-Pillar Scorecard.
            </div>
          )}

          {dashboardContext && (
            <InstitutionalResearchReport context={dashboardContext} />
          )}

          <MarketDiscoveryPanel
            onSelectCompanyForResearch={(sym) => {
              setSearchSymbol(sym);
              onSymbolChange?.(sym);
            }}
          />
        </div>
      )}

      {/* TAB 2: PEER COMPARISON TERMINAL */}
      {activeTab === "PEERS" && (
        <div>
          <AIMultiCompanyPeerComparison initialSymbol={searchSymbol} />
        </div>
      )}

      {/* TAB 3: PORTFOLIO RESEARCH INTELLIGENCE */}
      {activeTab === "PORTFOLIO" && (
        <div className="p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="font-semibold text-cyan-300">
                Authenticated Portfolio Research Intelligence
              </span>
              <span className="ml-2 text-[11px] text-slate-400">
                Read-only server-side holdings mapped to research briefs (no order
                execution)
              </span>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={portfolioLoading}
                onClick={() => void loadPortfolioResearch(false)}
                className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1 text-[11px] text-slate-200 hover:bg-slate-800 disabled:opacity-50"
              >
                Refresh View
              </button>
              <button
                type="button"
                disabled={portfolioLoading}
                onClick={() => void loadPortfolioResearch(true)}
                className="rounded bg-cyan-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-cyan-500 disabled:opacity-50"
              >
                {portfolioLoading
                  ? "Loading..."
                  : "Generate Missing Holding Briefs"}
              </button>
            </div>
          </div>

          {portfolioLoading && !portfolioData && (
            <div className="rounded border border-slate-800 bg-slate-950/60 p-4 text-center text-slate-400">
              Loading authenticated portfolio holdings and research briefs...
            </div>
          )}

          {portfolioError && (
            <div className="rounded border border-rose-500/30 bg-rose-950/30 px-3 py-2 text-rose-300">
              {portfolioError}
            </div>
          )}

          {portfolioData && portfolioData.holdings.length === 0 && (
            <div className="rounded border border-slate-800 bg-slate-950/60 p-4 text-center text-slate-400">
              No active positions found in your authenticated portfolio store.
            </div>
          )}

          {portfolioData && portfolioData.holdings.length > 0 && (
            <div className="space-y-2">
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-5 text-[11px]">
                <div className="rounded border border-slate-800 bg-slate-950/70 px-2.5 py-1.5">
                  <div className="text-[10px] text-slate-400">Total Exposure</div>
                  <div className="font-semibold text-slate-100">
                    ₹{portfolioData.totalExposure.toLocaleString("en-IN")}
                  </div>
                </div>
                <div className="rounded border border-slate-800 bg-slate-950/70 px-2.5 py-1.5">
                  <div className="text-[10px] text-slate-400">Unrealized P&amp;L</div>
                  <div
                    className={`font-semibold ${
                      portfolioData.unrealizedPnL === null
                        ? "text-amber-300"
                        : portfolioData.unrealizedPnL >= 0
                          ? "text-emerald-300"
                          : "text-rose-300"
                    }`}
                  >
                    {portfolioData.unrealizedPnL !== null
                      ? `₹${portfolioData.unrealizedPnL.toLocaleString("en-IN")}`
                      : "Unavailable (missing price)"}
                  </div>
                </div>
                <div className="rounded border border-slate-800 bg-slate-950/70 px-2.5 py-1.5">
                  <div className="text-[10px] text-slate-400">Realized P&amp;L</div>
                  <div
                    className={`font-semibold ${
                      portfolioData.realizedPnL >= 0
                        ? "text-emerald-300"
                        : "text-rose-300"
                    }`}
                  >
                    ₹{portfolioData.realizedPnL.toLocaleString("en-IN")}
                  </div>
                </div>
                <div className="rounded border border-slate-800 bg-slate-950/70 px-2.5 py-1.5">
                  <div className="text-[10px] text-slate-400">Max Concentration</div>
                  <div className="font-semibold text-slate-100">
                    {portfolioData.maxPositionConcentrationPct !== null
                      ? `${portfolioData.maxPositionConcentrationPct.toFixed(2)}%`
                      : "Unavailable"}
                  </div>
                </div>
                <div className="rounded border border-slate-800 bg-slate-950/70 px-2.5 py-1.5">
                  <div className="text-[10px] text-slate-400">Missing Prices / Invalid</div>
                  <div className="font-semibold text-slate-200">
                    {portfolioData.missingPriceInstruments.length} missing •{" "}
                    {portfolioData.invalidHoldings.length} invalid
                  </div>
                </div>
              </div>

              {portfolioData.missingPriceInstruments.length > 0 && (
                <div className="rounded border border-amber-500/30 bg-amber-950/20 px-3 py-1.5 text-[11px] text-amber-200">
                  Missing live market prices for:{" "}
                  {portfolioData.missingPriceInstruments.join(", ")}. P&L is marked
                  unavailable rather than zero.
                </div>
              )}

              {portfolioData.invalidHoldings.length > 0 && (
                <div className="rounded border border-rose-500/30 bg-rose-950/20 px-3 py-1.5 text-[11px] text-rose-200">
                  Invalid holdings excluded from metrics:{" "}
                  {portfolioData.invalidHoldings
                    .map((i) => `${i.instrument} (${i.reason})`)
                    .join("; ")}
                </div>
              )}

              <div className="overflow-x-auto rounded border border-slate-800">
                <table className="w-full text-left text-[11px]">
                  <thead className="border-b border-slate-800 bg-slate-950/90 text-slate-400">
                    <tr>
                      <th className="px-2 py-1.5">Symbol</th>
                      <th className="px-2 py-1.5">Portfolio Quantity & Context</th>
                      <th className="px-2 py-1.5">Exposure</th>
                      <th className="px-2 py-1.5">Allocation</th>
                      <th className="px-2 py-1.5">Unrealized P&L</th>
                      <th className="px-2 py-1.5">Research Conclusion</th>
                      <th className="px-2 py-1.5">Confidence</th>
                      <th className="px-2 py-1.5">Fundamentals</th>
                      <th className="px-2 py-1.5">Institutional</th>
                      <th className="px-2 py-1.5">Financial Risk</th>
                      <th className="px-2 py-1.5">Missing Evidence</th>
                      <th className="px-2 py-1.5">Last Research Timestamp</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70 bg-slate-900/50">
                    {portfolioData.holdings.map((h) => (
                      <tr key={h.positionId}>
                        <td className="px-2 py-1.5 font-semibold text-slate-100">
                          {h.symbol}
                        </td>
                        <td className="px-2 py-1.5 text-slate-300">
                          {h.ownershipContext}
                        </td>
                        <td className="px-2 py-1.5 text-slate-200">
                          {h.exposure !== null
                            ? `₹${h.exposure.toLocaleString("en-IN")}`
                            : "Unavailable"}
                        </td>
                        <td className="px-2 py-1.5 text-slate-200">
                          {h.allocationPct !== null
                            ? `${h.allocationPct.toFixed(2)}%`
                            : "Unavailable"}
                        </td>
                        <td
                          className={`px-2 py-1.5 font-semibold ${
                            h.unrealizedPnL === null
                              ? "text-amber-300"
                              : h.unrealizedPnL >= 0
                                ? "text-emerald-300"
                                : "text-rose-300"
                          }`}
                        >
                          {h.unrealizedPnL !== null
                            ? `₹${h.unrealizedPnL.toLocaleString("en-IN")}`
                            : "Unavailable"}
                        </td>
                        <td className="px-2 py-1.5 font-semibold">
                          <span
                            className={
                              h.researchStatus === "RESEARCH_UNAVAILABLE"
                                ? "text-slate-400"
                                : "text-emerald-300"
                            }
                          >
                            {h.researchConclusion}
                          </span>
                        </td>
                        <td className="px-2 py-1.5 text-indigo-300">
                          {h.confidenceClassification}
                        </td>
                        <td className="px-2 py-1.5">{h.fundamentalAssessment}</td>
                        <td className="px-2 py-1.5">{h.institutionalAssessment}</td>
                        <td className="px-2 py-1.5">{h.financialRiskAssessment}</td>
                        <td className="px-2 py-1.5 text-slate-400">
                          {h.missingEvidence.length > 0
                            ? `${h.missingEvidence.length} item(s)`
                            : "None"}
                        </td>
                        <td className="px-2 py-1.5 text-slate-400">
                          {h.lastResearchTimestamp ?? "RESEARCH_UNAVAILABLE"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 4: AUTHENTICATED RESEARCH HISTORY */}
      {activeTab === "HISTORY" && (
        <div className="p-4 space-y-3">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div className="flex flex-wrap items-end gap-2">
              <div>
                <label className="block text-[10px] text-slate-400">
                  Filter by Symbol (optional)
                </label>
                <input
                  type="text"
                  value={historySymbol}
                  onChange={(e) => setHistorySymbol(e.target.value)}
                  placeholder="e.g. TCS"
                  className="mt-0.5 w-32 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100"
                />
              </div>
              <button
                type="button"
                disabled={historyLoading}
                onClick={() => {
                  setHistoryOffset(0);
                  void loadResearchHistory(0, historySymbol);
                }}
                className="rounded bg-cyan-600 px-3 py-1 text-xs font-semibold text-white hover:bg-cyan-500 disabled:opacity-50"
              >
                {historyLoading ? "Loading..." : "Filter History"}
              </button>
            </div>

            {historyData && (
              <div className="flex items-center gap-2 text-[11px] text-slate-400">
                <span>
                  Showing {historyData.entries.length} of {historyData.total}
                </span>
                <button
                  type="button"
                  disabled={historyOffset === 0 || historyLoading}
                  onClick={() => {
                    const nextOff = Math.max(0, historyOffset - historyLimit);
                    setHistoryOffset(nextOff);
                    void loadResearchHistory(nextOff, historySymbol);
                  }}
                  className="rounded border border-slate-700 px-2 py-0.5 disabled:opacity-40"
                >
                  Prev
                </button>
                <button
                  type="button"
                  disabled={
                    historyOffset + historyLimit >= historyData.total ||
                    historyLoading
                  }
                  onClick={() => {
                    const nextOff = historyOffset + historyLimit;
                    setHistoryOffset(nextOff);
                    void loadResearchHistory(nextOff, historySymbol);
                  }}
                  className="rounded border border-slate-700 px-2 py-0.5 disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            )}
          </div>

          {historyLoading && !historyData && (
            <div className="rounded border border-slate-800 bg-slate-950/60 p-4 text-center text-slate-400">
              Loading persisted research history...
            </div>
          )}

          {historyError && (
            <div className="rounded border border-rose-500/30 bg-rose-950/30 px-3 py-2 text-rose-300">
              {historyError}
            </div>
          )}

          {historyData && historyData.entries.length === 0 && (
            <div className="rounded border border-slate-800 bg-slate-950/60 p-4 text-center text-slate-400">
              No persisted research history records found for your account.
            </div>
          )}

          {historyData && historyData.entries.length > 0 && (
            <div className="space-y-2">
              {historyData.entries.map((entry) => (
                <div
                  key={entry.contextId}
                  className="rounded border border-slate-800 bg-slate-950/70 p-2.5 space-y-1 text-[11px]"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <strong className="text-slate-100">{entry.symbol}</strong>{" "}
                      <span className="text-slate-400">
                        ({entry.exchange}) • {entry.researchTimestamp}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-slate-300">
                        Conclusion:{" "}
                        <strong>
                          {entry.previousConclusion
                            ? `${entry.previousConclusion} → ${entry.currentConclusion}`
                            : entry.currentConclusion}
                        </strong>
                      </span>
                      <span className="rounded bg-indigo-500/20 px-1.5 py-0.5 text-[10px] text-indigo-300">
                        Confidence: {entry.confidenceClassification}
                      </span>
                    </div>
                  </div>
                  <div className="text-slate-400">{entry.summary}</div>
                  <div className="flex flex-wrap gap-3 text-[10px] text-slate-300">
                    <span>
                      Changed Pillars: {entry.changedPillarAssessments.length}
                    </span>
                    <span className="text-amber-300">
                      New Financial Risks: {entry.newFinancialRisks.length}
                    </span>
                    <span className="text-cyan-300">
                      Resolved Conflicts: {entry.resolvedConflicts.length}
                    </span>
                    <span className="text-emerald-300">
                      Improved Evidence: {entry.improvedEvidence.length}
                    </span>
                    <span className="text-rose-300">
                      Deteriorated Evidence: {entry.deterioratedEvidence.length}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}

          {discoveryHistoryData && discoveryHistoryData.scans.length > 0 && (
            <div className="mt-3 space-y-2 border-t border-slate-800 pt-3">
              <div className="text-[11px] font-semibold text-cyan-300">
                Market-Wide Top 5 Discovery Scan History (
                {discoveryHistoryData.total})
              </div>
              {discoveryHistoryData.scans.map((scan) => (
                <div
                  key={scan.scanId}
                  className="rounded border border-slate-800 bg-slate-950/70 p-2.5 text-[11px] space-y-1"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-slate-100">
                      Scan {scan.status} ({scan.scanCompleteness}) · Cap:{" "}
                      {scan.filters.marketCap} · Risk: {scan.filters.riskProfile}
                    </span>
                    <span className="text-slate-400">
                      {new Date(scan.startedAt).toLocaleString()}
                    </span>
                  </div>
                  <div className="text-slate-400">
                    Scanned {scan.scannedCount} / {scan.totalUniverseCount}{" "}
                    companies · Top Picks:{" "}
                    {scan.topPicks.map((p) => p.symbol).join(", ") || "None"}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

