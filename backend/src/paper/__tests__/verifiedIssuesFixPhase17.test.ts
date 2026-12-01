/**
 * Phase 17 — Verified Issues Fix & Scanner Reliability Regression Tests
 * ---------------------------------------------------------------------
 * Dedicated regression suite verifying each Phase 17 fix and confirming
 * zero regression across Scanner Quality Rules, Paper Trading Operations,
 * Centralized Risk Engine, Kill Switch, and Safety Invariants.
 */

import { describe, expect, it, beforeEach } from "vitest";
import {
  AIBreakoutLifecycleEngine,
  InMemoryAIBreakoutStore,
  evaluateStockEligibilityForAIBreakout,
} from "../../ai/breakout/AIBreakoutLifecycleEngine";
import { DailyRiskController } from "../../indian/risk/DailyRiskController";
import { DEFAULT_NIFTY_CONFIG } from "../../indian/config/niftyConfig";
import { BrokerSafetyLock } from "../../indian/security/BrokerSafetyLock";
import {
  PaperTradingOperationsEngine,
  InMemoryPaperOperationsStorageAdapter,
} from "../PaperTradingOperationsEngine";
import {
  CentralizedRiskManagementEngine,
  InMemoryRiskStorageAdapter,
} from "../../risk/CentralizedRiskManagementEngine";
import {
  AutomatedBreakoutPaperTradingEngine,
  InMemoryPhase15StorageAdapter,
} from "../AutomatedBreakoutPaperTradingEngine";
import {
  PHASE15_LIVE_TRADING,
  PHASE15_BROKER_EXECUTION,
  PHASE15_REAL_BROKER_ORDERS,
  PHASE15_PAPER_TRADING_ONLY,
  PHASE15_FAIL_CLOSED_ON_RISK_FAILURE,
  type Phase15BreakoutSignalCandidate,
} from "../../../../lib/paper/automatedBreakoutPaperTypes";

function makeValidLifecycleCandidateInput(
  overrides: Partial<Parameters<typeof evaluateStockEligibilityForAIBreakout>[0]> = {}
): Parameters<typeof evaluateStockEligibilityForAIBreakout>[0] {
  return {
    symbol: "SUNPHARMA",
    companyName: "Sun Pharmaceutical Industries Ltd",
    exchange: "NSE",
    sector: "Healthcare",
    industry: "Pharmaceuticals",
    aiConvictionScore: 90,
    verificationStatus: "VERIFIED" as const,
    freshnessStatus: "FRESH" as const,
    missingCriticalFields: [],
    conflictingFields: [],
    currentPrice: 1865,
    marketCapCr: 420000,
    avgDailyTurnoverCr: 650,
    supportZoneLow: 1747.2,
    supportZoneHigh: 1784.2,
    consolidationLow: 1858.1,
    consolidationHigh: 1943.9,
    breakoutTriggerPrice: 1943.9,
    resistanceLevels: [2080, 2150],
    atr: 28,
    evaluatedAtIso: "2026-11-28T10:00:00.000Z",
    ...overrides,
  };
}

function makePhase15Candidate(
  overrides: Partial<Phase15BreakoutSignalCandidate> = {}
): Phase15BreakoutSignalCandidate {
  return {
    signalId: "P17-SIG-001",
    symbol: "INFY",
    companyName: "Infosys Ltd",
    exchange: "NSE",
    sector: "IT",
    strategyName: "Strategy 03 4H Pre-Breakout",
    side: "LONG",
    breakoutTriggerPrice: 1800,
    currentMarketPrice: 1815,
    executionPrice: 1815,
    confirmationTimestampIso: "2026-11-28T10:00:00.000Z",
    candleCompleted: true,
    volumeConfirmed: true,
    volumeRatio: 1.75,
    consolidationTier: "TIGHT",
    consolidationRangePct: 3.1,
    consolidationLow: 1765,
    consolidationHigh: 1800,
    supportZoneLow: 1770,
    structuralStopLoss: 1785,
    strategyTargetPrice: 1890,
    dataFreshness: "FRESH",
    dataAgeSeconds: 15,
    marketRegime: "BULLISH",
    marketCapCr: 650000,
    avgDailyTurnoverCr: 950,
    aiConvictionScore: 84,
    strategy03Priority4hScore: 91,
    breakoutSetupScore: 87,
    fundamentalResearchScore: 79,
    ...overrides,
  };
}

