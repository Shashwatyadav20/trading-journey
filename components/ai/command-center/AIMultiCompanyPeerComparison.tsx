"use client";

import React, { useEffect, useState } from "react";
import { runAutoPeerResearch } from "@/lib/ai/aiCommandCenterApi";
import type { AutoPeerComparisonResponse } from "./types";

interface AIMultiCompanyPeerComparisonProps {
  initialSymbol?: string;
}

export function AIMultiCompanyPeerComparison({
  initialSymbol,
}: AIMultiCompanyPeerComparisonProps = {}) {
  const [targetSymbol, setTargetSymbol] = useState(
    initialSymbol && initialSymbol.trim() ? initialSymbol.trim().toUpperCase() : "TCS"
  );

  useEffect(() => {
    if (initialSymbol && initialSymbol.trim()) {
      setTargetSymbol(initialSymbol.trim().toUpperCase());
    }
  }, [initialSymbol]);

  const [manualPeersInput, setManualPeersInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<AutoPeerComparisonResponse | null>(null);

  const handleCompare = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTarget = targetSymbol.trim().toUpperCase();
    if (!cleanTarget) {
      setError("Please enter a target NSE/BSE symbol.");
      return;
    }
    const manualPeerSymbols = manualPeersInput
      .split(",")
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);

    setLoading(true);
    setError(null);
    try {
      const res = await runAutoPeerResearch({
        targetSymbol: cleanTarget,
        manualPeerSymbols:
          manualPeerSymbols.length > 0 ? manualPeerSymbols : undefined,
      });
      setData(res);
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : "Failed to run automatic peer comparison."
      );
    } finally {
      setLoading(false);
    }
  };

  const fmtNum = (val: number | null, suffix = "") =>
    val !== null && val !== undefined ? `${val}${suffix}` : "Missing";

  return (
    <div className="border-b border-slate-800 bg-slate-900/80 px-4 py-3 text-xs text-slate-200 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <span className="font-semibold text-cyan-300">
            Multi-Company Institutional Peer Research &amp; Live Validation
          </span>
          <span className="ml-2 text-[11px] text-slate-400">
            Automatically discovers sector, industry &amp; market-cap peers;
            enforces reporting-period &amp; consolidated/standalone compatibility
          </span>
        </div>
      </div>

      <form onSubmit={handleCompare} className="flex flex-wrap items-end gap-2">
        <div>
          <label className="block text-[10px] text-slate-400">
            Target NSE/BSE Symbol
          </label>
          <input
            type="text"
            value={targetSymbol}
            onChange={(e) => setTargetSymbol(e.target.value)}
            placeholder="e.g. TCS"
            className="mt-0.5 w-32 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100"
          />
        </div>
        <div className="flex-1 min-w-[220px]">
          <label className="block text-[10px] text-slate-400">
            Optional Manual Peer Override (leave blank for automatic discovery)
          </label>
          <input
            type="text"
            value={manualPeersInput}
            onChange={(e) => setManualPeersInput(e.target.value)}
            placeholder="Leave blank to auto-discover industry peers"
            className="mt-0.5 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100"
          />
        </div>
        <button
          type="submit"
          disabled={loading}
          className="rounded bg-cyan-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-cyan-500 disabled:opacity-50"
        >
          {loading ? "Discovering & Comparing..." : "Auto-Compare Peers"}
        </button>
      </form>

      {error && (
        <div className="rounded border border-rose-500/30 bg-rose-950/30 px-3 py-2 text-rose-300">
          {error}
        </div>
      )}

      {!data && !loading && !error && (
        <div className="rounded border border-slate-800 bg-slate-950/50 p-4 text-center text-slate-400">
          Enter a company symbol above and click <strong>Auto-Compare Peers</strong>{" "}
          to automatically discover industry &amp; market-cap peers and compare
          fundamentals, valuation, institutional holdings, and quality/risk.
        </div>
      )}

      {data && (
        <div className="space-y-3">
          {/* Discovery Summary & Compatibility Flags */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-800 bg-slate-950/70 px-3 py-2 text-[11px]">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-bold text-slate-100">
                Target: {data.targetSymbol}
              </span>
              <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-cyan-300">
                {data.discoveredMarketCapCategory}
              </span>
              <span className="text-slate-300">
                Sector: {data.discoveredSector ?? "Unspecified"} · Industry:{" "}
                {data.discoveredIndustry ?? "Unspecified"}
              </span>
              <span className="text-slate-400">
                Mode: {data.selectionMode}
              </span>
            </div>
            <span className="text-[10px] text-slate-400">
              Peers Selected: {data.selectedPeerSymbols.join(", ") || "None"}
            </span>
          </div>

          {data.exceptions.length > 0 && (
            <div className="rounded border border-amber-500/30 bg-amber-950/20 px-3 py-1.5 text-[11px] text-amber-200">
              <strong>Peer Selection Exceptions:</strong>{" "}
              {data.exceptions.join(" · ")}
            </div>
          )}

          {data.compatibilityWarnings.length > 0 && (
            <div className="rounded border border-rose-500/30 bg-rose-950/25 px-3 py-1.5 text-[11px] text-rose-200">
              <strong>Period / Basis Compatibility Warning:</strong>{" "}
              {data.compatibilityWarnings.join(" · ")}
            </div>
          )}

          {/* Expanded Peer Comparison Table */}
          {data.rows.length > 0 && (
            <div className="overflow-x-auto rounded border border-slate-800">
              <table className="w-full text-left text-[11px]">
                <thead className="border-b border-slate-800 bg-slate-950 text-slate-400">
                  <tr>
                    <th className="px-2 py-1.5">Company</th>
                    <th className="px-2 py-1.5">Cap / Period / Basis</th>
                    <th className="px-2 py-1.5">Rev Growth</th>
                    <th className="px-2 py-1.5">Profit Growth</th>
                    <th className="px-2 py-1.5">ROE / ROCE</th>
                    <th className="px-2 py-1.5">EBITDA / Op Margin</th>
                    <th className="px-2 py-1.5">D/E &amp; Debt Risk</th>
                    <th className="px-2 py-1.5">OCF / FCF (Cr)</th>
                    <th className="px-2 py-1.5">P/E · P/B · PEG</th>
                    <th className="px-2 py-1.5">Promoter / Pledge / Inst</th>
                    <th className="px-2 py-1.5">Source &amp; Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70 bg-slate-950/40">
                  {data.rows.map((row) => (
                    <tr
                      key={row.symbol}
                      className={
                        row.symbol === data.targetSymbol
                          ? "bg-cyan-950/20"
                          : undefined
                      }
                    >
                      <td className="px-2 py-1.5 font-semibold text-slate-100">
                        <div>
                          {row.symbol}{" "}
                          {row.symbol === data.targetSymbol && (
                            <span className="rounded bg-cyan-500/20 px-1 text-[9px] text-cyan-300">
                              TARGET
                            </span>
                          )}
                        </div>
                        <div className="text-[10px] font-normal text-slate-400">
                          {row.companyName}
                        </div>
                      </td>
                      <td className="px-2 py-1.5 text-slate-300">
                        <div>{row.marketCapCategory}</div>
                        <div className="text-[10px] text-slate-400">
                          {row.reportingPeriod ?? "Period N/A"} ·{" "}
                          {row.reportingBasis}
                        </div>
                      </td>
                      <td className="px-2 py-1.5">
                        {fmtNum(row.revenueGrowthPct, "%")}
                      </td>
                      <td className="px-2 py-1.5">
                        {fmtNum(row.netProfitGrowthPct, "%")}
                      </td>
                      <td className="px-2 py-1.5">
                        {fmtNum(row.roePct, "%")} / {fmtNum(row.rocePct, "%")}
                      </td>
                      <td className="px-2 py-1.5">
                        {fmtNum(row.ebitdaMarginPct, "%")} /{" "}
                        {fmtNum(row.operatingMarginPct, "%")}
                      </td>
                      <td className="px-2 py-1.5">
                        {fmtNum(row.debtToEquity, "x")} ({row.debtRisk})
                      </td>
                      <td className="px-2 py-1.5">
                        {fmtNum(row.operatingCashFlowCr)} /{" "}
                        {fmtNum(row.freeCashFlowCr)}
                      </td>
                      <td className="px-2 py-1.5">
                        {fmtNum(row.peRatio, "x")} · {fmtNum(row.pbRatio, "x")} ·{" "}
                        {fmtNum(row.pegRatio, "x")}
                      </td>
                      <td className="px-2 py-1.5">
                        <div>
                          P: {fmtNum(row.promoterHoldingPct, "%")} · Pledge:{" "}
                          {fmtNum(row.promoterPledgePct, "%")}
                        </div>
                        <div className="text-[10px] text-slate-400">
                          Inst: {fmtNum(row.fiiHoldingPct, "%")}
                        </div>
                      </td>
                      <td className="px-2 py-1.5 text-[10px] text-slate-400">
                        <div>
                          {row.sourceName} ({row.verificationStatus})
                        </div>
                        <div>
                          {row.publicationTimestamp
                            ? `Pub: ${new Date(row.publicationTimestamp).toLocaleDateString()}`
                            : "Pub: Unknown"}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* Metric-wise Rankings */}
          {data.metricRankings.length > 0 && (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4 text-[11px]">
              {data.metricRankings.map((mr) => (
                <div
                  key={mr.metric}
                  className="rounded border border-slate-800 bg-slate-950/60 p-2 space-y-1"
                >
                  <div className="font-semibold text-slate-200">{mr.label}</div>
                  {!mr.comparable ? (
                    <div className="text-[10px] text-rose-300">
                      Ranking withheld: {mr.incompatibilityReason}
                    </div>
                  ) : mr.rankings.length === 0 ? (
                    <div className="text-[10px] text-slate-500">
                      Insufficient metric data
                    </div>
                  ) : (
                    <>
                      <div className="text-[10px] text-emerald-300">
                        Strongest: {mr.strongestSymbol} · Weakest:{" "}
                        {mr.weakestSymbol ?? "N/A"}
                      </div>
                      <div className="space-y-0.5 text-[10px] text-slate-300">
                        {mr.rankings.map((r) => (
                          <div key={r.symbol}>
                            #{r.rank} {r.symbol}: {r.value}
                          </div>
                        ))}
                      </div>
                    </>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
