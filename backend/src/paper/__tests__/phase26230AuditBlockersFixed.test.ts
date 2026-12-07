import { describe, expect, it } from "vitest";
import {
  calculateTechnicalStopLossAndTarget,
  type Phase20OhlcvCandle,
} from "../../ai/breakout/AIStockPatternAndPaperTradeEngine";
import { AutomatedBreakoutPaperTradingEngine } from "../AutomatedBreakoutPaperTradingEngine";
import { PaperTradingOperationsEngine } from "../PaperTradingOperationsEngine";
import { CentralizedRiskManagementEngine } from "../../risk/CentralizedRiskManagementEngine";
import { DailyRiskController } from "../../indian/risk/DailyRiskController";
import { DEFAULT_NIFTY_CONFIG } from "../../indian/config/niftyConfig";
import { BrokerSafetyLock } from "../../indian/security/BrokerSafetyLock";
import type { Phase15BreakoutSignalCandidate } from "../../../../lib/paper/automatedBreakoutPaperTypes";

function makeCompletedCandles(count = 15, baseClose = 1000): Phase20OhlcvCandle[] {
  const baseMs = Date.UTC(2026, 11, 1, 3, 45, 0);
  return Array.from({ length: count }, (_, i) => {
    const ts = new Date(baseMs + i * 4 * 3600_000).toISOString();
    const close = baseClose + (i % 2 === 0 ? 4 : -4);
    return {
      timestampIso: ts,
      timestampIst: ts,
      open: close - 2,
      high: close + 6,
      low: close - 6,
      close,
      volume: 150_000,
      isComplete: true,
    };
  });
}

function makeAutoEngine() {
  let p13Snap: unknown = null;
  let p14State: unknown = null;
  let p15State: unknown = null;

  const paperOps = new PaperTradingOperationsEngine({
    storage: {
      loadSnapshot: () => p13Snap as never,
      saveSnapshot: (d) => {
        p13Snap = structuredClone(d);
      },
    },
    startingCapitalInr: 500_000,
  });

  const dailyRisk = new DailyRiskController(DEFAULT_NIFTY_CONFIG);
  const safetyLock = new BrokerSafetyLock();
  const riskEngine = new CentralizedRiskManagementEngine({
    paperEngine: paperOps,
    dailyRiskController: dailyRisk,
    safetyLock,
    storage: {
      loadState: () => p14State as never,
      saveState: (s) => {
        p14State = structuredClone(s);
      },
    },
  });

  const autoEngine = new AutomatedBreakoutPaperTradingEngine({
    paperEngine: paperOps,
    riskEngine,
    storage: {
      loadState: () => p15State as never,
      saveState: (s) => {
        p15State = structuredClone(s);
      },
      createPaperTradeAtomic: async (p) => ({
        ok: true,
        tradeId: p.tradeId,
        version: 1,
      }),
    },
  });
  autoEngine.startAutoPaperTrading();
  return { autoEngine, paperOps };
}

function makeCandidate(overrides: Partial<Phase15BreakoutSignalCandidate> = {}): Phase15BreakoutSignalCandidate {
  return {
    signalId: `SIG-26230-${Math.random().toString(36).slice(2, 8)}`,
    symbol: "INFY",
    companyName: "Infosys Ltd",
    sector: "IT",
    strategyName: "AI Stock Swing Trading",
    side: "LONG",
    breakoutTriggerPrice: 1000,
    confirmationPrice: 1005,
    executionPrice: 1005,
    confirmationTimestampIso: "2026-12-07T06:00:00.000Z",
    dataFreshness: "FRESH",
    dataAgeSeconds: 10,
    candleCompleted: true,
    volumeConfirmed: true,
    volumeRatio: 2.0,
    consolidationTier: "TIER_1",
    consolidationRangePct: 3.0,
    structuralStopLoss: 985,
    consolidationLow: 985,
    marketCapCr: 600_000,
    avgDailyTurnoverCr: 1500,
    ...overrides,
  };
}

