import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { SupabasePaperOperationsStorageAdapter } from "./SupabasePaperStorageAdapters";
import { DailyRiskController } from "../indian/risk/DailyRiskController";
import { DEFAULT_NIFTY_CONFIG, type NiftyConfig } from "../indian/config/niftyConfig";
import { BrokerSafetyLock } from "../indian/security/BrokerSafetyLock";
import {
  PaperPersistenceManager,
  paperPersistenceManager as defaultPaperPersistenceManager,
} from "../indian/persistence/PaperPersistenceManager";
import { normalizeNseSymbol } from "../../../lib/market/canonicalPriceTypes";
import {
  AI_BREAKOUT_AUTO_PAPER_ENABLED_DEFAULT,
  PHASE13_BROKER_EXECUTION_ENABLED,
  PHASE13_DEFAULT_STARTING_CAPITAL_INR,
  PHASE13_DEFAULT_STALE_PRICE_THRESHOLD_MS,
  PHASE13_LIVE_TRADING_ENABLED,
  type PaperAccountOverview,
  type PaperDailyRiskSnapshot,
  type PaperMarketDataIssueType,
  type PaperMonitoredPosition,
  type PaperOperationalAlertRecord,
  type PaperOperationalAlertType,
  type PaperOperationalHealthStatus,
  type PaperPositionDataFreshness,
  type PaperPositionLifecycleStatus,
  type PaperSystemStatus,
  type PaperTradeExitReason,
  type PaperTradingOperationsSnapshot,
} from "../../../lib/paper/paperTradingOperationsTypes";

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

const VALID_POSITION_STATUS_TRANSITIONS: Readonly<
  Record<PaperPositionLifecycleStatus, ReadonlySet<PaperPositionLifecycleStatus>>
> = {
  PENDING: new Set(["OPEN", "CLOSED"]),
  OPEN: new Set(["CLOSING", "CLOSED"]),
  CLOSING: new Set(["CLOSED"]),
  CLOSED: new Set([]), // Strictly terminal — closed positions can NEVER reopen
};

export interface PaperSignalEntryInput {
  signalId: string;
  symbol: string;
  companyName?: string;
  exchange?: "NSE" | "BSE" | "NFO";
  strategy: string;
  side?: "LONG" | "SHORT";
  entryPrice: number;
  stopLossPrice: number | null | undefined;
  manualSlOnly?: boolean;
  targetPrice?: number | null | undefined;
  allowOptionalTarget?: boolean;
  trailingStopEnabled?: boolean;
  trailingStopDistance?: number | null;
  quantity?: number | null;
  allocatedCapitalInr?: number;
  maxRiskPct?: number;
  signalTimestampIso?: string;
  dataTimestampIso?: string;
  preferredTradeId?: string;
}

export interface PaperMarketPriceTickInput {
  symbol: string;
  price?: number | null;
  candle?: {
    timestampIso: string;
    open: number;
    high: number;
    low: number;
    close: number;
    isComplete?: boolean;
  } | null;
  timestampIso?: string;
  referenceNowIso?: string;
  strategyExitSignal?: boolean;
  strategyExitReason?: string;
}

export interface PaperOperationsStorageAdapter {
  loadSnapshot(): PaperTradingOperationsPersistedData | null;
  saveSnapshot(data: PaperTradingOperationsPersistedData): void;
}

export interface PaperTradingOperationsPersistedData {
  startingCapitalInr: number;
  peakEquityInr: number;
  engineRunning: boolean;
  marketDataConnection: "CONNECTED" | "DEGRADED" | "STALE" | "DISCONNECTED";
  scannerStatus: "ACTIVE" | "IDLE" | "COMPLETED" | "DEGRADED";
  lastScannerRunIso: string | null;
  lastMarketUpdateIso: string | null;
  positions: PaperMonitoredPosition[];
  alerts: PaperOperationalAlertRecord[];
  processedSignalMap: Array<[string, string]>; // [signalKey, tradeId]
  dailyRiskState: {
    dateStr: string;
    dailyPnl: number;
    dailyLossLimit: number;
    dailyProfitTarget: number;
    tradesCountToday: number;
    openTradesCreatedToday: number;
    maxTradesPerDay: number;
    consecutiveLosses: number;
    maxConsecutiveLosses: number;
    isDailyLossLocked: boolean;
    isDailyProfitLocked: boolean;
    isTradeLocked: boolean;
    lockReason: string | null;
  };
}

export class FilePaperOperationsStorageAdapter implements PaperOperationsStorageAdapter {
  private readonly filePath: string;

  constructor(filePath?: string) {
    const backendPath = path.resolve(
      process.cwd(),
      "backend/data/research/paper_trading_operations_state.json"
    );
    const localPath = path.resolve(
      process.cwd(),
      "data/research/paper_trading_operations_state.json"
    );
    this.filePath =
      filePath ??
      (fs.existsSync(path.dirname(backendPath)) ? backendPath : localPath);
  }

  public loadSnapshot(): PaperTradingOperationsPersistedData | null {
    try {
      if (!fs.existsSync(this.filePath)) return null;
      const raw = fs.readFileSync(this.filePath, "utf8");
      return JSON.parse(raw) as PaperTradingOperationsPersistedData;
    } catch {
      return null;
    }
  }

  public saveSnapshot(data: PaperTradingOperationsPersistedData): void {
    const dir = path.dirname(this.filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(this.filePath, JSON.stringify(data, null, 2), "utf8");
  }
}

export class InMemoryPaperOperationsStorageAdapter implements PaperOperationsStorageAdapter {
  private snapshot: PaperTradingOperationsPersistedData | null = null;
  private shouldFailOnSave = false;
  private failureMessage = "Simulated database persistence write failure";

  public setSimulateFailure(shouldFail: boolean, message?: string): void {
    this.shouldFailOnSave = shouldFail;
    if (message) this.failureMessage = message;
  }

  public loadSnapshot(): PaperTradingOperationsPersistedData | null {
    return this.snapshot ? structuredClone(this.snapshot) : null;
  }

  public saveSnapshot(data: PaperTradingOperationsPersistedData): void {
    if (this.shouldFailOnSave) {
      throw new Error(this.failureMessage);
    }
    this.snapshot = structuredClone(data);
  }
}

export class PaperTradingOperationsEngine {
  private readonly storage: PaperOperationsStorageAdapter;
  private readonly riskController: DailyRiskController;
  private readonly riskConfig: NiftyConfig;
  private readonly safetyLock: BrokerSafetyLock;
  private readonly persistenceManager: PaperPersistenceManager;
  private readonly staleThresholdMs: number;

  private startingCapitalInr: number = PHASE13_DEFAULT_STARTING_CAPITAL_INR;
  private peakEquityInr: number = PHASE13_DEFAULT_STARTING_CAPITAL_INR;
  private engineRunning = true;
  private recoveryInProgress = false;
  private marketDataConnection: "CONNECTED" | "DEGRADED" | "STALE" | "DISCONNECTED" =
    "CONNECTED";
  private scannerStatus: "ACTIVE" | "IDLE" | "COMPLETED" | "DEGRADED" = "COMPLETED";
  private lastScannerRunIso: string | null = "2026-11-27T09:15:00.000Z";
  private lastMarketUpdateIso: string | null = null;
  private databaseHealth: "HEALTHY" | "PERSISTENCE_FAILURE" = "HEALTHY";
  private databaseLastError: string | null = null;

  private readonly positionsById = new Map<string, PaperMonitoredPosition>();
  private readonly lastRealUpdateMsByTradeId = new Map<string, number>();
  private readonly processedSignalMap = new Map<string, string>(); // signalId -> tradeId
  private readonly inFlightSignals = new Set<string>(); // concurrency guard
  private readonly alerts: PaperOperationalAlertRecord[] = [];
  private openTradesCreatedToday = 0;
  private currentDateStr: string;

  constructor(options?: {
    storage?: PaperOperationsStorageAdapter;
    riskController?: DailyRiskController;
    riskConfig?: NiftyConfig;
    safetyLock?: BrokerSafetyLock;
    persistenceManager?: PaperPersistenceManager;
    startingCapitalInr?: number;
    staleThresholdMs?: number;
    autoRecoverOnInit?: boolean;
  }) {
    this.riskConfig = options?.riskConfig ?? DEFAULT_NIFTY_CONFIG;
    this.riskController =
      options?.riskController ?? new DailyRiskController(this.riskConfig);
    this.safetyLock = options?.safetyLock ?? new BrokerSafetyLock();
    this.persistenceManager =
      options?.persistenceManager ?? defaultPaperPersistenceManager;
    this.storage =
      options?.storage ??
      (process.env.NODE_ENV === "production"
        ? new SupabasePaperOperationsStorageAdapter()
        : new FilePaperOperationsStorageAdapter());
    this.startingCapitalInr =
      options?.startingCapitalInr ?? PHASE13_DEFAULT_STARTING_CAPITAL_INR;
    this.peakEquityInr = this.startingCapitalInr;
    this.staleThresholdMs =
      options?.staleThresholdMs ?? PHASE13_DEFAULT_STALE_PRICE_THRESHOLD_MS;
    this.currentDateStr = new Date().toISOString().split("T")[0];

    if (options?.autoRecoverOnInit !== false) {
      this.recoverFromRestart({ silentAlert: true });
    }
  }

  /**
   * Asserts that live trading and real broker order execution are permanently disabled.
   */
  public assertPaperSafetyInvariants(): void {
    if (
      PHASE13_LIVE_TRADING_ENABLED !== false ||
      PHASE13_BROKER_EXECUTION_ENABLED !== false ||
      this.safetyLock.isLiveTrading() !== false ||
      this.safetyLock.isBrokerExecutionEnabled() !== false ||
      this.safetyLock.getLiveBrokerOrderCount() !== 0
    ) {
      throw new Error(
        "CRITICAL SAFETY VIOLATION: Live trading or broker execution detected in PaperTradingOperationsEngine."
      );
    }
  }

