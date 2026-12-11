-- Phase 26.2.113 — Durable Paper Trade User Ownership & RPC Hardening
-- NOTE: Prepared locally ONLY. Do NOT execute automatically against production without review.
-- Preserves existing historical rows with user_id = NULL (never inferred or exposed).
-- NOTE on global settings: paper_engine_state (engine_key = 'PHASE15_GLOBAL') holds global
-- safety controls (auto_paper_trading_enabled, entries_paused, kill_switch_active, risk_settings).
-- User-scoped risk/settings remain an explicit future phase if per-user risk budgets are needed.

BEGIN;

-- 1. Add nullable user_id ownership columns (non-breaking for existing NULL-owner legacy rows)
ALTER TABLE public.paper_positions
  ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES auth.users(id);

ALTER TABLE public.paper_trade_journal
  ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES auth.users(id);

ALTER TABLE public.paper_processed_signals
  ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES auth.users(id);

ALTER TABLE public.paper_audit_events
  ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES auth.users(id);

-- 2. Replace global uniqueness constraints with user-scoped uniqueness + legacy NULL-owner protection
ALTER TABLE public.paper_positions
  DROP CONSTRAINT IF EXISTS paper_positions_signal_id_key;

DROP INDEX IF EXISTS public.idx_paper_positions_unique_open_symbol;

CREATE UNIQUE INDEX IF NOT EXISTS uq_paper_positions_user_signal
  ON public.paper_positions (user_id, signal_id)
  WHERE user_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_paper_positions_legacy_null_signal
  ON public.paper_positions (signal_id)
  WHERE user_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_paper_positions_user_open_symbol
  ON public.paper_positions (engine_key, user_id, symbol)
  WHERE status = 'OPEN' AND user_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_paper_positions_legacy_open_symbol
  ON public.paper_positions (engine_key, symbol)
  WHERE status = 'OPEN' AND user_id IS NULL;

-- Replace global PRIMARY KEY(signal_id) on paper_processed_signals with surrogate id PK + scoped unique indexes
ALTER TABLE public.paper_processed_signals
  ADD COLUMN IF NOT EXISTS id UUID DEFAULT gen_random_uuid();

UPDATE public.paper_processed_signals
  SET id = gen_random_uuid()
  WHERE id IS NULL;

ALTER TABLE public.paper_processed_signals
  ALTER COLUMN id SET NOT NULL;

ALTER TABLE public.paper_processed_signals
  DROP CONSTRAINT IF EXISTS paper_processed_signals_pkey;

ALTER TABLE public.paper_processed_signals
  ADD CONSTRAINT paper_processed_signals_pkey PRIMARY KEY (id);

CREATE UNIQUE INDEX IF NOT EXISTS uq_paper_processed_signals_user_signal
  ON public.paper_processed_signals (user_id, signal_id)
  WHERE user_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_paper_processed_signals_legacy_null_signal
  ON public.paper_processed_signals (signal_id)
  WHERE user_id IS NULL;

-- 3. User-scoped query indexes
CREATE INDEX IF NOT EXISTS idx_paper_positions_user_status
  ON public.paper_positions (user_id, status, opened_at DESC);

CREATE INDEX IF NOT EXISTS idx_paper_trade_journal_user_closed
  ON public.paper_trade_journal (user_id, closed_at DESC);

CREATE INDEX IF NOT EXISTS idx_paper_audit_events_user_created
  ON public.paper_audit_events (user_id, created_at DESC);

-- 4. Least-privilege ACLs & user-scoped RLS policies
ALTER TABLE public.paper_positions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.paper_trade_journal ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.paper_processed_signals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.paper_audit_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.paper_positions FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON public.paper_trade_journal FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON public.paper_processed_signals FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON public.paper_audit_events FROM PUBLIC, anon, authenticated, service_role;

GRANT SELECT ON public.paper_positions TO authenticated;
GRANT SELECT ON public.paper_trade_journal TO authenticated;
GRANT SELECT ON public.paper_audit_events TO authenticated;

GRANT SELECT, INSERT, UPDATE ON public.paper_positions TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.paper_trade_journal TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.paper_processed_signals TO service_role;
GRANT SELECT, INSERT ON public.paper_audit_events TO service_role;

