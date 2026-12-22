import { describe, expect, it } from "vitest";
import { AutomatedBreakoutPaperTradingEngine } from "../AutomatedBreakoutPaperTradingEngine";
import {
  PaperTradingOperationsEngine,
  InMemoryPaperOperationsStorageAdapter,
} from "../PaperTradingOperationsEngine";
import {
  CentralizedRiskManagementEngine,
  InMemoryRiskStorageAdapter,
} from "../../risk/CentralizedRiskManagementEngine";
import {
  BreakoutRetestLifecycleManager,
  encodeConfirmationReasonWithVolume,
  parseConfirmationVolumeMetadata,
} from "../../ai/breakout/BreakoutRetestLifecycleManager";
import type { Phase15BreakoutSignalCandidate } from "../../../../lib/paper/automatedBreakoutPaperTypes";

function makeTestEngine() {
  const paperOps = new PaperTradingOperationsEngine({
    storage: new InMemoryPaperOperationsStorageAdapter(),
    startingCapitalInr: 1_000_000,
    autoRecoverOnInit: false,
    autoPaperTradingEnabled: true,
  });
  const risk = new CentralizedRiskManagementEngine({
    paperEngine: paperOps,
    storage: new InMemoryRiskStorageAdapter(),
    startingCapitalInr: 1_000_000,
    autoLoadOnInit: false,
  });

  return new AutomatedBreakoutPaperTradingEngine({
    paperEngine: paperOps,
    riskEngine: risk,
    autoPaperTradingEnabled: true,
    storage: {
      isConfigured: () => true,
      isLegacyNullOwnerTrade: () => false,
      loadStateWithStatus: () => ({
        status: "VALID_PERSISTED" as const,
        state: {
          accountBalanceInr: 1_000_000,
          autoPaperTradingEnabled: true,
          entriesPaused: false,
          scannerStatus: "ACTIVE" as const,
          activeSignals: [],
          auditEvents: [],
          closedJournals: [],
          tradeMetaByTradeId: {},
        },
      }),
      loadUnifiedSnapshot: async () => ({
        status: "VALID_PERSISTED" as const,
        engineKey: "PHASE15_GLOBAL",
        accountBalanceInr: 1_000_000,
        startingCapitalInr: 1_000_000,
        autoPaperTradingEnabled: true,
        entriesPaused: false,
        scannerStatus: "ACTIVE" as const,
        killSwitchActive: false,
        version: 1,
        openPositions: [],
        closedJournals: [],
        processedSignals: [],
        activeSignals: [],
        auditEvents: [],
        tradeMetaByTradeId: {},
        legacyNullOwnerTradeIds: [],
      }),
      hydrateUnifiedSnapshot: async () => ({
        status: "VALID_PERSISTED" as const,
        engineKey: "PHASE15_GLOBAL",
        accountBalanceInr: 1_000_000,
        startingCapitalInr: 1_000_000,
        autoPaperTradingEnabled: true,
        entriesPaused: false,
        scannerStatus: "ACTIVE" as const,
        killSwitchActive: false,
        version: 1,
        openPositions: [],
        closedJournals: [],
        processedSignals: [],
        activeSignals: [],
        auditEvents: [],
        tradeMetaByTradeId: {},
        legacyNullOwnerTradeIds: [],
      }),
      saveStateAsync: async () => ({ ok: true }),
      saveState: () => {},
      flushPendingWrites: async () => {},
      getLastWriteError: () => null,
      createPaperTradeAtomic: async (p: {
        tradeId: string;
        userId: string;
        symbol: string;
      }) => ({ ok: true, tradeId: p.tradeId }),
      closePaperTradeAtomic: async () => ({ ok: true }),
      upsertActiveSignal: async () => {},
      appendAuditEvent: async () => {},
    } as never,
  });
}

function makeCandidate(
  overrides: Partial<Phase15BreakoutSignalCandidate>
): Phase15BreakoutSignalCandidate {
  const nowIso = "2026-12-14T05:00:00.000Z";
  return {
    signalId: `SIG-VOL-${Math.random().toString(36).slice(2, 8)}`,
    ownerUserId: "c79f85e0-3a3b-42f7-82d9-eacd2dda5228",
    symbol: "BANKBARODA",
    companyName: "Bank of Baroda",
    exchange: "NSE",
    sector: "Financials",
    strategyName: "Strategy 03 4H BULLISH_RETEST",
    side: "LONG",
    breakoutTriggerPrice: 296.3,
    currentMarketPrice: 298.5,
    executionPrice: 298.5,
    entryPriceSource: "COMPLETED_BREAKOUT_CANDLE_CLOSE",
    confirmationTimestampIso: nowIso,
    candleCompleted: true,
    volumeConfirmed: false,
    volumeRatio: null,
    consolidationTier: "TIGHT",
    consolidationRangePct: 2.5,
    consolidationLow: 290,
    consolidationHigh: 296.3,
    supportZoneLow: 290,
    structuralStopLoss: 290,
    strategyTargetPrice: 315.5,
    dataFreshness: "FRESH",
    dataAgeSeconds: 10,
    ...overrides,
  };
}

