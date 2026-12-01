import { describe, it, expect, beforeEach, vi } from "vitest";
import Fastify from "fastify";
import type { StrategyCandle } from "../../swing/strategies/ImpulseConsolidationDojiStrategy";

vi.mock("../../../auth/middleware", () => ({
  authenticateRequest: async (request: any, reply: any) => {
    const auth = request.headers?.authorization;
    if (!auth || auth !== "Bearer valid-test-token") {
      return reply.status(401).send({ success: false, error: "Unauthorized" });
    }
    request.user = { userId: "user-123", email: "test@example.com" };
  },
  getVerifiedUser: (request: any) => {
    if (!request.user) throw new Error("Unauthenticated");
    return request.user;
  },
}));
import {
  ExperimentalPaperTradeManager,
  InMemoryExperimentalPaperStore,
  calculateEquityRoundTripCharges,
} from "../ExperimentalPaperTradeManager";
import {
  ExperimentalS01Runner,
  calculateExperimentalS01MonetarySizing,
} from "../ExperimentalS01Runner";
import { runIsolatedStrategy01Validation } from "../Strategy01ValidationHarness";
import { cleanAndValidateCandles } from "../../swing/dailyStrategyScanner";
import { BrokerSafetyLock } from "../../security/BrokerSafetyLock";
import { DailyRiskController } from "../../risk/DailyRiskController";
import { DEFAULT_NIFTY_CONFIG } from "../../config/niftyConfig";
import { buildExperimentalPaperRoutes } from "../../../routes/experimentalPaper";

const BASE_TS = Date.UTC(2026, 6, 1, 9, 15, 0);
const DAY_MS = 24 * 60 * 60 * 1000;

function makeBreakoutCandles(boxMid = 1000): StrategyCandle[] {
  const candles: StrategyCandle[] = [];
  for (let i = 0; i < 40; i++) {
    candles.push({
      time: BASE_TS + i * DAY_MS,
      open: boxMid - 2,
      high: boxMid + 2,
      low: boxMid - 4,
      close: boxMid,
      volume: 100_000,
    });
  }
  for (let i = 40; i < 43; i++) {
    const base = boxMid + (i - 40) * 14;
    candles.push({
      time: BASE_TS + i * DAY_MS,
      open: base,
      high: base + 14,
      low: base - 1,
      close: base + 12,
      volume: 260_000,
    });
  }
  for (let i = 43; i < 52; i++) {
    candles.push({
      time: BASE_TS + i * DAY_MS,
      open: boxMid + 38,
      high: boxMid + 42,
      low: boxMid + 34,
      close: boxMid + 39,
      volume: 55_000,
    });
  }
  // Doji
  candles.push({
    time: BASE_TS + 52 * DAY_MS,
    open: boxMid + 39,
    high: boxMid + 42,
    low: boxMid + 35,
    close: boxMid + 39.2,
    volume: 50_000,
  });
  // Breakout
  candles.push({
    time: BASE_TS + 53 * DAY_MS,
    open: boxMid + 39.5,
    high: boxMid + 47,
    low: boxMid + 39,
    close: boxMid + 46,
    volume: 200_000,
  });
  return candles;
}

