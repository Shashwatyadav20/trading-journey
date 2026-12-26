"use client";

import React, { useMemo, useState } from "react";
import { Eye, Loader2, RefreshCw, Search, TrendingUp } from "lucide-react";
import type {
  AIStockVcpStage,
  AIStockVcpSummary,
} from "../../../lib/ai/aiBreakoutTypes";
import type { VcpReadyCardItem } from "../../../lib/ai/aiStocksPageHelpers";

const PAGE_SIZE = 20;

const STAGE_FILTER_OPTIONS: Array<"ALL" | AIStockVcpStage> = [
  "ALL",
  "READY",
  "BREAKOUT",
  "FORMING",
  "EXTENDED",
  "INVALIDATED",
  "REJECTED",
];

function fmtPrice(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "—";
  return `₹${val.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function vcpStageTone(stage: AIStockVcpStage): string {
  switch (stage) {
    case "READY":
      return "bg-emerald-500/15 text-emerald-300 border-emerald-500/40";
    case "BREAKOUT":
      return "bg-cyan-500/15 text-cyan-300 border-cyan-500/40";
    case "FORMING":
      return "bg-amber-500/15 text-amber-300 border-amber-500/40";
    case "EXTENDED":
      return "bg-violet-500/15 text-violet-300 border-violet-500/40";
    case "INVALIDATED":
      return "bg-rose-500/15 text-rose-300 border-rose-500/40";
    case "REJECTED":
    default:
      return "bg-slate-800 text-slate-300 border-slate-700";
  }
}

export function AiStocksVcpBadge({
  vcp,
  compact = true,
}: {
  vcp?: AIStockVcpSummary | null;
  compact?: boolean;
}) {
  if (!vcp || vcp.barsCount < 250) return null;

  const contractionsLabel =
    vcp.contractionsPct.length > 0
      ? `${vcp.contractionsPct.join("% → ")}%`
      : null;

  return (
    <div className="flex items-center gap-1.5 flex-wrap">
      <span
        data-testid="vcp-filter-badge"
        className={`text-[10px] px-2 py-0.5 rounded-full font-semibold border font-mono ${vcpStageTone(
          vcp.vcpStage
        )}`}
      >
        VCP {vcp.vcpStage} · {vcp.vcpScore}/100
      </span>
      {!compact && vcp.pivot !== null && (
        <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-900 text-slate-300 border border-slate-700 font-mono">
          Pivot {fmtPrice(vcp.pivot)}
        </span>
      )}
      {!compact && contractionsLabel && (
        <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-900 text-slate-300 border border-slate-700 font-mono">
          {contractionsLabel}
        </span>
      )}
    </div>
  );
}

export function AiStocksVcpReadyTab({
  items,
  loading = false,
  error = null,
  onRefresh,
  onSelectSymbol,
}: {
  items: VcpReadyCardItem[];
  loading?: boolean;
  error?: string | null;
  onRefresh?: () => void;
  onSelectSymbol?: (symbol: string) => void;
}) {
  const [search, setSearch] = useState("");
  const [stageFilter, setStageFilter] = useState<"ALL" | AIStockVcpStage>("ALL");
  const [page, setPage] = useState(1);

  const stageCounts = useMemo(() => {
    let readyOrBreakout = 0;
    let forming = 0;
    for (const item of items) {
      if (item.vcpStage === "READY" || item.vcpStage === "BREAKOUT") {
        readyOrBreakout += 1;
      } else if (item.vcpStage === "FORMING") {
        forming += 1;
      }
    }
    return { readyOrBreakout, forming, total: items.length };
  }, [items]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (stageFilter !== "ALL" && item.vcpStage !== stageFilter) {
        return false;
      }
      if (
        q &&
        !item.symbol.toLowerCase().includes(q) &&
        !item.companyName.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [items, search, stageFilter]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const displayed = filtered.slice(
    (safePage - 1) * PAGE_SIZE,
    safePage * PAGE_SIZE
  );

  return (
    <section data-testid="ai-stocks-vcp-ready-tab" className="space-y-4">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-100 flex items-center gap-2 flex-wrap">
            <TrendingUp className="w-4 h-4 text-emerald-400" />
            <span>VCP Ready ({stageCounts.total})</span>
            <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 font-semibold">
              {stageCounts.readyOrBreakout} Ready / Breakout
            </span>
            <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30 font-semibold">
              {stageCounts.forming} Forming
            </span>
          </h2>
          <p className="text-xs text-slate-400">
            Evaluated from real 2-year Yahoo Finance daily bars (&ge; 250 bars) via Minervini VCP rules (paper trading only).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Filter symbol..."
              className="pl-8 pr-3 py-1.5 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-100 w-36 focus:outline-none focus:border-emerald-500/50"
            />
          </div>
          {onRefresh && (
            <button
              type="button"
              disabled={loading}
              onClick={onRefresh}
              className="px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-slate-200 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {loading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              <span>Refresh VCP</span>
            </button>
          )}
        </div>
      </div>

      {/* Stage Filter Pills */}
      <div className="flex items-center gap-1.5 flex-wrap">
        {STAGE_FILTER_OPTIONS.map((opt) => {
          const active = stageFilter === opt;
          return (
            <button
              key={opt}
              type="button"
              onClick={() => {
                setStageFilter(opt);
                setPage(1);
              }}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer transition ${
                active
                  ? "bg-emerald-500/20 text-emerald-200 border-emerald-500/40"
                  : "bg-slate-900 text-slate-400 border-slate-800 hover:text-slate-200"
              }`}
            >
              {opt === "ALL" ? `All (${items.length})` : opt}
            </button>
          );
        })}
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-200 text-xs">
          {error}
        </div>
      )}

      {loading && items.length === 0 ? (
        <div className="p-10 rounded-2xl bg-[#0d1322] border border-slate-800 text-center space-y-2">
          <Loader2 className="w-5 h-5 text-emerald-400 animate-spin mx-auto" />
          <p className="text-xs text-slate-300">
            Evaluating real 2-year daily bars for VCP setups...
          </p>
        </div>
      ) : displayed.length === 0 ? (
        <div
          data-testid="ai-stocks-vcp-ready-empty"
          className="p-8 rounded-2xl bg-[#0d1322] border border-slate-800 text-center space-y-2"
        >
          <p className="text-sm font-semibold text-slate-100">
            No VCP stocks match this filter
          </p>
          <p className="text-xs text-slate-400 max-w-md mx-auto">
            Click Refresh VCP to evaluate stocks with at least 250 daily bars, or clear the selected stage filter.
          </p>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {displayed.map((item) => {
              const distLabel =
                item.distanceBelowPivotPct !== null &&
                Number.isFinite(item.distanceBelowPivotPct)
                  ? item.distanceBelowPivotPct >= 0
                    ? `-${item.distanceBelowPivotPct.toFixed(2)}%`
                    : `+${Math.abs(item.distanceBelowPivotPct).toFixed(2)}%`
                  : "";
              return (
                <article
                  key={item.symbol}
                  data-testid={`vcp-ready-card-${item.symbol}`}
                  className="p-4 rounded-xl bg-[#0d1322] border border-slate-800 hover:border-emerald-500/40 transition space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-bold font-mono text-white">
                          {item.symbol}
                        </span>
                        <span
                          className={`text-[10px] px-2 py-0.5 rounded-full font-semibold border ${vcpStageTone(
                            item.vcpStage
                          )}`}
                        >
                          {item.vcpStage}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-400 truncate max-w-[200px]">
                        {item.companyName}
                      </p>
                    </div>

                    <div className="text-right shrink-0">
                      <div className="text-sm font-mono font-bold text-slate-100">
                        {fmtPrice(item.currentPrice)}
                      </div>
                      <div className="text-[10px] font-mono text-emerald-300 font-semibold">
                        Score: {item.vcpScore}/100
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div className="p-2 rounded-lg bg-slate-900/80 border border-slate-800">
                      <div className="text-[10px] text-slate-400">Pivot</div>
                      <div className="font-mono font-semibold text-cyan-300">
                        {fmtPrice(item.pivot)}
                        {distLabel && (
                          <span className="ml-1 text-[10px] text-slate-400">
                            ({distLabel})
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="p-2 rounded-lg bg-slate-900/80 border border-slate-800">
                      <div className="text-[10px] text-slate-400">
                        Contractions
                      </div>
                      <div
                        className="font-mono font-semibold text-slate-100 truncate"
                        title={item.contractionsPct.join("% → ")}
                      >
                        {item.contractionsPct.length > 0
                          ? `${item.contractionsPct.join("% → ")}%`
                          : "—"}
                      </div>
                    </div>
                    <div className="p-2 rounded-lg bg-slate-900/80 border border-slate-800">
                      <div className="text-[10px] text-slate-400">
                        Base Length
                      </div>
                      <div className="font-mono font-semibold text-slate-200">
                        {item.baseLengthBars !== null
                          ? `${item.baseLengthBars} bars`
                          : "—"}
                      </div>
                    </div>
                    <div className="p-2 rounded-lg bg-slate-900/80 border border-slate-800">
                      <div className="text-[10px] text-slate-400">
                        5d/20d Vol Dry-Up
                      </div>
                      <div
                        className={`font-mono font-semibold ${
                          item.passedVolumeDryup
                            ? "text-emerald-300"
                            : "text-amber-300"
                        }`}
                      >
                        {item.volumeDryupRatio !== null
                          ? `${item.volumeDryupRatio.toFixed(2)}× ${
                              item.passedVolumeDryup ? "PASS" : "HIGH"
                            }`
                          : "—"}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-1.5 text-[10px]">
                    {[
                      { label: "Liquidity/250d", ok: item.passedLiquidityHistory },
                      { label: "Trend", ok: item.passedTrendTemplate },
                      { label: "Shrink ≤0.80×", ok: item.passedContractions },
                      { label: "Vol Dry-Up", ok: item.passedVolumeDryup },
                    ].map((chip) => (
                      <span
                        key={chip.label}
                        className={`px-1.5 py-0.5 rounded border font-semibold ${
                          chip.ok
                            ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
                            : "bg-slate-900 border-slate-700 text-slate-400"
                        }`}
                      >
                        {chip.ok ? "✓" : "×"} {chip.label}
                      </span>
                    ))}
                  </div>

                  {item.vcpStage !== "READY" &&
                    item.vcpStage !== "BREAKOUT" &&
                    item.reasons.length > 0 && (
                      <p className="text-[10px] text-slate-400 line-clamp-2">
                        {item.reasons.join(" · ")}
                      </p>
                    )}

                  <div className="flex items-center justify-between text-[11px] text-slate-400 pt-0.5">
                    <span>{item.barsCount} daily bars</span>
                    {onSelectSymbol && (
                      <button
                        type="button"
                        onClick={() => onSelectSymbol(item.symbol)}
                        className="text-cyan-300 hover:text-cyan-200 inline-flex items-center gap-1 cursor-pointer font-semibold"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>Inspect</span>
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>

          {totalPages > 1 && (
            <div className="flex items-center justify-end gap-2 text-xs">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="px-2.5 py-1 rounded bg-slate-900 border border-slate-700 text-slate-300 disabled:opacity-40 cursor-pointer"
              >
                Prev
              </button>
              <span className="text-slate-400">
                Page {safePage} / {totalPages}
              </span>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="px-2.5 py-1 rounded bg-slate-900 border border-slate-700 text-slate-300 disabled:opacity-40 cursor-pointer"
              >
                Next
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

