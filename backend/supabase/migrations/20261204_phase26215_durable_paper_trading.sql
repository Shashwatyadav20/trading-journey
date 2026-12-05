-- Phase 26.2.15 — Durable Supabase Paper Trading Persistence & Atomic Trade Creation
-- IMPORTANT: Do NOT run against production without explicit operator authorization.
-- Paper trading only: real broker execution is permanently prohibited.

-- 1. Engine State & Configuration (Singleton/Keyed Authoritative State)
CREATE TABLE IF NOT EXISTS public.paper_engine_state (
  engine_key TEXT PRIMARY KEY DEFAULT 'PHASE15_GLOBAL',
  auto_paper_trading_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  entries_paused BOOLEAN NOT NULL DEFAULT FALSE,
  scanner_status TEXT NOT NULL DEFAULT 'STOPPED' CHECK (
    scanner_status IN ('ACTIVE', 'PAUSED', 'STOPPED', 'COMPLETED')
  ),
  last_scan_time_iso TIMESTAMPTZ,
  next_scan_time_iso TIMESTAMPTZ,
  starting_capital_inr NUMERIC(14, 2) NOT NULL DEFAULT 500000.00 CHECK (starting_capital_inr > 0),
  peak_equity_inr NUMERIC(14, 2) NOT NULL DEFAULT 500000.00 CHECK (peak_equity_inr >= 0),
  kill_switch_active BOOLEAN NOT NULL DEFAULT FALSE,
  kill_switch_state TEXT NOT NULL DEFAULT 'ARMED',
  risk_settings JSONB NOT NULL DEFAULT '{}'::jsonb,
  phase13_state JSONB NOT NULL DEFAULT '{}'::jsonb,
  phase14_state JSONB NOT NULL DEFAULT '{}'::jsonb,
  phase15_meta JSONB NOT NULL DEFAULT '{}'::jsonb,
  schema_version INTEGER NOT NULL DEFAULT 1 CHECK (schema_version >= 1),
  version BIGINT NOT NULL DEFAULT 1 CHECK (version >= 1),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Seed default fail-closed row (Auto Paper Trading OFF)
INSERT INTO public.paper_engine_state (
  engine_key,
  auto_paper_trading_enabled,
  entries_paused,
  scanner_status,
  kill_switch_active,
  kill_switch_state,
  schema_version,
  version
)
VALUES (
  'PHASE15_GLOBAL',
  FALSE,
  FALSE,
  'STOPPED',
  FALSE,
  'ARMED',
  1,
  1
)
ON CONFLICT (engine_key) DO NOTHING;

-- 2. Paper Positions (Explicit OPEN / CLOSED lifecycle)
CREATE TABLE IF NOT EXISTS public.paper_positions (
  trade_id TEXT PRIMARY KEY,
  engine_key TEXT NOT NULL DEFAULT 'PHASE15_GLOBAL'
    REFERENCES public.paper_engine_state(engine_key) ON DELETE RESTRICT,
  signal_id TEXT NOT NULL UNIQUE,
  symbol TEXT NOT NULL,
  company_name TEXT NOT NULL DEFAULT '',
  sector TEXT NOT NULL DEFAULT 'Unknown',
  strategy TEXT NOT NULL,
  side TEXT NOT NULL CHECK (side IN ('LONG', 'SHORT')),
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'CLOSED')),
  entry_price NUMERIC(14, 4) NOT NULL CHECK (entry_price > 0),
  current_market_price NUMERIC(14, 4) NOT NULL CHECK (current_market_price > 0),
  stop_loss_price NUMERIC(14, 4) NOT NULL CHECK (stop_loss_price > 0),
  target_price NUMERIC(14, 4) NOT NULL CHECK (target_price > 0),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  allocated_capital_inr NUMERIC(14, 2) NOT NULL CHECK (allocated_capital_inr > 0),
  risk_at_stop_inr NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (risk_at_stop_inr >= 0),
  unrealized_pnl_inr NUMERIC(14, 2) NOT NULL DEFAULT 0,
  opened_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  closed_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb
);

