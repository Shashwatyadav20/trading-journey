"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertOctagon,
  Briefcase,
  CheckCircle2,
  Clock,
  Lock,
  PlusCircle,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  TrendingDown,
  TrendingUp,
  X,
  XCircle,
} from "lucide-react";
import {
  PHASE15_BROKER_EXECUTION,
  PHASE15_FAIL_CLOSED_ON_RISK_FAILURE,
  PHASE15_LIVE_TRADING,
  PHASE15_PAPER_TRADING_ONLY,
  PHASE15_REAL_BROKER_ORDERS,
  PHASE22_INITIAL_CAPITAL_ALLOCATION_INR,
  PHASE22_MAX_STOCK_CAPITAL_ALLOCATION_INR,
  PHASE22_OPTIONAL_AVERAGING_CAPITAL_INR,
  type Phase15AutomatedPaperSnapshot,
  type Phase15ClosedTradeJournalRecord,
  type Phase15EnrichedOpenPosition,
  type Phase22CanonicalDeskExitReason,
} from "../../lib/paper/automatedBreakoutPaperTypes";

export type Phase22PaperStockFilter =
  | "ALL"
  | "OPEN"
  | "CLOSED"
  | "PROFIT"
  | "LOSS"
  | "SL HIT"
  | "TP HIT";

export interface Phase22ScannerMonitoringStatus {
  autoPaperTradeEnabled: boolean;
  patternDetectionEnabled: boolean;
  breakoutMonitoringEnabled: boolean;
  entriesPaused: boolean;
  killSwitchActive: boolean;
  killSwitchState: string;
}

function fmtInr(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "—";
  const abs = Math.abs(val);
  const formatted = abs.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return val < 0 ? `-₹${formatted}` : `₹${formatted}`;
}

function fmtSignedInr(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "—";
  if (val === 0) return "₹0.00";
  const abs = Math.abs(val).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return val > 0 ? `+₹${abs}` : `-₹${abs}`;
}

function fmtSignedPct(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "—";
  if (val === 0) return "0.00%";
  return `${val > 0 ? "+" : ""}${val.toFixed(2)}%`;
}

function fmtDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  return iso.replace("T", " ").slice(0, 19);
}

function pnlTextColor(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val) || val === 0) {
    return "text-slate-200";
  }
  return val > 0 ? "text-emerald-400" : "text-rose-400";
}

export function resolveCanonicalDeskExitReason(
  journal: Pick<
    Phase15ClosedTradeJournalRecord,
    "exitReason" | "canonicalExitReasonLabel"
  >
): Phase22CanonicalDeskExitReason {
  if (journal.canonicalExitReasonLabel) {
    return journal.canonicalExitReasonLabel;
  }
  const upper = (journal.exitReason || "").toUpperCase();
  if (
    upper.includes("TARGET") ||
    upper.includes("TAKE_PROFIT") ||
    upper.includes("TAKE PROFIT") ||
    upper.includes("TP_HIT")
  ) {
    return "TAKE PROFIT";
  }
  if (
    upper.includes("STOP") ||
    upper.includes("SL_HIT") ||
    upper.includes("TRAILING_STOP")
  ) {
    return "STOP LOSS";
  }
  if (
    upper.includes("KILL_SWITCH") ||
    upper.includes("RISK") ||
    upper.includes("LIQUIDATION")
  ) {
    return "RISK EXIT";
  }
  return "MANUAL EXIT";
}

function ExitReasonBadge({
  reason,
}: {
  reason: Phase22CanonicalDeskExitReason;
}) {
  switch (reason) {
    case "TAKE PROFIT":
      return (
        <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
          TAKE PROFIT
        </span>
      );
    case "STOP LOSS":
      return (
        <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-rose-500/20 text-rose-300 border border-rose-500/40">
          STOP LOSS
        </span>
      );
    case "RISK EXIT":
      return (
        <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-amber-500/20 text-amber-300 border border-amber-500/40">
          RISK EXIT
        </span>
      );
    case "MANUAL EXIT":
      return (
        <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-slate-800 text-slate-300 border border-slate-700">
          MANUAL EXIT
        </span>
      );
  }
}

const DEFAULT_EMPTY_DESK_SNAPSHOT: Phase15AutomatedPaperSnapshot = {
  version: "PHASE15_AUTO_BREAKOUT_PAPER_V1",
  generatedAtIso: "2026-11-28T09:15:00.000Z",
  autoPaperTradingEnabled: false,
  entriesPaused: false,
  scannerStatus: "STOPPED",
  lastScanTimeIso: null,
  nextScanTimeIso: null,
  killSwitchState: "ARMED",
  killSwitchActive: false,
  riskLockState: "RISK_NORMAL",
  dashboardRiskStatus: "NORMAL",
  activeBreakoutSignals: [],
  openPaperPositions: [],
  tradeHistory: [],
  lifecycleEvents: [],
  performance: {
    startingCapitalInr: 500_000,
    accountBalanceInr: 500_000,
    currentEquityInr: 500_000,
    availableCapitalInr: 500_000,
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
    peakEquityInr: 500_000,
    currentDrawdownInr: 0,
    currentDrawdownPct: 0,
    maxDrawdownInr: 0,
    maxDrawdownPct: 0,
    equityCurve: [],
  },
  safetyInvariants: {
    liveTrading: PHASE15_LIVE_TRADING,
    brokerExecution: PHASE15_BROKER_EXECUTION,
    realBrokerOrders: PHASE15_REAL_BROKER_ORDERS,
    paperTradingOnly: PHASE15_PAPER_TRADING_ONLY,
    failClosedOnRiskFailure: PHASE15_FAIL_CLOSED_ON_RISK_FAILURE,
  },
};

const STOCK_FILTER_BUTTONS: Phase22PaperStockFilter[] = [
  "ALL",
  "OPEN",
  "CLOSED",
  "PROFIT",
  "LOSS",
  "SL HIT",
  "TP HIT",
];

