import fs from "node:fs";
import path from "node:path";
import { paperPerformanceValidationEngine } from "./src/paper/PaperPerformanceValidationEngine";

const report = paperPerformanceValidationEngine.generateValidationReport(
  new Date().toISOString()
);

const outPath = path.resolve(
  process.cwd(),
  "data/research/phase18_paper_performance_validation_report.json"
);
fs.writeFileSync(outPath, JSON.stringify(report, null, 2), "utf8");

console.log("=== PHASE 18 PERFORMANCE VALIDATION SUMMARY ===");
console.log("Executive Verdict:", report.executiveVerdict);
console.log("Recommendation:", report.recommendation);
console.log(
  "Real Recorded Paper Trades (Closed/Open/Total):",
  report.realPaperPerformance.closedTradesCount,
  "/",
  report.realPaperPerformance.openTradesCount,
  "/",
  report.realPaperPerformance.totalTradesCount
);
console.log(
  "Strategy 03 Historical Seeded Benchmark (44 trades):",
  JSON.stringify(
    {
      closedTrades: report.historicalBenchmarkPerformance.closedTradesCount,
      winsGross: report.historicalBenchmarkPerformance.winningTradesGrossCount,
      lossesGross: report.historicalBenchmarkPerformance.losingTradesGrossCount,
      winsNet: report.historicalBenchmarkPerformance.winningTradesNetCount,
      lossesNet: report.historicalBenchmarkPerformance.losingTradesNetCount,
      winRateGrossPct: report.historicalBenchmarkPerformance.winRateGrossPct,
      winRateNetPct: report.historicalBenchmarkPerformance.winRateNetPct,
      grossProfitInr: report.historicalBenchmarkPerformance.grossProfitInr,
      grossLossInr: report.historicalBenchmarkPerformance.grossLossInr,
      grossNetPnlInr: report.historicalBenchmarkPerformance.grossNetPnlInr,
      estimatedTransactionCostsInr:
        report.historicalBenchmarkPerformance.estimatedTransactionCostsInr,
      estimatedSlippageAndSpreadInr:
        report.historicalBenchmarkPerformance.estimatedSlippageAndSpreadInr,
      totalEstimatedCostsInr:
        report.historicalBenchmarkPerformance.totalEstimatedCostsInr,
      netPnlAfterCostsInr:
        report.historicalBenchmarkPerformance.netPnlAfterCostsInr,
      profitFactorGross: report.historicalBenchmarkPerformance.profitFactorGross,
      profitFactorNet: report.historicalBenchmarkPerformance.profitFactorNet,
      expectancyGrossInr:
        report.historicalBenchmarkPerformance.expectancyGrossInr,
      expectancyNetInr: report.historicalBenchmarkPerformance.expectancyNetInr,
      averageRGross: report.historicalBenchmarkPerformance.averageRGross,
      averageRNet: report.historicalBenchmarkPerformance.averageRNet,
      maxDrawdownNetInr: report.historicalBenchmarkPerformance.maxDrawdownNetInr,
      maxDrawdownNetPct: report.historicalBenchmarkPerformance.maxDrawdownNetPct,
      avgWinNetInr:
        report.historicalBenchmarkPerformance.averageWinningTradeNetInr,
      avgLossNetInr:
        report.historicalBenchmarkPerformance.averageLosingTradeNetInr,
      largestWinNetInr:
        report.historicalBenchmarkPerformance.largestWinningTradeNetInr,
      largestLossNetInr:
        report.historicalBenchmarkPerformance.largestLosingTradeNetInr,
      avgHoldingHours:
        report.historicalBenchmarkPerformance.averageHoldingDurationHours,
      maxWinStreak:
        report.historicalBenchmarkPerformance.maxConsecutiveWinningStreak,
      maxLossStreak:
        report.historicalBenchmarkPerformance.maxConsecutiveLosingStreak,
      slHitPct: report.historicalBenchmarkPerformance.slHitPct,
      targetHitPct: report.historicalBenchmarkPerformance.targetHitPct,
    },
    null,
    2
  )
);
console.log(
  "Strategy-Wise Rows:",
  JSON.stringify(report.strategyWisePerformance, null, 2)
);
console.log(
  "Breakout Quality:",
  JSON.stringify(report.breakoutQuality, null, 2)
);
console.log(
  "Market Conditions:",
  JSON.stringify(report.marketConditionAnalysis, null, 2)
);
console.log(
  "Statistical Reliability:",
  JSON.stringify(report.statisticalReliability, null, 2)
);