-- Prevent duplicate open positions for the same symbol in the same engine
CREATE UNIQUE INDEX IF NOT EXISTS idx_paper_positions_unique_open_symbol
  ON public.paper_positions (engine_key, symbol)
  WHERE status = 'OPEN';

CREATE INDEX IF NOT EXISTS idx_paper_positions_status
  ON public.paper_positions (engine_key, status, opened_at DESC);

-- 3. Closed Paper Trade Journal (Immutable Historical Ledger)
CREATE TABLE IF NOT EXISTS public.paper_trade_journal (
  journal_id TEXT PRIMARY KEY,
  trade_id TEXT NOT NULL UNIQUE
    REFERENCES public.paper_positions(trade_id) ON DELETE RESTRICT,
  engine_key TEXT NOT NULL DEFAULT 'PHASE15_GLOBAL'
    REFERENCES public.paper_engine_state(engine_key) ON DELETE RESTRICT,
  signal_id TEXT NOT NULL,
  symbol TEXT NOT NULL,
  company_name TEXT NOT NULL DEFAULT '',
  sector TEXT NOT NULL DEFAULT 'Unknown',
  strategy TEXT NOT NULL,
  side TEXT NOT NULL CHECK (side IN ('LONG', 'SHORT')),
  entry_price NUMERIC(14, 4) NOT NULL CHECK (entry_price > 0),
  exit_price NUMERIC(14, 4) NOT NULL CHECK (exit_price > 0),
  stop_loss_price NUMERIC(14, 4) NOT NULL CHECK (stop_loss_price > 0),
  target_price NUMERIC(14, 4) NOT NULL CHECK (target_price > 0),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  allocated_capital_inr NUMERIC(14, 2) NOT NULL CHECK (allocated_capital_inr > 0),
  realized_pnl_inr NUMERIC(14, 2) NOT NULL,
  realized_pnl_pct NUMERIC(10, 4) NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('WIN', 'LOSS', 'BREAKEVEN')),
  exit_reason TEXT NOT NULL,
  opened_at TIMESTAMPTZ NOT NULL,
  closed_at TIMESTAMPTZ NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_paper_trade_journal_closed
  ON public.paper_trade_journal (engine_key, closed_at DESC);

-- 4. Processed Signals (Idempotency Registry)
CREATE TABLE IF NOT EXISTS public.paper_processed_signals (
  signal_id TEXT PRIMARY KEY,
  engine_key TEXT NOT NULL DEFAULT 'PHASE15_GLOBAL'
    REFERENCES public.paper_engine_state(engine_key) ON DELETE RESTRICT,
  symbol TEXT NOT NULL,
  trade_id TEXT REFERENCES public.paper_positions(trade_id) ON DELETE SET NULL,
  stage TEXT NOT NULL,
  status_reason TEXT NOT NULL DEFAULT '',
  processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  payload JSONB NOT NULL DEFAULT '{}'::jsonb
);

