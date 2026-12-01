-- Phase 23.1 — Production AI Stock Universe & OHLCV Pattern Snapshot Persistence
-- Stores validated 4H OHLCV snapshots and scan telemetry in Supabase so both Render and Vercel
-- recover the full AI Stock universe across restarts without depending on untracked local JSON files.

CREATE TABLE IF NOT EXISTS public.ai_universe_stock_snapshots (
  symbol TEXT PRIMARY KEY,
  company_name TEXT NOT NULL,
  exchange TEXT NOT NULL DEFAULT 'NSE',
  sector TEXT,
  current_price NUMERIC,
  data_timestamp_iso TIMESTAMPTZ,
  data_freshness TEXT NOT NULL DEFAULT 'DATA_INVALID' CHECK (
    data_freshness IN ('FRESH', 'STALE', 'DATA_INVALID')
  ),
  priority_score NUMERIC,
  ai_conviction_score NUMERIC,
  candles_4h JSONB NOT NULL DEFAULT '[]'::jsonb,
  source_provider TEXT NOT NULL DEFAULT 'UNKNOWN',
  last_scanned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ai_universe_stock_snapshots_freshness
  ON public.ai_universe_stock_snapshots (data_freshness, last_scanned_at DESC);

CREATE TABLE IF NOT EXISTS public.ai_universe_scan_metadata (
  id TEXT PRIMARY KEY DEFAULT 'AI_UNIVERSE_GLOBAL',
  total_universe_symbols INTEGER NOT NULL DEFAULT 0,
  total_symbols_fetched INTEGER NOT NULL DEFAULT 0,
  total_symbols_evaluated INTEGER NOT NULL DEFAULT 0,
  valid_market_data_count INTEGER NOT NULL DEFAULT 0,
  missing_data_count INTEGER NOT NULL DEFAULT 0,
  stale_data_count INTEGER NOT NULL DEFAULT 0,
  failed_symbol_count INTEGER NOT NULL DEFAULT 0,
  scan_completion_pct NUMERIC NOT NULL DEFAULT 0,
  scan_status TEXT NOT NULL DEFAULT 'UNINITIALIZED' CHECK (
    scan_status IN ('UNINITIALIZED', 'READY', 'REFRESHING', 'PARTIAL', 'STALE', 'UNAVAILABLE')
  ),
  last_successful_scan_at TIMESTAMPTZ,
  last_successful_universe_update_at TIMESTAMPTZ,
  last_error TEXT,
  data_source TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.ai_universe_scan_metadata (
  id,
  scan_status
)
VALUES (
  'AI_UNIVERSE_GLOBAL',
  'UNINITIALIZED'
)
ON CONFLICT (id) DO NOTHING;

-- Server-side service role access only; keep RLS enabled with no anon write access.
ALTER TABLE public.ai_universe_stock_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_universe_scan_metadata ENABLE ROW LEVEL SECURITY;

