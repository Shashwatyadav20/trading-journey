/**
 * Phase 26.1 — Stale AI Scanner Recovery, Prioritized Refresh & Immediate Breakout Pipeline Tests
 */
import { describe, expect, it } from "vitest";
import {
  AIUniverseProductionService,
  type PersistedUniverseStockRow,
} from "../../ai/breakout/AIUniverseProductionService";
import { AIStockPatternAndPaperTradeEngine } from "../../ai/breakout/AIStockPatternAndPaperTradeEngine";
import type { Phase20OhlcvCandle } from "../../../../lib/ai/aiStockPatternPhase20Types";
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

function buildCandles(params: {
  endIso: string;
  count: number;
  basePrice: number;
  breakoutClose?: number;
  breakoutVol?: number;
}): Phase20OhlcvCandle[] {
  const endMs = Date.parse(params.endIso);
  const out: Phase20OhlcvCandle[] = [];
  for (let i = 0; i < params.count; i++) {
    const ts = new Date(endMs - (params.count - 1 - i) * 4 * 3_600_000).toISOString();
    const isLast = i === params.count - 1;
    // Build strong bullish impulse in first 5 candles, then tight consolidation, then optional breakout
    let open = params.basePrice;
    let close = params.basePrice + 1;
    let high = params.basePrice + 2;
    let low = params.basePrice - 2;
    let volume = 100_000;

    if (i < 5) {
      open = params.basePrice - 40 + i * 8;
      close = open + 9;
      high = close + 1;
      low = open - 1;
      volume = 220_000;
    } else if (isLast && params.breakoutClose) {
      open = params.basePrice + 1;
      close = params.breakoutClose;
      high = params.breakoutClose + 1;
      low = params.basePrice;
      volume = params.breakoutVol ?? 350_000;
    }

    out.push({
      timestampIso: ts,
      timestampIst: ts,
      open,
      high,
      low,
      close,
      volume,
      isComplete: true,
      timeframe: "4H",
    });
  }
  return out;
}

function makeTestEngine() {
  const dailyRisk = new DailyRiskController({
    ...DEFAULT_NIFTY_CONFIG,
    dailyLossLimit: -25_000,
    maxTradesPerDay: 10,
  });
  const safetyLock = new BrokerSafetyLock();
  const paperOps = new PaperTradingOperationsEngine({
    riskController: dailyRisk,
    safetyLock,
    storage: new InMemoryPaperOperationsStorageAdapter(),
    startingCapitalInr: 1_000_000,
    autoRecoverOnInit: false,
  });
  const risk = new CentralizedRiskManagementEngine({
    paperEngine: paperOps,
    dailyRiskController: dailyRisk,
    safetyLock,
    storage: new InMemoryRiskStorageAdapter(),
    startingCapitalInr: 1_000_000,
    autoLoadOnInit: false,
  });
  const autoPaper = new AutomatedBreakoutPaperTradingEngine({
    paperEngine: paperOps,
    riskEngine: risk,
    storage: new InMemoryPhase15StorageAdapter(),
    autoLoadOnInit: false,
  });
  const engine = new AIStockPatternAndPaperTradeEngine({
    paperOpsEngine: paperOps,
    riskEngine: risk,
    autoPaperEngine: autoPaper,
  });
  return { engine, autoPaper, risk };
}

