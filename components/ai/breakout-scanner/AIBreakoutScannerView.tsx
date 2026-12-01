"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import {
  Radar,
  RefreshCw,
  Search,
  Eye,
  ShieldAlert,
  TrendingUp,
  CheckCircle2,
  Clock,
  Layers,
  AlertTriangle,
  ArrowLeft,
  Sparkles,
  Loader2,
  Lock,
  Edit3,
  Check,
  Target,
  Activity,
  Database,
} from "lucide-react";
import {
  filterPipelineRowsByStage,
  type AIBreakoutPipelineRow,
  type AIBreakoutPipelineStageFilter,
  type AIBreakoutRejectionReasonCode,
  type AIBreakoutSetupQualityCategory,
  type AIBreakoutSetupStatus,
  type AIBreakoutTabId,
  type AIEvidenceQualityFilter,
  type AIStockUnifiedLifecycleStatus,
} from "../../../lib/ai/aiBreakoutScannerHelpers";
import { useAIScannerData } from "../../../lib/ai/useAIScannerData";
import {
  AI_BREAKOUT_AUTO_PAPER_ENABLED,
  AI_BREAKOUT_PAPER_LABEL,
  type AIBreakoutLifecycleStage,
} from "../../../lib/ai/aiBreakoutPaperStore";
import { AIBreakoutStockDetailDrawer } from "./AIBreakoutStockDetailDrawer";
import { DedicatedPaperTradingDeskView } from "../../paper/DedicatedPaperTradingDeskView";
import { FourHourImpulseConsolidationResearchPanel } from "./FourHourImpulseConsolidationResearchPanel";
import { Phase9EdgeDiscoveryDashboardPanel } from "./Phase9EdgeDiscoveryDashboardPanel";
import { Phase11ProspectiveSignalJournalPanel } from "./Phase11ProspectiveSignalJournalPanel";
import { AIStockPatternAndPaperTradeDashboard } from "./AIStockPatternAndPaperTradeDashboard";

const DEFAULT_PAGE_SIZE = 25;

