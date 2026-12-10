"use client";

import React, { useState } from "react";
import { Layers, Eye } from "lucide-react";
import type { ConsolidatingStockCardItem } from "../../../lib/ai/aiStocksPageHelpers";

const PAGE_SIZE = 20;

function fmtPrice(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "—";
  return `₹${val.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function fmtPct(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "—";
  return `${val >= 0 ? "+" : ""}${val.toFixed(2)}%`;
}

export function AiStocksConsolidationTab({
  items,
  onSelectSymbol,
}: {
  items: ConsolidatingStockCardItem[];
  onSelectSymbol?: (symbol: string) => void;
}) {
  const [page, setPage] = useState(1);
  const totalPages = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const displayed = items.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  if (items.length === 0) {
    return (
      <section
        data-testid="ai-stocks-consolidation-empty"
        className="p-8 rounded-2xl bg-[#0d1322] border border-slate-800 text-center space-y-2"
      >
        <div className="mx-auto w-10 h-10 rounded-full bg-blue-500/10 border border-blue-500/30 flex items-center justify-center">
          <Layers className="w-5 h-5 text-blue-300" />
        </div>
        <h3 className="text-sm font-semibold text-slate-100">
          No Qualified Consolidation Setups
        </h3>
        <p className="text-xs text-slate-400 max-w-md mx-auto">
          Only stocks with a validated 2–4 trading day consolidation range and clear breakout level appear here.
        </p>
      </section>
    );
  }

  return (
    <section data-testid="ai-stocks-consolidation-tab" className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
            <Layers className="w-4 h-4 text-blue-400" />
            <span>Qualified Consolidations ({items.length})</span>
          </h2>
          <p className="text-xs text-slate-400">
            Showing {displayed.length} of {items.length} qualified 2–4 trading day consolidation setups.
          </p>
        </div>

        {totalPages > 1 && (
          <div className="flex items-center gap-2 text-xs">
            <button
              type="button"
              disabled={safePage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 disabled:opacity-40 cursor-pointer"
            >
              Prev
            </button>
            <span className="text-slate-400 font-mono">
              {safePage}/{totalPages}
            </span>
            <button
              type="button"
              disabled={safePage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 disabled:opacity-40 cursor-pointer"
            >
              Next
            </button>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {displayed.map((item) => (
          <article
            key={item.symbol}
            data-testid={`consolidation-card-${item.symbol}`}
            onClick={() => onSelectSymbol?.(item.symbol)}
            className="rounded-2xl bg-[#0d1322] border border-blue-500/25 hover:border-blue-400/50 transition p-4 space-y-3 cursor-pointer"
          >
            <div className="flex items-start justify-between gap-3 border-b border-slate-800/80 pb-3">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-base font-bold font-mono text-slate-100">
                    {item.symbol}
                  </span>
                  <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-blue-500/15 text-blue-300 border border-blue-500/35">
                    {item.setupStatus}
                  </span>
                </div>
                <p className="text-xs text-slate-400 mt-0.5">
                  {item.companyName}
                </p>
              </div>

              <div className="text-right font-mono">
                <div className="text-base font-bold text-slate-100">
                  {fmtPrice(item.currentPrice)}
                </div>
                <div className="text-[10px] text-slate-400 font-sans">
                  Price Status: {item.priceStatus}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs bg-slate-900/50 p-3 rounded-xl border border-slate-800/70 font-mono">
              <div>
                <span className="text-[10px] text-slate-400 block font-sans">
                  Duration (Trading Days)
                </span>
                <span className="font-semibold text-cyan-300">
                  {item.consolidationDurationLabel ?? "—"}
                </span>
              </div>
              <div>
                <span className="text-[10px] text-slate-400 block font-sans">
                  Consolidation High
                </span>
                <span className="font-semibold text-amber-300">
                  {fmtPrice(item.consolidationHigh)}
                </span>
              </div>
              <div>
                <span className="text-[10px] text-slate-400 block font-sans">
                  Consolidation Low
                </span>
                <span className="font-semibold text-blue-300">
                  {fmtPrice(item.consolidationLow)}
                </span>
              </div>
              <div>
                <span className="text-[10px] text-slate-400 block font-sans">
                  Consolidation Range %
                </span>
                <span className="font-semibold text-slate-200">
                  {item.consolidationRangePct !== null
                    ? `${item.consolidationRangePct.toFixed(2)}%`
                    : "—"}
                </span>
              </div>
              <div>
                <span className="text-[10px] text-slate-400 block font-sans">
                  Breakout Level
                </span>
                <span className="font-semibold text-amber-300">
                  {fmtPrice(item.breakoutLevel)}
                </span>
              </div>
              <div>
                <span className="text-[10px] text-slate-400 block font-sans">
                  Distance to Breakout
                </span>
                <span className="font-semibold text-slate-100">
                  {item.distanceToBreakoutInr !== null &&
                  item.distanceToBreakoutPct !== null
                    ? `${fmtPrice(item.distanceToBreakoutInr)} (${fmtPct(item.distanceToBreakoutPct)})`
                    : "—"}
                </span>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 text-xs text-slate-300">
              <span className="truncate">
                <strong className="text-slate-400 font-medium">
                  Next Step:{" "}
                </strong>
                {item.nextStep}
              </span>
              {onSelectSymbol && (
                <span className="text-cyan-300 text-[11px] font-medium flex items-center gap-1 shrink-0">
                  <Eye className="w-3.5 h-3.5" />
                  Details
                </span>
              )}
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}

