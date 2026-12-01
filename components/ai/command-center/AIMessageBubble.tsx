"use client";

import React from "react";
import { Bot, User } from "lucide-react";
import type { AIMessageItem } from "./types";
import { AgentExecutionStatus } from "./AgentExecutionStatus";
import { AIResponseSections } from "./AIResponseSections";
import { InstitutionalResearchReport } from "./InstitutionalResearchReport";
import { buildEvidenceLabelMap } from "./presentationHelpers";

interface Props {
  message: AIMessageItem;
}

export function AIMessageBubble({ message }: Props) {
  const isUser = message.role === "user";

  return (
    <div className={`flex gap-3 ${isUser ? "justify-end" : "justify-start"}`}>
      {!isUser && (
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-cyan-500/30 bg-cyan-500/10 text-cyan-300">
          <Bot className="h-4 w-4" />
        </div>
      )}

      <div
        className={`max-w-3xl rounded-xl border p-3.5 ${
          isUser
            ? "border-cyan-500/30 bg-cyan-950/30 text-slate-100"
            : "w-full border-slate-800 bg-slate-900/80 text-slate-200"
        }`}
      >
        {isUser ? (
          <p className="whitespace-pre-wrap text-sm">{message.content}</p>
        ) : (
          <div className="space-y-3">
            {message.unifiedContext && (
              <InstitutionalResearchReport
                context={message.unifiedContext}
                agentExecutions={message.agentExecutions}
                structuredResponse={message.structuredResponse}
              />
            )}

            {message.agentExecutions && message.agentExecutions.length > 0 && (
              <AgentExecutionStatus
                executions={message.agentExecutions}
                partialFailures={message.structuredResponse?.partialFailures}
              />
            )}

            {message.structuredResponse ? (
              <AIResponseSections
                response={message.structuredResponse}
                evidenceLabelMap={buildEvidenceLabelMap(message.unifiedContext)}
                hideDuplicateSectionsWhenUnifiedContext={Boolean(
                  message.unifiedContext
                )}
              />
            ) : (
              <p className="whitespace-pre-wrap text-sm">{message.content}</p>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[10px] text-slate-500">
              <span>{new Date(message.createdAt).toLocaleString()}</span>
              {message.tokenUsage && (
                <span>
                  Tokens: {message.tokenUsage.totalTokens} (in{" "}
                  {message.tokenUsage.inputTokens} / out{" "}
                  {message.tokenUsage.outputTokens})
                </span>
              )}
            </div>
          </div>
        )}
      </div>

      {isUser && (
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-700 bg-slate-800 text-slate-300">
          <User className="h-4 w-4" />
        </div>
      )}
    </div>
  );
}