DROP POLICY IF EXISTS paper_positions_select_own ON public.paper_positions;
CREATE POLICY paper_positions_select_own
  ON public.paper_positions
  FOR SELECT
  TO authenticated
  USING (user_id IS NOT NULL AND auth.uid() = user_id);

DROP POLICY IF EXISTS paper_trade_journal_select_own ON public.paper_trade_journal;
CREATE POLICY paper_trade_journal_select_own
  ON public.paper_trade_journal
  FOR SELECT
  TO authenticated
  USING (user_id IS NOT NULL AND auth.uid() = user_id);

DROP POLICY IF EXISTS paper_audit_events_select_own ON public.paper_audit_events;
CREATE POLICY paper_audit_events_select_own
  ON public.paper_audit_events
  FOR SELECT
  TO authenticated
  USING (user_id IS NOT NULL AND auth.uid() = user_id);

-- 5. Revoke prior un-scoped RPC signatures before replacing with user-scoped RPCs
REVOKE ALL ON FUNCTION public.create_paper_trade_atomic(
  TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT,
  NUMERIC, NUMERIC, NUMERIC, INTEGER, NUMERIC, NUMERIC,
  TEXT, INTEGER, TIMESTAMPTZ, JSONB
) FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.close_paper_trade_atomic(
  TEXT, TEXT, TEXT, NUMERIC, TEXT, TIMESTAMPTZ, JSONB
) FROM PUBLIC, anon, authenticated;

DROP FUNCTION IF EXISTS public.create_paper_trade_atomic(
  TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT,
  NUMERIC, NUMERIC, NUMERIC, INTEGER, NUMERIC, NUMERIC,
  TEXT, INTEGER, TIMESTAMPTZ, JSONB
);

DROP FUNCTION IF EXISTS public.close_paper_trade_atomic(
  TEXT, TEXT, TEXT, NUMERIC, TEXT, TIMESTAMPTZ, JSONB
);

