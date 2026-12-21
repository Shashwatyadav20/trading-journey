import type { SupabaseClient } from "@supabase/supabase-js";
import {
  marketSessionValidator,
  NSE_TRADING_HOLIDAYS,
} from "../../indian/market/MarketSessionValidator";
import {
  getAdminSupabaseClient,
  isSupabaseConfigured,
} from "../../db/supabaseClient";
import type {
  BreakoutRetestDirection,
  BreakoutRetestLifecycleRecord,
  BreakoutRetestLifecycleState,
  Phase20OhlcvCandle,
} from "../../../../lib/ai/aiStockPatternPhase20Types";
import {
  normalizeNseSymbol,
  type CanonicalPriceStatus,
} from "../../../../lib/market/canonicalPriceTypes";

export const RETEST_EXPIRY_MAX_NSE_SESSIONS = 5 as const;
export const DEFAULT_MAX_POST_BREAKOUT_MOVE_PCT = 3.0 as const;

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

/**
 * Parses a YYYY-MM-DD date string into a UTC midnight Date for pure calendar stepping.
 */
function parseIstDateString(dateStr: string): Date {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(Date.UTC(y, (m || 1) - 1, d || 1));
}

function formatUtcDateString(d: Date): string {
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function isNseTradingDay(istDateStr: string): boolean {
  const d = parseIstDateString(istDateStr);
  const dow = d.getUTCDay(); // 0 = Sun, 6 = Sat
  if (dow === 0 || dow === 6) return false;
  if (NSE_TRADING_HOLIDAYS.has(istDateStr)) return false;
  return true;
}

/**
 * Counts actual NSE trading sessions strictly after `confirmedSessionDateIst`
 * up to and including `currentSessionDateIst`.
 * Excludes weekends and official NSE holidays from MarketSessionValidator.
 */
export function countNseTradingSessionsBetween(
  confirmedSessionDateIst: string,
  currentSessionDateIst: string
): number {
  if (!confirmedSessionDateIst || !currentSessionDateIst) return 0;
  if (currentSessionDateIst <= confirmedSessionDateIst) return 0;

  const cursor = parseIstDateString(confirmedSessionDateIst);
  const end = parseIstDateString(currentSessionDateIst);
  let sessions = 0;

  // Step day-by-day starting the day AFTER confirmation session
  cursor.setUTCDate(cursor.getUTCDate() + 1);
  while (cursor.getTime() <= end.getTime()) {
    const ds = formatUtcDateString(cursor);
    if (isNseTradingDay(ds)) {
      sessions += 1;
    }
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return sessions;
}

export function computeAtrRetestTolerance(params: {
  breakoutLevel: number;
  candles: Phase20OhlcvCandle[];
  toleranceMultiplier?: number;
}): number {
  const level = params.breakoutLevel;
  const mult = params.toleranceMultiplier ?? 0.35;
  const completed = params.candles.filter((c) => c.isComplete !== false);
  const recent = completed.slice(-14);
  let atr = 0;
  if (recent.length > 0) {
    let sumTr = 0;
    for (let i = 0; i < recent.length; i++) {
      const cur = recent[i];
      const prevClose = i > 0 ? recent[i - 1].close : cur.open;
      const tr = Math.max(
        cur.high - cur.low,
        Math.abs(cur.high - prevClose),
        Math.abs(cur.low - prevClose)
      );
      sumTr += tr;
    }
    atr = sumTr / recent.length;
  }
  const minStructTol = level * 0.004; // 0.4% floor
  const maxStructTol = level * 0.02; // 2.0% cap
  const raw = Math.max(minStructTol, atr * mult);
  return round2(Math.min(maxStructTol, raw));
}

export function buildBreakoutCycleId(params: {
  symbol: string;
  direction: BreakoutRetestDirection;
  breakoutConfirmedAtIso: string;
  breakoutLevel: number;
}): string {
  const sym = normalizeNseSymbol(params.symbol);
  return `BRK-${sym}-${params.direction}-${params.breakoutConfirmedAtIso}-${round2(params.breakoutLevel)}`;
}

export function encodeConfirmationReasonWithVolume(
  reason: string | null,
  volRatio: number | null | undefined,
  volConfirmed: boolean | undefined
): string | null {
  const base = (reason ?? "").replace(/\s*\[brkVol=[^\]]*\]/g, "").trim();
  const ratioStr =
    typeof volRatio === "number" && Number.isFinite(volRatio)
      ? volRatio.toFixed(2)
      : "null";
  const okStr = volConfirmed === true ? "true" : "false";
  const tag = `[brkVol=${ratioStr},brkVolOk=${okStr}]`;
  return base ? `${base} ${tag}` : tag;
}

export function parseConfirmationVolumeMetadata(reason: string | null): {
  breakoutVolumeRatio: number | null;
  breakoutVolumeConfirmed: boolean | undefined;
} {
  if (!reason) {
    return { breakoutVolumeRatio: null, breakoutVolumeConfirmed: undefined };
  }
  const m = reason.match(/\[brkVol=([^,\]]+),brkVolOk=(true|false)\]/);
  if (!m) {
    return { breakoutVolumeRatio: null, breakoutVolumeConfirmed: undefined };
  }
  const parsedRatio = m[1] === "null" ? null : Number(m[1]);
  return {
    breakoutVolumeRatio:
      parsedRatio !== null && Number.isFinite(parsedRatio) ? parsedRatio : null,
    breakoutVolumeConfirmed: m[2] === "true",
  };
}

function computeCandleVolumeRatio(
  candles: readonly Phase20OhlcvCandle[],
  targetCandle: Phase20OhlcvCandle
): number | null {
  if (!Number.isFinite(targetCandle.volume) || targetCandle.volume <= 0) {
    return null;
  }
  const prior = candles.filter(
    (c) =>
      c !== targetCandle &&
      c.timestampIso < targetCandle.timestampIso &&
      Number.isFinite(c.volume) &&
      c.volume > 0
  );
  if (prior.length === 0) return null;
  const recent = prior.slice(-20);
  const avg = recent.reduce((s, c) => s + c.volume, 0) / recent.length;
  return avg > 0 ? round2(targetCandle.volume / avg) : null;
}

export interface EvaluateBreakoutRetestInput {
  userId?: string | null;
  symbol: string;
  direction: BreakoutRetestDirection;
  breakoutLevel: number;
  isBreakoutConfirmed: boolean;
  breakoutConfirmedAtIso?: string | null;
  confirmationReason?: string | null;
  breakoutVolumeRatio?: number | null;
  breakoutVolumeConfirmed?: boolean;
  candles: Phase20OhlcvCandle[];
  currentLtp: number | null;
  priceStatus: CanonicalPriceStatus;
  quoteTimestampIso: string | null;
  nowIso?: string;
  toleranceMultiplier?: number;
  maxPostBreakoutMovePct?: number;
}

