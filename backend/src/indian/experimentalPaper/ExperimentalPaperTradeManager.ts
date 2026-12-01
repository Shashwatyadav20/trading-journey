import crypto from "node:crypto";
import { getAdminSupabaseClient } from "../../db/supabaseClient";
import { BrokerSafetyLock } from "../security/BrokerSafetyLock";
import { DailyRiskController, dailyRiskController as defaultDailyRiskController } from "../risk/DailyRiskController";

export type ExperimentalStrategyId = "STRATEGY_01" | "STRATEGY_02";
export type ExperimentalDesk = "SWING" | "FNO";
export type ExperimentalInstrumentType = "EQUITY" | "CE" | "PE" | "FUTIDX" | "SPREAD";
export type ExperimentalTradeSide = "LONG" | "SHORT";
export type ExperimentalTradeStatus = "OPEN" | "CLOSED" | "EXPIRED_SETTLED";
export type TrailingState = "NONE" | "BREAKEVEN" | "LOCKED_PROFIT";

export interface ChargesBreakdown {
  brokerageInr: number;
  sttInr: number;
  exchangeFeeInr: number;
  gstInr: number;
  sebiFeeInr: number;
  stampDutyInr: number;
  slippageInr: number;
  totalChargesInr: number;
}

export interface ExperimentalPaperConfig {
  strategyId: ExperimentalStrategyId;
  enabled: boolean;
  updatedAt: string;
  updatedBy: string | null;
}

export interface ExperimentalPaperTrade {
  tradeId: string;
  idempotencyKey: string;
  strategyId: ExperimentalStrategyId;
  strategyName: string;
  experimentalPaperMode: true;
  desk: ExperimentalDesk;
  underlying: string;
  instrumentType: ExperimentalInstrumentType;
  contractIdentifier: string;
  expiryIso: string | null;
  strike: number | null;
  lotSize: number;
  side: ExperimentalTradeSide;
  entryPrice: number;
  currentPrice: number;
  exitPrice: number | null;
  quantity: number;
  initialSl: number;
  currentSl: number;
  target: number;
  trailingState: TrailingState;
  chargesInr: number;
  chargesBreakdown: ChargesBreakdown;
  realizedPnlInr: number;
  unrealizedPnlInr: number;
  status: ExperimentalTradeStatus;
  entryTimestamp: string;
  exitTimestamp: string | null;
  exitReason: string | null;
  signalEvidence: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface ExperimentalPaperAuditEvent {
  eventId: string;
  tradeId: string | null;
  strategyId: ExperimentalStrategyId;
  eventType: string;
  eventPayload: Record<string, unknown>;
  createdAt: string;
}

export interface ExperimentalPaperStore {
  getConfig(strategyId: ExperimentalStrategyId): Promise<ExperimentalPaperConfig>;
  setConfig(strategyId: ExperimentalStrategyId, enabled: boolean, updatedBy: string): Promise<ExperimentalPaperConfig>;
  getTradeById(tradeId: string): Promise<ExperimentalPaperTrade | null>;
  getTradeByIdempotencyKey(key: string): Promise<ExperimentalPaperTrade | null>;
  listTrades(filter?: { strategyId?: ExperimentalStrategyId; status?: ExperimentalTradeStatus }): Promise<ExperimentalPaperTrade[]>;
  insertTrade(trade: ExperimentalPaperTrade): Promise<void>;
  updateTrade(trade: ExperimentalPaperTrade): Promise<void>;
  appendAuditEvent(event: ExperimentalPaperAuditEvent): Promise<void>;
  listAuditEvents(strategyId?: ExperimentalStrategyId): Promise<ExperimentalPaperAuditEvent[]>;
}

export class InMemoryExperimentalPaperStore implements ExperimentalPaperStore {
  private configs = new Map<ExperimentalStrategyId, ExperimentalPaperConfig>();
  private trades = new Map<string, ExperimentalPaperTrade>();
  private events: ExperimentalPaperAuditEvent[] = [];

  constructor() {
    const now = new Date().toISOString();
    this.configs.set("STRATEGY_01", { strategyId: "STRATEGY_01", enabled: false, updatedAt: now, updatedBy: "SYSTEM_DEFAULT_OFF" });
    this.configs.set("STRATEGY_02", { strategyId: "STRATEGY_02", enabled: false, updatedAt: now, updatedBy: "SYSTEM_BLOCKED_DEFAULT_OFF" });
  }

