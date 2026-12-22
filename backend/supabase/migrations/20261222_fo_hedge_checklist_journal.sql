-- Durable Supabase persistence for the FO_HEDGE_CHECKLIST 50-trade paper journal.
-- Paper-trading only: enforces paper_only = true, nullable user_id for legacy/desk rows,
-- owner-scoped RLS for authenticated sessions, and idempotent client_trade_id deduplication.

BEGIN;

CREATE TABLE IF NOT EXISTS public.fo_hedge_checklist_journal (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_trade_id TEXT,
  user_id UUID REFERENCES auth.users(id),
  trade_date DATE NOT NULL DEFAULT CURRENT_DATE,
  symbol TEXT NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('LONG', 'SHORT')),
  score_out_of_7 SMALLINT NOT NULL DEFAULT 0 CHECK (score_out_of_7 >= 0 AND score_out_of_7 <= 7),
  entry_price NUMERIC(14, 4),
  stop_loss NUMERIC(14, 4),
  target_price NUMERIC(14, 4),
  hedge_structure TEXT CHECK (
    hedge_structure IS NULL
    OR hedge_structure IN ('PROTECTIVE_PUT', 'PUT_SPREAD', 'COLLAR')
  ),
  india_vix NUMERIC(8, 3),
  lots INTEGER NOT NULL DEFAULT 0 CHECK (lots >= 0),
  risk_amount_inr NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (risk_amount_inr >= 0),
  stt_inr NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (stt_inr >= 0),
  brokerage_inr NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (brokerage_inr >= 0),
  slippage_inr NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (slippage_inr >= 0),
  gross_pnl_inr NUMERIC(14, 2) NOT NULL DEFAULT 0,
  charges_inr NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (charges_inr >= 0),
  net_pnl_inr NUMERIC(14, 2) NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'CLOSED' CHECK (status IN ('OPEN', 'CLOSED')),
  notes TEXT,
  paper_only BOOLEAN NOT NULL DEFAULT true CHECK (paper_only = true),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_fo_hedge_journal_user_created
  ON public.fo_hedge_checklist_journal (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_fo_hedge_journal_status_date
  ON public.fo_hedge_checklist_journal (status, trade_date DESC);

CREATE UNIQUE INDEX IF NOT EXISTS uq_fo_hedge_journal_user_client_id
  ON public.fo_hedge_checklist_journal (user_id, client_trade_id)
  WHERE user_id IS NOT NULL AND client_trade_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_fo_hedge_journal_null_client_id
  ON public.fo_hedge_checklist_journal (client_trade_id)
  WHERE user_id IS NULL AND client_trade_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.set_fo_hedge_checklist_journal_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_fo_hedge_checklist_journal_updated_at
  ON public.fo_hedge_checklist_journal;

CREATE TRIGGER trg_fo_hedge_checklist_journal_updated_at
  BEFORE UPDATE ON public.fo_hedge_checklist_journal
  FOR EACH ROW
  EXECUTE FUNCTION public.set_fo_hedge_checklist_journal_updated_at();

ALTER TABLE public.fo_hedge_checklist_journal ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.fo_hedge_checklist_journal FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.fo_hedge_checklist_journal TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.fo_hedge_checklist_journal TO service_role;

DROP POLICY IF EXISTS fo_hedge_journal_select_own ON public.fo_hedge_checklist_journal;
CREATE POLICY fo_hedge_journal_select_own
  ON public.fo_hedge_checklist_journal
  FOR SELECT
  TO authenticated
  USING (user_id IS NOT NULL AND (select auth.uid()) = user_id);

DROP POLICY IF EXISTS fo_hedge_journal_insert_own ON public.fo_hedge_checklist_journal;
CREATE POLICY fo_hedge_journal_insert_own
  ON public.fo_hedge_checklist_journal
  FOR INSERT
  TO authenticated
  WITH CHECK (user_id IS NOT NULL AND (select auth.uid()) = user_id);

DROP POLICY IF EXISTS fo_hedge_journal_update_own ON public.fo_hedge_checklist_journal;
CREATE POLICY fo_hedge_journal_update_own
  ON public.fo_hedge_checklist_journal
  FOR UPDATE
  TO authenticated
  USING (user_id IS NOT NULL AND (select auth.uid()) = user_id)
  WITH CHECK (user_id IS NOT NULL AND (select auth.uid()) = user_id);

DROP POLICY IF EXISTS fo_hedge_journal_delete_own ON public.fo_hedge_checklist_journal;
CREATE POLICY fo_hedge_journal_delete_own
  ON public.fo_hedge_checklist_journal
  FOR DELETE
  TO authenticated
  USING (user_id IS NOT NULL AND (select auth.uid()) = user_id);

COMMIT;

