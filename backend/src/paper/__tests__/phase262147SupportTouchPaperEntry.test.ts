import { describe, expect, it } from "vitest";
import { AIStockPatternAndPaperTradeEngine } from "../../ai/breakout/AIStockPatternAndPaperTradeEngine";
import { BreakoutRetestLifecycleManager } from "../../ai/breakout/BreakoutRetestLifecycleManager";
import {
  AutomatedBreakoutPaperTradingEngine,
  InMemoryPhase15StorageAdapter,
} from "../AutomatedBreakoutPaperTradingEngine";
import { PaperTradingOperationsEngine } from "../PaperTradingOperationsEngine";
import { CentralizedRiskManagementEngine } from "../../risk/CentralizedRiskManagementEngine";
import { TelegramScannerAlertService } from "../../notifications/TelegramScannerAlertService";
import type { Phase15BreakoutSignalCandidate } from "../../../../lib/paper/automatedBreakoutPaperTypes";
import type {
  FundamentalMetricsSnapshot,
  Phase20OhlcvCandle,
} from "../../../../lib/ai/aiStockPatternPhase20Types";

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
  return { engine, paperOps, riskEngine };
}

function dayBar(
  dayOffset: number,
  o: number,
  h: number,
  l: number,
  c: number,
  v: number
): Phase20OhlcvCandle {
  const baseMs = Date.parse("2026-11-20T09:15:00+05:30");
  const iso = new Date(baseMs + dayOffset * 86_400_000).toISOString();
  return {
    timestampIso: iso,
    timestampIst: iso,
    open: o,
    high: h,
    low: l,
    close: c,
    volume: v,
    isComplete: true,
  };
}

const STRONG_RANGE_FUND: FundamentalMetricsSnapshot = {
  trailingPE: 14.5,
  forwardPE: 13.2,
  peRatio: 14.5,
  marketCapInr: 450_000_000_000,
  marketCapCr: 45_000,
  epsTrailingTwelveMonths: 28.0,
  earningsGrowthPct: 18.2,
  revenueGrowthPct: 15.0,
  returnOnEquityPct: 21.5,
  debtToEquity: 12.0,
  retrievedAtIso: "2026-12-18T09:00:00.000Z",
};

