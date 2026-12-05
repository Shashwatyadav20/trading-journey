-- Phase 26.2.17 — Production Blocker Remediation: RPC Security, DB Risk Enforcement & Atomic Closure
-- IMPORTANT: Do NOT execute against production without explicit operator authorization.

-- 1. Lock down trigger helper function
REVOKE ALL ON FUNCTION public.prevent_paper_audit_mutation() FROM PUBLIC, anon, authenticated;

-- 2. Replace create_paper_trade_atomic with full DB-level risk enforcement
CREATE OR REPLACE FUNCTION public.create_paper_trade_atomic(
  p_engine_key TEXT,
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
  p_max_simultaneous_positions INTEGER DEFAULT 3,
  p_opened_at TIMESTAMPTZ DEFAULT NOW(),
  p_metadata JSONB DEFAULT '{}'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_state public.paper_engine_state%ROWTYPE;
  v_open_count INTEGER;
  v_open_risk NUMERIC;
  v_open_exposure NUMERIC;
  v_sector_exposure NUMERIC;
  v_symbol_exposure NUMERIC;
  v_daily_realized_pnl NUMERIC;
  v_calc_allocated NUMERIC;
  v_calc_risk NUMERIC;
  v_max_per_trade_risk NUMERIC;
  v_max_total_risk NUMERIC;
  v_max_daily_loss NUMERIC;
  v_max_portfolio_exp NUMERIC;
  v_max_sector_exp NUMERIC;
  v_max_symbol_exp NUMERIC;
  v_max_positions INTEGER;
  v_existing_signal TEXT;
  v_existing_symbol TEXT;
  v_event_id TEXT;
  v_trusted_sector TEXT;
BEGIN
  -- 0. Explicit NULL / empty-input validation before any lock or query
  IF p_engine_key IS NULL OR LENGTH(TRIM(p_engine_key)) = 0
     OR p_trade_id IS NULL OR LENGTH(TRIM(p_trade_id)) = 0
     OR p_signal_id IS NULL OR LENGTH(TRIM(p_signal_id)) = 0
     OR p_symbol IS NULL OR LENGTH(TRIM(p_symbol)) = 0
     OR p_opened_at IS NULL THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'MISSING_REQUIRED_IDENTIFIER_OR_TIMESTAMP');
  END IF;

  -- 1. Lock authoritative engine state row
  SELECT * INTO v_state
  FROM public.paper_engine_state
  WHERE engine_key = p_engine_key
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'ENGINE_STATE_MISSING');
  END IF;

  IF v_state.risk_settings IS NULL OR jsonb_typeof(v_state.risk_settings) <> 'object' THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'INVALID_RISK_CONFIG');
  END IF;

  -- 2. Verify Auto Paper Trading, Entries Paused, Kill Switch
  IF v_state.auto_paper_trading_enabled IS NOT TRUE THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'AUTO_PAPER_TRADING_DISABLED');
  END IF;

  IF v_state.entries_paused IS TRUE THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'ENTRIES_PAUSED');
  END IF;

  IF v_state.kill_switch_active IS TRUE THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'KILL_SWITCH_ACTIVE');
  END IF;

  -- 3. Verify market data freshness & mandatory SL/TP ordering (explicit NULL checks)
  IF p_data_freshness IS NULL OR p_data_freshness <> 'FRESH' THEN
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

  -- 4. Compute authoritative risk & exposure from entry, SL, and quantity
  v_calc_allocated := ROUND(p_entry_price * p_quantity, 2);
  v_calc_risk := ROUND(ABS(p_entry_price - p_stop_loss_price) * p_quantity, 2);

  -- Authoritative hard limits (never exceeded even if settings attempt higher values)
  v_max_per_trade_risk := LEAST(2500, COALESCE((v_state.risk_settings->>'maxRiskPerTradeInr')::NUMERIC, 2500));
  v_max_total_risk := LEAST(5000, COALESCE((v_state.risk_settings->>'maxTotalOpenPositionRiskInr')::NUMERIC, 5000));
  v_max_daily_loss := LEAST(5000, COALESCE((v_state.risk_settings->>'dailyMaxLossInr')::NUMERIC, 5000));
  v_max_portfolio_exp := LEAST(300000, COALESCE((v_state.risk_settings->>'maxPortfolioExposureInr')::NUMERIC, 300000));
  v_max_sector_exp := LEAST(150000, COALESCE((v_state.risk_settings->>'maxSectorExposureInr')::NUMERIC, 150000));
  v_max_symbol_exp := LEAST(100000, COALESCE((v_state.risk_settings->>'maxSingleSymbolExposureInr')::NUMERIC, 100000));
  v_max_positions := LEAST(3, COALESCE(p_max_simultaneous_positions, 3), COALESCE((v_state.risk_settings->>'maxSimultaneousPositions')::INTEGER, 3));

  IF v_calc_risk > v_max_per_trade_risk THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'PER_TRADE_RISK_EXCEEDED');
  END IF;

  -- 4b. Resolve trusted server-side sector from ai_universe_stock_snapshots;
  --     never trust caller-provided p_sector when DB lookup fails (isolated bucket).
  SELECT NULLIF(TRIM(sector), '') INTO v_trusted_sector
  FROM public.ai_universe_stock_snapshots
  WHERE symbol = p_symbol
  LIMIT 1;
  v_trusted_sector := COALESCE(v_trusted_sector, 'UNKNOWN_ISOLATED');

  -- 5. Check duplicate signal ID
  SELECT signal_id INTO v_existing_signal
  FROM public.paper_processed_signals
  WHERE signal_id = p_signal_id;

  IF FOUND THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'DUPLICATE_SIGNAL_ID');
  END IF;

  -- 6. Check duplicate open symbol
  SELECT trade_id INTO v_existing_symbol
  FROM public.paper_positions
  WHERE engine_key = p_engine_key
    AND symbol = p_symbol
    AND status = 'OPEN';

  IF FOUND THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'DUPLICATE_OPEN_SYMBOL');
  END IF;

  -- 7. Aggregate authoritative open positions under engine lock
  SELECT
    COUNT(*),
    COALESCE(SUM(risk_at_stop_inr), 0),
    COALESCE(SUM(allocated_capital_inr), 0),
    COALESCE(SUM(allocated_capital_inr) FILTER (WHERE sector = v_trusted_sector), 0),
    COALESCE(SUM(allocated_capital_inr) FILTER (WHERE symbol = p_symbol), 0)
  INTO
    v_open_count,
    v_open_risk,
    v_open_exposure,
    v_sector_exposure,
    v_symbol_exposure
  FROM public.paper_positions
  WHERE engine_key = p_engine_key
    AND status = 'OPEN';

  IF v_open_count >= v_max_positions THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'MAX_SIMULTANEOUS_POSITIONS_EXCEEDED');
  END IF;

  IF (v_open_risk + v_calc_risk) > v_max_total_risk THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'TOTAL_OPEN_RISK_EXCEEDED');
  END IF;

  IF (v_open_exposure + v_calc_allocated) > v_max_portfolio_exp THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'PORTFOLIO_EXPOSURE_EXCEEDED');
  END IF;

  IF (v_sector_exposure + v_calc_allocated) > v_max_sector_exp THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'SECTOR_EXPOSURE_EXCEEDED');
  END IF;

  IF (v_symbol_exposure + v_calc_allocated) > v_max_symbol_exp THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'SYMBOL_EXPOSURE_EXCEEDED');
  END IF;

  -- 8. Check daily realized loss limit from authoritative closed journal for today (IST)
  SELECT COALESCE(SUM(realized_pnl_inr), 0) INTO v_daily_realized_pnl
  FROM public.paper_trade_journal
  WHERE engine_key = p_engine_key
    AND (closed_at AT TIME ZONE 'Asia/Kolkata')::date = (p_opened_at AT TIME ZONE 'Asia/Kolkata')::date;

  IF v_daily_realized_pnl <= (-1 * v_max_daily_loss) THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'DAILY_LOSS_LIMIT_EXCEEDED');
  END IF;

  IF (v_daily_realized_pnl - (v_open_risk + v_calc_risk)) < (-1 * v_max_daily_loss) THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'DAILY_LOSS_BUDGET_EXCEEDED');
  END IF;

  -- 9. Insert position, processed signal, and append-only audit event atomically
  INSERT INTO public.paper_positions (
    trade_id, engine_key, signal_id, symbol, company_name, sector, strategy, side,
    status, entry_price, current_market_price, stop_loss_price, target_price,
    quantity, allocated_capital_inr, risk_at_stop_inr, unrealized_pnl_inr,
    opened_at, updated_at, metadata
  ) VALUES (
    p_trade_id, p_engine_key, p_signal_id, p_symbol, p_company_name, v_trusted_sector, p_strategy, p_side,
    'OPEN', p_entry_price, p_entry_price, p_stop_loss_price, p_target_price,
    p_quantity, v_calc_allocated, v_calc_risk, 0,
    p_opened_at, NOW(), p_metadata
  );

  INSERT INTO public.paper_processed_signals (
    signal_id, engine_key, symbol, trade_id, stage, status_reason, processed_at, payload
  ) VALUES (
    p_signal_id, p_engine_key, p_symbol, p_trade_id, 'PAPER_ORDER_EXECUTED', 'ATOMIC_RPC_CREATED', p_opened_at, p_metadata
  );

  v_event_id := 'EVT-' || p_trade_id || '-' || extract(epoch from clock_timestamp())::bigint::text;
  INSERT INTO public.paper_audit_events (
    event_id, engine_key, signal_id, trade_id, symbol, stage, detail, metadata, created_at
  ) VALUES (
    v_event_id, p_engine_key, p_signal_id, p_trade_id, p_symbol, 'PAPER_ORDER_EXECUTED',
    'Atomic paper trade created via create_paper_trade_atomic', p_metadata, p_opened_at
  );

  -- 10. Bump optimistic state version
  UPDATE public.paper_engine_state
  SET version = version + 1,
      updated_at = NOW()
  WHERE engine_key = p_engine_key;

  RETURN jsonb_build_object(
    'ok', TRUE,
    'tradeId', p_trade_id,
    'signalId', p_signal_id,
    'version', v_state.version + 1
  );