  private checkDateRollover(nowIso = new Date().toISOString()): void {
    const todayStr = nowIso.split("T")[0];
    if (todayStr !== this.currentDateStr) {
      const hadPriorActivityOnCurrentDate =
        this.positionsById.size > 0 || this.openTradesCreatedToday > 0;
      this.currentDateStr = todayStr;
      this.openTradesCreatedToday = 0;
      if (hadPriorActivityOnCurrentDate) {
        this.riskController.resetDailyState();
      }
    }
  }

  /**
   * Synchronizes and returns the exact total number of trades active or closed today,
   * counting both closed trades recorded directly in DailyRiskController and currently
   * open positions created today in PaperTradingOperationsEngine.
   */
  private getEffectiveDailyTradesCount(): {
    effectiveTradesCount: number;
    openPositionsTodayCount: number;
    trackedPositionsTodayCount: number;
  } {
    const rawRisk = this.riskController.getState();
    let openPositionsTodayCount = 0;
    let trackedPositionsTodayCount = 0;

    for (const p of this.positionsById.values()) {
      if (p.entryTimestampIso.startsWith(this.currentDateStr)) {
        trackedPositionsTodayCount += 1;
        if (p.status === "OPEN") {
          openPositionsTodayCount += 1;
        }
      }
    }

    // If DailyRiskController was explicitly reset to 0 and there are no tracked positions today, sync counter
    if (
      rawRisk.tradesCountToday === 0 &&
      rawRisk.dailyPnl === 0 &&
      !rawRisk.isTradeLocked &&
      trackedPositionsTodayCount === 0
    ) {
      this.openTradesCreatedToday = 0;
    } else if (trackedPositionsTodayCount > this.openTradesCreatedToday) {
      this.openTradesCreatedToday = trackedPositionsTodayCount;
    }

    const effectiveTradesCount = Math.max(
      this.openTradesCreatedToday,
      trackedPositionsTodayCount,
      rawRisk.tradesCountToday + openPositionsTodayCount
    );

    return {
      effectiveTradesCount,
      openPositionsTodayCount,
      trackedPositionsTodayCount,
    };
  }

  /**
   * Validates position status transition rules.
   * Ensures CLOSED positions can never reopen or transition to any other state.
   */
  public validateStatusTransition(
    fromStatus: PaperPositionLifecycleStatus,
    toStatus: PaperPositionLifecycleStatus
  ): void {
    if (fromStatus === "CLOSED") {
      throw new Error(
        `CLOSED_POSITION_IMMUTABLE: Closed paper position cannot transition from CLOSED to ${toStatus}.`
      );
    }
    const allowed = VALID_POSITION_STATUS_TRANSITIONS[fromStatus];
    if (!allowed || !allowed.has(toStatus)) {
      throw new Error(
        `INVALID_STATUS_TRANSITION: Cannot transition paper position from ${fromStatus} to ${toStatus}.`
      );
    }
  }

  /**
   * Calculates deterministic position quantity based on capital, risk %, entry price, and stop-loss distance.
   */
  public calculatePositionQuantity(params: {
    entryPrice: number;
    stopLossPrice: number;
    allocatedCapitalInr?: number;
    maxRiskPct?: number;
    requestedQuantity?: number | null;
  }): number {
    if (
      params.requestedQuantity !== undefined &&
      params.requestedQuantity !== null
    ) {
      if (
        !Number.isFinite(params.requestedQuantity) ||
        params.requestedQuantity <= 0 ||
        !Number.isInteger(params.requestedQuantity)
      ) {
        throw new Error(
          `INVALID_QUANTITY: Position quantity must be a positive integer (received ${String(params.requestedQuantity)}).`
        );
      }
      return params.requestedQuantity;
    }

    const capital = params.allocatedCapitalInr ?? 100_000;
    const maxRiskPct = params.maxRiskPct ?? this.riskConfig.maxCapitalRiskPctPerTrade;
    const riskPerUnit = Math.abs(params.entryPrice - params.stopLossPrice);
    if (!Number.isFinite(riskPerUnit) || riskPerUnit <= 0) {
      throw new Error("INVALID_STOP_DISTANCE: Entry price and Stop Loss cannot be identical.");
    }

    const maxRiskInr = capital * (maxRiskPct / 100);
    const qtyByRisk = Math.floor(maxRiskInr / riskPerUnit);
    const qtyByCapital = Math.floor(capital / params.entryPrice);
    return Math.max(1, Math.min(qtyByRisk || 1, qtyByCapital || 1));
  }

