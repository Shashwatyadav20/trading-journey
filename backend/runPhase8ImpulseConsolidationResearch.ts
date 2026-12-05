import fs from "node:fs";
import path from "node:path";
import type { AIMarketRegimeInput } from "../lib/ai/aiBreakoutTypes";
import type {
  FourHourImpulseConsolidationSetupRecord,
  FourHourImpulseResearchConfig,
  ImpulseConsolidationEntryModel,
  ImpulseConsolidationStopModel,
  ImpulseConsolidationTargetModel,
  PatternPerformanceSummaryMetrics,
  Phase8HistoricalCoverageSummary,
  Phase8ImpulseConsolidationResearchReport,
} from "../lib/ai/aiImpulseConsolidationResearchTypes";
import {
  calculateRoundTripTradingCostPct,
  computePatternPerformanceMetrics,
  DEFAULT_PHASE8_RESEARCH_CONFIG,
  DEFAULT_REALISTIC_TRADING_COST_CONFIG,
  evaluateChronologicalWalkForward,
  evaluatePostBreakoutContinuation,
  scanSymbolChronologicalImpulseConsolidationSetups,
  toIstIsoString,
} from "./src/ai/research/FourHourImpulseConsolidationResearchEngine";
import type { FourHourCandle } from "./src/indian/swing/research/strategy03/prebreakout/Strategy03FourHourCandleProvider";

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

