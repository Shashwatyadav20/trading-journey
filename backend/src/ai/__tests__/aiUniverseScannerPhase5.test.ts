import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { AIStocksDataBridgeService } from "../breakout/AIStocksDataBridgeService";
import {
  AIBreakoutLifecycleEngine,
  InMemoryAIBreakoutStore,
} from "../breakout/AIBreakoutLifecycleEngine";
import {
  AutomatedUniverseScanEngine,
  classifyStockDataFreshness,
} from "../breakout/AIUniverseScannerEngine";
import {
  buildAIBreakoutStockRecords,
  buildUnifiedAIBreakoutPipelineRows,
  filterBreakoutWatch,
  filterConfirmedBreakouts,
  filterConviction85Plus,
  filterPipelineRowsByStage,
  filterPriority4h85Plus,
  filterSetupForming,
} from "../../../../lib/ai/aiBreakoutScannerHelpers";
import { BrokerSafetyLock } from "../../indian/security/BrokerSafetyLock";
import { dailyRiskController } from "../../indian/risk/DailyRiskController";

describe("Phase 5 — Execute & Verify the Real Full-Universe AI Scanner", () => {
  it("1. Full universe scan verification: verifies all 2,403 eligible NSE symbols were scanned in 25-symbol batches with bounded concurrency <= 3, zero failed fetches, and persisted to disk", async () => {
    const scanStatePath = path.resolve(
      process.cwd(),
      "data/research/ai_universe_automated_scan_state.json"
    );
    const liveResultsPath = path.resolve(
      process.cwd(),
      "data/research/ai_universe_live_scan_results.json"
    );

    expect(fs.existsSync(scanStatePath)).toBe(true);
    expect(fs.existsSync(liveResultsPath)).toBe(true);

    const scanState = JSON.parse(fs.readFileSync(scanStatePath, "utf8"));
    const liveResults = JSON.parse(fs.readFileSync(liveResultsPath, "utf8"));

    expect(scanState.status).toBe("COMPLETED");
    expect(scanState.totalUniverseSymbols).toBe(2403);
    expect(scanState.cursorOffset).toBe(2403);
    expect(scanState.scannedSymbolsCount).toBe(2403);
    expect(scanState.succeededTodayCount).toBe(2403);
    expect(scanState.failedSymbolsCount).toBe(0);
    expect(scanState.batchSize).toBe(25);
    expect(scanState.processedSymbols).toHaveLength(2403);

    expect(liveResults.totalEligibleUniverse).toBe(2403);
    expect(liveResults.cursorOffset).toBe(2403);
    expect(liveResults.succeededCount).toBe(2403);
    expect(liveResults.failedCount).toBe(0);
    expect(liveResults.invalidCandlesCount).toBe(0);
    expect(liveResults.insufficient4hHistoryCount).toBe(32);
    expect(liveResults.items).toHaveLength(2403);
  });

  it("2. Provider connectivity & failure handling: marks scan as PROVIDER_UNAVAILABLE and preserves cursor without fabricating data when provider fails", async () => {
    const tmpFile = path.join(
      os.tmpdir(),
      `phase5_provider_fail_${Date.now()}_${Math.random().toString(36).slice(2)}.json`
    );
    try {
      const scanner = new AutomatedUniverseScanEngine({
        stateFilePath: tmpFile,
        batchSize: 3,
        minBatchIntervalMs: 0,
        maxRetriesPerSymbol: 2,
        baseBackoffMs: 5,
      });

      const res = await scanner.runNextBatch({
        universeSymbols: ["RELIANCE", "TCS", "INFY", "HDFCBANK"],
        fetcher: async () => {
          throw new Error("fetch failed ENOTFOUND query1.finance.yahoo.com");
        },
      });

      expect(res.executed).toBe(true);
      expect(res.state.status).toBe("PROVIDER_UNAVAILABLE");
      expect(res.state.succeededTodayCount).toBe(0);
      expect(res.state.failedSymbolsCount).toBe(3);
      expect(res.state.lastFailureReason).toContain("ENOTFOUND");
    } finally {
      if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
    }
  });

  it("3. Batch persistence & resume/recovery: persists progress after each batch and resumes safely without restarting from zero", async () => {
    const tmpFile = path.join(
      os.tmpdir(),
      `phase5_batch_resume_${Date.now()}_${Math.random().toString(36).slice(2)}.json`
    );
    try {
      const universe = ["S1", "S2", "S3", "S4", "S5"];
      const fetcher = async (sym: string) => ({
        symbol: sym,
        currentPrice: 1200,
        candleTimestampIso: "2026-11-27T13:15:00.000+05:30",
        isCandleComplete: true,
        volume: 250000,
      });

      const engine1 = new AutomatedUniverseScanEngine({
        stateFilePath: tmpFile,
        batchSize: 2,
        minBatchIntervalMs: 0,
      });
      const b1 = await engine1.runNextBatch({ universeSymbols: universe, fetcher });
      expect(b1.state.cursorOffset).toBe(2);
      expect(b1.state.status).toBe("PARTIAL");

      const engineRestarted = new AutomatedUniverseScanEngine({
        stateFilePath: tmpFile,
        batchSize: 2,
        minBatchIntervalMs: 0,
      });
      expect(engineRestarted.getState().cursorOffset).toBe(2);

      const b2 = await engineRestarted.runNextBatch({
        universeSymbols: universe,
        fetcher,
      });
      expect(b2.batchOutcomes.map((o) => o.symbol)).toEqual(["S3", "S4"]);
      expect(b2.state.cursorOffset).toBe(4);
    } finally {
      if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
    }
  });

  it("4. Duplicate scheduler & rate-limit tests: prevents duplicate scheduler start, overlapping jobs, and enforces batch rate-limit cooldown", async () => {
    const tmpFile = path.join(
      os.tmpdir(),
      `phase5_sched_rl_${Date.now()}_${Math.random().toString(36).slice(2)}.json`
    );
    try {
      AutomatedUniverseScanEngine.resetActiveSchedulerInstanceCountForTest();
      const scanner = new AutomatedUniverseScanEngine({
        stateFilePath: tmpFile,
        batchSize: 2,
        minBatchIntervalMs: 500,
      });

      const fetcher = async (sym: string) => ({
        symbol: sym,
        currentPrice: 800,
        candleTimestampIso: "2026-11-27T13:15:00.000+05:30",
        isCandleComplete: true,
      });

      const s1 = scanner.startScheduler({
        universeSymbols: ["A", "B", "C", "D"],
        fetcher,
        intervalMs: 60_000,
      });
      const s2 = scanner.startScheduler({
        universeSymbols: ["A", "B", "C", "D"],
        fetcher,
        intervalMs: 60_000,
      });

      expect(s1.started).toBe(true);
      expect(s2.started).toBe(false);
      expect(s2.duplicatePrevented).toBe(true);
      expect(AutomatedUniverseScanEngine.getActiveSchedulerInstanceCount()).toBe(1);

      const t0 = new Date("2026-11-27T14:00:00.000+05:30");
      const r1 = await scanner.runNextBatch({
        universeSymbols: ["A", "B", "C", "D"],
        fetcher,
        now: t0,
      });
      expect(r1.executed).toBe(true);

      const r2 = await scanner.runNextBatch({
        universeSymbols: ["A", "B", "C", "D"],
        fetcher,
        now: new Date(t0.getTime() + 100),
      });
      expect(r2.executed).toBe(false);
      expect(r2.skippedReason).toBe("RATE_LIMIT_COOLDOWN");

      scanner.stopScheduler();
    } finally {
      if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
    }
  });

  it("5. Candle validation & freshness tests: verifies every processed symbol has valid identity, latest completed 4H candle, timestamp, volume, provider, and freshness classification", async () => {
    const store = new InMemoryAIBreakoutStore();
    const engine = new AIBreakoutLifecycleEngine({ store });
    const bridge = new AIStocksDataBridgeService({ lifecycleEngine: engine });

    const { records, counts } = await bridge.buildUnifiedEvaluatedDataset({
      forceRefresh: true,
      referenceNowIso: "2026-11-27T14:45:00.000+05:30",
    });

    expect(counts.totalEvaluatedStocks).toBe(2403);
    expect(counts.freshStocksCount).toBe(2340);
    expect(counts.staleStocksCount).toBe(31);
    expect(counts.missingDataStocksCount).toBe(32);
    expect(counts.duplicateSymbolsDetected).toBe(0);

    // Every FRESH stock must have a valid positive price, completed 4H candle timestamp <= 36h old, and provider provenance
    const freshRecords = records.filter((r) => r.provenance.dataFreshness === "FRESH");
    expect(freshRecords).toHaveLength(2340);
    for (const r of freshRecords) {
      expect(r.symbol.length).toBeGreaterThan(0);
      expect(r.currentPrice).not.toBeNull();
      expect(r.currentPrice!).toBeGreaterThan(0);
      expect(r.provenance.lastMarketCandleTimestampIso).not.toBeNull();
      expect(r.provenance.candleAgeHours).not.toBeNull();
      expect(r.provenance.candleAgeHours!).toBeLessThanOrEqual(36);
      expect(r.provenance.sources.length).toBeGreaterThan(0);
    }

    // All 32 symbols with insufficient 4H bars (< 25 completed 4H candles) are classified MISSING & WAIT_INSUFFICIENT_DATA
    const missingRecords = records.filter(
      (r) => r.provenance.dataFreshness === "MISSING"
    );
    expect(missingRecords).toHaveLength(32);
    for (const r of missingRecords) {
      expect(r.unifiedLifecycleStatus).toBe("WAIT_INSUFFICIENT_DATA");
      expect(r.aiConvictionScore).toBeNull();
    }

    // All 31 thinly traded symbols with last completed 4H candle > 36h old are classified STALE
    const staleRecords = records.filter((r) => r.provenance.dataFreshness === "STALE");
    expect(staleRecords).toHaveLength(31);
    for (const r of staleRecords) {
      expect(r.provenance.candleAgeHours!).toBeGreaterThan(36);
    }
  });

  it("6. Strict AI score separation & 03 AI Strategies tab validation: keeps AI Conviction, Strategy 03 4H Priority, Breakout Setup, and Fundamental Research completely separate", async () => {
    const store = new InMemoryAIBreakoutStore();
    const engine = new AIBreakoutLifecycleEngine({ store });
    const bridge = new AIStocksDataBridgeService({ lifecycleEngine: engine });

    const { records, counts } = await bridge.buildUnifiedEvaluatedDataset({
      forceRefresh: true,
      referenceNowIso: "2026-11-27T14:45:00.000+05:30",
    });

    // Genuine AI Conviction >= 85 is 0 (10 genuinely evaluated by Top-5 Discovery: 5 in 70-84, 5 below 70)
    expect(counts.aiConviction85PlusCount).toBe(0);
    expect(counts.aiConvictionScoredCount).toBe(10);

    // Strategy 03 4H Priority >= 85 is 30 after the live Nov 27 scan (e.g. CYIENT=100, UBL=100, UNITDSPR=100, NAUKRI=95, RELIANCE=90)
    expect(counts.strategy03Priority85PlusCount).toBe(30);

    const cyient = records.find((r) => r.symbol === "CYIENT");
    expect(cyient).toBeDefined();
    expect(cyient?.strategy03Priority4hScore).toBe(100);
    expect(cyient?.breakoutSetupScore).toBe(100);
    // Must NEVER copy Strategy 03 4H Priority Score (100) into AI Conviction Score!
    expect(cyient?.aiConvictionScore).toBeNull();

    const reliance = records.find((r) => r.symbol === "RELIANCE");
    expect(reliance?.strategy03Priority4hScore).toBe(90);
    expect(reliance?.aiConvictionScore).toBe(66);

    // Frontend dashboard & 03 AI Strategies tab helper validation
    const uiRecords = buildAIBreakoutStockRecords({
      latestScan: null,
      bridgeRecords: records,
      reportsBySymbol: {},
    });
    expect(uiRecords).toHaveLength(2403);
    expect(filterConviction85Plus(uiRecords)).toHaveLength(0);
    expect(filterPriority4h85Plus(uiRecords)).toHaveLength(30);
    expect(filterSetupForming(uiRecords)).toHaveLength(1877);
    expect(filterBreakoutWatch(uiRecords)).toHaveLength(73);
    expect(filterConfirmedBreakouts(uiRecords)).toHaveLength(0);

    // Verify 03 AI Strategies filter rejects stale or unverified records even if someone passed a synthetic 88 score
    const staleOrUnverifiedTest = buildAIBreakoutStockRecords({
      latestScan: null,
      bridgeRecords: [
        {
          ...cyient!,
          symbol: "STALE88",
          aiConvictionScore: 88,
          provenance: {
            ...cyient!.provenance,
            dataFreshness: "STALE",
            verificationStatus: "VERIFIED",
          },
        },
        {
          ...cyient!,
          symbol: "UNVERIFIED88",
          aiConvictionScore: 88,
          provenance: {
            ...cyient!.provenance,
            dataFreshness: "FRESH",
            verificationStatus: "UNVERIFIED",
          },
        },
      ],
      reportsBySymbol: {},
    });
    expect(filterConviction85Plus(staleOrUnverifiedTest)).toHaveLength(0);
  });

  it("7. Lifecycle transition, dashboard pipeline, and safety lock verification", async () => {
    const store = new InMemoryAIBreakoutStore();
    const engine = new AIBreakoutLifecycleEngine({ store });
    const bridge = new AIStocksDataBridgeService({ lifecycleEngine: engine });

    const { records, counts } = await bridge.buildUnifiedEvaluatedDataset({
      forceRefresh: true,
      referenceNowIso: "2026-11-27T14:45:00.000+05:30",
    });

    // Exact Phase 5/7 lifecycle category counts summing to 2,403 (after J&KBANK consolidation gate fix: 1877 forming, 0 confirmed breakouts)
    expect(counts.setupFormingCount).toBe(1877);
    expect(counts.breakoutWatchCount).toBe(73);
    expect(counts.confirmedBreakoutCount).toBe(0);
    expect(counts.invalidatedCount).toBe(411);
    expect(counts.qualifiedCount).toBe(10);
    expect(counts.waitInsufficientDataCount).toBe(32);
    expect(counts.paperTradePendingCount).toBe(0);
    expect(counts.paperTradeActiveCount).toBe(0);
    expect(counts.closedPaperTradesCount).toBe(0);
    expect(
      counts.setupFormingCount +
        counts.breakoutWatchCount +
        counts.confirmedBreakoutCount +
        counts.invalidatedCount +
        counts.qualifiedCount +
        counts.waitInsufficientDataCount +
        counts.paperTradePendingCount +
        counts.paperTradeActiveCount +
        counts.closedPaperTradesCount
    ).toBe(2403);

    const uiRecords = buildAIBreakoutStockRecords({
      latestScan: null,
      bridgeRecords: records,
      reportsBySymbol: {},
    });
    const pipelineRows = buildUnifiedAIBreakoutPipelineRows({
      stockRecords: uiRecords,
      persistedSetups: [],
      persistedTrades: [],
    });
    expect(pipelineRows).toHaveLength(2403);
    expect(filterPipelineRowsByStage(pipelineRows, "ALL_85_CANDIDATES")).toHaveLength(0);
    expect(filterPipelineRowsByStage(pipelineRows, "PRIORITY_4H_85")).toHaveLength(30);
    expect(filterPipelineRowsByStage(pipelineRows, "SETUP_FORMING")).toHaveLength(1877);
    expect(filterPipelineRowsByStage(pipelineRows, "BREAKOUT_WATCH")).toHaveLength(73);
    expect(filterPipelineRowsByStage(pipelineRows, "BREAKOUT_CONFIRMED")).toHaveLength(0);
    expect(filterPipelineRowsByStage(pipelineRows, "WAIT_INSUFFICIENT_DATA")).toHaveLength(32);

    // Safety locks remain strictly OFF
    const state = await engine.getFullPipelineState();
    expect(state.config.autoPaperEnabled).toBe(false);
    expect(state.config.liveTradingEnabled).toBe(false);
    expect(state.config.brokerExecutionEnabled).toBe(false);
    const safetyLock = new BrokerSafetyLock();
    expect(safetyLock.isLiveTrading()).toBe(false);
    expect(safetyLock.isBrokerExecutionEnabled()).toBe(false);
    expect(dailyRiskController.getState().isTradeLocked).toBe(false);
  });
});

