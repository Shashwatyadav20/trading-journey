import { describe, expect, it } from "vitest";
import {
  alignTrendlineToVisibleCandles,
  buildScannerChartOverlays,
  computeNonOverlappingLabelPositions,
  selectChartDisplayCandles,
} from "../../../../lib/ai/scannerChartOverlayHelpers";
import {
  detectLongTrendlineBreakout,
  detectImpulse4hTrendline15m,
} from "../../ai/breakout/AdvancedScannerSetupsDetector";
import type { Phase20OhlcvCandle } from "../../../../lib/ai/aiStockPatternPhase20Types";

function h4Bar(
  idx: number,
  o: number,
  h: number,
  l: number,
  c: number,
  v: number
): Phase20OhlcvCandle {
  const baseMs = Date.parse("2026-11-10T09:15:00+05:30");
  const iso = new Date(baseMs + idx * 4 * 3600_000).toISOString();
  return {
    timestampIso: iso,
    timestampIst: iso,
    open: o,
    high: h,
    low: l,
    close: c,
    volume: v,
    isComplete: true,
  };
}

describe("Phase 26.2.144 — Annotated Scanner Setup Chart Overlays", () => {
  it("1. Builds Consolidation High/Low lines and shaded box geometry", () => {
    const candles = [
      h4Bar(0, 100, 104, 99, 102, 50_000),
      h4Bar(1, 102, 105, 100, 103, 45_000),
      h4Bar(2, 103, 105, 100.5, 104, 42_000),
    ];
    const overlays = buildScannerChartOverlays({
      candles,
      activeTab: "consolidation",
      evaluatedRecord: {
        symbol: "CONS1",
        currentPrice: 104,
        consolidation: {
          detected: true,
          state: "VALID",
          consolidationHigh: 105,
          consolidationLow: 99,
          consolidationStartTimestampIso: candles[0].timestampIso,
          consolidationEndTimestampIso: candles[2].timestampIso,
        },
      } as never,
    });

    expect(
      overlays.horizontalLines.some(
        (l) => l.kind === "RESISTANCE" && l.price === 105
      )
    ).toBe(true);
    expect(
      overlays.horizontalLines.some(
        (l) => l.kind === "SUPPORT" && l.price === 99
      )
    ).toBe(true);
    expect(overlays.boxes).toHaveLength(1);
    expect(overlays.boxes[0].tone).toBe("CONSOLIDATION");
    expect(overlays.boxes[0].highPrice).toBe(105);
    expect(overlays.boxes[0].lowPrice).toBe(99);
  });

  it("2. Builds Waiting for Retest breakout line, shaded retest zone band, SL, and Live Price", () => {
    const candles = [h4Bar(0, 198, 204, 197, 202, 60_000), h4Bar(1, 202, 205, 200, 201, 55_000)];
    const overlays = buildScannerChartOverlays({
      candles,
      activeTab: "waiting_for_retest",
      retestRecord: {
        cycleId: "CYC-1",
        symbol: "RET1",
        direction: "BULLISH",
        state: "RETEST_PENDING",
        breakoutLevel: 200,
        retestToleranceInr: 2,
        retestZoneLow: 198,
        retestZoneHigh: 202,
        stopLossPrice: 192,
        currentLtp: 201,
        breakoutConfirmedAtIso: candles[0].timestampIso,
      } as never,
    });

    expect(
      overlays.horizontalLines.some(
        (l) => l.kind === "BREAKOUT" && l.price === 200
      )
    ).toBe(true);
    expect(
      overlays.horizontalLines.some(
        (l) => l.kind === "STOP_LOSS" && l.price === 192
      )
    ).toBe(true);
    expect(
      overlays.horizontalLines.some(
        (l) => l.kind === "LIVE" && l.price === 201
      )
    ).toBe(true);
    expect(overlays.boxes).toHaveLength(1);
    expect(overlays.boxes[0].tone).toBe("RETEST_ZONE");
    expect(overlays.boxes[0].lowPrice).toBe(198);
    expect(overlays.boxes[0].highPrice).toBe(202);
  });

  it("3. Builds diagonal descending trendline coordinates + touchpoints for 1–2M Trendline and 4H Impulse Trendline", () => {
    // 1-2M 4H descending trendline
    const tlBars: Phase20OhlcvCandle[] = [];
    for (let i = 0; i < 55; i++) {
      const line = 1080 - 2 * (i - 2);
      if (i === 2) tlBars.push(h4Bar(i, 1065, 1080, 1055, 1070, 90_000));
      else if (i === 22) tlBars.push(h4Bar(i, 1025, 1040, 1015, 1028, 85_000));
      else if (i === 42) tlBars.push(h4Bar(i, 985, 1000, 975, 988, 80_000));
      else if (i >= 44) tlBars.push(h4Bar(i, 940, 952, 932, 945, 65_000));
      else {
        const mid = Math.max(945, line - 30);
        tlBars.push(h4Bar(i, mid, mid + 8, mid - 8, mid + 2, 70_000));
      }
    }
    const longTl = detectLongTrendlineBreakout({
      candles: tlBars,
      currentPrice: 945,
    });
    expect(longTl.trendlineOverlay).toBeTruthy();
    expect(longTl.trendlineOverlay!.startPrice).toBe(1080);
    expect(longTl.trendlineOverlay!.touchpoints.length).toBeGreaterThanOrEqual(3);

    const tlOverlays = buildScannerChartOverlays({
      candles: tlBars,
      activeTab: "long_trendline_breakout",
      evaluatedRecord: {
        symbol: "CREDITACC_SIM",
        currentPrice: 945,
        longTrendlineBreakout: longTl,
      } as never,
    });
    expect(tlOverlays.trendlines).toHaveLength(1);
    expect(tlOverlays.trendlines[0].startPrice).toBe(1080);
    expect(tlOverlays.trendlines[0].endPrice).toBeLessThan(1080);

    // 4H Impulse Trendline
    const impBars: Phase20OhlcvCandle[] = [
      h4Bar(0, 100, 101, 99, 100.2, 40_000),
      h4Bar(1, 100.2, 101.2, 99.5, 100.5, 38_000),
      h4Bar(2, 100.5, 101.3, 99.8, 100.6, 36_000),
      h4Bar(3, 100.6, 101.5, 100, 100.8, 35_000),
      h4Bar(4, 101.0, 106.5, 100.8, 106.0, 160_000),
      h4Bar(5, 106.0, 112.5, 105.8, 112.0, 180_000),
      h4Bar(6, 112.0, 112.2, 109.5, 110.5, 45_000),
      h4Bar(7, 110.5, 111.4, 108.8, 109.8, 40_000),
      h4Bar(8, 109.8, 110.6, 108.2, 109.2, 35_000),
      h4Bar(9, 109.2, 110.0, 108.0, 109.0, 32_000),
    ];
    const impTl = detectImpulse4hTrendline15m({
      candles4h: impBars,
      currentPrice: 111.5,
    });
    const impOverlays = buildScannerChartOverlays({
      candles: impBars,
      activeTab: "impulse_4h_trendline",
      evaluatedRecord: {
        symbol: "IMP4H",
        currentPrice: 111.5,
        impulse4hTrendline15m: impTl,
      } as never,
    });
    expect(impOverlays.trendlines).toHaveLength(1);
    expect(impOverlays.boxes.some((b) => b.tone === "IMPULSE")).toBe(true);
    expect(
      impOverlays.horizontalLines.some((l) => l.kind === "TARGET")
    ).toBe(true);
  });

  it("4. Snaps trendline anchors/touchpoints to real candle highs, clips off-screen history, and supports full vs focused window", () => {
    const bars: Phase20OhlcvCandle[] = [];
    for (let i = 0; i < 160; i++) {
      const high = i === 30 ? 500 : i === 95 ? 460 : i === 130 ? 430 : 410;
      bars.push(h4Bar(i, high - 8, high, high - 12, high - 4, 80_000));
    }
    const visible = selectChartDisplayCandles({
      candles: bars,
      viewMode: "full",
    });
    expect(visible).toHaveLength(140); // bars 20..159

    const aligned = alignTrendlineToVisibleCandles(bars.slice(-60), {
      id: "tl-test",
      label: "Test TL",
      startTimestampIso: bars[30].timestampIso,
      startPrice: 500,
      endTimestampIso: new Date(Date.parse(bars[159].timestampIso) + 4 * 3600_000).toISOString(),
      endPrice: 410,
      touchpoints: [
        { timestampIso: bars[30].timestampIso, price: 500 },
        { timestampIso: bars[130].timestampIso, price: 428.5 },
      ],
    });
    // Left-clipped start point at bar 30 interpolates smoothly to visible index 0
    expect(aligned.startIdx).toBe(0);
    expect(aligned.startPrice).toBeLessThan(500);
    expect(aligned.endIdx).toBe(59);
    // Off-screen bar 30 touchpoint is excluded, visible bar 130 snaps to exact candle high 430
    expect(aligned.alignedTouchpoints).toHaveLength(1);
    expect(aligned.alignedTouchpoints[0].price).toBe(430);
    expect(aligned.alignedTouchpoints[0].idx).toBe(30);

    const focused = selectChartDisplayCandles({
      candles: bars,
      viewMode: "focused",
      activeTab: "long_trendline_breakout",
      evaluatedRecord: {
        symbol: "CREDITACC",
        longTrendlineBreakout: {
          trendlineOverlay: {
            startTimestampIso: bars[110].timestampIso,
          },
        },
      } as never,
    });
    expect(focused.length).toBeLessThan(65);
    expect(focused.length).toBeGreaterThanOrEqual(35);
  });

  it("5. Separates overlapping horizontal price-line labels with >= 14px minimum spacing within bounds", () => {
    const pos = computeNonOverlappingLabelPositions(
      [
        { id: "live", rawY: 120 },
        { id: "trigger", rawY: 121 },
        { id: "res", rawY: 123 },
        { id: "tp", rawY: 125 },
        { id: "sup", rawY: 260 },
        { id: "sl", rawY: 262 },
      ],
      28,
      277,
      15
    );
    const ys = Object.values(pos).sort((a, b) => a - b);
    for (let i = 1; i < ys.length; i++) {
      expect(ys[i] - ys[i - 1]).toBeGreaterThanOrEqual(14);
    }
    expect(ys[0]).toBeGreaterThanOrEqual(28);
    expect(ys[ys.length - 1]).toBeLessThanOrEqual(277);
  });
});

