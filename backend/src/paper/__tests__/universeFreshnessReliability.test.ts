/**
 * Phase 26.2.6 — NSE Universe Freshness & Refresh Reliability Tests
 */
import { describe, expect, it } from "vitest";
import {
  AIUniverseProductionService,
  type PersistedUniverseStockRow,
} from "../../ai/breakout/AIUniverseProductionService";
import type { Phase20OhlcvCandle } from "../../../../lib/ai/aiStockPatternPhase20Types";

function makeCandles(endIso: string): Phase20OhlcvCandle[] {
  const endMs = Date.parse(endIso);
  return Array.from({ length: 10 }, (_, i) => {
    const ts = new Date(endMs - (9 - i) * 4 * 3_600_000).toISOString();
    return {
      timestampIso: ts,
      timestampIst: ts,
      open: 100,
      high: 102,
      low: 99,
      close: 101,
      volume: 10_000,
      isComplete: true,
      timeframe: "4H",
    };
  });
}

describe("Phase 26.2.6 — Universe Freshness & Stale Cursor Rotation", () => {
  it("rotates staleCursor past failing head-of-line symbols so early, middle, and late stale symbols all refresh without starvation", async () => {
    const nowMs = Date.parse("2026-12-04T08:00:00.000Z");
    const staleCandles = makeCandles("2026-11-27T07:45:00.000Z");
    const freshCandles = makeCandles("2026-12-04T07:45:00.000Z");

    const symbols = ["FAIL_EARLY", "STALE_EARLY", "STALE_MID", "STALE_LATE"];
    const attemptsBySym = new Map<string, number>();

    let active = 0;
    let peak = 0;
    const svc = new AIUniverseProductionService({
      supabaseClient: null,
      fetchNseUniverseImpl: async () =>
        symbols.map((s) => ({ symbol: s, companyName: s, sector: "NSE_EQ" })),
      fetch4hCandlesImpl: async (sym) => {
        active += 1;
        peak = Math.max(peak, active);
        await new Promise((r) => setTimeout(r, 10));
        active -= 1;
        attemptsBySym.set(sym, (attemptsBySym.get(sym) ?? 0) + 1);
        if (sym === "FAIL_EARLY") {
          throw new Error("HTTP 404");
        }
        return {
          candles: freshCandles,
          currentPrice: 101,
          lastTimestampIso: "2026-12-04T07:45:00.000Z",
        };
      },
    });

    const existing = new Map<string, PersistedUniverseStockRow>(
      symbols.map((s) => [
        s,
        {
          symbol: s,
          companyName: s,
          exchange: "NSE",
          sector: "NSE_EQ",
          currentPrice: 100,
          dataTimestampIso: "2026-11-27T07:45:00.000Z",
          dataFreshness: "STALE",
          priorityScore: 50,
          aiConvictionScore: 50,
          candles: staleCandles,
          sourceProvider: "PERSISTED_FILE",
          lastScannedAtIso: "2026-11-27T07:45:00.000Z",
        },
      ])
    );

    // Batch 1 (size 2): visits FAIL_EARLY + STALE_EARLY
    const b1 = await svc.refreshUniverseBatch({
      existingRowsBySymbol: existing,
      batchSize: 2,
      maxRetries: 2,
      nowMs,
    });
    expect(b1.failedSymbols).toEqual(["FAIL_EARLY"]);
    expect(b1.updatedRows.map((r) => r.symbol)).toEqual(["STALE_EARLY"]);
    // Failed symbol must remain STALE (never fabricated as FRESH)
    expect(existing.get("FAIL_EARLY")?.dataFreshness).toBe("STALE");
    expect(attemptsBySym.get("FAIL_EARLY")).toBe(2);

    // Batch 2 (size 2): MUST rotate to STALE_MID + STALE_LATE (not stuck on FAIL_EARLY)
    const b2 = await svc.refreshUniverseBatch({
      existingRowsBySymbol: existing,
      batchSize: 2,
      maxRetries: 2,
      nowMs,
    });
    expect(b2.updatedRows.map((r) => r.symbol)).toEqual([
      "STALE_MID",
      "STALE_LATE",
    ]);
    expect(existing.get("STALE_MID")?.dataFreshness).toBe("FRESH");
    expect(existing.get("STALE_LATE")?.dataFreshness).toBe("FRESH");
    expect(peak).toBeLessThanOrEqual(4);
  });

  it("handles wrap-around without skipping, prevents overlapping cycles (LOCKED), and preserves progress across restart", async () => {
    const nowMs = Date.parse("2026-12-04T08:00:00.000Z");
    const staleCandles = makeCandles("2026-11-27T07:45:00.000Z");
    const freshCandles = makeCandles("2026-12-04T07:45:00.000Z");
    const symbols = ["FAIL_A", "SYM_B", "FAIL_C", "SYM_D"];

    const svc = new AIUniverseProductionService({
      supabaseClient: null,
      fetchNseUniverseImpl: async () =>
        symbols.map((s) => ({ symbol: s, companyName: s, sector: "NSE_EQ" })),
      fetch4hCandlesImpl: async (sym) => {
        await new Promise((r) => setTimeout(r, 20));
        if (sym.startsWith("FAIL_")) {
          throw new Error("HTTP 404");
        }
        return {
          candles: freshCandles,
          currentPrice: 105,
          lastTimestampIso: "2026-12-04T07:45:00.000Z",
        };
      },
    });

    const existing = new Map<string, PersistedUniverseStockRow>(
      symbols.map((s) => [
        s,
        {
          symbol: s,
          companyName: s,
          exchange: "NSE",
          sector: "NSE_EQ",
          currentPrice: 100,
          dataTimestampIso: "2026-11-27T07:45:00.000Z",
          dataFreshness: "STALE",
          priorityScore: 50,
          aiConvictionScore: 50,
          candles: staleCandles,
          sourceProvider: "PERSISTED_FILE",
          lastScannedAtIso: "2026-11-27T07:45:00.000Z",
        },
      ])
    );

    // Overlap check: concurrent call returns skippedReason: "LOCKED"
    const p1 = svc.refreshUniverseBatch({
      existingRowsBySymbol: existing,
      batchSize: 2,
      nowMs,
    });
    const p2 = svc.refreshUniverseBatch({
      existingRowsBySymbol: existing,
      batchSize: 2,
      nowMs,
    });
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.executed).toBe(true);
    expect(r2.executed).toBe(false);
    expect(r2.skippedReason).toBe("LOCKED");
    const cursorAfterB1 = svc.getRefreshCursorState().staleCursor;

    // Simulate scheduler stop/restart: staleCursor is preserved (not reset to 0)
    svc.stopBackgroundRefreshScheduler();
    expect(svc.getRefreshCursorState().staleCursor).toBe(cursorAfterB1);

    const r3 = await svc.refreshUniverseBatch({
      existingRowsBySymbol: existing,
      batchSize: 2,
      nowMs,
    });
    expect(r3.updatedRows.map((r) => r.symbol)).toEqual(["SYM_D"]);
    expect(existing.get("FAIL_A")?.dataFreshness).toBe("STALE");
    expect(existing.get("FAIL_C")?.dataFreshness).toBe("STALE");
    expect(existing.get("SYM_B")?.dataFreshness).toBe("FRESH");
    expect(existing.get("SYM_D")?.dataFreshness).toBe("FRESH");
  });
});
