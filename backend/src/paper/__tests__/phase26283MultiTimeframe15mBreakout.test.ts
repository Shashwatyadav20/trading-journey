import { describe, expect, it } from "vitest";
import {
  AIStockPatternAndPaperTradeEngine,
  evaluate15mBreakoutConfirmation,
} from "../../ai/breakout/AIStockPatternAndPaperTradeEngine";
import { BreakoutRetestLifecycleManager } from "../../ai/breakout/BreakoutRetestLifecycleManager";
import { AutomatedBreakoutPaperTradingEngine } from "../AutomatedBreakoutPaperTradingEngine";
import { CentralizedRiskManagementEngine } from "../../risk/CentralizedRiskManagementEngine";
import { PaperTradingOperationsEngine } from "../PaperTradingOperationsEngine";
import type { Phase20OhlcvCandle } from "../../../../lib/ai/aiStockPatternPhase20Types";

function make4hReadyCandles(baseIso = "2026-12-08T04:00:00.000Z"): Phase20OhlcvCandle[] {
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
  // Strong impulse (100 -> 116) followed by tight consolidation (high 117.0, low 114.5), NOT yet closed above 117
  return [
    c(-24, 100, 102, 99, 101, 100_000),
    c(-20, 101, 109, 100, 108, 220_000),
    c(-16, 108, 117, 107, 116, 250_000),
    c(-12, 116, 117.0, 114.5, 115.2, 70_000),
    c(-8, 115.2, 116.5, 114.6, 115.8, 65_000),
    c(-4, 115.8, 116.9, 114.8, 116.4, 60_000),
  ];
}

function make15mCandle(
  timestampIso: string,
  o: number,
  h: number,
  l: number,
  cl: number,
  isComplete = true
): Phase20OhlcvCandle {
  return {
    timestampIso,
    open: o,
    high: h,
    low: l,
    close: cl,
    volume: 45_000,
    isComplete,
    timeframe: "15M",
  };
}

function makeTestEngine() {
  const paperOps = new PaperTradingOperationsEngine();
  const risk = new CentralizedRiskManagementEngine();
  const autoPaper = new AutomatedBreakoutPaperTradingEngine();
  const lifecycle = new BreakoutRetestLifecycleManager({
    getSupabaseClient: () => null,
  });
  return {
    paperOps,
    autoPaper,
    lifecycle,
    engine: new AIStockPatternAndPaperTradeEngine({
      autoPaperEngine: autoPaper,
      paperOpsEngine: paperOps,
      riskEngine: risk,
      lifecycleManager: lifecycle,
    }),
  };
}