  async getConfig(strategyId: ExperimentalStrategyId): Promise<ExperimentalPaperConfig> {
    return { ...(this.configs.get(strategyId) ?? { strategyId, enabled: false, updatedAt: new Date().toISOString(), updatedBy: null }) };
  }

  async setConfig(strategyId: ExperimentalStrategyId, enabled: boolean, updatedBy: string): Promise<ExperimentalPaperConfig> {
    const cfg: ExperimentalPaperConfig = { strategyId, enabled, updatedAt: new Date().toISOString(), updatedBy };
    this.configs.set(strategyId, cfg);
    return { ...cfg };
  }

  async getTradeById(tradeId: string): Promise<ExperimentalPaperTrade | null> {
    const t = this.trades.get(tradeId);
    return t ? { ...t, chargesBreakdown: { ...t.chargesBreakdown }, signalEvidence: { ...t.signalEvidence } } : null;
  }

  async getTradeByIdempotencyKey(key: string): Promise<ExperimentalPaperTrade | null> {
    for (const t of this.trades.values()) {
      if (t.idempotencyKey === key) {
        return { ...t, chargesBreakdown: { ...t.chargesBreakdown }, signalEvidence: { ...t.signalEvidence } };
      }
    }
    return null;
  }

  async listTrades(filter?: { strategyId?: ExperimentalStrategyId; status?: ExperimentalTradeStatus }): Promise<ExperimentalPaperTrade[]> {
    const rows = Array.from(this.trades.values()).filter((t) => {
      if (filter?.strategyId && t.strategyId !== filter.strategyId) return false;
      if (filter?.status && t.status !== filter.status) return false;
      return true;
    });
    return rows.sort((a, b) => b.entryTimestamp.localeCompare(a.entryTimestamp)).map((t) => ({ ...t }));
  }

  async insertTrade(trade: ExperimentalPaperTrade): Promise<void> {
    for (const existing of this.trades.values()) {
      if (existing.idempotencyKey === trade.idempotencyKey) {
        throw new Error(`Duplicate idempotency_key: ${trade.idempotencyKey}`);
      }
      if (
        existing.status === "OPEN" &&
        existing.strategyId === trade.strategyId &&
        existing.underlying === trade.underlying &&
        existing.instrumentType === trade.instrumentType &&
        existing.contractIdentifier === trade.contractIdentifier
      ) {
        throw new Error(`Duplicate OPEN position for ${trade.strategyId}:${trade.contractIdentifier}`);
      }
    }
    this.trades.set(trade.tradeId, { ...trade });
  }

  async updateTrade(trade: ExperimentalPaperTrade): Promise<void> {
    if (!this.trades.has(trade.tradeId)) {
      throw new Error(`Trade not found: ${trade.tradeId}`);
    }
    this.trades.set(trade.tradeId, { ...trade });
  }

  async appendAuditEvent(event: ExperimentalPaperAuditEvent): Promise<void> {
    this.events.push({ ...event, eventPayload: { ...event.eventPayload } });
  }

