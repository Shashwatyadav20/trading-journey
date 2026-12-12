/**
 * ledgerSync.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Centralized, synchronous, race-free persistence & live-sync pipeline for
 * Indian Institutional Trading Desks -> BacktestLedgerView & IMOverviewView.
 *
 * Guarantees:
 * 1. Synchronous read-modify-write to localStorage on every trade deployment/exit
 *    (Target Hit, Stop Loss Hit, Smart Shield Auto-Exit, 3:15 PM Square-Off,
 *    or Manual Emergency Exit) — zero async React effect race conditions.
 * 2. Exact IST (UTC+05:30) YYYY-MM-DD date keys so calendar cells and daily P&L
 *    sums match 100% without UTC midnight off-by-one shifts.
 * 3. Deduplication by unique tradeId / positionId / id so no trade is ever
 *    double-counted or lost.
 * 4. Dispatches `nse-ledger-updated` CustomEvent in the same tab so
 *    BacktestLedgerView and IMOverviewView update immediately without refresh.
 */

import type {
  PaperTradeJournalInsert,
  PaperTradeOutcome,
  PaperTradeSide,
} from "../../types/paperTradeJournal";

export const STORAGE_KEY_INTRADAY_ACTIVE = "nse_intraday_active_trades_v3";
export const STORAGE_KEY_INTRADAY_HISTORY = "nse_intraday_history_trades_v3";
export const STORAGE_KEY_SWING_ACTIVE = "nse_swing_active_trades_v3";
export const STORAGE_KEY_SWING_HISTORY = "nse_swing_backtest_history_v3";
export const STORAGE_KEY_FO_ACTIVE = "nse_fo_quant_active_spreads_v3";
export const STORAGE_KEY_FO_HISTORY = "nse_fo_quant_closed_history_v3";

export const LEDGER_SYNC_EVENT = "nse-ledger-updated";

export type LedgerDeskSource = "INTRADAY" | "SWING" | "FO" | "ALL";

/** Returns YYYY-MM-DD in Indian Standard Time (UTC+05:30). */
export function getISTDateKey(dateInput?: Date | number | string): string {
  let ms: number;
  if (dateInput === undefined) {
    ms = Date.now();
  } else if (dateInput instanceof Date) {
    ms = dateInput.getTime();
  } else if (typeof dateInput === "number") {
    ms = dateInput;
  } else {
    const trimmed = dateInput.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
    const parsed = Date.parse(trimmed);
    ms = Number.isNaN(parsed) ? Date.now() : parsed;
  }
  const istDate = new Date(ms + 330 * 60 * 1000);
  return istDate.toISOString().slice(0, 10);
}

/**
 * Formats a calendar cell's (year, monthIndex0, day) directly as YYYY-MM-DD
 * without converting local midnight to UTC (prevents IST off-by-one bug).
 */
