import { describe, expect, it } from "vitest";
import {
  DEFAULT_FO_ORDER_BLOCK_CONFIG,
  detectOrderBlocksForTimeframe,
  evaluateMultiTfOrderBlockStrategy,
  type FOCandle,
} from "../../../../lib/indian/foOrderBlockEngine";

function makeBar(
  iso: string,
  o: number,
  h: number,
  l: number,
  c: number,
  isComplete = true
): FOCandle {
  return { timestampIso: iso, open: o, high: h, low: l, close: c, isComplete };
}

function addMinutesIso(baseIso: string, mins: number): string {
  return new Date(Date.parse(baseIso) + mins * 60_000).toISOString();
}

describe("15m / 1H / 4H Order Block + EMA 20 F&O Strategy", () => {
  it("1. Detects Bull & Bear OBs on closed candles with Strong/Medium & EMA 20 ✓ alignment (no volume filter)", () => {
    const baseIso = "2026-12-10T03:45:00.000Z"; // 09:15 IST
    const candles: FOCandle[] = [];
    // 20 warm-up bars for ATR(14) and EMA(20) around 24000 with ~20pt range
    for (let i = 0; i < 20; i++) {
      candles.push(
        makeBar(addMinutesIso(baseIso, i * 15), 24000, 24015, 23995, 24005)
      );
    }
    // Index 20: Bearish OB candle
    candles.push(
      makeBar(addMinutesIso(baseIso, 20 * 15), 24010, 24015, 23990, 23995)
    );
    // Index 21: Strong Bullish impulse (> 3x ATR ~20 => > 60pt body, body/range > 0.35, close > prev.high)
    candles.push(
      makeBar(addMinutesIso(baseIso, 21 * 15), 23996, 24090, 23994, 24085)
    );

    const res = detectOrderBlocksForTimeframe({
      symbol: "NIFTY",
      timeframe: "15m",
      candles,
      config: DEFAULT_FO_ORDER_BLOCK_CONFIG,
    });

    expect(res.boxes.length).toBe(1);
    const box = res.boxes[0];
    expect(box.side).toBe("Bull");
    expect(box.strength).toBe("Strong");
    expect(box.emaAligned).toBe(true);
    expect(box.label).toBe("15m Bull Strong ✓");
    expect(box.low).toBe(23990);
    expect(box.high).toBe(24015);
  });

  it("2. Enforces max 5 live boxes per side per timeframe and invalidates on far-side 15m close", () => {
    const baseIso = "2026-12-08T03:45:00.000Z";
    const candles15m: FOCandle[] = [];
    for (let i = 0; i < 20; i++) {
      candles15m.push(
        makeBar(addMinutesIso(baseIso, i * 15), 24000, 24010, 23990, 24002)
      );
    }
    // Create 6 Bull OBs spaced apart on 15m
    let idx = 20;
    for (let k = 0; k < 6; k++) {
      const lvl = 24000 + k * 60;
      candles15m.push(
        makeBar(addMinutesIso(baseIso, idx * 15), lvl + 5, lvl + 10, lvl - 5, lvl - 2)
      );
      idx++;
      candles15m.push(
        makeBar(addMinutesIso(baseIso, idx * 15), lvl, lvl + 50, lvl - 1, lvl + 45)
      );
      idx++;
      candles15m.push(
        makeBar(addMinutesIso(baseIso, idx * 15), lvl + 45, lvl + 55, lvl + 40, lvl + 48)
      );
      idx++;
    }

    const res = evaluateMultiTfOrderBlockStrategy({
      symbol: "NIFTY",
      candlesByTimeframe: { "15m": candles15m, "1H": [], "4H": [] },
      config: { use15m: true },
    });

    expect(res.liveBoxes.filter((b) => b.side === "Bull").length).toBeLessThanOrEqual(5);

    // Now add a decisive close below all boxes -> invalidates live Bull boxes
    const lastTs = Date.parse(candles15m[candles15m.length - 1].timestampIso);
    candles15m.push(
      makeBar(new Date(lastTs + 15 * 60_000).toISOString(), 24250, 24255, 23800, 23810)
    );
    const invRes = evaluateMultiTfOrderBlockStrategy({
      symbol: "NIFTY",
      candlesByTimeframe: { "15m": candles15m, "1H": [], "4H": [] },
      config: { use15m: true },
    });
    expect(invRes.liveBoxes.filter((b) => b.side === "Bull").length).toBe(0);
  });

  it("3. Enters BUY on touch + green-after-red reversal, sets 0.12% SL buffer & 1:2 TP, applies fees/slippage, and squares off at 15:15 IST", () => {
    // 2026-12-11 is Friday (NSE regular weekday)
    // 20 warm-up bars ending before 09:30 IST on 2026-12-11
    const warmupStartIso = "2026-12-10T22:15:00.000Z";
    const bars: FOCandle[] = [];
    for (let i = 0; i < 20; i++) {
      bars.push(
        makeBar(addMinutesIso(warmupStartIso, i * 15), 24000, 24010, 23990, 24002)
      );
    }
    // OB formation at 09:15 IST & 09:30 IST on 2026-12-11 (03:45 UTC & 04:00 UTC)
    bars.push(makeBar("2026-12-11T03:45:00.000Z", 24010, 24015, 23990, 23995));
    bars.push(makeBar("2026-12-11T04:00:00.000Z", 23996, 24080, 23994, 24075));

    // 10:00 IST: red candle touches Bull OB [23990, 24015]
    bars.push(makeBar("2026-12-11T04:30:00.000Z", 24060, 24065, 24005, 24010));
    // 10:15 IST: green reversal candle closing after red -> BUY on close (24040), body=28, range=35 (>0.5)
    bars.push(makeBar("2026-12-11T04:45:00.000Z", 24012, 24045, 24010, 24040));
    // 15:15 IST square-off bar (09:30 UTC open -> 15:15 IST close)
    bars.push(makeBar("2026-12-11T09:30:00.000Z", 24040, 24060, 24035, 24055));

    const res = evaluateMultiTfOrderBlockStrategy({
      symbol: "NIFTY",
      candlesByTimeframe: { "15m": bars, "1H": [], "4H": [] },
      config: { use15m: true, slippageBps: 0, commissionPerTradeInr: 40 },
    });

    expect(res.trades.length).toBe(1);
    const trade = res.trades[0];
    expect(trade.direction).toBe("BUY");
    expect(trade.entryPrice).toBe(24040);
    expect(trade.initialStopLossPrice).toBeCloseTo(23990 * (1 - 0.0012), 2);
    const expectedRisk = 24040 - trade.initialStopLossPrice;
    expect(trade.targetPrice).toBeCloseTo(24040 + expectedRisk * 2, 1);
    expect(trade.exitReason).toBe("SESSION_SQUARE_OFF_1515_IST");
    expect(trade.commissionInr).toBe(40);
    expect(trade.netPnlInr).toBe(trade.grossPnlInr - 40);
    expect(res.safetyInvariants.liveTrading).toBe(false);
    expect(res.safetyInvariants.brokerExecution).toBe(false);
    expect(res.safetyInvariants.realBrokerOrders).toBe(0);
  });

  it("4. Blocks new entries before 09:45 IST and after 14:30 IST", () => {
    const warmupStartIso = "2026-12-10T22:15:00.000Z";
    const bars: FOCandle[] = [];
    for (let i = 0; i < 20; i++) {
      bars.push(
        makeBar(addMinutesIso(warmupStartIso, i * 15), 24000, 24010, 23990, 24002)
      );
    }
    bars.push(makeBar("2026-12-11T03:45:00.000Z", 24010, 24015, 23990, 23995));
    bars.push(makeBar("2026-12-11T04:00:00.000Z", 23996, 24080, 23994, 24075));

    // Touch & green reversal at 14:30-14:45 IST (09:00 UTC open -> 14:45 IST close >= 14:30 IST)
    bars.push(makeBar("2026-12-11T08:45:00.000Z", 24050, 24055, 24005, 24010));
    bars.push(makeBar("2026-12-11T09:00:00.000Z", 24012, 24045, 24010, 24040));

    const res = evaluateMultiTfOrderBlockStrategy({
      symbol: "NIFTY",
      candlesByTimeframe: { "15m": bars, "1H": [], "4H": [] },
      config: { use15m: true },
    });

    expect(res.trades.length).toBe(0);
  });

  it("5. Defaults use15m to false so 15m-only OBs do not trigger trades unless enabled", () => {
    const warmupStartIso = "2026-12-10T22:15:00.000Z";
    const bars: FOCandle[] = [];
    for (let i = 0; i < 20; i++) {
      bars.push(
        makeBar(addMinutesIso(warmupStartIso, i * 15), 24000, 24010, 23990, 24002)
      );
    }
    bars.push(makeBar("2026-12-11T03:45:00.000Z", 24010, 24015, 23990, 23995));
    bars.push(makeBar("2026-12-11T04:00:00.000Z", 23996, 24080, 23994, 24075));
    bars.push(makeBar("2026-12-11T04:30:00.000Z", 24060, 24065, 24005, 24010));
    bars.push(makeBar("2026-12-11T04:45:00.000Z", 24012, 24045, 24010, 24040));

    const defaultRes = evaluateMultiTfOrderBlockStrategy({
      symbol: "NIFTY",
      candlesByTimeframe: { "15m": bars, "1H": [], "4H": [] },
    });
    expect(defaultRes.config.use15m).toBe(false);
    expect(defaultRes.config.onlyTrendAligned).toBe(true);
    expect(defaultRes.config.impulseAtrMultiplier).toBe(2.0);
    expect(defaultRes.trades.length).toBe(0);
  });

  it("6. Enforces strict EMA(20) + slope gate and rejection candle confirmation, plus 1:1 breakeven trail", () => {
    const warmupStartIso = "2026-12-10T22:15:00.000Z";
    const bars: FOCandle[] = [];
    for (let i = 0; i < 20; i++) {
      bars.push(
        makeBar(addMinutesIso(warmupStartIso, i * 15), 24000, 24010, 23990, 24002)
      );
    }
    bars.push(makeBar("2026-12-11T03:45:00.000Z", 24010, 24015, 23990, 23995));
    bars.push(makeBar("2026-12-11T04:00:00.000Z", 23996, 24080, 23994, 24075));
    // Touch bar
    bars.push(makeBar("2026-12-11T04:30:00.000Z", 24060, 24065, 24005, 24010));
    // Weak green candle (body 2 / range 50 = 0.04 < 0.5, lowerWick 2 < 0.4*50) -> rejected by requireRejectionCandle
    bars.push(makeBar("2026-12-11T04:45:00.000Z", 24012, 24060, 24010, 24014));

    const weakRes = evaluateMultiTfOrderBlockStrategy({
      symbol: "NIFTY",
      candlesByTimeframe: { "15m": bars, "1H": [], "4H": [] },
      config: { use15m: true, requireRejectionCandle: true },
    });
    expect(weakRes.trades.length).toBe(0);

    // Replace last bar with strong lower-wick rejection candle (lowerWick=25 / range=45 >= 0.4)
    const beBars = bars.slice(0, -1);
    beBars.push(makeBar("2026-12-11T04:45:00.000Z", 24035, 24045, 24000, 24040));
    // Next bar hits 1:1 R:R (entry 24040, SL ~23961.21, risk ~78.79 => 1R ~24118.8) -> moves SL to breakeven (24040)
    beBars.push(makeBar("2026-12-11T05:00:00.000Z", 24042, 24130, 24041, 24100));
    // Next bar pulls back to entryPrice (24040) -> exits via BREAKEVEN_STOP_HIT
    beBars.push(makeBar("2026-12-11T05:15:00.000Z", 24095, 24100, 24035, 24050));

    const beRes = evaluateMultiTfOrderBlockStrategy({
      symbol: "NIFTY",
      candlesByTimeframe: { "15m": beBars, "1H": [], "4H": [] },
      config: { use15m: true, requireRejectionCandle: true, breakevenAtRR: 1.0, slippageBps: 0 },
    });
    expect(beRes.trades.length).toBe(1);
    expect(beRes.trades[0].breakevenMoved).toBe(true);
    expect(beRes.trades[0].stopLossPrice).toBe(beRes.trades[0].entryPrice);
    expect(beRes.trades[0].exitReason).toBe("BREAKEVEN_STOP_HIT");
    expect(beRes.trades[0].exitPrice).toBe(beRes.trades[0].entryPrice);
  });
});

