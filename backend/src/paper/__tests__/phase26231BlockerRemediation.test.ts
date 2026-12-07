import { describe, expect, it } from "vitest";
import {
  AIStockPatternAndPaperTradeEngine,
  type Phase20OhlcvCandle,
} from "../../ai/breakout/AIStockPatternAndPaperTradeEngine";
import { AutomatedBreakoutPaperTradingEngine } from "../AutomatedBreakoutPaperTradingEngine";
import { PaperTradingOperationsEngine } from "../PaperTradingOperationsEngine";
import { CentralizedRiskManagementEngine } from "../../risk/CentralizedRiskManagementEngine";
import { DailyRiskController } from "../../indian/risk/DailyRiskController";
import { DEFAULT_NIFTY_CONFIG } from "../../indian/config/niftyConfig";
import { BrokerSafetyLock } from "../../indian/security/BrokerSafetyLock";
import type { Phase15BreakoutSignalCandidate } from "../../../../lib/paper/automatedBreakoutPaperTypes";

function makeCompletedCandles(
  count = 16,
  baseClose = 1000,
  endIso = "2026-12-07T06:00:00.000Z"
): Phase20OhlcvCandle[] {
  const endMs = Date.parse(endIso);
  const startMs = endMs - (count - 1) * 4 * 3600_000;
  return Array.from({ length: count }, (_, i) => {
    const ts = new Date(startMs + i * 4 * 3600_000).toISOString();
    const close = baseClose + (i % 2 === 0 ? 4 : -4);
    return {
      timestampIso: ts,
      timestampIst: ts,
      open: close - 2,
      high: close + 6,
      low: close - 6,
      close,
      volume: 160_000,
      isComplete: true,
    };
  });
}

function makeIsolatedEngines() {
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
    startingCapitalInr: 1_000_000,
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

  const aiEngine = new AIStockPatternAndPaperTradeEngine({
    autoPaperTradeEnabled: true,
    autoPaperEngine: autoEngine,
    paperOpsEngine: paperOps,
    riskEngine,
    preloadFromPersistedScan: false,
  });

  return { aiEngine, autoEngine, paperOps, riskEngine };
}

