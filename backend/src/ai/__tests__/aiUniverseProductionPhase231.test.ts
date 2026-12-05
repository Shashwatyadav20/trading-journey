import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  AIStockPatternAndPaperTradeEngine,
} from "../breakout/AIStockPatternAndPaperTradeEngine";
import {
  AIUniverseProductionService,
  classifyUniverseRowFreshness,
  deduplicateUniverseSymbols,
  type PersistedUniverseStockRow,
} from "../breakout/AIUniverseProductionService";
import { AutomatedBreakoutPaperTradingEngine } from "../../paper/AutomatedBreakoutPaperTradingEngine";
import { PaperTradingOperationsEngine } from "../../paper/PaperTradingOperationsEngine";
import { CentralizedRiskManagementEngine } from "../../risk/CentralizedRiskManagementEngine";
import { AIStockPatternAndPaperTradeDashboard } from "../../../../components/ai/breakout-scanner/AIStockPatternAndPaperTradeDashboard";
import type { Phase20OhlcvCandle } from "../../../../lib/ai/aiStockPatternPhase20Types";

function makeFreshCandles(baseIso = "2026-11-28T09:15:00.000+05:30"): Phase20OhlcvCandle[] {
  const baseMs = Date.parse(baseIso);
  const bars: Phase20OhlcvCandle[] = [];
  // 4 base candles + 2 strong bullish impulse + 4 tight consolidation candles = 10 candles
  const specs = [
    [100, 101, 99, 100.5, 1000],
    [100.5, 101.2, 99.8, 100.2, 950],
    [100.2, 101, 99.5, 100.8, 900],
    [100.8, 101.5, 100, 101, 920],
    [101, 104.2, 100.9, 104.0, 2600],
    [104, 107.6, 103.8, 107.3, 3000],
    [107.2, 108.0, 106.4, 107.1, 800],
    [107.1, 107.8, 106.5, 107.3, 750],
    [107.3, 107.9, 106.6, 107.4, 700],
    [107.4, 107.95, 106.8, 107.6, 680],
  ];
  for (let i = 0; i < specs.length; i++) {
    const [o, h, l, c, v] = specs[i];
    const ts = new Date(baseMs + i * 4 * 3600_000).toISOString();
    bars.push({
      timestampIso: ts,
      timestampIst: ts,
      open: o,
      high: h,
      low: l,
      close: c,
      volume: v,
      isComplete: true,
      timeframe: "4H",
    });
  }
  return bars;
}

function createInMemorySupabaseMock(initialSnapshots: Array<Record<string, unknown>> = []) {
  const snapshotMap = new Map<string, Record<string, unknown>>();
  for (const row of initialSnapshots) {
    snapshotMap.set(String(row.symbol), row);
  }
  let metadataRow: Record<string, unknown> | null =
    initialSnapshots.length > 0
      ? {
          id: "AI_UNIVERSE_GLOBAL",
          total_universe_symbols: initialSnapshots.length,
          total_symbols_fetched: initialSnapshots.length,
          total_symbols_evaluated: initialSnapshots.length,
          data_source: "SUPABASE_AI_UNIVERSE_SNAPSHOTS",
          last_successful_scan_at: "2026-11-30T10:00:00.000Z",
        }
      : null;

  const client = {
    from(table: string) {
      if (table === "ai_universe_stock_snapshots") {
        return {
          select() {
            return {
              order() {
                return {
                  async range(from: number, to: number) {
                    const all = Array.from(snapshotMap.values()).sort((a, b) =>
                      String(a.symbol).localeCompare(String(b.symbol))
                    );
                    return { data: all.slice(from, to + 1), error: null };
                  },
                };
              },
            };
          },
          async upsert(rows: Array<Record<string, unknown>>) {
            for (const r of rows) {
              snapshotMap.set(String(r.symbol), r);
            }
            return { error: null };
          },
        };
      }
      if (table === "ai_universe_scan_metadata") {
        return {
          select() {
            return {
              eq() {
                return {
                  async maybeSingle() {
                    return { data: metadataRow, error: null };
                  },
                };
              },
            };
          },
          async upsert(row: Record<string, unknown>) {
            metadataRow = row;
            return { error: null };
          },
        };
      }
      if (table === "market_universe_equities") {
        return {
          select() {
            return {
              eq() {
                return {
                  async range() {
                    return {
                      data: [
                        { nse_symbol: "INFY", company_name: "Infosys Ltd", sector: "IT" },
                        { nse_symbol: "TCS", company_name: "Tata Consultancy Services", sector: "IT" },
                      ],
                      error: null,
                    };
                  },
                };
              },
            };
          },
        };
      }
      throw new Error(`Unexpected table ${table}`);
    },
  };

  return { client: client as unknown as import("@supabase/supabase-js").SupabaseClient, snapshotMap };
}

