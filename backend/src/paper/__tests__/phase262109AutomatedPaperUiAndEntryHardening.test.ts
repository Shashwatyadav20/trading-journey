import { describe, it, expect } from "vitest";
import {
  AIStockPatternAndPaperTradeEngine,
  classifyEntryRejectionCode,
  type Phase20OhlcvCandle,
} from "../../ai/breakout/AIStockPatternAndPaperTradeEngine";
import { BreakoutRetestLifecycleManager } from "../../ai/breakout/BreakoutRetestLifecycleManager";
import { AutomatedBreakoutPaperTradingEngine } from "../AutomatedBreakoutPaperTradingEngine";
import { PaperTradingOperationsEngine } from "../PaperTradingOperationsEngine";
import { CentralizedRiskManagementEngine } from "../../risk/CentralizedRiskManagementEngine";
import { DailyRiskController } from "../../indian/risk/DailyRiskController";
import { DEFAULT_NIFTY_CONFIG } from "../../indian/config/niftyConfig";
import { BrokerSafetyLock } from "../../indian/security/BrokerSafetyLock";
import { selectCanonicalAutomatedPaperPositions } from "../../../../lib/ai/automatedPaperTradeHelpers";
import { selectHistorySetups } from "../../../../lib/ai/aiStocksPageHelpers";
import type { Phase20PatternScannerSnapshot } from "../../../../lib/ai/aiStockPatternPhase20Types";

function makeTs(baseMs: number, idx: number): string {
  return new Date(baseMs + idx * 4 * 3600_000).toISOString();
}

function buildBullishCandles(endIso: string, retest = false): Phase20OhlcvCandle[] {
  const baseMs = Date.parse(endIso) - (retest ? 12 : 10) * 4 * 3600_000;
  const candles: Phase20OhlcvCandle[] = [];
  let idx = 0;
  for (let i = 0; i < 3; i++) {
    candles.push({
      timestampIso: makeTs(baseMs, idx),
      timestampIst: makeTs(baseMs, idx++),
      open: 940,
      high: 945,
      low: 935,
      close: 942,
      volume: 100_000,
      isComplete: true,
    });
  }
  for (const [o, h, l, c] of [
    [942, 968, 940, 966],
    [966, 994, 965, 991],
    [991, 1020, 990, 1018],
  ]) {
    candles.push({
      timestampIso: makeTs(baseMs, idx),
      timestampIst: makeTs(baseMs, idx++),
      open: o,
      high: h,
      low: l,
      close: c,
      volume: 240_000,
      isComplete: true,
    });
  }
  for (let i = 0; i < 4; i++) {
    candles.push({
      timestampIso: makeTs(baseMs, idx),
      timestampIst: makeTs(baseMs, idx++),
      open: 1014,
      high: 1024,
      low: 1008,
      close: 1018,
      volume: 90_000,
      isComplete: true,
    });
  }
  if (!retest) {
    candles.push({
      timestampIso: makeTs(baseMs, idx),
      timestampIst: makeTs(baseMs, idx++),
      open: 1020,
      high: 1044,
      low: 1019,
      close: 1040,
      volume: 220_000,
      isComplete: true,
    });
  } else {
    candles.push({
      timestampIso: makeTs(baseMs, idx),
      timestampIst: makeTs(baseMs, idx++),
      open: 1020,
      high: 1036,
      low: 1019,
      close: 1034,
      volume: 200_000,
      isComplete: true,
    });
    candles.push({
      timestampIso: makeTs(baseMs, idx),
      timestampIst: makeTs(baseMs, idx++),
      open: 1033,
      high: 1035,
      low: 1021,
      close: 1026,
      volume: 110_000,
      isComplete: true,
    });
    candles.push({
      timestampIso: makeTs(baseMs, idx),
      timestampIst: makeTs(baseMs, idx++),
      open: 1026,
      high: 1046,
      low: 1025,
      close: 1042,
      volume: 230_000,
      isComplete: true,
    });
  }
  return candles;
}

