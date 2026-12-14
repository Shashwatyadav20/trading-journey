import { describe, expect, it } from "vitest";
import { PaperTradingOperationsEngine } from "../PaperTradingOperationsEngine";
import { AutomatedBreakoutPaperTradingEngine } from "../AutomatedBreakoutPaperTradingEngine";

describe("Phase 26.2.135 — Live Quote Price Synchronization for Open & Legacy Positions", () => {
  it("updates currentMarketPrice, currentMarketValueInr, and unrealizedPnl for legacy NULL-owner positions even when quote is outside market hours (DATA_STALE), without closing them", async () => {
    const legacyPosition = {
      tradeId: "P13-PAPER-ADOR-2D86BD7E",
      originatingSignalId: "SIG-ADOR-LEGACY",
      symbol: "ADOR",
      companyName: "Ador Welding Ltd",
      strategy: "BREAKOUT_RETEST",
      side: "LONG" as const,
      entryPrice: 1468.7,
      currentPrice: 1468.7,
      lastReliablePrice: 1468.7,
      lastReliablePriceTimestampIso: "2026-12-10T09:30:00.000Z",
      stopLossPrice: 1370,
      targetPrice: 1666.1,
      quantity: 25,
      allocatedCapitalInr: 36717.5,
      riskExposureInr: 2467.5,
      riskExposurePct: 0.49,
      unrealizedPnlInr: 0,
      unrealizedPnlPct: 0,
      status: "OPEN" as const,
      dataFreshness: "FRESH" as const,
      dataWarningReason: null,
      entryTimestampIso: "2026-12-10T09:30:00.000Z",
      updatedAtIso: "2026-12-10T09:30:00.000Z",
    };

    const paperOps = new PaperTradingOperationsEngine({
      persistenceManager: {
        loadSnapshot: () => ({
          openPositions: [legacyPosition],
          closedPositions: [],
          alerts: [],
          accountBalanceInr: 500000,
          autoPaperTradingEnabled: true,
        }),
        saveSnapshot: () => {},
      } as never,
      autoPaperTradingEnabled: true,
    });

    const engine = new AutomatedBreakoutPaperTradingEngine({
      paperEngine: paperOps,
      storage: {
        isConfigured: () => false,
        isLegacyNullOwnerTrade: (id: string) => id === "P13-PAPER-ADOR-2D86BD7E",
        closeLegacyNullOwnerPaperTradeAtomic: async () => ({ ok: true }),
        closePaperTradeAtomic: async () => ({ ok: true }),
      } as never,
    });

    // Simulate pre-market Monday quote from Friday close (1387.0) with .NS suffix
    const res = await engine.monitorPositionMarketUpdateAsync({
      symbol: "ADOR.NS",
      price: 1387.0,
      timestampIso: "2026-12-11T10:00:00.000Z",
      referenceNowIso: "2026-12-14T03:27:00.000Z",
    });

    expect(res.newlyClosedJournals.length).toBe(0);
    const legacy = engine.getLegacyNullOwnerOpenPositions();
    expect(legacy.length).toBe(1);
    expect(legacy[0].currentMarketPrice).toBe(1387.0);
    expect(legacy[0].lastReliablePrice).toBe(1387.0);
    expect(legacy[0].currentMarketValueInr).toBe(34675);
    expect(legacy[0].unrealizedPnlInr).toBe(-2042.5);
    expect(legacy[0].lastUpdatedIso).toBe("2026-12-11T10:00:00.000Z");
    expect(legacy[0].dataFreshness).not.toBe("FRESH");
  });
});