/**
 * Phase 26.2.49 — Persistent Breakout-to-Retest Lifecycle Manager
 * ----------------------------------------------------------------
 * - Atomically transitions BREAKOUT_CONFIRMED -> RETEST_PENDING so confirmed
 *   breakout stocks immediately leave the Breakout category and enter Retest.
 * - Idempotent across repeated scanner runs: never recreates the same breakout
 *   or resets the 5-NSE-session expiry timer.
 * - Requires completed-candle confirmation to transition RETEST_PENDING -> RETEST_CONFIRMED
 *   (or RETEST_FAILED on decisive break back through the level).
 * - Expires pending retests after 5 actual NSE trading sessions (excluding weekends/holidays).
 * - Scoped by userId when provided so one user's records never leak to another.
 */
export class LifecyclePersistenceError extends Error {
  public readonly code = "LIFECYCLE_PERSISTENCE_UNAVAILABLE" as const;
  public readonly statusCode = 503 as const;
  constructor(message: string) {
    super(message);
    this.name = "LifecyclePersistenceError";
  }
}

export class BreakoutRetestLifecycleManager {
  private readonly activeBySymbol = new Map<string, BreakoutRetestLifecycleRecord>();
  private readonly history: BreakoutRetestLifecycleRecord[] = [];
  private readonly seenCycleIds = new Set<string>();
  private readonly hydratedUsers = new Set<string>();
  private readonly inFlightByKey = new Map<string, Promise<unknown>>();
  private readonly getSupabaseClient: () => SupabaseClient | null;
  private persistenceHealthy = true;
  private persistenceError: string | null = null;
  private onRetestFailedHandler:
    | ((record: BreakoutRetestLifecycleRecord) => void | Promise<void>)
    | null = null;

  constructor(
    getSupabaseClient: () => SupabaseClient | null = () =>
      isSupabaseConfigured() ? getAdminSupabaseClient() : null
  ) {
    this.getSupabaseClient = getSupabaseClient;
  }

  public setOnRetestFailedHandler(
    handler:
      | ((record: BreakoutRetestLifecycleRecord) => void | Promise<void>)
      | null
  ): void {
    this.onRetestFailedHandler = handler;
  }

  private scopeKey(symbol: string, userId?: string | null): string {
    const clean = normalizeNseSymbol(symbol);
    return userId ? `${userId}::${clean}` : `GLOBAL::${clean}`;
  }

  public clearAllForTests(): void {
    this.activeBySymbol.clear();
    this.history.length = 0;
    this.seenCycleIds.clear();
    this.hydratedUsers.clear();
    this.inFlightByKey.clear();
    this.persistenceHealthy = true;
    this.persistenceError = null;
  }

  public isHydratedForUser(userId?: string | null): boolean {
    return this.hydratedUsers.has(userId ?? "GLOBAL");
  }

  public hasSupabaseClient(): boolean {
    return this.getSupabaseClient() !== null;
  }

  public getPersistenceStatus(): {
    healthy: boolean;
    error: string | null;
  } {
    return {
      healthy: this.persistenceHealthy,
      error: this.persistenceError,
    };
  }

  /**
   * Phase 26.2.87 — Restart-safe duplicate breakout prevention backed by
   * hydrated Supabase lifecycle records (`seenCycleIds`, `activeBySymbol`, `history`).
   */
  public hasSeenBreakoutEvent(params: {
    symbol: string;
    direction: "BULLISH" | "BEARISH";
    breakoutLevel: number;
    confirmationTimestampIso: string;
    userId?: string | null;
  }): boolean {
    const cleanSymbol = normalizeNseSymbol(params.symbol);
    const cycleId = buildBreakoutCycleId({
      symbol: cleanSymbol,
      direction: params.direction,
      breakoutConfirmedAtIso: params.confirmationTimestampIso,
      breakoutLevel: params.breakoutLevel,
    });
    if (this.seenCycleIds.has(cycleId)) {
      return true;
    }
    const scoped = this.activeBySymbol.get(
      this.scopeKey(cleanSymbol, params.userId)
    );
    if (
      scoped &&
      scoped.cycleId === cycleId &&
      (!params.userId || scoped.userId === params.userId)
    ) {
      return true;
    }
    return this.history.some(
      (h) =>
        h.cycleId === cycleId &&
        (!params.userId || h.userId === params.userId)
    );
  }