END;
$$;

REVOKE ALL ON FUNCTION public.create_paper_trade_atomic(
  TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT,
  NUMERIC, NUMERIC, NUMERIC, INTEGER, NUMERIC, NUMERIC,
  TEXT, INTEGER, TIMESTAMPTZ, JSONB
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.create_paper_trade_atomic(
  TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT,
  NUMERIC, NUMERIC, NUMERIC, INTEGER, NUMERIC, NUMERIC,
  TEXT, INTEGER, TIMESTAMPTZ, JSONB
) TO service_role;

-- 3. Atomic Position Closure RPC (Idempotent)
CREATE OR REPLACE FUNCTION public.close_paper_trade_atomic(
  p_engine_key TEXT,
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
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_state public.paper_engine_state%ROWTYPE;
  v_pos public.paper_positions%ROWTYPE;
  v_existing_journal TEXT;
  v_realized_pnl NUMERIC;
  v_realized_pnl_pct NUMERIC;
  v_outcome TEXT;
  v_event_id TEXT;
  v_updated_rows INTEGER;
BEGIN
  IF p_engine_key IS NULL OR LENGTH(TRIM(p_engine_key)) = 0
     OR p_trade_id IS NULL OR LENGTH(TRIM(p_trade_id)) = 0
     OR p_journal_id IS NULL OR LENGTH(TRIM(p_journal_id)) = 0
     OR p_closed_at IS NULL THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'MISSING_REQUIRED_CLOSURE_PARAMETERS');
  END IF;

  IF p_exit_price IS NULL OR p_exit_price <= 0 THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'INVALID_EXIT_PRICE');
  END IF;

  IF p_exit_reason IS NULL OR LENGTH(TRIM(p_exit_reason)) = 0 THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'EXIT_REASON_REQUIRED');
  END IF;

  -- Lock engine state and position row
  SELECT * INTO v_state
  FROM public.paper_engine_state
  WHERE engine_key = p_engine_key
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'ENGINE_STATE_MISSING');
  END IF;

  SELECT * INTO v_pos
  FROM public.paper_positions
  WHERE trade_id = p_trade_id
    AND engine_key = p_engine_key
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'POSITION_NOT_FOUND');
  END IF;

  -- Idempotent closure: if already CLOSED with existing journal, return idempotent success
  IF v_pos.status = 'CLOSED' THEN
    SELECT journal_id INTO v_existing_journal
    FROM public.paper_trade_journal
    WHERE trade_id = p_trade_id;

    IF FOUND THEN
      RETURN jsonb_build_object(
        'ok', TRUE,
        'idempotent', TRUE,
        'tradeId', p_trade_id,
        'journalId', v_existing_journal,
        'status', 'CLOSED',
        'version', v_state.version
      );
    END IF;
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'INCONSISTENT_CLOSED_POSITION_WITHOUT_JOURNAL');
  END IF;

  IF v_pos.status IS NULL OR v_pos.status <> 'OPEN' THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'INVALID_POSITION_STATUS');
  END IF;

  IF v_pos.side IS NULL OR v_pos.side NOT IN ('LONG', 'SHORT') THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'INVALID_POSITION_SIDE');
  END IF;

  IF v_pos.side = 'LONG' THEN
    v_realized_pnl := ROUND((p_exit_price - v_pos.entry_price) * v_pos.quantity, 2);
  ELSIF v_pos.side = 'SHORT' THEN
    v_realized_pnl := ROUND((v_pos.entry_price - p_exit_price) * v_pos.quantity, 2);
  END IF;

  v_realized_pnl_pct := CASE
    WHEN v_pos.allocated_capital_inr > 0
      THEN ROUND((v_realized_pnl / v_pos.allocated_capital_inr) * 100, 4)
    ELSE 0
  END;

  v_outcome := CASE
    WHEN v_realized_pnl > 0 THEN 'WIN'
    WHEN v_realized_pnl < 0 THEN 'LOSS'
    ELSE 'BREAKEVEN'
  END;

  UPDATE public.paper_positions
  SET status = 'CLOSED',
      current_market_price = p_exit_price,
      unrealized_pnl_inr = 0,
      closed_at = p_closed_at,
      updated_at = NOW()
  WHERE trade_id = p_trade_id
    AND engine_key = p_engine_key
    AND status = 'OPEN';

  GET DIAGNOSTICS v_updated_rows = ROW_COUNT;
  IF v_updated_rows <> 1 THEN
    RAISE EXCEPTION 'close_paper_trade_atomic expected 1 updated row for trade %, got %', p_trade_id, v_updated_rows;
  END IF;

  INSERT INTO public.paper_trade_journal (
    journal_id, trade_id, engine_key, signal_id, symbol, company_name, sector, strategy, side,
    entry_price, exit_price, stop_loss_price, target_price, quantity, allocated_capital_inr,
    realized_pnl_inr, realized_pnl_pct, outcome, exit_reason, opened_at, closed_at, metadata
  ) VALUES (
    p_journal_id, v_pos.trade_id, v_pos.engine_key, v_pos.signal_id, v_pos.symbol,
    v_pos.company_name, v_pos.sector, v_pos.strategy, v_pos.side,
    v_pos.entry_price, p_exit_price, v_pos.stop_loss_price, v_pos.target_price,
    v_pos.quantity, v_pos.allocated_capital_inr,
    v_realized_pnl, v_realized_pnl_pct, v_outcome, p_exit_reason,
    v_pos.opened_at, p_closed_at, p_metadata
  );

  v_event_id := 'EVT-CLOSE-' || p_trade_id || '-' || extract(epoch from clock_timestamp())::bigint::text;
  INSERT INTO public.paper_audit_events (
    event_id, engine_key, signal_id, trade_id, symbol, stage, detail, metadata, created_at
  ) VALUES (
    v_event_id, v_pos.engine_key, v_pos.signal_id, v_pos.trade_id, v_pos.symbol, 'JOURNAL_SAVED',
    p_exit_reason, p_metadata, p_closed_at
  );

  UPDATE public.paper_engine_state
  SET version = version + 1,
      updated_at = NOW()
  WHERE engine_key = p_engine_key;

  RETURN jsonb_build_object(
    'ok', TRUE,
    'idempotent', FALSE,
    'tradeId', v_pos.trade_id,
    'journalId', p_journal_id,
    'realizedPnlInr', v_realized_pnl,
    'outcome', v_outcome,
    'version', v_state.version + 1
  );
END;
$$;

REVOKE ALL ON FUNCTION public.close_paper_trade_atomic(
  TEXT, TEXT, TEXT, NUMERIC, TEXT, TIMESTAMPTZ, JSONB
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.close_paper_trade_atomic(
  TEXT, TEXT, TEXT, NUMERIC, TEXT, TIMESTAMPTZ, JSONB
) TO service_role;
