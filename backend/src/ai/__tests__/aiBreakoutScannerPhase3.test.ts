import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    prefetch: vi.fn(),
    back: vi.fn(),
  }),
  usePathname: () => "/ai-breakout-scanner",
}));

vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    ...rest
  }: {
    href: string;
    children: React.ReactNode;
    [key: string]: unknown;
  }) => React.createElement("a", { href, ...rest }, children),
}));

vi.mock("../../../../lib/ai/aiCommandCenterApi", () => ({
  buildAiContext: vi.fn(),
  getMarketUniverse: vi.fn(),
  getTop5DiscoveryHistory: vi.fn(),
  runTop5Discovery: vi.fn(),
}));

import {
  AIBreakoutLifecycleEngine,
  AI_BREAKOUT_AUTO_PAPER_ENABLED_DEFAULT,
  AI_BREAKOUT_PAPER_IDENTITY_LABEL,
  InMemoryAIBreakoutStore,
  calculateAITargetPrice,
  evaluateStockEligibilityForAIBreakout,
} from "../breakout/AIBreakoutLifecycleEngine";
import {
  buildAIBreakoutStockRecords,
  buildUnifiedAIBreakoutPipelineRows,
  filterBreakoutWatch,
  filterConfirmedBreakouts,
  filterConviction85Plus,
  filterPipelineRowsByStage,
} from "../../../../lib/ai/aiBreakoutScannerHelpers";
import {
  AI_BREAKOUT_AUTO_PAPER_ENABLED,
  mapBackendStateToPaperLedger,
} from "../../../../lib/ai/aiBreakoutPaperStore";
import { AIBreakoutPaperTradingPanel } from "../../../../components/ai/breakout-scanner/AIBreakoutPaperTradingPanel";
import { AIBreakoutActiveTradesSection } from "../../../../components/ai/breakout-scanner/AIBreakoutActiveTradesSection";
import { BrokerSafetyLock } from "../../indian/security/BrokerSafetyLock";
import { dailyRiskController } from "../../indian/risk/DailyRiskController";

function makeValidCandidateInput(overrides: Partial<Parameters<typeof evaluateStockEligibilityForAIBreakout>[0]> = {}) {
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
    evaluatedAtIso: "2026-11-25T10:00:00.000Z",
    ...overrides,
  };
}

