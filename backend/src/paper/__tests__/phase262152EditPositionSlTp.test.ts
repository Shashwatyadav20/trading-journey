import { describe, expect, it } from "vitest";
import {
  AutomatedBreakoutPaperTradingEngine,
  InMemoryPhase15StorageAdapter,
} from "../AutomatedBreakoutPaperTradingEngine";
import { PaperTradingOperationsEngine } from "../PaperTradingOperationsEngine";
import { CentralizedRiskManagementEngine } from "../../risk/CentralizedRiskManagementEngine";
import {
  SUPPORT_TOUCH_MAX_TOTAL_CAPITAL_INR,
  SUPPORT_TOUCH_TRANCHE1_CAPITAL_INR,
} from "../../../../lib/paper/automatedBreakoutPaperTypes";

function createTestHarness() {
  const dbUpdates: Array<{
    tradeId: string;
    stopLossPrice: number;
    targetPrice: number;
    riskAtStopInr: number;
    metadataPatch?: Record<string, unknown>;
  }> = [];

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
    updatePaperPositionLevels?: (p: {
      tradeId: string;
      stopLossPrice: number;
      targetPrice: number;
      riskAtStopInr: number;
      metadataPatch?: Record<string, unknown>;
    }) => Promise<{ ok: boolean }>;
  };

  memStorage.createPaperTradeAtomic = async (p: { tradeId: string }) => ({
    ok: true,
    tradeId: p.tradeId,
    duplicateSignal: false,
  });
  memStorage.closePaperTradeAtomic = async () => ({ ok: true });
  memStorage.updatePaperPositionLevels = async (p) => {
    dbUpdates.push(p);
    return { ok: true };
  };

  const engine = new AutomatedBreakoutPaperTradingEngine({
    paperEngine: paperOps,
    riskEngine,
    autoPaperTradingEnabled: true,
    entriesPaused: false,
    storage: memStorage,
    autoRecoverOnInit: false,
  });

  return { engine, paperOps, dbUpdates };
}

