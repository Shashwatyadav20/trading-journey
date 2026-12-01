"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Edit3, XCircle, Radar, Check, X, AlertTriangle } from "lucide-react";
import {
  AI_BREAKOUT_PAPER_LABEL,
  AI_BREAKOUT_PIPELINE_SYNC_EVENT,
  fetchBackendAIBreakoutPaperLedger,
  loadAIBreakoutPaperLedger,
  type AIBreakoutPaperPosition,
} from "../../../lib/ai/aiBreakoutPaperStore";
import {
  closeActivePaperTradeAction,
  updateActiveTradeManualStopLossAction,
} from "../../../lib/ai/useAIScannerData";

export function AIBreakoutActiveTradesSection() {
  const [positions, setPositions] = useState<AIBreakoutPaperPosition[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [slDraft, setSlDraft] = useState<string>("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadPositions = useCallback(() => {
    setPositions(loadAIBreakoutPaperLedger().openPositions);
    void fetchBackendAIBreakoutPaperLedger()
      .then((ledger) => setPositions(ledger.openPositions))
      .catch(() => {});
  }, []);

  useEffect(() => {
    loadPositions();
    window.addEventListener("storage", loadPositions);
    window.addEventListener(AI_BREAKOUT_PIPELINE_SYNC_EVENT, loadPositions);
    return () => {
      window.removeEventListener("storage", loadPositions);
      window.removeEventListener(AI_BREAKOUT_PIPELINE_SYNC_EVENT, loadPositions);
    };
  }, [loadPositions]);

  const handleSaveSl = async (pos: AIBreakoutPaperPosition) => {
    setErrorMsg(null);
    const val = Number(slDraft);
    if (!Number.isFinite(val) || val <= 0 || val >= pos.entryPrice) {
      setErrorMsg(
        `Invalid Stop Loss: for LONG positions, SL must be > 0 and below entry price ₹${pos.entryPrice.toFixed(2)}.`
      );
      return;
    }
    try {
      await updateActiveTradeManualStopLossAction({
        tradeId: pos.id,
        newStopLoss: val,
        reason: "Updated from Active Trades table",
        explicitUserWidenConfirmed: true,
      });
      setEditingId(null);
      loadPositions();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to update Stop Loss");
    }
  };

  const handleClose = async (pos: AIBreakoutPaperPosition) => {
    setErrorMsg(null);
    try {
      await closeActivePaperTradeAction({
        tradeId: pos.id,
        exitPrice: pos.currentPrice ?? pos.entryPrice,
        reason: "Manual Close from Active Trades table",
      });
      loadPositions();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to close trade");
    }
  };

  return (
    <div className="mt-5 pt-4 border-t border-slate-800 space-y-3">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-2 flex-wrap">
          <Radar className="w-4 h-4 text-cyan-400" />
          <h4 className="text-xs font-bold text-slate-100 uppercase tracking-wider">
            AI Breakout Paper Positions in Active Trades ({positions.length})
          </h4>
          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-violet-500/20 text-violet-300 border border-violet-500/40 font-mono">
            {AI_BREAKOUT_PAPER_LABEL}
          </span>
          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-800 text-slate-300 border border-slate-700 font-mono">
            ISOLATED LEDGER · LIVE_TRADING: FALSE
          </span>
        </div>
      </div>

      {errorMsg && (
        <div className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-[11px] text-rose-300 flex items-center gap-2">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {positions.length === 0 ? (
        <div className="p-4 rounded-xl bg-slate-900/40 border border-slate-800/80 text-center text-[11px] text-slate-500">
          No active {AI_BREAKOUT_PAPER_LABEL} positions (`AI_BREAKOUT_AUTO_PAPER_ENABLED=false` by default).
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-800">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-900 text-slate-400 border-b border-slate-800 uppercase text-[10px]">
                <th className="py-2.5 px-3">Identity &amp; Symbol</th>
                <th className="py-2.5 px-3">Entry</th>
                <th className="py-2.5 px-3">Quantity</th>
                <th className="py-2.5 px-3">Current Price</th>
                <th className="py-2.5 px-3">AI Target</th>
                <th className="py-2.5 px-3">User SL</th>
                <th className="py-2.5 px-3">Unrealized P&amp;L</th>
                <th className="py-2.5 px-3">Risk Amount</th>
                <th className="py-2.5 px-3">Status</th>
                <th className="py-2.5 px-3 text-right">Controls</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {positions.map((pos) => {
                const isEditing = editingId === pos.id;
                const pnl = pos.pnlInr ?? 0;
                return (
                  <tr key={pos.id} className="hover:bg-slate-900/40">
                    <td className="py-2.5 px-3">
                      <div className="font-bold text-slate-100 font-mono">{pos.symbol}</div>
                      <span className="inline-block px-1.5 py-0.5 rounded bg-violet-500/20 text-violet-300 border border-violet-500/40 text-[9px] font-mono">
                        {pos.label}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 font-mono">₹{pos.entryPrice.toFixed(2)}</td>
                    <td className="py-2.5 px-3 font-mono">{pos.quantity}</td>
                    <td className="py-2.5 px-3 font-mono text-white">
                      ₹{(pos.currentPrice ?? pos.entryPrice).toFixed(2)}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-emerald-300">
                      ₹{pos.targetPrice.toFixed(2)}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-rose-300">
                      {isEditing ? (
                        <div className="flex items-center gap-1">
                          <input
                            type="number"
                            step="0.05"
                            value={slDraft}
                            onChange={(e) => setSlDraft(e.target.value)}
                            className="w-20 px-1.5 py-0.5 rounded bg-slate-950 border border-rose-500/50 text-rose-300 text-xs"
                          />
                          <button
                            type="button"
                            onClick={() => void handleSaveSl(pos)}
                            className="p-1 rounded bg-emerald-500/20 text-emerald-300 cursor-pointer"
                          >
                            <Check className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingId(null)}
                            className="p-1 rounded bg-slate-800 text-slate-400 cursor-pointer"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </div>
                      ) : (
                        <span>₹{pos.stopLoss.toFixed(2)}</span>
                      )}
                    </td>
                    <td
                      className={`py-2.5 px-3 font-mono font-bold ${
                        pnl >= 0 ? "text-emerald-400" : "text-rose-400"
                      }`}
                    >
                      {pnl >= 0 ? "+" : ""}₹{pnl.toFixed(2)}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-rose-300">
                      ₹{pos.riskAmountInr.toFixed(2)}
                    </td>
                    <td className="py-2.5 px-3">
                      <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 text-[10px] font-bold">
                        {pos.status}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingId(pos.id);
                            setSlDraft(String(pos.stopLoss));
                          }}
                          className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-cyan-300 text-[10px] font-bold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Edit3 className="w-3 h-3" />
                          <span>Edit SL</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleClose(pos)}
                          className="px-2 py-1 rounded-lg bg-rose-600/80 hover:bg-rose-500 text-white text-[10px] font-bold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <XCircle className="w-3 h-3" />
                          <span>Close Trade</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