function makeCandidate(overrides: Partial<Phase15BreakoutSignalCandidate> = {}): Phase15BreakoutSignalCandidate {
  return {
    signalId: `SIG-26231-${Math.random().toString(36).slice(2, 8)}`,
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

describe("Phase 26.2.31 — Live Wiring of All 4 SL Setups & Invalid Explicit Target Rejection", () => {
  it("1–2. Wires all four setups (BULLISH_BREAKOUT, BEARISH_BREAKOUT, BULLISH_RETEST, BEARISH_RETEST) through live signal execution with correct LONG/SHORT SL direction", async () => {
    const { aiEngine, paperOps } = makeIsolatedEngines();
    const candlesDay1 = makeCompletedCandles(16, 1000, "2026-12-06T06:00:00.000Z");
    const candlesDay2 = makeCompletedCandles(16, 1000, "2026-12-07T06:00:00.000Z");

    // Day 1: BULLISH_BREAKOUT (sync) + BEARISH_BREAKOUT (async)
    const bullBreak = aiEngine.evaluateTechnicalSetupForPaperTrade(
      {
        signalId: "P26231-BULL-BRK",
        symbol: "INFY",
        sector: "IT",
        setupType: "BULLISH_BREAKOUT",
        candles: candlesDay1,
        entryPrice: 1020,
        breakoutTriggerPrice: 1015,
        structuralSwingLow: 995,
      },
      "2026-12-06T06:00:00.000Z"
    );
    expect(bullBreak.executed).toBe(true);
    expect(bullBreak.openPosition?.side).toBe("LONG");
    expect(bullBreak.openPosition?.stopLossPrice).toBeLessThan(1020);
    expect(bullBreak.openPosition?.stopLossPrice).toBe(
      Number((995 - bullBreak.techSlTp!.atrBuffer).toFixed(2))
    );

    const bearBreak = await aiEngine.evaluateTechnicalSetupForPaperTradeAsync(
      {
        signalId: "P26231-BEAR-BRK",
        symbol: "TCS",
        sector: "BANKING",
        setupType: "BEARISH_BREAKOUT",
        candles: candlesDay1,
        entryPrice: 980,
        breakoutTriggerPrice: 985,
        structuralSwingHigh: 1005,
      },
      "2026-12-06T06:02:00.000Z"
    );
    expect(bearBreak.executed).toBe(true);
    expect(bearBreak.openPosition?.side).toBe("SHORT");
    expect(bearBreak.openPosition?.stopLossPrice).toBeGreaterThan(980);
    expect(bearBreak.openPosition?.stopLossPrice).toBe(
      Number((1005 + bearBreak.techSlTp!.atrBuffer).toFixed(2))
    );

    // Day 2: BULLISH_RETEST (sync) + BEARISH_RETEST (async)
    const bullRetest = aiEngine.evaluateTechnicalSetupForPaperTrade(
      {
        signalId: "P26231-BULL-RET",
        symbol: "HDFCBANK",
        sector: "AUTO",
        setupType: "BULLISH_RETEST",
        candles: candlesDay2,
        entryPrice: 1030,
        breakoutTriggerPrice: 1025,
        retestSwingLow: 1010,
      },
      "2026-12-07T06:00:00.000Z"
    );
    expect(bullRetest.executed).toBe(true);
    expect(bullRetest.openPosition?.side).toBe("LONG");
    expect(bullRetest.openPosition?.stopLossPrice).toBeLessThan(1030);
    expect(bullRetest.openPosition?.stopLossPrice).toBe(
      Number((1010 - bullRetest.techSlTp!.atrBuffer).toFixed(2))
    );

    const bearRetest = await aiEngine.evaluateTechnicalSetupForPaperTradeAsync(
      {
        signalId: "P26231-BEAR-RET",
        symbol: "SUNPHARMA",
        sector: "PHARMA",
        setupType: "BEARISH_RETEST",
        candles: candlesDay2,
        entryPrice: 970,
        breakoutTriggerPrice: 975,
        retestSwingHigh: 990,
      },
      "2026-12-07T06:02:00.000Z"
    );
    expect(bearRetest.executed).toBe(true);
    expect(bearRetest.openPosition?.side).toBe("SHORT");
    expect(bearRetest.openPosition?.stopLossPrice).toBeGreaterThan(970);
    expect(bearRetest.openPosition?.stopLossPrice).toBe(
      Number((990 + bearRetest.techSlTp!.atrBuffer).toFixed(2))
    );

    expect(paperOps.getOpenPositions().length).toBe(4);
  });

  it("3–4. Excludes incomplete/invalid candles and rejects missing structural levels in live routing", async () => {
    const { aiEngine, paperOps } = makeIsolatedEngines();
    const completed = makeCompletedCandles(16, 1000);

    // Incomplete latest candle must be rejected before execution
    const incompleteRes = aiEngine.evaluateTechnicalSetupForPaperTrade({
      symbol: "WIPRO",
      setupType: "BULLISH_BREAKOUT",
      candles: [
        ...completed,
        {
          ...completed[completed.length - 1],
          timestampIso: "2026-12-07T06:00:00.000Z",
          high: 1500,
          low: 500,
          isComplete: false,
        },
      ],
      entryPrice: 1020,
      structuralSwingLow: 995,
    });
    expect(incompleteRes.executed).toBe(false);
    expect(incompleteRes.rejectionReason).toContain("INCOMPLETE_BREAKOUT_CANDLE");

    // Missing structural swing level must reject without fabricating SL
    const missingStructRes = await aiEngine.evaluateTechnicalSetupForPaperTradeAsync({
      symbol: "WIPRO",
      setupType: "BEARISH_RETEST",
      candles: completed,
      entryPrice: 980,
      retestSwingHigh: null,
    });
    expect(missingStructRes.executed).toBe(false);
    expect(missingStructRes.rejectionReason).toContain("MISSING_STRUCTURAL_LEVEL");
    expect(paperOps.getOpenPositions().length).toBe(0);
  });

  it("5–8. Rejects invalid explicit targets (wrong direction, non-finite, non-positive) with NO silent fallback", () => {
    const { autoEngine } = makeIsolatedEngines();

    // LONG target <= entry
    const longBelow = autoEngine.calculateAutomaticTarget({
      side: "LONG",
      entryPrice: 1000,
      stopLossPrice: 980,
      strategyTargetPrice: 990,
    });
    expect(longBelow.adequateRiskReward).toBe(false);
    expect(longBelow.rejectionReason).toContain("INVALID_TARGET_DIRECTION");

    const longEqual = autoEngine.calculateAutomaticTarget({
      side: "LONG",
      entryPrice: 1000,
      stopLossPrice: 980,
      strategyTargetPrice: 1000,
    });
    expect(longEqual.adequateRiskReward).toBe(false);
    expect(longEqual.rejectionReason).toContain("INVALID_TARGET_DIRECTION");

    // SHORT target >= entry
    const shortAbove = autoEngine.calculateAutomaticTarget({
      side: "SHORT",
      entryPrice: 1000,
      stopLossPrice: 1020,
      strategyTargetPrice: 1010,
    });
    expect(shortAbove.adequateRiskReward).toBe(false);
    expect(shortAbove.rejectionReason).toContain("INVALID_TARGET_DIRECTION");

    const shortEqual = autoEngine.calculateAutomaticTarget({
      side: "SHORT",
      entryPrice: 1000,
      stopLossPrice: 1020,
      strategyTargetPrice: 1000,
    });
    expect(shortEqual.adequateRiskReward).toBe(false);
    expect(shortEqual.rejectionReason).toContain("INVALID_TARGET_DIRECTION");

    // Non-finite and non-positive explicit targets
    const nanTarget = autoEngine.calculateAutomaticTarget({
      side: "LONG",
      entryPrice: 1000,
      stopLossPrice: 980,
      strategyTargetPrice: Number.NaN,
    });
    expect(nanTarget.adequateRiskReward).toBe(false);
    expect(nanTarget.rejectionReason).toContain("INVALID_EXPLICIT_TARGET");

    const zeroTarget = autoEngine.calculateAutomaticTarget({
      side: "SHORT",
      entryPrice: 1000,
      stopLossPrice: 1020,
      strategyTargetPrice: 0,
    });
    expect(zeroTarget.adequateRiskReward).toBe(false);
    expect(zeroTarget.rejectionReason).toContain("INVALID_EXPLICIT_TARGET");
  });

  it("9–10. Missing explicit target still uses valid 1:2 default; R:R < 1.5 rejected, exact 1.5, 2 and 3 accepted", () => {
    const { autoEngine } = makeIsolatedEngines();

    const defaultTp = autoEngine.calculateAutomaticTarget({
      side: "LONG",
      entryPrice: 1000,
      stopLossPrice: 980,
      strategyTargetPrice: null,
    });
    expect(defaultTp.adequateRiskReward).toBe(true);
    expect(defaultTp.source).toBe("DEFAULT_1_TO_2_RISK_REWARD");
    expect(defaultTp.targetPrice).toBe(1040);

    const below15 = autoEngine.calculateAutomaticTarget({
      side: "LONG",
      entryPrice: 1000,
      stopLossPrice: 980,
      strategyTargetPrice: 1029, // 1.45
    });
    expect(below15.adequateRiskReward).toBe(false);
    expect(below15.rejectionReason).toContain("INADEQUATE_RISK_REWARD");

    const exact15 = autoEngine.calculateAutomaticTarget({
      side: "LONG",
      entryPrice: 1000,
      stopLossPrice: 980,
      strategyTargetPrice: 1030, // 1.50
    });
    expect(exact15.adequateRiskReward).toBe(true);

    const rr2 = autoEngine.calculateAutomaticTarget({
      side: "LONG",
      entryPrice: 1000,
      stopLossPrice: 980,
      strategyTargetPrice: 1040, // 2.00
    });
    expect(rr2.adequateRiskReward).toBe(true);

    const rr3 = autoEngine.calculateAutomaticTarget({
      side: "LONG",
      entryPrice: 1000,
      stopLossPrice: 980,
      strategyTargetPrice: 1060, // 3.00
    });
    expect(rr3.adequateRiskReward).toBe(true);
  });

  it("11. Both sync and async execution paths reject invalid explicit targets before any position creation", async () => {
    const { autoEngine, paperOps } = makeIsolatedEngines();

    const syncInvalid = autoEngine.processBreakoutSignalAutomatically(
      makeCandidate({
        signalId: "SIG-SYNC-INV-TP",
        symbol: "INFY",
        side: "LONG",
        executionPrice: 1005,
        structuralStopLoss: 985,
        strategyTargetPrice: 990, // wrong side for LONG
      }),
      "2026-12-07T06:00:00.000Z"
    );
    expect(syncInvalid.executed).toBe(false);
    expect(syncInvalid.stage).toBe("SIGNAL_REJECTED");
    expect(syncInvalid.rejectionReason).toContain("INVALID_TARGET_DIRECTION");
    expect(paperOps.getOpenPositions().length).toBe(0);

    const asyncInvalid = await autoEngine.processBreakoutSignalAutomaticallyAsync(
      makeCandidate({
        signalId: "SIG-ASYNC-INV-TP",
        symbol: "TCS",
        side: "SHORT",
        breakoutTriggerPrice: 1000,
        confirmationPrice: 995,
        executionPrice: 995,
        structuralStopLoss: 1015,
        consolidationLow: null,
        strategyTargetPrice: 1005, // wrong side for SHORT
      }),
      "2026-12-07T06:01:00.000Z"
    );
    expect(asyncInvalid.executed).toBe(false);
    expect(asyncInvalid.stage).toBe("SIGNAL_REJECTED");
    expect(asyncInvalid.rejectionReason).toContain("INVALID_TARGET_DIRECTION");
    expect(paperOps.getOpenPositions().length).toBe(0);
  });
});