  /**
   * Creates a new paper trade from a validated signal.
   * Enforces:
   * - Engine running check
   * - BrokerSafetyLock paper-only invariant
   * - Duplicate signal idempotency & concurrency lock
   * - No duplicate active position for same symbol + strategy
   * - Backend DailyRiskController enforcement (₹5,000 loss limit, ₹1,000 profit target, 3 max trades/day, 2 max consecutive losses)
   * - Mandatory initial stop loss
   * - Target validation (optional only when allowOptionalTarget=true)
   * - Deterministic position sizing
   */
  public executePaperSignalEntry(input: PaperSignalEntryInput): PaperMonitoredPosition {
    this.assertPaperSafetyInvariants();

    const nowIso =
      input.signalTimestampIso ??
      (this.lastMarketUpdateIso
        ? this.lastMarketUpdateIso
        : new Date().toISOString());
    this.checkDateRollover(nowIso);

    if (!this.engineRunning) {
      this.emitAlert({
        alertType: "ENGINE_STOPPED",
        severity: "CRITICAL",
        title: "Paper Engine Stopped — Entry Blocked",
        message: `New paper trade for ${input.symbol} blocked because Paper Trading Engine is currently STOPPED.`,
        symbol: input.symbol,
        originatingSignalId: input.signalId,
        dedupKey: `ENGINE_STOPPED_ENTRY_BLOCK`,
        nowIso,
      });
      throw new Error("PAPER_ENGINE_STOPPED: Cannot open new paper trade while engine is stopped.");
    }

    const signalId = (input.signalId || "").trim();
    if (!signalId) {
      throw new Error("MISSING_SIGNAL_ID: Every paper trade must store a valid originating signalId.");
    }

    const symbol = (input.symbol || "").trim().toUpperCase();
    if (!symbol) {
      throw new Error("INVALID_SYMBOL: Symbol is required.");
    }

    const strategy = (input.strategy || "").trim();
    if (!strategy) {
      throw new Error("INVALID_STRATEGY: Strategy name is required.");
    }

    // Concurrency & Duplicate Signal Prevention
    if (this.inFlightSignals.has(signalId)) {
      throw new Error(
        `CONCURRENT_DUPLICATE_SIGNAL_BLOCKED: Signal ${signalId} is already being processed.`
      );
    }

    if (this.processedSignalMap.has(signalId)) {
      throw new Error(
        `DUPLICATE_SIGNAL_BLOCKED: Signal ${signalId} has already created paper trade ${this.processedSignalMap.get(signalId)}.`
      );
    }

    // Active Position Duplicate Check (same symbol + strategy cannot open a second concurrent position)
    for (const pos of this.positionsById.values()) {
      if (
        pos.status === "OPEN" &&
        pos.symbol === symbol &&
        pos.strategy === strategy
      ) {
        throw new Error(
          `DUPLICATE_ACTIVE_POSITION_BLOCKED: ${symbol} (${strategy}) already has an open paper position (${pos.tradeId}).`
        );
      }
    }

    this.inFlightSignals.add(signalId);
    try {
      // Backend Risk Control Check (DailyRiskController)
      const riskVerdict = this.evaluateBackendRiskGate(nowIso, symbol, signalId);
      if (!riskVerdict.allowed) {
        throw new Error(`RISK_LOCKED: ${riskVerdict.reason}`);
      }

      const side = input.side ?? "LONG";
      const entryPrice = round2(input.entryPrice);
      if (!Number.isFinite(entryPrice) || entryPrice <= 0) {
        throw new Error(
          `INVALID_ENTRY_PRICE: Entry price must be a positive finite number (received ${String(input.entryPrice)}).`
        );
      }

      // Mandatory Initial Stop Loss Check
      if (
        input.stopLossPrice === null ||
        input.stopLossPrice === undefined ||
        !Number.isFinite(input.stopLossPrice) ||
        input.stopLossPrice <= 0
      ) {
        throw new Error(
          `MANDATORY_STOP_LOSS_MISSING: Initial stop loss is mandatory for all paper trades (${symbol}).`
        );
      }

      const stopLossPrice = round2(input.stopLossPrice);
      if (side === "LONG" && stopLossPrice >= entryPrice) {
        throw new Error(
          `INVALID_STOP_LOSS_DIRECTION: For LONG position on ${symbol}, Stop Loss (₹${stopLossPrice}) must be strictly below Entry Price (₹${entryPrice}).`
        );
      }
      if (side === "SHORT" && stopLossPrice <= entryPrice) {
        throw new Error(
          `INVALID_STOP_LOSS_DIRECTION: For SHORT position on ${symbol}, Stop Loss (₹${stopLossPrice}) must be strictly above Entry Price (₹${entryPrice}).`
        );
      }

      // Target Check (Optional ONLY when existing strategy logic explicitly permits it)
      const targetOptionalPermitted = Boolean(input.allowOptionalTarget);
      let targetPrice: number | null = null;
      if (input.targetPrice !== null && input.targetPrice !== undefined) {
        if (!Number.isFinite(input.targetPrice) || input.targetPrice <= 0) {
          throw new Error(
            `INVALID_TARGET_PRICE: Target price must be positive (received ${String(input.targetPrice)}).`
          );
        }
        targetPrice = round2(input.targetPrice);
        if (side === "LONG" && targetPrice <= entryPrice) {
          throw new Error(
            `INVALID_TARGET_DIRECTION: For LONG position on ${symbol}, Target (₹${targetPrice}) must be strictly above Entry Price (₹${entryPrice}).`
          );
        }
        if (side === "SHORT" && targetPrice >= entryPrice) {
          throw new Error(
            `INVALID_TARGET_DIRECTION: For SHORT position on ${symbol}, Target (₹${targetPrice}) must be strictly below Entry Price (₹${entryPrice}).`
          );
        }
      } else if (!targetOptionalPermitted) {
        throw new Error(
          `MANDATORY_TARGET_MISSING: Target price is required for strategy ${strategy} unless optional target is explicitly permitted.`
        );
      }

      const quantity = this.calculatePositionQuantity({
        entryPrice,
        stopLossPrice,
        allocatedCapitalInr: input.allocatedCapitalInr,
        maxRiskPct: input.maxRiskPct,
        requestedQuantity: input.quantity,
      });

      const allocatedCapitalInr = round2(entryPrice * quantity);
      const riskPerShare = Math.abs(entryPrice - stopLossPrice);
      const riskExposureInr = round2(riskPerShare * quantity);
      const riskExposurePct = round2((riskPerShare / entryPrice) * 100);

      const tradeId =
        input.preferredTradeId ??
        `P13-PAPER-${symbol}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
      const idempotencyKey = `P13_IDEMP::${signalId}::${symbol}::${strategy}`;
      const priceTs = input.dataTimestampIso ?? nowIso;

      // Validate status transition PENDING -> OPEN
      this.validateStatusTransition("PENDING", "OPEN");

      const position: PaperMonitoredPosition = {
        tradeId,
        originatingSignalId: signalId,
        idempotencyKey,
        symbol,
        companyName: input.companyName ?? symbol,
        exchange: input.exchange ?? "NSE",
        strategy,
        side,
        status: "OPEN",
        entryPrice,
        originalEntryPrice: entryPrice,
        currentPrice: entryPrice,
        lastReliablePrice: entryPrice,
        lastReliablePriceTimestampIso: priceTs,
        lastPriceUpdateTimestampIso: priceTs,
        quantity,
        allocatedCapitalInr,
        initialStopLossPrice: stopLossPrice,
        stopLossPrice,
        manualSlOnly: Boolean(input.manualSlOnly),
        trailingStopEnabled: Boolean(input.trailingStopEnabled),
        trailingStopDistance:
          input.trailingStopEnabled && input.trailingStopDistance
            ? round2(input.trailingStopDistance)
            : null,
        targetPrice,
        targetOptionalPermitted,
        unrealizedPnlInr: 0,
        unrealizedPnlPct: 0,
        realizedPnlInr: null,
        realizedPnlPct: null,
        riskExposureInr,
        riskExposurePct,
        entryTimestampIso: nowIso,
        exitTimestampIso: null,
        exitPrice: null,
        exitReason: null,
        positionAgeSeconds: 0,
        durationSeconds: 0,
        dataFreshness: "FRESH",
        dataWarningReason: null,
        updatedAtIso: nowIso,
      };

      this.positionsById.set(tradeId, position);
      this.lastRealUpdateMsByTradeId.set(tradeId, Date.now());
      this.processedSignalMap.set(signalId, tradeId);
      this.openTradesCreatedToday += 1;
      this.lastMarketUpdateIso = priceTs;

      this.emitAlert({
        alertType: "PAPER_TRADE_OPENED",
        severity: "INFO",
        title: `Paper Trade Opened — ${symbol}`,
        message: `Opened ${side} paper position ${tradeId} for ${symbol} (${strategy}) from signal ${signalId}: Qty ${quantity} @ ₹${entryPrice.toFixed(2)}, SL ₹${stopLossPrice.toFixed(2)}${targetPrice !== null ? `, Target ₹${targetPrice.toFixed(2)}` : ""}.`,
        symbol,
        tradeId,
        originatingSignalId: signalId,
        dedupKey: `PAPER_TRADE_OPENED::${tradeId}`,
        nowIso,
      });

      this.persistState(nowIso);
      return structuredClone(position);
    } finally {
      this.inFlightSignals.delete(signalId);
    }
  }

  /**
   * Evaluates backend DailyRiskController rules before allowing a new paper trade entry.
   * Respects:
   * - Daily loss limit: ₹5,000 (-5000)
   * - Daily profit target: ₹1,000 (+1000)
   * - Maximum trades per day: 3
   * - Maximum consecutive losses: 2
   */
  private evaluateBackendRiskGate(
    nowIso: string,
    symbol: string,
    signalId: string
  ): { allowed: boolean; reason: string | null } {
    const controllerVerdict = this.riskController.canTrade();
    const state = this.riskController.getState();

    if (!controllerVerdict.allowed || state.isTradeLocked) {
      const reason =
        controllerVerdict.reason ??
        state.lockReason ??
        "Daily risk limit reached.";
      this.emitAlert({
        alertType: "DAILY_RISK_LIMIT_REACHED",
        severity: "WARNING",
        title: "Daily Risk Limit Reached — New Entries Locked",
        message: `Blocked new paper trade on ${symbol} (signal ${signalId}): ${reason}`,
        symbol,
        originatingSignalId: signalId,
        dedupKey: `DAILY_RISK_LIMIT_REACHED::${this.currentDateStr}::${reason}`,
        nowIso,
      });
      return { allowed: false, reason };
    }

    // Also enforce maxTradesPerDay (3) across total trades opened/closed today so concurrent open entries cannot exceed 3 trades/day
    const { effectiveTradesCount: effectiveTradesToday } =
      this.getEffectiveDailyTradesCount();
    if (effectiveTradesToday >= state.maxTradesPerDay) {
      const reason = `Maximum trades per day (${state.maxTradesPerDay}) reached.`;
      this.emitAlert({
        alertType: "DAILY_RISK_LIMIT_REACHED",
        severity: "WARNING",
        title: "Max Daily Trade Count Reached — New Entries Locked",
        message: `Blocked new paper trade on ${symbol} (signal ${signalId}): ${reason}`,
        symbol,
        originatingSignalId: signalId,
        dedupKey: `DAILY_RISK_LIMIT_REACHED::${this.currentDateStr}::MAX_TRADES`,
        nowIso,
      });
      return { allowed: false, reason };
    }

    return { allowed: true, reason: null };
  }

  /**
   * Updates live market price / candle for open positions of a symbol.
   * Performs full market data safety checks:
   * - Rejects missing, NaN, zero, negative, or invalid OHLC prices without triggering false exits.
   * - Rejects out-of-order timestamps (< lastPriceUpdateTimestampIso).
   * - Detects stale or delayed price updates (> staleThresholdMs) and marks position DATA_STALE.
   * - When data is valid and fresh, updates unrealized P&L, position age, ratchets trailing stop (if enabled),
   *   and deterministically executes STOP_LOSS_HIT, TARGET_HIT, TRAILING_STOP_HIT, or STRATEGY_EXIT_SIGNAL.
   */
  public processMarketPriceUpdate(
    input: PaperMarketPriceTickInput
  ): PaperMonitoredPosition[] {
    this.assertPaperSafetyInvariants();

    const symbol = normalizeNseSymbol(input.symbol || "");
    const referenceNowIso = input.referenceNowIso ?? new Date().toISOString();
    const referenceNowMs = Date.parse(referenceNowIso);
    const tickTsIso =
      input.candle?.timestampIso ?? input.timestampIso ?? referenceNowIso;
    const tickTsMs = Date.parse(tickTsIso);

    const openForSymbol = Array.from(this.positionsById.values()).filter(
      (p) => normalizeNseSymbol(p.symbol) === symbol && p.status === "OPEN"
    );
    if (openForSymbol.length === 0) {
      return [];
    }

    // 1. Check for missing market data
    const hasCandle = input.candle !== null && input.candle !== undefined;
    const rawPrice = hasCandle ? input.candle!.close : input.price;

    if (rawPrice === null || rawPrice === undefined) {
      this.markPositionsUnreliable({
        positions: openForSymbol,
        freshness: "DATA_UNAVAILABLE",
        issueType: "MISSING_MARKET_DATA",
        reason: `Market price update for ${symbol} is missing (null/undefined). Using last reliable price.`,
        nowIso: referenceNowIso,
      });
      return openForSymbol.map((p) => structuredClone(p));
    }

    // 2. Check for invalid prices or invalid candle OHLC bounds
    const isCandleInvalid =
      hasCandle &&
      (!Number.isFinite(input.candle!.open) ||
        !Number.isFinite(input.candle!.high) ||
        !Number.isFinite(input.candle!.low) ||
        !Number.isFinite(input.candle!.close) ||
        input.candle!.open <= 0 ||
        input.candle!.high <= 0 ||
        input.candle!.low <= 0 ||
        input.candle!.close <= 0 ||
        input.candle!.high < input.candle!.low ||
        input.candle!.close > input.candle!.high ||
        input.candle!.close < input.candle!.low);

    if (!Number.isFinite(rawPrice) || rawPrice <= 0 || isCandleInvalid) {
      this.markPositionsUnreliable({
        positions: openForSymbol,
        freshness: "DATA_UNAVAILABLE",
        issueType: "INVALID_PRICE",
        reason: `Invalid market price/OHLC received for ${symbol} (price=${String(rawPrice)}). Exit evaluation suspended to prevent false exit.`,
        nowIso: referenceNowIso,
      });
      return openForSymbol.map((p) => structuredClone(p));
    }

    // 3. Check for stale / delayed price data
    const ageMs =
      Number.isFinite(referenceNowMs) && Number.isFinite(tickTsMs)
        ? referenceNowMs - tickTsMs
        : 0;
    if (ageMs > this.staleThresholdMs) {
      this.markPositionsUnreliable({
        positions: openForSymbol,
        freshness: "DATA_STALE",
        issueType: "STALE_PRICE",
        reason: `Price update for ${symbol} (${tickTsIso}) is stale (${Math.round(ageMs / 1000)}s old > ${Math.round(this.staleThresholdMs / 1000)}s threshold). Exit triggers paused until fresh data arrives.`,
        nowIso: referenceNowIso,
      });
      return openForSymbol.map((p) => structuredClone(p));
    }

    // Data is valid and fresh — restore market connection state if previously degraded/stale
    this.marketDataConnection = "CONNECTED";
    this.lastMarketUpdateIso = tickTsIso;

    const updatedPositions: PaperMonitoredPosition[] = [];

    for (const pos of openForSymbol) {
      // 4. Out-of-order timestamp protection per position
      const lastUpdateMs = Date.parse(pos.lastPriceUpdateTimestampIso);
      if (
        Number.isFinite(lastUpdateMs) &&
        Number.isFinite(tickTsMs) &&
        tickTsMs < lastUpdateMs
      ) {
        pos.dataWarningReason = `Ignored out-of-order price update (${tickTsIso} < ${pos.lastPriceUpdateTimestampIso}).`;
        updatedPositions.push(structuredClone(pos));
        continue;
      }

      const price = round2(rawPrice);
      const barHigh = hasCandle ? round2(input.candle!.high) : price;
      const barLow = hasCandle ? round2(input.candle!.low) : price;

      // Restore freshness
      pos.currentPrice = price;
      pos.lastReliablePrice = price;
      pos.lastReliablePriceTimestampIso = tickTsIso;
      pos.lastPriceUpdateTimestampIso = tickTsIso;
      pos.dataFreshness = "FRESH";
      pos.dataWarningReason = null;
      this.lastRealUpdateMsByTradeId.set(pos.tradeId, Date.now());

      const entryMs = Date.parse(pos.entryTimestampIso);
      pos.positionAgeSeconds =
        Number.isFinite(entryMs) && Number.isFinite(referenceNowMs)
          ? Math.max(0, Math.floor((referenceNowMs - entryMs) / 1000))
          : 0;
      pos.durationSeconds = pos.positionAgeSeconds;

      // Calculate unrealized P&L
      const pnlPerUnit =
        pos.side === "LONG" ? price - pos.entryPrice : pos.entryPrice - price;
      pos.unrealizedPnlInr = round2(pnlPerUnit * pos.quantity);
      pos.unrealizedPnlPct = round2((pnlPerUnit / pos.entryPrice) * 100);

      // Update risk exposure against current active stop loss
      const currentRiskPerUnit =
        pos.side === "LONG"
          ? Math.max(0, pos.entryPrice - pos.stopLossPrice)
          : Math.max(0, pos.stopLossPrice - pos.entryPrice);
      pos.riskExposureInr = round2(currentRiskPerUnit * pos.quantity);
      pos.riskExposurePct = round2((currentRiskPerUnit / pos.entryPrice) * 100);
      pos.updatedAtIso = referenceNowIso;

      // Evaluate deterministic exits:
      // Priority 1: Stop Loss / Trailing Stop Hit (disabled for manualSlOnly / SUPPORT_TOUCH positions unless overridden to false)
      const autoSlDisabled =
        pos.manualSlOnly === true ||
        (pos.manualSlOnly !== false &&
          pos.strategy === "FUNDAMENTAL_RANGE_BOX_SUPPORT_TOUCH");
      const isSlBreached =
        pos.side === "LONG"
          ? barLow <= pos.stopLossPrice
          : barHigh >= pos.stopLossPrice;

      if (!autoSlDisabled && isSlBreached) {
        const isTrailingHit =
          pos.trailingStopEnabled &&
          ((pos.side === "LONG" && pos.stopLossPrice > pos.initialStopLossPrice) ||
            (pos.side === "SHORT" && pos.stopLossPrice < pos.initialStopLossPrice));
        const reasonCode: PaperTradeExitReason = isTrailingHit
          ? "TRAILING_STOP_HIT"
          : "STOP_LOSS_HIT";
        const closed = this.closePositionInternal(pos, {
          exitPrice: pos.stopLossPrice,
          exitReason: reasonCode,
          detail: `${isTrailingHit ? "Trailing Stop Loss" : "Stop Loss"} (₹${pos.stopLossPrice.toFixed(2)}) hit on ${pos.symbol}.`,
          nowIso: tickTsIso,
        });
        updatedPositions.push(structuredClone(closed));
        continue;
      }

      // Priority 2: Target Hit (when targetPrice is defined)
      if (pos.targetPrice !== null) {
        const isTargetReached =
          pos.side === "LONG"
            ? barHigh >= pos.targetPrice
            : barLow <= pos.targetPrice;
        if (isTargetReached) {
          const closed = this.closePositionInternal(pos, {
            exitPrice: pos.targetPrice,
            exitReason: "TARGET_HIT",
            detail: `Target Price (₹${pos.targetPrice.toFixed(2)}) hit on ${pos.symbol}.`,
            nowIso: tickTsIso,
          });
          updatedPositions.push(structuredClone(closed));
          continue;
        }
      }

      // Priority 3: Strategy Exit Signal (if supported and signaled)
      if (input.strategyExitSignal) {
        const closed = this.closePositionInternal(pos, {
          exitPrice: price,
          exitReason: "STRATEGY_EXIT_SIGNAL",
          detail:
            input.strategyExitReason ??
            `Strategy exit signal triggered for ${pos.symbol} at ₹${price.toFixed(2)}.`,
          nowIso: tickTsIso,
        });
        updatedPositions.push(structuredClone(closed));
        continue;
      }

      // Ratchet Trailing Stop (if enabled on this position) after verifying current bar did not hit existing SL
      if (
        pos.trailingStopEnabled &&
        pos.trailingStopDistance !== null &&
        pos.trailingStopDistance > 0
      ) {
        if (pos.side === "LONG") {
          const candidateStop = round2(barHigh - pos.trailingStopDistance);
          if (candidateStop > pos.stopLossPrice) {
            pos.stopLossPrice = candidateStop;
          }
        } else {
          const candidateStop = round2(barLow + pos.trailingStopDistance);
          if (candidateStop < pos.stopLossPrice) {
            pos.stopLossPrice = candidateStop;
          }
        }
      }

      updatedPositions.push(structuredClone(pos));
    }

    this.updatePeakEquity();
    this.persistState(referenceNowIso);
    return updatedPositions;
  }

  /**
   * Handles explicit market data interruptions:
   * - MARKET_DATA_DISCONNECT
   * - API_TIMEOUT
   * - RATE_LIMIT
   * - MISSING_CANDLES
   * - DELAYED_PRICE_UPDATE
   * Marks open positions as DATA_UNAVAILABLE or DATA_STALE, preserves last reliable price, and raises deduplicated alerts.
   */
  public handleMarketDataInterruption(params: {
    issueType: PaperMarketDataIssueType;
    symbol?: string;
    detail: string;
    nowIso?: string;
  }): void {
    const nowIso = params.nowIso ?? new Date().toISOString();
    const targetPositions = Array.from(this.positionsById.values()).filter(
      (p) =>
        p.status === "OPEN" &&
        (!params.symbol || p.symbol === params.symbol.trim().toUpperCase())
    );

    const isDisconnect =
      params.issueType === "MARKET_DATA_DISCONNECT" ||
      params.issueType === "API_TIMEOUT" ||
      params.issueType === "RATE_LIMIT";

    this.marketDataConnection = isDisconnect ? "DISCONNECTED" : "STALE";

    const freshness: PaperPositionDataFreshness = isDisconnect
      ? "DATA_UNAVAILABLE"
      : "DATA_STALE";

    this.markPositionsUnreliable({
      positions: targetPositions,
      freshness,
      issueType: params.issueType,
      reason: params.detail,
      nowIso,
    });

    if (targetPositions.length === 0) {
      this.emitAlert({
        alertType: isDisconnect ? "DATA_CONNECTION_LOST" : "DATA_STALE",
        severity: isDisconnect ? "CRITICAL" : "WARNING",
        title: isDisconnect
          ? `Market Data Connection Lost (${params.issueType})`
          : `Market Data Stale (${params.issueType})`,
        message: params.detail,
        symbol: params.symbol ?? null,
        dedupKey: `${isDisconnect ? "DATA_CONNECTION_LOST" : "DATA_STALE"}::${params.issueType}::${params.symbol ?? "GLOBAL"}`,
        nowIso,
      });
      this.persistState(nowIso);
    }
  }

  /**
   * Updates mark-to-market display price & unrealized P&L for OPEN positions
   * without triggering SL/TP exits (used when quote is valid > 0 outside market hours).
   */
  public syncMarketPriceSnapshot(params: {
    symbol: string;
    price: number;
    timestampIso?: string;
    freshness?: PaperPositionDataFreshness;
  }): number {
    if (!Number.isFinite(params.price) || params.price <= 0) return 0;
    const normSymbol = normalizeNseSymbol(params.symbol || "");
    const roundedPrice = Math.round(params.price * 100) / 100;
    const tsIso = params.timestampIso ?? new Date().toISOString();
    let updated = 0;

    for (const pos of this.positionsById.values()) {
      if (pos.status !== "OPEN" || normalizeNseSymbol(pos.symbol) !== normSymbol) {
        continue;
      }
      const diffPerUnit =
        pos.side === "SHORT"
          ? pos.entryPrice - roundedPrice
          : roundedPrice - pos.entryPrice;
      pos.currentPrice = roundedPrice;
      pos.lastReliablePrice = roundedPrice;
      pos.lastReliablePriceTimestampIso = tsIso;
      pos.unrealizedPnlInr = Math.round(diffPerUnit * pos.quantity * 100) / 100;
      pos.unrealizedPnlPct =
        pos.entryPrice > 0
          ? Math.round((diffPerUnit / pos.entryPrice) * 10000) / 100
          : 0;
      pos.updatedAtIso = tsIso;
      if (params.freshness) {
        pos.dataFreshness = params.freshness;
      }
      updated += 1;
    }
    return updated;
  }

  private markPositionsUnreliable(params: {
    positions: PaperMonitoredPosition[];
    freshness: PaperPositionDataFreshness;
    issueType: PaperMarketDataIssueType;
    reason: string;
    nowIso: string;
  }): void {
    const isDisconnect =
      params.issueType === "MARKET_DATA_DISCONNECT" ||
      params.issueType === "API_TIMEOUT" ||
      params.issueType === "RATE_LIMIT";

    if (isDisconnect) {
      this.marketDataConnection = "DISCONNECTED";
    } else if (this.marketDataConnection === "CONNECTED") {
      this.marketDataConnection = "STALE";
    }

    for (const pos of params.positions) {
      pos.dataFreshness = params.freshness;
      pos.dataWarningReason = `[${params.issueType}] ${params.reason}`;
      pos.updatedAtIso = params.nowIso;

      this.emitAlert({
        alertType: isDisconnect ? "DATA_CONNECTION_LOST" : "DATA_STALE",
        severity: isDisconnect ? "CRITICAL" : "WARNING",
        title:
          params.freshness === "DATA_UNAVAILABLE"
            ? `Data Unavailable for ${pos.symbol} (${params.issueType})`
            : `Stale Price Data for ${pos.symbol} (${params.issueType})`,
        message: `${params.reason} Last reliable price: ₹${pos.lastReliablePrice.toFixed(2)} @ ${pos.lastReliablePriceTimestampIso}.`,
        symbol: pos.symbol,
        tradeId: pos.tradeId,
        originatingSignalId: pos.originatingSignalId,
        dedupKey: `${isDisconnect ? "DATA_CONNECTION_LOST" : "DATA_STALE"}::${pos.tradeId}::${params.issueType}`,
        nowIso: params.nowIso,
      });
    }

    this.persistState(params.nowIso);
  }

  /**
   * Manually closes an open paper position.
   * Rejects closing or reopening an already CLOSED position.
   */
  public closePositionManually(params: {
    tradeId: string;
    exitPrice?: number;
    reason?: string;
    nowIso?: string;
  }): PaperMonitoredPosition {
    this.assertPaperSafetyInvariants();

    const pos = this.positionsById.get(params.tradeId);
    if (!pos) {
      throw new Error(`POSITION_NOT_FOUND: Paper position ${params.tradeId} not found.`);
    }
    if (pos.status === "CLOSED") {
      throw new Error(
        `CLOSED_POSITION_IMMUTABLE: Position ${params.tradeId} is already CLOSED and cannot be closed again or reopened.`
      );
    }

    const nowIso = params.nowIso ?? new Date().toISOString();
    const exitPrice =
      params.exitPrice !== undefined &&
      Number.isFinite(params.exitPrice) &&
      params.exitPrice > 0
        ? round2(params.exitPrice)
        : pos.lastReliablePrice;

    const closed = this.closePositionInternal(pos, {
      exitPrice,
      exitReason: "MANUAL_CLOSE",
      detail:
        params.reason ??
        `Manually closed paper position ${pos.tradeId} at ₹${exitPrice.toFixed(2)}.`,
      nowIso,
    });

    this.updatePeakEquity();
    this.persistState(nowIso);
    return structuredClone(closed);
  }

  /**
   * Attempt to reopen a closed position is deterministically blocked.
   */
  public attemptReopenPosition(tradeId: string): never {
    const pos = this.positionsById.get(tradeId);
    if (!pos) {
      throw new Error(`POSITION_NOT_FOUND: Paper position ${tradeId} not found.`);
    }
    this.validateStatusTransition(pos.status, "OPEN");
    throw new Error(`CLOSED_POSITION_IMMUTABLE: Cannot reopen position ${tradeId}.`);
  }

  public setPositionManualSlOnly(tradeId: string, manualSlOnly: boolean): void {
    const pos = this.positionsById.get(tradeId);
    if (pos && pos.status === "OPEN") {
      pos.manualSlOnly = manualSlOnly;
    }
  }

  public updatePositionStopLoss(params: {
    tradeId: string;
    stopLossPrice: number;
    nowIso?: string;
  }): PaperMonitoredPosition {
    this.assertPaperSafetyInvariants();
    const pos = this.positionsById.get(params.tradeId);
    if (!pos) {
      throw new Error(`POSITION_NOT_FOUND: Paper position ${params.tradeId} not found.`);
    }
    if (pos.status !== "OPEN") {
      throw new Error(
        `POSITION_NOT_OPEN: Cannot update stop loss for position ${params.tradeId} with status ${pos.status}.`
      );
    }
    const nextSl = round2(params.stopLossPrice);
    if (!Number.isFinite(nextSl) || nextSl <= 0) {
      throw new Error(`INVALID_STOP_LOSS: Stop loss must be a positive finite number.`);
    }
    const nowIso = params.nowIso ?? new Date().toISOString();
    pos.stopLossPrice = nextSl;
    const currentRiskPerUnit =
      pos.side === "LONG"
        ? Math.max(0, pos.entryPrice - pos.stopLossPrice)
        : Math.max(0, pos.stopLossPrice - pos.entryPrice);
    pos.riskExposureInr = round2(currentRiskPerUnit * pos.quantity);
    pos.riskExposurePct = round2((currentRiskPerUnit / pos.entryPrice) * 100);
    pos.updatedAtIso = nowIso;
    this.persistState(nowIso);
    return structuredClone(pos);
  }

  public updatePositionLevels(params: {
    tradeId: string;
    stopLossPrice?: number | null;
    targetPrice?: number | null;
    manualSlOnly?: boolean;
    nowIso?: string;
  }): {
    position: PaperMonitoredPosition;
    previousStopLoss: number;
    previousTarget: number | null;
  } {
    this.assertPaperSafetyInvariants();
    const pos = this.positionsById.get(params.tradeId);
    if (!pos) {
      throw new Error(
        `POSITION_NOT_FOUND: Paper position ${params.tradeId} not found.`
      );
    }
    if (pos.status !== "OPEN") {
      throw new Error(
        `POSITION_NOT_OPEN: Cannot modify SL/TP on ${pos.status} position ${params.tradeId}.`
      );
    }

    const hasSl =
      params.stopLossPrice !== undefined && params.stopLossPrice !== null;
    const hasTp =
      params.targetPrice !== undefined && params.targetPrice !== null;
    if (!hasSl && !hasTp) {
      throw new Error(
        "NO_LEVELS_PROVIDED: Provide at least one of stopLoss or targetPrice."
      );
    }

    const previousStopLoss = pos.stopLossPrice;
    const previousTarget = pos.targetPrice ?? null;

    let nextSl = pos.stopLossPrice;
    if (hasSl) {
      const candidateSl = round2(Number(params.stopLossPrice));
      if (!Number.isFinite(candidateSl) || candidateSl <= 0) {
        throw new Error(
          "INVALID_STOP_LOSS: Stop loss must be a positive finite number."
        );
      }
      if (pos.side === "LONG" && candidateSl >= pos.entryPrice) {
        throw new Error(
          `INVALID_STOP_LOSS_DIRECTION: For LONG position ${pos.symbol}, Stop Loss (₹${candidateSl}) must be below Entry Price (₹${pos.entryPrice}).`
        );
      }
      if (pos.side === "SHORT" && candidateSl <= pos.entryPrice) {
        throw new Error(
          `INVALID_STOP_LOSS_DIRECTION: For SHORT position ${pos.symbol}, Stop Loss (₹${candidateSl}) must be above Entry Price (₹${pos.entryPrice}).`
        );
      }
      nextSl = candidateSl;
    }

    let nextTp = pos.targetPrice;
    if (hasTp) {
      const candidateTp = round2(Number(params.targetPrice));
      if (!Number.isFinite(candidateTp) || candidateTp <= 0) {
        throw new Error(
          "INVALID_TARGET_PRICE: Target price must be a positive finite number."
        );
      }
      if (pos.side === "LONG" && candidateTp <= pos.entryPrice) {
        throw new Error(
          `INVALID_TARGET_DIRECTION: For LONG position ${pos.symbol}, Target (₹${candidateTp}) must be above Entry Price (₹${pos.entryPrice}).`
        );
      }
      if (pos.side === "SHORT" && candidateTp >= pos.entryPrice) {
        throw new Error(
          `INVALID_TARGET_DIRECTION: For SHORT position ${pos.symbol}, Target (₹${candidateTp}) must be below Entry Price (₹${pos.entryPrice}).`
        );
      }
      nextTp = candidateTp;
    }

    const nowIso = params.nowIso ?? new Date().toISOString();
    pos.stopLossPrice = nextSl;
    pos.targetPrice = nextTp;
    if (typeof params.manualSlOnly === "boolean") {
      pos.manualSlOnly = params.manualSlOnly;
    }
    const currentRiskPerUnit =
      pos.side === "LONG"
        ? Math.max(0, pos.entryPrice - pos.stopLossPrice)
        : Math.max(0, pos.stopLossPrice - pos.entryPrice);
    pos.riskExposureInr = round2(currentRiskPerUnit * pos.quantity);
    pos.riskExposurePct =
      pos.entryPrice > 0
        ? round2((currentRiskPerUnit / pos.entryPrice) * 100)
        : 0;
    pos.updatedAtIso = nowIso;
    this.persistState(nowIso);
    return {
      position: structuredClone(pos),
      previousStopLoss,
      previousTarget,
    };
  }

  /**
   * Phase 22 — Applies a risk-validated optional manual averaging addition (+₹50,000 max, up to ₹1,50,000 total cap)
   * or SUPPORT_TOUCH 3-tranche auto-averaging addition to an existing OPEN paper position.
   */
  public applyApprovedPositionAveraging(params: {
    tradeId: string;
    addedPrice: number;
    addedQuantity: number;
    newAverageEntryPrice: number;
    newTotalQuantity: number;
    newTotalInvestedInr: number;
    newRiskExposureInr: number;
    newRiskExposurePct: number;
    allowManualSlOnly?: boolean;
    nowIso?: string;
  }): PaperMonitoredPosition {
    this.assertPaperSafetyInvariants();

    const pos = this.positionsById.get(params.tradeId);
    if (!pos) {
      throw new Error(`POSITION_NOT_FOUND: Paper position ${params.tradeId} not found.`);
    }
    if (pos.status !== "OPEN") {
      throw new Error(
        `POSITION_NOT_OPEN: Cannot average position ${params.tradeId} with status ${pos.status}.`
      );
    }

    const nowIso = params.nowIso ?? new Date().toISOString();
    const addedPrice = round2(params.addedPrice);
    const newAvgPrice = round2(params.newAverageEntryPrice);
    const newTotalQty = params.newTotalQuantity;

    if (
      !Number.isFinite(addedPrice) ||
      addedPrice <= 0 ||
      !Number.isFinite(newAvgPrice) ||
      newAvgPrice <= 0 ||
      !Number.isInteger(newTotalQty) ||
      newTotalQty <= pos.quantity
    ) {
      throw new Error("INVALID_AVERAGING_PARAMETERS: Price and added quantity must be valid positive numbers.");
    }

    // Mandatory Stop Loss must never be loosened or invalidated on standard breakout/retest trades;
    // manualSlOnly / SUPPORT_TOUCH positions manage SL manually so averaging is allowed below initial SL.
    const isManualSlAllowed =
      pos.manualSlOnly === true ||
      params.allowManualSlOnly === true ||
      pos.strategy === "FUNDAMENTAL_RANGE_BOX_SUPPORT_TOUCH";
    if (
      !isManualSlAllowed &&
      ((pos.side === "LONG" && pos.stopLossPrice >= newAvgPrice) ||
        (pos.side === "SHORT" && pos.stopLossPrice <= newAvgPrice))
    ) {
      throw new Error(
        `INVALID_STOP_LOSS_DIRECTION: Stop Loss ₹${pos.stopLossPrice} is invalid for new average entry ₹${newAvgPrice}.`
      );
    }

    if (pos.originalEntryPrice === undefined) {
      pos.originalEntryPrice = pos.entryPrice;
    }
    pos.entryPrice = newAvgPrice;
    pos.quantity = newTotalQty;
    pos.allocatedCapitalInr = round2(params.newTotalInvestedInr);
    pos.currentPrice = addedPrice;
    pos.lastReliablePrice = addedPrice;
    pos.lastReliablePriceTimestampIso = nowIso;
    pos.lastPriceUpdateTimestampIso = nowIso;
    pos.riskExposureInr = round2(params.newRiskExposureInr);
    pos.riskExposurePct = round2(params.newRiskExposurePct);

    const pnlPerUnit =
      pos.side === "LONG"
        ? addedPrice - pos.entryPrice
        : pos.entryPrice - addedPrice;
    pos.unrealizedPnlInr = round2(pnlPerUnit * pos.quantity);
    pos.unrealizedPnlPct = round2((pnlPerUnit / pos.entryPrice) * 100);
    pos.updatedAtIso = nowIso;

    this.updatePeakEquity();
    this.persistState(nowIso);
    return structuredClone(pos);
  }

  private closePositionInternal(
    pos: PaperMonitoredPosition,
    params: {
      exitPrice: number;
      exitReason: PaperTradeExitReason;
      detail: string;
      nowIso: string;
    }
  ): PaperMonitoredPosition {
    this.validateStatusTransition(pos.status, "CLOSING");
    pos.status = "CLOSING";
    this.validateStatusTransition(pos.status, "CLOSED");
    pos.status = "CLOSED";

    const exitPrice = round2(params.exitPrice);
    const pnlPerUnit =
      pos.side === "LONG"
        ? exitPrice - pos.entryPrice
        : pos.entryPrice - exitPrice;
    const realizedPnlInr = round2(pnlPerUnit * pos.quantity);
    const realizedPnlPct = round2((pnlPerUnit / pos.entryPrice) * 100);

    const entryMs = Date.parse(pos.entryTimestampIso);
    const exitMs = Date.parse(params.nowIso);
    const durationSeconds =
      Number.isFinite(entryMs) && Number.isFinite(exitMs)
        ? Math.max(0, Math.floor((exitMs - entryMs) / 1000))
        : pos.positionAgeSeconds;

    pos.currentPrice = exitPrice;
    pos.lastReliablePrice = exitPrice;
    pos.lastReliablePriceTimestampIso = params.nowIso;
    pos.lastPriceUpdateTimestampIso = params.nowIso;
    pos.exitPrice = exitPrice;
    pos.exitTimestampIso = params.nowIso;
    pos.exitReason = params.exitReason;
    pos.unrealizedPnlInr = 0;
    pos.unrealizedPnlPct = 0;
    pos.realizedPnlInr = realizedPnlInr;
    pos.realizedPnlPct = realizedPnlPct;
    pos.riskExposureInr = 0;
    pos.riskExposurePct = 0;
    pos.durationSeconds = durationSeconds;
    pos.positionAgeSeconds = durationSeconds;
    pos.updatedAtIso = params.nowIso;

    // Record closed trade in DailyRiskController
    this.checkDateRollover(params.nowIso);
    this.riskController.recordTradeClosed(realizedPnlInr);

    // Emit specific SL/Target alert + PAPER_TRADE_CLOSED alert
    if (
      params.exitReason === "STOP_LOSS_HIT" ||
      params.exitReason === "TRAILING_STOP_HIT"
    ) {
      this.emitAlert({
        alertType: "STOP_LOSS_HIT",
        severity: "WARNING",
        title: `Stop-Loss Hit — ${pos.symbol}`,
        message: `${pos.symbol} (${pos.strategy}) hit Stop Loss at ₹${exitPrice.toFixed(2)}. Realized P&L: ₹${realizedPnlInr.toFixed(2)} (${realizedPnlPct.toFixed(2)}%).`,
        symbol: pos.symbol,
        tradeId: pos.tradeId,
        originatingSignalId: pos.originatingSignalId,
        dedupKey: `STOP_LOSS_HIT::${pos.tradeId}`,
        nowIso: params.nowIso,
      });
    } else if (params.exitReason === "TARGET_HIT") {
      this.emitAlert({
        alertType: "TARGET_HIT",
        severity: "INFO",
        title: `Target Hit — ${pos.symbol}`,
        message: `${pos.symbol} (${pos.strategy}) reached Target at ₹${exitPrice.toFixed(2)}. Realized P&L: +₹${realizedPnlInr.toFixed(2)} (+${realizedPnlPct.toFixed(2)}%).`,
        symbol: pos.symbol,
        tradeId: pos.tradeId,
        originatingSignalId: pos.originatingSignalId,
        dedupKey: `TARGET_HIT::${pos.tradeId}`,
        nowIso: params.nowIso,
      });
    }

    this.emitAlert({
      alertType: "PAPER_TRADE_CLOSED",
      severity: realizedPnlInr >= 0 ? "INFO" : "WARNING",
      title: `Paper Trade Closed — ${pos.symbol} (${params.exitReason})`,
      message: `Closed ${pos.symbol} (${pos.tradeId}) at ₹${exitPrice.toFixed(2)} [${params.exitReason}]. Realized P&L: ${realizedPnlInr >= 0 ? "+" : ""}₹${realizedPnlInr.toFixed(2)} (${realizedPnlPct >= 0 ? "+" : ""}${realizedPnlPct.toFixed(2)}%).`,
      symbol: pos.symbol,
      tradeId: pos.tradeId,
      originatingSignalId: pos.originatingSignalId,
      dedupKey: `PAPER_TRADE_CLOSED::${pos.tradeId}`,
      nowIso: params.nowIso,
    });

    // Check if closing this trade caused DailyRiskController to lock trading for today
    const postRiskState = this.riskController.getState();
    if (postRiskState.isTradeLocked && postRiskState.lockReason) {
      this.emitAlert({
        alertType: "DAILY_RISK_LIMIT_REACHED",
        severity: "WARNING",
        title: "Daily Risk Limit Reached",
        message: postRiskState.lockReason,
        symbol: pos.symbol,
        tradeId: pos.tradeId,
        originatingSignalId: pos.originatingSignalId,
        dedupKey: `DAILY_RISK_LIMIT_REACHED::${this.currentDateStr}::${postRiskState.lockReason}`,
        nowIso: params.nowIso,
      });
    }

    return pos;
  }

  /**
   * Stops or starts the Paper Trading Engine and logs an operational alert.
   */
  public setEngineRunning(running: boolean, reason?: string, nowIso = new Date().toISOString()): void {
    this.engineRunning = running;
    if (!running) {
      this.emitAlert({
        alertType: "ENGINE_STOPPED",
        severity: "CRITICAL",
        title: "Paper Trading Engine Stopped",
        message: reason ?? "Paper Trading Engine was stopped by operator or safety circuit.",
        dedupKey: `ENGINE_STOPPED::STATE`,
        nowIso,
      });
    }
    this.persistState(nowIso);
  }

  /**
   * Restores full operational state after a backend restart:
   * - Paper account balance & starting capital
   * - Open positions with stop-loss and target levels
   * - Closed trade history
   * - Daily risk counters (DailyRiskController)
   * - Duplicate signal protection map
   * Never creates duplicate positions or spurious trades on restart.
   */
  public reconcileUnifiedStateFromSupabase(unified: {
    openPositions: PaperMonitoredPosition[];
    processedSignals: Array<[string, string]>;
  }): void {
    // Reconcile authoritative DB open positions and processed signals without writing back to DB
    for (const pos of unified.openPositions) {
      if (!this.positionsById.has(pos.tradeId)) {
        this.positionsById.set(pos.tradeId, { ...pos });
      }
    }
    for (const [signalId, tradeId] of unified.processedSignals) {
      if (!this.processedSignalMap.has(signalId)) {
        this.processedSignalMap.set(signalId, tradeId);
      }
    }
  }

  public recoverFromRestart(options?: {
    silentAlert?: boolean;
    nowIso?: string;
  }): {
    recoveredOpenPositionsCount: number;
    recoveredClosedPositionsCount: number;
    recoveredProcessedSignalsCount: number;
    recoveredAccountBalanceInr: number;
    dailyRiskLocked: boolean;
  } {
    const nowIso = options?.nowIso ?? new Date().toISOString();
    this.recoveryInProgress = true;
    try {
      const saved = this.storage.loadSnapshot();
      if (saved) {
        this.startingCapitalInr =
          saved.startingCapitalInr ?? PHASE13_DEFAULT_STARTING_CAPITAL_INR;
        this.peakEquityInr = saved.peakEquityInr ?? this.startingCapitalInr;
        this.engineRunning = saved.engineRunning ?? true;
        this.marketDataConnection = saved.marketDataConnection ?? "CONNECTED";
        this.scannerStatus = saved.scannerStatus ?? "COMPLETED";
        this.lastScannerRunIso = saved.lastScannerRunIso ?? this.lastScannerRunIso;
        this.lastMarketUpdateIso = saved.lastMarketUpdateIso ?? null;

        this.positionsById.clear();
        this.lastRealUpdateMsByTradeId.clear();
        for (const p of saved.positions ?? []) {
          this.positionsById.set(p.tradeId, {
            ...p,
            originalEntryPrice: p.originalEntryPrice ?? p.entryPrice,
          });
          const lastMs = Date.parse(
            p.lastReliablePriceTimestampIso ||
              p.lastPriceUpdateTimestampIso ||
              p.updatedAtIso
          );
          this.lastRealUpdateMsByTradeId.set(
            p.tradeId,
            Number.isFinite(lastMs) ? lastMs : 0
          );
          if (p.originatingSignalId) {
            this.processedSignalMap.set(p.originatingSignalId, p.tradeId);
          }
        }

        for (const [sigId, trId] of saved.processedSignalMap ?? []) {
          this.processedSignalMap.set(sigId, trId);
        }

        this.alerts.length = 0;
        for (const al of saved.alerts ?? []) {
          this.alerts.push({ ...al });
        }

        if (saved.dailyRiskState) {
          this.currentDateStr = saved.dailyRiskState.dateStr || this.currentDateStr;
          this.openTradesCreatedToday =
            saved.dailyRiskState.openTradesCreatedToday ?? 0;
          this.riskController.reconstructState({
            dailyPnl: saved.dailyRiskState.dailyPnl,
            dailyLossLimit: saved.dailyRiskState.dailyLossLimit,
            dailyProfitTarget: saved.dailyRiskState.dailyProfitTarget,
            tradesCountToday: saved.dailyRiskState.tradesCountToday,
            maxTradesPerDay: saved.dailyRiskState.maxTradesPerDay,
            consecutiveLosses: saved.dailyRiskState.consecutiveLosses,
            maxConsecutiveLosses: saved.dailyRiskState.maxConsecutiveLosses,
            isDailyLossLocked: saved.dailyRiskState.isDailyLossLocked,
            isDailyProfitLocked: saved.dailyRiskState.isDailyProfitLocked,
            isTradeLocked: saved.dailyRiskState.isTradeLocked,
            lockReason: saved.dailyRiskState.lockReason,
          });
        }
      }

      const openCount = Array.from(this.positionsById.values()).filter(
        (p) => p.status === "OPEN"
      ).length;
      const closedCount = Array.from(this.positionsById.values()).filter(
        (p) => p.status === "CLOSED"
      ).length;

      if (!options?.silentAlert) {
        this.emitAlert({
          alertType: "BACKEND_RECOVERY",
          severity: "INFO",
          title: "Backend Restart Recovery Completed",
          message: `Recovered ${openCount} open position(s), ${closedCount} closed trade(s), ${this.processedSignalMap.size} processed signal lock(s), and daily risk counters with zero duplicate entries.`,
          dedupKey: `BACKEND_RECOVERY::${nowIso}`,
          nowIso,
        });
        this.persistState(nowIso);
      }

      const overview = this.getAccountOverview();
      return {
        recoveredOpenPositionsCount: openCount,
        recoveredClosedPositionsCount: closedCount,
        recoveredProcessedSignalsCount: this.processedSignalMap.size,
        recoveredAccountBalanceInr: overview.paperAccountBalanceInr,
        dailyRiskLocked: overview.dailyRisk.isTradeLocked,
      };
    } finally {
      this.recoveryInProgress = false;
    }
  }

  /**
   * Emits a deduplicated system alert and stores it in alert history.
   */
  public emitAlert(params: {
    alertType: PaperOperationalAlertType;
    severity: "INFO" | "WARNING" | "CRITICAL";
    title: string;
    message: string;
    symbol?: string | null;
    tradeId?: string | null;
    originatingSignalId?: string | null;
    dedupKey?: string;
    nowIso?: string;
  }): PaperOperationalAlertRecord {
    const nowIso = params.nowIso ?? new Date().toISOString();
    const dedupKey =
      params.dedupKey ??
      `${params.alertType}::${params.symbol ?? "GLOBAL"}::${params.tradeId ?? "NONE"}::${params.message}`;

    const existing = this.alerts.find((a) => a.dedupKey === dedupKey);
    if (existing) {
      existing.occurrencesCount += 1;
      existing.lastOccurredAtIso = nowIso;
      return existing;
    }

    const record: PaperOperationalAlertRecord = {
      alertId: `ALT-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
      dedupKey,
      alertType: params.alertType,
      severity: params.severity,
      title: params.title,
      message: params.message,
      symbol: params.symbol ?? null,
      tradeId: params.tradeId ?? null,
      originatingSignalId: params.originatingSignalId ?? null,
      createdAtIso: nowIso,
      occurrencesCount: 1,
      lastOccurredAtIso: nowIso,
    };

    this.alerts.unshift(record);
    if (this.alerts.length > 250) {
      this.alerts.length = 250;
    }
    return record;
  }

