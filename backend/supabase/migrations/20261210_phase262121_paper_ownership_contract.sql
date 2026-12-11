-- Phase 26.2.121 — Contract Migration: Drop Legacy Unscoped Paper RPC Overloads
-- NOTE: Prepared locally ONLY. Do NOT execute until:
--   1. 20261210_phase262121_paper_ownership_expand.sql has been applied.
--   2. All backend instances have been deployed with Phase 26.2.113+ / 26.2.121 code.
--   3. All callers are verified to pass p_user_id (or use close_legacy_null_owner_paper_trade_atomic).
--
-- Preserves:
--   - public.create_paper_trade_atomic(TEXT, UUID, ...)
--   - public.close_paper_trade_atomic(TEXT, UUID, ...)
--   - public.close_legacy_null_owner_paper_trade_atomic(TEXT, TEXT, ...)
--   - Least-privilege service_role-only EXECUTE ACLs.

BEGIN;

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

-- Re-assert least-privilege EXECUTE grants on remaining user-scoped and legacy RPCs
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

REVOKE ALL ON FUNCTION public.close_legacy_null_owner_paper_trade_atomic(
  TEXT, TEXT, TEXT, NUMERIC, TEXT, TEXT, TIMESTAMPTZ, JSONB
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.close_legacy_null_owner_paper_trade_atomic(
  TEXT, TEXT, TEXT, NUMERIC, TEXT, TEXT, TIMESTAMPTZ, JSONB
) TO service_role;

COMMIT;