-- 5. Append-Only Audit Events
CREATE TABLE IF NOT EXISTS public.paper_audit_events (
  event_id TEXT PRIMARY KEY,
  engine_key TEXT NOT NULL DEFAULT 'PHASE15_GLOBAL'
    REFERENCES public.paper_engine_state(engine_key) ON DELETE RESTRICT,
  signal_id TEXT,
  trade_id TEXT,
  symbol TEXT NOT NULL,
  stage TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_paper_audit_events_created
  ON public.paper_audit_events (engine_key, created_at DESC);

CREATE OR REPLACE FUNCTION public.prevent_paper_audit_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'paper_audit_events is append-only; UPDATE and DELETE are prohibited';
END;
$$;

DROP TRIGGER IF EXISTS trg_paper_audit_events_immutable ON public.paper_audit_events;
CREATE TRIGGER trg_paper_audit_events_immutable
  BEFORE UPDATE OR DELETE ON public.paper_audit_events
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_paper_audit_mutation();

-- 6. Row-Level Security (Server-Side Service-Role Access Only; Deny-All Public/Anon)
ALTER TABLE public.paper_engine_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.paper_positions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.paper_trade_journal ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.paper_processed_signals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.paper_audit_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.paper_engine_state FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.paper_positions FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.paper_trade_journal FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.paper_processed_signals FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.paper_audit_events FROM PUBLIC, anon, authenticated;

-- 7. Atomic Paper Trade Creation RPC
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
SET search_path = public
AS $$
DECLARE
  v_state public.paper_engine_state%ROWTYPE;
  v_open_count INTEGER;
  v_existing_signal TEXT;
  v_existing_symbol TEXT;
  v_event_id TEXT;
BEGIN
  -- 1. Lock authoritative engine state row
  SELECT * INTO v_state
  FROM public.paper_engine_state
  WHERE engine_key = p_engine_key
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'ENGINE_STATE_MISSING');
  END IF;

  -- 2. Verify Auto Paper Trading enabled
  IF v_state.auto_paper_trading_enabled IS NOT TRUE THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'AUTO_PAPER_TRADING_DISABLED');
  END IF;

  -- 3. Verify entries not paused
  IF v_state.entries_paused IS TRUE THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'ENTRIES_PAUSED');
  END IF;

  -- 4. Verify Kill Switch inactive
  IF v_state.kill_switch_active IS TRUE THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'KILL_SWITCH_ACTIVE');
  END IF;

  -- 5. Verify market data freshness & mandatory SL/TP
  IF p_data_freshness <> 'FRESH' THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'DATA_NOT_FRESH');
  END IF;

  IF p_entry_price <= 0 OR p_stop_loss_price <= 0 OR p_target_price <= 0 OR p_quantity <= 0 THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'INVALID_MANDATORY_RISK_PARAMETERS');
  END IF;

  IF p_side = 'LONG' AND NOT (p_stop_loss_price < p_entry_price AND p_target_price > p_entry_price) THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'INVALID_LONG_SL_TP_ORDERING');
  END IF;

  IF p_side = 'SHORT' AND NOT (p_stop_loss_price > p_entry_price AND p_target_price < p_entry_price) THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'INVALID_SHORT_SL_TP_ORDERING');
  END IF;

  -- 6. Check duplicate signal ID
  SELECT signal_id INTO v_existing_signal
  FROM public.paper_processed_signals
  WHERE signal_id = p_signal_id;

  IF FOUND THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'DUPLICATE_SIGNAL_ID');
  END IF;

  -- 7. Check duplicate open symbol & max simultaneous positions
  SELECT trade_id INTO v_existing_symbol
  FROM public.paper_positions
  WHERE engine_key = p_engine_key
    AND symbol = p_symbol
    AND status = 'OPEN';

  IF FOUND THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'DUPLICATE_OPEN_SYMBOL');
  END IF;

  SELECT COUNT(*) INTO v_open_count
  FROM public.paper_positions
  WHERE engine_key = p_engine_key
    AND status = 'OPEN';

  IF v_open_count >= p_max_simultaneous_positions THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'MAX_SIMULTANEOUS_POSITIONS_EXCEEDED');
  END IF;

  -- 8. Insert position, processed signal, and append-only audit event atomically
  INSERT INTO public.paper_positions (
    trade_id, engine_key, signal_id, symbol, company_name, sector, strategy, side,
    status, entry_price, current_market_price, stop_loss_price, target_price,
    quantity, allocated_capital_inr, risk_at_stop_inr, unrealized_pnl_inr,
    opened_at, updated_at, metadata
  ) VALUES (
    p_trade_id, p_engine_key, p_signal_id, p_symbol, p_company_name, p_sector, p_strategy, p_side,
    'OPEN', p_entry_price, p_entry_price, p_stop_loss_price, p_target_price,
    p_quantity, p_allocated_capital_inr, p_risk_at_stop_inr, 0,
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

  -- 9. Bump optimistic state version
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