describe("Phase 26.2.30 — Technical SL Coverage & Target R:R Enforcement", () => {
  it("1. Calculates bullish breakout structural SL below swing low with completed-candle ATR buffer", () => {
    const candles = makeCompletedCandles(15, 1000);
    const res = calculateTechnicalStopLossAndTarget({
      setupType: "BULLISH_BREAKOUT",
      candles,
      entryPrice: 1020,
      structuralSwingLow: 995,
    });
    expect(res.valid).toBe(true);
    expect(res.side).toBe("LONG");
    expect(res.atr14).toBeGreaterThan(0);
    expect(res.stopLossPrice).toBe(Number((995 - res.atrBuffer).toFixed(2)));
    expect(res.stopLossPrice!).toBeLessThan(res.entryPrice);
    expect(res.riskRewardRatio).toBeGreaterThanOrEqual(2);
  });

  it("2. Calculates bearish breakout structural SL above swing high / lower high with ATR buffer", () => {
    const candles = makeCompletedCandles(15, 1000);
    const res = calculateTechnicalStopLossAndTarget({
      setupType: "BEARISH_BREAKOUT",
      candles,
      entryPrice: 980,
      structuralSwingHigh: 1005,
    });
    expect(res.valid).toBe(true);
    expect(res.side).toBe("SHORT");
    expect(res.atr14).toBeGreaterThan(0);
    expect(res.stopLossPrice).toBe(Number((1005 + res.atrBuffer).toFixed(2)));
    expect(res.stopLossPrice!).toBeGreaterThan(res.entryPrice);
    expect(res.targetPrice!).toBeLessThan(res.entryPrice);
    expect(res.riskRewardRatio).toBeGreaterThanOrEqual(2);
  });

  it("3. Calculates bullish and bearish breakout-retest SL using retest swing structure + ATR buffer", () => {
    const candles = makeCompletedCandles(15, 1000);

    const bullRetest = calculateTechnicalStopLossAndTarget({
      setupType: "BULLISH_RETEST",
      candles,
      entryPrice: 1030,
      retestSwingLow: 1010,
    });
    expect(bullRetest.valid).toBe(true);
    expect(bullRetest.side).toBe("LONG");
    expect(bullRetest.stopLossPrice).toBe(Number((1010 - bullRetest.atrBuffer).toFixed(2)));
    expect(bullRetest.stopLossPrice!).toBeLessThan(1030);

    const bearRetest = calculateTechnicalStopLossAndTarget({
      setupType: "BEARISH_RETEST",
      candles,
      entryPrice: 970,
      retestSwingHigh: 990,
    });
    expect(bearRetest.valid).toBe(true);
    expect(bearRetest.side).toBe("SHORT");
    expect(bearRetest.stopLossPrice).toBe(Number((990 + bearRetest.atrBuffer).toFixed(2)));
    expect(bearRetest.stopLossPrice!).toBeGreaterThan(970);
  });

  it("4. Rejects when structural swing data is missing (never invents SL)", () => {
    const candles = makeCompletedCandles(15, 1000);
    const missingBull = calculateTechnicalStopLossAndTarget({
      setupType: "BULLISH_BREAKOUT",
      candles,
      entryPrice: 1020,
      structuralSwingLow: null,
    });
    expect(missingBull.valid).toBe(false);
    expect(missingBull.stopLossPrice).toBeNull();
    expect(missingBull.rejectionReason).toContain("MISSING_STRUCTURAL_LEVEL");

    const missingBear = calculateTechnicalStopLossAndTarget({
      setupType: "BEARISH_RETEST",
      candles,
      entryPrice: 980,
      retestSwingHigh: undefined,
    });
    expect(missingBear.valid).toBe(false);
    expect(missingBear.stopLossPrice).toBeNull();
    expect(missingBear.rejectionReason).toContain("MISSING_STRUCTURAL_LEVEL");
  });

  it("5. Excludes incomplete candles from ATR/SL calculation and rejects when <2 completed candles exist", () => {
    const completed = makeCompletedCandles(15, 1000);
    const withIncomplete = [
      ...completed,
      {
        timestampIso: "2026-12-07T06:00:00.000Z",
        timestampIst: "2026-12-07T06:00:00.000Z",
        open: 1000,
        high: 1500, // huge spike on incomplete candle must be ignored
        low: 500,
        close: 1020,
        volume: 500_000,
        isComplete: false,
      },
    ];

    const resBaseline = calculateTechnicalStopLossAndTarget({
      setupType: "BULLISH_BREAKOUT",
      candles: completed,
      entryPrice: 1020,
      structuralSwingLow: 995,
    });
    const resWithIncomplete = calculateTechnicalStopLossAndTarget({
      setupType: "BULLISH_BREAKOUT",
      candles: withIncomplete,
      entryPrice: 1020,
      structuralSwingLow: 995,
    });
    expect(resWithIncomplete.atr14).toBe(resBaseline.atr14);
    expect(resWithIncomplete.stopLossPrice).toBe(resBaseline.stopLossPrice);

    const tooFewCompleted = calculateTechnicalStopLossAndTarget({
      setupType: "BULLISH_BREAKOUT",
      candles: [completed[0], { ...completed[1], isComplete: false }],
      entryPrice: 1020,
      structuralSwingLow: 995,
    });
    expect(tooFewCompleted.valid).toBe(false);
    expect(tooFewCompleted.rejectionReason).toContain("INSUFFICIENT_COMPLETED_CANDLES_FOR_ATR");
  });

  it("6. Validates LONG (SL < entry) and SHORT (SL > entry) SL direction strictly", () => {
    const candles = makeCompletedCandles(15, 1000);

    const badLong = calculateTechnicalStopLossAndTarget({
      setupType: "BULLISH_BREAKOUT",
      candles,
      entryPrice: 1000,
      structuralSwingLow: 1010,
    });
    expect(badLong.valid).toBe(false);
    expect(badLong.rejectionReason).toContain("INVALID_LONG_SL_DIRECTION");

    const badShort = calculateTechnicalStopLossAndTarget({
      setupType: "BEARISH_BREAKOUT",
      candles,
      entryPrice: 1000,
      structuralSwingHigh: 990,
    });
    expect(badShort.valid).toBe(false);
    expect(badShort.rejectionReason).toContain("INVALID_SHORT_SL_DIRECTION");
  });

  it("7. Rejects explicit strategyTargetPrice below 1:1.5 in both sync and async processing paths", async () => {
    const { autoEngine, paperOps } = makeAutoEngine();

    // Entry 1005, SL 985 => risk 20. Target 1025 => reward 20 => R:R 1.0 (< 1.5)
    const syncReject = autoEngine.processBreakoutSignalAutomatically(
      makeCandidate({
        signalId: "SIG-BAD-RR-SYNC",
        symbol: "INFY",
        strategyTargetPrice: 1025,
      }),
      "2026-12-07T06:00:00.000Z"
    );
    expect(syncReject.executed).toBe(false);
    expect(syncReject.stage).toBe("SIGNAL_REJECTED");
    expect(syncReject.rejectionReason).toContain("INADEQUATE_RISK_REWARD");
    expect(paperOps.getOpenPositions().length).toBe(0);

    const asyncReject = await autoEngine.processBreakoutSignalAutomaticallyAsync(
      makeCandidate({
        signalId: "SIG-BAD-RR-ASYNC",
        symbol: "TCS",
        strategyTargetPrice: 1025,
      }),
      "2026-12-07T06:01:00.000Z"
    );
    expect(asyncReject.executed).toBe(false);
    expect(asyncReject.stage).toBe("SIGNAL_REJECTED");
    expect(asyncReject.rejectionReason).toContain("INADEQUATE_RISK_REWARD");
    expect(paperOps.getOpenPositions().length).toBe(0);
  });

  it("8. Accepts valid 1:2 and 1:3 targets in automated breakout processing", () => {
    const { autoEngine } = makeAutoEngine();

    // Entry 1005, SL 985 => risk 20. Target 1045 => 1:2 R:R
    const rr2 = autoEngine.processBreakoutSignalAutomatically(
      makeCandidate({
        signalId: "SIG-RR-2",
        symbol: "INFY",
        sector: "IT",
        strategyTargetPrice: 1045,
      }),
      "2026-12-07T06:00:00.000Z"
    );
    expect(rr2.executed).toBe(true);
    expect(rr2.openPosition?.targetPrice).toBe(1045);

    // Entry 1005, SL 985 => risk 20. Target 1065 => 1:3 R:R
    const rr3 = autoEngine.processBreakoutSignalAutomatically(
      makeCandidate({
        signalId: "SIG-RR-3",
        symbol: "HDFCBANK",
        sector: "BANKING",
        strategyTargetPrice: 1065,
      }),
      "2026-12-07T06:01:00.000Z"
    );
    expect(rr3.executed).toBe(true);
    expect(rr3.openPosition?.targetPrice).toBe(1065);
  });
});

