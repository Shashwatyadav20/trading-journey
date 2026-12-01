"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import {
  deleteAiConversation,
  getAiConversation,
  getAiHealth,
  getAiUsage,
  listAiConversations,
  sendAiChat,
} from "@/lib/ai/aiCommandCenterApi";
import type {
  AIConversationSummary,
  AIHealthResponse,
  AIMessageItem,
  AIResponseStatus,
  AITaskTier,
  AIUsageSummaryResponse,
} from "./types";
import { AIConversationSidebar } from "./AIConversationSidebar";
import { AIChatPanel } from "./AIChatPanel";
import { AIProviderStatusBar } from "./AIProviderStatusBar";
import { AIUsageDashboard } from "./AIUsageDashboard";
import {
  AIInstitutionalResearchTerminal,
  type TerminalTab,
} from "./AIInstitutionalResearchTerminal";
import { AI_SELECTED_SYMBOL_STORAGE_KEY } from "../AIResearchCommandCenter";

export interface InitialCommandCenterState {
  terminalExpanded: boolean;
  selectedSymbol: string;
}

export function resolveInitialTerminalTab(
  searchQuery?: string | null
): TerminalTab {
  const params = new URLSearchParams(searchQuery ?? "");
  const upper = (params.get("tab") ?? "").trim().toUpperCase();
  if (
    upper === "DASHBOARD" ||
    upper === "PEERS" ||
    upper === "PORTFOLIO" ||
    upper === "HISTORY"
  ) {
    return upper;
  }
  return "DASHBOARD";
}

export function resolveInitialCommandCenterState(
  searchQuery?: string | null,
  storedSymbol?: string | null
): InitialCommandCenterState {
  const params = new URLSearchParams(searchQuery ?? "");
  const terminalParam = params.get("terminal");
  const terminalExpanded =
    terminalParam === "0" || terminalParam === "false" ? false : true;
  const rawUrlSymbol = params.get("symbol")?.trim().toUpperCase();
  const cleanUrlSymbol = rawUrlSymbol
    ? rawUrlSymbol.replace(/^NSE:/i, "").replace(/\.NS$/i, "").replace(/\.BO$/i, "")
    : "";
  if (cleanUrlSymbol) {
    return {
      terminalExpanded,
      selectedSymbol: cleanUrlSymbol,
    };
  }
  const cleanStoredSymbol = (storedSymbol ?? "")
    .trim()
    .toUpperCase()
    .replace(/^NSE:/i, "")
    .replace(/\.NS$/i, "")
    .replace(/\.BO$/i, "");
  return {
    terminalExpanded,
    selectedSymbol: cleanStoredSymbol || "TCS",
  };
}