describe("Phase 17 — Verified Issues Fix & Scanner Reliability", () => {
  let dailyRisk: DailyRiskController;
  let safetyLock: BrokerSafetyLock;
  let paperOpsEngine: PaperTradingOperationsEngine;
  let riskEngine: CentralizedRiskManagementEngine;
  let autoEngine: AutomatedBreakoutPaperTradingEngine;

  beforeEach(() => {
    dailyRisk = new DailyRiskController(DEFAULT_NIFTY_CONFIG);
    safetyLock = new BrokerSafetyLock();
    paperOpsEngine = new PaperTradingOperationsEngine({
      riskController: dailyRisk,
      safetyLock,
      storage: new InMemoryPaperOperationsStorageAdapter(),
      startingCapitalInr: 500_000,
      autoRecoverOnInit: false,
    });
    riskEngine = new CentralizedRiskManagementEngine({
      paperEngine: paperOpsEngine,
      dailyRiskController: dailyRisk,
      safetyLock,
      storage: new InMemoryRiskStorageAdapter(),
      startingCapitalInr: 500_000,
      autoLoadOnInit: false,
    });
    autoEngine = new AutomatedBreakoutPaperTradingEngine({
      paperEngine: paperOpsEngine,
      riskEngine,
      storage: new InMemoryPhase15StorageAdapter(),
      autoPaperTradingEnabled: true,
      autoRecoverOnInit: false,
    });
  });

  it("1. Verified Fix #1 (BUG / SCANNER ISSUE): Stale market data emits both STALE_EVIDENCE and STALE_DATA blocking reasons while preserving STALE_DATA rejectionReasonCode", () => {
    const verdict = evaluateStockEligibilityForAIBreakout(
      makeValidLifecycleCandidateInput({
        freshnessStatus: "STALE",
      })
    );

    expect(verdict.eligible).toBe(false);
    expect(verdict.rejectionReasonCode).toBe("STALE_DATA");
    expect(verdict.blockingReasons).toContain(
      "STALE_EVIDENCE: data freshness is STALE"
    );
    expect(verdict.blockingReasons).toContain(
      "STALE_DATA: data freshness is STALE"
    );
  });

  it("2. Verified Fix #2 (BUG / EXECUTION ISSUE): Re-activating a setup in PAPER_TRADE_ACTIVE throws an error containing both stage violation and duplicate position protection details", async () => {
    const store = new InMemoryAIBreakoutStore();
    const lifecycleEngine = new AIBreakoutLifecycleEngine({ store });

    const confirmed = await lifecycleEngine.evaluateAndAdvanceCandidate(
      makeValidLifecycleCandidateInput({
        currentPrice: 1955,
        manualStopLoss: 1880,
        latestCandle: {
          timestampIso: "2026-11-28T09:15:00.000Z",
          open: 1930,
          high: 1960,
          low: 1925,
          close: 1955,
          volume: 850000,
          avgVolume20: 500000,
          isComplete: true,
        },
      })
    );
    expect(confirmed.setup).not.toBeNull();
    expect(confirmed.setup?.stage).toBe("BREAKOUT_CONFIRMED");

    const setupId = confirmed.setup!.setupId;
    const activated = await lifecycleEngine.activatePaperTradeForSetup({
      setupId,
      actor: "USER",
      allowWhenAutoDisabled: true,
    });
    expect(activated.trade.status).toBe("OPEN");

    await expect(
      lifecycleEngine.activatePaperTradeForSetup({
        setupId,
        actor: "USER",
        allowWhenAutoDisabled: true,
      })
    ).rejects.toThrow(
      /Duplicate paper entry blocked: Cannot activate paper trade from stage PAPER_TRADE_ACTIVE/
    );
  });

  it("3. Verified Fix #3A (SCANNER ISSUE): AutomatedBreakoutPaperTradingEngine rejects hostile market regimes (BEARISH, STRONGLY_BEARISH, HIGH_VOLATILITY, EVENT_RISK) for long breakout entries", () => {
    for (const hostileRegime of [
      "BEARISH",
      "STRONGLY_BEARISH",
      "HIGH_VOLATILITY",
      "EVENT_RISK",
    ] as const) {
      const res = autoEngine.processBreakoutSignalAutomatically(
        makePhase15Candidate({
          signalId: `P17-REGIME-${hostileRegime}`,
          symbol: `SYM_${hostileRegime}`,
          marketRegime: hostileRegime,
        }),
        "2026-11-28T10:10:00.000Z"
      );

      expect(res.executed).toBe(false);
      expect(res.stage).toBe("SIGNAL_REJECTED");
      expect(res.rejectionReason).toContain("MARKET_REGIME_BLOCK");
    }
  });

  it("4. Verified Fix #3B (SCANNER ISSUE): AutomatedBreakoutPaperTradingEngine rejects overextended entries exceeding maxAllowedRiskDistancePct (10% default) and illiquid candidates", () => {
    // 1. Overextended stop-loss distance (Entry 1000, SL 850 => 15.0% > 10.0% default max)
    const overextendedRes = autoEngine.processBreakoutSignalAutomatically(
      makePhase15Candidate({
        signalId: "P17-OVEREXTENDED-001",
        symbol: "OVEREXT",
        breakoutTriggerPrice: 980,
        currentMarketPrice: 1000,
        executionPrice: 1000,
        structuralStopLoss: 850,
        supportZoneLow: 845,
        consolidationLow: 840,
      }),
      "2026-11-28T10:12:00.000Z"
    );

    expect(overextendedRes.executed).toBe(false);
    expect(overextendedRes.stage).toBe("SIGNAL_REJECTED");
    expect(overextendedRes.rejectionReason).toContain("EXCESSIVE_RISK_DISTANCE");

    // 2. Illiquid candidate (marketCapCr < 100 or avgDailyTurnoverCr < 0.25)
    const illiquidRes = autoEngine.processBreakoutSignalAutomatically(
      makePhase15Candidate({
        signalId: "P17-ILLIQUID-001",
        symbol: "MICROCAP",
        marketCapCr: 45,
        avgDailyTurnoverCr: 0.12,
      }),
      "2026-11-28T10:13:00.000Z"
    );

    expect(illiquidRes.executed).toBe(false);
    expect(illiquidRes.stage).toBe("SIGNAL_REJECTED");
    expect(illiquidRes.rejectionReason).toContain("INSUFFICIENT_LIQUIDITY");
  });

  it("5. Verified Fix #3C (SCANNER QUALITY PRESERVATION): 4H Priority Score, Breakout Setup Score, AI Conviction Score, and Fundamental Research Score remain strictly independent on active signal records", () => {
    const res = autoEngine.processBreakoutSignalAutomatically(
      makePhase15Candidate({
        signalId: "P17-SCORES-001",
        symbol: "TCS",
        aiConvictionScore: 81,
        strategy03Priority4hScore: 93,
        breakoutSetupScore: 88,
        fundamentalResearchScore: 76,
      }),
      "2026-11-28T10:01:00.000Z"
    );

    expect(res.executed).toBe(true);
    expect(res.signalRecord.aiConvictionScore).toBe(81);
    expect(res.signalRecord.strategy03Priority4hScore).toBe(93);
    expect(res.signalRecord.breakoutSetupScore).toBe(88);
    expect(res.signalRecord.fundamentalResearchScore).toBe(76);
    expect(
      new Set([
        res.signalRecord.aiConvictionScore,
        res.signalRecord.strategy03Priority4hScore,
        res.signalRecord.breakoutSetupScore,
        res.signalRecord.fundamentalResearchScore,
      ]).size
    ).toBe(4);
  });

  it("6. Verified Fix #4 (EXECUTION / RISK ISSUE): Daily trade count stays synchronized across external DailyRiskController closed trades and PaperTradingOperationsEngine open trades", () => {
    // 1 trade already closed earlier today in DailyRiskController
    dailyRisk.recordTradeClosed(200);
    expect(dailyRisk.getState().tradesCountToday).toBe(1);

    // Open 2 new paper trades in PaperTradingOperationsEngine (total effective trades today = 1 closed + 2 open = 3)
    const pos1 = paperOpsEngine.executePaperSignalEntry({
      signalId: "P17-SYNC-1",
      symbol: "HDFCBANK",
      strategy: "AI Breakout 4H",
      side: "LONG",
      entryPrice: 1600,
      stopLossPrice: 1580,
      targetPrice: 1650,
      quantity: 10,
      signalTimestampIso: "2026-11-28T10:20:00.000Z",
    });
    expect(pos1.status).toBe("OPEN");

    const pos2 = paperOpsEngine.executePaperSignalEntry({
      signalId: "P17-SYNC-2",
      symbol: "ICICIBANK",
      strategy: "AI Breakout 4H",
      side: "LONG",
      entryPrice: 1250,
      stopLossPrice: 1230,
      targetPrice: 1300,
      quantity: 10,
      signalTimestampIso: "2026-11-28T10:21:00.000Z",
    });
    expect(pos2.status).toBe("OPEN");

    // Overview must report daily trade lock now reached (1 external closed + 2 open = 3 >= maxTradesPerDay 3)
    const overview = paperOpsEngine.getAccountOverview();
    expect(overview.dailyRisk.isTradeLocked).toBe(true);
    expect(overview.dailyRisk.lockReason).toContain(
      "Maximum trades per day (3) reached"
    );

    // Attempting a 4th trade today must be blocked by maxTradesPerDay
    expect(() =>
      paperOpsEngine.executePaperSignalEntry({
        signalId: "P17-SYNC-3",
        symbol: "SBIN",
        strategy: "AI Breakout 4H",
        side: "LONG",
        entryPrice: 820,
        stopLossPrice: 805,
        targetPrice: 860,
        quantity: 10,
        signalTimestampIso: "2026-11-28T10:22:00.000Z",
      })
    ).toThrow(/Maximum trades per day \(3\) reached/);
  });

  it("7. End-to-End Paper Trading Reliability & Safety Invariants: No duplicate entries, mandatory SL, 1:2 R:R fallback target, automatic SL/Target exit, and Kill Switch enforcement", () => {
    expect(PHASE15_LIVE_TRADING).toBe(false);
    expect(PHASE15_BROKER_EXECUTION).toBe(false);
    expect(PHASE15_REAL_BROKER_ORDERS).toBe(0);
    expect(PHASE15_PAPER_TRADING_ONLY).toBe(true);
    expect(PHASE15_FAIL_CLOSED_ON_RISK_FAILURE).toBe(true);

    // Entry without explicit strategyTargetPrice falls back to 1:2 R:R target
    const entryRes = autoEngine.processBreakoutSignalAutomatically(
      makePhase15Candidate({
        signalId: "P17-E2E-001",
        symbol: "LT",
        sector: "INFRA",
        breakoutTriggerPrice: 3580,
        currentMarketPrice: 3600,
        executionPrice: 3600,
        confirmationTimestampIso: "2026-11-28T10:30:00.000Z",
        structuralStopLoss: 3550, // Risk = 50/share
        strategyTargetPrice: null, // Should auto-calculate 3600 + 2*50 = 3700
      }),
      "2026-11-28T10:30:05.000Z"
    );

    expect(entryRes.executed).toBe(true);
    expect(entryRes.openPosition).not.toBeNull();
    expect(entryRes.openPosition!.stopLossPrice).toBe(3550);
    expect(entryRes.openPosition!.targetPrice).toBe(3700);
    expect(entryRes.openPosition!.targetSource).toBe(
      "DEFAULT_1_TO_2_RISK_REWARD"
    );

    // Duplicate signal ID is rejected
    const dupRes = autoEngine.processBreakoutSignalAutomatically(
      makePhase15Candidate({
        signalId: "P17-E2E-001",
        symbol: "LT",
        confirmationTimestampIso: "2026-11-28T10:30:00.000Z",
      }),
      "2026-11-28T10:31:00.000Z"
    );
    expect(dupRes.executed).toBe(false);
    expect(dupRes.rejectionReason).toContain("DUPLICATE_SIGNAL_REJECTED");

    // Price tick hitting Target (3705 >= 3700) closes position and finalizes realized P&L
    const tickRes = autoEngine.monitorPositionMarketUpdate({
      symbol: "LT",
      price: 3705,
      candle: {
        timestampIso: "2026-11-28T10:35:00.000Z",
        open: 3695,
        high: 3708,
        low: 3690,
        close: 3705,
        isComplete: true,
      },
      referenceNowIso: "2026-11-28T10:35:00.000Z",
    });

    expect(tickRes.newlyClosedJournals.length).toBe(1);
    expect(tickRes.newlyClosedJournals[0].exitReason).toBe("TARGET_HIT");
    expect(tickRes.newlyClosedJournals[0].realizedPnlInr).toBeGreaterThan(0);

    // Kill Switch activation blocks any further automated entries
    autoEngine.triggerEmergencyKillSwitch({
      reason: "Phase 17 safety verification test",
      liquidateOpenPositions: false,
      nowIso: "2026-11-28T10:36:00.000Z",
    });

    const postKillRes = autoEngine.processBreakoutSignalAutomatically(
      makePhase15Candidate({
        signalId: "P17-E2E-002",
        symbol: "MARUTI",
        sector: "AUTO",
        confirmationTimestampIso: "2026-11-28T10:36:50.000Z",
      }),
      "2026-11-28T10:37:00.000Z"
    );
    expect(postKillRes.executed).toBe(false);
    expect(postKillRes.stage).toBe("SIGNAL_REJECTED");
  });
});
