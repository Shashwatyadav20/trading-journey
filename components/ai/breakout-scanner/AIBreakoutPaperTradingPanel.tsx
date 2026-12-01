"use client";

import React, { useState } from "react";
import {
  ShieldAlert,
  Lock,
  Activity,
  History,
  CheckCircle2,
  Edit3,
  XCircle,
  Target,
  Check,
  X,
  AlertTriangle,
} from "lucide-react";
import {
  AI_BREAKOUT_AUTO_PAPER_ENABLED,
  AI_BREAKOUT_PAPER_LABEL,
  type AIBreakoutPaperLedgerState,
  type AIBreakoutPaperPosition,
} from "../../../lib/ai/aiBreakoutPaperStore";
import { PaperTradingOperationsDashboard } from "../../paper/PaperTradingOperationsDashboard";

interface AIBreakoutPaperTradingPanelProps {
  ledger: AIBreakoutPaperLedgerState;
  onUpdateStopLoss?: (params: {
    tradeId: string;
    newStopLoss: number;
    reason?: string;
    explicitUserWidenConfirmed?: boolean;
  }) => Promise<void>;
  onClosePosition?: (params: {
    tradeId: string;
    exitPrice?: number;
    reason?: string;
  }) => Promise<void>;
  onSetAutomationConfig?: (params: {
    autoPaperEnabled: boolean;
    unlockApproval?: boolean;
    paperOnlyConfirmation?: boolean;
  }) => Promise<void>;
}

