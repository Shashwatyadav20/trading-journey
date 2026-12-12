import { NextRequest, NextResponse } from "next/server";
import { getServerSupabaseAdminClient } from "@/lib/supabaseServer";
import {
  isNseTradingWeekdayDateKey,
  isTimestampWithinNseMarketHoursIST,
  getISTDateKey,
} from "@/lib/indian/ledgerSync";
import type {
  PaperEngineStateInsert,
  PaperPositionInsert,
  PaperTradeJournalInsert,
  PaperTradeJournalRow,
} from "@/types/paperTradeJournal";

const SYNTHETIC_PREFIXES = [
  "AUDIT-",
  "FO-EXIT-",
  "AUTO-",
  "INTRA-ACT-",
  "SWING-ACT-",
  "FO-ACT-",
  "TEST-",
  "SIM-",
  "MOCK-",
  "SEED-",
];

function normalizeJournalInsert(raw: unknown): PaperTradeJournalInsert | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;

  const journalId = String(r.journal_id ?? "").trim();
  const tradeId = String(r.trade_id ?? "").trim();
  const signalId = String(r.signal_id ?? "").trim();
  const symbol = String(r.symbol ?? "").trim().toUpperCase();
  if (!journalId || !tradeId || !signalId || !symbol) return null;

  const upperTradeId = tradeId.toUpperCase();
  if (SYNTHETIC_PREFIXES.some((p) => upperTradeId.startsWith(p))) {
    return null;
  }

  const openedAt = String(r.opened_at ?? "").trim();
  const closedAt = String(r.closed_at ?? "").trim();
  if (!openedAt || !closedAt) return null;

  const openDateKey = getISTDateKey(openedAt);
  const closeDateKey = getISTDateKey(closedAt);
  if (
    !isNseTradingWeekdayDateKey(openDateKey) ||
    !isNseTradingWeekdayDateKey(closeDateKey) ||
    !isTimestampWithinNseMarketHoursIST(openedAt, openDateKey) ||
    !isTimestampWithinNseMarketHoursIST(closedAt, closeDateKey)
  ) {
    return null;
  }

  const entryPrice = Number(r.entry_price);
  const exitPrice = Number(r.exit_price);
  const stopLossPrice = Number(r.stop_loss_price);
  const targetPrice = Number(r.target_price);
  const quantity = Math.round(Number(r.quantity));
  const allocatedCapital = Number(r.allocated_capital_inr);
  const realizedPnlInr = Number(r.realized_pnl_inr);
  const realizedPnlPct = Number(r.realized_pnl_pct);

  if (
    !Number.isFinite(entryPrice) ||
    entryPrice <= 0 ||
    !Number.isFinite(exitPrice) ||
    exitPrice <= 0 ||
    !Number.isFinite(stopLossPrice) ||
    stopLossPrice <= 0 ||
    !Number.isFinite(targetPrice) ||
    targetPrice <= 0 ||
    !Number.isFinite(quantity) ||
    quantity <= 0 ||
    !Number.isFinite(allocatedCapital) ||
    allocatedCapital <= 0 ||
    !Number.isFinite(realizedPnlInr) ||
    !Number.isFinite(realizedPnlPct)
  ) {
    return null;
  }

  const side = r.side === "SHORT" ? "SHORT" : "LONG";
  const outcome =
    r.outcome === "WIN" || r.outcome === "LOSS" || r.outcome === "BREAKEVEN"
      ? r.outcome
      : realizedPnlInr > 0
        ? "WIN"
        : realizedPnlInr < 0
          ? "LOSS"
          : "BREAKEVEN";

  const engineKey =
    typeof r.engine_key === "string" && r.engine_key.trim()
      ? r.engine_key.trim()
      : "PHASE15_GLOBAL";

  const companyName =
    typeof r.company_name === "string" ? r.company_name : "";
  const sector =
    typeof r.sector === "string" && r.sector.trim()
      ? r.sector.trim()
      : "Unknown";
  const strategy =
    typeof r.strategy === "string" && r.strategy.trim()
      ? r.strategy.trim()
      : "Desk Execution";
  const exitReason =
    typeof r.exit_reason === "string" && r.exit_reason.trim()
      ? r.exit_reason.trim()
      : "CLOSED";
  const metadata =
    r.metadata && typeof r.metadata === "object" && !Array.isArray(r.metadata)
      ? (r.metadata as Record<string, unknown>)
      : {};

  return {
    journal_id: journalId,
    trade_id: tradeId,
    engine_key: engineKey,
    signal_id: signalId,
    symbol,
    company_name: companyName,
    sector,
    strategy,
    side,
    entry_price: Number(entryPrice.toFixed(4)),
    exit_price: Number(exitPrice.toFixed(4)),
    stop_loss_price: Number(stopLossPrice.toFixed(4)),
    target_price: Number(targetPrice.toFixed(4)),
    quantity,
    allocated_capital_inr: Number(allocatedCapital.toFixed(2)),
    realized_pnl_inr: Number(realizedPnlInr.toFixed(2)),
    realized_pnl_pct: Number(realizedPnlPct.toFixed(4)),
    outcome,
    exit_reason: exitReason,
    opened_at: new Date(openedAt).toISOString(),
    closed_at: new Date(closedAt).toISOString(),
    metadata,
  };
}

