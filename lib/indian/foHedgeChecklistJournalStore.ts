/**
 * Durable Supabase persistence layer for the FO_HEDGE_CHECKLIST 50-trade paper journal.
 *
 * - Gracefully falls back to LOCAL_FALLBACK when the table has not yet been created
 *   in Supabase (Postgres 42P01 / PostgREST PGRST205) or server credentials are absent.
 * - Keeps paper_only = true locked on every row.
 * - Supports nullable user_id (matching existing legacy/desk paper rows) and strict
 *   per-user scoping whenever an authenticated Supabase JWT is supplied.
 */

import { getServerSupabaseAdminClient } from "../supabaseServer";
import type {
  FODirection,
  FOHedgeStructureType,
  FOJournalTradeEntry,
} from "./foHedgeChecklistEngine";

export const FO_HEDGE_JOURNAL_TABLE = "fo_hedge_checklist_journal" as const;

export type FoHedgeJournalPersistenceMode = "SUPABASE_DURABLE" | "LOCAL_FALLBACK";
export type FoHedgeJournalStatus = "OPEN" | "CLOSED";

export interface FoHedgeChecklistJournalRow {
  id: string;
  client_trade_id: string | null;
  user_id: string | null;
  trade_date: string;
  symbol: string;
  direction: FODirection;
  score_out_of_7: number;
  entry_price: number | null;
  stop_loss: number | null;
  target_price: number | null;
  hedge_structure: FOHedgeStructureType | null;
  india_vix: number | null;
  lots: number;
  risk_amount_inr: number;
  stt_inr: number;
  brokerage_inr: number;
  slippage_inr: number;
  gross_pnl_inr: number;
  charges_inr: number;
  net_pnl_inr: number;
  status: FoHedgeJournalStatus;
  notes: string | null;
  paper_only: true;
  created_at: string;
  updated_at: string;
}

export interface FoHedgeChecklistJournalInsertPayload {
  client_trade_id: string | null;
  user_id: string | null;
  trade_date: string;
  symbol: string;
  direction: FODirection;
  score_out_of_7: number;
  entry_price: number | null;
  stop_loss: number | null;
  target_price: number | null;
  hedge_structure: FOHedgeStructureType | null;
  india_vix: number | null;
  lots: number;
  risk_amount_inr: number;
  stt_inr: number;
  brokerage_inr: number;
  slippage_inr: number;
  gross_pnl_inr: number;
  charges_inr: number;
  net_pnl_inr: number;
  status: FoHedgeJournalStatus;
  notes: string | null;
  paper_only: true;
}

export interface FoHedgeChecklistJournalPatchPayload {
  trade_date?: string;
  symbol?: string;
  direction?: FODirection;
  score_out_of_7?: number;
  entry_price?: number | null;
  stop_loss?: number | null;
  target_price?: number | null;
  hedge_structure?: FOHedgeStructureType | null;
  india_vix?: number | null;
  lots?: number;
  risk_amount_inr?: number;
  stt_inr?: number;
  brokerage_inr?: number;
  slippage_inr?: number;
  gross_pnl_inr?: number;
  charges_inr?: number;
  net_pnl_inr?: number;
  status?: FoHedgeJournalStatus;
  notes?: string | null;
  paper_only: true;
}

/** Minimal query-builder surface so unit tests can inject a lightweight mock client. */
export interface FoHedgeJournalSupabaseLike {
  from: (table: string) => {
    select: (columns?: string) => any;
    insert: (values: any) => any;
    update: (values: any) => any;
    delete: () => any;
  };
}

function round2(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}

function round4(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 10_000) / 10_000;
}

function optFinite(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

function optPosFinite(raw: unknown): number | null {
  const n = optFinite(raw);
  return n !== null && n > 0 ? n : null;
}

function nonNegFinite(raw: unknown, fallback = 0): number {
  const n = optFinite(raw);
  if (n === null || n < 0) return fallback;
  return n;
}

function parseHedgeStructure(raw: unknown): FOHedgeStructureType | null {
  if (raw === "PROTECTIVE_PUT" || raw === "PUT_SPREAD" || raw === "COLLAR") {
    return raw;
  }
  return null;
}

function normalizeTradeDate(raw: unknown, fallbackIso?: string): string {
  if (typeof raw === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw.trim())) {
    return raw.trim();
  }
  const iso =
    typeof fallbackIso === "string" && fallbackIso.length >= 10
      ? fallbackIso
      : new Date().toISOString();
  return iso.slice(0, 10);
}

