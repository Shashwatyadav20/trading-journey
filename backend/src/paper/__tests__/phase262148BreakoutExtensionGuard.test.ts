import { describe, expect, it } from "vitest";
import {
  AutomatedBreakoutPaperTradingEngine,
  InMemoryPhase15StorageAdapter,
} from "../AutomatedBreakoutPaperTradingEngine";
import { PaperTradingOperationsEngine } from "../PaperTradingOperationsEngine";
import { CentralizedRiskManagementEngine } from "../../risk/CentralizedRiskManagementEngine";
import { TelegramScannerAlertService } from "../../notifications/TelegramScannerAlertService";
import type { Phase15BreakoutSignalCandidate } from "../../../../lib/paper/automatedBreakoutPaperTypes";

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

function createTestTelegramService() {
  const sent: Array<{ text: string; symbol?: string; eventType?: string }> = [];
  const tg = new TelegramScannerAlertService({
    isConfiguredFn: () => true,
    sendFn: async (text, ctx) => {
      sent.push({ text, symbol: ctx.symbol, eventType: ctx.eventType });
      return { sent: true };
    },
  });
  return { tg, sent };
}

describe("Phase 26.2.148 — Max 5% Breakout Extension & Upward Breakout Guards", () => {
  it("1. rejects extended breakout (+20.9%, CYIENT ₹1,433.70 vs ₹1,186.00) from auto paper-trade entry", async () => {
    const { engine } = createIsolatedPaperEngine();
    const nowIso = "2026-12-21T04:50:00.000Z";

    const cyientExtended: Phase15BreakoutSignalCandidate = {
      signalId: "P20-BRK-user-1-CYIENT-2026-12-21-EXT",
      ownerUserId: "user-1",
      symbol: "CYIENT",
      companyName: "Cyient Ltd",
      exchange: "NSE",
      sector: "IT",
      strategyName: "1_2M_TRENDLINE_BREAKOUT",
      side: "LONG",
      breakoutTriggerPrice: 1186.0,
      currentMarketPrice: 1433.7,
      executionPrice: 1433.7,
      entryPriceSource: "COMPLETED_BREAKOUT_CANDLE_CLOSE",
      confirmationTimestampIso: nowIso,
      quoteTimestampIso: nowIso,
      dataTimestampIso: nowIso,
      candleCompleted: true,
      volumeConfirmed: true,
      volumeRatio: 1.9,
      consolidationTier: "MEDIUM_CLEAN",
      structuralStopLoss: 1140.0,
      strategyTargetPrice: 2050.0,
      dataFreshness: "FRESH",
      dataAgeSeconds: 10,
    };

    const res = await engine.processBreakoutSignalAutomaticallyAsync(
      cyientExtended,
      nowIso
    );

    expect(res.executed).toBe(false);
    expect(res.stage).toBe("SIGNAL_REJECTED");
    expect(res.rejectionReason).toContain("BREAKOUT_OVEREXTENDED_REJECTED");
    expect(res.openPosition).toBeNull();

    const snap = engine.getSnapshot(nowIso);
    expect(snap.openPaperPositions).toHaveLength(0);
    expect(snap.safetyInvariants.liveTrading).toBe(false);
    expect(snap.safetyInvariants.brokerExecution).toBe(false);
    expect(snap.safetyInvariants.realBrokerOrders).toBe(0);
  });

  it("2. skips CONSOLIDATION_OR_TRENDLINE_BREAKOUT Telegram alert for extended breakout (+20.9%, CYIENT)", async () => {
    const { tg, sent } = createTestTelegramService();

    const res = await tg.sendScannerAlertAsync({
      eventType: "CONSOLIDATION_OR_TRENDLINE_BREAKOUT",
      symbol: "CYIENT",
      strategy: "1–2M Trendline Breakout",
      price: 1433.7,
      level: 1186.0,
      volumeRatio: 1.9,
      nowMs: Date.parse("2026-12-21T04:50:00.000Z"),
    });

    expect(res.sent).toBe(false);
    expect(res.deduped).toBe(false);
    expect(res.reason).toBe("BREAKOUT_OVEREXTENDED_GT_5PCT");
    expect(sent).toHaveLength(0);
  });

  it("3. skips CONSOLIDATION_OR_TRENDLINE_BREAKOUT Telegram alert when price <= breakout level (sub-breakout)", async () => {
    const { tg, sent } = createTestTelegramService();
    const nowMs = Date.parse("2026-12-21T04:50:00.000Z");

    const cases = [
      { symbol: "HINDUNILVR", price: 2310.0, level: 2350.0 },
      { symbol: "LTFOODS", price: 379.5, level: 380.0 },
      { symbol: "LTM", price: 540.0, level: 540.0 },
      { symbol: "ONEPOINT", price: 52.1, level: 55.0 },
    ];

    for (const c of cases) {
      const res = await tg.sendScannerAlertAsync({
        eventType: "CONSOLIDATION_OR_TRENDLINE_BREAKOUT",
        symbol: c.symbol,
        strategy: "Consolidation Breakout",
        price: c.price,
        level: c.level,
        nowMs,
      });
      expect(res.sent).toBe(false);
      expect(res.deduped).toBe(false);
      expect(res.reason).toBe("BREAKOUT_PRICE_NOT_ABOVE_LEVEL");
    }
    expect(sent).toHaveLength(0);
  });

  it("4. allows valid breakout within (level, level * 1.05] (+2.5%) with >= 1.2x RVOL for alert and auto-entry", async () => {
    const { tg, sent } = createTestTelegramService();
    const { engine } = createIsolatedPaperEngine();
    const nowIso = "2026-12-21T04:50:00.000Z";
    const level = 1186.0;
    const price = 1215.65; // +2.5%

    const alertRes = await tg.sendScannerAlertAsync({
      eventType: "CONSOLIDATION_OR_TRENDLINE_BREAKOUT",
      symbol: "CYIENT",
      strategy: "1–2M Trendline Breakout",
      price,
      level,
      volumeRatio: 1.45,
      nowMs: Date.parse(nowIso),
    });
    expect(alertRes.sent).toBe(true);
    expect(sent).toHaveLength(1);

    const execRes = await engine.processBreakoutSignalAutomaticallyAsync(
      {
        signalId: "P20-BRK-user-1-CYIENT-2026-12-21-VALID",
        ownerUserId: "user-1",
        symbol: "CYIENT",
        companyName: "Cyient Ltd",
        exchange: "NSE",
        sector: "IT",
        strategyName: "1_2M_TRENDLINE_BREAKOUT",
        side: "LONG",
        breakoutTriggerPrice: level,
        currentMarketPrice: price,
        executionPrice: price,
        entryPriceSource: "COMPLETED_BREAKOUT_CANDLE_CLOSE",
        confirmationTimestampIso: nowIso,
        quoteTimestampIso: nowIso,
        dataTimestampIso: nowIso,
        candleCompleted: true,
        volumeConfirmed: true,
        volumeRatio: 1.45,
        consolidationTier: "MEDIUM_CLEAN",
        structuralStopLoss: 1170.0,
        strategyTargetPrice: 1310.0,
        dataFreshness: "FRESH",
        dataAgeSeconds: 10,
      },
      nowIso
    );
    expect(execRes.executed, execRes.rejectionReason ?? "none").toBe(true);
    expect(execRes.openPosition?.symbol).toBe("CYIENT");
  });

  it("5. preserves SUPPORT_TOUCH volume-free entries and allows breakouts within 5% without blocking on live RVOL", async () => {
    const { engine } = createIsolatedPaperEngine();
    const nowIso = "2026-12-21T04:50:00.000Z";

    // Low-volume breakout within 5% now executes without blocking on live breakout-bar RVOL
    const lowVolBrk = await engine.processBreakoutSignalAutomaticallyAsync(
      {
        signalId: "P20-BRK-user-1-CYIENT-LOW-VOL",
        ownerUserId: "user-1",
        symbol: "CYIENT",
        strategyName: "1_2M_TRENDLINE_BREAKOUT",
        side: "LONG",
        breakoutTriggerPrice: 1186.0,
        currentMarketPrice: 1210.0,
        executionPrice: 1210.0,
        confirmationTimestampIso: nowIso,
        quoteTimestampIso: nowIso,
        dataTimestampIso: nowIso,
        candleCompleted: true,
        volumeConfirmed: false,
        volumeRatio: 0.85,
        consolidationTier: "MEDIUM_CLEAN",
        structuralStopLoss: 1170.0,
        strategyTargetPrice: 1300.0,
        dataFreshness: "FRESH",
        dataAgeSeconds: 10,
      },
      nowIso
    );
    expect(lowVolBrk.executed, lowVolBrk.rejectionReason ?? "none").toBe(true);
    expect(lowVolBrk.openPosition?.symbol).toBe("CYIENT");

    // Volume-free SUPPORT_TOUCH must still pass
    const supportTouch = await engine.processBreakoutSignalAutomaticallyAsync(
      {
        signalId: "P20-SUP-user-1-COALINDIA-2026-12-21",
        ownerUserId: "user-1",
        symbol: "COALINDIA",
        strategyName: "FUNDAMENTAL_RANGE_BOX_SUPPORT_TOUCH",
        entryKind: "SUPPORT_TOUCH",
        skipVolumeValidation: true,
        side: "LONG",
        breakoutTriggerPrice: 380.8,
        currentMarketPrice: 384.0,
        executionPrice: 384.0,
        confirmationTimestampIso: nowIso,
        quoteTimestampIso: nowIso,
        dataTimestampIso: nowIso,
        candleCompleted: true,
        volumeConfirmed: false,
        volumeRatio: null,
        consolidationTier: "MEDIUM_CLEAN",
        structuralStopLoss: 373.18,
        strategyTargetPrice: 412.0,
        dataFreshness: "FRESH",
        dataAgeSeconds: 10,
      },
      nowIso
    );
    expect(supportTouch.executed, supportTouch.rejectionReason ?? "none").toBe(true);
    expect(supportTouch.openPosition?.symbol).toBe("COALINDIA");
  });
});

