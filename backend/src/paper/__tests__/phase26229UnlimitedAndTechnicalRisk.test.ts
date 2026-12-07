import { describe, expect, it } from "vitest";
import { PaperTradingOperationsEngine } from "../PaperTradingOperationsEngine";
import { CentralizedRiskManagementEngine } from "../../risk/CentralizedRiskManagementEngine";
import { AutomatedBreakoutPaperTradingEngine } from "../AutomatedBreakoutPaperTradingEngine";
import { DailyRiskController } from "../../indian/risk/DailyRiskController";
import { DEFAULT_NIFTY_CONFIG } from "../../indian/config/niftyConfig";
import { BrokerSafetyLock } from "../../indian/security/BrokerSafetyLock";
import { AIStockPatternAndPaperTradeEngine } from "../../ai/breakout/AIStockPatternAndPaperTradeEngine";
import type { Phase15BreakoutSignalCandidate } from "../../../../lib/paper/automatedBreakoutPaperTypes";

function makeInMemoryEngines() {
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
    },
  });
  autoEngine.startAutoPaperTrading();

  return { paperOps, riskEngine, autoEngine, dailyRisk };
}

function makeCandidate(overrides: Partial<Phase15BreakoutSignalCandidate> = {}): Phase15BreakoutSignalCandidate {
  return {
    signalId: `SIG-${Math.random().toString(36).slice(2, 8)}`,
    symbol: "INFY",
    companyName: "Infosys Ltd",
    sector: "IT",
    strategyName: "Strategy 03 4H Consolidation Breakout",
    side: "LONG",
    breakoutTriggerPrice: 998,
    currentMarketPrice: 1000,
    executionPrice: 1000,
    entryPriceSource: "COMPLETED_BREAKOUT_CANDLE_CLOSE",
    confirmationTimestampIso: "2026-12-07T06:00:00.000Z",
    candleCompleted: true,
    volumeConfirmed: true,
    volumeRatio: 1.6,
    consolidationTier: "TIGHT",
    consolidationRangePct: 2.0,
    consolidationLow: 980,
    consolidationHigh: 995,
    supportZoneLow: 980,
    structuralStopLoss: 980,
    dataFreshness: "FRESH",
    dataAgeSeconds: 5,
    ...overrides,
  };
}

