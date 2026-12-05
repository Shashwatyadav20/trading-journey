-- Phase 5.1 — Isolated Experimental Paper Trading Engine Tables
-- Preserves RETIRED_RESEARCH_ONLY manifests and does not alter legacy trades or risk tables.

CREATE TABLE IF NOT EXISTS experimental_paper_config (
  strategy_id TEXT PRIMARY KEY,
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by TEXT
);

INSERT INTO experimental_paper_config (strategy_id, enabled, updated_by)
VALUES
  ('STRATEGY_01', FALSE, 'SYSTEM_DEFAULT_OFF'),
  ('STRATEGY_02', FALSE, 'SYSTEM_BLOCKED_DEFAULT_OFF')
ON CONFLICT (strategy_id) DO NOTHING;

CREATE TABLE IF NOT EXISTS experimental_paper_trades (
  trade_id TEXT PRIMARY KEY,
  idempotency_key TEXT NOT NULL UNIQUE,
  strategy_id TEXT NOT NULL,
  strategy_name TEXT NOT NULL,
  experimental_paper_mode BOOLEAN NOT NULL DEFAULT TRUE CHECK (experimental_paper_mode = TRUE),
  desk TEXT NOT NULL CHECK (desk IN ('SWING', 'FNO')),
  underlying TEXT NOT NULL,
  instrument_type TEXT NOT NULL CHECK (instrument_type IN ('EQUITY', 'CE', 'PE', 'FUTIDX', 'SPREAD')),
  contract_identifier TEXT NOT NULL,
  expiry_iso TEXT,
  strike NUMERIC,
  lot_size INTEGER NOT NULL DEFAULT 1 CHECK (lot_size >= 1),
  side TEXT NOT NULL CHECK (side IN ('LONG', 'SHORT')),
  entry_price NUMERIC NOT NULL CHECK (entry_price > 0),
  current_price NUMERIC NOT NULL CHECK (current_price > 0),
  exit_price NUMERIC,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  initial_sl NUMERIC NOT NULL CHECK (initial_sl > 0),
  current_sl NUMERIC NOT NULL CHECK (current_sl > 0),
  target NUMERIC NOT NULL CHECK (target > 0),
  trailing_state TEXT NOT NULL DEFAULT 'NONE',
  charges_inr NUMERIC NOT NULL DEFAULT 0,
  charges_breakdown JSONB NOT NULL DEFAULT '{}'::jsonb,
  realized_pnl_inr NUMERIC NOT NULL DEFAULT 0,
  unrealized_pnl_inr NUMERIC NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK (status IN ('OPEN', 'CLOSED', 'EXPIRED_SETTLED')),
  entry_timestamp TIMESTAMPTZ NOT NULL,
  exit_timestamp TIMESTAMPTZ,
  exit_reason TEXT,
  signal_evidence JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Prevent duplicate OPEN positions for the same strategy + contract
CREATE UNIQUE INDEX IF NOT EXISTS idx_exp_paper_unique_open_position
  ON experimental_paper_trades (strategy_id, underlying, instrument_type, contract_identifier)
  WHERE status = 'OPEN';

CREATE INDEX IF NOT EXISTS idx_exp_paper_trades_status
  ON experimental_paper_trades (status, strategy_id, entry_timestamp DESC);

CREATE TABLE IF NOT EXISTS experimental_paper_audit_events (
  event_id TEXT PRIMARY KEY,
  trade_id TEXT REFERENCES experimental_paper_trades(trade_id) ON DELETE SET NULL,
  strategy_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  event_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_exp_paper_audit_strategy
  ON experimental_paper_audit_events (strategy_id, created_at DESC);

ALTER TABLE experimental_paper_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE experimental_paper_trades ENABLE ROW LEVEL SECURITY;
ALTER TABLE experimental_paper_audit_events ENABLE ROW LEVEL SECURITY;

-- Service role (backend server) has full access; no anon/public write access
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE tablename = 'experimental_paper_config' AND policyname = 'service_role_all_exp_config'
  ) THEN
    CREATE POLICY service_role_all_exp_config ON experimental_paper_config
      FOR ALL USING (auth.role() = 'service_role') WITH CHECK (auth.role() = 'service_role');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE tablename = 'experimental_paper_trades' AND policyname = 'service_role_all_exp_trades'
  ) THEN
    CREATE POLICY service_role_all_exp_trades ON experimental_paper_trades
      FOR ALL USING (auth.role() = 'service_role') WITH CHECK (auth.role() = 'service_role');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE tablename = 'experimental_paper_audit_events' AND policyname = 'service_role_all_exp_audit'
  ) THEN
    CREATE POLICY service_role_all_exp_audit ON experimental_paper_audit_events
      FOR ALL USING (auth.role() = 'service_role') WITH CHECK (auth.role() = 'service_role');
  END IF;
END $$;