export function AICommandCenter() {
  const [conversations, setConversations] = useState<AIConversationSummary[]>(
    []
  );
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<AIMessageItem[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mobileOpen, setMobileOpen] = useState(false);

  const [health, setHealth] = useState<AIHealthResponse | null>(null);
  const [healthLoading, setHealthLoading] = useState(false);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [lastResponseStatus, setLastResponseStatus] =
    useState<AIResponseStatus | null>(null);
  const [lastLatencyMs, setLastLatencyMs] = useState<number | null>(null);
  const [lastCacheHitCount, setLastCacheHitCount] = useState<number | null>(
    null
  );
  const [lastCacheTotalCount, setLastCacheTotalCount] = useState<number | null>(
    null
  );

  const [showUsage, setShowUsage] = useState(false);
  const [showPeerComparison, setShowPeerComparison] = useState(true);
  const [terminalTab, setTerminalTab] = useState<TerminalTab>("DASHBOARD");
  const [selectedSymbol, setSelectedSymbol] = useState<string>("TCS");
  const [usage, setUsage] = useState<AIUsageSummaryResponse | null>(null);
  const [usageLoading, setUsageLoading] = useState(false);
  const [usageError, setUsageError] = useState<string | null>(null);
  const [providerFilter, setProviderFilter] = useState("");
  const [dateFilter, setDateFilter] = useState("");

  useEffect(() => {
    if (typeof window === "undefined") return;
    let storedSym: string | null = null;
    try {
      storedSym = localStorage.getItem(AI_SELECTED_SYMBOL_STORAGE_KEY);
    } catch {
      // ignore storage errors
    }
    const resolved = resolveInitialCommandCenterState(
      window.location.search,
      storedSym
    );
    setShowPeerComparison(resolved.terminalExpanded);
    setTerminalTab(resolveInitialTerminalTab(window.location.search));
    setSelectedSymbol(resolved.selectedSymbol);
    try {
      localStorage.setItem(
        AI_SELECTED_SYMBOL_STORAGE_KEY,
        resolved.selectedSymbol
      );
    } catch {
      // ignore storage errors
    }
  }, []);

  const handleTerminalTabChange = useCallback((nextTab: TerminalTab) => {
    setTerminalTab(nextTab);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.set("tab", nextTab);
      window.history.replaceState(null, "", url.toString());
    }
  }, []);

  const refreshHealth = useCallback(async () => {
    setHealthLoading(true);
    setHealthError(null);
    try {
      const data = await getAiHealth(false);
      setHealth(data);
    } catch (err: unknown) {
      setHealthError(
        err instanceof Error ? err.message : "Failed to load provider status."
      );
    } finally {
      setHealthLoading(false);
    }
  }, []);

  const refreshUsage = useCallback(async () => {
    setUsageLoading(true);
    setUsageError(null);
    try {
      const data = await getAiUsage({
        provider: providerFilter || undefined,
        date: dateFilter || undefined,
      });
      setUsage(data);
    } catch (err: unknown) {
      setUsageError(
        err instanceof Error ? err.message : "Failed to load usage metrics."
      );
    } finally {
      setUsageLoading(false);
    }
  }, [providerFilter, dateFilter]);

  const refreshConversations = useCallback(async () => {
    setLoadingList(true);
    try {
      const data = await listAiConversations();
      setConversations(data.conversations);
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : "Failed to load conversations."
      );
    } finally {
      setLoadingList(false);
    }
  }, []);

  useEffect(() => {
    void refreshConversations();
    void refreshHealth();
  }, [refreshConversations, refreshHealth]);

  useEffect(() => {
    if (showUsage) {
      void refreshUsage();
    }
  }, [showUsage, refreshUsage]);

  const handleSelectConversation = useCallback(async (id: string) => {
    setActiveId(id);
    setError(null);
    setLoadingMessages(true);
    try {
      const detail = await getAiConversation(id);
      setMessages(
        detail.messages.map((m) => ({
          ...m,
          unifiedContext:
            m.unifiedContext ??
            ((m.structuredResponse as Record<string, unknown> | null)
              ?.unifiedContext as AIMessageItem["unifiedContext"]) ??
            null,
        }))
      );
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : "Failed to load conversation."
      );
    } finally {
      setLoadingMessages(false);
    }
  }, []);

  const handleNewConversation = useCallback(() => {
    setActiveId(null);
    setMessages([]);
    setError(null);
  }, []);

  const handleDeleteConversation = useCallback(
    async (id: string) => {
      setError(null);
      try {
        await deleteAiConversation(id);
        setConversations((prev) => prev.filter((c) => c.id !== id));
        if (activeId === id) {
          setActiveId(null);
          setMessages([]);
        }
      } catch (err: unknown) {
        setError(
          err instanceof Error ? err.message : "Failed to delete conversation."
        );
      }
    },
    [activeId]
  );

  const handleSend = useCallback(
    async (params: { query: string; symbol?: string; tier: AITaskTier }) => {
      setError(null);
      setSending(true);

      const optimisticUserMsg: AIMessageItem = {
        id: `temp-${Date.now()}`,
        conversationId: activeId || "pending",
        role: "user",
        content: params.query,
        structuredResponse: null,
        agentExecutions: null,
        tokenUsage: null,
        createdAt: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, optimisticUserMsg]);

      try {
        const res = await sendAiChat({
          query: params.query,
          conversationId: activeId,
          symbol: params.symbol,
          tier: params.tier,
        });

        setActiveId(res.conversationId);
        if (res.responseStatus) setLastResponseStatus(res.responseStatus);
        setLastLatencyMs(res.totalLatencyMs ?? null);
        if (res.cacheSummary) {
          setLastCacheHitCount(res.cacheSummary.hits);
          setLastCacheTotalCount(res.cacheSummary.total);
        }
        const assistantMsg: AIMessageItem = {
          id: res.assistantMessageId,
          conversationId: res.conversationId,
          role: "assistant",
          content: res.synthesized.CONCLUSION.summary,
          structuredResponse: res.synthesized,
          agentExecutions: res.agentExecutions,
          unifiedContext: res.unifiedContext ?? null,
          tokenUsage: res.tokenUsage,
          createdAt: res.generatedAt,
        };

        setMessages((prev) => [
          ...prev.filter((m) => m.id !== optimisticUserMsg.id),
          {
            ...optimisticUserMsg,
            id: res.userMessageId,
            conversationId: res.conversationId,
          },
          assistantMsg,
        ]);

        await refreshConversations();
        void refreshHealth();
        if (showUsage) void refreshUsage();
      } catch (err: unknown) {
        setMessages((prev) =>
          prev.filter((m) => m.id !== optimisticUserMsg.id)
        );
        setError(
          err instanceof Error ? err.message : "Failed to execute AI query."
        );
      } finally {
        setSending(false);
      }
    },
    [activeId, refreshConversations]
  );

  return (
    <div className="flex min-h-[calc(100vh-2rem)] w-full rounded-2xl border border-slate-800 bg-slate-950 shadow-2xl">
      <AIConversationSidebar
        conversations={conversations}
        activeId={activeId}
        loading={loadingList}
        mobileOpen={mobileOpen}
        onCloseMobile={() => setMobileOpen(false)}
        onSelect={handleSelectConversation}
        onNewConversation={handleNewConversation}
        onDelete={handleDeleteConversation}
      />
      <div className="flex min-w-0 flex-1 flex-col">
        <AIProviderStatusBar
          health={health}
          healthLoading={healthLoading}
          healthError={healthError}
          lastResponseStatus={lastResponseStatus}
          lastLatencyMs={lastLatencyMs}
          lastCacheHitCount={lastCacheHitCount}
          lastCacheTotalCount={lastCacheTotalCount}
          showUsage={showUsage}
          onToggleUsage={() => setShowUsage((prev) => !prev)}
          onRefreshStatus={() => void refreshHealth()}
        />
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 bg-slate-950 px-4 py-1.5">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 rounded border border-slate-700/80 bg-slate-900/80 px-2.5 py-0.5 text-[11px] font-medium text-slate-300 hover:border-cyan-500/40 hover:text-cyan-300"
          >
            <ArrowLeft className="h-3 w-3" />
            <span>Back to Dashboard</span>
          </Link>
          <button
            type="button"
            onClick={() => setShowPeerComparison((prev) => !prev)}
            className="rounded border border-cyan-500/30 bg-cyan-950/30 px-2.5 py-0.5 text-[11px] font-medium text-cyan-300 hover:bg-cyan-900/40"
          >
            {showPeerComparison
              ? "Hide Institutional Research Terminal"
              : "Open Institutional Research Terminal (Dashboard • Peers • Portfolio • History)"}
          </button>
        </div>
        {showPeerComparison && (
          <AIInstitutionalResearchTerminal
            initialSymbol={selectedSymbol}
            activeTab={terminalTab}
            onTabChange={handleTerminalTabChange}
            onSymbolChange={(sym) => setSelectedSymbol(sym)}
          />
        )}
        {showUsage && (
          <AIUsageDashboard
            usage={usage}
            loading={usageLoading}
            error={usageError}
            providerFilter={providerFilter}
            dateFilter={dateFilter}
            onProviderFilterChange={setProviderFilter}
            onDateFilterChange={setDateFilter}
            onRefresh={() => void refreshUsage()}
          />
        )}
        {(!showPeerComparison || terminalTab === "DASHBOARD") && (
          <AIChatPanel
            messages={messages}
            loading={loadingMessages}
            sending={sending}
            error={error}
            initialSymbol={selectedSymbol}
            onOpenMobileSidebar={() => setMobileOpen(true)}
            onSend={handleSend}
          />
        )}
      </div>
    </div>
  );
}

