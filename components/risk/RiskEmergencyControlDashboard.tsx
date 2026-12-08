"use client";

import React, { useEffect, useState } from "react";
import {
  Activity,
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  FileText,
  Lock,
  Play,
  Power,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  StopCircle,
} from "lucide-react";
import {
  PHASE14_BROKER_EXECUTION_ENABLED,
  PHASE14_HARD_DAILY_LOSS_LIMIT_INR,
  PHASE14_HARD_DAILY_PROFIT_TARGET_INR,
  PHASE14_HARD_MAX_CONSECUTIVE_LOSSES,
  PHASE14_HARD_MAX_TRADES_PER_DAY,
  PHASE14_LIVE_TRADING_ENABLED,
  type DashboardRiskStatusBadge,
  type Phase14RiskControlSnapshot,
  type WatchdogComponentHealth,
} from "../../lib/risk/centralizedRiskTypes";
import { dashboardDataStore } from "../../lib/stores/dashboardDataStore";

function fmtInr(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  return `₹${v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function RiskStatusBadge({ status }: { status: DashboardRiskStatusBadge }) {
  switch (status) {
    case "NORMAL":
      return (
        <span className="px-2.5 py-0.5 rounded-full text-[10px] font-mono font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 flex items-center gap-1">
          <ShieldCheck className="w-3 h-3" />
          NORMAL
        </span>
      );
    case "WARNING":
      return (
        <span className="px-2.5 py-0.5 rounded-full text-[10px] font-mono font-bold bg-amber-500/20 text-amber-300 border border-amber-500/40 flex items-center gap-1">
          <AlertTriangle className="w-3 h-3" />
          WARNING
        </span>
      );
    case "LOCKED":
      return (
        <span className="px-2.5 py-0.5 rounded-full text-[10px] font-mono font-bold bg-rose-500/20 text-rose-300 border border-rose-500/40 flex items-center gap-1">
          <Lock className="w-3 h-3" />
          LOCKED
        </span>
      );
    case "CRITICAL":
      return (
        <span className="px-2.5 py-0.5 rounded-full text-[10px] font-mono font-bold bg-rose-600/30 text-rose-200 border border-rose-500 flex items-center gap-1">
          <AlertOctagon className="w-3 h-3" />
          CRITICAL
        </span>
      );
  }
}

function WatchdogPill({
  label,
  health,
}: {
  label: string;
  health: WatchdogComponentHealth;
}) {
  return (
    <div className="p-2 rounded-xl bg-slate-900/80 border border-slate-800 flex items-center justify-between text-xs">
      <span className="text-[11px] text-slate-300">{label}</span>
      <span
        className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold ${health === "HEALTHY"
          ? "bg-emerald-500/15 text-emerald-300"
          : health === "WARNING"
            ? "bg-amber-500/20 text-amber-300"
            : "bg-rose-500/20 text-rose-300"
          }`}
      >
        {health}
      </span>
    </div>
  );
}

