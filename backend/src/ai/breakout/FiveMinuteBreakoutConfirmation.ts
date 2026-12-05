/**
 * 5-Minute Strong Breakout Confirmation Evaluator
 * ------------------------------------------------
 * Confirms an existing scanner breakout level using a completed 5-minute candle:
 * - Candle closes strictly above the scanner's breakout level
 * - Bullish candle body >= 50% of total high-low range
 * - Candle closes in the upper 25% of its high-low range
 * - Volume >= 1.5x average volume of the previous 20 completed 5m candles
 * - Data is valid and FRESH; incomplete 5m candles never trigger entry
 */

export type FiveMinuteBreakoutMonitoringStatus =
  | "WAITING_FOR_BREAKOUT"
  | "BREAKOUT_LEVEL_TOUCHED"
  | "WAITING_FOR_5M_CLOSE"
  | "BREAKOUT_CONFIRMED_5M"
  | "WEAK_BREAKOUT"
  | "LOW_VOLUME_BREAKOUT"
  | "DATA_STALE"
  | "OVEREXTENDED_ENTRY"
  | "AUTO_PAPER_TRADE_OFF"
  | "RISK_REJECTED"
  | "PAPER_TRADE_CREATED";

export interface FiveMinuteOhlcvCandle {
  timestampIso: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  isComplete?: boolean;
}

export interface FiveMinuteBreakoutEvaluationInput {
  symbol: string;
  breakoutLevel: number;
  candles5m: FiveMinuteOhlcvCandle[];
  dataFreshness: "FRESH" | "STALE" | "DATA_INVALID";
  executionPrice?: number | null;
  stopLossPrice?: number | null;
  maxOverextensionPct?: number;
  autoPaperTradeEnabled?: boolean;
  riskRejectedReason?: string | null;
  paperTradeCreated?: boolean;
  duplicateBreakout?: boolean;
}

export interface FiveMinuteBreakoutEvaluationResult {
  symbol: string;
  breakoutLevel: number;
  confirmed5m: boolean;
  confirmationStatus: FiveMinuteBreakoutMonitoringStatus;
  monitoringStatus: FiveMinuteBreakoutMonitoringStatus;
  rejectionReason: string | null;
  confirmationCandle: FiveMinuteOhlcvCandle | null;
  confirmationTimestampIso: string | null;
  executionPrice: number | null;
  bodyToRangeRatio: number | null;
  upperRangeClosePct: number | null;
  prev20AvgVolume: number | null;
  volumeRatio: number | null;
}

function isValid5mCandle(c: FiveMinuteOhlcvCandle | undefined): c is FiveMinuteOhlcvCandle {
  if (!c) return false;
  if (!c.timestampIso || !Number.isFinite(Date.parse(c.timestampIso))) return false;
  if (
    !Number.isFinite(c.open) ||
    !Number.isFinite(c.high) ||
    !Number.isFinite(c.low) ||
    !Number.isFinite(c.close) ||
    !Number.isFinite(c.volume)
  ) {
    return false;
  }
  if (c.open <= 0 || c.high <= 0 || c.low <= 0 || c.close <= 0 || c.volume < 0) {
    return false;
  }
  if (c.high < c.low) return false;
  if (c.high < Math.max(c.open, c.close) || c.low > Math.min(c.open, c.close)) {
    return false;
  }
  return true;
}