export function DedicatedPaperTradingDeskView({
  initialSnapshot,
  initialScannerControls,
  initialFilter = "ALL",
}: {
  initialSnapshot?: Phase15AutomatedPaperSnapshot;
  initialScannerControls?: Partial<Phase22ScannerMonitoringStatus>;
  initialFilter?: Phase22PaperStockFilter;
}) {
  const [snapshot, setSnapshot] = useState<Phase15AutomatedPaperSnapshot>(
    initialSnapshot ?? DEFAULT_EMPTY_DESK_SNAPSHOT
  );
  const [scannerControls, setScannerControls] =
    useState<Phase22ScannerMonitoringStatus>({
      autoPaperTradeEnabled:
        initialScannerControls?.autoPaperTradeEnabled ??
        initialSnapshot?.autoPaperTradingEnabled ??
        false,
      patternDetectionEnabled:
        initialScannerControls?.patternDetectionEnabled ?? true,
      breakoutMonitoringEnabled:
        initialScannerControls?.breakoutMonitoringEnabled ?? true,
      entriesPaused:
        initialScannerControls?.entriesPaused ??
        initialSnapshot?.entriesPaused ??
        false,
      killSwitchActive:
        initialScannerControls?.killSwitchActive ??
        initialSnapshot?.killSwitchActive ??
        false,
      killSwitchState:
        initialScannerControls?.killSwitchState ??
        initialSnapshot?.killSwitchState ??
        "ARMED",
    });

  const [loading, setLoading] = useState<boolean>(!initialSnapshot);
  const [actionLoading, setActionLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [activeFilter, setActiveFilter] =
    useState<Phase22PaperStockFilter>(initialFilter);
  const [symbolSearch, setSymbolSearch] = useState<string>("");

  const [selectedTrade, setSelectedTrade] = useState<
    | { kind: "OPEN"; trade: Phase15EnrichedOpenPosition }
    | { kind: "CLOSED"; trade: Phase15ClosedTradeJournalRecord }
    | null
  >(() => {
    if (initialSnapshot && initialSnapshot.openPaperPositions.length > 0) {
      return { kind: "OPEN", trade: initialSnapshot.openPaperPositions[0] };
    }
    if (initialSnapshot && initialSnapshot.tradeHistory.length > 0) {
      return { kind: "CLOSED", trade: initialSnapshot.tradeHistory[0] };
    }
    return null;
  });

  const fetchPaperDeskSnapshot = async () => {
    setLoading(true);
    setError(null);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    try {
      const res = await fetch("/api/paper/auto-breakout", {
        cache: "no-store",
        signal: controller.signal,
      });
      let json: {
        ok?: boolean;
        error?: string;
        snapshot?: Phase15AutomatedPaperSnapshot;
        scannerControls?: Phase22ScannerMonitoringStatus;
      } | null = null;
      try {
        json = (await res.json()) as {
          ok?: boolean;
          error?: string;
          snapshot?: Phase15AutomatedPaperSnapshot;
          scannerControls?: Phase22ScannerMonitoringStatus;
        };
      } catch {
        json = null;
      }
      if (!res.ok || !json?.ok || !json.snapshot) {
        throw new Error(
          json?.error ??
            `Failed to load Paper Trading Desk snapshot (HTTP ${res.status})`
        );
      }
      setSnapshot(json.snapshot);
      if (json.scannerControls) {
        setScannerControls(json.scannerControls);
      } else {
        setScannerControls((prev) => ({
          ...prev,
          autoPaperTradeEnabled: json.snapshot!.autoPaperTradingEnabled,
          entriesPaused: json.snapshot!.entriesPaused,
          killSwitchActive: json.snapshot!.killSwitchActive,
          killSwitchState: json.snapshot!.killSwitchState,
        }));
      }

      if (selectedTrade) {
        if (selectedTrade.kind === "OPEN") {
          const refreshedOpen = json.snapshot.openPaperPositions.find(
            (p) => p.tradeId === selectedTrade.trade.tradeId
          );
          if (refreshedOpen) {
            setSelectedTrade({ kind: "OPEN", trade: refreshedOpen });
          } else {
            const movedToClosed = json.snapshot.tradeHistory.find(
              (c) => c.tradeId === selectedTrade.trade.tradeId
            );
            if (movedToClosed) {
              setSelectedTrade({ kind: "CLOSED", trade: movedToClosed });
            }
          }
        } else {
          const refreshedClosed = json.snapshot.tradeHistory.find(
            (c) => c.tradeId === selectedTrade.trade.tradeId
          );
          if (refreshedClosed) {
            setSelectedTrade({ kind: "CLOSED", trade: refreshedClosed });
          }
        }
      } else if (json.snapshot.openPaperPositions.length > 0) {
        setSelectedTrade({
          kind: "OPEN",
          trade: json.snapshot.openPaperPositions[0],
        });
      } else if (json.snapshot.tradeHistory.length > 0) {
        setSelectedTrade({
          kind: "CLOSED",
          trade: json.snapshot.tradeHistory[0],
        });
      }
    } catch (err: unknown) {
      const msg =
        err instanceof Error && err.name === "AbortError"
          ? "Paper Trading Desk request timed out. Click Refresh to retry."
          : err instanceof Error
          ? err.message
          : "Failed to load Paper Trading Desk data";
      setError(msg);
    } finally {
      clearTimeout(timer);
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!initialSnapshot) {
      void fetchPaperDeskSnapshot();
    }
  }, [initialSnapshot]);

  const handleAverageOpenPosition = async (pos: Phase15EnrichedOpenPosition) => {
    setActionLoading(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/paper/auto-breakout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "AVERAGE_OPEN_POSITION",
          tradeId: pos.tradeId,
          currentMarketPrice: pos.currentMarketPrice,
          additionalAllocationCapInr: PHASE22_OPTIONAL_AVERAGING_CAPITAL_INR,
        }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        averaged?: boolean;
        rejectionReason?: string;
        error?: string;
        snapshot?: Phase15AutomatedPaperSnapshot;
        openPosition?: Phase15EnrichedOpenPosition;
      };
      if (json.snapshot) {
        setSnapshot(json.snapshot);
      }
      if (!res.ok || !json.ok || !json.averaged) {
        throw new Error(
          json.rejectionReason ??
            json.error ??
            "Averaging action rejected by risk validation."
        );
      }
      if (json.openPosition) {
        setSelectedTrade({ kind: "OPEN", trade: json.openPosition });
        setNotice(
          `Averaged ${pos.symbol}: Added ₹${json.openPosition.averagedCapitalInr.toLocaleString(
            "en-IN"
          )} · New Average Entry: ${fmtInr(
            json.openPosition.averageEntryPrice
          )} · Total Qty: ${json.openPosition.totalQuantity} · Total Invested: ${fmtInr(
            json.openPosition.totalInvestedInr
          )}.`
        );
      }
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : "Failed to average open paper position"
      );
    } finally {
      setActionLoading(false);
    }
  };

  const handleToggleAutoPaperTrading = async () => {
    setActionLoading(true);
    setError(null);
    setNotice(null);
    const currentlyOn =
      snapshot.autoPaperTradingEnabled || scannerControls.autoPaperTradeEnabled;
    try {
      const res = await fetch("/api/paper/auto-breakout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: currentlyOn
            ? "STOP_AUTO_PAPER_TRADING"
            : "START_AUTO_PAPER_TRADING",
        }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        error?: string;
        snapshot?: Phase15AutomatedPaperSnapshot;
        scannerControls?: Phase22ScannerMonitoringStatus;
      };
      if (!res.ok || !json.ok || !json.snapshot) {
        throw new Error(
          json.error ?? "Failed to update Auto Paper Trading state"
        );
      }
      setSnapshot(json.snapshot);
      if (json.scannerControls) {
        setScannerControls(json.scannerControls);
      }
      setNotice(
        `Auto Paper Trading is now ${
          json.snapshot.autoPaperTradingEnabled ? "ON" : "OFF"
        }.`
      );
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : "Failed to toggle Auto Paper Trading"
      );
    } finally {
      setActionLoading(false);
    }
  };

  const handleClosePositionManually = async (
    pos: Phase15EnrichedOpenPosition
  ) => {
    setActionLoading(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/paper/auto-breakout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "CLOSE_POSITION_MANUALLY",
          tradeId: pos.tradeId,
          exitPrice: pos.currentMarketPrice,
          reason: "Manual exit from Dedicated Paper Trading Desk",
        }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        error?: string;
        journal?: Phase15ClosedTradeJournalRecord;
        snapshot?: Phase15AutomatedPaperSnapshot;
      };
      if (!res.ok || !json.ok || !json.snapshot) {
        throw new Error(
          json.error ?? "Failed to close paper position manually"
        );
      }
      setSnapshot(json.snapshot);
      if (json.journal) {
        setSelectedTrade({ kind: "CLOSED", trade: json.journal });
        setNotice(
          `Closed ${pos.symbol} paper position at ${fmtInr(
            json.journal.exitPrice
          )} [MANUAL EXIT] · Realized P&L: ${fmtSignedInr(
            json.journal.realizedPnlInr
          )}.`
        );
      }
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : "Failed to close paper position"
      );
    } finally {
      setActionLoading(false);
    }
  };

  const filteredOpenPositions = useMemo(() => {
    if (
      activeFilter === "CLOSED" ||
      activeFilter === "SL HIT" ||
      activeFilter === "TP HIT"
    ) {
      return [];
    }
    const q = symbolSearch.trim().toLowerCase();
    return snapshot.openPaperPositions.filter((pos) => {
      if (
        q &&
        !pos.symbol.toLowerCase().includes(q) &&
        !pos.companyName.toLowerCase().includes(q)
      ) {
        return false;
      }
      if (activeFilter === "PROFIT") {
        return pos.unrealizedPnlInr > 0;
      }
      if (activeFilter === "LOSS") {
        return pos.unrealizedPnlInr < 0;
      }
      return true;
    });
  }, [snapshot.openPaperPositions, activeFilter, symbolSearch]);

  const filteredClosedTrades = useMemo(() => {
    if (activeFilter === "OPEN") {
      return [];
    }
    const q = symbolSearch.trim().toLowerCase();
    return snapshot.tradeHistory.filter((tr) => {
      if (
        q &&
        !tr.symbol.toLowerCase().includes(q) &&
        !tr.companyName.toLowerCase().includes(q)
      ) {
        return false;
      }
      const canonicalReason = resolveCanonicalDeskExitReason(tr);
      if (activeFilter === "PROFIT") {
        return tr.realizedPnlInr > 0;
      }
      if (activeFilter === "LOSS") {
        return tr.realizedPnlInr < 0;
      }
      if (activeFilter === "SL HIT") {
        return canonicalReason === "STOP LOSS";
      }
      if (activeFilter === "TP HIT") {
        return canonicalReason === "TAKE PROFIT";
      }
      return true;
    });
  }, [snapshot.tradeHistory, activeFilter, symbolSearch]);

  const { performance } = snapshot;
  const showOpenSection =
    activeFilter === "ALL" ||
    activeFilter === "OPEN" ||
    activeFilter === "PROFIT" ||
    activeFilter === "LOSS";
  const showClosedSection =
    activeFilter === "ALL" ||
    activeFilter === "CLOSED" ||
    activeFilter === "PROFIT" ||
    activeFilter === "LOSS" ||
    activeFilter === "SL HIT" ||
    activeFilter === "TP HIT";

  return (
    <div
      className="space-y-5 font-mono text-slate-100"
      data-testid="phase22-dedicated-paper-trading-desk"
    >
      {/* Top Terminal Header & Compact Automatic Paper Trading Status (Section 1 & 8) */}
      <div className="p-4 rounded-2xl bg-[#0d1322] border border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 flex-wrap">
            <Briefcase className="w-4 h-4 text-cyan-400" />
            <h1 className="text-base font-bold text-white tracking-wide uppercase">
              Dedicated Paper Trading Desk
            </h1>
            <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
              PAPER TRADING ONLY
            </span>
            <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-slate-800 text-slate-300 border border-slate-700 flex items-center gap-1">
              <Lock className="w-3 h-3 text-rose-400" />
              <span>LIVE_TRADING=false · BROKER_EXECUTION=false</span>
            </span>
          </div>
          <p className="text-xs text-slate-400">
            Initial Allocation: ₹1,00,000 per stock · Optional Manual Averaging: +₹50,000 · Maximum Per-Stock Allocation: ₹1,50,000 · Mandatory SL &amp; TP Enforced.
          </p>
        </div>

        {/* Section 8 — Compact Automatic Paper Trading Status Indicators */}
        <div
          className="flex flex-wrap items-center gap-2 text-[11px]"
          data-testid="phase22-auto-paper-status-strip"
        >
          <button
            type="button"
            disabled={actionLoading}
            onClick={() => void handleToggleAutoPaperTrading()}
            data-testid="phase22-auto-paper-toggle-btn"
            className={`px-2.5 py-1 rounded-lg border font-bold cursor-pointer disabled:opacity-50 ${
              snapshot.autoPaperTradingEnabled ||
              scannerControls.autoPaperTradeEnabled
                ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/40"
                : "bg-slate-900 text-amber-300 border-amber-500/30"
            }`}
          >
            Auto Paper Trading:{" "}
            {snapshot.autoPaperTradingEnabled ||
            scannerControls.autoPaperTradeEnabled
              ? "ON"
              : "OFF"}
          </button>

          <span
            className={`px-2.5 py-1 rounded-lg border font-bold ${
              scannerControls.patternDetectionEnabled
                ? "bg-cyan-500/15 text-cyan-300 border-cyan-500/30"
                : "bg-slate-900 text-slate-400 border-slate-800"
            }`}
          >
            Pattern Monitoring:{" "}
            {scannerControls.patternDetectionEnabled ? "ON" : "OFF"}
          </span>

          <span
            className={`px-2.5 py-1 rounded-lg border font-bold ${
              scannerControls.breakoutMonitoringEnabled
                ? "bg-cyan-500/15 text-cyan-300 border-cyan-500/30"
                : "bg-slate-900 text-slate-400 border-slate-800"
            }`}
          >
            Breakout Monitoring:{" "}
            {scannerControls.breakoutMonitoringEnabled ? "ON" : "OFF"}
          </span>

          <span
            className={`px-2.5 py-1 rounded-lg border font-bold ${
              snapshot.killSwitchActive
                ? "bg-rose-500/20 text-rose-300 border-rose-500/40"
                : "bg-slate-900 text-emerald-300 border-slate-800"
            }`}
          >
            Kill Switch:{" "}
            {snapshot.killSwitchActive
              ? `ACTIVE (${snapshot.killSwitchState})`
              : snapshot.killSwitchState}
          </span>

          {/* Phase 23 Section 6 — Telegram Alert Delivery Status Indicator */}
          <div
            data-testid="phase23-telegram-status-indicator"
            className={`px-2.5 py-1 rounded-lg border flex flex-wrap items-center gap-2 ${
              snapshot.telegramStatus?.status === "CONNECTED"
                ? "bg-emerald-500/10 text-emerald-300 border-emerald-500/30"
                : "bg-slate-900 text-slate-300 border-slate-800"
            }`}
          >
            <span className="font-bold">
              Telegram Alerts:{" "}
              {snapshot.telegramStatus?.status ?? "DISCONNECTED"}
            </span>
            <span className="text-[10px] text-slate-400">
              Last alert delivery:{" "}
              {snapshot.telegramStatus?.lastAlertDeliveredAtIso
                ? fmtDateTime(snapshot.telegramStatus.lastAlertDeliveredAtIso)
                : "None"}
            </span>
            {snapshot.telegramStatus?.lastDeliveryError && (
              <span
                data-testid="phase23-telegram-last-error"
                className="text-[10px] text-amber-300 bg-amber-500/10 border border-amber-500/30 px-1.5 py-0.5 rounded"
              >
                Last delivery error: {snapshot.telegramStatus.lastDeliveryError}
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={() => void fetchPaperDeskSnapshot()}
            disabled={loading}
            className="px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 flex items-center gap-1 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3 h-3 ${loading ? "animate-spin" : ""}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Section 2 & 6 — Compact Portfolio Overview & P&L Presentation Cards (8 Cards, 100% Backend Data) */}
      <div
        className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2.5"
        data-testid="phase22-portfolio-overview-cards"
      >
        <div className="p-3 rounded-xl bg-[#0d1322] border border-slate-800">
          <div className="text-[10px] text-slate-400 uppercase">
            Starting Balance
          </div>
          <div className="text-sm font-bold text-slate-100 mt-1">
            {fmtInr(performance.startingCapitalInr)}
          </div>
          <div className="text-[10px] text-slate-500">
            Avail: {fmtInr(performance.availableCapitalInr)}
          </div>
        </div>

        <div className="p-3 rounded-xl bg-[#0d1322] border border-slate-800">
          <div className="text-[10px] text-slate-400 uppercase">
            Current Equity
          </div>
          <div className="text-sm font-bold text-slate-100 mt-1">
            {fmtInr(performance.currentEquityInr)}
          </div>
          <div className="text-[10px] text-slate-500">
            Invested: {fmtInr(performance.allocatedCapitalInr)}
          </div>
        </div>

        <div className="p-3 rounded-xl bg-[#0d1322] border border-slate-800">
          <div className="text-[10px] text-slate-400 uppercase">
            Total Realized P&amp;L
          </div>
          <div
            className={`text-sm font-bold mt-1 ${pnlTextColor(
              performance.realizedPnlInr
            )}`}
          >
            {fmtSignedInr(performance.realizedPnlInr)}
          </div>
          <div className="text-[10px] text-slate-500">
            Today&apos;s P&amp;L:{" "}
            <span className={pnlTextColor(performance.totalDailyPnlInr)}>
              {fmtSignedInr(performance.totalDailyPnlInr)}
            </span>
          </div>
        </div>

        <div className="p-3 rounded-xl bg-[#0d1322] border border-slate-800">
          <div className="text-[10px] text-slate-400 uppercase">
            Unrealized P&amp;L
          </div>
          <div
            className={`text-sm font-bold mt-1 ${pnlTextColor(
              performance.unrealizedPnlInr
            )}`}
          >
            {fmtSignedInr(performance.unrealizedPnlInr)}
          </div>
          <div className="text-[10px] text-slate-500">
            Open Risk: {fmtInr(performance.openRiskAtStopInr)}
          </div>
        </div>

        <div className="p-3 rounded-xl bg-[#0d1322] border border-slate-800">
          <div className="text-[10px] text-slate-400 uppercase">
            Total P&amp;L (Overall)
          </div>
          <div
            className={`text-sm font-bold mt-1 ${pnlTextColor(
              performance.overallPaperAccountPnlInr
            )}`}
          >
            {fmtSignedInr(performance.overallPaperAccountPnlInr)}
          </div>
          <div
            className={`text-[10px] ${pnlTextColor(
              performance.overallPaperAccountPnlPct
            )}`}
          >
            {fmtSignedPct(performance.overallPaperAccountPnlPct)}
          </div>
        </div>

        <div className="p-3 rounded-xl bg-[#0d1322] border border-slate-800">
          <div className="text-[10px] text-slate-400 uppercase">
            Open Positions
          </div>
          <div className="text-sm font-bold text-slate-100 mt-1">
            {performance.openPositionsCount}
          </div>
          <div className="text-[10px] text-slate-500">
            ₹1L Init / ₹1.5L Max
          </div>
        </div>

        <div className="p-3 rounded-xl bg-[#0d1322] border border-slate-800">
          <div className="text-[10px] text-slate-400 uppercase">
            Total Closed Trades
          </div>
          <div className="text-sm font-bold text-slate-100 mt-1">
            {performance.totalClosedTradesCount}
          </div>
          <div className="text-[10px] text-slate-400">
            <span className="text-emerald-400">
              {performance.winningTradesCount}W
            </span>{" "}
            /{" "}
            <span className="text-rose-400">
              {performance.losingTradesCount}L
            </span>
          </div>
        </div>

        <div className="p-3 rounded-xl bg-[#0d1322] border border-slate-800">
          <div className="text-[10px] text-slate-400 uppercase">Win Rate</div>
          <div
            className={`text-sm font-bold mt-1 ${
              performance.totalClosedTradesCount === 0
                ? "text-slate-200"
                : performance.winRatePct >= 50
                ? "text-emerald-400"
                : "text-rose-400"
            }`}
          >
            {performance.winRatePct.toFixed(1)}%
          </div>
          <div className="text-[10px] text-slate-500">
            PF: {performance.profitFactor.toFixed(2)}
          </div>
        </div>
      </div>

      {/* Feedback Banner */}
      {error && (
        <div
          className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-200 text-xs flex items-center justify-between gap-2"
          data-testid="phase22-desk-error"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            className="text-rose-300 font-bold cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {notice && (
        <div
          className="p-3 rounded-xl bg-emerald-500/15 border border-emerald-500/40 text-emerald-200 text-xs flex items-center justify-between gap-2"
          data-testid="phase22-desk-notice"
        >
          <span>{notice}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-emerald-300 font-bold cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Section 3 — Stock Filters Only & Symbol Search */}
      <div
        className="p-3 rounded-xl bg-[#0d1322] border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        data-testid="phase22-stock-filters-bar"
      >
        <div className="flex flex-wrap items-center gap-1.5">
          {STOCK_FILTER_BUTTONS.map((filterKey) => {
            const isSelected = activeFilter === filterKey;
            return (
              <button
                key={filterKey}
                type="button"
                onClick={() => setActiveFilter(filterKey)}
                data-testid={`phase22-filter-${filterKey
                  .toLowerCase()
                  .replace(/\s+/g, "-")}`}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition cursor-pointer ${
                  isSelected
                    ? "bg-cyan-500/20 text-cyan-300 border-cyan-500/40"
                    : "bg-slate-900 text-slate-400 border-slate-800 hover:text-slate-200"
                }`}
              >
                {filterKey}
              </button>
            );
          })}
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={symbolSearch}
            onChange={(e) => setSymbolSearch(e.target.value)}
            placeholder="Search stock symbol..."
            aria-label="Search stock symbol"
            data-testid="phase22-symbol-search-input"
            className="w-full pl-8 pr-3 py-1.5 rounded-xl bg-slate-900 border border-slate-700 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-cyan-500"
          />
        </div>
      </div>

      {/* Main Content Layout: Left 8 Cols (Open Positions & Closed Trades Tables) + Right 4 Cols (Compact Trade Details Panel) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-8 space-y-5">
          {/* Section 4 — Open Positions Table */}
          {showOpenSection && (
            <section
              className="p-4 rounded-2xl bg-[#0d1322] border border-slate-800 space-y-3"
              data-testid="phase22-open-positions-section"
            >
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-bold text-slate-100 uppercase tracking-wider flex items-center gap-1.5">
                  <Activity className="w-4 h-4 text-emerald-400" />
                  <span>Open Paper Positions ({filteredOpenPositions.length})</span>
                </h2>
                <span className="text-[10px] text-slate-400">
                  Initial: ₹1,00,000 · Optional Add: +₹50,000 · Max Cap: ₹1,50,000
                </span>
              </div>

              {filteredOpenPositions.length === 0 ? (
                <div className="p-6 rounded-xl bg-slate-900/50 border border-slate-800/80 text-center text-xs text-slate-400">
                  No open paper positions match the selected filter.
                </div>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-slate-800">
                  <table className="w-full text-left border-collapse text-[11px]">
                    <thead>
                      <tr className="bg-slate-900 text-slate-400 border-b border-slate-800 uppercase text-[10px]">
                        <th className="py-2.5 px-2.5">Stock Symbol</th>
                        <th className="py-2.5 px-2.5">Entry Date/Time</th>
                        <th className="py-2.5 px-2.5">Orig / Avg Entry</th>
                        <th className="py-2.5 px-2.5">Current Price</th>
                        <th className="py-2.5 px-2.5">Quantity</th>
                        <th className="py-2.5 px-2.5">
                          Invested (Init / Avg / Total)
                        </th>
                        <th className="py-2.5 px-2.5">Stop Loss</th>
                        <th className="py-2.5 px-2.5">Take Profit</th>
                        <th className="py-2.5 px-2.5">Unrealized P&amp;L</th>
                        <th className="py-2.5 px-2.5">P&amp;L %</th>
                        <th className="py-2.5 px-2.5 text-right">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70">
                      {filteredOpenPositions.map((pos) => {
                        const isSelected =
                          selectedTrade?.kind === "OPEN" &&
                          selectedTrade.trade.tradeId === pos.tradeId;
                        const origEntry =
                          pos.originalEntryPrice ?? pos.entryPrice;
                        const avgEntry =
                          pos.averageEntryPrice ?? pos.entryPrice;
                        const initInv =
                          pos.initialInvestedInr ?? pos.allocatedCapitalInr;
                        const avgCap = pos.averagedCapitalInr ?? 0;
                        const totalInv =
                          pos.totalInvestedInr ?? pos.allocatedCapitalInr;
                        const totalQty = pos.totalQuantity ?? pos.quantity;

                        return (
                          <tr
                            key={pos.tradeId}
                            onClick={() =>
                              setSelectedTrade({ kind: "OPEN", trade: pos })
                            }
                            data-testid={`phase22-open-row-${pos.symbol}`}
                            className={`cursor-pointer transition ${
                              isSelected
                                ? "bg-cyan-500/10"
                                : "hover:bg-slate-900/60"
                            }`}
                          >
                            <td className="py-2.5 px-2.5">
                              <div className="font-bold text-slate-100">
                                {pos.symbol}
                              </div>
                              <div className="text-[10px] text-slate-400 truncate max-w-[120px]">
                                {pos.companyName}
                              </div>
                            </td>
                            <td className="py-2.5 px-2.5 text-slate-300">
                              {fmtDateTime(pos.openedAtIso)}
                            </td>
                            <td className="py-2.5 px-2.5">
                              <div className="text-slate-100 font-bold">
                                Avg: {fmtInr(avgEntry)}
                              </div>
                              <div className="text-[10px] text-slate-400">
                                Orig: {fmtInr(origEntry)}
                              </div>
                            </td>
                            <td className="py-2.5 px-2.5 font-bold text-slate-100">
                              {fmtInr(pos.currentMarketPrice)}
                            </td>
                            <td className="py-2.5 px-2.5 font-bold text-slate-200">
                              <div>{totalQty}</div>
                              {(pos.averagingCount ?? 0) > 0 && (
                                <div className="text-[9px] text-cyan-300">
                                  Init {pos.originalQuantity} +{" "}
                                  {totalQty - (pos.originalQuantity ?? totalQty)}
                                </div>
                              )}
                            </td>
                            <td className="py-2.5 px-2.5">
                              <div className="font-bold text-slate-100">
                                {fmtInr(totalInv)}{" "}
                                <span className="text-[9px] text-slate-400">
                                  / ₹1.5L
                                </span>
                              </div>
                              <div className="text-[9px] text-slate-400">
                                Init: {fmtInr(initInv)} · Avg: {fmtInr(avgCap)}
                              </div>
                            </td>
                            <td className="py-2.5 px-2.5 text-rose-300 font-bold">
                              {fmtInr(pos.stopLossPrice)}
                            </td>
                            <td className="py-2.5 px-2.5 text-emerald-300 font-bold">
                              {fmtInr(pos.targetPrice)}
                            </td>
                            <td
                              className={`py-2.5 px-2.5 font-bold ${pnlTextColor(
                                pos.unrealizedPnlInr
                              )}`}
                            >
                              {fmtSignedInr(pos.unrealizedPnlInr)}
                            </td>
                            <td
                              className={`py-2.5 px-2.5 font-bold ${pnlTextColor(
                                pos.unrealizedPnlPct
                              )}`}
                            >
                              {fmtSignedPct(pos.unrealizedPnlPct)}
                            </td>
                            <td className="py-2.5 px-2.5 text-right">
                              <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
                                OPEN
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}

          {/* Section 5 — Closed Trades Table */}
          {showClosedSection && (
            <section
              className="p-4 rounded-2xl bg-[#0d1322] border border-slate-800 space-y-3"
              data-testid="phase22-closed-trades-section"
            >
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-bold text-slate-100 uppercase tracking-wider flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 text-cyan-400" />
                  <span>Closed Paper Trades ({filteredClosedTrades.length})</span>
                </h2>
                <span className="text-[10px] text-slate-400">
                  Exit Reasons: TAKE PROFIT · STOP LOSS · MANUAL EXIT · RISK EXIT
                </span>
              </div>

              {filteredClosedTrades.length === 0 ? (
                <div className="p-6 rounded-xl bg-slate-900/50 border border-slate-800/80 text-center text-xs text-slate-400">
                  No closed paper trades match the selected filter.
                </div>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-slate-800">
                  <table className="w-full text-left border-collapse text-[11px]">
                    <thead>
                      <tr className="bg-slate-900 text-slate-400 border-b border-slate-800 uppercase text-[10px]">
                        <th className="py-2.5 px-2.5">Stock</th>
                        <th className="py-2.5 px-2.5">Entry Date</th>
                        <th className="py-2.5 px-2.5">Entry Price</th>
                        <th className="py-2.5 px-2.5">Exit Date</th>
                        <th className="py-2.5 px-2.5">Exit Price</th>
                        <th className="py-2.5 px-2.5">Quantity</th>
                        <th className="py-2.5 px-2.5">Stop Loss</th>
                        <th className="py-2.5 px-2.5">Take Profit</th>
                        <th className="py-2.5 px-2.5">Realized P&amp;L</th>
                        <th className="py-2.5 px-2.5">P&amp;L %</th>
                        <th className="py-2.5 px-2.5">Exit Reason</th>
                        <th className="py-2.5 px-2.5 text-right">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70">
                      {filteredClosedTrades.map((tr) => {
                        const isSelected =
                          selectedTrade?.kind === "CLOSED" &&
                          selectedTrade.trade.tradeId === tr.tradeId;
                        const canonicalReason =
                          resolveCanonicalDeskExitReason(tr);

                        return (
                          <tr
                            key={tr.tradeId}
                            onClick={() =>
                              setSelectedTrade({ kind: "CLOSED", trade: tr })
                            }
                            data-testid={`phase22-closed-row-${tr.symbol}`}
                            className={`cursor-pointer transition ${
                              isSelected
                                ? "bg-cyan-500/10"
                                : "hover:bg-slate-900/60"
                            }`}
                          >
                            <td className="py-2.5 px-2.5">
                              <div className="font-bold text-slate-100">
                                {tr.symbol}
                              </div>
                              <div className="text-[10px] text-slate-400 truncate max-w-[120px]">
                                {tr.companyName}
                              </div>
                            </td>
                            <td className="py-2.5 px-2.5 text-slate-300">
                              {fmtDateTime(tr.openedAtIso)}
                            </td>
                            <td className="py-2.5 px-2.5 font-bold text-slate-200">
                              {fmtInr(tr.entryPrice)}
                            </td>
                            <td className="py-2.5 px-2.5 text-slate-300">
                              {fmtDateTime(tr.closedAtIso)}
                            </td>
                            <td className="py-2.5 px-2.5 font-bold text-slate-100">
                              {fmtInr(tr.exitPrice)}
                            </td>
                            <td className="py-2.5 px-2.5 text-slate-200">
                              {tr.quantity}
                            </td>
                            <td className="py-2.5 px-2.5 text-rose-300">
                              {fmtInr(tr.stopLossPrice)}
                            </td>
                            <td className="py-2.5 px-2.5 text-emerald-300">
                              {fmtInr(tr.targetPrice)}
                            </td>
                            <td
                              className={`py-2.5 px-2.5 font-bold ${pnlTextColor(
                                tr.realizedPnlInr
                              )}`}
                            >
                              {fmtSignedInr(tr.realizedPnlInr)}
                            </td>
                            <td
                              className={`py-2.5 px-2.5 font-bold ${pnlTextColor(
                                tr.realizedPnlPct
                              )}`}
                            >
                              {fmtSignedPct(tr.realizedPnlPct)}
                            </td>
                            <td className="py-2.5 px-2.5">
                              <ExitReasonBadge reason={canonicalReason} />
                            </td>
                            <td className="py-2.5 px-2.5 text-right">
                              <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-slate-800 text-slate-300 border border-slate-700">
                                CLOSED
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}
        </div>

        {/* Section 9 & Additional Requirement — Compact Trade Details & Optional Averaging Panel */}
        <div
          className="lg:col-span-4 p-4 rounded-2xl bg-[#0d1322] border border-slate-800 space-y-4 self-start"
          data-testid="phase22-trade-details-panel"
        >
          <div className="flex items-center justify-between pb-2 border-b border-slate-800">
            <h2 className="text-xs font-bold text-slate-100 uppercase tracking-wider">
              Paper Trade Execution Details
            </h2>
            {selectedTrade && (
              <button
                type="button"
                onClick={() => setSelectedTrade(null)}
                className="text-slate-400 hover:text-slate-200 cursor-pointer"
                aria-label="Close trade detail panel"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          {!selectedTrade ? (
            <div className="p-6 text-center text-xs text-slate-400">
              Select any open position or closed trade row to view its capital allocation, SL/TP, P&amp;L, timestamps, and optional ₹50,000 averaging controls.
            </div>
          ) : selectedTrade.kind === "OPEN" ? (
            (() => {
              const pos = selectedTrade.trade;
              const origEntry = pos.originalEntryPrice ?? pos.entryPrice;
              const avgEntry = pos.averageEntryPrice ?? pos.entryPrice;
              const origQty = pos.originalQuantity ?? pos.quantity;
              const totalQty = pos.totalQuantity ?? pos.quantity;
              const initInv =
                pos.initialInvestedInr ?? round2Local(origEntry * origQty);
              const avgCap = pos.averagedCapitalInr ?? 0;
              const totalInv =
                pos.totalInvestedInr ?? pos.allocatedCapitalInr;
              const remAlloc =
                pos.remainingAllocationInr ??
                Math.max(
                  0,
                  PHASE22_MAX_STOCK_CAPITAL_ALLOCATION_INR - totalInv
                );
              const marketVal =
                pos.currentMarketValueInr ??
                round2Local(pos.currentMarketPrice * totalQty);

              return (
                <div className="space-y-3 text-xs">
                  {/* Symbol & Status */}
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-base font-bold text-white">
                        {pos.symbol}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {pos.companyName} · {pos.tradeId}
                      </div>
                    </div>
                    <span className="px-2.5 py-0.5 rounded text-[10px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
                      OPEN POSITION
                    </span>
                  </div>

                  {/* Capital Allocation Breakdown (Initial ₹1L / Averaged ₹0 or ₹50k / Max ₹1.5L) */}
                  <div
                    className="p-3 rounded-xl bg-slate-950/80 border border-slate-800 space-y-1.5 text-[11px]"
                    data-testid="phase22-capital-allocation-box"
                  >
                    <div className="font-bold text-cyan-300 uppercase text-[10px]">
                      Stock Capital Allocation &amp; Averaging
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      <div>
                        <span className="text-slate-400">Initial Target:</span>{" "}
                        <strong className="text-slate-100">
                          {fmtInr(PHASE22_INITIAL_CAPITAL_ALLOCATION_INR)}
                        </strong>
                      </div>
                      <div>
                        <span className="text-slate-400">Max Allocation:</span>{" "}
                        <strong className="text-slate-100">
                          {fmtInr(PHASE22_MAX_STOCK_CAPITAL_ALLOCATION_INR)}
                        </strong>
                      </div>
                      <div>
                        <span className="text-slate-400">Initial Invested:</span>{" "}
                        <strong className="text-slate-100">
                          {fmtInr(initInv)}
                        </strong>
                      </div>
                      <div>
                        <span className="text-slate-400">
                          Averaged Capital:
                        </span>{" "}
                        <strong className="text-cyan-300">
                          {fmtInr(avgCap)}
                        </strong>
                      </div>
                      <div>
                        <span className="text-slate-400">Total Invested:</span>{" "}
                        <strong className="text-white">{fmtInr(totalInv)}</strong>
                      </div>
                      <div>
                        <span className="text-slate-400">
                          Remaining Cap:
                        </span>{" "}
                        <strong className="text-amber-300">
                          {fmtInr(remAlloc)}
                        </strong>
                      </div>
                    </div>
                  </div>

                  {/* Price, Quantity, SL/TP & Unrealized P&L */}
                  <div className="p-3 rounded-xl bg-slate-950/80 border border-slate-800 grid grid-cols-2 gap-2 text-[11px]">
                    <div>
                      <div className="text-slate-400">Original Entry Price</div>
                      <div className="font-bold text-slate-100">
                        {fmtInr(origEntry)} ({origQty} sh)
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-400">Average Entry Price</div>
                      <div className="font-bold text-cyan-300">
                        {fmtInr(avgEntry)} ({totalQty} sh)
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-400">Current Price</div>
                      <div className="font-bold text-white">
                        {fmtInr(pos.currentMarketPrice)}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-400">Current Market Value</div>
                      <div className="font-bold text-slate-100">
                        {fmtInr(marketVal)}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-400">Mandatory Stop Loss</div>
                      <div className="font-bold text-rose-300">
                        {fmtInr(pos.stopLossPrice)}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-400">Take Profit Target</div>
                      <div className="font-bold text-emerald-300">
                        {fmtInr(pos.targetPrice)}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-400">Unrealized P&amp;L</div>
                      <div
                        className={`font-bold ${pnlTextColor(
                          pos.unrealizedPnlInr
                        )}`}
                      >
                        {fmtSignedInr(pos.unrealizedPnlInr)}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-400">Unrealized P&amp;L %</div>
                      <div
                        className={`font-bold ${pnlTextColor(
                          pos.unrealizedPnlPct
                        )}`}
                      >
                        {fmtSignedPct(pos.unrealizedPnlPct)}
                      </div>
                    </div>
                  </div>

                  {/* Timestamps */}
                  <div className="p-2.5 rounded-xl bg-slate-950/60 border border-slate-800/80 text-[10px] text-slate-400 space-y-1">
                    <div>
                      Entry Timestamp:{" "}
                      <span className="text-slate-200">
                        {fmtDateTime(pos.openedAtIso)}
                      </span>
                    </div>
                    <div>
                      Last Price Update:{" "}
                      <span className="text-slate-200">
                        {fmtDateTime(pos.lastUpdatedIso)} ({pos.dataFreshness})
                      </span>
                    </div>
                  </div>

                  {/* Averaging Transaction History (if averaged) */}
                  {(pos.averagingHistory ?? []).length > 0 && (
                    <div
                      className="p-3 rounded-xl bg-slate-950/80 border border-cyan-500/30 space-y-1.5 text-[10px]"
                      data-testid="phase22-averaging-history-list"
                    >
                      <div className="font-bold text-cyan-300 uppercase">
                        Averaging Transaction Audit History
                      </div>
                      {pos.averagingHistory.map((tx) => (
                        <div
                          key={tx.transactionId}
                          className="p-2 rounded bg-slate-900 border border-slate-800 space-y-0.5"
                        >
                          <div className="font-bold text-slate-100">
                            +{tx.addedQuantity} shares @ {fmtInr(tx.addedPrice)}{" "}
                            ({fmtInr(tx.addedInvestedInr)})
                          </div>
                          <div className="text-slate-400">
                            Prev Entry {fmtInr(tx.previousEntryPrice)} (
                            {tx.previousQuantity} sh) → New Avg{" "}
                            {fmtInr(tx.newAverageEntryPrice)} (
                            {tx.newTotalQuantity} sh)
                          </div>
                          <div className="text-slate-500">
                            TS: {fmtDateTime(tx.timestampIso)} · SL Preserved:{" "}
                            {fmtInr(tx.stopLossPricePreserved)}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Optional Averaging Action ("AVERAGE / ADD ₹50,000") & Manual Close */}
                  <div className="space-y-2 pt-1">
                    <button
                      type="button"
                      disabled={actionLoading || pos.canAverage === false}
                      onClick={() => void handleAverageOpenPosition(pos)}
                      data-testid="phase22-average-add-50k-btn"
                      className="w-full py-2 px-3 rounded-xl text-xs font-bold bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-200 border border-cyan-500/40 flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      <PlusCircle className="w-3.5 h-3.5" />
                      <span>AVERAGE / ADD ₹50,000</span>
                    </button>

                    {pos.canAverage === false && pos.averagingBlockReason && (
                      <div
                        className="text-[10px] text-amber-300 text-center"
                        data-testid="phase22-averaging-block-reason"
                      >
                        Averaging Unavailable: {pos.averagingBlockReason}
                      </div>
                    )}

                    <button
                      type="button"
                      disabled={actionLoading}
                      onClick={() => void handleClosePositionManually(pos)}
                      data-testid="phase22-close-position-btn"
                      className="w-full py-2 px-3 rounded-xl text-xs font-bold bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-40"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      <span>Close Position Manually</span>
                    </button>
                  </div>
                </div>
              );
            })()
          ) : (
            (() => {
              const tr = selectedTrade.trade;
              const canonicalReason = resolveCanonicalDeskExitReason(tr);
              const origEntry = tr.originalEntryPrice ?? tr.entryPrice;
              const avgEntry = tr.averageEntryPrice ?? tr.entryPrice;
              const initInv = tr.initialInvestedInr ?? tr.allocatedCapitalInr;
              const avgCap = tr.averagedCapitalInr ?? 0;
              const totalInv = tr.totalInvestedInr ?? tr.allocatedCapitalInr;

              return (
                <div className="space-y-3 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-base font-bold text-white">
                        {tr.symbol}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {tr.companyName} · {tr.tradeId}
                      </div>
                    </div>
                    <ExitReasonBadge reason={canonicalReason} />
                  </div>

                  <div className="p-3 rounded-xl bg-slate-950/80 border border-slate-800 grid grid-cols-2 gap-2 text-[11px]">
                    <div>
                      <div className="text-slate-400">Original Entry Price</div>
                      <div className="font-bold text-slate-200">
                        {fmtInr(origEntry)}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-400">Average Entry Price</div>
                      <div className="font-bold text-slate-100">
                        {fmtInr(avgEntry)}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-400">Exit Price</div>
                      <div className="font-bold text-white">
                        {fmtInr(tr.exitPrice)}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-400">Total Quantity</div>
                      <div className="font-bold text-slate-100">
                        {tr.quantity} shares
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-400">Stop Loss (SL)</div>
                      <div className="font-bold text-rose-300">
                        {fmtInr(tr.stopLossPrice)}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-400">Take Profit (TP)</div>
                      <div className="font-bold text-emerald-300">
                        {fmtInr(tr.targetPrice)}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-400">Initial / Avg Capital</div>
                      <div className="font-bold text-slate-200">
                        {fmtInr(initInv)} / {fmtInr(avgCap)}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-400">Total Invested</div>
                      <div className="font-bold text-slate-100">
                        {fmtInr(totalInv)}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-400">Realized P&amp;L</div>
                      <div
                        className={`font-bold ${pnlTextColor(
                          tr.realizedPnlInr
                        )}`}
                      >
                        {fmtSignedInr(tr.realizedPnlInr)}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-400">Realized P&amp;L %</div>
                      <div
                        className={`font-bold ${pnlTextColor(
                          tr.realizedPnlPct
                        )}`}
                      >
                        {fmtSignedPct(tr.realizedPnlPct)}
                      </div>
                    </div>
                  </div>

                  <div className="p-2.5 rounded-xl bg-slate-950/60 border border-slate-800/80 text-[10px] text-slate-400 space-y-1">
                    <div>
                      Entry Timestamp:{" "}
                      <span className="text-slate-200">
                        {fmtDateTime(tr.openedAtIso)}
                      </span>
                    </div>
                    <div>
                      Exit Timestamp:{" "}
                      <span className="text-slate-200">
                        {fmtDateTime(tr.closedAtIso)}
                      </span>
                    </div>
                    <div>
                      Exit Reason:{" "}
                      <span className="text-slate-200 font-bold">
                        {canonicalReason} ({tr.exitReason})
                      </span>
                    </div>
                  </div>
                </div>
              );
            })()
          )}
        </div>
      </div>
    </div>
  );
}

function round2Local(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}

export default DedicatedPaperTradingDeskView;