  private updatePeakEquity(): void {
    const realized = this.getRealizedPnl();
    const unrealized = this.getUnrealizedPnl();
    const currentEquity = round2(this.startingCapitalInr + realized + unrealized);
    if (currentEquity > this.peakEquityInr) {
      this.peakEquityInr = currentEquity;
    }
  }

  private getRealizedPnl(): number {
    let sum = 0;
    for (const p of this.positionsById.values()) {
      if (p.status === "CLOSED" && p.realizedPnlInr !== null) {
        sum += p.realizedPnlInr;
      }
    }
    return round2(sum);
  }

  private getUnrealizedPnl(): number {
    let sum = 0;
    for (const p of this.positionsById.values()) {
      if (p.status === "OPEN") {
        sum += p.unrealizedPnlInr;
      }
    }
    return round2(sum);
  }

  private persistState(nowIso = new Date().toISOString()): void {
    const riskState = this.riskController.getState();
    const payload: PaperTradingOperationsPersistedData = {
      startingCapitalInr: this.startingCapitalInr,
      peakEquityInr: this.peakEquityInr,
      engineRunning: this.engineRunning,
      marketDataConnection: this.marketDataConnection,
      scannerStatus: this.scannerStatus,
      lastScannerRunIso: this.lastScannerRunIso,
      lastMarketUpdateIso: this.lastMarketUpdateIso,
      positions: Array.from(this.positionsById.values()),
      alerts: this.alerts,
      processedSignalMap: Array.from(this.processedSignalMap.entries()),
      dailyRiskState: {
        dateStr: this.currentDateStr,
        ...riskState,
        openTradesCreatedToday: this.openTradesCreatedToday,
      },
    };

    try {
      this.storage.saveSnapshot(payload);
      this.persistenceManager.persistDailyRisk(riskState);
      this.persistenceManager.saveItem("phase13_paper_operations", payload);
      this.databaseHealth = "HEALTHY";
      this.databaseLastError = null;
    } catch (err: unknown) {
      this.databaseHealth = "PERSISTENCE_FAILURE";
      this.databaseLastError =
        err instanceof Error ? err.message : "Database persistence write failed";
      this.emitAlert({
        alertType: "DATABASE_PERSISTENCE_FAILURE",
        severity: "CRITICAL",
        title: "Database Persistence Failure",
        message: `Failed to persist paper trading operational state: ${this.databaseLastError}`,
        dedupKey: `DATABASE_PERSISTENCE_FAILURE::${this.databaseLastError}`,
        nowIso,
      });
    }
  }