  public evaluate(input: EvaluateBreakoutRetestInput): BreakoutRetestLifecycleRecord {
    const nowIso = input.nowIso ?? new Date().toISOString();
    const nowMs = Date.parse(nowIso);
    const cleanSymbol = normalizeNseSymbol(input.symbol);
    const key = this.scopeKey(cleanSymbol, input.userId);
    const currentIstDate = marketSessionValidator.getIstComponents(nowMs).dateString;
    const existing = this.activeBySymbol.get(key) ?? null;

    // 1. If an active cycle already exists (RETEST_PENDING or RETEST_CONFIRMED),
    //    never recreate a fresh breakout or reset its confirmation timestamp!
    if (
      existing &&
      (existing.state === "RETEST_PENDING" || existing.state === "RETEST_CONFIRMED")
    ) {
      const updated = this.advanceActiveRetestCycle(
        existing,
        input,
        currentIstDate,
        nowIso
      );
      if (updated.state === "RETEST_EXPIRED" || updated.state === "RETEST_FAILED") {
        this.activeBySymbol.delete(key);
        this.recordHistory(updated);
      } else {
        this.activeBySymbol.set(key, updated);
      }
      return updated;
    }

    // 2. If a confirmed breakout event is reported, check idempotency before creating a new cycle
    if (input.isBreakoutConfirmed) {
      const confirmedAtIso = input.breakoutConfirmedAtIso ?? nowIso;
      const cycleId = buildBreakoutCycleId({
        symbol: cleanSymbol,
        direction: input.direction,
        breakoutConfirmedAtIso: confirmedAtIso,
        breakoutLevel: input.breakoutLevel,
      });

      // Repeated scan of an already-processed breakout event must NOT recreate it
      if (this.seenCycleIds.has(cycleId)) {
        const archived = this.history.find((h) => h.cycleId === cycleId);
        if (archived) {
          return {
            ...archived,
            currentLtp: input.currentLtp,
            priceStatus: input.priceStatus,
            quoteTimestampIso: input.quoteTimestampIso,
          };
        }
      }

      const confirmedIstDate = marketSessionValidator.getIstComponents(
        Date.parse(confirmedAtIso) || nowMs
      ).dateString;
      const tolerance = computeAtrRetestTolerance({
        breakoutLevel: input.breakoutLevel,
        candles: input.candles,
        toleranceMultiplier: input.toleranceMultiplier,
      });

      // Atomic transition: BREAKOUT_CONFIRMED -> RETEST_PENDING immediately
      const sessionsElapsed = countNseTradingSessionsBetween(
        confirmedIstDate,
        currentIstDate
      );
      const sessionsRemaining = Math.max(
        0,
        RETEST_EXPIRY_MAX_NSE_SESSIONS - sessionsElapsed
      );

      let nextState: BreakoutRetestLifecycleState = "RETEST_PENDING";
      let expiredAtIso: string | null = null;
      let expiryReason: string | null = null;

      if (sessionsElapsed >= RETEST_EXPIRY_MAX_NSE_SESSIONS) {
        nextState = "RETEST_EXPIRED";
        expiredAtIso = nowIso;
        expiryReason = `Expired after ${sessionsElapsed} NSE trading sessions without valid retest.`;
      }

      const brkVolRatio =
        typeof input.breakoutVolumeRatio === "number" &&
        Number.isFinite(input.breakoutVolumeRatio)
          ? round2(input.breakoutVolumeRatio)
          : null;
      const brkVolConfirmed =
        input.breakoutVolumeConfirmed === true ||
        (brkVolRatio !== null && brkVolRatio >= 1.2);
      const rawConfirmationReason =
        input.confirmationReason ??
        `${input.direction} breakout confirmed at ₹${round2(input.breakoutLevel)}; moved atomically to RETEST_PENDING.`;

      const created: BreakoutRetestLifecycleRecord = {
        cycleId,
        userId: input.userId ?? null,
        symbol: cleanSymbol,
        direction: input.direction,
        state: nextState,
        breakoutLevel: round2(input.breakoutLevel),
        retestToleranceInr: tolerance,
        currentLtp: input.currentLtp,
        priceStatus: input.priceStatus,
        quoteTimestampIso: input.quoteTimestampIso,
        breakoutConfirmedAtIso: confirmedAtIso,
        breakoutConfirmedSessionDateIst: confirmedIstDate,
        retestTouchedAtIso: null,
        retestConfirmedAtIso: null,
        failedAtIso: null,
        expiredAtIso,
        sessionsElapsed,
        sessionsRemaining,
        maxSessions: RETEST_EXPIRY_MAX_NSE_SESSIONS,
        confirmationReason: encodeConfirmationReasonWithVolume(
          rawConfirmationReason,
          brkVolRatio,
          brkVolConfirmed
        ),
        retestReason: null,
        failureReason: null,
        expiryReason,
        updatedAtIso: nowIso,
        version: 1,
        breakoutVolumeRatio: brkVolRatio,
        breakoutVolumeConfirmed: brkVolConfirmed,
      };

      this.seenCycleIds.add(cycleId);
      if (nextState === "RETEST_EXPIRED") {
        this.recordHistory(created);
        return created;
      }

      // Immediately evaluate subsequent completed candles after confirmation
      const evaluated = this.advanceActiveRetestCycle(
        created,
        input,
        currentIstDate,
        nowIso,
        true
      );
      if (
        evaluated.state === "RETEST_EXPIRED" ||
        evaluated.state === "RETEST_FAILED"
      ) {
        this.activeBySymbol.delete(key);
        this.recordHistory(evaluated);
      } else {
        this.activeBySymbol.set(key, evaluated);
      }
      return evaluated;
    }

    // 3. Otherwise remains in BREAKOUT_WATCH (not yet confirmed)
    const tolerance = computeAtrRetestTolerance({
      breakoutLevel: input.breakoutLevel,
      candles: input.candles,
      toleranceMultiplier: input.toleranceMultiplier,
    });
    const watchRecord: BreakoutRetestLifecycleRecord = {
      cycleId: `WATCH-${cleanSymbol}-${input.direction}`,
      userId: input.userId ?? null,
      symbol: cleanSymbol,
      direction: input.direction,
      state: "BREAKOUT_WATCH",
      breakoutLevel: round2(input.breakoutLevel),
      retestToleranceInr: tolerance,
      currentLtp: input.currentLtp,
      priceStatus: input.priceStatus,
      quoteTimestampIso: input.quoteTimestampIso,
      breakoutConfirmedAtIso: null,
      breakoutConfirmedSessionDateIst: null,
      retestTouchedAtIso: null,
      retestConfirmedAtIso: null,
      failedAtIso: null,
      expiredAtIso: null,
      sessionsElapsed: 0,
      sessionsRemaining: RETEST_EXPIRY_MAX_NSE_SESSIONS,
      maxSessions: RETEST_EXPIRY_MAX_NSE_SESSIONS,
      confirmationReason: null,
      retestReason: null,
      failureReason: null,
      expiryReason: null,
      updatedAtIso: nowIso,
      version: 1,
    };
    this.activeBySymbol.set(key, watchRecord);
    return watchRecord;
  }