/** Returns true when Postgres/PostgREST indicates the journal table is not migrated yet. */
export function isMissingTableError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { code?: unknown; message?: unknown; details?: unknown };
  const code = String(e.code ?? "").toUpperCase();
  const msg = `${String(e.message ?? "")} ${String(e.details ?? "")}`.toLowerCase();
  if (code === "42P01" || code === "PGRST205") return true;
  return (
    msg.includes("could not find the table") ||
    msg.includes("does not exist") ||
    msg.includes("schema cache")
  );
}

export function normalizeJournalCreatePayload(
  raw: unknown,
  userId: string | null
): { ok: true; payload: FoHedgeChecklistJournalInsertPayload } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "Journal entry must be a JSON object." };
  }
  const r = raw as Record<string, unknown>;
  const symbol = String(r.symbol ?? "").trim().toUpperCase();
  if (!symbol) {
    return { ok: false, error: "symbol is required." };
  }
  const direction: FODirection = r.direction === "SHORT" ? "SHORT" : "LONG";
  const status: FoHedgeJournalStatus = r.status === "OPEN" ? "OPEN" : "CLOSED";

  const rawScore = Number(r.score_out_of_7 ?? r.scoreOutOf7 ?? 0);
  const score = Number.isFinite(rawScore)
    ? Math.max(0, Math.min(7, Math.round(rawScore)))
    : 0;

  const stt = round2(nonNegFinite(r.stt_inr ?? r.sttInr, 0));
  const brok = round2(nonNegFinite(r.brokerage_inr ?? r.brokerageInr, 0));
  const slip = round2(nonNegFinite(r.slippage_inr ?? r.slippageInr, 0));
  const explicitCharges = optFinite(r.charges_inr ?? r.chargesInr);
  const charges =
    explicitCharges !== null && explicitCharges >= 0
      ? round2(explicitCharges)
      : round2(stt + brok + slip);

  const gross = round2(optFinite(r.gross_pnl_inr ?? r.grossPnlInr) ?? 0);
  const net = round2(gross - charges);

  const rawLots = Number(r.lots ?? 0);
  const lots = Number.isFinite(rawLots) && rawLots >= 0 ? Math.round(rawLots) : 0;

  const clientTradeIdRaw = r.client_trade_id ?? r.tradeId ?? r.trade_id ?? null;
  const clientTradeId =
    typeof clientTradeIdRaw === "string" && clientTradeIdRaw.trim().length > 0
      ? clientTradeIdRaw.trim()
      : null;

  const entryPrice = optPosFinite(r.entry_price ?? r.entryPrice);
  const stopLoss = optPosFinite(r.stop_loss ?? r.stopLoss);
  const targetPrice = optPosFinite(r.target_price ?? r.targetPrice);
  const indiaVix = optPosFinite(r.india_vix ?? r.indiaVix);
  const notesRaw = r.notes;
  const notes =
    typeof notesRaw === "string" && notesRaw.trim().length > 0
      ? notesRaw.trim().slice(0, 1000)
      : null;

  return {
    ok: true,
    payload: {
      client_trade_id: clientTradeId,
      user_id: userId,
      trade_date: normalizeTradeDate(
        r.trade_date ?? r.tradeDate,
        typeof r.closedAtIso === "string" ? r.closedAtIso : undefined
      ),
      symbol,
      direction,
      score_out_of_7: score,
      entry_price: entryPrice !== null ? round4(entryPrice) : null,
      stop_loss: stopLoss !== null ? round4(stopLoss) : null,
      target_price: targetPrice !== null ? round4(targetPrice) : null,
      hedge_structure: parseHedgeStructure(r.hedge_structure ?? r.hedgeStructure),
      india_vix: indiaVix !== null ? Math.round(indiaVix * 1000) / 1000 : null,
      lots,
      risk_amount_inr: round2(nonNegFinite(r.risk_amount_inr ?? r.riskAmountInr, 0)),
      stt_inr: stt,
      brokerage_inr: brok,
      slippage_inr: slip,
      gross_pnl_inr: gross,
      charges_inr: charges,
      net_pnl_inr: net,
      status,
      notes,
      paper_only: true,
    },
  };
}

