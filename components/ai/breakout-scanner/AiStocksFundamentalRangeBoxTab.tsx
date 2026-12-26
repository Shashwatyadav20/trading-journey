"use client";

import React, { useState } from "react";
import { Box, Eye } from "lucide-react";
import type { FundamentalRangeBoxCardItem } from "../../../lib/ai/aiStocksPageHelpers";
import type { AIStockVcpSummary } from "../../../lib/ai/aiBreakoutTypes";
import { AiStocksVcpBadge } from "./AiStocksVcpReadyTab";

const PAGE_SIZE = 20;

function fmtPrice(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "—";
  return `₹${val.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function fmtMcapCr(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "—";
  return `₹${Math.round(val).toLocaleString("en-IN")} Cr`;
}

export function AiStocksFundamentalRangeBoxTab({
  items,
  vcpBySymbol,
  onSelectSymbol,
}: {
  items: FundamentalRangeBoxCardItem[];
  vcpBySymbol?: Record<string, AIStockVcpSummary>;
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
        data-testid="ai-stocks-fundamental-range-box-empty"
        className="p-8 rounded-2xl bg-[#0d1322] border border-slate-800 text-center space-y-2"
      >
        <div className="mx-auto w-10 h-10 rounded-full bg-indigo-500/10 border border-indigo-500/30 flex items-center justify-center">
          <Box className="w-5 h-5 text-indigo-300" />
        </div>
        <h3 className="text-sm font-semibold text-slate-100">
          No Fundamental Range Box Setups
        </h3>
        <p className="text-xs text-slate-400 max-w-md mx-auto">
          Only large/mid-cap holding stocks (Market Cap &ge; ₹15,000 Cr, P/E &lt; 30, positive growing earnings) oscillating inside a multi-week S/R box (4%–18% height) appear here.
        </p>
      </section>
    );
  }

  return (
    <section
      data-testid="ai-stocks-fundamental-range-box-tab"
      className="space-y-4"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
            <Box className="w-4 h-4 text-indigo-400" />
            <span>Fundamental Range Box ({items.length})</span>
          </h2>
          <p className="text-xs text-slate-400">
            Showing {displayed.length} of {items.length} multi-week S/R holding boxes (Market Cap &ge; ₹15,000 Cr, P/E &lt; 30, Growing Earnings).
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
            data-testid={`fundamental-range-box-card-${item.symbol}`}
            className="p-4 rounded-xl bg-[#0d1322] border border-slate-800 hover:border-indigo-500/40 transition space-y-3"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm font-bold text-white">
                    {item.symbol}
                  </span>
                  <span className="text-[10px] px-2 py-0.5 rounded-full font-semibold bg-indigo-500/15 text-indigo-300 border border-indigo-500/30">
                    {item.isBreakingOutWithVolume
                      ? "Breakout + Vol"
                      : `${item.tradingDaysInBox}D S/R Box`}
                  </span>
                  {item.rangeZoneStatus && (
                    <span
                      className={`text-[10px] px-2 py-0.5 rounded-full font-semibold border ${
                        item.rangeZoneStatus === "At Support Zone"
                          ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                          : item.rangeZoneStatus === "Near Resistance / Breakout"
                          ? "bg-amber-500/15 text-amber-300 border-amber-500/30"
                          : "bg-slate-800 text-slate-300 border-slate-700"
                      }`}
                    >
                      {item.rangeZoneStatus}
                    </span>
                  )}
                  <AiStocksVcpBadge vcp={vcpBySymbol?.[item.symbol]} />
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
                <div className="text-[10px] text-slate-400">Market Cap</div>
                <div className="font-mono font-semibold text-indigo-300">
                  {fmtMcapCr(item.marketCapCr)}
                </div>
              </div>
              <div className="p-2 rounded-lg bg-slate-900/80 border border-slate-800">
                <div className="text-[10px] text-slate-400">
                  P/E (&lt; 30) · Growth
                </div>
                <div className="font-mono font-semibold text-emerald-300">
                  {item.peRatio !== null ? item.peRatio.toFixed(1) : "—"}
                  {item.earningsGrowthPct !== null
                    ? ` · +${item.earningsGrowthPct.toFixed(1)}%`
                    : ""}
                </div>
              </div>
              <div className="p-2 rounded-lg bg-slate-900/80 border border-slate-800">
                <div className="text-[10px] text-slate-400">Support</div>
                <div className="font-mono font-semibold text-slate-200">
                  {fmtPrice(item.supportPrice)}
                </div>
              </div>
              <div className="p-2 rounded-lg bg-slate-900/80 border border-slate-800">
                <div className="text-[10px] text-slate-400">Resistance</div>
                <div className="font-mono font-semibold text-cyan-300">
                  {fmtPrice(item.resistancePrice)}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span>
                Touches: {item.supportTouches}S / {item.resistanceTouches}R
                {item.boxHeightPct !== null
                  ? ` · Box Range ${item.boxHeightPct.toFixed(1)}%`
                  : ""}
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