  private advanceActiveRetestCycle(
    record: BreakoutRetestLifecycleRecord,
    input: EvaluateBreakoutRetestInput,
    currentIstDate: string,
    nowIso: string,
    isInitialBackfill = false
  ): BreakoutRetestLifecycleRecord {
    const confirmedDate =
      record.breakoutConfirmedSessionDateIst ?? currentIstDate;
    const sessionsElapsed = countNseTradingSessionsBetween(
      confirmedDate,
      currentIstDate
    );
    const sessionsRemaining = Math.max(
      0,
      RETEST_EXPIRY_MAX_NSE_SESSIONS - sessionsElapsed
    );

    const next: BreakoutRetestLifecycleRecord = {
      ...record,
      currentLtp: input.currentLtp,
      priceStatus: input.priceStatus,
      quoteTimestampIso: input.quoteTimestampIso,
      sessionsElapsed,
      sessionsRemaining,
      updatedAtIso: nowIso,
      version: record.version + 1,
    };

    if (record.state === "RETEST_CONFIRMED") {
      const maxMovePctConfirmed =
        typeof input.maxPostBreakoutMovePct === "number" &&
        Number.isFinite(input.maxPostBreakoutMovePct) &&
        input.maxPostBreakoutMovePct > 0
          ? input.maxPostBreakoutMovePct
          : DEFAULT_MAX_POST_BREAKOUT_MOVE_PCT;
      const lvlConfirmed = record.breakoutLevel;
      const extremeCandidates: number[] = [];
      if (
        typeof record.maxPostBreakoutPrice === "number" &&
        Number.isFinite(record.maxPostBreakoutPrice) &&
        record.maxPostBreakoutPrice > 0
      ) {
        extremeCandidates.push(record.maxPostBreakoutPrice);
      }
      if (
        typeof input.currentLtp === "number" &&
        Number.isFinite(input.currentLtp) &&
        input.currentLtp > 0
      ) {
        extremeCandidates.push(input.currentLtp);
      }
      const confMsForConfirmed = record.breakoutConfirmedAtIso
        ? Date.parse(record.breakoutConfirmedAtIso)
        : 0;
      for (const c of input.candles) {
        if (
          c.isComplete !== false &&
          Number.isFinite(Date.parse(c.timestampIso)) &&
          Date.parse(c.timestampIso) > confMsForConfirmed
        ) {
          extremeCandidates.push(
            record.direction === "BULLISH" ? c.high : c.low
          );
        }
      }
      if (extremeCandidates.length > 0 && lvlConfirmed > 0) {
        const extreme =
          record.direction === "BULLISH"
            ? Math.max(...extremeCandidates)
            : Math.min(...extremeCandidates);
        const movePct =
          record.direction === "BULLISH"
            ? ((extreme - lvlConfirmed) / lvlConfirmed) * 100
            : ((lvlConfirmed - extreme) / lvlConfirmed) * 100;
        next.maxPostBreakoutPrice = round2(extreme);
        next.maxPostBreakoutMovePct = round2(movePct);
        if (movePct >= maxMovePctConfirmed) {
          return {
            ...next,
            state: "RETEST_EXPIRED",
            expiredAtIso: nowIso,
            expiryReason: `POST_BREAKOUT_RUNAWAY_3PCT: Moved ${round2(movePct)}% (>= ${maxMovePctConfirmed}%) past breakout level ₹${lvlConfirmed} without open trade.`,
          };
        }
      }
      if (lvlConfirmed > 0) {
        const failedPostConfirmed = input.candles.find(
          (c) =>
            c.isComplete !== false &&
            Number.isFinite(Date.parse(c.timestampIso)) &&
            Date.parse(c.timestampIso) > confMsForConfirmed &&
            (record.direction === "BULLISH"
              ? c.close <= lvlConfirmed * 0.98 || c.low <= lvlConfirmed * 0.98
              : c.close >= lvlConfirmed * 1.02 || c.high >= lvlConfirmed * 1.02)
        );
        const liveFailedConfirmed =
          typeof input.currentLtp === "number" &&
          Number.isFinite(input.currentLtp) &&
          input.currentLtp > 0 &&
          (record.direction === "BULLISH"
            ? input.currentLtp <= lvlConfirmed * 0.98
            : input.currentLtp >= lvlConfirmed * 1.02);
        if (failedPostConfirmed || liveFailedConfirmed) {
          const triggerPrice = failedPostConfirmed
            ? round2(
                record.direction === "BULLISH"
                  ? Math.min(failedPostConfirmed.close, failedPostConfirmed.low)
                  : Math.max(failedPostConfirmed.close, failedPostConfirmed.high)
              )
            : round2(input.currentLtp!);
          return {
            ...next,
            state: "RETEST_FAILED",
            failedAtIso: failedPostConfirmed?.timestampIso ?? nowIso,
            failureReason: `FAILED_BREAKOUT_BELOW_ZONE: Price ₹${triggerPrice} broke >= 2.0% past breakout level ₹${round2(lvlConfirmed)} without open trade.`,
          };
        }
      }
      return next;
    }

    // Check strict 5-session expiry before evaluating new candles if already past window
    if (sessionsElapsed >= RETEST_EXPIRY_MAX_NSE_SESSIONS) {
      return {
        ...next,
        state: "RETEST_EXPIRED",
        expiredAtIso: nowIso,
        expiryReason: `Expired after ${sessionsElapsed} NSE trading sessions without completed-candle retest confirmation.`,
      };
    }

    // Evaluate completed candles strictly AFTER breakout confirmation timestamp
    const confMs = record.breakoutConfirmedAtIso
      ? Date.parse(record.breakoutConfirmedAtIso)
      : 0;
    const postBreakoutCompleted = input.candles.filter(
      (c) =>
        c.isComplete !== false &&
        Number.isFinite(Date.parse(c.timestampIso)) &&
        Date.parse(c.timestampIso) > confMs
    );

    const lvl = record.breakoutLevel;
    const tol = record.retestToleranceInr;
    const maxMovePct =
      typeof input.maxPostBreakoutMovePct === "number" &&
      Number.isFinite(input.maxPostBreakoutMovePct) &&
      input.maxPostBreakoutMovePct > 0
        ? input.maxPostBreakoutMovePct
        : DEFAULT_MAX_POST_BREAKOUT_MOVE_PCT;

    let trackedExtremePrice: number | null = record.maxPostBreakoutPrice ?? null;
    const updateExtreme = (candidatePrice: number | null | undefined): number | null => {
      if (typeof candidatePrice !== "number" || !Number.isFinite(candidatePrice) || candidatePrice <= 0) {
        return trackedExtremePrice;
      }
      if (trackedExtremePrice === null) {
        trackedExtremePrice = candidatePrice;
      } else if (record.direction === "BULLISH") {
        trackedExtremePrice = Math.max(trackedExtremePrice, candidatePrice);
      } else {
        trackedExtremePrice = Math.min(trackedExtremePrice, candidatePrice);
      }
      return trackedExtremePrice;
    };
    const computeMovePct = (extreme: number | null): number | null => {
      if (extreme === null || lvl <= 0) return null;
      return record.direction === "BULLISH"
        ? ((extreme - lvl) / lvl) * 100
        : ((lvl - extreme) / lvl) * 100;
    };

    const latestPostCompleted =
      postBreakoutCompleted.length > 0
        ? postBreakoutCompleted[postBreakoutCompleted.length - 1]
        : null;
    const isActivelyBeyondBreakout =
      record.direction === "BULLISH"
        ? latestPostCompleted !== null &&
          latestPostCompleted.close > lvl &&
          (input.currentLtp === null ||
            !Number.isFinite(input.currentLtp) ||
            input.currentLtp <= 0 ||
            input.currentLtp > lvl)
        : latestPostCompleted !== null &&
          latestPostCompleted.close < lvl &&
          (input.currentLtp === null ||
            !Number.isFinite(input.currentLtp) ||
            input.currentLtp <= 0 ||
            input.currentLtp < lvl);

    for (let i = 0; i < postBreakoutCompleted.length; i++) {
      const c = postBreakoutCompleted[i];
      const canSkipSupersededDip =
        isInitialBackfill &&
        i < postBreakoutCompleted.length - 1 &&
        isActivelyBeyondBreakout;
      if (record.direction === "BULLISH") {
        const ext = updateExtreme(c.high);
        const movePct = computeMovePct(ext);
        if (movePct !== null) {
          next.maxPostBreakoutPrice = round2(ext!);
          next.maxPostBreakoutMovePct = round2(movePct);
          if (movePct >= maxMovePct) {
            return {
              ...next,
              state: "RETEST_EXPIRED",
              expiredAtIso: c.timestampIso,
              expiryReason: `POST_BREAKOUT_RUNAWAY_3PCT: Moved ${round2(movePct)}% (>= ${maxMovePct}%) past breakout level ₹${lvl} before retest confirmation.`,
            };
          }
        }
        // Deep drop >= 2.0% below breakout level -> FAILED_BREAKOUT_BELOW_ZONE
        if (lvl > 0 && (c.close <= lvl * 0.98 || c.low <= lvl * 0.98)) {
          if (canSkipSupersededDip) {
            continue;
          }
          const breachPrice = round2(Math.min(c.close, c.low));
          return {
            ...next,
            state: "RETEST_FAILED",
            failedAtIso: c.timestampIso,
            failureReason: `FAILED_BREAKOUT_BELOW_ZONE: Bullish breakout failed at ₹${breachPrice} (>= 2.0% below breakout level ₹${round2(lvl)}).`,
          };
        }
        // Decisive close below support/breakout zone -> RETEST_FAILED
        if (c.close < lvl - tol) {
          if (canSkipSupersededDip) {
            continue;
          }
          return {
            ...next,
            state: "RETEST_FAILED",
            failedAtIso: c.timestampIso,
            failureReason: `Bullish breakout failed: completed candle closed at ₹${round2(c.close)} below ₹${round2(lvl - tol)}.`,
          };
        }

        // Price touched/revisited the breakout zone [lvl - tol, lvl + tol]
        const touchedZone = c.low <= lvl + tol && c.low >= lvl - tol * 1.5;
        if (touchedZone) {
          next.retestTouchedAtIso = next.retestTouchedAtIso ?? c.timestampIso;
          // Require completed-candle close holding above breakout level
          if (c.close > lvl && c.close >= c.open) {
            const retVolRatio = computeCandleVolumeRatio(input.candles, c);
            return {
              ...next,
              state: "RETEST_CONFIRMED",
              retestConfirmedAtIso: c.timestampIso,
              retestReason: `Bullish retest held ₹${lvl} (low ₹${round2(c.low)}, completed close ₹${round2(c.close)}).`,
              retestVolumeRatio: retVolRatio,
              retestVolumeConfirmed: retVolRatio !== null && retVolRatio >= 1.2,
            };
          }
        }
      } else {
        const ext = updateExtreme(c.low);
        const movePct = computeMovePct(ext);
        if (movePct !== null) {
          next.maxPostBreakoutPrice = round2(ext!);
          next.maxPostBreakoutMovePct = round2(movePct);
          if (movePct >= maxMovePct) {
            return {
              ...next,
              state: "RETEST_EXPIRED",
              expiredAtIso: c.timestampIso,
              expiryReason: `POST_BREAKOUT_RUNAWAY_3PCT: Moved ${round2(movePct)}% (>= ${maxMovePct}%) past breakout level ₹${lvl} before retest confirmation.`,
            };
          }
        }
        // Deep move >= 2.0% above bearish breakdown level -> FAILED_BREAKOUT_BELOW_ZONE
        if (lvl > 0 && (c.close >= lvl * 1.02 || c.high >= lvl * 1.02)) {
          if (canSkipSupersededDip) {
            continue;
          }
          const breachPrice = round2(Math.max(c.close, c.high));
          return {
            ...next,
            state: "RETEST_FAILED",
            failedAtIso: c.timestampIso,
            failureReason: `FAILED_BREAKOUT_BELOW_ZONE: Bearish breakdown failed at ₹${breachPrice} (>= 2.0% above breakdown level ₹${round2(lvl)}).`,
          };
        }
        // BEARISH: decisive close back above resistance/breakout zone -> RETEST_FAILED
        if (c.close > lvl + tol) {
          if (canSkipSupersededDip) {
            continue;
          }
          return {
            ...next,
            state: "RETEST_FAILED",
            failedAtIso: c.timestampIso,
            failureReason: `Bearish breakdown failed: completed candle closed at ₹${round2(c.close)} above ₹${round2(lvl + tol)}.`,
          };
        }

        const touchedZone = c.high >= lvl - tol && c.high <= lvl + tol * 1.5;
        if (touchedZone) {
          next.retestTouchedAtIso = next.retestTouchedAtIso ?? c.timestampIso;
          if (c.close < lvl && c.close <= c.open) {
            const retVolRatio = computeCandleVolumeRatio(input.candles, c);
            return {
              ...next,
              state: "RETEST_CONFIRMED",
              retestConfirmedAtIso: c.timestampIso,
              retestReason: `Bearish retest rejected at ₹${lvl} (high ₹${round2(c.high)}, completed close ₹${round2(c.close)}).`,
              retestVolumeRatio: retVolRatio,
              retestVolumeConfirmed: retVolRatio !== null && retVolRatio >= 1.2,
            };
          }
        }
      }
    }

    // Also check live currentLtp against maxPostBreakoutMovePct and deep failed-breakout
    // once at least one completed post-breakout candle exists (or lifecycle has aged past confirmation).
    if (postBreakoutCompleted.length > 0 || (confMs > 0 && Date.parse(nowIso) > confMs)) {
      const liveExt = updateExtreme(input.currentLtp);
      const liveMovePct = computeMovePct(liveExt);
      if (liveMovePct !== null) {
        next.maxPostBreakoutPrice = round2(liveExt!);
        next.maxPostBreakoutMovePct = round2(liveMovePct);
        if (liveMovePct >= maxMovePct) {
          return {
            ...next,
            state: "RETEST_EXPIRED",
            expiredAtIso: nowIso,
            expiryReason: `POST_BREAKOUT_RUNAWAY_3PCT: Moved ${round2(liveMovePct)}% (>= ${maxMovePct}%) past breakout level ₹${lvl} before retest confirmation.`,
          };
        }
      }
      if (
        lvl > 0 &&
        typeof input.currentLtp === "number" &&
        Number.isFinite(input.currentLtp) &&
        input.currentLtp > 0 &&
        (record.direction === "BULLISH"
          ? input.currentLtp <= lvl * 0.98
          : input.currentLtp >= lvl * 1.02)
      ) {
        return {
          ...next,
          state: "RETEST_FAILED",
          failedAtIso: nowIso,
          failureReason: `FAILED_BREAKOUT_BELOW_ZONE: Live price ₹${round2(input.currentLtp)} moved >= 2.0% past breakout level ₹${round2(lvl)}.`,
        };
      }
    }

    // Note: if an incomplete candle or LTP merely touches the level without
    // completed-candle confirmation, we record retestTouchedAtIso if applicable
    // but keep state as RETEST_PENDING.
    return next;
  }

