-- Phase 26.2.49: Persistent Breakout-to-Retest Lifecycle Table (PREPARE ONLY — DO NOT AUTO-EXECUTE)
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

