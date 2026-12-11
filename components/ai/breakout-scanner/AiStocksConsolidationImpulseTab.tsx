"use client";

import React from "react";
import { Layers, TrendingUp, Eye, Activity } from "lucide-react";
import type { ConsolidationAndImpulseResult } from "../../../lib/ai/aiStocksPageHelpers";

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

export function AiStocksConsolidationImpulseTab({
  data,
  onSelectSymbol,
}: {
  data: ConsolidationAndImpulseResult;
  onSelectSymbol?: (symbol: string) => void;
}) {
  if (data.totalCount === 0) {
    return (
      <section
        data-testid="ai-stocks-consolidation-impulse-empty"
        className="p-8 rounded-2xl bg-[#0d1322] border border-slate-800 text-center space-y-2"
      >
        <div className="mx-auto w-10 h-10 rounded-full bg-cyan-500/10 border border-cyan-500/30 flex items-center justify-center">
          <Activity className="w-5 h-5 text-cyan-300" />
        </div>
        <h3 className="text-sm font-semibold text-slate-100">
          No Consolidation or Impulse Setups Found
        </h3>
        <p className="text-xs text-slate-400 max-w-md mx-auto">
          Stocks forming tight multi-day consolidations or completing strong impulse moves will appear here once scanned.
        </p>
      </section>
    );
  }

  return (
    <section
      data-testid="ai-stocks-consolidation-impulse-tab"
      className="space-y-6"
    >
      {/* Group 1: Consolidating Stocks */}
      <div className="space-y-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
            <Layers className="w-4 h-4 text-blue-400" />
            <span>
              Consolidating Stocks ({data.consolidatingStocks.length})
            </span>
          </h2>
          <p className="text-xs text-slate-400">
            Stocks currently building a tight base near resistance.
          </p>
        </div>

        {data.consolidatingStocks.length === 0 ? (
          <div className="p-5 rounded-2xl bg-[#0d1322] border border-slate-800 text-xs text-slate-400 text-center">
            No stocks are currently forming a consolidation setup.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {data.consolidatingStocks.map((item) => (
              <article
                key={item.symbol}
                data-testid={`consolidating-card-${item.symbol}`}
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
                      Consolidation Duration
                    </span>
                    <span className="font-semibold text-cyan-300">
                      {item.consolidationDurationLabel ?? "—"}
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-400 block font-sans">
                      Consolidation Range
                    </span>
                    <span className="font-semibold text-blue-300">
                      {item.consolidationLow !== null &&
                      item.consolidationHigh !== null
                        ? `${fmtPrice(item.consolidationLow)} – ${fmtPrice(item.consolidationHigh)}`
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
                  <div>
                    <span className="text-[10px] text-slate-400 block font-sans">
                      Prior Impulse
                    </span>
                    <span className="font-semibold text-emerald-300">
                      {item.impulseMovePct !== null
                        ? `${fmtPct(item.impulseMovePct)}${
                            item.impulseDurationLabel
                              ? ` · ${item.impulseDurationLabel}`
                              : ""
                          }`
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
        )}
      </div>

      {/* Group 2: Impulse Move Stocks */}
      <div className="space-y-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-emerald-400" />
            <span>
              Impulse Move Stocks ({data.impulseMoveStocks.length})
            </span>
          </h2>
          <p className="text-xs text-slate-400">
            Stocks that have completed a qualifying strong directional move.
          </p>
        </div>

        {data.impulseMoveStocks.length === 0 ? (
          <div className="p-5 rounded-2xl bg-[#0d1322] border border-slate-800 text-xs text-slate-400 text-center">
            No standalone impulse move setups right now.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {data.impulseMoveStocks.map((item) => (
              <article
                key={item.symbol}
                data-testid={`impulse-card-${item.symbol}`}
                onClick={() => onSelectSymbol?.(item.symbol)}
                className="rounded-2xl bg-[#0d1322] border border-emerald-500/25 hover:border-emerald-400/50 transition p-4 space-y-3 cursor-pointer"
              >
                <div className="flex items-start justify-between gap-3 border-b border-slate-800/80 pb-3">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-base font-bold font-mono text-slate-100">
                        {item.symbol}
                      </span>
                      <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/35">
                        {item.setupStatus}
                      </span>
                      <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-slate-900 text-slate-300 border border-slate-700">
                        {item.direction === "BULLISH" ? "Bullish" : "Bearish"}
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
                      Impulse Move
                    </span>
                    <span className="font-semibold text-emerald-300">
                      {fmtPct(item.impulseMovePct)}
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-400 block font-sans">
                      Move Duration
                    </span>
                    <span className="font-semibold text-cyan-300">
                      {item.impulseDurationLabel ?? "—"}
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-400 block font-sans">
                      Starting Price
                    </span>
                    <span className="font-semibold text-slate-200">
                      {fmtPrice(item.startingPrice)}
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
                      Consolidation
                    </span>
                    <span className="font-semibold text-blue-300">
                      {item.consolidationDurationLabel ?? "—"}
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
        )}
      </div>
    </section>
  );
}