  private recordHistory(record: BreakoutRetestLifecycleRecord): void {
    const idx = this.history.findIndex((h) => h.cycleId === record.cycleId);
    if (idx >= 0) {
      this.history[idx] = record;
    } else {
      this.history.unshift(record);
    }
  }

  public updateLiveQuoteForSymbol(params: {
    symbol: string;
    userId?: string | null;
    ltp: number;
    priceStatus: CanonicalPriceStatus;
    quoteTimestampIso: string | null;
  }): void {
    if (!Number.isFinite(params.ltp) || params.ltp <= 0) return;
    const clean = normalizeNseSymbol(params.symbol);
    for (const [k, rec] of this.activeBySymbol.entries()) {
      if (
        normalizeNseSymbol(rec.symbol) === clean &&
        (!params.userId || rec.userId === params.userId)
      ) {
        this.activeBySymbol.set(k, {
          ...rec,
          currentLtp: round2(params.ltp),
          priceStatus: params.priceStatus,
          quoteTimestampIso: params.quoteTimestampIso ?? rec.quoteTimestampIso,
        });
      }
    }
  }

  public hasActivePendingSymbol(symbol: string): boolean {
    const clean = symbol.trim().toUpperCase().replace(/\.NS$/i, "").replace(/\.BO$/i, "");
    if (!clean) return false;
    for (const r of this.activeBySymbol.values()) {
      if (
        r.symbol.trim().toUpperCase().replace(/\.NS$/i, "").replace(/\.BO$/i, "") === clean &&
        (r.state === "RETEST_PENDING" || r.state === "RETEST_CONFIRMED")
      ) {
        return true;
      }
    }
    return false;
  }

