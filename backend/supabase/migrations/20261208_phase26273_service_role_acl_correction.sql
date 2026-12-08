-- Phase 26.2: Standalone Post-Migration Service Role ACL Correction
-- PREPARE ONLY — DO NOT AUTO-EXECUTE
-- Target tables:
--   1. public.ai_breakout_retest_lifecycles
--   2. public.ai_market_data_refresh_state
--   3. public.ai_market_data_symbol_meta
-- Preserves existing RLS policies, table structure, and application data.

BEGIN;

DO $$
DECLARE
  v_table TEXT;
  v_col TEXT;
BEGIN
  FOREACH v_table IN ARRAY ARRAY[
    'ai_breakout_retest_lifecycles',
    'ai_market_data_refresh_state',
    'ai_market_data_symbol_meta'
  ]
  LOOP
    -- Revoke any explicit column-level ACLs granted to service_role
    FOR v_col IN
      SELECT a.attname
      FROM pg_attribute a
      JOIN pg_class c ON c.oid = a.attrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public'
        AND c.relname = v_table
        AND a.attnum > 0
        AND NOT a.attisdropped
        AND a.attacl IS NOT NULL
    LOOP
      EXECUTE format(
        'REVOKE ALL (%I) ON public.%I FROM service_role',
        v_col,
        v_table
      );
    END LOOP;
  END LOOP;
END;
$$;

REVOKE ALL ON public.ai_breakout_retest_lifecycles FROM service_role;
GRANT SELECT, INSERT, UPDATE ON public.ai_breakout_retest_lifecycles TO service_role;

REVOKE ALL ON public.ai_market_data_refresh_state FROM service_role;
GRANT SELECT, INSERT, UPDATE ON public.ai_market_data_refresh_state TO service_role;

REVOKE ALL ON public.ai_market_data_symbol_meta FROM service_role;
GRANT SELECT, INSERT, UPDATE ON public.ai_market_data_symbol_meta TO service_role;

COMMIT;