export function normalizeJournalPatchPayload(
  raw: unknown,
  existing: Pick<
    FoHedgeChecklistJournalRow,
    "gross_pnl_inr" | "stt_inr" | "brokerage_inr" | "slippage_inr" | "charges_inr"
  >
): { ok: true; payload: FoHedgeChecklistJournalPatchPayload } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "Patch payload must be a JSON object." };
  }
  const r = raw as Record<string, unknown>;
  const patch: FoHedgeChecklistJournalPatchPayload = { paper_only: true };

  if (r.symbol !== undefined) {
    const sym = String(r.symbol).trim().toUpperCase();
    if (!sym) return { ok: false, error: "symbol cannot be empty." };
    patch.symbol = sym;
  }
  if (r.direction !== undefined) {
    if (r.direction !== "LONG" && r.direction !== "SHORT") {
      return { ok: false, error: "direction must be LONG or SHORT." };
    }
    patch.direction = r.direction;
  }
  if (r.status !== undefined) {
    if (r.status !== "OPEN" && r.status !== "CLOSED") {
      return { ok: false, error: "status must be OPEN or CLOSED." };
    }
    patch.status = r.status;
  }
  if (r.score_out_of_7 !== undefined || r.scoreOutOf7 !== undefined) {
    const s = Number(r.score_out_of_7 ?? r.scoreOutOf7);
    if (!Number.isFinite(s) || s < 0 || s > 7) {
      return { ok: false, error: "score_out_of_7 must be between 0 and 7." };
    }
    patch.score_out_of_7 = Math.round(s);
  }
  if (r.trade_date !== undefined || r.tradeDate !== undefined) {
    patch.trade_date = normalizeTradeDate(r.trade_date ?? r.tradeDate);
  }
  if (r.entry_price !== undefined || r.entryPrice !== undefined) {
    const v = optPosFinite(r.entry_price ?? r.entryPrice);
    patch.entry_price = v !== null ? round4(v) : null;
  }
  if (r.stop_loss !== undefined || r.stopLoss !== undefined) {
    const v = optPosFinite(r.stop_loss ?? r.stopLoss);
    patch.stop_loss = v !== null ? round4(v) : null;
  }
  if (r.target_price !== undefined || r.targetPrice !== undefined) {
    const v = optPosFinite(r.target_price ?? r.targetPrice);
    patch.target_price = v !== null ? round4(v) : null;
  }
  if (r.hedge_structure !== undefined || r.hedgeStructure !== undefined) {
    patch.hedge_structure = parseHedgeStructure(r.hedge_structure ?? r.hedgeStructure);
  }
  if (r.india_vix !== undefined || r.indiaVix !== undefined) {
    const v = optPosFinite(r.india_vix ?? r.indiaVix);
    patch.india_vix = v !== null ? Math.round(v * 1000) / 1000 : null;
  }
  if (r.lots !== undefined) {
    const l = Number(r.lots);
    if (!Number.isFinite(l) || l < 0) {
      return { ok: false, error: "lots must be a non-negative integer." };
    }
    patch.lots = Math.round(l);
  }
  if (r.risk_amount_inr !== undefined || r.riskAmountInr !== undefined) {
    patch.risk_amount_inr = round2(nonNegFinite(r.risk_amount_inr ?? r.riskAmountInr, 0));
  }
  if (r.notes !== undefined) {
    patch.notes =
      typeof r.notes === "string" && r.notes.trim().length > 0
        ? r.notes.trim().slice(0, 1000)
        : null;
  }

  const nextGross =
    r.gross_pnl_inr !== undefined || r.grossPnlInr !== undefined
      ? round2(optFinite(r.gross_pnl_inr ?? r.grossPnlInr) ?? 0)
      : Number(existing.gross_pnl_inr ?? 0);
  const sttTouched = r.stt_inr !== undefined || r.sttInr !== undefined;
  const brokTouched = r.brokerage_inr !== undefined || r.brokerageInr !== undefined;
  const slipTouched = r.slippage_inr !== undefined || r.slippageInr !== undefined;
  const nextStt = sttTouched
    ? round2(nonNegFinite(r.stt_inr ?? r.sttInr, 0))
    : Number(existing.stt_inr ?? 0);
  const nextBrok = brokTouched
    ? round2(nonNegFinite(r.brokerage_inr ?? r.brokerageInr, 0))
    : Number(existing.brokerage_inr ?? 0);
  const nextSlip = slipTouched
    ? round2(nonNegFinite(r.slippage_inr ?? r.slippageInr, 0))
    : Number(existing.slippage_inr ?? 0);
  const explicitCharges =
    r.charges_inr !== undefined || r.chargesInr !== undefined
      ? optFinite(r.charges_inr ?? r.chargesInr)
      : null;

  const financialsChanged =
    r.gross_pnl_inr !== undefined ||
    r.grossPnlInr !== undefined ||
    sttTouched ||
    brokTouched ||
    slipTouched ||
    explicitCharges !== null;

  if (financialsChanged) {
    const nextCharges =
      explicitCharges !== null && explicitCharges >= 0
        ? round2(explicitCharges)
        : sttTouched || brokTouched || slipTouched
        ? round2(nextStt + nextBrok + nextSlip)
        : Number(existing.charges_inr ?? round2(nextStt + nextBrok + nextSlip));
    patch.gross_pnl_inr = nextGross;
    patch.stt_inr = nextStt;
    patch.brokerage_inr = nextBrok;
    patch.slippage_inr = nextSlip;
    patch.charges_inr = nextCharges;
    patch.net_pnl_inr = round2(nextGross - nextCharges);
  }

  return { ok: true, payload: patch };
}