  public async markCycleConsumedAsync(params: {
    symbol: string;
    userId?: string | null;
    tradeId: string;
    nowIso?: string;
  }): Promise<void> {
    const key = this.scopeKey(params.symbol, params.userId);
    const existing = this.activeBySymbol.get(key);
    if (!existing) return;
    const nowIso = params.nowIso ?? new Date().toISOString();
    const consumed: BreakoutRetestLifecycleRecord = {
      ...existing,
      state: "RETEST_EXPIRED",
      expiredAtIso: nowIso,
      expiryReason: `ENTERED_PAPER_TRADE:${params.tradeId}`,
      updatedAtIso: nowIso,
      version: existing.version + 1,
    };
    this.activeBySymbol.delete(key);
    this.recordHistory(consumed);
    await this.persistRecordAsync(consumed, existing.version);
  }

  public getCategoryViews(userId?: string | null): {
    breakoutCategory: BreakoutRetestLifecycleRecord[];
    retestCategory: BreakoutRetestLifecycleRecord[];
    retestHistory: BreakoutRetestLifecycleRecord[];
  } {
    const matchesUser = (r: BreakoutRetestLifecycleRecord) =>
      userId ? r.userId === userId : !r.userId;

    const allActive = Array.from(this.activeBySymbol.values()).filter(matchesUser);
    const breakoutCategory = allActive.filter((r) => r.state === "BREAKOUT_WATCH");
    const retestCategory = allActive.filter(
      (r) =>
        (r.state === "RETEST_PENDING" || r.state === "RETEST_CONFIRMED") &&
        !r.expiredAtIso &&
        !r.failedAtIso &&
        !(typeof r.maxPostBreakoutMovePct === "number" && r.maxPostBreakoutMovePct >= 3.0)
    );
    const retestHistory = this.history.filter(
      (r) =>
        matchesUser(r) &&
        (r.state === "RETEST_FAILED" || r.state === "RETEST_EXPIRED")
    );
    return { breakoutCategory, retestCategory, retestHistory };
  }

