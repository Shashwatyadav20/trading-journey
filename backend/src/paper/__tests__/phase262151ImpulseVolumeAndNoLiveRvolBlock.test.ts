import { describe, expect, it } from "vitest";
import {
  AutomatedBreakoutPaperTradingEngine,
  InMemoryPhase15StorageAdapter,
} from "../AutomatedBreakoutPaperTradingEngine";
import { PaperTradingOperationsEngine } from "../PaperTradingOperationsEngine";
import { CentralizedRiskManagementEngine } from "../../risk/CentralizedRiskManagementEngine";
import { TelegramScannerAlertService } from "../../notifications/TelegramScannerAlertService";
import { computeConsolidationToImpulseVolumeMetrics } from "../../ai/breakout/AIStockPatternAndPaperTradeEngine";
import {
  SUPPORT_TOUCH_MAX_TOTAL_CAPITAL_INR,
  SUPPORT_TOUCH_MAX_TRANCHES,
  SUPPORT_TOUCH_TRANCHE1_CAPITAL_INR,
} from "../../../../lib/paper/automatedBreakoutPaperTypes";
import type { Phase20OhlcvCandle } from "../../../../lib/ai/aiStockPatternPhase20Types";

function createIsolatedPaperEngine() {
  const capturedMetadata: Record<string, unknown>[] = [];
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
    createPaperTradeAtomic?: (p: {
      tradeId: string;
      metadata?: Record<string, unknown>;
    }) => Promise<{ ok: boolean; tradeId: string; duplicateSignal: boolean }>;
    closePaperTradeAtomic?: () => Promise<{ ok: boolean }>;
  };
  memStorage.createPaperTradeAtomic = async (p) => {
    if (p.metadata) capturedMetadata.push(p.metadata);
    return {
      ok: true,
      tradeId: p.tradeId,
      duplicateSignal: false,
    };
  };
  memStorage.closePaperTradeAtomic = async () => ({ ok: true });
  const engine = new AutomatedBreakoutPaperTradingEngine({
    paperEngine: paperOps,
    riskEngine,
    autoPaperTradingEnabled: true,
    entriesPaused: false,
    storage: memStorage,
    autoRecoverOnInit: false,
  });
  return { engine, paperOps, capturedMetadata };
}

function makeBar(
  idx: number,
  open: number,
  high: number,
  low: number,
  close: number,
  volume: number,
  isComplete = true
): Phase20OhlcvCandle {
  const d = new Date(Date.UTC(2026, 11, 1 + idx, 4, 0, 0));
  return {
    timestampIso: d.toISOString(),
    open,
    high,
    low,
    close,
    volume,
    isComplete,
    timeframe: "4H",
  };
}