const DEFAULT_PHASE14_SNAPSHOT: Phase14RiskControlSnapshot = {
  version: "PHASE14_CENTRALIZED_RISK_V1",
  generatedAtIso: "2026-11-28T10:15:00.000Z",
  riskLockState: "RISK_NORMAL",
  dashboardRiskStatus: "NORMAL",
  riskStateReason:
    "All daily, per-trade, and portfolio risk guardrails are within normal limits.",
  settings: {
    dailyMaxLossInr: Math.abs(PHASE14_HARD_DAILY_LOSS_LIMIT_INR),
    dailyProfitTargetInr: PHASE14_HARD_DAILY_PROFIT_TARGET_INR,
    maxTradesPerDay: PHASE14_HARD_MAX_TRADES_PER_DAY,
    maxConsecutiveLosses: PHASE14_HARD_MAX_CONSECUTIVE_LOSSES,
    maxRiskPerTradeInr: 2500,
    maxRiskPerTradePct: 1.0,
    maxTotalOpenPositionRiskInr: null,
    maxTotalOpenPositionRiskPct: null,
    maxPortfolioExposureInr: 300000,
    maxPortfolioExposurePct: 60.0,
    maxSimultaneousPositions: null,
    maxSectorExposureInr: 150000,
    maxSectorExposurePct: 30.0,
    maxSingleSymbolExposureInr: 100000,
    maxSingleSymbolExposurePct: 20.0,
    maxDataAgeSeconds: 300,
    updatedAtIso: "2026-11-28T10:15:00.000Z",
    updatedBy: "SYSTEM_SAFE_DEFAULTS",
  },
  killSwitch: {
    state: "ARMED",
    isActive: false,
    autoEntryProcessingEnabled: true,
    entriesStoppedManually: false,
    manualStopReason: null,
    activeTrigger: null,
    triggerHistory: [],
    resetHistory: [],
    stateTransitions: [],
    pendingIntentsCancelledCount: 0,
  },
  capitalProtection: {
    startingPaperCapitalInr: 500000,
    currentCashInr: 500000,
    currentEquityInr: 500000,
    openPositionExposureInr: 0,
    openPositionExposurePct: 0,
    realizedPnlInr: 0,
    unrealizedPnlInr: 0,
    totalDailyPnlInr: 0,
    dailyRealizedPnlInr: 0,
    dailyLossRemainingInr: 5000,
    dailyProfitTargetProgressPct: 0,
    peakEquityInr: 500000,
    currentDrawdownInr: 0,
    currentDrawdownPct: 0,
    maxDrawdownInr: 0,
    maxDrawdownPct: 0,
    riskAtStopInr: 0,
    riskAtStopPct: 0,
    availableCapitalInr: 500000,
    openPositionsCount: 0,
    tradesCountToday: 0,
    consecutiveLosses: 0,
    exposureBySector: {},
    exposureBySymbol: {},
  },
  watchdog: {
    overallWatchdogHealth: "HEALTHY",
    failClosedActive: false,
    paperEngineHealth: "HEALTHY",
    scannerHealth: "HEALTHY",
    marketDataHealth: "HEALTHY",
    apiHealth: "HEALTHY",
    persistenceHealth: "HEALTHY",
    positionReconciliationHealth: "HEALTHY",
    riskControllerHealth: "HEALTHY",
    killSwitchHealth: "HEALTHY",
    consecutiveApiErrors: 0,
    unresolvedCriticalErrors: [],
    detectedIssues: [],
    lastCheckedAtIso: "2026-11-28T10:15:00.000Z",
  },
  anomalies: [],
  auditLog: [],
  safetyInvariants: {
    liveTradingEnabled: PHASE14_LIVE_TRADING_ENABLED,
    brokerExecutionEnabled: PHASE14_BROKER_EXECUTION_ENABLED,
    realBrokerOrdersCount: 0,
    autoKillSwitchResetAllowed: false,
    failClosedOnRiskFailure: true,
  },
};

