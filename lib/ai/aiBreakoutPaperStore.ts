/**
 * Independent AI Breakout Paper Trading Store & Backend Ledger Sync
 * ---------------------------------------------------------------------------
 * Strictly isolated from Swing/Intraday/F&O/Experimental Paper ledgers,
 * DailyRiskController, and BrokerSafetyLock.
 *
 * SAFETY INVARIANTS:
 *  - AI_BREAKOUT_AUTO_PAPER_ENABLED is FALSE by default.
 *  - No automatic paper entries are generated while locked.
 *  - No broker order submission is permitted (LIVE_TRADING=false, BROKER_EXECUTION=false).
 *  - Zero fabricated/sample trades are pre-seeded.
 *  - Durable backend persistence (/api/ai/breakout-pipeline) is the authoritative ledger.
 */

import type {
  AIBreakoutAuditLogRecord,
  AIBreakoutLifecycleStage,
  AIBreakoutPaperConfig,
  AIBreakoutPaperTradeRecord,
  AIBreakoutPersistentState,
  AIBreakoutSetupRecord,
  AIBreakoutStateTransitionRecord,
  AIBreakoutStopLossChangeRecord,
  AIBreakoutTargetChangeRecord,
} from "./aiBreakoutTypes";

export const AI_BREAKOUT_AUTO_PAPER_ENABLED = false as const;
export const AI_BREAKOUT_PAPER_LABEL = "AI BREAKOUT PAPER" as const;
export const AI_BREAKOUT_PAPER_STORAGE_KEY = "tj_ai_breakout_paper_ledger_v1";
export const AI_BREAKOUT_PIPELINE_SYNC_EVENT = "ai-breakout-pipeline-sync";

export type AIBreakoutPaperPositionStatus = "OPEN" | "CLOSED";

export interface AIBreakoutPaperPosition {
  id: string;
  setupId?: string;
  label: typeof AI_BREAKOUT_PAPER_LABEL;
  strategyName: string;
  symbol: string;
  companyName: string;
  entryPrice: number;
  currentPrice: number | null;
  quantity: number;
  allocatedCapitalInr?: number;
  suggestedStopLoss?: number;
  stopLoss: number;
  targetPrice: number;
  targetRationale?: string;
  targetConfidence?: "HIGH" | "MODERATE" | "CONSERVATIVE";
  targetRecalculatedAt?: string;
  riskAmountInr: number;
  riskPct?: number;
  rewardAmountInr?: number;
  riskRewardRatio?: number;
  expectedDuration?: string;
  invalidationConditions?: string[];
  pnlInr: number | null;
  pnlPct: number | null;
  status: AIBreakoutPaperPositionStatus;
  lifecycleOutcome?: string;
  openedAtIso: string;
  closedAtIso: string | null;
  closePrice: number | null;
  exitReason: string | null;
  auditNote: string;
  aiConvictionScore: number | null;
}

export interface AIBreakoutPaperAuditEntry {
  id: string;
  timestampIso: string;
  action:
    | "INITIALIZED_OFF"
    | "POSITION_OPENED"
    | "POSITION_CLOSED"
    | "SL_UPDATED"
    | "TP_RECALCULATED"
    | "LEDGER_RESET"
    | string;
  symbol: string | null;
  detail: string;
}

export interface AIBreakoutPaperLedgerState {
  autoPaperEnabled: boolean;
  approvalLocked: boolean;
  paperOnlyConfirmed: boolean;
  paperMode: "RESEARCH_ONLY_OFF" | "PAPER_AUTOMATION_ARMED";
  brokerExecutionEnabled: false;
  liveTradingEnabled: false;
  openPositions: AIBreakoutPaperPosition[];
  closedPositions: AIBreakoutPaperPosition[];
  setups: AIBreakoutSetupRecord[];
  transitions: AIBreakoutStateTransitionRecord[];
  slHistory: AIBreakoutStopLossChangeRecord[];
  tpHistory: AIBreakoutTargetChangeRecord[];
  auditLog: AIBreakoutPaperAuditEntry[];
  lastUpdatedIso: string;
}