describe("Phase 26.2.151 — Remove Live Breakout-Bar RVOL Block & Surface Consolidation-to-Impulse Volume", () => {
  it("1. BREAKOUT executes immediately within 5% even with low (0.35x) or missing live RVOL and unavailable impulse volume", async () => {
    const { engine } = createIsolatedPaperEngine();
    const nowIso = "2026-12-22T04:30:00.000Z";

    const lowRvol = await engine.processBreakoutSignalAutomaticallyAsync(
      {
        signalId: "P20-BRK-LOW-RVOL-1",
        ownerUserId: "user-1",
        symbol: "PRIVISCL",
        strategyName: "Strategy 03 4H BULLISH_BREAKOUT",
        side: "LONG",
        breakoutTriggerPrice: 1000,
        currentMarketPrice: 1020,
        executionPrice: 1020,
        confirmationTimestampIso: nowIso,
        quoteTimestampIso: nowIso,
        dataTimestampIso: nowIso,
        candleCompleted: true,
        volumeConfirmed: false,
        volumeRatio: 0.35,
        breakoutVolumeRatio: 0.35,
        breakoutVolumeConfirmed: false,
        impulseMoveVolumeRatio: null,
        consolidationBaseAvgVolume: null,
        consolidationTier: "MEDIUM_CLEAN",
        structuralStopLoss: 980,
        strategyTargetPrice: 1090,
        dataFreshness: "FRESH",
        dataAgeSeconds: 10,
      },
      nowIso
    );
    expect(lowRvol.executed, lowRvol.rejectionReason ?? "none").toBe(true);
    expect(lowRvol.openPosition?.symbol).toBe("PRIVISCL");

    const missingRvol = await engine.processBreakoutSignalAutomaticallyAsync(
      {
        signalId: "P20-BRK-MISSING-RVOL-2",
        ownerUserId: "user-1",
        symbol: "CYIENT",
        strategyName: "1_2M_TRENDLINE_BREAKOUT",
        side: "LONG",
        breakoutTriggerPrice: 1186,
        currentMarketPrice: 1210,
        executionPrice: 1210,
        confirmationTimestampIso: nowIso,
        quoteTimestampIso: nowIso,
        dataTimestampIso: nowIso,
        candleCompleted: true,
        volumeConfirmed: false,
        volumeRatio: null,
        impulseMoveVolumeRatio: null,
        consolidationBaseAvgVolume: null,
        consolidationTier: "MEDIUM_CLEAN",
        structuralStopLoss: 1165,
        strategyTargetPrice: 1280,
        dataFreshness: "FRESH",
        dataAgeSeconds: 10,
      },
      nowIso
    );
    expect(missingRvol.executed, missingRvol.rejectionReason ?? "none").toBe(true);
    expect(missingRvol.openPosition?.symbol).toBe("CYIENT");

    const snap = engine.getSnapshot();
    expect(snap.safetyInvariants.liveTrading).toBe(false);
    expect(snap.safetyInvariants.brokerExecution).toBe(false);
    expect(snap.safetyInvariants.realBrokerOrders).toBe(0);
  });

  it("2. RETEST executes immediately with low/missing live RVOL, while >5% extension, <=level, stale quote, and missing SL still reject", async () => {
    const { engine } = createIsolatedPaperEngine();
    const nowIso = "2026-12-22T05:00:00.000Z";

    const retestOk = await engine.processBreakoutSignalAutomaticallyAsync(
      {
        signalId: "P20-RET-LOW-RVOL-OK",
        ownerUserId: "user-1",
        symbol: "HDFCBANK",
        strategyName: "Strategy 03 4H BULLISH_RETEST",
        side: "LONG",
        breakoutTriggerPrice: 868.2,
        currentMarketPrice: 877.75,
        executionPrice: 877.75,
        confirmationTimestampIso: nowIso,
        quoteTimestampIso: nowIso,
        dataTimestampIso: nowIso,
        candleCompleted: true,
        volumeConfirmed: false,
        volumeRatio: 0.4,
        breakoutVolumeRatio: 0.4,
        breakoutVolumeConfirmed: false,
        retestVolumeRatio: 0.5,
        retestVolumeConfirmed: false,
        consolidationTier: "MEDIUM_CLEAN",
        structuralStopLoss: 850,
        strategyTargetPrice: 920,
        dataFreshness: "FRESH",
        dataAgeSeconds: 10,
      },
      nowIso
    );
    expect(retestOk.executed, retestOk.rejectionReason ?? "none").toBe(true);

    const overextended = await engine.processBreakoutSignalAutomaticallyAsync(
      {
        signalId: "P20-BRK-OVEREXT",
        ownerUserId: "user-1",
        symbol: "EXTSYM",
        strategyName: "Strategy 03 4H BULLISH_BREAKOUT",
        side: "LONG",
        breakoutTriggerPrice: 1000,
        currentMarketPrice: 1060,
        executionPrice: 1060,
        confirmationTimestampIso: nowIso,
        quoteTimestampIso: nowIso,
        dataTimestampIso: nowIso,
        candleCompleted: true,
        volumeConfirmed: false,
        consolidationTier: "MEDIUM_CLEAN",
        structuralStopLoss: 980,
        strategyTargetPrice: 1150,
        dataFreshness: "FRESH",
        dataAgeSeconds: 10,
      },
      nowIso
    );
    expect(overextended.executed).toBe(false);
    expect(overextended.rejectionReason).toContain("BREAKOUT_OVEREXTENDED_REJECTED");

    const belowLevel = await engine.processBreakoutSignalAutomaticallyAsync(
      {
        signalId: "P20-BRK-BELOW",
        ownerUserId: "user-1",
        symbol: "BELSYM",
        strategyName: "Strategy 03 4H BULLISH_BREAKOUT",
        side: "LONG",
        breakoutTriggerPrice: 1000,
        currentMarketPrice: 998,
        executionPrice: 998,
        confirmationTimestampIso: nowIso,
        quoteTimestampIso: nowIso,
        dataTimestampIso: nowIso,
        candleCompleted: true,
        volumeConfirmed: false,
        consolidationTier: "MEDIUM_CLEAN",
        structuralStopLoss: 970,
        strategyTargetPrice: 1080,
        dataFreshness: "FRESH",
        dataAgeSeconds: 10,
      },
      nowIso
    );
    expect(belowLevel.executed).toBe(false);
    expect(belowLevel.rejectionReason).toContain("BREAKOUT_PRICE_NOT_CONFIRMED");

    const stale = await engine.processBreakoutSignalAutomaticallyAsync(
      {
        signalId: "P20-BRK-STALE",
        ownerUserId: "user-1",
        symbol: "STLSYM",
        strategyName: "Strategy 03 4H BULLISH_BREAKOUT",
        side: "LONG",
        breakoutTriggerPrice: 1000,
        currentMarketPrice: 1020,
        executionPrice: 1020,
        confirmationTimestampIso: nowIso,
        quoteTimestampIso: nowIso,
        dataTimestampIso: nowIso,
        candleCompleted: true,
        volumeConfirmed: false,
        consolidationTier: "MEDIUM_CLEAN",
        structuralStopLoss: 980,
        strategyTargetPrice: 1090,
        dataFreshness: "DATA_STALE",
        dataAgeSeconds: 900,
      },
      nowIso
    );
    expect(stale.executed).toBe(false);
    expect(stale.rejectionReason).toContain("STALE_SIGNAL_DATA_REJECTED");

    const missingSl = await engine.processBreakoutSignalAutomaticallyAsync(
      {
        signalId: "P20-BRK-NOSL",
        ownerUserId: "user-1",
        symbol: "NOSLSYM",
        strategyName: "Strategy 03 4H BULLISH_BREAKOUT",
        side: "LONG",
        breakoutTriggerPrice: 1000,
        currentMarketPrice: 1020,
        executionPrice: 1020,
        confirmationTimestampIso: nowIso,
        quoteTimestampIso: nowIso,
        dataTimestampIso: nowIso,
        candleCompleted: true,
        volumeConfirmed: false,
        consolidationTier: "MEDIUM_CLEAN",
        structuralStopLoss: null,
        consolidationLow: null,
        supportZoneLow: null,
        strategyTargetPrice: 1090,
        dataFreshness: "FRESH",
        dataAgeSeconds: 10,
      },
      nowIso
    );
    expect(missingSl.executed).toBe(false);
    expect(missingSl.rejectionReason).toBeTruthy();
  });

  it("3. computeConsolidationToImpulseVolumeMetrics computes ratio cleanly, excludes incomplete candles, and handles explicit indices & missing volume", () => {
    const candles: Phase20OhlcvCandle[] = [];
    for (let i = 0; i < 10; i++) {
      candles.push(makeBar(i, 100, 102, 99, i % 2 === 0 ? 101 : 99.5, 100_000));
    }
    // 3-candle bullish impulse leg @ 250,000 avg vol
    candles.push(makeBar(10, 100, 104, 99.8, 103.5, 220_000));
    candles.push(makeBar(11, 103.5, 107, 103, 106.5, 250_000));
    candles.push(makeBar(12, 106.5, 110, 106, 109.5, 280_000));
    // Incomplete live breakout candle with low volume must be ignored
    candles.push(makeBar(13, 109.5, 110.5, 109, 110, 10_000, false));

    const genericMetrics = computeConsolidationToImpulseVolumeMetrics({ candles });
    expect(genericMetrics.consolidationBaseAvgVolume).toBe(100_000);
    expect(genericMetrics.impulseLegAvgVolume).toBe(250_000);
    expect(genericMetrics.impulseMoveVolumeRatio).toBe(2.5);
    expect(genericMetrics.baseCandleCount).toBe(10);
    expect(genericMetrics.impulseCandleCount).toBe(3);

    const explicitMetrics = computeConsolidationToImpulseVolumeMetrics({
      candles,
      consolidationIndices: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
      impulseIndices: [10, 11, 12],
    });
    expect(explicitMetrics.consolidationBaseAvgVolume).toBe(100_000);
    expect(explicitMetrics.impulseMoveVolumeRatio).toBe(2.5);

    const zeroVolMetrics = computeConsolidationToImpulseVolumeMetrics({
      candles: [
        makeBar(0, 100, 101, 99, 100, 0),
        makeBar(1, 100, 102, 99, 101, 0),
        makeBar(2, 101, 103, 100, 102, 0),
        makeBar(3, 102, 104, 101, 103, 0),
      ],
    });
    expect(zeroVolMetrics.impulseMoveVolumeRatio).toBeNull();
    expect(zeroVolMetrics.consolidationBaseAvgVolume).toBeNull();
  });

  it("4. Signal metadata, RPC metadata, and Telegram breakout alert surface impulse volume instead of live RVOL", async () => {
    const { engine, capturedMetadata } = createIsolatedPaperEngine();
    const nowIso = "2026-12-22T05:15:00.000Z";

    const res = await engine.processBreakoutSignalAutomaticallyAsync(
      {
        signalId: "P20-BRK-META-IMP-1",
        ownerUserId: "user-1",
        symbol: "PRIVISCL",
        strategyName: "Strategy 03 4H BULLISH_BREAKOUT",
        side: "LONG",
        breakoutTriggerPrice: 1000,
        currentMarketPrice: 1025,
        executionPrice: 1025,
        confirmationTimestampIso: nowIso,
        quoteTimestampIso: nowIso,
        dataTimestampIso: nowIso,
        candleCompleted: true,
        volumeConfirmed: false,
        volumeRatio: 0.42,
        impulseMoveVolumeRatio: 2.35,
        consolidationBaseAvgVolume: 125_400,
        consolidationTier: "MEDIUM_CLEAN",
        structuralStopLoss: 985,
        strategyTargetPrice: 1100,
        dataFreshness: "FRESH",
        dataAgeSeconds: 10,
      },
      nowIso
    );
    expect(res.executed).toBe(true);
    expect(res.signalRecord.impulseMoveVolumeRatio).toBe(2.35);
    expect(res.signalRecord.consolidationBaseAvgVolume).toBe(125_400);
    expect(capturedMetadata[0]?.impulseMoveVolumeRatio).toBe(2.35);
    expect(capturedMetadata[0]?.consolidationBaseAvgVolume).toBe(125_400);

    const sentTexts: string[] = [];
    const tg = new TelegramScannerAlertService({
      isConfiguredFn: () => true,
      sendFn: async (text) => {
        sentTexts.push(text);
        return { sent: true };
      },
    });

    const withImpulse = await tg.sendScannerAlertAsync({
      eventType: "CONSOLIDATION_OR_TRENDLINE_BREAKOUT",
      symbol: "PRIVISCL",
      strategy: "Consolidation Breakout",
      price: 1025,
      level: 1000,
      stopLossPrice: 985,
      targetPrice: 1100,
      volumeRatio: 0.42,
      impulseMoveVolumeRatio: 2.35,
      consolidationBaseAvgVolume: 125_400,
      nowMs: Date.parse(nowIso),
    });
    expect(withImpulse.sent).toBe(true);
    expect(sentTexts[0]).toContain("Impulse Volume: 2.35x vs base (base avg 125.4K)");
    expect(sentTexts[0]).not.toContain("RVOL");

    const withoutImpulse = await tg.sendScannerAlertAsync({
      eventType: "CONSOLIDATION_OR_TRENDLINE_BREAKOUT",
      symbol: "NOVOLSYM",
      strategy: "Consolidation Breakout",
      price: 510,
      level: 500,
      stopLossPrice: 490,
      targetPrice: 540,
      volumeRatio: 0.3,
      impulseMoveVolumeRatio: null,
      consolidationBaseAvgVolume: null,
      nowMs: Date.parse(nowIso),
    });
    expect(withoutImpulse.sent).toBe(true);
    expect(sentTexts[1]).not.toContain("Impulse Volume:");
    expect(sentTexts[1]).not.toContain("RVOL");
  });

  it("5. SUPPORT_TOUCH 3-tranche ₹50,000 scaling, manualSlOnly, and Range Box resistance TP remain intact", async () => {
    const { engine } = createIsolatedPaperEngine();
    const t0 = "2026-12-22T06:00:00.000Z";
    const t1 = "2026-12-22T06:05:00.000Z";
    const t2 = "2026-12-22T06:10:00.000Z";

    const entry = await engine.processBreakoutSignalAutomaticallyAsync(
      {
        signalId: "P20-SUP-ISO-1",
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
        confirmationTimestampIso: t0,
        quoteTimestampIso: t0,
        dataTimestampIso: t0,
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
      },
      t0
    );
    expect(entry.executed).toBe(true);
    expect(entry.openPosition?.manualSlOnly).toBe(true);
    expect(entry.openPosition?.maxTranches).toBe(SUPPORT_TOUCH_MAX_TRANCHES);
    expect(entry.openPosition?.allocatedCapitalInr).toBeLessThanOrEqual(30_000);
    expect(entry.openPosition?.targetPrice).toBe(440);

    // -1% triggers Tranche 2
    const tr2 = await engine.monitorPositionMarketUpdateAsync({
      symbol: "COALINDIA",
      price: 395,
      timestampIso: t1,
      referenceNowIso: t1,
    });
    expect(tr2.openPositions[0].trancheCount).toBe(2);
    expect(tr2.openPositions[0].totalInvestedInr).toBeLessThanOrEqual(40_500);

    // Manual SL only: drop below SL does NOT auto-close
    const belowSl = await engine.monitorPositionMarketUpdateAsync({
      symbol: "COALINDIA",
      price: 390,
      timestampIso: t2,
      referenceNowIso: t2,
    });
    expect(belowSl.openPositions).toHaveLength(1);
    expect(belowSl.openPositions[0].trancheCount).toBe(3);
    expect(belowSl.openPositions[0].totalInvestedInr).toBeLessThanOrEqual(50_000);
  });
});

