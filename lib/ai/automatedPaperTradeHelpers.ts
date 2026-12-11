import {
  AI_BREAKOUT_PAPER_LABEL,
  type AIBreakoutPaperPosition,
} from "./aiBreakoutPaperStore";
import type { Phase20PatternScannerSnapshot } from "./aiStockPatternPhase20Types";
import type {
  Phase15ClosedTradeJournalRecord,
  Phase15EnrichedOpenPosition,
} from "../paper/automatedBreakoutPaperTypes";

export function mapAutomatedOpenPositionToUi(
  pos: Phase15EnrichedOpenPosition
): AIBreakoutPaperPosition {
  return {
    id: pos.tradeId,
    setupId: pos.signalId,
    label: AI_BREAKOUT_PAPER_LABEL,
    strategyName: pos.strategy,
    symbol: pos.symbol,
    companyName: pos.companyName,
    entryPrice: pos.entryPrice,
    currentPrice: pos.currentMarketPrice,
    quantity: pos.quantity,
    allocatedCapitalInr: pos.allocatedCapitalInr,
    suggestedStopLoss: pos.stopLossPrice,
    stopLoss: pos.stopLossPrice,
    targetPrice: pos.targetPrice,
    riskAmountInr: pos.riskAtStopInr,
    riskPct: pos.riskAtStopPct,
    pnlInr: pos.unrealizedPnlInr,
    pnlPct: pos.unrealizedPnlPct,
    status: "OPEN",
    openedAtIso: pos.openedAtIso,
    closedAtIso: null,
    closePrice: null,
    exitReason: null,
    auditNote: `${pos.side} · ${pos.stopLossSource} · ${pos.targetSource}`,
    aiConvictionScore: null,
  };
}

export function mapAutomatedClosedPositionToUi(
  journal: Phase15ClosedTradeJournalRecord
): AIBreakoutPaperPosition {
  return {
    id: journal.tradeId,
    setupId: journal.signalId,
    label: AI_BREAKOUT_PAPER_LABEL,
    strategyName: journal.strategy,
    symbol: journal.symbol,
    companyName: journal.companyName,
    entryPrice: journal.entryPrice,
    currentPrice: journal.exitPrice,
    quantity: journal.quantity,
    allocatedCapitalInr: journal.allocatedCapitalInr,
    suggestedStopLoss: journal.stopLossPrice,
    stopLoss: journal.stopLossPrice,
    targetPrice: journal.targetPrice,
    riskAmountInr: 0,
    pnlInr: journal.realizedPnlInr,
    pnlPct: journal.realizedPnlPct,
    status: "CLOSED",
    lifecycleOutcome: journal.outcome,
    openedAtIso: journal.openedAtIso,
    closedAtIso: journal.closedAtIso,
    closePrice: journal.exitPrice,
    exitReason: journal.canonicalExitReasonLabel ?? journal.exitReason,
    auditNote: `${journal.side} · ${journal.exitReason}`,
    aiConvictionScore: null,
  };
}

/**
 * Selects canonical automated paper positions exclusively from
 * AutomatedBreakoutPaperTradingEngine (never legacy aiBreakoutLifecycleEngine),
 * deduplicated by tradeId and strictly scoped to authenticated userId when provided.
 */
export function selectCanonicalAutomatedPaperPositions(params: {
  scannerSnapshot?: Phase20PatternScannerSnapshot | null;
  userId?: string | null;
}): {
  openPositions: AIBreakoutPaperPosition[];
  closedPositions: AIBreakoutPaperPosition[];
} {
  const auto = params.scannerSnapshot?.automatedPaperPositions;
  if (!auto) {
    return { openPositions: [], closedPositions: [] };
  }

  const openById = new Map<string, AIBreakoutPaperPosition>();
  for (const p of auto.openPositions ?? []) {
    if (params.userId && p.ownerUserId && p.ownerUserId !== params.userId) {
      continue;
    }
    if (params.userId && !p.ownerUserId) {
      continue;
    }
    if (!openById.has(p.tradeId)) {
      openById.set(p.tradeId, mapAutomatedOpenPositionToUi(p));
    }
  }

  const closedById = new Map<string, AIBreakoutPaperPosition>();
  for (const c of auto.closedPositions ?? []) {
    if (params.userId && c.ownerUserId && c.ownerUserId !== params.userId) {
      continue;
    }
    if (params.userId && !c.ownerUserId) {
      continue;
    }
    if (!closedById.has(c.tradeId)) {
      closedById.set(c.tradeId, mapAutomatedClosedPositionToUi(c));
    }
  }

  return {
    openPositions: Array.from(openById.values()),
    closedPositions: Array.from(closedById.values()),
  };
}

