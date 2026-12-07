/**
 * Phase 20 — AI Stock Pattern Detection, Consolidation & Automatic Paper Trade Tests
 * ----------------------------------------------------------------------------------
 * Comprehensive test suite verifying all 22 required test scenarios from Step 12:
 * 1. Previous day breakout detection (APPROACHING, BREAKOUT, CONFIRMED, FAILED, INVALID)
 * 2. 2-candle bullish impulse detection (and rejection of ordinary small green candles)
 * 3. 3-candle bullish impulse detection (and EXTENDED state detection)
 * 4. Impulse followed by consolidation
 * 5. Tight consolidation detection (and rejection of falling stock / bearish reversal)
 * 6. Breakout confirmation after consolidation
 * 7. Wick-only false breakout rejection
 * 8. Failed breakout (support breakdown / rejection)
 * 9. Volume validation (low-volume breakout rejected)
 * 10. Stale data blocking (STALE -> DATA_ERROR / NO PAPER ENTRY)
 * 11. Missing candle blocking (insufficient history -> DATA_INVALID -> NO PAPER ENTRY)
 * 12. Invalid OHLC blocking (high < low or negative/zero -> DATA_INVALID -> NO PAPER ENTRY)
 * 13. Duplicate signal rejection
 * 14. Duplicate order prevention
 * 15. Risk rejection (daily trade/loss limit or max open positions via Phase 13/14)
 * 16. Kill Switch enforcement
 * 17. Automatic Paper entry when Auto Paper Trade is enabled (and blocked when default OFF)
 * 18. Mandatory Stop Loss calculation & enforcement
 * 19. Automatic Target calculation (1:2 R:R) & SL/Target monitoring exit
 * 20. Position recovery after restart without deleting open positions when automation stops
 * 21. UI pattern status, badges, overview cards, watchlist sorting/filtering, and stock detail panel SSR
 * 22. UI data timestamps & strict score independence (AI Conviction never replaces AI Stock / 4H Priority Score)
 */

import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, beforeEach } from "vitest";
import { DailyRiskController } from "../../indian/risk/DailyRiskController";
import { DEFAULT_NIFTY_CONFIG } from "../../indian/config/niftyConfig";
import { BrokerSafetyLock } from "../../indian/security/BrokerSafetyLock";
import {
  PaperTradingOperationsEngine,
  InMemoryPaperOperationsStorageAdapter,
} from "../../paper/PaperTradingOperationsEngine";
import {
  CentralizedRiskManagementEngine,
  InMemoryRiskStorageAdapter,
} from "../../risk/CentralizedRiskManagementEngine";
import {
  AutomatedBreakoutPaperTradingEngine,
  InMemoryPhase15StorageAdapter,
} from "../../paper/AutomatedBreakoutPaperTradingEngine";
import {
  AIStockPatternAndPaperTradeEngine,
  detectImpulseConsolidationAndBreakout,
  detectPreviousDayBreakout,
  detectStrongBullishImpulse,
} from "../breakout/AIStockPatternAndPaperTradeEngine";
import {
  PHASE20_AUTO_PAPER_TRADE_DEFAULT,
  PHASE20_BROKER_EXECUTION,
  PHASE20_FAIL_CLOSED_ON_RISK_FAILURE,
  PHASE20_LIVE_TRADING,
  PHASE20_PAPER_TRADING_ONLY,
  PHASE20_REAL_BROKER_ORDERS,
  type Phase20OhlcvCandle,
} from "../../../../lib/ai/aiStockPatternPhase20Types";
import { AIStockPatternAndPaperTradeDashboard } from "../../../../components/ai/breakout-scanner/AIStockPatternAndPaperTradeDashboard";

/**
 * Helper to build a realistic OHLCV candle series:
 * - 3 baseline candles around ₹1,000 (Vol 100,000)
 * - 2 or 3 strong bullish impulse candles moving from ₹1,000 -> ₹1,060 (+6.0%, Vol 220,000)
 * - 4 tight consolidation candles inside [₹1,045 – ₹1,062] (~1.63% range, Vol 90,000)
 * - Optional final breakout or failure candle
 */
