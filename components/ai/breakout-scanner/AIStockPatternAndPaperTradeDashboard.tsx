"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  AlertOctagon,
  Clock,
  Eye,
  Filter,
  Layers,
  Lock,
  Pause,
  Play,
  Power,
  Radar,
  RefreshCw,
  Search,
  ShieldAlert,
  Sparkles,
  TrendingUp,
} from "lucide-react";
import {
  buildWaitingForRetestCards,
  excludePendingRetestFromStocks,
  excludePendingRetestFromWatchlist,
  getPendingRetestSymbolSet,
  selectPendingRetestRecords,
} from "../../../lib/ai/waitingForRetestHelpers";
import { WaitingForRetestTabPanel } from "./WaitingForRetestTabPanel";
import {
  PHASE20_AUTO_PAPER_TRADE_DEFAULT,
  PHASE20_BROKER_EXECUTION,
  PHASE20_FAIL_CLOSED_ON_RISK_FAILURE,
  PHASE20_LIVE_TRADING,
  PHASE20_PAPER_TRADING_ONLY,
  PHASE20_REAL_BROKER_ORDERS,
  type Phase20AutoTradeVisibilityStatus,
  type Phase20BreakoutLifecycleState,
  type Phase20EvaluatedStockPatternRecord,
  type Phase20PatternBadge,
  type Phase20PatternScannerSnapshot,
  type Phase21ConsolidationLifecycleState,
} from "../../../lib/ai/aiStockPatternPhase20Types";
import { dashboardDataStore } from "../../../lib/stores/dashboardDataStore";