export function RiskEmergencyControlDashboard({
  initialSnapshot,
}: {
  initialSnapshot?: Phase14RiskControlSnapshot;
}) {
  const cachedEntry = !initialSnapshot
    ? dashboardDataStore.getModuleEntry<Phase14RiskControlSnapshot>(
        "riskEmergencyControl"
      )
    : null;
  const [snapshot, setSnapshot] = useState<Phase14RiskControlSnapshot>(
    initialSnapshot ?? cachedEntry?.data ?? DEFAULT_PHASE14_SNAPSHOT
  );
  const [loading, setLoading] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(cachedEntry?.error ?? null);

  // Kill Switch Reset Form
  const [resetReason, setResetReason] = useState<string>("");
  const [reviewedTriggerReason, setReviewedTriggerReason] =
    useState<boolean>(false);
  const [explicitResetConfirmed, setExplicitResetConfirmed] =
    useState<boolean>(false);

  const fetchSnapshot = async () => {
    setLoading(true);
    setError(null);
    try {
      const { authenticatedFetch } = await import(
        "../../lib/auth/authenticatedFetch"
      );
      const res = await authenticatedFetch("/api/risk/control", {
        cache: "no-store",
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        throw new Error(json.error ?? "Failed to load Phase 14 Risk Control");
      }
      if (json.snapshot) {
        const nextSnap = json.snapshot as Phase14RiskControlSnapshot;
        setSnapshot(nextSnap);
        if (!initialSnapshot) {
          dashboardDataStore.setModuleData("riskEmergencyControl", nextSnap);
        }
      }
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : "Failed to fetch risk control state";
      setError(msg);
      if (!initialSnapshot) {
        dashboardDataStore.setModuleError("riskEmergencyControl", msg);
      }
    } finally {
      setLoading(false);
    }
  };

  // Manual-only mode: risk snapshot loads only on explicit user action (no automatic mount/focus/tab fetch).

  const sendControlAction = async (payload: Record<string, unknown>) => {
    setLoading(true);
    setError(null);
    setFeedback(null);
    try {
      const { authenticatedFetch } = await import(
        "../../lib/auth/authenticatedFetch"
      );
      const res = await authenticatedFetch("/api/risk/control", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        throw new Error(json.error ?? "Risk control command rejected");
      }
      if (json.snapshot) {
        setSnapshot(json.snapshot as Phase14RiskControlSnapshot);
      }
      setFeedback(`Action ${String(payload.action)} applied on backend.`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Action failed");
    } finally {
      setLoading(false);
    }
  };

  const { capitalProtection: cap, killSwitch: ks, watchdog, settings } = snapshot;

  return (
    <div
      data-testid="phase14-risk-emergency-dashboard"
      className="space-y-4 border-t border-slate-800 pt-4"
    >
      {/* Top Banner */}
      <div className="p-4 rounded-2xl bg-[#0d1322] border border-rose-500/30 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <ShieldAlert className="w-4 h-4 text-rose-400" />
              <h3 className="text-sm font-bold text-slate-100">
                Phase 14 — Advanced Risk Management, Emergency Kill Switch &amp; Capital Protection
              </h3>
              <RiskStatusBadge status={snapshot.dashboardRiskStatus} />
              <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-slate-800 text-cyan-300 border border-slate-700">
                STATE: {snapshot.riskLockState}
              </span>
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold border ${ks.isActive
                  ? "bg-rose-500/25 text-rose-200 border-rose-500"
                  : "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                  }`}
              >
                KILL SWITCH: {ks.state}
              </span>
            </div>
            <p className="text-xs text-slate-300">{snapshot.riskStateReason}</p>
          </div>

          <button
            type="button"
            onClick={() => void fetchSnapshot()}
            disabled={loading}
            className="px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs text-slate-200 flex items-center gap-1.5 cursor-pointer self-start"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            <span>Sync Risk Engine</span>
          </button>
        </div>

        {error && (
          <div className="p-2.5 rounded-xl bg-rose-500/15 border border-rose-500/40 text-xs text-rose-200 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}
        {feedback && (
          <div className="p-2.5 rounded-xl bg-emerald-500/15 border border-emerald-500/40 text-xs text-emerald-200 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{feedback}</span>
          </div>
        )}
      </div>

      {/* SECTION 1: RISK OVERVIEW & CAPITAL PROTECTION */}
      <div className="p-4 rounded-2xl bg-[#0d1322] border border-slate-800 space-y-3">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <h4 className="text-xs font-bold text-slate-100 uppercase tracking-wider flex items-center gap-1.5">
            <Activity className="w-4 h-4 text-cyan-400" />
            <span>Risk Overview &amp; Real-Time Capital Protection</span>
          </h4>
          <span className="text-[10px] font-mono text-slate-400">
            Hard Daily Limits: Max Loss ₹{settings.dailyMaxLossInr.toLocaleString("en-IN")} ·
            Profit Target ₹{settings.dailyProfitTargetInr.toLocaleString("en-IN")} · Max Trades{" "}
            {settings.maxTradesPerDay}/day · Max Consecutive Losses{" "}
            {settings.maxConsecutiveLosses}
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5 text-xs">
          <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
            <div className="text-[10px] text-slate-400">Daily P&amp;L (Realized / Total)</div>
            <div
              className={`text-sm font-bold font-mono ${cap.dailyRealizedPnlInr >= 0 ? "text-emerald-300" : "text-rose-300"
                }`}
            >
              {fmtInr(cap.dailyRealizedPnlInr)} / {fmtInr(cap.totalDailyPnlInr)}
            </div>
          </div>

          <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
            <div className="text-[10px] text-slate-400">Daily Loss Remaining</div>
            <div className="text-sm font-bold font-mono text-amber-300">
              {fmtInr(cap.dailyLossRemainingInr)} / ₹5,000.00
            </div>
          </div>

          <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
            <div className="text-[10px] text-slate-400">Daily Profit Target Progress</div>
            <div className="text-sm font-bold font-mono text-emerald-300">
              {cap.dailyProfitTargetProgressPct}% (Target ₹1,000.00)
            </div>
          </div>

          <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
            <div className="text-[10px] text-slate-400">Open-Position Risk (Risk-at-Stop)</div>
            <div className="text-sm font-bold font-mono text-rose-300">
              {fmtInr(cap.riskAtStopInr)} ({cap.riskAtStopPct}%)
            </div>
            <div className="text-[10px] text-slate-500 font-mono">
              Limit: {settings.maxTotalOpenPositionRiskInr !== null ? fmtInr(settings.maxTotalOpenPositionRiskInr) : "Unlimited"}
            </div>
          </div>

          <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
            <div className="text-[10px] text-slate-400">Portfolio Exposure</div>
            <div className="text-sm font-bold font-mono text-cyan-300">
              {fmtInr(cap.openPositionExposureInr)} ({cap.openPositionExposurePct}%)
            </div>
            <div className="text-[10px] text-slate-500 font-mono">
              Limit: {fmtInr(settings.maxPortfolioExposureInr)}
            </div>
          </div>

          <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
            <div className="text-[10px] text-slate-400">Available Capital / Cash</div>
            <div className="text-sm font-bold font-mono text-slate-100">
              {fmtInr(cap.availableCapitalInr)}
            </div>
          </div>

          <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
            <div className="text-[10px] text-slate-400">Peak Equity / Current Equity</div>
            <div className="text-sm font-bold font-mono text-slate-200">
              {fmtInr(cap.peakEquityInr)} / {fmtInr(cap.currentEquityInr)}
            </div>
          </div>

          <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
            <div className="text-[10px] text-slate-400">Drawdown (Current / Max)</div>
            <div className="text-sm font-bold font-mono text-rose-300">
              {fmtInr(cap.currentDrawdownInr)} ({cap.currentDrawdownPct}%) / Max{" "}
              {cap.maxDrawdownPct}%
            </div>
          </div>

          <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
            <div className="text-[10px] text-slate-400">Consecutive Losses</div>
            <div className="text-sm font-bold font-mono text-amber-300">
              {cap.consecutiveLosses} / {settings.maxConsecutiveLosses}
            </div>
          </div>

          <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
            <div className="text-[10px] text-slate-400">Trades Today / Open Positions</div>
            <div className="text-sm font-bold font-mono text-cyan-300">
              {cap.tradesCountToday} / {settings.maxTradesPerDay} Trades ·{" "}
              {cap.openPositionsCount} / {settings.maxSimultaneousPositions ?? "Unlimited"} Open
            </div>
          </div>
        </div>
      </div>

      {/* SECTION 2: EMERGENCY CONTROLS & KILL SWITCH SECURITY */}
      <div className="p-4 rounded-2xl bg-[#0d1322] border border-slate-800 space-y-3">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <h4 className="text-xs font-bold text-rose-300 uppercase tracking-wider flex items-center gap-1.5">
            <Power className="w-4 h-4 text-rose-400" />
            <span>Emergency Controls &amp; Kill Switch Reset Security</span>
          </h4>
          <span className="text-[10px] font-mono text-slate-400">
            STOP NEW ENTRIES never auto-closes open positions · Kill Switch never auto-resets
          </span>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <button
            type="button"
            onClick={() =>
              void sendControlAction({
                action: "STOP_NEW_ENTRIES",
                reason: "Operator activated STOP NEW ENTRIES from Manual Control Panel",
              })
            }
            disabled={loading || ks.entriesStoppedManually}
            className="px-3.5 py-2 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-200 text-xs font-bold font-mono flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <StopCircle className="w-3.5 h-3.5" />
            <span>STOP NEW ENTRIES</span>
          </button>

          <button
            type="button"
            onClick={() =>
              void sendControlAction({
                action: "RESUME_ENTRIES",
                reason: "Operator clicked RESUME ENTRIES",
              })
            }
            disabled={loading || !ks.entriesStoppedManually || ks.isActive}
            className="px-3.5 py-2 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-200 text-xs font-bold font-mono flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <Play className="w-3.5 h-3.5" />
            <span>RESUME ENTRIES</span>
          </button>

          <button
            type="button"
            onClick={() =>
              void sendControlAction({
                action: "TRIGGER_KILL_SWITCH",
                source: "MANUAL_EMERGENCY_BUTTON",
                reason: "Operator triggered Emergency Kill Switch from Control Panel",
              })
            }
            disabled={loading || ks.isActive}
            className="px-3.5 py-2 rounded-xl bg-rose-600/30 hover:bg-rose-600/40 border border-rose-500 text-rose-200 text-xs font-bold font-mono flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <AlertOctagon className="w-3.5 h-3.5" />
            <span>TRIGGER KILL SWITCH</span>
          </button>

          {ks.isActive && !ks.activeTrigger?.acknowledged && (
            <button
              type="button"
              onClick={() =>
                void sendControlAction({
                  action: "ACKNOWLEDGE_KILL_SWITCH",
                  reason: "Operator acknowledged Kill Switch trigger reason",
                })
              }
              disabled={loading}
              className="px-3.5 py-2 rounded-xl bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-500/40 text-cyan-200 text-xs font-bold font-mono cursor-pointer"
            >
              ACKNOWLEDGE KILL SWITCH
            </button>
          )}
        </div>

        {/* Kill Switch Reset Security Box */}
        <div className="p-3 rounded-xl bg-slate-900/90 border border-slate-800 space-y-2.5 text-xs">
          <div className="font-bold text-slate-200 flex items-center justify-between flex-wrap gap-2">
            <span>RESET KILL SWITCH (Requires Manual Verification &amp; Reason)</span>
            <span className="font-mono text-[11px] text-amber-300">
              Current State: {ks.state}
              {ks.activeTrigger ? ` · Trigger: ${ks.activeTrigger.source}` : ""}
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 items-center">
            <input
              type="text"
              value={resetReason}
              onChange={(e) => setResetReason(e.target.value)}
              placeholder="Enter reset reason (min 5 chars)..."
              className="px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs text-slate-100 font-mono"
            />
            <div className="flex flex-col gap-1 text-[11px] text-slate-300">
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={reviewedTriggerReason}
                  onChange={(e) => setReviewedTriggerReason(e.target.checked)}
                />
                <span>I have reviewed the trigger reason &amp; positions</span>
              </label>
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={explicitResetConfirmed}
                  onChange={(e) => setExplicitResetConfirmed(e.target.checked)}
                />
                <span>Confirm manual Kill Switch reset to ARMED</span>
              </label>
            </div>
            <button
              type="button"
              onClick={() =>
                void sendControlAction({
                  action: "RESET_KILL_SWITCH",
                  resetReason,
                  reviewedTriggerReason,
                  explicitConfirmation: explicitResetConfirmed,
                })
              }
              disabled={loading || !ks.isActive}
              className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-100 text-xs font-bold font-mono cursor-pointer disabled:opacity-40"
            >
              RESET KILL SWITCH
            </button>
          </div>
        </div>
      </div>

      {/* SECTION 3: SYSTEM HEALTH WATCHDOG */}
      <div className="p-4 rounded-2xl bg-[#0d1322] border border-slate-800 space-y-3">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <h4 className="text-xs font-bold text-slate-100 uppercase tracking-wider flex items-center gap-1.5">
            <Sliders className="w-4 h-4 text-cyan-400" />
            <span>System Health Watchdog (Fail-Closed Protection)</span>
          </h4>
          <span
            className={`text-[10px] px-2 py-0.5 rounded font-mono font-bold ${watchdog.failClosedActive
              ? "bg-rose-500/20 text-rose-300 border border-rose-500/40"
              : "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
              }`}
          >
            FAIL-CLOSED: {watchdog.failClosedActive ? "ACTIVE (ENTRIES BLOCKED)" : "STANDBY"}
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2">
          <WatchdogPill label="Paper Engine" health={watchdog.paperEngineHealth} />
          <WatchdogPill label="Scanner" health={watchdog.scannerHealth} />
          <WatchdogPill label="Market Data" health={watchdog.marketDataHealth} />
          <WatchdogPill label="API Health" health={watchdog.apiHealth} />
          <WatchdogPill label="Persistence" health={watchdog.persistenceHealth} />
          <WatchdogPill
            label="Reconciliation"
            health={watchdog.positionReconciliationHealth}
          />
          <WatchdogPill
            label="Risk Controller"
            health={watchdog.riskControllerHealth}
          />
          <WatchdogPill label="Kill Switch" health={watchdog.killSwitchHealth} />
        </div>
      </div>

      {/* SECTION 4: IMMUTABLE RISK AUDIT LOG */}
      <div className="p-4 rounded-2xl bg-[#0d1322] border border-slate-800 space-y-3">
        <h4 className="text-xs font-bold text-slate-100 uppercase tracking-wider flex items-center gap-1.5">
          <FileText className="w-4 h-4 text-indigo-400" />
          <span>Immutable Risk-Event Audit Log ({snapshot.auditLog.length})</span>
        </h4>

        {snapshot.auditLog.length === 0 ? (
          <div className="p-4 rounded-xl bg-slate-900/60 border border-slate-800 text-center text-xs text-slate-400">
            No risk events recorded yet.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-slate-800">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-900 text-slate-400 border-b border-slate-800 uppercase text-[10px]">
                  <th className="py-2 px-2.5">Event ID</th>
                  <th className="py-2 px-2.5">Event Type</th>
                  <th className="py-2 px-2.5">Severity</th>
                  <th className="py-2 px-2.5">Symbol / Signal</th>
                  <th className="py-2 px-2.5">Reason</th>
                  <th className="py-2 px-2.5">State Transition</th>
                  <th className="py-2 px-2.5">Timestamp</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {snapshot.auditLog.slice(0, 20).map((ev) => (
                  <tr key={ev.eventId} className="hover:bg-slate-900/50">
                    <td className="py-2 px-2.5 font-mono text-[11px] text-slate-300">
                      {ev.eventId}
                    </td>
                    <td className="py-2 px-2.5 font-mono font-bold text-slate-100">
                      {ev.eventType}
                    </td>
                    <td className="py-2 px-2.5 font-mono">
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${ev.severity === "CRITICAL"
                          ? "bg-rose-500/20 text-rose-300"
                          : ev.severity === "WARNING"
                            ? "bg-amber-500/20 text-amber-300"
                            : "bg-cyan-500/15 text-cyan-300"
                          }`}
                      >
                        {ev.severity}
                      </span>
                    </td>
                    <td className="py-2 px-2.5 font-mono text-slate-300">
                      {ev.symbol ?? "SYSTEM"}{" "}
                      {ev.relatedSignalId ? `(${ev.relatedSignalId})` : ""}
                    </td>
                    <td className="py-2 px-2.5 text-slate-200">{ev.reason}</td>
                    <td className="py-2 px-2.5 font-mono text-[10px] text-slate-400">
                      {ev.previousState} → {ev.newState}
                    </td>
                    <td className="py-2 px-2.5 font-mono text-slate-400">
                      {ev.timestampIso.slice(0, 19)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