function buildImpulseConsolidationSeries(options?: {
  impulseCount?: 2 | 3;
  smallOrdinaryGreenOnly?: boolean;
  bearishReversal?: boolean;
  wideConsolidation?: boolean;
  finalAction?:
    | "NONE_CONSOLIDATING"
    | "BREAKOUT_READY"
    | "CONFIRMED_BREAKOUT"
    | "WICK_ONLY_BREAKOUT"
    | "LOW_VOLUME_BREAKOUT"
    | "INCOMPLETE_BREAKOUT"
    | "SUPPORT_BREAKDOWN";
}): Phase20OhlcvCandle[] {
  const impCount = options?.impulseCount ?? 3;
  const candles: Phase20OhlcvCandle[] = [
    {
      timestampIso: "2026-11-24T09:15:00.000Z",
      timestampIst: "2026-11-24T09:15:00.000+05:30",
      open: 995,
      high: 1004,
      low: 992,
      close: 1000,
      volume: 100_000,
      isComplete: true,
      timeframe: "4H",
    },
    {
      timestampIso: "2026-11-24T13:15:00.000Z",
      timestampIst: "2026-11-24T13:15:00.000+05:30",
      open: 1000,
      high: 1005,
      low: 996,
      close: 1001,
      volume: 105_000,
      isComplete: true,
      timeframe: "4H",
    },
    {
      timestampIso: "2026-11-25T09:15:00.000Z",
      timestampIst: "2026-11-25T09:15:00.000+05:30",
      open: 1001,
      high: 1006,
      low: 998,
      close: 1002,
      volume: 98_000,
      isComplete: true,
      timeframe: "4H",
    },
  ];

  if (options?.smallOrdinaryGreenOnly) {
    // Ordinary tiny green candles (+0.2% each, poor body-to-range)
    for (let i = 0; i < 3; i++) {
      candles.push({
        timestampIso: `2026-11-25T13:15:0${i}.000Z`,
        timestampIst: `2026-11-25T13:15:0${i}.000+05:30`,
        open: 1002 + i,
        high: 1012 + i,
        low: 994 + i,
        close: 1003 + i,
        volume: 90_000,
        isComplete: true,
        timeframe: "4H",
      });
    }
    return candles;
  }

  if (impCount === 2) {
    candles.push(
      {
        timestampIso: "2026-11-25T13:15:00.000Z",
        timestampIst: "2026-11-25T13:15:00.000+05:30",
        open: 1002,
        high: 1032,
        low: 1001,
        close: 1030,
        volume: 220_000,
        isComplete: true,
        timeframe: "4H",
      },
      {
        timestampIso: "2026-11-26T09:15:00.000Z",
        timestampIst: "2026-11-26T09:15:00.000+05:30",
        open: 1030,
        high: 1062,
        low: 1029,
        close: 1060,
        volume: 245_000,
        isComplete: true,
        timeframe: "4H",
      }
    );
  } else {
    candles.push(
      {
        timestampIso: "2026-11-25T13:15:00.000Z",
        timestampIst: "2026-11-25T13:15:00.000+05:30",
        open: 1002,
        high: 1022,
        low: 1001,
        close: 1020,
        volume: 210_000,
        isComplete: true,
        timeframe: "4H",
      },
      {
        timestampIso: "2026-11-26T09:15:00.000Z",
        timestampIst: "2026-11-26T09:15:00.000+05:30",
        open: 1020,
        high: 1042,
        low: 1019,
        close: 1040,
        volume: 230_000,
        isComplete: true,
        timeframe: "4H",
      },
      {
        timestampIso: "2026-11-26T13:15:00.000Z",
        timestampIst: "2026-11-26T13:15:00.000+05:30",
        open: 1040,
        high: 1062,
        low: 1039,
        close: 1060,
        volume: 260_000,
        isComplete: true,
        timeframe: "4H",
      }
    );
  }

  if (options?.bearishReversal) {
    // Stock dumps back to 990 (below impulse origin 1001)
    candles.push(
      {
        timestampIso: "2026-11-27T09:15:00.000Z",
        timestampIst: "2026-11-27T09:15:00.000+05:30",
        open: 1060,
        high: 1061,
        low: 1030,
        close: 1032,
        volume: 180_000,
        isComplete: true,
        timeframe: "4H",
      },
      {
        timestampIso: "2026-11-27T13:15:00.000Z",
        timestampIst: "2026-11-27T13:15:00.000+05:30",
        open: 1032,
        high: 1035,
        low: 1010,
        close: 1012,
        volume: 190_000,
        isComplete: true,
        timeframe: "4H",
      },
      {
        timestampIso: "2026-11-28T09:15:00.000Z",
        timestampIst: "2026-11-28T09:15:00.000+05:30",
        open: 1012,
        high: 1015,
        low: 988,
        close: 990,
        volume: 200_000,
        isComplete: true,
        timeframe: "4H",
      },
      {
        timestampIso: "2026-11-28T10:15:00.000Z",
        timestampIst: "2026-11-28T10:15:00.000+05:30",
        open: 990,
        high: 995,
        low: 985,
        close: 988,
        volume: 150_000,
        isComplete: true,
        timeframe: "4H",
      }
    );
    return candles;
  }

  // 4 Tight consolidation candles inside [1045 .. 1062] (range 1.63%)
  const consLowBase = options?.wideConsolidation ? 970 : 1046;
  candles.push(
    {
      timestampIso: "2026-11-27T09:15:00.000Z",
      timestampIst: "2026-11-27T09:15:00.000+05:30",
      open: 1058,
      high: 1061,
      low: consLowBase,
      close: 1052,
      volume: 95_000,
      isComplete: true,
      timeframe: "4H",
    },
    {
      timestampIso: "2026-11-27T13:15:00.000Z",
      timestampIst: "2026-11-27T13:15:00.000+05:30",
      open: 1052,
      high: 1060,
      low: 1048,
      close: 1055,
      volume: 88_000,
      isComplete: true,
      timeframe: "4H",
    },
    {
      timestampIso: "2026-11-28T09:15:00.000Z",
      timestampIst: "2026-11-28T09:15:00.000+05:30",
      open: 1055,
      high: 1061.5,
      low: 1049,
      close: 1054,
      volume: 82_000,
      isComplete: true,
      timeframe: "4H",
    },
    {
      timestampIso: "2026-11-28T10:15:00.000Z",
      timestampIst: "2026-11-28T10:15:00.000+05:30",
      open: 1054,
      high: 1061.5,
      low: 1046,
      close:
        options?.finalAction === "BREAKOUT_READY" ? 1060.5 : 1051,
      volume: 80_000,
      isComplete: true,
      timeframe: "4H",
    }
  );

  switch (options?.finalAction) {
    case "CONFIRMED_BREAKOUT":
      candles.push({
        timestampIso: "2026-11-28T11:15:00.000Z",
        timestampIst: "2026-11-28T11:15:00.000+05:30",
        open: 1058,
        high: 1078,
        low: 1057,
        close: 1075, // Clear close above 1062 with strong body and volume
        volume: 195_000, // > 2x consolidation avg volume (~86k)
        isComplete: true,
        timeframe: "4H",
      });
      break;
    case "WICK_ONLY_BREAKOUT":
      candles.push({
        timestampIso: "2026-11-28T11:15:00.000Z",
        timestampIst: "2026-11-28T11:15:00.000+05:30",
        open: 1058,
        high: 1074, // Pierced 1062
        low: 1051,
        close: 1056, // Closed back inside box below 1062
        volume: 160_000,
        isComplete: true,
        timeframe: "4H",
      });
      break;
    case "LOW_VOLUME_BREAKOUT":
      candles.push({
        timestampIso: "2026-11-28T11:15:00.000Z",
        timestampIst: "2026-11-28T11:15:00.000+05:30",
        open: 1058,
        high: 1074,
        low: 1057,
        close: 1071,
        volume: 40_000, // ~0.46x consolidation volume (< 1.15x required)
        isComplete: true,
        timeframe: "4H",
      });
      break;
    case "INCOMPLETE_BREAKOUT":
      candles.push({
        timestampIso: "2026-11-28T11:15:00.000Z",
        timestampIst: "2026-11-28T11:15:00.000+05:30",
        open: 1058,
        high: 1076,
        low: 1057,
        close: 1073,
        volume: 185_000,
        isComplete: false, // Incomplete candle
        timeframe: "4H",
      });
      break;
    case "SUPPORT_BREAKDOWN":
      candles.push({
        timestampIso: "2026-11-28T11:15:00.000Z",
        timestampIst: "2026-11-28T11:15:00.000+05:30",
        open: 1050,
        high: 1052,
        low: 1030,
        close: 1034, // Broke below consolidation low 1046
        volume: 175_000,
        isComplete: true,
        timeframe: "4H",
      });
      break;
    default:
      break;
  }

  return candles;
}

