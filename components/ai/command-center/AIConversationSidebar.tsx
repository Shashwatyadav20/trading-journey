"use client";

import React from "react";
import { MessageSquare, Plus, Trash2, X } from "lucide-react";
import type { AIConversationSummary } from "./types";

interface Props {
  conversations: AIConversationSummary[];
  activeId: string | null;
  loading: boolean;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onSelect: (id: string) => void;
  onNewConversation: () => void;
  onDelete: (id: string) => void;
}

export function AIConversationSidebar({
  conversations,
  activeId,
  loading,
  mobileOpen,
  onCloseMobile,
  onSelect,
  onNewConversation,
  onDelete,
}: Props) {
  const content = (
    <div className="flex h-full flex-col border-r border-slate-800 bg-slate-950/90">
      <div className="flex items-center justify-between border-b border-slate-800 px-3 py-3">
        <span className="text-xs font-semibold uppercase tracking-wider text-slate-300">
          Research Sessions
        </span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              onNewConversation();
              onCloseMobile();
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-2.5 py-1 text-xs font-medium text-cyan-300 hover:bg-cyan-500/20"
          >
            <Plus className="h-3.5 w-3.5" />
            New
          </button>
          <button
            type="button"
            onClick={onCloseMobile}
            className="rounded-md p-1 text-slate-400 hover:bg-slate-800 md:hidden"
            aria-label="Close sidebar"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="flex-1 space-y-1 overflow-y-auto p-2">
        {loading && conversations.length === 0 ? (
          <div className="px-2 py-4 text-xs text-slate-500">
            Loading conversations...
          </div>
        ) : conversations.length === 0 ? (
          <div className="px-2 py-4 text-xs text-slate-500">
            No conversations yet. Start a new research query.
          </div>
        ) : (
          conversations.map((conv) => {
            const isActive = conv.id === activeId;
            return (
              <div
                key={conv.id}
                className={`group flex items-center justify-between rounded-lg border px-2.5 py-2 text-xs transition ${
                  isActive
                    ? "border-cyan-500/40 bg-cyan-950/30 text-cyan-100"
                    : "border-transparent text-slate-300 hover:border-slate-800 hover:bg-slate-900/70"
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    onSelect(conv.id);
                    onCloseMobile();
                  }}
                  className="flex min-w-0 flex-1 items-start gap-2 text-left"
                >
                  <MessageSquare className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">{conv.title}</div>
                    <div className="text-[10px] text-slate-500">
                      {conv.lastIntent || "AI_RESEARCH"}
                    </div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => onDelete(conv.id)}
                  className="ml-1 rounded p-1 text-slate-500 opacity-0 transition hover:bg-rose-500/15 hover:text-rose-400 group-hover:opacity-100"
                  title="Delete conversation"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            );
          })
        )}
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden w-72 shrink-0 md:sticky md:top-4 md:block md:h-[calc(100vh-2rem)] md:self-start md:overflow-hidden md:rounded-l-2xl">
        {content}
      </aside>
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex md:hidden">
          <div className="w-72 max-w-[85vw]">{content}</div>
          <div
            className="flex-1 bg-black/60 backdrop-blur-xs"
            onClick={onCloseMobile}
          />
        </div>
      )}
    </>
  );
}