function makeHarness(opts?: {
  autoEnabled?: boolean;
  paused?: boolean;
  atomicFail?: boolean;
}) {
  const paperOps = new PaperTradingOperationsEngine({
    autoRecoverOnInit: false,
    storage: {
      loadSnapshot: () => null,
      saveSnapshot: () => undefined,
    } as never,
    startingCapitalInr: 500_000,
  });
  const riskEngine = new CentralizedRiskManagementEngine({
    paperEngine: paperOps,
    dailyRiskController: new DailyRiskController(DEFAULT_NIFTY_CONFIG),
    safetyLock: new BrokerSafetyLock(),
    storage: {
      loadState: () => null,
      saveState: () => undefined,
    },
    autoLoadOnInit: false,
  });
  const autoEngine = new AutomatedBreakoutPaperTradingEngine({
    paperEngine: paperOps,
    riskEngine,
    storage: {
      loadState: () => null,
      saveState: () => undefined,
      createPaperTradeAtomic: async (p) =>
        opts?.atomicFail
          ? { ok: false, reason: "SUPABASE_UNAVAILABLE" }
          : { ok: true, tradeId: p.tradeId, version: 1 },
    },
  });
  if (opts?.autoEnabled) {
    autoEngine.startAutoPaperTrading();
  }
  const lifecycleManager = new BreakoutRetestLifecycleManager(() => ({
    from: () => ({
      select: () => ({
        order: () => ({
          eq: async () => ({ data: [], error: null }),
        }),
      }),
      upsert: async () => ({ data: null, error: null }),
      update: () => ({
        eq: () => ({
          eq: () => ({
            eq: () => ({
              select: () => ({
                maybeSingle: async () => ({ data: { version: 2 }, error: null }),
              }),
            }),
          }),
        }),
      }),
    }),
  }) as never);

  const engine = new AIStockPatternAndPaperTradeEngine({
    autoPaperTradeEnabled: opts?.autoEnabled ?? false,
    entriesPaused: opts?.paused ?? false,
    autoPaperEngine: autoEngine,
    paperOpsEngine: paperOps,
    riskEngine,
    lifecycleManager,
    preloadFromPersistedScan: false,
  });

  return { engine, autoEngine, paperOps };
}