describe("Phase 26.2.83 — 4H Breakout Setup + 15M Candle-Close Confirmation (12 Tests)", () => {
  it("1. 15m completed candle close strictly above 4H resistance confirms breakout", () => {
    const res = evaluate15mBreakoutConfirmation({
      symbol: "JAYAGROGN",
      exchange: "NSE",
      direction: "BULLISH",
      breakoutLevel: 240,
      setupState: "BREAKOUT_READY",
      candles15m: [make15mCandle("2026-12-09T04:15:00.000Z", 239, 242, 238.5, 241.5, true)],
      candles15mFreshness: "FRESH",
    });
    expect(res.confirmed).toBe(true);
    expect(res.triggerClose).toBe(241.5);
    expect(res.locked4hBreakoutLevel).toBe(240);
  });

  it("2. 15m wick above resistance with close below does NOT confirm", () => {
    const res = evaluate15mBreakoutConfirmation({
      symbol: "JAYAGROGN",
      breakoutLevel: 240,
      setupState: "BREAKOUT_READY",
      candles15m: [make15mCandle("2026-12-09T04:15:00.000Z", 238, 243, 237.5, 239.8, true)],
      candles15mFreshness: "FRESH",
    });
    expect(res.confirmed).toBe(false);
    expect(res.wickOnlyBlocked).toBe(true);
  });

  it("3. Incomplete 15m candle does NOT confirm even if close > breakoutLevel", () => {
    const res = evaluate15mBreakoutConfirmation({
      symbol: "JAYAGROGN",
      breakoutLevel: 240,
      setupState: "BREAKOUT_READY",
      candles15m: [make15mCandle("2026-12-09T04:15:00.000Z", 239, 244, 239, 243, false)],
      candles15mFreshness: "FRESH",
    });
    expect(res.confirmed).toBe(false);
    expect(res.incompleteCandleBlocked).toBe(true);
  });

  it("4. 15m close exactly at breakout level does NOT confirm", () => {
    const res = evaluate15mBreakoutConfirmation({
      symbol: "JAYAGROGN",
      breakoutLevel: 240,
      setupState: "BREAKOUT_READY",
      candles15m: [make15mCandle("2026-12-09T04:15:00.000Z", 238, 241, 238, 240, true)],
      candles15mFreshness: "FRESH",
    });
    expect(res.confirmed).toBe(false);
    expect(res.wickOnlyBlocked).toBe(true);
  });

  it("5. Stale or missing 15m candle data fails closed", () => {
    const staleRes = evaluate15mBreakoutConfirmation({
      symbol: "JAYAGROGN",
      breakoutLevel: 240,
      setupState: "BREAKOUT_READY",
      candles15m: [make15mCandle("2026-12-09T04:15:00.000Z", 239, 243, 239, 242, true)],
      candles15mFreshness: "STALE",
    });
    expect(staleRes.confirmed).toBe(false);
    expect(staleRes.staleDataBlocked).toBe(true);

    const missingRes = evaluate15mBreakoutConfirmation({
      symbol: "JAYAGROGN",
      breakoutLevel: 240,
      setupState: "BREAKOUT_READY",
      candles15m: [],
      candles15mFreshness: "FRESH",
    });
    expect(missingRes.confirmed).toBe(false);
    expect(missingRes.staleDataBlocked).toBe(true);
  });

  it("6 & 7. Engine removes stock from BREAKOUT_READY and moves it to BREAKOUT_CONFIRMED with original 4H level preserved", () => {
    const { engine } = makeTestEngine();
    const candles4h = make4hReadyCandles("2026-12-08T04:00:00.000Z");

    const { record: readyRec } = engine.evaluateStockAndOptionallyTriggerPaperTrade({
      symbol: "INFY",
      companyName: "Infosys",
      exchange: "NSE",
      currentPrice: 116.4,
      priceStatus: "DELAYED",
      dataFreshness: "FRESH",
      candles: candles4h,
      candles15m: [make15mCandle("2026-12-08T05:00:00.000Z", 115.8, 116.8, 115.6, 116.3, true)],
      candles15mFreshness: "FRESH",
    });
    expect(readyRec.consolidationLifecycleState).toBe("BREAKOUT_READY");
    expect(readyRec.consolidation.consolidationHigh).toBe(117);

    const { record: confirmedRec } = engine.evaluateStockAndOptionallyTriggerPaperTrade({
      symbol: "INFY",
      companyName: "Infosys",
      exchange: "NSE",
      currentPrice: 118.2,
      priceStatus: "DELAYED",
      dataFreshness: "FRESH",
      candles: candles4h,
      candles15m: [make15mCandle("2026-12-08T05:15:00.000Z", 116.5, 118.5, 116.4, 118.2, true)],
      candles15mFreshness: "FRESH",
    });
    expect(confirmedRec.consolidationLifecycleState).toBe("BREAKOUT_CONFIRMED");
    expect(confirmedRec.consolidationLifecycleState).not.toBe("BREAKOUT_READY");
    expect(confirmedRec.consolidation.consolidationHigh).toBe(117);
    expect(confirmedRec.breakoutConfirmation.breakoutTriggerPrice).toBe(117);
    expect(confirmedRec.breakoutConfirmation.confirmationPrice).toBe(118.2);
  });

  it("8. Duplicate 15m confirmation for the same signalId is blocked", () => {
    const seen = new Set<string>();
    const first = evaluate15mBreakoutConfirmation({
      symbol: "TCS",
      breakoutLevel: 4000,
      setupState: "BREAKOUT_READY",
      candles15m: [make15mCandle("2026-12-09T04:15:00.000Z", 3995, 4020, 3990, 4015, true)],
      candles15mFreshness: "FRESH",
      alreadyConfirmedSignalIds: seen,
    });
    expect(first.confirmed).toBe(true);
    seen.add(first.signalId!);

    const second = evaluate15mBreakoutConfirmation({
      symbol: "TCS",
      breakoutLevel: 4000,
      setupState: "BREAKOUT_READY",
      candles15m: [make15mCandle("2026-12-09T04:15:00.000Z", 3995, 4020, 3990, 4015, true)],
      candles15mFreshness: "FRESH",
      alreadyConfirmedSignalIds: seen,
    });
    expect(second.confirmed).toBe(false);
    expect(second.duplicateBlocked).toBe(true);
  });

  it("9. Invalidated or expired 4H setup cannot confirm on 15m", () => {
    const inv = evaluate15mBreakoutConfirmation({
      symbol: "TCS",
      breakoutLevel: 4000,
      setupState: "INVALIDATED",
      candles15m: [make15mCandle("2026-12-09T04:15:00.000Z", 3995, 4020, 3990, 4015, true)],
      candles15mFreshness: "FRESH",
    });
    expect(inv.confirmed).toBe(false);
    expect(inv.setupInvalidatedBlocked).toBe(true);

    const exp = evaluate15mBreakoutConfirmation({
      symbol: "TCS",
      breakoutLevel: 4000,
      setupState: "RETEST_EXPIRED",
      candles15m: [make15mCandle("2026-12-09T04:15:00.000Z", 3995, 4020, 3990, 4015, true)],
      candles15mFreshness: "FRESH",
    });
    expect(exp.confirmed).toBe(false);
    expect(exp.setupInvalidatedBlocked).toBe(true);
  });

  it("10. Bearish symmetry confirms strictly below support and rejects wick/equal-close", () => {
    const wickOnly = evaluate15mBreakoutConfirmation({
      symbol: "SBIN",
      direction: "BEARISH",
      breakoutLevel: 800,
      setupState: "BREAKOUT_READY",
      candles15m: [make15mCandle("2026-12-09T04:15:00.000Z", 805, 806, 796, 800, true)],
      candles15mFreshness: "FRESH",
    });
    expect(wickOnly.confirmed).toBe(false);
    expect(wickOnly.wickOnlyBlocked).toBe(true);

    const confirmed = evaluate15mBreakoutConfirmation({
      symbol: "SBIN",
      direction: "BEARISH",
      breakoutLevel: 800,
      setupState: "BREAKOUT_READY",
      candles15m: [make15mCandle("2026-12-09T04:30:00.000Z", 801, 802, 794, 796.5, true)],
      candles15mFreshness: "FRESH",
    });
    expect(confirmed.confirmed).toBe(true);
    expect(confirmed.triggerClose).toBe(796.5);
  });

  it("11. Existing retest lifecycle remains intact after 15m breakout confirmation", () => {
    const { engine } = makeTestEngine();
    const candles4h = make4hReadyCandles("2026-12-08T04:00:00.000Z");

    const { record: confirmedRec } = engine.evaluateStockAndOptionallyTriggerPaperTrade({
      symbol: "RELIANCE",
      companyName: "Reliance",
      exchange: "NSE",
      userId: "user-1",
      currentPrice: 118.2,
      priceStatus: "DELAYED",
      dataFreshness: "FRESH",
      candles: candles4h,
      candles15m: [make15mCandle("2026-12-08T05:15:00.000Z", 116.5, 118.5, 116.4, 118.2, true)],
      candles15mFreshness: "FRESH",
    });

    expect(confirmedRec.consolidationLifecycleState).toBe("BREAKOUT_CONFIRMED");
    expect(confirmedRec.retestLifecycle).toBeTruthy();
    expect(
      ["BREAKOUT_CONFIRMED", "RETEST_PENDING"].includes(
        confirmedRec.retestLifecycle!.state
      )
    ).toBe(true);
    expect(confirmedRec.retestLifecycle!.breakoutLevel).toBe(117);
  });

  it("12. Zero paper trades or broker orders created on 15m confirmation when autoPaperTradeEnabled=false", () => {
    const { engine, paperOps } = makeTestEngine();
    const initialCount = paperOps.getOpenPositions().length;
    engine.updateAutomationControls({
      autoPaperTradeEnabled: false,
      entriesPaused: true,
    });
    const candles4h = make4hReadyCandles("2026-12-08T04:00:00.000Z");

    const { record: rec, paperTradeTriggered } = engine.evaluateStockAndOptionallyTriggerPaperTrade({
      symbol: "HDFCBANK",
      companyName: "HDFC Bank",
      exchange: "NSE",
      currentPrice: 118.2,
      priceStatus: "DELAYED",
      dataFreshness: "FRESH",
      candles: candles4h,
      candles15m: [make15mCandle("2026-12-08T05:15:00.000Z", 116.5, 118.5, 116.4, 118.2, true)],
      candles15mFreshness: "FRESH",
    });

    expect(rec.consolidationLifecycleState).toBe("BREAKOUT_CONFIRMED");
    expect(paperTradeTriggered).toBe(false);
    expect(paperOps.getOpenPositions().length).toBe(initialCount);
    expect(paperOps.getOpenPositions().some((p) => p.symbol === "HDFCBANK")).toBe(false);
  });
});