  public getAccountOverview(): PaperAccountOverview {
    const realizedPnlInr = this.getRealizedPnl();
    const unrealizedPnlInr = this.getUnrealizedPnl();
    const totalPnlInr = round2(realizedPnlInr + unrealizedPnlInr);
    const paperAccountBalanceInr = round2(this.startingCapitalInr + realizedPnlInr);
    const currentEquityInr = round2(this.startingCapitalInr + totalPnlInr);

    if (currentEquityInr > this.peakEquityInr) {
      this.peakEquityInr = currentEquityInr;
    }

    const drawdownInr = round2(Math.max(0, this.peakEquityInr - currentEquityInr));
    const drawdownPct =
      this.peakEquityInr > 0
        ? round2((drawdownInr / this.peakEquityInr) * 100)
        : 0;

    let allocatedMarginInr = 0;
    for (const p of this.positionsById.values()) {
      if (p.status === "OPEN") {
        allocatedMarginInr += p.allocatedCapitalInr;
      }
    }
    allocatedMarginInr = round2(allocatedMarginInr);
    const availableCapitalInr = round2(
      Math.max(0, paperAccountBalanceInr - allocatedMarginInr)
    );

    const rawRisk = this.riskController.getState();
    const { effectiveTradesCount } = this.getEffectiveDailyTradesCount();
    const isMaxTradesReached = effectiveTradesCount >= rawRisk.maxTradesPerDay;
    const isTradeLocked = rawRisk.isTradeLocked || isMaxTradesReached;
    const lockReason =
      rawRisk.lockReason ??
      (isMaxTradesReached
        ? `Maximum trades per day (${rawRisk.maxTradesPerDay}) reached.`
        : null);

    const dailyRisk: PaperDailyRiskSnapshot = {
      dateStr: this.currentDateStr,
      dailyPnl: rawRisk.dailyPnl,
      dailyLossLimit: rawRisk.dailyLossLimit,
      dailyProfitTarget: rawRisk.dailyProfitTarget,
      tradesCountToday: rawRisk.tradesCountToday,
      openTradesCreatedToday: this.openTradesCreatedToday,
      maxTradesPerDay: rawRisk.maxTradesPerDay,
      consecutiveLosses: rawRisk.consecutiveLosses,
      maxConsecutiveLosses: rawRisk.maxConsecutiveLosses,
      isDailyLossLocked: rawRisk.isDailyLossLocked,
      isDailyProfitLocked: rawRisk.isDailyProfitLocked,
      isTradeLocked,
      lockReason,
    };

    return {
      accountId: "PAPER_OPS_ACCOUNT_01",
      startingCapitalInr: this.startingCapitalInr,
      paperAccountBalanceInr,
      currentEquityInr,
      realizedPnlInr,
      unrealizedPnlInr,
      totalPnlInr,
      dailyPnlInr: rawRisk.dailyPnl,
      peakEquityInr: this.peakEquityInr,
      drawdownInr,
      drawdownPct,
      allocatedMarginInr,
      availableCapitalInr,
      riskStatus: isTradeLocked ? "RISK_LOCKED" : "ALLOWED",
      riskLockReason: lockReason,
      dailyRisk,
    };
  }

