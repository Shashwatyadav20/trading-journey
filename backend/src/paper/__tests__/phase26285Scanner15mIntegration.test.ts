import { describe, expect, it } from "vitest";
import {
  AIStockPatternAndPaperTradeEngine,
  evaluate15mBreakoutConfirmation,
} from "../../ai/breakout/AIStockPatternAndPaperTradeEngine";
import {
  fetchYahoo15mCandlesForSymbol,
  type PersistedUniverseStockRow,
} from "../../ai/breakout/AIUniverseProductionService";
import { BreakoutRetestLifecycleManager } from "../../ai/breakout/BreakoutRetestLifecycleManager";
import { AutomatedBreakoutPaperTradingEngine } from "../AutomatedBreakoutPaperTradingEngine";
import { CentralizedRiskManagementEngine } from "../../risk/CentralizedRiskManagementEngine";
import { PaperTradingOperationsEngine } from "../PaperTradingOperationsEngine";
import type { Phase20OhlcvCandle } from "../../../../lib/ai/aiStockPatternPhase20Types";

function make4hReadyRow(
  symbol: string,
  baseIso = "2026-12-08T04:00:00.000Z"
): PersistedUniverseStockRow {
  const baseMs = Date.parse(baseIso);
  const c = (
    offsetHours: number,
    o: number,
    h: number,
    l: number,
    cl: number,
    vol = 100_000
  ): Phase20OhlcvCandle => ({
    timestampIso: new Date(baseMs + offsetHours * 3_600_000).toISOString(),
    open: o,
    high: h,
    low: l,
    close: cl,
    volume: vol,
    isComplete: true,
    timeframe: "4H",
  });
  return {
    symbol,
    companyName: `${symbol} Ltd`,
    exchange: "NSE",
    sector: "IT",
    currentPrice: 116.4,
    dataTimestampIso: baseIso,
    dataFreshness: "FRESH",
    priorityScore: 80,
    aiConvictionScore: 75,
    candles: [
      c(-24, 100, 102, 99, 101, 100_000),
      c(-20, 101, 109, 100, 108, 220_000),
      c(-16, 108, 117, 107, 116, 250_000),
      c(-12, 116, 117.0, 114.5, 115.2, 70_000),
      c(-8, 115.2, 116.5, 114.6, 115.8, 65_000),
      c(-4, 115.8, 116.9, 114.8, 116.4, 60_000),
    ],
    sourceProvider: "YAHOO_FINANCE_NSE",
    lastScannedAtIso: baseIso,
  };
}

function makeIneligibleRow(
  symbol: string,
  baseIso = "2026-12-08T04:00:00.000Z"
): PersistedUniverseStockRow {
  const baseMs = Date.parse(baseIso);
  const flat = Array.from({ length: 6 }, (_, i) => ({
    timestampIso: new Date(baseMs - (24 - i * 4) * 3_600_000).toISOString(),
    open: 100,
    high: 100.5,
    low: 99.5,
    close: 100,
    volume: 10_000,
    isComplete: true,
    timeframe: "4H" as const,
  }));
  return {
    symbol,
    companyName: `${symbol} Flat`,
    exchange: "NSE",
    sector: "IT",
    currentPrice: 100,
    dataTimestampIso: baseIso,
    dataFreshness: "FRESH",
    priorityScore: 10,
    aiConvictionScore: 10,
    candles: flat,
    sourceProvider: "YAHOO_FINANCE_NSE",
    lastScannedAtIso: baseIso,
  };
}

