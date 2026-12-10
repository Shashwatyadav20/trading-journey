"use client";

import React from "react";
import { ShieldAlert, CheckCircle2, XCircle } from "lucide-react";
import type { AIBreakoutPaperPosition } from "../../../lib/ai/aiBreakoutPaperStore";

function fmtPrice(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "—";
  return `₹${val.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function fmtPnl(val: number | null | undefined, pct?: number | null): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "—";
  const sign = val >= 0 ? "+" : "";
  const pctStr =
    pct !== null && pct !== undefined && Number.isFinite(pct)
      ? ` (${pct >= 0 ? "+" : ""}${pct.toFixed(2)}%)`
      : "";
  return `${sign}₹${val.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}${pctStr}`;
}

export function AiStocksPaperTradesTab({
  openPositions,
  closedPositions,
  onClosePosition,
}: {
  openPositions: AIBreakoutPaperPosition[];
  closedPositions: AIBreakoutPaperPosition[];
  onClosePosition?: (tradeId: string, price: number) => void;
}) {
  return (
    <section data-testid="ai-stocks-paper-trades-tab" className="space-y-6">
      {/* Open Paper Trades */}
      <div className="p-4 rounded-2xl bg-[#0d1322] border border-slate-800 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-violet-400" />
            <span>Open Paper Trades ({openPositions.length})</span>
          </h2>
          <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-slate-900 border border-slate-700 text-slate-300">
            Paper Trading Only
          </span>
        </div>

        {openPositions.length === 0 ? (
          <p className="text-xs text-slate-400 py-4 text-center">
            No open AI Stocks paper trades right now.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="text-slate-400 border-b border-slate-800">
                <tr>
                  <th className="py-2 px-3">Stock</th>
                  <th className="py-2 px-3">Qty</th>
                  <th className="py-2 px-3">Entry Price</th>
                  <th className="py-2 px-3">Current Price</th>
                  <th className="py-2 px-3">Stop Loss</th>
                  <th className="py-2 px-3">Target</th>
                  <th className="py-2 px-3">P&amp;L</th>
                  {onClosePosition && <th className="py-2 px-3 text-right">Action</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70 font-mono">
                {openPositions.map((pos) => (
                  <tr key={pos.id} className="hover:bg-slate-900/40">
                    <td className="py-2.5 px-3 font-sans">
                      <div className="font-bold text-slate-100">{pos.symbol}</div>
                      <div className="text-[11px] text-slate-400 truncate max-w-[160px]">
                        {pos.companyName}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 text-slate-200">{pos.quantity}</td>
                    <td className="py-2.5 px-3 text-slate-200">
                      {fmtPrice(pos.entryPrice)}
                    </td>
                    <td className="py-2.5 px-3 text-slate-100 font-semibold">
                      {fmtPrice(pos.currentPrice)}
                    </td>
                    <td className="py-2.5 px-3 text-rose-300">
                      {fmtPrice(pos.stopLoss)}
                    </td>
                    <td className="py-2.5 px-3 text-emerald-300">
                      {fmtPrice(pos.targetPrice)}
                    </td>
                    <td
                      className={`py-2.5 px-3 font-semibold ${
                        (pos.pnlInr ?? 0) >= 0
                          ? "text-emerald-300"
                          : "text-rose-300"
                      }`}
                    >
                      {fmtPnl(pos.pnlInr, pos.pnlPct)}
                    </td>
                    {onClosePosition && (
                      <td className="py-2.5 px-3 text-right font-sans">
                        <button
                          type="button"
                          onClick={() =>
                            onClosePosition(
                              pos.id,
                              pos.currentPrice ?? pos.entryPrice
                            )
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-rose-500/20 border border-slate-700 hover:border-rose-500/40 text-slate-200 hover:text-rose-200 text-[11px] cursor-pointer"
                        >
                          <XCircle className="w-3 h-3" />
                          Close
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Closed Paper Trades */}
      <div className="p-4 rounded-2xl bg-[#0d1322] border border-slate-800 space-y-3">
        <h2 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-400" />
          <span>Closed Paper Trades ({closedPositions.length})</span>
        </h2>

        {closedPositions.length === 0 ? (
          <p className="text-xs text-slate-400 py-4 text-center">
            No closed AI Stocks paper trades yet.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="text-slate-400 border-b border-slate-800">
                <tr>
                  <th className="py-2 px-3">Stock</th>
                  <th className="py-2 px-3">Entry Price</th>
                  <th className="py-2 px-3">Exit Price</th>
                  <th className="py-2 px-3">Stop Loss</th>
                  <th className="py-2 px-3">Target</th>
                  <th className="py-2 px-3">Realized P&amp;L</th>
                  <th className="py-2 px-3">Exit Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70 font-mono">
                {closedPositions.map((pos) => (
                  <tr key={pos.id} className="hover:bg-slate-900/40">
                    <td className="py-2.5 px-3 font-sans">
                      <div className="font-bold text-slate-100">{pos.symbol}</div>
                      <div className="text-[11px] text-slate-400 truncate max-w-[160px]">
                        {pos.companyName}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 text-slate-200">
                      {fmtPrice(pos.entryPrice)}
                    </td>
                    <td className="py-2.5 px-3 text-slate-100">
                      {fmtPrice(pos.closePrice ?? pos.currentPrice)}
                    </td>
                    <td className="py-2.5 px-3 text-rose-300">
                      {fmtPrice(pos.stopLoss)}
                    </td>
                    <td className="py-2.5 px-3 text-emerald-300">
                      {fmtPrice(pos.targetPrice)}
                    </td>
                    <td
                      className={`py-2.5 px-3 font-semibold ${
                        (pos.pnlInr ?? 0) >= 0
                          ? "text-emerald-300"
                          : "text-rose-300"
                      }`}
                    >
                      {fmtPnl(pos.pnlInr, pos.pnlPct)}
                    </td>
                    <td className="py-2.5 px-3 text-slate-300 font-sans">
                      {pos.exitReason ?? "Closed"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}

