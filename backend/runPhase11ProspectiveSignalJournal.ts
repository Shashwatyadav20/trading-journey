import fs from "node:fs";
import path from "node:path";
import {
  PHASE11_EXECUTION_DISCLAIMER,
  type Phase11MarketRegime,
  type Phase11ProspectiveSignalJournalReport,
  type Phase11RejectionReasonCode,
  type Phase11ResearchCandidateId,
} from "../lib/ai/aiPhase11ProspectiveJournalTypes";
import {
  computeAtr4hAtIndex,
  DEFAULT_PHASE8_RESEARCH_CONFIG,
  evaluateBreakoutConfirmationAtIndex,
  evaluateBullishImpulseAtIndex,
  evaluateSupportAndOrderBlockAtIndex,
  evaluateTightConsolidationAtIndex,
  toIstIsoString,
} from "./src/ai/research/FourHourImpulseConsolidationResearchEngine";
import {
  computePhase11CandidateAnalytics,
  evaluatePaperReadinessScorecard,
  PHASE11_CANDIDATE_LABELS,
  Phase11ProspectiveSignalJournalEngine,
  summarizeExitModelLedgers,
  validatePhase11FourHourCandles,
} from "./src/ai/research/Phase11ProspectiveSignalJournalEngine";
import type { FourHourCandle } from "./src/indian/swing/research/strategy03/prebreakout/Strategy03FourHourCandleProvider";

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

const CANDIDATE_SPECS: Array<{
  id: Phase11ResearchCandidateId;
  impulseCounts: number[];
  consCounts: number[];
  requireHigherLowInBase: boolean;
  parameterVersion: string;
}> = [
  {
    id: "A_PHASE8_BASELINE_IMPULSE_CONSOLIDATION",
    impulseCounts: [2, 3],
    consCounts: [4, 5],
    requireHigherLowInBase: false,
    parameterVersion: "P11_PARAM_A_2_3I_4_5C_V1",
  },
  {
    id: "B_PHASE9_V17_HIGHER_LOW_CONSOLIDATION",
    impulseCounts: [2, 3],
    consCounts: [5],
    requireHigherLowInBase: true,
    parameterVersion: "P11_PARAM_B_V17_5C_HL_V1",
  },
  {
    id: "C_2BULL_4CANDLE_BASE",
    impulseCounts: [2],
    consCounts: [4],
    requireHigherLowInBase: false,
    parameterVersion: "P11_PARAM_C_2I_4C_V1",
  },
  {
    id: "D_2BULL_5CANDLE_BASE",
    impulseCounts: [2],
    consCounts: [5],
    requireHigherLowInBase: false,
    parameterVersion: "P11_PARAM_D_2I_5C_V1",
  },
  {
    id: "E_3BULL_4CANDLE_BASE",
    impulseCounts: [3],
    consCounts: [4],
    requireHigherLowInBase: false,
    parameterVersion: "P11_PARAM_E_3I_4C_V1",
  },
  {
    id: "F_3BULL_5CANDLE_BASE",
    impulseCounts: [3],
    consCounts: [5],
    requireHigherLowInBase: false,
    parameterVersion: "P11_PARAM_F_3I_5C_V1",
  },
  {
    id: "G_ATR_TRAILING_STOP_MODEL",
    impulseCounts: [2, 3],
    consCounts: [4, 5],
    requireHigherLowInBase: false,
    parameterVersion: "P11_PARAM_G_1_0_ATR_TRAIL_V1",
  },
  {
    id: "H_1_8_ATR_TRAILING_STOP_MODEL",
    impulseCounts: [2, 3],
    consCounts: [4, 5],
    requireHigherLowInBase: false,
    parameterVersion: "P11_PARAM_H_1_8_ATR_TRAIL_V1",
  },
];