-- 6. Hardened user-scoped create_paper_trade_atomic RPC
CREATE OR REPLACE FUNCTION public.create_paper_trade_atomic(
  p_engine_key TEXT,
  p_user_id UUID,
  p_trade_id TEXT,
  p_signal_id TEXT,
  p_symbol TEXT,
  p_company_name TEXT,
  p_sector TEXT,
  p_strategy TEXT,
  p_side TEXT,
  p_entry_price NUMERIC,
  p_stop_loss_price NUMERIC,
  p_target_price NUMERIC,
  p_quantity INTEGER,
  p_allocated_capital_inr NUMERIC,
  p_risk_at_stop_inr NUMERIC,
  p_data_freshness TEXT,
  p_max_simultaneous_positions INTEGER DEFAULT NULL,
  p_opened_at TIMESTAMPTZ DEFAULT NOW(),
  p_metadata JSONB DEFAULT '{}'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_state public.paper_engine_state%ROWTYPE;
  v_open_count INTEGER;
  v_total_open_risk NUMERIC;
  v_total_portfolio_exp NUMERIC;
  v_sector_exp NUMERIC;
  v_symbol_exp NUMERIC;
  v_calc_allocated NUMERIC;
  v_calc_risk NUMERIC;
  v_max_per_trade_risk NUMERIC;
  v_max_total_risk NUMERIC;
  v_max_daily_loss NUMERIC;
  v_max_portfolio_exp NUMERIC;
  v_max_sector_exp NUMERIC;
  v_max_symbol_exp NUMERIC;
  v_max_positions INTEGER;
  v_daily_realized_pnl NUMERIC;
  v_trusted_sector TEXT;
  v_existing_signal TEXT;
  v_existing_symbol TEXT;
  v_event_id TEXT;
BEGIN
  IF p_user_id IS NULL THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'USER_ID_REQUIRED');
  END IF;

  IF p_trade_id IS NULL OR LENGTH(TRIM(p_trade_id)) = 0
     OR p_signal_id IS NULL OR LENGTH(TRIM(p_signal_id)) = 0
     OR p_symbol IS NULL OR LENGTH(TRIM(p_symbol)) = 0 THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'INVALID_TRADE_IDENTIFIERS');
  END IF;

  -- Lock authoritative engine state row
  SELECT * INTO v_state
  FROM public.paper_engine_state
  WHERE engine_key = p_engine_key
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'ENGINE_STATE_MISSING');
  END IF;

  IF v_state.auto_paper_trading_enabled IS NOT TRUE THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'AUTO_PAPER_TRADING_DISABLED');
  END IF;

  IF v_state.entries_paused IS TRUE THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'ENTRIES_PAUSED');
  END IF;

  IF v_state.kill_switch_active IS TRUE THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'KILL_SWITCH_ACTIVE');
  END IF;

  IF p_data_freshness <> 'FRESH' THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'DATA_NOT_FRESH');
  END IF;

  IF p_entry_price IS NULL OR p_entry_price <= 0
     OR p_stop_loss_price IS NULL OR p_stop_loss_price <= 0
     OR p_target_price IS NULL OR p_target_price <= 0
     OR p_quantity IS NULL OR p_quantity <= 0 THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'INVALID_MANDATORY_RISK_PARAMETERS');
  END IF;

  IF p_side IS NULL OR p_side NOT IN ('LONG', 'SHORT') THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'INVALID_SIDE');
  END IF;

  IF p_side = 'LONG' AND NOT (p_stop_loss_price < p_entry_price AND p_target_price > p_entry_price) THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'INVALID_LONG_SL_TP_ORDERING');
  END IF;

  IF p_side = 'SHORT' AND NOT (p_stop_loss_price > p_entry_price AND p_target_price < p_entry_price) THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'INVALID_SHORT_SL_TP_ORDERING');
  END IF;

  v_calc_allocated := ROUND(p_entry_price * p_quantity, 2);
  v_calc_risk := ROUND(ABS(p_entry_price - p_stop_loss_price) * p_quantity, 2);

  v_max_per_trade_risk := LEAST(2500, COALESCE((v_state.risk_settings->>'maxRiskPerTradeInr')::NUMERIC, 2500));
  v_max_total_risk := NULLIF((v_state.risk_settings->>'maxTotalOpenPositionRiskInr')::NUMERIC, 0);
  v_max_daily_loss := LEAST(5000, COALESCE((v_state.risk_settings->>'dailyMaxLossInr')::NUMERIC, 5000));
  v_max_portfolio_exp := LEAST(300000, COALESCE((v_state.risk_settings->>'maxPortfolioExposureInr')::NUMERIC, 300000));
  v_max_sector_exp := LEAST(150000, COALESCE((v_state.risk_settings->>'maxSectorExposureInr')::NUMERIC, 150000));
  v_max_symbol_exp := LEAST(100000, COALESCE((v_state.risk_settings->>'maxSingleSymbolExposureInr')::NUMERIC, 100000));
  v_max_positions := COALESCE(
    NULLIF(p_max_simultaneous_positions, 0),
    NULLIF((v_state.risk_settings->>'maxSimultaneousPositions')::INTEGER, 0)
  );

  IF v_calc_risk > v_max_per_trade_risk THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'PER_TRADE_RISK_EXCEEDED');
  END IF;

  SELECT NULLIF(TRIM(sector), '') INTO v_trusted_sector
  FROM public.ai_universe_stock_snapshots
  WHERE symbol = p_symbol
  LIMIT 1;
  v_trusted_sector := COALESCE(v_trusted_sector, 'UNKNOWN_ISOLATED');

  -- User-scoped duplicate signal check
  SELECT signal_id INTO v_existing_signal
  FROM public.paper_processed_signals
  WHERE user_id = p_user_id
    AND signal_id = p_signal_id;

  IF FOUND THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'DUPLICATE_SIGNAL_ID');
  END IF;

  -- User-scoped duplicate open symbol check
  SELECT trade_id INTO v_existing_symbol
  FROM public.paper_positions
  WHERE engine_key = p_engine_key
    AND user_id = p_user_id
    AND symbol = p_symbol
    AND status = 'OPEN';

  IF FOUND THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'DUPLICATE_OPEN_SYMBOL');
  END IF;

  -- User-scoped open positions risk & exposure aggregation
  SELECT
    COUNT(*),
    COALESCE(SUM(risk_at_stop_inr), 0),
    COALESCE(SUM(allocated_capital_inr), 0),
    COALESCE(SUM(CASE WHEN sector = v_trusted_sector THEN allocated_capital_inr ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN symbol = p_symbol THEN allocated_capital_inr ELSE 0 END), 0)
  INTO
    v_open_count,
    v_total_open_risk,
    v_total_portfolio_exp,
    v_sector_exp,
    v_symbol_exp
  FROM public.paper_positions
  WHERE engine_key = p_engine_key
    AND user_id = p_user_id
    AND status = 'OPEN';

  IF v_max_positions IS NOT NULL AND v_open_count >= v_max_positions THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'MAX_SIMULTANEOUS_POSITIONS_EXCEEDED');
  END IF;

  IF v_max_total_risk IS NOT NULL AND v_total_open_risk + v_calc_risk > v_max_total_risk THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'TOTAL_OPEN_RISK_EXCEEDED');
  END IF;

  IF v_total_portfolio_exp + v_calc_allocated > v_max_portfolio_exp THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'PORTFOLIO_EXPOSURE_EXCEEDED');
  END IF;

  IF v_sector_exp + v_calc_allocated > v_max_sector_exp THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'SECTOR_EXPOSURE_EXCEEDED');
  END IF;

  IF v_symbol_exp + v_calc_allocated > v_max_symbol_exp THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'SINGLE_SYMBOL_EXPOSURE_EXCEEDED');
  END IF;

  SELECT COALESCE(SUM(realized_pnl_inr), 0) INTO v_daily_realized_pnl
  FROM public.paper_trade_journal
  WHERE engine_key = p_engine_key
    AND user_id = p_user_id
    AND (closed_at AT TIME ZONE 'Asia/Kolkata')::date = (NOW() AT TIME ZONE 'Asia/Kolkata')::date;

  IF v_daily_realized_pnl <= -v_max_daily_loss THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'DAILY_MAX_LOSS_EXCEEDED');
  END IF;

  INSERT INTO public.paper_positions (
    trade_id, engine_key, user_id, signal_id, symbol, company_name, sector, strategy, side,
    status, entry_price, current_market_price, stop_loss_price, target_price,
    quantity, allocated_capital_inr, risk_at_stop_inr, unrealized_pnl_inr,
    opened_at, updated_at, metadata
  ) VALUES (
    p_trade_id, p_engine_key, p_user_id, p_signal_id, p_symbol, p_company_name, v_trusted_sector, p_strategy, p_side,
    'OPEN', p_entry_price, p_entry_price, p_stop_loss_price, p_target_price,
    p_quantity, v_calc_allocated, v_calc_risk, 0,
    p_opened_at, NOW(), COALESCE(p_metadata, '{}'::jsonb) || jsonb_build_object('ownerUserId', p_user_id)
  );

  INSERT INTO public.paper_processed_signals (
    user_id, signal_id, engine_key, symbol, trade_id, stage, status_reason, processed_at, payload
  ) VALUES (
    p_user_id, p_signal_id, p_engine_key, p_symbol, p_trade_id, 'PAPER_ORDER_EXECUTED', 'ATOMIC_RPC_CREATED', p_opened_at, COALESCE(p_metadata, '{}'::jsonb)
  );

  v_event_id := 'EVT-' || p_trade_id || '-' || extract(epoch from clock_timestamp())::bigint::text;
  INSERT INTO public.paper_audit_events (
    event_id, engine_key, user_id, signal_id, trade_id, symbol, stage, detail, metadata, created_at
  ) VALUES (
    v_event_id, p_engine_key, p_user_id, p_signal_id, p_trade_id, p_symbol, 'PAPER_ORDER_EXECUTED',
    'Atomic paper trade created via user-scoped create_paper_trade_atomic', COALESCE(p_metadata, '{}'::jsonb), p_opened_at
  );

  UPDATE public.paper_engine_state
  SET version = version + 1,
      updated_at = NOW()
  WHERE engine_key = p_engine_key;

  RETURN jsonb_build_object(
    'ok', TRUE,
    'tradeId', p_trade_id,
    'signalId', p_signal_id,
    'userId', p_user_id,
    'version', v_state.version + 1
  );
