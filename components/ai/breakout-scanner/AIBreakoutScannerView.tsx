"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  Radar,
  RefreshCw,
  Search,
  CheckCircle2,
  Clock,
  Layers,
  AlertTriangle,
  ArrowLeft,
  Sparkles,
  Loader2,
  ShieldAlert,
  History,
  TrendingUp,
  Box,
  GitCommitHorizontal,
  Activity,
} from "lucide-react";
import { useAIScannerData } from "../../../lib/ai/useAIScannerData";
import type { Phase20PatternScannerSnapshot } from "../../../lib/ai/aiStockPatternPhase20Types";
import { dashboardDataStore } from "../../../lib/stores/dashboardDataStore";
import { supabase } from "../../../lib/supabase";
import { createPatternSnapshotCoordinator } from "../../../lib/ai/patternSnapshotHydrator";
import {
  buildWaitingForRetestCards,
  selectPendingRetestRecords,
} from "../../../lib/ai/waitingForRetestHelpers";
import {
  buildAiStocksSummaryMetrics,
  buildVcpReadyCards,
  selectBreakoutSetups,
  selectHistorySetups,
  selectOverviewSetups,
  selectQualifiedConsolidations,
  selectQualifiedImpulseMoves,
  selectFundamentalRangeBoxSetups,
  selectLongTrendlineBreakouts,
  selectImpulse4hTrendlineSetups,
  type AiStocksMainTabId,
  type VcpReadyCardItem,
} from "../../../lib/ai/aiStocksPageHelpers";
import type {
  AIStockVcpSummary,
  AIStocksBridgeQueryResponse,
} from "../../../lib/ai/aiBreakoutTypes";
import { selectCanonicalAutomatedPaperPositions } from "../../../lib/ai/automatedPaperTradeHelpers";
import { selectEntryDiagnostics } from "../../../lib/ai/entryDiagnosticsHelpers";
import { AiStocksEntryDiagnosticsSection } from "./AiStocksEntryDiagnosticsSection";
import { AIBreakoutStockDetailDrawer } from "./AIBreakoutStockDetailDrawer";
import { ScannerSetupChartModal } from "./ScannerSetupChartModal";
import { WaitingForRetestTabPanel } from "./WaitingForRetestTabPanel";
import { AiStocksOverviewTab } from "./AiStocksOverviewTab";
import { AiStocksBreakoutSetupsTab } from "./AiStocksBreakoutSetupsTab";
import { AiStocksConsolidationTab } from "./AiStocksConsolidationTab";
import { AiStocksImpulseMoveTab } from "./AiStocksImpulseMoveTab";
import { AiStocksFundamentalRangeBoxTab } from "./AiStocksFundamentalRangeBoxTab";
import { AiStocksVcpReadyTab } from "./AiStocksVcpReadyTab";
import { AiStocksLongTrendlineBreakoutTab } from "./AiStocksLongTrendlineBreakoutTab";
import { AiStocksImpulse4hTrendlineTab } from "./AiStocksImpulse4hTrendlineTab";
import { AiStocksPaperTradesTab } from "./AiStocksPaperTradesTab";
import { AiStocksHistoryTab } from "./AiStocksHistoryTab";