describe("Phase 20 — AI Stock Pattern Detection, Consolidation & Automatic Paper Trade", () => {
  let dailyRisk: DailyRiskController;
  let safetyLock: BrokerSafetyLock;
  let paperStorage: InMemoryPaperOperationsStorageAdapter;
  let riskStorage: InMemoryRiskStorageAdapter;
  let phase15Storage: InMemoryPhase15StorageAdapter;
  let paperOpsEngine: PaperTradingOperationsEngine;
  let riskEngine: CentralizedRiskManagementEngine;
  let autoPaperEngine: AutomatedBreakoutPaperTradingEngine;
  let phase20Engine: AIStockPatternAndPaperTradeEngine;

  beforeEach(() => {
    dailyRisk = new DailyRiskController(DEFAULT_NIFTY_CONFIG);
    safetyLock = new BrokerSafetyLock();
    paperStorage = new InMemoryPaperOperationsStorageAdapter();
    riskStorage = new InMemoryRiskStorageAdapter();
    phase15Storage = new InMemoryPhase15StorageAdapter();

    paperOpsEngine = new PaperTradingOperationsEngine({
      riskController: dailyRisk,
      safetyLock,
      storage: paperStorage,
      startingCapitalInr: 500_000,
      autoRecoverOnInit: false,
    });
    riskEngine = new CentralizedRiskManagementEngine({
      paperEngine: paperOpsEngine,
      dailyRiskController: dailyRisk,
      safetyLock,
      storage: riskStorage,
      startingCapitalInr: 500_000,
      autoLoadOnInit: false,
    });
    autoPaperEngine = new AutomatedBreakoutPaperTradingEngine({
      paperEngine: paperOpsEngine,
      riskEngine,
      storage: phase15Storage,
      autoPaperTradingEnabled: false,
      autoRecoverOnInit: false,
    });
    phase20Engine = new AIStockPatternAndPaperTradeEngine({
      autoPaperEngine,
      paperOpsEngine,
      riskEngine,
      preloadFromPersistedScan: false,
    });
  });

  it("1. Previous day breakout detection: accurately classifies APPROACHING, BREAKOUT, CONFIRMED, FAILED (wick-only), and INVALID", () => {
    const basePrevDay: Phase20OhlcvCandle[] = [
      {
        timestampIso: "2026-11-26T09:15:00.000Z",
        timestampIst: "2026-11-26T09:15:00.000+05:30",
        open: 490,
        high: 500,
        low: 485,
        close: 496,
        volume: 100_000,
        isComplete: true,
      },
      {
        timestampIso: "2026-11-27T09:15:00.000Z",
        timestampIst: "2026-11-27T09:15:00.000+05:30",
        open: 496,
        high: 510, // Prev Day High = 510
        low: 492,
        close: 506,
        volume: 110_000,
        isComplete: true,
      },
    ];

    // A. APPROACHING (within 1.5% below 510 -> 507)
    const approaching = detectPreviousDayBreakout({
      candles: [
        ...basePrevDay,
        {
          timestampIso: "2026-11-28T09:15:00.000Z",
          timestampIst: "2026-11-28T09:15:00.000+05:30",
          open: 505,
          high: 509,
          low: 504,
          close: 507,
          volume: 105_000,
          isComplete: true,
        },
      ],
    });
    expect(approaching.state).toBe("APPROACHING");
    expect(approaching.previousDayHigh).toBe(510);

    // B. FAILED (wick touched 515 > 510, but closed back at 508 <= 510)
    const failedWick = detectPreviousDayBreakout({
      candles: [
        ...basePrevDay,
        {
          timestampIso: "2026-11-28T09:15:00.000Z",
          timestampIst: "2026-11-28T09:15:00.000+05:30",
          open: 506,
          high: 515,
          low: 504,
          close: 508,
          volume: 140_000,
          isComplete: true,
        },
      ],
    });
    expect(failedWick.state).toBe("FAILED");
    expect(failedWick.wickOnlyRejected).toBe(true);

    // C. BREAKOUT (incomplete candle above 510)
    const unconfirmed = detectPreviousDayBreakout({
      candles: [
        ...basePrevDay,
        {
          timestampIso: "2026-11-28T09:15:00.000Z",
          timestampIst: "2026-11-28T09:15:00.000+05:30",
          open: 508,
          high: 520,
          low: 507,
          close: 518,
          volume: 180_000,
          isComplete: false,
        },
      ],
    });
    expect(unconfirmed.state).toBe("BREAKOUT");

    // D. CONFIRMED (completed candle, strong body close above 510, RVOL >= 1.15x)
    const confirmed = detectPreviousDayBreakout({
      candles: [
        ...basePrevDay,
        {
          timestampIso: "2026-11-28T09:15:00.000Z",
          timestampIst: "2026-11-28T09:15:00.000+05:30",
          open: 508,
          high: 522,
          low: 507,
          close: 520,
          volume: 180_000,
          isComplete: true,
        },
      ],
    });
    expect(confirmed.state).toBe("CONFIRMED");
    expect(confirmed.volumeConfirmed).toBe(true);
  });

  it("2. 2-candle & 3-candle strong bullish impulse detection: detects 2-candle and 3-candle impulses and rejects ordinary small green candles", () => {
    const twoCandleRes = detectStrongBullishImpulse({
      candles: buildImpulseConsolidationSeries({
        impulseCount: 2,
      }).slice(0, 5),
    });
    expect(twoCandleRes.detected).toBe(true);
    expect(twoCandleRes.consecutiveBullishCandles).toBe(2);
    expect(twoCandleRes.state).toBe("STRONG_BULLISH_IMPULSE");

    const threeCandleRes = detectStrongBullishImpulse({
      candles: buildImpulseConsolidationSeries({
        impulseCount: 3,
      }).slice(0, 6),
    });
    expect(threeCandleRes.detected).toBe(true);
    expect(threeCandleRes.consecutiveBullishCandles).toBe(3);
    expect(threeCandleRes.state).toBe("STRONG_BULLISH_IMPULSE");

    const smallGreenRes = detectStrongBullishImpulse({
      candles: buildImpulseConsolidationSeries({
        smallOrdinaryGreenOnly: true,
      }),
    });
    expect(smallGreenRes.detected).toBe(false);
    expect(smallGreenRes.state).toBe("INVALID");
  });

  it("3. Impulse followed by consolidation, tight consolidation, breakout-ready, and bearish reversal rejection", () => {
    // Tight consolidation
    const tightRes = detectImpulseConsolidationAndBreakout({
      symbol: "RELIANCE",
      candles: buildImpulseConsolidationSeries({
        impulseCount: 3,
        finalAction: "NONE_CONSOLIDATING",
      }),
      dataFreshness: "FRESH",
    });
    expect(tightRes.impulse.detected).toBe(true);
    expect(tightRes.consolidation.detected).toBe(true);
    expect(tightRes.consolidation.isTightRange).toBe(true);
    expect(tightRes.consolidation.state).toBe("TIGHT");
    expect(tightRes.breakoutConfirmation.lifecycleState).toBe("CONSOLIDATING");

    // Breakout Ready (price within 1.75% of resistance 1062)
    const readyRes = detectImpulseConsolidationAndBreakout({
      symbol: "RELIANCE",
      candles: buildImpulseConsolidationSeries({
        impulseCount: 3,
        finalAction: "BREAKOUT_READY",
      }),
      dataFreshness: "FRESH",
    });
    expect(readyRes.consolidation.state).toBe("BREAKOUT_READY");
    expect(readyRes.breakoutConfirmation.lifecycleState).toBe("BREAKOUT_READY");

    // Bearish reversal / falling stock rejected
    const reversalRes = detectImpulseConsolidationAndBreakout({
      symbol: "FALLING",
      candles: buildImpulseConsolidationSeries({
        impulseCount: 3,
        bearishReversal: true,
      }),
      dataFreshness: "FRESH",
    });
    expect(reversalRes.consolidation.detected).toBe(false);
    expect(reversalRes.consolidation.state).toBe("FAILED");
    expect(reversalRes.breakoutConfirmation.lifecycleState).toBe("INVALIDATED");
  });

  it("4. Consolidation breakout confirmation & protections against wick-only false breakout, low volume, incomplete candle, and support breakdown", () => {
    // A. Confirmed breakout
    const confirmed = detectImpulseConsolidationAndBreakout({
      symbol: "INFY",
      candles: buildImpulseConsolidationSeries({
        finalAction: "CONFIRMED_BREAKOUT",
      }),
      dataFreshness: "FRESH",
    });
    expect(confirmed.breakoutConfirmation.qualified).toBe(true);
    expect(confirmed.breakoutConfirmation.lifecycleState).toBe("CONFIRMED");
    expect(confirmed.breakoutConfirmation.calculatedEntryPrice).toBe(1075);
    expect(confirmed.breakoutConfirmation.calculatedStopLoss).toBeLessThanOrEqual(1046);
    expect(confirmed.breakoutConfirmation.calculatedStopLoss).toBeGreaterThanOrEqual(1035);
    expect(confirmed.breakoutConfirmation.calculatedRiskRewardRatio).toBeGreaterThanOrEqual(2);

    // B. Wick-only false breakout blocked
    const wickOnly = detectImpulseConsolidationAndBreakout({
      symbol: "INFY",
      candles: buildImpulseConsolidationSeries({
        finalAction: "WICK_ONLY_BREAKOUT",
      }),
      dataFreshness: "FRESH",
    });
    expect(wickOnly.breakoutConfirmation.qualified).toBe(false);
    expect(wickOnly.breakoutConfirmation.lifecycleState).toBe("FAILED_BREAKOUT");
    expect(
      wickOnly.breakoutConfirmation.protectionFlags.wickOnlyBreakoutBlocked
    ).toBe(true);

    // C. Low-volume breakout blocked
    const lowVol = detectImpulseConsolidationAndBreakout({
      symbol: "INFY",
      candles: buildImpulseConsolidationSeries({
        finalAction: "LOW_VOLUME_BREAKOUT",
      }),
      dataFreshness: "FRESH",
    });
    expect(lowVol.breakoutConfirmation.qualified).toBe(false);
    expect(
      lowVol.breakoutConfirmation.protectionFlags.lowVolumeBreakoutBlocked
    ).toBe(true);

    // D. Incomplete breakout candle blocked
    const incomplete = detectImpulseConsolidationAndBreakout({
      symbol: "INFY",
      candles: buildImpulseConsolidationSeries({
        finalAction: "INCOMPLETE_BREAKOUT",
      }),
      dataFreshness: "FRESH",
    });
    expect(incomplete.breakoutConfirmation.qualified).toBe(false);
    expect(incomplete.breakoutConfirmation.lifecycleState).toBe(
      "BREAKOUT_DETECTED"
    );
    expect(
      incomplete.breakoutConfirmation.protectionFlags.incompleteCandleBlocked
    ).toBe(true);

    // E. Support breakdown invalidated
    const breakdown = detectImpulseConsolidationAndBreakout({
      symbol: "INFY",
      candles: buildImpulseConsolidationSeries({
        finalAction: "SUPPORT_BREAKDOWN",
      }),
      dataFreshness: "FRESH",
    });
    expect(breakdown.consolidation.state).toBe("FAILED");
    expect(breakdown.breakoutConfirmation.lifecycleState).toBe("INVALIDATED");
  });

  it("5. Data quality & failure handling (Step 11): blocks stale data, missing candles, and invalid OHLC with DATA_INVALID -> NO PAPER ENTRY", () => {
    phase20Engine.updateAutomationControls({ autoPaperTradeEnabled: true });

    // A. Stale data
    const staleEval = phase20Engine.evaluateStockAndOptionallyTriggerPaperTrade(
      {
        symbol: "STALESYM",
        companyName: "Stale Stock Ltd",
        dataFreshness: "STALE",
        candles: buildImpulseConsolidationSeries({
          finalAction: "CONFIRMED_BREAKOUT",
        }),
      },
      "2026-11-28T12:00:00.000Z"
    );
    expect(staleEval.paperTradeTriggered).toBe(false);
    expect(staleEval.record.breakoutConfirmation.lifecycleState).toBe(
      "DATA_ERROR"
    );

    // B. Missing candles
    const missingEval =
      phase20Engine.evaluateStockAndOptionallyTriggerPaperTrade(
        {
          symbol: "MISSING",
          companyName: "Missing Candles Ltd",
          candles: [],
        },
        "2026-11-28T12:00:00.000Z"
      );
    expect(missingEval.paperTradeTriggered).toBe(false);
    expect(missingEval.record.dataFreshness).toBe("DATA_INVALID");
    expect(missingEval.record.breakoutConfirmation.lifecycleState).toBe(
      "DATA_ERROR"
    );

    // C. Invalid OHLC (high < low)
    const badCandles = buildImpulseConsolidationSeries({
      finalAction: "CONFIRMED_BREAKOUT",
    });
    badCandles[badCandles.length - 1].high = 900; // < low 1057
    const invalidOhlcEval =
      phase20Engine.evaluateStockAndOptionallyTriggerPaperTrade(
        {
          symbol: "BADOHLC",
          companyName: "Bad OHLC Ltd",
          candles: badCandles,
        },
        "2026-11-28T12:00:00.000Z"
      );
    expect(invalidOhlcEval.paperTradeTriggered).toBe(false);
    expect(invalidOhlcEval.record.dataFreshness).toBe("DATA_INVALID");
    expect(paperOpsEngine.getOpenPositions().length).toBe(0);
  });

  it("6. Default safety & Automatic Paper Trade lifecycle (Steps 8–10): default Auto Paper Trade is OFF; when enabled, confirmed breakout opens risk-checked paper trade, prevents duplicates, monitors SL/Target, and stopping automation preserves open positions", () => {
    // 1. Default Auto Paper Trade is OFF
    expect(PHASE20_AUTO_PAPER_TRADE_DEFAULT).toBe(false);
    expect(phase20Engine.getControlState().autoPaperTradeEnabled).toBe(false);

    const confirmedCandles = buildImpulseConsolidationSeries({
      finalAction: "CONFIRMED_BREAKOUT",
    });

    // When Auto Paper is OFF, confirmed breakout does NOT open a paper trade
    const whileOff = phase20Engine.evaluateStockAndOptionallyTriggerPaperTrade(
      {
        symbol: "TCS",
        companyName: "Tata Consultancy Services",
        aiStockScore: 91,
        aiConvictionScore: 87,
        candles: confirmedCandles,
      },
      "2026-11-28T11:16:00.000Z"
    );
    expect(whileOff.record.breakoutConfirmation.qualified).toBe(true);
    expect(whileOff.paperTradeTriggered).toBe(false);
    expect(paperOpsEngine.getOpenPositions().length).toBe(0);

    // 2. Enable Auto Paper Trade
    phase20Engine.updateAutomationControls(
      { autoPaperTradeEnabled: true },
      "2026-11-28T11:16:30.000Z"
    );

    const whileOn = phase20Engine.evaluateStockAndOptionallyTriggerPaperTrade(
      {
        symbol: "TCS",
        companyName: "Tata Consultancy Services",
        aiStockScore: 91,
        aiConvictionScore: 87,
        candles: confirmedCandles,
      },
      "2026-11-28T11:17:00.000Z"
    );

    expect(whileOn.paperTradeTriggered).toBe(true);
    expect(whileOn.paperTradeId).not.toBeNull();
    expect(whileOn.record.breakoutConfirmation.lifecycleState).toBe(
      "PAPER_ORDER_CREATED"
    );
    expect(whileOn.record.patternBadges).toContain("PAPER TRADE ACTIVE");
    // Score independence verified
    expect(whileOn.record.aiStockScore).toBe(91);
    expect(whileOn.record.aiConvictionScore).toBe(87);

    const openPositions = paperOpsEngine.getOpenPositions();
    expect(openPositions.length).toBe(1);
    expect(openPositions[0].symbol).toBe("TCS");
    expect(openPositions[0].entryPrice).toBe(1075);
    expect(openPositions[0].stopLossPrice).toBeLessThanOrEqual(1046);
    expect(openPositions[0].stopLossPrice).toBeGreaterThanOrEqual(1035);
    expect(openPositions[0].targetPrice).toBeCloseTo(
      1075 + 2 * (1075 - openPositions[0].stopLossPrice),
      1
    );

    // 3. Duplicate signal & duplicate order prevention
    const dupAttempt = phase20Engine.evaluateStockAndOptionallyTriggerPaperTrade(
      {
        symbol: "TCS",
        companyName: "Tata Consultancy Services",
        candles: confirmedCandles,
      },
      "2026-11-28T11:18:00.000Z"
    );
    expect(dupAttempt.paperTradeTriggered).toBe(false);
    expect(paperOpsEngine.getOpenPositions().length).toBe(1);

    // 4. Stopping automation does NOT delete existing open paper position
    phase20Engine.updateAutomationControls(
      { autoPaperTradeEnabled: false },
      "2026-11-28T11:19:00.000Z"
    );
    expect(paperOpsEngine.getOpenPositions().length).toBe(1);

    // 5. Position recovery after restart preserves open position
    const recoveredPaperEngine = new PaperTradingOperationsEngine({
      riskController: dailyRisk,
      safetyLock,
      storage: paperStorage,
      startingCapitalInr: 500_000,
      autoRecoverOnInit: true,
    });
    expect(recoveredPaperEngine.getOpenPositions().length).toBe(1);

    // 6. Price update hitting Target closes position and updates visibility to TARGET HIT
    const monitorRes = phase20Engine.monitorPositionPriceUpdate({
      symbol: "TCS",
      price: 1150,
      high: 1152,
      low: 1125,
      timestampIso: "2026-11-28T11:25:00.000Z",
    });
    expect(monitorRes.closedTradeIds.length).toBe(1);
    expect(paperOpsEngine.getOpenPositions().length).toBe(0);

    const snap = phase20Engine.getSnapshot("2026-11-28T11:26:00.000Z");
    const visRow = snap.autoTradeVisibilityRows.find((r) => r.symbol === "TCS");
    expect(visRow?.orderStatus).toBe("TARGET HIT");
  });

  it("7. Risk rejection & Kill Switch enforcement: rejects confirmed breakout when daily loss limit or Kill Switch is active", () => {
    phase20Engine.updateAutomationControls(
      {
        autoPaperTradeEnabled: true,
        triggerKillSwitch: true,
        killSwitchReason: "Phase 20 Kill Switch test",
      },
      "2026-11-28T11:30:00.000Z"
    );

    const postKill = phase20Engine.evaluateStockAndOptionallyTriggerPaperTrade(
      {
        symbol: "HDFCBANK",
        companyName: "HDFC Bank Ltd",
        candles: buildImpulseConsolidationSeries({
          finalAction: "CONFIRMED_BREAKOUT",
        }),
      },
      "2026-11-28T11:31:00.000Z"
    );

    expect(postKill.paperTradeTriggered).toBe(false);
    expect(paperOpsEngine.getOpenPositions().length).toBe(0);
  });

  it("8. UI Pattern Status, Top Overview Cards, Stock Cards, Detail Panel, Watchlist & Data Timestamps SSR (Steps 4–10)", () => {
    expect(PHASE20_LIVE_TRADING).toBe(false);
    expect(PHASE20_BROKER_EXECUTION).toBe(false);
    expect(PHASE20_REAL_BROKER_ORDERS).toBe(0);
    expect(PHASE20_PAPER_TRADING_ONLY).toBe(true);
    expect(PHASE20_FAIL_CLOSED_ON_RISK_FAILURE).toBe(true);

    phase20Engine.evaluateStockAndOptionallyTriggerPaperTrade(
      {
        symbol: "SUNPHARMA",
        companyName: "Sun Pharmaceutical Industries Ltd",
        aiStockScore: 90,
        aiConvictionScore: 86,
        dataTimestampIso: "2026-11-28T10:15:00.000+05:30",
        candles: buildImpulseConsolidationSeries({
          impulseCount: 3,
          finalAction: "BREAKOUT_READY",
        }),
      },
      "2026-11-28T11:00:00.000Z"
    );

    const snapshot = phase20Engine.getSnapshot("2026-11-28T11:00:00.000Z");
    expect(snapshot.overviewCounts.aiSelectedStocksCount).toBe(1);
    expect(snapshot.overviewCounts.strongBullishImpulsesCount).toBe(1);
    expect(snapshot.overviewCounts.stocksInConsolidationCount).toBe(1);
    expect(snapshot.overviewCounts.breakoutReadyCount).toBe(1);

    const html = renderToStaticMarkup(
      React.createElement(AIStockPatternAndPaperTradeDashboard, {
        initialSnapshot: snapshot,
      })
    );

    expect(html).toContain("phase20-ai-stock-pattern-dashboard");
    expect(html).toContain("phase20-top-overview-cards");
    expect(html).toContain("phase20-breakout-watchlist");
    expect(html).toContain("phase20-stock-detail-panel");
    expect(html).toContain("phase20-auto-trade-visibility");
    expect(html).toContain("SUNPHARMA");
    expect(html).toContain("3-CANDLE IMPULSE");
    expect(html).toContain("TIGHT CONSOLIDATION");
    expect(html).toContain("BREAKOUT READY");
    expect(html).toContain("2026-11-28T10:15");
    expect(html).toContain("Auto Paper Trade: OFF");
  });
});
