-- PHASE 26.2 CONSOLIDATED MANUAL MIGRATION RUNBOOK (PREPARE ONLY — DO NOT AUTO-EXECUTE)
-- Execution Order: 1) 26249 -> 2) 26258 -> 3) 26262
-- Run ONLY after completing the SELECT-only preflight checks and obtaining explicit approval.

BEGIN;

-- Phase 26.2.49: Persistent Breakout-to-Retest Lifecycle Table (PREPARE ONLY â€” DO NOT AUTO-EXECUTE)
-- Why needed: Stores user-scoped breakout confirmation, retest pending/confirmed,
-- and 5-NSE-session expired/failed lifecycle records across backend restarts with idempotency.

CREATE TABLE IF NOT EXISTS public.ai_breakout_retest_lifecycles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  cycle_id TEXT NOT NULL,
  symbol TEXT NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('BULLISH', 'BEARISH')),
  state TEXT NOT NULL CHECK (
    state IN (
      'BREAKOUT_WATCH',
      'BREAKOUT_CONFIRMED',
      'RETEST_PENDING',
      'RETEST_CONFIRMED',
      'RETEST_FAILED',
      'RETEST_EXPIRED'
    )
  ),
  breakout_level NUMERIC(14, 2) NOT NULL,
  retest_tolerance_inr NUMERIC(14, 2) NOT NULL,
  breakout_confirmed_at TIMESTAMPTZ NULL,
  breakout_confirmed_session_date_ist TEXT NULL,
  retest_touched_at TIMESTAMPTZ NULL,
  retest_confirmed_at TIMESTAMPTZ NULL,
  failed_at TIMESTAMPTZ NULL,
  expired_at TIMESTAMPTZ NULL,
  sessions_elapsed INTEGER NOT NULL DEFAULT 0,
  sessions_remaining INTEGER NOT NULL DEFAULT 5,
  max_sessions INTEGER NOT NULL DEFAULT 5,
  confirmation_reason TEXT NULL,
  retest_reason TEXT NULL,
  failure_reason TEXT NULL,
  expiry_reason TEXT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_ai_breakout_retest_user_cycle UNIQUE (user_id, cycle_id)
);

CREATE INDEX IF NOT EXISTS idx_ai_breakout_retest_user_state
  ON public.ai_breakout_retest_lifecycles (user_id, state, symbol);

ALTER TABLE public.ai_breakout_retest_lifecycles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ai_breakout_retest_select_own ON public.ai_breakout_retest_lifecycles;
CREATE POLICY ai_breakout_retest_select_own
  ON public.ai_breakout_retest_lifecycles
  FOR SELECT
  TO authenticated
  USING ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS ai_breakout_retest_insert_own ON public.ai_breakout_retest_lifecycles;
CREATE POLICY ai_breakout_retest_insert_own
  ON public.ai_breakout_retest_lifecycles
  FOR INSERT
  TO authenticated
  WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS ai_breakout_retest_update_own ON public.ai_breakout_retest_lifecycles;
CREATE POLICY ai_breakout_retest_update_own
  ON public.ai_breakout_retest_lifecycles
  FOR UPDATE
  TO authenticated
  USING ((SELECT auth.uid()) = user_id)
  WITH CHECK ((SELECT auth.uid()) = user_id);

REVOKE ALL ON public.ai_breakout_retest_lifecycles FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.ai_breakout_retest_lifecycles TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.ai_breakout_retest_lifecycles TO service_role;


-- Phase 26.2.58: NSE Market Data Freshness Engine Tables (PREPARE ONLY â€” DO NOT AUTO-EXECUTE)
-- Why needed: Persists the rotating universe batch cursor and per-symbol market data
-- refresh metadata (last attempt, last quote timestamp, retries, next retry) across restarts.

