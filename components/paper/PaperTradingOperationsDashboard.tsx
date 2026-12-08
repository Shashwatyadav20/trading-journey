"use client";

import React, { useEffect, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Bell,
  CheckCircle2,
  Clock,
  Database,
  Lock,
  RefreshCw,
  Server,
  ShieldAlert,
  TrendingUp,
  Wallet,
  Wifi,
  WifiOff,
  XCircle,
} from "lucide-react";
import {
  PHASE13_BROKER_EXECUTION_ENABLED,
  PHASE13_DEFAULT_STARTING_CAPITAL_INR,
  PHASE13_LIVE_TRADING_ENABLED,
  type PaperOperationalHealthStatus,
  type PaperTradingOperationsSnapshot,
} from "../../lib/paper/paperTradingOperationsTypes";
import { AI_BREAKOUT_AUTO_PAPER_ENABLED } from "../../lib/ai/aiBreakoutPaperStore";
import { RiskEmergencyControlDashboard } from "../risk/RiskEmergencyControlDashboard";
import { AutomatedBreakoutPaperDashboard } from "./AutomatedBreakoutPaperDashboard";
import { PaperTradingPerformanceValidationDashboard } from "./PaperTradingPerformanceValidationDashboard";
import { dashboardDataStore } from "../../lib/stores/dashboardDataStore";