function fmtPrice(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  return `₹${v.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function fmtPct(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  return `${v >= 0 ? "+" : ""}${v.toFixed(2)}%`;
}

function PatternBadgePill({ badge }: { badge: Phase20PatternBadge }) {
  switch (badge) {
    case "BREAKOUT CONFIRMED":
    case "PREVIOUS DAY BREAKOUT":
    case "TP HIT":
      return (
        <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
          {badge}
        </span>
      );
    case "BREAKOUT READY":
      return (
        <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-amber-500/20 text-amber-300 border border-amber-500/40">
          {badge}
        </span>
      );
    case "TIGHT CONSOLIDATION":
    case "CONSOLIDATION":
      return (
        <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-blue-500/20 text-blue-300 border border-blue-500/40">
          {badge}
        </span>
      );
    case "2-CANDLE IMPULSE":
    case "3-CANDLE IMPULSE":
      return (
        <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-cyan-500/20 text-cyan-300 border border-cyan-500/40">
          {badge}
        </span>
      );
    case "PAPER TRADE ACTIVE":
      return (
        <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-violet-500/25 text-violet-200 border border-violet-400/50">
          {badge}
        </span>
      );
    case "SL HIT":
    case "INVALIDATED":
      return (
        <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-rose-500/20 text-rose-300 border border-rose-500/40">
          {badge}
        </span>
      );
  }
}

function formatSimplePriceStatus(
  priceStatus?: string | null,
  freshness?: string | null
): "Live" | "Delayed" | "Stale" | "Unavailable" {
  if (priceStatus === "LIVE") return "Live";
  if (priceStatus === "STALE" || freshness === "STALE") return "Stale";
  if (priceStatus === "UNAVAILABLE" || freshness === "DATA_INVALID") {
    return "Unavailable";
  }
  return "Delayed";
}

function formatSimpleSetupStatus(state?: string | null): string {
  switch (state) {
    case "BREAKOUT_CONFIRMED":
      return "Breakout Done";
    case "RETEST_PENDING":
      return "Waiting for Retest";
    case "RETEST_CONFIRMED":
      return "Retest Done";
    case "RETEST_FAILED":
      return "Retest Failed";
    case "RETEST_EXPIRED":
      return "Retest Expired";
    case "BREAKOUT_READY":
      return "Ready for Breakout";
    case "PAPER_TRADE_OPEN":
      return "Paper Trade Open";
    case "TP_HIT":
      return "Target Hit";
    case "SL_HIT":
      return "Stop Loss Hit";
    case "CONSOLIDATION_VALID":
    case "CONSOLIDATION_FORMING":
      return "Building Base";
    case "IMPULSE_DETECTED":
      return "Strong Move";
    case "BREAKOUT_WATCH":
      return "Watching";
    case "INVALIDATED":
      return "Setup Cancelled";
    default:
      return "No Setup";
  }
}

function Phase21LifecycleBadge({
  state,
}: {
  state: Phase21ConsolidationLifecycleState | string;
}) {
  const label = formatSimpleSetupStatus(state);
  switch (state) {
    case "PAPER_TRADE_OPEN":
      return (
        <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-violet-500/25 text-violet-200 border border-violet-400/50">
          {label}
        </span>
      );
    case "TP_HIT":
      return (
        <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-emerald-500/25 text-emerald-200 border border-emerald-400/50">
          {label}
        </span>
      );
    case "SL_HIT":
      return (
        <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-rose-500/25 text-rose-200 border border-rose-400/50">
          {label}
        </span>
      );
    case "BREAKOUT_CONFIRMED":
    case "RETEST_CONFIRMED":
      return (
        <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
          {label}
        </span>
      );
    case "BREAKOUT_READY":
    case "RETEST_PENDING":
      return (
        <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-amber-500/20 text-amber-300 border border-amber-500/40">
          {label}
        </span>
      );
    case "CONSOLIDATION_VALID":
    case "CONSOLIDATION_FORMING":
      return (
        <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-blue-500/20 text-blue-300 border border-blue-500/40">
          {label}
        </span>
      );
    case "IMPULSE_DETECTED":
      return (
        <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-cyan-500/20 text-cyan-300 border border-cyan-500/40">
          {label}
        </span>
      );
    case "INVALIDATED":
    case "RETEST_FAILED":
    case "RETEST_EXPIRED":
      return (
        <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-rose-500/20 text-rose-300 border border-rose-500/40">
          {label}
        </span>
      );
    case "NO_PATTERN":
    default:
      return (
        <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-slate-800 text-slate-400 border border-slate-700">
          {label}
        </span>
      );
  }
}

function LifecycleStatusBadge({
  state,
}: {
  state: Phase20BreakoutLifecycleState;
}) {
  switch (state) {
    case "CONFIRMED":
    case "PAPER_ORDER_CREATED":
      return (
        <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
          {state}
        </span>
      );
    case "BREAKOUT_READY":
    case "BREAKOUT_DETECTED":
      return (
        <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-amber-500/20 text-amber-300 border border-amber-500/40">
          {state}
        </span>
      );
    case "CONSOLIDATING":
    case "WATCHING":
      return (
        <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-blue-500/20 text-blue-300 border border-blue-500/40">
          {state}
        </span>
      );
    case "FAILED_BREAKOUT":
    case "INVALIDATED":
    case "EXPIRED":
    case "DATA_ERROR":
      return (
        <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-rose-500/20 text-rose-300 border border-rose-500/40">
          {state}
        </span>
      );
  }
}

function TradeVisibilityStatusPill({
  status,
}: {
  status: Phase20AutoTradeVisibilityStatus;
}) {
  switch (status) {
    case "POSITION OPEN":
    case "PAPER ORDER PLACED":
    case "TARGET HIT":
    case "BREAKOUT CONFIRMED":
      return (
        <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
          {status}
        </span>
      );
    case "WAITING FOR BREAKOUT":
    case "RISK CHECK":
      return (
        <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-amber-500/20 text-amber-300 border border-amber-500/40">
          {status}
        </span>
      );
    case "STOP LOSS HIT":
    case "ORDER REJECTED":
      return (
        <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-rose-500/20 text-rose-300 border border-rose-500/40">
          {status}
        </span>
      );
    case "EXITED":
      return (
        <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-slate-800 text-slate-300 border border-slate-700">
          {status}
        </span>
      );
  }
}

const DEFAULT_EMPTY_SNAPSHOT: Phase20PatternScannerSnapshot = {
  version: "PHASE20_AI_STOCK_PATTERN_SCANNER_V1",
  phase21Version: "PHASE21_FULL_UNIVERSE_CONSOLIDATION_PAPER_LIFECYCLE_V1",
  generatedAtIso: "2026-11-28T12:30:00.000Z",
  controls: {
    patternDetectionEnabled: true,
    breakoutMonitoringEnabled: true,
    autoPaperTradeEnabled: PHASE20_AUTO_PAPER_TRADE_DEFAULT,
    entriesPaused: false,
    killSwitchActive: false,
    killSwitchState: "ARMED",
    riskLockState: "RISK_NORMAL",
    dashboardRiskStatus: "NORMAL",
    updatedAtIso: "2026-11-28T12:30:00.000Z",
  },
  overviewCounts: {
    totalUniverseStocksScannedCount: 0,
    aiSelectedStocksCount: 0,
    previousDayBreakoutsCount: 0,
    strongBullishImpulsesCount: 0,
    stocksInConsolidationCount: 0,
    breakoutReadyCount: 0,
    confirmedBreakoutsCount: 0,
    activePaperTradesCount: 0,
    tpHitClosedTradesCount: 0,
    slHitClosedTradesCount: 0,
    invalidatedSetupsCount: 0,
  },
  lifecycleDistributionCounts: {
    NO_PATTERN: 0,
    IMPULSE_DETECTED: 0,
    CONSOLIDATION_FORMING: 0,
    CONSOLIDATION_VALID: 0,
    BREAKOUT_READY: 0,
    BREAKOUT_CONFIRMED: 0,
    PAPER_TRADE_OPEN: 0,
    TP_HIT: 0,
    SL_HIT: 0,
    INVALIDATED: 0,
  },
  paperPnlSummary: {
    totalClosedTradesCount: 0,
    openPositionsCount: 0,
    winningTradesCount: 0,
    losingTradesCount: 0,
    breakevenTradesCount: 0,
    winRatePct: 0,
    totalRealizedPnlInr: 0,
    totalUnrealizedPnlInr: 0,
    dailyRealizedPnlInr: 0,
    profitFactor: 0,
    currentEquityInr: 500_000,
    accountBalanceInr: 500_000,
  },
  evaluatedStocks: [],
  totalEvaluatedUniverseCount: 0,
  breakoutWatchlist: [],
  autoTradeVisibilityRows: [],
  decisionAuditLog: [],
  safetyInvariants: {
    liveTrading: PHASE20_LIVE_TRADING,
    brokerExecution: PHASE20_BROKER_EXECUTION,
    realBrokerOrders: PHASE20_REAL_BROKER_ORDERS,
    paperTradingOnly: PHASE20_PAPER_TRADING_ONLY,
    failClosedOnRiskFailure: PHASE20_FAIL_CLOSED_ON_RISK_FAILURE,
  },
};

export function AIStockPatternAndPaperTradeDashboard({
  initialSnapshot,
  onSelectSymbolForDrawer,
}: {
  initialSnapshot?: Phase20PatternScannerSnapshot;
  onSelectSymbolForDrawer?: (symbol: string) => void;
}) {
  const cachedEntry = !initialSnapshot
    ? dashboardDataStore.getModuleEntry<Phase20PatternScannerSnapshot>(
        "aiPatternScanner"
      )
    : null;
  const cachedSnapshot = cachedEntry?.data ?? null;

  const [snapshot, setSnapshot] = useState<Phase20PatternScannerSnapshot>(
    initialSnapshot ?? cachedSnapshot ?? DEFAULT_EMPTY_SNAPSHOT
  );
  const [loading, setLoading] = useState<boolean>(false);
  const [hasLoadedData, setHasLoadedData] = useState<boolean>(
    Boolean(initialSnapshot ?? cachedSnapshot)
  );
  const [error, setError] = useState<string | null>(cachedEntry?.error ?? null);
  const [selectedDetailStock, setSelectedDetailStock] =
    useState<Phase20EvaluatedStockPatternRecord | null>(
      (initialSnapshot ?? cachedSnapshot)?.evaluatedStocks[0] ?? null
    );
  const [dashboardViewTab, setDashboardViewTab] = useState<
    "OVERVIEW" | "WAITING_FOR_RETEST"
  >("OVERVIEW");

  const [autoRefreshEnabled, setAutoRefreshEnabled] = useState<boolean>(true);
  const [autoRefreshIntervalSec, setAutoRefreshIntervalSec] =
    useState<number>(15);
  const [lastVisibleQuoteSyncIso, setLastVisibleQuoteSyncIso] = useState<
    string | null
  >(null);
  const [visibleQuoteError, setVisibleQuoteError] = useState<string | null>(
    null
  );
  const visibleQuoteInFlightRef = useRef<boolean>(false);
  const lastVisibleFetchMsRef = useRef<number>(0);
  const rateLimitedUntilMsRef = useRef<number>(0);

  const [cardSearch, setCardSearch] = useState("");
  const [cardPatternFilter, setCardPatternFilter] = useState<
    | "ALL"
    | "PREVIOUS_DAY_BREAKOUT"
    | "BULLISH_IMPULSE"
    | "CONSOLIDATING"
    | "BREAKOUT_READY"
    | "CONFIRMED"
    | "PAPER_ACTIVE"
    | "TP_HIT"
    | "SL_HIT"
    | "INVALIDATED"
  >("ALL");

  const [watchlistSortBy, setWatchlistSortBy] = useState<
    | "STRONGEST_IMPULSE"
    | "TIGHTEST_CONSOLIDATION"
    | "CLOSEST_BREAKOUT"
    | "VOLUME"
    | "AI_STOCK_SCORE"
  >("CLOSEST_BREAKOUT");
  const [watchlistStatusFilter, setWatchlistStatusFilter] = useState<
    "ALL" | Phase21ConsolidationLifecycleState
  >("ALL");
  const [retestCategoryTab, setRetestCategoryTab] = useState<
    "BREAKOUT" | "RETEST" | "HISTORY"
  >("RETEST");

  const loadSnapshot = async () => {
    setLoading(true);
    setError(null);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 25_000);
    try {
      const { authenticatedFetch } = await import(
        "../../../lib/auth/authenticatedFetch"
      );
      const res = await authenticatedFetch("/api/ai/pattern-scanner", {
        cache: "no-store",
        signal: controller.signal,
      });
      let json: {
        ok?: boolean;
        error?: string;
        snapshot?: Phase20PatternScannerSnapshot;
      } | null = null;
      try {
        json = (await res.json()) as {
          ok?: boolean;
          error?: string;
          snapshot?: Phase20PatternScannerSnapshot;
        };
      } catch {
        json = null;
      }
      if (!res.ok || !json?.ok || !json.snapshot) {
        throw new Error(
          json?.error ??
            `Failed to load AI Stock Pattern Scanner (HTTP ${res.status})`
        );
      }
      setSnapshot(json.snapshot);
      setHasLoadedData(true);
      if (!initialSnapshot) {
        dashboardDataStore.setModuleData("aiPatternScanner", json.snapshot);
      }
      if (!selectedDetailStock && json.snapshot.evaluatedStocks.length > 0) {
        setSelectedDetailStock(json.snapshot.evaluatedStocks[0]);
      }
    } catch (err: unknown) {
      const apiCode =
        err instanceof Error && err.name === "ApiClientError"
          ? (err as { code?: string }).code
          : undefined;
      const msg =
        err instanceof Error && err.name === "AbortError"
          ? "AI Stock Pattern Scanner request timed out. Click Refresh to retry."
          : apiCode
          ? `[${apiCode}] ${err instanceof Error ? err.message : "Authentication error"}`
          : err instanceof Error
          ? err.message
          : "Failed to load Phase 20/21 AI Stock Pattern snapshot";
      setError(msg);
      if (!initialSnapshot) {
        dashboardDataStore.setModuleError("aiPatternScanner", msg);
      }
    } finally {
      clearTimeout(timer);
      setLoading(false);
    }
  };

  // Manual-only mode: data loads only on explicit user action (no automatic mount/focus/tab fetch).

  const handleUpdateControls = async (
    payload: Record<string, unknown>
  ): Promise<void> => {
    setLoading(true);
    setError(null);
    try {
      const { authenticatedFetch } = await import(
        "../../../lib/auth/authenticatedFetch"
      );
      const res = await authenticatedFetch("/api/ai/pattern-scanner", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "UPDATE_CONTROLS",
          ...payload,
        }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        error?: string;
        snapshot?: Phase20PatternScannerSnapshot;
      };
      if (!res.ok || !json.ok || !json.snapshot) {
        throw new Error(json.error ?? "Failed to update automation controls");
      }
      setSnapshot(json.snapshot);
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : "Failed to update controls"
      );
    } finally {
      setLoading(false);
    }
  };

  const handleRefreshSingleSymbol = async (symbol: string): Promise<void> => {
    setLoading(true);
    setError(null);
    try {
      const { authenticatedFetch } = await import(
        "../../../lib/auth/authenticatedFetch"
      );
      const res = await authenticatedFetch("/api/ai/pattern-scanner", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "REFRESH_SYMBOL",
          symbol,
        }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        error?: string;
        snapshot?: Phase20PatternScannerSnapshot;
      };
      if (!res.ok || !json.ok || !json.snapshot) {
        throw new Error(json.error ?? `Failed to refresh ${symbol}`);
      }
      setSnapshot(json.snapshot);
      dashboardDataStore.setModuleData("aiPatternScanner", json.snapshot);
      const refreshed = json.snapshot.evaluatedStocks.find(
        (s) => s.symbol === symbol
      );
      if (refreshed) {
        setSelectedDetailStock(refreshed);
      }
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : `Failed to refresh ${symbol}`;
      setError(msg);
      dashboardDataStore.setModuleError("aiPatternScanner", msg);
    } finally {
      setLoading(false);
    }
  };

  const pendingRetestRecords = useMemo(
    () =>
      selectPendingRetestRecords({
        retestCategoryRecords: snapshot.retestCategoryRecords,
        evaluatedStocks: snapshot.evaluatedStocks,
      }),
    [snapshot.retestCategoryRecords, snapshot.evaluatedStocks]
  );

  const pendingRetestSymbols = useMemo(
    () => getPendingRetestSymbolSet(pendingRetestRecords),
    [pendingRetestRecords]
  );

  const waitingForRetestCards = useMemo(
    () =>
      buildWaitingForRetestCards({
        pendingRecords: pendingRetestRecords,
        evaluatedStocks: snapshot.evaluatedStocks,
      }),
    [pendingRetestRecords, snapshot.evaluatedStocks]
  );

  const filteredStockCards = useMemo(() => {
    const q = cardSearch.trim().toLowerCase();
    return excludePendingRetestFromStocks(
      snapshot.evaluatedStocks,
      pendingRetestSymbols
    ).filter((s) => {
      if (
        q &&
        !s.symbol.toLowerCase().includes(q) &&
        !s.companyName.toLowerCase().includes(q)
      ) {
        return false;
      }
      switch (cardPatternFilter) {
        case "PREVIOUS_DAY_BREAKOUT":
          return (
            s.previousDayBreakout.state === "CONFIRMED" ||
            s.previousDayBreakout.state === "BREAKOUT" ||
            s.previousDayBreakout.state === "APPROACHING"
          );
        case "BULLISH_IMPULSE":
          return s.bullishImpulse.detected;
        case "CONSOLIDATING":
          return (
            s.consolidationLifecycleState === "CONSOLIDATION_FORMING" ||
            s.consolidationLifecycleState === "CONSOLIDATION_VALID" ||
            s.consolidationLifecycleState === "BREAKOUT_READY"
          );
        case "BREAKOUT_READY":
          return s.consolidationLifecycleState === "BREAKOUT_READY";
        case "CONFIRMED":
          return s.consolidationLifecycleState === "BREAKOUT_CONFIRMED";
        case "PAPER_ACTIVE":
          return s.consolidationLifecycleState === "PAPER_TRADE_OPEN";
        case "TP_HIT":
          return s.consolidationLifecycleState === "TP_HIT";
        case "SL_HIT":
          return s.consolidationLifecycleState === "SL_HIT";
        case "INVALIDATED":
          return s.consolidationLifecycleState === "INVALIDATED";
        default:
          return true;
      }
    });
  }, [snapshot.evaluatedStocks, pendingRetestSymbols, cardSearch, cardPatternFilter]);

  const visibleCardSymbols = useMemo(
    () => filteredStockCards.slice(0, 20).map((s) => s.symbol),
    [filteredStockCards]
  );

  const refreshVisibleCardQuotes = useCallback(async () => {
    if (
      !hasLoadedData ||
      visibleCardSymbols.length === 0 ||
      visibleQuoteInFlightRef.current
    ) {
      return;
    }
    if (
      typeof document !== "undefined" &&
      document.visibilityState === "hidden"
    ) {
      return;
    }
    const nowMs = Date.now();
    if (
      nowMs < rateLimitedUntilMsRef.current ||
      (lastVisibleFetchMsRef.current > 0 &&
        nowMs - lastVisibleFetchMsRef.current < 5_000)
    ) {
      return;
    }

    visibleQuoteInFlightRef.current = true;
    lastVisibleFetchMsRef.current = nowMs;
    try {
      const { authenticatedFetch } = await import(
        "../../../lib/auth/authenticatedFetch"
      );
      const res = await authenticatedFetch("/api/ai/visible-quotes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ symbols: visibleCardSymbols.slice(0, 20) }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        retryAfterMs?: number;
        retrievedAtIso?: string;
        quotes?: Array<{
          symbol: string;
          ltp: number | null;
          dailyChangePct?: number | null;
          candleClose: number | null;
          priceStatus: "LIVE" | "DELAYED" | "STALE" | "UNAVAILABLE";
          dataFreshness: "FRESH" | "STALE" | "DATA_INVALID";
          quoteTimestampIso: string | null;
          retrievedAtIso: string;
          provider: string;
          preservedPreviousOnError: boolean;
          error: string | null;
        }>;
      };
      if (res.status === 429) {
        const waitMs =
          typeof json.retryAfterMs === "number" && json.retryAfterMs > 0
            ? json.retryAfterMs
            : 5_000;
        rateLimitedUntilMsRef.current = Date.now() + waitMs;
        return;
      }
      if (!res.ok || !json.ok || !Array.isArray(json.quotes)) {
        throw new Error(
          json.error ?? `Quote refresh failed (HTTP ${res.status})`
        );
      }

      const bySym = new Map(json.quotes.map((q) => [q.symbol, q]));
      setSnapshot((prev) => {
        let anyChanged = false;
        const nextEvaluated = prev.evaluatedStocks.map((stock) => {
          const q = bySym.get(stock.symbol);
          if (!q) return stock;
          const nextLtp =
            q.ltp !== null && Number.isFinite(q.ltp)
              ? q.ltp
              : q.preservedPreviousOnError
              ? stock.ltp ?? stock.currentPrice
              : null;
          const nextCurrentPrice =
            nextLtp !== null
              ? nextLtp
              : q.preservedPreviousOnError
              ? stock.currentPrice
              : null;
          const nextDailyChangePct =
            q.dailyChangePct !== undefined && q.dailyChangePct !== null
              ? q.dailyChangePct
              : stock.dailyChangePct;
          const nextQuoteTs = q.quoteTimestampIso ?? stock.quoteTimestampIso;
          if (
            stock.currentPrice === nextCurrentPrice &&
            stock.ltp === nextLtp &&
            stock.dailyChangePct === nextDailyChangePct &&
            stock.priceStatus === q.priceStatus &&
            stock.dataFreshness === q.dataFreshness &&
            stock.quoteTimestampIso === nextQuoteTs
          ) {
            return stock;
          }
          anyChanged = true;
          return {
            ...stock,
            currentPrice: nextCurrentPrice,
            ltp: nextLtp,
            dailyChangePct: nextDailyChangePct,
            candleClose: q.candleClose ?? stock.candleClose,
            priceStatus: q.priceStatus,
            dataFreshness: q.dataFreshness,
            quoteTimestampIso: nextQuoteTs,
            lastScannedAtIso: q.retrievedAtIso,
          };
        });
        if (!anyChanged) return prev;
        const nextSnap = {
          ...prev,
          evaluatedStocks: nextEvaluated,
        };
        dashboardDataStore.setModuleData("aiPatternScanner", nextSnap);
        return nextSnap;
      });

      setSelectedDetailStock((prev) => {
        if (!prev) return prev;
        const q = bySym.get(prev.symbol);
        if (!q) return prev;
        const nextLtp =
          q.ltp !== null && Number.isFinite(q.ltp)
            ? q.ltp
            : q.preservedPreviousOnError
            ? prev.ltp ?? prev.currentPrice
            : null;
        const nextCurrentPrice =
          nextLtp !== null
            ? nextLtp
            : q.preservedPreviousOnError
            ? prev.currentPrice
            : null;
        const nextDailyChangePct =
          q.dailyChangePct !== undefined && q.dailyChangePct !== null
            ? q.dailyChangePct
            : prev.dailyChangePct;
        const nextQuoteTs = q.quoteTimestampIso ?? prev.quoteTimestampIso;
        if (
          prev.currentPrice === nextCurrentPrice &&
          prev.ltp === nextLtp &&
          prev.dailyChangePct === nextDailyChangePct &&
          prev.priceStatus === q.priceStatus &&
          prev.dataFreshness === q.dataFreshness &&
          prev.quoteTimestampIso === nextQuoteTs
        ) {
          return prev;
        }
        return {
          ...prev,
          currentPrice: nextCurrentPrice,
          ltp: nextLtp,
          dailyChangePct: nextDailyChangePct,
          candleClose: q.candleClose ?? prev.candleClose,
          priceStatus: q.priceStatus,
          dataFreshness: q.dataFreshness,
          quoteTimestampIso: nextQuoteTs,
          lastScannedAtIso: q.retrievedAtIso,
        };
      });

      setLastVisibleQuoteSyncIso(
        json.retrievedAtIso ?? new Date().toISOString()
      );
      setVisibleQuoteError(null);
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : "Backend unavailable — retaining last valid price";
      // Retain last valid prices and clearly mark cards STALE without flicker
      const visibleSet = new Set(visibleCardSymbols);
      setSnapshot((prev) => {
        let anyChanged = false;
        const nextEvaluated = prev.evaluatedStocks.map((stock) => {
          if (!visibleSet.has(stock.symbol)) return stock;
          const nextStatus: "STALE" | "UNAVAILABLE" =
            stock.currentPrice !== null ? "STALE" : "UNAVAILABLE";
          const nextFresh: "STALE" | "DATA_INVALID" =
            stock.currentPrice !== null ? "STALE" : "DATA_INVALID";
          if (
            stock.priceStatus === nextStatus &&
            stock.dataFreshness === nextFresh
          ) {
            return stock;
          }
          anyChanged = true;
          return {
            ...stock,
            priceStatus: nextStatus,
            dataFreshness: nextFresh,
          };
        });
        return anyChanged ? { ...prev, evaluatedStocks: nextEvaluated } : prev;
      });
      setVisibleQuoteError(msg);
    } finally {
      visibleQuoteInFlightRef.current = false;
    }
  }, [hasLoadedData, visibleCardSymbols]);

  useEffect(() => {
    if (!hasLoadedData || !autoRefreshEnabled || visibleCardSymbols.length === 0) {
      return;
    }
    const intervalMs = Math.max(5_000, autoRefreshIntervalSec * 1000);
    let timerId: ReturnType<typeof setInterval> | null = null;

    const startPolling = () => {
      if (timerId !== null) return;
      timerId = setInterval(() => {
        void refreshVisibleCardQuotes();
      }, intervalMs);
    };
    const stopPolling = () => {
      if (timerId !== null) {
        clearInterval(timerId);
        timerId = null;
      }
    };

    const handleVisibility = () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") {
        stopPolling();
      } else {
        void refreshVisibleCardQuotes();
        startPolling();
      }
    };

    if (typeof document === "undefined" || document.visibilityState !== "hidden") {
      void refreshVisibleCardQuotes();
      startPolling();
    }
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", handleVisibility);
    }

    return () => {
      stopPolling();
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", handleVisibility);
      }
    };
  }, [
    hasLoadedData,
    autoRefreshEnabled,
    autoRefreshIntervalSec,
    visibleCardSymbols,
    refreshVisibleCardQuotes,
  ]);

  const sortedWatchlist = useMemo(() => {
    const filtered = excludePendingRetestFromWatchlist(
      snapshot.breakoutWatchlist,
      pendingRetestSymbols
    ).filter((row) =>
      watchlistStatusFilter === "ALL"
        ? true
        : row.consolidationLifecycleState === watchlistStatusFilter
    );
    return filtered.slice().sort((a, b) => {
      switch (watchlistSortBy) {
        case "STRONGEST_IMPULSE":
          return b.impulseMovePct - a.impulseMovePct;
        case "TIGHTEST_CONSOLIDATION":
          return a.consolidationRangePct - b.consolidationRangePct;
        case "CLOSEST_BREAKOUT":
          return (
            Math.abs(a.distanceFromBreakoutPct) -
            Math.abs(b.distanceFromBreakoutPct)
          );
        case "VOLUME":
          return (b.relativeVolume ?? 0) - (a.relativeVolume ?? 0);
        case "AI_STOCK_SCORE":
          return (b.aiStockScore ?? -1) - (a.aiStockScore ?? -1);
      }
    });
  }, [snapshot.breakoutWatchlist, pendingRetestSymbols, watchlistSortBy, watchlistStatusFilter]);

  const { controls, overviewCounts, paperPnlSummary, universeTelemetry } = snapshot;

  const actualUniverseSize =
    universeTelemetry?.totalUniverseSize ?? snapshot.totalEvaluatedUniverseCount;
  const actualEvaluatedCount =
    universeTelemetry?.totalSymbolsEvaluated ??
    snapshot.totalEvaluatedUniverseCount;
  const actualScanPct =
    universeTelemetry && Number.isFinite(universeTelemetry.scanCompletionPct)
      ? universeTelemetry.scanCompletionPct
      : actualUniverseSize > 0
      ? Math.min(
          100,
          Math.round((actualEvaluatedCount / actualUniverseSize) * 1000) / 10
        )
      : 0;
  const isUniverseUnavailable =
    hasLoadedData &&
    !loading &&
    (actualEvaluatedCount === 0 ||
      universeTelemetry?.dataStatus === "UNAVAILABLE");
  const isUniverseStale =
    !loading &&
    actualEvaluatedCount > 0 &&
    (universeTelemetry?.dataStatus === "STALE" ||
      (universeTelemetry?.validMarketDataCount ?? 0) === 0);

  return (
    <section
      className="p-4 rounded-2xl bg-[#090d18] border border-cyan-500/30 space-y-5 text-slate-100"
      data-testid="phase20-ai-stock-pattern-dashboard"
    >
      {/* Header & Automation Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-3 border-b border-slate-800">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <Radar className="w-4 h-4 text-cyan-400" />
            <h2 className="text-sm font-bold text-slate-100 uppercase tracking-wider">
              Phase 21 — All AI Stocks Consolidation Auto Detection &amp; Complete Paper Trade Lifecycle
            </h2>
            <span
              className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold border ${
                actualEvaluatedCount > 0
                  ? "bg-cyan-500/15 text-cyan-300 border-cyan-500/30"
                  : "bg-rose-500/15 text-rose-300 border-rose-500/40"
              }`}
              data-testid="phase23-universe-scanned-badge"
            >
              ALL {actualEvaluatedCount} STOCKS SCANNED ({actualScanPct.toFixed(1)}% of {actualUniverseSize}) · PAPER ONLY
            </span>
          </div>
          <p className="text-xs text-slate-400 mt-1">
            Continuously scans {actualUniverseSize > 0 ? actualUniverseSize : "available"} AI Stock universe symbols for stock-specific consolidation patterns, confirmed breakouts, mandatory SL &amp; TP (2R), and automatic position monitoring through the existing Phase 13/14/15 Paper Trading &amp; Risk Engine.
            {universeTelemetry?.lastSuccessfulScanAtIso && (
              <span className="ml-2 text-slate-300 font-mono">
                Last Scan: {universeTelemetry.lastSuccessfulScanAtIso.slice(0, 19).replace("T", " ")} UTC
              </span>
            )}
          </p>
        </div>

        {/* Automation Controls */}
        <div
          className="flex flex-wrap items-center gap-2"
          data-testid="phase20-automation-controls"
        >
          <button
            type="button"
            onClick={() =>
              void handleUpdateControls({
                patternDetectionEnabled: !controls.patternDetectionEnabled,
              })
            }
            className={`px-2.5 py-1 rounded-lg text-[11px] font-mono font-bold border flex items-center gap-1 cursor-pointer ${
              controls.patternDetectionEnabled
                ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/40"
                : "bg-slate-900 text-slate-400 border-slate-700"
            }`}
          >
            <Power className="w-3 h-3" />
            <span>
              Pattern Detection:{" "}
              {controls.patternDetectionEnabled ? "ON" : "OFF"}
            </span>
          </button>

          <button
            type="button"
            onClick={() =>
              void handleUpdateControls({
                breakoutMonitoringEnabled: !controls.breakoutMonitoringEnabled,
              })
            }
            className={`px-2.5 py-1 rounded-lg text-[11px] font-mono font-bold border flex items-center gap-1 cursor-pointer ${
              controls.breakoutMonitoringEnabled
                ? "bg-cyan-500/20 text-cyan-300 border-cyan-500/40"
                : "bg-slate-900 text-slate-400 border-slate-700"
            }`}
          >
            <Activity className="w-3 h-3" />
            <span>
              Breakout Monitoring:{" "}
              {controls.breakoutMonitoringEnabled ? "ON" : "OFF"}
            </span>
          </button>

          <button
            type="button"
            onClick={() =>
              void handleUpdateControls({
                autoPaperTradeEnabled: !controls.autoPaperTradeEnabled,
              })
            }
            className={`px-2.5 py-1 rounded-lg text-[11px] font-mono font-bold border flex items-center gap-1 cursor-pointer ${
              controls.autoPaperTradeEnabled
                ? "bg-violet-500/25 text-violet-200 border-violet-400/50"
                : "bg-slate-900 text-amber-300 border-amber-500/40"
            }`}
            data-testid="phase20-auto-paper-toggle"
          >
            <Lock className="w-3 h-3" />
            <span>
              Auto Paper Trade: {controls.autoPaperTradeEnabled ? "ON" : "OFF"}
            </span>
          </button>

          <button
            type="button"
            onClick={() =>
              void handleUpdateControls({
                entriesPaused: !controls.entriesPaused,
              })
            }
            className={`px-2.5 py-1 rounded-lg text-[11px] font-mono font-bold border flex items-center gap-1 cursor-pointer ${
              controls.entriesPaused
                ? "bg-amber-500/20 text-amber-300 border-amber-500/40"
                : "bg-slate-900 text-slate-300 border-slate-700"
            }`}
          >
            {controls.entriesPaused ? (
              <>
                <Play className="w-3 h-3" />
                <span>Resume Entries</span>
              </>
            ) : (
              <>
                <Pause className="w-3 h-3" />
                <span>Pause New Entries</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() =>
              void handleUpdateControls({
                triggerKillSwitch: true,
                killSwitchReason:
                  "Manual Emergency Kill Switch triggered from AI Stock Pattern UI",
              })
            }
            className="px-2.5 py-1 rounded-lg text-[11px] font-mono font-bold bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 border border-rose-500/50 flex items-center gap-1 cursor-pointer"
          >
            <AlertOctagon className="w-3 h-3" />
            <span>Emergency Kill Switch</span>
          </button>

          {!hasLoadedData && (
            <button
              type="button"
              onClick={() => void loadSnapshot()}
              disabled={loading}
              data-testid="phase26224-ai-load-data-btn"
              className="px-2.5 py-1 rounded-lg text-[11px] font-mono bg-cyan-600 hover:bg-cyan-500 text-white font-bold border border-cyan-400/40 flex items-center gap-1 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3 h-3 ${loading ? "animate-spin" : ""}`} />
              <span>Load Data</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => void loadSnapshot()}
            disabled={loading}
            className="px-2.5 py-1 rounded-lg text-[11px] font-mono bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 flex items-center gap-1 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3 h-3 ${loading ? "animate-spin" : ""}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-200 text-xs font-mono flex items-center justify-between gap-3">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void loadSnapshot()}
            className="px-2.5 py-1 rounded bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/40 text-rose-100 shrink-0 cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {isUniverseUnavailable && (
        <div
          className="p-3.5 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-200 text-xs font-mono flex flex-col sm:flex-row sm:items-center justify-between gap-3"
          data-testid="phase23-universe-unavailable-banner"
        >
          <div className="space-y-1">
            <div className="font-bold text-rose-100">
              STOCK UNIVERSE DATA UNAVAILABLE ({actualScanPct.toFixed(1)}% Scanned)
            </div>
            <div className="text-[11px] text-rose-200/90">
              {universeTelemetry?.lastError ||
                "No persisted AI Stock universe OHLCV dataset is currently available on the backend. Refresh to recover from Supabase or NSE universe."}
            </div>
          </div>
          <button
            type="button"
            onClick={() => void loadSnapshot()}
            className="px-3 py-1.5 rounded-lg bg-rose-500/25 hover:bg-rose-500/35 border border-rose-400/50 text-rose-100 font-bold shrink-0 cursor-pointer"
          >
            Retry Universe Load
          </button>
        </div>
      )}

      {isUniverseStale && (
        <div
          className="p-3 rounded-xl bg-amber-500/15 border border-amber-500/40 text-amber-200 text-xs font-mono"
          data-testid="phase23-universe-stale-banner"
        >
          STALE MARKET DATA: {universeTelemetry?.staleDataCount ?? 0} symbol(s) have stale candles (&gt;48h old). Last-known-good snapshots are shown for inspection; stale data is blocked from new breakout/paper trade entries.
        </div>
      )}

      {/* TOP OVERVIEW CARDS + PHASE 21 LIFECYCLE & P&L STRIP */}
      <div
        className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5"
        data-testid="phase20-top-overview-cards"
      >
        <div className="p-3 rounded-xl bg-[#0d1322] border border-slate-800">
          <div className="text-[10px] font-mono text-slate-400 uppercase">
            1. AI Selected Stocks
          </div>
          <div className="text-lg font-mono font-bold text-slate-100 mt-1">
            {overviewCounts.aiSelectedStocksCount}
          </div>
          <div
            className={`text-[10px] font-mono ${
              actualEvaluatedCount > 0 ? "text-cyan-400" : "text-rose-400"
            }`}
            data-testid="phase23-universe-coverage-pct"
          >
            {actualEvaluatedCount > 0
              ? `${actualScanPct.toFixed(1)}% Universe Scanned (${universeTelemetry?.validMarketDataCount ?? actualEvaluatedCount} Valid)`
              : hasLoadedData
              ? "0.0% Universe Scanned (Unavailable)"
              : "Not Loaded — Click Load Data"}
          </div>
        </div>

        <div className="p-3 rounded-xl bg-[#0d1322] border border-slate-800">
          <div className="text-[10px] font-mono text-slate-400 uppercase">
            2. Previous Day Breakouts
          </div>
          <div className="text-lg font-mono font-bold text-emerald-300 mt-1">
            {overviewCounts.previousDayBreakoutsCount}
          </div>
          <div className="text-[10px] font-mono text-slate-400">
            Above Prev Day High
          </div>
        </div>

        <div className="p-3 rounded-xl bg-[#0d1322] border border-slate-800">
          <div className="text-[10px] font-mono text-slate-400 uppercase">
            3. Strong Bullish Impulses
          </div>
          <div className="text-lg font-mono font-bold text-cyan-300 mt-1">
            {overviewCounts.strongBullishImpulsesCount}
          </div>
          <div className="text-[10px] font-mono text-slate-400">
            2–3 Large Bull Candles
          </div>
        </div>

        <div className="p-3 rounded-xl bg-[#0d1322] border border-slate-800">
          <div className="text-[10px] font-mono text-slate-400 uppercase">
            4. Stocks in Consolidation
          </div>
          <div className="text-lg font-mono font-bold text-blue-300 mt-1">
            {overviewCounts.stocksInConsolidationCount}
          </div>
          <div className="text-[10px] font-mono text-slate-400">
            Post-Impulse Base
          </div>
        </div>

        <div className="p-3 rounded-xl bg-[#0d1322] border border-slate-800">
          <div className="text-[10px] font-mono text-slate-400 uppercase">
            5. Breakout Ready
          </div>
          <div className="text-lg font-mono font-bold text-amber-300 mt-1">
            {overviewCounts.breakoutReadyCount}
          </div>
          <div className="text-[10px] font-mono text-slate-400">
            Near Resistance Base
          </div>
        </div>

        <div className="p-3 rounded-xl bg-[#0d1322] border border-slate-800">
          <div className="text-[10px] font-mono text-slate-400 uppercase">
            6. Confirmed Breakouts
          </div>
          <div className="text-lg font-mono font-bold text-emerald-300 mt-1">
            {overviewCounts.confirmedBreakoutsCount}
          </div>
          <div className="text-[10px] font-mono text-slate-400">
            Completed Candle + Vol
          </div>
        </div>

        <div className="p-3 rounded-xl bg-[#0d1322] border border-slate-800">
          <div className="text-[10px] font-mono text-slate-400 uppercase">
            7. Active Paper Trades
          </div>
          <div className="text-lg font-mono font-bold text-violet-300 mt-1">
            {overviewCounts.activePaperTradesCount}
          </div>
          <div className="text-[10px] font-mono text-slate-400">
            TP Hit: {overviewCounts.tpHitClosedTradesCount} · SL Hit:{" "}
            {overviewCounts.slHitClosedTradesCount}
          </div>
        </div>
      </div>

      {/* Phase 21 P&L & Lifecycle Summary Bar */}
      <div
        className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl bg-slate-900/90 border border-slate-800 text-[11px] font-mono"
        data-testid="phase21-pnl-summary-strip"
      >
        <div className="flex flex-wrap items-center gap-3">
          <span>
            Realized P&amp;L:{" "}
            <strong
              className={
                paperPnlSummary.totalRealizedPnlInr >= 0
                  ? "text-emerald-300"
                  : "text-rose-300"
              }
            >
              {fmtPrice(paperPnlSummary.totalRealizedPnlInr)}
            </strong>
          </span>
          <span>
            Daily P&amp;L:{" "}
            <strong
              className={
                paperPnlSummary.dailyRealizedPnlInr >= 0
                  ? "text-emerald-300"
                  : "text-rose-300"
              }
            >
              {fmtPrice(paperPnlSummary.dailyRealizedPnlInr)}
            </strong>
          </span>
          <span>
            Unrealized P&amp;L:{" "}
            <strong
              className={
                paperPnlSummary.totalUnrealizedPnlInr >= 0
                  ? "text-cyan-300"
                  : "text-rose-300"
              }
            >
              {fmtPrice(paperPnlSummary.totalUnrealizedPnlInr)}
            </strong>
          </span>
          <span>
            Win Rate:{" "}
            <strong className="text-amber-300">
              {paperPnlSummary.winRatePct.toFixed(1)}% (
              {paperPnlSummary.winningTradesCount}W /{" "}
              {paperPnlSummary.losingTradesCount}L)
            </strong>
          </span>
        </div>
        <div className="text-slate-400">
          Invalidated Setups: {overviewCounts.invalidatedSetupsCount} · Equity:{" "}
          <strong className="text-slate-200">
            {fmtPrice(paperPnlSummary.currentEquityInr)}
          </strong>
        </div>
      </div>

      {/* DASHBOARD VIEW TABS */}
      <div className="flex items-center gap-2 flex-wrap border-b border-slate-800 pb-3">
        <button
          type="button"
          data-testid="active-setups-tab"
          onClick={() => setDashboardViewTab("OVERVIEW")}
          className={`px-3.5 py-2 rounded-xl text-xs font-semibold cursor-pointer flex items-center gap-1.5 border transition ${
            dashboardViewTab === "OVERVIEW"
              ? "bg-cyan-500/20 text-cyan-200 border-cyan-500/40"
              : "bg-slate-900 text-slate-400 border-slate-800 hover:text-slate-200"
          }`}
        >
          <Layers className="w-3.5 h-3.5" />
          <span>Active Setups &amp; Overview</span>
        </button>

        <button
          type="button"
          data-testid="waiting-for-retest-tab"
          onClick={() => setDashboardViewTab("WAITING_FOR_RETEST")}
          className={`px-3.5 py-2 rounded-xl text-xs font-semibold cursor-pointer flex items-center gap-1.5 border transition ${
            dashboardViewTab === "WAITING_FOR_RETEST"
              ? "bg-amber-500/20 text-amber-200 border-amber-500/50"
              : "bg-slate-900 text-slate-300 border-slate-800 hover:border-amber-500/40 hover:text-amber-200"
          }`}
        >
          <Clock className="w-3.5 h-3.5 text-amber-400" />
          <span>Waiting for Retest ({waitingForRetestCards.length})</span>
        </button>
      </div>

      {dashboardViewTab === "WAITING_FOR_RETEST" ? (
        <WaitingForRetestTabPanel
          cards={waitingForRetestCards}
          onSelectSymbol={onSelectSymbolForDrawer}
        />
      ) : (
        <>
      {/* DEDICATED BREAKOUT WATCHLIST (All Consolidating Stocks) */}
      <div
        className="p-4 rounded-xl bg-[#0d1322] border border-slate-800 space-y-3"
        data-testid="phase20-breakout-watchlist"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-bold text-slate-100 uppercase tracking-wider flex items-center gap-1.5">
              <TrendingUp className="w-4 h-4 text-amber-400" />
              <span>
                Bullish Impulse + Consolidation Breakout Watchlist (
                {sortedWatchlist.length})
              </span>
            </h3>
            <p className="text-[11px] text-slate-400">
              Displays stock-specific Consolidation High, Low, Range %, Duration, Strength Score, Entry, SL, TP, R:R, RVOL, Paper Trade Status, and Unrealized/Realized P&amp;L.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
            <Filter className="w-3.5 h-3.5 text-slate-400" />
            <select
              value={watchlistSortBy}
              onChange={(e) =>
                setWatchlistSortBy(e.target.value as typeof watchlistSortBy)
              }
              aria-label="Sort Breakout Watchlist"
              className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 text-slate-200"
            >
              <option value="CLOSEST_BREAKOUT">Sort: Closest Breakout</option>
              <option value="STRONGEST_IMPULSE">Sort: Strongest Impulse</option>
              <option value="TIGHTEST_CONSOLIDATION">
                Sort: Tightest Consolidation
              </option>
              <option value="VOLUME">Sort: Relative Volume</option>
              <option value="AI_STOCK_SCORE">Sort: AI Stock Score</option>
            </select>

            <select
              value={watchlistStatusFilter}
              onChange={(e) =>
                setWatchlistStatusFilter(
                  e.target.value as typeof watchlistStatusFilter
                )
              }
              aria-label="Filter Watchlist by Setup Status"
              className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 text-slate-200"
            >
              <option value="ALL">Setup Status: All</option>
              <option value="CONSOLIDATION_FORMING">
                Building Base (Forming)
              </option>
              <option value="CONSOLIDATION_VALID">Building Base (Valid)</option>
              <option value="BREAKOUT_READY">Ready for Breakout</option>
              <option value="BREAKOUT_CONFIRMED">Breakout Done</option>
              <option value="PAPER_TRADE_OPEN">Paper Trade Open</option>
              <option value="TP_HIT">Target Hit</option>
              <option value="SL_HIT">Stop Loss Hit</option>
              <option value="INVALIDATED">Setup Cancelled</option>
            </select>
          </div>
        </div>

        {sortedWatchlist.length === 0 ? (
          <p className="text-xs text-slate-400 font-mono py-2">
            No stocks match the current impulse + consolidation watchlist filter.
          </p>
        ) : (
          <div className="overflow-x-auto max-h-64 overflow-y-auto">
            <table className="w-full text-[11px] font-mono text-left">
              <thead className="text-slate-400 border-b border-slate-800">
                <tr>
                  <th className="py-1.5 px-2">Symbol</th>
                  <th className="py-1.5 px-2">Current Price</th>
                  <th className="py-1.5 px-2">Cons. Low – High</th>
                  <th className="py-1.5 px-2">Breakout Lvl</th>
                  <th className="py-1.5 px-2">Entry / SL / TP (R:R)</th>
                  <th className="py-1.5 px-2">Dur / Range / Str</th>
                  <th className="py-1.5 px-2">Vol / RVOL</th>
                  <th className="py-1.5 px-2">Setup Status</th>
                  <th className="py-1.5 px-2">Paper Trade / P&amp;L</th>
                  <th className="py-1.5 px-2">Price Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {sortedWatchlist.map((w) => (
                  <tr
                    key={w.symbol}
                    className="hover:bg-slate-900/60 cursor-pointer"
                    onClick={() => {
                      const found = snapshot.evaluatedStocks.find(
                        (s) => s.symbol === w.symbol
                      );
                      if (found) setSelectedDetailStock(found);
                    }}
                  >
                    <td className="py-1.5 px-2 font-bold text-slate-100">
                      {w.symbol}
                    </td>
                    <td className="py-1.5 px-2">{fmtPrice(w.currentPrice)}</td>
                    <td className="py-1.5 px-2 text-blue-300">
                      {fmtPrice(w.consolidationLow)} –{" "}
                      {fmtPrice(w.consolidationHigh)}
                    </td>
                    <td className="py-1.5 px-2 text-amber-300 font-bold">
                      {fmtPrice(w.breakoutLevel)} (
                      {fmtPct(w.distanceFromBreakoutPct)})
                    </td>
                    <td className="py-1.5 px-2 text-slate-200">
                      {fmtPrice(w.entryPrice)} /{" "}
                      <span className="text-rose-300">
                        {fmtPrice(w.stopLossPrice)}
                      </span>{" "}
                      /{" "}
                      <span className="text-emerald-300">
                        {fmtPrice(w.takeProfitPrice)}
                      </span>{" "}
                      {w.riskRewardRatio ? `(1:${w.riskRewardRatio})` : ""}
                    </td>
                    <td className="py-1.5 px-2">
                      {w.consolidationDurationCandles}B ·{" "}
                      {w.consolidationRangePct.toFixed(2)}% ·{" "}
                      <span className="text-cyan-300">
                        {w.consolidationStrengthScore}/100
                      </span>
                    </td>
                    <td className="py-1.5 px-2">
                      {w.volume.toLocaleString("en-IN")}{" "}
                      {w.relativeVolume ? `(${w.relativeVolume}x)` : ""}
                    </td>
                    <td className="py-1.5 px-2">
                      <Phase21LifecycleBadge
                        state={w.consolidationLifecycleState}
                      />
                    </td>
                    <td className="py-1.5 px-2">
                      <span className="font-bold">{w.paperTradeStatusLabel}</span>
                      {w.unrealizedPnlInr !== null && w.unrealizedPnlInr !== 0
                        ? ` (${fmtPrice(w.unrealizedPnlInr)})`
                        : w.realizedPnlInr !== null
                        ? ` (${fmtPrice(w.realizedPnlInr)})`
                        : ""}
                    </td>
                    <td className="py-1.5 px-2">
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                          w.dataStatus === "FRESH"
                            ? "bg-emerald-500/15 text-emerald-300"
                            : "bg-amber-500/15 text-amber-300"
                        }`}
                      >
                        {w.dataStatus}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* PHASE 26.2.49: BREAKOUT-TO-RETEST LIFECYCLE CATEGORIES */}
      <div
        data-testid="phase26249-breakout-retest-panel"
        className="p-4 rounded-xl bg-[#0d1322] border border-cyan-500/30 space-y-3"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-bold text-slate-100 uppercase tracking-wider flex items-center gap-1.5">
              <Activity className="w-4 h-4 text-cyan-400" />
              <span>Breakout → Retest Lifecycle &amp; 5-Session Expiry</span>
            </h3>
            <p className="text-[11px] text-slate-400">
              Confirmed breakouts leave Breakout and enter Retest (max 5 NSE trading sessions, excluding weekends &amp; holidays).
            </p>
          </div>
          <div className="flex items-center gap-1.5 text-[11px] font-mono">
            {(
              [
                {
                  id: "BREAKOUT",
                  label: `Breakout (${(snapshot.breakoutCategoryRecords ?? []).length})`,
                },
                {
                  id: "RETEST",
                  label: `Retest (${(snapshot.retestCategoryRecords ?? []).length})`,
                },
                {
                  id: "HISTORY",
                  label: `Expired/Failed (${(snapshot.retestHistoryRecords ?? []).length})`,
                },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setRetestCategoryTab(t.id)}
                className={`px-2.5 py-1 rounded border transition-colors ${
                  retestCategoryTab === t.id
                    ? "bg-cyan-500/20 text-cyan-200 border-cyan-500/50 font-bold"
                    : "bg-slate-900 text-slate-400 border-slate-700 hover:text-slate-200"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        {(() => {
          const rows =
            retestCategoryTab === "BREAKOUT"
              ? snapshot.breakoutCategoryRecords ?? []
              : retestCategoryTab === "RETEST"
              ? (snapshot.retestCategoryRecords ?? []).filter(
                  (r) => r.state !== "RETEST_PENDING"
                )
              : snapshot.retestHistoryRecords ?? [];
          if (rows.length === 0) {
            return (
              <div className="text-xs font-mono text-slate-500 py-2">
                No stocks currently in {retestCategoryTab} category.
              </div>
            );
          }
          return (
            <div className="overflow-x-auto">
              <table className="w-full text-[11px] font-mono">
                <thead>
                  <tr className="text-slate-400 border-b border-slate-800 text-left">
                    <th className="py-1.5 px-2">Symbol</th>
                    <th className="py-1.5 px-2">Direction</th>
                    <th className="py-1.5 px-2">Setup Status</th>
                    <th className="py-1.5 px-2">Breakout Level</th>
                    <th className="py-1.5 px-2">Current Price</th>
                    <th className="py-1.5 px-2">Retest Zone</th>
                    <th className="py-1.5 px-2">Sessions Left</th>
                    <th className="py-1.5 px-2">Next Step / Reason</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {rows.map((r) => (
                    <tr key={r.cycleId} className="hover:bg-slate-900/50">
                      <td className="py-1.5 px-2 font-bold text-cyan-300">
                        {r.symbol}
                      </td>
                      <td className="py-1.5 px-2">{r.direction}</td>
                      <td className="py-1.5 px-2">
                        <Phase21LifecycleBadge state={r.state} />
                      </td>
                      <td className="py-1.5 px-2">{fmtPrice(r.breakoutLevel)}</td>
                      <td className="py-1.5 px-2">
                        {fmtPrice(r.currentLtp)}{" "}
                        <span className="text-[9px] text-slate-400">
                          ({formatSimplePriceStatus(r.priceStatus)})
                        </span>
                      </td>
                      <td className="py-1.5 px-2">
                        {fmtPrice(r.breakoutLevel)} (±{fmtPrice(r.retestToleranceInr)})
                      </td>
                      <td className="py-1.5 px-2">
                        {r.sessionsRemaining}/{r.maxSessions} sessions left
                      </td>
                      <td className="py-1.5 px-2 text-slate-400 truncate max-w-[260px]">
                        {r.expiryReason ??
                          r.failureReason ??
                          r.retestReason ??
                          r.confirmationReason ??
                          "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        })()}
      </div>

      {/* STOCK CARDS GRID + INTERACTIVE STOCK DETAIL PANEL */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left 7 Columns: Stock Cards Grid */}
        <div className="lg:col-span-7 p-4 rounded-xl bg-[#0d1322] border border-slate-800 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <h3 className="text-xs font-bold text-slate-100 uppercase tracking-wider flex items-center gap-1.5">
              <Layers className="w-4 h-4 text-cyan-400" />
              <span>
                AI Stock Pattern &amp; Lifecycle Cards ({filteredStockCards.length})
              </span>
            </h3>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
                <input
                  type="text"
                  value={cardSearch}
                  onChange={(e) => setCardSearch(e.target.value)}
                  placeholder="Search symbol..."
                  className="pl-7 pr-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-100 w-36"
                />
              </div>
              <select
                value={cardPatternFilter}
                onChange={(e) =>
                  setCardPatternFilter(
                    e.target.value as typeof cardPatternFilter
                  )
                }
                aria-label="Filter Stock Cards by Pattern"
                className="px-2 py-1 rounded-lg bg-slate-900 border border-slate-700 text-xs font-mono text-slate-200"
              >
                <option value="ALL">All Universe Stocks</option>
                <option value="PREVIOUS_DAY_BREAKOUT">
                  Previous Day Breakout
                </option>
                <option value="BULLISH_IMPULSE">2–3 Candle Impulse</option>
                <option value="CONSOLIDATING">In Consolidation</option>
                <option value="BREAKOUT_READY">Breakout Ready</option>
                <option value="CONFIRMED">Breakout Done</option>
                <option value="PAPER_ACTIVE">Paper Trade OPEN</option>
                <option value="TP_HIT">TP HIT</option>
                <option value="SL_HIT">SL HIT</option>
                <option value="INVALIDATED">INVALIDATED</option>
              </select>
            </div>
          </div>

          {/* Visible-Cards Auto-Refresh Controls (max 20 symbols, read-only quotes) */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-950/70 border border-slate-800 text-[11px] font-mono">
            <div className="flex flex-wrap items-center gap-2 text-slate-300">
              <span
                className={`px-1.5 py-0.5 rounded font-bold ${
                  visibleQuoteError
                    ? "bg-amber-500/20 text-amber-300"
                    : autoRefreshEnabled
                    ? "bg-sky-500/20 text-sky-300"
                    : "bg-slate-800 text-slate-400"
                }`}
              >
                {visibleQuoteError
                  ? "STALE (RETAINED)"
                  : autoRefreshEnabled
                  ? `SILENT AUTO ${autoRefreshIntervalSec}s (Yahoo ~15m delayed)`
                  : "AUTO-REFRESH PAUSED"}
              </span>
              <span className="text-slate-400">
                Visible: {visibleCardSymbols.length}/20 max
              </span>
              {lastVisibleQuoteSyncIso && (
                <span className="text-slate-400">
                  Sync: {lastVisibleQuoteSyncIso.slice(11, 19)} UTC
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <select
                value={autoRefreshIntervalSec}
                onChange={(e) => setAutoRefreshIntervalSec(Number(e.target.value))}
                aria-label="Visible Cards Refresh Interval"
                className="px-2 py-0.5 rounded bg-slate-900 border border-slate-700 text-slate-200"
              >
                <option value={15}>15s</option>
                <option value={30}>30s</option>
                <option value={60}>60s</option>
              </select>
              <button
                type="button"
                onClick={() => setAutoRefreshEnabled((v) => !v)}
                className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700"
              >
                {autoRefreshEnabled ? "Pause" : "Resume"}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-[560px] overflow-y-auto pr-1">
            {filteredStockCards.slice(0, 20).map((stock) => {
              const isSelected = selectedDetailStock?.symbol === stock.symbol;
              const borderTone =
                stock.badgeColorTone === "GREEN"
                  ? "border-emerald-500/40"
                  : stock.badgeColorTone === "YELLOW"
                  ? "border-amber-500/40"
                  : stock.badgeColorTone === "RED"
                  ? "border-rose-500/40"
                  : "border-slate-800";

              return (
                <div
                  key={stock.symbol}
                  onClick={() => setSelectedDetailStock(stock)}
                  data-testid={`phase20-stock-card-${stock.symbol}`}
                  className={`p-3 rounded-xl bg-slate-950/80 border ${
                    isSelected
                      ? "border-cyan-400 ring-1 ring-cyan-400/40"
                      : borderTone
                  } hover:border-cyan-500/50 transition cursor-pointer space-y-2`}
                >
                  {/* Top Row */}
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-1.5">
                        <span className="text-sm font-bold font-mono text-slate-100">
                          {stock.symbol}
                        </span>
                        <span
                          className={`text-[9px] px-1.5 py-0.5 rounded font-mono font-bold ${
                            stock.dataFreshness === "FRESH"
                              ? "bg-emerald-500/15 text-emerald-300"
                              : stock.dataFreshness === "STALE"
                              ? "bg-amber-500/15 text-amber-300"
                              : "bg-rose-500/20 text-rose-300"
                          }`}
                        >
                          {formatSimplePriceStatus(stock.priceStatus, stock.dataFreshness)}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-400 truncate max-w-[160px]">
                        {stock.companyName}
                      </div>
                    </div>

                    <div className="text-right font-mono">
                      <div className="text-sm font-bold text-slate-100">
                        {fmtPrice(stock.ltp ?? stock.currentPrice)}
                      </div>
                      <div className="flex items-center justify-end gap-1 text-[9px]">
                        <span
                          className={`px-1 py-0.2 rounded font-bold ${
                            stock.priceStatus === "LIVE"
                              ? "bg-emerald-500/20 text-emerald-300"
                              : stock.priceStatus === "DELAYED"
                              ? "bg-sky-500/20 text-sky-300"
                              : stock.priceStatus === "STALE"
                              ? "bg-amber-500/20 text-amber-300"
                              : "bg-rose-500/20 text-rose-300"
                          }`}
                        >
                          {formatSimplePriceStatus(stock.priceStatus, stock.dataFreshness)}
                        </span>
                        <span className="text-slate-400">
                          {stock.quoteTimestampIso
                            ? `${stock.quoteTimestampIso.slice(11, 16)} UTC`
                            : "No TS"}
                        </span>
                      </div>
                      <div
                        className={`text-[10px] font-bold ${
                          (stock.dailyChangePct ?? 0) >= 0
                            ? "text-emerald-300"
                            : "text-rose-300"
                        }`}
                      >
                        {fmtPct(stock.dailyChangePct)}
                      </div>
                    </div>
                  </div>

                  {/* Setup Status & Pattern Badges */}
                  <div className="flex flex-wrap items-center gap-1">
                    <Phase21LifecycleBadge
                      state={
                        stock.retestLifecycle?.state ??
                        stock.consolidationLifecycleState
                      }
                    />
                    {stock.patternBadges.map((b) => (
                      <PatternBadgePill key={b} badge={b} />
                    ))}
                  </div>

                  {/* Simplified Trader-Friendly Card Metrics */}
                  <div className="grid grid-cols-2 gap-1.5 text-[10px] font-mono bg-slate-900/70 p-2 rounded-lg border border-slate-800/80">
                    <div>
                      <span className="text-slate-400">Breakout Level:</span>{" "}
                      <strong className="text-amber-300">
                        {fmtPrice(
                          stock.retestLifecycle?.breakoutLevel ??
                            stock.breakoutPrice
                        )}
                      </strong>
                    </div>
                    <div>
                      <span className="text-slate-400">Retest Zone:</span>{" "}
                      <strong className="text-blue-300">
                        {stock.retestLifecycle
                          ? `${fmtPrice(stock.retestLifecycle.breakoutLevel)} (±${fmtPrice(stock.retestLifecycle.retestToleranceInr)})`
                          : "—"}
                      </strong>
                    </div>
                    <div>
                      <span className="text-slate-400">Stop Loss:</span>{" "}
                      <strong className="text-rose-300">
                        {fmtPrice(stock.stopLossPrice)}
                      </strong>
                    </div>
                    <div>
                      <span className="text-slate-400">Target:</span>{" "}
                      <strong className="text-emerald-300">
                        {fmtPrice(stock.takeProfitPrice)}
                      </strong>
                    </div>
                    <div>
                      <span className="text-slate-400">Paper Trade:</span>{" "}
                      <strong
                        className={
                          stock.paperTradeStatusLabel === "TP_HIT" ||
                          stock.paperTradeStatusLabel === "OPEN"
                            ? "text-emerald-300"
                            : stock.paperTradeStatusLabel === "SL_HIT"
                            ? "text-rose-300"
                            : "text-slate-300"
                        }
                      >
                        {stock.paperTradeStatusLabel === "NONE"
                          ? "None"
                          : stock.paperTradeStatusLabel}
                        {stock.unrealizedPnlInr !== null &&
                        stock.unrealizedPnlInr !== 0
                          ? ` (${fmtPrice(stock.unrealizedPnlInr)})`
                          : stock.realizedPnlInr !== null
                          ? ` (${fmtPrice(stock.realizedPnlInr)})`
                          : ""}
                      </strong>
                    </div>
                    <div>
                      <span className="text-slate-400">Setup Status:</span>{" "}
                      <strong className="text-cyan-300">
                        {formatSimpleSetupStatus(
                          stock.retestLifecycle?.state ??
                            stock.consolidationLifecycleState
                        )}
                      </strong>
                    </div>
                  </div>

                  {/* Short Understandable Next-Step Reason */}
                  <div className="text-[11px] text-slate-300 bg-slate-900/40 px-2 py-1.5 rounded border border-slate-800/60 line-clamp-2">
                    {stock.retestLifecycle?.expiryReason ??
                      stock.retestLifecycle?.failureReason ??
                      stock.retestLifecycle?.retestReason ??
                      stock.retestLifecycle?.confirmationReason ??
                      stock.patternAnalysis.reasonForQualification}
                  </div>

                  {/* Timestamp & Full Research Link */}
                  <div className="flex items-center justify-between text-[10px] font-mono text-slate-400 pt-0.5">
                    <span>
                      TS:{" "}
                      {stock.dataTimestampIso
                        ? stock.dataTimestampIso.slice(0, 16)
                        : "Unavailable"}
                    </span>
                    {onSelectSymbolForDrawer && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectSymbolForDrawer(stock.symbol);
                        }}
                        className="text-cyan-300 hover:underline flex items-center gap-0.5"
                      >
                        <Eye className="w-3 h-3" />
                        <span>Full Research</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Right 5 Columns: Stock Detail Panel (Complete Lifecycle from Pattern Detection to Paper Trade Closure) */}
        <div
          className="lg:col-span-5 p-4 rounded-xl bg-[#0d1322] border border-slate-800 space-y-3"
          data-testid="phase20-stock-detail-panel"
        >
          {!selectedDetailStock ? (
            <div className="text-xs text-slate-400 font-mono py-8 text-center">
              Click any stock card or watchlist row to inspect its OHLCV Pattern Chart Markings, 10-State Consolidation &amp; Paper Trade Lifecycle, and AI Evidence Explanation.
            </div>
          ) : (
            <>
              <div className="flex items-start justify-between gap-2 pb-2 border-b border-slate-800">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-base font-bold font-mono text-slate-100">
                      {selectedDetailStock.symbol}
                    </span>
                    <Phase21LifecycleBadge
                      state={selectedDetailStock.consolidationLifecycleState}
                    />
                    <LifecycleStatusBadge
                      state={selectedDetailStock.primaryPatternStatus}
                    />
                  </div>
                  <div className="text-xs text-slate-400">
                    {selectedDetailStock.companyName} ·{" "}
                    {selectedDetailStock.primaryPatternDetected}
                  </div>
                </div>
                <div className="text-right font-mono space-y-1">
                  <div className="flex items-center justify-end gap-2">
                    <div className="text-sm font-bold text-slate-100">
                      {fmtPrice(selectedDetailStock.ltp ?? selectedDetailStock.currentPrice)}{" "}
                      <span
                        className={`text-[10px] ${
                          selectedDetailStock.priceStatus === "LIVE"
                            ? "text-emerald-300"
                            : selectedDetailStock.priceStatus === "DELAYED"
                            ? "text-cyan-300"
                            : "text-amber-300"
                        }`}
                      >
                        ({selectedDetailStock.priceStatus ?? selectedDetailStock.dataFreshness})
                      </span>
                    </div>
                    <button
                      type="button"
                      disabled={loading}
                      onClick={() =>
                        void handleRefreshSingleSymbol(selectedDetailStock.symbol)
                      }
                      className="px-2 py-0.5 rounded bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/40 text-cyan-200 text-[10px] font-bold disabled:opacity-50"
                    >
                      Refresh Quote
                    </button>
                  </div>
                  <div className="text-[10px] text-slate-400">
                    Quote:{" "}
                    {selectedDetailStock.quoteTimestampIso?.slice(0, 19) ??
                      selectedDetailStock.dataTimestampIso?.slice(0, 19) ??
                      "Unavailable"}
                    {selectedDetailStock.retrievedAtIso
                      ? ` · Refreshed: ${selectedDetailStock.retrievedAtIso.slice(0, 19)}`
                      : ""}
                    {selectedDetailStock.candleClose != null
                      ? ` · Candle Close: ${fmtPrice(selectedDetailStock.candleClose)}`
                      : ""}
                  </div>
                  <div className="text-[9px] text-slate-500">
                    Provider: {selectedDetailStock.priceSource ?? "YAHOO_FINANCE_NSE"}
                  </div>
                </div>
              </div>

              {(selectedDetailStock.priceStatus === "STALE" ||
                selectedDetailStock.priceStatus === "UNAVAILABLE" ||
                selectedDetailStock.dataFreshness !== "FRESH") && (
                <div
                  data-testid="stale-price-warning-banner"
                  className="p-2 rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-200 text-[11px] font-mono"
                >
                  Market Data Warning: {selectedDetailStock.symbol} quote is{" "}
                  {selectedDetailStock.priceStatus ?? selectedDetailStock.dataFreshness}.
                  Click Refresh Quote to fetch latest available data. Paper entries remain blocked on stale/unavailable quotes.
                </div>
              )}

              {/* Phase 21 Complete Lifecycle Stepper */}
              <div className="p-2.5 rounded-xl bg-slate-950/90 border border-slate-800 space-y-1.5">
                <div className="text-[10px] font-mono text-slate-400 uppercase">
                  Complete Pattern → Consolidation → Breakout → Paper Trade Lifecycle
                </div>
                <div className="flex flex-wrap items-center gap-1 text-[9px] font-mono">
                  {(
                    [
                      "IMPULSE_DETECTED",
                      "CONSOLIDATION_FORMING",
                      "CONSOLIDATION_VALID",
                      "BREAKOUT_READY",
                      "BREAKOUT_CONFIRMED",
                      "PAPER_TRADE_OPEN",
                      "TP_HIT",
                      "SL_HIT",
                      "INVALIDATED",
                    ] as const
                  ).map((st) => {
                    const isCurrent =
                      selectedDetailStock.consolidationLifecycleState === st;
                    return (
                      <span
                        key={st}
                        className={`px-1.5 py-0.5 rounded border ${
                          isCurrent
                            ? "bg-cyan-500/25 text-cyan-200 border-cyan-400 font-bold"
                            : "bg-slate-900 text-slate-500 border-slate-800"
                        }`}
                      >
                        {st}
                      </span>
                    );
                  })}
                </div>
              </div>

              {/* Visual OHLCV Candle & Pattern Level Markings */}
              <div className="p-3 rounded-xl bg-slate-950/90 border border-slate-800 space-y-2">
                <div className="text-[11px] font-bold font-mono text-cyan-300 uppercase flex items-center justify-between">
                  <span>
                    OHLCV Pattern Level Markings (
                    {selectedDetailStock.chartMarkings.candles.length} candles)
                  </span>
                  <span className="text-[10px] text-slate-400">
                    R:R{" "}
                    {selectedDetailStock.riskRewardRatio
                      ? `1:${selectedDetailStock.riskRewardRatio}`
                      : "1:2"}
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-1.5 text-[10px] font-mono">
                  <div className="p-1.5 rounded bg-slate-900 border border-slate-800">
                    <div className="text-slate-400">Prev Day H / L</div>
                    <div className="text-slate-200 font-bold">
                      {fmtPrice(
                        selectedDetailStock.chartMarkings.previousDayHigh
                      )}{" "}
                      /{" "}
                      {fmtPrice(
                        selectedDetailStock.chartMarkings.previousDayLow
                      )}
                    </div>
                  </div>
                  <div className="p-1.5 rounded bg-slate-900 border border-blue-500/30">
                    <div className="text-blue-300">Consolidation Box</div>
                    <div className="text-slate-100 font-bold">
                      {fmtPrice(
                        selectedDetailStock.chartMarkings.consolidationLow
                      )}{" "}
                      –{" "}
                      {fmtPrice(
                        selectedDetailStock.chartMarkings.consolidationHigh
                      )}
                    </div>
                  </div>
                  <div className="p-1.5 rounded bg-slate-900 border border-amber-500/30">
                    <div className="text-amber-300">Breakout Trigger Line</div>
                    <div className="text-amber-200 font-bold">
                      {fmtPrice(selectedDetailStock.chartMarkings.breakoutLine)}
                    </div>
                  </div>
                  <div className="p-1.5 rounded bg-slate-900 border border-cyan-500/30">
                    <div className="text-cyan-300">Entry Level</div>
                    <div className="text-slate-100 font-bold">
                      {fmtPrice(selectedDetailStock.entryPrice)}
                    </div>
                  </div>
                  <div className="p-1.5 rounded bg-slate-900 border border-rose-500/30">
                    <div className="text-rose-300">Stop Loss (SL)</div>
                    <div className="text-rose-200 font-bold">
                      {fmtPrice(selectedDetailStock.stopLossPrice)}
                    </div>
                  </div>
                  <div className="p-1.5 rounded bg-slate-900 border border-emerald-500/30">
                    <div className="text-emerald-300">Take Profit (TP)</div>
                    <div className="text-emerald-200 font-bold">
                      {fmtPrice(selectedDetailStock.takeProfitPrice)}
                    </div>
                  </div>
                </div>

                {selectedDetailStock.chartMarkings.candles.length > 0 && (
                  <div className="pt-1">
                    {(() => {
                      const cList = selectedDetailStock.chartMarkings.candles;
                      const allPrices = cList.flatMap((c) => [c.high, c.low]);
                      if (selectedDetailStock.takeProfitPrice) {
                        allPrices.push(selectedDetailStock.takeProfitPrice);
                      }
                      if (selectedDetailStock.stopLossPrice) {
                        allPrices.push(selectedDetailStock.stopLossPrice);
                      }
                      const minP = Math.min(...allPrices);
                      const maxP = Math.max(...allPrices);
                      const span = Math.max(1, maxP - minP);
                      const toY = (p: number) =>
                        110 - Math.round(((p - minP) / span) * 95);

                      return (
                        <svg
                          viewBox="0 0 320 120"
                          className="w-full h-28 bg-[#060911] rounded-lg border border-slate-800/80"
                          aria-label={`OHLCV pattern chart for ${selectedDetailStock.symbol}`}
                        >
                          {selectedDetailStock.chartMarkings.breakoutLine && (
                            <line
                              x1={0}
                              x2={320}
                              y1={toY(
                                selectedDetailStock.chartMarkings.breakoutLine
                              )}
                              y2={toY(
                                selectedDetailStock.chartMarkings.breakoutLine
                              )}
                              stroke="#f59e0b"
                              strokeDasharray="3 3"
                              strokeWidth={1}
                            />
                          )}
                          {selectedDetailStock.stopLossPrice && (
                            <line
                              x1={0}
                              x2={320}
                              y1={toY(selectedDetailStock.stopLossPrice)}
                              y2={toY(selectedDetailStock.stopLossPrice)}
                              stroke="#f43f5e"
                              strokeDasharray="2 2"
                              strokeWidth={1}
                            />
                          )}
                          {selectedDetailStock.takeProfitPrice && (
                            <line
                              x1={0}
                              x2={320}
                              y1={toY(selectedDetailStock.takeProfitPrice)}
                              y2={toY(selectedDetailStock.takeProfitPrice)}
                              stroke="#10b981"
                              strokeDasharray="2 2"
                              strokeWidth={1}
                            />
                          )}
                          {cList.map((c, idx) => {
                            const x =
                              12 +
                              Math.round(
                                (idx / Math.max(1, cList.length - 1)) * 296
                              );
                            const isBull = c.close >= c.open;
                            const yHigh = toY(c.high);
                            const yLow = toY(c.low);
                            const yTop = toY(Math.max(c.open, c.close));
                            const yBot = toY(Math.min(c.open, c.close));
                            const bodyH = Math.max(2, yBot - yTop);
                            return (
                              <g key={`${c.timestampIso}-${idx}`}>
                                <line
                                  x1={x}
                                  x2={x}
                                  y1={yHigh}
                                  y2={yLow}
                                  stroke={isBull ? "#34d399" : "#fb7185"}
                                  strokeWidth={1}
                                />
                                <rect
                                  x={x - 3}
                                  y={yTop}
                                  width={6}
                                  height={bodyH}
                                  fill={isBull ? "#10b981" : "#f43f5e"}
                                  rx={1}
                                />
                              </g>
                            );
                          })}
                        </svg>
                      );
                    })()}
                  </div>
                )}
              </div>

              {/* Pattern Analysis */}
              <div className="p-3 rounded-xl bg-slate-950/80 border border-slate-800 space-y-1.5 text-[11px] font-mono">
                <div className="font-bold text-slate-100 uppercase">
                  Pattern &amp; Consolidation Analysis
                </div>
                <div>
                  <span className="text-slate-400">Impulse Strength:</span>{" "}
                  <span className="text-cyan-300">
                    {selectedDetailStock.patternAnalysis.impulseStrengthSummary}
                  </span>
                </div>
                <div>
                  <span className="text-slate-400">Consolidation Base:</span>{" "}
                  <span className="text-blue-300">
                    {
                      selectedDetailStock.patternAnalysis
                        .consolidationDurationCandles
                    }{" "}
                    candles · Range{" "}
                    {selectedDetailStock.patternAnalysis
                      .consolidationRangePct !== null
                      ? `${selectedDetailStock.patternAnalysis.consolidationRangePct}%`
                      : "N/A"}{" "}
                    · Strength{" "}
                    {
                      selectedDetailStock.patternAnalysis
                        .consolidationStrengthScore
                    }
                    /100
                  </span>
                </div>
                <div>
                  <span className="text-slate-400">
                    Volume &amp; ATR Contraction:
                  </span>{" "}
                  <span className="text-slate-200">
                    Vol Ratio{" "}
                    {selectedDetailStock.consolidation.volumeContractionRatio ??
                      "—"}
                    x · ATR Ratio{" "}
                    {selectedDetailStock.consolidation.atrContractionRatio ??
                      "—"}
                    x
                  </span>
                </div>
                <div>
                  <span className="text-slate-400">Paper Trade &amp; P&amp;L:</span>{" "}
                  <span className="text-emerald-300 font-bold">
                    {selectedDetailStock.paperTradeStatusLabel}{" "}
                    {selectedDetailStock.canonicalExitReason
                      ? `[${selectedDetailStock.canonicalExitReason}]`
                      : ""}
                    {selectedDetailStock.unrealizedPnlInr !== null &&
                    selectedDetailStock.unrealizedPnlInr !== 0
                      ? ` · Unrealized ${fmtPrice(
                          selectedDetailStock.unrealizedPnlInr
                        )}`
                      : selectedDetailStock.realizedPnlInr !== null
                      ? ` · Realized ${fmtPrice(
                          selectedDetailStock.realizedPnlInr
                        )}`
                      : ""}
                  </span>
                </div>
                <div>
                  <span className="text-slate-400">Invalidation Rule:</span>{" "}
                  <span className="text-rose-300">
                    {selectedDetailStock.patternAnalysis.invalidatingCondition}
                  </span>
                </div>
              </div>

              {/* Evidence-Based AI Explanation */}
              <div className="p-3 rounded-xl bg-slate-950/80 border border-slate-800 space-y-1.5 text-[11px] font-mono">
                <div className="font-bold text-cyan-300 uppercase flex items-center gap-1">
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>AI Evidence Explanation (Zero Fabricated Reasons)</span>
                </div>
                <p className="text-slate-300">
                  <strong>Selection:</strong>{" "}
                  {selectedDetailStock.aiExplanation.whyStockSelected}
                </p>
                <p className="text-slate-300">
                  <strong>Consolidation Validity:</strong>{" "}
                  {selectedDetailStock.aiExplanation.whyConsolidationValid}
                </p>
                <p className="text-slate-300">
                  <strong>Confirmation Trigger:</strong>{" "}
                  {
                    selectedDetailStock.aiExplanation
                      .breakoutConfirmationPriceSummary
                  }
                </p>
                <p className="text-slate-400 text-[10px]">
                  {
                    selectedDetailStock.aiExplanation
                      .dataQualityAndTimestampSummary
                  }
                </p>
              </div>
            </>
          )}
        </div>
      </div>

      {/* AUTOMATIC TRADE VISIBILITY SECTION */}
      <div
        className="p-4 rounded-xl bg-[#0d1322] border border-slate-800 space-y-3"
        data-testid="phase20-auto-trade-visibility"
      >
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-xs font-bold text-slate-100 uppercase tracking-wider flex items-center gap-1.5">
              <ShieldAlert className="w-4 h-4 text-violet-400" />
              <span>
                Automatic Paper Trade Lifecycle Visibility (
                {snapshot.autoTradeVisibilityRows.length})
              </span>
            </h3>
            <p className="text-[11px] text-slate-400">
              Tracks every candidate from WAITING FOR BREAKOUT → BREAKOUT CONFIRMED → RISK CHECK → PAPER ORDER PLACED → POSITION OPEN → TARGET HIT (TAKE_PROFIT) / STOP LOSS HIT (STOP_LOSS) / EXITED / ORDER REJECTED.
            </p>
          </div>
          <span className="text-[10px] font-mono text-emerald-300">
            LIVE_TRADING=false · BROKER_EXECUTION=false · REAL_ORDERS=0
          </span>
        </div>

        {snapshot.autoTradeVisibilityRows.length === 0 ? (
          <p className="text-xs text-slate-400 font-mono">
            No automatic paper trade lifecycle rows recorded yet.
          </p>
        ) : (
          <div className="overflow-x-auto max-h-56 overflow-y-auto">
            <table className="w-full text-[11px] font-mono text-left">
              <thead className="text-slate-400 border-b border-slate-800">
                <tr>
                  <th className="py-1.5 px-2">Stock</th>
                  <th className="py-1.5 px-2">Lifecycle</th>
                  <th className="py-1.5 px-2">Breakout Lvl</th>
                  <th className="py-1.5 px-2">Entry</th>
                  <th className="py-1.5 px-2">Stop Loss (SL)</th>
                  <th className="py-1.5 px-2">Take Profit (TP)</th>
                  <th className="py-1.5 px-2">R:R</th>
                  <th className="py-1.5 px-2">Qty</th>
                  <th className="py-1.5 px-2">Order Status</th>
                  <th className="py-1.5 px-2">Current Price</th>
                  <th className="py-1.5 px-2">Unrealized / Realized P&amp;L</th>
                  <th className="py-1.5 px-2">Exit / Rejection Info</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {snapshot.autoTradeVisibilityRows.slice(0, 25).map((row) => (
                  <tr key={row.recordId}>
                    <td className="py-1.5 px-2 font-bold text-slate-100">
                      {row.symbol}
                    </td>
                    <td className="py-1.5 px-2">
                      <Phase21LifecycleBadge
                        state={row.consolidationLifecycleState}
                      />
                    </td>
                    <td className="py-1.5 px-2 text-amber-300">
                      {fmtPrice(row.breakoutLevel)}
                    </td>
                    <td className="py-1.5 px-2">{fmtPrice(row.entryPrice)}</td>
                    <td className="py-1.5 px-2 text-rose-300">
                      {fmtPrice(row.stopLossPrice)}
                    </td>
                    <td className="py-1.5 px-2 text-emerald-300">
                      {fmtPrice(row.targetPrice)}
                    </td>
                    <td className="py-1.5 px-2">
                      {row.riskRewardRatio ? `1:${row.riskRewardRatio}` : "—"}
                    </td>
                    <td className="py-1.5 px-2">{row.quantity}</td>
                    <td className="py-1.5 px-2">
                      <TradeVisibilityStatusPill status={row.orderStatus} />
                    </td>
                    <td className="py-1.5 px-2">
                      {fmtPrice(row.currentPrice)}
                    </td>
                    <td
                      className={`py-1.5 px-2 font-bold ${
                        (row.realizedPnlInr ?? row.unrealizedPnlInr ?? 0) >= 0
                          ? "text-emerald-300"
                          : "text-rose-300"
                      }`}
                    >
                      {row.realizedPnlInr !== null
                        ? `${fmtPrice(row.realizedPnlInr)} (Realized)`
                        : row.unrealizedPnlInr !== null
                        ? `${fmtPrice(row.unrealizedPnlInr)} (${fmtPct(
                            row.unrealizedPnlPct
                          )})`
                        : "—"}
                    </td>
                    <td className="py-1.5 px-2 text-slate-300">
                      {row.canonicalExitReason ??
                        row.rejectionReason ??
                        row.exitStatus ??
                        "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
        </>
      )}
    </section>
  );
}