export function evaluateFiveMinuteStrongBreakout(
  input: FiveMinuteBreakoutEvaluationInput
): FiveMinuteBreakoutEvaluationResult {
  const symbol = (input.symbol || "").trim().toUpperCase();
  const breakoutLevel = input.breakoutLevel;

  const baseResult: FiveMinuteBreakoutEvaluationResult = {
    symbol,
    breakoutLevel,
    confirmed5m: false,
    confirmationStatus: "WAITING_FOR_BREAKOUT",
    monitoringStatus: "WAITING_FOR_BREAKOUT",
    rejectionReason: null,
    confirmationCandle: null,
    confirmationTimestampIso: null,
    executionPrice: null,
    bodyToRangeRatio: null,
    upperRangeClosePct: null,
    prev20AvgVolume: null,
    volumeRatio: null,
  };

  if (!Number.isFinite(breakoutLevel) || breakoutLevel <= 0) {
    return {
      ...baseResult,
      confirmationStatus: "DATA_STALE",
      monitoringStatus: "DATA_STALE",
      rejectionReason: "Invalid breakout level.",
    };
  }

  if (input.dataFreshness !== "FRESH") {
    return {
      ...baseResult,
      confirmationStatus: "DATA_STALE",
      monitoringStatus: "DATA_STALE",
      rejectionReason: `Market data is ${input.dataFreshness}; fresh 5m data is required.`,
    };
  }

  const allCandles = input.candles5m ?? [];
  const latestRaw = allCandles[allCandles.length - 1];
  if (latestRaw && latestRaw.isComplete === false) {
    return {
      ...baseResult,
      confirmationStatus: "WAITING_FOR_5M_CLOSE",
      monitoringStatus: "WAITING_FOR_5M_CLOSE",
      rejectionReason: "Latest 5-minute candle is still incomplete; waiting for 5m close.",
    };
  }

  const completed = allCandles.filter(
    (c) => c.isComplete !== false && isValid5mCandle(c)
  );
  if (completed.length < 21) {
    return {
      ...baseResult,
      confirmationStatus: "WAITING_FOR_BREAKOUT",
      monitoringStatus: "WAITING_FOR_BREAKOUT",
      rejectionReason: `Need at least 21 completed 5m candles (20 baseline + 1 confirmation); got ${completed.length}.`,
    };
  }

  const candle = completed[completed.length - 1];
  const prev20 = completed.slice(completed.length - 21, completed.length - 1);
  const prev20AvgVol =
    prev20.reduce((sum, c) => sum + c.volume, 0) / prev20.length;

  const range = candle.high - candle.low;
  const body = candle.close - candle.open;
  const bodyRatio = range > 0 ? body / range : 0;
  const upperDistRatio = range > 0 ? (candle.high - candle.close) / range : 1;
  const volRatio = prev20AvgVol > 0 ? candle.volume / prev20AvgVol : 0;

  const metrics = {
    confirmationCandle: candle,
    confirmationTimestampIso: candle.timestampIso,
    bodyToRangeRatio: Math.round(bodyRatio * 10000) / 10000,
    upperRangeClosePct: Math.round((1 - upperDistRatio) * 10000) / 10000,
    prev20AvgVolume: Math.round(prev20AvgVol * 100) / 100,
    volumeRatio: Math.round(volRatio * 100) / 100,
  };

  if (candle.close <= breakoutLevel) {
    if (candle.high >= breakoutLevel) {
      return {
        ...baseResult,
        ...metrics,
        confirmationStatus: "BREAKOUT_LEVEL_TOUCHED",
        monitoringStatus: "BREAKOUT_LEVEL_TOUCHED",
        rejectionReason: `5m candle touched/wicked above ₹${breakoutLevel.toFixed(2)} (high ₹${candle.high.toFixed(2)}) but closed at ₹${candle.close.toFixed(2)}.`,
      };
    }
    return {
      ...baseResult,
      ...metrics,
      confirmationStatus: "WAITING_FOR_BREAKOUT",
      monitoringStatus: "WAITING_FOR_BREAKOUT",
      rejectionReason: `5m close ₹${candle.close.toFixed(2)} is below breakout level ₹${breakoutLevel.toFixed(2)}.`,
    };
  }

  if (range <= 0 || body <= 0 || bodyRatio < 0.5 || upperDistRatio > 0.25) {
    return {
      ...baseResult,
      ...metrics,
      confirmationStatus: "WEAK_BREAKOUT",
      monitoringStatus: "WEAK_BREAKOUT",
      rejectionReason: `Weak 5m breakout candle (body ${(bodyRatio * 100).toFixed(1)}% of range, close ${(100 - upperDistRatio * 100).toFixed(1)}% from low; requires >=50% body and top 25% close).`,
    };
  }

  if (prev20AvgVol <= 0 || volRatio < 1.5) {
    return {
      ...baseResult,
      ...metrics,
      confirmationStatus: "LOW_VOLUME_BREAKOUT",
      monitoringStatus: "LOW_VOLUME_BREAKOUT",
      rejectionReason: `Low 5m breakout volume (${volRatio.toFixed(2)}x vs 20-bar avg; requires >= 1.50x).`,
    };
  }

  const execPrice =
    typeof input.executionPrice === "number" &&
    Number.isFinite(input.executionPrice) &&
    input.executionPrice > 0
      ? input.executionPrice
      : candle.close;

  const maxOverextPct = input.maxOverextensionPct ?? 2.5;
  const extPct = ((execPrice - breakoutLevel) / breakoutLevel) * 100;
  if (extPct > maxOverextPct) {
    return {
      ...baseResult,
      ...metrics,
      confirmed5m: true,
      executionPrice: execPrice,
      confirmationStatus: "BREAKOUT_CONFIRMED_5M",
      monitoringStatus: "OVEREXTENDED_ENTRY",
      rejectionReason: `OVEREXTENDED_ENTRY: Execution price ₹${execPrice.toFixed(2)} is ${extPct.toFixed(2)}% above breakout level ₹${breakoutLevel.toFixed(2)} (max ${maxOverextPct}%).`,
    };
  }

  if (input.duplicateBreakout) {
    return {
      ...baseResult,
      ...metrics,
      confirmed5m: true,
      executionPrice: execPrice,
      confirmationStatus: "BREAKOUT_CONFIRMED_5M",
      monitoringStatus: "RISK_REJECTED",
      rejectionReason: `DUPLICATE_BREAKOUT_REJECTED: ${symbol} breakout at ₹${breakoutLevel.toFixed(2)} already processed.`,
    };
  }

  if (input.autoPaperTradeEnabled === false) {
    return {
      ...baseResult,
      ...metrics,
      confirmed5m: true,
      executionPrice: execPrice,
      confirmationStatus: "BREAKOUT_CONFIRMED_5M",
      monitoringStatus: "AUTO_PAPER_TRADE_OFF",
      rejectionReason:
        "AUTO_PAPER_TRADE_OFF: 5m breakout confirmed, but Auto Paper Trade toggle is OFF.",
    };
  }

  if (input.riskRejectedReason) {
    return {
      ...baseResult,
      ...metrics,
      confirmed5m: true,
      executionPrice: execPrice,
      confirmationStatus: "BREAKOUT_CONFIRMED_5M",
      monitoringStatus: "RISK_REJECTED",
      rejectionReason: input.riskRejectedReason,
    };
  }

  const finalStatus: FiveMinuteBreakoutMonitoringStatus = input.paperTradeCreated
    ? "PAPER_TRADE_CREATED"
    : "BREAKOUT_CONFIRMED_5M";

  return {
    ...baseResult,
    ...metrics,
    confirmed5m: true,
    executionPrice: execPrice,
    confirmationStatus: "BREAKOUT_CONFIRMED_5M",
    monitoringStatus: finalStatus,
    rejectionReason: null,
  };
}