  /**
   * Restores persisted lifecycle records from Supabase after backend restart,
   * preserving original confirmation timestamp, 5-session expiry, and history.
   * Recomputes session expiry immediately if 5+ NSE sessions elapsed while offline.
   */
  public async hydrateFromSupabaseAsync(
    userId?: string | null,
    nowIso = new Date().toISOString()
  ): Promise<{ hydrated: boolean; restoredCount: number; error: string | null }> {
    const sb = this.getSupabaseClient();
    if (!sb) {
      const msg = "Durable Supabase persistence client unavailable.";
      this.persistenceHealthy = false;
      this.persistenceError = msg;
      return { hydrated: false, restoredCount: 0, error: msg };
    }

    try {
      let query = sb
        .from("ai_breakout_retest_lifecycles")
        .select("*")
        .order("updated_at", { ascending: false });
      if (userId) {
        query = query.eq("user_id", userId);
      }

      const { data, error } = await query;
      if (error) {
        this.persistenceHealthy = false;
        this.persistenceError = error.message;
        return { hydrated: false, restoredCount: 0, error: error.message };
      }

      const rows = Array.isArray(data)
        ? (data as Array<Record<string, unknown>>)
        : [];
      const currentIstDate = marketSessionValidator.getIstComponents(
        Date.parse(nowIso) || Date.now()
      ).dateString;

      const pendingOfflineExpiries: Array<{
        record: BreakoutRetestLifecycleRecord;
        expectedExistingVersion: number;
      }> = [];
      const stagedActive: Array<{ key: string; record: BreakoutRetestLifecycleRecord }> = [];
      const stagedHistory: BreakoutRetestLifecycleRecord[] = [];
      const stagedCycleIds: string[] = [];

      let restoredCount = 0;
      for (const r of rows) {
        const symbol = normalizeNseSymbol(String(r.symbol ?? ""));
        if (!symbol) continue;
        const rowUserId = r.user_id ? String(r.user_id) : null;
        const cycleId = String(r.cycle_id ?? "");
        const confirmedSession = r.breakout_confirmed_session_date_ist
          ? String(r.breakout_confirmed_session_date_ist)
          : null;
        const originalState = String(
          r.state ?? "BREAKOUT_WATCH"
        ) as BreakoutRetestLifecycleState;
        let state = originalState;

        const sessionsElapsed = confirmedSession
          ? countNseTradingSessionsBetween(confirmedSession, currentIstDate)
          : Number(r.sessions_elapsed ?? 0);
        const maxSessions = Number(r.max_sessions ?? RETEST_EXPIRY_MAX_NSE_SESSIONS);
        const sessionsRemaining = Math.max(0, maxSessions - sessionsElapsed);

        let expiredAtIso = r.expired_at ? String(r.expired_at) : null;
        let expiryReason = r.expiry_reason ? String(r.expiry_reason) : null;
        const prevVersion = Number(r.version ?? 1);
        let version = prevVersion;
        let didExpireOffline = false;

        if (originalState === "RETEST_PENDING" && sessionsElapsed >= maxSessions) {
          state = "RETEST_EXPIRED";
          expiredAtIso = nowIso;
          expiryReason = `Expired after ${sessionsElapsed} NSE trading sessions (detected on restart).`;
          version = prevVersion + 1;
          didExpireOffline = true;
        }

        const rawConfirmationReason = r.confirmation_reason
          ? String(r.confirmation_reason)
          : null;
        const parsedVol = parseConfirmationVolumeMetadata(rawConfirmationReason);

        const record: BreakoutRetestLifecycleRecord = {
          cycleId,
          userId: rowUserId,
          symbol,
          direction: (String(r.direction ?? "BULLISH") as BreakoutRetestDirection),
          state,
          breakoutLevel: Number(r.breakout_level ?? 0),
          retestToleranceInr: Number(r.retest_tolerance_inr ?? 0),
          currentLtp: null,
          priceStatus: "UNAVAILABLE",
          quoteTimestampIso: null,
          breakoutConfirmedAtIso: r.breakout_confirmed_at
            ? String(r.breakout_confirmed_at)
            : null,
          breakoutConfirmedSessionDateIst: confirmedSession,
          retestTouchedAtIso: r.retest_touched_at
            ? String(r.retest_touched_at)
            : null,
          retestConfirmedAtIso: r.retest_confirmed_at
            ? String(r.retest_confirmed_at)
            : null,
          failedAtIso: r.failed_at ? String(r.failed_at) : null,
          expiredAtIso,
          sessionsElapsed,
          sessionsRemaining,
          maxSessions,
          confirmationReason: rawConfirmationReason,
          retestReason: r.retest_reason ? String(r.retest_reason) : null,
          failureReason: r.failure_reason ? String(r.failure_reason) : null,
          expiryReason,
          updatedAtIso: didExpireOffline
            ? nowIso
            : String(r.updated_at ?? nowIso),
          version,
          breakoutVolumeRatio: parsedVol.breakoutVolumeRatio,
          breakoutVolumeConfirmed: parsedVol.breakoutVolumeConfirmed,
        };

        if (didExpireOffline) {
          pendingOfflineExpiries.push({
            record,
            expectedExistingVersion: prevVersion,
          });
        }

        if (cycleId && !cycleId.startsWith("WATCH-")) {
          stagedCycleIds.push(cycleId);
        }

        const isTerminalState =
          state === "RETEST_FAILED" ||
          state === "RETEST_EXPIRED" ||
          String(state) === "EXPIRED" ||
          String(state) === "OVEREXTENDED" ||
          String(state) === "ENTERED" ||
          String(state) === "CONSUMED" ||
          String(state) === "COMPLETED" ||
          String(state) === "INVALIDATED" ||
          Boolean(expiredAtIso) ||
          Boolean(record.failedAtIso);

        if (isTerminalState) {
          stagedHistory.push(record);
        } else {
          stagedActive.push({
            key: this.scopeKey(symbol, rowUserId),
            record,
          });
        }
        restoredCount += 1;
      }

      // Persist all offline-detected RETEST_EXPIRED transitions before committing hydration
      for (const item of pendingOfflineExpiries) {
        let persistRes = await this.persistRecordAsync(
          item.record,
          item.expectedExistingVersion
        );
        if (
          !persistRes.persisted &&
          persistRes.error !== "OPTIMISTIC_LOCK_CONFLICT"
        ) {
          // Single bounded retry on transient write error
          persistRes = await this.persistRecordAsync(
            item.record,
            item.expectedExistingVersion
          );
        }
        if (!persistRes.persisted) {
          const msg =
            persistRes.error ??
            "Failed to durably persist offline-expired lifecycle transition.";
          this.hydratedUsers.delete(userId ?? "GLOBAL");
          this.persistenceHealthy = false;
          this.persistenceError = msg;
          return { hydrated: false, restoredCount: 0, error: msg };
        }
      }

      for (const cid of stagedCycleIds) {
        this.seenCycleIds.add(cid);
      }
      // Clear stale in-memory active entries for the hydrated user scope before committing
      for (const [activeKey, activeRec] of Array.from(this.activeBySymbol.entries())) {
        const sameScope = userId ? activeRec.userId === userId : !activeRec.userId;
        if (sameScope) {
          this.activeBySymbol.delete(activeKey);
        }
      }
      for (const h of stagedHistory) {
        this.recordHistory(h);
      }
      // stagedActive is ordered updated_at DESC (newest first).
      // Never let a lower-priority row (e.g., stale BREAKOUT_WATCH) overwrite
      // an active RETEST_CONFIRMED or RETEST_PENDING cycle for the same symbol/user.
      const statePriority = (st: BreakoutRetestLifecycleState): number =>
        st === "RETEST_CONFIRMED" ? 3 : st === "RETEST_PENDING" ? 2 : 1;
      for (const a of stagedActive) {
        const current = this.activeBySymbol.get(a.key);
        if (
          !current ||
          statePriority(a.record.state) > statePriority(current.state)
        ) {
          this.activeBySymbol.set(a.key, a.record);
        }
      }

      this.hydratedUsers.add(userId ?? "GLOBAL");
      this.persistenceHealthy = true;
      this.persistenceError = null;
      return { hydrated: true, restoredCount, error: null };
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : "Failed to hydrate lifecycle rows";
      this.persistenceHealthy = false;
      this.persistenceError = msg;
      return { hydrated: false, restoredCount: 0, error: msg };
    }
  }

  /**
   * Fail-closed evaluation + durable persistence with per-user-symbol serialization.
   * When `requireDurablePersistence` is true and persistence is unavailable or
   * hydration failed, refuses to create new breakout cycles or emit unpersisted transitions.
   */
  public async evaluateAndPersistAsync(
    input: EvaluateBreakoutRetestInput,
    options?: { requireDurablePersistence?: boolean }
  ): Promise<{
    record: BreakoutRetestLifecycleRecord | null;
    persisted: boolean;
    blockedByPersistence: boolean;
    transitionedToRetestFailed: boolean;
    error: string | null;
  }> {
    const lockKey = this.scopeKey(input.symbol, input.userId);
    const prevLock = this.inFlightByKey.get(lockKey) ?? Promise.resolve();
    const task = prevLock
      .catch(() => undefined)
      .then(() => this.evaluateAndPersistSerializedAsync(input, options));
    this.inFlightByKey.set(lockKey, task);
    try {
      return await task;
    } finally {
      if (this.inFlightByKey.get(lockKey) === task) {
        this.inFlightByKey.delete(lockKey);
      }
    }
  }

