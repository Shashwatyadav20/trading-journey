-- Phase 3 — AI Breakout Automated Setup Lifecycle & Isolated Paper-Trading Ledger
-- Preserves all existing Strategy 01, 02, 03, Swing, Intraday, and F&O tables.
-- AI_BREAKOUT_AUTO_PAPER_ENABLED defaults to FALSE and live broker execution is permanently FALSE.

CREATE TABLE IF NOT EXISTS public.ai_breakout_paper_config (
  config_id TEXT PRIMARY KEY DEFAULT 'AI_BREAKOUT_PAPER_GLOBAL',
  auto_paper_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  approval_locked BOOLEAN NOT NULL DEFAULT TRUE,
  live_trading_enabled BOOLEAN NOT NULL DEFAULT FALSE CHECK (live_trading_enabled = FALSE),
  broker_execution_enabled BOOLEAN NOT NULL DEFAULT FALSE CHECK (broker_execution_enabled = FALSE),
  paper_capital_per_trade_inr NUMERIC NOT NULL DEFAULT 100000 CHECK (paper_capital_per_trade_inr > 0),
  max_risk_per_trade_pct NUMERIC NOT NULL DEFAULT 1.5 CHECK (max_risk_per_trade_pct > 0 AND max_risk_per_trade_pct <= 5),
  min_risk_reward_ratio NUMERIC NOT NULL DEFAULT 1.8 CHECK (min_risk_reward_ratio >= 1.0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by TEXT
);

INSERT INTO public.ai_breakout_paper_config (
  config_id,
  auto_paper_enabled,
  approval_locked,
  live_trading_enabled,
  broker_execution_enabled,
  paper_capital_per_trade_inr,
  max_risk_per_trade_pct,
  min_risk_reward_ratio,
  updated_by
)
VALUES (
  'AI_BREAKOUT_PAPER_GLOBAL',
  FALSE,
  TRUE,
  FALSE,
  FALSE,
  100000,
  1.5,
  1.8,
  'SYSTEM_DEFAULT_OFF'
)
ON CONFLICT (config_id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.ai_breakout_setups (
  setup_id TEXT PRIMARY KEY,
  idempotency_key TEXT NOT NULL UNIQUE,
  symbol TEXT NOT NULL,
  company_name TEXT NOT NULL,
  exchange TEXT NOT NULL DEFAULT 'NSE',
  sector TEXT,
  industry TEXT,
  ai_conviction_score NUMERIC NOT NULL CHECK (ai_conviction_score >= 85 AND ai_conviction_score <= 100),
  stage TEXT NOT NULL CHECK (
    stage IN (
      'QUALIFIED',
      'SETUP_FORMING',
      'BREAKOUT_WATCH',
      'BREAKOUT_CONFIRMED',
      'PAPER_TRADE_ACTIVE',
      'TARGET_HIT',
      'STOP_LOSS_HIT',
      'SETUP_INVALIDATED',
      'EXPIRED'
    )
  ),
  current_price NUMERIC,
  support_zone_low NUMERIC,
  support_zone_high NUMERIC,
  consolidation_low NUMERIC,
  consolidation_high NUMERIC,
  breakout_trigger_price NUMERIC,
  invalidation_price NUMERIC,
  breakout_confirmed BOOLEAN NOT NULL DEFAULT FALSE,
  confirmation_candle_timestamp TIMESTAMPTZ,
  confirmation_candle_completed BOOLEAN NOT NULL DEFAULT FALSE,
  volume_confirmed BOOLEAN NOT NULL DEFAULT FALSE,
  volume_ratio NUMERIC,
  volume_evidence TEXT,
  entry_price NUMERIC,
  suggested_stop_loss NUMERIC,
  manual_stop_loss NUMERIC,
  manual_stop_loss_approved BOOLEAN NOT NULL DEFAULT FALSE,
  ai_target_price NUMERIC,
  ai_target_rationale TEXT,
  ai_target_confidence TEXT,
  ai_target_recalculated_at TIMESTAMPTZ,
  estimated_quantity INTEGER,
  estimated_risk_inr NUMERIC,
  estimated_risk_pct NUMERIC,
  estimated_reward_inr NUMERIC,
  estimated_risk_reward NUMERIC,
  expected_duration_days TEXT,
  verification_status TEXT NOT NULL DEFAULT 'VERIFIED',
  freshness_status TEXT NOT NULL DEFAULT 'FRESH',
  active_paper_trade_id TEXT,
  invalidation_reason TEXT,
  setup_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Prevent duplicate active setups for the same symbol
CREATE UNIQUE INDEX IF NOT EXISTS idx_ai_breakout_unique_active_setup
  ON public.ai_breakout_setups (symbol)
  WHERE stage IN ('QUALIFIED', 'SETUP_FORMING', 'BREAKOUT_WATCH', 'BREAKOUT_CONFIRMED', 'PAPER_TRADE_ACTIVE');

CREATE INDEX IF NOT EXISTS idx_ai_breakout_setups_stage
  ON public.ai_breakout_setups (stage, ai_conviction_score DESC, updated_at DESC);

CREATE TABLE IF NOT EXISTS public.ai_breakout_state_transitions (
  transition_id TEXT PRIMARY KEY,
  setup_id TEXT NOT NULL REFERENCES public.ai_breakout_setups(setup_id) ON DELETE CASCADE,
  symbol TEXT NOT NULL,
  from_stage TEXT,
  to_stage TEXT NOT NULL,
  reason TEXT NOT NULL,
  candle_timestamp TIMESTAMPTZ,
  snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
  transitioned_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ai_breakout_transitions_setup
  ON public.ai_breakout_state_transitions (setup_id, transitioned_at DESC);

CREATE TABLE IF NOT EXISTS public.ai_breakout_paper_trades (
  trade_id TEXT PRIMARY KEY,
  idempotency_key TEXT NOT NULL UNIQUE,
  setup_id TEXT NOT NULL REFERENCES public.ai_breakout_setups(setup_id) ON DELETE RESTRICT,
  label TEXT NOT NULL DEFAULT 'AI BREAKOUT PAPER' CHECK (label = 'AI BREAKOUT PAPER'),
  strategy_name TEXT NOT NULL DEFAULT 'AI Breakout 85+ Lifecycle',
  symbol TEXT NOT NULL,
  company_name TEXT NOT NULL,
  exchange TEXT NOT NULL DEFAULT 'NSE',
  side TEXT NOT NULL DEFAULT 'LONG' CHECK (side = 'LONG'),
  ai_conviction_score NUMERIC NOT NULL CHECK (ai_conviction_score >= 85),
  entry_price NUMERIC NOT NULL CHECK (entry_price > 0),
  current_price NUMERIC NOT NULL CHECK (current_price > 0),
  exit_price NUMERIC,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  allocated_capital_inr NUMERIC NOT NULL CHECK (allocated_capital_inr > 0),
  suggested_stop_loss NUMERIC NOT NULL CHECK (suggested_stop_loss > 0),
  manual_stop_loss NUMERIC NOT NULL CHECK (manual_stop_loss > 0 AND manual_stop_loss < entry_price),
  ai_target_price NUMERIC NOT NULL CHECK (ai_target_price > entry_price),
  ai_target_rationale TEXT NOT NULL,
  ai_target_confidence TEXT NOT NULL,
  ai_target_recalculated_at TIMESTAMPTZ NOT NULL,
  risk_amount_inr NUMERIC NOT NULL CHECK (risk_amount_inr >= 0),
  risk_pct NUMERIC NOT NULL CHECK (risk_pct >= 0),
  reward_amount_inr NUMERIC NOT NULL CHECK (reward_amount_inr >= 0),
  reward_pct NUMERIC NOT NULL CHECK (reward_pct >= 0),
  risk_reward_ratio NUMERIC NOT NULL CHECK (risk_reward_ratio > 0),
  expected_duration TEXT NOT NULL,
  invalidation_conditions JSONB NOT NULL DEFAULT '[]'::jsonb,
  unrealized_pnl_inr NUMERIC NOT NULL DEFAULT 0,
  unrealized_pnl_pct NUMERIC NOT NULL DEFAULT 0,
  realized_pnl_inr NUMERIC,
  realized_pnl_pct NUMERIC,
  status TEXT NOT NULL CHECK (status IN ('OPEN', 'CLOSED')),
  lifecycle_outcome TEXT CHECK (lifecycle_outcome IN ('PAPER_TRADE_ACTIVE', 'TARGET_HIT', 'STOP_LOSS_HIT', 'MANUAL_CLOSE', 'EXPIRED')),
  opened_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  closed_at TIMESTAMPTZ,
  exit_reason TEXT,
  setup_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Prevent duplicate OPEN paper trades for the same symbol
CREATE UNIQUE INDEX IF NOT EXISTS idx_ai_breakout_unique_open_trade
  ON public.ai_breakout_paper_trades (symbol)
  WHERE status = 'OPEN';

CREATE INDEX IF NOT EXISTS idx_ai_breakout_paper_trades_status
  ON public.ai_breakout_paper_trades (status, opened_at DESC);

CREATE TABLE IF NOT EXISTS public.ai_breakout_sl_history (
  change_id TEXT PRIMARY KEY,
  setup_id TEXT REFERENCES public.ai_breakout_setups(setup_id) ON DELETE CASCADE,
  trade_id TEXT REFERENCES public.ai_breakout_paper_trades(trade_id) ON DELETE CASCADE,
  symbol TEXT NOT NULL,
  previous_sl NUMERIC,
  new_sl NUMERIC NOT NULL,
  entry_price NUMERIC NOT NULL,
  current_price NUMERIC NOT NULL,
  quantity INTEGER NOT NULL,
  new_risk_amount_inr NUMERIC NOT NULL,
  new_risk_pct NUMERIC NOT NULL,
  new_risk_reward_ratio NUMERIC NOT NULL,
  changed_by TEXT NOT NULL,
  reason TEXT NOT NULL,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ai_breakout_sl_history_symbol
  ON public.ai_breakout_sl_history (symbol, changed_at DESC);

CREATE TABLE IF NOT EXISTS public.ai_breakout_tp_history (
  change_id TEXT PRIMARY KEY,
  setup_id TEXT REFERENCES public.ai_breakout_setups(setup_id) ON DELETE CASCADE,
  trade_id TEXT REFERENCES public.ai_breakout_paper_trades(trade_id) ON DELETE CASCADE,
  symbol TEXT NOT NULL,
  previous_tp NUMERIC,
  new_tp NUMERIC NOT NULL,
  entry_price NUMERIC NOT NULL,
  rationale TEXT NOT NULL,
  confidence TEXT NOT NULL,
  new_reward_amount_inr NUMERIC NOT NULL,
  new_risk_reward_ratio NUMERIC NOT NULL,
  recalculated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ai_breakout_tp_history_symbol
  ON public.ai_breakout_tp_history (symbol, recalculated_at DESC);

CREATE TABLE IF NOT EXISTS public.ai_breakout_audit_logs (
  event_id TEXT PRIMARY KEY,
  setup_id TEXT,
  trade_id TEXT,
  symbol TEXT,
  event_type TEXT NOT NULL,
  actor TEXT NOT NULL DEFAULT 'SYSTEM',
  detail TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ai_breakout_audit_logs_created
  ON public.ai_breakout_audit_logs (created_at DESC);

ALTER TABLE public.ai_breakout_paper_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_breakout_setups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_breakout_state_transitions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_breakout_paper_trades ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_breakout_sl_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_breakout_tp_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_breakout_audit_logs ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE tablename = 'ai_breakout_paper_config' AND policyname = 'service_role_all_ai_breakout_config'
  ) THEN
    CREATE POLICY service_role_all_ai_breakout_config ON public.ai_breakout_paper_config
      FOR ALL USING (auth.role() = 'service_role') WITH CHECK (auth.role() = 'service_role');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE tablename = 'ai_breakout_setups' AND policyname = 'service_role_all_ai_breakout_setups'
  ) THEN
    CREATE POLICY service_role_all_ai_breakout_setups ON public.ai_breakout_setups
      FOR ALL USING (auth.role() = 'service_role') WITH CHECK (auth.role() = 'service_role');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE tablename = 'ai_breakout_state_transitions' AND policyname = 'service_role_all_ai_breakout_transitions'
  ) THEN
    CREATE POLICY service_role_all_ai_breakout_transitions ON public.ai_breakout_state_transitions
      FOR ALL USING (auth.role() = 'service_role') WITH CHECK (auth.role() = 'service_role');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE tablename = 'ai_breakout_paper_trades' AND policyname = 'service_role_all_ai_breakout_trades'
  ) THEN
    CREATE POLICY service_role_all_ai_breakout_trades ON public.ai_breakout_paper_trades
      FOR ALL USING (auth.role() = 'service_role') WITH CHECK (auth.role() = 'service_role');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE tablename = 'ai_breakout_sl_history' AND policyname = 'service_role_all_ai_breakout_sl'
  ) THEN
    CREATE POLICY service_role_all_ai_breakout_sl ON public.ai_breakout_sl_history
      FOR ALL USING (auth.role() = 'service_role') WITH CHECK (auth.role() = 'service_role');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE tablename = 'ai_breakout_tp_history' AND policyname = 'service_role_all_ai_breakout_tp'
  ) THEN
    CREATE POLICY service_role_all_ai_breakout_tp ON public.ai_breakout_tp_history
      FOR ALL USING (auth.role() = 'service_role') WITH CHECK (auth.role() = 'service_role');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE tablename = 'ai_breakout_audit_logs' AND policyname = 'service_role_all_ai_breakout_audit'
  ) THEN
    CREATE POLICY service_role_all_ai_breakout_audit ON public.ai_breakout_audit_logs
      FOR ALL USING (auth.role() = 'service_role') WITH CHECK (auth.role() = 'service_role');
  END IF;
END $$;
