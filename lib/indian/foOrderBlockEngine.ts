/**
 * Multi-Timeframe (15m / 1H / 4H) Order Block + EMA 20 F&O Strategy Engine
 * ------------------------------------------------------------------------
 * Pure, deterministic, non-repainting engine for NIFTY, BANKNIFTY, and SENSEX
 * spot on a 15m execution chart.
 *
 * Rules:
 * - Strictly 15m, 1H, and 4H closed candles (no 5m/LTF, no volume filter).
 * - Bull OB: prev bearish + curr bullish, body > 1.5 * ATR(14), body/range > 0.35,
 *   curr.close > prev.high; box = [prev.low, prev.high].
 * - Bear OB: prev bullish + curr bearish, body > 1.5 * ATR(14), body/range > 0.35,
 *   curr.close < prev.low; box = [prev.low, prev.high].
 * - Lifecycle: extends up to 40 bars on its timeframe; invalidated when a 15m
 *   candle closes beyond far side; max 5 live boxes per side per timeframe.
 * - Touch & reversal: touch + green-after-red (BUY) / red-after-green (SELL)
 *   within 3 completed 15m candles; enter on close.
 * - SL 0.05% beyond far side, TP 2x risk (1:2 R:R), max 1 trade per OB box,
 *   max 1 open trade at a time, no entries after 14:45 IST, square off at 15:15 IST.
 * - Zero mock data, configurable commission/slippage, PAPER/SIMULATION ONLY.
 */

export type FOOrderBlockSymbol = "NIFTY" | "BANKNIFTY" | "SENSEX";
export type FOOrderBlockTimeframe = "15m" | "1H" | "4H";
export type FOOrderBlockSide = "Bull" | "Bear";
export type FOOrderBlockStrength = "Strong" | "Medium";

export interface FOCandle {
  timestampIso: string;
  open: number;
  high: number;
  low: number;
  close: number;
  isComplete?: boolean;
}

export interface FOOrderBlockConfig {
  timeframes: readonly FOOrderBlockTimeframe[];
  atrPeriod: number;
  emaPeriod: number;
  impulseAtrMultiplier: number;
  strongAtrMultiplier: number;
  minBodyToRange: number;
  boxExtendBars: number;
  maxBoxesPerSidePerTf: number;
  reversalWindowCandles: number;
  slBufferPct: number;
  riskRewardRatio: number;
  maxTradesPerBox: number;
  maxOpenTrades: number;
  noNewEntriesAfterIstMinutes: number;
  squareOffIstMinutes: number;
  commissionPerTradeInr: number;
  slippageBps: number;
  capitalPerTradeInr: number;
}

export const DEFAULT_FO_ORDER_BLOCK_CONFIG: FOOrderBlockConfig = {
  timeframes: ["15m", "1H", "4H"],
  atrPeriod: 14,
  emaPeriod: 20,
  impulseAtrMultiplier: 1.5,
  strongAtrMultiplier: 3.0,
  minBodyToRange: 0.35,
  boxExtendBars: 40,
  maxBoxesPerSidePerTf: 5,
  reversalWindowCandles: 3,
  slBufferPct: 0.0005, // 0.05%
  riskRewardRatio: 2.0,
  maxTradesPerBox: 1,
  maxOpenTrades: 1,
  noNewEntriesAfterIstMinutes: 14 * 60 + 45, // 14:45 IST
  squareOffIstMinutes: 15 * 60 + 15, // 15:15 IST
  commissionPerTradeInr: 40,
  slippageBps: 2,
  capitalPerTradeInr: 100_000,
};

export interface FOOrderBlockBox {
  id: string;
  symbol: FOOrderBlockSymbol;
  timeframe: FOOrderBlockTimeframe;
  side: FOOrderBlockSide;
  strength: FOOrderBlockStrength;
  emaAligned: boolean;
  label: string;
  low: number;
  high: number;
  formedAtIso: string;
  activeFromMs: number;
  expiresAtMs: number;
  ema20AtFormation: number | null;
  atr14AtFormation: number;
  impulseBodyAtrRatio: number;
  status: "LIVE" | "INVALIDATED" | "EXPIRED" | "TRADED";
  touchedAtMs: number | null;
  touchCandleIndex: number | null;
  tradesTaken: number;
}

