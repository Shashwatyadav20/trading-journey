"use client";

import React, { useEffect, useState } from "react";
import {
  Activity,
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  Clock,
  FileText,
  Lock,
  Pause,
  Play,
  Power,
  Radar,
  RefreshCw,
  Square,
  TrendingUp,
  XCircle,
} from "lucide-react";
import {
  PHASE15_BROKER_EXECUTION,
  PHASE15_FAIL_CLOSED_ON_RISK_FAILURE,
  PHASE15_LIVE_TRADING,
  PHASE15_PAPER_TRADING_ONLY,
  PHASE15_REAL_BROKER_ORDERS,
  type Phase15AutomatedPaperSnapshot,
} from "../../lib/paper/automatedBreakoutPaperTypes";
import { dashboardDataStore } from "../../lib/stores/dashboardDataStore";

function fmtInr(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  return `₹${v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fmtPct(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  return `${v >= 0 ? "+" : ""}${v.toFixed(2)}%`;
}

const DEFAULT_PHASE15_SNAPSHOT: Phase15AutomatedPaperSnapshot = {
  version: "PHASE15_AUTO_BREAKOUT_PAPER_V1",
  generatedAtIso: "2026-11-28T10:30:00.000Z",
  autoPaperTradingEnabled: false,
  entriesPaused: false,
  scannerStatus: "STOPPED",
  lastScanTimeIso: "2026-11-28T09:15:00.000Z",
  nextScanTimeIso: "2026-11-28T13:15:00.000Z",
  killSwitchState: "ARMED",
  killSwitchActive: false,
  riskLockState: "RISK_NORMAL",
  dashboardRiskStatus: "NORMAL",
  activeBreakoutSignals: [],
  openPaperPositions: [],
  tradeHistory: [],
  lifecycleEvents: [],
  performance: {
    startingCapitalInr: 500000,
    accountBalanceInr: 500000,
    currentEquityInr: 500000,
    availableCapitalInr: 500000,
    allocatedCapitalInr: 0,
    openRiskAtStopInr: 0,
    riskUtilizationPct: 0,
    exposureUtilizationPct: 0,
    realizedPnlInr: 0,
    unrealizedPnlInr: 0,
    totalDailyPnlInr: 0,
    dailyRealizedPnlInr: 0,
    overallPaperAccountPnlInr: 0,
    overallPaperAccountPnlPct: 0,
    totalClosedTradesCount: 0,
    todaysTradesCount: 0,
    openPositionsCount: 0,
    winningTradesCount: 0,
    losingTradesCount: 0,
    breakevenTradesCount: 0,
    winRatePct: 0,
    averageProfitInr: 0,
    averageLossInr: 0,
    profitFactor: 0,
    peakEquityInr: 500000,
    currentDrawdownInr: 0,
    currentDrawdownPct: 0,
    maxDrawdownInr: 0,
    maxDrawdownPct: 0,
    equityCurve: [
      {
        pointIndex: 0,
        timestampIso: "INITIAL_CAPITAL",
        tradeId: null,
        symbol: "INITIAL",
        realizedPnlInr: 0,
        cumulativeRealizedPnlInr: 0,
        equityInr: 500000,
        peakEquityInr: 500000,
        drawdownInr: 0,
        drawdownPct: 0,
      },
    ],
  },
  safetyInvariants: {
    liveTrading: PHASE15_LIVE_TRADING,
    brokerExecution: PHASE15_BROKER_EXECUTION,
    realBrokerOrders: PHASE15_REAL_BROKER_ORDERS,
    paperTradingOnly: PHASE15_PAPER_TRADING_ONLY,
    failClosedOnRiskFailure: PHASE15_FAIL_CLOSED_ON_RISK_FAILURE,
  },
};

export function AutomatedBreakoutPaperDashboard({
  initialSnapshot,
}: {
  initialSnapshot?: Phase15AutomatedPaperSnapshot;
}) {
  const cachedEntry = !initialSnapshot
    ? dashboardDataStore.getModuleEntry<Phase15AutomatedPaperSnapshot>(
        "autoBreakoutPaper"
      )
    : null;
  const [snapshot, setSnapshot] = useState<Phase15AutomatedPaperSnapshot>(
    initialSnapshot ?? cachedEntry?.data ?? DEFAULT_PHASE15_SNAPSHOT
  );
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(cachedEntry?.error ?? null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadSnapshot = async () => {
    setLoading(true);
    setError(null);
    try {
      const { authenticatedFetch } = await import(
        "../../lib/auth/authenticatedFetch"
      );
      const res = await authenticatedFetch("/api/paper/auto-breakout", {
        cache: "no-store",
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        throw new Error(json.error ?? "Failed to fetch Automated Breakout Paper snapshot");
      }
      if (json.snapshot) {
        const nextSnap = json.snapshot as Phase15AutomatedPaperSnapshot;
        setSnapshot(nextSnap);
        if (!initialSnapshot) {
          dashboardDataStore.setModuleData("autoBreakoutPaper", nextSnap);
        }
      }
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : "Failed to load Automated Breakout Paper dashboard";
      setError(msg);
      if (!initialSnapshot) {
        dashboardDataStore.setModuleError("autoBreakoutPaper", msg);
      }
    } finally {
      setLoading(false);
    }
  };

  // Manual-only mode: data loads only on explicit user action (no automatic mount/focus/tab fetch).

  const sendAction = async (payload: Record<string, unknown>) => {
    setLoading(true);
    setError(null);
    setNotice(null);
    try {
      const { authenticatedFetch } = await import(
        "../../lib/auth/authenticatedFetch"
      );
      const res = await authenticatedFetch("/api/paper/auto-breakout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        throw new Error(json.error ?? "Automated Breakout Paper command failed");
      }
      if (json.snapshot) {
        setSnapshot(json.snapshot as Phase15AutomatedPaperSnapshot);
      }
      setNotice(`Executed ${String(payload.action)} successfully.`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Action failed");
    } finally {
      setLoading(false);
    }
  };

  const { performance: perf } = snapshot;

  return (
    <div
      data-testid="phase15-automated-breakout-paper-dashboard"
      className="space-y-4 border-t border-slate-800 pt-4"
    >
      {/* Header & Operator Controls */}
      <div className="p-4 rounded-2xl bg-[#0d1322] border border-emerald-500/30 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <Radar className="w-4 h-4 text-emerald-400" />
              <h3 className="text-sm font-bold text-slate-100">
                Phase 15 — Automated Breakout Paper Trading Engine (Internal Simulation Only)
              </h3>
              <span
                className={`px-2.5 py-0.5 rounded-full text-[10px] font-mono font-bold border ${
                  snapshot.autoPaperTradingEnabled
                    ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/40"
                    : "bg-rose-500/20 text-rose-300 border-rose-500/40"
                }`}
              >
                AUTO PAPER TRADING: {snapshot.autoPaperTradingEnabled ? "ON" : "OFF"}
              </span>
              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-mono font-bold bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
                SCANNER: {snapshot.scannerStatus}
              </span>
              <span
                className={`px-2.5 py-0.5 rounded-full text-[10px] font-mono font-bold border ${
                  snapshot.killSwitchActive
                    ? "bg-rose-600/30 text-rose-200 border-rose-500"
                    : "bg-slate-800 text-emerald-300 border-slate-700"
                }`}
              >
                KILL SWITCH: {snapshot.killSwitchState}
              </span>
              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-mono font-bold bg-rose-500/15 text-rose-300 border border-rose-500/30 flex items-center gap-1">
                <Lock className="w-3 h-3" />
                LIVE_TRADING: FALSE · BROKER_EXECUTION: FALSE · REAL_ORDERS: 0
              </span>
            </div>
            <p className="text-xs text-slate-400">
              Last Scan: <span className="font-mono text-slate-200">{snapshot.lastScanTimeIso ?? "—"}</span>{" "}
              · Next Scan: <span className="font-mono text-slate-200">{snapshot.nextScanTimeIso ?? "—"}</span>{" "}
              · Enforces Phase 14 Centralized Risk Engine (₹2,500/trade risk, ₹5,000 total open risk, 3 max positions, 1:2 default R:R fallback).
            </p>
          </div>

          <button
            type="button"
            onClick={() => void loadSnapshot()}
            disabled={loading}
            className="px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs text-slate-200 flex items-center gap-1.5 cursor-pointer self-start"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            <span>Refresh Auto Engine</span>
          </button>
        </div>

        {/* User Controls (Section 11) */}
        <div className="flex items-center gap-2 flex-wrap pt-1">
          <button
            type="button"
            onClick={() =>
              void sendAction({ action: "START_AUTO_PAPER_TRADING" })
            }
            disabled={loading || snapshot.autoPaperTradingEnabled}
            className="px-3 py-1.5 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-200 text-xs font-bold font-mono flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
          >
            <Play className="w-3.5 h-3.5" />
            <span>Start Auto Paper Trading</span>
          </button>

          <button
            type="button"
            onClick={() =>
              void sendAction({ action: "STOP_AUTO_PAPER_TRADING" })
            }
            disabled={loading || !snapshot.autoPaperTradingEnabled}
            className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200 text-xs font-bold font-mono flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
          >
            <Square className="w-3.5 h-3.5" />
            <span>Stop Auto Paper Trading</span>
          </button>

          <button
            type="button"
            onClick={() =>
              void sendAction({
                action: "PAUSE_NEW_ENTRIES",
                reason: "Operator paused new entries from Auto Paper Dashboard",
              })
            }
            disabled={loading || snapshot.entriesPaused}
            className="px-3 py-1.5 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-200 text-xs font-bold font-mono flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
          >
            <Pause className="w-3.5 h-3.5" />
            <span>Pause New Entries</span>
          </button>

          <button
            type="button"
            onClick={() => void sendAction({ action: "RESUME_SCANNING" })}
            disabled={loading || !snapshot.entriesPaused || snapshot.killSwitchActive}
            className="px-3 py-1.5 rounded-xl bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-500/40 text-cyan-200 text-xs font-bold font-mono flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
          >
            <Play className="w-3.5 h-3.5" />
            <span>Resume Scanning</span>
          </button>

          <button
            type="button"
            onClick={() =>
              void sendAction({
                action: "EMERGENCY_KILL_SWITCH",
                reason: "Operator triggered Emergency Kill Switch from Auto Paper Dashboard",
              })
            }
            disabled={loading || snapshot.killSwitchActive}
            className="px-3 py-1.5 rounded-xl bg-rose-600/30 hover:bg-rose-600/40 border border-rose-500 text-rose-200 text-xs font-bold font-mono flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
          >
            <AlertOctagon className="w-3.5 h-3.5" />
            <span>Emergency Kill Switch</span>
          </button>
        </div>

        {error && (
          <div className="p-2.5 rounded-xl bg-rose-500/15 border border-rose-500/40 text-xs text-rose-200 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}
        {notice && (
          <div className="p-2.5 rounded-xl bg-emerald-500/15 border border-emerald-500/40 text-xs text-emerald-200 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{notice}</span>
          </div>
        )}
      </div>

      {/* SECTION 1: AUTOMATIC PAPER P&L & ACCOUNT ANALYTICS (Section 7 & 8) */}
      <div className="p-4 rounded-2xl bg-[#0d1322] border border-slate-800 space-y-3">
        <h4 className="text-xs font-bold text-slate-100 uppercase tracking-wider flex items-center gap-1.5">
          <TrendingUp className="w-4 h-4 text-emerald-400" />
          <span>Automated Paper P&amp;L, Capital &amp; Performance Analytics</span>
        </h4>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
          <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
            <div className="text-[10px] text-slate-400">Account Balance</div>
            <div className="text-sm font-bold font-mono text-slate-100">
              {fmtInr(perf.accountBalanceInr)}
            </div>
            <div className="text-[10px] text-slate-500 font-mono">
              Start: {fmtInr(perf.startingCapitalInr)}
            </div>
          </div>

          <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
            <div className="text-[10px] text-slate-400">Available Capital</div>
            <div className="text-sm font-bold font-mono text-cyan-300">
              {fmtInr(perf.availableCapitalInr)}
            </div>
            <div className="text-[10px] text-slate-500 font-mono">
              Allocated: {fmtInr(perf.allocatedCapitalInr)}
            </div>
          </div>

          <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
            <div className="text-[10px] text-slate-400">Risk Utilization</div>
            <div className="text-sm font-bold font-mono text-amber-300">
              {perf.riskUtilizationPct}% ({fmtInr(perf.openRiskAtStopInr)} / ₹5,000)
            </div>
            <div className="text-[10px] text-slate-500 font-mono">
              Exposure Util: {perf.exposureUtilizationPct}%
            </div>
          </div>

          <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
            <div className="text-[10px] text-slate-400">Realized P&amp;L</div>
            <div
              className={`text-sm font-bold font-mono ${
                perf.realizedPnlInr >= 0 ? "text-emerald-300" : "text-rose-300"
              }`}
            >
              {fmtInr(perf.realizedPnlInr)}
            </div>
            <div className="text-[10px] text-slate-500 font-mono">
              Unrealized: {fmtInr(perf.unrealizedPnlInr)}
            </div>
          </div>

          <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
            <div className="text-[10px] text-slate-400">Daily P&amp;L / Today&apos;s Trades</div>
            <div
              className={`text-sm font-bold font-mono ${
                perf.totalDailyPnlInr >= 0 ? "text-emerald-300" : "text-rose-300"
              }`}
            >
              {fmtInr(perf.totalDailyPnlInr)}
            </div>
            <div className="text-[10px] text-slate-500 font-mono">
              Today&apos;s Trades: {perf.todaysTradesCount} / 3
            </div>
          </div>

          <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
            <div className="text-[10px] text-slate-400">Overall Paper Account P&amp;L</div>
            <div
              className={`text-sm font-bold font-mono ${
                perf.overallPaperAccountPnlInr >= 0
                  ? "text-emerald-300"
                  : "text-rose-300"
              }`}
            >
              {fmtInr(perf.overallPaperAccountPnlInr)} (
              {fmtPct(perf.overallPaperAccountPnlPct)})
            </div>
          </div>

          <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
            <div className="text-[10px] text-slate-400">Win Rate (Wins / Losses)</div>
            <div className="text-sm font-bold font-mono text-cyan-300">
              {perf.winRatePct}% ({perf.winningTradesCount}W / {perf.losingTradesCount}L)
            </div>
          </div>

          <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
            <div className="text-[10px] text-slate-400">Average Profit / Loss</div>
            <div className="text-sm font-bold font-mono text-emerald-300">
              {fmtInr(perf.averageProfitInr)}{" "}
              <span className="text-rose-300">/ {fmtInr(perf.averageLossInr)}</span>
            </div>
          </div>

          <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
            <div className="text-[10px] text-slate-400">Profit Factor</div>
            <div className="text-sm font-bold font-mono text-indigo-300">
              {perf.profitFactor}
            </div>
          </div>

          <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
            <div className="text-[10px] text-slate-400">Maximum Drawdown</div>
            <div className="text-sm font-bold font-mono text-rose-300">
              {fmtInr(perf.maxDrawdownInr)} ({perf.maxDrawdownPct}%)
            </div>
          </div>

          <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
            <div className="text-[10px] text-slate-400">Open Positions</div>
            <div className="text-sm font-bold font-mono text-slate-100">
              {perf.openPositionsCount} / 3 Max
            </div>
          </div>

          <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
            <div className="text-[10px] text-slate-400">Equity Curve Points</div>
            <div className="text-sm font-bold font-mono text-emerald-300">
              {perf.equityCurve.length} Points (Peak {fmtInr(perf.peakEquityInr)})
            </div>
          </div>
        </div>
      </div>

      {/* SECTION 2: ACTIVE BREAKOUT SIGNALS */}
      <div className="p-4 rounded-2xl bg-[#0d1322] border border-slate-800 space-y-3">
        <h4 className="text-xs font-bold text-slate-100 uppercase tracking-wider flex items-center gap-1.5">
          <Radar className="w-4 h-4 text-cyan-400" />
          <span>Active Breakout Signals ({snapshot.activeBreakoutSignals.length})</span>
        </h4>

        {snapshot.activeBreakoutSignals.length === 0 ? (
          <div className="p-4 rounded-xl bg-slate-900/60 border border-slate-800 text-center text-xs text-slate-400">
            No active breakout signals processed yet in this session.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-slate-800">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-900 text-slate-400 border-b border-slate-800 uppercase text-[10px]">
                  <th className="py-2 px-2.5">Signal ID &amp; Symbol</th>
                  <th className="py-2 px-2.5">Trigger / Confirm Price</th>
                  <th className="py-2 px-2.5">Auto Stop Loss</th>
                  <th className="py-2 px-2.5">Auto Target</th>
                  <th className="py-2 px-2.5">Auto Qty</th>
                  <th className="py-2 px-2.5">Lifecycle Stage</th>
                  <th className="py-2 px-2.5">Status / Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {snapshot.activeBreakoutSignals.slice(0, 15).map((sig) => (
                  <tr key={sig.signalId} className="hover:bg-slate-900/50">
                    <td className="py-2 px-2.5 font-mono">
                      <div className="font-bold text-slate-100">{sig.symbol}</div>
                      <div className="text-[10px] text-slate-400">{sig.signalId}</div>
                    </td>
                    <td className="py-2 px-2.5 font-mono">
                      <div>Trig: {fmtInr(sig.breakoutTriggerPrice)}</div>
                      <div className="text-cyan-300">
                        Conf: {fmtInr(sig.confirmationPrice)}
                      </div>
                    </td>
                    <td className="py-2 px-2.5 font-mono text-rose-300">
                      <div>{fmtInr(sig.calculatedStopLoss)}</div>
                      <div className="text-[10px] text-slate-500">
                        {sig.stopLossSource ?? "—"}
                      </div>
                    </td>
                    <td className="py-2 px-2.5 font-mono text-emerald-300">
                      <div>{fmtInr(sig.calculatedTarget)}</div>
                      <div className="text-[10px] text-slate-500">
                        {sig.targetSource ?? "—"}
                      </div>
                    </td>
                    <td className="py-2 px-2.5 font-mono">{sig.calculatedQuantity}</td>
                    <td className="py-2 px-2.5 font-mono">
                      <span className="px-2 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 text-[10px] font-bold">
                        {sig.currentStage}
                      </span>
                    </td>
                    <td className="py-2 px-2.5 text-slate-300">{sig.statusReason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* SECTION 3: OPEN PAPER POSITIONS (With SL Distance, Target Distance & Manual Close) */}
      <div className="p-4 rounded-2xl bg-[#0d1322] border border-slate-800 space-y-3">
        <h4 className="text-xs font-bold text-slate-100 uppercase tracking-wider flex items-center gap-1.5">
          <Activity className="w-4 h-4 text-emerald-400" />
          <span>Open Automated Paper Positions ({snapshot.openPaperPositions.length})</span>
        </h4>

        {snapshot.openPaperPositions.length === 0 ? (
          <div className="p-4 rounded-xl bg-slate-900/60 border border-slate-800 text-center text-xs text-slate-400">
            No open automated paper positions.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-slate-800">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-900 text-slate-400 border-b border-slate-800 uppercase text-[10px]">
                  <th className="py-2 px-2.5">Symbol &amp; Sector</th>
                  <th className="py-2 px-2.5">Entry Price</th>
                  <th className="py-2 px-2.5">Current Market Price</th>
                  <th className="py-2 px-2.5">Stop Loss &amp; Distance</th>
                  <th className="py-2 px-2.5">Target &amp; Distance</th>
                  <th className="py-2 px-2.5">Quantity</th>
                  <th className="py-2 px-2.5">Unrealized P&amp;L</th>
                  <th className="py-2 px-2.5 text-right">Manual Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {snapshot.openPaperPositions.map((pos) => (
                  <tr key={pos.tradeId} className="hover:bg-slate-900/50">
                    <td className="py-2 px-2.5 font-mono">
                      <div className="font-bold text-slate-100">{pos.symbol}</div>
                      <div className="text-[10px] text-slate-400">
                        {pos.sector} · {pos.tradeId.slice(0, 16)}
                      </div>
                    </td>
                    <td className="py-2 px-2.5 font-mono">{fmtInr(pos.entryPrice)}</td>
                    <td className="py-2 px-2.5 font-mono text-cyan-300">
                      {fmtInr(pos.currentMarketPrice)}
                    </td>
                    <td className="py-2 px-2.5 font-mono text-rose-300">
                      <div>{fmtInr(pos.stopLossPrice)}</div>
                      <div className="text-[10px] text-slate-400">
                        Dist: {fmtInr(pos.stopLossDistanceInr)} ({pos.stopLossDistancePct}%)
                      </div>
                    </td>
                    <td className="py-2 px-2.5 font-mono text-emerald-300">
                      <div>{fmtInr(pos.targetPrice)}</div>
                      <div className="text-[10px] text-slate-400">
                        Dist: {fmtInr(pos.targetDistanceInr)} ({pos.targetDistancePct}%)
                      </div>
                    </td>
                    <td className="py-2 px-2.5 font-mono">{pos.quantity}</td>
                    <td
                      className={`py-2 px-2.5 font-mono font-bold ${
                        pos.unrealizedPnlInr >= 0
                          ? "text-emerald-300"
                          : "text-rose-300"
                      }`}
                    >
                      {fmtInr(pos.unrealizedPnlInr)} ({fmtPct(pos.unrealizedPnlPct)})
                    </td>
                    <td className="py-2 px-2.5 text-right">
                      <button
                        type="button"
                        onClick={() =>
                          void sendAction({
                            action: "CLOSE_POSITION_MANUALLY",
                            tradeId: pos.tradeId,
                            exitPrice: pos.currentMarketPrice,
                            reason: "Operator manual close from Automated Breakout Dashboard",
                          })
                        }
                        className="px-2.5 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-300 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <XCircle className="w-3 h-3" />
                        <span>Close</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* SECTION 4: TRADE HISTORY & 9-STAGE LIFECYCLE JOURNAL */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="p-4 rounded-2xl bg-[#0d1322] border border-slate-800 space-y-3">
          <h4 className="text-xs font-bold text-slate-100 uppercase tracking-wider flex items-center gap-1.5">
            <Clock className="w-4 h-4 text-emerald-400" />
            <span>Finalized Trade History ({snapshot.tradeHistory.length})</span>
          </h4>
          {snapshot.tradeHistory.length === 0 ? (
            <p className="text-xs text-slate-400">
              No finalized automated paper trades yet.
            </p>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-slate-800">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-900 text-slate-400 border-b border-slate-800 uppercase text-[10px]">
                    <th className="py-2 px-2">Symbol</th>
                    <th className="py-2 px-2">Entry → Exit</th>
                    <th className="py-2 px-2">Qty</th>
                    <th className="py-2 px-2">Exit Reason</th>
                    <th className="py-2 px-2">Realized P&amp;L</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {snapshot.tradeHistory.slice(0, 15).map((j) => (
                    <tr key={j.journalId} className="hover:bg-slate-900/50">
                      <td className="py-2 px-2 font-mono font-bold text-slate-100">
                        {j.symbol}
                      </td>
                      <td className="py-2 px-2 font-mono">
                        {fmtInr(j.entryPrice)} → {fmtInr(j.exitPrice)}
                      </td>
                      <td className="py-2 px-2 font-mono">{j.quantity}</td>
                      <td className="py-2 px-2 font-mono text-slate-300">
                        {j.exitReason}
                      </td>
                      <td
                        className={`py-2 px-2 font-mono font-bold ${
                          j.realizedPnlInr >= 0
                            ? "text-emerald-300"
                            : "text-rose-300"
                        }`}
                      >
                        {fmtInr(j.realizedPnlInr)} ({fmtPct(j.realizedPnlPct)})
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="p-4 rounded-2xl bg-[#0d1322] border border-slate-800 space-y-3">
          <h4 className="text-xs font-bold text-slate-100 uppercase tracking-wider flex items-center gap-1.5">
            <FileText className="w-4 h-4 text-cyan-400" />
            <span>9-Stage Trade Lifecycle Events ({snapshot.lifecycleEvents.length})</span>
          </h4>
          {snapshot.lifecycleEvents.length === 0 ? (
            <p className="text-xs text-slate-400">
              No lifecycle transitions logged yet.
            </p>
          ) : (
            <ul className="space-y-1.5 text-xs font-mono text-slate-300 max-h-56 overflow-y-auto">
              {snapshot.lifecycleEvents.slice(0, 20).map((ev) => (
                <li
                  key={ev.eventId}
                  className="p-2 rounded-lg bg-slate-900/70 border border-slate-800/80 flex flex-col gap-0.5"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-cyan-300">
                      [{ev.stage}] {ev.symbol}
                    </span>
                    <span className="text-[10px] text-slate-500">
                      {ev.timestampIso.slice(0, 19)}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-200">{ev.detail}</div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}

