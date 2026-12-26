"use client";

import React, { useMemo, useState } from "react";
import { Search, Sparkles, ShieldAlert, Target, Eye } from "lucide-react";
import type { AiStocksSetupCardItem } from "../../../lib/ai/aiStocksPageHelpers";
import type {
  AIStockVcpStage,
  AIStockVcpSummary,
} from "../../../lib/ai/aiBreakoutTypes";
import { AiStocksVcpBadge } from "./AiStocksVcpReadyTab";

function fmtPrice(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "—";
  return `₹${val.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function AiStocksOverviewTab({
  items,
  vcpBySymbol,
  onSelectSymbol,
}: {
  items: AiStocksSetupCardItem[];
  vcpBySymbol?: Record<string, AIStockVcpSummary>;
  onSelectSymbol?: (symbol: string) => void;
}) {
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const [vcpFilter, setVcpFilter] = useState<"ALL" | AIStockVcpStage>("ALL");

  const hasVcpData = useMemo(
    () => Boolean(vcpBySymbol && Object.keys(vcpBySymbol).length > 0),
    [vcpBySymbol]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (
        q &&
        !item.symbol.toLowerCase().includes(q) &&
        !item.companyName.toLowerCase().includes(q)
      ) {
        return false;
      }
      if (statusFilter !== "ALL" && item.setupStatus !== statusFilter) {
        return false;
      }
      if (vcpFilter !== "ALL") {
        const vcp = vcpBySymbol?.[item.symbol];
        if (!vcp || vcp.barsCount < 250 || vcp.vcpStage !== vcpFilter) {
          return false;
        }
      }
      return true;
    });
  }, [items, search, statusFilter, vcpFilter, vcpBySymbol]);

  const statusOptions = useMemo(() => {
    const set = new Set<string>();
    for (const item of items) set.add(item.setupStatus);
    return Array.from(set);
  }, [items]);

  return (
    <section data-testid="ai-stocks-overview-tab" className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-cyan-400" />
            <span>Active Setups &amp; Opportunities ({filtered.length})</span>
          </h2>
          <p className="text-xs text-slate-400">
            Recently detected opportunities and active setups. Stocks waiting for retest are shown in the Waiting for Retest tab.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter symbol..."
              className="pl-8 pr-3 py-1.5 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-100 w-40 focus:outline-none focus:border-cyan-500/50"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="Filter Overview Setups"
            className="px-3 py-1.5 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-200"
          >
            <option value="ALL">All Statuses</option>
            {statusOptions.map((st) => (
              <option key={st} value={st}>
                {st}
              </option>
            ))}
          </select>
          {hasVcpData && (
            <select
              value={vcpFilter}
              onChange={(e) =>
                setVcpFilter(e.target.value as "ALL" | AIStockVcpStage)
              }
              aria-label="Filter by VCP Stage"
              className="px-3 py-1.5 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-200"
            >
              <option value="ALL">All VCP</option>
              <option value="READY">VCP READY</option>
              <option value="BREAKOUT">VCP BREAKOUT</option>
              <option value="FORMING">VCP FORMING</option>
              <option value="EXTENDED">VCP EXTENDED</option>
              <option value="INVALIDATED">VCP INVALIDATED</option>
              <option value="REJECTED">VCP REJECTED</option>
            </select>
          )}
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="p-8 rounded-2xl bg-[#0d1322] border border-slate-800 text-center space-y-1.5">
          <p className="text-sm font-semibold text-slate-200">
            No active setups match this filter
          </p>
          <p className="text-xs text-slate-400">
            Try clearing your search or click Refresh to load the latest setups.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {filtered.map((item) => {
            const priceTone =
              item.priceStatus === "Live"
                ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                : item.priceStatus === "Stale"
                ? "bg-amber-500/15 text-amber-300 border-amber-500/30"
                : item.priceStatus === "Unavailable"
                ? "bg-rose-500/15 text-rose-300 border-rose-500/30"
                : "bg-sky-500/15 text-sky-300 border-sky-500/30";

            const setupTone =
              item.setupStatus.includes("Confirmed") ||
              item.setupStatus === "Target Hit"
                ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/35"
                : item.setupStatus === "Near Breakout"
                ? "bg-amber-500/15 text-amber-300 border-amber-500/35"
                : item.setupStatus === "Paper Trade Open"
                ? "bg-violet-500/15 text-violet-300 border-violet-500/35"
                : "bg-slate-800 text-slate-200 border-slate-700";

            return (
              <article
                key={item.symbol}
                data-testid={`overview-card-${item.symbol}`}
                onClick={() => onSelectSymbol?.(item.symbol)}
                className="rounded-2xl bg-[#0d1322] border border-slate-800 hover:border-cyan-500/40 transition p-4 space-y-3 cursor-pointer"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-base font-bold font-mono text-slate-100">
                        {item.symbol}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border ${setupTone}`}
                      >
                        {item.setupStatus}
                      </span>
                      <AiStocksVcpBadge vcp={vcpBySymbol?.[item.symbol]} />
                    </div>
                    <p className="text-xs text-slate-400 truncate mt-0.5">
                      {item.companyName}
                    </p>
                  </div>

                  <div className="text-right shrink-0">
                    <div className="text-base font-bold font-mono text-slate-100">
                      {fmtPrice(item.currentPrice)}
                    </div>
                    <span
                      className={`inline-block mt-0.5 px-2 py-0.5 rounded text-[10px] font-semibold border ${priceTone}`}
                    >
                      Price Status: {item.priceStatus}
                    </span>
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
                      Stop Loss
                    </span>
                    <span className="font-semibold text-rose-300 flex items-center gap-1">
                      <ShieldAlert className="w-3 h-3" />
                      {fmtPrice(item.stopLossPrice)}
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-400 block font-sans">
                      Target
                    </span>
                    <span className="font-semibold text-emerald-300 flex items-center gap-1">
                      <Target className="w-3 h-3" />
                      {fmtPrice(item.targetPrice)}
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-400 block font-sans">
                      Paper Trade
                    </span>
                    <span className="font-semibold text-slate-200 font-sans">
                      {item.paperTradeStatus}
                    </span>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 text-xs text-slate-300 pt-0.5">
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
            );
          })}
        </div>
      )}
    </section>
  );
}