export interface FOOrderBlockTrade {
  tradeId: string;
  symbol: FOOrderBlockSymbol;
  boxId: string;
  boxLabel: string;
  timeframe: FOOrderBlockTimeframe;
  direction: "BUY" | "SELL";
  entryTimeIso: string;
  entryPrice: number;
  stopLossPrice: number;
  targetPrice: number;
  quantity: number;
  status: "OPEN" | "CLOSED";
  exitTimeIso: string | null;
  exitPrice: number | null;
  exitReason: "TARGET_HIT" | "STOP_LOSS_HIT" | "SESSION_SQUARE_OFF_1515_IST" | null;
  grossPnlInr: number;
  commissionInr: number;
  slippageCostInr: number;
  netPnlInr: number;
}

export interface FOOrderBlockBacktestSummary {
  totalTrades: number;
  openTrades: number;
  closedTrades: number;
  wins: number;
  losses: number;
  winRatePct: number;
  grossPnlInr: number;
  totalCommissionInr: number;
  totalSlippageInr: number;
  netPnlInr: number;
  profitFactor: number;
  maxDrawdownInr: number;
}

export interface FOOrderBlockEvaluationResult {
  symbol: FOOrderBlockSymbol;
  evaluatedAtIso: string;
  config: FOOrderBlockConfig;
  currentPrice: number | null;
  ema20ByTimeframe: Record<FOOrderBlockTimeframe, number | null>;
  liveBoxes: FOOrderBlockBox[];
  allBoxesCount: number;
  openTrade: FOOrderBlockTrade | null;
  trades: FOOrderBlockTrade[];
  backtest: FOOrderBlockBacktestSummary;
  safetyInvariants: {
    liveTrading: false;
    brokerExecution: false;
    realBrokerOrders: 0;
    paperSimulationOnly: true;
  };
}

const TF_DURATION_MS: Record<FOOrderBlockTimeframe, number> = {
  "15m": 15 * 60 * 1000,
  "1H": 60 * 60 * 1000,
  "4H": 4 * 60 * 60 * 1000,
};

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

/** Returns IST minutes since midnight (0..1439) and YYYY-MM-DD date key. */
export function getIstClock(tsMs: number): { dateKey: string; minutesOfDay: number } {
  const ist = new Date(tsMs + 330 * 60 * 1000);
  return {
    dateKey: ist.toISOString().slice(0, 10),
    minutesOfDay: ist.getUTCHours() * 60 + ist.getUTCMinutes(),
  };
}

export function sanitizeOrderBlockConfig(
  partial?: Partial<FOOrderBlockConfig>
): FOOrderBlockConfig {
  const base = DEFAULT_FO_ORDER_BLOCK_CONFIG;
  const allowedTfs: FOOrderBlockTimeframe[] = ["15m", "1H", "4H"];
  const requestedTfs = Array.isArray(partial?.timeframes)
    ? partial.timeframes.filter((tf): tf is FOOrderBlockTimeframe =>
        allowedTfs.includes(tf)
      )
    : [...base.timeframes];

  return {
    timeframes: requestedTfs.length > 0 ? requestedTfs : [...base.timeframes],
    atrPeriod: Math.max(2, Math.round(partial?.atrPeriod ?? base.atrPeriod)),
    emaPeriod: Math.max(2, Math.round(partial?.emaPeriod ?? base.emaPeriod)),
    impulseAtrMultiplier: Math.max(0.5, Number(partial?.impulseAtrMultiplier ?? base.impulseAtrMultiplier)),
    strongAtrMultiplier: Math.max(1.0, Number(partial?.strongAtrMultiplier ?? base.strongAtrMultiplier)),
    minBodyToRange: Math.min(0.95, Math.max(0.05, Number(partial?.minBodyToRange ?? base.minBodyToRange))),
    boxExtendBars: Math.max(5, Math.round(partial?.boxExtendBars ?? base.boxExtendBars)),
    maxBoxesPerSidePerTf: Math.max(1, Math.round(partial?.maxBoxesPerSidePerTf ?? base.maxBoxesPerSidePerTf)),
    reversalWindowCandles: Math.max(1, Math.round(partial?.reversalWindowCandles ?? base.reversalWindowCandles)),
    slBufferPct: Math.max(0, Number(partial?.slBufferPct ?? base.slBufferPct)),
    riskRewardRatio: Math.max(0.5, Number(partial?.riskRewardRatio ?? base.riskRewardRatio)),
    maxTradesPerBox: Math.max(1, Math.round(partial?.maxTradesPerBox ?? base.maxTradesPerBox)),
    maxOpenTrades: Math.max(1, Math.round(partial?.maxOpenTrades ?? base.maxOpenTrades)),
    noNewEntriesAfterIstMinutes: Math.round(
      partial?.noNewEntriesAfterIstMinutes ?? base.noNewEntriesAfterIstMinutes
    ),
    squareOffIstMinutes: Math.round(
      partial?.squareOffIstMinutes ?? base.squareOffIstMinutes
    ),
    commissionPerTradeInr: Math.max(
      0,
      Number(partial?.commissionPerTradeInr ?? base.commissionPerTradeInr)
    ),
    slippageBps: Math.max(0, Number(partial?.slippageBps ?? base.slippageBps)),
    capitalPerTradeInr: Math.max(
      1000,
      Number(partial?.capitalPerTradeInr ?? base.capitalPerTradeInr)
    ),
  };
}