  /**
   * Computes current operational health state from all 7 required states:
   * - HEALTHY
   * - DEGRADED
   * - DATA_STALE
   * - DATA_DISCONNECTED
   * - PAPER_ENGINE_STOPPED
   * - RISK_LOCKED
   * - RECOVERY_IN_PROGRESS
   */
  public getSystemStatus(): PaperSystemStatus {
    const overview = this.getAccountOverview();
    const openPositions = this.getOpenPositions();
    const hasStalePosition = openPositions.some(
      (p) => p.dataFreshness === "DATA_STALE"
    );
    const hasUnavailablePosition = openPositions.some(
      (p) => p.dataFreshness === "DATA_UNAVAILABLE"
    );

    const unhealthyReasons: string[] = [];
    let operationalState: PaperOperationalHealthStatus = "HEALTHY";

    if (this.recoveryInProgress) {
      operationalState = "RECOVERY_IN_PROGRESS";
      unhealthyReasons.push(
        "Backend restart recovery is currently reconstructing positions and risk counters."
      );
    } else if (!this.engineRunning) {
      operationalState = "PAPER_ENGINE_STOPPED";
      unhealthyReasons.push(
        "Paper Trading Engine is STOPPED. New signal execution is suspended."
      );
    } else if (
      this.marketDataConnection === "DISCONNECTED" ||
      hasUnavailablePosition
    ) {
      operationalState = "DATA_DISCONNECTED";
      unhealthyReasons.push(
        "Market data connection is disconnected or unavailable for one or more open positions."
      );
    } else if (this.marketDataConnection === "STALE" || hasStalePosition) {
      operationalState = "DATA_STALE";
      unhealthyReasons.push(
        "Market price data is stale. Exit triggers are paused on stale positions until fresh prices arrive."
      );
    } else if (this.databaseHealth === "PERSISTENCE_FAILURE") {
      operationalState = "DEGRADED";
      unhealthyReasons.push(
        `Database persistence failure: ${this.databaseLastError ?? "Write error"}. Operating from in-memory ledger.`
      );
    } else if (overview.riskStatus === "RISK_LOCKED") {
      operationalState = "RISK_LOCKED";
      unhealthyReasons.push(
        overview.riskLockReason ??
          "DailyRiskController lock active. New paper entries are blocked while open positions continue to be monitored."
      );
    }

    const operationalReason =
      unhealthyReasons.length > 0
        ? unhealthyReasons.join(" | ")
        : "All paper trading operations, market data feeds, risk controllers, and persistence layers are HEALTHY.";

    return {
      operationalState,
      operationalReason,
      unhealthyReasons,
      marketDataConnection: this.marketDataConnection,
      scannerStatus: this.scannerStatus,
      paperEngineStatus: this.recoveryInProgress
        ? "RECOVERY_IN_PROGRESS"
        : this.engineRunning
        ? "RUNNING"
        : "STOPPED",
      lastScannerRunIso: this.lastScannerRunIso,
      lastMarketUpdateIso: this.lastMarketUpdateIso,
      backendHealth: this.recoveryInProgress
        ? "RECOVERY_IN_PROGRESS"
        : this.databaseHealth === "PERSISTENCE_FAILURE"
        ? "DEGRADED"
        : "HEALTHY",
      databaseHealth: this.databaseHealth,
      databaseLastError: this.databaseLastError,
      liveTradingEnabled: PHASE13_LIVE_TRADING_ENABLED,
      brokerExecutionEnabled: PHASE13_BROKER_EXECUTION_ENABLED,
      autoPaperEnabled: AI_BREAKOUT_AUTO_PAPER_ENABLED_DEFAULT,
      realOrdersSentCount: 0,
    };
  }