describe("Phase 26.2.137 — Either-Or Volume Rule (Breakout >= 1.2x OR Retest >= 1.2x)", () => {
  it("1. High breakout volume (>= 1.2x) + low retest volume (< 1.2x) is ALLOWED", async () => {
    const engine = makeTestEngine();
    const res = await engine.processBreakoutSignalAutomaticallyAsync(
      makeCandidate({
        signalId: "SIG-HIGH-BRK-LOW-RET",
        volumeConfirmed: true,
        volumeRatio: 1.65,
        breakoutVolumeConfirmed: true,
        breakoutVolumeRatio: 1.65,
        retestVolumeConfirmed: false,
        retestVolumeRatio: 0.72,
      }),
      "2026-12-14T05:00:10.000Z"
    );

    expect(res.executed).toBe(true);
    expect(res.openPosition).not.toBeNull();
  });

  it("2. Low breakout volume (< 1.2x) + high retest volume (>= 1.2x) is ALLOWED", async () => {
    const engine = makeTestEngine();
    const res = await engine.processBreakoutSignalAutomaticallyAsync(
      makeCandidate({
        signalId: "SIG-LOW-BRK-HIGH-RET",
        symbol: "ASTERDM",
        volumeConfirmed: true,
        volumeRatio: 1.48,
        breakoutVolumeConfirmed: false,
        breakoutVolumeRatio: 0.95,
        retestVolumeConfirmed: true,
        retestVolumeRatio: 1.48,
      }),
      "2026-12-14T05:00:10.000Z"
    );

    expect(res.executed).toBe(true);
    expect(res.openPosition).not.toBeNull();
  });

  it("3. Low breakout volume (< 1.2x) + low retest volume (< 1.2x) executes within 5% without blocking on live breakout-bar RVOL", async () => {
    const engine = makeTestEngine();
    const res = await engine.processBreakoutSignalAutomaticallyAsync(
      makeCandidate({
        signalId: "SIG-BOTH-LOW",
        symbol: "RPEL",
        volumeConfirmed: false,
        volumeRatio: 0.85,
        breakoutVolumeConfirmed: false,
        breakoutVolumeRatio: 0.85,
        retestVolumeConfirmed: false,
        retestVolumeRatio: 0.68,
      }),
      "2026-12-14T05:00:10.000Z"
    );

    expect(res.executed, res.rejectionReason ?? "none").toBe(true);
    expect(res.openPosition).not.toBeNull();
  });

  it("4. Persists and parses breakoutVolumeRatio & breakoutVolumeConfirmed across lifecycle confirmationReason", () => {
    const encoded = encodeConfirmationReasonWithVolume(
      "Bullish breakout above ₹296.30",
      1.78,
      true
    );
    expect(encoded).toContain("[brkVol=1.78,brkVolOk=true]");
    const parsed = parseConfirmationVolumeMetadata(encoded);
    expect(parsed.breakoutVolumeRatio).toBe(1.78);
    expect(parsed.breakoutVolumeConfirmed).toBe(true);

    const mgr = new BreakoutRetestLifecycleManager();
    const rec = mgr.evaluate({
      symbol: "BANKBARODA",
      direction: "BULLISH",
      breakoutLevel: 296.3,
      isBreakoutConfirmed: true,
      breakoutConfirmedAtIso: "2026-12-14T04:00:00.000Z",
      breakoutVolumeRatio: 1.78,
      breakoutVolumeConfirmed: true,
      candles: [
        {
          timestampIso: "2026-12-14T03:45:00.000Z",
          open: 294,
          high: 296.5,
          low: 293.5,
          close: 296.2,
          volume: 100_000,
          isComplete: true,
        },
        {
          timestampIso: "2026-12-14T04:00:00.000Z",
          open: 296.2,
          high: 298.5,
          low: 295.8,
          close: 298.0,
          volume: 178_000,
          isComplete: true,
        },
      ],
      currentLtp: 298.0,
      priceStatus: "DELAYED",
      quoteTimestampIso: "2026-12-14T04:00:00.000Z",
      nowIso: "2026-12-14T04:00:00.000Z",
    });

    expect(rec.breakoutVolumeRatio).toBe(1.78);
    expect(rec.breakoutVolumeConfirmed).toBe(true);
    expect(rec.confirmationReason).toContain("[brkVol=1.78,brkVolOk=true]");
  });
});