export function computeAtrSeries(candles: FOCandle[], period: number): Array<number | null> {
  const out: Array<number | null> = new Array(candles.length).fill(null);
  if (candles.length < period) return out;
  const trs: number[] = candles.map((c, i) => {
    const prevClose = i > 0 ? candles[i - 1].close : c.open;
    return Math.max(
      c.high - c.low,
      Math.abs(c.high - prevClose),
      Math.abs(c.low - prevClose)
    );
  });
  let sum = 0;
  for (let i = 0; i < period; i++) sum += trs[i];
  let atr = sum / period;
  out[period - 1] = atr;
  for (let i = period; i < trs.length; i++) {
    atr = (atr * (period - 1) + trs[i]) / period;
    out[i] = atr;
  }
  return out;
}

export function computeEmaSeries(candles: FOCandle[], period: number): Array<number | null> {
  const out: Array<number | null> = new Array(candles.length).fill(null);
  if (candles.length < period) return out;
  let sum = 0;
  for (let i = 0; i < period; i++) sum += candles[i].close;
  let ema = sum / period;
  out[period - 1] = ema;
  const k = 2 / (period + 1);
  for (let i = period; i < candles.length; i++) {
    ema = candles[i].close * k + ema * (1 - k);
    out[i] = ema;
  }
  return out;
}

function getClosedCandles(candles: FOCandle[]): FOCandle[] {
  return candles
    .filter(
      (c) =>
        c.isComplete !== false &&
        Number.isFinite(c.open) &&
        Number.isFinite(c.high) &&
        Number.isFinite(c.low) &&
        Number.isFinite(c.close) &&
        c.open > 0 &&
        c.close > 0 &&
        c.high >= c.low &&
        Number.isFinite(Date.parse(c.timestampIso))
    )
    .sort((a, b) => Date.parse(a.timestampIso) - Date.parse(b.timestampIso));
}

export function detectOrderBlocksForTimeframe(params: {
  symbol: FOOrderBlockSymbol;
  timeframe: FOOrderBlockTimeframe;
  candles: FOCandle[];
  config: FOOrderBlockConfig;
}): { boxes: FOOrderBlockBox[]; latestEma20: number | null } {
  const closed = getClosedCandles(params.candles);
  const atrSeries = computeAtrSeries(closed, params.config.atrPeriod);
  const emaSeries = computeEmaSeries(closed, params.config.emaPeriod);
  const latestEma20 =
    emaSeries.length > 0 ? emaSeries[emaSeries.length - 1] : null;
  const boxes: FOOrderBlockBox[] = [];
  const tfMs = TF_DURATION_MS[params.timeframe];

  for (let i = 1; i < closed.length; i++) {
    const prev = closed[i - 1];
    const curr = closed[i];
    const atr = atrSeries[i];
    if (atr === null || atr <= 0) continue;

    const body = Math.abs(curr.close - curr.open);
    const range = curr.high - curr.low;
    if (range <= 0) continue;

    const bodyAtrRatio = body / atr;
    const bodyRangeRatio = body / range;
    if (
      bodyAtrRatio <= params.config.impulseAtrMultiplier ||
      bodyRangeRatio <= params.config.minBodyToRange
    ) {
      continue;
    }

    const isBullOb =
      prev.close < prev.open &&
      curr.close > curr.open &&
      curr.close > prev.high;
    const isBearOb =
      prev.close > prev.open &&
      curr.close < curr.open &&
      curr.close < prev.low;

    if (!isBullOb && !isBearOb) continue;

    const side: FOOrderBlockSide = isBullOb ? "Bull" : "Bear";
    const strength: FOOrderBlockStrength =
      bodyAtrRatio > params.config.strongAtrMultiplier ? "Strong" : "Medium";
    const ema20 = emaSeries[i];
    const emaAligned =
      ema20 !== null &&
      (side === "Bull" ? curr.close > ema20 : curr.close < ema20);
    const label = `${params.timeframe} ${side} ${strength}${
      emaAligned ? " ✓" : ""
    }`;

    const formedMs = Date.parse(curr.timestampIso);
    boxes.push({
      id: `OB-${params.symbol}-${params.timeframe}-${side.toUpperCase()}-${curr.timestampIso}`,
      symbol: params.symbol,
      timeframe: params.timeframe,
      side,
      strength,
      emaAligned,
      label,
      low: round2(prev.low),
      high: round2(prev.high),
      formedAtIso: curr.timestampIso,
      // Non-repainting: box becomes tradeable only after formation candle closes
      activeFromMs: formedMs + tfMs,
      expiresAtMs: formedMs + tfMs * (params.config.boxExtendBars + 1),
      ema20AtFormation: ema20 !== null ? round2(ema20) : null,
      atr14AtFormation: round2(atr),
      impulseBodyAtrRatio: round2(bodyAtrRatio),
      status: "LIVE",
      touchedAtMs: null,
      touchCandleIndex: null,
      tradesTaken: 0,
    });
  }

  return { boxes, latestEma20: latestEma20 !== null ? round2(latestEma20) : null };
}