  private evaluatePositionFreshness(
    pos: PaperMonitoredPosition,
    nowMs: number,
    explicitRefProvided: boolean
  ): PaperMonitoredPosition {
    const cloned = structuredClone(pos);
    if (cloned.status !== "OPEN") {
      return cloned;
    }
    if (this.marketDataConnection === "DISCONNECTED") {
      cloned.dataFreshness = "DATA_UNAVAILABLE";
      cloned.dataWarningReason =
        cloned.dataWarningReason ??
        "Market data connection is disconnected; P&L reflects last reliable price.";
      return cloned;
    }
    if (cloned.dataFreshness === "FRESH") {
      const lastTsMs = Date.parse(
        cloned.lastReliablePriceTimestampIso || cloned.lastPriceUpdateTimestampIso
      );
      const realUpdatedMs =
        this.lastRealUpdateMsByTradeId.get(cloned.tradeId) ?? lastTsMs;
      const tsAgeMs = Number.isFinite(lastTsMs) ? nowMs - lastTsMs : 0;
      const wallAgeMs = Number.isFinite(realUpdatedMs)
        ? nowMs - realUpdatedMs
        : tsAgeMs;
      if (
        (explicitRefProvided && tsAgeMs > this.staleThresholdMs) ||
        (tsAgeMs > this.staleThresholdMs && wallAgeMs > this.staleThresholdMs)
      ) {
        cloned.dataFreshness = "DATA_STALE";
        cloned.dataWarningReason = `No valid market price update within ${Math.round(
          this.staleThresholdMs / 1000
        )}s; P&L reflects last reliable price.`;
      }
    }
    return cloned;
  }