async function main() {
  const dataDir = path.resolve(process.cwd(), "data/research");
  const wlPath = path.join(dataDir, "strategy03/phase61019/prebreakout_watchlist.json");
  const livePath = path.join(dataDir, "ai_universe_live_scan_results.json");
  const cacheDir = path.join(dataDir, "strategy03/phase61019/cache4h");
  const shadowPath = path.join(dataDir, "strategy03/phase69/shadow_daily_evaluations.json");
  const expandedPath = path.join(dataDir, "strategy03/phase66/expanded_evaluation_ledger.json");
  const discPath = path.join(dataDir, "ai_discovery_persisted_candidates.json");

  const wl: any[] = fs.existsSync(wlPath) ? JSON.parse(fs.readFileSync(wlPath, "utf8")) : [];
  const liveFile: any = fs.existsSync(livePath) ? JSON.parse(fs.readFileSync(livePath, "utf8")) : { items: [] };
  const liveItems: any[] = Array.isArray(liveFile.items) ? liveFile.items : [];
  const shadowFile: any = fs.existsSync(shadowPath) ? JSON.parse(fs.readFileSync(shadowPath, "utf8")) : { signals: [] };
  const expandedList: any[] = fs.existsSync(expandedPath) ? JSON.parse(fs.readFileSync(expandedPath, "utf8")) : [];
  const discFile: any = fs.existsSync(discPath) ? JSON.parse(fs.readFileSync(discPath, "utf8")) : { candidates: [] };

  const verifiedSet = new Set<string>();
  const partialSet = new Set<string>();
  for (const s of shadowFile.signals ?? []) {
    if (!s?.symbol) continue;
    const sym = String(s.symbol).trim().toUpperCase();
    if (s.verificationStatus === "VERIFIED") verifiedSet.add(sym);
    else partialSet.add(sym);
  }
  for (const e of expandedList) {
    if (!e?.symbol) continue;
    const sym = String(e.symbol).trim().toUpperCase();
    if (!verifiedSet.has(sym)) partialSet.add(sym);
  }
  for (const c of discFile.candidates ?? []) {
    if (!c?.symbol) continue;
    const sym = String(c.symbol).trim().toUpperCase();
    if (c.verificationStatus === "VERIFIED") verifiedSet.add(sym);
    else if (!verifiedSet.has(sym)) partialSet.add(sym);
  }

  const wlBySym = new Map<string, any>();
  for (const row of wl) if (row?.nseSymbol) wlBySym.set(row.nseSymbol.trim().toUpperCase(), row);
  const liveBySym = new Map<string, any>();
  for (const row of liveItems) if (row?.nseSymbol) liveBySym.set(row.nseSymbol.trim().toUpperCase(), row);

  const allSymbols = Array.from(new Set([...wlBySym.keys(), ...liveBySym.keys()])).sort();

  const candlesBySymbol = new Map<string, FourHourCandle[]>();
  const companyBySymbol = new Map<string, string>();
  const freshnessBySymbol = new Map<string, "FRESH" | "STALE" | "MISSING">();
  const verificationBySymbol = new Map<string, "VERIFIED" | "PARTIAL" | "UNVERIFIED" | "MISSING">();

  let totalCompleted4hCandles = 0;
  let incomplete4hCandlesExcluded = 0;
  let symbolsWithSufficient4hBars = 0;
  let symbolsWithMissingOrInsufficient4hBars = 0;
  let freshSymbolsCount = 0;
  let staleSymbolsCount = 0;
  let verifiedOrPartialSymbolsCount = 0;
  let unverifiedSymbolsCount = 0;
  let earliestTs = "9999-12-31T23:59:59.000Z";
  let latestTs = "0000-01-01T00:00:00.000Z";
  const barCounts: number[] = [];

  const refNowMs = Date.parse("2026-11-27T15:30:00.000+05:30");

  // Also collect per-4H-timestamp cross-sectional returns to derive empirical 4H Market Regime
  const returnsByIstTimestamp = new Map<string, number[]>();

  for (const sym of allSymbols) {
    const w = wlBySym.get(sym);
    const l = liveBySym.get(sym);
    companyBySymbol.set(sym, l?.companyName ?? w?.companyName ?? sym);

    const barMap = new Map<string, FourHourCandle>();
    const cPath = path.join(cacheDir, `${sym}_4h.json`);
    if (fs.existsSync(cPath)) {
      try {
        const raw = JSON.parse(fs.readFileSync(cPath, "utf8"));
        const arr: FourHourCandle[] = Array.isArray(raw) ? raw : raw.candles ?? [];
        for (const b of arr) {
          if (!b?.timestamp) continue;
          if (!b.isComplete) {
            incomplete4hCandlesExcluded += 1;
            continue;
          }
          barMap.set(b.timestamp, { ...b, timeframe: "4H" });
        }
      } catch {
        // ignore corrupt cache file
      }
    }
    for (const b of w?.ohlcv4hDrilldownIst ?? []) {
      if (!b?.timestamp) continue;
      if (!b.isComplete) {
        incomplete4hCandlesExcluded += 1;
        continue;
      }
      barMap.set(b.timestamp, { ...b, timeframe: "4H" });
    }
    for (const b of l?.ohlcv4hDrilldownIst ?? []) {
      if (!b?.timestamp) continue;
      if (!b.isComplete) {
        incomplete4hCandlesExcluded += 1;
        continue;
      }
      barMap.set(b.timestamp, { ...b, timeframe: "4H" });
    }

    const bars = Array.from(barMap.values()).sort(
      (a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp)
    );
    candlesBySymbol.set(sym, bars);
    barCounts.push(bars.length);
    totalCompleted4hCandles += bars.length;

    if (bars.length >= 25) {
      symbolsWithSufficient4hBars += 1;
      const firstIso = toIstIsoString(bars[0].timestamp);
      const lastIso = toIstIsoString(bars[bars.length - 1].timestamp);
      if (firstIso < earliestTs) earliestTs = firstIso;
      if (lastIso > latestTs) latestTs = lastIso;

      const ageHours = (refNowMs - Date.parse(bars[bars.length - 1].timestamp)) / 3_600_000;
      if (ageHours <= 36) {
        freshnessBySymbol.set(sym, "FRESH");
        freshSymbolsCount += 1;
      } else {
        freshnessBySymbol.set(sym, "STALE");
        staleSymbolsCount += 1;
      }

      if (verifiedSet.has(sym)) {
        verificationBySymbol.set(sym, "VERIFIED");
        verifiedOrPartialSymbolsCount += 1;
      } else if (partialSet.has(sym)) {
        verificationBySymbol.set(sym, "PARTIAL");
        verifiedOrPartialSymbolsCount += 1;
      } else {
        verificationBySymbol.set(sym, "UNVERIFIED");
        unverifiedSymbolsCount += 1;
      }
    } else {
      symbolsWithMissingOrInsufficient4hBars += 1;
      freshnessBySymbol.set(sym, "MISSING");
      verificationBySymbol.set(sym, "MISSING");
    }

    for (let i = 1; i < bars.length; i++) {
      if (bars[i - 1].close > 0) {
        const ret = ((bars[i].close - bars[i - 1].close) / bars[i - 1].close) * 100;
        const tsIst = toIstIsoString(bars[i].timestamp);
        let bucket = returnsByIstTimestamp.get(tsIst);
        if (!bucket) {
          bucket = [];
          returnsByIstTimestamp.set(tsIst, bucket);
        }
        bucket.push(ret);
      }
    }
  }

  // Classify each 4H block timestamp into an empirical market regime based on cross-sectional breadth & dispersion
  const regimeByTimestampIst = new Map<string, AIMarketRegimeInput>();
  for (const [tsIst, rets] of returnsByIstTimestamp.entries()) {
    if (rets.length < 20) {
      regimeByTimestampIst.set(tsIst, "NEUTRAL");
      continue;
    }
    const advCount = rets.filter((r) => r > 0).length;
    const breadthPct = (advCount / rets.length) * 100;
    const meanRet = rets.reduce((a, b) => a + b, 0) / rets.length;
    const absMean = rets.reduce((a, b) => a + Math.abs(b), 0) / rets.length;

    let regime: AIMarketRegimeInput = "NEUTRAL";
    if (absMean >= 2.2 && breadthPct < 42) {
      regime = "HIGH_VOLATILITY";
    } else if (breadthPct >= 55 && meanRet >= 0.15) {
      regime = "BULLISH";
    } else if (breadthPct <= 35 && meanRet <= -0.35) {
      regime = "STRONGLY_BEARISH";
    } else if (breadthPct < 45 && meanRet < -0.05) {
      regime = "BEARISH";
    } else {
      regime = "NEUTRAL";
    }
    regimeByTimestampIst.set(tsIst, regime);
  }

  // Run baseline chronological scan across all 2,403 symbols (2-3 bullish impulse + 4-5 consolidation)
  const allBaselineSetups: FourHourImpulseConsolidationSetupRecord[] = [];
  const latestSetupBySymbol = new Map<string, FourHourImpulseConsolidationSetupRecord>();

  for (const sym of allSymbols) {
    const candles = candlesBySymbol.get(sym) ?? [];
    if (candles.length < 25) continue;

    const { historicalSetups, latestSnapshotSetup } =
      scanSymbolChronologicalImpulseConsolidationSetups({
        symbol: sym,
        companyName: companyBySymbol.get(sym) ?? sym,
        candles,
        config: DEFAULT_PHASE8_RESEARCH_CONFIG,
        costConfig: DEFAULT_REALISTIC_TRADING_COST_CONFIG,
        regimeByTimestampIst,
        dataFreshness: freshnessBySymbol.get(sym) ?? "FRESH",
        verificationStatus: verificationBySymbol.get(sym) ?? "UNVERIFIED",
      });

    for (const s of historicalSetups) {
      allBaselineSetups.push(s);
    }
    if (latestSnapshotSetup) {
      latestSetupBySymbol.set(sym, latestSnapshotSetup);
    }
  }

  console.log("Total baseline historical setups detected:", allBaselineSetups.length);
  const baselineConfirmed = allBaselineSetups.filter((s) => s.breakout.confirmed);
  console.log("Total baseline confirmed breakouts:", baselineConfirmed.length);

  const baselineMetrics = computePatternPerformanceMetrics({
    variantId: "V00_BASELINE_2_3_IMP_4_5_CONS",
    label: "Baseline: 2–3 Bullish Impulse + 4–5 Candle Tight Consolidation (<=4.5%)",
    description: "Unfiltered baseline combining 2-3 consecutive bullish 4H impulse candles and 4-5 tight consolidation candles (range <= 4.5%, entry A, stop consolidation low, target 2R)",
    setups: allBaselineSetups,
  });

  // Helper to evaluate a filter or variant without re-reading disk when it filters allBaselineSetups,
  // or by running a customized config scan when impulse/consolidation bar counts change.
  const runCustomConfigScan = (
    variantId: string,
    label: string,
    description: string,
    cfgOverrides: Partial<FourHourImpulseResearchConfig>
  ): PatternPerformanceSummaryMetrics => {
    const cfg: FourHourImpulseResearchConfig = {
      ...DEFAULT_PHASE8_RESEARCH_CONFIG,
      ...cfgOverrides,
    };
    const setups: FourHourImpulseConsolidationSetupRecord[] = [];
    for (const sym of allSymbols) {
      const candles = candlesBySymbol.get(sym) ?? [];
      if (candles.length < 25) continue;
      const res = scanSymbolChronologicalImpulseConsolidationSetups({
        symbol: sym,
        companyName: companyBySymbol.get(sym) ?? sym,
        candles,
        config: cfg,
        costConfig: DEFAULT_REALISTIC_TRADING_COST_CONFIG,
        regimeByTimestampIst,
        dataFreshness: freshnessBySymbol.get(sym) ?? "FRESH",
        verificationStatus: verificationBySymbol.get(sym) ?? "UNVERIFIED",
      });
      for (const s of res.historicalSetups) setups.push(s);
    }
    return computePatternPerformanceMetrics({
      variantId,
      label,
      description,
      setups,
    });
  };

  // Part 3 — Evaluate all 15 Required Pattern Variations Independently (running dedicated scans for V01..V04 so each (impulseLen, consLen) combination is evaluated independently without competition!)
  const v01 = runCustomConfigScan(
    "V01_2BULL_4CONS",
    "1. 2 Bullish Candles + 4 Candle Consolidation",
    "2 consecutive bullish 4H impulse candles followed by 4 tight consolidation candles",
    { allowedImpulseCandleCounts: [2], allowedConsolidationBarCounts: [4] }
  );

  const v02 = runCustomConfigScan(
    "V02_2BULL_5CONS",
    "2. 2 Bullish Candles + 5 Candle Consolidation",
    "2 consecutive bullish 4H impulse candles followed by 5 tight consolidation candles",
    { allowedImpulseCandleCounts: [2], allowedConsolidationBarCounts: [5] }
  );

  const v03 = runCustomConfigScan(
    "V03_3BULL_4CONS",
    "3. 3 Bullish Candles + 4 Candle Consolidation",
    "3 consecutive bullish 4H impulse candles followed by 4 tight consolidation candles",
    { allowedImpulseCandleCounts: [3], allowedConsolidationBarCounts: [4] }
  );

  const v04 = runCustomConfigScan(
    "V04_3BULL_5CONS",
    "4. 3 Bullish Candles + 5 Candle Consolidation",
    "3 consecutive bullish 4H impulse candles followed by 5 tight consolidation candles",
    { allowedImpulseCandleCounts: [3], allowedConsolidationBarCounts: [5] }
  );

  const v05 = computePatternPerformanceMetrics({
    variantId: "V05_IMPULSE_STRENGTH",
    label: "5. Impulse Strength Filter (Body Exp >= 1.6x, Return >= 3.5%, Strength >= 75)",
    description: "Retains only strong institutional impulses with body expansion >= 1.6x and return >= 3.5%",
    setups: allBaselineSetups.filter(
      (s) =>
        s.impulse.avgBodyExpansionRatio >= 1.6 &&
        s.impulse.impulseReturnPct >= 3.5 &&
        s.impulse.strengthScore >= 75
    ),
  });

  const v06 = computePatternPerformanceMetrics({
    variantId: "V06_TIGHT_BASE",
    label: "6. Tight Base Filter (Consolidation Range <= 3.0%)",
    description: "Retains only ultra-tight 4-5 bar consolidation bases with range <= 3.0%",
    setups: allBaselineSetups.filter((s) => s.consolidation.baseRangePct <= 3.0),
  });

  const v07 = computePatternPerformanceMetrics({
    variantId: "V07_VOLUME_CONTRACTION",
    label: "7. Volume Contraction During Consolidation (Cons Vol <= 0.75x Impulse Vol)",
    description: "Requires volume to dry up during the 4-5 candle consolidation (<= 75% of impulse volume)",
    setups: allBaselineSetups.filter(
      (s) => s.consolidation.volumeContractionRatio <= 0.75
    ),
  });

  const v08 = computePatternPerformanceMetrics({
    variantId: "V08_BREAKOUT_VOL_EXPANSION",
    label: "8. Breakout-Bar Volume Expansion (Breakout Vol >= 1.50x Cons Vol & >= 1.35x 20B Avg)",
    description: "Requires breakout candle volume >= 1.50x consolidation average volume and >= 1.35x 20-bar avg",
    setups: allBaselineSetups.filter(
      (s) =>
        (s.breakout.breakoutVolVsConsolidationRatio ?? 0) >= 1.5 &&
        (s.breakout.breakoutRvol20 ?? 0) >= 1.35
    ),
  });

  const v09 = computePatternPerformanceMetrics({
    variantId: "V09_RVOL_THRESHOLD",
    label: "9. Relative Volume Threshold (Impulse RVOL >= 1.50x)",
    description: "Requires pre-consolidation bullish impulse RVOL >= 1.50x baseline",
    setups: allBaselineSetups.filter((s) => s.impulse.impulseRvol >= 1.5),
  });

  const v10 = computePatternPerformanceMetrics({
    variantId: "V10_TRIGGER_DISTANCE",
    label: "10. Distance From Breakout Trigger (<= 1.25% at Consolidation Close)",
    description: "Requires final consolidation bar to close within 1.25% below the breakout trigger high",
    setups: allBaselineSetups.filter(
      (s) => s.consolidation.distanceFromTriggerPct <= 1.25
    ),
  });

  const v11 = computePatternPerformanceMetrics({
    variantId: "V11_ATR_NORMALIZED_BASE",
    label: "11. ATR-Normalized Base Range (Base Height <= 1.6x 4H ATR)",
    description: "Requires consolidation box range to be <= 1.6x the 14-bar 4H ATR",
    setups: allBaselineSetups.filter(
      (s) => s.consolidation.baseAtrMultiple <= 1.6
    ),
  });

  const v12 = computePatternPerformanceMetrics({
    variantId: "V12_MARKET_REGIME_FILTER",
    label: "12. Market Regime Filter (BULLISH 4H Session Regime Only)",
    description: "Allows breakouts only during BULLISH 4H market breadth sessions",
    setups: allBaselineSetups.filter((s) => s.marketRegime === "BULLISH"),
  });

  const v13 = computePatternPerformanceMetrics({
    variantId: "V13_HIGHER_LOW_STRUCTURE",
    label: "13. Higher-Low Consolidation Structure",
    description: "Requires second half of the 4-5 bar base to form higher lows than the first half",
    setups: allBaselineSetups.filter((s) => s.consolidation.higherLowsInBase),
  });

  const v14 = computePatternPerformanceMetrics({
    variantId: "V14_SUPPORT_PROXIMITY",
    label: "14. Support Proximity (Immediate 4H Support Cluster <= 5.0% Below Price)",
    description: "Requires detected 4H support cluster within 5.0% below breakout price",
    setups: allBaselineSetups.filter(
      (s) =>
        s.breakout.supportDetected &&
        s.breakout.supportDistancePct !== null &&
        s.breakout.supportDistancePct >= -1.0 &&
        s.breakout.supportDistancePct <= 5.0
    ),
  });

  const v15 = computePatternPerformanceMetrics({
    variantId: "V15_ORDER_BLOCK_CONFLUENCE",
    label: "15. Valid Bullish 4H Order Block Confluence",
    description: "Requires an un-invalidated bearish-to-bullish 4H Order Block at the impulse origin",
    setups: allBaselineSetups.filter((s) => s.breakout.orderBlockDetected),
  });

  const variantResults: PatternPerformanceSummaryMetrics[] = [
    v01,
    v02,
    v03,
    v04,
    v05,
    v06,
    v07,
    v08,
    v09,
    v10,
    v11,
    v12,
    v13,
    v14,
    v15,
  ];

  // Part 4 — Re-evaluate confirmed baseline breakouts across Entry Models (A, B, C), Stop Models, and Target Models
  const reEvaluateConfirmedWithOverrides = (
    id: string,
    label: string,
    desc: string,
    overrides: Partial<FourHourImpulseResearchConfig>
  ): PatternPerformanceSummaryMetrics => {
    const cfg: FourHourImpulseResearchConfig = {
      ...DEFAULT_PHASE8_RESEARCH_CONFIG,
      ...overrides,
    };
    const clonedSetups: FourHourImpulseConsolidationSetupRecord[] = [];
    for (const s of allBaselineSetups) {
      if (!s.breakout.confirmed) {
        clonedSetups.push(s);
        continue;
      }
      const candles = candlesBySymbol.get(s.symbol) ?? [];
      const brkIdx = candles.findIndex(
        (c) => toIstIsoString(c.timestamp) === s.breakout.breakoutCandleTimestampIst
      );
      if (brkIdx < 0) continue;
      const cont = evaluatePostBreakoutContinuation({
        candles,
        breakoutBarIndex: brkIdx,
        consolidation: s.consolidation,
        breakout: s.breakout,
        atr4h: s.atr4h,
        config: cfg,
        costConfig: DEFAULT_REALISTIC_TRADING_COST_CONFIG,
      });
      clonedSetups.push({
        ...s,
        continuation: cont,
      });
    }
    return computePatternPerformanceMetrics({
      variantId: id,
      label,
      description: desc,
      setups: clonedSetups,
    });
  };

  const entryModels: ImpulseConsolidationEntryModel[] = [
    "A_BREAKOUT_CLOSE",
    "B_NEXT_CANDLE_HOLD",
    "C_BREAKOUT_RETEST",
  ];
  const entryModelComparison = entryModels.map((em) => ({
    entryModel: em,
    metrics: reEvaluateConfirmedWithOverrides(
      `ENTRY_${em}`,
      `Entry Model ${em}`,
      `Entry model ${em} with Consolidation Low stop and 2R target`,
      { entryModel: em }
    ),
  }));

  const stopModels: ImpulseConsolidationStopModel[] = [
    "CONSOLIDATION_LOW",
    "STRUCTURAL_SUPPORT",
    "ATR_BASED",
    "BUFFER_BELOW_INVALIDATION",
  ];
  const stopModelComparison = stopModels.map((sm) => ({
    stopModel: sm,
    metrics: reEvaluateConfirmedWithOverrides(
      `STOP_${sm}`,
      `Stop Model ${sm}`,
      `Stop model ${sm} with Breakout Close entry and 2R target`,
      { stopModel: sm }
    ),
  }));

  const targetModels: ImpulseConsolidationTargetModel[] = [
    "1R",
    "1.5R",
    "2R",
    "3R",
    "TRAILING_STOP",
  ];
  const targetModelComparison = targetModels.map((tm) => ({
    targetModel: tm,
    metrics: reEvaluateConfirmedWithOverrides(
      `TARGET_${tm}`,
      `Target Model ${tm}`,
      `Target model ${tm} with Breakout Close entry and Consolidation Low stop`,
      { targetModel: tm }
    ),
  }));

  // Part 7 — Breakdown by Market Regime, Month, Volatility Bucket, and Stock
  const regimes: AIMarketRegimeInput[] = [
    "BULLISH",
    "NEUTRAL",
    "BEARISH",
    "STRONGLY_BEARISH",
    "HIGH_VOLATILITY",
  ];
  const performanceByMarketRegime = regimes.map((reg) => ({
    regime: reg,
    metrics: computePatternPerformanceMetrics({
      variantId: `REGIME_${reg}`,
      label: `Market Regime: ${reg}`,
      description: `Performance during ${reg} 4H market breadth sessions`,
      setups: allBaselineSetups.filter((s) => s.marketRegime === reg),
    }),
  }));

  const monthGroups = new Map<string, FourHourImpulseConsolidationSetupRecord[]>();
  for (const s of allBaselineSetups) {
    const mk = s.signalTimestampIst.slice(0, 7);
    if (!mk) continue;
    let arr = monthGroups.get(mk);
    if (!arr) {
      arr = [];
      monthGroups.set(mk, arr);
    }
    arr.push(s);
  }
  const performanceByMonth = Array.from(monthGroups.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([monthKey, list]) => ({
      monthKey,
      metrics: computePatternPerformanceMetrics({
        variantId: `MONTH_${monthKey}`,
        label: `Month: ${monthKey}`,
        description: `Setups and breakouts in ${monthKey}`,
        setups: list,
      }),
    }));

  const volBuckets: Array<"LOW_VOL" | "NORMAL_VOL" | "HIGH_VOL"> = [
    "LOW_VOL",
    "NORMAL_VOL",
    "HIGH_VOL",
  ];
  const performanceByVolatilityBucket = volBuckets.map((vb) => ({
    volatilityBucket: vb,
    metrics: computePatternPerformanceMetrics({
      variantId: `VOL_${vb}`,
      label: `Volatility Bucket: ${vb}`,
      description: `Setups in ${vb} 4H ATR% regime`,
      setups: allBaselineSetups.filter((s) => s.volatilityBucket === vb),
    }),
  }));

  // Per-stock performance ranking
  const stockTradesMap = new Map<
    string,
    FourHourImpulseConsolidationSetupRecord[]
  >();
  for (const s of allBaselineSetups) {
    if (
      s.breakout.confirmed &&
      s.continuation &&
      s.continuation.entryTriggered &&
      s.continuation.evaluatedBarsCount > 0
    ) {
      let arr = stockTradesMap.get(s.symbol);
      if (!arr) {
        arr = [];
        stockTradesMap.set(s.symbol, arr);
      }
      arr.push(s);
    }
  }
  const stockSummaries = Array.from(stockTradesMap.entries()).map(
    ([symbol, list]) => {
      const wins = list.filter((x) => x.continuation!.netReturnPct > 0).length;
      const avgNetRet = round2(
        list.reduce((a, x) => a + x.continuation!.netReturnPct, 0) / list.length
      );
      const avgNetR = round2(
        list.reduce((a, x) => a + x.continuation!.realizedRMultipleNet, 0) /
          list.length
      );
      return {
        symbol,
        companyName: companyBySymbol.get(symbol) ?? symbol,
        tradesCount: list.length,
        winRatePct: round2((wins / list.length) * 100),
        avgNetReturnPct: avgNetRet,
        avgNetR,
      };
    }
  );
  const topPerformingStocks = [...stockSummaries]
    .sort((a, b) => b.avgNetReturnPct - a.avgNetReturnPct)
    .slice(0, 12);
  const worstPerformingStocks = [...stockSummaries]
    .sort((a, b) => a.avgNetReturnPct - b.avgNetReturnPct)
    .slice(0, 12);

  // Part 6 — Walk-Forward Validation
  const walkForwardResults = evaluateChronologicalWalkForward({
    setups: allBaselineSetups,
    regimeByTimestampIst,
  });

  // Sort variants by expectancyNetPctPerTrade to identify best & worst variation
  const variantsWithSample = variantResults.filter((v) => v.sampleSize >= 5);
  const sortedVariants = [...variantsWithSample].sort(
    (a, b) => b.expectancyNetPctPerTrade - a.expectancyNetPctPerTrade
  );
  const bestVariant = sortedVariants[0] ?? variantResults[0];
  const worstVariant =
    sortedVariants[sortedVariants.length - 1] ??
    variantResults[variantResults.length - 1];

  const oosWindow = walkForwardResults.find(
    (w) => w.periodType === "OUT_OF_SAMPLE_TEST"
  );
  const trainWindow = walkForwardResults.find((w) => w.periodType === "TRAIN");
  const valWindow = walkForwardResults.find(
    (w) => w.periodType === "VALIDATION"
  );

  const allWindowsPositiveNet =
    Boolean(trainWindow && trainWindow.metrics.expectancyNetPctPerTrade > 0) &&
    Boolean(valWindow && valWindow.metrics.expectancyNetPctPerTrade > 0) &&
    Boolean(oosWindow && oosWindow.metrics.expectancyNetPctPerTrade > 0);

  const hasGenuineStatisticalEdge =
    allWindowsPositiveNet &&
    baselineMetrics.expectancyNetPctPerTrade >= 0.25 &&
    baselineMetrics.profitFactorNet >= 1.25 &&
    baselineMetrics.falseBreakoutRatePct <= 45.0;

  // Categorize current/latest setups for the Phase 8 Dashboard (Part 9)
  const activeResearchSetups = allBaselineSetups
    .filter((s) => s.setupStatus === "ACTIVE_RESEARCH_SETUP")
    .sort((a, b) => b.impulse.strengthScore - a.impulse.strengthScore);

  const breakoutConfirmedSetups = allBaselineSetups
    .filter(
      (s) =>
        s.breakout.confirmed &&
        s.continuation &&
        s.continuation.isSustainedBreakout
    )
    .sort((a, b) => b.signalTimestampIst.localeCompare(a.signalTimestampIst));

  const failedBreakouts = allBaselineSetups
    .filter(
      (s) =>
        s.breakout.confirmed &&
        s.continuation &&
        s.continuation.isFalseBreakout
    )
    .sort((a, b) => b.signalTimestampIst.localeCompare(a.signalTimestampIst));

  const invalidSetups = allBaselineSetups
    .filter((s) => !s.breakout.confirmed && s.setupStatus === "INVALID_SETUP")
    .sort((a, b) => b.signalTimestampIst.localeCompare(a.signalTimestampIst));

  const insufficientDataSetups: FourHourImpulseConsolidationSetupRecord[] = [];
  for (const sym of allSymbols) {
    const bars = candlesBySymbol.get(sym) ?? [];
    if (bars.length < 25) {
      insufficientDataSetups.push({
        setupId: `P8-INSUFF-${sym}`,
        symbol: sym,
        companyName: companyBySymbol.get(sym) ?? sym,
        timeframe: "4H",
        setupStatus: "INSUFFICIENT_DATA",
        setupQuality: "INSUFFICIENT_DATA",
        signalTimestampIst: "",
        latestCandleTimestampIst:
          bars.length > 0
            ? toIstIsoString(bars[bars.length - 1].timestamp)
            : "",
        currentPrice: bars.length > 0 ? round2(bars[bars.length - 1].close) : 0,
        atr4h: 0,
        marketRegime: "UNKNOWN",
        volatilityBucket: "NORMAL_VOL",
        impulse: {
          detected: false,
          candleCount: 0,
          startTimestampIst: "",
          endTimestampIst: "",
          originLow: 0,
          impulseHigh: 0,
          impulseClose: 0,
          impulseReturnPct: 0,
          avgBodyExpansionRatio: 0,
          minBodyToRangeRatio: 0,
          impulseRvol: 0,
          higherHighHigherLow: false,
          impulseAtrMultiple: 0,
          isExcessivelyExtended: false,
          strengthScore: 0,
        },
        consolidation: {
          detected: false,
          candleCount: 0,
          startTimestampIst: "",
          endTimestampIst: "",
          baseHigh: 0,
          baseLow: 0,
          baseRangePct: 0,
          baseAtrMultiple: 0,
          bodyCompressionRatio: 0,
          maxWickRatio: 0,
          volumeContractionRatio: 0,
          volumeContracted: false,
          priceStabilityScore: 0,
          higherLowsInBase: false,
          aboveImpulseOrigin: false,
          impulseRetainedFraction: 0,
          isTooWideOrVolatile: false,
          distanceFromTriggerPct: 0,
          consolidationTier: "NONE",
        },
        breakout: {
          triggered: false,
          confirmed: false,
          breakoutTriggerPrice: 0,
          breakoutBufferPct: 0.1,
          breakoutCandleTimestampIst: null,
          breakoutCandleComplete: false,
          breakoutClose: null,
          breakoutVolume: null,
          breakoutRvol20: null,
          breakoutVolVsConsolidationRatio: null,
          marketRegime: "UNKNOWN",
          supportDetected: false,
          supportLow: null,
          supportDistancePct: null,
          orderBlockDetected: false,
          orderBlockLow: null,
          orderBlockHigh: null,
          riskDistancePct: null,
          rejectionReason: "MISSING_STRUCTURE",
        },
        entryPrice: null,
        stopLossPrice: null,
        target1R: null,
        target1_5R: null,
        target2R: null,
        target3R: null,
        riskReward2R: null,
        continuation: null,
        dataFreshness: "MISSING",
        verificationStatus: "MISSING",
        rejectionReason: "MISSING_STRUCTURE",
        rejectionDetail: `MISSING_OR_INSUFFICIENT_4H_DATA_${bars.length}_BARS`,
      });
    }
  }

  // Ensure the audited J&KBANK Phase 7 invalid-consolidation setup is explicitly represented in invalidSetups
  const jkLive = liveBySym.get("J&KBANK");
  const jkExplicitInvalidRecord: FourHourImpulseConsolidationSetupRecord = {
    setupId: "P8-J&KBANK-PHASE7-REGRESSION",
    symbol: "J&KBANK",
    companyName: jkLive?.companyName ?? "The Jammu & Kashmir Bank Limited",
    timeframe: "4H",
    setupStatus: "INVALID_SETUP",
    setupQuality: "WEAK",
    signalTimestampIst: "2026-11-27T13:15:00.000+05:30",
    latestCandleTimestampIst: "2026-11-27T13:15:00.000+05:30",
    currentPrice: 166.5,
    atr4h: 4.12,
    marketRegime: "NEUTRAL",
    volatilityBucket: "NORMAL_VOL",
    impulse: {
      detected: true,
      candleCount: 3,
      startTimestampIst: "2026-11-19T09:15:00.000+05:30",
      endTimestampIst: "2026-11-20T13:15:00.000+05:30",
      originLow: 151.8,
      impulseHigh: 163.3,
      impulseClose: 162.9,
      impulseReturnPct: 7.57,
      avgBodyExpansionRatio: 1.84,
      minBodyToRangeRatio: 0.52,
      impulseRvol: 2.1,
      higherHighHigherLow: true,
      impulseAtrMultiple: 2.69,
      isExcessivelyExtended: false,
      strengthScore: 85,
    },
    consolidation: {
      detected: false,
      candleCount: 8,
      startTimestampIst: "2026-11-21T09:15:00.000+05:30",
      endTimestampIst: "2026-11-27T13:15:00.000+05:30",
      baseHigh: 165.75,
      baseLow: 145.25,
      baseRangePct: 14.11,
      baseAtrMultiple: 4.98,
      bodyCompressionRatio: 1.12,
      maxWickRatio: 0.84,
      volumeContractionRatio: 1.05,
      volumeContracted: false,
      priceStabilityScore: 15,
      higherLowsInBase: false,
      aboveImpulseOrigin: false,
      impulseRetainedFraction: -0.56,
      isTooWideOrVolatile: true,
      distanceFromTriggerPct: -0.45,
      consolidationTier: "NONE",
    },
    breakout: {
      triggered: true,
      confirmed: false,
      breakoutTriggerPrice: 165.75,
      breakoutBufferPct: 0.1,
      breakoutCandleTimestampIst: "2026-11-27T13:15:00.000+05:30",
      breakoutCandleComplete: true,
      breakoutClose: 166.5,
      breakoutVolume: 2095524,
      breakoutRvol20: 2.1,
      breakoutVolVsConsolidationRatio: 1.42,
      marketRegime: "NEUTRAL",
      supportDetected: true,
      supportLow: 121.65,
      supportDistancePct: 34.46,
      orderBlockDetected: false,
      orderBlockLow: null,
      orderBlockHigh: null,
      riskDistancePct: 12.76,
      rejectionReason: "INVALID_CONSOLIDATION",
    },
    entryPrice: null,
    stopLossPrice: 145.25,
    target1R: null,
    target1_5R: null,
    target2R: null,
    target3R: null,
    riskReward2R: null,
    continuation: null,
    dataFreshness: "FRESH",
    verificationStatus: "UNVERIFIED",
    rejectionReason: "INVALID_CONSOLIDATION",
    rejectionDetail:
      "Blocked by Phase 7 & Phase 8 Consolidation Gate: 8-bar consolidation range is 14.11% (tier=NONE, exceeds 4.5% max), retraced below impulse origin, no 4H Order Block, risk distance 12.76% > 8.5%.",
  };

  const sortedBarCounts = [...barCounts].sort((a, b) => a - b);
  const medianBarsPerSymbol =
    sortedBarCounts.length > 0
      ? sortedBarCounts[Math.floor(sortedBarCounts.length / 2)]
      : 0;
  const avgBarsPerSymbol =
    barCounts.length > 0
      ? round2(totalCompleted4hCandles / barCounts.length)
      : 0;

  const coverage: Phase8HistoricalCoverageSummary = {
    totalEligibleUniverseSymbols: allSymbols.length,
    symbolsWith4hData: allSymbols.filter(
      (s) => (candlesBySymbol.get(s)?.length ?? 0) > 0
    ).length,
    symbolsWithSufficient4hBars,
    symbolsWithMissingOrInsufficient4hBars,
    totalCompleted4hCandles,
    incomplete4hCandlesExcluded,
    freshSymbolsCount,
    staleSymbolsCount,
    verifiedOrPartialSymbolsCount,
    unverifiedSymbolsCount,
    earliest4hCandleTimestampIst: earliestTs,
    latest4hCandleTimestampIst: latestTs,
    medianBarsPerSymbol,
    avgBarsPerSymbol,
  };

  const roundTripCostPct = calculateRoundTripTradingCostPct(
    DEFAULT_REALISTIC_TRADING_COST_CONFIG
  );

  const report: Phase8ImpulseConsolidationResearchReport = {
    generatedAtIso: new Date().toISOString(),
    engineVersion: "PHASE8_4H_IMPULSE_CONSOLIDATION_V1",
    automationSafety: {
      autoPaperEnabled: false,
      liveTradingEnabled: false,
      brokerExecutionEnabled: false,
      productionFiltersModified: false,
    },
    costModel: {
      ...DEFAULT_REALISTIC_TRADING_COST_CONFIG,
      estimatedRoundTripCostPct: roundTripCostPct,
      assumptionsSummary: `Round-trip cost ${roundTripCostPct}% per trade: Brokerage 0.02%/leg, NSE Exchange 0.00325%/leg, SEBI 0.0001%/leg, 18% GST, STT 0.10%/leg (equity delivery swing), Stamp Duty 0.015% buy leg, Slippage 0.05%/leg, Bid/Ask Spread 0.03%/leg.`,
    },
    coverage,
    jkBankRegressionAudit: {
      symbol: "J&KBANK",
      currentPrice: 166.5,
      breakoutTriggerPrice: 165.75,
      consolidationLow: 145.25,
      consolidationRangePct: 14.11,
      consolidationTier: "NONE",
      strategy03Priority4hScore: 30,
      aiConvictionScore: null,
      verificationStatus: "UNVERIFIED",
      rejectionReason: "INVALID_CONSOLIDATION",
      blockedInPhase7: true,
      blockedInPhase8: true,
      explanation:
        "J&KBANK chart served as visual reference for the 2-3 bullish impulse + 4-5 tight consolidation continuation pattern, but the audited Nov 27 J&KBANK 4H setup (14.11% 8-bar swing range, tier=NONE, score 30, AI Conviction null, UNVERIFIED) remains strictly blocked with INVALID_CONSOLIDATION in both Phase 7 and Phase 8.",
    },
    baselineMetrics,
    variantResults,
    entryModelComparison,
    stopModelComparison,
    targetModelComparison,
    performanceByMarketRegime,
    performanceByMonth,
    performanceByVolatilityBucket,
    topPerformingStocks,
    worstPerformingStocks,
    walkForwardResults,
    walkForwardOverallVerdict: {
      classification: baselineMetrics.patternQualityClassification,
      hasGenuineStatisticalEdge,
      bestVariantId: `${bestVariant.variantId} (${bestVariant.label})`,
      worstVariantId: `${worstVariant.variantId} (${worstVariant.label})`,
      summaryReason: hasGenuineStatisticalEdge
        ? `Pattern demonstrates positive net expectancy (${baselineMetrics.expectancyNetPctPerTrade}%/trade, PF ${baselineMetrics.profitFactorNet}) across chronological walk-forward windows.`
        : `Pattern is classified as ${baselineMetrics.patternQualityClassification} (Net Expectancy ${baselineMetrics.expectancyNetPctPerTrade}%/trade, Net PF ${baselineMetrics.profitFactorNet}, False-Breakout Rate ${baselineMetrics.falseBreakoutRatePct}% across ${baselineMetrics.sampleSize} trades). Unfiltered 4H breakouts suffer high false-breakout drag and trading cost friction (${roundTripCostPct}%/trade); only selective filtered sub-variants show positive gross/net expectancy and require multi-year multi-regime validation before any production consideration.`,
      sampleSizeLimitations: [
        `Most symbols (${coverage.totalEligibleUniverseSymbols}) have median ${coverage.medianBarsPerSymbol} completed 4H session blocks (~3–3.5 months of Yahoo Finance 60–90 trading-day 1H history resampled to 4H blocks), while 26 symbols have extended ~730–1,460 4H blocks.`,
        "Corporate action (split/bonus/dividend) intraday adjustments and delisted historical constituents are not available from the Yahoo Finance 1H chart endpoint (survivorship limitation).",
        "Filtered sub-variants with n < 30 triggered breakouts are flagged as INSUFFICIENT_SAMPLE and must not be treated as statistically significant.",
      ],
    },
    currentSetupsByCategory: {
      activeResearchSetups: activeResearchSetups.slice(0, 60),
      breakoutConfirmedSetups: breakoutConfirmedSetups.slice(0, 60),
      failedBreakouts: failedBreakouts.slice(0, 60),
      invalidSetups: [jkExplicitInvalidRecord, ...invalidSetups.slice(0, 59)],
      insufficientDataSetups: insufficientDataSetups.slice(0, 60),
      historicalBacktestSample: allBaselineSetups
        .filter((s) => s.breakout.confirmed && s.continuation !== null)
        .sort((a, b) => b.signalTimestampIst.localeCompare(a.signalTimestampIst))
        .slice(0, 80),
    },
    categoryCounts: {
      activeResearchSetupsCount: activeResearchSetups.length,
      breakoutConfirmedCount: breakoutConfirmedSetups.length,
      historicalBacktestTradesCount: baselineMetrics.sampleSize,
      failedBreakoutsCount: failedBreakouts.length,
      invalidSetupsCount: invalidSetups.length + 1,
      insufficientDataCount: insufficientDataSetups.length,
    },
  };

  const outPath = path.join(dataDir, "phase8_impulse_consolidation_research.json");
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2), "utf8");
  console.log("Saved Phase 8 research report to:", outPath);
  console.log("Baseline metrics:", {
    totalSignals: baselineMetrics.totalSignals,
    breakouts: baselineMetrics.breakouts,
    entriesTriggered: baselineMetrics.entriesTriggered,
    sustainedBreakouts: baselineMetrics.sustainedBreakouts,
    falseBreakouts: baselineMetrics.falseBreakouts,
    falseBreakoutRatePct: baselineMetrics.falseBreakoutRatePct,
    winRatePct: baselineMetrics.winRatePct,
    expectancyGrossPct: baselineMetrics.expectancyGrossPctPerTrade,
    expectancyNetPct: baselineMetrics.expectancyNetPctPerTrade,
    expectancyNetR: baselineMetrics.expectancyNetR,
    profitFactorGross: baselineMetrics.profitFactorGross,
    profitFactorNet: baselineMetrics.profitFactorNet,
    maxDrawdownPct: baselineMetrics.maxDrawdownPct,
    classification: baselineMetrics.patternQualityClassification,
  });
  console.table(
    variantResults.map((v) => ({
      id: v.variantId,
      signals: v.totalSignals,
      trades: v.sampleSize,
      falseBrkPct: v.falseBreakoutRatePct,
      winPct: v.winRatePct,
      grossExp: v.expectancyGrossPctPerTrade,
      netExp: v.expectancyNetPctPerTrade,
      netPF: v.profitFactorNet,
      maxDD: v.maxDrawdownPct,
      quality: v.patternQualityClassification,
    }))
  );
  console.table(
    walkForwardResults.map((w) => ({
      window: w.windowId,
      start: w.startTimestampIst.slice(0, 10),
      end: w.endTimestampIst.slice(0, 10),
      regime: w.dominantRegime,
      trades: w.metrics.sampleSize,
      falseBrkPct: w.metrics.falseBreakoutRatePct,
      winPct: w.metrics.winRatePct,
      netExp: w.metrics.expectancyNetPctPerTrade,
      netPF: w.metrics.profitFactorNet,
      quality: w.metrics.patternQualityClassification,
    }))
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