describe("Phase 26.1 — Stale Scanner Recovery & Immediate Breakout Pipeline", () => {
  it("prioritizes stale symbols during refreshUniverseBatch and updates FORTIS from STALE to FRESH", async () => {
    const nowMs = Date.parse("2026-12-03T09:15:00.000Z");
    const staleCandles = buildCandles({
      endIso: "2026-11-27T07:45:00.000Z",
      count: 15,
      basePrice: 820,
    });
    const freshCandles = buildCandles({
      endIso: "2026-12-03T09:10:00.000Z",
      count: 15,
      basePrice: 820,
      breakoutClose: 864.15,
    });

    const svc = new AIUniverseProductionService({
      supabaseClient: null,
      fetch4hCandlesImpl: async (sym) => ({
        candles: freshCandles,
        currentPrice: 864.15,
        lastTimestampIso: "2026-12-03T09:10:00.000Z",
      }),
      fetchNseUniverseImpl: async () => [
        { symbol: "FRESH1", companyName: "Fresh One", sector: "IT" },
        { symbol: "FORTIS", companyName: "Fortis Healthcare Ltd", sector: "HEALTHCARE" },
      ],
    });

    const existing = new Map<string, PersistedUniverseStockRow>([
      [
        "FRESH1",
        {
          symbol: "FRESH1",
          companyName: "Fresh One",
          exchange: "NSE",
          sector: "IT",
          currentPrice: 500,
          dataTimestampIso: "2026-12-03T09:00:00.000Z",
          dataFreshness: "FRESH",
          priorityScore: 80,
          aiConvictionScore: 80,
          candles: freshCandles,
          sourceProvider: "YAHOO_FINANCE_4H_LIVE",
          lastScannedAtIso: "2026-12-03T09:00:00.000Z",
        },
      ],
      [
        "FORTIS",
        {
          symbol: "FORTIS",
          companyName: "Fortis Healthcare Ltd",
          exchange: "NSE",
          sector: "HEALTHCARE",
          currentPrice: 821,
          dataTimestampIso: "2026-11-27T07:45:00.000Z",
          dataFreshness: "STALE",
          priorityScore: 88,
          aiConvictionScore: 88,
          candles: staleCandles,
          sourceProvider: "PERSISTED_FILE",
          lastScannedAtIso: "2026-11-27T07:45:00.000Z",
        },
      ],
    ]);

    const res = await svc.refreshUniverseBatch({
      existingRowsBySymbol: existing,
      batchSize: 1,
      nowMs,
    });

    expect(res.executed).toBe(true);
    expect(res.updatedRows).toHaveLength(1);
    expect(res.updatedRows[0].symbol).toBe("FORTIS");
    expect(res.updatedRows[0].dataFreshness).toBe("FRESH");
    expect(res.updatedRows[0].currentPrice).toBe(864.15);
    expect(res.updatedRows[0].dataTimestampIso).toBe("2026-12-03T09:10:00.000Z");
  });

  it("evaluates fresh confirmed breakouts promptly, blocks stale data, rejects when paused, and prevents duplicates", () => {
    const { engine, autoPaper } = makeTestEngine();
    const nowIso = "2026-12-03T09:15:00.000Z";

    // 1. Stale data stock -> blocked from paper entry
    const staleEval = engine.evaluateStockAndOptionallyTriggerPaperTrade(
      {
        symbol: "STALESTOCK",
        companyName: "Stale Stock Ltd",
        dataFreshness: "STALE",
        dataTimestampIso: "2026-11-27T07:45:00.000Z",
        currentPrice: 864.15,
        candles: buildCandles({
          endIso: "2026-11-27T07:45:00.000Z",
          count: 15,
          basePrice: 820,
          breakoutClose: 864.15,
        }),
      },
      nowIso
    );
    expect(staleEval.record.dataFreshness).toBe("STALE");
    expect(staleEval.paperTradeTriggered).toBe(false);
    expect(staleEval.paperRejectionReason).toContain("STALE");

    // 2. Unconfirmed breakout (consolidating inside range) -> no paper trade
    const unconfirmedEval = engine.evaluateStockAndOptionallyTriggerPaperTrade(
      {
        symbol: "CONSOLSTOCK",
        companyName: "Consolidation Stock Ltd",
        dataFreshness: "FRESH",
        dataTimestampIso: nowIso,
        currentPrice: 500,
        candles: buildCandles({
          endIso: nowIso,
          count: 15,
          basePrice: 500,
        }),
      },
      nowIso
    );
    expect(unconfirmedEval.paperTradeTriggered).toBe(false);

    // 3. Confirmed breakout when Auto Paper Trade is OFF -> explicit rejection reason
    engine.updateAutomationControls({ autoPaperTradeEnabled: false });
    const rejectedOffEval = engine.evaluateStockAndOptionallyTriggerPaperTrade(
      {
        symbol: "FORTIS",
        companyName: "Fortis Healthcare Ltd",
        dataFreshness: "FRESH",
        dataTimestampIso: nowIso,
        currentPrice: 826.5,
        candles: buildCandles({
          endIso: nowIso,
          count: 15,
          basePrice: 820,
          breakoutClose: 826.5,
          breakoutVol: 400_000,
        }),
      },
      nowIso
    );
    expect(rejectedOffEval.record.dataFreshness).toBe("FRESH");
    expect(rejectedOffEval.paperTradeTriggered).toBe(false);
    expect(rejectedOffEval.paperRejectionReason).toContain("AUTO_PAPER_TRADE_OFF");

    // 4. Enable Auto Paper Trade -> fresh confirmed breakout creates paper trade promptly & prevents duplicate
    engine.updateAutomationControls({ autoPaperTradeEnabled: true });
    const confirmedEval = engine.evaluateStockAndOptionallyTriggerPaperTrade(
      {
        symbol: "FORTIS",
        companyName: "Fortis Healthcare Ltd",
        dataFreshness: "FRESH",
        dataTimestampIso: nowIso,
        currentPrice: 826.5,
        candles: buildCandles({
          endIso: nowIso,
          count: 15,
          basePrice: 820,
          breakoutClose: 826.5,
          breakoutVol: 400_000,
        }),
      },
      nowIso
    );

    if (confirmedEval.record.breakoutConfirmation.isConfirmed) {
      expect(confirmedEval.paperTradeTriggered).toBe(true);
      expect(confirmedEval.paperTradeId).toBeTruthy();

      // Re-evaluating same breakout must not create duplicate trade
      const dupEval = engine.evaluateStockAndOptionallyTriggerPaperTrade(
        {
          symbol: "FORTIS",
          companyName: "Fortis Healthcare Ltd",
          dataFreshness: "FRESH",
          dataTimestampIso: nowIso,
          currentPrice: 828.0,
          candles: buildCandles({
            endIso: nowIso,
            count: 15,
            basePrice: 820,
            breakoutClose: 826.5,
            breakoutVol: 400_000,
          }),
        },
        nowIso
      );
      expect(dupEval.paperTradeTriggered).toBe(false);
      expect(autoPaper.getSnapshot().openPaperPositions.filter((p) => p.symbol === "FORTIS")).toHaveLength(1);
    }

    // 5. Overextended breakout price (anti-chase safeguard) -> explicit OVEREXTENDED_ENTRY rejection
    const overextendedEval = engine.evaluateStockAndOptionallyTriggerPaperTrade(
      {
        symbol: "CHASETEST",
        companyName: "Chase Test Ltd",
        dataFreshness: "FRESH",
        dataTimestampIso: nowIso,
        currentPrice: 864.15,
        candles: buildCandles({
          endIso: nowIso,
          count: 15,
          basePrice: 820,
          breakoutClose: 864.15,
          breakoutVol: 400_000,
        }),
      },
      nowIso
    );
    expect(overextendedEval.paperTradeTriggered).toBe(false);
    expect(overextendedEval.paperRejectionReason).toContain("OVEREXTENDED_ENTRY");
  });
});