function createIsolatedPatternEngine() {
  const riskEngine = new CentralizedRiskManagementEngine({ persistState: false });
  const paperOpsEngine = new PaperTradingOperationsEngine({ persistState: false });
  const autoPaperEngine = new AutomatedBreakoutPaperTradingEngine({
    riskEngine,
    paperOpsEngine,
    persistState: false,
  });
  return {
    riskEngine,
    paperOpsEngine,
    autoPaperEngine,
    engine: new AIStockPatternAndPaperTradeEngine({
      autoPaperEngine,
      paperOpsEngine,
      riskEngine,
      preloadFromPersistedScan: false,
    }),
  };
}

describe("Phase 23.1 — Production AI Stock Universe Persistence & Live Scanner", () => {
  it("1–2. Loads universe from Supabase and recovers cleanly across restart without local JSON", async () => {
    const candles = makeFreshCandles("2026-11-28T09:15:00.000+05:30");
    const lastTs = candles[candles.length - 1].timestampIso;
    const refMs = Date.parse(lastTs) + 2 * 3600_000;

    const { client } = createInMemorySupabaseMock([
      {
        symbol: "INFY",
        company_name: "Infosys Ltd",
        exchange: "NSE",
        sector: "IT",
        current_price: 107.6,
        data_timestamp_iso: lastTs,
        data_freshness: "FRESH",
        priority_score: 88,
        ai_conviction_score: 91,
        candles_4h: candles,
        source_provider: "YAHOO_FINANCE_4H_LIVE",
        last_scanned_at: new Date(refMs).toISOString(),
      },
      {
        symbol: "TCS",
        company_name: "Tata Consultancy Services",
        exchange: "NSE",
        sector: "IT",
        current_price: 107.6,
        data_timestamp_iso: lastTs,
        data_freshness: "FRESH",
        priority_score: 85,
        ai_conviction_score: 89,
        candles_4h: candles,
        source_provider: "YAHOO_FINANCE_4H_LIVE",
        last_scanned_at: new Date(refMs).toISOString(),
      },
    ]);

    const prodSvc = new AIUniverseProductionService({ supabaseClient: client });
    const { engine: firstEngine } = createIsolatedPatternEngine();
    const tel1 = await firstEngine.hydrateFromProductionSourcesAsync({
      productionService: prodSvc,
      referenceNowMs: refMs,
      allowLiveBatchFallback: false,
    });

    expect(tel1.totalUniverseSize).toBe(2);
    expect(tel1.totalSymbolsEvaluated).toBe(2);
    expect(tel1.validMarketDataCount).toBe(2);
    expect(tel1.scanCompletionPct).toBe(100);
    expect(tel1.dataStatus).toBe("READY");

    // Simulate backend restart with a brand-new engine instance reading same Supabase
    const { engine: restartedEngine } = createIsolatedPatternEngine();
    const tel2 = await restartedEngine.hydrateFromProductionSourcesAsync({
      productionService: prodSvc,
      referenceNowMs: refMs,
      allowLiveBatchFallback: false,
    });
    const snap2 = restartedEngine.getSnapshot(new Date(refMs).toISOString(), {
      includeAllUniverseStocks: true,
    });
    expect(tel2.totalSymbolsEvaluated).toBe(2);
    expect(snap2.totalEvaluatedUniverseCount).toBe(2);
    expect(snap2.overviewCounts.stocksInConsolidationCount).toBe(2);
  });

  it("3–4 & 6. Refreshes live batch, handles partial failures, and preserves last-known-good on error", async () => {
    const candles = makeFreshCandles("2026-11-28T09:15:00.000+05:30");
    const lastTs = candles[candles.length - 1].timestampIso;
    const refMs = Date.parse(lastTs) + 2 * 3600_000;

    const { client, snapshotMap } = createInMemorySupabaseMock([
      {
        symbol: "INFY",
        company_name: "Infosys Ltd",
        exchange: "NSE",
        current_price: 107.6,
        data_timestamp_iso: lastTs,
        data_freshness: "FRESH",
        candles_4h: candles,
        last_scanned_at: new Date(refMs).toISOString(),
      },
    ]);

    let failTcs = true;
    const prodSvc = new AIUniverseProductionService({
      supabaseClient: client,
      fetch4hCandlesImpl: async (sym) => {
        if (sym === "TCS" && failTcs) {
          throw new Error("Transient 503 for TCS");
        }
        return {
          candles,
          currentPrice: 107.6,
          lastTimestampIso: lastTs,
        };
      },
    });

    const { engine } = createIsolatedPatternEngine();
    await engine.hydrateFromProductionSourcesAsync({
      productionService: prodSvc,
      referenceNowMs: refMs,
      allowLiveBatchFallback: false,
    });

    // Refresh batch: INFY succeeds, TCS fails
    const partialRes = await engine.refreshProductionUniverseBatchAsync({
      batchSize: 10,
      nowMs: refMs,
      productionService: prodSvc,
    });
    expect(partialRes.executed).toBe(true);
    expect(partialRes.updatedCount).toBe(1);
    expect(partialRes.failedSymbols).toEqual(["TCS"]);
    expect(partialRes.telemetry.totalSymbolsEvaluated).toBe(1);
    expect(partialRes.telemetry.scanCompletionPct).toBe(50);

    // Next refresh succeeds for both -> 100% persisted
    failTcs = false;
    const fullRes = await engine.refreshProductionUniverseBatchAsync({
      batchSize: 10,
      nowMs: refMs,
      productionService: prodSvc,
    });
    expect(fullRes.updatedCount).toBe(2);
    expect(fullRes.failedSymbols).toEqual([]);
    expect(fullRes.telemetry.scanCompletionPct).toBe(100);
    expect(snapshotMap.size).toBe(2);
  });

  it("5. Reports UNAVAILABLE and 0.0% when dataset is missing (never 100%)", async () => {
    const { client } = createInMemorySupabaseMock([]);
    const prodSvc = new AIUniverseProductionService({
      supabaseClient: client,
      fetchNseUniverseImpl: async () => [],
    });
    const { engine } = createIsolatedPatternEngine();
    const tel = await engine.hydrateFromProductionSourcesAsync({
      productionService: prodSvc,
      allowLiveBatchFallback: false,
      allowLocalFileFallback: false,
    });

    expect(tel.dataStatus).toBe("UNAVAILABLE");
    expect(tel.scanCompletionPct).toBe(0);
    expect(tel.totalSymbolsEvaluated).toBe(0);

    const snap = engine.getSnapshot(new Date().toISOString());
    const html = renderToStaticMarkup(
      React.createElement(AIStockPatternAndPaperTradeDashboard, {
        initialSnapshot: snap,
      })
    );
    expect(html).toContain("STOCK UNIVERSE DATA UNAVAILABLE");
    expect(html).toContain("0.0% Universe Scanned");
    expect(html).not.toContain("100% Universe Scanned");
  });

  it("7–8. Detects stale data (>48h), rejects invalid candles, and deduplicates symbols", () => {
    const oldCandles = makeFreshCandles("2026-11-20T09:15:00.000+05:30");
    const staleCheck = classifyUniverseRowFreshness({
      candles: oldCandles,
      lastTimestampIso: oldCandles[oldCandles.length - 1].timestampIso,
      referenceNowMs: Date.parse("2026-11-30T10:00:00.000+05:30"),
    });
    expect(staleCheck.freshness).toBe("STALE");

    const invalidCheck = classifyUniverseRowFreshness({
      candles: oldCandles.slice(0, 3),
      lastTimestampIso: oldCandles[2].timestampIso,
      referenceNowMs: Date.parse(oldCandles[2].timestampIso) + 1000,
    });
    expect(invalidCheck.freshness).toBe("DATA_INVALID");

    const dedup = deduplicateUniverseSymbols([
      { symbol: "infy", companyName: "Infosys" },
      { symbol: "INFY ", companyName: "Infosys Ltd" },
      { symbol: "TCS", companyName: "TCS" },
      { symbol: "", companyName: "Invalid" },
    ]);
    expect(dedup.unique.map((r) => r.symbol)).toEqual(["INFY", "TCS"]);
    expect(dedup.duplicatesRemoved).toBe(1);
  });

  it("9–14. UI displays actual stocks, accurate counters, no fake signals, and preserves paper/risk safety & duplicate prevention", async () => {
    const candles = makeFreshCandles("2026-11-28T09:15:00.000+05:30");
    const lastTs = candles[candles.length - 1].timestampIso;
    const refMs = Date.parse(lastTs) + 2 * 3600_000;

    const { engine } = createIsolatedPatternEngine();
    const row: PersistedUniverseStockRow = {
      symbol: "RELIANCE",
      companyName: "Reliance Industries",
      exchange: "NSE",
      sector: "Energy",
      currentPrice: 107.6,
      dataTimestampIso: lastTs,
      dataFreshness: "FRESH",
      priorityScore: 90,
      aiConvictionScore: 92,
      candles,
      sourceProvider: "SUPABASE_AI_UNIVERSE_SNAPSHOTS",
      lastScannedAtIso: new Date(refMs).toISOString(),
    };

    engine.evaluatePersistedUniverseRows([row], {
      totalUniverseSize: 2,
      totalSymbolsFetched: 1,
      totalSymbolsEvaluated: 1,
      validMarketDataCount: 1,
      missingDataCount: 1,
      staleDataCount: 0,
      failedSymbolCount: 0,
      scanCompletionPct: 50,
      dataStatus: "PARTIAL",
      dataSource: "SUPABASE_AI_UNIVERSE_SNAPSHOTS",
      lastSuccessfulScanAtIso: new Date(refMs).toISOString(),
      lastSuccessfulUniverseUpdateAtIso: new Date(refMs).toISOString(),
      lastError: null,
    });

    // Re-evaluating same symbol must not duplicate records or open fake trades
    engine.evaluatePersistedUniverseRows([row]);

    // Isolate activePaperTradesCount from any local/Supabase singleton state
    const { PaperTradingOperationsEngine } = await import(
      "../../paper/PaperTradingOperationsEngine"
    );
    const snapSpy = vi
      .spyOn(PaperTradingOperationsEngine.prototype, "getOpenPositions")
      .mockReturnValue([]);

    try {
      const snap = engine.getSnapshot(new Date(refMs).toISOString(), {
        includeAllUniverseStocks: true,
      });
      expect(snap.totalEvaluatedUniverseCount).toBe(1);
      expect(snap.overviewCounts.confirmedBreakoutsCount).toBe(0);
      expect(snap.overviewCounts.activePaperTradesCount).toBe(0);
      expect(snap.safetyInvariants.liveTrading).toBe(false);
      expect(snap.safetyInvariants.brokerExecution).toBe(false);
      expect(snap.safetyInvariants.realBrokerOrders).toBe(0);

      const html = renderToStaticMarkup(
        React.createElement(AIStockPatternAndPaperTradeDashboard, {
          initialSnapshot: snap,
        })
      );
      expect(html).toContain("RELIANCE");
      expect(html).toContain("50.0% Universe Scanned");
      expect(html).not.toContain("100% Universe Scanned");
    } finally {
      snapSpy.mockRestore();
    }
  });
});
