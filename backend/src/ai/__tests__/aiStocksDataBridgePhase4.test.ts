import { describe, expect, it } from "vitest";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import { AIStocksDataBridgeService } from "../breakout/AIStocksDataBridgeService";
import {
  AIBreakoutLifecycleEngine,
  InMemoryAIBreakoutStore,
} from "../breakout/AIBreakoutLifecycleEngine";
import {
  AutomatedUniverseScanEngine,
  classifyStockDataFreshness,
  evaluateNseMarketSession,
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

describe("Phase 4 — AI Full Universe Live Data & Automated Scanner Validation", () => {
  it("1. Full Universe Data Freshness Audit & Stale data blocking setup: audits all 2,383 AI Stock lifecycle records individually, never labels old persisted data as live, and blocks stale data from qualifying", async () => {
    const store = new InMemoryAIBreakoutStore();
    const engine = new AIBreakoutLifecycleEngine({ store });
    const bridge = new AIStocksDataBridgeService({ lifecycleEngine: engine });

    const { counts } = await bridge.buildUnifiedEvaluatedDataset({
      includeLiveScanOverlay: false,
      referenceNowIso: "2026-11-25T20:30:00.000+05:30",
    });

    // Total evaluated & scanner universe counts
    expect(counts.totalEvaluatedStocks).toBe(2383);
    expect(counts.duplicateSymbolsDetected).toBe(0);

    // Since persisted baseline 4H candles are from 2026-11-09..2026-11-18 (> 36h old at 2026-11-25),
    // 0 records are falsely labeled FRESH, 2,358 with historical candles are classified STALE,
    // and 25 without candles/prices are classified MISSING (WAIT_INSUFFICIENT_DATA).
    expect(counts.freshStocksCount).toBe(0);
    expect(counts.staleStocksCount).toBe(2358);
    expect(counts.missingDataStocksCount).toBe(25);

    // Stale data must block setup qualification in AIBreakoutLifecycleEngine
    const staleEval = await engine.evaluateAndAdvanceCandidate({
      symbol: "STALETEST",
      companyName: "Stale Data Corp",
      aiConvictionScore: 91,
      verificationStatus: "VERIFIED",
      freshnessStatus: "STALE",
      currentPrice: 520,
      supportZoneLow: 500,
    });
    expect(staleEval.eligible).toBe(false);
    expect(staleEval.verdict.blockingReasons.join(" ")).toContain("STALE");

    const freshnessCheck = classifyStockDataFreshness({
      lastCandleTimestampIso: "2026-11-18T09:15:00.000+05:30",
      lastEvaluationTimestampIso: "2026-11-18T12:00:00.000+05:30",
      currentPrice: 1200,
      verificationStatus: "VERIFIED",
      now: new Date("2026-11-25T20:30:00.000+05:30"),
    });
    expect(freshnessCheck.freshness).toBe("STALE");
    expect(freshnessCheck.primaryClassification).toBe("STALE");
    expect(freshnessCheck.isLiveEligible).toBe(false);
    expect(freshnessCheck.canQualifyForNewSetup).toBe(false);
  });

  it("2. Fresh data qualifying: fresh verified data (<= 36h old) qualifies and progresses through QUALIFIED -> SETUP_FORMING -> BREAKOUT_WATCH -> BREAKOUT_CONFIRMED -> PAPER_TRADE_PENDING without skipping stages", async () => {
    const store = new InMemoryAIBreakoutStore();
    const engine = new AIBreakoutLifecycleEngine({ store });

    const freshAudit = classifyStockDataFreshness({
      lastCandleTimestampIso: "2026-11-25T13:15:00.000+05:30",
      lastEvaluationTimestampIso: "2026-11-25T14:00:00.000+05:30",
      currentPrice: 1500,
      verificationStatus: "VERIFIED",
      now: new Date("2026-11-25T14:30:00.000+05:30"),
    });
    expect(freshAudit.freshness).toBe("FRESH");
    expect(freshAudit.primaryClassification).toBe("FRESH");
    expect(freshAudit.isLiveEligible).toBe(true);
    expect(freshAudit.canQualifyForNewSetup).toBe(true);

    // Stage 1: QUALIFIED (has support zone structure, consolidation box not formed yet)
    const s1 = await engine.evaluateAndAdvanceCandidate({
      symbol: "FRESHQUAL",
      companyName: "Fresh Qualifying Ltd",
      aiConvictionScore: 88,
      verificationStatus: "VERIFIED",
      freshnessStatus: "FRESH",
      currentPrice: 1000,
      supportZoneLow: 975,
      supportZoneHigh: 990,
    });
    expect(s1.eligible).toBe(true);
    expect(s1.setup?.stage).toBe("QUALIFIED");

    // Stage 2: SETUP_FORMING
    const s2 = await engine.evaluateAndAdvanceCandidate({
      symbol: "FRESHQUAL",
      companyName: "Fresh Qualifying Ltd",
      aiConvictionScore: 88,
      verificationStatus: "VERIFIED",
      freshnessStatus: "FRESH",
      currentPrice: 1005,
      consolidationLow: 980,
      consolidationHigh: 1060,
      supportZoneLow: 975,
      supportZoneHigh: 990,
      breakoutTriggerPrice: 1060,
    });
    expect(s2.setup?.stage).toBe("SETUP_FORMING");

    // Stage 3: BREAKOUT_WATCH (within 3% of 1060 trigger)
    const s3 = await engine.evaluateAndAdvanceCandidate({
      symbol: "FRESHQUAL",
      companyName: "Fresh Qualifying Ltd",
      aiConvictionScore: 88,
      verificationStatus: "VERIFIED",
      freshnessStatus: "FRESH",
      currentPrice: 1048,
      consolidationLow: 980,
      consolidationHigh: 1060,
      supportZoneLow: 975,
      supportZoneHigh: 990,
      breakoutTriggerPrice: 1060,
    });
    expect(s3.setup?.stage).toBe("BREAKOUT_WATCH");

    // Stage 4: BREAKOUT_CONFIRMED (completed candle closes above 1060 with volume)
    const s4 = await engine.evaluateAndAdvanceCandidate({
      symbol: "FRESHQUAL",
      companyName: "Fresh Qualifying Ltd",
      aiConvictionScore: 88,
      verificationStatus: "VERIFIED",
      freshnessStatus: "FRESH",
      currentPrice: 1072,
      consolidationLow: 980,
      consolidationHigh: 1060,
      supportZoneLow: 975,
      supportZoneHigh: 990,
      breakoutTriggerPrice: 1060,
      latestCandle: {
        timestampIso: "2026-11-25T13:15:00.000+05:30",
        open: 1052,
        high: 1078,
        low: 1049,
        close: 1072,
        volume: 900000,
        avgVolume20: 450000,
        isComplete: true,
      },
    });
    expect(s4.setup?.stage).toBe("BREAKOUT_CONFIRMED");

    // Stage 5: Setting Manual SL on BREAKOUT_CONFIRMED transitions to PAPER_TRADE_PENDING
    const s5 = await engine.setSetupManualStopLoss({
      setupId: s4.setup!.setupId,
      manualStopLoss: 1015,
      actor: "TRADER_1",
      reason: "Pre-entry manual stop loss approved",
    });
    expect(s5.stage).toBe("PAPER_TRADE_PENDING");
    expect(s5.manualStopLossApproved).toBe(true);
  });

  it("3. Missing market candles: classifies all 25 stocks without 4H candles/currentPrice as MISSING and WAIT_INSUFFICIENT_DATA", async () => {
    const store = new InMemoryAIBreakoutStore();
    const engine = new AIBreakoutLifecycleEngine({ store });
    const bridge = new AIStocksDataBridgeService({ lifecycleEngine: engine });

    const { records, counts } = await bridge.buildUnifiedEvaluatedDataset({
      includeLiveScanOverlay: false,
      referenceNowIso: "2026-11-25T20:30:00.000+05:30",
    });

    expect(counts.missingDataStocksCount).toBe(25);
    expect(counts.waitInsufficientDataCount).toBe(25);
    expect(counts.qualifiedCount).toBe(5);

    const missingRecords = records.filter(
      (r) => r.unifiedLifecycleStatus === "WAIT_INSUFFICIENT_DATA"
    );
    expect(missingRecords).toHaveLength(25);
    for (const rec of missingRecords) {
      expect(rec.currentPrice).toBeNull();
      expect(rec.provenance.dataFreshness).toBe("MISSING");
      expect(rec.provenance.verificationStatus).toBe("MISSING");
      expect(rec.provenance.freshnessClassification).toBe("MISSING");
    }

    const edelalts = records.find((r) => r.symbol === "EDELALTS");
    expect(edelalts?.unifiedLifecycleStatus).toBe("WAIT_INSUFFICIENT_DATA");
    expect(edelalts?.provenance.freshnessClassification).toBe("MISSING");
  });

  it("4. API rate limiting & exponential backoff retry: respects batch intervals and retries transient failures without flooding Yahoo/NSE/BSE", async () => {
    const tmpFile = path.join(
      os.tmpdir(),
      `ai_scan_ratelimit_${Date.now()}_${Math.random().toString(36).slice(2)}.json`
    );
    try {
      const universe = ["RELIANCE", "TCS", "INFY", "HDFCBANK", "ICICIBANK", "SBIN"];
      let transientAttempts = 0;

      const scanner = new AutomatedUniverseScanEngine({
        stateFilePath: tmpFile,
        batchSize: 2,
        minBatchIntervalMs: 500,
        maxRetriesPerSymbol: 3,
        baseBackoffMs: 10,
      });

      const fetcher = async (sym: string) => {
        if (sym === "TCS" && transientAttempts < 1) {
          transientAttempts += 1;
          throw new Error("Transient 429 Yahoo rate limit");
        }
        return {
          symbol: sym,
          currentPrice: 1450,
          candleTimestampIso: "2026-11-25T13:15:00.000+05:30",
          isCandleComplete: true,
        };
      };

      const t0 = new Date("2026-11-25T14:00:00.000+05:30");
      // Batch 1 processes RELIANCE and TCS (TCS succeeds on retry after backoff)
      const b1 = await scanner.runNextBatch({
        universeSymbols: universe,
        fetcher,
        now: t0,
      });
      expect(b1.executed).toBe(true);
      expect(b1.batchOutcomes.map((o) => o.symbol)).toEqual(["RELIANCE", "TCS"]);
      expect(b1.batchOutcomes.every((o) => o.succeeded)).toBe(true);
      expect(transientAttempts).toBe(1);
      expect(b1.state.totalRetriesCount).toBe(1);

      // Immediate second call 100ms later within minBatchIntervalMs (500ms) is rate-limited
      const b2Immediate = await scanner.runNextBatch({
        universeSymbols: universe,
        fetcher,
        now: new Date(t0.getTime() + 100),
      });
      expect(b2Immediate.executed).toBe(false);
      expect(b2Immediate.skippedReason).toBe("RATE_LIMIT_COOLDOWN");
      expect(b2Immediate.state.rateLimitBackoffsCount).toBe(1);
    } finally {
      if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
    }
  });

  it("5. Scan recovery after restart: persists scan cursor and processed symbols to disk and resumes incomplete scan from cursorOffset without restarting from zero", async () => {
    const tmpFile = path.join(
      os.tmpdir(),
      `ai_scan_resume_${Date.now()}_${Math.random().toString(36).slice(2)}.json`
    );
    try {
      const universe = ["SYM1", "SYM2", "SYM3", "SYM4", "SYM5"];
      const fetcher = async (sym: string) => ({
        symbol: sym,
        currentPrice: 500,
        candleTimestampIso: "2026-11-25T13:15:00.000+05:30",
        isCandleComplete: true,
      });

      // Instance 1 scans first 2 symbols (cursorOffset becomes 2)
      const scanner1 = new AutomatedUniverseScanEngine({
        stateFilePath: tmpFile,
        batchSize: 2,
        minBatchIntervalMs: 0,
      });

      const run1 = await scanner1.runNextBatch({
        universeSymbols: universe,
        fetcher,
      });
      expect(run1.executed).toBe(true);
      expect(run1.batchOutcomes.map((o) => o.symbol)).toEqual(["SYM1", "SYM2"]);
      expect(run1.state.cursorOffset).toBe(2);
      expect(run1.state.succeededTodayCount).toBe(2);
      expect(run1.state.status).toBe("PARTIAL");

      // Simulate process restart: new engine instance loads persisted state from tmpFile
      const scannerAfterRestart = new AutomatedUniverseScanEngine({
        stateFilePath: tmpFile,
        batchSize: 2,
        minBatchIntervalMs: 0,
      });

      const loadedState = scannerAfterRestart.getState();
      expect(loadedState.cursorOffset).toBe(2);
      expect(loadedState.processedSymbols).toEqual(["SYM1", "SYM2"]);

      // Resumes from SYM3, SYM4 (does NOT restart from SYM1)
      const run2 = await scannerAfterRestart.runNextBatch({
        universeSymbols: universe,
        fetcher,
      });
      expect(run2.executed).toBe(true);
      expect(run2.batchOutcomes.map((o) => o.symbol)).toEqual(["SYM3", "SYM4"]);
      expect(run2.state.cursorOffset).toBe(4);

      // Final batch completes the 5-symbol universe and records lastSuccessfulScanTimestampIso
      const run3 = await scannerAfterRestart.runNextBatch({
        universeSymbols: universe,
        fetcher,
      });
      expect(run3.batchOutcomes.map((o) => o.symbol)).toEqual(["SYM5"]);
      expect(run3.state.status).toBe("COMPLETED");
      expect(run3.state.cursorOffset).toBe(5);
      expect(run3.state.lastSuccessfulScanTimestampIso).not.toBeNull();
    } finally {
      if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
    }
  });

  it("6. Duplicate scheduler prevention & overlapping job lock: prevents starting duplicate schedulers or running overlapping batch scans", async () => {
    const tmpFile = path.join(
      os.tmpdir(),
      `ai_scan_duplock_${Date.now()}_${Math.random().toString(36).slice(2)}.json`
    );
    try {
      AutomatedUniverseScanEngine.resetActiveSchedulerInstanceCountForTest();
      const universe = ["A", "B", "C", "D"];
      const fetcher = async (sym: string) => {
        await new Promise((r) => setTimeout(r, 40));
        return {
          symbol: sym,
          currentPrice: 100,
          candleTimestampIso: "2026-11-25T13:15:00.000+05:30",
          isCandleComplete: true,
        };
      };

      const scanner = new AutomatedUniverseScanEngine({
        stateFilePath: tmpFile,
        batchSize: 2,
        minBatchIntervalMs: 0,
      });

      const s1 = scanner.startScheduler({
        universeSymbols: universe,
        fetcher,
        intervalMs: 60_000,
      });
      expect(s1.started).toBe(true);
      expect(s1.duplicatePrevented).toBe(false);
      expect(AutomatedUniverseScanEngine.getActiveSchedulerInstanceCount()).toBe(1);

      const s2 = scanner.startScheduler({
        universeSymbols: universe,
        fetcher,
        intervalMs: 60_000,
      });
      expect(s2.started).toBe(false);
      expect(s2.duplicatePrevented).toBe(true);
      expect(AutomatedUniverseScanEngine.getActiveSchedulerInstanceCount()).toBe(1);
      expect(scanner.getState().duplicateScansPreventedCount).toBeGreaterThanOrEqual(1);

      // Overlapping concurrent runNextBatch calls: second call must be blocked while first is running
      const [firstBatch, overlappingBatch] = await Promise.all([
        scanner.runNextBatch({ universeSymbols: universe, fetcher }),
        scanner.runNextBatch({ universeSymbols: universe, fetcher }),
      ]);

      expect(firstBatch.executed).toBe(true);
      expect(overlappingBatch.executed).toBe(false);
      expect(overlappingBatch.skippedReason).toBe("OVERLAPPING_JOB_IN_PROGRESS");

      scanner.stopScheduler();
      expect(AutomatedUniverseScanEngine.getActiveSchedulerInstanceCount()).toBe(0);
    } finally {
      if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
    }
  });

  it("7. Market holiday, weekend, and market-hours handling: never labels a market-closed, holiday, or weekend scan as fresh live data", () => {
    // Official NSE Holiday: Guru Nanak Jayanti on 2026-11-24 during normal trading hours (11:00 IST)
    const holidaySession = evaluateNseMarketSession(
      new Date("2026-11-24T11:00:00.000+05:30")
    );
    expect(holidaySession.status).toBe("HOLIDAY");
    expect(holidaySession.isTradingDay).toBe(false);
    expect(holidaySession.isMarketOpen).toBe(false);
    expect(holidaySession.canLabelScanAsLive).toBe(false);

    // Weekend: Saturday 2026-11-21 at 11:00 IST
    const weekendSession = evaluateNseMarketSession(
      new Date("2026-11-21T11:00:00.000+05:30")
    );
    expect(weekendSession.status).toBe("WEEKEND");
    expect(weekendSession.isTradingDay).toBe(false);
    expect(weekendSession.isMarketOpen).toBe(false);
    expect(weekendSession.canLabelScanAsLive).toBe(false);

    // Post-market closed on a weekday: Wednesday 2026-11-25 at 20:30 IST
    const closedSession = evaluateNseMarketSession(
      new Date("2026-11-25T20:30:00.000+05:30")
    );
    expect(closedSession.status).toBe("MARKET_CLOSED");
    expect(closedSession.isTradingDay).toBe(true);
    expect(closedSession.isMarketOpen).toBe(false);
    expect(closedSession.canLabelScanAsLive).toBe(false);

    // Regular NSE Open Session: Wednesday 2026-11-25 at 10:30 IST
    const openSession = evaluateNseMarketSession(
      new Date("2026-11-25T10:30:00.000+05:30")
    );
    expect(openSession.status).toBe("MARKET_OPEN");
    expect(openSession.isTradingDay).toBe(true);
    expect(openSession.isMarketOpen).toBe(true);
    expect(openSession.canLabelScanAsLive).toBe(true);
  });

  it("8. Completed candle requirement: blocks BREAKOUT_CONFIRMED when the breakout candle is incomplete (intra-bar spike)", async () => {
    const store = new InMemoryAIBreakoutStore();
    const engine = new AIBreakoutLifecycleEngine({ store });

    const incompleteEval = await engine.evaluateAndAdvanceCandidate({
      symbol: "INTRABAR",
      companyName: "Intra Bar Spike Ltd",
      aiConvictionScore: 89,
      verificationStatus: "VERIFIED",
      freshnessStatus: "FRESH",
      currentPrice: 515,
      consolidationLow: 470,
      consolidationHigh: 500,
      supportZoneLow: 465,
      supportZoneHigh: 475,
      breakoutTriggerPrice: 500,
      latestCandle: {
        timestampIso: "2026-11-25T13:15:00.000+05:30",
        open: 495,
        high: 518,
        low: 494,
        close: 515,
        volume: 800000,
        avgVolume20: 350000,
        isComplete: false, // Incomplete 4H candle!
      },
    });

    // Must NOT confirm breakout on an incomplete candle
    expect(incompleteEval.setup?.stage).not.toBe("BREAKOUT_CONFIRMED");
    expect(incompleteEval.setup?.breakoutConfirmed).toBe(false);
  });

  it("9. AI score separation: keeps AI Conviction, Strategy 03 4H Priority, Breakout Setup, and Fundamental Research strictly separate", async () => {
    const store = new InMemoryAIBreakoutStore();
    const engine = new AIBreakoutLifecycleEngine({ store });
    const bridge = new AIStocksDataBridgeService({ lifecycleEngine: engine });

    const { records, counts } = await bridge.buildUnifiedEvaluatedDataset({
      includeLiveScanOverlay: false,
      referenceNowIso: "2026-11-25T20:30:00.000+05:30",
    });

    expect(counts.strategy03Priority85PlusCount).toBe(17);
    expect(counts.aiConviction85PlusCount).toBe(0);

    const sunpharma = records.find((r) => r.symbol === "SUNPHARMA");
    expect(sunpharma?.strategy03Priority4hScore).toBe(90);
    expect(sunpharma?.breakoutSetupScore).toBe(90);
    expect(sunpharma?.aiConvictionScore).toBeNull();

    const uiRecords = buildAIBreakoutStockRecords({
      latestScan: null,
      bridgeRecords: records,
      reportsBySymbol: {},
    });
    expect(filterConviction85Plus(uiRecords)).toHaveLength(0);
    expect(filterPriority4h85Plus(uiRecords)).toHaveLength(17);
    expect(filterSetupForming(uiRecords)).toHaveLength(1792);
    expect(filterBreakoutWatch(uiRecords)).toHaveLength(83);
    expect(filterConfirmedBreakouts(uiRecords)).toHaveLength(18);
  });

  it("10. Duplicate paper trade prevention & pre-entry safety: blocks activation when manual Stop Loss is missing, and blocks duplicate active paper trades for the same symbol", async () => {
    const store = new InMemoryAIBreakoutStore();
    const engine = new AIBreakoutLifecycleEngine({ store });

    const confirmed = await engine.evaluateAndAdvanceCandidate({
      symbol: "DUPCHECK",
      companyName: "Duplicate Check Industries",
      aiConvictionScore: 92,
      verificationStatus: "VERIFIED",
      freshnessStatus: "FRESH",
      currentPrice: 1025,
      consolidationLow: 960,
      consolidationHigh: 1000,
      supportZoneLow: 955,
      supportZoneHigh: 965,
      breakoutTriggerPrice: 1000,
      latestCandle: {
        timestampIso: "2026-11-25T13:15:00.000+05:30",
        open: 995,
        high: 1030,
        low: 992,
        close: 1025,
        volume: 950000,
        avgVolume20: 400000,
        isComplete: true,
      },
    });
    expect(confirmed.setup?.stage).toBe("BREAKOUT_CONFIRMED");

    // Pre-entry safety check: missing manual Stop Loss MUST block trade activation
    await expect(
      engine.activatePaperTradeForSetup({
        setupId: confirmed.setup!.setupId,
        allowWhenAutoDisabled: true,
      })
    ).rejects.toThrow(/Manual Stop Loss is missing/i);

    // Activate with valid manual Stop Loss
    const firstTrade = await engine.activatePaperTradeForSetup({
      setupId: confirmed.setup!.setupId,
      manualStopLoss: 970,
      allowWhenAutoDisabled: true,
    });
    expect(firstTrade.trade.status).toBe("OPEN");

    // Attempting a second activation on the same symbol must be blocked
    await expect(
      engine.activatePaperTradeForSetup({
        setupId: confirmed.setup!.setupId,
        manualStopLoss: 970,
        allowWhenAutoDisabled: true,
      })
    ).rejects.toThrow(/Duplicate|already has an active/i);
  });

  it("11. Auto-removal after paper entry & safety lock invariants: removes symbol from pending watchlists on paper activation, moves to Closed Paper Trades on exit, and keeps automation & broker execution OFF", async () => {
    const store = new InMemoryAIBreakoutStore();
    const engine = new AIBreakoutLifecycleEngine({ store });
    const bridge = new AIStocksDataBridgeService({ lifecycleEngine: engine });

    const evalRes = await engine.evaluateAndAdvanceCandidate({
      symbol: "SUNPHARMA",
      companyName: "Sun Pharmaceutical Industries Ltd",
      exchange: "NSE",
      sector: "Healthcare",
      aiConvictionScore: 90,
      verificationStatus: "VERIFIED",
      freshnessStatus: "FRESH",
      currentPrice: 1955,
      supportZoneLow: 1747.2,
      supportZoneHigh: 1784.2,
      consolidationLow: 1858.1,
      consolidationHigh: 1943.9,
      breakoutTriggerPrice: 1943.9,
      latestCandle: {
        timestampIso: "2026-11-25T13:15:00.000Z",
        open: 1930,
        high: 1960,
        low: 1925,
        close: 1955,
        volume: 850000,
        avgVolume20: 500000,
        isComplete: true,
      },
    });

    const activated = await engine.activatePaperTradeForSetup({
      setupId: evalRes.setup!.setupId,
      manualStopLoss: 1860,
      actor: "USER_TEST",
      allowWhenAutoDisabled: true,
    });
    expect(activated.trade.status).toBe("OPEN");
    expect(activated.setup.removedFromWatchlist).toBe(true);

    bridge.invalidateCache();
    const afterOpen = await bridge.buildUnifiedEvaluatedDataset({
      includeLiveScanOverlay: false,
      referenceNowIso: "2026-11-25T20:30:00.000+05:30",
    });
    expect(afterOpen.records).toHaveLength(2383);
    expect(afterOpen.counts.paperTradeActiveCount).toBe(1);
    expect(afterOpen.counts.breakoutWatchCount).toBe(82);

    const uiRecordsActive = buildAIBreakoutStockRecords({
      latestScan: null,
      bridgeRecords: afterOpen.records,
      reportsBySymbol: {},
      persistedSetups: (await engine.getFullPipelineState()).setups,
      persistedTrades: (await engine.getFullPipelineState()).trades,
    });
    expect(
      filterBreakoutWatch(uiRecordsActive).some((r) => r.symbol === "SUNPHARMA")
    ).toBe(false);

    // Target hit exit -> Closed Paper Trades
    await engine.evaluateMarketUpdateForActiveTrade({
      tradeId: activated.trade.tradeId,
      candle: {
        timestampIso: "2026-11-26T09:15:00.000Z",
        open: 2100,
        high: activated.trade.aiTargetPrice + 10,
        low: 2090,
        close: activated.trade.aiTargetPrice + 5,
      },
    });

    bridge.invalidateCache();
    const afterClose = await bridge.buildUnifiedEvaluatedDataset({
      includeLiveScanOverlay: false,
      referenceNowIso: "2026-11-25T20:30:00.000+05:30",
    });
    expect(afterClose.counts.paperTradeActiveCount).toBe(0);
    expect(afterClose.counts.closedPaperTradesCount).toBe(1);

    const pipelineRows = buildUnifiedAIBreakoutPipelineRows({
      stockRecords: buildAIBreakoutStockRecords({
        latestScan: null,
        bridgeRecords: afterClose.records,
        reportsBySymbol: {},
        persistedSetups: (await engine.getFullPipelineState()).setups,
        persistedTrades: (await engine.getFullPipelineState()).trades,
      }),
      persistedSetups: (await engine.getFullPipelineState()).setups,
      persistedTrades: (await engine.getFullPipelineState()).trades,
    });
    expect(filterPipelineRowsByStage(pipelineRows, "CLOSED")).toHaveLength(1);
    expect(filterPipelineRowsByStage(pipelineRows, "PAPER_TRADE_ACTIVE")).toHaveLength(0);

    // Safety locks remain intact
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