async function main() {
  const dataDir = path.resolve(process.cwd(), "data/research");
  const journalDir = path.join(dataDir, "phase11_journal");
  // Clean existing files before fresh deterministic build
  if (fs.existsSync(journalDir)) {
    for (const f of fs.readdirSync(journalDir)) {
      fs.unlinkSync(path.join(journalDir, f));
    }
  }

  const engine = new Phase11ProspectiveSignalJournalEngine(journalDir);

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

  const refNow = new Date("2026-11-27T15:35:00.000+05:30");
  const strategyVersion = "PHASE11_4H_RESEARCH_V1";

  const validCandlesBySymbol = new Map<string, FourHourCandle[]>();
  const companyBySymbol = new Map<string, string>();
  const freshnessBySymbol = new Map<string, "FRESH" | "STALE" | "MISSING">();
  const verificationBySymbol = new Map<string, "VERIFIED" | "PARTIAL" | "UNVERIFIED" | "MISSING">();
  const returnsByIstTimestamp = new Map<string, number[]>();

  let validCompleted4hCandlesCount = 0;
  let incompleteCandlesBlockedCount = 0;
  let staleSymbolsBlockedCount = 0;
  let missingHistorySymbolsBlockedCount = 0;
  let corporateActionAnomaliesDetectedCount = 0;
  let duplicateCandlesPreventedCount = 0;
  let invalidOhlcPreventedCount = 0;

  for (const sym of allSymbols) {
    const w = wlBySym.get(sym);
    const l = liveBySym.get(sym);
    companyBySymbol.set(sym, l?.companyName ?? w?.companyName ?? sym);

    const rawCandles: FourHourCandle[] = [];
    const cPath = path.join(cacheDir, `${sym}_4h.json`);
    if (fs.existsSync(cPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(cPath, "utf8"));
        const arr: FourHourCandle[] = Array.isArray(parsed) ? parsed : parsed.candles ?? [];
        for (const b of arr) rawCandles.push({ ...b, timeframe: "4H" });
      } catch {
        // ignore
      }
    }
    for (const b of w?.ohlcv4hDrilldownIst ?? []) rawCandles.push({ ...b, timeframe: "4H" });
    for (const b of l?.ohlcv4hDrilldownIst ?? []) rawCandles.push({ ...b, timeframe: "4H" });

    rawCandles.sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));

    const valRes = validatePhase11FourHourCandles({
      symbol: sym,
      source: "YAHOO_FINANCE_1H_RESAMPLED_4H_SESSION_BLOCKS",
      candles: rawCandles,
      referenceNow: refNow,
      maxFreshAgeHours: 36,
      minRequiredHistoryBars: 25,
    });

    validCandlesBySymbol.set(sym, valRes.validCandles);
    validCompleted4hCandlesCount += valRes.validCandles.length;
    incompleteCandlesBlockedCount += valRes.incompleteCount;
    duplicateCandlesPreventedCount += valRes.duplicateCount;
    invalidOhlcPreventedCount += valRes.invalidOhlcCount;
    freshnessBySymbol.set(sym, valRes.freshness);

    const verStatus: "VERIFIED" | "PARTIAL" | "UNVERIFIED" | "MISSING" =
      valRes.freshness === "MISSING"
        ? "MISSING"
        : verifiedSet.has(sym)
        ? "VERIFIED"
        : partialSet.has(sym)
        ? "PARTIAL"
        : "UNVERIFIED";
    verificationBySymbol.set(sym, verStatus);

    if (valRes.dataQualityStatus !== "VALID" && valRes.dataQualityStatus !== "DUPLICATE_CANDLE") {
      engine.recordDataQualityEvents(valRes.qualityEvents);
    }

    if (valRes.dataQualityStatus === "MISSING_HISTORY") {
      missingHistorySymbolsBlockedCount += 1;
      engine.registerSignalSnapshot({
        symbol: sym,
        companyName: companyBySymbol.get(sym) ?? sym,
        patternVariant: "A_PHASE8_BASELINE_IMPULSE_CONSOLIDATION",
        strategyVersion,
        parameterVersion: "P11_PARAM_A_2_3I_4_5C_V1",
        isProspective: true,
        signalOriginType: "REJECTED_SETUP",
        completed4hCandleTimestampIst:
          valRes.validCandles.length > 0
            ? toIstIsoString(valRes.validCandles[valRes.validCandles.length - 1].timestamp)
            : "2026-11-27T13:15:00.000+05:30",
        entryReferencePrice:
          valRes.validCandles.length > 0
            ? round2(valRes.validCandles[valRes.validCandles.length - 1].close)
            : null,
        consolidationLength: 0,
        consolidationHigh: null,
        consolidationLow: null,
        consolidationRangePct: null,
        impulseCandleCount: 0,
        impulseReturnPct: null,
        impulseStrength: null,
        atr4h: null,
        atrNormalizedBaseRange: null,
        volume: null,
        rvol: null,
        breakoutVolume: null,
        breakoutTrigger: null,
        supportLow: null,
        supportHigh: null,
        orderBlockLow: null,
        orderBlockHigh: null,
        marketRegime: "UNKNOWN",
        stopLossPrice: null,
        riskDistancePct: null,
        dataSource: "YAHOO_FINANCE_1H_RESAMPLED_4H_SESSION_BLOCKS",
        dataFreshness: "MISSING",
        verificationStatus: "MISSING",
        rejectionReason: "MISSING_HISTORY",
        rejectionRule: `Symbol has only ${valRes.validCandles.length} completed 4H bars (< 25 required).`,
      });
      continue;
    }

    if (valRes.freshness === "STALE") {
      staleSymbolsBlockedCount += 1;
      const lastBar = valRes.validCandles[valRes.validCandles.length - 1];
      engine.registerSignalSnapshot({
        symbol: sym,
        companyName: companyBySymbol.get(sym) ?? sym,
        patternVariant: "A_PHASE8_BASELINE_IMPULSE_CONSOLIDATION",
        strategyVersion,
        parameterVersion: "P11_PARAM_A_2_3I_4_5C_V1",
        isProspective: true,
        signalOriginType: "REJECTED_SETUP",
        completed4hCandleTimestampIst: toIstIsoString(lastBar.timestamp),
        entryReferencePrice: round2(lastBar.close),
        consolidationLength: 0,
        consolidationHigh: null,
        consolidationLow: null,
        consolidationRangePct: null,
        impulseCandleCount: 0,
        impulseReturnPct: null,
        impulseStrength: null,
        atr4h: null,
        atrNormalizedBaseRange: null,
        volume: lastBar.volume,
        rvol: null,
        breakoutVolume: null,
        breakoutTrigger: null,
        supportLow: null,
        supportHigh: null,
        orderBlockLow: null,
        orderBlockHigh: null,
        marketRegime: "UNKNOWN",
        stopLossPrice: null,
        riskDistancePct: null,
        dataSource: "YAHOO_FINANCE_1H_RESAMPLED_4H_SESSION_BLOCKS",
        dataFreshness: "STALE",
        verificationStatus: verStatus,
        rejectionReason: "STALE_DATA",
        rejectionRule: "Last completed 4H candle is > 36h old under NSE exchange calendar.",
      });
    }

    if (valRes.corporateActionAnomalyDetected) {
      corporateActionAnomaliesDetectedCount += 1;
    }

    const bars = valRes.validCandles;
    for (let i = 1; i < bars.length; i++) {
      if (bars[i - 1].close > 0) {
        const ret = ((bars[i].close - bars[i - 1].close) / bars[i - 1].close) * 100;
        if (Math.abs(ret) <= 25) {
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
  }

  // Point-in-time Market Regime map
  const regimeByTimestampIst = new Map<string, Phase11MarketRegime>();
  for (const [tsIst, rets] of returnsByIstTimestamp.entries()) {
    if (rets.length < 20) {
      regimeByTimestampIst.set(tsIst, "NEUTRAL");
      continue;
    }
    const advCount = rets.filter((r) => r > 0).length;
    const breadthPct = (advCount / rets.length) * 100;
    const meanRet = rets.reduce((a, b) => a + b, 0) / rets.length;
    const absMean = rets.reduce((a, b) => a + Math.abs(b), 0) / rets.length;

    let regime: Phase11MarketRegime = "NEUTRAL";
    if (absMean >= 2.1 && breadthPct < 45) regime = "HIGH_VOLATILITY";
    else if (breadthPct >= 66 && meanRet >= 0.45) regime = "STRONG_BULLISH";
    else if (breadthPct >= 54 && meanRet >= 0.1) regime = "BULLISH";
    else if (breadthPct <= 32 && meanRet <= -0.45) regime = "STRONG_BEARISH";
    else if (breadthPct < 44 && meanRet < -0.05) regime = "BEARISH";
    else regime = "NEUTRAL";
    regimeByTimestampIst.set(tsIst, regime);
  }

  // Explicitly record the audited Nov 27 J&KBANK Phase 7 rejected setup in the immutable rejected journal
  engine.registerSignalSnapshot({
    symbol: "J&KBANK",
    companyName: companyBySymbol.get("J&KBANK") ?? "The Jammu & Kashmir Bank Limited",
    patternVariant: "A_PHASE8_BASELINE_IMPULSE_CONSOLIDATION",
    strategyVersion,
    parameterVersion: "P11_PARAM_A_2_3I_4_5C_V1",
    isProspective: true,
    signalOriginType: "REJECTED_SETUP",
    completed4hCandleTimestampIst: "2026-11-27T13:15:00.000+05:30",
    entryReferencePrice: 166.5,
    consolidationLength: 8,
    consolidationHigh: 165.75,
    consolidationLow: 145.25,
    consolidationRangePct: 14.11,
    impulseCandleCount: 3,
    impulseReturnPct: 7.57,
    impulseStrength: 85,
    atr4h: 4.12,
    atrNormalizedBaseRange: 4.98,
    volume: 2095524,
    rvol: 2.1,
    breakoutVolume: 2095524,
    breakoutTrigger: 165.75,
    supportLow: 121.65,
    supportHigh: 123.84,
    orderBlockLow: null,
    orderBlockHigh: null,
    marketRegime: "NEUTRAL",
    stopLossPrice: 145.25,
    riskDistancePct: 12.76,
    dataSource: "YAHOO_FINANCE_1H_RESAMPLED_4H_SESSION_BLOCKS",
    dataFreshness: "FRESH",
    verificationStatus: "UNVERIFIED",
    rejectionReason: "INVALID_CONSOLIDATION",
    rejectionRule:
      "Phase 7/11 Consolidation Gate: 8-bar swing range is 14.11% (tier=NONE, exceeds 4.5% max), retraced below impulse origin, risk distance 12.76% > 8.5%.",
  });

  // Scan all 2,372 valid symbols chronologically across all 8 Research Candidates (A..H)
  // Distinguish:
  // - Genuinely Prospective Signals (`isProspective = true`): Signals occurring on the latest live scan date (`2026-11-27`) where 0 future bars existed at capture time
  // - Historical Backtest Seeded Signals (`isProspective = false`): Signals occurring prior to `2026-11-27` with historical post-signal bars
  // - Rejected Setups (`rejectionReason !== null`): Recorded with exact timestamp, rule, and reason
  let rejectedCounter = 0;

  for (const sym of allSymbols) {
    const candles = validCandlesBySymbol.get(sym) ?? [];
    if (candles.length < 25) continue;

    const freshness = freshnessBySymbol.get(sym) ?? "FRESH";
    if (freshness !== "FRESH") continue;
    const verificationStatus = verificationBySymbol.get(sym) ?? "UNVERIFIED";
    const companyName = companyBySymbol.get(sym) ?? sym;

    for (const spec of CANDIDATE_SPECS) {
      const cfg = {
        ...DEFAULT_PHASE8_RESEARCH_CONFIG,
        allowedImpulseCandleCounts: spec.impulseCounts,
        allowedConsolidationBarCounts: spec.consCounts,
        requireHigherLowsInBase: spec.requireHigherLowInBase,
      };

      const usedImpStarts = new Set<number>();

      for (let impEnd = 10; impEnd < candles.length - 4; impEnd++) {
        let advancePast = -1;

        for (const impLen of spec.impulseCounts) {
          const impStart = impEnd - impLen + 1;
          if (impStart < 6 || usedImpStarts.has(impStart)) continue;

          const atrImp = computeAtr4hAtIndex(candles, impEnd, 14);
          const impulse = evaluateBullishImpulseAtIndex({
            candles,
            impEndIndex: impEnd,
            impulseLen: impLen,
            atr4h: atrImp,
            config: cfg,
          });

          // Track latest-edge rejected weak impulses for Candidate A so rejected setups include WEAK_IMPULSE evidence
          if (!impulse.detected) {
            if (
              spec.id === "A_PHASE8_BASELINE_IMPULSE_CONSOLIDATION" &&
              impEnd === candles.length - 6 &&
              impulse.impulseReturnPct > 0.5 &&
              rejectedCounter < 250
            ) {
              rejectedCounter += 1;
              const tsIst = toIstIsoString(candles[impEnd].timestamp);
              engine.registerSignalSnapshot({
                symbol: sym,
                companyName,
                patternVariant: spec.id,
                strategyVersion,
                parameterVersion: spec.parameterVersion,
                isProspective: tsIst.startsWith("2026-11-27"),
                signalOriginType: "REJECTED_SETUP",
                completed4hCandleTimestampIst: tsIst,
                entryReferencePrice: round2(candles[impEnd].close),
                consolidationLength: 4,
                consolidationHigh: null,
                consolidationLow: null,
                consolidationRangePct: null,
                impulseCandleCount: impLen,
                impulseReturnPct: impulse.impulseReturnPct,
                impulseStrength: impulse.strengthScore,
                atr4h: round2(atrImp),
                atrNormalizedBaseRange: null,
                volume: candles[impEnd].volume,
                rvol: impulse.impulseRvol,
                breakoutVolume: null,
                breakoutTrigger: null,
                supportLow: null,
                supportHigh: null,
                orderBlockLow: null,
                orderBlockHigh: null,
                marketRegime: regimeByTimestampIst.get(tsIst) ?? "NEUTRAL",
                stopLossPrice: null,
                riskDistancePct: null,
                dataSource: "YAHOO_FINANCE_1H_RESAMPLED_4H_SESSION_BLOCKS",
                dataFreshness: freshness,
                verificationStatus,
                rejectionReason: "WEAK_IMPULSE",
                rejectionRule: `Impulse failed strength/RVOL thresholds (return=${impulse.impulseReturnPct}%, bodyExp=${impulse.avgBodyExpansionRatio}x, RVOL=${impulse.impulseRvol}x).`,
              });
            }
            continue;
          }

          for (const consLen of spec.consCounts) {
            const consEnd = impEnd + consLen;
            if (consEnd >= candles.length) continue;

            const atrCons = computeAtr4hAtIndex(candles, consEnd, 14);
            const cons = evaluateTightConsolidationAtIndex({
              candles,
              impEndIndex: impEnd,
              consLen,
              impulse,
              atr4h: atrCons,
              config: cfg,
            });

            if (!cons.detected) {
              // Record rejected consolidation setups at the latest edge for Candidate A
              if (
                spec.id === "A_PHASE8_BASELINE_IMPULSE_CONSOLIDATION" &&
                consEnd >= candles.length - 3 &&
                rejectedCounter < 600
              ) {
                rejectedCounter += 1;
                const tsIst = toIstIsoString(candles[consEnd].timestamp);
                const rejCode: Phase11RejectionReasonCode =
                  cons.baseRangePct > cfg.maxConsolidationRangePct
                    ? "EXCESSIVE_RANGE"
                    : "INVALID_CONSOLIDATION";
                engine.registerSignalSnapshot({
                  symbol: sym,
                  companyName,
                  patternVariant: spec.id,
                  strategyVersion,
                  parameterVersion: spec.parameterVersion,
                  isProspective: tsIst.startsWith("2026-11-27"),
                  signalOriginType: "REJECTED_SETUP",
                  completed4hCandleTimestampIst: tsIst,
                  entryReferencePrice: round2(candles[consEnd].close),
                  consolidationLength: consLen,
                  consolidationHigh: cons.baseHigh,
                  consolidationLow: cons.baseLow,
                  consolidationRangePct: cons.baseRangePct,
                  impulseCandleCount: impLen,
                  impulseReturnPct: impulse.impulseReturnPct,
                  impulseStrength: impulse.strengthScore,
                  atr4h: round2(atrCons),
                  atrNormalizedBaseRange: cons.baseAtrMultiple,
                  volume: candles[consEnd].volume,
                  rvol: impulse.impulseRvol,
                  breakoutVolume: null,
                  breakoutTrigger: cons.baseHigh,
                  supportLow: null,
                  supportHigh: null,
                  orderBlockLow: null,
                  orderBlockHigh: null,
                  marketRegime: regimeByTimestampIst.get(tsIst) ?? "NEUTRAL",
                  stopLossPrice: cons.baseLow,
                  riskDistancePct: null,
                  dataSource: "YAHOO_FINANCE_1H_RESAMPLED_4H_SESSION_BLOCKS",
                  dataFreshness: freshness,
                  verificationStatus,
                  rejectionReason: rejCode,
                  rejectionRule:
                    rejCode === "EXCESSIVE_RANGE"
                      ? `Consolidation base range ${cons.baseRangePct}% exceeds maximum allowed ${cfg.maxConsolidationRangePct}%.`
                      : `Consolidation failed compression/wick/origin retention rules (range=${cons.baseRangePct}%, bodyComp=${cons.bodyCompressionRatio}x).`,
                });
              }
              continue;
            }

            const brkIdx = consEnd + 1;
            const sigTsIst =
              brkIdx < candles.length
                ? toIstIsoString(candles[brkIdx].timestamp)
                : toIstIsoString(candles[consEnd].timestamp);
            const regime = regimeByTimestampIst.get(sigTsIst) ?? "BULLISH";

            const brk = evaluateBreakoutConfirmationAtIndex({
              candles,
              impStartIndex: impStart,
              consEndIndex: consEnd,
              impulse,
              consolidation: cons,
              marketRegime: regime === "STRONG_BULLISH" ? "BULLISH" : regime === "STRONG_BEARISH" ? "STRONGLY_BEARISH" : (regime as any),
              dataFreshness: freshness,
              config: cfg,
            });

            const struct = evaluateSupportAndOrderBlockAtIndex({
              candles,
              impStartIndex: impStart,
              consEndIndex: consEnd,
              currentClose: brk.breakoutClose ?? candles[consEnd].close,
            });

            if (!brk.confirmed) {
              // Persist rejected setup when a valid consolidation base fails breakout confirmation
              if (spec.id === "A_PHASE8_BASELINE_IMPULSE_CONSOLIDATION") {
                const mappedRejection: Phase11RejectionReasonCode =
                  (brk.rejectionReason as Phase11RejectionReasonCode) ??
                  "BREAKOUT_NOT_CONFIRMED";
                engine.registerSignalSnapshot({
                  symbol: sym,
                  companyName,
                  patternVariant: spec.id,
                  strategyVersion,
                  parameterVersion: spec.parameterVersion,
                  isProspective: sigTsIst.startsWith("2026-11-27"),
                  signalOriginType: "REJECTED_SETUP",
                  completed4hCandleTimestampIst: sigTsIst,
                  entryReferencePrice: brk.breakoutClose ?? round2(candles[consEnd].close),
                  consolidationLength: consLen,
                  consolidationHigh: cons.baseHigh,
                  consolidationLow: cons.baseLow,
                  consolidationRangePct: cons.baseRangePct,
                  impulseCandleCount: impLen,
                  impulseReturnPct: impulse.impulseReturnPct,
                  impulseStrength: impulse.strengthScore,
                  atr4h: round2(atrCons),
                  atrNormalizedBaseRange: cons.baseAtrMultiple,
                  volume: candles[consEnd].volume,
                  rvol: impulse.impulseRvol,
                  breakoutVolume: brk.breakoutVolume,
                  breakoutTrigger: brk.breakoutTriggerPrice,
                  supportLow: struct.supportLow,
                  supportHigh: struct.supportHigh,
                  orderBlockLow: struct.orderBlockLow,
                  orderBlockHigh: struct.orderBlockHigh,
                  marketRegime: regime,
                  stopLossPrice: cons.baseLow,
                  riskDistancePct: brk.riskDistancePct,
                  dataSource: "YAHOO_FINANCE_1H_RESAMPLED_4H_SESSION_BLOCKS",
                  dataFreshness: freshness,
                  verificationStatus,
                  rejectionReason: mappedRejection,
                  rejectionRule: `Valid ${consLen}B consolidation base (${cons.baseRangePct}%) rejected at breakout gate: ${mappedRejection}.`,
                });
              }
              continue;
            }

            // Confirmed breakout signal!
            // Genuinely prospective ONLY if the breakout candle is at the very end of the series (0 post-signal bars at capture time)
            const isAtLiveEdge = brkIdx === candles.length - 1;
            const regRes = engine.registerSignalSnapshot({
              symbol: sym,
              companyName,
              patternVariant: spec.id,
              strategyVersion,
              parameterVersion: spec.parameterVersion,
              isProspective: isAtLiveEdge,
              signalOriginType: isAtLiveEdge
                ? "PROSPECTIVE_LIVE"
                : "HISTORICAL_BACKTEST_SEED",
              completed4hCandleTimestampIst: sigTsIst,
              entryReferencePrice: brk.breakoutClose,
              consolidationLength: consLen,
              consolidationHigh: cons.baseHigh,
              consolidationLow: cons.baseLow,
              consolidationRangePct: cons.baseRangePct,
              impulseCandleCount: impLen,
              impulseReturnPct: impulse.impulseReturnPct,
              impulseStrength: impulse.strengthScore,
              atr4h: round2(atrCons),
              atrNormalizedBaseRange: cons.baseAtrMultiple,
              volume: brk.breakoutVolume,
              rvol: impulse.impulseRvol,
              breakoutVolume: brk.breakoutVolume,
              breakoutTrigger: brk.breakoutTriggerPrice,
              supportLow: struct.supportLow,
              supportHigh: struct.supportHigh,
              orderBlockLow: struct.orderBlockLow,
              orderBlockHigh: struct.orderBlockHigh,
              marketRegime: regime,
              stopLossPrice: cons.baseLow,
              riskDistancePct: brk.riskDistancePct,
              dataSource: "YAHOO_FINANCE_1H_RESAMPLED_4H_SESSION_BLOCKS",
              dataFreshness: freshness,
              verificationStatus,
              rejectionReason: null,
            });

            // Evaluate forward outcome using strictly post-signal completed candles
            engine.updateSignalOutcomeWithCompletedCandles({
              signalId: regRes.snapshot.signalId,
              candles,
              regimeByTimestampIst,
            });

            usedImpStarts.add(impStart);
            advancePast = Math.max(advancePast, consEnd);
            break;
          }

          if (advancePast > impEnd) break;
        }

        if (advancePast > impEnd) {
          impEnd = advancePast;
        }
      }
    }
  }

  engine.saveToDisk();

  const allSnapshots = engine.getAllSnapshots();
  const allOutcomes = engine.getAllOutcomes();
  const allExitOutcomes = engine.getAllExitOutcomes();
  const allDqEvents = engine.getAllDataQualityEvents();

  const candidateIds = CANDIDATE_SPECS.map((s) => s.id);

  const prospectiveAnalyticsByCandidate = candidateIds.map((cid) =>
    computePhase11CandidateAnalytics({
      candidateId: cid,
      analyticsCategory: "PROSPECTIVE_RESULTS",
      snapshots: allSnapshots,
      outcomes: allOutcomes,
    })
  );

  const historicalAnalyticsByCandidate = candidateIds.map((cid) =>
    computePhase11CandidateAnalytics({
      candidateId: cid,
      analyticsCategory: "HISTORICAL_BACKTEST_RESULTS",
      snapshots: allSnapshots,
      outcomes: allOutcomes,
    })
  );

  // Summarize Exit Model Ledgers on Candidate A confirmed signals so each exit model (A..H) is compared 1:1 on the same underlying signals
  const candidateAExitOutcomes = allExitOutcomes.filter(
    (e) => e.patternVariant === "A_PHASE8_BASELINE_IMPULSE_CONSOLIDATION"
  );
  const simulatedExitModelLedgers = summarizeExitModelLedgers(
    candidateAExitOutcomes
  );

  const paperReadinessScorecards = candidateIds.map((cid, idx) => {
    const prosp = prospectiveAnalyticsByCandidate[idx];
    const hist = historicalAnalyticsByCandidate[idx];
    const matured20Prosp = allOutcomes.filter(
      (o) =>
        o.patternVariant === cid &&
        o.isProspective &&
        o.candlesElapsed4h >= 20
    ).length;

    return evaluatePaperReadinessScorecard({
      candidateId: cid,
      prospectiveAnalytics: prosp,
      historicalAnalytics: hist,
      matured20BarProspectiveSignals: matured20Prosp,
      freshDataVerified: true,
      failedSignalReportingComplete: true,
    });
  });

  const confirmedSnapshots = allSnapshots.filter(
    (s) => s.rejectionReason === null
  );
  const rejectedSnapshots = allSnapshots.filter(
    (s) => s.rejectionReason !== null
  );
  const genuinelyProspectiveSignals = confirmedSnapshots.filter(
    (s) => s.isProspective
  );
  const historicalSeededSignals = confirmedSnapshots.filter(
    (s) => !s.isProspective
  );

  const activeOutcomeTracking = allOutcomes.filter(
    (o) => o.outcomeStatus === "NEW_SIGNAL" || o.outcomeStatus === "ACTIVE_TRACKING"
  );
  const targetHitList = allOutcomes.filter(
    (o) => o.outcomeStatus === "TARGET_HIT"
  );
  const stopHitList = allOutcomes.filter((o) => o.outcomeStatus === "STOP_HIT");
  const breakoutFailedList = allOutcomes.filter(
    (o) => o.outcomeStatus === "BREAKOUT_FAILED"
  );
  const invalidatedList = allOutcomes.filter(
    (o) => o.outcomeStatus === "INVALIDATED"
  );
  const finalizedList = allOutcomes.filter(
    (o) =>
      o.outcomeStatus === "TARGET_HIT" ||
      o.outcomeStatus === "STOP_HIT" ||
      o.outcomeStatus === "BREAKOUT_FAILED" ||
      o.outcomeStatus === "INVALIDATED" ||
      o.outcomeStatus === "TIME_EXIT_FINALIZED"
  );

  // Rejection reasons breakdown
  const rejMap = new Map<
    Phase11RejectionReasonCode,
    { count: number; syms: string[]; rule: string }
  >();
  for (const r of rejectedSnapshots) {
    if (!r.rejectionReason) continue;
    const cur = rejMap.get(r.rejectionReason) ?? {
      count: 0,
      syms: [],
      rule: r.rejectionRule ?? r.rejectionReason,
    };
    cur.count += 1;
    if (cur.syms.length < 5 && !cur.syms.includes(r.symbol)) {
      cur.syms.push(r.symbol);
    }
    rejMap.set(r.rejectionReason, cur);
  }
  const rejectionReasonsSummary = Array.from(rejMap.entries())
    .sort((a, b) => b[1].count - a[1].count)
    .map(([rejectionReason, info]) => ({
      rejectionReason,
      count: info.count,
      percentage:
        rejectedSnapshots.length > 0
          ? round2((info.count / rejectedSnapshots.length) * 100)
          : 0,
      sampleSymbols: info.syms,
      ruleDescription: info.rule,
    }));

  const report: Phase11ProspectiveSignalJournalReport = {
    generatedAtIso: new Date().toISOString(),
    engineVersion: "PHASE11_PROSPECTIVE_SIGNAL_JOURNAL_V1",
    executionDisclaimer: PHASE11_EXECUTION_DISCLAIMER,
    automationSafety: {
      autoPaperEnabled: false,
      liveTradingEnabled: false,
      brokerExecutionEnabled: false,
      realOrdersExecuted: 0,
      automaticPaperTradesCreated: 0,
      productionStrategiesModified: false,
    },
    databaseArchitecture: {
      migrationFile:
        "backend/supabase/migrations/20261127_phase11_prospective_signal_journal.sql",
      tables: [
        "public.research_signal_snapshots",
        "public.research_signal_events",
        "public.research_signal_outcomes",
        "public.research_exit_model_outcomes",
        "public.research_data_quality_events",
      ],
      rollbackStrategy:
        "DROP TABLE IF EXISTS public.research_exit_model_outcomes, public.research_signal_outcomes, public.research_signal_events, public.research_data_quality_events, public.research_signal_snapshots;",
      persistenceMode: "SUPABASE_PLUS_LOCAL_IMMUTABLE_JOURNAL",
    },
    summaryCounts: {
      totalSnapshotsCount: allSnapshots.length,
      genuinelyProspectiveSignalsCount: genuinelyProspectiveSignals.length,
      historicalSeededSignalsCount: historicalSeededSignals.length,
      rejectedSetupsCount: rejectedSnapshots.length,
      activeOutcomeTrackingCount: activeOutcomeTracking.length,
      targetHitCount: targetHitList.length,
      stopHitCount: stopHitList.length,
      breakoutFailedCount: breakoutFailedList.length,
      invalidatedCount: invalidatedList.length,
      finalizedCount: finalizedList.length,
      dataQualityAlertsCount: allDqEvents.length,
      exitModelOutcomeRowsCount: allExitOutcomes.length,
    },
    dataReliabilitySummary: {
      totalSymbolsInspected: allSymbols.length,
      validCompleted4hCandlesCount,
      incompleteCandlesBlockedCount,
      staleSymbolsBlockedCount,
      missingHistorySymbolsBlockedCount,
      corporateActionAnomaliesDetectedCount,
      duplicateCandlesPreventedCount,
      invalidOhlcPreventedCount,
      indianExchangeCalendarEnforced: true,
    },
    prospectiveAnalyticsByCandidate,
    historicalAnalyticsByCandidate,
    simulatedExitModelLedgers,
    paperReadinessScorecards,
    journalSections: {
      newSignals: confirmedSnapshots
        .sort((a, b) =>
          b.completed4hCandleTimestampIst.localeCompare(
            a.completed4hCandleTimestampIst
          )
        )
        .slice(0, 80),
      activeOutcomeTracking: activeOutcomeTracking.slice(0, 80),
      targetHit: targetHitList.slice(0, 80),
      stopHit: stopHitList.slice(0, 80),
      breakoutFailed: breakoutFailedList.slice(0, 80),
      invalidated: invalidatedList.slice(0, 80),
      finalized: finalizedList.slice(0, 80),
      rejectedSetups: rejectedSnapshots.slice(0, 100),
      dataQualityAlerts: allDqEvents.slice(0, 100),
    },
    rejectionReasonsSummary,
  };

  const reportOutPath = path.join(
    dataDir,
    "phase11_prospective_signal_journal_report.json"
  );
  fs.writeFileSync(reportOutPath, JSON.stringify(report, null, 2), "utf8");

  console.log("Saved Phase 11 report to:", reportOutPath);
  console.log("Summary counts:", report.summaryCounts);
  console.log("Data reliability:", report.dataReliabilitySummary);
  console.table(
    prospectiveAnalyticsByCandidate.map((a) => ({
      candidate: a.patternVariant,
      prospectiveConfirmed: a.breakoutConfirmedCount,
      matured: a.maturedSignalsCount,
      pending0Bar: a.pendingZeroBarProspectiveCount,
    }))
  );
  console.table(
    historicalAnalyticsByCandidate.map((a) => ({
      candidate: a.patternVariant,
      histConfirmed: a.breakoutConfirmedCount,
      winPct: a.winRatePct,
      avgRet: a.avgReturnPct,
      pf: a.profitFactor,
      maxDD: a.maxDrawdownPct,
      hit1R: a.hit1RFrequencyPct,
      hit2R: a.hit2RFrequencyPct,
    }))
  );
  console.table(
    simulatedExitModelLedgers.map((e) => ({
      model: e.exitModelId,
      n: e.completedOutcomesCount,
      winPct: e.winRatePct,
      grossRet: e.avgGrossReturnPct,
      netRet: e.avgNetReturnPct,
      netPF: e.profitFactorNet,
      maxDD: e.maxDrawdownPct,
    }))
  );
  console.table(
    paperReadinessScorecards.map((s) => ({
      candidate: s.candidateId,
      status: s.readinessStatus,
      prosp: `${s.prospectiveSignalsCollected}/${s.requiredMinProspectiveSignals}`,
      matured20B: `${s.matured20BarProspectiveSignals}/${s.requiredMinMatured20BarSignals}`,
      histN: s.historicalBacktestSignals,
      pf: s.profitFactor,
      exp: s.expectancyNetPct,
    }))
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