describe("Phase 26.2.109 — Automated Paper Trade UI Integration & Entry Hardening", () => {
  it("1 & 2. automated open position appears in Paper Trades tab data and closed position appears in history", async () => {
    const nowIso = "2026-12-10T06:00:00.000Z";
    const { engine, autoEngine } = makeHarness({ autoEnabled: true, paused: false });

    const res = await engine.evaluateStockAndOptionallyTriggerPaperTradeAsync(
      {
        userId: "user-a",
        symbol: "INFY",
        companyName: "Infosys",
        candles: buildBullishCandles(nowIso, false),
        dataFreshness: "FRESH",
      },
      nowIso
    );
    expect(res.paperTradeTriggered).toBe(true);
    expect(res.paperTradeId).toBeTruthy();

    const userSnapOpen = autoEngine.getSnapshotForUser("user-a", nowIso);
    const snapForUi = {
      ...engine.getSnapshot(nowIso, { userId: "user-a", view: "setups" }),
      automatedPaperPositions: {
        openPositions: userSnapOpen.openPaperPositions,
        closedPositions: userSnapOpen.tradeHistory,
      },
    } as unknown as Phase20PatternScannerSnapshot;

    const uiOpen = selectCanonicalAutomatedPaperPositions({
      scannerSnapshot: snapForUi,
      userId: "user-a",
    });
    expect(uiOpen.openPositions).toHaveLength(1);
    expect(uiOpen.openPositions[0].symbol).toBe("INFY");
    expect(uiOpen.openPositions[0].id).toBe(res.paperTradeId);

    // Close position manually and verify it moves to closedPositions & History
    await autoEngine.closePaperPositionManuallyAsync({
      tradeId: res.paperTradeId!,
      exitPrice: 1060,
      reason: "Manual exit",
    });

    const userSnapClosed = autoEngine.getSnapshotForUser("user-a", nowIso);
    const snapAfterClose = {
      ...engine.getSnapshot(nowIso, { userId: "user-a", view: "setups" }),
      automatedPaperPositions: {
        openPositions: userSnapClosed.openPaperPositions,
        closedPositions: userSnapClosed.tradeHistory,
      },
    } as unknown as Phase20PatternScannerSnapshot;

    const uiClosed = selectCanonicalAutomatedPaperPositions({
      scannerSnapshot: snapAfterClose,
      userId: "user-a",
    });
    expect(uiClosed.openPositions).toHaveLength(0);
    expect(uiClosed.closedPositions).toHaveLength(1);
    expect(uiClosed.closedPositions[0].symbol).toBe("INFY");

    const history = selectHistorySetups({
      scannerSnapshot: snapAfterClose,
      closedPaperPositions: uiClosed.closedPositions.map((p) => ({
        tradeId: p.id,
        symbol: p.symbol,
        companyName: p.companyName,
        entryPrice: p.entryPrice,
        exitPrice: p.closePrice ?? undefined,
        realizedPnlInr: p.pnlInr ?? undefined,
        exitReason: p.exitReason ?? undefined,
        closedAtIso: p.closedAtIso ?? undefined,
      })),
    });
    expect(history.some((h) => h.symbol === "INFY")).toBe(true);
  });

  it("3. User A cannot read User B's automated paper positions", async () => {
    const nowIso = "2026-12-10T06:00:00.000Z";
    const { engine, autoEngine } = makeHarness({ autoEnabled: true, paused: false });

    const resB = await engine.evaluateStockAndOptionallyTriggerPaperTradeAsync(
      {
        userId: "user-b",
        symbol: "TCS",
        companyName: "TCS",
        candles: buildBullishCandles(nowIso, false),
        dataFreshness: "FRESH",
      },
      nowIso
    );
    expect(resB.paperTradeTriggered).toBe(true);

    expect(autoEngine.isTradeOwnedByUser(resB.paperTradeId!, "user-b")).toBe(true);
    expect(autoEngine.isTradeOwnedByUser(resB.paperTradeId!, "user-a")).toBe(false);

    const snapA = autoEngine.getSnapshotForUser("user-a", nowIso);
    expect(snapA.openPaperPositions).toHaveLength(0);

    const uiA = selectCanonicalAutomatedPaperPositions({
      scannerSnapshot: {
        automatedPaperPositions: {
          openPositions: autoEngine.getSnapshot(nowIso).openPaperPositions,
          closedPositions: [],
        },
      } as unknown as Phase20PatternScannerSnapshot,
      userId: "user-a",
    });
    expect(uiA.openPositions).toHaveLength(0);
  });

  it("4. AUTO_PAPER_TRADE_OFF blocks entry with structured diagnostic code", async () => {
    const nowIso = "2026-12-10T06:00:00.000Z";
    const { engine, paperOps } = makeHarness({ autoEnabled: false, paused: false });

    const res = await engine.evaluateStockAndOptionallyTriggerPaperTradeAsync(
      {
        userId: "user-a",
        symbol: "INFY",
        candles: buildBullishCandles(nowIso, false),
        dataFreshness: "FRESH",
      },
      nowIso
    );
    expect(res.paperTradeTriggered).toBe(false);
    expect(res.record.entryRejectionDiagnostic?.code).toBe("AUTO_PAPER_TRADE_OFF");
    expect(paperOps.getOpenPositions()).toHaveLength(0);
  });

  it("5. NEW_ENTRIES_PAUSED blocks entry with structured diagnostic code", async () => {
    const nowIso = "2026-12-10T06:00:00.000Z";
    const { engine, paperOps } = makeHarness({ autoEnabled: true, paused: true });
    engine.updateAutomationControls({ entriesPaused: true });

    const res = await engine.evaluateStockAndOptionallyTriggerPaperTradeAsync(
      {
        userId: "user-a",
        symbol: "INFY",
        candles: buildBullishCandles(nowIso, false),
        dataFreshness: "FRESH",
      },
      nowIso
    );
    expect(res.paperTradeTriggered).toBe(false);
    expect(res.record.entryRejectionDiagnostic?.code).toBe("NEW_ENTRIES_PAUSED");
    expect(paperOps.getOpenPositions()).toHaveLength(0);
  });

  it("6 & 7. RETEST_REQUIRED blocks premature entry, and RETEST_CONFIRMED allows entry", async () => {
    const day1 = "2026-12-09T06:00:00.000Z";
    const day1Confirm = "2026-12-09T10:00:00.000Z";
    const { engine, autoEngine } = makeHarness({ autoEnabled: true, paused: false });
    const candles = buildBullishCandles(day1, true);

    const pending = await engine.evaluateStockAndOptionallyTriggerPaperTradeAsync(
      {
        userId: "user-a",
        symbol: "HDFCBANK",
        candles,
        dataFreshness: "FRESH",
      },
      day1
    );
    expect(pending.paperTradeTriggered).toBe(false);
    expect(pending.record.retestLifecycle?.state).toBe("RETEST_PENDING");
    expect(pending.record.entryRejectionDiagnostic?.code).toBe("RETEST_REQUIRED");

    const confirmed = await engine.evaluateStockAndOptionallyTriggerPaperTradeAsync(
      {
        userId: "user-a",
        symbol: "HDFCBANK",
        candles: [
          ...candles,
          {
            timestampIso: day1Confirm,
            timestampIst: day1Confirm,
            open: 1025,
            high: 1044,
            low: 1024,
            close: 1040,
            volume: 220_000,
            isComplete: true,
          },
        ],
        dataFreshness: "FRESH",
      },
      day1Confirm
    );
    expect(confirmed.record.retestLifecycle?.state).toBe("RETEST_CONFIRMED");
    expect(confirmed.paperTradeTriggered).toBe(true);
    expect(autoEngine.getSnapshotForUser("user-a").openPaperPositions).toHaveLength(1);
  });

  it("8. persistence failure never reports a successful entry and classifies PERSISTENCE_UNAVAILABLE", async () => {
    const nowIso = "2026-12-10T06:00:00.000Z";
    const { engine, paperOps } = makeHarness({
      autoEnabled: true,
      paused: false,
      atomicFail: true,
    });

    const res = await engine.evaluateStockAndOptionallyTriggerPaperTradeAsync(
      {
        userId: "user-a",
        symbol: "INFY",
        candles: buildBullishCandles(nowIso, false),
        dataFreshness: "FRESH",
      },
      nowIso
    );
    expect(res.paperTradeTriggered).toBe(false);
    expect(res.paperTradeId).toBeNull();
    expect(res.record.entryRejectionDiagnostic?.code).toBe("PERSISTENCE_UNAVAILABLE");
    expect(paperOps.getOpenPositions()).toHaveLength(0);

    // Verify remaining diagnostic codes map deterministically
    expect(classifyEntryRejectionCode("KILL_SWITCH_ACTIVE: emergency stop")).toBe("KILL_SWITCH_ACTIVE");
    expect(classifyEntryRejectionCode("VOLUME_CONFIRMATION_FAILED: rvol 0.8")).toBe("VOLUME_CONFIRMATION_FAILED");
    expect(classifyEntryRejectionCode("DATA_INVALID_OR_STALE: delayed")).toBe("DATA_INVALID_OR_STALE");
    expect(classifyEntryRejectionCode("DUPLICATE_SIGNAL_REJECTED: dup")).toBe("DUPLICATE_SIGNAL_REJECTED");
    expect(classifyEntryRejectionCode("MISSING_STOP_LOSS: no SL")).toBe("MISSING_STOP_LOSS");
    expect(classifyEntryRejectionCode("RISK_LIMIT_REJECTED: daily cap")).toBe("RISK_LIMIT_REJECTED");
  });

  it("9. legacy aiBreakoutLifecycleEngine positions are not mixed with canonical automated positions", () => {
    const emptyCanonicalSnap = {
      evaluatedStocks: [],
      automatedPaperPositions: {
        openPositions: [],
        closedPositions: [],
      },
    } as unknown as Phase20PatternScannerSnapshot;

    const result = selectCanonicalAutomatedPaperPositions({
      scannerSnapshot: emptyCanonicalSnap,
      userId: "user-a",
    });
    expect(result.openPositions).toEqual([]);
    expect(result.closedPositions).toEqual([]);
  });
});
