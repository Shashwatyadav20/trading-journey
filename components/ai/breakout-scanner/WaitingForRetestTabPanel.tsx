"use client";

import React from "react";
import { Clock, ArrowRight, ShieldAlert, Target, CheckCircle2 } from "lucide-react";
import type { WaitingForRetestCardView } from "../../../lib/ai/waitingForRetestHelpers";

function fmtPrice(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "—";
  return `₹${val.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function WaitingForRetestTabPanel({
  cards,
  onSelectSymbol,
}: {
  cards: WaitingForRetestCardView[];
  onSelectSymbol?: (symbol: string) => void;
}) {
  if (cards.length === 0) {
    return (
      <section
        data-testid="waiting-for-retest-empty"
        className="p-8 rounded-2xl bg-[#0d1322] border border-slate-800 text-center space-y-2"
      >
        <div className="mx-auto w-10 h-10 rounded-full bg-amber-500/10 border border-amber-500/30 flex items-center justify-center">
          <Clock className="w-5 h-5 text-amber-300" />
        </div>
        <h3 className="text-sm font-semibold text-slate-100">
          No Stocks Waiting for Retest
        </h3>
        <p className="text-xs text-slate-400 max-w-md mx-auto">
          When a stock closes above its breakout level on a completed 15-minute candle, it will appear here while waiting to retest the breakout zone.
        </p>
      </section>
    );
  }

  return (
    <section
      data-testid="waiting-for-retest-panel"
      className="space-y-4"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-1">
        <div>
          <h3 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
            <Clock className="w-4 h-4 text-amber-400" />
            <span>Waiting for Retest ({cards.length})</span>
          </h3>
          <p className="text-xs text-slate-400">
            Stocks that have confirmed a breakout and are waiting for price to return to the retest zone with a completed 15-minute candle close.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {cards.map((card) => {
          const priceTone =
            card.priceStatus === "Live"
              ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
              : card.priceStatus === "Stale"
              ? "bg-amber-500/15 text-amber-300 border-amber-500/30"
              : card.priceStatus === "Unavailable"
              ? "bg-rose-500/15 text-rose-300 border-rose-500/30"
              : "bg-sky-500/15 text-sky-300 border-sky-500/30";

          return (
            <article
              key={card.cycleId}
              data-testid={`waiting-retest-card-${card.symbol}`}
              onClick={() => onSelectSymbol?.(card.symbol)}
              className={`rounded-2xl bg-[#0d1322] border border-amber-500/30 hover:border-amber-400/60 transition p-4 space-y-3.5 ${
                onSelectSymbol ? "cursor-pointer" : ""
              }`}
            >
              {/* Header */}
              <div className="flex items-start justify-between gap-3 border-b border-slate-800/80 pb-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-base font-bold font-mono text-slate-100">
                      {card.symbol}
                    </span>
                    <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-500/15 text-amber-300 border border-amber-500/40">
                      Waiting for Retest
                    </span>
                  </div>
                  <p className="text-xs text-slate-400 truncate mt-0.5">
                    {card.companyName}
                  </p>
                </div>

                <div className="text-right shrink-0">
                  <div className="text-base font-bold font-mono text-slate-100">
                    {fmtPrice(card.currentPrice)}
                  </div>
                  <span
                    className={`inline-block mt-0.5 px-2 py-0.5 rounded text-[10px] font-semibold border ${priceTone}`}
                  >
                    Price Status: {card.priceStatus}
                  </span>
                </div>
              </div>

              {/* Compact Price Progress Indicator */}
              <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-950/70 border border-slate-800/80 text-[11px] font-mono">
                <div>
                  <div className="text-slate-400 text-[10px]">Breakout Level</div>
                  <div className="text-amber-300 font-bold">
                    {fmtPrice(card.breakoutLevel)}
                  </div>
                </div>
                <ArrowRight className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                <div className="text-center">
                  <div className="text-slate-400 text-[10px]">Retest Zone</div>
                  <div className="text-blue-300 font-bold">
                    {fmtPrice(card.retestZoneLow)} – {fmtPrice(card.retestZoneHigh)}
                  </div>
                </div>
                <ArrowRight className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                <div className="text-right">
                  <div className="text-slate-400 text-[10px]">Current Price</div>
                  <div className="text-slate-100 font-bold">
                    {fmtPrice(card.currentPrice)}
                  </div>
                </div>
              </div>

              {/* Breakout Information */}
              <div className="grid grid-cols-2 gap-2 text-xs bg-slate-900/50 p-3 rounded-xl border border-slate-800/70">
                <div>
                  <span className="text-slate-400 block text-[11px]">
                    Distance to Retest Zone
                  </span>
                  <span className="font-mono font-semibold text-slate-100">
                    {card.isInsideRetestZone
                      ? "Inside Retest Zone (0.00%)"
                      : card.distanceToZoneInr !== null &&
                        card.distanceToZonePct !== null
                      ? `${fmtPrice(card.distanceToZoneInr)} (${card.distanceToZonePct.toFixed(2)}%)`
                      : "—"}
                  </span>
                </div>
                <div>
                  <span className="text-slate-400 block text-[11px]">
                    Last 15m Candle
                  </span>
                  <span className="font-mono text-slate-200">
                    {card.lastCompleted15mCandleIso
                      ? `${card.lastCompleted15mCandleIso.slice(0, 16).replace("T", " ")} UTC`
                      : "—"}
                  </span>
                </div>
                <div>
                  <span className="text-slate-400 block text-[11px]">
                    Retest Window Left
                  </span>
                  <span className="font-mono text-slate-200">
                    {card.sessionsRemaining} of {card.maxSessions} sessions
                  </span>
                </div>
                <div>
                  <span className="text-slate-400 block text-[11px]">
                    Paper Trade Status
                  </span>
                  <span
                    className={`font-semibold ${
                      card.paperTradeStatus === "Entry Triggered"
                        ? "text-emerald-300"
                        : "text-slate-300"
                    }`}
                  >
                    {card.paperTradeStatus}
                  </span>
                </div>
              </div>

              {/* Risk and Trade Plan */}
              <div className="space-y-1.5 text-xs bg-slate-900/40 p-3 rounded-xl border border-slate-800/60">
                <div className="text-[11px] text-slate-400">
                  Entry Condition:{" "}
                  <span className="text-slate-200 font-medium">
                    {card.entryCondition}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-4 pt-1 font-mono text-xs">
                  <span className="flex items-center gap-1 text-rose-300">
                    <ShieldAlert className="w-3.5 h-3.5" />
                    Stop Loss: {fmtPrice(card.stopLossPrice)}
                  </span>
                  <span className="flex items-center gap-1 text-emerald-300">
                    <Target className="w-3.5 h-3.5" />
                    Target: {fmtPrice(card.targetPrice)}
                  </span>
                  <span className="text-slate-300">
                    R:R:{" "}
                    {card.riskRewardRatio
                      ? `1:${card.riskRewardRatio}`
                      : "—"}
                  </span>
                </div>
              </div>

              {/* Next Step */}
              <div className="flex items-start gap-2 px-3 py-2 rounded-xl bg-amber-500/10 border border-amber-500/25 text-xs text-amber-100">
                <CheckCircle2 className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
                <div>
                  <span className="font-semibold text-amber-200">Next Step: </span>
                  <span>{card.nextStep}</span>
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}