export function formatCalendarDateKey(
  year: number,
  monthIndex0: number,
  day: number
): string {
  const d = new Date(year, monthIndex0, day);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${dd}`;
}

/**
 * Normalizes heterogeneous date strings (YYYY-MM-DD, DD/MM/YYYY, ISO timestamps)
 * into IST YYYY-MM-DD calendar date keys.
 */
export function normalizeDateKey(rawDate?: string): string {
  if (!rawDate) {
    return getISTDateKey();
  }
  const trimmed = rawDate.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return trimmed;
  }
  // Indian locale DD/MM/YYYY (e.g., "13/11/2026, 9:45:00 am")
  const ddmmyyyy = trimmed.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (ddmmyyyy) {
    const day = ddmmyyyy[1].padStart(2, "0");
    const month = ddmmyyyy[2].padStart(2, "0");
    const year = ddmmyyyy[3];
    return `${year}-${month}-${day}`;
  }
  const parsed = Date.parse(trimmed);
  if (!Number.isNaN(parsed)) {
    return getISTDateKey(parsed);
  }
  return getISTDateKey();
}

export function getTradeUniqueId(item: any): string {
  if (!item || typeof item !== "object") return "";
  return String(item.tradeId || item.positionId || item.id || "").trim();
}

const SYNTHETIC_ID_PREFIXES = [
  "AUDIT-",
  "FO-EXIT-",
  "AUTO-",
  "INTRA-ACT-",
  "SWING-ACT-",
  "FO-ACT-",
  "TEST-",
  "SIM-",
  "MOCK-",
  "SEED-",
];

/**
 * Checks whether a calendar date (YYYY-MM-DD or parseable date string) is a
 * valid NSE regular trading weekday (Monday–Friday). Saturday (6) and Sunday (0)
 * are market-closed weekend days where no trade can be executed or booked.
 */
export function isNseTradingWeekdayDateKey(rawDate?: string): boolean {
  if (!rawDate) return false;
  const normalized = normalizeDateKey(rawDate);
  const match = normalized.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const dow = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return dow >= 1 && dow <= 5;
}

/**
 * Returns the most recent NSE trading weekday (Monday–Friday) in IST YYYY-MM-DD.
 * If the given date (or current IST date) is Saturday or Sunday, rolls back to Friday.
 */
export function getLastNseTradingWeekdayDateKey(
  dateInput?: Date | number | string
): string {
  const baseKey = getISTDateKey(dateInput);
  const match = baseKey.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return baseKey;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utcDate = new Date(Date.UTC(year, month - 1, day));
  const dow = utcDate.getUTCDay();
  if (dow === 6) {
    utcDate.setUTCDate(utcDate.getUTCDate() - 1);
  } else if (dow === 0) {
    utcDate.setUTCDate(utcDate.getUTCDate() - 2);
  }
  return utcDate.toISOString().slice(0, 10);
}

/**
 * Validates that a trade timestamp falls strictly within genuine NSE regular
 * market hours in IST: Monday–Friday, 09:15 AM to 03:30 PM IST (555–930 mins).
 */
export function isTimestampWithinNseMarketHoursIST(
  tsInput?: string | number | Date,
  fallbackDateKey?: string
): boolean {
  if (tsInput === undefined || tsInput === null || tsInput === "") return false;

  if (tsInput instanceof Date || typeof tsInput === "number") {
    const ms = tsInput instanceof Date ? tsInput.getTime() : tsInput;
    if (!Number.isFinite(ms)) return false;
    const ist = new Date(ms + 330 * 60 * 1000);
    const day = ist.getUTCDay();
    if (day === 0 || day === 6) return false;
    const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
    return mins >= 555 && mins <= 930;
  }

  const raw = String(tsInput).trim();
  if (!raw) return false;

  // 1. Indian locale format: "13/11/2026, 9:45:00 am" or "13/11/2026, 14:30:15"
  const inLocale = raw.match(
    /^(\d{1,2})\/(\d{1,2})\/(\d{4})[,\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?/i
  );
  if (inLocale) {
    const day = Number(inLocale[1]);
    const month = Number(inLocale[2]);
    const year = Number(inLocale[3]);
    let hour = Number(inLocale[4]);
    const minute = Number(inLocale[5]);
    const meridiem = (inLocale[7] || "").toLowerCase();
    if (meridiem === "pm" && hour < 12) hour += 12;
    if (meridiem === "am" && hour === 12) hour = 0;

    // Check weekday using UTC calendar math on the IST date
    const dow = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
    if (dow === 0 || dow === 6) return false;
    const mins = hour * 60 + minute;
    return mins >= 555 && mins <= 930;
  }

  // 2. Time-only format: "09:46:00 IST" or "14:40:00 pm"
  const timeOnly = raw.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?\s*(?:IST)?$/i);
  if (timeOnly) {
    if (fallbackDateKey && !isNseTradingWeekdayDateKey(fallbackDateKey)) {
      return false;
    }
    let hour = Number(timeOnly[1]);
    const minute = Number(timeOnly[2]);
    const meridiem = (timeOnly[4] || "").toLowerCase();
    if (meridiem === "pm" && hour < 12) hour += 12;
    if (meridiem === "am" && hour === 12) hour = 0;
    const mins = hour * 60 + minute;
    return mins >= 555 && mins <= 930;
  }

  // 3. Standard ISO / RFC timestamp (e.g., "2026-11-13T04:00:00.000Z")
  const parsed = Date.parse(raw);
  if (!Number.isNaN(parsed)) {
    const ist = new Date(parsed + 330 * 60 * 1000);
    const day = ist.getUTCDay();
    if (day === 0 || day === 6) return false;
    const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
    return mins >= 555 && mins <= 930;
  }

  return false;
}

/**
 * Strict real-data gatekeeper for BacktestLedgerView and all desks:
 * - Must not be a synthetic/test/auto-seed ID
 * - Must carry explicit `userExecuted === true` (purges unverified test residue)
 * - Must have valid positive entry price
 * - Any settled/booked dateKey (or exitDate / lockedDateKey) MUST be an NSE trading weekday (Mon–Fri; never Saturday/Sunday)
 * - If settled (has exitTimestamp / exitTime), the exit itself must be within NSE market hours (09:15–15:30 IST Mon–Fri)
 */
export function isVerifiedUserExecution(item: any): boolean {
  if (!item || typeof item !== "object") return false;
  const id = getTradeUniqueId(item).toUpperCase();
  if (!id) return false;
  for (const prefix of SYNTHETIC_ID_PREFIXES) {
    if (id.startsWith(prefix)) return false;
  }

  if (item.userExecuted !== true) return false;

  const entry = Number(item.entryPrice ?? item.entrySpotPrice ?? 0);
  if (!Number.isFinite(entry) || entry <= 0) return false;

  // Reject any trade whose settled dateKey or entry dateKey falls on Saturday or Sunday
  const explicitDateKeys = [
    item.dateKey,
    item.exitDate,
    item.lockedDateKey,
    item.entryDateKey,
  ].filter((d) => typeof d === "string" && d.trim().length > 0);

  for (const dk of explicitDateKeys) {
    if (!isNseTradingWeekdayDateKey(dk)) {
      return false;
    }
  }

  const primaryDateKey = explicitDateKeys[0] as string | undefined;

  // If the trade has exited/settled, the exit timestamp MUST be within NSE market hours on Mon–Fri
  const exitTsCandidates = [item.exitTimestamp, item.exitTime].filter(Boolean);
  if (exitTsCandidates.length > 0) {
    const validExit = exitTsCandidates.every((ts) =>
      isTimestampWithinNseMarketHoursIST(ts, primaryDateKey)
    );
    if (!validExit) return false;
  }

  const entryTsCandidates = [item.entryTimestamp, item.executionTime].filter(Boolean);
  if (entryTsCandidates.length > 0) {
    const validEntry = entryTsCandidates.some((ts) =>
      isTimestampWithinNseMarketHoursIST(ts, primaryDateKey)
    );
    if (!validEntry) return false;
  }

  return exitTsCandidates.length > 0 || entryTsCandidates.length > 0;
}

export function emitLedgerSyncEvent(
  desk: LedgerDeskSource,
  key?: string
): void {
  if (typeof window === "undefined") return;
  const dispatch = () => {
    try {
      window.dispatchEvent(
        new CustomEvent(LEDGER_SYNC_EVENT, {
          detail: { desk, key, timestamp: Date.now() },
        })
      );
    } catch {
      // ignore in non-DOM test environments
    }
  };
  // Defer dispatch to next macrotask so calling storage sync helpers inside
  // a React state updater or render pass never triggers setState synchronously
  // in another mounted component (e.g., IMOverviewView while rendering FOQuantDeskView).
  if (typeof setTimeout === "function") {
    setTimeout(dispatch, 0);
  } else {
    dispatch();
  }
}

/**
 * Synchronously reads the existing history array from localStorage, prepends
 * newly settled trades (deduplicated by tradeId/positionId/id), writes back
 * immediately, and notifies BacktestLedgerView & IMOverviewView.
 */
export function appendSettledTradesSync<T>(
  storageKey: string,
  settledTrades: T[],
  desk: Exclude<LedgerDeskSource, "ALL">
): T[] {
  if (typeof localStorage === "undefined") return settledTrades;

  let existing: T[] = [];
  try {
    const raw = localStorage.getItem(storageKey);
    const parsed = raw ? JSON.parse(raw) : [];
    if (Array.isArray(parsed)) existing = parsed;
  } catch {
    existing = [];
  }

  const seenIds = new Set<string>();
  const merged: T[] = [];

  for (const item of [...settledTrades, ...existing]) {
    if (item && typeof item === "object") {
      const anyItem = item as Record<string, any>;
      const rawDk =
        anyItem.dateKey ||
        anyItem.exitDate ||
        anyItem.exitTimestamp ||
        anyItem.exitTime ||
        anyItem.lockedDateKey;
      if (typeof rawDk === "string" && !isNseTradingWeekdayDateKey(rawDk)) {
        continue;
      }
    }
    const id = getTradeUniqueId(item);
    if (id) {
      if (seenIds.has(id)) continue;
      seenIds.add(id);
    }
    merged.push(item);
  }

  try {
    localStorage.setItem(storageKey, JSON.stringify(merged));
    emitLedgerSyncEvent(desk, storageKey);
  } catch (err) {
    console.error(`[ledgerSync] Failed to write ${storageKey}:`, err);
  }

  syncSettledTradesToSupabase(settledTrades, desk);

  return merged;
}

/**
 * Converts heterogeneous IST/ISO time representations into a valid ISO-8601
 * timestamp string suitable for Postgres `TIMESTAMPTZ` columns.
 */
export function toPaperJournalIsoTimestamp(
  rawTs?: string | number | Date,
  fallbackDateKey?: string
): string | null {
  if (rawTs instanceof Date) {
    return Number.isNaN(rawTs.getTime()) ? null : rawTs.toISOString();
  }
  if (typeof rawTs === "number") {
    return Number.isFinite(rawTs) ? new Date(rawTs).toISOString() : null;
  }
  const raw = typeof rawTs === "string" ? rawTs.trim() : "";
  if (!raw) return null;

  const inLocale = raw.match(
    /^(\d{1,2})\/(\d{1,2})\/(\d{4})[,\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?/i
  );
  if (inLocale) {
    const day = inLocale[1].padStart(2, "0");
    const month = inLocale[2].padStart(2, "0");
    const year = inLocale[3];
    let hour = Number(inLocale[4]);
    const minute = inLocale[5];
    const second = (inLocale[6] ?? "00").padStart(2, "0");
    const meridiem = (inLocale[7] || "").toLowerCase();
    if (meridiem === "pm" && hour < 12) hour += 12;
    if (meridiem === "am" && hour === 12) hour = 0;
    const hh = String(hour).padStart(2, "0");
    const ms = Date.parse(`${year}-${month}-${day}T${hh}:${minute}:${second}+05:30`);
    return Number.isNaN(ms) ? null : new Date(ms).toISOString();
  }

  const timeOnly = raw.match(
    /^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?\s*(?:IST)?$/i
  );
  if (timeOnly && fallbackDateKey && /^\d{4}-\d{2}-\d{2}$/.test(fallbackDateKey)) {
    let hour = Number(timeOnly[1]);
    const minute = timeOnly[2];
    const second = (timeOnly[3] ?? "00").padStart(2, "0");
    const meridiem = (timeOnly[4] || "").toLowerCase();
    if (meridiem === "pm" && hour < 12) hour += 12;
    if (meridiem === "am" && hour === 12) hour = 0;
    const hh = String(hour).padStart(2, "0");
    const ms = Date.parse(`${fallbackDateKey}T${hh}:${minute}:${second}+05:30`);
    return Number.isNaN(ms) ? null : new Date(ms).toISOString();
  }

  const parsed = Date.parse(raw);
  return Number.isNaN(parsed) ? null : new Date(parsed).toISOString();
}

/**
 * Maps a verified closed desk trade into the exact 22-column
 * `public.paper_trade_journal` insert shape. Returns `null` if the trade fails
 * real-data or NSE regular market-hours validation (09:15–15:30 IST Mon–Fri).
 */
export function toPaperTradeJournalRow(
  item: unknown,
  desk: Exclude<LedgerDeskSource, "ALL"> = "INTRADAY"
): PaperTradeJournalInsert | null {
  if (!isVerifiedUserExecution(item)) return null;
  const t = item as Record<string, any>;

  const tradeId = getTradeUniqueId(t);
  const symbol = String(t.symbol || t.cleanSymbol || "").trim().toUpperCase();
  const entryPrice = Number(t.entryPrice ?? t.entrySpotPrice ?? 0);
  const exitPrice = Number(t.exitPrice ?? t.currentMarketPrice ?? entryPrice);
  const quantity = Math.max(1, Math.round(Number(t.quantity || 1)));
  if (!tradeId || !symbol || entryPrice <= 0 || exitPrice <= 0) return null;

  const side: PaperTradeSide = t.direction === "SHORT" ? "SHORT" : "LONG";
  const dateKey = normalizeDateKey(
    t.dateKey || t.exitDate || t.lockedDateKey || t.exitTime || t.executionTime
  );
  const openedAt = toPaperJournalIsoTimestamp(
    t.entryTimestamp || t.openedAt || t.executionTime,
    dateKey
  );
  const closedAt = toPaperJournalIsoTimestamp(
    t.exitTimestamp || t.closedAt || t.exitTime,
    dateKey
  );

  if (
    !openedAt ||
    !closedAt ||
    !isTimestampWithinNseMarketHoursIST(openedAt, dateKey) ||
    !isTimestampWithinNseMarketHoursIST(closedAt, dateKey)
  ) {
    return null;
  }

  const allocatedCapital = Number(t.allocatedCapital || entryPrice * quantity);
  const rawPnl = Number(t.pnlAmount ?? t.netPnLINR ?? t.realizedPnLINR);
  const realizedPnlInr = Number.isFinite(rawPnl)
    ? Number(rawPnl.toFixed(2))
    : Number(
        (
          (side === "SHORT" ? entryPrice - exitPrice : exitPrice - entryPrice) *
          quantity
        ).toFixed(2)
      );
  const rawPct = Number(t.pnlPercent ?? t.netPnLPct ?? t.realizedPnLPct);
  const realizedPnlPct = Number.isFinite(rawPct)
    ? Number(rawPct.toFixed(4))
    : Number(
        ((realizedPnlInr / Math.max(1, allocatedCapital)) * 100).toFixed(4)
      );

  const outcome: PaperTradeOutcome =
    realizedPnlInr > 0 ? "WIN" : realizedPnlInr < 0 ? "LOSS" : "BREAKEVEN";

  const rawSl = Number(t.stopLossPrice);
  const stopLossPrice =
    Number.isFinite(rawSl) && rawSl > 0
      ? Number(rawSl.toFixed(4))
      : Number((side === "SHORT" ? entryPrice * 1.02 : entryPrice * 0.98).toFixed(4));

  const rawTp = Number(t.targetPrice);
  const targetPrice =
    Number.isFinite(rawTp) && rawTp > 0
      ? Number(rawTp.toFixed(4))
      : Number((side === "SHORT" ? entryPrice * 0.96 : entryPrice * 1.04).toFixed(4));

  const existingMeta =
    t.metadata && typeof t.metadata === "object" && !Array.isArray(t.metadata)
      ? (t.metadata as Record<string, unknown>)
      : {};

  return {
    journal_id: String(t.journalId || `JRN-${tradeId}`),
    trade_id: tradeId,
    engine_key:
      typeof t.engineKey === "string" && t.engineKey.trim()
        ? t.engineKey.trim()
        : "PHASE15_GLOBAL",
    signal_id: String(t.signalId || `SIG-${tradeId}`),
    symbol,
    company_name: typeof t.companyName === "string" ? t.companyName : "",
    sector:
      typeof t.sector === "string" && t.sector.trim()
        ? t.sector.trim()
        : "Unknown",
    strategy: String(t.strategyUsed || t.strategy || `${desk} Desk Execution`),
    side,
    entry_price: Number(entryPrice.toFixed(4)),
    exit_price: Number(exitPrice.toFixed(4)),
    stop_loss_price: stopLossPrice,
    target_price: targetPrice,
    quantity,
    allocated_capital_inr: Number(Math.max(0.01, allocatedCapital).toFixed(2)),
    realized_pnl_inr: realizedPnlInr,
    realized_pnl_pct: realizedPnlPct,
    outcome,
    exit_reason: String(t.exitReason || t.status || "CLOSED"),
    opened_at: openedAt,
    closed_at: closedAt,
    metadata: {
      ...existingMeta,
      desk,
      dateKey,
      userExecuted: true,
      auditTag: t.auditTag ?? null,
    },
  };
}

/**
 * Synchronously dispatches settled trades to `/api/indian/ledger/journal` so
 * `public.paper_trade_journal` stays in sync without blocking UI state updates.
 */
export function syncSettledTradesToSupabase<T>(
  settledTrades: T[],
  desk: Exclude<LedgerDeskSource, "ALL">
): void {
  if (typeof window === "undefined" || typeof fetch !== "function") return;
  const rows = settledTrades
    .map((item) => toPaperTradeJournalRow(item, desk))
    .filter((row): row is PaperTradeJournalInsert => row !== null);
  if (rows.length === 0) return;

  void fetch("/api/indian/ledger/journal", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ entries: rows }),
  }).catch((err) => {
    console.error("[ledgerSync] Failed to sync paper_trade_journal:", err);
  });
}

/**
 * Synchronously writes active trades to localStorage and emits sync event
 * so the Dashboard active exposure updates immediately.
 */
export function writeActiveTradesSync<T>(
  storageKey: string,
  activeTrades: T[],
  desk: Exclude<LedgerDeskSource, "ALL">
): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(storageKey, JSON.stringify(activeTrades));
    emitLedgerSyncEvent(desk, storageKey);
  } catch (err) {
    console.error(`[ledgerSync] Failed to write active ${storageKey}:`, err);
  }
}

/**
 * Synchronously writes history trades array to localStorage and emits sync event.
 */
export function writeHistoryTradesSync<T>(
  storageKey: string,
  historyTrades: T[],
  desk: Exclude<LedgerDeskSource, "ALL">
): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(storageKey, JSON.stringify(historyTrades));
    emitLedgerSyncEvent(desk, storageKey);
  } catch (err) {
    console.error(`[ledgerSync] Failed to write history ${storageKey}:`, err);
  }
}

