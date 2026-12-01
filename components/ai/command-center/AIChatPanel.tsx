"use client";

import React from "react";
import { AlertTriangle, Bot, Loader2, Menu, ShieldCheck } from "lucide-react";
import type { AIMessageItem, AITaskTier } from "./types";
import { AIMessageBubble } from "./AIMessageBubble";
import { AIInputComposer } from "./AIInputComposer";

interface Props {
  messages: AIMessageItem[];
  loading: boolean;
  sending: boolean;
  error: string | null;
  initialSymbol?: string;
  onOpenMobileSidebar: () => void;
  onSend: (params: {
    query: string;
    symbol?: string;
    tier: AITaskTier;
  }) => Promise<void>;
}

const QUICK_STARTERS = [
  "Full research on RELIANCE including institutional holdings and news",
  "Analyze current Indian market regime, NIFTY 50 breadth, and India VIX",
  "Review my portfolio allocation, unrealized P&L, and gap-down risk",
  "Analyze NIFTY option chain PCR, max pain, and implied volatility",
];

export function AIChatPanel({
  messages,
  loading,
  sending,
  error,
  initialSymbol,
  onOpenMobileSidebar,
  onSend,
}: Props) {
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col rounded-2xl bg-slate-950 md:rounded-l-none">
      <header className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={onOpenMobileSidebar}
            className="rounded-lg border border-slate-800 p-1.5 text-slate-300 hover:bg-slate-900 md:hidden"
            aria-label="Open conversations"
          >
            <Menu className="h-4 w-4" />
          </button>
          <div>
            <h1 className="text-sm font-semibold text-slate-100">
              Unified AI Command Center
            </h1>
            <p className="text-[11px] text-slate-400">
              Multi-Agent Institutional Research · Evidence-Grounded
            </p>
          </div>
        </div>
        <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-300">
          <ShieldCheck className="h-3.5 w-3.5" />
          READ-ONLY
        </span>
      </header>

      <div className="flex-1 space-y-4 p-4 sm:p-6">
        {error && (
          <div className="mx-auto flex max-w-3xl items-start gap-2 rounded-xl border border-rose-500/35 bg-rose-950/30 px-4 py-3 text-xs text-rose-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
            <span>{error}</span>
          </div>
        )}

        {loading ? (
          <div className="flex items-center justify-center py-12 text-xs text-slate-400">
            <Loader2 className="mr-2 h-4 w-4 animate-spin text-cyan-400" />
            Loading conversation history...
          </div>
        ) : messages.length === 0 ? (
          <div className="mx-auto max-w-2xl py-8 text-center">
            <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl border border-cyan-500/30 bg-cyan-500/10 text-cyan-300">
              <Bot className="h-6 w-6" />
            </div>
            <h2 className="text-base font-semibold text-slate-100">
              Institutional Multi-Agent Research
            </h2>
            <p className="mt-1 text-xs text-slate-400">
              Ask a question to orchestrate Company, Market, Institutional,
              News/Macro, Portfolio, Options, and Risk agents with verified
              evidence citations.
            </p>
            <div className="mt-5 grid gap-2 text-left sm:grid-cols-2">
              {QUICK_STARTERS.map((starter) => (
                <button
                  key={starter}
                  type="button"
                  disabled={sending}
                  onClick={() =>
                    void onSend({ query: starter, tier: "balanced" })
                  }
                  className="rounded-xl border border-slate-800 bg-slate-900/70 p-3 text-xs text-slate-300 transition hover:border-cyan-500/40 hover:bg-slate-900"
                >
                  {starter}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="mx-auto max-w-4xl space-y-5">
            {messages.map((msg) => (
              <AIMessageBubble key={msg.id} message={msg} />
            ))}
          </div>
        )}

        {sending && (
          <div className="mx-auto flex max-w-4xl items-center gap-2 rounded-xl border border-cyan-500/20 bg-cyan-950/20 px-4 py-3 text-xs text-cyan-200">
            <Loader2 className="h-4 w-4 animate-spin text-cyan-400" />
            Orchestrating specialist AI agents & verifying evidence...
          </div>
        )}
      </div>

      <AIInputComposer
        disabled={sending}
        initialSymbol={initialSymbol}
        onSend={onSend}
      />
    </div>
  );
}