export function mapBackendTradeToPaperPosition(
  t: AIBreakoutPaperTradeRecord
): AIBreakoutPaperPosition {
  const isClosed = t.status === "CLOSED";
  return {
    id: t.tradeId,
    setupId: t.setupId,
    label: AI_BREAKOUT_PAPER_LABEL,
    strategyName: t.strategyName,
    symbol: t.symbol,
    companyName: t.companyName,
    entryPrice: t.entryPrice,
    currentPrice: t.currentPrice,
    quantity: t.quantity,
    allocatedCapitalInr: t.allocatedCapitalInr,
    suggestedStopLoss: t.suggestedStopLoss,
    stopLoss: t.manualStopLoss,
    targetPrice: t.aiTargetPrice,
    targetRationale: t.aiTargetRationale,
    targetConfidence: t.aiTargetConfidence,
    targetRecalculatedAt: t.aiTargetRecalculatedAt,
    riskAmountInr: t.riskAmountInr,
    riskPct: t.riskPct,
    rewardAmountInr: t.rewardAmountInr,
    riskRewardRatio: t.riskRewardRatio,
    expectedDuration: t.expectedDuration,
    invalidationConditions: t.invalidationConditions,
    pnlInr: isClosed ? t.realizedPnlInr : t.unrealizedPnlInr,
    pnlPct: isClosed ? t.realizedPnlPct : t.unrealizedPnlPct,
    status: t.status,
    lifecycleOutcome: t.lifecycleOutcome,
    openedAtIso: t.openedAt,
    closedAtIso: t.closedAt,
    closePrice: t.exitPrice,
    exitReason: t.exitReason,
    auditNote: t.aiTargetRationale,
    aiConvictionScore: t.aiConvictionScore,
  };
}

export function mapBackendStateToPaperLedger(
  state: AIBreakoutPersistentState
): AIBreakoutPaperLedgerState {
  const openPositions = (state.trades ?? [])
    .filter((t) => t.status === "OPEN")
    .map(mapBackendTradeToPaperPosition);
  const closedPositions = (state.trades ?? [])
    .filter((t) => t.status === "CLOSED")
    .map(mapBackendTradeToPaperPosition);
  const auditLog: AIBreakoutPaperAuditEntry[] = (state.auditLogs ?? []).map(
    (a: AIBreakoutAuditLogRecord) => ({
      id: a.eventId,
      timestampIso: a.createdAt,
      action: a.eventType,
      symbol: a.symbol,
      detail: a.detail,
    })
  );

  return {
    autoPaperEnabled: Boolean(state.config?.autoPaperEnabled),
    approvalLocked: state.config?.approvalLocked ?? true,
    paperOnlyConfirmed: Boolean(state.config?.paperOnlyConfirmed),
    paperMode: state.config?.autoPaperEnabled
      ? "PAPER_AUTOMATION_ARMED"
      : "RESEARCH_ONLY_OFF",
    brokerExecutionEnabled: false,
    liveTradingEnabled: false,
    openPositions,
    closedPositions,
    setups: state.setups ?? [],
    transitions: state.transitions ?? [],
    slHistory: state.slHistory ?? [],
    tpHistory: state.tpHistory ?? [],
    auditLog,
    lastUpdatedIso: state.config?.updatedAt ?? new Date().toISOString(),
  };
}

export function createDefaultAIBreakoutPaperLedger(): AIBreakoutPaperLedgerState {
  return {
    autoPaperEnabled: AI_BREAKOUT_AUTO_PAPER_ENABLED,
    approvalLocked: true,
    paperOnlyConfirmed: false,
    paperMode: "RESEARCH_ONLY_OFF",
    brokerExecutionEnabled: false,
    liveTradingEnabled: false,
    openPositions: [],
    closedPositions: [],
    setups: [],
    transitions: [],
    slHistory: [],
    tpHistory: [],
    auditLog: [],
    lastUpdatedIso: new Date().toISOString(),
  };
}