describe("Phase 5.1 — Experimental Paper Trading Engine + Strategy 01", () => {
  let store: InMemoryExperimentalPaperStore;
  let riskCtrl: DailyRiskController;
  let manager: ExperimentalPaperTradeManager;
  let runner: ExperimentalS01Runner;

  beforeEach(() => {
    store = new InMemoryExperimentalPaperStore();
    riskCtrl = new DailyRiskController({ ...DEFAULT_NIFTY_CONFIG });
    manager = new ExperimentalPaperTradeManager({
      store,
      safetyLock: new BrokerSafetyLock(),
      riskController: riskCtrl,
    });
    runner = new ExperimentalS01Runner({ manager, store });
  });

  it("1. Defaults to OFF and blocks Strategy 02 activation", async () => {
    const status = await manager.getStatus();
    expect(status.liveTrading).toBe(false);
    expect(status.brokerExecutionEnabled).toBe(false);
    expect(status.configs.STRATEGY_01.enabled).toBe(false);
    expect(status.configs.STRATEGY_02.enabled).toBe(false);
    expect(status.retirementManifestStatus.STRATEGY_01).toBe("RETIRED_RESEARCH_ONLY");
    expect(status.retirementManifestStatus.STRATEGY_02).toBe("RETIRED_RESEARCH_ONLY");

    await expect(
      manager.setStrategyEnabled("STRATEGY_02", true, "user-1")
    ).rejects.toThrow(/blocked/i);

    const res = await runner.evaluateSymbol({
      symbol: "RELIANCE",
      candles: makeBreakoutCandles(),
      nowMs: BASE_TS + 53 * DAY_MS + 60_000,
    });
    expect(res.decision).toBe("REJECT");
    expect(res.reason).toContain("disabled (default OFF)");
  });

  it("2. Enforces idempotency and prevents duplicate entries on repeated scanner runs", async () => {
    await manager.setStrategyEnabled("STRATEGY_01", true, "user-1");
    const candles = makeBreakoutCandles();
    const nowMs = BASE_TS + 53 * DAY_MS + 60_000;

    const first = await runner.evaluateSymbol({ symbol: "RELIANCE", candles, nowMs });
    expect(first.decision).toBe("ENTER");
    expect(first.trade).not.toBeNull();
    expect(first.idempotencyKey).toMatch(/^S01:RELIANCE:/);

    const second = await runner.evaluateSymbol({ symbol: "RELIANCE", candles, nowMs });
    expect(second.decision).toBe("ENTER");
    expect(second.trade?.tradeId).toBe(first.trade?.tradeId);

    const openTrades = await manager.listTrades({ status: "OPEN" });
    expect(openTrades).toHaveLength(1);
  });

  it("3. Correctly sizes monetary risk (fixes Phase 2.2) and rejects when DailyRiskController is locked", async () => {
    // Structural SL is 6% below entry -> monetary risk sizing reduces quantity to keep INR risk <= ₹9,000
    const sizing = calculateExperimentalS01MonetarySizing({
      entryPrice: 1000,
      stopLossPrice: 940, // 6% SL distance
    });
    expect(sizing.valid).toBe(true);
    expect(sizing.quantity).toBeGreaterThan(0);
    expect(sizing.plannedMonetaryRiskInr).toBeLessThanOrEqual(9000);

    // Reject if DailyRiskController is locked
    riskCtrl.recordTradeClosed(-6000); // breaches -5000 daily loss limit
    await manager.setStrategyEnabled("STRATEGY_01", true, "user-1");
    const lockedRes = await runner.evaluateSymbol({
      symbol: "INFY",
      candles: makeBreakoutCandles(),
      nowMs: BASE_TS + 53 * DAY_MS + 60_000,
    });
    expect(lockedRes.decision).toBe("REJECT");
    expect(lockedRes.reason).toContain("DailyRiskController locked");
  });

  it("4. Simulates bid/ask fill, slippage, and equity charges accurately", async () => {
    await manager.setStrategyEnabled("STRATEGY_01", true, "user-1");
    const entry = await manager.createSimulatedEntry({
      idempotencyKey: "S01:TCS:2026-08-23:LONG",
      strategyId: "STRATEGY_01",
      strategyName: "Strategy 01",
      desk: "SWING",
      underlying: "TCS",
      instrumentType: "EQUITY",
      contractIdentifier: "TCS.NS",
      side: "LONG",
      referencePrice: 1000,
      askPrice: 1001,
      requestedQuantity: 50,
      initialSl: 980,
      target: 1040,
      slippageBps: 8,
      signalEvidence: {},
    });
    expect(entry.accepted).toBe(true);
    expect(entry.trade?.entryPrice).toBeCloseTo(1001.8, 2); // ask 1001 * 1.0008
    const charges = calculateEquityRoundTripCharges({
      entryPrice: 1001.8,
      exitPrice: 1001.8,
      quantity: 50,
      slippageInr: (1001.8 - 1000) * 50,
    });
    expect(entry.trade?.chargesInr).toBeCloseTo(charges.totalChargesInr, 2);
  });

  it("5. Handles gap-through-SL and conservative SL-before-target ordering", async () => {
    await manager.setStrategyEnabled("STRATEGY_01", true, "user-1");
    const t1 = await manager.createSimulatedEntry({
      idempotencyKey: "S01:GAP:LONG",
      strategyId: "STRATEGY_01",
      strategyName: "Strategy 01",
      desk: "SWING",
      underlying: "HDFC",
      instrumentType: "EQUITY",
      contractIdentifier: "HDFC.NS",
      side: "LONG",
      referencePrice: 1000,
      requestedQuantity: 10,
      initialSl: 980,
      target: 1040,
      signalEvidence: {},
    });
    const closedGap = await manager.evaluateBarForTrade({
      tradeId: t1.trade!.tradeId,
      bar: { open: 970, high: 1050, low: 965, close: 1045 },
    });
    expect(closedGap.status).toBe("CLOSED");
    expect(closedGap.exitReason).toBe("GAP_THROUGH_SL");
    expect(closedGap.exitPrice).toBeLessThan(970);

    const t2 = await manager.createSimulatedEntry({
      idempotencyKey: "S01:CONSERVATIVE:LONG",
      strategyId: "STRATEGY_01",
      strategyName: "Strategy 01",
      desk: "SWING",
      underlying: "ICICI",
      instrumentType: "EQUITY",
      contractIdentifier: "ICICI.NS",
      side: "LONG",
      referencePrice: 1000,
      requestedQuantity: 10,
      initialSl: 980,
      target: 1040,
      signalEvidence: {},
    });
    // Both SL (980) and target (1040) touched in same bar -> SL must trigger first
    const closedSl = await manager.evaluateBarForTrade({
      tradeId: t2.trade!.tradeId,
      bar: { open: 1005, high: 1050, low: 975, close: 1045 },
    });
    expect(closedSl.status).toBe("CLOSED");
    expect(closedSl.exitReason).toBe("SL_HIT");
  });

  it("6. Recovers open trades after restart and supports manual emergency close", async () => {
    await manager.setStrategyEnabled("STRATEGY_01", true, "user-1");
    const entry = await manager.createSimulatedEntry({
      idempotencyKey: "S01:RECOVER:LONG",
      strategyId: "STRATEGY_01",
      strategyName: "Strategy 01",
      desk: "SWING",
      underlying: "SBIN",
      instrumentType: "EQUITY",
      contractIdentifier: "SBIN.NS",
      side: "LONG",
      referencePrice: 800,
      requestedQuantity: 20,
      initialSl: 780,
      target: 840,
      signalEvidence: {},
    });

    // Simulate backend restart with a fresh manager reading the same persistent store
    const restartedManager = new ExperimentalPaperTradeManager({
      store,
      safetyLock: new BrokerSafetyLock(),
      riskController: riskCtrl,
    });
    const recovered = await restartedManager.recoverOpenTrades();
    expect(recovered).toHaveLength(1);
    expect(recovered[0].tradeId).toBe(entry.trade!.tradeId);

    const closed = await restartedManager.emergencyCloseTrade({
      tradeId: recovered[0].tradeId,
      marketPrice: 815,
      actor: "admin-user",
    });
    expect(closed.status).toBe("CLOSED");
    expect(closed.exitReason).toBe("MANUAL_EMERGENCY_CLOSE:admin-user");
    expect(closed.realizedPnlInr).toBeGreaterThan(0);
  });

  it("7. API integration enforces authentication, default-OFF toggle, and emergency close", async () => {
    const token = "valid-test-token";

    const app = Fastify();
    await app.register(buildExperimentalPaperRoutes(manager));

    // Unauthenticated request rejected
    const unauth = await app.inject({ method: "GET", url: "/api/indian/experimental-paper/status" });
    expect(unauth.statusCode).toBe(401);

    // Authenticated status defaults to OFF
    const statusRes = await app.inject({
      method: "GET",
      url: "/api/indian/experimental-paper/status",
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(statusRes.statusCode).toBe(200);
    expect(statusRes.json().configs.STRATEGY_01.enabled).toBe(false);

    // Toggle S02 blocked
    const s02Toggle = await app.inject({
      method: "POST",
      url: "/api/indian/experimental-paper/toggle",
      headers: { Authorization: `Bearer ${token}` },
      payload: { strategyId: "STRATEGY_02", enabled: true },
    });
    expect(s02Toggle.statusCode).toBe(403);

    // Toggle S01 ON -> create entry -> emergency close via API
    const s01Toggle = await app.inject({
      method: "POST",
      url: "/api/indian/experimental-paper/toggle",
      headers: { Authorization: `Bearer ${token}` },
      payload: { strategyId: "STRATEGY_01", enabled: true },
    });
    expect(s01Toggle.statusCode).toBe(200);
    expect(s01Toggle.json().liveTrading).toBe(false);

    const entry = await manager.createSimulatedEntry({
      idempotencyKey: "S01:API:LONG",
      strategyId: "STRATEGY_01",
      strategyName: "Strategy 01",
      desk: "SWING",
      underlying: "LT",
      instrumentType: "EQUITY",
      contractIdentifier: "LT.NS",
      side: "LONG",
      referencePrice: 3500,
      requestedQuantity: 5,
      initialSl: 3400,
      target: 3700,
      signalEvidence: {},
    });

    const closeRes = await app.inject({
      method: "POST",
      url: `/api/indian/experimental-paper/trades/${entry.trade!.tradeId}/emergency-close`,
      headers: { Authorization: `Bearer ${token}` },
      payload: { marketPrice: 3550 },
    });
    expect(closeRes.statusCode).toBe(200);
    expect(closeRes.json().trade.status).toBe("CLOSED");
    await app.close();
  });

  it("8. Rejects incomplete intraday candles before 15:30 IST and invalid/stale OHLCV", () => {
    const rawDaily = Array.from({ length: 50 }, (_, i) => ({
      date: new Date(Date.UTC(2026, 9, 1 + i)).toISOString().slice(0, 10),
      open: 100,
      high: 105,
      low: 98,
      close: 102,
      volume: 100_000,
    }));
    const lastDate = rawDaily[rawDaily.length - 1].date;
    // Simulate 11:00 IST (05:30 UTC) on lastDate -> last bar is incomplete and must be excluded
    const midSessionNow = new Date(`${lastDate}T05:30:00.000Z`);
    const cleaned = cleanAndValidateCandles(rawDaily, {
      requireCompleted: true,
      now: midSessionNow,
      minCandlesForScan: 45,
    });
    expect(cleaned.valid).toBe(true);
    expect(cleaned.inProgressExcluded).toBe(true);
    expect(cleaned.candles.length).toBe(49);

    // Invalid high < low bar is discarded
    const invalidRes = cleanAndValidateCandles(
      [{ date: "2026-10-01", open: 100, high: 95, low: 98, close: 99, volume: 1000 }],
      { requireCompleted: false, minCandlesForScan: 10 }
    );
    expect(invalidRes.valid).toBe(false);
    expect(invalidRes.discardedInvalid).toBe(1);
  });

  it("9. Validates 3 monetary risk sizing cases (normal, high-SL scaled down, and rejected)", () => {
    // Case A: Standard 2% SL -> ₹9,000 budget, capped at ₹3,00,000 capital
    const caseA = calculateExperimentalS01MonetarySizing({ entryPrice: 1000, stopLossPrice: 980 });
    expect(caseA.valid).toBe(true);
    expect(caseA.deployedCapitalInr).toBeLessThanOrEqual(300_000);
    expect(caseA.plannedMonetaryRiskInr).toBeLessThanOrEqual(9000);

    // Case B: Wide 6% SL -> quantity scales down so monetary risk stays <= ₹9,000 (not rejected!)
    const caseB = calculateExperimentalS01MonetarySizing({ entryPrice: 1000, stopLossPrice: 940 });
    expect(caseB.valid).toBe(true);
    expect(caseB.quantity).toBeLessThan(caseA.quantity);
    expect(caseB.plannedMonetaryRiskInr).toBeLessThanOrEqual(9000);

    // Case C: Rejected when plannedRiskPct exceeds 5% ceiling or entryPrice > ₹3,00,000
    const caseC1 = calculateExperimentalS01MonetarySizing({
      entryPrice: 1000,
      stopLossPrice: 980,
      plannedRiskPct: 6.0,
    });
    expect(caseC1.valid).toBe(false);
    const caseC2 = calculateExperimentalS01MonetarySizing({ entryPrice: 350_000, stopLossPrice: 340_000 });
    expect(caseC2.valid).toBe(false);
  });

  it("10. Validates non-widening TSL, 5% partial-fill cap, and SIMULATED_VALIDATION harness isolation", async () => {
    await manager.setStrategyEnabled("STRATEGY_01", true, "user-1");
    // 5% of 1000 volume = 50 shares max fill even if 200 requested
    const partialEntry = await manager.createSimulatedEntry({
      idempotencyKey: "S01:PARTIAL:LONG",
      strategyId: "STRATEGY_01",
      strategyName: "Strategy 01",
      desk: "SWING",
      underlying: "MARUTI",
      instrumentType: "EQUITY",
      contractIdentifier: "MARUTI.NS",
      side: "LONG",
      referencePrice: 1000,
      requestedQuantity: 200,
      barVolume: 1000,
      initialSl: 980,
      target: 1060,
      signalEvidence: {},
    });
    expect(partialEntry.accepted).toBe(true);
    expect(partialEntry.trade?.quantity).toBe(50);

    // +1R move (entry ~1000.8, risk ~20.8 -> close 1025 >= +1R) moves TSL to breakeven
    const after1R = await manager.evaluateBarForTrade({
      tradeId: partialEntry.trade!.tradeId,
      bar: { open: 1005, high: 1026, low: 1002, close: 1025 },
    });
    expect(after1R.trailingState).toBe("BREAKEVEN");
    expect(after1R.currentSl).toBe(after1R.entryPrice);

    // Pullback bar that does NOT hit breakeven SL must NOT widen SL back down
    const afterPullback = await manager.evaluateBarForTrade({
      tradeId: partialEntry.trade!.tradeId,
      bar: { open: 1020, high: 1022, low: 1005, close: 1008 },
    });
    expect(afterPullback.currentSl).toBe(after1R.entryPrice);

    // Isolated validation harness runs with mode = SIMULATED_VALIDATION
    const candles = makeBreakoutCandles(1000);
    candles.push({
      time: BASE_TS + 54 * DAY_MS,
      open: 1047,
      high: 1120,
      low: 1045,
      close: 1110,
      volume: 200_000,
    });
    const replay = runIsolatedStrategy01Validation({
      datasets: [{ symbol: "TESTSYM", candles }],
    });
    expect(replay.mode).toBe("SIMULATED_VALIDATION");
    expect(replay.bidAskAvailable).toBe(false);
    expect(replay.tradesExecuted).toBe(1);
    expect(replay.trades[0].mode).toBe("SIMULATED_VALIDATION");
    expect(replay.trades[0].exitReason).toBe("TARGET_HIT");
  });
});
