"use client";

import React, { useEffect, useState } from "react";
import { Loader2, Send } from "lucide-react";
import type { AITaskTier } from "./types";

interface Props {
  disabled: boolean;
  initialSymbol?: string;
  onSend: (params: {
    query: string;
    symbol?: string;
    tier: AITaskTier;
  }) => Promise<void>;
}

export function AIInputComposer({ disabled, initialSymbol, onSend }: Props) {
  const [query, setQuery] = useState("");
  const [symbol, setSymbol] = useState(initialSymbol ?? "");
  const [tier, setTier] = useState<AITaskTier>("balanced");

  useEffect(() => {
    if (initialSymbol && initialSymbol.trim()) {
      setSymbol(initialSymbol.trim().toUpperCase());
    }
  }, [initialSymbol]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = query.trim();
    if (!trimmed || disabled) return;
    setQuery("");
    await onSend({
      query: trimmed,
      symbol: symbol.trim() ? symbol.trim().toUpperCase() : undefined,
      tier,
    });
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="border-t border-slate-800 bg-slate-950/90 p-3 sm:p-4"
    >
      <div className="mx-auto max-w-4xl space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={symbol}
            onChange={(e) => setSymbol(e.target.value)}
            placeholder="Optional NSE symbol (e.g. RELIANCE, NIFTY)"
            maxLength={20}
            className="w-56 rounded-lg border border-slate-700/80 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200 placeholder-slate-500 focus:border-cyan-500 focus:outline-hidden"
          />
          <select
            value={tier}
            onChange={(e) => setTier(e.target.value as AITaskTier)}
            className="rounded-lg border border-slate-700/80 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200 focus:border-cyan-500 focus:outline-hidden"
            aria-label="Model tier"
          >
            <option value="balanced">Balanced Tier</option>
            <option value="deep">Deep Research Tier</option>
            <option value="fast">Fast Tier</option>
          </select>
          <span className="text-[11px] text-slate-500">
            Read-only intelligence · No trade execution
          </span>
        </div>

        <div className="flex items-end gap-2">
          <textarea
            rows={2}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void handleSubmit(e);
              }
            }}
            placeholder="Ask for company research, market regime, FII/DII flows, RBI/macro, portfolio risk, or option chain analysis..."
            maxLength={2000}
            disabled={disabled}
            className="flex-1 resize-none rounded-xl border border-slate-700/80 bg-slate-900 px-3.5 py-2.5 text-sm text-slate-100 placeholder-slate-500 focus:border-cyan-500 focus:outline-hidden disabled:opacity-60"
          />
          <button
            type="submit"
            disabled={disabled || query.trim().length === 0}
            className="inline-flex h-11 items-center gap-1.5 rounded-xl bg-cyan-500 px-4 text-xs font-semibold text-slate-950 transition hover:bg-cyan-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {disabled ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Send className="h-4 w-4" />
            )}
            <span>Send</span>
          </button>
        </div>
      </div>
    </form>
  );
}

