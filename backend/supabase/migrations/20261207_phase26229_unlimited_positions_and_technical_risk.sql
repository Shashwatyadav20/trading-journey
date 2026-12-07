-- Phase 26.2.29 — Unlimited Simultaneous Positions & Removal of ₹5,000 Aggregate Open-Risk Cap
-- Preserves: Daily Max Loss ₹5,000, Portfolio Exposure ₹3,00,000, Sector Exposure ₹1,50,000,
-- Single-Symbol Exposure ₹1,00,000, Kill Switch, Duplicate Signal Protection, Mandatory SL/TP.
-- IMPORTANT: Do NOT execute against production without explicit operator authorization.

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
  p_max_simultaneous_positions INTEGER DEFAULT NULL,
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
  IF p_engine_key IS NULL OR LENGTH(TRIM(p_engine_key)) = 0
     OR p_trade_id IS NULL OR LENGTH(TRIM(p_trade_id)) = 0
     OR p_signal_id IS NULL OR LENGTH(TRIM(p_signal_id)) = 0
     OR p_symbol IS NULL OR LENGTH(TRIM(p_symbol)) = 0
     OR p_opened_at IS NULL THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'MISSING_REQUIRED_IDENTIFIER_OR_TIMESTAMP');
  END IF;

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

  IF v_state.auto_paper_trading_enabled IS NOT TRUE THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'AUTO_PAPER_TRADING_DISABLED');
  END IF;

  IF v_state.entries_paused IS TRUE THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'ENTRIES_PAUSED');
  END IF;

  IF v_state.kill_switch_active IS TRUE THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'KILL_SWITCH_ACTIVE');
  END IF;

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

  v_calc_allocated := ROUND(p_entry_price * p_quantity, 2);
  v_calc_risk := ROUND(ABS(p_entry_price - p_stop_loss_price) * p_quantity, 2);

  v_max_per_trade_risk := LEAST(2500, COALESCE((v_state.risk_settings->>'maxRiskPerTradeInr')::NUMERIC, 2500));
  v_max_total_risk := NULLIF((v_state.risk_settings->>'maxTotalOpenPositionRiskInr')::NUMERIC, 0);
  v_max_daily_loss := LEAST(5000, COALESCE((v_state.risk_settings->>'dailyMaxLossInr')::NUMERIC, 5000));
  v_max_portfolio_exp := LEAST(300000, COALESCE((v_state.risk_settings->>'maxPortfolioExposureInr')::NUMERIC, 300000));
  v_max_sector_exp := LEAST(150000, COALESCE((v_state.risk_settings->>'maxSectorExposureInr')::NUMERIC, 150000));
  v_max_symbol_exp := LEAST(100000, COALESCE((v_state.risk_settings->>'maxSingleSymbolExposureInr')::NUMERIC, 100000));
  v_max_positions := COALESCE(
    p_max_simultaneous_positions,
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

  SELECT signal_id INTO v_existing_signal
  FROM public.paper_processed_signals
  WHERE signal_id = p_signal_id;

  IF FOUND THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'DUPLICATE_SIGNAL_ID');
  END IF;

  SELECT trade_id INTO v_existing_symbol
  FROM public.paper_positions
  WHERE engine_key = p_engine_key
    AND symbol = p_symbol
    AND status = 'OPEN';

  IF FOUND THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'DUPLICATE_OPEN_SYMBOL');
  END IF;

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

  IF v_max_positions IS NOT NULL AND v_max_positions > 0 AND v_open_count >= v_max_positions THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'MAX_SIMULTANEOUS_POSITIONS_EXCEEDED');
  END IF;

  IF v_max_total_risk IS NOT NULL AND v_max_total_risk > 0 AND (v_open_risk + v_calc_risk) > v_max_total_risk THEN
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

  SELECT COALESCE(SUM(realized_pnl_inr), 0) INTO v_daily_realized_pnl
  FROM public.paper_trade_journal
  WHERE engine_key = p_engine_key
    AND (closed_at AT TIME ZONE 'Asia/Kolkata')::date = (p_opened_at AT TIME ZONE 'Asia/Kolkata')::date;

  IF v_daily_realized_pnl <= (-1 * v_max_daily_loss) THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'DAILY_LOSS_LIMIT_EXCEEDED');
  END IF;

  IF (v_daily_realized_pnl - v_calc_risk) < (-1 * v_max_daily_loss) THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'DAILY_LOSS_BUDGET_EXCEEDED');
  END IF;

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

