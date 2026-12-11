import { describe, it, expect } from "vitest";
import {
  AIStockPatternAndPaperTradeEngine,
  type Phase20OhlcvCandle,
} from "../../ai/breakout/AIStockPatternAndPaperTradeEngine";
import { BreakoutRetestLifecycleManager } from "../../ai/breakout/BreakoutRetestLifecycleManager";
import { AutomatedBreakoutPaperTradingEngine } from "../AutomatedBreakoutPaperTradingEngine";
import { PaperTradingOperationsEngine } from "../PaperTradingOperationsEngine";
import { CentralizedRiskManagementEngine } from "../../risk/CentralizedRiskManagementEngine";
import { DailyRiskController } from "../../indian/risk/DailyRiskController";
import { DEFAULT_NIFTY_CONFIG } from "../../indian/config/niftyConfig";
import { BrokerSafetyLock } from "../../indian/security/BrokerSafetyLock";
import {
  formatEntryDiagnosticLabel,
  selectEntryDiagnostics,
} from "../../../../lib/ai/entryDiagnosticsHelpers";
import { selectCanonicalAutomatedPaperPositions } from "../../../../lib/ai/automatedPaperTradeHelpers";
import type {
  EntryRejectionCode,
  Phase20EvaluatedStockPatternRecord,
  Phase20PatternScannerSnapshot,
} from "../../../../lib/ai/aiStockPatternPhase20Types";

function makeTs(baseMs: number, idx: number): string {
  return new Date(baseMs + idx * 4 * 3600_000).toISOString();
}

function buildBullishCandles(endIso: string): Phase20OhlcvCandle[] {
  const baseMs = Date.parse(endIso) - 10 * 4 * 3600_000;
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
  return candles;
}