  async listAuditEvents(strategyId?: ExperimentalStrategyId): Promise<ExperimentalPaperAuditEvent[]> {
    return this.events
      .filter((e) => !strategyId || e.strategyId === strategyId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
}

export class SupabaseExperimentalPaperStore implements ExperimentalPaperStore {
  private mapRowToTrade(r: any): ExperimentalPaperTrade {
    return {
      tradeId: r.trade_id,
      idempotencyKey: r.idempotency_key,
      strategyId: r.strategy_id,
      strategyName: r.strategy_name,
      experimentalPaperMode: true,
      desk: r.desk,
      underlying: r.underlying,
      instrumentType: r.instrument_type,
      contractIdentifier: r.contract_identifier,
      expiryIso: r.expiry_iso ?? null,
      strike: r.strike !== null && r.strike !== undefined ? Number(r.strike) : null,
      lotSize: Number(r.lot_size ?? 1),
      side: r.side,
      entryPrice: Number(r.entry_price),
      currentPrice: Number(r.current_price),
      exitPrice: r.exit_price !== null && r.exit_price !== undefined ? Number(r.exit_price) : null,
      quantity: Number(r.quantity),
      initialSl: Number(r.initial_sl),
      currentSl: Number(r.current_sl),
      target: Number(r.target),
      trailingState: r.trailing_state ?? "NONE",
      chargesInr: Number(r.charges_inr ?? 0),
      chargesBreakdown: r.charges_breakdown ?? {},
      realizedPnlInr: Number(r.realized_pnl_inr ?? 0),
      unrealizedPnlInr: Number(r.unrealized_pnl_inr ?? 0),
      status: r.status,
      entryTimestamp: r.entry_timestamp,
      exitTimestamp: r.exit_timestamp ?? null,
      exitReason: r.exit_reason ?? null,
      signalEvidence: r.signal_evidence ?? {},
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  }

  private mapTradeToRow(t: ExperimentalPaperTrade) {
    return {
      trade_id: t.tradeId,
      idempotency_key: t.idempotencyKey,
      strategy_id: t.strategyId,
      strategy_name: t.strategyName,
      experimental_paper_mode: true,
      desk: t.desk,
      underlying: t.underlying,
      instrument_type: t.instrumentType,
      contract_identifier: t.contractIdentifier,
      expiry_iso: t.expiryIso,
      strike: t.strike,
      lot_size: t.lotSize,
      side: t.side,
      entry_price: t.entryPrice,
      current_price: t.currentPrice,
      exit_price: t.exitPrice,
      quantity: t.quantity,
      initial_sl: t.initialSl,
      current_sl: t.currentSl,
      target: t.target,
      trailing_state: t.trailingState,
      charges_inr: t.chargesInr,
      charges_breakdown: t.chargesBreakdown,
      realized_pnl_inr: t.realizedPnlInr,
      unrealized_pnl_inr: t.unrealizedPnlInr,
      status: t.status,
      entry_timestamp: t.entryTimestamp,
      exit_timestamp: t.exitTimestamp,
      exit_reason: t.exitReason,
      signal_evidence: t.signalEvidence,
      created_at: t.createdAt,
      updated_at: t.updatedAt,
    };
  }

  async getConfig(strategyId: ExperimentalStrategyId): Promise<ExperimentalPaperConfig> {
    const supabase = getAdminSupabaseClient();
    const { data, error } = await (supabase as any)
      .from("experimental_paper_config")
      .select("*")
      .eq("strategy_id", strategyId)
      .maybeSingle();
    if (error) throw new Error(`Failed to read experimental_paper_config: ${error.message}`);
    if (!data) {
      return { strategyId, enabled: false, updatedAt: new Date().toISOString(), updatedBy: null };
    }
    return {
      strategyId: data.strategy_id,
      enabled: Boolean(data.enabled),
      updatedAt: data.updated_at,
      updatedBy: data.updated_by ?? null,
    };
  }

  async setConfig(strategyId: ExperimentalStrategyId, enabled: boolean, updatedBy: string): Promise<ExperimentalPaperConfig> {
    const supabase = getAdminSupabaseClient();
    const now = new Date().toISOString();
    const { data, error } = await (supabase as any)
      .from("experimental_paper_config")
      .upsert(
        { strategy_id: strategyId, enabled, updated_at: now, updated_by: updatedBy },
        { onConflict: "strategy_id" }
      )
      .select("*")
      .single();
    if (error) throw new Error(`Failed to update experimental_paper_config: ${error.message}`);
    return {
      strategyId: data.strategy_id,
      enabled: Boolean(data.enabled),
      updatedAt: data.updated_at,
      updatedBy: data.updated_by ?? null,
    };
  }

  async getTradeById(tradeId: string): Promise<ExperimentalPaperTrade | null> {
    const supabase = getAdminSupabaseClient();
    const { data, error } = await (supabase as any)
      .from("experimental_paper_trades")
      .select("*")
      .eq("trade_id", tradeId)
      .maybeSingle();
    if (error) throw new Error(`Failed to read trade ${tradeId}: ${error.message}`);
    return data ? this.mapRowToTrade(data) : null;
  }

  async getTradeByIdempotencyKey(key: string): Promise<ExperimentalPaperTrade | null> {
    const supabase = getAdminSupabaseClient();
    const { data, error } = await (supabase as any)
      .from("experimental_paper_trades")
      .select("*")
      .eq("idempotency_key", key)
      .maybeSingle();
    if (error) throw new Error(`Failed to query idempotency_key: ${error.message}`);
    return data ? this.mapRowToTrade(data) : null;
  }

  async listTrades(filter?: { strategyId?: ExperimentalStrategyId; status?: ExperimentalTradeStatus }): Promise<ExperimentalPaperTrade[]> {
    const supabase = getAdminSupabaseClient();
    let q = (supabase as any).from("experimental_paper_trades").select("*");
    if (filter?.strategyId) q = q.eq("strategy_id", filter.strategyId);
    if (filter?.status) q = q.eq("status", filter.status);
    const { data, error } = await q.order("entry_timestamp", { ascending: false });
    if (error) throw new Error(`Failed to list experimental_paper_trades: ${error.message}`);
    return (data || []).map((r: any) => this.mapRowToTrade(r));
  }

  async insertTrade(trade: ExperimentalPaperTrade): Promise<void> {
    const supabase = getAdminSupabaseClient();
    const { error } = await (supabase as any)
      .from("experimental_paper_trades")
      .insert(this.mapTradeToRow(trade));
    if (error) throw new Error(`Failed to insert experimental_paper_trade: ${error.message}`);
  }

  async updateTrade(trade: ExperimentalPaperTrade): Promise<void> {
    const supabase = getAdminSupabaseClient();
    const { error } = await (supabase as any)
      .from("experimental_paper_trades")
      .update(this.mapTradeToRow(trade))
      .eq("trade_id", trade.tradeId);
    if (error) throw new Error(`Failed to update experimental_paper_trade: ${error.message}`);
  }

  async appendAuditEvent(event: ExperimentalPaperAuditEvent): Promise<void> {
    const supabase = getAdminSupabaseClient();
    const { error } = await (supabase as any)
      .from("experimental_paper_audit_events")
      .insert({
        event_id: event.eventId,
        trade_id: event.tradeId,
        strategy_id: event.strategyId,
        event_type: event.eventType,
        event_payload: event.eventPayload,
        created_at: event.createdAt,
      });
    if (error) throw new Error(`Failed to insert experimental_paper_audit_event: ${error.message}`);
  }

  async listAuditEvents(strategyId?: ExperimentalStrategyId): Promise<ExperimentalPaperAuditEvent[]> {
    const supabase = getAdminSupabaseClient();
    let q = (supabase as any).from("experimental_paper_audit_events").select("*");
    if (strategyId) q = q.eq("strategy_id", strategyId);
    const { data, error } = await q.order("created_at", { ascending: false }).limit(200);
    if (error) throw new Error(`Failed to list experimental_paper_audit_events: ${error.message}`);
    return (data || []).map((r: any) => ({
      eventId: r.event_id,
      tradeId: r.trade_id ?? null,
      strategyId: r.strategy_id,
      eventType: r.event_type,
      eventPayload: r.event_payload ?? {},
      createdAt: r.created_at,
    }));
  }
}

export function calculateEquityRoundTripCharges(params: {
  entryPrice: number;
  exitPrice: number;
  quantity: number;
  slippageInr: number;
}): ChargesBreakdown {
  const buyValue = params.entryPrice * params.quantity;
  const sellValue = params.exitPrice * params.quantity;
  const turnover = buyValue + sellValue;
  const brokerageInr = 40; // ₹20 per executed leg (buy + sell)
  const sttInr = Math.round(turnover * 0.001 * 100) / 100; // 0.1% equity delivery STT on both sides
  const exchangeFeeInr = Math.round(turnover * 0.0000325 * 100) / 100;
  const sebiFeeInr = Math.round(turnover * 0.000001 * 100) / 100;
  const stampDutyInr = Math.round(buyValue * 0.00015 * 100) / 100; // 0.015% buy-side stamp duty
  const gstInr = Math.round((brokerageInr + exchangeFeeInr + sebiFeeInr) * 0.18 * 100) / 100;
  const slippageInr = Math.round(params.slippageInr * 100) / 100;
  const totalChargesInr =
    Math.round(
      (brokerageInr + sttInr + exchangeFeeInr + gstInr + sebiFeeInr + stampDutyInr + slippageInr) * 100
    ) / 100;
  return {
    brokerageInr,
    sttInr,
    exchangeFeeInr,
    gstInr,
    sebiFeeInr,
    stampDutyInr,
    slippageInr,
    totalChargesInr,
  };
}

export interface CreateSimulatedEntryInput {
  idempotencyKey: string;
  strategyId: ExperimentalStrategyId;
  strategyName: string;
  desk: ExperimentalDesk;
  underlying: string;
  instrumentType: ExperimentalInstrumentType;
  contractIdentifier: string;
  expiryIso?: string | null;
  strike?: number | null;
  lotSize?: number;
  side: ExperimentalTradeSide;
  referencePrice: number;
  bidPrice?: number;
  askPrice?: number;
  requestedQuantity: number;
  barVolume?: number;
  initialSl: number;
  target: number;
  slippageBps?: number;
  signalEvidence: Record<string, unknown>;
}

export interface SimulatedEntryResult {
  accepted: boolean;
  duplicate: boolean;
  trade: ExperimentalPaperTrade | null;
  reason: string;
}

export class ExperimentalPaperTradeManager {
  private readonly store: ExperimentalPaperStore;
  private readonly safetyLock: BrokerSafetyLock;
  private readonly riskController: DailyRiskController;
  private recoveredOpenTrades = new Map<string, ExperimentalPaperTrade>();

  constructor(params?: {
    store?: ExperimentalPaperStore;
    safetyLock?: BrokerSafetyLock;
    riskController?: DailyRiskController;
  }) {
    this.store = params?.store ?? new SupabaseExperimentalPaperStore();
    this.safetyLock = params?.safetyLock ?? new BrokerSafetyLock();
    this.riskController = params?.riskController ?? defaultDailyRiskController;
  }

  public assertSafetyLocks(): void {
    if (this.safetyLock.isLiveTrading() !== false || this.safetyLock.isBrokerExecutionEnabled() !== false) {
      throw new Error("SAFETY VIOLATION: LIVE_TRADING and BROKER_EXECUTION_ENABLED must remain false.");
    }
  }

  public async getStatus() {
    this.assertSafetyLocks();
    const [s01, s02, openTrades] = await Promise.all([
      this.store.getConfig("STRATEGY_01"),
      this.store.getConfig("STRATEGY_02"),
      this.store.listTrades({ status: "OPEN" }),
    ]);
    return {
      experimentalPaperMode: true,
      liveTrading: this.safetyLock.isLiveTrading(),
      brokerExecutionEnabled: this.safetyLock.isBrokerExecutionEnabled(),
      retirementManifestStatus: {
        STRATEGY_01: "RETIRED_RESEARCH_ONLY",
        STRATEGY_02: "RETIRED_RESEARCH_ONLY",
      },
      configs: {
        STRATEGY_01: s01,
        STRATEGY_02: { ...s02, enabled: false, blockedReason: "Blocked pending multi-index F&O data infrastructure." },
      },
      openTradesCount: openTrades.length,
      dailyRiskState: this.riskController.getState(),
    };
  }

  public async setStrategyEnabled(
    strategyId: ExperimentalStrategyId,
    enabled: boolean,
    updatedBy: string
  ): Promise<ExperimentalPaperConfig> {
    this.assertSafetyLocks();
    if (strategyId === "STRATEGY_02" && enabled) {
      throw new Error(
        "STRATEGY_02 experimental paper trading is blocked until multi-index F&O instrument master, option chains, FUTIDX quotes, and margin infrastructure are verified."
      );
    }
    const cfg = await this.store.setConfig(strategyId, enabled, updatedBy);
    await this.store.appendAuditEvent({
      eventId: crypto.randomUUID(),
      tradeId: null,
      strategyId,
      eventType: enabled ? "EXPERIMENTAL_OPT_IN_ENABLED" : "EXPERIMENTAL_OPT_IN_DISABLED",
      eventPayload: { enabled, updatedBy },
      createdAt: new Date().toISOString(),
    });
    return cfg;
  }

  public async isStrategyEnabled(strategyId: ExperimentalStrategyId): Promise<boolean> {
    if (strategyId === "STRATEGY_02") return false;
    const cfg = await this.store.getConfig(strategyId);
    return cfg.enabled === true;
  }

  public async recoverOpenTrades(): Promise<ExperimentalPaperTrade[]> {
    this.assertSafetyLocks();
    const open = await this.store.listTrades({ status: "OPEN" });
    this.recoveredOpenTrades.clear();
    for (const t of open) {
      this.recoveredOpenTrades.set(t.tradeId, t);
    }
    await this.store.appendAuditEvent({
      eventId: crypto.randomUUID(),
      tradeId: null,
      strategyId: "STRATEGY_01",
      eventType: "RESTART_RECOVERY_COMPLETED",
      eventPayload: { recoveredCount: open.length, tradeIds: open.map((t) => t.tradeId) },
      createdAt: new Date().toISOString(),
    });
    return open;
  }

  public getRecoveredOpenTrades(): ExperimentalPaperTrade[] {
    return Array.from(this.recoveredOpenTrades.values());
  }

  public async listTrades(filter?: { strategyId?: ExperimentalStrategyId; status?: ExperimentalTradeStatus }) {
    return this.store.listTrades(filter);
  }

  public async listAuditEvents(strategyId?: ExperimentalStrategyId) {
    return this.store.listAuditEvents(strategyId);
  }

  public async createSimulatedEntry(input: CreateSimulatedEntryInput): Promise<SimulatedEntryResult> {
    this.assertSafetyLocks();

    if (input.strategyId === "STRATEGY_02") {
      return {
        accepted: false,
        duplicate: false,
        trade: null,
        reason: "STRATEGY_02 experimental paper execution is disabled/blocked in Phase 5.1.",
      };
    }

    const enabled = await this.isStrategyEnabled(input.strategyId);
    if (!enabled) {
      return {
        accepted: false,
        duplicate: false,
        trade: null,
        reason: `${input.strategyId} experimental paper trading is disabled (default OFF).`,
      };
    }

    const riskState = this.riskController.getState();
    if (riskState.isTradeLocked) {
      await this.store.appendAuditEvent({
        eventId: crypto.randomUUID(),
        tradeId: null,
        strategyId: input.strategyId,
        eventType: "REJECTED_DAILY_RISK_LOCK",
        eventPayload: { idempotencyKey: input.idempotencyKey, lockReason: riskState.lockReason },
        createdAt: new Date().toISOString(),
      });
      return {
        accepted: false,
        duplicate: false,
        trade: null,
        reason: `DailyRiskController locked: ${riskState.lockReason}`,
      };
    }

    // 1. Idempotency check
    const existingByKey = await this.store.getTradeByIdempotencyKey(input.idempotencyKey);
    if (existingByKey) {
      return {
        accepted: true,
        duplicate: true,
        trade: existingByKey,
        reason: "Idempotent hit: trade already recorded.",
      };
    }

    // 2. Prevent duplicate OPEN position for same strategy + contract
    const openTrades = await this.store.listTrades({ strategyId: input.strategyId, status: "OPEN" });
    const dupOpen = openTrades.find(
      (t) =>
        t.underlying === input.underlying &&
        t.instrumentType === input.instrumentType &&
        t.contractIdentifier === input.contractIdentifier
    );
    if (dupOpen) {
      return {
        accepted: false,
        duplicate: true,
        trade: dupOpen,
        reason: `Duplicate OPEN position blocked for ${input.contractIdentifier}.`,
      };
    }

    if (!Number.isFinite(input.referencePrice) || input.referencePrice <= 0) {
      return { accepted: false, duplicate: false, trade: null, reason: "Invalid reference market price." };
    }

    // 3. Partial-fill cap (<= 5% of bar volume if provided)
    const lotSize = Math.max(1, Math.floor(input.lotSize ?? 1));
    let filledQty = Math.floor(input.requestedQuantity / lotSize) * lotSize;
    if (input.barVolume !== undefined && input.barVolume > 0) {
      const maxFillable = Math.floor((input.barVolume * 0.05) / lotSize) * lotSize;
      filledQty = Math.min(filledQty, maxFillable);
    }
    if (filledQty <= 0) {
      return { accepted: false, duplicate: false, trade: null, reason: "Filled quantity is 0 under liquidity/lot limits." };
    }

    // 4. Conservative fill price using bid/ask when available, else slippageBps (default 8 bps)
    const slippageRate = (input.slippageBps ?? 8) / 10_000;
    let baseFill = input.referencePrice;
    if (input.side === "LONG" && input.askPrice && input.askPrice > 0) {
      baseFill = Math.max(input.referencePrice, input.askPrice);
    } else if (input.side === "SHORT" && input.bidPrice && input.bidPrice > 0) {
      baseFill = Math.min(input.referencePrice, input.bidPrice);
    }
    const entryPrice =
      Math.round(
        (input.side === "LONG" ? baseFill * (1 + slippageRate) : baseFill * (1 - slippageRate)) * 100
      ) / 100;

    // Validate SL hasn't already been breached by fill
    const slBreached =
      input.side === "LONG" ? entryPrice <= input.initialSl : entryPrice >= input.initialSl;
    if (slBreached) {
      return { accepted: false, duplicate: false, trade: null, reason: "Simulated fill breached initial structural SL." };
    }

    const entrySlippageInr = Math.abs(entryPrice - input.referencePrice) * filledQty;
    const estCharges = calculateEquityRoundTripCharges({
      entryPrice,
      exitPrice: entryPrice,
      quantity: filledQty,
      slippageInr: entrySlippageInr,
    });

    const nowIso = new Date().toISOString();
    const trade: ExperimentalPaperTrade = {
      tradeId: `EXP-${input.strategyId}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
      idempotencyKey: input.idempotencyKey,
      strategyId: input.strategyId,
      strategyName: input.strategyName,
      experimentalPaperMode: true,
      desk: input.desk,
      underlying: input.underlying,
      instrumentType: input.instrumentType,
      contractIdentifier: input.contractIdentifier,
      expiryIso: input.expiryIso ?? null,
      strike: input.strike ?? null,
      lotSize,
      side: input.side,
      entryPrice,
      currentPrice: entryPrice,
      exitPrice: null,
      quantity: filledQty,
      initialSl: input.initialSl,
      currentSl: input.initialSl,
      target: input.target,
      trailingState: "NONE",
      chargesInr: estCharges.totalChargesInr,
      chargesBreakdown: estCharges,
      realizedPnlInr: 0,
      unrealizedPnlInr: -estCharges.totalChargesInr,
      status: "OPEN",
      entryTimestamp: nowIso,
      exitTimestamp: null,
      exitReason: null,
      signalEvidence: input.signalEvidence,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    await this.store.insertTrade(trade);
    this.recoveredOpenTrades.set(trade.tradeId, trade);
    await this.store.appendAuditEvent({
      eventId: crypto.randomUUID(),
      tradeId: trade.tradeId,
      strategyId: trade.strategyId,
      eventType: "ENTRY_FILLED",
      eventPayload: {
        idempotencyKey: trade.idempotencyKey,
        underlying: trade.underlying,
        side: trade.side,
        entryPrice: trade.entryPrice,
        quantity: trade.quantity,
        initialSl: trade.initialSl,
        target: trade.target,
        chargesInr: trade.chargesInr,
      },
      createdAt: nowIso,
    });

    return { accepted: true, duplicate: false, trade, reason: "Simulated entry filled." };
  }

  /**
   * Evaluates a completed bar or live quote against an OPEN trade:
   * 1. Checks gap-through-SL at open
   * 2. Conservative SL-before-target intra-bar ordering
   * 3. Non-widening dynamic TSL (+1R -> breakeven, +1.5R -> +0.5R lock)
   */
  public async evaluateBarForTrade(params: {
    tradeId: string;
    bar: { open: number; high: number; low: number; close: number };
    slippageBps?: number;
  }): Promise<ExperimentalPaperTrade> {
    this.assertSafetyLocks();
    const trade = await this.store.getTradeById(params.tradeId);
    if (!trade) throw new Error(`Trade not found: ${params.tradeId}`);
    if (trade.status !== "OPEN") return trade;

    const { bar } = params;
    const slippageRate = (params.slippageBps ?? 8) / 10_000;
    let exitPriceRaw: number | null = null;
    let exitReason: string | null = null;

    // 1. Gap-through-SL at open
    const gapHit =
      trade.side === "LONG" ? bar.open <= trade.currentSl : bar.open >= trade.currentSl;
    if (gapHit) {
      exitPriceRaw = bar.open;
      exitReason = trade.trailingState === "NONE" ? "GAP_THROUGH_SL" : "GAP_THROUGH_TSL";
    } else {
      // 2. Conservative SL-before-target check
      const slHit = trade.side === "LONG" ? bar.low <= trade.currentSl : bar.high >= trade.currentSl;
      if (slHit) {
        exitPriceRaw = trade.currentSl;
        exitReason = trade.trailingState === "NONE" ? "SL_HIT" : "TSL_HIT";
      } else {
        const targetHit =
          trade.side === "LONG" ? bar.high >= trade.target : bar.low <= trade.target;
        if (targetHit) {
          exitPriceRaw = trade.target;
          exitReason = "TARGET_HIT";
        }
      }
    }

    if (exitPriceRaw !== null && exitReason !== null) {
      return this.closeTradeInternal(trade, exitPriceRaw, exitReason, slippageRate);
    }

    // 3. Non-widening dynamic TSL update
    const initialRisk = Math.abs(trade.entryPrice - trade.initialSl);
    const favorableMove =
      trade.side === "LONG" ? bar.close - trade.entryPrice : trade.entryPrice - bar.close;
    const rMult = initialRisk > 0 ? favorableMove / initialRisk : 0;

    let newSl = trade.currentSl;
    let newTrailingState = trade.trailingState;
    if (rMult >= 1.5) {
      const lock =
        trade.side === "LONG"
          ? trade.entryPrice + 0.5 * initialRisk
          : trade.entryPrice - 0.5 * initialRisk;
      if ((trade.side === "LONG" && lock > newSl) || (trade.side === "SHORT" && lock < newSl)) {
        newSl = Math.round(lock * 100) / 100;
        newTrailingState = "LOCKED_PROFIT";
      }
    } else if (rMult >= 1.0) {
      if (
        (trade.side === "LONG" && trade.entryPrice > newSl) ||
        (trade.side === "SHORT" && trade.entryPrice < newSl)
      ) {
        newSl = trade.entryPrice;
        newTrailingState = "BREAKEVEN";
      }
    }

    const grossUnrealized =
      trade.side === "LONG"
        ? (bar.close - trade.entryPrice) * trade.quantity
        : (trade.entryPrice - bar.close) * trade.quantity;
    const updated: ExperimentalPaperTrade = {
      ...trade,
      currentPrice: bar.close,
      currentSl: newSl,
      trailingState: newTrailingState,
      unrealizedPnlInr: Math.round((grossUnrealized - trade.chargesInr) * 100) / 100,
      updatedAt: new Date().toISOString(),
    };
    await this.store.updateTrade(updated);
    this.recoveredOpenTrades.set(updated.tradeId, updated);
    if (newSl !== trade.currentSl) {
      await this.store.appendAuditEvent({
        eventId: crypto.randomUUID(),
        tradeId: updated.tradeId,
        strategyId: updated.strategyId,
        eventType: "TSL_UPDATED",
        eventPayload: { prevSl: trade.currentSl, newSl, trailingState: newTrailingState },
        createdAt: updated.updatedAt,
      });
    }
    return updated;
  }

  public async emergencyCloseTrade(params: {
    tradeId: string;
    marketPrice: number;
    actor: string;
    slippageBps?: number;
  }): Promise<ExperimentalPaperTrade> {
    this.assertSafetyLocks();
    const trade = await this.store.getTradeById(params.tradeId);
    if (!trade) throw new Error(`Trade not found: ${params.tradeId}`);
    if (trade.status !== "OPEN") {
      throw new Error(`Trade ${params.tradeId} is already ${trade.status}.`);
    }
    if (!Number.isFinite(params.marketPrice) || params.marketPrice <= 0) {
      throw new Error("Valid positive marketPrice is required for emergency close.");
    }
    const slippageRate = (params.slippageBps ?? 8) / 10_000;
    return this.closeTradeInternal(trade, params.marketPrice, `MANUAL_EMERGENCY_CLOSE:${params.actor}`, slippageRate);
  }

  private async closeTradeInternal(
    trade: ExperimentalPaperTrade,
    rawExitPrice: number,
    exitReason: string,
    slippageRate: number
  ): Promise<ExperimentalPaperTrade> {
    const exitPrice =
      Math.round(
        (trade.side === "LONG" ? rawExitPrice * (1 - slippageRate) : rawExitPrice * (1 + slippageRate)) * 100
      ) / 100;
    const exitSlippageInr = Math.abs(rawExitPrice - exitPrice) * trade.quantity;
    const totalSlippageInr = (trade.chargesBreakdown?.slippageInr ?? 0) + exitSlippageInr;
    const finalCharges = calculateEquityRoundTripCharges({
      entryPrice: trade.entryPrice,
      exitPrice,
      quantity: trade.quantity,
      slippageInr: totalSlippageInr,
    });

    const grossPnl =
      trade.side === "LONG"
        ? (exitPrice - trade.entryPrice) * trade.quantity
        : (trade.entryPrice - exitPrice) * trade.quantity;
    const realizedPnlInr = Math.round((grossPnl - finalCharges.totalChargesInr) * 100) / 100;
    const nowIso = new Date().toISOString();

    const closed: ExperimentalPaperTrade = {
      ...trade,
      currentPrice: exitPrice,
      exitPrice,
      chargesInr: finalCharges.totalChargesInr,
      chargesBreakdown: finalCharges,
      realizedPnlInr,
      unrealizedPnlInr: 0,
      status: "CLOSED",
      exitTimestamp: nowIso,
      exitReason,
      updatedAt: nowIso,
    };

    await this.store.updateTrade(closed);
    this.recoveredOpenTrades.delete(closed.tradeId);
    await this.store.appendAuditEvent({
      eventId: crypto.randomUUID(),
      tradeId: closed.tradeId,
      strategyId: closed.strategyId,
      eventType: exitReason.startsWith("MANUAL_EMERGENCY_CLOSE") ? "MANUAL_EMERGENCY_CLOSE" : "TRADE_CLOSED",
      eventPayload: { exitPrice, exitReason, realizedPnlInr, chargesInr: finalCharges.totalChargesInr },
      createdAt: nowIso,
    });
    return closed;
  }
}

export const experimentalPaperTradeManager = new ExperimentalPaperTradeManager();