END;
$$;

-- 7. Hardened user-scoped close_paper_trade_atomic RPC
CREATE OR REPLACE FUNCTION public.close_paper_trade_atomic(
  p_engine_key TEXT,
  p_user_id UUID,
  p_trade_id TEXT,
  p_journal_id TEXT,
  p_exit_price NUMERIC,
  p_exit_reason TEXT,
  p_closed_at TIMESTAMPTZ DEFAULT NOW(),
  p_metadata JSONB DEFAULT '{}'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_state public.paper_engine_state%ROWTYPE;
  v_pos public.paper_positions%ROWTYPE;
  v_realized_pnl_inr NUMERIC;
  v_realized_pnl_pct NUMERIC;
  v_outcome TEXT;
  v_event_id TEXT;
  v_updated_rows INTEGER;
BEGIN
  IF p_user_id IS NULL THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'USER_ID_REQUIRED');
  END IF;

  IF p_exit_price IS NULL OR p_exit_price <= 0 THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'INVALID_EXIT_PRICE');
  END IF;

  SELECT * INTO v_state
  FROM public.paper_engine_state
  WHERE engine_key = p_engine_key
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'ENGINE_STATE_MISSING');
  END IF;

  SELECT * INTO v_pos
  FROM public.paper_positions
  WHERE engine_key = p_engine_key
    AND trade_id = p_trade_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'POSITION_NOT_FOUND');
  END IF;

  IF v_pos.user_id IS DISTINCT FROM p_user_id THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'FORBIDDEN_POSITION_OWNER');
  END IF;

  IF v_pos.status = 'CLOSED' THEN
    RETURN jsonb_build_object('ok', TRUE, 'idempotent', TRUE, 'tradeId', p_trade_id);
  END IF;

  IF v_pos.side = 'LONG' THEN
    v_realized_pnl_inr := ROUND((p_exit_price - v_pos.entry_price) * v_pos.quantity, 2);
  ELSE
    v_realized_pnl_inr := ROUND((v_pos.entry_price - p_exit_price) * v_pos.quantity, 2);
  END IF;

  v_realized_pnl_pct := CASE
    WHEN v_pos.allocated_capital_inr > 0 THEN ROUND((v_realized_pnl_inr / v_pos.allocated_capital_inr) * 100, 4)
    ELSE 0
  END;

  v_outcome := CASE
    WHEN v_realized_pnl_inr > 0 THEN 'WIN'
    WHEN v_realized_pnl_inr < 0 THEN 'LOSS'
    ELSE 'BREAKEVEN'
  END;

  UPDATE public.paper_positions
  SET status = 'CLOSED',
      current_market_price = p_exit_price,
      unrealized_pnl_inr = 0,
      closed_at = p_closed_at,
      updated_at = NOW()
  WHERE trade_id = p_trade_id
    AND user_id = p_user_id
    AND status = 'OPEN';

  GET DIAGNOSTICS v_updated_rows = ROW_COUNT;
  IF v_updated_rows <> 1 THEN
    RAISE EXCEPTION 'close_paper_trade_atomic expected 1 updated row for trade %, got %', p_trade_id, v_updated_rows;
  END IF;

  INSERT INTO public.paper_trade_journal (
    journal_id, trade_id, engine_key, user_id, signal_id, symbol, company_name, sector, strategy, side,
    entry_price, exit_price, stop_loss_price, target_price, quantity, allocated_capital_inr,
    realized_pnl_inr, realized_pnl_pct, outcome, exit_reason, opened_at, closed_at, metadata
  ) VALUES (
    p_journal_id, v_pos.trade_id, v_pos.engine_key, p_user_id, v_pos.signal_id, v_pos.symbol,
    v_pos.company_name, v_pos.sector, v_pos.strategy, v_pos.side,
    v_pos.entry_price, p_exit_price, v_pos.stop_loss_price, v_pos.target_price,
    v_pos.quantity, v_pos.allocated_capital_inr,
    v_realized_pnl_inr, v_realized_pnl_pct, v_outcome, p_exit_reason,
    v_pos.opened_at, p_closed_at,
    COALESCE(p_metadata, '{}'::jsonb) || jsonb_build_object('ownerUserId', p_user_id)
  )
  ON CONFLICT (trade_id) DO NOTHING;

  v_event_id := 'EVT-CLS-' || p_trade_id || '-' || extract(epoch from clock_timestamp())::bigint::text;
  INSERT INTO public.paper_audit_events (
    event_id, engine_key, user_id, signal_id, trade_id, symbol, stage, detail, metadata, created_at
  ) VALUES (
    v_event_id, p_engine_key, p_user_id, v_pos.signal_id, v_pos.trade_id, v_pos.symbol, 'POSITION_CLOSED',
    'Atomic trade closure via user-scoped close_paper_trade_atomic: ' || p_exit_reason,
    COALESCE(p_metadata, '{}'::jsonb), p_closed_at
  );

  UPDATE public.paper_engine_state
  SET version = version + 1,
      updated_at = NOW()
  WHERE engine_key = p_engine_key;

  RETURN jsonb_build_object(
    'ok', TRUE,
    'tradeId', p_trade_id,
    'journalId', p_journal_id,
    'userId', p_user_id,
    'realizedPnlInr', v_realized_pnl_inr,
    'outcome', v_outcome,
    'version', v_state.version + 1
  );