function makeHarness(opts?: { autoEnabled?: boolean; paused?: boolean }) {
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
      createPaperTradeAtomic: async (p) => ({
        ok: true,
        tradeId: p.tradeId,
        version: 1,
      }),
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

describe("Phase 26.2.111 — Entry Rejection Diagnostics Dashboard & Legacy Trade Compatibility", () => {
  it("1 & 2. formats all ten reason-code labels and treats RETEST_REQUIRED as WAITING (not failure)", () => {
    const allCodes: EntryRejectionCode[] = [
      "AUTO_PAPER_TRADE_OFF",
      "NEW_ENTRIES_PAUSED",
      "RETEST_REQUIRED",
      "DATA_INVALID_OR_STALE",
      "DUPLICATE_SIGNAL_REJECTED",
      "MISSING_STOP_LOSS",
      "RISK_LIMIT_REJECTED",
      "KILL_SWITCH_ACTIVE",
      "PERSISTENCE_UNAVAILABLE",
      "VOLUME_CONFIRMATION_FAILED",
    ];

    for (const code of allCodes) {
      const meta = formatEntryDiagnosticLabel(code);
      expect(meta.code).toBe(code);
      expect(meta.title.length).toBeGreaterThan(3);
      expect(meta.explanation.length).toBeGreaterThan(10);
      if (code === "RETEST_REQUIRED") {
        expect(meta.statusKind).toBe("WAITING");
      } else {
        expect(meta.statusKind).toBe("BLOCKED");
      }
    }
  });

  it("3. missing diagnostics do not produce fabricated messages", () => {
    const snap = {
      evaluatedStocks: [
        {
          symbol: "INFY",
          consolidationLifecycleState: "BREAKOUT_READY",
          breakoutConfirmation: { side: "LONG" },
          entryRejectionDiagnostic: null,
        } as unknown as Phase20EvaluatedStockPatternRecord,
      ],
    } as unknown as Phase20PatternScannerSnapshot;

    const items = selectEntryDiagnostics({ scannerSnapshot: snap, userId: "user-a" });
    expect(items).toEqual([]);
  });

  it("4 & 5. actual rejection reason is preserved and multiple failed gates do not overwrite the first blocking reason", async () => {
    const nowIso = "2026-12-10T06:00:00.000Z";
    const { engine } = makeHarness({ autoEnabled: false, paused: true });
    engine.updateAutomationControls({
      autoPaperTradeEnabled: false,
      entriesPaused: true,
    });

    const res = await engine.evaluateStockAndOptionallyTriggerPaperTradeAsync(
      {
        userId: "user-a",
        symbol: "INFY",
        candles: buildBullishCandles(nowIso),
        dataFreshness: "FRESH",
      },
      nowIso
    );

    // First gate (!autoPaperTradeEnabled) must win over entriesPaused
    expect(res.record.entryRejectionDiagnostic?.code).toBe("AUTO_PAPER_TRADE_OFF");

    const snap = engine.getSnapshot(nowIso, { userId: "user-a", view: "setups" });
    const uiItems = selectEntryDiagnostics({ scannerSnapshot: snap, userId: "user-a" });
    expect(uiItems).toHaveLength(1);
    expect(uiItems[0].symbol).toBe("INFY");
    expect(uiItems[0].code).toBe("AUTO_PAPER_TRADE_OFF");
    expect(uiItems[0].statusKind).toBe("BLOCKED");
  });

  it("6. User A cannot see User B's entry diagnostics", () => {
    const snap = {
      evaluatedStocks: [
        {
          symbol: "OLA",
          consolidationLifecycleState: "BREAKOUT_CONFIRMED",
          breakoutConfirmation: { side: "LONG" },
          retestLifecycle: { userId: "user-b", state: "RETEST_PENDING", direction: "BULLISH" },
          entryRejectionDiagnostic: {
            code: "RETEST_REQUIRED",
            message: "Waiting for retest",
            stage: "RETEST_LIFECYCLE",
            timestampIso: "2026-12-10T06:00:00.000Z",
          },
        } as unknown as Phase20EvaluatedStockPatternRecord,
      ],
    } as unknown as Phase20PatternScannerSnapshot;

    expect(selectEntryDiagnostics({ scannerSnapshot: snap, userId: "user-a" })).toEqual([]);
    const bItems = selectEntryDiagnostics({ scannerSnapshot: snap, userId: "user-b" });
    expect(bItems).toHaveLength(1);
    expect(bItems[0].statusKind).toBe("WAITING");
  });

  it("7. legacy trades without verified ownerUserId remain hidden", async () => {
    const nowIso = "2026-12-10T06:00:00.000Z";
    const { autoEngine } = makeHarness({ autoEnabled: true, paused: false });

    // Create a legacy trade without ownerUserId
    await autoEngine.processBreakoutSignalAutomaticallyAsync(
      {
        signalId: "LEGACY-SIG-1",
        symbol: "LEGACY",
        companyName: "Legacy Co",
        sector: "IT",
        strategyName: "Strategy 03",
        side: "LONG",
        breakoutTriggerPrice: 1000,
        currentMarketPrice: 1010,
        executionPrice: 1010,
        confirmationTimestampIso: nowIso,
        dataFreshness: "FRESH",
        dataAgeSeconds: 5,
        candleCompleted: true,
        volumeConfirmed: true,
        volumeRatio: 2,
        consolidationTier: "TIGHT",
        consolidationRangePct: 2,
        structuralStopLoss: 985,
        strategyTargetPrice: 1060,
      },
      nowIso
    );

    const unscopedSnap = autoEngine.getSnapshot(nowIso);
    expect(unscopedSnap.openPaperPositions).toHaveLength(1);

    // Must remain hidden from any authenticated user
    const scopedSnap = autoEngine.getSnapshotForUser("user-a", nowIso);
    expect(scopedSnap.openPaperPositions).toHaveLength(0);

    const uiPositions = selectCanonicalAutomatedPaperPositions({
      scannerSnapshot: {
        automatedPaperPositions: {
          openPositions: unscopedSnap.openPaperPositions,
          closedPositions: [],
        },
      } as unknown as Phase20PatternScannerSnapshot,
      userId: "user-a",
    });
    expect(uiPositions.openPositions).toHaveLength(0);
  });

  it("8. existing Paper Trades and History functionality remains intact for owned trades", async () => {
    const nowIso = "2026-12-10T06:00:00.000Z";
    const { engine, autoEngine } = makeHarness({ autoEnabled: true, paused: false });

    const res = await engine.evaluateStockAndOptionallyTriggerPaperTradeAsync(
      {
        userId: "user-a",
        symbol: "INFY",
        candles: buildBullishCandles(nowIso),
        dataFreshness: "FRESH",
      },
      nowIso
    );
    expect(res.paperTradeTriggered).toBe(true);

    const userSnap = autoEngine.getSnapshotForUser("user-a", nowIso);
    const uiPositions = selectCanonicalAutomatedPaperPositions({
      scannerSnapshot: {
        automatedPaperPositions: {
          openPositions: userSnap.openPaperPositions,
          closedPositions: userSnap.tradeHistory,
        },
      } as unknown as Phase20PatternScannerSnapshot,
      userId: "user-a",
    });
    expect(uiPositions.openPositions).toHaveLength(1);
    expect(uiPositions.openPositions[0].symbol).toBe("INFY");
  });
});

