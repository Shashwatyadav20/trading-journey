"use client";

import React, { useState, useEffect, useCallback } from "react";
import { ShieldAlert, Zap, RefreshCw, FlaskConical } from "lucide-react";
import { supabase } from "../../lib/supabase";

interface ExperimentalTradeRow {
  tradeId: string;
  strategyId: "STRATEGY_01" | "STRATEGY_02";
  strategyName: string;
  experimentalPaperMode: true;
  underlying: string;
  contractIdentifier: string;
  side: "LONG" | "SHORT";
  entryPrice: number;
  currentPrice: number;
  exitPrice: number | null;
  quantity: number;
  initialSl: number;
  currentSl: number;
  target: number;
  chargesInr: number;
  realizedPnlInr: number;
  unrealizedPnlInr: number;
  status: "OPEN" | "CLOSED" | "EXPIRED_SETTLED";
  entryTimestamp: string;
  exitReason: string | null;
}

interface ExperimentalTotals {
  openCount: number;
  closedCount: number;
  realizedPnlInr: number;
  unrealizedPnlInr: number;
  totalChargesInr: number;
}

export default function ExperimentalPaperTradesSection() {
  const [s01Enabled, setS01Enabled] = useState<boolean>(false);
  const [trades, setTrades] = useState<ExperimentalTradeRow[]>([]);
  const [totals, setTotals] = useState<ExperimentalTotals>({
    openCount: 0,
    closedCount: 0,
    realizedPnlInr: 0,
    unrealizedPnlInr: 0,
    totalChargesInr: 0,
  });
  const [loading, setLoading] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const getAuthHeaders = async (): Promise<Record<string, string>> => {
    const { data } = await supabase.auth.getSession();
    const token = data?.session?.access_token;
    return token ? { Authorization: `Bearer ${token}` } : {};
  };

  const fetchExperimentalData = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const headers = await getAuthHeaders();
      const [statusRes, tradesRes] = await Promise.all([
        fetch("/api/indian/experimental-paper/status", { headers, cache: "no-store" }),
        fetch("/api/indian/experimental-paper/trades", { headers, cache: "no-store" }),
      ]);
      if (statusRes.ok) {
        const sJson = await statusRes.json();
        setS01Enabled(Boolean(sJson?.configs?.STRATEGY_01?.enabled));
      }
      if (tradesRes.ok) {
        const tJson = await tradesRes.json();
        setTrades(Array.isArray(tJson.trades) ? tJson.trades : []);
        if (tJson.totals) setTotals(tJson.totals);
      } else if (tradesRes.status === 401) {
        setErrorMsg("Sign in to view or toggle isolated experimental paper trades.");
      }
    } catch (err: any) {
      setErrorMsg(err?.message ?? "Failed to load experimental paper trades.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchExperimentalData();
  }, [fetchExperimentalData]);

  const handleToggleS01 = async () => {
    setErrorMsg(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch("/api/indian/experimental-paper/toggle", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({ strategyId: "STRATEGY_01", enabled: !s01Enabled }),
      });
      const json = await res.json();
      if (!res.ok) {
        setErrorMsg(json?.error ?? "Toggle failed");
        return;
      }
      setS01Enabled(Boolean(json?.config?.enabled));
    } catch (err: any) {
      setErrorMsg(err?.message ?? "Toggle failed");
    }
  };

  const handleEmergencyClose = async (trade: ExperimentalTradeRow) => {
    setErrorMsg(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(
        `/api/indian/experimental-paper/trades/${encodeURIComponent(trade.tradeId)}/emergency-close`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", ...headers },
          body: JSON.stringify({ marketPrice: trade.currentPrice }),
        }
      );
      const json = await res.json();
      if (!res.ok) {
        setErrorMsg(json?.error ?? "Emergency close failed");
        return;
      }
      await fetchExperimentalData();
    } catch (err: any) {
      setErrorMsg(err?.message ?? "Emergency close failed");
    }
  };

  return (
    <div className="mt-6 pt-5 border-t border-slate-800 space-y-3">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div className="flex items-center gap-2 flex-wrap">
          <FlaskConical className="w-4 h-4 text-amber-400" />
          <h4 className="text-xs font-bold text-slate-100 uppercase tracking-wider">
            Experimental Paper Trades (Isolated Ledger)
          </h4>
          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/40">
            EXPERIMENTAL_PAPER
          </span>
          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-800 text-slate-300 border border-slate-700">
            LIVE_TRADING: FALSE
          </span>
          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-500/15 text-rose-300 border border-rose-500/30">
            S02 BLOCKED
          </span>
        </div>

        <div className="flex items-center gap-3 flex-wrap text-xs">
          <button
            onClick={handleToggleS01}
            className={`px-3 py-1.5 rounded-xl font-bold border text-[11px] cursor-pointer ${
              s01Enabled
                ? "bg-amber-500/20 text-amber-200 border-amber-400/50"
                : "bg-slate-900 text-slate-400 border-slate-700"
            }`}
            title="Explicit user opt-in for Strategy 01 experimental paper only (RETIRED_RESEARCH_ONLY manifest preserved)"
          >
            S01 Experimental Paper: {s01Enabled ? "ON" : "OFF (Default)"}
          </button>
          <button
            onClick={fetchExperimentalData}
            disabled={loading}
            className="px-2.5 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-700 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
          >
            <RefreshCw className={`w-3 h-3 ${loading ? "animate-spin" : ""}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Strictly separated Experimental Paper P&L Summary */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
        <div className="p-2.5 rounded-xl bg-slate-900/70 border border-slate-800">
          <div className="text-slate-400">Exp. Open / Closed</div>
          <div className="font-bold text-slate-100">
            {totals.openCount} / {totals.closedCount}
          </div>
        </div>
        <div className="p-2.5 rounded-xl bg-slate-900/70 border border-slate-800">
          <div className="text-slate-400">Exp. Unrealized P&amp;L</div>
          <div className={`font-bold ${totals.unrealizedPnlInr >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
            ₹{totals.unrealizedPnlInr.toLocaleString("en-IN")}
          </div>
        </div>
        <div className="p-2.5 rounded-xl bg-slate-900/70 border border-slate-800">
          <div className="text-slate-400">Exp. Realized P&amp;L</div>
          <div className={`font-bold ${totals.realizedPnlInr >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
            ₹{totals.realizedPnlInr.toLocaleString("en-IN")}
          </div>
        </div>
        <div className="p-2.5 rounded-xl bg-slate-900/70 border border-slate-800">
          <div className="text-slate-400">Exp. Total Charges</div>
          <div className="font-bold text-amber-300">
            ₹{totals.totalChargesInr.toLocaleString("en-IN")}
          </div>
        </div>
      </div>

      {errorMsg && (
        <div className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-[11px] text-rose-300 flex items-center gap-2">
          <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {trades.length === 0 ? (
        <div className="p-4 rounded-xl bg-slate-900/40 border border-slate-800/80 text-center text-[11px] text-slate-500">
          No isolated experimental paper trades recorded. Toggle Strategy 01 ON to allow experimental paper entries.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-800">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-900 text-slate-400 border-b border-slate-800 uppercase text-[10px]">
                <th className="py-2.5 px-3">Strategy &amp; Symbol</th>
                <th className="py-2.5 px-3">Entry</th>
                <th className="py-2.5 px-3">Current</th>
                <th className="py-2.5 px-3">Qty</th>
                <th className="py-2.5 px-3">SL</th>
                <th className="py-2.5 px-3">Target</th>
                <th className="py-2.5 px-3">Unrealized P&amp;L</th>
                <th className="py-2.5 px-3">Realized P&amp;L</th>
                <th className="py-2.5 px-3">Charges</th>
                <th className="py-2.5 px-3">Status</th>
                <th className="py-2.5 px-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {trades.map((tr) => (
                <tr key={tr.tradeId} className="hover:bg-slate-900/40">
                  <td className="py-2.5 px-3">
                    <div className="font-bold text-slate-100 flex items-center gap-1.5">
                      <span>{tr.underlying}</span>
                      <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 text-[9px] font-bold">
                        {tr.strategyId}
                      </span>
                    </div>
                    <div className="text-[10px] text-slate-500">
                      {tr.side} · {tr.contractIdentifier}
                    </div>
                  </td>
                  <td className="py-2.5 px-3 font-mono">₹{tr.entryPrice.toFixed(2)}</td>
                  <td className="py-2.5 px-3 font-mono">₹{tr.currentPrice.toFixed(2)}</td>
                  <td className="py-2.5 px-3 font-mono">{tr.quantity}</td>
                  <td className="py-2.5 px-3 font-mono text-rose-300">₹{tr.currentSl.toFixed(2)}</td>
                  <td className="py-2.5 px-3 font-mono text-emerald-300">₹{tr.target.toFixed(2)}</td>
                  <td className={`py-2.5 px-3 font-mono ${tr.unrealizedPnlInr >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                    ₹{tr.unrealizedPnlInr.toFixed(2)}
                  </td>
                  <td className={`py-2.5 px-3 font-mono ${tr.realizedPnlInr >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                    ₹{tr.realizedPnlInr.toFixed(2)}
                  </td>
                  <td className="py-2.5 px-3 font-mono text-amber-300">₹{tr.chargesInr.toFixed(2)}</td>
                  <td className="py-2.5 px-3">
                    <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-200 text-[10px] font-bold">
                      {tr.status}
                    </span>
                  </td>
                  <td className="py-2.5 px-3 text-right">
                    {tr.status === "OPEN" ? (
                      <button
                        onClick={() => handleEmergencyClose(tr)}
                        className="px-2.5 py-1 rounded-lg bg-rose-600/80 hover:bg-rose-500 text-white text-[10px] font-bold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Zap className="w-3 h-3" />
                        <span>Emergency Close</span>
                      </button>
                    ) : (
                      <span className="text-[10px] text-slate-500">{tr.exitReason ?? "CLOSED"}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