/** Converts a DB row into the engine's `FOJournalTradeEntry` shape. */
export function journalRowToEngineEntry(
  row: FoHedgeChecklistJournalRow
): FOJournalTradeEntry {
  const stt = Number(row.stt_inr ?? 0);
  const brok = Number(row.brokerage_inr ?? 0);
  const slip = Number(row.slippage_inr ?? 0);
  const charges = Number(row.charges_inr ?? round2(stt + brok + slip));
  const componentSum = stt + brok + slip;
  // Preserve aggregate charges even if caller only supplied total charges_inr
  const effectiveBrokerage =
    componentSum === 0 && charges > 0 ? charges : brok;

  return {
    id: row.id,
    tradeId: row.client_trade_id ?? row.id,
    tradeDate: row.trade_date,
    symbol: row.symbol,
    direction: row.direction,
    scoreOutOf7: Number(row.score_out_of_7 ?? 0),
    entryPrice: row.entry_price !== null ? Number(row.entry_price) : null,
    stopLoss: row.stop_loss !== null ? Number(row.stop_loss) : null,
    targetPrice: row.target_price !== null ? Number(row.target_price) : null,
    hedgeStructure: row.hedge_structure ?? null,
    indiaVix: row.india_vix !== null ? Number(row.india_vix) : null,
    lots: Number(row.lots ?? 0),
    closedAtIso: row.updated_at || row.created_at,
    grossPnlInr: Number(row.gross_pnl_inr ?? 0),
    riskAmountInr: Number(row.risk_amount_inr ?? 0),
    sttInr: stt,
    brokerageInr: effectiveBrokerage,
    slippageInr: slip,
    chargesInr: charges,
    netPnlInr: Number(row.net_pnl_inr ?? round2(Number(row.gross_pnl_inr ?? 0) - charges)),
    status: row.status,
    notes: row.notes ?? undefined,
  };
}

/** Merges remote Supabase entries with cached localStorage entries without duplicates. */
export function mergeLocalAndRemoteJournalEntries(
  remoteEntries: readonly FOJournalTradeEntry[],
  localEntries: readonly FOJournalTradeEntry[]
): {
  merged: FOJournalTradeEntry[];
  unsyncedLocal: FOJournalTradeEntry[];
} {
  const seenIds = new Set<string>();
  const merged: FOJournalTradeEntry[] = [];

  for (const r of remoteEntries) {
    if (r.id) seenIds.add(`id:${r.id}`);
    if (r.tradeId) seenIds.add(`tid:${r.tradeId}`);
    merged.push(r);
  }

  const unsyncedLocal: FOJournalTradeEntry[] = [];
  for (const l of localEntries) {
    const matched =
      (l.id && seenIds.has(`id:${l.id}`)) ||
      (l.tradeId && seenIds.has(`tid:${l.tradeId}`));
    if (!matched) {
      if (l.id) seenIds.add(`id:${l.id}`);
      if (l.tradeId) seenIds.add(`tid:${l.tradeId}`);
      unsyncedLocal.push(l);
      merged.push(l);
    }
  }

  return { merged, unsyncedLocal };
}