function makeYahoo15mMockFetch(
  symbolHandlers: Record<
    string,
    {
      status?: number;
      throwErr?: boolean;
      barStartSec: number;
      o: number;
      h: number;
      l: number;
      c: number;
      metaSymbol?: string;
      marketTimeSec?: number;
    }
  >
): { fetchImpl: typeof fetch; calledUrls: string[] } {
  const calledUrls: string[] = [];
  const fetchImpl = (async (input: RequestInfo | URL) => {
    const url = String(input);
    calledUrls.push(url);
    const match = url.match(/chart\/([^.?]+)/);
    const sym = decodeURIComponent(match?.[1] ?? "").replace(/\.NS$/i, "");
    const cfg = symbolHandlers[sym];
    if (!cfg || cfg.throwErr) {
      throw new Error(`Mock Yahoo error for ${sym}`);
    }
    if (cfg.status && cfg.status >= 400) {
      return new Response("err", { status: cfg.status });
    }
    const payload = {
      chart: {
        result: [
          {
            meta: {
              symbol: cfg.metaSymbol ?? `${sym}.NS`,
              exchangeName: "NSI",
              regularMarketPrice: cfg.c,
              regularMarketTime: cfg.marketTimeSec ?? cfg.barStartSec + 900,
              exchangeDataDelayedBy: 15,
            },
            timestamp: [cfg.barStartSec],
            indicators: {
              quote: [
                {
                  open: [cfg.o],
                  high: [cfg.h],
                  low: [cfg.l],
                  close: [cfg.c],
                  volume: [50_000],
                },
              ],
            },
          },
        ],
      },
    };
    return new Response(JSON.stringify(payload), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  return { fetchImpl, calledUrls };
}

function makeEngine(
  fetchImpl: typeof fetch,
  options?: { cacheTtlMs?: number }
) {
  const paperOps = new PaperTradingOperationsEngine();
  const risk = new CentralizedRiskManagementEngine();
  const autoPaper = new AutomatedBreakoutPaperTradingEngine();
  const lifecycle = new BreakoutRetestLifecycleManager(() => null);
  const engine = new AIStockPatternAndPaperTradeEngine({
    autoPaperEngine: autoPaper,
    paperOpsEngine: paperOps,
    riskEngine: risk,
    lifecycleManager: lifecycle,
    autoPaperTradeEnabled: false,
    candles15mCacheTtlMs: options?.cacheTtlMs ?? 180_000,
    candles15mSpacingMs: 0,
    fetch15mCandles: (sym, nowMs) =>
      fetchYahoo15mCandlesForSymbol(sym, fetchImpl, 5_000, nowMs),
  });
  engine.updateAutomationControls({
    autoPaperTradeEnabled: false,
    entriesPaused: true,
  });
  return { engine, paperOps };
}

describe("Phase 26.2.85 — Production Scanner 15M Breakout Integration", () => {
  it("1–5. Fetches 15M ONLY for eligible 4H setups via Yahoo HTTP, confirms on close > 4H resistance, removes from BREAKOUT_READY, moves to BREAKOUT_CONFIRMED, and preserves DELAYED + 4H level", async () => {
    const baseIso = "2026-12-08T04:00:00.000Z";
    const barStartSec = Math.floor(Date.parse("2026-12-08T05:00:00.000Z") / 1000);
    const evalNowIso = "2026-12-08T05:20:00.000Z"; // > 15m after barStart -> complete
    const { fetchImpl, calledUrls } = makeYahoo15mMockFetch({
      INFY: {
        barStartSec,
        o: 116.5,
        h: 118.6,
        l: 116.4,
        c: 118.2, // strictly > 117.0 locked 4H resistance
      },
      FLATSTOCK: {
        barStartSec,
        o: 100,
        h: 100,
        l: 100,
        c: 100,
      },
    });

    const { engine, paperOps } = makeEngine(fetchImpl);
    const beforeOpen = paperOps.getOpenPositions().length;

    await engine.evaluatePersistedUniverseRowsAsync(
      [make4hReadyRow("INFY", baseIso), makeIneligibleRow("FLATSTOCK", baseIso)],
      null,
      evalNowIso
    );

    // Only eligible INFY was fetched; FLATSTOCK was skipped
    expect(calledUrls.length).toBe(1);
    expect(calledUrls[0]).toContain("INFY.NS");
    expect(calledUrls[0]).toContain("interval=15m");

    const snap = engine.getSnapshot(evalNowIso);
    const infy = snap.evaluatedStocks.find((s) => s.symbol === "INFY")!;
    expect(infy.consolidationLifecycleState).toBe("BREAKOUT_CONFIRMED");
    expect(infy.consolidation.consolidationHigh).toBe(117);
    expect(infy.breakoutConfirmation.breakoutTriggerPrice).toBe(117);
    expect(infy.breakoutConfirmation.confirmationPrice).toBe(118.2);
    expect(infy.priceStatus).toBe("DELAYED");
    // Mutually exclusive: removed from BREAKOUT_READY, included in BREAKOUT_CONFIRMED
    expect(
      snap.evaluatedStocks.filter(
        (s) => s.consolidationLifecycleState === "BREAKOUT_READY"
      )
    ).toHaveLength(0);
    expect(
      snap.evaluatedStocks.filter(
        (s) => s.consolidationLifecycleState === "BREAKOUT_CONFIRMED"
      )
    ).toHaveLength(1);
    // Retest lifecycle intact
    expect(infy.retestLifecycle).toBeTruthy();
    expect(infy.retestLifecycle!.breakoutLevel).toBe(117);
    // Zero paper trades or broker orders
    expect(infy.activePaperTradeId).toBeNull();
    expect(paperOps.getOpenPositions().length).toBe(beforeOpen);
  });

  it("6–7. Rejects wick-only and incomplete 15M candles during real evaluatePersistedUniverseRowsAsync", async () => {
    const baseIso = "2026-12-08T04:00:00.000Z";
    const barStartSec = Math.floor(Date.parse("2026-12-08T05:00:00.000Z") / 1000);

    // Case A: Wick above 117, close 116.8 -> stays BREAKOUT_READY
    const wickMock = makeYahoo15mMockFetch({
      TCS: { barStartSec, o: 116.5, h: 118.4, l: 116.2, c: 116.8 },
    });
    const { engine: engWick } = makeEngine(wickMock.fetchImpl);
    await engWick.evaluatePersistedUniverseRowsAsync(
      [make4hReadyRow("TCS", baseIso)],
      null,
      "2026-12-08T05:20:00.000Z"
    );
    const tcsWick = engWick
      .getSnapshot("2026-12-08T05:20:00.000Z")
      .evaluatedStocks.find((s) => s.symbol === "TCS")!;
    expect(tcsWick.consolidationLifecycleState).toBe("BREAKOUT_READY");
    expect(tcsWick.breakoutConfirmation.protectionFlags.wickOnlyBreakoutBlocked).toBe(true);

    // Case B: Incomplete 15M candle (now is 5m after barStart, < 15m) -> stays BREAKOUT_READY
    const incMock = makeYahoo15mMockFetch({
      WIPRO: {
        barStartSec,
        o: 116.5,
        h: 119.0,
        l: 116.4,
        c: 118.9,
        marketTimeSec: barStartSec + 300,
      },
    });
    const { engine: engInc } = makeEngine(incMock.fetchImpl);
    await engInc.evaluatePersistedUniverseRowsAsync(
      [make4hReadyRow("WIPRO", baseIso)],
      null,
      "2026-12-08T05:05:00.000Z"
    );
    const wiproInc = engInc
      .getSnapshot("2026-12-08T05:05:00.000Z")
      .evaluatedStocks.find((s) => s.symbol === "WIPRO")!;
    expect(wiproInc.consolidationLifecycleState).toBe("BREAKOUT_READY");
    expect(wiproInc.breakoutConfirmation.protectionFlags.incompleteCandleBlocked).toBe(true);
  });

  it("8–9. Stale/missing 15M data and symbol mismatch fail closed", async () => {
    const baseIso = "2026-12-08T04:00:00.000Z";
    // Market time 96h old -> STALE
    const oldBarSec = Math.floor(Date.parse("2026-12-04T05:00:00.000Z") / 1000);
    const staleMock = makeYahoo15mMockFetch({
      SBIN: {
        barStartSec: oldBarSec,
        o: 116.5,
        h: 119.0,
        l: 116.4,
        c: 118.9,
        marketTimeSec: oldBarSec + 900,
      },
    });
    const { engine: engStale } = makeEngine(staleMock.fetchImpl);
    await engStale.evaluatePersistedUniverseRowsAsync(
      [make4hReadyRow("SBIN", baseIso)],
      null,
      "2026-12-08T05:20:00.000Z"
    );
    const sbin = engStale
      .getSnapshot("2026-12-08T05:20:00.000Z")
      .evaluatedStocks.find((s) => s.symbol === "SBIN")!;
    expect(sbin.consolidationLifecycleState).toBe("BREAKOUT_READY");
    expect(sbin.breakoutConfirmation.protectionFlags.staleDataBlocked).toBe(true);

    // Symbol/exchange mismatch check
    const mismatch = evaluate15mBreakoutConfirmation({
      symbol: "OTHER",
      expectedSymbol: "SBIN",
      exchange: "BSE",
      expectedExchange: "NSE",
      breakoutLevel: 117,
      setupState: "BREAKOUT_READY",
      candles15m: [
        {
          timestampIso: "2026-12-08T05:00:00.000Z",
          open: 116,
          high: 119,
          low: 116,
          close: 118,
          volume: 1000,
          isComplete: true,
        },
      ],
      candles15mFreshness: "FRESH",
    });
    expect(mismatch.confirmed).toBe(false);
    expect(mismatch.identityMismatchBlocked).toBe(true);
  });

  it("10–11. Repeated scan uses 15M cache without duplicate confirmation, and one failed symbol does not block later eligible symbols", async () => {
    const baseIso = "2026-12-08T04:00:00.000Z";
    const barStartSec = Math.floor(Date.parse("2026-12-08T05:00:00.000Z") / 1000);
    const evalNowIso = "2026-12-08T05:20:00.000Z";

    const { fetchImpl, calledUrls } = makeYahoo15mMockFetch({
      FAILSYM: { barStartSec, o: 116, h: 118, l: 116, c: 118, throwErr: true },
      GOODSYM: { barStartSec, o: 116.5, h: 118.5, l: 116.4, c: 118.2 },
    });

    const { engine } = makeEngine(fetchImpl, { cacheTtlMs: 180_000 });

    await engine.evaluatePersistedUniverseRowsAsync(
      [make4hReadyRow("FAILSYM", baseIso), make4hReadyRow("GOODSYM", baseIso)],
      null,
      evalNowIso
    );

    const snap1 = engine.getSnapshot(evalNowIso);
    const failRec = snap1.evaluatedStocks.find((s) => s.symbol === "FAILSYM")!;
    const goodRec = snap1.evaluatedStocks.find((s) => s.symbol === "GOODSYM")!;
    // Failed symbol fails closed; GOODSYM still confirms cleanly!
    expect(failRec.consolidationLifecycleState).toBe("BREAKOUT_READY");
    expect(goodRec.consolidationLifecycleState).toBe("BREAKOUT_CONFIRMED");

    // Second scan within TTL uses cached GOODSYM (no redundant HTTP fetch) and does not duplicate confirmation
    const callsAfterFirst = calledUrls.length;
    await engine.evaluatePersistedUniverseRowsAsync(
      [make4hReadyRow("GOODSYM", baseIso)],
      null,
      evalNowIso
    );
    expect(calledUrls.length).toBe(callsAfterFirst);
  });
});