function fmtInr(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "—";
  return `₹${val.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function AIBreakoutPaperTradingPanel({
  ledger,
  onUpdateStopLoss,
  onClosePosition,
  onSetAutomationConfig,
}: AIBreakoutPaperTradingPanelProps) {
  const [editingSlId, setEditingSlId] = useState<string | null>(null);
  const [slInputValue, setSlInputValue] = useState<string>("");
  const [confirmWiden, setConfirmWiden] = useState<boolean>(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [showApprovalModal, setShowApprovalModal] = useState<boolean>(false);
  const [paperOnlyChecked, setPaperOnlyChecked] = useState<boolean>(false);

  const realizedPnl = ledger.closedPositions.reduce(
    (sum, p) => sum + (p.pnlInr ?? 0),
    0
  );
  const openPnl = ledger.openPositions.reduce(
    (sum, p) => sum + (p.pnlInr ?? 0),
    0
  );

  const isAutomationOn = Boolean(
    AI_BREAKOUT_AUTO_PAPER_ENABLED || ledger.autoPaperEnabled
  );

  const handleStartEditSl = (pos: AIBreakoutPaperPosition) => {
    setEditingSlId(pos.id);
    setSlInputValue(String(pos.stopLoss));
    setConfirmWiden(false);
    setActionError(null);
  };

  const handleSaveSl = async (pos: AIBreakoutPaperPosition) => {
    setActionError(null);
    setActionNotice(null);
    const num = Number(slInputValue);
    if (!Number.isFinite(num) || num <= 0) {
      setActionError("Please enter a valid positive Stop Loss price.");
      return;
    }
    if (num >= pos.entryPrice) {
      setActionError(
        `For LONG positions, Stop Loss (₹${num.toFixed(2)}) must be strictly below Entry Price (₹${pos.entryPrice.toFixed(2)}).`
      );
      return;
    }
    if (pos.currentPrice !== null && num >= pos.currentPrice) {
      setActionError(
        `Stop Loss (₹${num.toFixed(2)}) must be below Current Market Price (₹${pos.currentPrice.toFixed(2)}).`
      );
      return;
    }
    if (num < pos.stopLoss && !confirmWiden) {
      setActionError(
        `Moving SL farther away (from ₹${pos.stopLoss.toFixed(2)} to ₹${num.toFixed(2)}) increases risk. Check "Confirm Widen SL" to proceed.`
      );
      return;
    }

    try {
      if (onUpdateStopLoss) {
        await onUpdateStopLoss({
          tradeId: pos.id,
          newStopLoss: num,
          reason: "User manual Stop Loss update in Paper Ledger",
          explicitUserWidenConfirmed: confirmWiden,
        });
      }
      setEditingSlId(null);
      const newRiskInr = (pos.entryPrice - num) * pos.quantity;
      const newRiskPct = ((pos.entryPrice - num) / pos.entryPrice) * 100;
      setActionNotice(
        `Updated Manual SL for ${pos.symbol} from ₹${pos.stopLoss.toFixed(2)} to ₹${num.toFixed(2)} (New Risk: ₹${newRiskInr.toFixed(2)} / ${newRiskPct.toFixed(2)}%).`
      );
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : "Failed to update Stop Loss");
    }
  };

  const handleCloseTrade = async (pos: AIBreakoutPaperPosition) => {
    setActionError(null);
    setActionNotice(null);
    try {
      if (onClosePosition) {
        await onClosePosition({
          tradeId: pos.id,
          exitPrice: pos.currentPrice ?? pos.entryPrice,
          reason: "Manual Close from AI Breakout Paper Panel",
        });
      }
      setActionNotice(`Closed ${AI_BREAKOUT_PAPER_LABEL} position for ${pos.symbol}.`);
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : "Failed to close paper position");
    }
  };

  return (
    <div className="space-y-4">
      {/* Independent Paper Mode & Safety Banner */}
      <div className="p-4 rounded-2xl bg-[#0d1322] border border-amber-500/30 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[10px] px-2.5 py-0.5 rounded-full font-bold bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 font-mono">
              {AI_BREAKOUT_PAPER_LABEL}
            </span>
            <span
              data-testid="ai-paper-auto-status"
              className="text-[10px] px-2.5 py-0.5 rounded-full font-bold bg-rose-500/15 text-rose-300 border border-rose-500/30 font-mono flex items-center gap-1"
            >
              <Lock className="w-3 h-3" />
              AUTO PAPER EXECUTION: {isAutomationOn ? "ON" : "OFF"}
            </span>
            <span className="text-[10px] px-2.5 py-0.5 rounded-full font-bold bg-slate-800 text-slate-300 border border-slate-700 font-mono">
              MODE: {ledger.paperMode} · LIVE TRADING: FALSE · BROKER: OFF
            </span>
          </div>
          <p className="text-xs text-slate-300">
            Independent AI Breakout Paper Ledger. Isolated from Swing, Intraday, F&amp;O,
            DailyRiskController, and BrokerSafetyLock. Automatic paper execution remains{" "}
            <span className="font-mono text-amber-300 font-semibold">
              AI_BREAKOUT_AUTO_PAPER_ENABLED=false
            </span>{" "}
            until explicitly approved and validated.
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0 flex-wrap">
          <button
            type="button"
            disabled
            title="Disabled by safety invariant: AI_BREAKOUT_AUTO_PAPER_ENABLED=false (Pending Forward Validation Approval)"
            className="px-3.5 py-2 rounded-xl bg-slate-900 border border-slate-700 text-slate-400 text-xs font-mono flex items-center gap-1.5 opacity-75 cursor-not-allowed"
          >
            <ShieldAlert className="w-3.5 h-3.5 text-amber-400" />
            <span>Enable Paper Automation (Locked Pending Approval)</span>
          </button>

          <button
            type="button"
            onClick={() => setShowApprovalModal(!showApprovalModal)}
            className="px-2.5 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-[11px] text-cyan-300 font-mono cursor-pointer"
          >
            Safety Gate Details
          </button>
        </div>
      </div>

      {showApprovalModal && (
        <div className="p-4 rounded-xl bg-slate-900/90 border border-amber-500/40 text-xs space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="font-bold text-amber-300 flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5" />
              Paper Automation Safety &amp; Forward-Validation Gate
            </span>
            <button
              type="button"
              onClick={() => setShowApprovalModal(false)}
              className="text-slate-400 hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <p className="text-slate-300">
            By design, <code className="text-amber-300">AI_BREAKOUT_AUTO_PAPER_ENABLED=false</code> is locked in production until all data validation, risk validation, and forward-testing readiness gates pass. Live trading (<code className="text-rose-300">LIVE_TRADING=false</code>) and broker order submission (<code className="text-rose-300">BROKER_EXECUTION=false</code>) are permanently disabled at the database and engine levels.
          </p>
          <label className="flex items-center gap-2 text-slate-300">
            <input
              type="checkbox"
              checked={paperOnlyChecked}
              onChange={(e) => setPaperOnlyChecked(e.target.checked)}
              disabled
            />
            <span>
              I confirm this engine is strictly simulated PAPER-ONLY and remains locked pending final approval.
            </span>
          </label>
        </div>
      )}

      {actionError && (
        <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{actionError}</span>
        </div>
      )}

      {actionNotice && (
        <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-300 flex items-center justify-between">
          <span>{actionNotice}</span>
          <button
            type="button"
            onClick={() => setActionNotice(null)}
            className="text-emerald-300 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Summary KPIs */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
        <div className="p-3 rounded-xl bg-[#0d1322] border border-slate-800">
          <div className="text-[10px] text-slate-400 uppercase">Status</div>
          <div className="text-sm font-bold font-mono text-rose-300 mt-0.5">
            {isAutomationOn ? "PAPER ARMED" : "DISABLED (OFF)"}
          </div>
        </div>
        <div className="p-3 rounded-xl bg-[#0d1322] border border-slate-800">
          <div className="text-[10px] text-slate-400 uppercase">Open AI Paper</div>
          <div className="text-sm font-bold font-mono text-slate-100 mt-0.5">
            {ledger.openPositions.length}
          </div>
        </div>
        <div className="p-3 rounded-xl bg-[#0d1322] border border-slate-800">
          <div className="text-[10px] text-slate-400 uppercase">Closed AI Paper</div>
          <div className="text-sm font-bold font-mono text-slate-100 mt-0.5">
            {ledger.closedPositions.length}
          </div>
        </div>
        <div className="p-3 rounded-xl bg-[#0d1322] border border-slate-800">
          <div className="text-[10px] text-slate-400 uppercase">Open / Realized P&amp;L</div>
          <div className="text-sm font-bold font-mono text-slate-200 mt-0.5">
            {fmtInr(openPnl)} / {fmtInr(realizedPnl)}
          </div>
        </div>
      </div>

      {/* Open AI Paper Positions */}
      <div className="p-4 rounded-2xl bg-[#0d1322] border border-slate-800 space-y-3">
        <h3 className="text-xs font-bold text-slate-100 uppercase tracking-wider flex items-center gap-2">
          <Activity className="w-4 h-4 text-cyan-400" />
          <span>Open AI Paper Positions ({ledger.openPositions.length})</span>
        </h3>

        {ledger.openPositions.length === 0 ? (
          <div className="p-6 rounded-xl bg-slate-900/60 border border-slate-800 text-center text-xs text-slate-400">
            No open {AI_BREAKOUT_PAPER_LABEL} positions. Automatic entries are OFF
            (`AI_BREAKOUT_AUTO_PAPER_ENABLED=false`) and no sample trades are fabricated.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-slate-800">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-900 text-slate-400 border-b border-slate-800 uppercase text-[10px]">
                  <th className="py-2.5 px-3">Label &amp; Symbol</th>
                  <th className="py-2.5 px-3">Entry / Current</th>
                  <th className="py-2.5 px-3">Qty</th>
                  <th className="py-2.5 px-3">Manual Stop Loss (User)</th>
                  <th className="py-2.5 px-3">AI Target &amp; Rationale</th>
                  <th className="py-2.5 px-3">Risk Amount &amp; %</th>
                  <th className="py-2.5 px-3">Unrealized P&amp;L</th>
                  <th className="py-2.5 px-3 text-right">Controls</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {ledger.openPositions.map((pos) => {
                  const isEditing = editingSlId === pos.id;
                  const riskPct =
                    pos.riskPct ??
                    Number((((pos.entryPrice - pos.stopLoss) / pos.entryPrice) * 100).toFixed(2));
                  return (
                    <tr key={pos.id} className="hover:bg-slate-900/50">
                      <td className="py-2.5 px-3">
                        <div className="font-bold text-slate-100 font-mono">{pos.symbol}</div>
                        <div className="text-[10px] text-slate-400">{pos.companyName}</div>
                        <span className="inline-block text-[9px] px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 font-mono mt-0.5">
                          {pos.label}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 font-mono">
                        <div>Entry: {fmtInr(pos.entryPrice)}</div>
                        <div className="text-[11px] text-cyan-300">
                          LTP: {fmtInr(pos.currentPrice ?? pos.entryPrice)}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 font-mono">{pos.quantity}</td>
                      <td className="py-2.5 px-3 font-mono">
                        {isEditing ? (
                          <div className="space-y-1">
                            <div className="flex items-center gap-1">
                              <input
                                type="number"
                                step="0.05"
                                value={slInputValue}
                                onChange={(e) => setSlInputValue(e.target.value)}
                                aria-label={`Edit Stop Loss for ${pos.symbol}`}
                                className="w-24 px-2 py-1 rounded bg-slate-950 border border-rose-500/50 text-rose-300 text-xs font-mono"
                              />
                              <button
                                type="button"
                                onClick={() => void handleSaveSl(pos)}
                                className="p-1 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 cursor-pointer"
                                title="Save Manual SL"
                              >
                                <Check className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingSlId(null)}
                                className="p-1 rounded bg-slate-800 text-slate-400 cursor-pointer"
                                title="Cancel"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                            <label className="flex items-center gap-1 text-[10px] text-amber-300">
                              <input
                                type="checkbox"
                                checked={confirmWiden}
                                onChange={(e) => setConfirmWiden(e.target.checked)}
                              />
                              <span>Confirm Widen SL</span>
                            </label>
                          </div>
                        ) : (
                          <div>
                            <span className="text-rose-300 font-bold">{fmtInr(pos.stopLoss)}</span>
                            {pos.suggestedStopLoss && (
                              <div className="text-[10px] text-slate-500">
                                AI Suggested: {fmtInr(pos.suggestedStopLoss)}
                              </div>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-mono text-emerald-300 font-bold">
                          {fmtInr(pos.targetPrice)}{" "}
                          {pos.riskRewardRatio ? `(1:${pos.riskRewardRatio} R:R)` : ""}
                        </div>
                        <div className="text-[10px] text-slate-400 max-w-xs">
                          {pos.targetRationale ?? pos.auditNote}
                        </div>
                        {pos.targetConfidence && (
                          <div className="text-[9px] font-mono text-cyan-300">
                            Confidence: {pos.targetConfidence} · Updated:{" "}
                            {pos.targetRecalculatedAt
                              ? pos.targetRecalculatedAt.slice(0, 19)
                              : "N/A"}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-rose-300">
                        <div>{fmtInr(pos.riskAmountInr)}</div>
                        <div className="text-[10px] text-slate-400">({riskPct.toFixed(2)}%)</div>
                      </td>
                      <td className="py-2.5 px-3 font-mono">
                        <div
                          className={
                            (pos.pnlInr ?? 0) >= 0
                              ? "text-emerald-400 font-bold"
                              : "text-rose-400 font-bold"
                          }
                        >
                          {fmtInr(pos.pnlInr)}
                        </div>
                        {pos.pnlPct !== null && (
                          <div className="text-[10px] text-slate-400">
                            ({pos.pnlPct >= 0 ? "+" : ""}
                            {pos.pnlPct.toFixed(2)}%)
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleStartEditSl(pos)}
                            className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-cyan-300 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Edit3 className="w-3 h-3" />
                            <span>Edit SL</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleCloseTrade(pos)}
                            className="px-2 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-300 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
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

      {/* Closed Paper Positions & Strategy Ledger */}
      <div className="p-4 rounded-2xl bg-[#0d1322] border border-slate-800 space-y-3">
        <h3 className="text-xs font-bold text-slate-100 uppercase tracking-wider flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-400" />
          <span>Closed Paper Trades ({ledger.closedPositions.length})</span>
        </h3>

        {ledger.closedPositions.length === 0 ? (
          <div className="p-5 rounded-xl bg-slate-900/60 border border-slate-800 text-center text-xs text-slate-400">
            No closed AI paper trades recorded in this strategy-specific ledger.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-slate-800">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-900 text-slate-400 border-b border-slate-800 uppercase text-[10px]">
                  <th className="py-2.5 px-3">Label &amp; Symbol</th>
                  <th className="py-2.5 px-3">Entry → Exit</th>
                  <th className="py-2.5 px-3">Qty</th>
                  <th className="py-2.5 px-3">Manual SL / AI Target</th>
                  <th className="py-2.5 px-3">Realized P&amp;L</th>
                  <th className="py-2.5 px-3">Exit Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {ledger.closedPositions.map((pos) => (
                  <tr key={pos.id}>
                    <td className="py-2.5 px-3">
                      <div className="font-bold text-slate-100 font-mono">{pos.symbol}</div>
                      <span className="text-[9px] px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 font-mono">
                        {pos.label}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 font-mono">
                      {fmtInr(pos.entryPrice)} → {fmtInr(pos.closePrice)}
                    </td>
                    <td className="py-2.5 px-3 font-mono">{pos.quantity}</td>
                    <td className="py-2.5 px-3 font-mono">
                      {fmtInr(pos.stopLoss)} / {fmtInr(pos.targetPrice)}
                    </td>
                    <td
                      className={`py-2.5 px-3 font-mono font-bold ${
                        (pos.pnlInr ?? 0) >= 0 ? "text-emerald-400" : "text-rose-400"
                      }`}
                    >
                      {fmtInr(pos.pnlInr)}
                    </td>
                    <td className="py-2.5 px-3 text-slate-300">{pos.exitReason ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Stop-Loss Change History & AI Target Recalculation History */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="p-4 rounded-2xl bg-[#0d1322] border border-slate-800 space-y-2">
          <h3 className="text-xs font-bold text-rose-300 uppercase tracking-wider flex items-center gap-2">
            <Edit3 className="w-3.5 h-3.5" />
            <span>Manual Stop-Loss Modification History ({ledger.slHistory?.length ?? 0})</span>
          </h3>
          {!ledger.slHistory || ledger.slHistory.length === 0 ? (
            <p className="text-xs text-slate-400">
              No manual Stop-Loss changes recorded yet.
            </p>
          ) : (
            <ul className="space-y-1.5 text-xs font-mono text-slate-300 max-h-48 overflow-y-auto">
              {ledger.slHistory.slice(0, 15).map((item) => (
                <li
                  key={item.changeId}
                  className="p-2 rounded-lg bg-slate-900/70 border border-slate-800/80 flex flex-col gap-0.5"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-slate-100">
                      {item.symbol}:{" "}
                      {item.previousSl !== null ? fmtInr(item.previousSl) : "Unset"} →{" "}
                      <span className="text-rose-300">{fmtInr(item.newSl)}</span>
                    </span>
                    <span className="text-[10px] text-slate-500">
                      {item.changedAt.slice(0, 19)}
                    </span>
                  </div>
                  <div className="text-[10px] text-slate-400">
                    Risk: {fmtInr(item.newRiskAmountInr)} ({item.newRiskPct.toFixed(2)}%) · R:R 1:
                    {item.newRiskRewardRatio} · By {item.changedBy}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="p-4 rounded-2xl bg-[#0d1322] border border-slate-800 space-y-2">
          <h3 className="text-xs font-bold text-emerald-300 uppercase tracking-wider flex items-center gap-2">
            <Target className="w-3.5 h-3.5" />
            <span>AI Target Recalculation Audit Log ({ledger.tpHistory?.length ?? 0})</span>
          </h3>
          {!ledger.tpHistory || ledger.tpHistory.length === 0 ? (
            <p className="text-xs text-slate-400">
              No AI Target recalculations recorded yet. Targets are never moved silently.
            </p>
          ) : (
            <ul className="space-y-1.5 text-xs font-mono text-slate-300 max-h-48 overflow-y-auto">
              {ledger.tpHistory.slice(0, 15).map((item) => (
                <li
                  key={item.changeId}
                  className="p-2 rounded-lg bg-slate-900/70 border border-slate-800/80 flex flex-col gap-0.5"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-slate-100">
                      {item.symbol}:{" "}
                      {item.previousTp !== null ? fmtInr(item.previousTp) : "Initial"} →{" "}
                      <span className="text-emerald-300">{fmtInr(item.newTp)}</span>
                    </span>
                    <span className="text-[10px] text-slate-500">
                      {item.recalculatedAt.slice(0, 19)}
                    </span>
                  </div>
                  <div className="text-[10px] text-slate-400">{item.rationale}</div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {/* Audit History */}
      <div className="p-4 rounded-2xl bg-[#0d1322] border border-slate-800 space-y-2">
        <h3 className="text-xs font-bold text-slate-100 uppercase tracking-wider flex items-center gap-2">
          <History className="w-4 h-4 text-amber-400" />
          <span>Paper Ledger &amp; State Machine Audit Details ({ledger.auditLog.length})</span>
        </h3>
        {ledger.auditLog.length === 0 ? (
          <p className="text-xs text-slate-400">
            Audit trail initialized cleanly with 0 automated executions.
          </p>
        ) : (
          <ul className="space-y-1 text-xs font-mono text-slate-300 max-h-56 overflow-y-auto">
            {ledger.auditLog.slice(0, 25).map((entry) => (
              <li
                key={entry.id}
                className="flex items-center justify-between gap-2 border-b border-slate-800/60 pb-1"
              >
                <span>
                  [{entry.action}] {entry.symbol ?? "SYSTEM"} — {entry.detail}
                </span>
                <span className="text-[10px] text-slate-500">{entry.timestampIso}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Phase 13 — Paper Trading Operations, Live Monitoring & Reliability Dashboard */}
      <PaperTradingOperationsDashboard />
    </div>
  );
}