export function AIBreakoutScannerView() {
  const [activeTab, setActiveTab] = useState<AiStocksMainTabId>("overview");
  const [chartModalSymbol, setChartModalSymbol] = useState<string | null>(null);
  const [symbolInput, setSymbolInput] = useState("");
  const [evaluatingSymbol, setEvaluatingSymbol] = useState(false);
  const [selectedSymbol, setSelectedSymbol] = useState<string | null>(null);
  const [patternLoading, setPatternLoading] = useState(false);
  const [patternError, setPatternError] = useState<string | null>(null);
  const [vcpItems, setVcpItems] = useState<VcpReadyCardItem[]>([]);
  const [vcpBySymbol, setVcpBySymbol] = useState<Record<string, AIStockVcpSummary>>({});
  const [vcpLoading, setVcpLoading] = useState(false);
  const [vcpError, setVcpError] = useState<string | null>(null);
  const vcpLoadedOnceRef = useRef(false);

  const [patternSnapshot, setPatternSnapshot] =
    useState<Phase20PatternScannerSnapshot | null>(null);
  const authUserIdRef = useRef<string | null>(null);
  const patternCoordinatorRef = useRef(
    createPatternSnapshotCoordinator({
      onSnapshot: (snapshot) => {
        setPatternSnapshot(snapshot);
        dashboardDataStore.setModuleData("aiPatternScanner", snapshot);
      },
      onClearSnapshot: () => {
        setPatternSnapshot(null);
        dashboardDataStore.setModuleData("aiPatternScanner", null);
      },
      onLoadingChange: (isLoading) => {
        setPatternLoading(isLoading);
      },
      onErrorChange: (err) => {
        setPatternError(err);
      },
    })
  );

  const {
    reportsBySymbol,
    pipelineLedger,
    bridgeCounts,
    apiDiagnostics,
    loading,
    runningScan,
    backendError,
    loadingDetail,
    detailError,
    allRecords,
    conviction85Records,
    breakoutWatchRecords,
    confirmedRecords,
    loadScannerData,
    runDiscoveryScan: handleRunDiscoveryScan,
    fetchStockDetail: handleFetchStockDetail,
    closeActivePaperTrade,
  } = useAIScannerData(true);

  useEffect(() => {
    let active = true;
    const coordinator = patternCoordinatorRef.current;

    const syncSession = (userId: string | null) => {
      if (!active) return;
      authUserIdRef.current = userId;
      const { shouldHydrate } = coordinator.setAuthenticatedUser(userId);
      if (shouldHydrate && userId) {
        void coordinator.loadSnapshot(userId);
      }
    };

    void supabase.auth
      .getSession()
      .then(({ data }) => {
        syncSession(data.session?.user?.id ?? null);
      })
      .catch(() => {
        syncSession(null);
      });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      syncSession(session?.user?.id ?? null);
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  const loadPatternSnapshot = useCallback(async () => {
    const coordinator = patternCoordinatorRef.current;
    let userId = authUserIdRef.current;
    if (!userId) {
      const { data } = await supabase.auth.getSession().catch(() => ({
        data: { session: null },
      }));
      userId = data.session?.user?.id ?? null;
      authUserIdRef.current = userId;
      coordinator.setAuthenticatedUser(userId);
    }
    if (!userId) {
      setPatternError("Please sign in to load your AI stock setups.");
      return;
    }
    await coordinator.loadSnapshot(userId, { force: true });
  }, []);

  const handleOpenView = (symbol: string) => {
    const clean = symbol.trim().toUpperCase();
    if (!clean) return;
    setChartModalSymbol(clean);
  };

  const handleEvaluateSymbol = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = symbolInput
      .trim()
      .toUpperCase()
      .replace(/^NSE:/, "")
      .replace(/\.NS$/, "");
    if (!clean) return;
    setEvaluatingSymbol(true);
    await handleFetchStockDetail(clean);
    setSelectedSymbol(clean);
    setEvaluatingSymbol(false);
  };

  const pendingRetestRecords = useMemo(
    () =>
      selectPendingRetestRecords({
        retestCategoryRecords: patternSnapshot?.retestCategoryRecords,
        evaluatedStocks: patternSnapshot?.evaluatedStocks,
      }),
    [patternSnapshot]
  );

  const waitingForRetestCards = useMemo(
    () =>
      buildWaitingForRetestCards({
        pendingRecords: pendingRetestRecords,
        evaluatedStocks: patternSnapshot?.evaluatedStocks,
      }),
    [pendingRetestRecords, patternSnapshot]
  );

  const overviewItems = useMemo(
    () =>
      selectOverviewSetups({
        scannerSnapshot: patternSnapshot,
        breakoutWatchRecords,
        conviction85Records,
      }),
    [patternSnapshot, breakoutWatchRecords, conviction85Records]
  );

  const breakoutSetupItems = useMemo(
    () =>
      selectBreakoutSetups({
        scannerSnapshot: patternSnapshot,
        confirmedRecords,
      }),
    [patternSnapshot, confirmedRecords]
  );

  const consolidationItems = useMemo(
    () =>
      selectQualifiedConsolidations({
        scannerSnapshot: patternSnapshot,
      }),
    [patternSnapshot]
  );

  const impulseMoveItems = useMemo(
    () =>
      selectQualifiedImpulseMoves({
        scannerSnapshot: patternSnapshot,
      }),
    [patternSnapshot]
  );

  const fundamentalRangeBoxItems = useMemo(
    () =>
      selectFundamentalRangeBoxSetups({
        scannerSnapshot: patternSnapshot,
      }),
    [patternSnapshot]
  );

  const longTrendlineItems = useMemo(
    () =>
      selectLongTrendlineBreakouts({
        scannerSnapshot: patternSnapshot,
      }),
    [patternSnapshot]
  );

  const impulse4hTrendlineItems = useMemo(
    () =>
      selectImpulse4hTrendlineSetups({
        scannerSnapshot: patternSnapshot,
      }),
    [patternSnapshot]
  );

  const loadVcpSetups = useCallback(
    async (force = false) => {
      setVcpLoading(true);
      setVcpError(null);
      try {
        const candidateSyms: string[] = [];
        const seen = new Set<string>();
        const pushSym = (raw?: string | null) => {
          const clean = (raw ?? "").trim().toUpperCase();
          if (!clean || seen.has(clean) || candidateSyms.length >= 35) return;
          seen.add(clean);
          candidateSyms.push(clean);
        };
        for (const x of breakoutSetupItems) pushSym(x.symbol);
        for (const x of overviewItems) pushSym(x.symbol);
        for (const x of fundamentalRangeBoxItems) pushSym(x.symbol);
        for (const x of longTrendlineItems) pushSym(x.symbol);

        const qs = new URLSearchParams({
          tab: "VCP_READY",
          limit: "100",
        });
        if (candidateSyms.length > 0) {
          qs.set("symbols", candidateSyms.join(","));
        }
        if (force) qs.set("force", "true");

        const res = await fetch(`/api/ai/stocks-bridge?${qs.toString()}`, {
          cache: "no-store",
        });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const json = (await res.json()) as AIStocksBridgeQueryResponse;
        if (!json?.ok || !Array.isArray(json.items)) {
          throw new Error("Invalid VCP bridge response");
        }
        const cards = buildVcpReadyCards(json.items);
        const map: Record<string, AIStockVcpSummary> = {};
        for (const item of json.items) {
          if (item?.vcp && item.vcp.barsCount >= 250) {
            map[item.symbol.trim().toUpperCase()] = item.vcp;
          }
        }
        setVcpItems(cards);
        setVcpBySymbol(map);
        vcpLoadedOnceRef.current = true;
      } catch (err: unknown) {
        setVcpError(
          err instanceof Error ? `VCP load failed: ${err.message}` : "VCP load failed."
        );
      } finally {
        setVcpLoading(false);
      }
    },
    [breakoutSetupItems, overviewItems, fundamentalRangeBoxItems, longTrendlineItems]
  );

  useEffect(() => {
    if (vcpLoadedOnceRef.current || loading || vcpLoading) return;
    if (allRecords.length > 0 || patternSnapshot) {
      vcpLoadedOnceRef.current = true;
      void loadVcpSetups(false);
    }
  }, [allRecords.length, patternSnapshot, loading, vcpLoading, loadVcpSetups]);

  const vcpActionableCount = useMemo(
    () =>
      vcpItems.filter(
        (item) => item.vcpStage === "READY" || item.vcpStage === "BREAKOUT"
      ).length,
    [vcpItems]
  );

  const handleManualRefresh = useCallback(async () => {
    await Promise.all([loadScannerData(true), loadPatternSnapshot()]);
    void loadVcpSetups(true);
  }, [loadScannerData, loadPatternSnapshot, loadVcpSetups]);

  const canonicalPaperPositions = useMemo(
    () =>
      selectCanonicalAutomatedPaperPositions({
        scannerSnapshot: patternSnapshot,
        userId: authUserIdRef.current,
      }),
    [patternSnapshot]
  );

  const entryDiagnosticItems = useMemo(
    () =>
      selectEntryDiagnostics({
        scannerSnapshot: patternSnapshot,
        userId: authUserIdRef.current,
      }),
    [patternSnapshot]
  );

  const handleCloseAutomatedPaperTrade = useCallback(
    async (tradeId: string, exitPrice: number) => {
      const { authenticatedFetch } = await import(
        "../../../lib/auth/authenticatedFetch"
      );
      const res = await authenticatedFetch("/api/paper/auto-breakout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "CLOSE_POSITION_MANUALLY",
          tradeId,
          exitPrice,
          reason: "Manual exit from AI Stocks Paper Trades tab",
        }),
      });
      if (res.ok) {
        await loadPatternSnapshot();
      }
    },
    [loadPatternSnapshot]
  );

  const historyItems = useMemo(
    () =>
      selectHistorySetups({
        scannerSnapshot: patternSnapshot,
        closedPaperPositions: canonicalPaperPositions.closedPositions.map((p) => ({
          tradeId: p.id,
          symbol: p.symbol,
          companyName: p.companyName,
          entryPrice: p.entryPrice,
          exitPrice: p.closePrice ?? p.currentPrice ?? undefined,
          realizedPnlInr: p.pnlInr ?? undefined,
          exitReason: p.exitReason ?? undefined,
          closedAtIso: p.closedAtIso ?? undefined,
        })),
      }),
    [patternSnapshot, canonicalPaperPositions.closedPositions]
  );

  const summary = useMemo(
    () =>
      buildAiStocksSummaryMetrics({
        stocksFoundCount: bridgeCounts?.totalEvaluatedStocks ?? allRecords.length,
        scannerSnapshot: patternSnapshot,
        confirmedRecords,
        openPaperPositionsCount: canonicalPaperPositions.openPositions.length,
      }),
    [
      bridgeCounts?.totalEvaluatedStocks,
      allRecords.length,
      patternSnapshot,
      confirmedRecords,
      canonicalPaperPositions.openPositions.length,
    ]
  );

  const selectedStockRecord = useMemo(
    () => allRecords.find((r) => r.symbol === selectedSymbol) ?? null,
    [allRecords, selectedSymbol]
  );

  const lastUpdatedIso =
    patternSnapshot?.generatedAtIso ??
    bridgeCounts?.scannerProgress?.lastSuccessfulScanTimestampIso ??
    apiDiagnostics.latest4hBlockTimestampIst ??
    null;

  const isMarketOpen = Boolean(bridgeCounts?.marketSession?.isMarketOpen);
  const isBusy = loading || patternLoading || runningScan;

  return (
    <div className="space-y-5 max-w-7xl mx-auto font-sans text-slate-100">
      {/* TOP HEADER */}
      <header className="p-5 rounded-2xl bg-[#0d1322] border border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2.5 flex-wrap">
            <Link
              href="/"
              className="text-xs px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 flex items-center gap-1"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Terminal</span>
            </Link>
            <h1 className="text-xl font-bold text-slate-100 flex items-center gap-2">
              <Radar className="w-5 h-5 text-cyan-400" />
              <span>AI Stocks</span>
            </h1>
            <span
              className={`text-[11px] px-2.5 py-0.5 rounded-full font-semibold border ${
                isMarketOpen
                  ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/35"
                  : "bg-slate-800 text-slate-300 border-slate-700"
              }`}
            >
              {isMarketOpen ? "Market Open" : "Market Closed"}
            </span>
            <span className="text-[11px] px-2.5 py-0.5 rounded-full font-semibold bg-cyan-500/10 text-cyan-300 border border-cyan-500/30">
              {runningScan ? "Scanning..." : "Paper Trading Only"}
            </span>
          </div>

          <p className="text-xs text-slate-400">
            Automatically discovered stocks and trading setups.
            {lastUpdatedIso && (
              <span className="ml-2 font-mono text-slate-400">
                · Last updated:{" "}
                {lastUpdatedIso.slice(0, 16).replace("T", " ")} UTC
              </span>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <form
            onSubmit={(e) => void handleEvaluateSymbol(e)}
            className="flex items-center gap-1.5"
          >
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
              <input
                type="text"
                value={symbolInput}
                onChange={(e) => setSymbolInput(e.target.value)}
                placeholder="Check symbol..."
                className="pl-8 pr-2.5 py-1.5 rounded-xl bg-slate-900 border border-slate-700 text-xs text-slate-100 w-36 focus:outline-none focus:border-cyan-500/50"
              />
            </div>
            <button
              type="submit"
              disabled={evaluatingSymbol}
              className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-slate-200 cursor-pointer disabled:opacity-50"
            >
              {evaluatingSymbol ? "Checking..." : "Check"}
            </button>
          </form>

          <button
            type="button"
            onClick={() => void handleRunDiscoveryScan()}
            disabled={runningScan}
            className="px-3.5 py-1.5 rounded-xl bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-500/40 text-xs font-semibold text-cyan-200 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            {runningScan ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Sparkles className="w-3.5 h-3.5" />
            )}
            <span>{runningScan ? "Scanning..." : "Scan Now"}</span>
          </button>

          <button
            type="button"
            data-testid="ai-stocks-manual-refresh"
            onClick={() => void handleManualRefresh()}
            disabled={isBusy}
            className="px-3.5 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-slate-200 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isBusy ? "animate-spin" : ""}`} />
            <span>Refresh</span>
          </button>
        </div>
      </header>

      {/* 4 SUMMARY CARDS */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div
          data-testid="summary-stocks-found"
          className="p-4 rounded-2xl bg-[#0d1322] border border-slate-800"
        >
          <div className="text-xs text-slate-400">Stocks Found</div>
          <div className="text-2xl font-bold font-mono text-slate-100 mt-1">
            {summary.stocksFound.toLocaleString("en-IN")}
          </div>
        </div>

        <div
          data-testid="summary-breakouts-confirmed"
          className="p-4 rounded-2xl bg-[#0d1322] border border-slate-800"
        >
          <div className="text-xs text-slate-400">Breakouts Confirmed</div>
          <div className="text-2xl font-bold font-mono text-emerald-300 mt-1">
            {summary.breakoutsConfirmed}
          </div>
        </div>

        <div
          data-testid="summary-waiting-retest"
          className="p-4 rounded-2xl bg-[#0d1322] border border-slate-800"
        >
          <div className="text-xs text-slate-400">Waiting for Retest</div>
          <div className="text-2xl font-bold font-mono text-amber-300 mt-1">
            {summary.waitingForRetest}
          </div>
        </div>

        <div
          data-testid="summary-paper-open"
          className="p-4 rounded-2xl bg-[#0d1322] border border-slate-800"
        >
          <div className="text-xs text-slate-400">Paper Trades Open</div>
          <div className="text-2xl font-bold font-mono text-violet-300 mt-1">
            {summary.paperTradesOpen}
          </div>
        </div>
      </div>

      {/* Notices */}
      {(backendError || patternError) && (
        <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-200 text-xs flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
            <span>{patternError ?? backendError}</span>
          </div>
          <button
            type="button"
            onClick={() => void handleManualRefresh()}
            disabled={isBusy}
            className="px-3 py-1 rounded-lg bg-amber-500/20 border border-amber-400/40 text-amber-100 font-semibold cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {/* 5 MAIN NAVIGATION TABS */}
      <nav
        aria-label="AI Stocks Sections"
        className="flex items-center gap-2 flex-wrap border-b border-slate-800 pb-3"
      >
        <button
          type="button"
          data-testid="tab-overview"
          onClick={() => setActiveTab("overview")}
          className={`px-4 py-2 rounded-xl text-xs font-semibold cursor-pointer flex items-center gap-1.5 border transition ${
            activeTab === "overview"
              ? "bg-cyan-500/20 text-cyan-200 border-cyan-500/40"
              : "bg-slate-900 text-slate-300 border-slate-800 hover:text-slate-100"
          }`}
        >
          <Layers className="w-3.5 h-3.5" />
          <span>Overview ({overviewItems.length})</span>
        </button>

        <button
          type="button"
          data-testid="tab-waiting-for-retest"
          onClick={() => setActiveTab("waiting_for_retest")}
          className={`px-4 py-2 rounded-xl text-xs font-semibold cursor-pointer flex items-center gap-1.5 border transition ${
            activeTab === "waiting_for_retest"
              ? "bg-amber-500/20 text-amber-200 border-amber-500/50"
              : "bg-slate-900 text-slate-300 border-slate-800 hover:border-amber-500/40 hover:text-amber-200"
          }`}
        >
          <Clock className="w-3.5 h-3.5 text-amber-400" />
          <span>Waiting for Retest ({waitingForRetestCards.length})</span>
        </button>

        <button
          type="button"
          data-testid="tab-breakout-setups"
          onClick={() => setActiveTab("breakout_setups")}
          className={`px-4 py-2 rounded-xl text-xs font-semibold cursor-pointer flex items-center gap-1.5 border transition ${
            activeTab === "breakout_setups"
              ? "bg-emerald-500/20 text-emerald-200 border-emerald-500/40"
              : "bg-slate-900 text-slate-300 border-slate-800 hover:text-emerald-200"
          }`}
        >
          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
          <span>Breakout Setups ({breakoutSetupItems.length})</span>
        </button>

        <button
          type="button"
          data-testid="tab-consolidation"
          onClick={() => setActiveTab("consolidation")}
          className={`px-4 py-2 rounded-xl text-xs font-semibold cursor-pointer flex items-center gap-1.5 border transition ${
            activeTab === "consolidation"
              ? "bg-blue-500/20 text-blue-200 border-blue-500/40"
              : "bg-slate-900 text-slate-300 border-slate-800 hover:text-blue-200"
          }`}
        >
          <Layers className="w-3.5 h-3.5 text-blue-400" />
          <span>Consolidation ({consolidationItems.length})</span>
        </button>

        <button
          type="button"
          data-testid="tab-impulse-move"
          onClick={() => setActiveTab("impulse_move")}
          className={`px-4 py-2 rounded-xl text-xs font-semibold cursor-pointer flex items-center gap-1.5 border transition ${
            activeTab === "impulse_move"
              ? "bg-emerald-500/20 text-emerald-200 border-emerald-500/40"
              : "bg-slate-900 text-slate-300 border-slate-800 hover:text-emerald-200"
          }`}
        >
          <TrendingUp className="w-3.5 h-3.5 text-emerald-400" />
          <span>Impulse Move ({impulseMoveItems.length})</span>
        </button>

        <button
          type="button"
          data-testid="tab-fundamental-range-box"
          onClick={() => setActiveTab("fundamental_range_box")}
          className={`px-4 py-2 rounded-xl text-xs font-semibold cursor-pointer flex items-center gap-1.5 border transition ${
            activeTab === "fundamental_range_box"
              ? "bg-indigo-500/20 text-indigo-200 border-indigo-500/40"
              : "bg-slate-900 text-slate-300 border-slate-800 hover:text-indigo-200"
          }`}
        >
          <Box className="w-3.5 h-3.5 text-indigo-400" />
          <span>Fundamental Range Box ({fundamentalRangeBoxItems.length})</span>
        </button>

        <button
          type="button"
          data-testid="tab-vcp-ready"
          onClick={() => {
            setActiveTab("vcp_ready");
            if (!vcpLoadedOnceRef.current && !vcpLoading) {
              vcpLoadedOnceRef.current = true;
              void loadVcpSetups(false);
            }
          }}
          title={`${vcpItems.length} evaluated with >= 250 daily bars`}
          className={`px-4 py-2 rounded-xl text-xs font-semibold cursor-pointer flex items-center gap-1.5 border transition ${
            activeTab === "vcp_ready"
              ? "bg-emerald-500/20 text-emerald-200 border-emerald-500/40"
              : "bg-slate-900 text-slate-300 border-slate-800 hover:text-emerald-200"
          }`}
        >
          <TrendingUp className="w-3.5 h-3.5 text-emerald-400" />
          <span>VCP Ready ({vcpActionableCount})</span>
        </button>

        <button
          type="button"
          data-testid="tab-long-trendline-breakout"
          onClick={() => setActiveTab("long_trendline_breakout")}
          className={`px-4 py-2 rounded-xl text-xs font-semibold cursor-pointer flex items-center gap-1.5 border transition ${
            activeTab === "long_trendline_breakout"
              ? "bg-teal-500/20 text-teal-200 border-teal-500/40"
              : "bg-slate-900 text-slate-300 border-slate-800 hover:text-teal-200"
          }`}
        >
          <GitCommitHorizontal className="w-3.5 h-3.5 text-teal-400" />
          <span>1–2M Trendline Breakout ({longTrendlineItems.length})</span>
        </button>

        <button
          type="button"
          data-testid="tab-impulse-4h-trendline"
          onClick={() => setActiveTab("impulse_4h_trendline")}
          className={`px-4 py-2 rounded-xl text-xs font-semibold cursor-pointer flex items-center gap-1.5 border transition ${
            activeTab === "impulse_4h_trendline"
              ? "bg-amber-500/20 text-amber-200 border-amber-500/40"
              : "bg-slate-900 text-slate-300 border-slate-800 hover:text-amber-200"
          }`}
        >
          <Activity className="w-3.5 h-3.5 text-amber-400" />
          <span>4H Impulse Trendline ({impulse4hTrendlineItems.length})</span>
        </button>

        <button
          type="button"
          data-testid="tab-paper-trades"
          onClick={() => setActiveTab("paper_trades")}
          className={`px-4 py-2 rounded-xl text-xs font-semibold cursor-pointer flex items-center gap-1.5 border transition ${
            activeTab === "paper_trades"
              ? "bg-violet-500/20 text-violet-200 border-violet-500/40"
              : "bg-slate-900 text-slate-300 border-slate-800 hover:text-violet-200"
          }`}
        >
          <ShieldAlert className="w-3.5 h-3.5 text-violet-400" />
          <span>
            Paper Trades ({canonicalPaperPositions.openPositions.length})
          </span>
        </button>

        <button
          type="button"
          data-testid="tab-history"
          onClick={() => setActiveTab("history")}
          className={`px-4 py-2 rounded-xl text-xs font-semibold cursor-pointer flex items-center gap-1.5 border transition ${
            activeTab === "history"
              ? "bg-slate-800 text-slate-100 border-slate-600"
              : "bg-slate-900 text-slate-300 border-slate-800 hover:text-slate-100"
          }`}
        >
          <History className="w-3.5 h-3.5" />
          <span>History ({historyItems.length})</span>
        </button>
      </nav>

      {/* TAB CONTENT */}
      {activeTab === "overview" && (
        <div className="space-y-6">
          <AiStocksOverviewTab
            items={overviewItems}
            vcpBySymbol={vcpBySymbol}
            onSelectSymbol={(sym) => handleOpenView(sym)}
          />
          <AiStocksEntryDiagnosticsSection
            items={entryDiagnosticItems}
            loading={patternLoading}
            error={patternError}
            onSelectSymbol={(sym) => handleOpenView(sym)}
          />
        </div>
      )}

      {activeTab === "waiting_for_retest" && (
        <WaitingForRetestTabPanel
          cards={waitingForRetestCards}
          onSelectSymbol={(sym) => handleOpenView(sym)}
        />
      )}

      {activeTab === "breakout_setups" && (
        <div className="space-y-6">
          <AiStocksBreakoutSetupsTab
            items={breakoutSetupItems}
            vcpBySymbol={vcpBySymbol}
            onSelectSymbol={(sym) => handleOpenView(sym)}
          />
          <AiStocksEntryDiagnosticsSection
            items={entryDiagnosticItems}
            loading={patternLoading}
            error={patternError}
            onSelectSymbol={(sym) => handleOpenView(sym)}
          />
        </div>
      )}

      {activeTab === "consolidation" && (
        <AiStocksConsolidationTab
          items={consolidationItems}
          onSelectSymbol={(sym) => handleOpenView(sym)}
        />
      )}

      {activeTab === "impulse_move" && (
        <AiStocksImpulseMoveTab
          items={impulseMoveItems}
          onSelectSymbol={(sym) => handleOpenView(sym)}
        />
      )}

      {activeTab === "fundamental_range_box" && (
        <AiStocksFundamentalRangeBoxTab
          items={fundamentalRangeBoxItems}
          vcpBySymbol={vcpBySymbol}
          onSelectSymbol={(sym) => handleOpenView(sym)}
        />
      )}

      {activeTab === "vcp_ready" && (
        <AiStocksVcpReadyTab
          items={vcpItems}
          loading={vcpLoading}
          error={vcpError}
          onRefresh={() => void loadVcpSetups(true)}
          onSelectSymbol={(sym) => handleOpenView(sym)}
        />
      )}

      {activeTab === "long_trendline_breakout" && (
        <AiStocksLongTrendlineBreakoutTab
          items={longTrendlineItems}
          vcpBySymbol={vcpBySymbol}
          onSelectSymbol={(sym) => handleOpenView(sym)}
        />
      )}

      {activeTab === "impulse_4h_trendline" && (
        <AiStocksImpulse4hTrendlineTab
          items={impulse4hTrendlineItems}
          onSelectSymbol={(sym) => handleOpenView(sym)}
        />
      )}

      {activeTab === "paper_trades" && (
        <AiStocksPaperTradesTab
          openPositions={canonicalPaperPositions.openPositions}
          closedPositions={canonicalPaperPositions.closedPositions}
          onClosePosition={(tradeId, price) =>
            void handleCloseAutomatedPaperTrade(tradeId, price)
          }
        />
      )}

      {activeTab === "history" && <AiStocksHistoryTab items={historyItems} />}

      {/* Annotated Pattern Chart Modal */}
      <ScannerSetupChartModal
        symbol={chartModalSymbol}
        activeTab={activeTab}
        evaluatedRecord={
          chartModalSymbol
            ? patternSnapshot?.evaluatedStocks.find(
                (s) => s.symbol === chartModalSymbol
              ) ?? null
            : null
        }
        retestRecord={
          chartModalSymbol
            ? patternSnapshot?.retestCategoryRecords?.find(
                (r) => r.symbol === chartModalSymbol
              ) ?? null
            : null
        }
        onClose={() => setChartModalSymbol(null)}
        onOpenResearchDrawer={(sym) => {
          setSelectedSymbol(sym);
          if (!reportsBySymbol[sym]) {
            void handleFetchStockDetail(sym);
          }
        }}
      />

      {/* Stock Detail Drawer */}
      <AIBreakoutStockDetailDrawer
        stock={selectedStockRecord}
        loadingDetail={loadingDetail}
        detailError={detailError}
        onClose={() => setSelectedSymbol(null)}
        onRefreshDetail={(sym) => void handleFetchStockDetail(sym)}
      />
    </div>
  );
}
