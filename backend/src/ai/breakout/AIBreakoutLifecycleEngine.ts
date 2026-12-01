import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";

function isEngineSupabaseConfigured(): boolean {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || "";
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  return Boolean(url && key && !url.includes("placeholder"));
}

function getEngineSupabaseAdmin() {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || "";
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  return createClient(url, key, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

export const AI_BREAKOUT_AUTO_PAPER_ENABLED_DEFAULT = false as const;
export const AI_BREAKOUT_PAPER_IDENTITY_LABEL = "AI BREAKOUT PAPER" as const;

/**
 * 10-stage state machine for AI Breakout stock setups and automated paper trades.
 */
export type AIBreakoutLifecycleStage =
  | "QUALIFIED"
  | "SETUP_FORMING"
  | "BREAKOUT_WATCH"
  | "BREAKOUT_CONFIRMED"
  | "PAPER_TRADE_PENDING"
  | "PAPER_TRADE_ACTIVE"
  | "TARGET_HIT"
  | "STOP_LOSS_HIT"
  | "SETUP_INVALIDATED"
  | "EXPIRED";

export type AIBreakoutRejectionReasonCode =
  | "INVALID_CONSOLIDATION"
  | "INCOMPLETE_CANDLE"
  | "INSUFFICIENT_VOLUME"
  | "STALE_DATA"
  | "MISSING_STRUCTURE"
  | "UNVERIFIED_DATA"
  | "MARKET_REGIME_BLOCK"
  | "EXCESSIVE_RISK_DISTANCE"
  | "BREAKOUT_NOT_CONFIRMED";

export type AIMarketRegimeInput =
  | "BULLISH"
  | "NEUTRAL"
  | "RANGE"
  | "BEARISH"
  | "STRONGLY_BEARISH"
  | "HIGH_VOLATILITY"
  | "EVENT_RISK"
  | "UNKNOWN";

export const ACTIVE_WATCHLIST_STAGES: ReadonlySet<AIBreakoutLifecycleStage> = new Set([
  "QUALIFIED",
  "SETUP_FORMING",
  "BREAKOUT_WATCH",
  "BREAKOUT_CONFIRMED",
  "PAPER_TRADE_PENDING",
]);

export const TERMINAL_STAGES: ReadonlySet<AIBreakoutLifecycleStage> = new Set([
  "TARGET_HIT",
  "STOP_LOSS_HIT",
  "SETUP_INVALIDATED",
  "EXPIRED",
]);

export interface AIBreakoutPaperConfig {
  configId: string;
  autoPaperEnabled: boolean;
  approvalLocked: boolean;
  paperOnlyConfirmed: boolean;
  liveTradingEnabled: false;
  brokerExecutionEnabled: false;
  paperCapitalPerTradeInr: number;
  maxRiskPerTradePct: number;
  minRiskRewardRatio: number;
  updatedAt: string;
  updatedBy: string;
}

export interface AIBreakoutCandleInput {
  timestampIso: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  avgVolume20?: number | null;
  isComplete: boolean;
  atr?: number | null;
}

export interface AIBreakoutEligibilityInput {
  symbol: string;
  companyName: string;
  exchange?: string;
  sector?: string | null;
  industry?: string | null;
  aiConvictionScore: number | null;
  verificationStatus: "VERIFIED" | "PARTIAL" | "UNVERIFIED" | "MISSING";
  freshnessStatus: "FRESH" | "STALE" | "UNKNOWN";
  missingCriticalFields?: string[];
  conflictingFields?: string[];
  staleWarnings?: string[];
  currentPrice: number | null;
  marketCapCr?: number | null;
  avgDailyTurnoverCr?: number | null;
  supportZoneLow?: number | null;
  supportZoneHigh?: number | null;
  consolidationLow?: number | null;
  consolidationHigh?: number | null;
  consolidationRangePct?: number | null;
  consolidationBars4h?: number | null;
  consolidationTier?: string | null;
  breakoutTriggerPrice?: number | null;
  resistanceLevels?: number[];
  atr?: number | null;
  volumeRatio?: number | null;
  volumeConfirmed?: boolean;
  latestCandle?: AIBreakoutCandleInput | null;
  manualStopLoss?: number | null;
  setupMaxAgeHours?: number;
  evaluatedAtIso?: string;
  marketRegime?: AIMarketRegimeInput | null;
  requireMarketRegime?: boolean;
  maxAllowedRiskDistancePct?: number;
}

export interface AIBreakoutEligibilityVerdict {
  eligible: boolean;
  reasons: string[];
  blockingReasons: string[];
  rejectionReasonCode?: AIBreakoutRejectionReasonCode | null;
}

export interface AIBreakoutTargetCalculation {
  targetPrice: number;
  targetRationale: string;
  rewardFromEntryInr: number;
  rewardFromEntryPct: number;
  riskRewardRatio: number;
  targetConfidence: "HIGH" | "MODERATE" | "CONSERVATIVE";
  recalculatedAtIso: string;
  components: {
    boxProjectionTarget: number | null;
    atrProjectionTarget: number | null;
    resistanceTarget: number | null;
    minRrTarget: number;
  };
}

export interface AIBreakoutStopLossChangeRecord {
  changeId: string;
  setupId: string | null;
  tradeId: string | null;
  symbol: string;
  previousSl: number | null;
  newSl: number;
  entryPrice: number;
  currentPrice: number;
  quantity: number;
  newRiskAmountInr: number;
  newRiskPct: number;
  newRiskRewardRatio: number;
  changedBy: string;
  reason: string;
  changedAt: string;
}

export interface AIBreakoutTargetChangeRecord {
  changeId: string;
  setupId: string | null;
  tradeId: string | null;
  symbol: string;
  previousTp: number | null;
  newTp: number;
  entryPrice: number;
  rationale: string;
  confidence: "HIGH" | "MODERATE" | "CONSERVATIVE";
  newRewardAmountInr: number;
  newRiskRewardRatio: number;
  recalculatedAt: string;
}

export interface AIBreakoutStateTransitionRecord {
  transitionId: string;
  setupId: string;
  symbol: string;
  fromStage: AIBreakoutLifecycleStage | null;
  toStage: AIBreakoutLifecycleStage;
  reason: string;
  candleTimestamp: string | null;
  snapshot: Record<string, unknown>;
  transitionedAt: string;
}

export interface AIBreakoutSetupRecord {
  setupId: string;
  idempotencyKey: string;
  symbol: string;
  companyName: string;
  exchange: string;
  sector: string | null;
  industry: string | null;
  aiConvictionScore: number;
  stage: AIBreakoutLifecycleStage;
  currentPrice: number;
  supportZoneLow: number | null;
  supportZoneHigh: number | null;
  consolidationLow: number | null;
  consolidationHigh: number | null;
  breakoutTriggerPrice: number | null;
  invalidationPrice: number | null;
  breakoutConfirmed: boolean;
  confirmationCandleTimestamp: string | null;
  confirmationCandleCompleted: boolean;
  volumeConfirmed: boolean;
  volumeRatio: number | null;
  volumeEvidence: string | null;
  entryPrice: number | null;
  suggestedStopLoss: number | null;
  manualStopLoss: number | null;
  manualStopLossApproved: boolean;
  aiTargetPrice: number | null;
  aiTargetRationale: string | null;
  aiTargetConfidence: "HIGH" | "MODERATE" | "CONSERVATIVE" | null;
  aiTargetRecalculatedAt: string | null;
  estimatedQuantity: number | null;
  estimatedRiskInr: number | null;
  estimatedRiskPct: number | null;
  estimatedRewardInr: number | null;
  estimatedRiskReward: number | null;
  expectedDurationDays: string;
  invalidationConditions: string[];
  verificationStatus: "VERIFIED" | "PARTIAL" | "UNVERIFIED" | "MISSING";
  freshnessStatus: "FRESH" | "STALE" | "UNKNOWN";
  activePaperTradeId: string | null;
  invalidationReason: string | null;
  rejectionReason?: AIBreakoutRejectionReasonCode | null;
  removedFromWatchlist: boolean;
  setupSnapshot: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface AIBreakoutPaperTradeRecord {
  tradeId: string;
  idempotencyKey: string;
  setupId: string;
  label: typeof AI_BREAKOUT_PAPER_IDENTITY_LABEL;
  strategyName: string;
  symbol: string;
  companyName: string;
  exchange: string;
  side: "LONG";
  aiConvictionScore: number;
  entryPrice: number;
  currentPrice: number;
  exitPrice: number | null;
  quantity: number;
  allocatedCapitalInr: number;
  suggestedStopLoss: number;
  manualStopLoss: number;
  aiTargetPrice: number;
  aiTargetRationale: string;
  aiTargetConfidence: "HIGH" | "MODERATE" | "CONSERVATIVE";
  aiTargetRecalculatedAt: string;
  riskAmountInr: number;
  riskPct: number;
  rewardAmountInr: number;
  rewardPct: number;
  riskRewardRatio: number;
  expectedDuration: string;
  invalidationConditions: string[];
  unrealizedPnlInr: number;
  unrealizedPnlPct: number;
  realizedPnlInr: number | null;
  realizedPnlPct: number | null;
  status: "OPEN" | "CLOSED";
  lifecycleOutcome: "PAPER_TRADE_ACTIVE" | "TARGET_HIT" | "STOP_LOSS_HIT" | "MANUAL_CLOSE" | "EXPIRED";
  openedAt: string;
  closedAt: string | null;
  exitReason: string | null;
  setupSnapshot: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface AIBreakoutAuditLogRecord {
  eventId: string;
  setupId: string | null;
  tradeId: string | null;
  symbol: string | null;
  eventType: string;
  actor: string;
  detail: string;
  payload: Record<string, unknown>;
  createdAt: string;
}

export interface AIBreakoutPersistentState {
  config: AIBreakoutPaperConfig;
  setups: AIBreakoutSetupRecord[];
  transitions: AIBreakoutStateTransitionRecord[];
  trades: AIBreakoutPaperTradeRecord[];
  slHistory: AIBreakoutStopLossChangeRecord[];
  tpHistory: AIBreakoutTargetChangeRecord[];
  auditLogs: AIBreakoutAuditLogRecord[];
}

export interface AIBreakoutStore {
  loadState(): Promise<AIBreakoutPersistentState>;
  saveState(state: AIBreakoutPersistentState): Promise<void>;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function createDefaultAIBreakoutConfig(nowIso = new Date().toISOString()): AIBreakoutPaperConfig {
  return {
    configId: "AI_BREAKOUT_PAPER_GLOBAL",
    autoPaperEnabled: AI_BREAKOUT_AUTO_PAPER_ENABLED_DEFAULT,
    approvalLocked: true,
    paperOnlyConfirmed: false,
    liveTradingEnabled: false,
    brokerExecutionEnabled: false,
    paperCapitalPerTradeInr: 100_000,
    maxRiskPerTradePct: 1.5,
    minRiskRewardRatio: 1.8,
    updatedAt: nowIso,
    updatedBy: "SYSTEM_DEFAULT_OFF",
  };
}

/**
 * Durable file + optional Supabase store so backend state survives server restarts
 * even when remote Supabase tables have not been migrated yet.
 */
export class DurableAIBreakoutStore implements AIBreakoutStore {
  private readonly filePath: string;
  private memoryState: AIBreakoutPersistentState | null = null;

  constructor(options?: { filePath?: string }) {
    this.filePath =
      options?.filePath ??
      path.resolve(process.cwd(), "data/research/ai_breakout_paper_ledger_state.json");
  }

  public async loadState(): Promise<AIBreakoutPersistentState> {
    if (this.memoryState) {
      return structuredClone(this.memoryState);
    }

    try {
      if (fs.existsSync(this.filePath)) {
        const raw = fs.readFileSync(this.filePath, "utf8");
        const parsed = JSON.parse(raw) as Partial<AIBreakoutPersistentState>;
        const state: AIBreakoutPersistentState = {
          config: {
            ...createDefaultAIBreakoutConfig(),
            ...(parsed.config ?? {}),
            liveTradingEnabled: false,
            brokerExecutionEnabled: false,
          },
          setups: Array.isArray(parsed.setups) ? parsed.setups : [],
          transitions: Array.isArray(parsed.transitions) ? parsed.transitions : [],
          trades: Array.isArray(parsed.trades) ? parsed.trades : [],
          slHistory: Array.isArray(parsed.slHistory) ? parsed.slHistory : [],
          tpHistory: Array.isArray(parsed.tpHistory) ? parsed.tpHistory : [],
          auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : [],
        };
        this.memoryState = state;
        return structuredClone(state);
      }
    } catch {
      // Fall back to clean default state
    }

    const initial: AIBreakoutPersistentState = {
      config: createDefaultAIBreakoutConfig(),
      setups: [],
      transitions: [],
      trades: [],
      slHistory: [],
      tpHistory: [],
      auditLogs: [],
    };
    this.memoryState = initial;
    return structuredClone(initial);
  }

  public async saveState(state: AIBreakoutPersistentState): Promise<void> {
    const safeState: AIBreakoutPersistentState = {
      ...structuredClone(state),
      config: {
        ...state.config,
        liveTradingEnabled: false,
        brokerExecutionEnabled: false,
      },
    };
    this.memoryState = safeState;

    try {
      const dir = path.dirname(this.filePath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      fs.writeFileSync(this.filePath, JSON.stringify(safeState, null, 2), "utf8");
    } catch {
      // Non-fatal in read-only test containers; memoryState still holds authoritative data
    }

    if (isEngineSupabaseConfigured()) {
      try {
        const sb = getEngineSupabaseAdmin();
        await (sb as any)
          .from("ai_breakout_paper_config")
          .upsert(
            {
              config_id: safeState.config.configId,
              auto_paper_enabled: safeState.config.autoPaperEnabled,
              approval_locked: safeState.config.approvalLocked,
              live_trading_enabled: false,
              broker_execution_enabled: false,
              paper_capital_per_trade_inr: safeState.config.paperCapitalPerTradeInr,
              max_risk_per_trade_pct: safeState.config.maxRiskPerTradePct,
              min_risk_reward_ratio: safeState.config.minRiskRewardRatio,
              updated_at: safeState.config.updatedAt,
              updated_by: safeState.config.updatedBy,
            },
            { onConflict: "config_id" }
          );
      } catch {
        // Ignore if remote migration not yet applied
      }
    }
  }
}

export class InMemoryAIBreakoutStore implements AIBreakoutStore {
  private state: AIBreakoutPersistentState = {
    config: createDefaultAIBreakoutConfig(),
    setups: [],
    transitions: [],
    trades: [],
    slHistory: [],
    tpHistory: [],
    auditLogs: [],
  };

  public async loadState(): Promise<AIBreakoutPersistentState> {
    return structuredClone(this.state);
  }

  public async saveState(state: AIBreakoutPersistentState): Promise<void> {
    this.state = {
      ...structuredClone(state),
      config: {
        ...state.config,
        liveTradingEnabled: false,
        brokerExecutionEnabled: false,
      },
    };
  }
}

/**
 * Evaluates whether a stock qualifies for the AI Breakout 85+ Pipeline.
 * 85+ is only the eligibility filter — never an automatic entry signal.
 */
export function evaluateStockEligibilityForAIBreakout(
  input: AIBreakoutEligibilityInput,
  existingOpenTradeSymbols: ReadonlySet<string> = new Set(),
  minRiskRewardRatio = 1.5
): AIBreakoutEligibilityVerdict {
  const reasons: string[] = [];
  const blockingReasons: string[] = [];
  let rejectionReasonCode: AIBreakoutRejectionReasonCode | null = null;
  const setReject = (code: AIBreakoutRejectionReasonCode) => {
    if (!rejectionReasonCode) {
      rejectionReasonCode = code;
    }
  };
  const sym = (input.symbol || "").trim().toUpperCase();

  if (!sym) {
    blockingReasons.push("INVALID_SYMBOL");
    setReject("MISSING_STRUCTURE");
  }

  // 1. Consolidation validity gate (if explicit consolidation tier or range is provided)
  if (input.consolidationTier === "NONE") {
    blockingReasons.push(
      `INVALID_CONSOLIDATION: consolidationTier is NONE (range ${input.consolidationRangePct ?? "N/A"}%)`
    );
    setReject("INVALID_CONSOLIDATION");
  } else if (
    input.consolidationRangePct !== undefined &&
    input.consolidationRangePct !== null &&
    input.consolidationRangePct > 9.5
  ) {
    blockingReasons.push(
      `INVALID_CONSOLIDATION: consolidation range ${input.consolidationRangePct}% exceeds maximum allowed 9.5%`
    );
    setReject("INVALID_CONSOLIDATION");
  }

  // 2. Market regime gate
  if (
    input.marketRegime === "BEARISH" ||
    input.marketRegime === "STRONGLY_BEARISH" ||
    input.marketRegime === "EVENT_RISK" ||
    input.marketRegime === "HIGH_VOLATILITY"
  ) {
    blockingReasons.push(
      `MARKET_REGIME_BLOCK: bullish breakout blocked during ${input.marketRegime} market regime`
    );
    setReject("MARKET_REGIME_BLOCK");
  } else if (
    input.requireMarketRegime &&
    (!input.marketRegime || input.marketRegime === "UNKNOWN")
  ) {
    blockingReasons.push("UNVERIFIED_DATA: market regime is missing or UNKNOWN");
    setReject("UNVERIFIED_DATA");
  }

  // 3. Data freshness & verification
  if (input.freshnessStatus === "STALE") {
    blockingReasons.push("STALE_EVIDENCE: data freshness is STALE");
    blockingReasons.push("STALE_DATA: data freshness is STALE");
    setReject("STALE_DATA");
  }

  if (input.verificationStatus === "MISSING" || input.verificationStatus === "UNVERIFIED") {
    blockingReasons.push(`UNVERIFIED_DATA: INSUFFICIENT_VERIFICATION: verificationStatus is ${input.verificationStatus}`);
    setReject("UNVERIFIED_DATA");
  } else {
    reasons.push(`Verification status ${input.verificationStatus}`);
  }

  if (input.missingCriticalFields && input.missingCriticalFields.length > 0) {
    blockingReasons.push(
      `MISSING_CRITICAL_DATA: ${input.missingCriticalFields.join(", ")}`
    );
    setReject("UNVERIFIED_DATA");
  }

  if (input.conflictingFields && input.conflictingFields.length > 0) {
    blockingReasons.push(
      `CONFLICTING_DATA: ${input.conflictingFields.join(", ")}`
    );
    setReject("UNVERIFIED_DATA");
  }

  // 4. AI Conviction >= 85/100
  if (
    input.aiConvictionScore === null ||
    !Number.isFinite(input.aiConvictionScore) ||
    input.aiConvictionScore < 85
  ) {
    blockingReasons.push(
      `CONVICTION_BELOW_85: score is ${input.aiConvictionScore ?? "null"} (minimum 85 required)`
    );
    setReject("BREAKOUT_NOT_CONFIRMED");
  } else {
    reasons.push(`AI Conviction ${input.aiConvictionScore}/100 >= 85 threshold`);
  }

  // 5. Valid market structure & current price
  if (
    input.currentPrice === null ||
    !Number.isFinite(input.currentPrice) ||
    input.currentPrice <= 0
  ) {
    blockingReasons.push("MISSING_CURRENT_PRICE");
    setReject("MISSING_STRUCTURE");
  }

  const hasValidConsolidation =
    input.consolidationLow !== null &&
    input.consolidationLow !== undefined &&
    input.consolidationHigh !== null &&
    input.consolidationHigh !== undefined &&
    input.consolidationHigh > input.consolidationLow &&
    input.consolidationLow > 0;

  const hasValidSupportOrTrigger =
    (input.supportZoneLow !== null &&
      input.supportZoneLow !== undefined &&
      input.supportZoneLow > 0) ||
    (input.breakoutTriggerPrice !== null &&
      input.breakoutTriggerPrice !== undefined &&
      input.breakoutTriggerPrice > 0);

  if (!hasValidConsolidation && !hasValidSupportOrTrigger) {
    blockingReasons.push("MISSING_STRUCTURE: INVALID_MARKET_STRUCTURE: missing consolidation range and support/trigger levels");
    setReject("MISSING_STRUCTURE");
  } else {
    reasons.push("Valid market structure levels present");
  }

  // 6. Valid liquidity conditions
  if (
    input.marketCapCr !== undefined &&
    input.marketCapCr !== null &&
    input.marketCapCr < 100
  ) {
    blockingReasons.push(`INSUFFICIENT_LIQUIDITY: marketCapCr ${input.marketCapCr} < 100 Cr`);
    setReject("UNVERIFIED_DATA");
  }
  if (
    input.avgDailyTurnoverCr !== undefined &&
    input.avgDailyTurnoverCr !== null &&
    input.avgDailyTurnoverCr < 0.25
  ) {
    blockingReasons.push(
      `INSUFFICIENT_TURNOVER: avgDailyTurnoverCr ${input.avgDailyTurnoverCr} < 0.25 Cr`
    );
    setReject("UNVERIFIED_DATA");
  }

  // 7. No already-active duplicate position
  if (existingOpenTradeSymbols.has(sym)) {
    blockingReasons.push(`DUPLICATE_ACTIVE_POSITION: ${sym} already has an active paper position`);
    setReject("BREAKOUT_NOT_CONFIRMED");
  }

  // 8. Acceptable Risk Distance & Risk/Reward when structural levels are known
  const refEntry =
    input.breakoutTriggerPrice ??
    input.consolidationHigh ??
    input.currentPrice ??
    0;
  const refSl =
    input.manualStopLoss ??
    input.supportZoneLow ??
    input.consolidationLow ??
    (refEntry > 0 ? round2(refEntry * 0.965) : 0);

  const maxAllowedRiskDistancePct = input.maxAllowedRiskDistancePct ?? 12.0;
  if (refEntry > 0 && refSl > 0 && refSl < refEntry) {
    const riskDistancePct = round2(((refEntry - refSl) / refEntry) * 100);
    if (riskDistancePct > maxAllowedRiskDistancePct) {
      blockingReasons.push(
        `EXCESSIVE_RISK_DISTANCE: risk distance ${riskDistancePct}% exceeds maximum allowed ${maxAllowedRiskDistancePct}%`
      );
      setReject("EXCESSIVE_RISK_DISTANCE");
    }

    const tpCalc = calculateAITargetPrice({
      entryPrice: refEntry,
      stopLossPrice: refSl,
      consolidationLow: input.consolidationLow ?? null,
      consolidationHigh: input.consolidationHigh ?? null,
      supportZoneLow: input.supportZoneLow ?? null,
      resistanceLevels: input.resistanceLevels ?? [],
      atr: input.atr ?? null,
      minRiskRewardRatio,
    });
    if (tpCalc.riskRewardRatio < minRiskRewardRatio) {
      blockingReasons.push(
        `UNACCEPTABLE_RISK_REWARD: R:R ${tpCalc.riskRewardRatio} < ${minRiskRewardRatio}`
      );
      setReject("EXCESSIVE_RISK_DISTANCE");
    }
  }

  return {
    eligible: blockingReasons.length === 0,
    reasons,
    blockingReasons,
    rejectionReasonCode,
  };
}

/**
 * Calculates AI Target Price (TP) from actual technical structure:
 * - Consolidation box range projection (measured move: breakout + box height * 1.5)
 * - ATR / volatility expansion projection (entry + 3 * ATR)
 * - Next structural resistance level above entry
 * - Risk/reward alignment against structural or manual stop loss
 */
export function calculateAITargetPrice(params: {
  entryPrice: number;
  stopLossPrice: number;
  consolidationLow?: number | null;
  consolidationHigh?: number | null;
  supportZoneLow?: number | null;
  resistanceLevels?: number[];
  atr?: number | null;
  minRiskRewardRatio?: number;
  nowIso?: string;
}): AIBreakoutTargetCalculation {
  const entry = round2(params.entryPrice);
  const sl = round2(params.stopLossPrice);
  const riskPerShare = Math.max(0.05, round2(entry - sl));
  const minRr = params.minRiskRewardRatio ?? 1.8;
  const nowIso = params.nowIso ?? new Date().toISOString();

  // 1. Box range measured move projection
  let boxProjectionTarget: number | null = null;
  if (
    params.consolidationHigh !== null &&
    params.consolidationHigh !== undefined &&
    params.consolidationLow !== null &&
    params.consolidationLow !== undefined &&
    params.consolidationHigh > params.consolidationLow
  ) {
    const boxHeight = params.consolidationHigh - params.consolidationLow;
    boxProjectionTarget = round2(entry + Math.max(boxHeight * 1.5, riskPerShare * minRr));
  }

  // 2. ATR / volatility projection
  let atrProjectionTarget: number | null = null;
  if (params.atr !== null && params.atr !== undefined && params.atr > 0) {
    atrProjectionTarget = round2(entry + Math.max(params.atr * 3, riskPerShare * minRr));
  }

  // 3. Structural resistance target above entry
  const validResistances = (params.resistanceLevels ?? [])
    .filter((r) => Number.isFinite(r) && r > entry + riskPerShare * 1.2)
    .sort((a, b) => a - b);
  const resistanceTarget = validResistances.length > 0 ? round2(validResistances[0]) : null;

  // 4. Risk-reward floor target (2.0R default structural projection)
  const minRrTarget = round2(entry + riskPerShare * Math.max(2.0, minRr));

  const candidateTargets = [
    resistanceTarget,
    boxProjectionTarget,
    atrProjectionTarget,
  ].filter((v): v is number => v !== null && Number.isFinite(v) && v > entry);

  let chosenTarget = minRrTarget;
  const rationaleParts: string[] = [];

  if (candidateTargets.length > 0) {
    const avgStructural =
      candidateTargets.reduce((sum, v) => sum + v, 0) / candidateTargets.length;
    chosenTarget = round2(Math.max(avgStructural, entry + riskPerShare * minRr));
  }

  if (boxProjectionTarget !== null) {
    rationaleParts.push(
      `Consolidation range measured-move projection (₹${boxProjectionTarget.toFixed(2)})`
    );
  }
  if (atrProjectionTarget !== null) {
    rationaleParts.push(
      `3x ATR volatility expansion projection (₹${atrProjectionTarget.toFixed(2)})`
    );
  }
  if (resistanceTarget !== null) {
    rationaleParts.push(
      `Next overhead structural resistance (₹${resistanceTarget.toFixed(2)})`
    );
  }
  if (rationaleParts.length === 0) {
    rationaleParts.push(
      `Structural 2.0R risk-reward expansion above breakout trigger (₹${minRrTarget.toFixed(2)})`
    );
  }

  const rewardFromEntryInr = round2(chosenTarget - entry);
  const rewardFromEntryPct = round2((rewardFromEntryInr / entry) * 100);
  const riskRewardRatio = round2(rewardFromEntryInr / riskPerShare);

  const targetConfidence: AIBreakoutTargetCalculation["targetConfidence"] =
    boxProjectionTarget !== null && (resistanceTarget !== null || atrProjectionTarget !== null)
      ? "HIGH"
      : boxProjectionTarget !== null || resistanceTarget !== null
      ? "MODERATE"
      : "CONSERVATIVE";

  return {
    targetPrice: chosenTarget,
    targetRationale: `${rationaleParts.join(" + ")} → R:R 1:${riskRewardRatio}`,
    rewardFromEntryInr,
    rewardFromEntryPct,
    riskRewardRatio,
    targetConfidence,
    recalculatedAtIso: nowIso,
    components: {
      boxProjectionTarget,
      atrProjectionTarget,
      resistanceTarget,
      minRrTarget,
    },
  };
}

/**
 * Validates a user-entered manual Stop Loss for a LONG position:
 * - Must be a finite positive number
 * - Must be strictly below entryPrice
 * - If position is already active, must be strictly below currentMarketPrice
 * - Cannot widen risk on an active paper trade unless `allowWidenOnActive` is explicitly true from user input
 */
export function validateManualStopLoss(params: {
  manualStopLoss: number | null | undefined;
  entryPrice: number;
  currentPrice: number;
  previousStopLoss?: number | null;
  isActiveTrade?: boolean;
  explicitUserWidenConfirmed?: boolean;
}): { valid: boolean; error: string | null } {
  const sl = params.manualStopLoss;
  if (sl === null || sl === undefined || !Number.isFinite(sl) || sl <= 0) {
    return { valid: false, error: "Manual Stop Loss is required and must be greater than 0." };
  }
  if (sl >= params.entryPrice) {
    return {
      valid: false,
      error: `For LONG positions, Stop Loss (₹${sl.toFixed(2)}) must be strictly below Entry Price (₹${params.entryPrice.toFixed(2)}).`,
    };
  }
  if (params.isActiveTrade && params.currentPrice > 0 && sl >= params.currentPrice) {
    return {
      valid: false,
      error: `Stop Loss (₹${sl.toFixed(2)}) must be below Current Market Price (₹${params.currentPrice.toFixed(2)}).`,
    };
  }
  if (
    params.isActiveTrade &&
    params.previousStopLoss !== null &&
    params.previousStopLoss !== undefined &&
    sl < params.previousStopLoss &&
    !params.explicitUserWidenConfirmed
  ) {
    return {
      valid: false,
      error: `Stop Loss cannot be moved farther away (from ₹${params.previousStopLoss.toFixed(2)} to ₹${sl.toFixed(2)}) without explicit user confirmation.`,
    };
  }
  return { valid: true, error: null };
}

export class AIBreakoutLifecycleEngine {
  private readonly store: AIBreakoutStore;
  private recoveredOnStartup = false;

  constructor(params?: { store?: AIBreakoutStore }) {
    this.store = params?.store ?? new DurableAIBreakoutStore();
  }

  /**
   * Safety invariant check: live trading and broker order submission are permanently impossible.
   */
  public assertPaperOnlySafety(state: AIBreakoutPersistentState): void {
    if (
      state.config.liveTradingEnabled !== false ||
      state.config.brokerExecutionEnabled !== false
    ) {
      throw new Error(
        "CRITICAL SAFETY VIOLATION: AI Breakout Engine is strictly paper-only. Live broker execution is permanently prohibited."
      );
    }
  }

  /**
   * Restores persisted setups and open paper trades after a server restart without duplicating entries.
   */
  public async recoverStateOnRestart(): Promise<{
    recoveredSetupsCount: number;
    recoveredOpenTradesCount: number;
  }> {
    const state = await this.store.loadState();
    this.assertPaperOnlySafety(state);

    // Ensure every OPEN paper trade has its corresponding setup marked PAPER_TRADE_ACTIVE & removedFromWatchlist=true
    const openBySymbol = new Map<string, AIBreakoutPaperTradeRecord>();
    for (const tr of state.trades) {
      if (tr.status === "OPEN") {
        openBySymbol.set(tr.symbol.toUpperCase(), tr);
      }
    }

    for (const setup of state.setups) {
      const openTrade = openBySymbol.get(setup.symbol.toUpperCase());
      if (openTrade && setup.setupId === openTrade.setupId) {
        setup.stage = "PAPER_TRADE_ACTIVE";
        setup.activePaperTradeId = openTrade.tradeId;
        setup.removedFromWatchlist = true;
      }
    }

    if (!this.recoveredOnStartup) {
      this.recoveredOnStartup = true;
      state.auditLogs.unshift({
        eventId: crypto.randomUUID(),
        setupId: null,
        tradeId: null,
        symbol: null,
        eventType: "RESTART_RECOVERY_VERIFIED",
        actor: "SYSTEM",
        detail: `Recovered ${state.setups.length} setup(s) and ${openBySymbol.size} open AI BREAKOUT PAPER position(s) with zero duplicate entries.`,
        payload: {
          recoveredSetupsCount: state.setups.length,
          recoveredOpenTradesCount: openBySymbol.size,
        },
        createdAt: new Date().toISOString(),
      });
      await this.store.saveState(state);
    }

    return {
      recoveredSetupsCount: state.setups.length,
      recoveredOpenTradesCount: openBySymbol.size,
    };
  }

  public async getFullPipelineState(): Promise<AIBreakoutPersistentState> {
    const state = await this.store.loadState();
    this.assertPaperOnlySafety(state);
    return state;
  }

  /**
   * Updates paper automation controls.
   * By default `autoPaperEnabled=false` and `approvalLocked=true`.
   * Enabling requires `unlockApproval: true` AND `paperOnlyConfirmation: true`.
   */
  public async setPaperAutomationConfig(params: {
    autoPaperEnabled: boolean;
    unlockApproval?: boolean;
    paperOnlyConfirmation?: boolean;
    actor: string;
  }): Promise<AIBreakoutPaperConfig> {
    const state = await this.store.loadState();
    this.assertPaperOnlySafety(state);

    if (params.autoPaperEnabled) {
      if (!params.unlockApproval || !params.paperOnlyConfirmation) {
        throw new Error(
          "Enabling AI Breakout Paper Automation requires explicit approval unlock and paper-only confirmation."
        );
      }
      state.config.approvalLocked = false;
      state.config.paperOnlyConfirmed = true;
      state.config.autoPaperEnabled = true;
    } else {
      state.config.autoPaperEnabled = false;
      if (params.unlockApproval === false) {
        state.config.approvalLocked = true;
      }
    }

    state.config.liveTradingEnabled = false;
    state.config.brokerExecutionEnabled = false;
    state.config.updatedAt = new Date().toISOString();
    state.config.updatedBy = params.actor;

    state.auditLogs.unshift({
      eventId: crypto.randomUUID(),
      setupId: null,
      tradeId: null,
      symbol: null,
      eventType: params.autoPaperEnabled
        ? "PAPER_AUTOMATION_ENABLED"
        : "PAPER_AUTOMATION_DISABLED",
      actor: params.actor,
      detail: `AI Breakout Paper Automation set to ${params.autoPaperEnabled ? "ON" : "OFF"} (LIVE_TRADING=false, BROKER_EXECUTION=false).`,
      payload: {
        autoPaperEnabled: state.config.autoPaperEnabled,
        approvalLocked: state.config.approvalLocked,
        paperOnlyConfirmed: state.config.paperOnlyConfirmed,
      },
      createdAt: state.config.updatedAt,
    });

    await this.store.saveState(state);
    return state.config;
  }

  /**
   * Evaluates or updates a stock candidate in the unified AI Breakout Lifecycle state machine.
   * Never fabricates high-conviction stocks; rejects < 85 or stale/missing evidence.
   * Updates existing symbol setup in-place so the same stock never appears as duplicate rows across lifecycle stages.
   */
  public async evaluateAndAdvanceCandidate(
    input: AIBreakoutEligibilityInput
  ): Promise<{
    eligible: boolean;
    verdict: AIBreakoutEligibilityVerdict;
    setup: AIBreakoutSetupRecord | null;
    paperTrade: AIBreakoutPaperTradeRecord | null;
  }> {
    const state = await this.store.loadState();
    this.assertPaperOnlySafety(state);

    const sym = input.symbol.trim().toUpperCase();
    const nowIso = input.evaluatedAtIso ?? new Date().toISOString();

    const openTradeSymbols = new Set(
      state.trades
        .filter((t) => t.status === "OPEN")
        .map((t) => t.symbol.toUpperCase())
    );

    // Find any existing active (non-terminal) setup for this symbol
    let existingSetup =
      state.setups.find(
        (s) => s.symbol.toUpperCase() === sym && !TERMINAL_STAGES.has(s.stage)
      ) ?? null;

    // If an active paper trade already exists for this symbol, do not create a duplicate setup
    if (openTradeSymbols.has(sym)) {
      const activeTrade =
        state.trades.find(
          (t) => t.status === "OPEN" && t.symbol.toUpperCase() === sym
        ) ?? null;
      if (existingSetup && activeTrade) {
        return {
          eligible: false,
          verdict: {
            eligible: false,
            reasons: [],
            blockingReasons: [`DUPLICATE_ACTIVE_POSITION: ${sym} already has open paper trade ${activeTrade.tradeId}`],
          },
          setup: existingSetup,
          paperTrade: activeTrade,
        };
      }
    }

    const verdict = evaluateStockEligibilityForAIBreakout(
      input,
      openTradeSymbols,
      state.config.minRiskRewardRatio
    );

    if (!verdict.eligible) {
      // If an existing pre-trade setup now has stale/invalid data or invalidated price, transition it cleanly
      if (existingSetup && ACTIVE_WATCHLIST_STAGES.has(existingSetup.stage)) {
        const prevStage = existingSetup.stage;
        existingSetup.stage = "SETUP_INVALIDATED";
        existingSetup.invalidationReason = verdict.blockingReasons.join("; ");
        existingSetup.updatedAt = nowIso;
        this.recordTransition(state, {
          setupId: existingSetup.setupId,
          symbol: sym,
          fromStage: prevStage,
          toStage: "SETUP_INVALIDATED",
          reason: existingSetup.invalidationReason,
          candleTimestamp: input.latestCandle?.timestampIso ?? null,
          snapshot: { blockingReasons: verdict.blockingReasons },
          nowIso,
        });
        await this.store.saveState(state);
      }
      return {
        eligible: false,
        verdict,
        setup: existingSetup,
        paperTrade: null,
      };
    }

    const currentPrice = round2(input.currentPrice!);
    const consLow =
      input.consolidationLow !== null && input.consolidationLow !== undefined
        ? round2(input.consolidationLow)
        : null;
    const consHigh =
      input.consolidationHigh !== null && input.consolidationHigh !== undefined
        ? round2(input.consolidationHigh)
        : null;
    const supLow =
      input.supportZoneLow !== null && input.supportZoneLow !== undefined
        ? round2(input.supportZoneLow)
        : null;
    const supHigh =
      input.supportZoneHigh !== null && input.supportZoneHigh !== undefined
        ? round2(input.supportZoneHigh)
        : null;

    const breakoutTrigger =
      input.breakoutTriggerPrice !== null && input.breakoutTriggerPrice !== undefined
        ? round2(input.breakoutTriggerPrice)
        : consHigh;

    const invalidationPrice =
      supLow ?? consLow ?? round2(currentPrice * 0.96);

    const suggestedSl =
      supLow !== null && supLow < (breakoutTrigger ?? currentPrice)
        ? supLow
        : consLow !== null && consLow < (breakoutTrigger ?? currentPrice)
        ? consLow
        : round2((breakoutTrigger ?? currentPrice) * 0.968);

    // Create QUALIFIED setup if none exists
    if (!existingSetup) {
      const idempotencyKey = `AI_BREAKOUT_SETUP::${sym}::${breakoutTrigger ?? currentPrice}`;
      existingSetup = {
        setupId: `AIBS-${sym}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
        idempotencyKey,
        symbol: sym,
        companyName: input.companyName || sym,
        exchange: input.exchange ?? "NSE",
        sector: input.sector ?? null,
        industry: input.industry ?? null,
        aiConvictionScore: round2(input.aiConvictionScore!),
        stage: "QUALIFIED",
        currentPrice,
        supportZoneLow: supLow,
        supportZoneHigh: supHigh,
        consolidationLow: consLow,
        consolidationHigh: consHigh,
        breakoutTriggerPrice: breakoutTrigger,
        invalidationPrice,
        breakoutConfirmed: false,
        confirmationCandleTimestamp: null,
        confirmationCandleCompleted: false,
        volumeConfirmed: false,
        volumeRatio: input.volumeRatio ?? null,
        volumeEvidence: null,
        entryPrice: null,
        suggestedStopLoss: suggestedSl,
        manualStopLoss: null,
        manualStopLossApproved: false,
        aiTargetPrice: null,
        aiTargetRationale: null,
        aiTargetConfidence: null,
        aiTargetRecalculatedAt: null,
        estimatedQuantity: null,
        estimatedRiskInr: null,
        estimatedRiskPct: null,
        estimatedRewardInr: null,
        estimatedRiskReward: null,
        expectedDurationDays: "5–15 Trading Days (4H Swing Breakout)",
        invalidationConditions: [
          `Completed 4H candle close below invalidation level ₹${invalidationPrice.toFixed(2)}`,
          "Breakout failure with volume rejection back inside consolidation floor",
        ],
        verificationStatus: input.verificationStatus,
        freshnessStatus: input.freshnessStatus,
        activePaperTradeId: null,
        invalidationReason: null,
        removedFromWatchlist: false,
        setupSnapshot: {
          qualifiedAt: nowIso,
          convictionScore: input.aiConvictionScore,
          supportZoneLow: supLow,
          supportZoneHigh: supHigh,
          consolidationLow: consLow,
          consolidationHigh: consHigh,
          breakoutTriggerPrice: breakoutTrigger,
        },
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      state.setups.unshift(existingSetup);

      this.recordTransition(state, {
        setupId: existingSetup.setupId,
        symbol: sym,
        fromStage: null,
        toStage: "QUALIFIED",
        reason: `Qualified with AI Conviction ${existingSetup.aiConvictionScore}/100 and verified market structure.`,
        candleTimestamp: input.latestCandle?.timestampIso ?? null,
        snapshot: existingSetup.setupSnapshot,
        nowIso,
      });
    } else {
      // Update live telemetry on existing setup
      existingSetup.aiConvictionScore = round2(input.aiConvictionScore!);
      existingSetup.currentPrice = currentPrice;
      existingSetup.supportZoneLow = supLow ?? existingSetup.supportZoneLow;
      existingSetup.supportZoneHigh = supHigh ?? existingSetup.supportZoneHigh;
      existingSetup.consolidationLow = consLow ?? existingSetup.consolidationLow;
      existingSetup.consolidationHigh = consHigh ?? existingSetup.consolidationHigh;
      existingSetup.breakoutTriggerPrice = breakoutTrigger ?? existingSetup.breakoutTriggerPrice;
      existingSetup.invalidationPrice = invalidationPrice;
      existingSetup.suggestedStopLoss = suggestedSl;
      existingSetup.verificationStatus = input.verificationStatus;
      existingSetup.freshnessStatus = input.freshnessStatus;
      existingSetup.updatedAt = nowIso;
    }

    // Apply manual stop loss if user provided one (never override existing user manual SL with AI suggestion!)
    if (input.manualStopLoss !== undefined && input.manualStopLoss !== null) {
      const refEntryForSl =
        existingSetup.entryPrice ??
        existingSetup.breakoutTriggerPrice ??
        existingSetup.currentPrice;
      const slCheck = validateManualStopLoss({
        manualStopLoss: input.manualStopLoss,
        entryPrice: refEntryForSl,
        currentPrice: existingSetup.currentPrice,
        previousStopLoss: existingSetup.manualStopLoss,
        isActiveTrade: false,
      });
      if (!slCheck.valid) {
        throw new Error(slCheck.error!);
      }
      const prevSl = existingSetup.manualStopLoss;
      existingSetup.manualStopLoss = round2(input.manualStopLoss);
      existingSetup.manualStopLossApproved = true;
      this.recomputeSetupTradeParameters(state, existingSetup, nowIso, "USER_MANUAL_SL_SET");

      state.slHistory.unshift({
        changeId: crypto.randomUUID(),
        setupId: existingSetup.setupId,
        tradeId: null,
        symbol: sym,
        previousSl: prevSl,
        newSl: existingSetup.manualStopLoss,
        entryPrice: existingSetup.entryPrice ?? refEntryForSl,
        currentPrice: existingSetup.currentPrice,
        quantity: existingSetup.estimatedQuantity ?? 1,
        newRiskAmountInr: existingSetup.estimatedRiskInr ?? 0,
        newRiskPct: existingSetup.estimatedRiskPct ?? 0,
        newRiskRewardRatio: existingSetup.estimatedRiskReward ?? 0,
        changedBy: "USER",
        reason: "Manual Stop Loss configured prior to paper trade activation",
        changedAt: nowIso,
      });
    } else {
      this.recomputeSetupTradeParameters(state, existingSetup, nowIso);
    }

    // Check expiration if setup exceeds max age without confirming breakout
    if (
      input.setupMaxAgeHours !== undefined &&
      input.setupMaxAgeHours > 0 &&
      !existingSetup.breakoutConfirmed
    ) {
      const ageHours =
        (new Date(nowIso).getTime() - new Date(existingSetup.createdAt).getTime()) /
        (1000 * 60 * 60);
      if (ageHours >= input.setupMaxAgeHours) {
        const prev = existingSetup.stage;
        existingSetup.stage = "EXPIRED";
        existingSetup.invalidationReason = `Setup expired after ${Math.round(ageHours)}h without breakout confirmation.`;
        this.recordTransition(state, {
          setupId: existingSetup.setupId,
          symbol: sym,
          fromStage: prev,
          toStage: "EXPIRED",
          reason: existingSetup.invalidationReason,
          candleTimestamp: input.latestCandle?.timestampIso ?? null,
          snapshot: { ageHours },
          nowIso,
        });
        await this.store.saveState(state);
        return { eligible: true, verdict, setup: existingSetup, paperTrade: null };
      }
    }

    // Check structural invalidation (price or completed candle closes below invalidation level)
    const candle = input.latestCandle ?? null;
    const checkClose = candle?.isComplete ? candle.close : currentPrice;
    if (
      existingSetup.invalidationPrice !== null &&
      checkClose < existingSetup.invalidationPrice
    ) {
      const prev = existingSetup.stage;
      existingSetup.stage = "SETUP_INVALIDATED";
      existingSetup.invalidationReason = `Price (₹${checkClose.toFixed(2)}) breached structural invalidation level (₹${existingSetup.invalidationPrice.toFixed(2)}).`;
      this.recordTransition(state, {
        setupId: existingSetup.setupId,
        symbol: sym,
        fromStage: prev,
        toStage: "SETUP_INVALIDATED",
        reason: existingSetup.invalidationReason,
        candleTimestamp: candle?.timestampIso ?? null,
        snapshot: { checkClose, invalidationPrice: existingSetup.invalidationPrice },
        nowIso,
      });
      await this.store.saveState(state);
      return { eligible: true, verdict, setup: existingSetup, paperTrade: null };
    }

    // Explicit step-by-step progression:
    // QUALIFIED -> SETUP_FORMING -> BREAKOUT_WATCH -> BREAKOUT_CONFIRMED
    // Never jump directly from QUALIFIED to PAPER_TRADE_ACTIVE!
    if (
      existingSetup.stage === "QUALIFIED" &&
      existingSetup.consolidationLow !== null &&
      existingSetup.consolidationHigh !== null &&
      existingSetup.consolidationHigh > existingSetup.consolidationLow
    ) {
      const prev = existingSetup.stage;
      existingSetup.stage = "SETUP_FORMING";
      this.recordTransition(state, {
        setupId: existingSetup.setupId,
        symbol: sym,
        fromStage: prev,
        toStage: "SETUP_FORMING",
        reason: `Consolidation range established: ₹${existingSetup.consolidationLow.toFixed(2)} – ₹${existingSetup.consolidationHigh.toFixed(2)}.`,
        candleTimestamp: candle?.timestampIso ?? null,
        snapshot: {
          consolidationLow: existingSetup.consolidationLow,
          consolidationHigh: existingSetup.consolidationHigh,
        },
        nowIso,
      });
    }

    const trigger = existingSetup.breakoutTriggerPrice;
    if (
      (existingSetup.stage === "SETUP_FORMING" || existingSetup.stage === "BREAKOUT_WATCH") &&
      trigger !== null &&
      trigger > 0
    ) {
      const distancePct = ((trigger - currentPrice) / currentPrice) * 100;

      // Transition SETUP_FORMING -> BREAKOUT_WATCH when within 4% of trigger (or testing trigger)
      if (existingSetup.stage === "SETUP_FORMING" && distancePct <= 4.0) {
        const prev = existingSetup.stage;
        existingSetup.stage = "BREAKOUT_WATCH";
        this.recordTransition(state, {
          setupId: existingSetup.setupId,
          symbol: sym,
          fromStage: prev,
          toStage: "BREAKOUT_WATCH",
          reason: `Approaching breakout trigger ₹${trigger.toFixed(2)} (distance ${distancePct.toFixed(2)}%).`,
          candleTimestamp: candle?.timestampIso ?? null,
          snapshot: { currentPrice, trigger, distancePct: round2(distancePct) },
          nowIso,
        });
      }

      // Regression BREAKOUT_WATCH -> SETUP_FORMING if price pulls back > 5% below trigger (while still above invalidation)
      if (existingSetup.stage === "BREAKOUT_WATCH" && distancePct > 5.0) {
        const prev = existingSetup.stage;
        existingSetup.stage = "SETUP_FORMING";
        this.recordTransition(state, {
          setupId: existingSetup.setupId,
          symbol: sym,
          fromStage: prev,
          toStage: "SETUP_FORMING",
          reason: `Price pulled back ${distancePct.toFixed(2)}% below breakout trigger ₹${trigger.toFixed(2)}; regressed to SETUP_FORMING.`,
          candleTimestamp: candle?.timestampIso ?? null,
          snapshot: { currentPrice, trigger, distancePct: round2(distancePct) },
          nowIso,
        });
      }

      // Transition BREAKOUT_WATCH -> BREAKOUT_CONFIRMED:
      // Phase 7 Hardened Confirmation Gates (A–F):
      //  A) Valid consolidation (consolidationLow & consolidationHigh exist, rangePct <= 9.5%, consolidationTier !== "NONE")
      //  B) Completed candle (incomplete candle CANNOT confirm breakout -> INCOMPLETE_CANDLE)
      //  C) Candle close > breakoutTriggerPrice
      //  D) Volume confirmation (valid positive volume > 0 and volumeRatio >= 1.2 or explicit volumeConfirmed=true -> INSUFFICIENT_VOLUME)
      //  E) Market regime allows bullish breakouts (not BEARISH / STRONGLY_BEARISH / EVENT_RISK / HIGH_VOLATILITY -> MARKET_REGIME_BLOCK)
      //  F) Risk distance from entry to stop is reasonable (<= maxAllowedRiskDistancePct -> EXCESSIVE_RISK_DISTANCE)
      if (existingSetup.stage === "BREAKOUT_WATCH" && candle) {
        const hasPositiveCandleVolume =
          Number.isFinite(candle.volume) && candle.volume > 0;
        const volRatio =
          hasPositiveCandleVolume &&
          candle.avgVolume20 &&
          candle.avgVolume20 > 0
            ? round2(candle.volume / candle.avgVolume20)
            : hasPositiveCandleVolume
            ? input.volumeRatio ?? null
            : null;
        const isVolumeConfirmed =
          hasPositiveCandleVolume &&
          (input.volumeConfirmed === true ||
            (volRatio !== null && volRatio >= 1.2));

        existingSetup.volumeRatio = volRatio;
        existingSetup.volumeConfirmed = isVolumeConfirmed;
        existingSetup.volumeEvidence = !hasPositiveCandleVolume
          ? "Missing or zero breakout candle volume (INSUFFICIENT_VOLUME)"
          : volRatio !== null
          ? `RVOL ${volRatio.toFixed(2)}x (${isVolumeConfirmed ? "Volume Confirmed >= 1.2x" : "Below 1.2x RVOL threshold"})`
          : isVolumeConfirmed
          ? "Volume Confirmed"
          : "Volume Unconfirmed";

        const setupConsRangePct =
          input.consolidationRangePct ??
          (existingSetup.consolidationHigh !== null &&
          existingSetup.consolidationLow !== null &&
          existingSetup.consolidationLow > 0
            ? round2(
                ((existingSetup.consolidationHigh -
                  existingSetup.consolidationLow) /
                  existingSetup.consolidationLow) *
                  100
              )
            : null);

        const isConsolidationValid =
          input.consolidationTier !== "NONE" &&
          existingSetup.consolidationLow !== null &&
          existingSetup.consolidationHigh !== null &&
          existingSetup.consolidationHigh > existingSetup.consolidationLow &&
          setupConsRangePct !== null &&
          setupConsRangePct <= 9.5;

        const maxAllowedRiskDist = input.maxAllowedRiskDistancePct ?? 12.0;
        const activeSlCheck =
          existingSetup.manualStopLoss ??
          existingSetup.suggestedStopLoss ??
          existingSetup.invalidationPrice;
        const breakoutRiskDistPct =
          activeSlCheck !== null &&
          activeSlCheck > 0 &&
          candle.close > activeSlCheck
            ? round2(((candle.close - activeSlCheck) / candle.close) * 100)
            : 0;

        if (candle.close > trigger) {
          if (!isConsolidationValid) {
            existingSetup.rejectionReason = "INVALID_CONSOLIDATION";
            state.auditLogs.unshift({
              eventId: crypto.randomUUID(),
              setupId: existingSetup.setupId,
              tradeId: null,
              symbol: sym,
              eventType: "BREAKOUT_CONFIRMATION_BLOCKED_INVALID_CONSOLIDATION",
              actor: "SYSTEM",
              detail: `Candle @ ${candle.timestampIso} closed above ₹${trigger.toFixed(2)}, but consolidation is invalid (tier=${input.consolidationTier ?? "UNKNOWN"}, range=${setupConsRangePct ?? "N/A"}%).`,
              payload: { candle, setupConsRangePct, consolidationTier: input.consolidationTier },
              createdAt: nowIso,
            });
          } else if (!candle.isComplete) {
            // Incomplete candle cannot confirm breakout — stay in BREAKOUT_WATCH
            existingSetup.rejectionReason = "INCOMPLETE_CANDLE";
            state.auditLogs.unshift({
              eventId: crypto.randomUUID(),
              setupId: existingSetup.setupId,
              tradeId: null,
              symbol: sym,
              eventType: "BREAKOUT_CONFIRMATION_BLOCKED_INCOMPLETE_CANDLE",
              actor: "SYSTEM",
              detail: `Candle @ ${candle.timestampIso} closed above ₹${trigger.toFixed(2)} (₹${candle.close.toFixed(2)}) but isComplete=false. Waiting for candle completion.`,
              payload: { candle },
              createdAt: nowIso,
            });
          } else if (!isVolumeConfirmed) {
            existingSetup.rejectionReason = "INSUFFICIENT_VOLUME";
            state.auditLogs.unshift({
              eventId: crypto.randomUUID(),
              setupId: existingSetup.setupId,
              tradeId: null,
              symbol: sym,
              eventType: "BREAKOUT_CONFIRMATION_BLOCKED_LOW_VOLUME",
              actor: "SYSTEM",
              detail: `Completed candle @ ${candle.timestampIso} closed at ₹${candle.close.toFixed(2)} above trigger ₹${trigger.toFixed(2)}, but volume filter failed (${existingSetup.volumeEvidence}).`,
              payload: { candle, volRatio },
              createdAt: nowIso,
            });
          } else if (breakoutRiskDistPct > maxAllowedRiskDist) {
            existingSetup.rejectionReason = "EXCESSIVE_RISK_DISTANCE";
            state.auditLogs.unshift({
              eventId: crypto.randomUUID(),
              setupId: existingSetup.setupId,
              tradeId: null,
              symbol: sym,
              eventType: "BREAKOUT_CONFIRMATION_BLOCKED_EXCESSIVE_RISK_DISTANCE",
              actor: "SYSTEM",
              detail: `Completed candle @ ${candle.timestampIso} closed at ₹${candle.close.toFixed(2)}, but risk distance to stop (${breakoutRiskDistPct}%) exceeds max allowed (${maxAllowedRiskDist}%).`,
              payload: { candle, breakoutRiskDistPct, maxAllowedRiskDist },
              createdAt: nowIso,
            });
          } else {
            const prev = existingSetup.stage;
            existingSetup.stage = "BREAKOUT_CONFIRMED";
            existingSetup.breakoutConfirmed = true;
            existingSetup.rejectionReason = null;
            existingSetup.confirmationCandleTimestamp = candle.timestampIso;
            existingSetup.confirmationCandleCompleted = true;
            existingSetup.entryPrice = round2(candle.close);
            existingSetup.currentPrice = round2(candle.close);

            this.recomputeSetupTradeParameters(
              state,
              existingSetup,
              nowIso,
              "BREAKOUT_CONFIRMED_ENTRY_CALCULATION",
              input.resistanceLevels,
              candle.atr ?? input.atr ?? null
            );

            this.recordTransition(state, {
              setupId: existingSetup.setupId,
              symbol: sym,
              fromStage: prev,
              toStage: "BREAKOUT_CONFIRMED",
              reason: `Completed candle (${candle.timestampIso}) closed at ₹${candle.close.toFixed(2)} above trigger ₹${trigger.toFixed(2)} with ${existingSetup.volumeEvidence}.`,
              candleTimestamp: candle.timestampIso,
              snapshot: {
                entryPrice: existingSetup.entryPrice,
                aiTargetPrice: existingSetup.aiTargetPrice,
                suggestedStopLoss: existingSetup.suggestedStopLoss,
                manualStopLoss: existingSetup.manualStopLoss,
                estimatedQuantity: existingSetup.estimatedQuantity,
                estimatedRiskReward: existingSetup.estimatedRiskReward,
              },
              nowIso,
            });
          }
        } else {
          existingSetup.rejectionReason = "BREAKOUT_NOT_CONFIRMED";
        }
      }
    }

    // If stage is BREAKOUT_CONFIRMED (or PAPER_TRADE_PENDING) and paper automation is enabled AND user manual SL is set,
    // automatically activate the paper trade. If manual SL is missing or autoPaperEnabled is OFF,
    // record PAPER_TRADE_PENDING in audit/transitions while keeping setup ready for manual SL & activation.
    let activatedTrade: AIBreakoutPaperTradeRecord | null = null;
    if (
      existingSetup.stage === "BREAKOUT_CONFIRMED" ||
      existingSetup.stage === "PAPER_TRADE_PENDING"
    ) {
      if (
        state.config.autoPaperEnabled &&
        !state.config.approvalLocked &&
        existingSetup.manualStopLoss !== null &&
        existingSetup.manualStopLossApproved
      ) {
        await this.store.saveState(state);
        const activation = await this.activatePaperTradeForSetup({
          setupId: existingSetup.setupId,
          actor: "AUTO_PAPER_ENGINE",
          allowWhenAutoDisabled: false,
        });
        return {
          eligible: true,
          verdict,
          setup: activation.setup,
          paperTrade: activation.trade,
        };
      } else if (existingSetup.manualStopLoss === null) {
        state.auditLogs.unshift({
          eventId: crypto.randomUUID(),
          setupId: existingSetup.setupId,
          tradeId: null,
          symbol: sym,
          eventType: "PAPER_ACTIVATION_HELD_MISSING_MANUAL_SL",
          actor: "SYSTEM",
          detail: `${sym} breakout confirmed at ₹${(existingSetup.entryPrice ?? existingSetup.currentPrice).toFixed(2)} (PAPER_TRADE_PENDING), but paper trade activation is held pending user manual Stop Loss input.`,
          payload: {
            suggestedStopLoss: existingSetup.suggestedStopLoss,
            aiTargetPrice: existingSetup.aiTargetPrice,
          },
          createdAt: nowIso,
        });
      }
    }

    await this.store.saveState(state);
    return {
      eligible: true,
      verdict,
      setup: existingSetup,
      paperTrade: activatedTrade,
    };
  }

  /**
   * Sets or updates the user-controlled Manual Stop Loss on a pre-trade setup.
   * Never auto-activates unless explicit activation is called or autoPaperEnabled is ON.
   */
  public async setSetupManualStopLoss(params: {
    setupId: string;
    manualStopLoss: number;
    actor: string;
    reason?: string;
  }): Promise<AIBreakoutSetupRecord> {
    const state = await this.store.loadState();
    this.assertPaperOnlySafety(state);

    const setup = state.setups.find((s) => s.setupId === params.setupId);
    if (!setup) {
      throw new Error(`AI Breakout setup not found: ${params.setupId}`);
    }

    const refEntry =
      setup.entryPrice ?? setup.breakoutTriggerPrice ?? setup.currentPrice;
    const check = validateManualStopLoss({
      manualStopLoss: params.manualStopLoss,
      entryPrice: refEntry,
      currentPrice: setup.currentPrice,
      previousStopLoss: setup.manualStopLoss,
      isActiveTrade: false,
    });
    if (!check.valid) {
      throw new Error(check.error!);
    }

    const nowIso = new Date().toISOString();
    const prevSl = setup.manualStopLoss;
    setup.manualStopLoss = round2(params.manualStopLoss);
    setup.manualStopLossApproved = true;
    setup.updatedAt = nowIso;

    if (setup.stage === "BREAKOUT_CONFIRMED") {
      setup.stage = "PAPER_TRADE_PENDING";
      this.recordTransition(state, {
        setupId: setup.setupId,
        symbol: setup.symbol,
        fromStage: "BREAKOUT_CONFIRMED",
        toStage: "PAPER_TRADE_PENDING",
        reason: `User configured Manual Stop Loss ₹${setup.manualStopLoss.toFixed(2)} on confirmed breakout; setup ready for paper trade activation.`,
        candleTimestamp: setup.confirmationCandleTimestamp,
        snapshot: {
          manualStopLoss: setup.manualStopLoss,
          entryPrice: refEntry,
        },
        nowIso,
      });
    }

    this.recomputeSetupTradeParameters(state, setup, nowIso, "USER_MANUAL_SL_UPDATED");

    const slRecord: AIBreakoutStopLossChangeRecord = {
      changeId: crypto.randomUUID(),
      setupId: setup.setupId,
      tradeId: setup.activePaperTradeId,
      symbol: setup.symbol,
      previousSl: prevSl,
      newSl: setup.manualStopLoss,
      entryPrice: refEntry,
      currentPrice: setup.currentPrice,
      quantity: setup.estimatedQuantity ?? 1,
      newRiskAmountInr: setup.estimatedRiskInr ?? 0,
      newRiskPct: setup.estimatedRiskPct ?? 0,
      newRiskRewardRatio: setup.estimatedRiskReward ?? 0,
      changedBy: params.actor,
      reason: params.reason ?? "User configured manual Stop Loss on setup",
      changedAt: nowIso,
    };
    state.slHistory.unshift(slRecord);

    state.auditLogs.unshift({
      eventId: crypto.randomUUID(),
      setupId: setup.setupId,
      tradeId: setup.activePaperTradeId,
      symbol: setup.symbol,
      eventType: "MANUAL_SL_SET_ON_SETUP",
      actor: params.actor,
      detail: `Manual SL for ${setup.symbol} updated from ${prevSl !== null ? `₹${prevSl.toFixed(2)}` : "unset"} to ₹${setup.manualStopLoss.toFixed(2)} (Risk: ₹${(setup.estimatedRiskInr ?? 0).toFixed(2)} / ${(setup.estimatedRiskPct ?? 0).toFixed(2)}%).`,
      payload: { slRecord },
      createdAt: nowIso,
    });

    await this.store.saveState(state);
    return setup;
  }

  /**
   * Activates a BREAKOUT_CONFIRMED setup into an active `AI BREAKOUT PAPER` position.
   * Enforces:
   * - Stage must be BREAKOUT_CONFIRMED (cannot jump from QUALIFIED/SETUP_FORMING/BREAKOUT_WATCH)
   * - Completed breakout candle & volume confirmation must be true
   * - Manual Stop Loss must be present and valid (< entryPrice)
   * - No duplicate OPEN paper trade for the same symbol
   * - Removes stock from active setup watchlist (`removedFromWatchlist = true`, `stage = PAPER_TRADE_ACTIVE`)
   */
  public async activatePaperTradeForSetup(params: {
    setupId: string;
    manualStopLoss?: number | null;
    actor: string;
    allowWhenAutoDisabled?: boolean;
  }): Promise<{
    setup: AIBreakoutSetupRecord;
    trade: AIBreakoutPaperTradeRecord;
  }> {
    const state = await this.store.loadState();
    this.assertPaperOnlySafety(state);

    const setup = state.setups.find((s) => s.setupId === params.setupId);
    if (!setup) {
      throw new Error(`AI Breakout setup not found: ${params.setupId}`);
    }

    if (
      !params.allowWhenAutoDisabled &&
      (!state.config.autoPaperEnabled || state.config.approvalLocked)
    ) {
      throw new Error(
        "AI Breakout Paper Automation is locked OFF (AI_BREAKOUT_AUTO_PAPER_ENABLED=false). Unlock and confirm paper-only mode first."
      );
    }

    // Duplicate OPEN paper position check (evaluated before stage check so re-activating an active setup reports both duplicate protection and stage status)
    const existingOpen = state.trades.find(
      (t) => t.status === "OPEN" && t.symbol.toUpperCase() === setup.symbol.toUpperCase()
    );
    if (existingOpen) {
      throw new Error(
        `Duplicate paper entry blocked: Cannot activate paper trade from stage ${setup.stage}. ${setup.symbol} already has an active paper position (${existingOpen.tradeId}).`
      );
    }

    if (
      setup.stage !== "BREAKOUT_CONFIRMED" &&
      setup.stage !== "PAPER_TRADE_PENDING"
    ) {
      throw new Error(
        `Cannot activate paper trade from stage ${setup.stage}. Setup must reach BREAKOUT_CONFIRMED / PAPER_TRADE_PENDING first.`
      );
    }

    if (
      setup.verificationStatus === "MISSING" ||
      setup.verificationStatus === "UNVERIFIED" ||
      setup.freshnessStatus === "STALE"
    ) {
      throw new Error(
        `Paper trade pre-entry safety blocked for ${setup.symbol}: verified fresh market data is required (verification=${setup.verificationStatus}, freshness=${setup.freshnessStatus}).`
      );
    }

    if (!setup.breakoutConfirmed || !setup.confirmationCandleCompleted || !setup.volumeConfirmed) {
      throw new Error(
        "Breakout confirmation on a completed candle with volume confirmation is required before paper entry."
      );
    }

    const nowIso = new Date().toISOString();
    const entryPrice = round2(setup.entryPrice ?? setup.currentPrice);

    if (params.manualStopLoss !== undefined && params.manualStopLoss !== null) {
      setup.manualStopLoss = round2(params.manualStopLoss);
      setup.manualStopLossApproved = true;
    }

    if (setup.manualStopLoss === null || !setup.manualStopLossApproved) {
      throw new Error(
        `Manual Stop Loss is missing for ${setup.symbol}. Paper trade must remain pending approval until user sets a valid Stop Loss.`
      );
    }

    const slValidation = validateManualStopLoss({
      manualStopLoss: setup.manualStopLoss,
      entryPrice,
      currentPrice: setup.currentPrice,
      isActiveTrade: false,
    });
    if (!slValidation.valid) {
      throw new Error(slValidation.error!);
    }

    this.recomputeSetupTradeParameters(state, setup, nowIso, "PAPER_ENTRY_ACTIVATION");

    if (
      setup.aiTargetPrice === null ||
      !Number.isFinite(setup.aiTargetPrice) ||
      setup.aiTargetPrice <= entryPrice
    ) {
      throw new Error(
        `Paper trade pre-entry safety blocked for ${setup.symbol}: valid AI target price above entry is required.`
      );
    }

    if (
      setup.estimatedRiskReward === null ||
      setup.estimatedRiskReward < state.config.minRiskRewardRatio
    ) {
      throw new Error(
        `Paper trade pre-entry safety blocked for ${setup.symbol}: reward/risk ratio (${setup.estimatedRiskReward ?? 0}) is below minimum required (${state.config.minRiskRewardRatio}).`
      );
    }

    const maxAllowedRiskInr =
      state.config.paperCapitalPerTradeInr *
      (state.config.maxRiskPerTradePct / 100) *
      1.25; // Allow single-share rounding tolerance for high-priced shares
    if (
      setup.estimatedRiskInr !== null &&
      (setup.estimatedQuantity ?? 1) > 1 &&
      setup.estimatedRiskInr > maxAllowedRiskInr
    ) {
      throw new Error(
        `Paper trade pre-entry safety blocked for ${setup.symbol}: estimated risk ₹${setup.estimatedRiskInr.toFixed(2)} exceeds maximum risk limit ₹${maxAllowedRiskInr.toFixed(2)}.`
      );
    }

    // Explicitly transition BREAKOUT_CONFIRMED -> PAPER_TRADE_PENDING when manual SL is validated prior to PAPER_TRADE_ACTIVE
    if (setup.stage === "BREAKOUT_CONFIRMED") {
      const prev = setup.stage;
      setup.stage = "PAPER_TRADE_PENDING";
      this.recordTransition(state, {
        setupId: setup.setupId,
        symbol: setup.symbol,
        fromStage: prev,
        toStage: "PAPER_TRADE_PENDING",
        reason: `Pre-entry safety checks passed (Manual SL ₹${setup.manualStopLoss.toFixed(2)}, AI Target ₹${setup.aiTargetPrice.toFixed(2)}, R:R 1:${setup.estimatedRiskReward}). Ready for paper trade execution.`,
        candleTimestamp: setup.confirmationCandleTimestamp,
        snapshot: {
          entryPrice,
          manualStopLoss: setup.manualStopLoss,
          aiTargetPrice: setup.aiTargetPrice,
          estimatedRiskReward: setup.estimatedRiskReward,
        },
        nowIso,
      });
    }

    const idempotencyKey = `AI_BREAKOUT_PAPER::${setup.symbol}::${setup.confirmationCandleTimestamp ?? setup.setupId}`;
    const existingByIdempotency = state.trades.find(
      (t) => t.idempotencyKey === idempotencyKey
    );
    if (existingByIdempotency) {
      throw new Error(
        `Duplicate idempotency key blocked: ${idempotencyKey}`
      );
    }

    const quantity = Math.max(1, setup.estimatedQuantity ?? 1);
    const allocatedCapitalInr = round2(quantity * entryPrice);
    const riskAmountInr = round2((entryPrice - setup.manualStopLoss) * quantity);
    const riskPct = round2(((entryPrice - setup.manualStopLoss) / entryPrice) * 100);
    const aiTargetPrice = round2(setup.aiTargetPrice!);
    const rewardAmountInr = round2((aiTargetPrice - entryPrice) * quantity);
    const rewardPct = round2(((aiTargetPrice - entryPrice) / entryPrice) * 100);
    const riskRewardRatio = round2(rewardAmountInr / Math.max(0.01, riskAmountInr));

    const trade: AIBreakoutPaperTradeRecord = {
      tradeId: `AIPAPER-${setup.symbol}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
      idempotencyKey,
      setupId: setup.setupId,
      label: AI_BREAKOUT_PAPER_IDENTITY_LABEL,
      strategyName: "AI Breakout 85+ Lifecycle",
      symbol: setup.symbol,
      companyName: setup.companyName,
      exchange: setup.exchange,
      side: "LONG",
      aiConvictionScore: setup.aiConvictionScore,
      entryPrice,
      currentPrice: entryPrice,
      exitPrice: null,
      quantity,
      allocatedCapitalInr,
      suggestedStopLoss: setup.suggestedStopLoss ?? setup.manualStopLoss,
      manualStopLoss: setup.manualStopLoss,
      aiTargetPrice,
      aiTargetRationale: setup.aiTargetRationale ?? "Structural Breakout Projection",
      aiTargetConfidence: setup.aiTargetConfidence ?? "HIGH",
      aiTargetRecalculatedAt: setup.aiTargetRecalculatedAt ?? nowIso,
      riskAmountInr,
      riskPct,
      rewardAmountInr,
      rewardPct,
      riskRewardRatio,
      expectedDuration: setup.expectedDurationDays,
      invalidationConditions: setup.invalidationConditions,
      unrealizedPnlInr: 0,
      unrealizedPnlPct: 0,
      realizedPnlInr: null,
      realizedPnlPct: null,
      status: "OPEN",
      lifecycleOutcome: "PAPER_TRADE_ACTIVE",
      openedAt: nowIso,
      closedAt: null,
      exitReason: null,
      setupSnapshot: {
        ...setup.setupSnapshot,
        setupId: setup.setupId,
        supportZoneLow: setup.supportZoneLow,
        supportZoneHigh: setup.supportZoneHigh,
        consolidationLow: setup.consolidationLow,
        consolidationHigh: setup.consolidationHigh,
        breakoutTriggerPrice: setup.breakoutTriggerPrice,
        confirmationCandleTimestamp: setup.confirmationCandleTimestamp,
        volumeEvidence: setup.volumeEvidence,
      },
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    state.trades.unshift(trade);

    // Move setup to PAPER_TRADE_ACTIVE and auto-remove from active setup watchlist
    const prevStage = setup.stage;
    setup.stage = "PAPER_TRADE_ACTIVE";
    setup.activePaperTradeId = trade.tradeId;
    setup.removedFromWatchlist = true;
    setup.updatedAt = nowIso;

    this.recordTransition(state, {
      setupId: setup.setupId,
      symbol: setup.symbol,
      fromStage: prevStage,
      toStage: "PAPER_TRADE_ACTIVE",
      reason: `Opened ${AI_BREAKOUT_PAPER_IDENTITY_LABEL} position ${trade.tradeId} (${quantity} qty @ ₹${entryPrice.toFixed(2)}, Manual SL ₹${trade.manualStopLoss.toFixed(2)}, AI TP ₹${trade.aiTargetPrice.toFixed(2)}). Auto-removed from setup watchlist.`,
      candleTimestamp: setup.confirmationCandleTimestamp,
      snapshot: { tradeId: trade.tradeId, entryPrice, manualStopLoss: trade.manualStopLoss, aiTargetPrice },
      nowIso,
    });

    state.auditLogs.unshift({
      eventId: crypto.randomUUID(),
      setupId: setup.setupId,
      tradeId: trade.tradeId,
      symbol: setup.symbol,
      eventType: "PAPER_TRADE_OPENED",
      actor: params.actor,
      detail: `Opened ${AI_BREAKOUT_PAPER_IDENTITY_LABEL} for ${setup.symbol}: Entry ₹${entryPrice.toFixed(2)}, Qty ${quantity}, Manual SL ₹${trade.manualStopLoss.toFixed(2)}, AI Target ₹${trade.aiTargetPrice.toFixed(2)} (R:R 1:${riskRewardRatio}).`,
      payload: { trade },
      createdAt: nowIso,
    });

    await this.store.saveState(state);
    return { setup, trade };
  }

  /**
   * Updates user-controlled Manual Stop Loss on an active paper trade.
   * Validates direction, current price, and records full audit history.
   */
  public async updateActiveTradeManualStopLoss(params: {
    tradeId: string;
    newStopLoss: number;
    actor: string;
    reason?: string;
    explicitUserWidenConfirmed?: boolean;
  }): Promise<{
    trade: AIBreakoutPaperTradeRecord;
    slChange: AIBreakoutStopLossChangeRecord;
  }> {
    const state = await this.store.loadState();
    this.assertPaperOnlySafety(state);

    const trade = state.trades.find((t) => t.tradeId === params.tradeId);
    if (!trade) {
      throw new Error(`Paper trade not found: ${params.tradeId}`);
    }
    if (trade.status !== "OPEN") {
      throw new Error(`Cannot modify Stop Loss on a closed paper trade (${trade.tradeId}).`);
    }

    const validation = validateManualStopLoss({
      manualStopLoss: params.newStopLoss,
      entryPrice: trade.entryPrice,
      currentPrice: trade.currentPrice,
      previousStopLoss: trade.manualStopLoss,
      isActiveTrade: true,
      explicitUserWidenConfirmed: params.explicitUserWidenConfirmed,
    });
    if (!validation.valid) {
      throw new Error(validation.error!);
    }

    const nowIso = new Date().toISOString();
    const prevSl = trade.manualStopLoss;
    const newSl = round2(params.newStopLoss);

    trade.manualStopLoss = newSl;
    trade.riskAmountInr = round2((trade.entryPrice - newSl) * trade.quantity);
    trade.riskPct = round2(((trade.entryPrice - newSl) / trade.entryPrice) * 100);
    trade.riskRewardRatio = round2(
      trade.rewardAmountInr / Math.max(0.01, trade.riskAmountInr)
    );
    trade.updatedAt = nowIso;

    const setup = state.setups.find((s) => s.setupId === trade.setupId);
    if (setup) {
      setup.manualStopLoss = newSl;
      setup.estimatedRiskInr = trade.riskAmountInr;
      setup.estimatedRiskPct = trade.riskPct;
      setup.estimatedRiskReward = trade.riskRewardRatio;
      setup.updatedAt = nowIso;
    }

    const slChange: AIBreakoutStopLossChangeRecord = {
      changeId: crypto.randomUUID(),
      setupId: trade.setupId,
      tradeId: trade.tradeId,
      symbol: trade.symbol,
      previousSl: prevSl,
      newSl,
      entryPrice: trade.entryPrice,
      currentPrice: trade.currentPrice,
      quantity: trade.quantity,
      newRiskAmountInr: trade.riskAmountInr,
      newRiskPct: trade.riskPct,
      newRiskRewardRatio: trade.riskRewardRatio,
      changedBy: params.actor,
      reason: params.reason ?? "User updated manual Stop Loss on active paper trade",
      changedAt: nowIso,
    };
    state.slHistory.unshift(slChange);

    state.auditLogs.unshift({
      eventId: crypto.randomUUID(),
      setupId: trade.setupId,
      tradeId: trade.tradeId,
      symbol: trade.symbol,
      eventType: "ACTIVE_TRADE_SL_UPDATED",
      actor: params.actor,
      detail: `Updated Manual SL for ${trade.symbol} from ₹${prevSl.toFixed(2)} to ₹${newSl.toFixed(2)} (New Risk: ₹${trade.riskAmountInr.toFixed(2)} / ${trade.riskPct.toFixed(2)}%, R:R 1:${trade.riskRewardRatio}).`,
      payload: { slChange },
      createdAt: nowIso,
    });

    await this.store.saveState(state);
    return { trade, slChange };
  }

  /**
   * Explicitly recalculates AI Target Price when market structure/volatility changes.
   * Never silently moves targets: records old and new target and rationale in `tpHistory`.
   */
  public async recalculateAITargetForTrade(params: {
    tradeId: string;
    resistanceLevels?: number[];
    atr?: number | null;
    reasonForRecalculation: string;
    actor?: string;
  }): Promise<{
    trade: AIBreakoutPaperTradeRecord;
    tpChange: AIBreakoutTargetChangeRecord | null;
  }> {
    const state = await this.store.loadState();
    this.assertPaperOnlySafety(state);

    const trade = state.trades.find((t) => t.tradeId === params.tradeId);
    if (!trade) throw new Error(`Paper trade not found: ${params.tradeId}`);
    if (trade.status !== "OPEN") {
      throw new Error(`Cannot recalculate target on closed trade: ${params.tradeId}`);
    }

    const setup = state.setups.find((s) => s.setupId === trade.setupId);
    const nowIso = new Date().toISOString();

    const tpCalc = calculateAITargetPrice({
      entryPrice: trade.entryPrice,
      stopLossPrice: trade.manualStopLoss,
      consolidationLow: setup?.consolidationLow ?? null,
      consolidationHigh: setup?.consolidationHigh ?? null,
      supportZoneLow: setup?.supportZoneLow ?? null,
      resistanceLevels: params.resistanceLevels,
      atr: params.atr,
      minRiskRewardRatio: state.config.minRiskRewardRatio,
      nowIso,
    });

    const prevTp = trade.aiTargetPrice;
    if (prevTp === tpCalc.targetPrice) {
      return { trade, tpChange: null };
    }

    trade.aiTargetPrice = tpCalc.targetPrice;
    trade.aiTargetRationale = `${tpCalc.targetRationale} (Recalculated: ${params.reasonForRecalculation})`;
    trade.aiTargetConfidence = tpCalc.targetConfidence;
    trade.aiTargetRecalculatedAt = nowIso;
    trade.rewardAmountInr = round2((tpCalc.targetPrice - trade.entryPrice) * trade.quantity);
    trade.rewardPct = tpCalc.rewardFromEntryPct;
    trade.riskRewardRatio = round2(
      trade.rewardAmountInr / Math.max(0.01, trade.riskAmountInr)
    );
    trade.updatedAt = nowIso;

    if (setup) {
      setup.aiTargetPrice = trade.aiTargetPrice;
      setup.aiTargetRationale = trade.aiTargetRationale;
      setup.aiTargetConfidence = trade.aiTargetConfidence;
      setup.aiTargetRecalculatedAt = nowIso;
      setup.estimatedRewardInr = trade.rewardAmountInr;
      setup.estimatedRiskReward = trade.riskRewardRatio;
      setup.updatedAt = nowIso;
    }

    const tpChange: AIBreakoutTargetChangeRecord = {
      changeId: crypto.randomUUID(),
      setupId: trade.setupId,
      tradeId: trade.tradeId,
      symbol: trade.symbol,
      previousTp: prevTp,
      newTp: trade.aiTargetPrice,
      entryPrice: trade.entryPrice,
      rationale: trade.aiTargetRationale,
      confidence: trade.aiTargetConfidence,
      newRewardAmountInr: trade.rewardAmountInr,
      newRiskRewardRatio: trade.riskRewardRatio,
      recalculatedAt: nowIso,
    };
    state.tpHistory.unshift(tpChange);

    state.auditLogs.unshift({
      eventId: crypto.randomUUID(),
      setupId: trade.setupId,
      tradeId: trade.tradeId,
      symbol: trade.symbol,
      eventType: "AI_TARGET_RECALCULATED",
      actor: params.actor ?? "AI_TARGET_ENGINE",
      detail: `AI Target for ${trade.symbol} recalculated from ₹${prevTp.toFixed(2)} to ₹${trade.aiTargetPrice.toFixed(2)}: ${trade.aiTargetRationale}`,
      payload: { tpChange },
      createdAt: nowIso,
    });

    await this.store.saveState(state);
    return { trade, tpChange };
  }

  /**
   * Evaluates price / candle updates for an active paper position.
   * Note: Never modifies user Manual Stop Loss automatically.
   * Closes the trade into TARGET_HIT or STOP_LOSS_HIT when levels are reached.
   */
  public async evaluateMarketUpdateForActiveTrade(params: {
    tradeId: string;
    currentPrice?: number;
    candle?: {
      timestampIso: string;
      open: number;
      high: number;
      low: number;
      close: number;
    };
  }): Promise<AIBreakoutPaperTradeRecord> {
    const state = await this.store.loadState();
    this.assertPaperOnlySafety(state);

    const trade = state.trades.find((t) => t.tradeId === params.tradeId);
    if (!trade) throw new Error(`Paper trade not found: ${params.tradeId}`);
    if (trade.status !== "OPEN") return trade;

    const nowIso = params.candle?.timestampIso ?? new Date().toISOString();
    const low = params.candle ? params.candle.low : (params.currentPrice ?? trade.currentPrice);
    const high = params.candle ? params.candle.high : (params.currentPrice ?? trade.currentPrice);
    const close = params.candle ? params.candle.close : (params.currentPrice ?? trade.currentPrice);

    // Conservative check: Stop Loss hit checked first, then Target hit
    if (low <= trade.manualStopLoss) {
      return this.closePaperTradeInternal(state, trade, {
        exitPrice: trade.manualStopLoss,
        outcome: "STOP_LOSS_HIT",
        exitReason: `Manual Stop Loss (₹${trade.manualStopLoss.toFixed(2)}) hit (Bar Low: ₹${low.toFixed(2)}).`,
        actor: "PAPER_EXECUTION_SIMULATOR",
        nowIso,
      });
    }

    if (high >= trade.aiTargetPrice) {
      return this.closePaperTradeInternal(state, trade, {
        exitPrice: trade.aiTargetPrice,
        outcome: "TARGET_HIT",
        exitReason: `AI Target Price (₹${trade.aiTargetPrice.toFixed(2)}) hit (Bar High: ₹${high.toFixed(2)}).`,
        actor: "PAPER_EXECUTION_SIMULATOR",
        nowIso,
      });
    }

    trade.currentPrice = round2(close);
    trade.unrealizedPnlInr = round2((trade.currentPrice - trade.entryPrice) * trade.quantity);
    trade.unrealizedPnlPct = round2(
      ((trade.currentPrice - trade.entryPrice) / trade.entryPrice) * 100
    );
    trade.updatedAt = nowIso;

    const setup = state.setups.find((s) => s.setupId === trade.setupId);
    if (setup) {
      setup.currentPrice = trade.currentPrice;
      setup.updatedAt = nowIso;
    }

    await this.store.saveState(state);
    return trade;
  }

  /**
   * Manually closes an active AI Breakout Paper position.
   */
  public async closePaperTradeManually(params: {
    tradeId: string;
    exitPrice?: number;
    actor: string;
    reason?: string;
  }): Promise<AIBreakoutPaperTradeRecord> {
    const state = await this.store.loadState();
    this.assertPaperOnlySafety(state);

    const trade = state.trades.find((t) => t.tradeId === params.tradeId);
    if (!trade) throw new Error(`Paper trade not found: ${params.tradeId}`);
    if (trade.status !== "OPEN") return trade;

    const exitPrice =
      params.exitPrice !== undefined && Number.isFinite(params.exitPrice) && params.exitPrice > 0
        ? round2(params.exitPrice)
        : trade.currentPrice;

    return this.closePaperTradeInternal(state, trade, {
      exitPrice,
      outcome: "MANUAL_CLOSE",
      exitReason: params.reason ?? `Closed manually by ${params.actor} at ₹${exitPrice.toFixed(2)}.`,
      actor: params.actor,
      nowIso: new Date().toISOString(),
    });
  }

  private async closePaperTradeInternal(
    state: AIBreakoutPersistentState,
    trade: AIBreakoutPaperTradeRecord,
    params: {
      exitPrice: number;
      outcome: "TARGET_HIT" | "STOP_LOSS_HIT" | "MANUAL_CLOSE" | "EXPIRED";
      exitReason: string;
      actor: string;
      nowIso: string;
    }
  ): Promise<AIBreakoutPaperTradeRecord> {
    const exitPrice = round2(params.exitPrice);
    const realizedPnlInr = round2((exitPrice - trade.entryPrice) * trade.quantity);
    const realizedPnlPct = round2(((exitPrice - trade.entryPrice) / trade.entryPrice) * 100);

    trade.currentPrice = exitPrice;
    trade.exitPrice = exitPrice;
    trade.unrealizedPnlInr = 0;
    trade.unrealizedPnlPct = 0;
    trade.realizedPnlInr = realizedPnlInr;
    trade.realizedPnlPct = realizedPnlPct;
    trade.status = "CLOSED";
    trade.lifecycleOutcome = params.outcome;
    trade.closedAt = params.nowIso;
    trade.exitReason = params.exitReason;
    trade.updatedAt = params.nowIso;

    const setup = state.setups.find((s) => s.setupId === trade.setupId);
    if (setup) {
      const prevStage = setup.stage;
      const nextStage: AIBreakoutLifecycleStage =
        params.outcome === "TARGET_HIT"
          ? "TARGET_HIT"
          : params.outcome === "STOP_LOSS_HIT"
          ? "STOP_LOSS_HIT"
          : params.outcome === "EXPIRED"
          ? "EXPIRED"
          : realizedPnlInr >= 0
          ? "TARGET_HIT"
          : "STOP_LOSS_HIT";
      setup.stage = nextStage;
      setup.currentPrice = exitPrice;
      setup.activePaperTradeId = null;
      setup.updatedAt = params.nowIso;

      this.recordTransition(state, {
        setupId: setup.setupId,
        symbol: setup.symbol,
        fromStage: prevStage,
        toStage: nextStage,
        reason: params.exitReason,
        candleTimestamp: params.nowIso,
        snapshot: {
          tradeId: trade.tradeId,
          exitPrice,
          realizedPnlInr,
          realizedPnlPct,
          outcome: params.outcome,
        },
        nowIso: params.nowIso,
      });
    }

    state.auditLogs.unshift({
      eventId: crypto.randomUUID(),
      setupId: trade.setupId,
      tradeId: trade.tradeId,
      symbol: trade.symbol,
      eventType: `PAPER_TRADE_CLOSED_${params.outcome}`,
      actor: params.actor,
      detail: `${AI_BREAKOUT_PAPER_IDENTITY_LABEL} ${trade.symbol} closed at ₹${exitPrice.toFixed(2)} (${realizedPnlInr >= 0 ? "+" : ""}₹${realizedPnlInr.toFixed(2)} / ${realizedPnlPct >= 0 ? "+" : ""}${realizedPnlPct.toFixed(2)}%): ${params.exitReason}`,
      payload: { trade },
      createdAt: params.nowIso,
    });

    await this.store.saveState(state);
    return trade;
  }

  private recomputeSetupTradeParameters(
    state: AIBreakoutPersistentState,
    setup: AIBreakoutSetupRecord,
    nowIso: string,
    recalcTriggerReason?: string,
    resistanceLevels?: number[],
    atr?: number | null
  ): void {
    const refEntry = round2(
      setup.entryPrice ?? setup.breakoutTriggerPrice ?? setup.currentPrice
    );
    const activeSl = round2(
      setup.manualStopLoss ?? setup.suggestedStopLoss ?? refEntry * 0.968
    );

    if (refEntry <= 0 || activeSl <= 0 || activeSl >= refEntry) return;

    const riskPerShare = Math.max(0.05, round2(refEntry - activeSl));
    const maxRiskInr =
      state.config.paperCapitalPerTradeInr * (state.config.maxRiskPerTradePct / 100);
    const qtyByRisk = Math.floor(maxRiskInr / riskPerShare);
    const qtyByCapital = Math.floor(state.config.paperCapitalPerTradeInr / refEntry);
    const quantity = Math.max(1, Math.min(qtyByRisk || 1, qtyByCapital || 1));

    const prevTp = setup.aiTargetPrice;
    const tpCalc = calculateAITargetPrice({
      entryPrice: refEntry,
      stopLossPrice: activeSl,
      consolidationLow: setup.consolidationLow,
      consolidationHigh: setup.consolidationHigh,
      supportZoneLow: setup.supportZoneLow,
      resistanceLevels,
      atr,
      minRiskRewardRatio: state.config.minRiskRewardRatio,
      nowIso,
    });

    setup.aiTargetPrice = tpCalc.targetPrice;
    setup.aiTargetRationale = tpCalc.targetRationale;
    setup.aiTargetConfidence = tpCalc.targetConfidence;
    setup.aiTargetRecalculatedAt = nowIso;
    setup.estimatedQuantity = quantity;
    setup.estimatedRiskInr = round2(riskPerShare * quantity);
    setup.estimatedRiskPct = round2((riskPerShare / refEntry) * 100);
    setup.estimatedRewardInr = round2(tpCalc.rewardFromEntryInr * quantity);
    setup.estimatedRiskReward = tpCalc.riskRewardRatio;

    if (prevTp !== null && prevTp !== tpCalc.targetPrice && recalcTriggerReason) {
      state.tpHistory.unshift({
        changeId: crypto.randomUUID(),
        setupId: setup.setupId,
        tradeId: setup.activePaperTradeId,
        symbol: setup.symbol,
        previousTp: prevTp,
        newTp: tpCalc.targetPrice,
        entryPrice: refEntry,
        rationale: `${tpCalc.targetRationale} (${recalcTriggerReason})`,
        confidence: tpCalc.targetConfidence,
        newRewardAmountInr: setup.estimatedRewardInr,
        newRiskRewardRatio: setup.estimatedRiskReward,
        recalculatedAt: nowIso,
      });
    }
  }

  private recordTransition(
    state: AIBreakoutPersistentState,
    params: {
      setupId: string;
      symbol: string;
      fromStage: AIBreakoutLifecycleStage | null;
      toStage: AIBreakoutLifecycleStage;
      reason: string;
      candleTimestamp: string | null;
      snapshot: Record<string, unknown>;
      nowIso: string;
    }
  ): void {
    if (params.fromStage === params.toStage) return;
    const transition: AIBreakoutStateTransitionRecord = {
      transitionId: crypto.randomUUID(),
      setupId: params.setupId,
      symbol: params.symbol,
      fromStage: params.fromStage,
      toStage: params.toStage,
      reason: params.reason,
      candleTimestamp: params.candleTimestamp,
      snapshot: params.snapshot,
      transitionedAt: params.nowIso,
    };
    state.transitions.unshift(transition);
  }
}

export const aiBreakoutLifecycleEngine = new AIBreakoutLifecycleEngine();