function fmtInr(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  return `₹${v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fmtPct(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  return `${v >= 0 ? "+" : ""}${v.toFixed(2)}%`;
}

function fmtDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "0s";
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);
  if (hrs > 0) return `${hrs}h ${mins}m`;
  if (mins > 0) return `${mins}m ${secs}s`;
  return `${secs}s`;
}

function OperationalHealthBadge({ state }: { state: PaperOperationalHealthStatus }) {
  switch (state) {
    case "HEALTHY":
      return (
        <span className="px-2.5 py-0.5 rounded-full text-[10px] font-mono font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 flex items-center gap-1">
          <CheckCircle2 className="w-3 h-3" />
          HEALTHY
        </span>
      );
    case "RISK_LOCKED":
      return (
        <span className="px-2.5 py-0.5 rounded-full text-[10px] font-mono font-bold bg-amber-500/20 text-amber-300 border border-amber-500/40 flex items-center gap-1">
          <Lock className="w-3 h-3" />
          RISK_LOCKED
        </span>
      );
    case "DATA_STALE":
      return (
        <span className="px-2.5 py-0.5 rounded-full text-[10px] font-mono font-bold bg-amber-500/20 text-amber-300 border border-amber-500/40 flex items-center gap-1">
          <AlertTriangle className="w-3 h-3" />
          DATA_STALE
        </span>
      );
    case "DATA_DISCONNECTED":
      return (
        <span className="px-2.5 py-0.5 rounded-full text-[10px] font-mono font-bold bg-rose-500/20 text-rose-300 border border-rose-500/40 flex items-center gap-1">
          <WifiOff className="w-3 h-3" />
          DATA_DISCONNECTED
        </span>
      );
    case "PAPER_ENGINE_STOPPED":
      return (
        <span className="px-2.5 py-0.5 rounded-full text-[10px] font-mono font-bold bg-rose-500/20 text-rose-300 border border-rose-500/40 flex items-center gap-1">
          <XCircle className="w-3 h-3" />
          PAPER_ENGINE_STOPPED
        </span>
      );
    case "DEGRADED":
      return (
        <span className="px-2.5 py-0.5 rounded-full text-[10px] font-mono font-bold bg-amber-500/20 text-amber-300 border border-amber-500/40 flex items-center gap-1">
          <AlertTriangle className="w-3 h-3" />
          DEGRADED
        </span>
      );
    case "RECOVERY_IN_PROGRESS":
      return (
        <span className="px-2.5 py-0.5 rounded-full text-[10px] font-mono font-bold bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 flex items-center gap-1">
          <RefreshCw className="w-3 h-3 animate-spin" />
          RECOVERY_IN_PROGRESS
        </span>
      );
  }
}

const DEFAULT_INITIAL_SNAPSHOT: PaperTradingOperationsSnapshot = {
  version: "PHASE13_PAPER_OPERATIONS_V1",
  generatedAtIso: "2026-11-28T09:55:00.000Z",
  accountOverview: {
    accountId: "PAPER_OPS_ACCOUNT_01",
    startingCapitalInr: PHASE13_DEFAULT_STARTING_CAPITAL_INR,
    paperAccountBalanceInr: PHASE13_DEFAULT_STARTING_CAPITAL_INR,
    currentEquityInr: PHASE13_DEFAULT_STARTING_CAPITAL_INR,
    realizedPnlInr: 0,
    unrealizedPnlInr: 0,
    totalPnlInr: 0,
    dailyPnlInr: 0,
    peakEquityInr: PHASE13_DEFAULT_STARTING_CAPITAL_INR,
    drawdownInr: 0,
    drawdownPct: 0,
    allocatedMarginInr: 0,
    availableCapitalInr: PHASE13_DEFAULT_STARTING_CAPITAL_INR,
    riskStatus: "ALLOWED",
    riskLockReason: null,
    dailyRisk: {
      dateStr: "2026-11-28",
      dailyPnl: 0,
      dailyLossLimit: -5000,
      dailyProfitTarget: 1000,
      tradesCountToday: 0,
      openTradesCreatedToday: 0,
      maxTradesPerDay: 3,
      consecutiveLosses: 0,
      maxConsecutiveLosses: 2,
      isDailyLossLocked: false,
      isDailyProfitLocked: false,
      isTradeLocked: false,
      lockReason: null,
    },
  },
  openPositions: [],
  closedPositions: [],
  systemStatus: {
    operationalState: "HEALTHY",
    operationalReason:
      "All paper trading operations, market data feeds, risk controllers, and persistence layers are HEALTHY.",
    unhealthyReasons: [],
    marketDataConnection: "CONNECTED",
    scannerStatus: "COMPLETED",
    paperEngineStatus: "RUNNING",
    lastScannerRunIso: "2026-11-27T09:15:00.000Z",
    lastMarketUpdateIso: "2026-11-27T09:15:00.000Z",
    backendHealth: "HEALTHY",
    databaseHealth: "HEALTHY",
    databaseLastError: null,
    liveTradingEnabled: PHASE13_LIVE_TRADING_ENABLED,
    brokerExecutionEnabled: PHASE13_BROKER_EXECUTION_ENABLED,
    autoPaperEnabled: AI_BREAKOUT_AUTO_PAPER_ENABLED,
    realOrdersSentCount: 0,
  },
  alerts: [],
  processedSignalIds: [],
};

export function PaperTradingOperationsDashboard({
  initialSnapshot,
}: {
  initialSnapshot?: PaperTradingOperationsSnapshot;
}) {
  const cachedEntry = !initialSnapshot
    ? dashboardDataStore.getModuleEntry<PaperTradingOperationsSnapshot>(
        "paperOperations"
      )
    : null;
  const [snapshot, setSnapshot] = useState<PaperTradingOperationsSnapshot>(
    initialSnapshot ?? cachedEntry?.data ?? DEFAULT_INITIAL_SNAPSHOT
  );
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(cachedEntry?.error ?? null);

  const loadSnapshot = async () => {
    setLoading(true);
    setError(null);
    try {
      const { authenticatedFetch } = await import(
        "../../lib/auth/authenticatedFetch"
      );
      const res = await authenticatedFetch("/api/paper/operations", {
        cache: "no-store",
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        throw new Error(json.error ?? "Failed to fetch Paper Operations status");
      }
      if (json.snapshot) {
        const nextSnap = json.snapshot as PaperTradingOperationsSnapshot;
        setSnapshot(nextSnap);
        if (!initialSnapshot) {
          dashboardDataStore.setModuleData("paperOperations", nextSnap);
        }
      }
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : "Failed to refresh Paper Operations status";
      setError(msg);
      if (!initialSnapshot) {
        dashboardDataStore.setModuleError("paperOperations", msg);
      }
    } finally {
      setLoading(false);
    }
  };

  // Manual-only mode: data loads only on explicit user action (no automatic mount/focus/tab fetch).

  const { accountOverview, openPositions, closedPositions, systemStatus, alerts } =
    snapshot;

  return (
    <div
      data-testid="phase13-paper-operations-dashboard"
      className="space-y-4 border-t border-slate-800 pt-4"
    >
      {/* Operational Health & Safety Banner */}
      <div className="p-4 rounded-2xl bg-[#0d1322] border border-cyan-500/30 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <Server className="w-4 h-4 text-cyan-400" />
              <h3 className="text-sm font-bold text-slate-100">
                Phase 13 — Paper Trading Operations, Live Monitoring &amp; Risk Control Center
              </h3>
              <OperationalHealthBadge state={systemStatus.operationalState} />
              <span className="text-[10px] px-2.5 py-0.5 rounded-full font-mono font-bold bg-rose-500/15 text-rose-300 border border-rose-500/30 flex items-center gap-1">
                <Lock className="w-3 h-3" />
                LIVE_TRADING: {String(systemStatus.liveTradingEnabled).toUpperCase()} ·
                BROKER_EXECUTION:{" "}
                {String(systemStatus.brokerExecutionEnabled).toUpperCase()}
              </span>
            </div>
            <p className="text-xs text-slate-300">
              {systemStatus.operationalReason}
            </p>
          </div>

          <button
            type="button"
            onClick={() => void loadSnapshot()}
            disabled={loading}
            className="px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs text-slate-200 flex items-center gap-1.5 cursor-pointer self-start"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            <span>Refresh Operations</span>
          </button>
        </div>

        {error && (
          <div className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}
      </div>

      {/* SECTION 1: ACCOUNT OVERVIEW & DAILY RISK CONTROLLER */}
      <div className="p-4 rounded-2xl bg-[#0d1322] border border-slate-800 space-y-3">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <h4 className="text-xs font-bold text-slate-100 uppercase tracking-wider flex items-center gap-1.5">
            <Wallet className="w-4 h-4 text-cyan-400" />
            <span>Account Overview &amp; DailyRiskController Enforcement</span>
          </h4>
          <span
            className={`text-[10px] px-2.5 py-0.5 rounded-full font-mono font-bold border ${
              accountOverview.riskStatus === "RISK_LOCKED"
                ? "bg-rose-500/20 text-rose-300 border-rose-500/40"
                : "bg-emerald-500/20 text-emerald-300 border-emerald-500/40"
            }`}
          >
            RISK STATUS: {accountOverview.riskStatus}
            {accountOverview.riskLockReason
              ? ` (${accountOverview.riskLockReason})`
              : ""}
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-9 gap-2.5 text-xs">
          <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
            <div className="text-[10px] text-slate-400">Starting Capital</div>
            <div className="text-sm font-bold font-mono text-slate-100">
              {fmtInr(accountOverview.startingCapitalInr)}
            </div>
          </div>
          <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
            <div className="text-[10px] text-slate-400">Paper Balance</div>
            <div className="text-sm font-bold font-mono text-cyan-300">
              {fmtInr(accountOverview.paperAccountBalanceInr)}
            </div>
          </div>
          <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
            <div className="text-[10px] text-slate-400">Current Equity</div>
            <div className="text-sm font-bold font-mono text-slate-100">
              {fmtInr(accountOverview.currentEquityInr)}
            </div>
          </div>
          <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
            <div className="text-[10px] text-slate-400">Realized P&amp;L</div>
            <div
              className={`text-sm font-bold font-mono ${
                accountOverview.realizedPnlInr >= 0
                  ? "text-emerald-300"
                  : "text-rose-300"
              }`}
            >
              {fmtInr(accountOverview.realizedPnlInr)}
            </div>
          </div>
          <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
            <div className="text-[10px] text-slate-400">Unrealized P&amp;L</div>
            <div
              className={`text-sm font-bold font-mono ${
                accountOverview.unrealizedPnlInr >= 0
                  ? "text-emerald-300"
                  : "text-rose-300"
              }`}
            >
              {fmtInr(accountOverview.unrealizedPnlInr)}
            </div>
          </div>
          <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
            <div className="text-[10px] text-slate-400">Total P&amp;L</div>
            <div
              className={`text-sm font-bold font-mono ${
                accountOverview.totalPnlInr >= 0
                  ? "text-emerald-300"
                  : "text-rose-300"
              }`}
            >
              {fmtInr(accountOverview.totalPnlInr)}
            </div>
          </div>
          <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
            <div className="text-[10px] text-slate-400">Daily P&amp;L</div>
            <div
              className={`text-sm font-bold font-mono ${
                accountOverview.dailyPnlInr >= 0
                  ? "text-emerald-300"
                  : "text-rose-300"
              }`}
            >
              {fmtInr(accountOverview.dailyPnlInr)}
            </div>
          </div>
          <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
            <div className="text-[10px] text-slate-400">Drawdown</div>
            <div className="text-sm font-bold font-mono text-rose-300">
              {fmtInr(accountOverview.drawdownInr)} ({accountOverview.drawdownPct}%)
            </div>
          </div>
          <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
            <div className="text-[10px] text-slate-400">Daily Risk Guards</div>
            <div className="text-[10px] font-mono text-slate-200">
              Trades: {Math.max(accountOverview.dailyRisk.tradesCountToday, accountOverview.dailyRisk.openTradesCreatedToday)}/{accountOverview.dailyRisk.maxTradesPerDay} · Loss Streak:{" "}
              {accountOverview.dailyRisk.consecutiveLosses}/
              {accountOverview.dailyRisk.maxConsecutiveLosses}
            </div>
            <div className="text-[9px] font-mono text-slate-400">
              Max Loss: ₹5,000 · Target: ₹1,000
            </div>
          </div>
        </div>
      </div>

      {/* SECTION 2: SYSTEM STATUS & OPERATIONAL HEALTH */}
      <div className="p-4 rounded-2xl bg-[#0d1322] border border-slate-800 space-y-3">
        <h4 className="text-xs font-bold text-slate-100 uppercase tracking-wider flex items-center gap-1.5">
          <Database className="w-4 h-4 text-cyan-400" />
          <span>System Status &amp; Infrastructure Telemetry</span>
        </h4>

        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5 text-xs">
          <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
            <div className="text-[10px] text-slate-400">Market Data Connection</div>
            <div
              className={`text-xs font-bold font-mono flex items-center gap-1 mt-0.5 ${
                systemStatus.marketDataConnection === "CONNECTED"
                  ? "text-emerald-300"
                  : systemStatus.marketDataConnection === "STALE"
                  ? "text-amber-300"
                  : "text-rose-300"
              }`}
            >
              <Wifi className="w-3 h-3" />
              <span>{systemStatus.marketDataConnection}</span>
            </div>
          </div>
          <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
            <div className="text-[10px] text-slate-400">Scanner Status</div>
            <div className="text-xs font-bold font-mono text-cyan-300 mt-0.5">
              {systemStatus.scannerStatus}
            </div>
          </div>
          <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
            <div className="text-[10px] text-slate-400">Paper Engine Status</div>
            <div
              className={`text-xs font-bold font-mono mt-0.5 ${
                systemStatus.paperEngineStatus === "RUNNING"
                  ? "text-emerald-300"
                  : "text-rose-300"
              }`}
            >
              {systemStatus.paperEngineStatus}
            </div>
          </div>
          <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
            <div className="text-[10px] text-slate-400">Last Scanner Run</div>
            <div className="text-[11px] font-mono text-slate-200 mt-0.5 truncate">
              {systemStatus.lastScannerRunIso?.slice(0, 19) ?? "—"}
            </div>
          </div>
          <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
            <div className="text-[10px] text-slate-400">Last Market Update</div>
            <div className="text-[11px] font-mono text-slate-200 mt-0.5 truncate">
              {systemStatus.lastMarketUpdateIso?.slice(0, 19) ?? "—"}
            </div>
          </div>
          <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
            <div className="text-[10px] text-slate-400">Backend Health</div>
            <div
              className={`text-xs font-bold font-mono mt-0.5 ${
                systemStatus.backendHealth === "HEALTHY"
                  ? "text-emerald-300"
                  : "text-amber-300"
              }`}
            >
              {systemStatus.backendHealth}
            </div>
          </div>
          <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
            <div className="text-[10px] text-slate-400">Database Health</div>
            <div
              className={`text-xs font-bold font-mono mt-0.5 ${
                systemStatus.databaseHealth === "HEALTHY"
                  ? "text-emerald-300"
                  : "text-rose-300"
              }`}
            >
              {systemStatus.databaseHealth}
            </div>
          </div>
        </div>
      </div>

      {/* SECTION 3: MONITORED OPEN POSITIONS */}
      <div className="p-4 rounded-2xl bg-[#0d1322] border border-slate-800 space-y-3">
        <h4 className="text-xs font-bold text-slate-100 uppercase tracking-wider flex items-center gap-1.5">
          <Activity className="w-4 h-4 text-cyan-400" />
          <span>Live Monitored Open Positions ({openPositions.length})</span>
        </h4>

        {openPositions.length === 0 ? (
          <div className="p-5 rounded-xl bg-slate-900/60 border border-slate-800 text-center text-xs text-slate-400">
            No active open paper positions in the Phase 13 Operations Monitor.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-slate-800">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-900 text-slate-400 border-b border-slate-800 uppercase text-[10px]">
                  <th className="py-2 px-2.5">Symbol &amp; Signal ID</th>
                  <th className="py-2 px-2.5">Strategy</th>
                  <th className="py-2 px-2.5">Entry Price</th>
                  <th className="py-2 px-2.5">LTP / Last Reliable</th>
                  <th className="py-2 px-2.5">Qty</th>
                  <th className="py-2 px-2.5">SL</th>
                  <th className="py-2 px-2.5">Target</th>
                  <th className="py-2 px-2.5">Unrealized P&amp;L</th>
                  <th className="py-2 px-2.5">P&amp;L %</th>
                  <th className="py-2 px-2.5">Risk Exposure</th>
                  <th className="py-2 px-2.5">Entry Time / Age</th>
                  <th className="py-2 px-2.5">Status</th>
                  <th className="py-2 px-2.5">Data Freshness</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {openPositions.map((pos) => (
                  <tr key={pos.tradeId} className="hover:bg-slate-900/50">
                    <td className="py-2 px-2.5 font-mono">
                      <div className="font-bold text-slate-100">{pos.symbol}</div>
                      <div className="text-[10px] text-slate-400">
                        Sig: {pos.originatingSignalId}
                      </div>
                    </td>
                    <td className="py-2 px-2.5 font-mono text-cyan-300">
                      {pos.strategy}
                    </td>
                    <td className="py-2 px-2.5 font-mono">{fmtInr(pos.entryPrice)}</td>
                    <td className="py-2 px-2.5 font-mono">
                      <div>{fmtInr(pos.currentPrice ?? pos.lastReliablePrice)}</div>
                      <div className="text-[10px] text-slate-400">
                        Rel: {fmtInr(pos.lastReliablePrice)} (
                        {pos.lastReliablePriceTimestampIso.slice(11, 19)})
                      </div>
                    </td>
                    <td className="py-2 px-2.5 font-mono">{pos.quantity}</td>
                    <td className="py-2 px-2.5 font-mono text-rose-300">
                      {fmtInr(pos.stopLossPrice)}
                    </td>
                    <td className="py-2 px-2.5 font-mono text-emerald-300">
                      {fmtInr(pos.targetPrice)}
                    </td>
                    <td
                      className={`py-2 px-2.5 font-mono font-bold ${
                        pos.unrealizedPnlInr >= 0
                          ? "text-emerald-300"
                          : "text-rose-300"
                      }`}
                    >
                      {fmtInr(pos.unrealizedPnlInr)}
                    </td>
                    <td
                      className={`py-2 px-2.5 font-mono ${
                        pos.unrealizedPnlPct >= 0
                          ? "text-emerald-300"
                          : "text-rose-300"
                      }`}
                    >
                      {fmtPct(pos.unrealizedPnlPct)}
                    </td>
                    <td className="py-2 px-2.5 font-mono text-amber-300">
                      {fmtInr(pos.riskExposureInr)} ({pos.riskExposurePct}%)
                    </td>
                    <td className="py-2 px-2.5 font-mono text-[11px]">
                      <div>{pos.entryTimestampIso.slice(0, 19)}</div>
                      <div className="text-[10px] text-slate-400">
                        Age: {fmtDuration(pos.positionAgeSeconds)}
                      </div>
                    </td>
                    <td className="py-2 px-2.5 font-mono">
                      <span className="px-2 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 text-[10px] font-bold">
                        {pos.status}
                      </span>
                    </td>
                    <td className="py-2 px-2.5 font-mono">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold border ${
                          pos.dataFreshness === "FRESH"
                            ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                            : pos.dataFreshness === "DATA_STALE"
                            ? "bg-amber-500/20 text-amber-300 border-amber-500/40"
                            : "bg-rose-500/20 text-rose-300 border-rose-500/40"
                        }`}
                      >
                        {pos.dataFreshness}
                      </span>
                      {pos.dataWarningReason && (
                        <div className="text-[10px] text-amber-300 mt-0.5 max-w-[180px]">
                          {pos.dataWarningReason}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* SECTION 4: CLOSED POSITIONS */}
      <div className="p-4 rounded-2xl bg-[#0d1322] border border-slate-800 space-y-3">
        <h4 className="text-xs font-bold text-slate-100 uppercase tracking-wider flex items-center gap-1.5">
          <Clock className="w-4 h-4 text-emerald-400" />
          <span>Closed Positions History ({closedPositions.length})</span>
        </h4>

        {closedPositions.length === 0 ? (
          <div className="p-5 rounded-xl bg-slate-900/60 border border-slate-800 text-center text-xs text-slate-400">
            No closed paper positions recorded yet.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-slate-800">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-900 text-slate-400 border-b border-slate-800 uppercase text-[10px]">
                  <th className="py-2 px-2.5">Symbol &amp; Signal ID</th>
                  <th className="py-2 px-2.5">Strategy</th>
                  <th className="py-2 px-2.5">Entry</th>
                  <th className="py-2 px-2.5">Exit</th>
                  <th className="py-2 px-2.5">Quantity</th>
                  <th className="py-2 px-2.5">Exit Reason</th>
                  <th className="py-2 px-2.5">Realized P&amp;L</th>
                  <th className="py-2 px-2.5">Duration</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {closedPositions.map((pos) => (
                  <tr key={pos.tradeId} className="hover:bg-slate-900/50">
                    <td className="py-2 px-2.5 font-mono">
                      <div className="font-bold text-slate-100">{pos.symbol}</div>
                      <div className="text-[10px] text-slate-400">
                        Sig: {pos.originatingSignalId}
                      </div>
                    </td>
                    <td className="py-2 px-2.5 font-mono text-slate-300">
                      {pos.strategy}
                    </td>
                    <td className="py-2 px-2.5 font-mono">{fmtInr(pos.entryPrice)}</td>
                    <td className="py-2 px-2.5 font-mono">{fmtInr(pos.exitPrice)}</td>
                    <td className="py-2 px-2.5 font-mono">{pos.quantity}</td>
                    <td className="py-2 px-2.5 font-mono">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold border ${
                          pos.exitReason === "TARGET_HIT"
                            ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/40"
                            : pos.exitReason === "STOP_LOSS_HIT"
                            ? "bg-rose-500/20 text-rose-300 border-rose-500/40"
                            : "bg-slate-800 text-slate-300 border-slate-700"
                        }`}
                      >
                        {pos.exitReason ?? "CLOSED"}
                      </span>
                    </td>
                    <td
                      className={`py-2 px-2.5 font-mono font-bold ${
                        (pos.realizedPnlInr ?? 0) >= 0
                          ? "text-emerald-300"
                          : "text-rose-300"
                      }`}
                    >
                      {fmtInr(pos.realizedPnlInr)} ({fmtPct(pos.realizedPnlPct)})
                    </td>
                    <td className="py-2 px-2.5 font-mono text-slate-300">
                      {fmtDuration(pos.durationSeconds)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* SECTION 5: DEDUPLICATED OPERATIONAL ALERTS HISTORY */}
      <div className="p-4 rounded-2xl bg-[#0d1322] border border-slate-800 space-y-3">
        <h4 className="text-xs font-bold text-slate-100 uppercase tracking-wider flex items-center gap-1.5">
          <Bell className="w-4 h-4 text-amber-400" />
          <span>System Operational Alerts History ({alerts.length})</span>
        </h4>

        {alerts.length === 0 ? (
          <div className="p-4 rounded-xl bg-slate-900/60 border border-slate-800 text-center text-xs text-slate-400">
            No operational alerts triggered.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-slate-800">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-900 text-slate-400 border-b border-slate-800 uppercase text-[10px]">
                  <th className="py-2 px-2.5">Alert Type</th>
                  <th className="py-2 px-2.5">Severity</th>
                  <th className="py-2 px-2.5">Symbol / Trade</th>
                  <th className="py-2 px-2.5">Message</th>
                  <th className="py-2 px-2.5">Occurrences</th>
                  <th className="py-2 px-2.5">Timestamp</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {alerts.slice(0, 25).map((al) => (
                  <tr key={al.alertId} className="hover:bg-slate-900/50">
                    <td className="py-2 px-2.5 font-mono font-bold text-slate-200">
                      {al.alertType}
                    </td>
                    <td className="py-2 px-2.5 font-mono">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                          al.severity === "CRITICAL"
                            ? "bg-rose-500/20 text-rose-300 border border-rose-500/40"
                            : al.severity === "WARNING"
                            ? "bg-amber-500/20 text-amber-300 border border-amber-500/40"
                            : "bg-cyan-500/15 text-cyan-300 border border-cyan-500/30"
                        }`}
                      >
                        {al.severity}
                      </span>
                    </td>
                    <td className="py-2 px-2.5 font-mono text-slate-300">
                      {al.symbol ?? "SYSTEM"}{" "}
                      {al.tradeId ? `(${al.tradeId.slice(0, 14)})` : ""}
                    </td>
                    <td className="py-2 px-2.5 text-slate-200">{al.message}</td>
                    <td className="py-2 px-2.5 font-mono text-center">
                      {al.occurrencesCount}x
                    </td>
                    <td className="py-2 px-2.5 font-mono text-slate-400">
                      {al.lastOccurredAtIso.slice(0, 19)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Phase 14 — Advanced Risk Management, Emergency Kill Switch & Capital Protection Dashboard */}
      <RiskEmergencyControlDashboard />

      {/* Phase 15 — Automated Breakout Paper Trading Engine Dashboard */}
      <AutomatedBreakoutPaperDashboard />

      {/* Phase 18 — Paper Trading Performance Validation & Edge Verification Dashboard */}
      <PaperTradingPerformanceValidationDashboard />
    </div>
  );
}