describe("Phase 3 — AI Breakout Automated Setup Lifecycle & Paper-Trading Engine", () => {
  it("1. 84 conviction cannot qualify", async () => {
    const store = new InMemoryAIBreakoutStore();
    const engine = new AIBreakoutLifecycleEngine({ store });

    const res = await engine.evaluateAndAdvanceCandidate(
      makeValidCandidateInput({ aiConvictionScore: 84 })
    );
    expect(res.eligible).toBe(false);
    expect(res.verdict.blockingReasons.some((r) => r.includes("CONVICTION_BELOW_85"))).toBe(true);
    expect(res.setup).toBeNull();
  });

  it("2. 85 conviction qualifies if evidence is valid", async () => {
    const store = new InMemoryAIBreakoutStore();
    const engine = new AIBreakoutLifecycleEngine({ store });

    const res = await engine.evaluateAndAdvanceCandidate(
      makeValidCandidateInput({
        aiConvictionScore: 85,
        consolidationLow: null,
        consolidationHigh: null,
      })
    );
    expect(res.eligible).toBe(true);
    expect(res.setup).not.toBeNull();
    expect(res.setup?.stage).toBe("QUALIFIED");
    expect(res.setup?.aiConvictionScore).toBe(85);
  });

  it("3. Missing, stale, or conflicting evidence blocks setup", async () => {
    const store = new InMemoryAIBreakoutStore();
    const engine = new AIBreakoutLifecycleEngine({ store });

    const staleRes = await engine.evaluateAndAdvanceCandidate(
      makeValidCandidateInput({ freshnessStatus: "STALE" })
    );
    expect(staleRes.eligible).toBe(false);
    expect(staleRes.verdict.blockingReasons).toContain("STALE_EVIDENCE: data freshness is STALE");

    const missingRes = await engine.evaluateAndAdvanceCandidate(
      makeValidCandidateInput({ missingCriticalFields: ["Revenue", "OperatingCashFlow"] })
    );
    expect(missingRes.eligible).toBe(false);
    expect(
      missingRes.verdict.blockingReasons.some((r) => r.includes("MISSING_CRITICAL_DATA"))
    ).toBe(true);

    const conflictRes = await engine.evaluateAndAdvanceCandidate(
      makeValidCandidateInput({ conflictingFields: ["DebtToEquityMismatch"] })
    );
    expect(conflictRes.eligible).toBe(false);
    expect(
      conflictRes.verdict.blockingReasons.some((r) => r.includes("CONFLICTING_DATA"))
    ).toBe(true);
  });

  it("4. Setup state progresses step-by-step (QUALIFIED -> SETUP_FORMING -> BREAKOUT_WATCH -> BREAKOUT_CONFIRMED) and never jumps directly to PAPER_TRADE_ACTIVE", async () => {
    const store = new InMemoryAIBreakoutStore();
    const engine = new AIBreakoutLifecycleEngine({ store });

    // Step A: QUALIFIED (no consolidation box yet, only support zone)
    const stepA = await engine.evaluateAndAdvanceCandidate(
      makeValidCandidateInput({
        currentPrice: 1800,
        consolidationLow: null,
        consolidationHigh: null,
        breakoutTriggerPrice: 1943.9,
      })
    );
    expect(stepA.setup?.stage).toBe("QUALIFIED");

    // Cannot activate paper trade directly from QUALIFIED
    await expect(
      engine.activatePaperTradeForSetup({
        setupId: stepA.setup!.setupId,
        manualStopLoss: 1750,
        actor: "TEST",
        allowWhenAutoDisabled: true,
      })
    ).rejects.toThrow(/Cannot activate paper trade from stage QUALIFIED/);

    // Step B: SETUP_FORMING (consolidation box present, price > 4% away from trigger)
    const stepB = await engine.evaluateAndAdvanceCandidate(
      makeValidCandidateInput({
        currentPrice: 1850,
        consolidationLow: 1840,
        consolidationHigh: 1943.9,
        breakoutTriggerPrice: 1943.9,
      })
    );
    expect(stepB.setup?.stage).toBe("SETUP_FORMING");

    // Step C: BREAKOUT_WATCH (price moves within 4% of trigger 1943.9 -> 1915 is ~1.5% away)
    const stepC = await engine.evaluateAndAdvanceCandidate(
      makeValidCandidateInput({
        currentPrice: 1915,
        consolidationLow: 1840,
        consolidationHigh: 1943.9,
        breakoutTriggerPrice: 1943.9,
      })
    );
    expect(stepC.setup?.stage).toBe("BREAKOUT_WATCH");

    const state = await engine.getFullPipelineState();
    const transitions = state.transitions.filter((t) => t.symbol === "SUNPHARMA");
    expect(transitions.map((t) => t.toStage)).toEqual([
      "BREAKOUT_WATCH",
      "SETUP_FORMING",
      "QUALIFIED",
    ]);
  });

  it("5. Incomplete candle cannot confirm breakout", async () => {
    const store = new InMemoryAIBreakoutStore();
    const engine = new AIBreakoutLifecycleEngine({ store });

    const res = await engine.evaluateAndAdvanceCandidate(
      makeValidCandidateInput({
        currentPrice: 1955,
        consolidationLow: 1858.1,
        consolidationHigh: 1943.9,
        breakoutTriggerPrice: 1943.9,
        latestCandle: {
          timestampIso: "2026-11-25T11:15:00.000Z",
          open: 1930,
          high: 1960,
          low: 1925,
          close: 1955,
          volume: 950000,
          avgVolume20: 500000,
          isComplete: false, // INCOMPLETE CANDLE
        },
      })
    );

    expect(res.setup?.stage).toBe("BREAKOUT_WATCH");
    expect(res.setup?.breakoutConfirmed).toBe(false);
    const state = await engine.getFullPipelineState();
    expect(
      state.auditLogs.some(
        (a) => a.eventType === "BREAKOUT_CONFIRMATION_BLOCKED_INCOMPLETE_CANDLE"
      )
    ).toBe(true);
  });

  it("6. Completed candle can confirm breakout when volume filter passes", async () => {
    const store = new InMemoryAIBreakoutStore();
    const engine = new AIBreakoutLifecycleEngine({ store });

    const res = await engine.evaluateAndAdvanceCandidate(
      makeValidCandidateInput({
        currentPrice: 1955,
        consolidationLow: 1858.1,
        consolidationHigh: 1943.9,
        breakoutTriggerPrice: 1943.9,
        latestCandle: {
          timestampIso: "2026-11-25T13:15:00.000Z",
          open: 1930,
          high: 1960,
          low: 1925,
          close: 1955,
          volume: 850000,
          avgVolume20: 500000, // 1.7x RVOL >= 1.2x
          isComplete: true,
        },
      })
    );

    expect(res.setup?.stage).toBe("BREAKOUT_CONFIRMED");
    expect(res.setup?.breakoutConfirmed).toBe(true);
    expect(res.setup?.confirmationCandleCompleted).toBe(true);
    expect(res.setup?.volumeConfirmed).toBe(true);
    expect(res.setup?.entryPrice).toBe(1955);
  });

  it("7. Volume filter is enforced (low volume blocks breakout confirmation)", async () => {
    const store = new InMemoryAIBreakoutStore();
    const engine = new AIBreakoutLifecycleEngine({ store });

    const res = await engine.evaluateAndAdvanceCandidate(
      makeValidCandidateInput({
        currentPrice: 1955,
        consolidationLow: 1858.1,
        consolidationHigh: 1943.9,
        breakoutTriggerPrice: 1943.9,
        latestCandle: {
          timestampIso: "2026-11-25T13:15:00.000Z",
          open: 1930,
          high: 1960,
          low: 1925,
          close: 1955,
          volume: 400000,
          avgVolume20: 500000, // 0.8x RVOL < 1.2x threshold
          isComplete: true,
        },
      })
    );

    expect(res.setup?.stage).toBe("BREAKOUT_WATCH");
    expect(res.setup?.breakoutConfirmed).toBe(false);
    expect(res.setup?.volumeConfirmed).toBe(false);
    const state = await engine.getFullPipelineState();
    expect(
      state.auditLogs.some(
        (a) => a.eventType === "BREAKOUT_CONFIRMATION_BLOCKED_LOW_VOLUME"
      )
    ).toBe(true);
  });

  it("8. Invalid breakout / breach below invalidation level moves setup to SETUP_INVALIDATED", async () => {
    const store = new InMemoryAIBreakoutStore();
    const engine = new AIBreakoutLifecycleEngine({ store });

    await engine.evaluateAndAdvanceCandidate(
      makeValidCandidateInput({
        currentPrice: 1915,
        supportZoneLow: 1747.2,
      })
    );

    // Next candle closes below supportZoneLow (1747.2)
    const inv = await engine.evaluateAndAdvanceCandidate(
      makeValidCandidateInput({
        currentPrice: 1735,
        supportZoneLow: 1747.2,
        latestCandle: {
          timestampIso: "2026-11-25T15:15:00.000Z",
          open: 1760,
          high: 1765,
          low: 1730,
          close: 1735,
          volume: 900000,
          avgVolume20: 500000,
          isComplete: true,
        },
      })
    );

    expect(inv.setup?.stage).toBe("SETUP_INVALIDATED");
    expect(inv.setup?.invalidationReason).toContain("breached structural invalidation level");
  });

  it("9. Duplicate setup prevented (same symbol updates in place without duplicate rows)", async () => {
    const store = new InMemoryAIBreakoutStore();
    const engine = new AIBreakoutLifecycleEngine({ store });

    await engine.evaluateAndAdvanceCandidate(makeValidCandidateInput({ currentPrice: 1860 }));
    await engine.evaluateAndAdvanceCandidate(makeValidCandidateInput({ currentPrice: 1920 }));
    await engine.evaluateAndAdvanceCandidate(
      makeValidCandidateInput({
        currentPrice: 1955,
        latestCandle: {
          timestampIso: "2026-11-25T13:15:00.000Z",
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

    const state = await engine.getFullPipelineState();
    const sunSetups = state.setups.filter((s) => s.symbol === "SUNPHARMA");
    expect(sunSetups).toHaveLength(1);
    expect(sunSetups[0].stage).toBe("BREAKOUT_CONFIRMED");

    const pipelineRows = buildUnifiedAIBreakoutPipelineRows({
      stockRecords: [],
      persistedSetups: state.setups,
      persistedTrades: state.trades,
    });
    expect(pipelineRows.filter((r) => r.symbol === "SUNPHARMA")).toHaveLength(1);
  });

  it("10. Missing manual SL blocks activation (remains pending approval in BREAKOUT_CONFIRMED)", async () => {
    const store = new InMemoryAIBreakoutStore();
    const engine = new AIBreakoutLifecycleEngine({ store });

    const confirmed = await engine.evaluateAndAdvanceCandidate(
      makeValidCandidateInput({
        currentPrice: 1955,
        manualStopLoss: null,
        latestCandle: {
          timestampIso: "2026-11-25T13:15:00.000Z",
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

    expect(confirmed.setup?.stage).toBe("BREAKOUT_CONFIRMED");
    expect(confirmed.paperTrade).toBeNull();

    // Attempting to activate paper trade without setting manual SL must throw
    await expect(
      engine.activatePaperTradeForSetup({
        setupId: confirmed.setup!.setupId,
        actor: "USER",
        allowWhenAutoDisabled: true,
      })
    ).rejects.toThrow(/Manual Stop Loss is missing/);
  });

  it("11. Duplicate paper entry prevented, paper trade removes stock from active setup watchlists, and paper position appears in Active Trades", async () => {
    const store = new InMemoryAIBreakoutStore();
    const engine = new AIBreakoutLifecycleEngine({ store });

    const confirmed = await engine.evaluateAndAdvanceCandidate(
      makeValidCandidateInput({
        currentPrice: 1955,
        manualStopLoss: 1880,
        latestCandle: {
          timestampIso: "2026-11-25T13:15:00.000Z",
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

    const activated = await engine.activatePaperTradeForSetup({
      setupId: confirmed.setup!.setupId,
      actor: "USER",
      allowWhenAutoDisabled: true,
    });

    expect(activated.trade.label).toBe(AI_BREAKOUT_PAPER_IDENTITY_LABEL);
    expect(activated.trade.status).toBe("OPEN");
    expect(activated.setup.stage).toBe("PAPER_TRADE_ACTIVE");
    expect(activated.setup.removedFromWatchlist).toBe(true);

    // Duplicate paper activation for same symbol is blocked
    await expect(
      engine.activatePaperTradeForSetup({
        setupId: confirmed.setup!.setupId,
        actor: "USER",
        allowWhenAutoDisabled: true,
      })
    ).rejects.toThrow(/Cannot activate paper trade from stage PAPER_TRADE_ACTIVE/);

    // Evaluating the same symbol again while open paper trade exists rejects duplicate setup/trade
    const reEval = await engine.evaluateAndAdvanceCandidate(
      makeValidCandidateInput({ currentPrice: 1960 })
    );
    expect(reEval.eligible).toBe(false);
    expect(
      reEval.verdict.blockingReasons.some((r) => r.includes("DUPLICATE_ACTIVE_POSITION"))
    ).toBe(true);

    const state = await engine.getFullPipelineState();
    const pipelineRows = buildUnifiedAIBreakoutPipelineRows({
      stockRecords: [],
      persistedSetups: state.setups,
      persistedTrades: state.trades,
    });

    // Removed from Setup Forming, Breakout Watch, and Breakout Confirmed watchlists
    expect(filterPipelineRowsByStage(pipelineRows, "SETUP_FORMING")).toHaveLength(0);
    expect(filterPipelineRowsByStage(pipelineRows, "BREAKOUT_WATCH")).toHaveLength(0);
    expect(filterPipelineRowsByStage(pipelineRows, "BREAKOUT_CONFIRMED")).toHaveLength(0);
    // Present in Paper Trade Active
    expect(filterPipelineRowsByStage(pipelineRows, "PAPER_TRADE_ACTIVE")).toHaveLength(1);

    // Also excluded from legacy watchlists in aiBreakoutScannerHelpers
    const stockRecords = buildAIBreakoutStockRecords({
      latestScan: null,
      universeItems: [],
      reportsBySymbol: {},
      persistedSetups: state.setups,
      persistedTrades: state.trades,
    });
    expect(filterBreakoutWatch(stockRecords)).toHaveLength(0);
    expect(filterConfirmedBreakouts(stockRecords)).toHaveLength(0);
    expect(filterConviction85Plus(stockRecords)).toHaveLength(0);

    // Active Trades UI renders AI BREAKOUT PAPER position with Edit SL and Close Trade controls
    const ledger = mapBackendStateToPaperLedger(state);
    expect(ledger.openPositions).toHaveLength(1);
    expect(ledger.openPositions[0].label).toBe("AI BREAKOUT PAPER");

    const panelHtml = renderToStaticMarkup(
      React.createElement(AIBreakoutPaperTradingPanel, { ledger })
    );
    expect(panelHtml).toContain("AI BREAKOUT PAPER");
    expect(panelHtml).toContain("SUNPHARMA");
    expect(panelHtml).toContain("Edit SL");
    expect(panelHtml).toContain("Close Trade");

    const activeSectionHtml = renderToStaticMarkup(
      React.createElement(AIBreakoutActiveTradesSection)
    );
    expect(activeSectionHtml).toContain("AI Breakout Paper Positions in Active Trades");
  });

  it("12. User SL modification validates LONG direction, updates risk amount/%, and records full SL history", async () => {
    const store = new InMemoryAIBreakoutStore();
    const engine = new AIBreakoutLifecycleEngine({ store });

    const confirmed = await engine.evaluateAndAdvanceCandidate(
      makeValidCandidateInput({
        currentPrice: 1955,
        manualStopLoss: 1880,
        latestCandle: {
          timestampIso: "2026-11-25T13:15:00.000Z",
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

    const { trade } = await engine.activatePaperTradeForSetup({
      setupId: confirmed.setup!.setupId,
      actor: "USER",
      allowWhenAutoDisabled: true,
    });

    // Reject SL >= entryPrice for LONG position
    await expect(
      engine.updateActiveTradeManualStopLoss({
        tradeId: trade.tradeId,
        newStopLoss: 1960,
        actor: "USER",
      })
    ).rejects.toThrow(/must be strictly below Entry Price/);

    // Reject moving SL farther away without explicitUserWidenConfirmed
    await expect(
      engine.updateActiveTradeManualStopLoss({
        tradeId: trade.tradeId,
        newStopLoss: 1850,
        actor: "USER",
        explicitUserWidenConfirmed: false,
      })
    ).rejects.toThrow(/cannot be moved farther away/);

    // Valid tighten SL from 1880 to 1910
    const updated = await engine.updateActiveTradeManualStopLoss({
      tradeId: trade.tradeId,
      newStopLoss: 1910,
      actor: "USER",
      reason: "Tightened SL below 4H higher low",
    });

    expect(updated.trade.manualStopLoss).toBe(1910);
    expect(updated.trade.riskAmountInr).toBe((1955 - 1910) * updated.trade.quantity);
    expect(updated.slChange.previousSl).toBe(1880);
    expect(updated.slChange.newSl).toBe(1910);

    // Market price moves up — engine NEVER overrides user manual SL automatically
    const afterTick = await engine.evaluateMarketUpdateForActiveTrade({
      tradeId: trade.tradeId,
      currentPrice: 2010,
    });
    expect(afterTick.manualStopLoss).toBe(1910);
  });

  it("13. AI TP is calculated from real structure and recalculations record old vs new target and rationale", async () => {
    const tp = calculateAITargetPrice({
      entryPrice: 1955,
      stopLossPrice: 1880,
      consolidationLow: 1858.1,
      consolidationHigh: 1943.9,
      supportZoneLow: 1747.2,
      resistanceLevels: [2120],
      atr: 30,
      minRiskRewardRatio: 1.8,
    });

    expect(tp.targetPrice).toBeGreaterThan(1955);
    expect(tp.riskRewardRatio).toBeGreaterThanOrEqual(1.8);
    expect(tp.targetRationale).toContain("Consolidation range measured-move projection");
    expect(tp.targetConfidence).toBe("HIGH");

    // Verify recalculation audit trail on active trade
    const store = new InMemoryAIBreakoutStore();
    const engine = new AIBreakoutLifecycleEngine({ store });
    const confirmed = await engine.evaluateAndAdvanceCandidate(
      makeValidCandidateInput({
        currentPrice: 1955,
        manualStopLoss: 1880,
        latestCandle: {
          timestampIso: "2026-11-25T13:15:00.000Z",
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
    const { trade } = await engine.activatePaperTradeForSetup({
      setupId: confirmed.setup!.setupId,
      actor: "USER",
      allowWhenAutoDisabled: true,
    });
    const oldTp = trade.aiTargetPrice;

    const recalc = await engine.recalculateAITargetForTrade({
      tradeId: trade.tradeId,
      resistanceLevels: [2250],
      atr: 45,
      reasonForRecalculation: "Expanded 4H ATR and higher resistance band",
    });

    expect(recalc.tpChange).not.toBeNull();
    expect(recalc.tpChange?.previousTp).toBe(oldTp);
    expect(recalc.tpChange?.newTp).toBe(recalc.trade.aiTargetPrice);
    expect(recalc.tpChange?.rationale).toContain("Expanded 4H ATR");
  });

  it("14. Target hit closes paper trade correctly into TARGET_HIT and Closed Paper Trades", async () => {
    const store = new InMemoryAIBreakoutStore();
    const engine = new AIBreakoutLifecycleEngine({ store });

    const confirmed = await engine.evaluateAndAdvanceCandidate(
      makeValidCandidateInput({
        currentPrice: 1955,
        manualStopLoss: 1880,
        latestCandle: {
          timestampIso: "2026-11-25T13:15:00.000Z",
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
    const { trade } = await engine.activatePaperTradeForSetup({
      setupId: confirmed.setup!.setupId,
      actor: "USER",
      allowWhenAutoDisabled: true,
    });

    const closed = await engine.evaluateMarketUpdateForActiveTrade({
      tradeId: trade.tradeId,
      candle: {
        timestampIso: "2026-11-26T09:15:00.000Z",
        open: 2050,
        high: trade.aiTargetPrice + 10,
        low: 2040,
        close: trade.aiTargetPrice + 5,
      },
    });

    expect(closed.status).toBe("CLOSED");
    expect(closed.lifecycleOutcome).toBe("TARGET_HIT");
    expect(closed.exitPrice).toBe(trade.aiTargetPrice);
    expect(closed.realizedPnlInr).toBeGreaterThan(0);
    expect(closed.exitReason).toContain("AI Target Price");

    const state = await engine.getFullPipelineState();
    expect(state.setups[0].stage).toBe("TARGET_HIT");
  });

  it("15. SL hit closes paper trade correctly into STOP_LOSS_HIT and Closed Paper Trades", async () => {
    const store = new InMemoryAIBreakoutStore();
    const engine = new AIBreakoutLifecycleEngine({ store });

    const confirmed = await engine.evaluateAndAdvanceCandidate(
      makeValidCandidateInput({
        currentPrice: 1955,
        manualStopLoss: 1880,
        latestCandle: {
          timestampIso: "2026-11-25T13:15:00.000Z",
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
    const { trade } = await engine.activatePaperTradeForSetup({
      setupId: confirmed.setup!.setupId,
      actor: "USER",
      allowWhenAutoDisabled: true,
    });

    const closed = await engine.evaluateMarketUpdateForActiveTrade({
      tradeId: trade.tradeId,
      candle: {
        timestampIso: "2026-11-26T09:15:00.000Z",
        open: 1900,
        high: 1905,
        low: 1875, // Breaches manual SL 1880
        close: 1878,
      },
    });

    expect(closed.status).toBe("CLOSED");
    expect(closed.lifecycleOutcome).toBe("STOP_LOSS_HIT");
    expect(closed.exitPrice).toBe(1880);
    expect(closed.realizedPnlInr).toBeLessThan(0);
    expect(closed.exitReason).toContain("Manual Stop Loss");

    const state = await engine.getFullPipelineState();
    expect(state.setups[0].stage).toBe("STOP_LOSS_HIT");
  });

  it("16. Server restart recovery restores state and does not create duplicate positions", async () => {
    const store = new InMemoryAIBreakoutStore();
    const engine1 = new AIBreakoutLifecycleEngine({ store });

    const confirmed = await engine1.evaluateAndAdvanceCandidate(
      makeValidCandidateInput({
        currentPrice: 1955,
        manualStopLoss: 1880,
        latestCandle: {
          timestampIso: "2026-11-25T13:15:00.000Z",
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
    await engine1.activatePaperTradeForSetup({
      setupId: confirmed.setup!.setupId,
      actor: "USER",
      allowWhenAutoDisabled: true,
    });

    // Simulate server restart by instantiating a new engine instance against the same durable store
    const engine2 = new AIBreakoutLifecycleEngine({ store });
    const recovery = await engine2.recoverStateOnRestart();

    expect(recovery.recoveredSetupsCount).toBe(1);
    expect(recovery.recoveredOpenTradesCount).toBe(1);

    // Re-evaluating the same candidate after restart must not create duplicate trade or setup
    const postRestartEval = await engine2.evaluateAndAdvanceCandidate(
      makeValidCandidateInput({ currentPrice: 1965 })
    );
    expect(postRestartEval.eligible).toBe(false);

    const stateAfterRestart = await engine2.getFullPipelineState();
    expect(stateAfterRestart.trades.filter((t) => t.status === "OPEN")).toHaveLength(1);
    expect(stateAfterRestart.setups).toHaveLength(1);
  });

  it("17. Live broker order submission remains impossible & existing strategies/risk controllers remain unaffected", async () => {
    expect(AI_BREAKOUT_AUTO_PAPER_ENABLED_DEFAULT).toBe(false);
    expect(AI_BREAKOUT_AUTO_PAPER_ENABLED).toBe(false);

    const store = new InMemoryAIBreakoutStore();
    const engine = new AIBreakoutLifecycleEngine({ store });
    const state = await engine.getFullPipelineState();

    expect(state.config.autoPaperEnabled).toBe(false);
    expect(state.config.approvalLocked).toBe(true);
    expect(state.config.liveTradingEnabled).toBe(false);
    expect(state.config.brokerExecutionEnabled).toBe(false);

    // Attempting to enable paper automation without unlockApproval and paperOnlyConfirmation is rejected
    await expect(
      engine.setPaperAutomationConfig({
        autoPaperEnabled: true,
        unlockApproval: false,
        paperOnlyConfirmation: false,
        actor: "TEST",
      })
    ).rejects.toThrow(/requires explicit approval unlock and paper-only confirmation/);

    // Verify BrokerSafetyLock and DailyRiskController are completely untouched and fail-closed
    const safetyLock = new BrokerSafetyLock();
    expect(safetyLock.isLiveTrading()).toBe(false);
    expect(safetyLock.isBrokerExecutionEnabled()).toBe(false);
    expect(() => safetyLock.assertBrokerExecutionAllowed("placeOrder")).toThrow();

    const riskStateBefore = dailyRiskController.getState();
    expect(riskStateBefore.dailyPnl).toBe(0);
    expect(riskStateBefore.tradesCountToday).toBe(0);
  });
});
