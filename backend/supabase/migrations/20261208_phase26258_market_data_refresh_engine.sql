-- Phase 26.2.58: NSE Market Data Freshness Engine Tables (PREPARE ONLY — DO NOT AUTO-EXECUTE)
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

