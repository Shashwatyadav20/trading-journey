import { describe, expect, it } from "vitest";
import {
  AutomatedBreakoutPaperTradingEngine,
  InMemoryPhase15StorageAdapter,
} from "../AutomatedBreakoutPaperTradingEngine";
import { PaperTradingOperationsEngine } from "../PaperTradingOperationsEngine";
import { CentralizedRiskManagementEngine } from "../../risk/CentralizedRiskManagementEngine";
import {
  SUPPORT_TOUCH_MAX_TOTAL_CAPITAL_INR,
  SUPPORT_TOUCH_MAX_TRANCHES,
  SUPPORT_TOUCH_TRANCHE1_CAPITAL_INR,
  type Phase15BreakoutSignalCandidate,
} from "../../../../lib/paper/automatedBreakoutPaperTypes";

function createIsolatedPaperEngine() {
  const paperOps = new PaperTradingOperationsEngine({
    autoRecoverOnInit: false,
    storage: { loadSnapshot: () => null, saveSnapshot: () => undefined } as never,
    startingCapitalInr: 1_000_000,
  });
  const riskEngine = new CentralizedRiskManagementEngine({
    paperEngine: paperOps,
    autoLoadOnInit: false,
    storage: { loadState: () => null, saveState: () => undefined } as never,
  });
  const memStorage = new InMemoryPhase15StorageAdapter() as InMemoryPhase15StorageAdapter & {
    createPaperTradeAtomic?: (p: { tradeId: string }) => Promise<{
      ok: boolean;
      tradeId: string;
      duplicateSignal: boolean;
    }>;
    closePaperTradeAtomic?: () => Promise<{ ok: boolean }>;
  };
  memStorage.createPaperTradeAtomic = async (p: { tradeId: string }) => ({
    ok: true,
    tradeId: p.tradeId,
    duplicateSignal: false,
  });
  memStorage.closePaperTradeAtomic = async () => ({ ok: true });
  const engine = new AutomatedBreakoutPaperTradingEngine({
    paperEngine: paperOps,
    riskEngine,
    autoPaperTradingEnabled: true,
    entriesPaused: false,
    storage: memStorage,
    autoRecoverOnInit: false,
  });
  return { engine, paperOps };
}

function makeSupportCandidate(
  overrides: Partial<Phase15BreakoutSignalCandidate> = {}
): Phase15BreakoutSignalCandidate {
  const nowIso = "2026-12-21T06:00:00.000Z";
  return {
    signalId: "P20-SUP-user-1-COALINDIA-2026-12-21-400",
    ownerUserId: "user-1",
    symbol: "COALINDIA",
    companyName: "Coal India Ltd",
    exchange: "NSE",
    sector: "ENERGY",
    strategyName: "FUNDAMENTAL_RANGE_BOX_SUPPORT_TOUCH",
    entryKind: "SUPPORT_TOUCH",
    skipVolumeValidation: true,
    initialCapitalAllocationInr: SUPPORT_TOUCH_TRANCHE1_CAPITAL_INR,
    maxTotalCapitalAllocationInr: SUPPORT_TOUCH_MAX_TOTAL_CAPITAL_INR,
    manualSlOnly: true,
    side: "LONG",
    breakoutTriggerPrice: 400,
    currentMarketPrice: 400,
    executionPrice: 400,
    entryPriceSource: "SUPPORT_TOUCH_LIVE_QUOTE",
    confirmationTimestampIso: nowIso,
    quoteTimestampIso: nowIso,
    dataTimestampIso: nowIso,
    candleCompleted: true,
    volumeConfirmed: false,
    volumeRatio: null,
    consolidationTier: "MEDIUM_CLEAN",
    consolidationLow: 400,
    consolidationHigh: 440,
    supportZoneLow: 400,
    structuralStopLoss: 392,
    strategyTargetPrice: 440,
    dataFreshness: "FRESH",
    dataAgeSeconds: 10,
    ...overrides,
  };
}