  public getOpenPositions(referenceNowIso?: string): PaperMonitoredPosition[] {
    const explicitRefProvided = Boolean(referenceNowIso);
    const nowMs = referenceNowIso ? Date.parse(referenceNowIso) : Date.now();
    return Array.from(this.positionsById.values())
      .filter((p) => p.status === "OPEN")
      .sort((a, b) => b.entryTimestampIso.localeCompare(a.entryTimestampIso))
      .map((p) => this.evaluatePositionFreshness(p, nowMs, explicitRefProvided));
  }

  public getClosedPositions(): PaperMonitoredPosition[] {
    return Array.from(this.positionsById.values())
      .filter((p) => p.status === "CLOSED")
      .sort((a, b) =>
        (b.exitTimestampIso ?? b.updatedAtIso).localeCompare(
          a.exitTimestampIso ?? a.updatedAtIso
        )
      )
      .map((p) => structuredClone(p));
  }

  public getPositionById(
    tradeId: string,
    referenceNowIso?: string
  ): PaperMonitoredPosition | null {
    const p = this.positionsById.get(tradeId);
    if (!p) return null;
    const explicitRefProvided = Boolean(referenceNowIso);
    const nowMs = referenceNowIso ? Date.parse(referenceNowIso) : Date.now();
    return this.evaluatePositionFreshness(p, nowMs, explicitRefProvided);
  }

  public getAlerts(): PaperOperationalAlertRecord[] {
    return this.alerts.map((a) => structuredClone(a));
  }

  public getSnapshot(): PaperTradingOperationsSnapshot {
    this.assertPaperSafetyInvariants();
    return {
      version: "PHASE13_PAPER_OPERATIONS_V1",
      generatedAtIso: new Date().toISOString(),
      accountOverview: this.getAccountOverview(),
      openPositions: this.getOpenPositions(),
      closedPositions: this.getClosedPositions(),
      systemStatus: this.getSystemStatus(),
      alerts: this.getAlerts(),
      processedSignalIds: Array.from(this.processedSignalMap.keys()),
    };
  }
}

export const paperTradingOperationsEngine = new PaperTradingOperationsEngine();