export function loadAIBreakoutPaperLedger(): AIBreakoutPaperLedgerState {
  if (typeof window === "undefined") {
    return createDefaultAIBreakoutPaperLedger();
  }
  try {
    const raw = window.localStorage.getItem(AI_BREAKOUT_PAPER_STORAGE_KEY);
    if (!raw) {
      return createDefaultAIBreakoutPaperLedger();
    }
    const parsed = JSON.parse(raw) as Partial<AIBreakoutPaperLedgerState>;
    return {
      autoPaperEnabled: false,
      approvalLocked: parsed.approvalLocked ?? true,
      paperOnlyConfirmed: Boolean(parsed.paperOnlyConfirmed),
      paperMode: "RESEARCH_ONLY_OFF",
      brokerExecutionEnabled: false,
      liveTradingEnabled: false,
      openPositions: Array.isArray(parsed.openPositions)
        ? parsed.openPositions.filter(
            (p) => p && p.label === AI_BREAKOUT_PAPER_LABEL && p.status === "OPEN"
          )
        : [],
      closedPositions: Array.isArray(parsed.closedPositions)
        ? parsed.closedPositions.filter(
            (p) => p && p.label === AI_BREAKOUT_PAPER_LABEL && p.status === "CLOSED"
          )
        : [],
      setups: Array.isArray(parsed.setups) ? parsed.setups : [],
      transitions: Array.isArray(parsed.transitions) ? parsed.transitions : [],
      slHistory: Array.isArray(parsed.slHistory) ? parsed.slHistory : [],
      tpHistory: Array.isArray(parsed.tpHistory) ? parsed.tpHistory : [],
      auditLog: Array.isArray(parsed.auditLog) ? parsed.auditLog : [],
      lastUpdatedIso:
        typeof parsed.lastUpdatedIso === "string"
          ? parsed.lastUpdatedIso
          : new Date().toISOString(),
    };
  } catch {
    return createDefaultAIBreakoutPaperLedger();
  }
}

export function saveAIBreakoutPaperLedger(state: AIBreakoutPaperLedgerState): void {
  if (typeof window === "undefined") return;
  try {
    const safeState: AIBreakoutPaperLedgerState = {
      ...state,
      brokerExecutionEnabled: false,
      liveTradingEnabled: false,
      lastUpdatedIso: new Date().toISOString(),
    };
    window.localStorage.setItem(
      AI_BREAKOUT_PAPER_STORAGE_KEY,
      JSON.stringify(safeState)
    );
    setTimeout(() => {
      try {
        window.dispatchEvent(new CustomEvent(AI_BREAKOUT_PIPELINE_SYNC_EVENT));
      } catch {
        // ignore in non-DOM test environments
      }
    }, 0);
  } catch {
    // ignore storage quota errors
  }
}

export async function fetchBackendAIBreakoutPaperLedger(): Promise<AIBreakoutPaperLedgerState> {
  const res = await fetch("/api/ai/breakout-pipeline", { cache: "no-store" });
  if (!res.ok) {
    throw new Error(`Failed to fetch AI Breakout pipeline ledger (HTTP ${res.status})`);
  }
  const json = (await res.json()) as AIBreakoutPersistentState & { ok: boolean };
  const mapped = mapBackendStateToPaperLedger(json);
  saveAIBreakoutPaperLedger(mapped);
  return mapped;
}

export function computePaperPositionPnL(
  entryPrice: number,
  currentPrice: number | null,
  quantity: number
): { pnlInr: number | null; pnlPct: number | null } {
  if (
    currentPrice === null ||
    !Number.isFinite(currentPrice) ||
    !Number.isFinite(entryPrice) ||
    entryPrice <= 0 ||
    quantity <= 0
  ) {
    return { pnlInr: null, pnlPct: null };
  }
  const pnlInr = Number(((currentPrice - entryPrice) * quantity).toFixed(2));
  const pnlPct = Number((((currentPrice - entryPrice) / entryPrice) * 100).toFixed(2));
  return { pnlInr, pnlPct };
}

export type {
  AIBreakoutLifecycleStage,
  AIBreakoutPaperConfig,
  AIBreakoutPaperTradeRecord,
  AIBreakoutPersistentState,
  AIBreakoutSetupRecord,
  AIBreakoutStateTransitionRecord,
  AIBreakoutStopLossChangeRecord,
  AIBreakoutTargetChangeRecord,
};