describe("Phase 26.2.150 — SUPPORT_TOUCH 3-Tranche ₹50,000 Scaling, Manual SL & Resistance TP", () => {
  it("1–5. executes Tranche 1 (₹30k), Tranche 2 (-1%, +₹10k once), Tranche 3 (-1%, +₹10k once, ₹50k cap), ignores auto-SL, allows manual SL edit, and auto-exits at Resistance TP", async () => {
    const { engine } = createIsolatedPaperEngine();
    const t0 = "2026-12-21T06:00:00.000Z";

    // Tranche 1: ₹30,000 @ ₹400 = 75 shares, manualSlOnly=true, TP = Resistance ₹440
    const openRes = await engine.processBreakoutSignalAutomaticallyAsync(
      makeSupportCandidate(),
      t0
    );
    expect(openRes.executed, openRes.rejectionReason ?? "none").toBe(true);
    const pos1 = openRes.openPosition!;
    expect(pos1.quantity).toBe(75);
    expect(pos1.allocatedCapitalInr).toBe(30_000);
    expect(pos1.entryPrice).toBe(400);
    expect(pos1.targetPrice).toBe(440);
    expect(pos1.stopLossPrice).toBe(392);
    expect(pos1.manualSlOnly).toBe(true);
    expect(pos1.trancheCount).toBe(1);
    expect(pos1.maxTranches).toBe(SUPPORT_TOUCH_MAX_TRANCHES);
    expect(pos1.tranche1EntryPrice).toBe(400);
    expect(pos1.tranche2EntryPrice).toBeNull();
    expect(pos1.tranche3EntryPrice).toBeNull();
    expect(pos1.maxTotalCapitalCapInr).toBe(50_000);
    expect(pos1.canAverage).toBe(false);

    // Price at ₹397 (-0.75%): must NOT trigger Tranche 2
    const tickSmallDip = await engine.monitorPositionMarketUpdateAsync({
      symbol: "COALINDIA",
      price: 397,
      timestampIso: "2026-12-21T06:01:00.000Z",
      referenceNowIso: "2026-12-21T06:01:00.000Z",
    });
    expect(tickSmallDip.openPositions[0].trancheCount).toBe(1);
    expect(tickSmallDip.openPositions[0].quantity).toBe(75);

    // Tranche 2: ₹396 (-1.0% below ₹400) -> +₹10,000 budget = 25 shares (₹9,900)
    const tickT2 = await engine.monitorPositionMarketUpdateAsync({
      symbol: "COALINDIA",
      price: 396,
      timestampIso: "2026-12-21T06:02:00.000Z",
      referenceNowIso: "2026-12-21T06:02:00.000Z",
    });
    const pos2 = tickT2.openPositions[0];
    expect(tickT2.newlyClosedJournals).toHaveLength(0);
    expect(pos2.trancheCount).toBe(2);
    expect(pos2.tranche2EntryPrice).toBe(396);
    expect(pos2.quantity).toBe(100);
    expect(pos2.allocatedCapitalInr).toBe(39_900);
    expect(pos2.entryPrice).toBe(399);

    // Tick at ₹395 (> ₹396 * 0.99 = ₹392.04): must NOT re-trigger Tranche 2 or trigger Tranche 3
    const tickMid = await engine.monitorPositionMarketUpdateAsync({
      symbol: "COALINDIA",
      price: 395,
      timestampIso: "2026-12-21T06:03:00.000Z",
      referenceNowIso: "2026-12-21T06:03:00.000Z",
    });
    expect(tickMid.openPositions[0].trancheCount).toBe(2);
    expect(tickMid.openPositions[0].quantity).toBe(100);

    // Tranche 3: ₹392.04 (-1.0% below ₹396) -> +₹10,000 budget = 25 shares (₹9,801)
    // Total invested = ₹49,701 (<= ₹50,000 hard cap).
    const tickT3 = await engine.monitorPositionMarketUpdateAsync({
      symbol: "COALINDIA",
      price: 392.04,
      timestampIso: "2026-12-21T06:04:00.000Z",
      referenceNowIso: "2026-12-21T06:04:00.000Z",
    });
    const pos3 = tickT3.openPositions[0];
    expect(tickT3.newlyClosedJournals).toHaveLength(0);
    expect(pos3.trancheCount).toBe(3);
    expect(pos3.tranche3EntryPrice).toBe(392.04);
    expect(pos3.quantity).toBe(125);
    expect(pos3.allocatedCapitalInr).toBe(49_701);
    expect(pos3.allocatedCapitalInr).toBeLessThanOrEqual(50_000);

    // Deep drop (>7% below entry, well below ₹392 SL): must NOT auto-close (manual SL only) and must NOT add a 4th tranche
    const tickDeepDrop = await engine.monitorPositionMarketUpdateAsync({
      symbol: "COALINDIA",
      price: 370,
      timestampIso: "2026-12-21T06:05:00.000Z",
      referenceNowIso: "2026-12-21T06:05:00.000Z",
    });
    expect(tickDeepDrop.newlyClosedJournals).toHaveLength(0);
    expect(tickDeepDrop.openPositions).toHaveLength(1);
    expect(tickDeepDrop.openPositions[0].trancheCount).toBe(3);
    expect(tickDeepDrop.openPositions[0].quantity).toBe(125);
    expect(tickDeepDrop.openPositions[0].allocatedCapitalInr).toBe(49_701);

    // Manual SL remains editable by user
    const edited = engine.updateOpenPositionStopLoss({
      tradeId: pos1.tradeId,
      stopLossPrice: 365,
      nowIso: "2026-12-21T06:06:00.000Z",
    });
    expect(edited.stopLossPrice).toBe(365);
    expect(edited.manualSlOnly).toBe(true);

    // Resistance TP (₹440) hit -> MUST auto-exit with TARGET_HIT across all 125 shares
    const tickTp = await engine.monitorPositionMarketUpdateAsync({
      symbol: "COALINDIA",
      price: 440,
      timestampIso: "2026-12-21T06:07:00.000Z",
      referenceNowIso: "2026-12-21T06:07:00.000Z",
    });
    expect(tickTp.openPositions).toHaveLength(0);
    expect(tickTp.newlyClosedJournals).toHaveLength(1);
    expect(tickTp.newlyClosedJournals[0].exitReason).toBe("TARGET_HIT");
    expect(tickTp.newlyClosedJournals[0].quantity).toBe(125);
    expect(tickTp.newlyClosedJournals[0].exitPrice).toBe(440);
    expect(tickTp.newlyClosedJournals[0].realizedPnlInr).toBeGreaterThan(0);

    const snap = engine.getSnapshot("2026-12-21T06:07:00.000Z");
    expect(snap.safetyInvariants.liveTrading).toBe(false);
    expect(snap.safetyInvariants.brokerExecution).toBe(false);
    expect(snap.safetyInvariants.realBrokerOrders).toBe(0);
  });

  it("6. keeps standard BREAKOUT/RETEST rules isolated (₹1,00,000 allocation, 5% extension guard, auto-SL, no live RVOL block)", async () => {
    const { engine } = createIsolatedPaperEngine();
    const nowIso = "2026-12-21T06:10:00.000Z";

    // Overextended breakout (>5%) must still be rejected
    const overExtRes = await engine.processBreakoutSignalAutomaticallyAsync(
      {
        signalId: "P20-BRK-user-1-CYIENT-OVEREXT",
        ownerUserId: "user-1",
        symbol: "CYIENT",
        strategyName: "1_2M_TRENDLINE_BREAKOUT",
        side: "LONG",
        breakoutTriggerPrice: 1000,
        currentMarketPrice: 1060,
        executionPrice: 1060,
        confirmationTimestampIso: nowIso,
        quoteTimestampIso: nowIso,
        dataTimestampIso: nowIso,
        candleCompleted: true,
        volumeConfirmed: false,
        volumeRatio: 0.9,
        consolidationTier: "MEDIUM_CLEAN",
        structuralStopLoss: 980,
        strategyTargetPrice: 1200,
        dataFreshness: "FRESH",
        dataAgeSeconds: 10,
      },
      nowIso
    );
    expect(overExtRes.executed).toBe(false);
    expect(overExtRes.rejectionReason).toContain("BREAKOUT_OVEREXTENDED_REJECTED");

    // Valid breakout uses ₹1,00,000 allocation and auto-closes on SL hit
    const brkRes = await engine.processBreakoutSignalAutomaticallyAsync(
      {
        signalId: "P20-BRK-user-1-CYIENT-VALID",
        ownerUserId: "user-1",
        symbol: "CYIENT",
        strategyName: "1_2M_TRENDLINE_BREAKOUT",
        side: "LONG",
        breakoutTriggerPrice: 1000,
        currentMarketPrice: 1020,
        executionPrice: 1020,
        confirmationTimestampIso: nowIso,
        quoteTimestampIso: nowIso,
        dataTimestampIso: nowIso,
        candleCompleted: true,
        volumeConfirmed: true,
        volumeRatio: 1.8,
        consolidationTier: "MEDIUM_CLEAN",
        structuralStopLoss: 980,
        strategyTargetPrice: 1100,
        dataFreshness: "FRESH",
        dataAgeSeconds: 10,
      },
      nowIso
    );
    expect(brkRes.executed).toBe(true);
    expect(brkRes.openPosition?.manualSlOnly).toBe(false);
    expect(brkRes.openPosition?.allocatedCapitalInr).toBeGreaterThan(95_000);

    const slHit = await engine.monitorPositionMarketUpdateAsync({
      symbol: "CYIENT",
      price: 979,
      timestampIso: "2026-12-21T06:11:00.000Z",
      referenceNowIso: "2026-12-21T06:11:00.000Z",
    });
    expect(slHit.openPositions).toHaveLength(0);
    expect(slHit.newlyClosedJournals).toHaveLength(1);
    expect(slHit.newlyClosedJournals[0].exitReason).toBe("STOP_LOSS_HIT");
  });
});