  private async evaluateAndPersistSerializedAsync(
    input: EvaluateBreakoutRetestInput,
    options?: { requireDurablePersistence?: boolean }
  ): Promise<{
    record: BreakoutRetestLifecycleRecord | null;
    persisted: boolean;
    blockedByPersistence: boolean;
    transitionedToRetestFailed: boolean;
    error: string | null;
  }> {
    const requireDurable = options?.requireDurablePersistence === true;
    const sb = this.getSupabaseClient();
    if (requireDurable && (!sb || !this.persistenceHealthy || !input.userId)) {
      const msg =
        this.persistenceError ??
        (!input.userId
          ? "PERSISTENCE_UNAVAILABLE: Authenticated userId is required for durable lifecycle persistence."
          : "PERSISTENCE_UNAVAILABLE: Cannot create or mutate breakout lifecycle without durable storage.");
      return {
        record: null,
        persisted: false,
        blockedByPersistence: true,
        transitionedToRetestFailed: false,
        error: msg,
      };
    }

    const key = this.scopeKey(input.symbol, input.userId);
    const prevActive = this.activeBySymbol.get(key) ?? null;
    const prevHistoryLen = this.history.length;

    const record = this.evaluate(input);
    const isNewCycle = !prevActive || prevActive.cycleId !== record.cycleId;
    const persistRes = await this.persistRecordAsync(
      record,
      isNewCycle ? undefined : prevActive.version
    );
    if (requireDurable && !persistRes.persisted) {
      // Roll back in-memory mutation completely on durable write failure
      if (prevActive) {
        this.activeBySymbol.set(key, prevActive);
      } else {
        this.activeBySymbol.delete(key);
      }
      if (this.history.length > prevHistoryLen) {
        this.history.length = prevHistoryLen;
      }
      if (!prevActive || prevActive.cycleId !== record.cycleId) {
        this.seenCycleIds.delete(record.cycleId);
      }
      this.persistenceHealthy = false;
      this.persistenceError = persistRes.error;
      return {
        record: null,
        persisted: false,
        blockedByPersistence: true,
        transitionedToRetestFailed: false,
        error: persistRes.error ?? "PERSISTENCE_WRITE_FAILED",
      };
    }

    const transitionedToRetestFailed =
      Boolean(
        prevActive &&
          (prevActive.state === "RETEST_PENDING" ||
            prevActive.state === "RETEST_CONFIRMED")
      ) && record.state === "RETEST_FAILED";

    if (transitionedToRetestFailed && this.onRetestFailedHandler) {
      try {
        await this.onRetestFailedHandler(record);
      } catch {
        // Non-fatal: failure hook must never break lifecycle persistence
      }
    }

    return {
      record,
      persisted: persistRes.persisted,
      blockedByPersistence: false,
      transitionedToRetestFailed,
      error: persistRes.error,
    };
  }

  /**
   * Idempotent Supabase persistence hook with optimistic locking on version updates.
   */
  public async persistRecordAsync(
    record: BreakoutRetestLifecycleRecord,
    expectedExistingVersion?: number
  ): Promise<{ persisted: boolean; error: string | null }> {
    const sb = this.getSupabaseClient();
    if (!sb || !record.userId) {
      return { persisted: false, error: null };
    }
    try {
      const rowPayload = {
        cycle_id: record.cycleId,
        user_id: record.userId,
        symbol: record.symbol,
        direction: record.direction,
        state: record.state,
        breakout_level: record.breakoutLevel,
        retest_tolerance_inr: record.retestToleranceInr,
        breakout_confirmed_at: record.breakoutConfirmedAtIso,
        breakout_confirmed_session_date_ist:
          record.breakoutConfirmedSessionDateIst,
        retest_touched_at: record.retestTouchedAtIso,
        retest_confirmed_at: record.retestConfirmedAtIso,
        failed_at: record.failedAtIso,
        expired_at: record.expiredAtIso,
        sessions_elapsed: record.sessionsElapsed,
        sessions_remaining: record.sessionsRemaining,
        max_sessions: record.maxSessions,
        confirmation_reason: record.confirmationReason,
        retest_reason: record.retestReason,
        failure_reason: record.failureReason,
        expiry_reason: record.expiryReason,
        version: record.version,
        updated_at: record.updatedAtIso,
      };

      if (typeof expectedExistingVersion === "number") {
        const updateQuery = sb
          .from("ai_breakout_retest_lifecycles")
          .update(rowPayload)
          .eq("user_id", record.userId)
          .eq("cycle_id", record.cycleId)
          .eq("version", expectedExistingVersion);
        const { data: updatedRows, error: updateErr } =
          typeof (updateQuery as unknown as { select?: unknown }).select === "function"
            ? await (
                updateQuery as unknown as {
                  select: (cols: string) => PromiseLike<{
                    data: unknown[] | null;
                    error: { message: string } | null;
                  }>;
                }
              ).select("cycle_id")
            : await (updateQuery as unknown as PromiseLike<{
                data: unknown[] | null;
                error: { message: string } | null;
              }>);
        if (updateErr) {
          this.persistenceHealthy = false;
          this.persistenceError = updateErr.message;
          return { persisted: false, error: updateErr.message };
        }
        if (Array.isArray(updatedRows) && updatedRows.length === 0) {
          return { persisted: false, error: "OPTIMISTIC_LOCK_CONFLICT" };
        }
        this.persistenceHealthy = true;
        this.persistenceError = null;
        return { persisted: true, error: null };
      }

      const { error } = await sb
        .from("ai_breakout_retest_lifecycles")
        .upsert(rowPayload, { onConflict: "user_id,cycle_id" });
      if (error) {
        this.persistenceHealthy = false;
        this.persistenceError = error.message;
        return { persisted: false, error: error.message };
      }
      this.persistenceHealthy = true;
      this.persistenceError = null;
      return { persisted: true, error: null };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Persistence error";
      this.persistenceHealthy = false;
      this.persistenceError = msg;
      return {
        persisted: false,
        error: msg,
      };
    }
  }
}

export const breakoutRetestLifecycleManager =
  new BreakoutRetestLifecycleManager();