describe("Phase 26.2.147 — Volume-Free SUPPORT_TOUCH Auto-Paper-Trading", () => {
  it("1. executes SUPPORT_TOUCH paper trade cleanly with low/no volume while keeping SL/TP and paper-only invariants", async () => {
    const { engine } = createIsolatedPaperEngine();
    const nowIso = "2026-12-18T09:08:00.000Z";

    const coalIndiaSupportCandidate: Phase15BreakoutSignalCandidate = {
      signalId: "P20-SUP-user-1-COALINDIA-2026-12-18-380.8",
      ownerUserId: "user-1",
      symbol: "COALINDIA",
      companyName: "Coal India Ltd",
      exchange: "NSE",
      sector: "ENERGY",
      strategyName: "FUNDAMENTAL_RANGE_BOX_SUPPORT_TOUCH",
      entryKind: "SUPPORT_TOUCH",
      skipVolumeValidation: true,
      side: "LONG",
      breakoutTriggerPrice: 380.8,
      currentMarketPrice: 385.5,
      executionPrice: 385.5,
      entryPriceSource: "SUPPORT_TOUCH_LIVE_QUOTE",
      confirmationTimestampIso: nowIso,
      quoteTimestampIso: nowIso,
      dataTimestampIso: nowIso,
      candleCompleted: true,
      volumeConfirmed: false,
      volumeRatio: 0.42, // low volume — must NOT block SUPPORT_TOUCH
      consolidationTier: "MEDIUM_CLEAN",
      consolidationLow: 380.8,
      consolidationHigh: 412.0,
      supportZoneLow: 380.8,
      structuralStopLoss: 373.18,
      strategyTargetPrice: 412.0,
      dataFreshness: "FRESH",
      dataAgeSeconds: 10,
    };

    const res = await engine.processBreakoutSignalAutomaticallyAsync(
      coalIndiaSupportCandidate,
      nowIso
    );

    expect(res.executed, res.rejectionReason ?? "none").toBe(true);
    expect(res.rejectionReason).toBeNull();
    expect(res.openPosition).not.toBeNull();
    expect(res.openPosition?.symbol).toBe("COALINDIA");
    expect(res.openPosition?.entryPrice).toBe(385.5);
    expect(res.openPosition?.stopLossPrice).toBe(373.18);
    expect(res.openPosition?.targetPrice).toBe(412.0);
    expect((res.openPosition?.quantity ?? 0) > 0).toBe(true);

    const snap = engine.getSnapshot(nowIso);
    expect(snap.safetyInvariants.liveTrading).toBe(false);
    expect(snap.safetyInvariants.brokerExecution).toBe(false);
    expect(snap.safetyInvariants.realBrokerOrders).toBe(0);
  });

  it("2. allows slight dip within -1.5% support band (OIL ₹419.20 vs support ₹419.65) even when volumeRatio is null", async () => {
    const { engine } = createIsolatedPaperEngine();
    const nowIso = "2026-12-18T09:08:00.000Z";

    const oilSupportCandidate: Phase15BreakoutSignalCandidate = {
      signalId: "P20-SUP-user-1-OIL-2026-12-18-419.65",
      ownerUserId: "user-1",
      symbol: "OIL",
      companyName: "Oil India Ltd",
      exchange: "NSE",
      sector: "ENERGY",
      strategyName: "FUNDAMENTAL_RANGE_BOX_SUPPORT_TOUCH",
      entryKind: "SUPPORT_TOUCH",
      skipVolumeValidation: true,
      side: "LONG",
      breakoutTriggerPrice: 419.65,
      currentMarketPrice: 419.2,
      executionPrice: 419.2,
      entryPriceSource: "SUPPORT_TOUCH_LIVE_QUOTE",
      confirmationTimestampIso: nowIso,
      quoteTimestampIso: nowIso,
      dataTimestampIso: nowIso,
      candleCompleted: true,
      volumeConfirmed: false,
      volumeRatio: null,
      consolidationTier: "MEDIUM_CLEAN",
      consolidationLow: 419.65,
      consolidationHigh: 452.0,
      supportZoneLow: 419.65,
      structuralStopLoss: 410.82,
      strategyTargetPrice: 452.0,
      dataFreshness: "FRESH",
      dataAgeSeconds: 10,
    };

    const res = await engine.processBreakoutSignalAutomaticallyAsync(
      oilSupportCandidate,
      nowIso
    );

    expect(res.executed, res.rejectionReason ?? "none").toBe(true);
    expect(res.openPosition?.symbol).toBe("OIL");
    expect(res.openPosition?.stopLossPrice).toBeLessThan(419.2);
    expect(res.openPosition?.targetPrice).toBeGreaterThan(419.2);
  });

  it("3. SUPPORT_TOUCH still fails closed on stale quote timestamp or price outside ±1.5% support band", async () => {
    const { engine } = createIsolatedPaperEngine();
    const nowIso = "2026-12-18T09:08:00.000Z";

    const outOfBandRes = await engine.processBreakoutSignalAutomaticallyAsync(
      {
        signalId: "P20-SUP-user-1-HUDCO-OUT-OF-BAND",
        ownerUserId: "user-1",
        symbol: "HUDCO",
        strategyName: "FUNDAMENTAL_RANGE_BOX_SUPPORT_TOUCH",
        entryKind: "SUPPORT_TOUCH",
        skipVolumeValidation: true,
        side: "LONG",
        breakoutTriggerPrice: 147.91,
        currentMarketPrice: 155.0, // > +4.7% above support
        executionPrice: 155.0,
        confirmationTimestampIso: nowIso,
        quoteTimestampIso: nowIso,
        dataTimestampIso: nowIso,
        candleCompleted: true,
        volumeConfirmed: false,
        volumeRatio: 0.4,
        structuralStopLoss: 144.95,
        strategyTargetPrice: 168.0,
        dataFreshness: "FRESH",
        dataAgeSeconds: 10,
      },
      nowIso
    );
    expect(outOfBandRes.executed).toBe(false);
    expect(outOfBandRes.stage).toBe("SIGNAL_REJECTED");
    expect(outOfBandRes.rejectionReason).toContain("SUPPORT_ZONE_PRICE_OUT_OF_BAND");

    const staleRes = await engine.processBreakoutSignalAutomaticallyAsync(
      {
        signalId: "P20-SUP-user-1-HUDCO-STALE",
        ownerUserId: "user-1",
        symbol: "HUDCO",
        strategyName: "FUNDAMENTAL_RANGE_BOX_SUPPORT_TOUCH",
        entryKind: "SUPPORT_TOUCH",
        skipVolumeValidation: true,
        side: "LONG",
        breakoutTriggerPrice: 147.91,
        currentMarketPrice: 148.61,
        executionPrice: 148.61,
        confirmationTimestampIso: "2026-12-11T09:08:00.000Z",
        quoteTimestampIso: "2026-12-11T09:08:00.000Z",
        dataTimestampIso: "2026-12-11T09:08:00.000Z",
        candleCompleted: true,
        volumeConfirmed: false,
        volumeRatio: 0.4,
        structuralStopLoss: 144.95,
        strategyTargetPrice: 162.0,
        dataFreshness: "FRESH",
        dataAgeSeconds: 10,
      },
      nowIso
    );
    expect(staleRes.executed).toBe(false);
    expect(staleRes.stage).toBe("RISK_REJECTED");
    expect(staleRes.rejectionReason).toContain("stale");
  });

  it("4. standard breakout/retest entries still enforce >= 1.2x RVOL validation", async () => {
    const { engine } = createIsolatedPaperEngine();
    const nowIso = "2026-12-18T09:08:00.000Z";

    const res = await engine.processBreakoutSignalAutomaticallyAsync(
      {
        signalId: "P20-BRK-user-1-COALINDIA-LOW-VOL",
        ownerUserId: "user-1",
        symbol: "COALINDIA",
        strategyName: "Strategy 03 4H BULLISH_RETEST",
        side: "LONG",
        breakoutTriggerPrice: 380.8,
        currentMarketPrice: 385.5,
        executionPrice: 385.5,
        confirmationTimestampIso: nowIso,
        quoteTimestampIso: nowIso,
        dataTimestampIso: nowIso,
        candleCompleted: true,
        volumeConfirmed: false,
        volumeRatio: 0.84,
        breakoutVolumeRatio: 0.84,
        breakoutVolumeConfirmed: false,
        retestVolumeRatio: 0.84,
        retestVolumeConfirmed: false,
        structuralStopLoss: 373.0,
        strategyTargetPrice: 412.0,
        dataFreshness: "FRESH",
        dataAgeSeconds: 10,
      },
      nowIso
    );

    expect(res.executed).toBe(false);
    expect(res.stage).toBe("SIGNAL_REJECTED");
    expect(res.rejectionReason).toContain("INSUFFICIENT_VOLUME_REJECTED");
  });

  it("5. end-to-end AIStockPatternAndPaperTradeEngine triggers BOTH SUPPORT_TOUCH alert and auto paper trade on low volume", async () => {
    // 20 daily bars oscillating cleanly between support 200 and resistance 214 (box height 7.0%),
    // ending with low volume near support (201.5) while fundamentals satisfy P/E < 30 & MCap >= 15k Cr.
    const rangeBars: Phase20OhlcvCandle[] = [];
    for (let d = 0; d < 20; d++) {
      const isSup = d % 5 === 0 || d === 19;
      const isRes = d % 5 === 2 && d < 18;
      rangeBars.push(
        dayBar(
          d,
          isSup ? 202.0 : 208.0,
          isRes ? 214.0 : 210.5,
          isSup ? 200.0 : 203.0,
          isRes ? 213.0 : isSup ? 201.5 : 207.5,
          d === 19 ? 25_000 : 90_000 // last bar deliberately low volume (~0.28x avg)
        )
      );
    }

    const alerts: string[] = [];
    const tg = new TelegramScannerAlertService({
      isConfiguredFn: () => true,
      sendFn: async (_t, ctx) => {
        alerts.push(ctx.eventType ?? "");
        return { sent: true };
      },
    });
    const { engine: autoPaper, paperOps, riskEngine } = createIsolatedPaperEngine();
    const engine = new AIStockPatternAndPaperTradeEngine({
      autoPaperEngine: autoPaper,
      paperOpsEngine: paperOps,
      riskEngine,
      lifecycleManager: new BreakoutRetestLifecycleManager(),
      telegramAlertService: tg,
      autoPaperTradeEnabled: true,
    });

    const evalNowIso = rangeBars[rangeBars.length - 1].timestampIso;
    const evalRes = await engine.evaluateStockAndOptionallyTriggerPaperTradeAsync(
      {
        symbol: "SUP_RANGE_TEST",
        companyName: "Support Range Test Ltd",
        exchange: "NSE",
        userId: "user-1",
        requireDurableLifecyclePersistence: false,
        currentPrice: 201.5,
        priceStatus: "LIVE",
        dataFreshness: "FRESH",
        quoteTimestampIso: evalNowIso,
        dataTimestampIso: evalNowIso,
        candles: rangeBars,
        fundamentals: STRONG_RANGE_FUND,
      },
      evalNowIso
    );

    expect(evalRes.record.fundamentalRangeBox?.qualified).toBe(true);
    expect(evalRes.record.fundamentalRangeBox?.rangeZoneStatus).toBe("At Support Zone");
    expect(evalRes.paperTradeTriggered, evalRes.paperRejectionReason ?? "none").toBe(
      true
    );
    expect(evalRes.paperTradeId).toBeTruthy();

    await new Promise((r) => setTimeout(r, 10));
    expect(alerts).toContain("SUPPORT_TOUCH");
    expect(alerts).toContain("PAPER_TRADE_ENTERED");

    const snap = autoPaper.getSnapshot(evalNowIso);
    expect(snap.openPaperPositions).toHaveLength(1);
    expect(snap.openPaperPositions[0].symbol).toBe("SUP_RANGE_TEST");
    expect(snap.safetyInvariants.liveTrading).toBe(false);
    expect(snap.safetyInvariants.brokerExecution).toBe(false);
    expect(snap.safetyInvariants.realBrokerOrders).toBe(0);
  });
});
