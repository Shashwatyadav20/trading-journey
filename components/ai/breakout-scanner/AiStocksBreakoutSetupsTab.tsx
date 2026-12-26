"use client";

import React from "react";
import { CheckCircle2, Eye, TrendingUp, TrendingDown } from "lucide-react";
import type { AiStocksSetupCardItem } from "../../../lib/ai/aiStocksPageHelpers";
import type { AIStockVcpSummary } from "../../../lib/ai/aiBreakoutTypes";
import { AiStocksVcpBadge } from "./AiStocksVcpReadyTab";

function fmtPrice(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "—";
  return `₹${val.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function AiStocksBreakoutSetupsTab({
  items,
  vcpBySymbol,
  onSelectSymbol,
}: {
  items: AiStocksSetupCardItem[];
  vcpBySymbol?: Record<string, AIStockVcpSummary>;
  onSelectSymbol?: (symbol: string) => void;
}) {
  if (items.length === 0) {
    return (
      <section
        data-testid="ai-stocks-breakout-setups-empty"
        className="p-8 rounded-2xl bg-[#0d1322] border border-slate-800 text-center space-y-2"
      >
        <div className="mx-auto w-10 h-10 rounded-full bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center">
          <CheckCircle2 className="w-5 h-5 text-emerald-300" />
        </div>
        <h3 className="text-sm font-semibold text-slate-100">
          No Confirmed Breakout Setups Yet
        </h3>
        <p className="text-xs text-slate-400 max-w-md mx-auto">
          Confirmed breakouts that are not waiting for a retest will appear here.
        </p>
      </section>
    );
  }

  return (
    <section data-testid="ai-stocks-breakout-setups-tab" className="space-y-4">
      <div>
        <h2 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-400" />
          <span>Breakout Setups ({items.length})</span>
        </h2>
        <p className="text-xs text-slate-400">
          Stocks with confirmed breakouts that are ready for or have completed their setup rules.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {items.map((item) => (
          <article
            key={item.symbol}
            data-testid={`breakout-setup-card-${item.symbol}`}
            onClick={() => onSelectSymbol?.(item.symbol)}
            className="rounded-2xl bg-[#0d1322] border border-emerald-500/30 hover:border-emerald-400/60 transition p-4 space-y-3 cursor-pointer"
          >
            <div className="flex items-start justify-between gap-3 border-b border-slate-800/80 pb-3">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-base font-bold font-mono text-slate-100">
                    {item.symbol}
                  </span>
                  <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/40">
                    {item.setupStatus}
                  </span>
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold bg-slate-900 text-slate-300 border border-slate-700">
                    {item.direction === "BULLISH" ? (
                      <TrendingUp className="w-3 h-3 text-emerald-400" />
                    ) : (
                      <TrendingDown className="w-3 h-3 text-rose-400" />
                    )}
                    {item.direction === "BULLISH" ? "Bullish" : "Bearish"}
                  </span>
                  <AiStocksVcpBadge vcp={vcpBySymbol?.[item.symbol]} />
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

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs bg-slate-900/50 p-3 rounded-xl border border-slate-800/70 font-mono">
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
                  Confirmation Price
                </span>
                <span className="font-semibold text-emerald-300">
                  {fmtPrice(item.confirmationPrice)}
                </span>
              </div>
              <div>
                <span className="text-[10px] text-slate-400 block font-sans">
                  Stop Loss
                </span>
                <span className="font-semibold text-rose-300">
                  {fmtPrice(item.stopLossPrice)}
                </span>
              </div>
              <div>
                <span className="text-[10px] text-slate-400 block font-sans">
                  Target
                </span>
                <span className="font-semibold text-emerald-300">
                  {fmtPrice(item.targetPrice)}
                </span>
              </div>
            </div>

            <div className="flex items-center justify-between text-xs text-slate-300">
              <span>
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

