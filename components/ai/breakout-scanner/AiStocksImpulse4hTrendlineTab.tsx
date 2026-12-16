"use client";

import React, { useState } from "react";
import { Activity, Eye } from "lucide-react";
import type { Impulse4hTrendline15mCardItem } from "../../../lib/ai/aiStocksPageHelpers";

const PAGE_SIZE = 20;

function fmtPrice(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "—";
  return `₹${val.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function AiStocksImpulse4hTrendlineTab({
  items,
  onSelectSymbol,
}: {
  items: Impulse4hTrendline15mCardItem[];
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
        data-testid="ai-stocks-impulse-4h-trendline-empty"
        className="p-8 rounded-2xl bg-[#0d1322] border border-slate-800 text-center space-y-2"
      >
        <div className="mx-auto w-10 h-10 rounded-full bg-amber-500/10 border border-amber-500/30 flex items-center justify-center">
          <Activity className="w-5 h-5 text-amber-300" />
        </div>
        <h3 className="text-sm font-semibold text-slate-100">
          No 4H Impulse Trendline Setups
        </h3>
        <p className="text-xs text-slate-400 max-w-md mx-auto">
          Requires a 4H bullish impulse (&ge; 1.8x volume, 2–3 green buyer bars) followed by a tight 4–5 candle descending pullback trendline (&le; 50% retracement) monitored on 15m candles.
        </p>
      </section>
    );
  }

  return (
    <section
      data-testid="ai-stocks-impulse-4h-trendline-tab"
      className="space-y-4"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
            <Activity className="w-4 h-4 text-amber-400" />
            <span>4H Impulse Trendline (15m Breakout) ({items.length})</span>
          </h2>
          <p className="text-xs text-slate-400">
            Showing {displayed.length} of {items.length} 4H post-impulse 4–5 bar pullback trendlines monitored on 15m closes.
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
          const triggered = item.status === "15m Breakout Triggered";
          return (
            <article
              key={item.symbol}
              data-testid={`impulse-4h-trendline-card-${item.symbol}`}
              className="p-4 rounded-xl bg-[#0d1322] border border-slate-800 hover:border-amber-500/40 transition space-y-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-bold text-white">
                      {item.symbol}
                    </span>
                    <span
                      className={`text-[10px] px-2 py-0.5 rounded-full font-semibold border ${
                        triggered
                          ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                          : "bg-amber-500/15 text-amber-300 border-amber-500/30"
                      }`}
                    >
                      {item.status}
                    </span>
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
                  <div className="text-[10px] text-slate-400">4H Impulse</div>
                  <div className="font-mono font-semibold text-emerald-300">
                    {item.impulseMovePct !== null
                      ? `+${item.impulseMovePct.toFixed(2)}%`
                      : "—"}
                  </div>
                </div>
                <div className="p-2 rounded-lg bg-slate-900/80 border border-slate-800">
                  <div className="text-[10px] text-slate-400">
                    Pullback Candles
                  </div>
                  <div className="font-mono font-semibold text-slate-200">
                    {item.pullbackCandles} Bars
                    {item.retracementPct !== null
                      ? ` (${item.retracementPct.toFixed(0)}%)`
                      : ""}
                  </div>
                </div>
                <div className="p-2 rounded-lg bg-slate-900/80 border border-slate-800">
                  <div className="text-[10px] text-slate-400">
                    Trendline Trigger
                  </div>
                  <div className="font-mono font-semibold text-cyan-300">
                    {fmtPrice(item.trendlineTriggerPrice)}
                  </div>
                </div>
                <div className="p-2 rounded-lg bg-slate-900/80 border border-slate-800">
                  <div className="text-[10px] text-slate-400">
                    15m Confirm
                  </div>
                  <div className="font-mono font-semibold text-slate-200">
                    {item.trigger15mClosePrice !== null
                      ? `${fmtPrice(item.trigger15mClosePrice)} (${
                          item.trigger15mVolumeRatio?.toFixed(2) ?? "—"
                        }x)`
                      : "Pending 15m"}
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
          );
        })}
      </div>
    </section>
  );
}

