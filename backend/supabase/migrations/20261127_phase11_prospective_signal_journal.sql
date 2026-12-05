-- Phase 11 — Prospective 4H Signal Tracking, Immutable Signal Journal & Paper-Readiness Evidence
-- Research-only evidence collection tables.
-- Safety: AI_BREAKOUT_AUTO_PAPER_ENABLED = FALSE, LIVE_TRADING = FALSE, BROKER_EXECUTION = FALSE.
-- Rollback Strategy (if ever required):
--   DROP TABLE IF EXISTS public.research_exit_model_outcomes;
--   DROP TABLE IF EXISTS public.research_signal_outcomes;
--   DROP TABLE IF EXISTS public.research_signal_events;
--   DROP TABLE IF EXISTS public.research_data_quality_events;
--   DROP TABLE IF EXISTS public.research_signal_snapshots;

CREATE TABLE IF NOT EXISTS public.research_signal_snapshots (
  signal_id TEXT PRIMARY KEY,
  idempotency_key TEXT NOT NULL UNIQUE,
  symbol TEXT NOT NULL,
  company_name TEXT NOT NULL,
  exchange TEXT NOT NULL DEFAULT 'NSE',
  pattern_variant TEXT NOT NULL,
  strategy_version TEXT NOT NULL,
  parameter_version TEXT NOT NULL,
  is_prospective BOOLEAN NOT NULL DEFAULT TRUE,
  signal_origin_type TEXT NOT NULL CHECK (signal_origin_type IN ('PROSPECTIVE_LIVE', 'HISTORICAL_BACKTEST_SEED', 'REJECTED_SETUP')),
  lifecycle_stage TEXT NOT NULL CHECK (
    lifecycle_stage IN (
      'PATTERN_DETECTED',
      'SETUP_VALIDATED',
      'BREAKOUT_CONFIRMED',
      'SIGNAL_SNAPSHOT_CREATED',
      'OUTCOME_TRACKING',
      'FINALIZED_OUTCOME',
      'REJECTED_SETUP'
    )
  ),
  detection_timestamp TIMESTAMPTZ NOT NULL,
  signal_timestamp TIMESTAMPTZ NOT NULL,
  completed_4h_candle_timestamp_ist TEXT NOT NULL,
  entry_model TEXT NOT NULL,
  entry_reference_price NUMERIC(14,2),
  actual_next_candle_entry_price NUMERIC(14,2),
  consolidation_length INTEGER NOT NULL,
  consolidation_high NUMERIC(14,2),
  consolidation_low NUMERIC(14,2),
  consolidation_range_pct NUMERIC(8,2),
  impulse_candle_count INTEGER NOT NULL,
  impulse_return_pct NUMERIC(8,2),
  impulse_strength NUMERIC(8,2),
  atr_4h NUMERIC(14,4),
  atr_normalized_base_range NUMERIC(8,2),
  volume NUMERIC(18,2),
  rvol NUMERIC(8,2),
  breakout_volume NUMERIC(18,2),
  breakout_trigger NUMERIC(14,2),
  breakout_buffer_pct NUMERIC(8,4),
  support_low NUMERIC(14,2),
  support_high NUMERIC(14,2),
  resistance_level NUMERIC(14,2),
  order_block_low NUMERIC(14,2),
  order_block_high NUMERIC(14,2),
  market_regime TEXT NOT NULL,
  stop_loss_reference TEXT NOT NULL,
  stop_loss_price NUMERIC(14,2),
  risk_distance_pct NUMERIC(8,2),
  target_levels JSONB NOT NULL DEFAULT '{}'::jsonb,
  risk_reward NUMERIC(8,2),
  data_source TEXT NOT NULL,
  data_timestamp TIMESTAMPTZ NOT NULL,
  data_freshness TEXT NOT NULL,
  verification_status TEXT NOT NULL,
  rejection_reason TEXT,
  rejection_rule TEXT,
  execution_disclaimer TEXT NOT NULL DEFAULT 'RESEARCH ONLY — NOT EXECUTED' CHECK (execution_disclaimer = 'RESEARCH ONLY — NOT EXECUTED'),
  immutable BOOLEAN NOT NULL DEFAULT TRUE CHECK (immutable = TRUE),
  snapshot_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_res_sig_snap_sym_ts
  ON public.research_signal_snapshots (symbol, completed_4h_candle_timestamp_ist DESC);
CREATE INDEX IF NOT EXISTS idx_res_sig_snap_variant_stage
  ON public.research_signal_snapshots (pattern_variant, lifecycle_stage, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_res_sig_snap_rejection
  ON public.research_signal_snapshots (rejection_reason, created_at DESC);

CREATE TABLE IF NOT EXISTS public.research_signal_events (
  event_id TEXT PRIMARY KEY,
  signal_id TEXT NOT NULL REFERENCES public.research_signal_snapshots(signal_id) ON DELETE RESTRICT,
  symbol TEXT NOT NULL,
  pattern_variant TEXT NOT NULL,
  from_stage TEXT,
  to_stage TEXT NOT NULL,
  event_type TEXT NOT NULL,
  candle_timestamp_ist TEXT NOT NULL,
  market_regime_at_event TEXT NOT NULL,
  detail TEXT NOT NULL,
  event_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_res_sig_events_sig
  ON public.research_signal_events (signal_id, created_at ASC);

CREATE TABLE IF NOT EXISTS public.research_signal_outcomes (
  signal_id TEXT PRIMARY KEY REFERENCES public.research_signal_snapshots(signal_id) ON DELETE RESTRICT,
  symbol TEXT NOT NULL,
  pattern_variant TEXT NOT NULL,
  strategy_version TEXT NOT NULL,
  is_prospective BOOLEAN NOT NULL DEFAULT TRUE,
  outcome_status TEXT NOT NULL CHECK (
    outcome_status IN (
      'NEW_SIGNAL',
      'ACTIVE_TRACKING',
      'TARGET_HIT',
      'STOP_HIT',
      'BREAKOUT_FAILED',
      'INVALIDATED',
      'TIME_EXIT_FINALIZED'
    )
  ),
  candles_elapsed_4h INTEGER NOT NULL DEFAULT 0,
  current_price NUMERIC(14,2),
  price_change_pct NUMERIC(8,2),
  price_after_1_candle NUMERIC(14,2),
  price_after_2_candles NUMERIC(14,2),
  price_after_4_candles NUMERIC(14,2),
  price_after_8_candles NUMERIC(14,2),
  price_after_12_candles NUMERIC(14,2),
  price_after_20_candles NUMERIC(14,2),
  price_after_30_candles NUMERIC(14,2),
  highest_price_after_signal NUMERIC(14,2),
  lowest_price_after_signal NUMERIC(14,2),
  max_return_pct NUMERIC(8,2),
  min_return_pct NUMERIC(8,2),
  mfe_pct NUMERIC(8,2) NOT NULL DEFAULT 0,
  mae_pct NUMERIC(8,2) NOT NULL DEFAULT 0,
  mfe_r NUMERIC(8,2) NOT NULL DEFAULT 0,
  mae_r NUMERIC(8,2) NOT NULL DEFAULT 0,
  hit_0_5r BOOLEAN NOT NULL DEFAULT FALSE,
  hit_1r BOOLEAN NOT NULL DEFAULT FALSE,
  hit_1_5r BOOLEAN NOT NULL DEFAULT FALSE,
  hit_2r BOOLEAN NOT NULL DEFAULT FALSE,
  hit_3r BOOLEAN NOT NULL DEFAULT FALSE,
  stop_hit BOOLEAN NOT NULL DEFAULT FALSE,
  target_hit BOOLEAN NOT NULL DEFAULT FALSE,
  breakout_failure BOOLEAN NOT NULL DEFAULT FALSE,
  structural_invalidation BOOLEAN NOT NULL DEFAULT FALSE,
  trailing_stop_result_pct NUMERIC(8,2),
  time_based_exit_result_pct NUMERIC(8,2),
  bars_to_target INTEGER,
  bars_to_failure INTEGER,
  realized_return_pct NUMERIC(8,2),
  realized_r NUMERIC(8,2),
  last_evaluated_candle_ist TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_res_sig_outcomes_status
  ON public.research_signal_outcomes (outcome_status, pattern_variant, updated_at DESC);

CREATE TABLE IF NOT EXISTS public.research_exit_model_outcomes (
  outcome_id TEXT PRIMARY KEY,
  signal_id TEXT NOT NULL REFERENCES public.research_signal_snapshots(signal_id) ON DELETE RESTRICT,
  symbol TEXT NOT NULL,
  pattern_variant TEXT NOT NULL,
  exit_model_id TEXT NOT NULL CHECK (
    exit_model_id IN (
      'MODEL_A_FIXED_1R',
      'MODEL_B_FIXED_1_5R',
      'MODEL_C_FIXED_2R',
      'MODEL_D_FIXED_3R',
      'MODEL_E_1_8_ATR_TRAILING',
      'MODEL_F_ATR_TRAILING',
      'MODEL_G_STRUCTURAL_TRAILING',
      'MODEL_H_BREAKOUT_FAILURE_EXIT'
    )
  ),
  status TEXT NOT NULL CHECK (status IN ('ACTIVE', 'TARGET_HIT', 'STOP_HIT', 'TRAILING_EXIT', 'STRUCTURE_FAILURE_EXIT', 'TIME_EXIT')),
  entry_price NUMERIC(14,2) NOT NULL,
  stop_price NUMERIC(14,2) NOT NULL,
  target_price NUMERIC(14,2),
  exit_price NUMERIC(14,2),
  exit_candle_timestamp_ist TEXT,
  holding_bars_4h INTEGER NOT NULL DEFAULT 0,
  gross_return_pct NUMERIC(8,2) NOT NULL DEFAULT 0,
  net_return_pct NUMERIC(8,2) NOT NULL DEFAULT 0,
  gross_r NUMERIC(8,2) NOT NULL DEFAULT 0,
  net_r NUMERIC(8,2) NOT NULL DEFAULT 0,
  mfe_pct NUMERIC(8,2) NOT NULL DEFAULT 0,
  mae_pct NUMERIC(8,2) NOT NULL DEFAULT 0,
  execution_disclaimer TEXT NOT NULL DEFAULT 'RESEARCH ONLY — NOT EXECUTED',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (signal_id, exit_model_id)
);

CREATE INDEX IF NOT EXISTS idx_res_exit_outcomes_model
  ON public.research_exit_model_outcomes (exit_model_id, pattern_variant);

CREATE TABLE IF NOT EXISTS public.research_data_quality_events (
  quality_event_id TEXT PRIMARY KEY,
  symbol TEXT NOT NULL,
  source TEXT NOT NULL,
  candle_timestamp_ist TEXT,
  fetch_timestamp TIMESTAMPTZ NOT NULL,
  freshness TEXT NOT NULL,
  missing_candle_count INTEGER NOT NULL DEFAULT 0,
  duplicate_count INTEGER NOT NULL DEFAULT 0,
  data_quality_status TEXT NOT NULL CHECK (
    data_quality_status IN (
      'VALID',
      'STALE_DATA',
      'INCOMPLETE_CANDLE',
      'INVALID_OHLC_BOUNDS',
      'NON_POSITIVE_PRICE',
      'INVALID_VOLUME',
      'OUT_OF_ORDER_TIMESTAMP',
      'DUPLICATE_CANDLE',
      'CORPORATE_ACTION_ANOMALY',
      'MISSING_HISTORY',
      'PROVIDER_ERROR'
    )
  ),
  provider_error TEXT,
  retry_count INTEGER NOT NULL DEFAULT 0,
  historical_coverage_bars INTEGER NOT NULL DEFAULT 0,
  detail TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_res_dq_events_sym
  ON public.research_data_quality_events (symbol, data_quality_status, created_at DESC);

ALTER TABLE public.research_signal_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.research_signal_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.research_signal_outcomes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.research_exit_model_outcomes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.research_data_quality_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "res_sig_snap_service_all" ON public.research_signal_snapshots;
CREATE POLICY "res_sig_snap_service_all" ON public.research_signal_snapshots FOR ALL TO service_role USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "res_sig_snap_auth_read" ON public.research_signal_snapshots;
CREATE POLICY "res_sig_snap_auth_read" ON public.research_signal_snapshots FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "res_sig_ev_service_all" ON public.research_signal_events;
CREATE POLICY "res_sig_ev_service_all" ON public.research_signal_events FOR ALL TO service_role USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "res_sig_ev_auth_read" ON public.research_signal_events;
CREATE POLICY "res_sig_ev_auth_read" ON public.research_signal_events FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "res_sig_out_service_all" ON public.research_signal_outcomes;
CREATE POLICY "res_sig_out_service_all" ON public.research_signal_outcomes FOR ALL TO service_role USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "res_sig_out_auth_read" ON public.research_signal_outcomes;
CREATE POLICY "res_sig_out_auth_read" ON public.research_signal_outcomes FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "res_exit_out_service_all" ON public.research_exit_model_outcomes;
CREATE POLICY "res_exit_out_service_all" ON public.research_exit_model_outcomes FOR ALL TO service_role USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "res_exit_out_auth_read" ON public.research_exit_model_outcomes;
CREATE POLICY "res_exit_out_auth_read" ON public.research_exit_model_outcomes FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "res_dq_ev_service_all" ON public.research_data_quality_events;
CREATE POLICY "res_dq_ev_service_all" ON public.research_data_quality_events FOR ALL TO service_role USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "res_dq_ev_auth_read" ON public.research_data_quality_events;
CREATE POLICY "res_dq_ev_auth_read" ON public.research_data_quality_events FOR SELECT TO authenticated USING (true);
