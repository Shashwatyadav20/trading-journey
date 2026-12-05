/**
 * Phase 26.2.12 — Auto Paper Trading Fail-Safe + Restart & Recovery Tests (13 Isolated Tests)
 * Uses InMemory storage adapters or dedicated temporary files in os.tmpdir(); never touches production storage.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { AIStockPatternAndPaperTradeEngine } from "../../ai/breakout/AIStockPatternAndPaperTradeEngine";
import type { FiveMinuteOhlcvCandle } from "../../ai/breakout/FiveMinuteBreakoutConfirmation";
import { FiveMinuteObservationScheduler } from "../../ai/breakout/FiveMinuteObservationScheduler";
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
  FilePhase15StorageAdapter,
  InMemoryPhase15StorageAdapter,
  type Phase15PersistedState,
  type Phase15StorageAdapter,
} from "../AutomatedBreakoutPaperTradingEngine";

function makeBaseDeps() {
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
  return { dailyRisk, safetyLock, paperOps, risk };
}

function makePrev20Bars(basePrice = 831): FiveMinuteOhlcvCandle[] {
  const startMs = Date.parse("2026-12-03T04:00:00.000Z");
  return Array.from({ length: 20 }, (_, i) => ({
    timestampIso: new Date(startMs + i * 5 * 60_000).toISOString(),
    open: basePrice - 1,
    high: basePrice + 2,
    low: basePrice - 2,
    close: basePrice + 0.5,
    volume: 10_000,
    isComplete: true,
  }));
}

function makeValidPersistedState(autoPaperTradingEnabled: boolean): Phase15PersistedState {
  return {
    autoPaperTradingEnabled,
    entriesPaused: false,
    scannerStatus: autoPaperTradingEnabled ? "ACTIVE" : "STOPPED",
    lastScanTimeIso: "2026-12-04T06:00:00.000Z",
    nextScanTimeIso: "2026-12-04T06:05:00.000Z",
    activeSignals: [],
    tradeMetaByTradeId: {},
    closedTradeJournals: [],
    lifecycleEvents: [],
    telegramDeliveries: [],
  };
}

describe("Phase 26.2.12 — Auto Paper Trading Fail-Safe + Restart & Recovery (13 Tests)", () => {
  const prev20 = makePrev20Bars(831);
  const strongCandle: FiveMinuteOhlcvCandle = {
    timestampIso: "2026-12-03T06:00:00.000Z",
    open: 833,
    high: 840,
    low: 832,
    close: 839,
    volume: 20_000,
    isComplete: true,
  };

  it("1. Valid persisted ON -> restored ON", () => {
    const { paperOps, risk } = makeBaseDeps();
    const storage = new InMemoryPhase15StorageAdapter();
    storage.saveState(makeValidPersistedState(true));

    const autoPaper = new AutomatedBreakoutPaperTradingEngine({
      paperEngine: paperOps,
      riskEngine: risk,
      storage,
      autoRecoverOnInit: true,
    });
    const aiEngine = new AIStockPatternAndPaperTradeEngine({
      paperOpsEngine: paperOps,
      riskEngine: risk,
      autoPaperEngine: autoPaper,
      preloadFromPersistedScan: false,
    });

    const snap = autoPaper.getSnapshot();
    expect(snap.autoPaperTradingEnabled).toBe(true);
    expect(snap.persistenceStatus).toBe("VALID_PERSISTED");
    expect(snap.persistenceHealthy).toBe(true);
    expect(aiEngine.getControlState().autoPaperTradeEnabled).toBe(true);
  });

  it("2. Valid persisted OFF -> restored OFF", () => {
    const { paperOps, risk } = makeBaseDeps();
    const storage = new InMemoryPhase15StorageAdapter();
    storage.saveState(makeValidPersistedState(false));

    const autoPaper = new AutomatedBreakoutPaperTradingEngine({
      paperEngine: paperOps,
      riskEngine: risk,
      storage,
      autoRecoverOnInit: true,
    });
    const aiEngine = new AIStockPatternAndPaperTradeEngine({
      paperOpsEngine: paperOps,
      riskEngine: risk,
      autoPaperEngine: autoPaper,
      preloadFromPersistedScan: false,
    });

    const snap = autoPaper.getSnapshot();
    expect(snap.autoPaperTradingEnabled).toBe(false);
    expect(snap.persistenceStatus).toBe("VALID_PERSISTED");
    expect(snap.persistenceHealthy).toBe(true);
    expect(aiEngine.getControlState().autoPaperTradeEnabled).toBe(false);
  });

  it("3. Missing state -> OFF (fail-closed, does not overwrite storage)", () => {
    const { paperOps, risk } = makeBaseDeps();
    let saveCalled = false;
    const storage: Phase15StorageAdapter = {
      loadState: () => null,
      saveState: () => {
        saveCalled = true;
      },
    };

    const autoPaper = new AutomatedBreakoutPaperTradingEngine({
      paperEngine: paperOps,
      riskEngine: risk,
      storage,
      autoRecoverOnInit: true,
    });
    const snap = autoPaper.getSnapshot();
    expect(snap.autoPaperTradingEnabled).toBe(false);
    expect(snap.scannerStatus).toBe("STOPPED");
    expect(snap.persistenceStatus).toBe("MISSING_STATE");
    expect(snap.persistenceHealthy).toBe(false);
    expect(saveCalled).toBe(false);
  });

  it("4. Corrupt JSON -> OFF (fail-closed, preserves file without overwriting)", () => {
    const { paperOps, risk } = makeBaseDeps();
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "p26212-corrupt-"));
    const tmpFile = path.join(tmpDir, "phase15_state.json");
    const corruptRaw = "{ not valid json !!!";
    fs.writeFileSync(tmpFile, corruptRaw, "utf8");

    try {
      const storage = new FilePhase15StorageAdapter(tmpFile);
      const autoPaper = new AutomatedBreakoutPaperTradingEngine({
        paperEngine: paperOps,
        riskEngine: risk,
        storage,
        autoRecoverOnInit: true,
      });

      const snap = autoPaper.getSnapshot();
      expect(snap.autoPaperTradingEnabled).toBe(false);
      expect(snap.scannerStatus).toBe("STOPPED");
      expect(snap.persistenceStatus).toBe("CORRUPT_STATE");
      expect(snap.persistenceHealthy).toBe(false);
      expect(snap.persistenceError).toBeTruthy();
      expect(fs.readFileSync(tmpFile, "utf8")).toBe(corruptRaw);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("5. Missing setting in state -> OFF (INVALID_CONFIG)", () => {
    const { paperOps, risk } = makeBaseDeps();
    const rawState = makeValidPersistedState(false) as unknown as Record<string, unknown>;
    delete rawState.autoPaperTradingEnabled;

    let saveCalled = false;
    const storage: Phase15StorageAdapter = {
      loadState: () => rawState as unknown as Phase15PersistedState,
      saveState: () => {
        saveCalled = true;
      },
    };

    const autoPaper = new AutomatedBreakoutPaperTradingEngine({
      paperEngine: paperOps,
      riskEngine: risk,
      storage,
      autoRecoverOnInit: true,
    });

    const snap = autoPaper.getSnapshot();
    expect(snap.autoPaperTradingEnabled).toBe(false);
    expect(snap.persistenceStatus).toBe("INVALID_CONFIG");
    expect(snap.persistenceHealthy).toBe(false);
    expect(saveCalled).toBe(false);
  });

  it("6. Invalid non-boolean setting -> OFF (INVALID_CONFIG)", () => {
    for (const invalidVal of ["true", 1, null, {}]) {
      const { paperOps, risk } = makeBaseDeps();
      const rawState = {
        ...makeValidPersistedState(false),
        autoPaperTradingEnabled: invalidVal,
      } as unknown as Phase15PersistedState;

      const storage: Phase15StorageAdapter = {
        loadState: () => rawState,
        saveState: () => {},
      };

      const autoPaper = new AutomatedBreakoutPaperTradingEngine({
        paperEngine: paperOps,
        riskEngine: risk,
        storage,
        autoRecoverOnInit: true,
      });

      const snap = autoPaper.getSnapshot();
      expect(snap.autoPaperTradingEnabled).toBe(false);
      expect(snap.persistenceStatus).toBe("INVALID_CONFIG");
      expect(snap.persistenceHealthy).toBe(false);
    }
  });

  it("7. Persistence read failure -> OFF (READ_FAILED, does not overwrite)", () => {
    const { paperOps, risk } = makeBaseDeps();
    let saveCalled = false;
    const storage: Phase15StorageAdapter = {
      loadState: () => {
        throw new Error("Simulated EACCES read error");
      },
      saveState: () => {
        saveCalled = true;
      },
    };

    const autoPaper = new AutomatedBreakoutPaperTradingEngine({
      paperEngine: paperOps,
      riskEngine: risk,
      storage,
      autoRecoverOnInit: true,
    });

    const snap = autoPaper.getSnapshot();
    expect(snap.autoPaperTradingEnabled).toBe(false);
    expect(snap.persistenceStatus).toBe("READ_FAILED");
    expect(snap.persistenceHealthy).toBe(false);
    expect(snap.persistenceError).toContain("Simulated EACCES read error");
    expect(saveCalled).toBe(false);
  });

  it("8. Restart after valid ON -> ON only when valid state is available", () => {
    const storage = new InMemoryPhase15StorageAdapter();
    const deps1 = makeBaseDeps();
    const engine1 = new AutomatedBreakoutPaperTradingEngine({
      paperEngine: deps1.paperOps,
      riskEngine: deps1.risk,
      storage,
      autoRecoverOnInit: true,
    });
    expect(engine1.getSnapshot().autoPaperTradingEnabled).toBe(false);
    engine1.startAutoPaperTrading("2026-12-04T09:15:00.000Z");

    const deps2 = makeBaseDeps();
    const engine2 = new AutomatedBreakoutPaperTradingEngine({
      paperEngine: deps2.paperOps,
      riskEngine: deps2.risk,
      storage,
      autoRecoverOnInit: true,
    });
    expect(engine2.getSnapshot().autoPaperTradingEnabled).toBe(true);
    expect(engine2.getSnapshot().persistenceStatus).toBe("VALID_PERSISTED");
  });

  it("9. Restart after OFF -> OFF", () => {
    const storage = new InMemoryPhase15StorageAdapter();
    const deps1 = makeBaseDeps();
    const engine1 = new AutomatedBreakoutPaperTradingEngine({
      paperEngine: deps1.paperOps,
      riskEngine: deps1.risk,
      storage,
      autoRecoverOnInit: true,
    });
    engine1.startAutoPaperTrading("2026-12-04T09:15:00.000Z");
    engine1.stopAutoPaperTrading("2026-12-04T09:20:00.000Z");

    const deps2 = makeBaseDeps();
    const engine2 = new AutomatedBreakoutPaperTradingEngine({
      paperEngine: deps2.paperOps,
      riskEngine: deps2.risk,
      storage,
      autoRecoverOnInit: true,
    });
    expect(engine2.getSnapshot().autoPaperTradingEnabled).toBe(false);
    expect(engine2.getSnapshot().persistenceStatus).toBe("VALID_PERSISTED");
  });

  it("10. Signal evaluation cannot turn OFF into ON", () => {
    const { paperOps, risk } = makeBaseDeps();
    const storage = new InMemoryPhase15StorageAdapter();
    storage.saveState(makeValidPersistedState(false));

    const autoPaper = new AutomatedBreakoutPaperTradingEngine({
      paperEngine: paperOps,
      riskEngine: risk,
      storage,
      autoRecoverOnInit: true,
    });
    const aiEngine = new AIStockPatternAndPaperTradeEngine({
      paperOpsEngine: paperOps,
      riskEngine: risk,
      autoPaperEngine: autoPaper,
      preloadFromPersistedScan: false,
    });

    const evalRes = aiEngine.evaluateFiveMinuteBreakoutAndTriggerPaperTrade({
      symbol: "FS10",
      breakoutLevel: 835,
      consolidationLow: 809,
      consolidationHigh: 835,
      stopLossPrice: 809,
      targetPrice: 887,
      candles5m: [...prev20, strongCandle],
      dataFreshness: "FRESH",
      validatedExecutionPrice: 839,
      referenceNowIso: "2026-12-03T06:00:05.000Z",
    });

    expect(evalRes.paperTradeTriggered).toBe(false);
    expect(autoPaper.getSnapshot().autoPaperTradingEnabled).toBe(false);
    expect(aiEngine.getControlState().autoPaperTradeEnabled).toBe(false);
    expect(paperOps.getOpenPositions()).toHaveLength(0);
  });

  it("11. Observation scheduler cannot modify Auto Paper Trading", async () => {
    const { paperOps, risk } = makeBaseDeps();
    const storage = new InMemoryPhase15StorageAdapter();
    storage.saveState(makeValidPersistedState(false));

    const autoPaper = new AutomatedBreakoutPaperTradingEngine({
      paperEngine: paperOps,
      riskEngine: risk,
      storage,
      autoRecoverOnInit: true,
    });

    const scheduler = new FiveMinuteObservationScheduler({
      getEligibleSymbolsImpl: () => [{ symbol: "FS11", breakoutLevel: 835 }],
      evaluateMarketSessionImpl: () =>
        ({ sessionStatus: "MARKET_OPEN" } as ReturnType<
          typeof import("../../ai/breakout/AIUniverseScannerEngine").evaluateNseMarketSession
        >),
      fetch5mCandlesImpl: async () => [...prev20, strongCandle],
    });

    await scheduler.runCycle({
      nowMs: Date.parse("2026-12-03T06:00:15.000Z"),
    });

    expect(autoPaper.getSnapshot().autoPaperTradingEnabled).toBe(false);
    expect(scheduler.getStatus().observationOnly).toBe(true);
    expect(scheduler.getStatus().paperTradeExecutionDisabled).toBe(true);
    expect(scheduler.getStatus().schedulerExecutionEnabled).toBe(false);
  });

  it("12. Kill Switch blocks automatic entry even when persisted state is ON", () => {
    const { paperOps, risk } = makeBaseDeps();
    const storage = new InMemoryPhase15StorageAdapter();
    storage.saveState(makeValidPersistedState(true));

    const autoPaper = new AutomatedBreakoutPaperTradingEngine({
      paperEngine: paperOps,
      riskEngine: risk,
      storage,
      autoRecoverOnInit: true,
    });
    const aiEngine = new AIStockPatternAndPaperTradeEngine({
      paperOpsEngine: paperOps,
      riskEngine: risk,
      autoPaperEngine: autoPaper,
      preloadFromPersistedScan: false,
    });

    aiEngine.updateAutomationControls({
      triggerKillSwitch: true,
      killSwitchReason: "Phase 26.2.12 Kill Switch verification",
    });

    const evalRes = aiEngine.evaluateFiveMinuteBreakoutAndTriggerPaperTrade({
      symbol: "FS12",
      breakoutLevel: 835,
      consolidationLow: 809,
      consolidationHigh: 835,
      stopLossPrice: 809,
      targetPrice: 887,
      candles5m: [...prev20, strongCandle],
      dataFreshness: "FRESH",
      validatedExecutionPrice: 839,
      referenceNowIso: "2026-12-03T06:00:05.000Z",
    });

    expect(evalRes.paperTradeTriggered).toBe(false);
    expect(autoPaper.getSnapshot().killSwitchActive).toBe(true);
    expect(autoPaper.getSnapshot().autoPaperTradingEnabled).toBe(false);
    expect(paperOps.getOpenPositions()).toHaveLength(0);
  });

  it("13. Scheduler permission remains false after restart", () => {
    const schedulerAfterRestart = new FiveMinuteObservationScheduler();
    const status = schedulerAfterRestart.getStatus();
    expect(status.observationOnly).toBe(true);
    expect(status.paperTradeExecutionDisabled).toBe(true);
    expect(status.schedulerExecutionEnabled).toBe(false);
    expect(schedulerAfterRestart.evaluateExecutionPermission(true).allowed).toBe(
      false
    );
  });
});
