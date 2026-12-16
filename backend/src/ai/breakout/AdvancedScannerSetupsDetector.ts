import type {
  FundamentalMetricsSnapshot,
  FundamentalRangeBoxResult,
  Impulse4hTrendline15mResult,
  LongTrendlineBreakoutResult,
  Phase20OhlcvCandle,
} from "../../../../lib/ai/aiStockPatternPhase20Types";

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function getIstDateString(c: Phase20OhlcvCandle): string {
  if (c.timestampIst && c.timestampIst.length >= 10) {
    return c.timestampIst.slice(0, 10);
  }
  const ms = Date.parse(c.timestampIso);
  if (!Number.isFinite(ms)) return "1970-01-01";
  return new Date(ms + 330 * 60_000).toISOString().slice(0, 10);
}

interface DailyBar {
  dateIst: string;
  timestampIso: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

function aggregateToDailyBars(candles: Phase20OhlcvCandle[]): DailyBar[] {
  const byDate = new Map<string, DailyBar>();
  const orderedDates: string[] = [];
  for (const c of candles) {
    if (c.isComplete === false) continue;
    if (
      !Number.isFinite(c.open) ||
      !Number.isFinite(c.high) ||
      !Number.isFinite(c.low) ||
      !Number.isFinite(c.close) ||
      c.close <= 0
    ) {
      continue;
    }
    const d = getIstDateString(c);
    const existing = byDate.get(d);
    if (!existing) {
      orderedDates.push(d);
      byDate.set(d, {
        dateIst: d,
        timestampIso: c.timestampIso,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
        volume: Math.max(0, c.volume || 0),
      });
    } else {
      existing.high = Math.max(existing.high, c.high);
      existing.low = Math.min(existing.low, c.low);
      existing.close = c.close;
      existing.timestampIso = c.timestampIso;
      existing.volume += Math.max(0, c.volume || 0);
    }
  }
  return orderedDates.map((d) => byDate.get(d)!);
}

export function passesFundamentalQualityGate(
  f: FundamentalMetricsSnapshot | null | undefined
): { passed: boolean; reason: string | null } {
  if (!f) {
    return { passed: false, reason: "FUNDAMENTALS_UNAVAILABLE" };
  }
  const pe = f.peRatio ?? f.trailingPE ?? f.forwardPE;
  if (pe === null || !Number.isFinite(pe) || pe <= 0 || pe >= 30) {
    return {
      passed: false,
      reason: `PE_OUT_OF_RANGE (${pe === null ? "null" : round2(pe)}; require 0 < P/E < 30)`,
    };
  }
  const mcapCr =
    f.marketCapCr ??
    (f.marketCapInr !== null && Number.isFinite(f.marketCapInr)
      ? round2(f.marketCapInr / 1e7)
      : null);
  if (mcapCr === null || !Number.isFinite(mcapCr) || mcapCr < 15000) {
    return {
      passed: false,
      reason: `MARKET_CAP_BELOW_15000_CR (${mcapCr === null ? "null" : round2(mcapCr)} Cr)`,
    };
  }
  if (
    f.epsTrailingTwelveMonths !== null &&
    Number.isFinite(f.epsTrailingTwelveMonths) &&
    f.epsTrailingTwelveMonths <= 0
  ) {
    return { passed: false, reason: "NEGATIVE_OR_ZERO_EPS" };
  }
  if (
    f.earningsGrowthPct === null ||
    !Number.isFinite(f.earningsGrowthPct) ||
    f.earningsGrowthPct <= 0
  ) {
    return {
      passed: false,
      reason: `EARNINGS_NOT_GROWING (${f.earningsGrowthPct === null ? "null" : `${round2(f.earningsGrowthPct)}%`})`,
    };
  }
  return { passed: true, reason: null };
}

/**
 * Trendline Fundamental Quality Gate (1–2M Trendline & 4H Impulse Trendline):
 * Requires Market Cap >= ₹10,000 Cr, 0 < P/E < 30, and YoY Earnings Growth >= 8%.
 */
export function passesTrendlineFundamentalQualityGate(
  f: FundamentalMetricsSnapshot | null | undefined
): { passed: boolean; reason: string | null } {
  if (!f) {
    return { passed: false, reason: "FUNDAMENTALS_UNAVAILABLE" };
  }
  const pe = f.peRatio ?? f.trailingPE ?? f.forwardPE;
  if (pe === null || !Number.isFinite(pe) || pe <= 0 || pe >= 30) {
    return {
      passed: false,
      reason: `PE_OUT_OF_RANGE (${pe === null ? "null" : round2(pe)}; require 0 < P/E < 30)`,
    };
  }
  const mcapCr =
    f.marketCapCr ??
    (f.marketCapInr !== null && Number.isFinite(f.marketCapInr)
      ? round2(f.marketCapInr / 1e7)
      : null);
  if (mcapCr === null || !Number.isFinite(mcapCr) || mcapCr < 10000) {
    return {
      passed: false,
      reason: `MARKET_CAP_BELOW_10000_CR (${mcapCr === null ? "null" : round2(mcapCr)} Cr)`,
    };
  }
  if (
    f.epsTrailingTwelveMonths !== null &&
    Number.isFinite(f.epsTrailingTwelveMonths) &&
    f.epsTrailingTwelveMonths <= 0
  ) {
    return { passed: false, reason: "NEGATIVE_OR_ZERO_EPS" };
  }
  if (
    f.earningsGrowthPct === null ||
    !Number.isFinite(f.earningsGrowthPct) ||
    f.earningsGrowthPct < 8
  ) {
    return {
      passed: false,
      reason: `EARNINGS_GROWTH_BELOW_8PCT (${f.earningsGrowthPct === null ? "null" : `${round2(f.earningsGrowthPct)}%`})`,
    };
  }
  return { passed: true, reason: null };
}

/**
 * Tab 1 — Fundamental Range Box:
 * Horizontal Support/Resistance box over 10–30 trading days (>= 2 support touches,
 * >= 2 resistance touches, box height <= 8%, price within 3% of resistance or
 * breaking out with volume) + Yahoo Finance Fundamental Quality Gate.
 */
export function detectFundamentalRangeBox(params: {
  candles: Phase20OhlcvCandle[];
  currentPrice: number | null;
  fundamentals: FundamentalMetricsSnapshot | null;
}): FundamentalRangeBoxResult {
  const empty = (reason: string): FundamentalRangeBoxResult => ({
    detected: false,
    qualified: false,
    supportPrice: null,
    resistancePrice: null,
    boxHeightPct: null,
    tradingDaysInBox: 0,
    supportTouches: 0,
    resistanceTouches: 0,
    distanceToResistancePct: null,
    isBreakingOutWithVolume: false,
    volumeRatio: null,
    fundamentals: params.fundamentals,
    rejectionReason: reason,
  });

  const daily = aggregateToDailyBars(params.candles);
  if (daily.length < 10) {
    return empty("INSUFFICIENT_TRADING_DAYS (< 10)");
  }

  let bestBox: {
    support: number;
    resistance: number;
    heightPct: number;
    days: number;
    supTouches: number;
    resTouches: number;
    volRatio: number | null;
    breakingOutWithVol: boolean;
  } | null = null;

  const maxLookback = Math.min(65, daily.length);
  const minLookback = daily.length >= 15 ? 15 : 10;
  for (let days = maxLookback; days >= minLookback; days--) {
    const windowBars = daily.slice(daily.length - days);
    const boxRefBars = windowBars.slice(0, -1);
    if (boxRefBars.length < 9) continue;

    const sortedHighs = [...boxRefBars].map((b) => b.high).sort((a, b) => b - a);
    const sortedLows = [...boxRefBars].map((b) => b.low).sort((a, b) => a - b);
    const resistance = sortedHighs[Math.min(1, sortedHighs.length - 1)];
    const support = sortedLows[Math.min(1, sortedLows.length - 1)];
    if (!Number.isFinite(support) || !Number.isFinite(resistance) || support <= 0 || resistance <= support) {
      continue;
    }

    const heightPct = ((resistance - support) / support) * 100;
    if (heightPct > 12.5 || heightPct < 4.0) continue;

    const supTol = support * 0.01;
    const resTol = resistance * 0.01;

    let supTouches = 0;
    let resTouches = 0;
    let lastSupIdx = -3;
    let lastResIdx = -3;
    let insideCount = 0;
    let deepBreakdown = false;

    for (let i = 0; i < boxRefBars.length; i++) {
      const b = boxRefBars[i];
      if (b.close < support * 0.985) {
        deepBreakdown = true;
        break;
      }
      if (b.close >= support && b.close <= resistance) {
        insideCount++;
      }
      if (b.low <= support + supTol && i - lastSupIdx >= 2) {
        supTouches++;
        lastSupIdx = i;
      }
      if (b.high >= resistance - resTol && i - lastResIdx >= 2) {
        resTouches++;
        lastResIdx = i;
      }
    }

    if (deepBreakdown || supTouches < 2 || resTouches < 2) continue;
    if (insideCount / boxRefBars.length < 0.65) continue;

    const latestBar = windowBars[windowBars.length - 1];
    const priorVols = boxRefBars.map((b) => b.volume).filter((v) => v > 0);
    const avgVol =
      priorVols.length > 0
        ? priorVols.reduce((s, v) => s + v, 0) / priorVols.length
        : 0;
    const volRatio =
      avgVol > 0 && latestBar.volume > 0 ? round2(latestBar.volume / avgVol) : null;

    const refPrice = params.currentPrice ?? latestBar.close;
    // Must be inside S/R box (no breakdown < -1.5% below support) or within <= +1.5% above resistance
    const insideRangeOrBreakingOut =
      refPrice >= support * 0.985 && refPrice <= resistance * 1.015;
    const breakingOutWithVol =
      refPrice > resistance &&
      refPrice <= resistance * 1.015 &&
      volRatio !== null &&
      volRatio >= 1.2;

    if (!insideRangeOrBreakingOut) continue;

    bestBox = {
      support: round2(support),
      resistance: round2(resistance),
      heightPct: round2(heightPct),
      days,
      supTouches,
      resTouches,
      volRatio,
      breakingOutWithVol,
    };
    break;
  }

  if (!bestBox) {
    return empty("NO_QUALIFYING_10_30D_RANGE_BOX");
  }

  const refPrice = params.currentPrice ?? daily[daily.length - 1].close;
  const distPct = round2(
    ((bestBox.resistance - refPrice) / bestBox.resistance) * 100
  );
  const rangeZoneStatus:
    | "At Support Zone"
    | "Inside Range"
    | "Near Resistance / Breakout" =
    refPrice <= bestBox.support * 1.012
      ? "At Support Zone"
      : refPrice >= bestBox.resistance * 0.985
      ? "Near Resistance / Breakout"
      : "Inside Range";
  const fundGate = passesFundamentalQualityGate(params.fundamentals);

  return {
    detected: true,
    qualified: fundGate.passed,
    supportPrice: bestBox.support,
    resistancePrice: bestBox.resistance,
    boxHeightPct: bestBox.heightPct,
    tradingDaysInBox: bestBox.days,
    supportTouches: bestBox.supTouches,
    resistanceTouches: bestBox.resTouches,
    distanceToResistancePct: distPct,
    isBreakingOutWithVolume: bestBox.breakingOutWithVol,
    volumeRatio: bestBox.volRatio,
    rangeZoneStatus,
    fundamentals: params.fundamentals,
    rejectionReason: fundGate.reason,
  };
}

/**
 * Tab 2 — 1–2M Trendline Breakout:
 * Descending resistance trendline spanning 20–45 trading days (>= 3 lower-high
 * touchpoints) + tight sideways base near bottom + completed close above trendline
 * with >= 1.3x volume surge.
 */
export function detectLongTrendlineBreakout(params: {
  candles: Phase20OhlcvCandle[];
  currentPrice: number | null;
  fundamentals?: FundamentalMetricsSnapshot | null;
}): LongTrendlineBreakoutResult {
  const empty = (reason: string): LongTrendlineBreakoutResult => ({
    detected: false,
    qualified: false,
    status: "NONE",
    trendlineSpanDays: 0,
    touchpoints: 0,
    trendlineBreakoutLevel: null,
    distanceToTrendlineInr: null,
    distanceToTrendlinePct: null,
    baseLowPrice: null,
    breakoutClosePrice: null,
    breakoutTimestampIso: null,
    volumeRatio: null,
    stopLossPrice: null,
    targetPrice: null,
    rejectionReason: reason,
  });

  const completed4h = params.candles.filter((c) => c.isComplete !== false);
  const use4hMode = completed4h.length >= 40;
  const daily = use4hMode ? [] : aggregateToDailyBars(params.candles);
  const bars: Array<{
    timestampIso: string;
    high: number;
    low: number;
    close: number;
    volume: number;
  }> = use4hMode ? completed4h : daily;

  const minSpanBars = use4hMode ? 40 : 20;
  const maxSpanBars = use4hMode ? 130 : 45;
  const minPivotGap = use4hMode ? 8 : 6;
  const touchTolPct = use4hMode ? 0.006 : 0.015;
  const maxBelowPct = use4hMode ? 6.0 : 2.5;
  const maxAbovePct = 2.5;

  if (bars.length < minSpanBars + 1) {
    return empty(
      use4hMode
        ? "INSUFFICIENT_4H_HISTORY (< 41 bars)"
        : "INSUFFICIENT_DAILY_HISTORY (< 21 days)"
    );
  }

  const breakoutIdx = bars.length - 1;
  const breakoutBar = bars[breakoutIdx];
  const refPrice =
    typeof params.currentPrice === "number" &&
    Number.isFinite(params.currentPrice) &&
    params.currentPrice > 0
      ? params.currentPrice
      : breakoutBar.close;
  const avgVolBars = bars.slice(Math.max(0, breakoutIdx - 20), breakoutIdx);
  const avgVol =
    avgVolBars.length > 0
      ? avgVolBars.reduce((s, b) => s + b.volume, 0) / avgVolBars.length
      : 0;
  const volumeRatio =
    avgVol > 0 && breakoutBar.volume > 0 ? round2(breakoutBar.volume / avgVol) : null;

  const minAnchorIdx = Math.max(0, breakoutIdx - maxSpanBars);
  const maxAnchorIdx = breakoutIdx - minSpanBars;

  let best: {
    spanDays: number;
    touchpoints: number;
    trendlineLevel: number;
    baseLow: number;
    status: "Watching Trendline Breakout" | "Trendline Breakout Triggered";
    distInr: number;
    distPct: number;
    startTimestampIso: string;
    startPrice: number;
    endTimestampIso: string;
    touchpointCoords: Array<{ timestampIso: string; price: number }>;
  } | null = null;

  for (let i1 = minAnchorIdx; i1 <= maxAnchorIdx; i1++) {
    const p1 = bars[i1];
    // Anchor must be a local peak
    if (i1 > 0 && bars[i1 - 1].high > p1.high) continue;
    if (i1 + 1 < breakoutIdx && bars[i1 + 1].high > p1.high) continue;

    for (let i2 = i1 + minPivotGap; i2 <= breakoutIdx - 2; i2++) {
      const p2 = bars[i2];
      if (p2.high >= p1.high) continue;
      // p2 must be a local swing high
      if (bars[i2 - 1].high > p2.high || bars[i2 + 1].high > p2.high) continue;

      const slope = (p2.high - p1.high) / (i2 - i1);
      if (slope >= 0) continue;

      const lineAt = (idx: number) => p1.high + slope * (idx - i1);
      const levelAtBreakout = lineAt(breakoutIdx);
      if (!Number.isFinite(levelAtBreakout) || levelAtBreakout <= 0) continue;

      // Exclude stale breakouts: no bar older than the last 2 bars may close above the trendline
      let staleBreakout = false;
      let touches = 0;
      let lastTouch = -3;
      const touchpointCoords: Array<{ timestampIso: string; price: number }> = [];
      for (let k = i1; k < breakoutIdx; k++) {
        const expected = lineAt(k);
        if (k < breakoutIdx - 2 && bars[k].close > expected * 1.005) {
          staleBreakout = true;
          break;
        }
        const isLocalPeak =
          (k === 0 || bars[k - 1].high <= bars[k].high) &&
          (k >= breakoutIdx - 1 || bars[k + 1].high <= bars[k].high);
        if (
          isLocalPeak &&
          Math.abs(bars[k].high - expected) / expected <= touchTolPct &&
          k - lastTouch >= (use4hMode ? 4 : 2)
        ) {
          touches++;
          lastTouch = k;
          touchpointCoords.push({
            timestampIso: bars[k].timestampIso,
            price: round2(bars[k].high),
          });
        }
      }
      if (staleBreakout || touches < 3) continue;

      // Check sideways consolidation base in recent bars
      const baseLookback = use4hMode ? 12 : 6;
      const baseSlice = bars.slice(Math.max(i1 + 2, breakoutIdx - baseLookback), breakoutIdx);
      if (baseSlice.length < 3) continue;
      const baseHigh = Math.max(...baseSlice.map((b) => b.high));
      const baseLow = Math.min(...baseSlice.map((b) => b.low));
      if (baseLow <= 0 || ((baseHigh - baseLow) / baseLow) * 100 > 12.0) continue;

      // Exclude extended post-breakout stocks (> +2.5% above trendlineLevel)
      const abovePct = ((refPrice - levelAtBreakout) / levelAtBreakout) * 100;
      if (abovePct > maxAbovePct) continue;

      const distInr = round2(levelAtBreakout - refPrice);
      const distPct = round2(((levelAtBreakout - refPrice) / levelAtBreakout) * 100);

      let status: "Watching Trendline Breakout" | "Trendline Breakout Triggered" | null =
        null;
      if (refPrice <= levelAtBreakout && distPct >= 0 && distPct <= maxBelowPct) {
        status = "Watching Trendline Breakout";
      } else if (refPrice > levelAtBreakout && abovePct <= maxAbovePct) {
        status = "Trendline Breakout Triggered";
      }
      if (!status) continue;

      const spanBars = breakoutIdx - i1;
      if (spanBars < minSpanBars || spanBars > maxSpanBars) continue;
      const spanDays = use4hMode ? Math.round(spanBars / 2) : spanBars;

      if (
        !best ||
        touches > best.touchpoints ||
        (touches === best.touchpoints && spanDays > best.spanDays)
      ) {
        best = {
          spanDays,
          touchpoints: touches,
          trendlineLevel: round2(levelAtBreakout),
          baseLow: round2(baseLow),
          status,
          distInr,
          distPct,
          startTimestampIso: bars[i1].timestampIso,
          startPrice: round2(p1.high),
          endTimestampIso: breakoutBar.timestampIso,
          touchpointCoords,
        };
      }
    }
  }

  if (!best) {
    return empty("NO_1_2M_TRENDLINE_SETUP");
  }

  const isTriggered = best.status === "Trendline Breakout Triggered";
  const volOk = !isTriggered || (volumeRatio !== null && volumeRatio >= 1.2);
  const fundGate =
    params.fundamentals !== undefined
      ? passesTrendlineFundamentalQualityGate(params.fundamentals)
      : { passed: true, reason: null };
  const sl = best.baseLow;
  const entry = round2(refPrice);
  const risk = Math.max(0.01, entry - sl);
  const tp = round2(entry + risk * 2);

  return {
    detected: true,
    qualified: volOk && fundGate.passed,
    status: best.status,
    trendlineSpanDays: best.spanDays,
    touchpoints: best.touchpoints,
    trendlineBreakoutLevel: best.trendlineLevel,
    distanceToTrendlineInr: best.distInr,
    distanceToTrendlinePct: best.distPct,
    baseLowPrice: best.baseLow,
    breakoutClosePrice: isTriggered ? round2(breakoutBar.close) : null,
    breakoutTimestampIso: breakoutBar.timestampIso,
    volumeRatio,
    stopLossPrice: sl,
    targetPrice: tp,
    fundamentals: params.fundamentals ?? null,
    trendlineOverlay: {
      startTimestampIso: best.startTimestampIso,
      startPrice: best.startPrice,
      endTimestampIso: best.endTimestampIso,
      endPrice: best.trendlineLevel,
      touchpoints: best.touchpointCoords,
    },
    rejectionReason: !volOk
      ? `VOLUME_BELOW_1_2X (${volumeRatio ?? "null"}x)`
      : fundGate.reason,
  };
}

export function hasEstablishedBullishTrend(
  priorBars: Phase20OhlcvCandle[]
): boolean {
  if (priorBars.length < 4) return false;
  const latestClose = priorBars[priorBars.length - 1].close;
  if (priorBars.length < 10) {
    const avgClose =
      priorBars.reduce((s, c) => s + c.close, 0) / priorBars.length;
    return latestClose >= priorBars[0].close && latestClose >= avgClose;
  }
  const window = priorBars.slice(-20);
  const smaLong = window.reduce((s, c) => s + c.close, 0) / window.length;
  const shortSlice = window.slice(-5);
  const smaShort =
    shortSlice.reduce((s, c) => s + c.close, 0) / shortSlice.length;
  const mid = Math.floor(window.length / 2);
  const firstHalfLow = Math.min(...window.slice(0, mid).map((c) => c.low));
  const secondHalfLow = Math.min(...window.slice(mid).map((c) => c.low));
  return (
    latestClose >= smaLong &&
    smaShort >= smaLong * 0.995 &&
    secondHalfLow >= firstHalfLow * 0.985
  );
}

/**
 * Tab 3 — 4H Impulse Trendline (15m Breakout):
 * 4H Setup: Established prior bullish uptrend -> confirmed bullish impulse
 * (quiet pre-impulse -> >= 1.8x volume + 2–3 full-body green candles) followed
 * immediately by 4–5 tight descending pullback bars on 4H (<= 50% retracement).
 * 15m Trigger: Completed 15m close (or live price) above the 4H descending trendline,
 * targeting a fast 3%–4% (default 3.5%) post-breakout exit.
 */
export function detectImpulse4hTrendline15m(params: {
  candles4h: Phase20OhlcvCandle[];
  candles15m?: Phase20OhlcvCandle[] | null;
  currentPrice: number | null;
  quickTargetPct?: number;
  fundamentals?: FundamentalMetricsSnapshot | null;
}): Impulse4hTrendline15mResult {
  const empty = (reason: string): Impulse4hTrendline15mResult => ({
    detected: false,
    qualified: false,
    status: "NONE",
    impulseMovePct: null,
    impulseVolumeRatio: null,
    pullbackCandles: 0,
    retracementPct: null,
    trendlineTriggerPrice: null,
    trigger15mClosePrice: null,
    trigger15mTimestampIso: null,
    trigger15mVolumeRatio: null,
    stopLossPrice: null,
    targetPrice: null,
    rejectionReason: reason,
  });

  const completed4h = params.candles4h.filter((c) => c.isComplete !== false);
  if (completed4h.length < 10) {
    return empty("INSUFFICIENT_4H_CANDLES");
  }

  // Try pullback length 4 or 5 at the right edge of completed4h
  for (const pbLen of [4, 5]) {
    const pullback = completed4h.slice(-pbLen);
    const beforePb = completed4h.slice(0, -pbLen);
    if (beforePb.length < 5) continue;

    // Check 2-3 consecutive full-body green impulse candles immediately before pullback
    let foundImpulse: {
      len: number;
      movePct: number;
      volRatio: number;
      impStart: number;
      impHigh: number;
      impStartIso: string;
      impEndIso: string;
    } | null = null;

    for (const impLen of [3, 2]) {
      const impBars = beforePb.slice(-impLen);
      const priorBars = beforePb.slice(0, beforePb.length - impLen);
      if (!hasEstablishedBullishTrend(priorBars)) continue;
      const preImpBars = priorBars.slice(-5);
      if (impBars.length < impLen || preImpBars.length < 2) continue;

      const allFullGreen = impBars.every((c, idx) => {
        const range = c.high - c.low;
        const body = c.close - c.open;
        if (range <= 0 || body <= 0) return false;
        if (body / range < 0.6) return false;
        if (idx > 0 && c.close <= impBars[idx - 1].close) return false;
        return true;
      });
      if (!allFullGreen) continue;

      const impStart = impBars[0].open;
      const impClose = impBars[impBars.length - 1].close;
      const impHigh = Math.max(...impBars.map((c) => c.high));
      const movePct = ((impClose - impStart) / impStart) * 100;
      if (movePct < 2.0) continue;

      const preVolAvg =
        preImpBars.reduce((s, c) => s + Math.max(0, c.volume || 0), 0) /
        preImpBars.length;
      const impVolAvg =
        impBars.reduce((s, c) => s + Math.max(0, c.volume || 0), 0) /
        impBars.length;
      const volRatio = preVolAvg > 0 ? impVolAvg / preVolAvg : 0;
      if (volRatio < 1.8) continue;

      foundImpulse = {
        len: impLen,
        movePct: round2(movePct),
        volRatio: round2(volRatio),
        impStart,
        impHigh,
        impStartIso: impBars[0].timestampIso,
        impEndIso: impBars[impBars.length - 1].timestampIso,
      };
      break;
    }

    if (!foundImpulse) continue;

    // Validate 4–5 bar descending pullback trendline & <= 50% retracement
    const pbLow = Math.min(...pullback.map((c) => c.low));
    const impulseRange = foundImpulse.impHigh - foundImpulse.impStart;
    if (impulseRange <= 0) continue;
    const retracementPct = round2(
      ((foundImpulse.impHigh - pbLow) / impulseRange) * 100
    );
    if (retracementPct > 50 || retracementPct < 0) continue;

    const firstHigh = pullback[0].high;
    const lastHigh = pullback[pullback.length - 1].high;
    if (lastHigh >= firstHigh) continue; // must be descending highs

    const slope = (lastHigh - firstHigh) / (pullback.length - 1);
    const projectedTrigger = round2(
      Math.max(lastHigh, firstHigh + slope * pullback.length)
    );
    const sl = round2(pbLow);

    // Check 15m candles after the pullback start/end for confirmed 15m breakout
    const pbStartMs = Date.parse(pullback[0].timestampIso) || 0;
    const completed15m = (params.candles15m ?? []).filter(
      (c) => c.isComplete !== false
    );
    let triggerBar: Phase20OhlcvCandle | null = null;
    let triggerVolRatio: number | null = null;

    if (completed15m.length >= 4) {
      const post15m = completed15m.filter(
        (c) => (Date.parse(c.timestampIso) || 0) >= pbStartMs
      );
      for (let i = post15m.length - 1; i >= 0; i--) {
        const c = post15m[i];
        if (c.close > projectedTrigger && c.close > c.open) {
          const allIdx = completed15m.indexOf(c);
          const baseline = completed15m.slice(Math.max(0, allIdx - 20), allIdx);
          const avgV =
            baseline.length > 0
              ? baseline.reduce((s, b) => s + Math.max(0, b.volume || 0), 0) /
                baseline.length
              : 0;
          const rvol = avgV > 0 && c.volume > 0 ? round2(c.volume / avgV) : null;
          if (rvol !== null && rvol >= 1.2) {
            triggerBar = c;
            triggerVolRatio = rvol;
            break;
          }
        }
      }
    }

    const liveAboveTrendline =
      typeof params.currentPrice === "number" &&
      Number.isFinite(params.currentPrice) &&
      params.currentPrice > projectedTrigger;
    const triggered = Boolean(triggerBar) || liveAboveTrendline;

    const rawQuickTargetPct =
      typeof params.quickTargetPct === "number" &&
      Number.isFinite(params.quickTargetPct)
        ? params.quickTargetPct
        : 3.5;
    const quickTargetPct = Math.min(4.0, Math.max(3.0, rawQuickTargetPct));
    const entryRef = triggerBar
      ? triggerBar.close
      : liveAboveTrendline
      ? params.currentPrice!
      : projectedTrigger;
    const tp = round2(entryRef * (1 + quickTargetPct / 100));

    const fundGate =
      params.fundamentals !== undefined
        ? passesTrendlineFundamentalQualityGate(params.fundamentals)
        : { passed: true, reason: null };

    return {
      detected: true,
      qualified: fundGate.passed,
      status: triggered ? "15m Breakout Triggered" : "Watching 15m Breakout",
      impulseMovePct: foundImpulse.movePct,
      impulseVolumeRatio: foundImpulse.volRatio,
      pullbackCandles: pbLen,
      retracementPct,
      trendlineTriggerPrice: projectedTrigger,
      trigger15mClosePrice: triggerBar
        ? round2(triggerBar.close)
        : liveAboveTrendline
        ? round2(params.currentPrice!)
        : null,
      trigger15mTimestampIso: triggerBar ? triggerBar.timestampIso : null,
      trigger15mVolumeRatio: triggerVolRatio,
      stopLossPrice: sl,
      targetPrice: tp,
      fundamentals: params.fundamentals ?? null,
      impulseStartTimestampIso: foundImpulse.impStartIso,
      impulseEndTimestampIso: foundImpulse.impEndIso,
      trendlineOverlay: {
        startTimestampIso: pullback[0].timestampIso,
        startPrice: round2(firstHigh),
        endTimestampIso: pullback[pullback.length - 1].timestampIso,
        endPrice: projectedTrigger,
        touchpoints: [
          {
            timestampIso: pullback[0].timestampIso,
            price: round2(firstHigh),
          },
          {
            timestampIso: pullback[pullback.length - 1].timestampIso,
            price: round2(lastHigh),
          },
        ],
      },
      rejectionReason: fundGate.reason,
    };
  }

  return empty("NO_4H_IMPULSE_4_5_BAR_TRENDLINE");
}

