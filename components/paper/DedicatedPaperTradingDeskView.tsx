"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  AlertOctagon,
  Briefcase,
  CheckCircle2,
  Clock,
  Lock,
  PlusCircle,
  Radio,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  TrendingDown,
  TrendingUp,
  WifiOff,
  X,
  XCircle,
} from "lucide-react";
import { normalizeNseSymbol } from "../../lib/market/canonicalPriceTypes";
import {
  PaperTradeLivePriceChart,
  type PaperChartPricePoint,
} from "./PaperTradeLivePriceChart";
import {
  PaperTradeDetailsModal,
  type PaperModalTradeSelection,
} from "./PaperTradeDetailsModal";

import {
  authenticatedFetch,
  ApiClientError,
} from "../../lib/auth/authenticatedFetch";

function isNseRegularMarketHoursIST(nowMs = Date.now()): boolean {
  const ist = new Date(nowMs + 5.5 * 60 * 60 * 1000);
  const dow = ist.getUTCDay();
  if (dow === 0 || dow === 6) return false;
  const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  return mins >= 9 * 60 + 15 && mins <= 15 * 60 + 30;
}
import { dashboardDataStore } from "../../lib/stores/dashboardDataStore";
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

function formatDataFreshnessLabel(
  freshness: string | null | undefined,
  feedConn?: string
): { label: "LIVE" | "STALE" | "DISCONNECTED"; cls: string } {
  if (feedConn === "DISCONNECTED" || freshness === "DATA_UNAVAILABLE") {
    return {
      label: "DISCONNECTED",
      cls: "bg-rose-500/20 text-rose-300 border-rose-500/40",
    };
  }
  if (freshness === "DATA_STALE") {
    return {
      label: "STALE",
      cls: "bg-amber-500/20 text-amber-300 border-amber-500/40",
    };
  }
  return {
    label: "LIVE",
    cls: "bg-emerald-500/20 text-emerald-300 border-emerald-500/40",
  };
}

interface CachedDedicatedPaperDeskState {
  snapshot: Phase15AutomatedPaperSnapshot;
  scannerControls: Phase22ScannerMonitoringStatus;
  fiveMinuteObservation: {
    observationOnly: boolean;
    paperTradeExecutionDisabled: boolean;
    schedulerExecutionEnabled: boolean;
  };
  intradaySeriesBySymbol: Record<string, PaperChartPricePoint[]>;
  feedConnection: "CONNECTED" | "RECONNECTING" | "DISCONNECTED";
  lastLiveSyncIso: string | null;
  dataStatus: "LOADED" | "NOT LOADED" | "STALE" | "ERROR";
  lastManualRefreshIso: string | null;
}