function resolveClient(
  injected?: FoHedgeJournalSupabaseLike
): FoHedgeJournalSupabaseLike | null {
  if (injected) return injected;
  try {
    return getServerSupabaseAdminClient() as unknown as FoHedgeJournalSupabaseLike;
  } catch {
    return null;
  }
}

export async function listFoHedgeJournalRows(params: {
  userId: string | null;
  client?: FoHedgeJournalSupabaseLike;
}): Promise<{
  persistenceMode: FoHedgeJournalPersistenceMode;
  tableAvailable: boolean;
  rows: FoHedgeChecklistJournalRow[];
  error?: string;
}> {
  const client = resolveClient(params.client);
  if (!client) {
    return {
      persistenceMode: "LOCAL_FALLBACK",
      tableAvailable: false,
      rows: [],
      error: "Supabase server credentials unavailable; using localStorage fallback.",
    };
  }

  let query = client
    .from(FO_HEDGE_JOURNAL_TABLE)
    .select("*")
    .order("created_at", { ascending: false });

  query = params.userId
    ? query.eq("user_id", params.userId)
    : query.is("user_id", null);

  const { data, error } = await query;
  if (error) {
    if (isMissingTableError(error)) {
      return {
        persistenceMode: "LOCAL_FALLBACK",
        tableAvailable: false,
        rows: [],
        error: "fo_hedge_checklist_journal migration not applied yet; using localStorage fallback.",
      };
    }
    return {
      persistenceMode: "LOCAL_FALLBACK",
      tableAvailable: true,
      rows: [],
      error: error.message ?? "Failed to read fo_hedge_checklist_journal.",
    };
  }

  return {
    persistenceMode: "SUPABASE_DURABLE",
    tableAvailable: true,
    rows: (Array.isArray(data) ? data : []) as FoHedgeChecklistJournalRow[],
  };
}

export async function createFoHedgeJournalRows(params: {
  userId: string | null;
  rows: readonly FoHedgeChecklistJournalInsertPayload[];
  client?: FoHedgeJournalSupabaseLike;
}): Promise<{
  persistenceMode: FoHedgeJournalPersistenceMode;
  tableAvailable: boolean;
  created: FoHedgeChecklistJournalRow[];
  error?: string;
}> {
  const client = resolveClient(params.client);
  if (!client) {
    return {
      persistenceMode: "LOCAL_FALLBACK",
      tableAvailable: false,
      created: [],
      error: "Supabase server credentials unavailable; saved to localStorage fallback.",
    };
  }
  if (params.rows.length === 0) {
    return {
      persistenceMode: "SUPABASE_DURABLE",
      tableAvailable: true,
      created: [],
    };
  }

  const inserted: FoHedgeChecklistJournalRow[] = [];
  for (const row of params.rows) {
    const { data, error } = await client
      .from(FO_HEDGE_JOURNAL_TABLE)
      .insert(row)
      .select()
      .single();

    if (error) {
      if (isMissingTableError(error)) {
        return {
          persistenceMode: "LOCAL_FALLBACK",
          tableAvailable: false,
          created: [],
          error: "fo_hedge_checklist_journal migration not applied yet; using localStorage fallback.",
        };
      }
      // Skip duplicate client_trade_id during idempotent sync (23505)
      if (String((error as { code?: unknown }).code ?? "") === "23505") {
        continue;
      }
      return {
        persistenceMode: "LOCAL_FALLBACK",
        tableAvailable: true,
        created: inserted,
        error: error.message ?? "Failed to insert fo_hedge_checklist_journal row.",
      };
    }
    if (data) inserted.push(data as FoHedgeChecklistJournalRow);
  }

  return {
    persistenceMode: "SUPABASE_DURABLE",
    tableAvailable: true,
    created: inserted,
  };
}

