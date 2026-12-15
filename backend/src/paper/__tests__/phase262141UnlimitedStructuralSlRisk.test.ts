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
import type { Phase15BreakoutSignalCandidate } from "../../../../lib/paper/automatedBreakoutPaperTypes";

describe("Phase 26.2.141 — Remove Fixed ₹2,500 Per-Trade Rupee Risk Cap", () => {
  it("accepts a valid breakout with a wide structural SL (risk > ₹2,500) and sizes quantity purely by ₹1,00,000 per-stock / ₹3,00,000 portfolio caps", async () => {
    const paperOps = new PaperTradingOperationsEngine({
      storage: new InMemoryPaperOperationsStorageAdapter(),
      startingCapitalInr: 500_000,
      autoRecoverOnInit: false,
      autoPaperTradingEnabled: true,
    });
    const risk = new CentralizedRiskManagementEngine({
      paperEngine: paperOps,
      storage: new InMemoryRiskStorageAdapter(),
      startingCapitalInr: 500_000,
      autoLoadOnInit: false,
    });

    const engine = new AutomatedBreakoutPaperTradingEngine({
      paperEngine: paperOps,
      riskEngine: risk,
      autoPaperTradingEnabled: true,
      storage: {
        isConfigured: () => true,
        isLegacyNullOwnerTrade: () => false,
        loadStateWithStatus: () => ({
          status: "VALID_PERSISTED" as const,
          state: {
            accountBalanceInr: 500_000,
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
          accountBalanceInr: 500_000,
          startingCapitalInr: 500_000,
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
        createPaperTradeAtomic: async (p: { tradeId: string }) => ({
          ok: true,
          tradeId: p.tradeId,
        }),
        closePaperTradeAtomic: async () => ({ ok: true }),
        upsertActiveSignal: async () => {},
        appendAuditEvent: async () => {},
      } as never,
    });

    const nowIso = "2026-12-15T06:00:00.000Z";
    const candidate: Phase15BreakoutSignalCandidate = {
      signalId: "SIG-WIDE-SL-1",
      ownerUserId: "c79f85e0-3a3b-42f7-82d9-eacd2dda5228",
      symbol: "WIDESL",
      companyName: "Wide SL Test Ltd",
      exchange: "NSE",
      sector: "Industrials",
      strategyName: "Strategy 03 4H BULLISH_RETEST",
      side: "LONG",
      breakoutTriggerPrice: 995,
      currentMarketPrice: 1000,
      executionPrice: 1000,
      entryPriceSource: "COMPLETED_BREAKOUT_CANDLE_CLOSE",
      confirmationTimestampIso: nowIso,
      candleCompleted: true,
      volumeConfirmed: true,
      volumeRatio: 2.1,
      consolidationTier: "TIGHT",
      consolidationRangePct: 8.5,
      consolidationLow: 900,
      consolidationHigh: 995,
      supportZoneLow: 900,
      structuralStopLoss: 900, // ₹100/share SL distance -> ₹10,000 risk on 100 shares (> ₹2,500)
      strategyTargetPrice: 1200, // 1:2 R:R
      dataFreshness: "FRESH",
      dataAgeSeconds: 10,
    };

    const res = await engine.processBreakoutSignalAutomaticallyAsync(
      candidate,
      nowIso
    );

    expect(res.executed).toBe(true);
    expect(res.openPosition).not.toBeNull();
    // Sized by ₹1,00,000 per-stock cap (100 shares * ₹1,000), NOT capped to 25 shares by ₹2,500 risk
    expect(res.openPosition!.quantity).toBe(100);
    expect(res.openPosition!.allocatedCapitalInr).toBe(100_000);
    expect(res.openPosition!.stopLossPrice).toBe(900);
    expect(res.openPosition!.targetPrice).toBe(1200);
    expect(res.openPosition!.riskAtStopInr).toBe(10_000);
  });
});