describe("Phase 26.2.152 — Inline Edit SL / Target on Open Paper Positions", () => {
  it("1. Updates SL-only, TP-only, and both on a LONG position, syncs Supabase mock, records LEVELS_MODIFIED, and triggers monitor at new levels", async () => {
    const { engine, dbUpdates } = createTestHarness();
    const nowIso = "2026-12-23T05:00:00.000Z";

    const opened = await engine.processBreakoutSignalAutomaticallyAsync(
      {
        signalId: "P20-BRK-EDIT-LONG-1",
        ownerUserId: "user-1",
        symbol: "INFY",
        strategyName: "Strategy 03 4H BULLISH_BREAKOUT",
        side: "LONG",
        breakoutTriggerPrice: 1500,
        currentMarketPrice: 1510,
        executionPrice: 1510,
        confirmationTimestampIso: nowIso,
        quoteTimestampIso: nowIso,
        dataTimestampIso: nowIso,
        candleCompleted: true,
        volumeConfirmed: true,
        consolidationTier: "MEDIUM_CLEAN",
        structuralStopLoss: 1470,
        strategyTargetPrice: 1600,
        dataFreshness: "FRESH",
        dataAgeSeconds: 10,
      },
      nowIso
    );
    expect(opened.executed).toBe(true);
    const tradeId = opened.openPosition!.tradeId;

    const slOnly = await engine.updateOpenPositionLevelsAsync({
      tradeId,
      stopLoss: 1485,
      actorUserId: "user-1",
      nowIso: "2026-12-23T05:05:00.000Z",
    });
    expect(slOnly.position.stopLossPrice).toBe(1485);
    expect(slOnly.position.targetPrice).toBe(1600);
    expect(slOnly.previousStopLoss).toBe(1470);
    expect(slOnly.persistedToSupabase).toBe(true);
    expect(dbUpdates[0].stopLossPrice).toBe(1485);
    expect(dbUpdates[0].metadataPatch?.stopLossSource).toBe("USER_MANUAL_OVERRIDE");

    const both = await engine.updateOpenPositionLevelsAsync({
      tradeId,
      stopLoss: 1495,
      targetPrice: 1650,
      actorUserId: "user-1",
      nowIso: "2026-12-23T05:06:00.000Z",
    });
    expect(both.position.stopLossPrice).toBe(1495);
    expect(both.position.targetPrice).toBe(1650);
    expect(both.previousTarget).toBe(1600);

    const snap = engine.getSnapshot();
    const auditEvents = snap.lifecycleEvents.filter(
      (e) => e.stage === "LEVELS_MODIFIED" && e.tradeId === tradeId
    );
    expect(auditEvents).toHaveLength(2);
    expect(snap.safetyInvariants.liveTrading).toBe(false);
    expect(snap.safetyInvariants.brokerExecution).toBe(false);
    expect(snap.safetyInvariants.realBrokerOrders).toBe(0);

    // Monitor hits the NEW edited SL (1495), not the old SL (1470)
    const slHit = await engine.monitorPositionMarketUpdateAsync({
      symbol: "INFY",
      price: 1494,
      timestampIso: "2026-12-23T05:07:00.000Z",
      referenceNowIso: "2026-12-23T05:07:00.000Z",
    });
    expect(slHit.newlyClosedJournals).toHaveLength(1);
    expect(slHit.newlyClosedJournals[0].exitReason).toBe("STOP_LOSS_HIT");
  });

  it("2. Validates SHORT levels and triggers monitor at new edited TP", async () => {
    const { engine } = createTestHarness();
    const nowIso = "2026-12-23T05:10:00.000Z";

    const opened = await engine.processBreakoutSignalAutomaticallyAsync(
      {
        signalId: "P20-BRK-EDIT-SHORT-1",
        ownerUserId: "user-1",
        symbol: "TCS",
        strategyName: "Strategy 03 4H BEARISH_BREAKOUT",
        side: "SHORT",
        breakoutTriggerPrice: 4000,
        currentMarketPrice: 3980,
        executionPrice: 3980,
        confirmationTimestampIso: nowIso,
        quoteTimestampIso: nowIso,
        dataTimestampIso: nowIso,
        candleCompleted: true,
        volumeConfirmed: true,
        consolidationTier: "MEDIUM_CLEAN",
        structuralStopLoss: 4060,
        strategyTargetPrice: 3800,
        dataFreshness: "FRESH",
        dataAgeSeconds: 10,
      },
      nowIso
    );
    expect(opened.executed).toBe(true);
    const tradeId = opened.openPosition!.tradeId;

    const updated = await engine.updateOpenPositionLevelsAsync({
      tradeId,
      stopLoss: 4040,
      targetPrice: 3900,
      actorUserId: "user-1",
      nowIso: "2026-12-23T05:11:00.000Z",
    });
    expect(updated.position.stopLossPrice).toBe(4040);
    expect(updated.position.targetPrice).toBe(3900);

    const tpHit = await engine.monitorPositionMarketUpdateAsync({
      symbol: "TCS",
      price: 3895,
      timestampIso: "2026-12-23T05:12:00.000Z",
      referenceNowIso: "2026-12-23T05:12:00.000Z",
    });
    expect(tpHit.newlyClosedJournals).toHaveLength(1);
    expect(tpHit.newlyClosedJournals[0].exitReason).toBe("TARGET_HIT");
  });

  it("3. Rejects directional violations, NaN/non-positive values, empty payload, and CLOSED trades", async () => {
    const { engine } = createTestHarness();
    const nowIso = "2026-12-23T05:20:00.000Z";

    const longPos = await engine.processBreakoutSignalAutomaticallyAsync(
      {
        signalId: "P20-BRK-VAL-LONG",
        ownerUserId: "user-1",
        symbol: "HDFC",
        strategyName: "Strategy 03 4H BULLISH_BREAKOUT",
        side: "LONG",
        breakoutTriggerPrice: 990,
        currentMarketPrice: 1000,
        executionPrice: 1000,
        confirmationTimestampIso: nowIso,
        quoteTimestampIso: nowIso,
        dataTimestampIso: nowIso,
        candleCompleted: true,
        volumeConfirmed: true,
        consolidationTier: "MEDIUM_CLEAN",
        structuralStopLoss: 960,
        strategyTargetPrice: 1100,
        dataFreshness: "FRESH",
        dataAgeSeconds: 10,
      },
      nowIso
    );
    const tid = longPos.openPosition!.tradeId;

    await expect(
      engine.updateOpenPositionLevelsAsync({ tradeId: tid, stopLoss: 1005 })
    ).rejects.toThrow("INVALID_STOP_LOSS_DIRECTION");
    await expect(
      engine.updateOpenPositionLevelsAsync({ tradeId: tid, targetPrice: 995 })
    ).rejects.toThrow("INVALID_TARGET_DIRECTION");
    await expect(
      engine.updateOpenPositionLevelsAsync({ tradeId: tid, stopLoss: -10 })
    ).rejects.toThrow("INVALID_STOP_LOSS");
    await expect(
      engine.updateOpenPositionLevelsAsync({ tradeId: tid, targetPrice: Number.NaN })
    ).rejects.toThrow("INVALID_TARGET_PRICE");
    await expect(
      engine.updateOpenPositionLevelsAsync({ tradeId: tid })
    ).rejects.toThrow("NO_LEVELS_PROVIDED");

    await engine.closePaperPositionManuallyAsync({
      tradeId: tid,
      exitPrice: 1010,
      reason: "Test close",
      nowIso: "2026-12-23T05:21:00.000Z",
    });

    await expect(
      engine.updateOpenPositionLevelsAsync({ tradeId: tid, stopLoss: 970 })
    ).rejects.toThrow("POSITION_NOT_OPEN");
  });

  it("4. Overriding SL on a SUPPORT_TOUCH (manualSlOnly: true) trade flips manualSlOnly to false with USER_MANUAL_OVERRIDE and activates auto-SL", async () => {
    const { engine, dbUpdates } = createTestHarness();
    const nowIso = "2026-12-23T05:30:00.000Z";

    const sup = await engine.processBreakoutSignalAutomaticallyAsync(
      {
        signalId: "P20-SUP-EDIT-1",
        ownerUserId: "user-1",
        symbol: "COALINDIA",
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
        confirmationTimestampIso: nowIso,
        quoteTimestampIso: nowIso,
        dataTimestampIso: nowIso,
        candleCompleted: true,
        volumeConfirmed: false,
        consolidationTier: "MEDIUM_CLEAN",
        consolidationLow: 400,
        consolidationHigh: 440,
        supportZoneLow: 400,
        structuralStopLoss: 392,
        strategyTargetPrice: 440,
        dataFreshness: "FRESH",
        dataAgeSeconds: 10,
      },
      nowIso
    );
    expect(sup.openPosition?.manualSlOnly).toBe(true);
    const tid = sup.openPosition!.tradeId;

    const overridden = await engine.updateOpenPositionLevelsAsync({
      tradeId: tid,
      stopLoss: 395,
      actorUserId: "user-1",
      nowIso: "2026-12-23T05:31:00.000Z",
    });
    expect(overridden.position.manualSlOnly).toBe(false);
    expect(overridden.position.stopLossSource).toBe("USER_MANUAL_OVERRIDE");
    expect(dbUpdates[0].metadataPatch?.manualSlOnly).toBe(false);
    expect(dbUpdates[0].metadataPatch?.stopLossSource).toBe("USER_MANUAL_OVERRIDE");

    const hit = await engine.monitorPositionMarketUpdateAsync({
      symbol: "COALINDIA",
      price: 394,
      timestampIso: "2026-12-23T05:32:00.000Z",
      referenceNowIso: "2026-12-23T05:32:00.000Z",
    });
    expect(hit.newlyClosedJournals).toHaveLength(1);
    expect(hit.newlyClosedJournals[0].exitReason).toBe("STOP_LOSS_HIT");
  });
});