export async function patchFoHedgeJournalRow(params: {
  id: string;
  userId: string | null;
  rawPatch: unknown;
  client?: FoHedgeJournalSupabaseLike;
}): Promise<{
  persistenceMode: FoHedgeJournalPersistenceMode;
  tableAvailable: boolean;
  notFound?: boolean;
  validationError?: string;
  row: FoHedgeChecklistJournalRow | null;
  error?: string;
}> {
  const client = resolveClient(params.client);
  if (!client) {
    return {
      persistenceMode: "LOCAL_FALLBACK",
      tableAvailable: false,
      row: null,
      error: "Supabase server credentials unavailable; updated localStorage fallback.",
    };
  }

  let fetchQ = client
    .from(FO_HEDGE_JOURNAL_TABLE)
    .select("*")
    .eq("id", params.id);
  fetchQ = params.userId
    ? fetchQ.eq("user_id", params.userId)
    : fetchQ.is("user_id", null);

  const { data: existing, error: fetchErr } = await fetchQ.maybeSingle();
  if (fetchErr) {
    if (isMissingTableError(fetchErr)) {
      return {
        persistenceMode: "LOCAL_FALLBACK",
        tableAvailable: false,
        row: null,
        error: "fo_hedge_checklist_journal migration not applied yet; using localStorage fallback.",
      };
    }
    return {
      persistenceMode: "LOCAL_FALLBACK",
      tableAvailable: true,
      row: null,
      error: fetchErr.message ?? "Failed to load journal row.",
    };
  }
  if (!existing) {
    return {
      persistenceMode: "SUPABASE_DURABLE",
      tableAvailable: true,
      notFound: true,
      row: null,
      error: "Journal entry not found.",
    };
  }

  const norm = normalizeJournalPatchPayload(
    params.rawPatch,
    existing as FoHedgeChecklistJournalRow
  );
  if (!norm.ok) {
    return {
      persistenceMode: "SUPABASE_DURABLE",
      tableAvailable: true,
      validationError: norm.error,
      row: null,
      error: norm.error,
    };
  }

  let updQ = client
    .from(FO_HEDGE_JOURNAL_TABLE)
    .update(norm.payload)
    .eq("id", params.id);
  updQ = params.userId
    ? updQ.eq("user_id", params.userId)
    : updQ.is("user_id", null);

  const { data: updated, error: updErr } = await updQ.select().single();
  if (updErr) {
    return {
      persistenceMode: "LOCAL_FALLBACK",
      tableAvailable: !isMissingTableError(updErr),
      row: null,
      error: updErr.message ?? "Failed to update journal row.",
    };
  }

  return {
    persistenceMode: "SUPABASE_DURABLE",
    tableAvailable: true,
    row: (updated as FoHedgeChecklistJournalRow) ?? null,
  };
}

export async function deleteFoHedgeJournalRow(params: {
  id: string;
  userId: string | null;
  client?: FoHedgeJournalSupabaseLike;
}): Promise<{
  persistenceMode: FoHedgeJournalPersistenceMode;
  tableAvailable: boolean;
  deleted: boolean;
  error?: string;
}> {
  const client = resolveClient(params.client);
  if (!client) {
    return {
      persistenceMode: "LOCAL_FALLBACK",
      tableAvailable: false,
      deleted: false,
      error: "Supabase server credentials unavailable; removed from localStorage fallback.",
    };
  }

  let delQ = client.from(FO_HEDGE_JOURNAL_TABLE).delete().eq("id", params.id);
  delQ = params.userId
    ? delQ.eq("user_id", params.userId)
    : delQ.is("user_id", null);

  const { error } = await delQ;
  if (error) {
    if (isMissingTableError(error)) {
      return {
        persistenceMode: "LOCAL_FALLBACK",
        tableAvailable: false,
        deleted: false,
        error: "fo_hedge_checklist_journal migration not applied yet; using localStorage fallback.",
      };
    }
    return {
      persistenceMode: "LOCAL_FALLBACK",
      tableAvailable: true,
      deleted: false,
      error: error.message ?? "Failed to delete journal row.",
    };
  }

  return {
    persistenceMode: "SUPABASE_DURABLE",
    tableAvailable: true,
    deleted: true,
  };
}

