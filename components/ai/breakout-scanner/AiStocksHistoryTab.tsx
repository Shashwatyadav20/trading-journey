"use client";

import React, { useMemo, useState } from "react";
import { History } from "lucide-react";
import type {
  AiStocksHistoryItem,
  HistoryDateFilter,
  HistoryStatusFilter,
} from "../../../lib/ai/aiStocksPageHelpers";

function fmtPrice(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "—";
  return `₹${val.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function AiStocksHistoryTab({
  items,
}: {
  items: AiStocksHistoryItem[];
}) {
  const [statusFilter, setStatusFilter] = useState<HistoryStatusFilter>("ALL");
  const [dateFilter, setDateFilter] = useState<HistoryDateFilter>("ALL");

  const filtered = useMemo(() => {
    const nowMs = Date.now();
    const todayStr = new Date(nowMs).toISOString().slice(0, 10);
    const sevenDaysMs = 7 * 24 * 3600_000;

    return items.filter((item) => {
      if (statusFilter !== "ALL" && item.category !== statusFilter) {
        return false;
      }
      if (dateFilter !== "ALL" && item.timestampIso) {
        if (dateFilter === "TODAY" && !item.timestampIso.startsWith(todayStr)) {
          return false;
        }
        if (dateFilter === "LAST_7_DAYS") {
          const tsMs = Date.parse(item.timestampIso);
          if (Number.isFinite(tsMs) && nowMs - tsMs > sevenDaysMs) {
            return false;
          }
        }
      }
      return true;
    });
  }, [items, statusFilter, dateFilter]);

  return (
    <section
      data-testid="ai-stocks-history-tab"
      className="p-4 rounded-2xl bg-[#0d1322] border border-slate-800 space-y-4"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
            <History className="w-4 h-4 text-slate-300" />
            <span>Setup &amp; Trade History ({filtered.length})</span>
          </h2>
          <p className="text-xs text-slate-400">
            Completed, failed, expired, and cancelled setups.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <select
            value={statusFilter}
            onChange={(e) =>
              setStatusFilter(e.target.value as HistoryStatusFilter)
            }
            aria-label="Filter History by Status"
            className="px-3 py-1.5 rounded-xl bg-slate-900 border border-slate-800 text-slate-200"
          >
            <option value="ALL">All Statuses</option>
            <option value="COMPLETED">Completed</option>
            <option value="FAILED">Failed</option>
            <option value="EXPIRED">Expired</option>
            <option value="CANCELLED">Cancelled</option>
          </select>

          <select
            value={dateFilter}
            onChange={(e) =>
              setDateFilter(e.target.value as HistoryDateFilter)
            }
            aria-label="Filter History by Date"
            className="px-3 py-1.5 rounded-xl bg-slate-900 border border-slate-800 text-slate-200"
          >
            <option value="ALL">All Dates</option>
            <option value="TODAY">Today</option>
            <option value="LAST_7_DAYS">Last 7 Days</option>
          </select>
        </div>
      </div>

      {filtered.length === 0 ? (
        <p className="text-xs text-slate-400 py-6 text-center">
          No historical setups match the selected filters.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="text-slate-400 border-b border-slate-800">
              <tr>
                <th className="py-2 px-3">Stock</th>
                <th className="py-2 px-3">Status</th>
                <th className="py-2 px-3">Breakout Level</th>
                <th className="py-2 px-3">Last / Exit Price</th>
                <th className="py-2 px-3">P&amp;L</th>
                <th className="py-2 px-3">Reason</th>
                <th className="py-2 px-3">Time</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {filtered.map((item) => {
                const badgeTone =
                  item.category === "COMPLETED"
                    ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/35"
                    : item.category === "EXPIRED"
                    ? "bg-amber-500/15 text-amber-300 border-amber-500/35"
                    : "bg-rose-500/15 text-rose-300 border-rose-500/35";

                return (
                  <tr key={item.id} className="hover:bg-slate-900/40">
                    <td className="py-2.5 px-3 font-bold font-mono text-slate-100">
                      {item.symbol}
                    </td>
                    <td className="py-2.5 px-3">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border ${badgeTone}`}
                      >
                        {item.statusLabel}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-200">
                      {fmtPrice(item.breakoutLevel)}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-200">
                      {fmtPrice(item.exitOrLastPrice)}
                    </td>
                    <td
                      className={`py-2.5 px-3 font-mono font-semibold ${
                        item.pnlInr === null
                          ? "text-slate-400"
                          : item.pnlInr >= 0
                          ? "text-emerald-300"
                          : "text-rose-300"
                      }`}
                    >
                      {item.pnlInr === null ? "—" : fmtPrice(item.pnlInr)}
                    </td>
                    <td className="py-2.5 px-3 text-slate-300 max-w-xs truncate">
                      {item.reason}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-400">
                      {item.timestampIso
                        ? `${item.timestampIso.slice(0, 16).replace("T", " ")} UTC`
                        : "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