function applySlippage(
  price: number,
  side: "BUY" | "SELL",
  isEntry: boolean,
  slippageBps: number
): number {
  const slip = slippageBps / 10_000;
  const adverseBuy = (isEntry && side === "BUY") || (!isEntry && side === "SELL");
  return round4(adverseBuy ? price * (1 + slip) : price * (1 - slip));
}

export function evaluateMultiTfOrderBlockStrategy(params: {
  symbol: FOOrderBlockSymbol;
  candlesByTimeframe: Record<FOOrderBlockTimeframe, FOCandle[]>;
  config?: Partial<FOOrderBlockConfig>;
  evaluatedAtIso?: string;
}): FOOrderBlockEvaluationResult {
  const cfg = sanitizeOrderBlockConfig(params.config);
  const candles15m = getClosedCandles(params.candlesByTimeframe["15m"] ?? []);

  const ema20ByTimeframe: Record<FOOrderBlockTimeframe, number | null> = {
    "15m": null,
    "1H": null,
    "4H": null,
  };
  const candidateBoxes: FOOrderBlockBox[] = [];

  for (const tf of cfg.timeframes) {
    const det = detectOrderBlocksForTimeframe({
      symbol: params.symbol,
      timeframe: tf,
      candles: params.candlesByTimeframe[tf] ?? [],
      config: cfg,
    });
    ema20ByTimeframe[tf] = det.latestEma20;
    candidateBoxes.push(...det.boxes);
  }

  candidateBoxes.sort((a, b) => a.activeFromMs - b.activeFromMs);

  const liveBoxes: FOOrderBlockBox[] = [];
  const allSimulatedBoxes: FOOrderBlockBox[] = [];
  let nextBoxIdx = 0;

  const trades: FOOrderBlockTrade[] = [];
  let openTrade: FOOrderBlockTrade | null = null;
  let openTradeEntryBarIdx = -1;

  const closeOpenTrade = (
    trade: FOOrderBlockTrade,
    rawExitPrice: number,
    exitTimeIso: string,
    exitReason: NonNullable<FOOrderBlockTrade["exitReason"]>
  ): FOOrderBlockTrade => {
    const execExit = applySlippage(rawExitPrice, trade.direction, false, cfg.slippageBps);
    const grossPnl = round2(
      trade.direction === "BUY"
        ? (execExit - trade.entryPrice) * trade.quantity
        : (trade.entryPrice - execExit) * trade.quantity
    );
    const slipCost = round2(
      (Math.abs(rawExitPrice - execExit) +
        trade.entryPrice * (cfg.slippageBps / 10_000)) *
        trade.quantity
    );
    const commission = round2(cfg.commissionPerTradeInr);
    return {
      ...trade,
      status: "CLOSED",
      exitTimeIso,
      exitPrice: execExit,
      exitReason,
      grossPnlInr: grossPnl,
      commissionInr: commission,
      slippageCostInr: slipCost,
      netPnlInr: round2(grossPnl - commission),
    };
  };

  for (let i = 0; i < candles15m.length; i++) {
    const c = candles15m[i];
    const barMs = Date.parse(c.timestampIso);
    const barEndMs = barMs + TF_DURATION_MS["15m"];
    const ist = getIstClock(barEndMs);

    // 1. Activate newly formed boxes whose formation candle has closed
    while (
      nextBoxIdx < candidateBoxes.length &&
      candidateBoxes[nextBoxIdx].activeFromMs <= barMs
    ) {
      const box = { ...candidateBoxes[nextBoxIdx] };
      nextBoxIdx += 1;

      // Enforce max 5 live boxes per side per timeframe (evict oldest)
      const sameBucket = liveBoxes.filter(
        (b) =>
          b.status === "LIVE" &&
          b.timeframe === box.timeframe &&
          b.side === box.side
      );
      if (sameBucket.length >= cfg.maxBoxesPerSidePerTf) {
        const oldest = sameBucket[0];
        oldest.status = "EXPIRED";
      }
      liveBoxes.push(box);
      allSimulatedBoxes.push(box);
    }

    // 2. Manage open position exits (SL, TP, or 15:15 IST square-off)
    if (openTrade && i > openTradeEntryBarIdx) {
      let exited: FOOrderBlockTrade | null = null;
      if (openTrade.direction === "BUY") {
        if (c.low <= openTrade.stopLossPrice) {
          exited = closeOpenTrade(
            openTrade,
            openTrade.stopLossPrice,
            c.timestampIso,
            "STOP_LOSS_HIT"
          );
        } else if (c.high >= openTrade.targetPrice) {
          exited = closeOpenTrade(
            openTrade,
            openTrade.targetPrice,
            c.timestampIso,
            "TARGET_HIT"
          );
        }
      } else {
        if (c.high >= openTrade.stopLossPrice) {
          exited = closeOpenTrade(
            openTrade,
            openTrade.stopLossPrice,
            c.timestampIso,
            "STOP_LOSS_HIT"
          );
        } else if (c.low <= openTrade.targetPrice) {
          exited = closeOpenTrade(
            openTrade,
            openTrade.targetPrice,
            c.timestampIso,
            "TARGET_HIT"
          );
        }
      }

      if (!exited && ist.minutesOfDay >= cfg.squareOffIstMinutes) {
        exited = closeOpenTrade(
          openTrade,
          c.close,
          c.timestampIso,
          "SESSION_SQUARE_OFF_1515_IST"
        );
      }

      if (exited) {
        trades[trades.length - 1] = exited;
        openTrade = null;
        openTradeEntryBarIdx = -1;
      }
    }

    // 3. Expire / invalidate boxes & check touch + reversal entries
    const prev15m = i > 0 ? candles15m[i - 1] : null;
    for (const box of liveBoxes) {
      if (box.status !== "LIVE") continue;

      if (barMs >= box.expiresAtMs) {
        box.status = "EXPIRED";
        continue;
      }

      // Invalidate when 15m candle closes beyond far side of the OB box
      if (
        (box.side === "Bull" && c.close < box.low) ||
        (box.side === "Bear" && c.close > box.high)
      ) {
        box.status = "INVALIDATED";
        continue;
      }

      // Record touch of the live box
      const touched = c.low <= box.high && c.high >= box.low;
      if (touched && box.touchCandleIndex === null) {
        box.touchedAtMs = barMs;
        box.touchCandleIndex = i;
      }

      // Check entry eligibility on touch candle or within next 3 candles
      const withinReversalWindow =
        box.touchCandleIndex !== null &&
        i - box.touchCandleIndex <= cfg.reversalWindowCandles;
      const canEnterTime =
        ist.minutesOfDay <= cfg.noNewEntriesAfterIstMinutes &&
        ist.minutesOfDay < cfg.squareOffIstMinutes;

      if (
        withinReversalWindow &&
        canEnterTime &&
        box.tradesTaken < cfg.maxTradesPerBox &&
        openTrade === null &&
        prev15m !== null
      ) {
        const isBullReversal =
          box.side === "Bull" &&
          prev15m.close < prev15m.open &&
          c.close > c.open;
        const isBearReversal =
          box.side === "Bear" &&
          prev15m.close > prev15m.open &&
          c.close < c.open;

        if (isBullReversal || isBearReversal) {
          const direction: "BUY" | "SELL" = isBullReversal ? "BUY" : "SELL";
          const entryPrice = applySlippage(c.close, direction, true, cfg.slippageBps);
          const slPrice =
            direction === "BUY"
              ? round4(box.low * (1 - cfg.slBufferPct))
              : round4(box.high * (1 + cfg.slBufferPct));
          const riskPerUnit =
            direction === "BUY" ? entryPrice - slPrice : slPrice - entryPrice;

          if (riskPerUnit > 0) {
            const tpPrice =
              direction === "BUY"
                ? round4(entryPrice + riskPerUnit * cfg.riskRewardRatio)
                : round4(entryPrice - riskPerUnit * cfg.riskRewardRatio);
            const qty = Math.max(1, Math.floor(cfg.capitalPerTradeInr / entryPrice));

            box.tradesTaken += 1;
            box.status = "TRADED";

            const newTrade: FOOrderBlockTrade = {
              tradeId: `FO-OB-${params.symbol}-${box.timeframe}-${c.timestampIso}`,
              symbol: params.symbol,
              boxId: box.id,
              boxLabel: box.label,
              timeframe: box.timeframe,
              direction,
              entryTimeIso: c.timestampIso,
              entryPrice,
              stopLossPrice: slPrice,
              targetPrice: tpPrice,
              quantity: qty,
              status: "OPEN",
              exitTimeIso: null,
              exitPrice: null,
              exitReason: null,
              grossPnlInr: 0,
              commissionInr: cfg.commissionPerTradeInr,
              slippageCostInr: round2(
                Math.abs(entryPrice - c.close) * qty
              ),
              netPnlInr: 0,
            };

            trades.push(newTrade);
            openTrade = newTrade;
            openTradeEntryBarIdx = i;
          }
        }
      }
    }
  }

  const activeLiveBoxes = liveBoxes.filter((b) => b.status === "LIVE");
  const closedTrades = trades.filter((t) => t.status === "CLOSED");
  const wins = closedTrades.filter((t) => t.netPnlInr > 0).length;
  const losses = closedTrades.filter((t) => t.netPnlInr < 0).length;
  const grossProfit = closedTrades
    .filter((t) => t.grossPnlInr > 0)
    .reduce((s, t) => s + t.grossPnlInr, 0);
  const grossLossAbs = Math.abs(
    closedTrades
      .filter((t) => t.grossPnlInr < 0)
      .reduce((s, t) => s + t.grossPnlInr, 0)
  );
  const grossPnlInr = round2(
    closedTrades.reduce((s, t) => s + t.grossPnlInr, 0)
  );
  const totalCommissionInr = round2(
    closedTrades.reduce((s, t) => s + t.commissionInr, 0)
  );
  const totalSlippageInr = round2(
    closedTrades.reduce((s, t) => s + t.slippageCostInr, 0)
  );
  const netPnlInr = round2(closedTrades.reduce((s, t) => s + t.netPnlInr, 0));

  let equity = 0;
  let peak = 0;
  let maxDrawdownInr = 0;
  for (const t of closedTrades) {
    equity += t.netPnlInr;
    if (equity > peak) peak = equity;
    const dd = peak - equity;
    if (dd > maxDrawdownInr) maxDrawdownInr = dd;
  }

  const currentPrice =
    candles15m.length > 0 ? candles15m[candles15m.length - 1].close : null;

  return {
    symbol: params.symbol,
    evaluatedAtIso: params.evaluatedAtIso ?? new Date().toISOString(),
    config: cfg,
    currentPrice,
    ema20ByTimeframe,
    liveBoxes: activeLiveBoxes,
    allBoxesCount: allSimulatedBoxes.length,
    openTrade,
    trades,
    backtest: {
      totalTrades: trades.length,
      openTrades: openTrade ? 1 : 0,
      closedTrades: closedTrades.length,
      wins,
      losses,
      winRatePct:
        closedTrades.length > 0
          ? round2((wins / closedTrades.length) * 100)
          : 0,
      grossPnlInr,
      totalCommissionInr,
      totalSlippageInr,
      netPnlInr,
      profitFactor:
        grossLossAbs > 0 ? round2(grossProfit / grossLossAbs) : grossProfit > 0 ? 99 : 0,
      maxDrawdownInr: round2(maxDrawdownInr),
    },
    safetyInvariants: {
      liveTrading: false,
      brokerExecution: false,
      realBrokerOrders: 0,
      paperSimulationOnly: true,
    },
  };
}

