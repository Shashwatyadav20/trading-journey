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
    });
    expect(invRes.liveBoxes.filter((b) => b.side === "Bull").length).toBe(0);
  });

  it("3. Enters BUY on touch + green-after-red reversal, sets 0.05% SL buffer & 1:2 TP, applies fees/slippage, and squares off at 15:15 IST", () => {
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
    // 10:15 IST: green reversal candle closing after red -> BUY on close (24040)
    bars.push(makeBar("2026-12-11T04:45:00.000Z", 24012, 24045, 24010, 24040));
    // 15:15 IST square-off bar (09:30 UTC open -> 15:15 IST close)
    bars.push(makeBar("2026-12-11T09:30:00.000Z", 24040, 24060, 24035, 24055));

    const res = evaluateMultiTfOrderBlockStrategy({
      symbol: "NIFTY",
      candlesByTimeframe: { "15m": bars, "1H": [], "4H": [] },
      config: { slippageBps: 0, commissionPerTradeInr: 40 },
    });

    expect(res.trades.length).toBe(1);
    const trade = res.trades[0];
    expect(trade.direction).toBe("BUY");
    expect(trade.entryPrice).toBe(24040);
    expect(trade.stopLossPrice).toBeCloseTo(23990 * (1 - 0.0005), 2);
    const expectedRisk = 24040 - trade.stopLossPrice;
    expect(trade.targetPrice).toBeCloseTo(24040 + expectedRisk * 2, 1);
    expect(trade.exitReason).toBe("SESSION_SQUARE_OFF_1515_IST");
    expect(trade.commissionInr).toBe(40);
    expect(trade.netPnlInr).toBe(trade.grossPnlInr - 40);
    expect(res.safetyInvariants.liveTrading).toBe(false);
    expect(res.safetyInvariants.brokerExecution).toBe(false);
    expect(res.safetyInvariants.realBrokerOrders).toBe(0);
  });

  it("4. Blocks new entries after 14:45 IST", () => {
    const warmupStartIso = "2026-12-10T22:15:00.000Z";
    const bars: FOCandle[] = [];
    for (let i = 0; i < 20; i++) {
      bars.push(
        makeBar(addMinutesIso(warmupStartIso, i * 15), 24000, 24010, 23990, 24002)
      );
    }
    bars.push(makeBar("2026-12-11T03:45:00.000Z", 24010, 24015, 23990, 23995));
    bars.push(makeBar("2026-12-11T04:00:00.000Z", 23996, 24080, 23994, 24075));

    // Touch & green reversal at 14:45-15:00 IST (09:15 UTC open -> 15:00 IST close > 14:45 IST)
    bars.push(makeBar("2026-12-11T09:00:00.000Z", 24050, 24055, 24005, 24010));
    bars.push(makeBar("2026-12-11T09:15:00.000Z", 24012, 24045, 24010, 24040));

    const res = evaluateMultiTfOrderBlockStrategy({
      symbol: "NIFTY",
      candlesByTimeframe: { "15m": bars, "1H": [], "4H": [] },
    });

    expect(res.trades.length).toBe(0);
  });
});