export function DedicatedPaperTradingDeskView({
  initialSnapshot,
  initialScannerControls,
  initialFilter = "ALL",
}: {
  initialSnapshot?: Phase15AutomatedPaperSnapshot;
  initialScannerControls?: Partial<Phase22ScannerMonitoringStatus>;
  initialFilter?: Phase22PaperStockFilter;
}) {
  const cachedEntry = !initialSnapshot
    ? dashboardDataStore.getModuleEntry<CachedDedicatedPaperDeskState>(
        "dedicatedPaperDesk"
      )
    : null;
  const cachedData = cachedEntry?.data ?? null;

  const [snapshot, setSnapshot] = useState<Phase15AutomatedPaperSnapshot>(
    initialSnapshot ?? cachedData?.snapshot ?? DEFAULT_EMPTY_DESK_SNAPSHOT
  );
  const [scannerControls, setScannerControls] =
    useState<Phase22ScannerMonitoringStatus>(() =>
      cachedData?.scannerControls ?? {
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
      }
    );

  const [loading, setLoading] = useState<boolean>(false);
  const [fiveMinuteObservation, setFiveMinuteObservation] = useState<{
    observationOnly: boolean;
    paperTradeExecutionDisabled: boolean;
    schedulerExecutionEnabled: boolean;
  }>(
    cachedData?.fiveMinuteObservation ?? {
      observationOnly: true,
      paperTradeExecutionDisabled: true,
      schedulerExecutionEnabled: false,
    }
  );
  const [actionLoading, setActionLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(cachedEntry?.error ?? null);
  const [notice, setNotice] = useState<string | null>(null);

  const [activeFilter, setActiveFilter] =
    useState<Phase22PaperStockFilter>(initialFilter);
  const [symbolSearch, setSymbolSearch] = useState<string>("");

  const [selectedTrade, setSelectedTrade] = useState<
    | { kind: "OPEN"; trade: Phase15EnrichedOpenPosition }
    | { kind: "CLOSED"; trade: Phase15ClosedTradeJournalRecord }
    | null
  >(() => {
    const seedSnap = initialSnapshot ?? cachedData?.snapshot ?? null;
    if (seedSnap && seedSnap.openPaperPositions.length > 0) {
      return { kind: "OPEN", trade: seedSnap.openPaperPositions[0] };
    }
    if (seedSnap && seedSnap.tradeHistory.length > 0) {
      return { kind: "CLOSED", trade: seedSnap.tradeHistory[0] };
    }
    return null;
  });
  const [isTradeModalOpen, setIsTradeModalOpen] = useState<boolean>(false);
  const [legacySystemPositions, setLegacySystemPositions] = useState<
    Phase15EnrichedOpenPosition[]
  >([]);
  const [editingLevelsPos, setEditingLevelsPos] =
    useState<Phase15EnrichedOpenPosition | null>(null);
  const [editSlInput, setEditSlInput] = useState<string>("");
  const [editTpInput, setEditTpInput] = useState<string>("");
  const [editLevelsError, setEditLevelsError] = useState<string | null>(null);
  const [savingLevels, setSavingLevels] = useState<boolean>(false);

  const [intradaySeriesBySymbol, setIntradaySeriesBySymbol] = useState<
    Record<string, PaperChartPricePoint[]>
  >(cachedData?.intradaySeriesBySymbol ?? {});
  const [feedConnection, setFeedConnection] = useState<
    "CONNECTED" | "RECONNECTING" | "DISCONNECTED"
  >(cachedData?.feedConnection ?? "CONNECTED");
  const [lastLiveSyncIso, setLastLiveSyncIso] = useState<string | null>(
    cachedData?.lastLiveSyncIso ?? null
  );
  const [priceTickDirection, setPriceTickDirection] = useState<
    Record<string, "UP" | "DOWN" | "FLAT">
  >({});
  const prevPriceBySymbolRef = useRef<Record<string, number>>({});
  const selectedTradeRef = useRef(selectedTrade);
  selectedTradeRef.current = selectedTrade;

  const applyIncomingPayload = (payload: {
    snapshot?: Phase15AutomatedPaperSnapshot;
    scannerControls?: Phase22ScannerMonitoringStatus;
    fiveMinuteObservation?: {
      observationOnly?: boolean;
      paperTradeExecutionDisabled?: boolean;
      schedulerExecutionEnabled?: boolean;
    };
    intradaySeriesBySymbol?: Record<string, PaperChartPricePoint[]>;
    feedStatus?: {
      connectionStatus?: "CONNECTED" | "RECONNECTING" | "DISCONNECTED";
      lastSyncAtIso?: string | null;
    };
    serverTimestampIso?: string;
  }) => {
    if (!payload.snapshot) return;
    const nextSnap = payload.snapshot;

    // Detect subtle up/down tick direction per symbol
    const dirs: Record<string, "UP" | "DOWN" | "FLAT"> = {};
    for (const pos of nextSnap.openPaperPositions) {
      const prev = prevPriceBySymbolRef.current[pos.symbol];
      if (typeof prev === "number") {
        dirs[pos.symbol] =
          pos.currentMarketPrice > prev
            ? "UP"
            : pos.currentMarketPrice < prev
              ? "DOWN"
              : "FLAT";
      } else {
        dirs[pos.symbol] = "FLAT";
      }
      prevPriceBySymbolRef.current[pos.symbol] = pos.currentMarketPrice;
    }
    setPriceTickDirection((prev) => ({ ...prev, ...dirs }));
    setSnapshot(nextSnap);

    if (payload.intradaySeriesBySymbol) {
      setIntradaySeriesBySymbol(payload.intradaySeriesBySymbol);
    }
    if (payload.feedStatus?.connectionStatus) {
      setFeedConnection(payload.feedStatus.connectionStatus);
    }
    setLastLiveSyncIso(
      payload.feedStatus?.lastSyncAtIso ??
      payload.serverTimestampIso ??
      nextSnap.generatedAtIso
    );

    if (payload.scannerControls) {
      setScannerControls(payload.scannerControls);
    } else {
      setScannerControls((prev) => ({
        ...prev,
        autoPaperTradeEnabled: nextSnap.autoPaperTradingEnabled,
        entriesPaused: nextSnap.entriesPaused,
        killSwitchActive: nextSnap.killSwitchActive,
        killSwitchState: nextSnap.killSwitchState,
      }));
    }

    if (payload.fiveMinuteObservation) {
      setFiveMinuteObservation({
        observationOnly:
          payload.fiveMinuteObservation.observationOnly !== false,
        paperTradeExecutionDisabled:
          payload.fiveMinuteObservation.paperTradeExecutionDisabled !== false,
        schedulerExecutionEnabled:
          payload.fiveMinuteObservation.schedulerExecutionEnabled === true,
      });
    }

    const nextLastLiveSync =
      payload.feedStatus?.lastSyncAtIso ??
      payload.serverTimestampIso ??
      nextSnap.generatedAtIso;
    const nextFeedConn =
      payload.feedStatus?.connectionStatus ?? feedConnection;
    const nextScannerControls = payload.scannerControls ?? {
      ...scannerControls,
      autoPaperTradeEnabled: nextSnap.autoPaperTradingEnabled,
      entriesPaused: nextSnap.entriesPaused,
      killSwitchActive: nextSnap.killSwitchActive,
      killSwitchState: nextSnap.killSwitchState,
    };
    const nextFiveMin = payload.fiveMinuteObservation
      ? {
          observationOnly:
            payload.fiveMinuteObservation.observationOnly !== false,
          paperTradeExecutionDisabled:
            payload.fiveMinuteObservation.paperTradeExecutionDisabled !== false,
          schedulerExecutionEnabled:
            payload.fiveMinuteObservation.schedulerExecutionEnabled === true,
        }
      : fiveMinuteObservation;
    const hasStalePos = (nextSnap.openPaperPositions ?? []).some(
      (p) => p.dataFreshness !== "FRESH"
    );
    const nextDataStatus: "LOADED" | "STALE" = hasStalePos ? "STALE" : "LOADED";
    const nowIso = new Date().toISOString();

    if (!initialSnapshot) {
      dashboardDataStore.setModuleData<CachedDedicatedPaperDeskState>(
        "dedicatedPaperDesk",
        {
          snapshot: nextSnap,
          scannerControls: nextScannerControls,
          fiveMinuteObservation: nextFiveMin,
          intradaySeriesBySymbol:
            payload.intradaySeriesBySymbol ?? intradaySeriesBySymbol,
          feedConnection: nextFeedConn,
          lastLiveSyncIso: nextLastLiveSync,
          dataStatus: nextDataStatus,
          lastManualRefreshIso: nowIso,
        },
        nowIso
      );
    }

    const curSelected = selectedTradeRef.current;
    if (curSelected) {
      if (curSelected.kind === "OPEN") {
        const refreshedOpen = nextSnap.openPaperPositions.find(
          (p) => p.tradeId === curSelected.trade.tradeId
        );
        if (refreshedOpen) {
          setSelectedTrade({ kind: "OPEN", trade: refreshedOpen });
        } else {
          const movedToClosed = nextSnap.tradeHistory.find(
            (c) => c.tradeId === curSelected.trade.tradeId
          );
          if (movedToClosed) {
            setSelectedTrade({ kind: "CLOSED", trade: movedToClosed });
          }
        }
      } else {
        const refreshedClosed = nextSnap.tradeHistory.find(
          (c) => c.tradeId === curSelected.trade.tradeId
        );
        if (refreshedClosed) {
          setSelectedTrade({ kind: "CLOSED", trade: refreshedClosed });
        }
      }
    } else if (nextSnap.openPaperPositions.length > 0) {
      setSelectedTrade({
        kind: "OPEN",
        trade: nextSnap.openPaperPositions[0],
      });
    } else if (nextSnap.tradeHistory.length > 0) {
      setSelectedTrade({
        kind: "CLOSED",
        trade: nextSnap.tradeHistory[0],
      });
    }
  };

  const [hasLoadedData, setHasLoadedData] = useState<boolean>(
    Boolean(initialSnapshot ?? cachedData?.snapshot)
  );
  const [dataStatus, setDataStatus] = useState<
    "LOADED" | "NOT LOADED" | "STALE" | "ERROR"
  >(
    initialSnapshot
      ? "LOADED"
      : cachedData?.dataStatus ?? "NOT LOADED"
  );
  const [lastManualRefreshIso, setLastManualRefreshIso] = useState<string | null>(
    initialSnapshot?.generatedAtIso ?? cachedData?.lastManualRefreshIso ?? null
  );
  const inFlightManualFetchRef = useRef<boolean>(false);
  const lastErrorRef = useRef<string | null>(null);
  const [telegramTestLoading, setTelegramTestLoading] = useState(false);
  const [telegramTestFeedback, setTelegramTestFeedback] = useState<{
    kind: "success" | "error";
    message: string;
    recordedAtIso: string;
  } | null>(null);

  const setErrorOnce = (msg: string | null) => {
    if (lastErrorRef.current === msg) return;
    lastErrorRef.current = msg;
    setError(msg);
  };

  const fetchPaperDeskSnapshot = async (
    mode: "POSITIONS" | "MARKET_DATA" = "MARKET_DATA"
  ) => {
    if (inFlightManualFetchRef.current) return;
    inFlightManualFetchRef.current = true;
    setLoading(true);
    setErrorOnce(null);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    try {
      const endpoint =
        mode === "MARKET_DATA"
          ? "/api/paper/auto-breakout?live=1"
          : "/api/paper/auto-breakout?live=0";
      const res = await authenticatedFetch(endpoint, {
        cache: "no-store",
        signal: controller.signal,
      });
      let json: {
        ok?: boolean;
        error?: string;
        snapshot?: Phase15AutomatedPaperSnapshot;
        scannerControls?: Phase22ScannerMonitoringStatus;
        intradaySeriesBySymbol?: Record<string, PaperChartPricePoint[]>;
        feedStatus?: {
          connectionStatus?: "CONNECTED" | "RECONNECTING" | "DISCONNECTED";
          lastSyncAtIso?: string | null;
        };
      } | null = null;
      try {
        json = (await res.json()) as {
          ok?: boolean;
          error?: string;
          snapshot?: Phase15AutomatedPaperSnapshot;
          scannerControls?: Phase22ScannerMonitoringStatus;
          fiveMinuteObservation?: {
            observationOnly?: boolean;
            paperTradeExecutionDisabled?: boolean;
            schedulerExecutionEnabled?: boolean;
          };
          intradaySeriesBySymbol?: Record<string, PaperChartPricePoint[]>;
          feedStatus?: {
            connectionStatus?: "CONNECTED" | "RECONNECTING" | "DISCONNECTED";
            lastSyncAtIso?: string | null;
          };
        };
      } catch {
        json = null;
      }
      if (!res.ok || !json?.ok || !json.snapshot) {
        if (res.status === 403) {
          throw new ApiClientError(
            "ACCESS_DENIED",
            json?.error ?? "Access denied. Your account may require admin approval.",
            403
          );
        }
        if (res.status >= 500) {
          throw new ApiClientError(
            "API_UNAVAILABLE",
            json?.error ?? `Paper Trading API unavailable (HTTP ${res.status})`,
            res.status
          );
        }
        throw new Error(
          json?.error ??
          `Failed to load Paper Trading Desk snapshot (HTTP ${res.status})`
        );
      }
      const nextPositions = json.snapshot.openPaperPositions ?? [];
      const nextLegacyPositions = Array.isArray(
        (json as { legacySystemPositions?: Phase15EnrichedOpenPosition[] })
          .legacySystemPositions
      )
        ? ((json as { legacySystemPositions?: Phase15EnrichedOpenPosition[] })
            .legacySystemPositions as Phase15EnrichedOpenPosition[])
        : [];

      const reconcileWithQuotes = (
        list: Phase15EnrichedOpenPosition[],
        quoteMap: Map<
          string,
          {
            symbol: string;
            ltp: number | null;
            dataFreshness?: "FRESH" | "STALE" | "DATA_INVALID";
            quoteTimestampIso?: string | null;
          }
        >
      ): Phase15EnrichedOpenPosition[] =>
        list.map((pos) => {
          const q = quoteMap.get(normalizeNseSymbol(pos.symbol));
          const fallbackPrice =
            pos.currentMarketPrice > 0
              ? pos.currentMarketPrice
              : pos.lastReliablePrice > 0
                ? pos.lastReliablePrice
                : pos.entryPrice;
          const livePrice =
            q && typeof q.ltp === "number" && q.ltp > 0
              ? Math.round(q.ltp * 100) / 100
              : fallbackPrice;
          const diffPerUnit =
            pos.side === "SHORT"
              ? pos.entryPrice - livePrice
              : livePrice - pos.entryPrice;
          const unrealizedPnlInr =
            Math.round(diffPerUnit * pos.quantity * 100) / 100;
          const unrealizedPnlPct =
            pos.entryPrice > 0
              ? Math.round((diffPerUnit / pos.entryPrice) * 10000) / 100
              : 0;
          const currentMarketValueInr =
            Math.round(livePrice * pos.quantity * 100) / 100;
          return {
            ...pos,
            currentMarketPrice: livePrice,
            lastReliablePrice: livePrice,
            lastUpdatedIso: q?.quoteTimestampIso ?? pos.lastUpdatedIso,
            currentMarketValueInr,
            unrealizedPnlInr,
            unrealizedPnlPct,
            dataFreshness:
              q?.dataFreshness === "FRESH"
                ? "FRESH"
                : q?.dataFreshness === "STALE"
                  ? "DATA_STALE"
                  : pos.dataFreshness,
          };
        });

      let quoteMap = new Map<
        string,
        {
          symbol: string;
          ltp: number | null;
          dataFreshness?: "FRESH" | "STALE" | "DATA_INVALID";
          quoteTimestampIso?: string | null;
        }
      >();

      const allForQuotes = [...nextPositions, ...nextLegacyPositions];
      if (mode === "MARKET_DATA" && allForQuotes.length > 0) {
        try {
          const symbols = Array.from(
            new Set(allForQuotes.map((p) => normalizeNseSymbol(p.symbol)).filter(Boolean))
          );
          const qRes = await authenticatedFetch("/api/ai/visible-quotes", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ symbols }),
            cache: "no-store",
            signal: controller.signal,
          });
          if (qRes.ok) {
            const qJson = (await qRes.json()) as {
              quotes?: Array<{
                symbol: string;
                ltp: number | null;
                dataFreshness?: "FRESH" | "STALE" | "DATA_INVALID";
                quoteTimestampIso?: string | null;
              }>;
            };
            quoteMap = new Map(
              (qJson.quotes ?? []).map((q) => [normalizeNseSymbol(q.symbol), q])
            );
          }
        } catch {
          // Preserve backend snapshot prices if visible-quotes fails
        }
      }

      const reconciledUserPositions = reconcileWithQuotes(nextPositions, quoteMap);
      const reconciledLegacyPositions = reconcileWithQuotes(
        nextLegacyPositions,
        quoteMap
      );
      setLegacySystemPositions(reconciledLegacyPositions);

      const totalUnrealized =
        Math.round(
          reconciledUserPositions.reduce(
            (s, p) => s + p.unrealizedPnlInr,
            0
          ) * 100
        ) / 100;
      const mergedSnapshot: Phase15AutomatedPaperSnapshot = {
        ...json.snapshot,
        openPaperPositions: reconciledUserPositions,
        performance: {
          ...json.snapshot.performance,
          unrealizedPnlInr: totalUnrealized,
          currentEquityInr:
            Math.round(
              (json.snapshot.performance.accountBalanceInr + totalUnrealized) *
                100
            ) / 100,
        },
      };

      setErrorOnce(null);
      setHasLoadedData(true);
      setLastManualRefreshIso(new Date().toISOString());
      const hasStalePos = [...reconciledUserPositions, ...reconciledLegacyPositions].some(
        (p) => p.dataFreshness !== "FRESH"
      );
      setDataStatus(hasStalePos ? "STALE" : "LOADED");
      applyIncomingPayload({ ...json, snapshot: mergedSnapshot });
      if (mergedSnapshot.telegramStatus?.lastDeliveryError === null) {
        setTelegramTestFeedback((prev) =>
          prev?.kind === "error" ? null : prev
        );
      }
    } catch (err: unknown) {
      const msg =
        err instanceof Error && err.name === "AbortError"
          ? "Paper Trading Desk request timed out. Click Refresh to retry."
          : err instanceof ApiClientError
            ? `[${err.code}] ${err.message}`
            : err instanceof Error
              ? err.message
              : "Failed to load Paper Trading Desk data";
      setErrorOnce(msg);
      setDataStatus((prev) => (hasLoadedData ? prev : "ERROR"));
      setFeedConnection("DISCONNECTED");
      if (!initialSnapshot) {
        dashboardDataStore.setModuleError("dedicatedPaperDesk", msg);
      }
    } finally {
      clearTimeout(timer);
      inFlightManualFetchRef.current = false;
      setLoading(false);
    }
  };

  // Automatic live quote polling: 10s during NSE regular hours (09:15–15:30 IST Mon–Fri),
  // 60s outside regular hours, while keeping manual refresh buttons active.
  useEffect(() => {
    void fetchPaperDeskSnapshot("MARKET_DATA");
    const pollMs = isNseRegularMarketHoursIST() ? 10_000 : 60_000;
    const timer = setInterval(() => {
      void fetchPaperDeskSnapshot("MARKET_DATA");
    }, pollMs);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleAverageOpenPosition = async (pos: Phase15EnrichedOpenPosition) => {
    setActionLoading(true);
    setError(null);
    setNotice(null);
    try {
      const res = await authenticatedFetch("/api/paper/auto-breakout", {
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
      const res = await authenticatedFetch("/api/paper/auto-breakout", {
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
        `Auto Paper Trading is now ${json.snapshot.autoPaperTradingEnabled ? "ON" : "OFF"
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

  const handleToggleEntriesPaused = async () => {
    setActionLoading(true);
    setError(null);
    setNotice(null);
    const currentlyPaused =
      snapshot.entriesPaused || scannerControls.entriesPaused;
    try {
      const res = await authenticatedFetch("/api/paper/auto-breakout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          currentlyPaused
            ? { action: "RESUME_SCANNING" }
            : {
                action: "PAUSE_NEW_ENTRIES",
                reason: "Operator paused new paper entries from Paper Trading Desk",
              }
        ),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        error?: string;
        snapshot?: Phase15AutomatedPaperSnapshot;
        scannerControls?: Phase22ScannerMonitoringStatus;
      };
      if (!res.ok || !json.ok || !json.snapshot) {
        throw new Error(
          json.error ?? "Failed to update New Entries Pause state"
        );
      }
      setSnapshot(json.snapshot);
      if (json.scannerControls) {
        setScannerControls(json.scannerControls);
      }
      setNotice(
        json.snapshot.entriesPaused
          ? "New paper entries are now PAUSED (SL/TP monitoring remains active)."
          : "New paper entries have been RESUMED."
      );
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : "Failed to update New Entries Pause state"
      );
    } finally {
      setActionLoading(false);
    }
  };

  const openEditLevelsModal = (pos: Phase15EnrichedOpenPosition) => {
    setEditingLevelsPos(pos);
    setEditSlInput(String(pos.stopLossPrice ?? ""));
    setEditTpInput(String(pos.targetPrice ?? ""));
    setEditLevelsError(null);
  };

  const handleSavePositionLevels = async () => {
    if (!editingLevelsPos) return;
    const slRaw = editSlInput.trim();
    const tpRaw = editTpInput.trim();
    const stopLoss = slRaw === "" ? undefined : Number(slRaw);
    const targetPrice = tpRaw === "" ? undefined : Number(tpRaw);

    if (stopLoss === undefined && targetPrice === undefined) {
      setEditLevelsError("Enter at least one of Stop Loss or Target.");
      return;
    }
    if (stopLoss !== undefined && (!Number.isFinite(stopLoss) || stopLoss <= 0)) {
      setEditLevelsError("Stop Loss must be a positive number.");
      return;
    }
    if (targetPrice !== undefined && (!Number.isFinite(targetPrice) || targetPrice <= 0)) {
      setEditLevelsError("Target must be a positive number.");
      return;
    }
    const entry = editingLevelsPos.entryPrice;
    if (stopLoss !== undefined) {
      if (editingLevelsPos.side === "LONG" && stopLoss >= entry) {
        setEditLevelsError(
          `For LONG ${editingLevelsPos.symbol}, Stop Loss must be below Entry (${fmtInr(entry)}).`
        );
        return;
      }
      if (editingLevelsPos.side === "SHORT" && stopLoss <= entry) {
        setEditLevelsError(
          `For SHORT ${editingLevelsPos.symbol}, Stop Loss must be above Entry (${fmtInr(entry)}).`
        );
        return;
      }
    }
    if (targetPrice !== undefined) {
      if (editingLevelsPos.side === "LONG" && targetPrice <= entry) {
        setEditLevelsError(
          `For LONG ${editingLevelsPos.symbol}, Target must be above Entry (${fmtInr(entry)}).`
        );
        return;
      }
      if (editingLevelsPos.side === "SHORT" && targetPrice >= entry) {
        setEditLevelsError(
          `For SHORT ${editingLevelsPos.symbol}, Target must be below Entry (${fmtInr(entry)}).`
        );
        return;
      }
    }

    setSavingLevels(true);
    setEditLevelsError(null);
    setError(null);
    setNotice(null);
    try {
      const res = await authenticatedFetch(
        `/api/paper-trading/positions/${encodeURIComponent(editingLevelsPos.tradeId)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ stopLoss, targetPrice }),
        }
      );
      const json = (await res.json()) as {
        ok?: boolean;
        error?: string;
        position?: Phase15EnrichedOpenPosition;
        snapshot?: Phase15AutomatedPaperSnapshot;
        legacySystemPositions?: Phase15EnrichedOpenPosition[];
      };
      if (!res.ok || !json.ok || !json.position) {
        throw new Error(json.error ?? "Failed to update SL/TP levels.");
      }
      if (json.snapshot) setSnapshot(json.snapshot);
      if (Array.isArray(json.legacySystemPositions)) {
        setLegacySystemPositions(json.legacySystemPositions);
      }
      if (
        selectedTrade?.kind === "OPEN" &&
        selectedTrade.trade.tradeId === json.position.tradeId
      ) {
        setSelectedTrade({ kind: "OPEN", trade: json.position });
      }
      setNotice(
        `Updated ${json.position.symbol} levels: SL ${fmtInr(
          json.position.stopLossPrice
        )} · Target ${fmtInr(json.position.targetPrice)}.`
      );
      setEditingLevelsPos(null);
    } catch (err: unknown) {
      setEditLevelsError(
        err instanceof Error ? err.message : "Failed to update SL/TP levels."
      );
    } finally {
      setSavingLevels(false);
    }
  };

  const handleClosePositionManually = async (
    pos: Phase15EnrichedOpenPosition
  ) => {
    setActionLoading(true);
    setError(null);
    setNotice(null);
    try {
      const res = await authenticatedFetch("/api/paper/auto-breakout", {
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

  const handleRetryFailedTelegramAlerts = async () => {
    setActionLoading(true);
    setErrorOnce(null);
    setNotice(null);
    try {
      const res = await authenticatedFetch("/api/paper/auto-breakout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "RETRY_FAILED_TELEGRAM_ALERTS" }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        error?: string;
        retriedCount?: number;
        newlySentCount?: number;
        stillFailedCount?: number;
        snapshot?: Phase15AutomatedPaperSnapshot;
      };
      if (!res.ok || !json.ok) {
        throw new Error(json.error ?? "Failed to retry Telegram alerts");
      }
      if (json.snapshot) {
        setSnapshot(json.snapshot);
      }
      if ((json.newlySentCount ?? 0) > 0) {
        const totalSent =
          json.snapshot?.telegramStatus?.totalSentCount ?? json.newlySentCount;
        setTelegramTestFeedback({
          kind: "success",
          message: `Sent! Total sent: ${totalSent}`,
          recordedAtIso: new Date().toISOString(),
        });
      } else if (json.snapshot?.telegramStatus?.lastDeliveryError === null) {
        setTelegramTestFeedback((prev) =>
          prev?.kind === "error" ? null : prev
        );
      }
      setNotice(
        `Telegram retry: retried ${json.retriedCount ?? 0}, sent ${json.newlySentCount ?? 0}, failed ${json.stillFailedCount ?? 0}.`
      );
    } catch (err: unknown) {
      setErrorOnce(
        err instanceof Error ? err.message : "Failed to retry Telegram alerts"
      );
    } finally {
      setActionLoading(false);
    }
  };

  const handleSendTestTelegramAlert = async () => {
    setTelegramTestLoading(true);
    setTelegramTestFeedback(null);
    try {
      const res = await authenticatedFetch("/api/ai/telegram/test", {
        method: "POST",
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        sent?: boolean;
        error?: string | null;
        reason?: string | null;
        telegramStatus?: Phase15AutomatedPaperSnapshot["telegramStatus"];
      };

      let latestStatus = json.telegramStatus ?? null;
      try {
        const statusRes = await authenticatedFetch(
          "/api/notifications/telegram/status"
        );
        if (statusRes.ok) {
          const statusJson = (await statusRes.json().catch(() => null)) as {
            telegramStatus?: Phase15AutomatedPaperSnapshot["telegramStatus"];
            configured?: boolean;
            totalSentCount?: number;
            totalFailedCount?: number;
            lastAlertDeliveredAtIso?: string | null;
            lastAttemptAtIso?: string | null;
            lastDeliveryError?: string | null;
          } | null;
          if (statusJson) {
            if (statusJson.telegramStatus) {
              latestStatus = statusJson.telegramStatus;
            } else if (typeof statusJson.totalSentCount === "number") {
              latestStatus = {
                status: statusJson.configured ? "CONNECTED" : "DISCONNECTED",
                configured: Boolean(statusJson.configured),
                lastAlertDeliveredAtIso:
                  statusJson.lastAlertDeliveredAtIso ?? null,
                lastAttemptAtIso: statusJson.lastAttemptAtIso ?? null,
                lastDeliveryError: statusJson.lastDeliveryError ?? null,
                totalSentCount: statusJson.totalSentCount,
                totalFailedCount: statusJson.totalFailedCount ?? 0,
              };
            }
          }
        }
      } catch {
        // Non-blocking: fall back to test response telegramStatus if status refresh fails
      }

      if (latestStatus) {
        const mergedStatus = latestStatus;
        setSnapshot((prev) =>
          prev
            ? {
                ...prev,
                telegramStatus: mergedStatus,
              }
            : prev
        );
      }

      if (!res.ok || !json.ok || !json.sent) {
        const errDetail =
          latestStatus?.lastDeliveryError ??
          json.error ??
          json.reason ??
          `Telegram test failed`;
        const msg = errDetail.includes("HTTP")
          ? errDetail
          : `${errDetail} (HTTP ${res.status})`;
        setTelegramTestFeedback({
          kind: "error",
          message: msg,
          recordedAtIso: new Date().toISOString(),
        });
        return;
      }

      const totalSent =
        latestStatus?.totalSentCount ??
        json.telegramStatus?.totalSentCount ??
        1;
      setTelegramTestFeedback({
        kind: "success",
        message: `Sent! Total sent: ${totalSent}`,
        recordedAtIso: new Date().toISOString(),
      });
    } catch (err: unknown) {
      setTelegramTestFeedback({
        kind: "error",
        message:
          err instanceof Error
            ? err.message
            : "Failed to send test Telegram alert",
        recordedAtIso: new Date().toISOString(),
      });
    } finally {
      setTelegramTestLoading(false);
    }
  };

  const allModalTrades = useMemo<PaperModalTradeSelection[]>(() => {
    if (!snapshot) return [];
    return [
      ...snapshot.openPaperPositions.map(
        (trade): PaperModalTradeSelection => ({ kind: "OPEN", trade })
      ),
      ...snapshot.tradeHistory.map(
        (trade): PaperModalTradeSelection => ({ kind: "CLOSED", trade })
      ),
    ];
  }, [snapshot]);

  const legacyTradeIds = useMemo(
    () => new Set(legacySystemPositions.map((p) => p.tradeId)),
    [legacySystemPositions]
  );

  const displayedOpenPositions = useMemo(() => {
    const map = new Map<string, Phase15EnrichedOpenPosition>();
    for (const p of snapshot.openPaperPositions) {
      map.set(p.tradeId, p);
    }
    for (const p of legacySystemPositions) {
      if (!map.has(p.tradeId)) {
        map.set(p.tradeId, p);
      }
    }
    return Array.from(map.values());
  }, [snapshot.openPaperPositions, legacySystemPositions]);

  const filteredOpenPositions = useMemo(() => {
    if (
      activeFilter === "CLOSED" ||
      activeFilter === "SL HIT" ||
      activeFilter === "TP HIT"
    ) {
      return [];
    }
    const q = symbolSearch.trim().toLowerCase();
    return displayedOpenPositions.filter((pos) => {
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
            disabled={loading || actionLoading}
            onClick={() => void handleToggleAutoPaperTrading()}
            data-testid="phase22-auto-paper-toggle-btn"
            className={`px-2.5 py-1 rounded-lg border font-bold cursor-pointer disabled:opacity-50 ${!loading &&
                snapshot.autoPaperTradingEnabled &&
                scannerControls.autoPaperTradeEnabled
                ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/40"
                : "bg-slate-900 text-amber-300 border-amber-500/30"
              }`}
          >
            Auto Paper Trading:{" "}
            {loading
              ? "OFF (SYNCING...)"
              : snapshot.autoPaperTradingEnabled &&
                scannerControls.autoPaperTradeEnabled
                ? "ON"
                : "OFF"}
          </button>

          <button
            type="button"
            disabled={loading || actionLoading}
            onClick={() => void handleToggleEntriesPaused()}
            data-testid="phase262132-pause-entries-btn"
            className={`px-2.5 py-1 rounded-lg border font-bold cursor-pointer disabled:opacity-50 ${!loading &&
                (snapshot.entriesPaused || scannerControls.entriesPaused)
                ? "bg-rose-500/20 text-rose-200 border-rose-500/40"
                : "bg-slate-900 text-cyan-300 border-cyan-500/30"
              }`}
          >
            {loading
              ? "Pause New Entries (SYNCING...)"
              : snapshot.entriesPaused || scannerControls.entriesPaused
                ? "New Entries: PAUSED (Resume)"
                : "Pause New Entries"}
          </button>

          <span
            data-testid="phase26212-scheduler-observation-badge"
            className="px-2.5 py-1 rounded-lg border font-bold bg-amber-500/15 text-amber-300 border-amber-500/40"
          >
            5m Scheduler:{" "}
            {fiveMinuteObservation.observationOnly ||
              !fiveMinuteObservation.schedulerExecutionEnabled
              ? "OBSERVATION ONLY"
              : "EXECUTION ENABLED"}
          </span>

          {snapshot.persistenceHealthy === false && (
            <span
              data-testid="phase26212-persistence-warning"
              className="px-2.5 py-1 rounded-lg border font-bold bg-rose-500/20 text-rose-200 border-rose-500/40"
            >
              Persistence Fail-Safe ({snapshot.persistenceStatus ?? "UNAVAILABLE"}): Auto Paper Trading Disabled
            </span>
          )}

          <span
            className={`px-2.5 py-1 rounded-lg border font-bold ${scannerControls.patternDetectionEnabled
                ? "bg-cyan-500/15 text-cyan-300 border-cyan-500/30"
                : "bg-slate-900 text-slate-400 border-slate-800"
              }`}
          >
            Pattern Monitoring:{" "}
            {scannerControls.patternDetectionEnabled ? "ON" : "OFF"}
          </span>

          <span
            className={`px-2.5 py-1 rounded-lg border font-bold ${scannerControls.breakoutMonitoringEnabled
                ? "bg-cyan-500/15 text-cyan-300 border-cyan-500/30"
                : "bg-slate-900 text-slate-400 border-slate-800"
              }`}
          >
            Breakout Monitoring:{" "}
            {scannerControls.breakoutMonitoringEnabled ? "ON" : "OFF"}
          </span>

          <span
            className={`px-2.5 py-1 rounded-lg border font-bold ${snapshot.killSwitchActive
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
            className={`px-2.5 py-1 rounded-lg border flex flex-wrap items-center gap-2 ${snapshot.telegramStatus?.status === "CONNECTED"
                ? "bg-emerald-500/10 text-emerald-300 border-emerald-500/30"
                : "bg-slate-900 text-slate-300 border-slate-800"
              }`}
          >
            <span className="font-bold">
              Telegram Alerts:{" "}
              {snapshot.telegramStatus?.status ?? "DISCONNECTED"}
            </span>
            <span className="text-[10px] text-slate-300 font-mono">
              Sent: {snapshot.telegramStatus?.totalSentCount ?? 0}
            </span>
            <span className="text-[10px] text-slate-400">
              Last alert delivery:{" "}
              {snapshot.telegramStatus?.lastAlertDeliveredAtIso
                ? fmtDateTime(snapshot.telegramStatus.lastAlertDeliveredAtIso)
                : "None"}
            </span>
            <button
              type="button"
              data-testid="send-test-telegram-btn"
              disabled={telegramTestLoading}
              onClick={() => void handleSendTestTelegramAlert()}
              className="px-2 py-0.5 rounded bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-400/40 text-cyan-200 font-bold cursor-pointer disabled:opacity-50"
            >
              {telegramTestLoading ? "Sending..." : "Send Test Telegram Alert"}
            </button>
            {telegramTestFeedback && (
              <span
                data-testid="send-test-telegram-feedback"
                className={`text-[10px] px-1.5 py-0.5 rounded border font-semibold ${
                  telegramTestFeedback.kind === "success"
                    ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/40"
                    : "bg-rose-500/15 text-rose-300 border-rose-500/40"
                }`}
              >
                {telegramTestFeedback.message}
              </span>
            )}
            {snapshot.telegramStatus?.lastDeliveryError && (
              <>
                <span
                  data-testid="phase23-telegram-last-error"
                  className="text-[10px] text-amber-300 bg-amber-500/10 border border-amber-500/30 px-1.5 py-0.5 rounded"
                >
                  Last delivery error: {snapshot.telegramStatus.lastDeliveryError}
                </span>
                <button
                  type="button"
                  data-testid="phase26225-retry-telegram-btn"
                  disabled={actionLoading}
                  onClick={() => void handleRetryFailedTelegramAlerts()}
                  className="px-2 py-0.5 rounded bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 text-amber-200 font-bold cursor-pointer disabled:opacity-50"
                >
                  Retry Failed Alert
                </button>
              </>
            )}
          </div>

          {/* Live NSE Feed / Delayed Status Badge & IST Sync Timestamp */}
          <span
            data-testid="phase26224-manual-mode-badge"
            className={`px-2.5 py-1 rounded-lg border font-bold ${
              isNseRegularMarketHoursIST() && dataStatus === "LOADED"
                ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/40"
                : "bg-indigo-500/15 text-indigo-300 border-indigo-500/40"
            }`}
          >
            {isNseRegularMarketHoursIST() && dataStatus === "LOADED"
              ? "LIVE NSE FEED (10s AUTO)"
              : "1M DELAYED / LAST CLOSE (60s AUTO)"}
          </span>

          <div
            data-testid="phase25-live-feed-status"
            className={`px-2.5 py-1 rounded-lg border flex items-center gap-1.5 font-bold ${dataStatus === "LOADED"
                ? "bg-emerald-500/10 text-emerald-300 border-emerald-500/30"
                : dataStatus === "STALE"
                  ? "bg-amber-500/10 text-amber-300 border-amber-500/30"
                  : dataStatus === "ERROR"
                    ? "bg-rose-500/15 text-rose-300 border-rose-500/40"
                    : "bg-slate-900 text-slate-300 border-slate-700"
              }`}
          >
            <WifiOff className="w-3 h-3" />
            <span>Status: {dataStatus}</span>
            <span className="text-[10px] font-normal text-slate-400">
              (Last manual refresh:{" "}
              {lastManualRefreshIso ? fmtDateTime(lastManualRefreshIso) : "Never"})
            </span>
          </div>

          {!hasLoadedData && (
            <button
              type="button"
              data-testid="phase26224-load-data-btn"
              onClick={() => void fetchPaperDeskSnapshot("MARKET_DATA")}
              disabled={loading}
              className="px-2.5 py-1 rounded-lg bg-cyan-600 hover:bg-cyan-500 border border-cyan-400/40 text-white font-bold flex items-center gap-1 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3 h-3 ${loading ? "animate-spin" : ""}`} />
              <span>Load Data</span>
            </button>
          )}

          <button
            type="button"
            data-testid="phase26224-refresh-positions-btn"
            onClick={() => void fetchPaperDeskSnapshot("POSITIONS")}
            disabled={loading}
            className="px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 flex items-center gap-1 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3 h-3 ${loading ? "animate-spin" : ""}`} />
            <span>Refresh Positions</span>
          </button>

          <button
            type="button"
            data-testid="phase26224-refresh-market-btn"
            onClick={() => void fetchPaperDeskSnapshot("MARKET_DATA")}
            disabled={loading}
            className="px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 flex items-center gap-1 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3 h-3 ${loading ? "animate-spin" : ""}`} />
            <span>Refresh Market Data</span>
          </button>
        </div>
      </div>

      {/* Section 2 & 6 — Compact Portfolio Overview & P&L Presentation Cards (8 Cards, 100% Backend Data) */}
      {(() => {
        const totalMarketValueInr = displayedOpenPositions.reduce(
          (acc, p) =>
            acc +
            (p.currentMarketValueInr ??
              round2Local(p.currentMarketPrice * (p.totalQuantity ?? p.quantity))),
          0
        );
        return (
          <div
            className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2.5"
            data-testid="phase22-portfolio-overview-cards"
          >
            <div className="p-3 rounded-xl bg-[#0d1322] border border-slate-800">
              <div className="text-[10px] text-slate-400 uppercase">
                Total Invested Capital
              </div>
              <div className="text-sm font-bold text-slate-100 mt-1">
                {fmtInr(performance.allocatedCapitalInr)}
              </div>
              <div className="text-[10px] text-slate-500">
                Starting Balance: {fmtInr(performance.startingCapitalInr)} · Avail:{" "}
                {fmtInr(performance.availableCapitalInr)}
              </div>
            </div>

            <div className="p-3 rounded-xl bg-[#0d1322] border border-slate-800">
              <div className="text-[10px] text-slate-400 uppercase">
                Current Market Value
              </div>
              <div className="text-sm font-bold text-slate-100 mt-1 transition-colors duration-300">
                {fmtInr(totalMarketValueInr)}
              </div>
              <div className="text-[10px] text-slate-500">
                Current Equity: {fmtInr(performance.currentEquityInr)}
              </div>
            </div>

            <div className="p-3 rounded-xl bg-[#0d1322] border border-slate-800">
              <div className="text-[10px] text-slate-400 uppercase">
                Total Unrealized P&amp;L
              </div>
              <div
                className={`text-sm font-bold mt-1 transition-colors duration-300 ${pnlTextColor(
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
                Total P&amp;L (Overall)
              </div>
              <div
                className={`text-sm font-bold mt-1 transition-colors duration-300 ${pnlTextColor(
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
                Winning Trades
              </div>
              <div className="text-sm font-bold text-emerald-400 mt-1">
                {performance.winningTradesCount}
              </div>
              <div className="text-[10px] text-slate-500">
                Win Rate: {performance.winRatePct.toFixed(1)}%
              </div>
            </div>

            <div className="p-3 rounded-xl bg-[#0d1322] border border-slate-800">
              <div className="text-[10px] text-slate-400 uppercase">
                Losing Trades
              </div>
              <div className="text-sm font-bold text-rose-400 mt-1">
                {performance.losingTradesCount}
              </div>
              <div className="text-[10px] text-slate-500">
                Total Closed Trades: {performance.totalClosedTradesCount} · PF:{" "}
                {performance.profitFactor !== null &&
                  performance.profitFactor !== undefined
                  ? performance.profitFactor.toFixed(2)
                  : "—"}
              </div>
            </div>
          </div>
        );
      })()}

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
                className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition cursor-pointer ${isSelected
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
                        <th className="py-2.5 px-2">Symbol</th>
                        <th className="py-2.5 px-2">Strategy</th>
                        <th className="py-2.5 px-2">Direction</th>
                        <th className="py-2.5 px-2">Entry Price</th>
                        <th className="py-2.5 px-2">Live Price</th>
                        <th className="py-2.5 px-2">Quantity</th>
                        <th className="py-2.5 px-2">Invested</th>
                        <th className="py-2.5 px-2">Market Value</th>
                        <th className="py-2.5 px-2">Unrealized P&amp;L</th>
                        <th className="py-2.5 px-2">P&amp;L %</th>
                        <th className="py-2.5 px-2">Stop Loss</th>
                        <th className="py-2.5 px-2">Target</th>
                        <th className="py-2.5 px-2">Status</th>
                        <th className="py-2.5 px-2 text-right">Data</th>
                        <th className="py-2.5 px-2 text-right">Actions</th>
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
                        const mktVal =
                          pos.currentMarketValueInr ??
                          round2Local(pos.currentMarketPrice * totalQty);
                        const tickDir = priceTickDirection[pos.symbol] ?? "FLAT";
                        const freshnessBadge = formatDataFreshnessLabel(
                          pos.dataFreshness,
                          feedConnection
                        );

                        return (
                          <tr
                            key={pos.tradeId}
                            onClick={() => {
                              setSelectedTrade({ kind: "OPEN", trade: pos });
                              setIsTradeModalOpen(true);
                            }}
                            data-testid={`phase22-open-row-${pos.symbol}`}
                            className={`cursor-pointer transition ${isSelected
                                ? "bg-cyan-500/10"
                                : "hover:bg-slate-900/60"
                              }`}
                          >
                            <td className="py-2.5 px-2">
                              <div className="font-bold text-slate-100 flex items-center gap-1.5">
                                <span>{pos.symbol}</span>
                                {legacyTradeIds.has(pos.tradeId) && (
                                  <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-amber-500/15 text-amber-300 border border-amber-500/30">
                                    LEGACY / SYSTEM
                                  </span>
                                )}
                              </div>
                              <div className="text-[10px] text-slate-400 truncate max-w-[110px]">
                                {pos.companyName}
                              </div>
                            </td>
                            <td className="py-2.5 px-2 text-slate-300 max-w-[130px] truncate">
                              {pos.strategy}
                            </td>
                            <td className="py-2.5 px-2">
                              <span
                                className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${pos.side === "LONG"
                                    ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                                    : "bg-rose-500/15 text-rose-300 border-rose-500/30"
                                  }`}
                              >
                                {pos.side}
                              </span>
                            </td>
                            <td className="py-2.5 px-2">
                              <div className="text-slate-100 font-bold">
                                {fmtInr(origEntry)}
                              </div>
                              {avgCap > 0 && (
                                <div className="text-[9px] text-cyan-300">
                                  Avg: {fmtInr(avgEntry)}
                                </div>
                              )}
                            </td>
                            <td className="py-2.5 px-2 font-bold">
                              <div
                                className={`flex items-center gap-1 transition-colors duration-300 ${tickDir === "UP"
                                    ? "text-emerald-300"
                                    : tickDir === "DOWN"
                                      ? "text-rose-300"
                                      : "text-slate-100"
                                  }`}
                              >
                                <span>{fmtInr(pos.currentMarketPrice)}</span>
                                {tickDir === "UP" && (
                                  <span className="text-[9px] text-emerald-400">
                                    ▲
                                  </span>
                                )}
                                {tickDir === "DOWN" && (
                                  <span className="text-[9px] text-rose-400">
                                    ▼
                                  </span>
                                )}
                              </div>
                              {pos.lastUpdatedIso && (
                                <div className="text-[9px] font-normal text-slate-400">
                                  {new Date(pos.lastUpdatedIso).toLocaleTimeString("en-IN", {
                                    timeZone: "Asia/Kolkata",
                                    hour: "2-digit",
                                    minute: "2-digit",
                                    second: "2-digit",
                                    hour12: false,
                                  })}{" "}
                                  IST
                                </div>
                              )}
                            </td>
                            <td className="py-2.5 px-2 font-bold text-slate-200">
                              <div>{totalQty}</div>
                              {(pos.averagingCount ?? 0) > 0 && (
                                <div className="text-[9px] text-cyan-300">
                                  Init {pos.originalQuantity} +{" "}
                                  {totalQty - (pos.originalQuantity ?? totalQty)}
                                </div>
                              )}
                            </td>
                            <td className="py-2.5 px-2">
                              <div className="font-bold text-slate-100">
                                {fmtInr(totalInv)}
                              </div>
                              <div className="text-[9px] text-slate-400">
                                Init: {fmtInr(initInv)}
                                {avgCap > 0 ? ` · Avg: ${fmtInr(avgCap)}` : ""}
                              </div>
                            </td>
                            <td className="py-2.5 px-2 font-bold text-slate-100 transition-colors duration-300">
                              {fmtInr(mktVal)}
                            </td>
                            <td
                              className={`py-2.5 px-2 font-bold transition-colors duration-300 ${pnlTextColor(
                                pos.unrealizedPnlInr
                              )}`}
                            >
                              {fmtSignedInr(pos.unrealizedPnlInr)}
                            </td>
                            <td
                              className={`py-2.5 px-2 font-bold transition-colors duration-300 ${pnlTextColor(
                                pos.unrealizedPnlPct
                              )}`}
                            >
                              {fmtSignedPct(pos.unrealizedPnlPct)}
                            </td>
                            <td className="py-2.5 px-2 text-rose-300 font-bold">
                              {fmtInr(pos.stopLossPrice)}
                            </td>
                            <td className="py-2.5 px-2 text-emerald-300 font-bold">
                              {fmtInr(pos.targetPrice)}
                            </td>
                            <td className="py-2.5 px-2">
                              <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
                                OPEN
                              </span>
                            </td>
                            <td className="py-2.5 px-2 text-right">
                              <span
                                className={`px-1.5 py-0.5 rounded text-[9px] font-bold border ${freshnessBadge.cls}`}
                                data-testid={`phase25-row-freshness-${pos.symbol}`}
                              >
                                {freshnessBadge.label}
                              </span>
                            </td>
                            <td className="py-2.5 px-2 text-right">
                              <button
                                type="button"
                                disabled={legacyTradeIds.has(pos.tradeId)}
                                title={
                                  legacyTradeIds.has(pos.tradeId)
                                    ? "Legacy system position — read-only"
                                    : "Edit Stop Loss / Target"
                                }
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openEditLevelsModal(pos);
                                }}
                                data-testid={`edit-sl-tp-${pos.symbol}`}
                                className="px-2 py-1 rounded-lg bg-cyan-600/20 hover:bg-cyan-600/35 border border-cyan-500/40 text-cyan-200 text-[10px] font-bold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
                              >
                                Edit SL/TP
                              </button>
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
                            onClick={() => {
                              setSelectedTrade({ kind: "CLOSED", trade: tr });
                              setIsTradeModalOpen(true);
                            }}
                            data-testid={`phase22-closed-row-${tr.symbol}`}
                            className={`cursor-pointer transition ${isSelected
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
                      {(pos.consolidationLow != null && pos.consolidationHigh != null) && (
                        <div
                          className="text-[10px] text-cyan-300/90 mt-0.5"
                          data-testid="phase22-detail-consolidation-zone"
                        >
                          Consolidation Zone: {fmtInr(pos.consolidationLow)} – {fmtInr(pos.consolidationHigh)}
                          {pos.breakoutTriggerPrice != null && (
                            <span className="ml-2 text-amber-300">
                              Trigger: {fmtInr(pos.breakoutTriggerPrice)}
                            </span>
                          )}
                        </div>
                      )}
                      {pos.entryPriceSource && (
                        <div className="text-[10px] text-slate-400 mt-0.5">
                          Entry Source: <span className="text-slate-200">{pos.entryPriceSource}</span>
                          {pos.breakoutTimestampIso && (
                            <span className="ml-2">
                              ({fmtDateTime(pos.breakoutTimestampIso)})
                            </span>
                          )}
                        </div>
                      )}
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
                      {pos.lastUpdatedIso && (
                        <div className="text-[10px] text-slate-400">
                          Quote:{" "}
                          {new Date(pos.lastUpdatedIso).toLocaleTimeString("en-IN", {
                            timeZone: "Asia/Kolkata",
                            hour: "2-digit",
                            minute: "2-digit",
                            second: "2-digit",
                            hour12: false,
                          })}{" "}
                          IST
                        </div>
                      )}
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
                    <div>
                      <div className="text-slate-400">Risk Amount</div>
                      <div className="font-bold text-amber-300">
                        {fmtInr(pos.riskAtStopInr)} ({pos.riskAtStopPct.toFixed(2)}%)
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-400">Reward-to-Risk Ratio</div>
                      <div className="font-bold text-cyan-300">
                        1:
                        {Math.abs(avgEntry - pos.stopLossPrice) > 0
                          ? (
                            Math.abs(pos.targetPrice - avgEntry) /
                            Math.abs(avgEntry - pos.stopLossPrice)
                          ).toFixed(2)
                          : "2.00"}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-400">Data Freshness</div>
                      <div className="font-bold text-slate-200">
                        {formatDataFreshnessLabel(pos.dataFreshness, feedConnection).label}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-400">Strategy</div>
                      <div className="font-bold text-slate-200 truncate">
                        {pos.strategy}
                      </div>
                    </div>
                  </div>

                  {pos.dataFreshness !== "FRESH" && (
                    <div className="p-2 rounded-lg bg-amber-500/10 border border-amber-500/30 text-[10px] text-amber-200">
                      P&amp;L is based on the last reliable price ({fmtInr(pos.lastReliablePrice)}) because live market data is currently {formatDataFreshnessLabel(pos.dataFreshness, feedConnection).label}.
                    </div>
                  )}

                  {/* Phase 25 — Live Price Chart */}
                  <PaperTradeLivePriceChart
                    symbol={pos.symbol}
                    side={pos.side}
                    entryPrice={origEntry}
                    currentPrice={pos.currentMarketPrice}
                    stopLossPrice={pos.stopLossPrice}
                    targetPrice={pos.targetPrice}
                    unrealizedPnlInr={pos.unrealizedPnlInr}
                    unrealizedPnlPct={pos.unrealizedPnlPct}
                    openedAtIso={pos.openedAtIso}
                    lastUpdatedIso={pos.lastUpdatedIso}
                    points={intradaySeriesBySymbol[pos.symbol] ?? []}
                  />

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

      {isTradeModalOpen && selectedTrade && (
        <PaperTradeDetailsModal
          selectedTrade={selectedTrade}
          allTrades={allModalTrades}
          feedConnection={feedConnection}
          priceTickDirection={
            priceTickDirection[selectedTrade.trade.symbol] ?? "FLAT"
          }
          actionLoading={actionLoading}
          onSelectTrade={(nextTrade) => setSelectedTrade(nextTrade)}
          onClose={() => setIsTradeModalOpen(false)}
          onAveragePosition={(pos) => void handleAverageOpenPosition(pos)}
          onClosePosition={(pos) => void handleClosePositionManually(pos)}
        />
      )}

      {editingLevelsPos && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
          onClick={() => !savingLevels && setEditingLevelsPos(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-[#0d1322] border border-slate-700 p-5 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-slate-100">
                  Edit SL / Target — {editingLevelsPos.symbol}
                </h3>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  {editingLevelsPos.side} · Entry {fmtInr(editingLevelsPos.entryPrice)} · Paper Only
                </p>
              </div>
              <button
                type="button"
                disabled={savingLevels}
                onClick={() => setEditingLevelsPos(null)}
                className="text-slate-400 hover:text-slate-100 text-xs px-2 py-1 rounded bg-slate-900 border border-slate-700 cursor-pointer"
              >
                Close
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <label className="space-y-1 text-slate-300">
                <span>
                  Stop Loss (₹){" "}
                  <span className="text-[10px] text-slate-500">
                    {editingLevelsPos.side === "LONG" ? "< Entry" : "> Entry"}
                  </span>
                </span>
                <input
                  type="number"
                  step="0.05"
                  value={editSlInput}
                  onChange={(e) => setEditSlInput(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-slate-100 font-mono"
                />
              </label>

              <label className="space-y-1 text-slate-300">
                <span>
                  Target (₹){" "}
                  <span className="text-[10px] text-slate-500">
                    {editingLevelsPos.side === "LONG" ? "> Entry" : "< Entry"}
                  </span>
                </span>
                <input
                  type="number"
                  step="0.05"
                  value={editTpInput}
                  onChange={(e) => setEditTpInput(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-slate-100 font-mono"
                />
              </label>
            </div>

            {editingLevelsPos.manualSlOnly && (
              <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-200">
                Saving a Stop Loss on this SUPPORT_TOUCH trade switches it to automatic SL monitoring (<code>USER_MANUAL_OVERRIDE</code>).
              </div>
            )}

            {editLevelsError && (
              <div className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-[11px] text-rose-300">
                {editLevelsError}
              </div>
            )}

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={savingLevels}
                onClick={() => setEditingLevelsPos(null)}
                className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-slate-300 cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={savingLevels}
                onClick={() => void handleSavePositionLevels()}
                className="px-4 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-xs font-bold text-white cursor-pointer disabled:opacity-50"
              >
                {savingLevels ? "Saving..." : "Save Levels"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function round2Local(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}

export default DedicatedPaperTradingDeskView;

