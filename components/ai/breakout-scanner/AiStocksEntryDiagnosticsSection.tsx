"use client";

import React from "react";
import { Clock, ShieldAlert, AlertTriangle, Loader2 } from "lucide-react";
import type { EntryDiagnosticItem } from "../../../lib/ai/entryDiagnosticsHelpers";

export function AiStocksEntryDiagnosticsSection({
  items,
  loading,
  error,
  onSelectSymbol,
}: {
  items: EntryDiagnosticItem[];
  loading?: boolean;
  error?: string | null;
  onSelectSymbol?: (symbol: string) => void;
}) {
  return (
    <section
      data-testid="ai-stocks-entry-diagnostics"
      className="p-4 rounded-2xl bg-[#0d1322] border border-slate-800 space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-amber-400" />
            <span>Entry Diagnostics ({items.length})</span>
          </h2>
          <p className="text-xs text-slate-400">
            Exact server-recorded reasons why confirmed setups are waiting for retest or blocked from paper entry.
          </p>
        </div>
      </div>

      {loading && (
        <div className="flex items-center gap-2 text-xs text-slate-400 py-3">
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
          <span>Loading entry diagnostics...</span>
        </div>
      )}

      {!loading && error && (
        <div className="p-3 rounded-xl bg-rose-950/30 border border-rose-500/30 text-xs text-rose-300 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {!loading && !error && items.length === 0 && (
        <p className="text-xs text-slate-400 py-3">
          No active entry diagnostics right now.
        </p>
      )}

      {!loading && !error && items.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {items.map((item) => {
            const isWaiting = item.statusKind === "WAITING";
            return (
              <div
                key={item.symbol}
                className="p-3.5 rounded-xl bg-slate-900/70 border border-slate-800 space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => onSelectSymbol?.(item.symbol)}
                    className="text-sm font-bold text-slate-100 hover:text-cyan-300 transition-colors"
                  >
                    {item.symbol}
                  </button>
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium border ${
                      isWaiting
                        ? "bg-amber-500/10 border-amber-500/30 text-amber-300"
                        : "bg-rose-500/10 border-rose-500/30 text-rose-300"
                    }`}
                  >
                    {isWaiting ? (
                      <Clock className="w-3 h-3" />
                    ) : (
                      <ShieldAlert className="w-3 h-3" />
                    )}
                    {isWaiting ? "Waiting" : "Blocked"}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-400">
                  <span>{item.direction}</span>
                  <span>·</span>
                  <span>{item.timeframe}</span>
                  <span>·</span>
                  <span className="text-slate-300">{item.lifecycleStatus}</span>
                </div>

                <div className="text-xs font-semibold text-slate-200">
                  {item.title}{" "}
                  <span className="font-mono text-[10px] text-slate-400">
                    ({item.code})
                  </span>
                </div>

                <p className="text-xs text-slate-400 leading-relaxed">
                  {item.explanation}
                </p>

                {item.timestampIso && (
                  <div className="text-[10px] text-slate-500 font-mono">
                    {new Date(item.timestampIso).toLocaleString("en-IN", {
                      dateStyle: "short",
                      timeStyle: "short",
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

