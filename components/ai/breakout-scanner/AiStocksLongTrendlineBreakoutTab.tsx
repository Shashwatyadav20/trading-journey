"use client";

import React, { useEffect, useState } from "react";
import { GitCommitHorizontal, Eye, BellRing, Check } from "lucide-react";
import type { LongTrendlineBreakoutCardItem } from "../../../lib/ai/aiStocksPageHelpers";
import type { AIStockVcpSummary } from "../../../lib/ai/aiBreakoutTypes";
import { AiStocksVcpBadge } from "./AiStocksVcpReadyTab";

const PAGE_SIZE = 20;
const WATCHLIST_STORAGE_KEY = "ai_stocks_trendline_watchlist_v1";

function fmtPrice(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "—";
  return `₹${val.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function fmtDistance(
  inr: number | null | undefined,
  pct: number | null | undefined
): string {
  if (
    inr === null ||
    inr === undefined ||
    !Number.isFinite(inr) ||
    pct === null ||
    pct === undefined ||
    !Number.isFinite(pct)
  ) {
    return "—";
  }
  const sign = pct >= 0 ? "" : "+";
  const absPct = Math.abs(pct).toFixed(2);
  const absInr = Math.abs(inr).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return pct >= 0
    ? `₹${absInr} (${absPct}% below)`
    : `${sign}${absPct}% (+₹${absInr} above)`;
}

export function AiStocksLongTrendlineBreakoutTab({
  items,
  vcpBySymbol,
  onSelectSymbol,
}: {
  items: LongTrendlineBreakoutCardItem[];
  vcpBySymbol?: Record<string, AIStockVcpSummary>;
  onSelectSymbol?: (symbol: string) => void;
}) {
  const [page, setPage] = useState(1);
  const [watchlist, setWatchlist] = useState<Record<string, boolean>>({});

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(WATCHLIST_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Record<string, boolean>;
        if (parsed && typeof parsed === "object") setWatchlist(parsed);
      }
    } catch {
      // ignore localStorage read errors
    }
  }, []);

  const toggleWatchlist = (symbol: string) => {
    setWatchlist((prev) => {
      const next = { ...prev, [symbol]: !prev[symbol] };
      if (!next[symbol]) delete next[symbol];
      try {
        window.localStorage.setItem(WATCHLIST_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore localStorage write errors
      }
      return next;
    });
  };

  const totalPages = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const displayed = items.slice(
    (safePage - 1) * PAGE_SIZE,
    safePage * PAGE_SIZE
  );

  if (items.length === 0) {
    return (
      <section
        data-testid="ai-stocks-long-trendline-empty"
        className="p-8 rounded-2xl bg-[#0d1322] border border-slate-800 text-center space-y-2"
      >
        <div className="mx-auto w-10 h-10 rounded-full bg-teal-500/10 border border-teal-500/30 flex items-center justify-center">
          <GitCommitHorizontal className="w-5 h-5 text-teal-300" />
        </div>
        <h3 className="text-sm font-semibold text-slate-100">
          No 1–2M Trendline Setups
        </h3>
        <p className="text-xs text-slate-400 max-w-md mx-auto">
          Stocks coiling within 2.5% under a 20–45 trading-day descending trendline (&ge; 3 lower-high touchpoints) or freshly breaking out (&le; +2.0%) appear here.
        </p>
      </section>
    );
  }

  return (
    <section
      data-testid="ai-stocks-long-trendline-tab"
      className="space-y-4"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
            <GitCommitHorizontal className="w-4 h-4 text-teal-400" />
            <span>1–2M Trendline Breakout ({items.length})</span>
          </h2>
          <p className="text-xs text-slate-400">
            Showing {displayed.length} of {items.length} inside-trendline watchlist setups (within 2.5%) &amp; fresh breakouts (&le; +2.0%).
          </p>
        </div>

        {totalPages > 1 && (
          <div className="flex items-center gap-2 text-xs">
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
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
        {displayed.map((item) => {
          const isFresh = item.status === "Fresh Trendline Breakout";
          const isArmed = Boolean(watchlist[item.symbol]);
          return (
            <article
              key={item.symbol}
              data-testid={`long-trendline-card-${item.symbol}`}
              className="p-4 rounded-xl bg-[#0d1322] border border-slate-800 hover:border-teal-500/40 transition space-y-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-bold text-white">
                      {item.symbol}
                    </span>
                    <span
                      className={`text-[10px] px-2 py-0.5 rounded-full font-semibold border ${
                        isFresh
                          ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                          : "bg-teal-500/15 text-teal-300 border-teal-500/30"
                      }`}
                    >
                      {item.status}
                    </span>
                    <AiStocksVcpBadge vcp={vcpBySymbol?.[item.symbol]} />
                  </div>
                  <p className="text-[11px] text-slate-400 truncate max-w-[200px]">
                    {item.companyName}
                  </p>
                  <div className="flex items-center gap-1.5 flex-wrap mt-1 text-[10px]">
                    <span className="px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-300 border border-indigo-500/30 font-mono">
                      MCap {item.marketCapCr !== null ? `₹${Math.round(item.marketCapCr).toLocaleString("en-IN")} Cr` : "—"}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 font-mono">
                      P/E {item.peRatio !== null ? item.peRatio.toFixed(1) : "—"}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 font-mono">
                      YoY {item.earningsGrowthPct !== null ? `+${item.earningsGrowthPct.toFixed(1)}%` : "—"}
                    </span>
                  </div>
                </div>

                <div className="text-right">
                  <div className="text-sm font-mono font-bold text-slate-100">
                    {fmtPrice(item.currentPrice)}
                  </div>
                  <div className="text-[10px] text-slate-400">
                    {item.priceStatus}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="p-2 rounded-lg bg-slate-900/80 border border-slate-800">
                  <div className="text-[10px] text-slate-400">
                    Trendline Trigger
                  </div>
                  <div className="font-mono font-semibold text-cyan-300">
                    {fmtPrice(item.trendlineBreakoutLevel)}
                  </div>
                </div>
                <div className="p-2 rounded-lg bg-slate-900/80 border border-slate-800">
                  <div className="text-[10px] text-slate-400">
                    Distance to Trendline
                  </div>
                  <div className="font-mono font-semibold text-teal-300 text-[11px]">
                    {fmtDistance(
                      item.distanceToTrendlineInr,
                      item.distanceToTrendlinePct
                    )}
                  </div>
                </div>
                <div className="p-2 rounded-lg bg-slate-900/80 border border-slate-800">
                  <div className="text-[10px] text-slate-400">
                    Trendline Span
                  </div>
                  <div className="font-mono font-semibold text-slate-200">
                    {item.trendlineSpanDays} Days
                  </div>
                </div>
                <div className="p-2 rounded-lg bg-slate-900/80 border border-slate-800">
                  <div className="text-[10px] text-slate-400">Touchpoints</div>
                  <div className="font-mono font-semibold text-slate-200">
                    {item.touchpoints} Lower Highs
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400 pt-1">
                <button
                  type="button"
                  data-testid={`trendline-watchlist-btn-${item.symbol}`}
                  onClick={() => toggleWatchlist(item.symbol)}
                  className={`px-2.5 py-1 rounded-lg border inline-flex items-center gap-1 cursor-pointer font-semibold transition ${
                    isArmed
                      ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/40"
                      : "bg-slate-900 text-slate-200 border-slate-700 hover:border-teal-500/50 hover:text-teal-200"
                  }`}
                >
                  {isArmed ? (
                    <>
                      <Check className="w-3 h-3" />
                      <span>Alert Armed</span>
                    </>
                  ) : (
                    <>
                      <BellRing className="w-3 h-3 text-teal-300" />
                      <span>Add to Watchlist / Alert</span>
                    </>
                  )}
                </button>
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
    </section>
  );
}
