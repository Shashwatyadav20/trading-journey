import type {
  EntryRejectionCode,
  Phase20PatternScannerSnapshot,
} from "./aiStockPatternPhase20Types";

export type EntryDiagnosticStatusKind = "WAITING" | "BLOCKED";

export interface EntryDiagnosticDisplayMeta {
  code: EntryRejectionCode;
  statusKind: EntryDiagnosticStatusKind;
  title: string;
  explanation: string;
}

export interface EntryDiagnosticItem {
  symbol: string;
  direction: "BULLISH" | "BEARISH";
  timeframe: string;
  lifecycleStatus: string;
  code: EntryRejectionCode;
  statusKind: EntryDiagnosticStatusKind;
  title: string;
  explanation: string;
  rawMessage: string;
  timestampIso: string | null;
}

const ENTRY_DIAGNOSTIC_META: Record<
  EntryRejectionCode,
  Omit<EntryDiagnosticDisplayMeta, "code">
> = {
  AUTO_PAPER_TRADE_OFF: {
    statusKind: "BLOCKED",
    title: "Auto Paper Trading Disabled",
    explanation:
      "Breakout setup qualified, but automatic paper-trade execution is turned OFF.",
  },
  NEW_ENTRIES_PAUSED: {
    statusKind: "BLOCKED",
    title: "New Entries Paused",
    explanation:
      "Breakout setup qualified, but new paper-trade entries are currently paused.",
  },
  RETEST_REQUIRED: {
    statusKind: "WAITING",
    title: "Waiting for Retest Confirmation",
    explanation:
      "Breakout confirmed; waiting for price to retest the breakout zone and close in confirmation.",
  },
  DATA_INVALID_OR_STALE: {
    statusKind: "BLOCKED",
    title: "Market Data Stale or Invalid",
    explanation:
      "Entry blocked because market quote or candle data is stale, delayed beyond policy, or invalid.",
  },
  DUPLICATE_SIGNAL_REJECTED: {
    statusKind: "BLOCKED",
    title: "Duplicate Signal Blocked",
    explanation:
      "This breakout or retest signal was already processed; duplicate entries are prevented.",
  },
  MISSING_STOP_LOSS: {
    statusKind: "BLOCKED",
    title: "Stop Loss Unavailable",
    explanation:
      "Entry blocked because a valid structural Stop Loss could not be established.",
  },
  RISK_LIMIT_REJECTED: {
    statusKind: "BLOCKED",
    title: "Risk Limit Reached",
    explanation:
      "Entry blocked by centralized risk limits (per-trade risk, daily loss cap, or max trades).",
  },
  KILL_SWITCH_ACTIVE: {
    statusKind: "BLOCKED",
    title: "Emergency Kill Switch Active",
    explanation:
      "All automated paper-trade entries are halted while the Emergency Kill Switch is active.",
  },
  PERSISTENCE_UNAVAILABLE: {
    statusKind: "BLOCKED",
    title: "Durable Persistence Unavailable",
    explanation:
      "Entry blocked fail-closed because durable Supabase persistence could not confirm the write.",
  },
  VOLUME_CONFIRMATION_FAILED: {
    statusKind: "BLOCKED",
    title: "Volume Confirmation Failed",
    explanation:
      "Entry blocked because breakout or retest volume did not meet the required relative-volume threshold.",
  },
};

export function formatEntryDiagnosticLabel(
  code: EntryRejectionCode
): EntryDiagnosticDisplayMeta {
  const meta = ENTRY_DIAGNOSTIC_META[code];
  return {
    code,
    ...meta,
  };
}

/**
 * Selects real, non-fabricated entry diagnostics from evaluated stock records,
 * strictly scoped to authenticated userId and deduplicated by symbol.
 */
export function selectEntryDiagnostics(params: {
  scannerSnapshot?: Phase20PatternScannerSnapshot | null;
  userId?: string | null;
}): EntryDiagnosticItem[] {
  const stocks = params.scannerSnapshot?.evaluatedStocks ?? [];
  const seenSymbols = new Set<string>();
  const items: EntryDiagnosticItem[] = [];

  for (const stock of stocks) {
    const diag = stock.entryRejectionDiagnostic;
    if (!diag || !diag.code) continue;

    if (
      params.userId &&
      stock.retestLifecycle?.userId &&
      stock.retestLifecycle.userId !== params.userId
    ) {
      continue;
    }

    const sym = stock.symbol.trim().toUpperCase();
    if (!sym || seenSymbols.has(sym)) continue;
    seenSymbols.add(sym);

    const meta = formatEntryDiagnosticLabel(diag.code);
    const direction: "BULLISH" | "BEARISH" =
      stock.breakoutConfirmation.side === "SHORT" ||
      stock.retestLifecycle?.direction === "BEARISH"
        ? "BEARISH"
        : "BULLISH";
    const lifecycleStatus =
      stock.retestLifecycle?.state ?? stock.consolidationLifecycleState;

    items.push({
      symbol: sym,
      direction,
      timeframe: "4H / 15M",
      lifecycleStatus,
      code: diag.code,
      statusKind: meta.statusKind,
      title: meta.title,
      explanation: meta.explanation,
      rawMessage: diag.message,
      timestampIso: diag.timestampIso ?? stock.dataTimestampIso ?? null,
    });
  }

  return items;
}