export async function GET() {
  try {
    const supabase = getServerSupabaseAdminClient();
    const { data, error } = await supabase
      .from("paper_trade_journal")
      .select("*")
      .order("closed_at", { ascending: false })
      .limit(500);

    if (error) {
      return NextResponse.json(
        { ok: false, error: error.message, entries: [] },
        { status: 500 }
      );
    }

    const entries = ((data ?? []) as PaperTradeJournalRow[]).filter((row) => {
      const dk = getISTDateKey(row.closed_at);
      return (
        isNseTradingWeekdayDateKey(dk) &&
        isTimestampWithinNseMarketHoursIST(row.closed_at, dk)
      );
    });

    return NextResponse.json({ ok: true, entries });
  } catch (err: unknown) {
    return NextResponse.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : "Failed to load journal",
        entries: [],
      },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const rawBody: unknown = await req.json();
    const body =
      rawBody && typeof rawBody === "object" && !Array.isArray(rawBody)
        ? (rawBody as { entries?: unknown[]; entry?: unknown })
        : null;

    const candidates = Array.isArray(body?.entries)
      ? body.entries
      : body?.entry
        ? [body.entry]
        : [];

    const validEntries = candidates
      .map(normalizeJournalInsert)
      .filter((e): e is PaperTradeJournalInsert => e !== null);

    if (validEntries.length === 0) {
      return NextResponse.json(
        {
          ok: false,
          error:
            "No valid NSE regular market-hours journal entries provided.",
          persistedCount: 0,
        },
        { status: 400 }
      );
    }

    const supabase = getServerSupabaseAdminClient();

    // 1. Ensure parent `paper_engine_state` rows exist without overwriting live control flags
    const uniqueEngineKeys = Array.from(
      new Set(validEntries.map((e) => e.engine_key))
    );
    const engineSeeds: PaperEngineStateInsert[] = uniqueEngineKeys.map(
      (engine_key) => ({
        engine_key,
        auto_paper_trading_enabled: false,
        entries_paused: false,
        scanner_status: "STOPPED",
        kill_switch_active: false,
        kill_switch_state: "ARMED",
        schema_version: 1,
        version: 1,
      })
    );
    const { error: engineErr } = await supabase
      .from("paper_engine_state")
      .upsert(engineSeeds, {
        onConflict: "engine_key",
        ignoreDuplicates: true,
      });
    if (engineErr) {
      return NextResponse.json(
        { ok: false, error: engineErr.message },
        { status: 500 }
      );
    }

    // 2. Ensure parent `paper_positions` rows exist before inserting into `paper_trade_journal`
    const positionSeeds: PaperPositionInsert[] = validEntries.map((e) => ({
      trade_id: e.trade_id,
      engine_key: e.engine_key,
      signal_id: e.signal_id,
      symbol: e.symbol,
      company_name: e.company_name,
      sector: e.sector,
      strategy: e.strategy,
      side: e.side,
      status: "CLOSED",
      entry_price: e.entry_price,
      current_market_price: e.exit_price,
      stop_loss_price: e.stop_loss_price,
      target_price: e.target_price,
      quantity: e.quantity,
      allocated_capital_inr: e.allocated_capital_inr,
      risk_at_stop_inr: Number(
        (Math.abs(e.entry_price - e.stop_loss_price) * e.quantity).toFixed(2)
      ),
      unrealized_pnl_inr: 0,
      opened_at: e.opened_at,
      closed_at: e.closed_at,
      updated_at: new Date().toISOString(),
      metadata: e.metadata,
    }));

    const { error: posErr } = await supabase
      .from("paper_positions")
      .upsert(positionSeeds, {
        onConflict: "trade_id",
        ignoreDuplicates: true,
      });
    if (posErr) {
      return NextResponse.json(
        { ok: false, error: posErr.message },
        { status: 500 }
      );
    }

    // 3. Idempotent upsert into `public.paper_trade_journal` on `journal_id`
    const { data, error: journalErr } = await supabase
      .from("paper_trade_journal")
      .upsert(validEntries, { onConflict: "journal_id" })
      .select("*");

    if (journalErr) {
      return NextResponse.json(
        { ok: false, error: journalErr.message },
        { status: 500 }
      );
    }

    return NextResponse.json({
      ok: true,
      persistedCount: (data ?? validEntries).length,
      entries: data ?? validEntries,
    });
  } catch (err: unknown) {
    return NextResponse.json(
      {
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : "Failed to persist paper_trade_journal",
      },
      { status: 500 }
    );
  }
}