function fmtPrice(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "Unavailable";
  return `₹${val.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fmtPct(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "—";
  return `${val >= 0 ? "+" : ""}${val.toFixed(2)}%`;
}

function fmtRange(low: number | null | undefined, high: number | null | undefined): string {
  if ((low === null || low === undefined) && (high === null || high === undefined)) {
    return "Unavailable";
  }
  if (low !== null && low !== undefined && high !== null && high !== undefined) {
    return `${fmtPrice(low)} – ${fmtPrice(high)}`;
  }
  return fmtPrice(low ?? high);
}

function UnifiedLifecycleBadge({ status }: { status: AIStockUnifiedLifecycleStatus }) {
  switch (status) {
    case "PAPER_TRADE_ACTIVE":
      return (
        <span className="text-[10px] px-2 py-0.5 rounded-full font-mono font-bold bg-violet-500/20 text-violet-300 border border-violet-500/40">
          PAPER_TRADE_ACTIVE
        </span>
      );
    case "PAPER_TRADE_PENDING":
      return (
        <span className="text-[10px] px-2 py-0.5 rounded-full font-mono font-bold bg-fuchsia-500/20 text-fuchsia-300 border border-fuchsia-500/40">
          PAPER_TRADE_PENDING
        </span>
      );
    case "BREAKOUT_CONFIRMED":
      return (
        <span className="text-[10px] px-2 py-0.5 rounded-full font-mono font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
          BREAKOUT_CONFIRMED
        </span>
      );
    case "BREAKOUT_WATCH":
      return (
        <span className="text-[10px] px-2 py-0.5 rounded-full font-mono font-bold bg-amber-500/20 text-amber-300 border border-amber-500/40">
          BREAKOUT_WATCH
        </span>
      );
    case "SETUP_FORMING":
      return (
        <span className="text-[10px] px-2 py-0.5 rounded-full font-mono font-bold bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
          SETUP_FORMING
        </span>
      );
    case "QUALIFIED":
      return (
        <span className="text-[10px] px-2 py-0.5 rounded-full font-mono font-bold bg-blue-500/15 text-blue-300 border border-blue-500/30">
          QUALIFIED
        </span>
      );
    case "WAIT_INSUFFICIENT_DATA":
      return (
        <span className="text-[10px] px-2 py-0.5 rounded-full font-mono font-bold bg-slate-800 text-amber-200 border border-amber-500/30">
          WAIT / INSUFFICIENT DATA
        </span>
      );
    case "CLOSED":
      return (
        <span className="text-[10px] px-2 py-0.5 rounded-full font-mono font-bold bg-emerald-500/25 text-emerald-200 border border-emerald-400/50">
          CLOSED
        </span>
      );
    case "INVALIDATED":
      return (
        <span className="text-[10px] px-2 py-0.5 rounded-full font-mono font-bold bg-slate-800 text-rose-300 border border-rose-500/30">
          INVALIDATED
        </span>
      );
    case "EXPIRED":
      return (
        <span className="text-[10px] px-2 py-0.5 rounded-full font-mono font-bold bg-slate-800 text-slate-300 border border-slate-700">
          EXPIRED
        </span>
      );
  }
}

function LifecycleStageBadge({ stage }: { stage: AIBreakoutLifecycleStage }) {
  switch (stage) {
    case "PAPER_TRADE_ACTIVE":
      return (
        <span className="text-[10px] px-2 py-0.5 rounded-full font-mono font-bold bg-violet-500/20 text-violet-300 border border-violet-500/40">
          PAPER_TRADE_ACTIVE
        </span>
      );
    case "PAPER_TRADE_PENDING":
      return (
        <span className="text-[10px] px-2 py-0.5 rounded-full font-mono font-bold bg-fuchsia-500/20 text-fuchsia-300 border border-fuchsia-500/40">
          PAPER_TRADE_PENDING
        </span>
      );
    case "BREAKOUT_CONFIRMED":
      return (
        <span className="text-[10px] px-2 py-0.5 rounded-full font-mono font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
          BREAKOUT_CONFIRMED
        </span>
      );
    case "BREAKOUT_WATCH":
      return (
        <span className="text-[10px] px-2 py-0.5 rounded-full font-mono font-bold bg-amber-500/20 text-amber-300 border border-amber-500/40">
          BREAKOUT_WATCH
        </span>
      );
    case "SETUP_FORMING":
    case "QUALIFIED":
      return (
        <span className="text-[10px] px-2 py-0.5 rounded-full font-mono font-bold bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
          {stage}
        </span>
      );
    case "TARGET_HIT":
      return (
        <span className="text-[10px] px-2 py-0.5 rounded-full font-mono font-bold bg-emerald-500/25 text-emerald-200 border border-emerald-400/50">
          TARGET_HIT
        </span>
      );
    case "STOP_LOSS_HIT":
      return (
        <span className="text-[10px] px-2 py-0.5 rounded-full font-mono font-bold bg-rose-500/20 text-rose-300 border border-rose-500/40">
          STOP_LOSS_HIT
        </span>
      );
    case "SETUP_INVALIDATED":
    case "EXPIRED":
      return (
        <span className="text-[10px] px-2 py-0.5 rounded-full font-mono font-bold bg-slate-800 text-rose-300 border border-rose-500/30">
          {stage}
        </span>
      );
  }
}

function SetupQualityAndRejectionBadges({
  setupQuality,
  rejectionReason,
}: {
  setupQuality?: AIBreakoutSetupQualityCategory;
  rejectionReason?: AIBreakoutRejectionReasonCode | null;
}) {
  return (
    <div className="flex items-center gap-1 flex-wrap mt-1">
      {setupQuality && (
        <span
          className={`text-[9px] px-1.5 py-0.5 rounded font-mono font-semibold border ${
            setupQuality === "HIGH_QUALITY"
              ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/40"
              : setupQuality === "WATCH"
              ? "bg-cyan-500/15 text-cyan-300 border-cyan-500/30"
              : setupQuality === "WEAK_SETUP"
              ? "bg-amber-500/15 text-amber-300 border-amber-500/30"
              : "bg-slate-800 text-slate-400 border-slate-700"
          }`}
        >
          {setupQuality}
        </span>
      )}
      {rejectionReason && (
        <span className="text-[9px] px-1.5 py-0.5 rounded font-mono bg-rose-500/10 text-rose-300 border border-rose-500/30">
          {rejectionReason}
        </span>
      )}
    </div>
  );
}

const PIPELINE_STAGE_FILTERS: Array<{
  id: AIBreakoutPipelineStageFilter;
  label: string;
}> = [
  { id: "ALL_EVALUATED", label: "All Evaluated Lifecycle" },
  { id: "ALL_85_CANDIDATES", label: "AI Conviction 85+" },
  { id: "PRIORITY_4H_85", label: "4H Priority Score 85+" },
  { id: "SETUP_FORMING", label: "Setup Forming" },
  { id: "BREAKOUT_WATCH", label: "Breakout Watch" },
  { id: "BREAKOUT_CONFIRMED", label: "Confirmed Breakout" },
  { id: "PAPER_TRADE_PENDING", label: "Paper Trade Pending" },
  { id: "PAPER_TRADE_ACTIVE", label: "Paper Trade Active" },
  { id: "CLOSED", label: "Closed Paper Trades" },
  { id: "INVALIDATED", label: "Invalidated" },
  { id: "WAIT_INSUFFICIENT_DATA", label: "WAIT / Insufficient Data" },
];

export function AIBreakoutScannerView() {
  const [activeTab, setActiveTab] = useState<AIBreakoutTabId>("all");
  const [pipelineStageFilter, setPipelineStageFilter] =
    useState<AIBreakoutPipelineStageFilter>("ALL_EVALUATED");

  const {
    reportsBySymbol,
    pipelineLedger,
    pipelineRows,
    bridgeCounts,
    apiDiagnostics,
    loading,
    runningScan,
    backendError,
    loadingDetail,
    detailError,
    pipelineError,
    allRecords,
    conviction85Records,
    priority4h85Records,
    setupFormingRecords,
    breakoutWatchRecords,
    confirmedRecords,
    loadScannerData,
    runDiscoveryScan: handleRunDiscoveryScan,
    fetchStockDetail: handleFetchStockDetail,
    updateSetupManualStopLoss,
    updateActiveTradeManualStopLoss,
    closeActivePaperTrade,
    setPaperAutomationConfig,
  } = useAIScannerData(true);

  // Filters & Pagination for All AI Evaluated Stocks
  const [searchQuery, setSearchQuery] = useState("");
  const [scoreFilter, setScoreFilter] = useState<
    | "ALL"
    | "AI_CONVICTION_85_PLUS"
    | "AI_CONVICTION_SCORED"
    | "PRIORITY_4H_85_PLUS"
    | "FUNDAMENTAL_SCORED"
  >("ALL");
  const [sectorFilter, setSectorFilter] = useState("ALL");
  const [lifecycleFilter, setLifecycleFilter] = useState<
    "ALL" | AIStockUnifiedLifecycleStatus
  >("ALL");
  const [evidenceFilter, setEvidenceFilter] = useState<AIEvidenceQualityFilter>("ALL");
  const [sortBy, setSortBy] = useState<
    | "priority_4h_desc"
    | "ai_conviction_desc"
    | "fundamental_desc"
    | "symbol_asc"
    | "price_desc"
    | "distance_asc"
  >("priority_4h_desc");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);

  // Pipeline pagination & search
  const [pipelineSearch, setPipelineSearch] = useState("");
  const [pipelinePage, setPipelinePage] = useState(1);

  // Setup Forming pagination & search
  const [formingSearch, setFormingSearch] = useState("");
  const [formingPage, setFormingPage] = useState(1);

  // Breakout Watch pagination & search
  const [watchSearch, setWatchSearch] = useState("");
  const [watchPage, setWatchPage] = useState(1);

  // On-demand single symbol evaluation
  const [symbolInput, setSymbolInput] = useState("");
  const [evaluatingSymbol, setEvaluatingSymbol] = useState(false);

  // Inline Manual Stop Loss Editor in Pipeline View
  const [editingSymbolSl, setEditingSymbolSl] = useState<string | null>(null);
  const [manualSlDraft, setManualSlDraft] = useState<string>("");
  const [slFeedback, setSlFeedback] = useState<string | null>(null);

  // Stock Detail Drawer
  const [selectedSymbol, setSelectedSymbol] = useState<string | null>(null);

  const handleOpenView = (symbol: string) => {
    const clean = symbol.toUpperCase();
    setSelectedSymbol(clean);
    if (!reportsBySymbol[clean]) {
      void handleFetchStockDetail(clean);
    }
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

  const handleSavePipelineManualSl = async (row: AIBreakoutPipelineRow) => {
    setSlFeedback(null);
    const val = Number(manualSlDraft);
    const refEntry = row.entryPrice ?? row.breakoutTriggerPrice ?? row.currentPrice ?? 0;
    if (!Number.isFinite(val) || val <= 0) {
      setSlFeedback("Enter a valid positive Stop Loss price.");
      return;
    }
    if (refEntry > 0 && val >= refEntry) {
      setSlFeedback(
        `For LONG positions, Stop Loss (₹${val.toFixed(2)}) must be below Entry Price (₹${refEntry.toFixed(2)}).`
      );
      return;
    }
    try {
      if (row.activePaperTradeId) {
        await updateActiveTradeManualStopLoss({
          tradeId: row.activePaperTradeId,
          newStopLoss: val,
          reason: "Updated from Single AI Breakout Pipeline table",
          explicitUserWidenConfirmed: true,
        });
      } else if (row.setupId) {
        await updateSetupManualStopLoss({
          setupId: row.setupId,
          manualStopLoss: val,
          reason: "Configured Manual SL from Single AI Breakout Pipeline table",
        });
      }
      setEditingSymbolSl(null);
      setSlFeedback(`Saved Manual Stop Loss ₹${val.toFixed(2)} for ${row.symbol}.`);
    } catch (err: unknown) {
      setSlFeedback(err instanceof Error ? err.message : "Failed to update Stop Loss");
    }
  };

  const filteredPipelineRows = useMemo(() => {
    const byStage = filterPipelineRowsByStage(pipelineRows, pipelineStageFilter);
    const q = pipelineSearch.trim().toLowerCase();
    if (!q) return byStage;
    return byStage.filter(
      (r) =>
        r.symbol.toLowerCase().includes(q) ||
        r.companyName.toLowerCase().includes(q)
    );
  }, [pipelineRows, pipelineStageFilter, pipelineSearch]);

  const totalPipelinePages = Math.max(
    1,
    Math.ceil(filteredPipelineRows.length / pageSize)
  );
  const paginatedPipelineRows = filteredPipelineRows.slice(
    (pipelinePage - 1) * pageSize,
    pipelinePage * pageSize
  );

  const sectors = useMemo(() => {
    const set = new Set<string>();
    for (const r of allRecords) {
      if (r.sector) set.add(r.sector);
    }
    return Array.from(set).sort();
  }, [allRecords]);

  const filteredAllRecords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = allRecords.filter((r) => {
      if (
        q &&
        !r.symbol.toLowerCase().includes(q) &&
        !r.companyName.toLowerCase().includes(q) &&
        !(r.sector ?? "").toLowerCase().includes(q)
      ) {
        return false;
      }
      if (
        scoreFilter === "AI_CONVICTION_85_PLUS" &&
        (r.aiConvictionScore ?? -1) < 85
      ) {
        return false;
      }
      if (scoreFilter === "AI_CONVICTION_SCORED" && r.aiConvictionScore === null) {
        return false;
      }
      if (
        scoreFilter === "PRIORITY_4H_85_PLUS" &&
        (r.strategy03Priority4hScore ?? -1) < 85
      ) {
        return false;
      }
      if (
        scoreFilter === "FUNDAMENTAL_SCORED" &&
        r.fundamentalResearchScore === null
      ) {
        return false;
      }
      if (sectorFilter !== "ALL" && r.sector !== sectorFilter) {
        return false;
      }
      if (
        lifecycleFilter !== "ALL" &&
        r.unifiedLifecycleStatus !== lifecycleFilter
      ) {
        return false;
      }
      if (evidenceFilter === "STALE" && r.freshnessStatus !== "STALE") {
        return false;
      }
      if (evidenceFilter === "FRESH" && r.freshnessStatus !== "FRESH") {
        return false;
      }
      if (
        evidenceFilter !== "ALL" &&
        evidenceFilter !== "STALE" &&
        evidenceFilter !== "FRESH" &&
        r.verificationStatus !== evidenceFilter
      ) {
        return false;
      }
      return true;
    });

    list.sort((a, b) => {
      if (sortBy === "symbol_asc") return a.symbol.localeCompare(b.symbol);
      if (sortBy === "price_desc")
        return (b.currentPrice ?? -1) - (a.currentPrice ?? -1);
      if (sortBy === "distance_asc") {
        const da =
          a.distanceToBreakoutPct !== null && a.distanceToBreakoutPct >= 0
            ? a.distanceToBreakoutPct
            : 9999;
        const db =
          b.distanceToBreakoutPct !== null && b.distanceToBreakoutPct >= 0
            ? b.distanceToBreakoutPct
            : 9999;
        return da - db;
      }
      if (sortBy === "ai_conviction_desc") {
        if ((b.aiConvictionScore ?? -1) !== (a.aiConvictionScore ?? -1)) {
          return (b.aiConvictionScore ?? -1) - (a.aiConvictionScore ?? -1);
        }
        return (
          (b.fundamentalResearchScore ?? -1) - (a.fundamentalResearchScore ?? -1)
        );
      }
      if (sortBy === "fundamental_desc") {
        if (
          (b.fundamentalResearchScore ?? -1) !==
          (a.fundamentalResearchScore ?? -1)
        ) {
          return (
            (b.fundamentalResearchScore ?? -1) -
            (a.fundamentalResearchScore ?? -1)
          );
        }
        return (
          (b.strategy03Priority4hScore ?? -1) -
          (a.strategy03Priority4hScore ?? -1)
        );
      }
      // priority_4h_desc default
      if (
        (b.strategy03Priority4hScore ?? -1) !==
        (a.strategy03Priority4hScore ?? -1)
      ) {
        return (
          (b.strategy03Priority4hScore ?? -1) -
          (a.strategy03Priority4hScore ?? -1)
        );
      }
      if (
        (b.fundamentalResearchScore ?? -1) !==
        (a.fundamentalResearchScore ?? -1)
      ) {
        return (
          (b.fundamentalResearchScore ?? -1) -
          (a.fundamentalResearchScore ?? -1)
        );
      }
      return (b.aiConvictionScore ?? -1) - (a.aiConvictionScore ?? -1);
    });
    return list;
  }, [
    allRecords,
    searchQuery,
    scoreFilter,
    sectorFilter,
    lifecycleFilter,
    evidenceFilter,
    sortBy,
  ]);

  const totalPages = Math.max(1, Math.ceil(filteredAllRecords.length / pageSize));
  const paginatedAll = filteredAllRecords.slice(
    (page - 1) * pageSize,
    page * pageSize
  );

  // Filtered Setup Forming
  const filteredFormingRecords = useMemo(() => {
    const q = formingSearch.trim().toLowerCase();
    if (!q) return setupFormingRecords;
    return setupFormingRecords.filter(
      (r) =>
        r.symbol.toLowerCase().includes(q) ||
        r.companyName.toLowerCase().includes(q)
    );
  }, [setupFormingRecords, formingSearch]);

  const totalFormingPages = Math.max(
    1,
    Math.ceil(filteredFormingRecords.length / pageSize)
  );
  const paginatedForming = filteredFormingRecords.slice(
    (formingPage - 1) * pageSize,
    formingPage * pageSize
  );

  // Filtered Breakout Watch
  const filteredWatchRecords = useMemo(() => {
    const q = watchSearch.trim().toLowerCase();
    if (!q) return breakoutWatchRecords;
    return breakoutWatchRecords.filter(
      (r) =>
        r.symbol.toLowerCase().includes(q) ||
        r.companyName.toLowerCase().includes(q)
    );
  }, [breakoutWatchRecords, watchSearch]);

  const totalWatchPages = Math.max(
    1,
    Math.ceil(filteredWatchRecords.length / pageSize)
  );
  const paginatedWatch = filteredWatchRecords.slice(
    (watchPage - 1) * pageSize,
    watchPage * pageSize
  );

  const selectedStockRecord = useMemo(
    () => allRecords.find((r) => r.symbol === selectedSymbol) ?? null,
    [allRecords, selectedSymbol]
  );

  return (
    <div className="space-y-5 max-w-7xl mx-auto font-sans text-slate-100">
      {/* Top Terminal Banner */}
      <div className="p-5 rounded-2xl bg-[#0d1322] border border-slate-800 shadow-2xl flex flex-col lg:flex-row lg:items-center justify-between gap-4">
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
              <span>AI Stocks — Full Universe Data Bridge &amp; Lifecycle Scanner</span>
            </h1>
            <span className="text-[10px] px-2.5 py-0.5 rounded-full font-mono font-bold bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
              FULL EVALUATED DATASET ({allRecords.length} STOCKS)
            </span>
            <span className="text-[10px] px-2.5 py-0.5 rounded-full font-mono font-bold bg-rose-500/15 text-rose-300 border border-rose-500/30 flex items-center gap-1">
              <Lock className="w-3 h-3" />
              AUTO PAPER:{" "}
              {AI_BREAKOUT_AUTO_PAPER_ENABLED || pipelineLedger.autoPaperEnabled
                ? "ON"
                : "OFF"}
            </span>
          </div>
          <p className="text-xs text-slate-400">
            Unifies all genuinely AI-evaluated stocks across Persisted Fundamental Evaluations, 4H Pre-Breakout Session Blocks, Candidate State History, and AI Breakout Paper Lifecycle with strictly separated score semantics (AI Conviction vs Strategy 03 4H Priority vs Breakout Setup vs Fundamental Research).
          </p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <form onSubmit={handleEvaluateSymbol} className="flex items-center gap-1.5">
            <input
              type="text"
              value={symbolInput}
              onChange={(e) => setSymbolInput(e.target.value)}
              placeholder="Evaluate NSE symbol (e.g. RELIANCE)"
              className="px-3 py-1.5 rounded-xl bg-slate-900 border border-slate-700 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-cyan-500 w-56"
            />
            <button
              type="submit"
              disabled={evaluatingSymbol || !symbolInput.trim()}
              className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-cyan-300 cursor-pointer disabled:opacity-50"
            >
              {evaluatingSymbol ? "Loading..." : "Evaluate"}
            </button>
          </form>

          <button
            type="button"
            onClick={handleRunDiscoveryScan}
            disabled={runningScan}
            className="px-3.5 py-1.5 rounded-xl bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-500/40 text-xs font-bold text-cyan-300 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            {runningScan ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Sparkles className="w-3.5 h-3.5" />
            )}
            <span>{runningScan ? "Scanning..." : "Run AI Discovery"}</span>
          </button>

          <button
            type="button"
            onClick={() => void loadScannerData(true)}
            disabled={loading}
            className="px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs text-slate-300 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Phase 4 Data Bridge Telemetry, Freshness Audit, Market Session & Separated Score Dashboard */}
      {loading && allRecords.length === 0 && (
        <div
          data-testid="ai-stocks-loading-banner"
          className="p-4 rounded-xl bg-cyan-500/10 border border-cyan-500/30 text-cyan-200 text-xs font-mono flex items-center gap-2.5"
        >
          <Loader2 className="w-4 h-4 text-cyan-400 animate-spin shrink-0" />
          <span>Loading AI Stocks full evaluated universe and pattern scanner...</span>
        </div>
      )}

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
        <div className="p-3 rounded-xl bg-[#0d1322] border border-slate-800">
          <div className="text-[10px] text-slate-400">Total Evaluated Stocks</div>
          <div className="text-base font-bold font-mono text-slate-100">
            {bridgeCounts?.totalEvaluatedStocks ?? allRecords.length}
          </div>
          <div className="text-[10px] text-emerald-400 font-mono">
            Universe: {bridgeCounts?.scannerProgress?.totalUniverseSymbols ?? allRecords.length} · 0 Duplicates
          </div>
        </div>
        <div className="p-3 rounded-xl bg-[#0d1322] border border-slate-800">
          <div className="text-[10px] text-slate-400">Fresh Stocks (≤ 36h)</div>
          <div className="text-base font-bold font-mono text-emerald-300">
            {bridgeCounts?.freshStocksCount ?? 0}
          </div>
          <div className="text-[10px] text-slate-400 font-mono">
            Evaluated Today: {bridgeCounts?.evaluatedTodayCount ?? 0}
          </div>
        </div>
        <div className="p-3 rounded-xl bg-[#0d1322] border border-slate-800">
          <div className="text-[10px] text-slate-400">Stale Stocks (&gt; 36h)</div>
          <div className="text-base font-bold font-mono text-amber-300">
            {bridgeCounts?.staleStocksCount ?? 0}
          </div>
          <div className="text-[10px] text-slate-400 font-mono">
            Never labeled as live
          </div>
        </div>
        <div className="p-3 rounded-xl bg-[#0d1322] border border-slate-800">
          <div className="text-[10px] text-slate-400">Missing Data Stocks</div>
          <div className="text-base font-bold font-mono text-rose-300">
            {bridgeCounts?.missingDataStocksCount ?? 0}
          </div>
          <div className="text-[10px] text-slate-400 font-mono">
            WAIT / INSUFFICIENT DATA
          </div>
        </div>
        <div className="p-3 rounded-xl bg-[#0d1322] border border-slate-800">
          <div className="text-[10px] text-slate-400">Last Successful Scan</div>
          <div className="text-[11px] font-bold font-mono text-cyan-300 truncate">
            {bridgeCounts?.scannerProgress?.lastSuccessfulScanTimestampIso?.slice(0, 16) ??
              apiDiagnostics.latest4hBlockTimestampIst?.slice(0, 16) ??
              "—"}
          </div>
          <div className="text-[10px] text-slate-400 font-mono truncate">
            Progress:{" "}
            {bridgeCounts?.scannerProgress
              ? `${bridgeCounts.scannerProgress.scannedSymbolsCount}/${bridgeCounts.scannerProgress.totalUniverseSymbols} (${bridgeCounts.scannerProgress.status})`
              : loading
              ? "Loading..."
              : "Unavailable"}
          </div>
        </div>
        <div className="p-3 rounded-xl bg-[#0d1322] border border-slate-800">
          <div className="text-[10px] text-slate-400 flex items-center gap-1">
            <Database className="w-3 h-3 text-cyan-400" />
            <span>Current Market Status</span>
          </div>
          <div
            className={`text-[11px] font-bold font-mono truncate ${
              bridgeCounts?.marketSession?.isMarketOpen
                ? "text-emerald-300"
                : "text-amber-300"
            }`}
          >
            {bridgeCounts?.marketSession?.status ?? "MARKET_CLOSED"}
          </div>
          <div className="text-[10px] text-slate-400 font-mono truncate">
            {bridgeCounts?.marketSession?.canLabelScanAsLive
              ? "Live Session Active"
              : "Completed Candles Only"}
          </div>
        </div>

        <div className="p-3 rounded-xl bg-[#0d1322] border border-slate-800">
          <div className="text-[10px] text-slate-400">AI Conviction ≥ 85</div>
          <div className="text-base font-bold font-mono text-cyan-300">
            {conviction85Records.length}
          </div>
          <div className="text-[10px] text-slate-400 font-mono">
            Scored: {bridgeCounts?.aiConvictionScoredCount ?? 0}
          </div>
        </div>
        <div className="p-3 rounded-xl bg-[#0d1322] border border-slate-800">
          <div className="text-[10px] text-slate-400">4H Priority ≥ 85</div>
          <div className="text-base font-bold font-mono text-indigo-300">
            {priority4h85Records.length}
          </div>
          <div className="text-[10px] text-slate-400 font-mono">
            Separate Semantic
          </div>
        </div>
        <div className="p-3 rounded-xl bg-[#0d1322] border border-slate-800">
          <div className="text-[10px] text-slate-400">Setup Forming</div>
          <div className="text-base font-bold font-mono text-cyan-300">
            {setupFormingRecords.length}
          </div>
          <div className="text-[10px] text-slate-400 font-mono">4H Developing</div>
        </div>
        <div className="p-3 rounded-xl bg-[#0d1322] border border-slate-800">
          <div className="text-[10px] text-slate-400">Breakout Watch</div>
          <div className="text-base font-bold font-mono text-amber-300">
            {breakoutWatchRecords.length}
          </div>
          <div className="text-[10px] text-slate-400 font-mono">4H READY</div>
        </div>
        <div className="p-3 rounded-xl bg-[#0d1322] border border-slate-800">
          <div className="text-[10px] text-slate-400">Confirmed Breakout</div>
          <div className="text-base font-bold font-mono text-emerald-300">
            {confirmedRecords.length}
          </div>
          <div className="text-[10px] text-slate-400 font-mono">Completed 4H</div>
        </div>
        <div className="p-3 rounded-xl bg-[#0d1322] border border-slate-800">
          <div className="text-[10px] text-slate-400">Paper Trade Active</div>
          <div className="text-base font-bold font-mono text-violet-300">
            {pipelineLedger.openPositions.length}
          </div>
          <div className="text-[10px] text-slate-400 font-mono">
            Closed: {pipelineLedger.closedPositions.length}
          </div>
        </div>
      </div>

      {/* PHASE 20 — AI STOCK PATTERN DETECTION, CONSOLIDATION & AUTOMATIC PAPER TRADE DASHBOARD */}
      {activeTab !== "paper" && activeTab !== "closed" && (
        <AIStockPatternAndPaperTradeDashboard
          onSelectSymbolForDrawer={(sym) => handleOpenView(sym)}
        />
      )}

      {/* Backend API Notice (if any) */}
      {backendError && (
        <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-200 text-xs flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <div className="font-bold">AI Discovery API Notice</div>
              <p className="text-amber-200/90">{backendError}</p>
              <p className="text-[11px] text-amber-300/80">
                {allRecords.length > 0
                  ? `All ${allRecords.length} persisted AI-evaluated stocks remain loaded via the Full Universe Data Bridge (/api/ai/stocks-bridge). Zero mock data is used.`
                  : "Data bridge could not be reached. Click Retry Sync to reload."}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void loadScannerData(true)}
            disabled={loading}
            className="shrink-0 px-3 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 text-amber-100 text-[11px] font-mono font-bold cursor-pointer disabled:opacity-50"
          >
            Retry Sync
          </button>
        </div>
      )}

      {(pipelineError || slFeedback) && (
        <div className="p-3 rounded-xl bg-cyan-500/10 border border-cyan-500/30 text-cyan-200 text-xs flex items-center justify-between">
          <span>{pipelineError ?? slFeedback}</span>
          <button
            type="button"
            onClick={() => setSlFeedback(null)}
            className="text-cyan-300 font-bold cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Section Navigation Tabs (Requirement 3) */}
      <div className="flex items-center gap-2 flex-wrap border-b border-slate-800 pb-3">
        <button
          type="button"
          onClick={() => setActiveTab("all")}
          className={`px-3.5 py-2 rounded-xl text-xs font-bold cursor-pointer flex items-center gap-1.5 border ${
            activeTab === "all"
              ? "bg-cyan-500/20 text-cyan-300 border-cyan-500/40"
              : "bg-slate-900 text-slate-400 border-slate-800 hover:text-slate-200"
          }`}
        >
          <Layers className="w-3.5 h-3.5" />
          <span>All AI Evaluated Stocks ({allRecords.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("conviction85")}
          className={`px-3.5 py-2 rounded-xl text-xs font-bold cursor-pointer flex items-center gap-1.5 border ${
            activeTab === "conviction85"
              ? "bg-cyan-500/20 text-cyan-300 border-cyan-500/40"
              : "bg-slate-900 text-slate-400 border-slate-800 hover:text-slate-200"
          }`}
        >
          <Sparkles className="w-3.5 h-3.5" />
          <span>AI Conviction 85+ ({conviction85Records.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("priority4h85")}
          className={`px-3.5 py-2 rounded-xl text-xs font-bold cursor-pointer flex items-center gap-1.5 border ${
            activeTab === "priority4h85"
              ? "bg-indigo-500/20 text-indigo-300 border-indigo-500/40"
              : "bg-slate-900 text-slate-400 border-slate-800 hover:text-slate-200"
          }`}
        >
          <Activity className="w-3.5 h-3.5" />
          <span>4H Priority Score 85+ ({priority4h85Records.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("forming")}
          className={`px-3.5 py-2 rounded-xl text-xs font-bold cursor-pointer flex items-center gap-1.5 border ${
            activeTab === "forming"
              ? "bg-cyan-500/20 text-cyan-300 border-cyan-500/40"
              : "bg-slate-900 text-slate-400 border-slate-800 hover:text-slate-200"
          }`}
        >
          <Layers className="w-3.5 h-3.5" />
          <span>Setup Forming ({setupFormingRecords.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("watch")}
          className={`px-3.5 py-2 rounded-xl text-xs font-bold cursor-pointer flex items-center gap-1.5 border ${
            activeTab === "watch"
              ? "bg-amber-500/20 text-amber-300 border-amber-500/40"
              : "bg-slate-900 text-slate-400 border-slate-800 hover:text-slate-200"
          }`}
        >
          <Clock className="w-3.5 h-3.5" />
          <span>Breakout Watch ({breakoutWatchRecords.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("confirmed")}
          className={`px-3.5 py-2 rounded-xl text-xs font-bold cursor-pointer flex items-center gap-1.5 border ${
            activeTab === "confirmed"
              ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/40"
              : "bg-slate-900 text-slate-400 border-slate-800 hover:text-slate-200"
          }`}
        >
          <CheckCircle2 className="w-3.5 h-3.5" />
          <span>Confirmed Breakout ({confirmedRecords.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("research4h")}
          className={`px-3.5 py-2 rounded-xl text-xs font-bold cursor-pointer flex items-center gap-1.5 border ${
            activeTab === "research4h"
              ? "bg-cyan-500/20 text-cyan-300 border-cyan-500/40"
              : "bg-slate-900 text-slate-400 border-slate-800 hover:text-slate-200"
          }`}
        >
          <Activity className="w-3.5 h-3.5" />
          <span>4H Impulse + Consolidation Research</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("phase9edge")}
          className={`px-3.5 py-2 rounded-xl text-xs font-bold cursor-pointer flex items-center gap-1.5 border ${
            activeTab === "phase9edge"
              ? "bg-indigo-500/20 text-indigo-300 border-indigo-500/40"
              : "bg-slate-900 text-slate-400 border-slate-800 hover:text-slate-200"
          }`}
        >
          <Sparkles className="w-3.5 h-3.5" />
          <span>Phase 9 Edge Discovery &amp; Robustness</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("phase11journal")}
          className={`px-3.5 py-2 rounded-xl text-xs font-bold cursor-pointer flex items-center gap-1.5 border ${
            activeTab === "phase11journal"
              ? "bg-cyan-500/20 text-cyan-300 border-cyan-500/40"
              : "bg-slate-900 text-slate-400 border-slate-800 hover:text-slate-200"
          }`}
        >
          <Database className="w-3.5 h-3.5" />
          <span>Prospective Signal Journal (Phase 11)</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("pipeline")}
          className={`px-3.5 py-2 rounded-xl text-xs font-bold cursor-pointer flex items-center gap-1.5 border ${
            activeTab === "pipeline"
              ? "bg-cyan-500/20 text-cyan-300 border-cyan-500/40"
              : "bg-slate-900 text-slate-400 border-slate-800 hover:text-slate-200"
          }`}
        >
          <Target className="w-3.5 h-3.5" />
          <span>Lifecycle Pipeline ({pipelineRows.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("paper")}
          className={`px-3.5 py-2 rounded-xl text-xs font-bold cursor-pointer flex items-center gap-1.5 border ${
            activeTab === "paper"
              ? "bg-violet-500/20 text-violet-300 border-violet-500/40"
              : "bg-slate-900 text-slate-400 border-slate-800 hover:text-slate-200"
          }`}
        >
          <ShieldAlert className="w-3.5 h-3.5" />
          <span>
            Paper Trade Active ({pipelineLedger.openPositions.length})
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("closed")}
          className={`px-3.5 py-2 rounded-xl text-xs font-bold cursor-pointer flex items-center gap-1.5 border ${
            activeTab === "closed"
              ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/40"
              : "bg-slate-900 text-slate-400 border-slate-800 hover:text-slate-200"
          }`}
        >
          <CheckCircle2 className="w-3.5 h-3.5" />
          <span>
            Closed Paper Trades ({pipelineLedger.closedPositions.length})
          </span>
        </button>
      </div>

      {/* SECTION 1: ALL AI EVALUATED STOCKS (Full 2,383+ Evaluated Universe, Paginated, Separated Scores) */}
      {activeTab === "all" && (
        <section className="p-4 rounded-2xl bg-[#0d1322] border border-slate-800 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-100">
                All AI Evaluated Stocks ({filteredAllRecords.length} of {allRecords.length})
              </h2>
              <p className="text-[11px] text-slate-400">
                Every genuinely AI-evaluated stock from persisted research datasets. Raw unscanned universe equities are excluded. Score semantics are strictly separated into 4 columns.
              </p>
            </div>
            <div className="flex items-center gap-2 text-xs">
              <span className="text-slate-400">Rows per page:</span>
              <select
                value={pageSize}
                onChange={(e) => {
                  setPageSize(Number(e.target.value));
                  setPage(1);
                }}
                aria-label="Rows per page"
                className="px-2 py-1 rounded-lg bg-slate-900 border border-slate-700 text-slate-200"
              >
                <option value={15}>15</option>
                <option value={25}>25</option>
                <option value={50}>50</option>
                <option value={100}>100</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 text-xs">
            <div className="lg:col-span-2 relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setPage(1);
                }}
                placeholder="Search symbol, company, or sector..."
                className="w-full pl-8 pr-3 py-1.5 rounded-xl bg-slate-900 border border-slate-700 text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-cyan-500"
              />
            </div>

            <select
              value={scoreFilter}
              onChange={(e) => {
                setScoreFilter(e.target.value as typeof scoreFilter);
                setPage(1);
              }}
              aria-label="Filter by score type"
              className="px-2.5 py-1.5 rounded-xl bg-slate-900 border border-slate-700 text-slate-200"
            >
              <option value="ALL">Scores: All Evaluated</option>
              <option value="AI_CONVICTION_85_PLUS">AI Conviction ≥ 85</option>
              <option value="AI_CONVICTION_SCORED">AI Conviction Scored</option>
              <option value="PRIORITY_4H_85_PLUS">4H Priority Score ≥ 85</option>
              <option value="FUNDAMENTAL_SCORED">Fundamental Research Scored</option>
            </select>

            <select
              value={sectorFilter}
              onChange={(e) => {
                setSectorFilter(e.target.value);
                setPage(1);
              }}
              aria-label="Filter by sector"
              className="px-2.5 py-1.5 rounded-xl bg-slate-900 border border-slate-700 text-slate-200"
            >
              <option value="ALL">Sector: All</option>
              {sectors.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>

            <select
              value={evidenceFilter}
              onChange={(e) => {
                setEvidenceFilter(e.target.value as AIEvidenceQualityFilter);
                setPage(1);
              }}
              aria-label="Filter by evidence quality"
              className="px-2.5 py-1.5 rounded-xl bg-slate-900 border border-slate-700 text-slate-200"
            >
              <option value="ALL">Evidence: All</option>
              <option value="FRESH">Fresh (≤ 36h)</option>
              <option value="STALE">Stale (&gt; 36h)</option>
              <option value="MISSING">Missing Data</option>
              <option value="VERIFIED">Verified</option>
              <option value="PARTIAL">Partial</option>
              <option value="UNVERIFIED">Unverified</option>
            </select>

            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
              aria-label="Sort stocks"
              className="px-2.5 py-1.5 rounded-xl bg-slate-900 border border-slate-700 text-slate-200"
            >
              <option value="priority_4h_desc">Sort: 4H Priority Score ↓</option>
              <option value="ai_conviction_desc">Sort: AI Conviction ↓</option>
              <option value="fundamental_desc">Sort: Fundamental Score ↓</option>
              <option value="distance_asc">Sort: Distance to Breakout ↑</option>
              <option value="symbol_asc">Sort: Symbol A–Z</option>
              <option value="price_desc">Sort: Price ↓</option>
            </select>
          </div>

          {/* Lifecycle Status Quick Filters */}
          <div className="flex items-center gap-2 flex-wrap text-[11px]">
            {(
              [
                "ALL",
                "QUALIFIED",
                "SETUP_FORMING",
                "BREAKOUT_WATCH",
                "BREAKOUT_CONFIRMED",
                "PAPER_TRADE_PENDING",
                "PAPER_TRADE_ACTIVE",
                "CLOSED",
                "INVALIDATED",
                "WAIT_INSUFFICIENT_DATA",
              ] as const
            ).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => {
                  setLifecycleFilter(st);
                  setPage(1);
                }}
                className={`px-2.5 py-1 rounded-lg border font-mono cursor-pointer ${
                  lifecycleFilter === st
                    ? "bg-cyan-500/20 text-cyan-300 border-cyan-500/40"
                    : "bg-slate-900 text-slate-400 border-slate-800"
                }`}
              >
                {st}
              </button>
            ))}
          </div>

          {paginatedAll.length === 0 ? (
            <div className="p-8 rounded-xl bg-slate-900/60 border border-slate-800 text-center text-xs text-slate-400">
              No AI-evaluated stocks match the selected filters.
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-slate-800">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-900 text-slate-400 border-b border-slate-800 uppercase text-[10px]">
                    <th className="py-2.5 px-3">Symbol &amp; Company</th>
                    <th className="py-2.5 px-3">Lifecycle Stage</th>
                    <th className="py-2.5 px-3">AI Conviction</th>
                    <th className="py-2.5 px-3">4H Priority Score</th>
                    <th className="py-2.5 px-3">Breakout Setup</th>
                    <th className="py-2.5 px-3">Fundamental Score</th>
                    <th className="py-2.5 px-3">Current Price</th>
                    <th className="py-2.5 px-3">4H Consolidation Box</th>
                    <th className="py-2.5 px-3">Breakout Trigger / Dist.</th>
                    <th className="py-2.5 px-3">Data Source &amp; Freshness</th>
                    <th className="py-2.5 px-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {paginatedAll.map((r) => (
                    <tr key={r.symbol} className="hover:bg-slate-900/50">
                      <td className="py-2.5 px-3">
                        <div className="font-bold text-slate-100 font-mono">{r.symbol}</div>
                        <div className="text-[11px] text-slate-400 truncate max-w-[180px]">
                          {r.companyName}
                        </div>
                        {r.sector && (
                          <div className="text-[10px] text-cyan-400/80">{r.sector}</div>
                        )}
                      </td>
                      <td className="py-2.5 px-3">
                        <UnifiedLifecycleBadge status={r.unifiedLifecycleStatus} />
                        <SetupQualityAndRejectionBadges
                          setupQuality={r.setupQuality}
                          rejectionReason={r.rejectionReason}
                        />
                      </td>
                      <td className="py-2.5 px-3 font-mono font-bold text-cyan-300">
                        {r.aiConvictionScore !== null
                          ? `${r.aiConvictionScore}/100`
                          : "—"}
                      </td>
                      <td className="py-2.5 px-3 font-mono font-bold text-indigo-300">
                        {r.strategy03Priority4hScore !== null
                          ? `${r.strategy03Priority4hScore}/100`
                          : "—"}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-amber-300">
                        {r.breakoutSetupScore !== null
                          ? `${r.breakoutSetupScore}/100`
                          : "—"}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-emerald-300">
                        {r.fundamentalResearchScore !== null
                          ? `${r.fundamentalResearchScore}/100`
                          : "—"}
                      </td>
                      <td className="py-2.5 px-3 font-mono">{fmtPrice(r.currentPrice)}</td>
                      <td className="py-2.5 px-3 font-mono text-cyan-300">
                        <div>{fmtRange(r.consolidationLow, r.consolidationHigh)}</div>
                        {r.consolidationTier && (
                          <div className="text-[10px] text-slate-400">
                            {r.consolidationTier} ({r.consolidationBars4h ?? 0}B)
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 font-mono">
                        <div className="text-amber-300">{fmtPrice(r.breakoutLevel)}</div>
                        <div className="text-[10px] text-slate-400">
                          Dist: {fmtPct(r.distanceToBreakoutPct)}
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-mono text-[10px] text-slate-300">
                          {r.verificationStatus} · {r.freshnessStatus}
                        </div>
                        <div className="text-[10px] text-slate-400 truncate max-w-[160px]">
                          {r.sourceName ?? "Persisted Research"}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        <button
                          type="button"
                          onClick={() => handleOpenView(r.symbol)}
                          className="px-2.5 py-1 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/30 text-cyan-300 font-semibold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>View</span>
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* Pagination */}
          <div className="flex items-center justify-between text-xs text-slate-400 flex-wrap gap-2">
            <span>
              Page {page} of {totalPages} (Showing{" "}
              {filteredAllRecords.length === 0
                ? 0
                : (page - 1) * pageSize + 1}
              –{Math.min(page * pageSize, filteredAllRecords.length)} of{" "}
              {filteredAllRecords.length} evaluated stocks)
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage(1)}
                className="px-2 py-1 rounded-lg bg-slate-900 border border-slate-700 disabled:opacity-40 cursor-pointer"
              >
                First
              </button>
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 disabled:opacity-40 cursor-pointer"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 disabled:opacity-40 cursor-pointer"
              >
                Next
              </button>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage(totalPages)}
                className="px-2 py-1 rounded-lg bg-slate-900 border border-slate-700 disabled:opacity-40 cursor-pointer"
              >
                Last
              </button>
            </div>
          </div>
        </section>
      )}

      {/* SECTION 2: AI CONVICTION 85+ (Genuine AI Conviction >= 85 Only) */}
      {activeTab === "conviction85" && (
        <section className="p-4 rounded-2xl bg-[#0d1322] border border-slate-800 space-y-3">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-100">
                AI Conviction 85+ (Genuine AI Conviction Score ≥ 85/100)
              </h2>
              <p className="text-[11px] text-slate-400">
                Uses genuine AI Conviction Score ≥ 85/100 only. Strategy 03 4H Priority Scores are never mapped into AI Conviction (see the separate &quot;4H Priority Score 85+&quot; tab for the {priority4h85Records.length} stocks scoring ≥ 85 on 4H Priority).
              </p>
            </div>
          </div>

          {loading ? (
            <div className="p-8 text-center text-xs text-slate-400 flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-cyan-400" />
              <span>Loading AI Conviction 85+ candidates...</span>
            </div>
          ) : conviction85Records.length === 0 ? (
            <div className="p-8 rounded-xl bg-slate-900/60 border border-slate-800 text-center text-xs text-slate-400 space-y-2">
              <div>
                No stocks currently meet the verified <strong>AI Conviction ≥ 85/100</strong> threshold (current Top-5 Discovery scores are 72–75; Strategy 03 fundamental shadow scores max at 77/100).
              </div>
              <div className="text-[11px] text-indigo-300">
                Looking for the 17 stocks scoring ≥ 85 on Strategy 03 4H Priority? Switch to the{" "}
                <button
                  type="button"
                  onClick={() => setActiveTab("priority4h85")}
                  className="underline font-bold cursor-pointer"
                >
                  4H Priority Score 85+ ({priority4h85Records.length})
                </button>{" "}
                tab.
              </div>
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-slate-800">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-900 text-slate-400 border-b border-slate-800 uppercase text-[10px]">
                    <th className="py-2.5 px-3">AI Conviction</th>
                    <th className="py-2.5 px-3">Symbol &amp; Company</th>
                    <th className="py-2.5 px-3">Price / Change</th>
                    <th className="py-2.5 px-3">Lifecycle Stage</th>
                    <th className="py-2.5 px-3">4H Priority Score</th>
                    <th className="py-2.5 px-3">Last Updated</th>
                    <th className="py-2.5 px-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {conviction85Records.map((r) => (
                    <tr key={r.symbol} className="hover:bg-slate-900/50">
                      <td className="py-2.5 px-3 font-mono font-bold text-cyan-300">
                        {r.aiConvictionScore}/100
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-bold text-slate-100 font-mono">{r.symbol}</div>
                        <div className="text-[11px] text-slate-400">{r.companyName}</div>
                      </td>
                      <td className="py-2.5 px-3 font-mono">
                        <div>{fmtPrice(r.currentPrice)}</div>
                        <div className="text-[11px] text-slate-400">{fmtPct(r.changePct)}</div>
                      </td>
                      <td className="py-2.5 px-3">
                        <UnifiedLifecycleBadge status={r.unifiedLifecycleStatus} />
                        <SetupQualityAndRejectionBadges
                          setupQuality={r.setupQuality}
                          rejectionReason={r.rejectionReason}
                        />
                      </td>
                      <td className="py-2.5 px-3 font-mono text-indigo-300">
                        {r.strategy03Priority4hScore !== null
                          ? `${r.strategy03Priority4hScore}/100`
                          : "—"}
                      </td>
                      <td className="py-2.5 px-3 text-[11px] font-mono text-slate-400">
                        {r.lastUpdatedIso ?? "Unavailable"}
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        <button
                          type="button"
                          onClick={() => handleOpenView(r.symbol)}
                          className="px-2.5 py-1 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/30 text-cyan-300 font-semibold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>View</span>
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* SECTION 3: STRATEGY 03 4H PRIORITY SCORE 85+ (Separately Labeled per Requirement 2) */}
      {activeTab === "priority4h85" && (
        <section className="p-4 rounded-2xl bg-[#0d1322] border border-indigo-500/30 space-y-3">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div>
              <h2 className="text-sm font-bold text-indigo-300">
                Strategy 03 — 4H Priority Score 85+ ({priority4h85Records.length} Stocks)
              </h2>
              <p className="text-[11px] text-slate-400">
                Separately labeled 4H Pre-Breakout Priority Score ≥ 85/100 (based on 4H support cluster, bullish impulse, clean consolidation, and 4H Order Block). Kept distinct from AI Conviction Score.
              </p>
            </div>
          </div>

          {priority4h85Records.length === 0 ? (
            <div className="p-8 rounded-xl bg-slate-900/60 border border-slate-800 text-center text-xs text-slate-400">
              No stocks currently score ≥ 85 on Strategy 03 4H Priority Score.
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-slate-800">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-900 text-slate-400 border-b border-slate-800 uppercase text-[10px]">
                    <th className="py-2.5 px-3">4H Priority Score</th>
                    <th className="py-2.5 px-3">AI Conviction</th>
                    <th className="py-2.5 px-3">Symbol &amp; Company</th>
                    <th className="py-2.5 px-3">Lifecycle Stage</th>
                    <th className="py-2.5 px-3">Current Price</th>
                    <th className="py-2.5 px-3">4H Consolidation Box</th>
                    <th className="py-2.5 px-3">Breakout Trigger &amp; Dist</th>
                    <th className="py-2.5 px-3">RVOL / Volume</th>
                    <th className="py-2.5 px-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {priority4h85Records.map((r) => (
                    <tr key={r.symbol} className="hover:bg-slate-900/50">
                      <td className="py-2.5 px-3 font-mono font-bold text-indigo-300">
                        {r.strategy03Priority4hScore}/100
                      </td>
                      <td className="py-2.5 px-3 font-mono text-cyan-300">
                        {r.aiConvictionScore !== null
                          ? `${r.aiConvictionScore}/100`
                          : "Unscored"}
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-bold text-slate-100 font-mono">{r.symbol}</div>
                        <div className="text-[11px] text-slate-400">{r.companyName}</div>
                      </td>
                      <td className="py-2.5 px-3">
                        <UnifiedLifecycleBadge status={r.unifiedLifecycleStatus} />
                        <SetupQualityAndRejectionBadges
                          setupQuality={r.setupQuality}
                          rejectionReason={r.rejectionReason}
                        />
                      </td>
                      <td className="py-2.5 px-3 font-mono">{fmtPrice(r.currentPrice)}</td>
                      <td className="py-2.5 px-3 font-mono text-cyan-300">
                        {fmtRange(r.consolidationLow, r.consolidationHigh)}
                      </td>
                      <td className="py-2.5 px-3 font-mono">
                        <div className="text-amber-300">{fmtPrice(r.breakoutLevel)}</div>
                        <div className="text-[10px] text-slate-400">
                          {fmtPct(r.distanceToBreakoutPct)}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 font-mono text-slate-300">
                        {r.volumeEvidence ?? "—"}
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        <button
                          type="button"
                          onClick={() => handleOpenView(r.symbol)}
                          className="px-2.5 py-1 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/30 text-cyan-300 font-semibold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>View</span>
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* SECTION 4: SETUP FORMING (1,792+ Forming Setups, Paginated) */}
      {activeTab === "forming" && (
        <section className="p-4 rounded-2xl bg-[#0d1322] border border-slate-800 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-cyan-300 flex items-center gap-1.5">
                <Layers className="w-4 h-4" />
                <span>Setup Forming ({filteredFormingRecords.length} Stocks)</span>
              </h2>
              <p className="text-[11px] text-slate-400">
                Stocks currently forming 4H impulse/consolidation bases. Automatically transitions to Breakout Watch or Confirmed Breakout as completed 4H blocks arrive.
              </p>
            </div>
            <div className="relative w-64">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={formingSearch}
                onChange={(e) => {
                  setFormingSearch(e.target.value);
                  setFormingPage(1);
                }}
                placeholder="Search Setup Forming..."
                className="w-full pl-8 pr-3 py-1.5 rounded-xl bg-slate-900 border border-slate-700 text-xs text-slate-100"
              />
            </div>
          </div>

          <div className="overflow-x-auto rounded-xl border border-slate-800">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-900 text-slate-400 border-b border-slate-800 uppercase text-[10px]">
                  <th className="py-2.5 px-3">Symbol</th>
                  <th className="py-2.5 px-3">4H Priority Score</th>
                  <th className="py-2.5 px-3">Fundamental Score</th>
                  <th className="py-2.5 px-3">Current Price</th>
                  <th className="py-2.5 px-3">Support Zone</th>
                  <th className="py-2.5 px-3">Consolidation Range</th>
                  <th className="py-2.5 px-3">Breakout Trigger</th>
                  <th className="py-2.5 px-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {paginatedForming.map((r) => (
                  <tr key={r.symbol} className="hover:bg-slate-900/50">
                    <td className="py-2.5 px-3">
                      <div className="font-mono font-bold text-slate-100">{r.symbol}</div>
                      <div className="text-[11px] text-slate-400">{r.companyName}</div>
                    </td>
                    <td className="py-2.5 px-3 font-mono font-bold text-indigo-300">
                      {r.strategy03Priority4hScore !== null
                        ? `${r.strategy03Priority4hScore}/100`
                        : "—"}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-emerald-300">
                      {r.fundamentalResearchScore !== null
                        ? `${r.fundamentalResearchScore}/100`
                        : "—"}
                    </td>
                    <td className="py-2.5 px-3 font-mono">{fmtPrice(r.currentPrice)}</td>
                    <td className="py-2.5 px-3 font-mono text-emerald-300">
                      {fmtRange(r.supportZoneLow, r.supportZoneHigh)}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-cyan-300">
                      {fmtRange(r.consolidationLow, r.consolidationHigh)}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-amber-300">
                      {fmtPrice(r.breakoutLevel)}
                    </td>
                    <td className="py-2.5 px-3 text-right">
                      <button
                        type="button"
                        onClick={() => handleOpenView(r.symbol)}
                        className="px-2.5 py-1 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/30 text-cyan-300 font-semibold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>View</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>
              Page {formingPage} of {totalFormingPages} ({filteredFormingRecords.length} Setup Forming stocks)
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={formingPage <= 1}
                onClick={() => setFormingPage((p) => Math.max(1, p - 1))}
                className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 disabled:opacity-40 cursor-pointer"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={formingPage >= totalFormingPages}
                onClick={() =>
                  setFormingPage((p) => Math.min(totalFormingPages, p + 1))
                }
                className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 disabled:opacity-40 cursor-pointer"
              >
                Next
              </button>
            </div>
          </div>
        </section>
      )}

      {/* SECTION 5: BREAKOUT WATCH (83 READY 4H Pre-Breakout Setups) */}
      {activeTab === "watch" && (
        <section className="p-4 rounded-2xl bg-[#0d1322] border border-slate-800 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-amber-300 flex items-center gap-1.5">
                <Clock className="w-4 h-4" />
                <span>Breakout Watch — Pre-Breakout Setups ({filteredWatchRecords.length} Stocks)</span>
              </h2>
              <p className="text-[11px] text-slate-400">
                Stocks in tight 4H post-impulse consolidation approaching breakout resistance. Stocks with an active paper trade are automatically removed from this watchlist.
              </p>
            </div>
            <div className="relative w-64">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={watchSearch}
                onChange={(e) => {
                  setWatchSearch(e.target.value);
                  setWatchPage(1);
                }}
                placeholder="Search Breakout Watch..."
                className="w-full pl-8 pr-3 py-1.5 rounded-xl bg-slate-900 border border-slate-700 text-xs text-slate-100"
              />
            </div>
          </div>

          {paginatedWatch.length === 0 ? (
            <div className="p-8 rounded-xl bg-slate-900/60 border border-slate-800 text-center text-xs text-slate-400">
              No pre-breakout watch setups match the search filter.
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-slate-800">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-900 text-slate-400 border-b border-slate-800 uppercase text-[10px]">
                    <th className="py-2.5 px-3">Symbol</th>
                    <th className="py-2.5 px-3">4H Priority Score</th>
                    <th className="py-2.5 px-3">Current Price</th>
                    <th className="py-2.5 px-3">Support Zone</th>
                    <th className="py-2.5 px-3">Consolidation Range</th>
                    <th className="py-2.5 px-3">Resistance / Breakout</th>
                    <th className="py-2.5 px-3">Distance</th>
                    <th className="py-2.5 px-3">Volume Evidence</th>
                    <th className="py-2.5 px-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {paginatedWatch.map((r) => (
                    <tr key={r.symbol} className="hover:bg-slate-900/50">
                      <td className="py-2.5 px-3 font-mono font-bold text-slate-100">
                        <div>{r.symbol}</div>
                        <SetupQualityAndRejectionBadges
                          setupQuality={r.setupQuality}
                          rejectionReason={r.rejectionReason}
                        />
                      </td>
                      <td className="py-2.5 px-3 font-mono font-bold text-indigo-300">
                        {r.strategy03Priority4hScore !== null
                          ? `${r.strategy03Priority4hScore}/100`
                          : "—"}
                      </td>
                      <td className="py-2.5 px-3 font-mono">{fmtPrice(r.currentPrice)}</td>
                      <td className="py-2.5 px-3 font-mono text-emerald-300">
                        {fmtRange(r.supportZoneLow, r.supportZoneHigh)}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-cyan-300">
                        {fmtRange(r.consolidationLow, r.consolidationHigh)}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-amber-300">
                        {fmtPrice(r.breakoutLevel)}
                      </td>
                      <td className="py-2.5 px-3 font-mono">
                        {fmtPct(r.distanceToBreakoutPct)}
                      </td>
                      <td className="py-2.5 px-3 text-slate-300">
                        {r.volumeEvidence ?? "Unavailable"}
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        <button
                          type="button"
                          onClick={() => handleOpenView(r.symbol)}
                          className="px-2.5 py-1 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/30 text-cyan-300 font-semibold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>View</span>
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>
              Page {watchPage} of {totalWatchPages} ({filteredWatchRecords.length} Breakout Watch stocks)
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={watchPage <= 1}
                onClick={() => setWatchPage((p) => Math.max(1, p - 1))}
                className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 disabled:opacity-40 cursor-pointer"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={watchPage >= totalWatchPages}
                onClick={() =>
                  setWatchPage((p) => Math.min(totalWatchPages, p + 1))
                }
                className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 disabled:opacity-40 cursor-pointer"
              >
                Next
              </button>
            </div>
          </div>
        </section>
      )}

      {/* SECTION 6: CONFIRMED BREAKOUT (18 Completed-Candle 4H Breakouts) */}
      {activeTab === "confirmed" && (
        <section className="p-4 rounded-2xl bg-[#0d1322] border border-slate-800 space-y-3">
          <div>
            <h2 className="text-sm font-bold text-emerald-300 flex items-center gap-1.5">
              <TrendingUp className="w-4 h-4" />
              <span>Confirmed Breakout — Completed 4H Candles ({confirmedRecords.length} Stocks)</span>
            </h2>
            <p className="text-[11px] text-slate-400">
              Only setups confirmed on completed 4H session blocks with verified breakout level, volume evidence, and invalidation level appear here.
            </p>
          </div>

          {confirmedRecords.length === 0 ? (
            <div className="p-8 rounded-xl bg-slate-900/60 border border-slate-800 text-center text-xs text-slate-400">
              No confirmed breakouts on completed candles right now. Unconfirmed setups remain in Breakout Watch.
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-slate-800">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-900 text-slate-400 border-b border-slate-800 uppercase text-[10px]">
                    <th className="py-2.5 px-3">Symbol</th>
                    <th className="py-2.5 px-3">4H Priority Score</th>
                    <th className="py-2.5 px-3">Timeframe</th>
                    <th className="py-2.5 px-3">Current Price</th>
                    <th className="py-2.5 px-3">Breakout Level</th>
                    <th className="py-2.5 px-3">Confirmation Candle</th>
                    <th className="py-2.5 px-3">Volume Evidence</th>
                    <th className="py-2.5 px-3">Invalidation</th>
                    <th className="py-2.5 px-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {confirmedRecords.map((r) => (
                    <tr key={r.symbol} className="hover:bg-slate-900/50">
                      <td className="py-2.5 px-3 font-mono font-bold text-slate-100">
                        <div>{r.symbol}</div>
                        <SetupQualityAndRejectionBadges
                          setupQuality={r.setupQuality}
                          rejectionReason={r.rejectionReason}
                        />
                      </td>
                      <td className="py-2.5 px-3 font-mono font-bold text-indigo-300">
                        {r.strategy03Priority4hScore !== null
                          ? `${r.strategy03Priority4hScore}/100`
                          : "—"}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-emerald-300">
                        {r.confirmationTimeframe ?? "4H (Completed)"}
                      </td>
                      <td className="py-2.5 px-3 font-mono">{fmtPrice(r.currentPrice)}</td>
                      <td className="py-2.5 px-3 font-mono text-emerald-300">
                        {fmtPrice(r.breakoutLevel)}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-slate-300">
                        {r.confirmationCandleTime?.slice(0, 19) ?? "Unavailable"}
                      </td>
                      <td className="py-2.5 px-3 text-slate-300">
                        {r.volumeEvidence ?? "Unavailable"}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-rose-300">
                        {fmtPrice(r.invalidationLevel)}
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        <button
                          type="button"
                          onClick={() => handleOpenView(r.symbol)}
                          className="px-2.5 py-1 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/30 text-cyan-300 font-semibold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>View</span>
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* SECTION 7: UNIFIED AUTOMATIC LIFECYCLE PIPELINE (1 Record Per Symbol) */}
      {activeTab === "pipeline" && (
        <section className="p-4 rounded-2xl bg-[#0d1322] border border-slate-800 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-slate-100">
                Single AI Breakout Lifecycle Pipeline (1 Record Per Symbol · Zero Duplicates)
              </h2>
              <p className="text-[11px] text-slate-400">
                Each evaluated stock updates its lifecycle stage in place (QUALIFIED → SETUP_FORMING → BREAKOUT_WATCH → BREAKOUT_CONFIRMED → PAPER_TRADE_ACTIVE → CLOSED / INVALIDATED / EXPIRED) and is automatically removed from pending watchlists when a paper trade activates.
              </p>
            </div>
            <div className="relative w-64">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={pipelineSearch}
                onChange={(e) => {
                  setPipelineSearch(e.target.value);
                  setPipelinePage(1);
                }}
                placeholder="Search symbol in pipeline..."
                className="w-full pl-8 pr-3 py-1.5 rounded-xl bg-slate-900 border border-slate-700 text-xs text-slate-100"
              />
            </div>
          </div>

          {/* Filterable Lifecycle Stages */}
          <div className="flex items-center gap-2 flex-wrap">
            {PIPELINE_STAGE_FILTERS.map((st) => {
              const count = filterPipelineRowsByStage(pipelineRows, st.id).length;
              return (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => {
                    setPipelineStageFilter(st.id);
                    setPipelinePage(1);
                  }}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold font-mono cursor-pointer border ${
                    pipelineStageFilter === st.id
                      ? "bg-cyan-500/20 text-cyan-300 border-cyan-500/40"
                      : "bg-slate-900 text-slate-400 border-slate-800 hover:text-slate-200"
                  }`}
                >
                  {st.label} ({count})
                </button>
              );
            })}
          </div>

          {paginatedPipelineRows.length === 0 ? (
            <div className="p-8 rounded-xl bg-slate-900/60 border border-slate-800 text-center text-xs text-slate-400">
              No stocks currently match the <strong>{pipelineStageFilter}</strong> stage filter. Zero stocks are fabricated or forced to qualify.
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-slate-800">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-900 text-slate-400 border-b border-slate-800 uppercase text-[10px]">
                    <th className="py-2.5 px-3">Symbol &amp; Company</th>
                    <th className="py-2.5 px-3">AI Conviction</th>
                    <th className="py-2.5 px-3">4H Priority</th>
                    <th className="py-2.5 px-3">Lifecycle Stage</th>
                    <th className="py-2.5 px-3">Current Price</th>
                    <th className="py-2.5 px-3">Setup / Cons. Range</th>
                    <th className="py-2.5 px-3">Breakout Trigger</th>
                    <th className="py-2.5 px-3">Breakout &amp; Vol. Confirmation</th>
                    <th className="py-2.5 px-3">Entry Price</th>
                    <th className="py-2.5 px-3">AI Target</th>
                    <th className="py-2.5 px-3">Manual Stop Loss</th>
                    <th className="py-2.5 px-3">Est. R:R</th>
                    <th className="py-2.5 px-3">Last Update</th>
                    <th className="py-2.5 px-3 text-right">View Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {paginatedPipelineRows.map((row) => {
                    const isEditingSl = editingSymbolSl === row.symbol;
                    return (
                      <tr key={row.symbol} className="hover:bg-slate-900/50">
                        <td className="py-2.5 px-3">
                          <div className="font-bold text-slate-100 font-mono">{row.symbol}</div>
                          <div className="text-[11px] text-slate-400 truncate max-w-[150px]">
                            {row.companyName}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 font-mono font-bold text-cyan-300">
                          {row.aiConvictionScore !== null
                            ? `${row.aiConvictionScore}/100`
                            : "—"}
                        </td>
                        <td className="py-2.5 px-3 font-mono font-bold text-indigo-300">
                          {row.strategy03Priority4hScore !== null
                            ? `${row.strategy03Priority4hScore}/100`
                            : "—"}
                        </td>
                        <td className="py-2.5 px-3">
                          <LifecycleStageBadge stage={row.lifecycleStage} />
                          <SetupQualityAndRejectionBadges
                            setupQuality={row.setupQuality}
                            rejectionReason={row.rejectionReason}
                          />
                        </td>
                        <td className="py-2.5 px-3 font-mono">{fmtPrice(row.currentPrice)}</td>
                        <td className="py-2.5 px-3 font-mono text-cyan-300">
                          {fmtRange(row.consolidationLow, row.consolidationHigh)}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-amber-300">
                          {fmtPrice(row.breakoutTriggerPrice)}
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="font-mono text-[11px]">
                            {row.breakoutConfirmed && row.confirmationCandleCompleted ? (
                              <span className="text-emerald-300 font-bold">
                                Confirmed ({row.confirmationCandleTimestamp?.slice(0, 16) ?? "4H"})
                              </span>
                            ) : (
                              <span className="text-slate-400">Pending Completed Candle</span>
                            )}
                          </div>
                          <div className="text-[10px] text-slate-400">
                            {row.volumeEvidence ??
                              (row.volumeConfirmed ? "Volume Confirmed" : "Volume Pending")}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 font-mono text-slate-200">
                          {fmtPrice(row.entryPrice)}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-emerald-300">
                          <div>{fmtPrice(row.aiTargetPrice)}</div>
                          {row.aiTargetConfidence && (
                            <div className="text-[9px] text-slate-400">
                              {row.aiTargetConfidence}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 font-mono">
                          {isEditingSl ? (
                            <div className="flex items-center gap-1">
                              <input
                                type="number"
                                step="0.05"
                                value={manualSlDraft}
                                onChange={(e) => setManualSlDraft(e.target.value)}
                                aria-label={`Manual Stop Loss for ${row.symbol}`}
                                className="w-20 px-1.5 py-0.5 rounded bg-slate-950 border border-rose-500/40 text-rose-300 text-xs"
                              />
                              <button
                                type="button"
                                onClick={() => void handleSavePipelineManualSl(row)}
                                className="p-1 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 cursor-pointer"
                              >
                                <Check className="w-3 h-3" />
                              </button>
                            </div>
                          ) : (
                            <div className="space-y-0.5">
                              {row.manualStopLoss !== null ? (
                                <span className="text-rose-300 font-bold">
                                  {fmtPrice(row.manualStopLoss)}
                                </span>
                              ) : (
                                <span className="text-amber-300 text-[10px]">
                                  SL Required (Sugg: {fmtPrice(row.suggestedStopLoss)})
                                </span>
                              )}
                              {(row.setupId || row.activePaperTradeId) && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingSymbolSl(row.symbol);
                                    setManualSlDraft(
                                      String(row.manualStopLoss ?? row.suggestedStopLoss ?? "")
                                    );
                                  }}
                                  className="block text-[10px] text-cyan-400 hover:underline cursor-pointer"
                                >
                                  <Edit3 className="w-2.5 h-2.5 inline mr-0.5" />
                                  Set Manual SL
                                </button>
                              )}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-cyan-300">
                          {row.estimatedRiskReward !== null
                            ? `1:${row.estimatedRiskReward}`
                            : "—"}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[11px] text-slate-400">
                          {row.lastUpdatedIso ? row.lastUpdatedIso.slice(0, 19) : "Unavailable"}
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          <button
                            type="button"
                            onClick={() => handleOpenView(row.symbol)}
                            className="px-2.5 py-1 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/30 text-cyan-300 font-semibold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>View</span>
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {/* Pipeline Pagination */}
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>
              Page {pipelinePage} of {totalPipelinePages} ({filteredPipelineRows.length} lifecycle records)
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={pipelinePage <= 1}
                onClick={() => setPipelinePage((p) => Math.max(1, p - 1))}
                className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 disabled:opacity-40 cursor-pointer"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={pipelinePage >= totalPipelinePages}
                onClick={() =>
                  setPipelinePage((p) => Math.min(totalPipelinePages, p + 1))
                }
                className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 disabled:opacity-40 cursor-pointer"
              >
                Next
              </button>
            </div>
          </div>
        </section>
      )}

      {/* SECTION 7.5: PHASE 8 — 4H IMPULSE + CONSOLIDATION BREAKOUT RESEARCH */}
      {activeTab === "research4h" && (
        <FourHourImpulseConsolidationResearchPanel
          onSelectSymbol={(sym) => handleOpenView(sym)}
        />
      )}

      {/* SECTION 7.6: PHASE 9 — 4H BREAKOUT EDGE DISCOVERY, PATTERN REFINEMENT & ROBUSTNESS */}
      {activeTab === "phase9edge" && <Phase9EdgeDiscoveryDashboardPanel />}

      {/* SECTION 7.7: PHASE 11 — PROSPECTIVE 4H SIGNAL JOURNAL & IMMUTABLE SNAPSHOT LEDGER */}
      {activeTab === "phase11journal" && (
        <Phase11ProspectiveSignalJournalPanel
          onSelectSymbol={(sym) => handleOpenView(sym)}
        />
      )}

      {/* SECTION 8 & 9: DEDICATED PROFESSIONAL PAPER TRADING DESK (PHASE 22) */}
      {(activeTab === "paper" || activeTab === "closed") && (
        <DedicatedPaperTradingDeskView
          initialFilter={activeTab === "closed" ? "CLOSED" : "ALL"}
        />
      )}

      {/* Stock View Drawer */}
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