CREATE TABLE IF NOT EXISTS public.ai_market_data_refresh_state (
  id TEXT PRIMARY KEY DEFAULT 'GLOBAL_NSE',
  refresh_cursor INTEGER NOT NULL DEFAULT 0,
  stale_cursor INTEGER NOT NULL DEFAULT 0,
  cycles_completed INTEGER NOT NULL DEFAULT 0,
  last_batch_started_at TIMESTAMPTZ NULL,
  last_batch_completed_at TIMESTAMPTZ NULL,
  last_batch_updated_count INTEGER NOT NULL DEFAULT 0,
  last_batch_failed_count INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.ai_market_data_symbol_meta (
  symbol TEXT PRIMARY KEY,
  last_attempt_at TIMESTAMPTZ NULL,
  last_successful_fetch_at TIMESTAMPTZ NULL,
  last_quote_timestamp TIMESTAMPTZ NULL,
  last_candle_timestamp TIMESTAMPTZ NULL,
  last_error TEXT NULL,
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  next_retry_at TIMESTAMPTZ NULL,
  price_status TEXT NOT NULL DEFAULT 'UNAVAILABLE' CHECK (
    price_status IN ('LIVE', 'DELAYED', 'STALE', 'UNAVAILABLE')
  ),
  data_freshness TEXT NOT NULL DEFAULT 'STALE' CHECK (
    data_freshness IN ('FRESH', 'STALE', 'DATA_INVALID')
  ),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ai_market_data_symbol_meta_freshness
  ON public.ai_market_data_symbol_meta (data_freshness, next_retry_at);

ALTER TABLE public.ai_market_data_refresh_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_market_data_symbol_meta ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ai_market_data_refresh_state_read ON public.ai_market_data_refresh_state;
CREATE POLICY ai_market_data_refresh_state_read
  ON public.ai_market_data_refresh_state
  FOR SELECT
  TO authenticated
  USING (true);

DROP POLICY IF EXISTS ai_market_data_symbol_meta_read ON public.ai_market_data_symbol_meta;
CREATE POLICY ai_market_data_symbol_meta_read
  ON public.ai_market_data_symbol_meta
  FOR SELECT
  TO authenticated
  USING (true);

REVOKE ALL ON public.ai_market_data_refresh_state FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.ai_market_data_symbol_meta FROM PUBLIC, anon, authenticated;

GRANT SELECT ON public.ai_market_data_refresh_state TO authenticated;
GRANT SELECT ON public.ai_market_data_symbol_meta TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.ai_market_data_refresh_state TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.ai_market_data_symbol_meta TO service_role;


-- Phase 26.2.62: Atomic Market Data Batch Persistence & Distributed Scheduler Lease
-- PREPARE ONLY â€” DO NOT AUTO-EXECUTE

-- 1. Add distributed lease columns to ai_market_data_refresh_state
ALTER TABLE public.ai_market_data_refresh_state
  ADD COLUMN IF NOT EXISTS locked_by TEXT NULL,
  ADD COLUMN IF NOT EXISTS lease_expires_at TIMESTAMPTZ NULL;

-- 2. Atomic lease acquisition / renewal (service_role only)
CREATE OR REPLACE FUNCTION public.acquire_market_data_scheduler_lease(
  p_owner_id TEXT,
  p_lease_seconds INTEGER DEFAULT 120
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_now TIMESTAMPTZ := NOW();
  v_expires TIMESTAMPTZ;
  v_locked_by TEXT;
  v_lease_expires TIMESTAMPTZ;
BEGIN
  IF p_owner_id IS NULL OR length(trim(p_owner_id)) = 0 OR length(p_owner_id) > 128 THEN
    RAISE EXCEPTION 'INVALID_OWNER_ID: p_owner_id must be 1..128 non-whitespace chars';
  END IF;

  IF p_lease_seconds IS NULL OR p_lease_seconds <= 0 OR p_lease_seconds > 3600 THEN
    RAISE EXCEPTION 'INVALID_LEASE_DURATION: p_lease_seconds must be between 1 and 3600';
  END IF;

  v_expires := v_now + make_interval(secs => p_lease_seconds);

  INSERT INTO public.ai_market_data_refresh_state (id, refresh_cursor, stale_cursor, cycles_completed)
  VALUES ('GLOBAL_NSE', 0, 0, 0)
  ON CONFLICT (id) DO NOTHING;

  UPDATE public.ai_market_data_refresh_state
  SET
    locked_by = p_owner_id,
    lease_expires_at = v_expires,
    updated_at = v_now
  WHERE id = 'GLOBAL_NSE'
    AND (
      locked_by IS NULL
      OR lease_expires_at IS NULL
      OR lease_expires_at < v_now
      OR locked_by = p_owner_id
    )
  RETURNING locked_by, lease_expires_at
  INTO v_locked_by, v_lease_expires;

  IF v_locked_by = p_owner_id THEN
    RETURN jsonb_build_object(
      'acquired', TRUE,
      'locked_by', v_locked_by,
      'lease_expires_at', v_lease_expires
    );
  END IF;

  SELECT locked_by, lease_expires_at
  INTO v_locked_by, v_lease_expires
  FROM public.ai_market_data_refresh_state
  WHERE id = 'GLOBAL_NSE';

  RETURN jsonb_build_object(
    'acquired', FALSE,
    'locked_by', v_locked_by,
    'lease_expires_at', v_lease_expires
  );
END;
$$;

-- 3. Lease release (only owner can release)
CREATE OR REPLACE FUNCTION public.release_market_data_scheduler_lease(
  p_owner_id TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_released INTEGER := 0;
BEGIN
  IF p_owner_id IS NULL OR length(trim(p_owner_id)) = 0 OR length(p_owner_id) > 128 THEN
    RAISE EXCEPTION 'INVALID_OWNER_ID: p_owner_id must be 1..128 non-whitespace chars';
  END IF;

  UPDATE public.ai_market_data_refresh_state
  SET
    locked_by = NULL,
    lease_expires_at = NULL,
    updated_at = NOW()
  WHERE id = 'GLOBAL_NSE'
    AND locked_by = p_owner_id;

  GET DIAGNOSTICS v_released = ROW_COUNT;
  RETURN v_released > 0;
END;
$$;

-- 4. Single-transaction atomic batch commit for snapshots + cursors + symbol metadata
CREATE OR REPLACE FUNCTION public.commit_market_data_refresh_batch_atomic(
  p_owner_id TEXT,
  p_refresh_cursor INTEGER,
  p_stale_cursor INTEGER,
  p_cycles_completed INTEGER,
  p_batch_started_at TIMESTAMPTZ,
  p_batch_completed_at TIMESTAMPTZ,
  p_updated_count INTEGER,
  p_failed_count INTEGER,
  p_snapshots JSONB DEFAULT '[]'::jsonb,
  p_symbol_metas JSONB DEFAULT '[]'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_now TIMESTAMPTZ := NOW();
  v_current_owner TEXT;
  v_current_expiry TIMESTAMPTZ;
  v_snapshot_count INTEGER := 0;
  v_meta_count INTEGER := 0;
  v_max_batch_items CONSTANT INTEGER := 500;
  v_elem JSONB;
  v_sym TEXT;
  v_freshness TEXT;
  v_price_status TEXT;
  v_consec_failures INTEGER;
BEGIN
  IF p_owner_id IS NULL OR length(trim(p_owner_id)) = 0 OR length(p_owner_id) > 128 THEN
    RAISE EXCEPTION 'INVALID_OWNER_ID: p_owner_id must be 1..128 non-whitespace chars';
  END IF;

  IF p_refresh_cursor IS NULL OR p_refresh_cursor < 0
     OR p_stale_cursor IS NULL OR p_stale_cursor < 0
     OR p_cycles_completed IS NULL OR p_cycles_completed < 0
     OR p_updated_count IS NULL OR p_updated_count < 0
     OR p_failed_count IS NULL OR p_failed_count < 0 THEN
    RAISE EXCEPTION 'INVALID_COUNTER: cursors and counts must be non-negative';
  END IF;

  IF p_snapshots IS NULL OR jsonb_typeof(p_snapshots) <> 'array' THEN
    RAISE EXCEPTION 'INVALID_PAYLOAD: p_snapshots must be a JSON array';
  END IF;

  IF p_symbol_metas IS NULL OR jsonb_typeof(p_symbol_metas) <> 'array' THEN
    RAISE EXCEPTION 'INVALID_PAYLOAD: p_symbol_metas must be a JSON array';
  END IF;

  IF jsonb_array_length(p_snapshots) > v_max_batch_items
     OR jsonb_array_length(p_symbol_metas) > v_max_batch_items THEN
    RAISE EXCEPTION 'PAYLOAD_TOO_LARGE: batch array exceeds maximum of % items', v_max_batch_items;
  END IF;

  IF pg_column_size(p_snapshots) > 5242880 OR pg_column_size(p_symbol_metas) > 1048576 THEN
    RAISE EXCEPTION 'PAYLOAD_TOO_LARGE: serialized JSONB payload exceeds size limit';
  END IF;

  FOR v_elem IN SELECT * FROM jsonb_array_elements(p_snapshots)
  LOOP
    IF jsonb_typeof(v_elem) <> 'object' THEN
      RAISE EXCEPTION 'INVALID_SNAPSHOT_ITEM: each snapshot must be a JSON object';
    END IF;
    v_sym := trim(COALESCE(v_elem->>'symbol', ''));
    IF length(v_sym) = 0 OR length(v_sym) > 32 OR v_sym !~ '^[A-Z0-9._&-]+$' THEN
      RAISE EXCEPTION 'INVALID_SYMBOL: malformed snapshot symbol %', COALESCE(v_elem->>'symbol', '<null>');
    END IF;
    IF length(trim(COALESCE(v_elem->>'company_name', ''))) = 0 THEN
      RAISE EXCEPTION 'INVALID_SNAPSHOT_ITEM: company_name is required for %', v_sym;
    END IF;
    v_freshness := COALESCE(v_elem->>'data_freshness', '');
    IF v_freshness NOT IN ('FRESH', 'STALE', 'DATA_INVALID') THEN
      RAISE EXCEPTION 'INVALID_FRESHNESS: % for %', v_freshness, v_sym;
    END IF;
    IF v_elem ? 'candles_4h' AND v_elem->'candles_4h' IS NOT NULL AND jsonb_typeof(v_elem->'candles_4h') <> 'array' THEN
      RAISE EXCEPTION 'INVALID_CANDLES: candles_4h must be a JSON array for %', v_sym;
    END IF;
  END LOOP;

  FOR v_elem IN SELECT * FROM jsonb_array_elements(p_symbol_metas)
  LOOP
    IF jsonb_typeof(v_elem) <> 'object' THEN
      RAISE EXCEPTION 'INVALID_META_ITEM: each symbol meta must be a JSON object';
    END IF;
    v_sym := trim(COALESCE(v_elem->>'symbol', ''));
    IF length(v_sym) = 0 OR length(v_sym) > 32 OR v_sym !~ '^[A-Z0-9._&-]+$' THEN
      RAISE EXCEPTION 'INVALID_SYMBOL: malformed meta symbol %', COALESCE(v_elem->>'symbol', '<null>');
    END IF;
    v_price_status := COALESCE(v_elem->>'price_status', 'UNAVAILABLE');
    IF v_price_status NOT IN ('LIVE', 'DELAYED', 'STALE', 'UNAVAILABLE') THEN
      RAISE EXCEPTION 'INVALID_PRICE_STATUS: % for %', v_price_status, v_sym;
    END IF;
    v_freshness := COALESCE(v_elem->>'data_freshness', 'STALE');
    IF v_freshness NOT IN ('FRESH', 'STALE', 'DATA_INVALID') THEN
      RAISE EXCEPTION 'INVALID_FRESHNESS: % for %', v_freshness, v_sym;
    END IF;
    v_consec_failures := COALESCE(NULLIF(v_elem->>'consecutive_failures', '')::INTEGER, 0);
    IF v_consec_failures < 0 THEN
      RAISE EXCEPTION 'INVALID_COUNTER: consecutive_failures must be non-negative for %', v_sym;
    END IF;
  END LOOP;

  SELECT locked_by, lease_expires_at
  INTO v_current_owner, v_current_expiry
  FROM public.ai_market_data_refresh_state
  WHERE id = 'GLOBAL_NSE'
  FOR UPDATE;

  IF v_current_owner IS NOT NULL
     AND v_current_owner <> p_owner_id
     AND (v_current_expiry IS NULL OR v_current_expiry >= v_now) THEN
    RAISE EXCEPTION 'LEASE_CONFLICT: held by % until %', v_current_owner, v_current_expiry;
  END IF;

  -- Upsert snapshots atomically
  IF jsonb_array_length(p_snapshots) > 0 THEN
    INSERT INTO public.ai_universe_stock_snapshots (
      symbol, company_name, exchange, sector, current_price,
      data_timestamp_iso, data_freshness, priority_score, ai_conviction_score,
      candles_4h, source_provider, last_scanned_at, updated_at
    )
    SELECT
      (elem->>'symbol'),
      (elem->>'company_name'),
      (elem->>'exchange'),
      (elem->>'sector'),
      NULLIF(elem->>'current_price', '')::NUMERIC,
      NULLIF(elem->>'data_timestamp_iso', '')::TIMESTAMPTZ,
      (elem->>'data_freshness'),
      NULLIF(elem->>'priority_score', '')::NUMERIC,
      NULLIF(elem->>'ai_conviction_score', '')::NUMERIC,
      COALESCE(elem->'candles_4h', '[]'::jsonb),
      (elem->>'source_provider'),
      NULLIF(elem->>'last_scanned_at', '')::TIMESTAMPTZ,
      v_now
    FROM jsonb_array_elements(p_snapshots) AS elem
    ON CONFLICT (symbol) DO UPDATE SET
      company_name = EXCLUDED.company_name,
      exchange = EXCLUDED.exchange,
      sector = EXCLUDED.sector,
      current_price = EXCLUDED.current_price,
      data_timestamp_iso = EXCLUDED.data_timestamp_iso,
      data_freshness = EXCLUDED.data_freshness,
      priority_score = EXCLUDED.priority_score,
      ai_conviction_score = EXCLUDED.ai_conviction_score,
      candles_4h = EXCLUDED.candles_4h,
      source_provider = EXCLUDED.source_provider,
      last_scanned_at = EXCLUDED.last_scanned_at,
      updated_at = v_now;

    GET DIAGNOSTICS v_snapshot_count = ROW_COUNT;
  END IF;

  -- Upsert symbol retry metadata atomically
  IF jsonb_typeof(p_symbol_metas) = 'array' AND jsonb_array_length(p_symbol_metas) > 0 THEN
    INSERT INTO public.ai_market_data_symbol_meta (
      symbol, last_attempt_at, last_successful_fetch_at, last_quote_timestamp,
      last_candle_timestamp, last_error, consecutive_failures, next_retry_at,
      price_status, data_freshness, updated_at
    )
    SELECT
      (elem->>'symbol'),
      NULLIF(elem->>'last_attempt_at', '')::TIMESTAMPTZ,
      NULLIF(elem->>'last_successful_fetch_at', '')::TIMESTAMPTZ,
      NULLIF(elem->>'last_quote_timestamp', '')::TIMESTAMPTZ,
      NULLIF(elem->>'last_candle_timestamp', '')::TIMESTAMPTZ,
      (elem->>'last_error'),
      COALESCE(NULLIF(elem->>'consecutive_failures', '')::INTEGER, 0),
      NULLIF(elem->>'next_retry_at', '')::TIMESTAMPTZ,
      COALESCE(elem->>'price_status', 'UNAVAILABLE'),
      COALESCE(elem->>'data_freshness', 'STALE'),
      v_now
    FROM jsonb_array_elements(p_symbol_metas) AS elem
    ON CONFLICT (symbol) DO UPDATE SET
      last_attempt_at = EXCLUDED.last_attempt_at,
      last_successful_fetch_at = EXCLUDED.last_successful_fetch_at,
      last_quote_timestamp = EXCLUDED.last_quote_timestamp,
      last_candle_timestamp = EXCLUDED.last_candle_timestamp,
      last_error = EXCLUDED.last_error,
      consecutive_failures = EXCLUDED.consecutive_failures,
      next_retry_at = EXCLUDED.next_retry_at,
      price_status = EXCLUDED.price_status,
      data_freshness = EXCLUDED.data_freshness,
      updated_at = v_now;

    GET DIAGNOSTICS v_meta_count = ROW_COUNT;
  END IF;

  -- Update scheduler cursors & batch telemetry atomically in the same transaction
  INSERT INTO public.ai_market_data_refresh_state (
    id, refresh_cursor, stale_cursor, cycles_completed,
    last_batch_started_at, last_batch_completed_at,
    last_batch_updated_count, last_batch_failed_count, updated_at
  )
  VALUES (
    'GLOBAL_NSE', p_refresh_cursor, p_stale_cursor, p_cycles_completed,
    p_batch_started_at, p_batch_completed_at,
    p_updated_count, p_failed_count, v_now
  )
  ON CONFLICT (id) DO UPDATE SET
    refresh_cursor = EXCLUDED.refresh_cursor,
    stale_cursor = EXCLUDED.stale_cursor,
    cycles_completed = EXCLUDED.cycles_completed,
    last_batch_started_at = EXCLUDED.last_batch_started_at,
    last_batch_completed_at = EXCLUDED.last_batch_completed_at,
    last_batch_updated_count = EXCLUDED.last_batch_updated_count,
    last_batch_failed_count = EXCLUDED.last_batch_failed_count,
    updated_at = v_now;

  RETURN jsonb_build_object(
    'ok', TRUE,
    'snapshots_upserted', v_snapshot_count,
    'metas_upserted', v_meta_count
  );
END;
$$;

-- Restrict RPC execution strictly to service_role
REVOKE ALL ON FUNCTION public.acquire_market_data_scheduler_lease(TEXT, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.acquire_market_data_scheduler_lease(TEXT, INTEGER) TO service_role;

REVOKE ALL ON FUNCTION public.release_market_data_scheduler_lease(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.release_market_data_scheduler_lease(TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.commit_market_data_refresh_batch_atomic(TEXT, INTEGER, INTEGER, INTEGER, TIMESTAMPTZ, TIMESTAMPTZ, INTEGER, INTEGER, JSONB, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.commit_market_data_refresh_batch_atomic(TEXT, INTEGER, INTEGER, INTEGER, TIMESTAMPTZ, TIMESTAMPTZ, INTEGER, INTEGER, JSONB, JSONB) TO service_role;

-- Harden existing snapshot table privileges (preserve RLS; backend service_role only; no DELETE/TRUNCATE/REFERENCES/TRIGGER)
ALTER TABLE public.ai_universe_stock_snapshots ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  v_col TEXT;
BEGIN
  FOR v_col IN
    SELECT a.attname
    FROM pg_attribute a
    JOIN pg_class c ON c.oid = a.attrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relname = 'ai_universe_stock_snapshots'
      AND a.attnum > 0
      AND NOT a.attisdropped
      AND a.attacl IS NOT NULL
  LOOP
    EXECUTE format(
      'REVOKE ALL (%I) ON public.ai_universe_stock_snapshots FROM PUBLIC, anon, authenticated, service_role',
      v_col
    );
  END LOOP;
END;
$$;

REVOKE ALL ON public.ai_universe_stock_snapshots FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON public.ai_universe_stock_snapshots TO service_role;


COMMIT;

