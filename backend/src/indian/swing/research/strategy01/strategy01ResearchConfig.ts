import {
  DEFAULT_IMPULSE_CONSOLIDATION_DOJI_CONFIG,
  type ImpulseConsolidationDojiConfig,
} from "../../strategies/ImpulseConsolidationDojiStrategy";

export const RESEARCH_SAFETY_FLAGS = {
  RESEARCH_ONLY: true,
  CAN_ACTIVATE_PRODUCTION: false,
  LIVE_TRADING: false,
  BROKER_EXECUTION_ENABLED: false,
} as const;

export const STRATEGY01_RESEARCH_BASELINE_8: ImpulseConsolidationDojiConfig = {
  ...DEFAULT_IMPULSE_CONSOLIDATION_DOJI_CONFIG,
};

export const STRATEGY01_RESEARCH_MIN_BOX_5: ImpulseConsolidationDojiConfig = {
  ...DEFAULT_IMPULSE_CONSOLIDATION_DOJI_CONFIG,
  minConsolidationCandles: 5,
};

/**
 * Asserts that two Strategy 01 configurations differ ONLY in `minConsolidationCandles`.
 */
export function assertOnlyMinConsolidationDiffers(
  baseline: ImpulseConsolidationDojiConfig,
  variant: ImpulseConsolidationDojiConfig
): void {
  const keys = Object.keys(baseline) as Array<keyof ImpulseConsolidationDojiConfig>;
  for (const key of keys) {
    if (key === "minConsolidationCandles") continue;
    if (baseline[key] !== variant[key]) {
      throw new Error(
        `Research config isolation violation: field "${String(key)}" differs (${String(baseline[key])} vs ${String(variant[key])}).`
      );
    }
  }
  if (variant.minConsolidationCandles === baseline.minConsolidationCandles) {
    throw new Error("Variant minConsolidationCandles must differ from baseline.");
  }
}