END;
$$;

REVOKE ALL ON FUNCTION public.create_paper_trade_atomic(
  TEXT, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT,
  NUMERIC, NUMERIC, NUMERIC, INTEGER, NUMERIC, NUMERIC,
  TEXT, INTEGER, TIMESTAMPTZ, JSONB
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.create_paper_trade_atomic(
  TEXT, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT,
  NUMERIC, NUMERIC, NUMERIC, INTEGER, NUMERIC, NUMERIC,
  TEXT, INTEGER, TIMESTAMPTZ, JSONB
) TO service_role;

REVOKE ALL ON FUNCTION public.close_paper_trade_atomic(
  TEXT, UUID, TEXT, TEXT, NUMERIC, TEXT, TIMESTAMPTZ, JSONB
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.close_paper_trade_atomic(
  TEXT, UUID, TEXT, TEXT, NUMERIC, TEXT, TIMESTAMPTZ, JSONB
) TO service_role;

-- Phase 26.2.119: Narrowly scoped, service-role-only operator/server closure RPC for
-- legacy NULL-owner positions (user_id IS NULL). Rejects any user-owned position.
CREATE OR REPLACE FUNCTION public.close_legacy_null_owner_paper_trade_atomic(
  p_engine_key TEXT,
  p_trade_id TEXT,
  p_journal_id TEXT,
  p_exit_price NUMERIC,
  p_exit_reason TEXT,
  p_operator_actor TEXT,
  p_closed_at TIMESTAMPTZ DEFAULT NOW(),
  p_metadata JSONB DEFAULT '{}'::jsonb
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_state public.paper_engine_state%ROWTYPE;
  v_pos public.paper_positions%ROWTYPE;
  v_realized_pnl_inr NUMERIC;
  v_realized_pnl_pct NUMERIC;
  v_outcome TEXT;
  v_event_id TEXT;
  v_updated_rows INTEGER;
BEGIN
  IF p_operator_actor IS NULL OR BTRIM(p_operator_actor) = '' THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'OPERATOR_ACTOR_REQUIRED');
  END IF;

  IF p_trade_id IS NULL OR BTRIM(p_trade_id) = '' THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'TRADE_ID_REQUIRED');
  END IF;

  IF p_journal_id IS NULL OR BTRIM(p_journal_id) = '' THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'JOURNAL_ID_REQUIRED');
  END IF;

  IF p_exit_price IS NULL OR p_exit_price <= 0 THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'INVALID_EXIT_PRICE');
  END IF;

  SELECT * INTO v_state
  FROM public.paper_engine_state
  WHERE engine_key = p_engine_key
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'ENGINE_STATE_MISSING');
  END IF;

  SELECT * INTO v_pos
  FROM public.paper_positions
  WHERE engine_key = p_engine_key
    AND trade_id = p_trade_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'POSITION_NOT_FOUND');
  END IF;

  -- Strictly forbid closing any user-owned position via the legacy NULL-owner RPC.
  IF v_pos.user_id IS NOT NULL THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'USER_OWNED_POSITION_REQUIRES_USER_RPC');
  END IF;

  IF v_pos.status = 'CLOSED' THEN
    RETURN jsonb_build_object('ok', TRUE, 'idempotent', TRUE, 'tradeId', p_trade_id);
  END IF;

  IF v_pos.side = 'LONG' THEN
    v_realized_pnl_inr := ROUND((p_exit_price - v_pos.entry_price) * v_pos.quantity, 2);
  ELSE
    v_realized_pnl_inr := ROUND((v_pos.entry_price - p_exit_price) * v_pos.quantity, 2);
  END IF;

  v_realized_pnl_pct := CASE
    WHEN v_pos.allocated_capital_inr > 0 THEN ROUND((v_realized_pnl_inr / v_pos.allocated_capital_inr) * 100, 4)
    ELSE 0
  END;

  v_outcome := CASE
    WHEN v_realized_pnl_inr > 0 THEN 'WIN'
    WHEN v_realized_pnl_inr < 0 THEN 'LOSS'
    ELSE 'BREAKEVEN'
  END;

  UPDATE public.paper_positions
  SET status = 'CLOSED',
      current_market_price = p_exit_price,
      unrealized_pnl_inr = 0,
      closed_at = p_closed_at,
      updated_at = NOW()
  WHERE trade_id = p_trade_id
    AND user_id IS NULL
    AND status = 'OPEN';

  GET DIAGNOSTICS v_updated_rows = ROW_COUNT;
  IF v_updated_rows <> 1 THEN
    RAISE EXCEPTION 'close_legacy_null_owner_paper_trade_atomic expected 1 updated row for trade %, got %', p_trade_id, v_updated_rows;
  END IF;

  INSERT INTO public.paper_trade_journal (
    journal_id, trade_id, engine_key, user_id, signal_id, symbol, company_name, sector, strategy, side,
    entry_price, exit_price, stop_loss_price, target_price, quantity, allocated_capital_inr,
    realized_pnl_inr, realized_pnl_pct, outcome, exit_reason, opened_at, closed_at, metadata
  ) VALUES (
    p_journal_id, v_pos.trade_id, v_pos.engine_key, NULL, v_pos.signal_id, v_pos.symbol,
    v_pos.company_name, v_pos.sector, v_pos.strategy, v_pos.side,
    v_pos.entry_price, p_exit_price, v_pos.stop_loss_price, v_pos.target_price,
    v_pos.quantity, v_pos.allocated_capital_inr,
    v_realized_pnl_inr, v_realized_pnl_pct, v_outcome, p_exit_reason,
    v_pos.opened_at, p_closed_at,
    COALESCE(p_metadata, '{}'::jsonb) || jsonb_build_object(
      'legacyNullOwner', TRUE,
      'operatorActor', BTRIM(p_operator_actor)
    )
  )
  ON CONFLICT (trade_id) DO NOTHING;

  v_event_id := 'EVT-LEG-CLS-' || p_trade_id || '-' || extract(epoch from clock_timestamp())::bigint::text;
  INSERT INTO public.paper_audit_events (
    event_id, engine_key, user_id, signal_id, trade_id, symbol, stage, detail, metadata, created_at
  ) VALUES (
    v_event_id, p_engine_key, NULL, v_pos.signal_id, v_pos.trade_id, v_pos.symbol,
    'LEGACY_NULL_OWNER_POSITION_CLOSED',
    'Legacy NULL-owner closure by ' || BTRIM(p_operator_actor) || ': ' || p_exit_reason,
    COALESCE(p_metadata, '{}'::jsonb) || jsonb_build_object(
      'legacyNullOwner', TRUE,
      'operatorActor', BTRIM(p_operator_actor)
    ),
    p_closed_at
  );

  UPDATE public.paper_engine_state
  SET version = version + 1,
      updated_at = NOW()
  WHERE engine_key = p_engine_key;

  RETURN jsonb_build_object(
    'ok', TRUE,
    'tradeId', p_trade_id,
    'journalId', p_journal_id,
    'legacyNullOwner', TRUE,
    'realizedPnlInr', v_realized_pnl_inr,
    'outcome', v_outcome,
    'version', v_state.version + 1
  );
END;
$$;

REVOKE ALL ON FUNCTION public.close_legacy_null_owner_paper_trade_atomic(
  TEXT, TEXT, TEXT, NUMERIC, TEXT, TEXT, TIMESTAMPTZ, JSONB
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.close_legacy_null_owner_paper_trade_atomic(
  TEXT, TEXT, TEXT, NUMERIC, TEXT, TEXT, TIMESTAMPTZ, JSONB
) TO service_role;

COMMIT;

