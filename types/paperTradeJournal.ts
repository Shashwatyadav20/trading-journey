export type PaperTradeSide = "LONG" | "SHORT";
export type PaperTradeOutcome = "WIN" | "LOSS" | "BREAKEVEN";
export type PaperPositionStatus = "OPEN" | "CLOSED";
export type PaperScannerStatus = "ACTIVE" | "PAUSED" | "STOPPED" | "COMPLETED";

export interface PaperEngineStateRow {
  engine_key: string;
  auto_paper_trading_enabled: boolean;
  entries_paused: boolean;
  scanner_status: PaperScannerStatus;
  last_scan_time_iso: string | null;
  next_scan_time_iso: string | null;
  starting_capital_inr: number;
  peak_equity_inr: number;
  kill_switch_active: boolean;
  kill_switch_state: string;
  risk_settings: Record<string, unknown>;
  phase13_state: Record<string, unknown>;
  phase14_state: Record<string, unknown>;
  phase15_meta: Record<string, unknown>;
  schema_version: number;
  version: number;
  updated_at: string;
}

export interface PaperEngineStateInsert {
  engine_key?: string;
  auto_paper_trading_enabled?: boolean;
  entries_paused?: boolean;
  scanner_status?: PaperScannerStatus;
  starting_capital_inr?: number;
  peak_equity_inr?: number;
  kill_switch_active?: boolean;
  kill_switch_state?: string;
  schema_version?: number;
  version?: number;
}

export interface PaperPositionRow {
  trade_id: string;
  engine_key: string;
  signal_id: string;
  symbol: string;
  company_name: string;
  sector: string;
  strategy: string;
  side: PaperTradeSide;
  status: PaperPositionStatus;
  entry_price: number;
  current_market_price: number;
  stop_loss_price: number;
  target_price: number;
  quantity: number;
  allocated_capital_inr: number;
  risk_at_stop_inr: number;
  unrealized_pnl_inr: number;
  opened_at: string;
  closed_at: string | null;
  updated_at: string;
  metadata: Record<string, unknown>;
}

export interface PaperPositionInsert {
  trade_id: string;
  engine_key: string;
  signal_id: string;
  symbol: string;
  company_name: string;
  sector: string;
  strategy: string;
  side: PaperTradeSide;
  status: PaperPositionStatus;
  entry_price: number;
  current_market_price: number;
  stop_loss_price: number;
  target_price: number;
  quantity: number;
  allocated_capital_inr: number;
  risk_at_stop_inr: number;
  unrealized_pnl_inr: number;
  opened_at: string;
  closed_at: string | null;
  updated_at: string;
  metadata: Record<string, unknown>;
}

/**
 * Exact 22-column schema for `public.paper_trade_journal`.
 * Every column is NOT NULL in Postgres.
 */
export interface PaperTradeJournalRow {
  journal_id: string;
  trade_id: string;
  engine_key: string;
  signal_id: string;
  symbol: string;
  company_name: string;
  sector: string;
  strategy: string;
  side: PaperTradeSide;
  entry_price: number;
  exit_price: number;
  stop_loss_price: number;
  target_price: number;
  quantity: number;
  allocated_capital_inr: number;
  realized_pnl_inr: number;
  realized_pnl_pct: number;
  outcome: PaperTradeOutcome;
  exit_reason: string;
  opened_at: string;
  closed_at: string;
  metadata: Record<string, unknown>;
}

export type PaperTradeJournalInsert = PaperTradeJournalRow;

export interface PaperTradingDatabase {
  public: {
    Tables: {
      paper_engine_state: {
        Row: PaperEngineStateRow;
        Insert: PaperEngineStateInsert;
        Update: Partial<PaperEngineStateRow>;
        Relationships: [];
      };
      paper_positions: {
        Row: PaperPositionRow;
        Insert: PaperPositionInsert;
        Update: Partial<PaperPositionRow>;
        Relationships: [];
      };
      paper_trade_journal: {
        Row: PaperTradeJournalRow;
        Insert: PaperTradeJournalInsert;
        Update: Partial<PaperTradeJournalRow>;
        Relationships: [];
      };
    };
    Views: Record<string, never>;
    Functions: Record<string, never>;
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
}