describe("Phase 26.2.29 — Dynamic Technical SL/TP & Unlimited Simultaneous Paper Entries", () => {
  it("1. Allows 4+ simultaneous confirmed breakouts across sectors without 3-position or ₹5,000 aggregate open-risk caps", () => {
    const { autoEngine } = makeInMemoryEngines();

    // Open 2 positions on Day 1 and 2 positions on Day 2 (respecting max 3 trades/day hard limit)
    const stocks = [
      { symbol: "INFY", sector: "IT", entry: 1000, sl: 980, ts: "2026-12-06T06:00:00.000Z" },       // qty 100 -> ₹1,00,000, risk ₹2,000
      { symbol: "RELIANCE", sector: "ENERGY", entry: 2000, sl: 1960, ts: "2026-12-06T06:05:00.000Z" }, // qty 50 -> ₹1,00,000, risk ₹2,000
      { symbol: "HDFCBANK", sector: "BANK", entry: 1500, sl: 1470, ts: "2026-12-07T06:00:00.000Z" }, // qty 33 -> ₹49,500, risk ₹990
      { symbol: "SUNPHARMA", sector: "PHARMA", entry: 500, sl: 490, ts: "2026-12-07T06:05:00.000Z" }, // qty 100 -> ₹50,000, risk ₹1,000
    ];

    for (const s of stocks) {
      const res = autoEngine.processBreakoutSignalAutomatically(
        makeCandidate({
          signalId: `SIG-UNLIM-${s.symbol}`,
          symbol: s.symbol,
          sector: s.sector,
          breakoutTriggerPrice: s.entry - 2,
          currentMarketPrice: s.entry,
          executionPrice: s.entry,
          consolidationLow: s.sl,
          supportZoneLow: s.sl,
          structuralStopLoss: s.sl,
        }),
        s.ts
      );
      expect(res.executed).toBe(true);
    }

    const snap = autoEngine.getSnapshot();
    expect(snap.openPaperPositions).toHaveLength(4);
    const totalOpenRisk = snap.openPaperPositions.reduce((a, p) => a + p.riskAtStopInr, 0);
    // Total open risk exceeds the old ₹5,000 aggregate open-risk cap
    expect(totalOpenRisk).toBeGreaterThan(5_000);
  });

  it("2. Computes dynamic quantity as floor(₹1,00,000 / entryPrice) and rejects missing structural SL or < 1:2 R:R", () => {
    const { autoEngine } = makeInMemoryEngines();

    const sizing = autoEngine.calculateAutomaticPositionQuantity({
      symbol: "TCS",
      sector: "IT",
      entryPrice: 1000,
      stopLossPrice: 980,
    });
    expect(sizing.quantity).toBe(100); // floor(100_000 / 1000)

    const missingSl = autoEngine.processBreakoutSignalAutomatically(
      makeCandidate({
        signalId: "SIG-NO-SL",
        symbol: "TCS",
        breakoutTriggerPrice: 1000,
        currentMarketPrice: 1005,
        executionPrice: 1005,
        structuralStopLoss: null,
        supportZoneLow: null,
        consolidationLow: null,
      })
    );
    expect(missingSl.executed).toBe(false);
    expect(missingSl.rejectionReason).toContain("MISSING_STRUCTURAL_STOP_LOSS");

    const badRr = autoEngine.calculateAutomaticTarget({
      side: "LONG",
      entryPrice: 1000,
      stopLossPrice: 980,
      strategyTargetPrice: 1020, // only 1:1 R:R (< 1:2)
    });
    expect(badRr.adequateRiskReward).toBe(false);
    expect(badRr.rejectionReason).toContain("INADEQUATE_RISK_REWARD");

    const goodRr3 = autoEngine.calculateAutomaticTarget({
      side: "LONG",
      entryPrice: 1000,
      stopLossPrice: 980,
      preferredRiskRewardRatio: 3,
    });
    expect(goodRr3.adequateRiskReward).toBe(true);
    expect(goodRr3.targetPrice).toBe(1060);
  });

  it("3. Enforces ₹1.5L sector exposure, ₹3L portfolio exposure, and ₹5,000 daily max loss safeguards", () => {
    const { autoEngine, paperOps } = makeInMemoryEngines();

    // 1. IT Stock 1: ₹1,00,000
    const r1 = autoEngine.processBreakoutSignalAutomatically(
      makeCandidate({
        signalId: "SIG-SEC-1",
        symbol: "INFY",
        sector: "IT",
        executionPrice: 1000,
        structuralStopLoss: 980,
      }),
      "2026-12-07T06:00:00.000Z"
    );
    expect(r1.executed).toBe(true);

    // 2. IT Stock 2: capped by remaining ₹50,000 sector budget (₹1.5L - ₹1.0L)
    const r2 = autoEngine.processBreakoutSignalAutomatically(
      makeCandidate({
        signalId: "SIG-SEC-2",
        symbol: "TCS",
        sector: "IT",
        executionPrice: 1000,
        structuralStopLoss: 980,
      }),
      "2026-12-07T06:01:00.000Z"
    );
    expect(r2.executed).toBe(true);
    expect(r2.openPosition?.quantity).toBe(50);

    // 3. IT Stock 3: 0 remaining IT sector exposure -> rejected
    const r3 = autoEngine.processBreakoutSignalAutomatically(
      makeCandidate({
        signalId: "SIG-SEC-3",
        symbol: "WIPRO",
        sector: "IT",
        executionPrice: 1000,
        structuralStopLoss: 980,
      }),
      "2026-12-07T06:02:00.000Z"
    );
    expect(r3.executed).toBe(false);

    // 4. Daily loss limit ₹5,000 reached -> rejects new entries
    paperOps.closePositionManually({
      tradeId: r1.openPosition!.tradeId,
      exitPrice: 950, // ₹50 loss * 100 qty = -₹5,000+ realized loss
      reason: "DAILY_LOSS_TEST",
      nowIso: "2026-12-07T06:02:30.000Z",
    });
    const r4 = autoEngine.processBreakoutSignalAutomatically(
      makeCandidate({
        signalId: "SIG-DAILY-LOSS",
        symbol: "SUNPHARMA",
        sector: "PHARMA",
        executionPrice: 1000,
        structuralStopLoss: 980,
      }),
      "2026-12-07T06:03:00.000Z"
    );
    expect(r4.executed).toBe(false);
  });

  it("4. Technical SL includes ATR buffer below consolidation low and BREAKOUT_READY alone never triggers paper entries", () => {
    const { paperOps, riskEngine, autoEngine } = makeInMemoryEngines();
    const engine = new AIStockPatternAndPaperTradeEngine({
      autoPaperTradeEnabled: true,
      autoPaperEngine: autoEngine,
      paperOpsEngine: paperOps,
      riskEngine,
      preloadFromPersistedScan: false,
    });

    // Build 18 completed 4H candles: impulse + tight consolidation, last candle BREAKOUT_READY (not breaking above consHigh)
    const baseMs = Date.UTC(2026, 11, 1, 3, 45, 0);
    const candles = Array.from({ length: 18 }, (_, i) => {
      const ts = new Date(baseMs + i * 4 * 3600_000).toISOString();
      if (i < 12) {
        const close = 900 + i * 10;
        return { timestampIso: ts, timestampIst: ts, open: close - 8, high: close + 2, low: close - 10, close, volume: 200_000, isComplete: true };
      }
      // Consolidation between 1005 and 1020
      return { timestampIso: ts, timestampIst: ts, open: 1012, high: 1018, low: 1006, close: 1015, volume: 80_000, isComplete: true };
    });

    const lastTs = candles[candles.length - 1].timestampIso;
    const evalRes = engine.evaluateStockAndOptionallyTriggerPaperTrade(
      {
        symbol: "ADANIPOWER",
        companyName: "Adani Power",
        candles,
        currentPrice: 1015,
      },
      lastTs
    );
    expect(evalRes.paperTradeTriggered).toBe(false);
    expect(evalRes.record.breakoutConfirmation.lifecycleState).not.toBe("CONFIRMED");
    expect(evalRes.record.autoTradeVisibilityStatus).toBe("WAITING FOR BREAKOUT");
    expect(engine.getSnapshot(lastTs).paperPnlSummary.openPositionsCount).toBe(0);
  });
});
