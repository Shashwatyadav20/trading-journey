"use client";

import React, { useState } from "react";
import { GitCommitHorizontal, Eye } from "lucide-react";
import type { LongTrendlineBreakoutCardItem } from "../../../lib/ai/aiStocksPageHelpers";

const PAGE_SIZE = 20;

function fmtPrice(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "—";
  return `₹${val.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function AiStocksLongTrendlineBreakoutTab({
  items,
  onSelectSymbol,
}: {
  items: LongTrendlineBreakoutCardItem[];
  onSelectSymbol?: (symbol: string) => void;
}) {
  const [page, setPage] = useState(1);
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
          No 1–2M Trendline Breakouts
        </h3>
        <p className="text-xs text-slate-400 max-w-md mx-auto">
          Stocks breaking and closing above a 20–45 trading-day descending resistance trendline (&ge; 3 lower-high touchpoints) with &ge; 1.3x volume surge appear here.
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
            Showing {displayed.length} of {items.length} confirmed 20–45D descending trendline breakouts with base &amp; volume confirmation.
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
        {displayed.map((item) => (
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
                  <span className="text-[10px] px-2 py-0.5 rounded-full font-semibold bg-teal-500/15 text-teal-300 border border-teal-500/30">
                    Trendline Confirmed
                  </span>
                </div>
                <p className="text-[11px] text-slate-400 truncate max-w-[200px]">
                  {item.companyName}
                </p>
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
                  Trendline Span
                </div>
                <div className="font-mono font-semibold text-slate-200">
                  {item.trendlineSpanDays} Days
                </div>
              </div>
              <div className="p-2 rounded-lg bg-slate-900/80 border border-slate-800">
                <div className="text-[10px] text-slate-400">Touchpoints</div>
                <div className="font-mono font-semibold text-teal-300">
                  {item.touchpoints} Lower Highs
                </div>
              </div>
              <div className="p-2 rounded-lg bg-slate-900/80 border border-slate-800">
                <div className="text-[10px] text-slate-400">
                  Trendline Breakout
                </div>
                <div className="font-mono font-semibold text-cyan-300">
                  {fmtPrice(item.trendlineBreakoutLevel)}
                </div>
              </div>
              <div className="p-2 rounded-lg bg-slate-900/80 border border-slate-800">
                <div className="text-[10px] text-slate-400">Volume Surge</div>
                <div className="font-mono font-semibold text-emerald-300">
                  {item.volumeRatio !== null
                    ? `${item.volumeRatio.toFixed(2)}x`
                    : "—"}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span>
                SL: {fmtPrice(item.stopLossPrice)} · TP:{" "}
                {fmtPrice(item.targetPrice)}
              </span>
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
        ))}
      </div>
    </section>
  );
}
