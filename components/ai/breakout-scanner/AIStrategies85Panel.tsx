"use client";

import React, { useEffect, useMemo, useState } from "react";
import { Eye, Loader2, RefreshCw, Sparkles, AlertTriangle } from "lucide-react";
import { useAIScannerData } from "../../../lib/ai/useAIScannerData";
import { AIBreakoutStockDetailDrawer } from "./AIBreakoutStockDetailDrawer";

interface AIStrategies85PanelProps {
  searchQuery?: string;
}

function fmtPrice(val: number | null): string {
  if (val === null || !Number.isFinite(val)) return "Unavailable";
  return `₹${val.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function AIStrategies85Panel({ searchQuery = "" }: AIStrategies85PanelProps) {
  const {
    conviction85Records,
    allRecords,
    loading,
    backendError,
    loadingDetail,
    detailError,
    hasLoadedOnce,
    loadScannerData,
    fetchStockDetail,
  } = useAIScannerData(false);

  const [selectedSymbol, setSelectedSymbol] = useState<string | null>(null);

  useEffect(() => {
    if (!hasLoadedOnce) {
      void loadScannerData(false);
    }
  }, [hasLoadedOnce, loadScannerData]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    // Phase 5 Requirement 6: Display ONLY genuine AI Conviction >=85 and NEVER include stale or unverified stocks as actionable candidates
    const actionable85 = conviction85Records.filter(
      (r) =>
        r.aiConvictionScore !== null &&
        r.aiConvictionScore >= 85 &&
        r.freshnessStatus === "FRESH" &&
        (r.verificationStatus === "VERIFIED" || r.verificationStatus === "PARTIAL")
    );
    if (!q) return actionable85;
    return actionable85.filter(
      (r) =>
        r.symbol.toLowerCase().includes(q) ||
        r.companyName.toLowerCase().includes(q)
    );
  }, [conviction85Records, searchQuery]);

  const selectedStock = useMemo(
    () => allRecords.find((r) => r.symbol === selectedSymbol) ?? null,
    [allRecords, selectedSymbol]
  );

  const handleOpenView = (symbol: string) => {
    const clean = symbol.toUpperCase();
    setSelectedSymbol(clean);
    if (!allRecords.find((r) => r.symbol === clean)?.companyReport) {
      void fetchStockDetail(clean);
    }
  };

  return (
    <div className="p-5 rounded-2xl bg-[#0d1322] border border-cyan-500/30 space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h3 className="text-sm font-bold text-cyan-300 flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-cyan-400" />
            <span>03 AI Strategies — High-Conviction Filter (AI Conviction ≥ 85)</span>
          </h3>
          <p className="text-[11px] text-slate-400 mt-0.5">
            Displays only AI-evaluated stocks scoring ≥ 85/100 from shared AI research data.
            Research-score filter only — not an automatic buy signal.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadScannerData(true)}
          disabled={loading}
          className="px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs text-cyan-300 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          <span>Sync AI Research</span>
        </button>
      </div>

      {backendError && (
        <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-200 text-xs flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <span>{backendError}</span>
        </div>
      )}

      {loading ? (
        <div className="p-8 text-center text-xs text-slate-400 flex items-center justify-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin text-cyan-400" />
          <span>Loading 03 AI Strategies (Conviction ≥ 85)...</span>
        </div>
      ) : filtered.length === 0 ? (
        <div
          data-testid="ai-strategies-85-empty-state"
          className="p-8 rounded-xl bg-slate-900/60 border border-slate-800 text-center text-xs text-slate-400 space-y-1.5"
        >
          <div className="font-semibold text-slate-300">
            {"No stocks currently meet the AI Conviction >=85 criteria."}
          </div>
          <div>
            Open <span className="text-cyan-300 font-semibold">AI Stocks</span> in the sidebar to view all evaluated stocks (including scores below 85 and the separate Strategy 03 4H Priority scores).
          </div>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-800">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-900 text-slate-400 border-b border-slate-800 uppercase text-[10px]">
                <th className="py-2.5 px-3">AI Conviction</th>
                <th className="py-2.5 px-3">Symbol &amp; Company</th>
                <th className="py-2.5 px-3">Price</th>
                <th className="py-2.5 px-3">Setup Status</th>
                <th className="py-2.5 px-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/80">
              {filtered.map((r) => (
                <tr key={r.symbol} className="hover:bg-slate-900/50">
                  <td className="py-2.5 px-3 font-mono font-bold text-cyan-300">
                    {r.aiConvictionScore}/100
                  </td>
                  <td className="py-2.5 px-3">
                    <div className="font-bold text-slate-100 font-mono">{r.symbol}</div>
                    <div className="text-[11px] text-slate-400">{r.companyName}</div>
                  </td>
                  <td className="py-2.5 px-3 font-mono text-slate-200">
                    {fmtPrice(r.currentPrice)}
                  </td>
                  <td className="py-2.5 px-3 font-mono text-xs text-slate-300">
                    {r.setupStatus}
                  </td>
                  <td className="py-2.5 px-3 text-right">
                    <button
                      type="button"
                      onClick={() => handleOpenView(r.symbol)}
                      className="px-2.5 py-1 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/30 text-cyan-300 font-semibold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>View</span>
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <AIBreakoutStockDetailDrawer
        stock={selectedStock}
        loadingDetail={loadingDetail}
        detailError={detailError}
        onClose={() => setSelectedSymbol(null)}
        onRefreshDetail={(sym) => void fetchStockDetail(sym)}
      />
    </div>
  );
}

