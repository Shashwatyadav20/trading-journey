import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  FO_HEDGE_CHECKLIST_SAFETY_INVARIANTS,
  evaluateFoPaperJournal,
  type FOJournalTradeEntry,
} from "../../../../lib/indian/foHedgeChecklistEngine";
import {
  createFoHedgeJournalRows,
  deleteFoHedgeJournalRow,
  isMissingTableError,
  journalRowToEngineEntry,
  listFoHedgeJournalRows,
  mergeLocalAndRemoteJournalEntries,
  normalizeJournalCreatePayload,
  normalizeJournalPatchPayload,
  patchFoHedgeJournalRow,
  type FoHedgeChecklistJournalRow,
  type FoHedgeJournalSupabaseLike,
} from "../../../../lib/indian/foHedgeChecklistJournalStore";

function makeMockSupabase(options?: {
  missingTable?: boolean;
  seed?: FoHedgeChecklistJournalRow[];
}): FoHedgeJournalSupabaseLike & { rows: FoHedgeChecklistJournalRow[] } {
  const rows: FoHedgeChecklistJournalRow[] = [...(options?.seed ?? [])];
  const missingErr = options?.missingTable
    ? { code: "PGRST205", message: "Could not find the table 'public.fo_hedge_checklist_journal'" }
    : null;

  const client: FoHedgeJournalSupabaseLike & { rows: FoHedgeChecklistJournalRow[] } = {
    rows,
    from() {
      let filterUserId: string | null | undefined;
      let filterId: string | undefined;
      let mode: "SELECT" | "INSERT" | "UPDATE" | "DELETE" = "SELECT";
      let pendingPayload: any = null;

      const applyFilters = () =>
        rows.filter((r) => {
          if (filterId !== undefined && r.id !== filterId) return false;
          if (filterUserId !== undefined) {
            if (filterUserId === null ? r.user_id !== null : r.user_id !== filterUserId) {
              return false;
            }
          }
          return true;
        });

      const builder: any = {
        select() {
          return builder;
        },
        insert(val: any) {
          mode = "INSERT";
          pendingPayload = val;
          return builder;
        },
        update(val: any) {
          mode = "UPDATE";
          pendingPayload = val;
          return builder;
        },
        delete() {
          mode = "DELETE";
          return builder;
        },
        order() {
          return builder;
        },
        eq(col: string, val: any) {
          if (col === "id") filterId = val;
          if (col === "user_id") filterUserId = val;
          return builder;
        },
        is(col: string, val: any) {
          if (col === "user_id" && val === null) filterUserId = null;
          return builder;
        },
        async single() {
          if (missingErr) return { data: null, error: missingErr };
          if (mode === "INSERT") {
            const dup =
              pendingPayload.client_trade_id &&
              rows.some(
                (r) =>
                  r.user_id === pendingPayload.user_id &&
                  r.client_trade_id === pendingPayload.client_trade_id
              );
            if (dup) {
              return { data: null, error: { code: "23505", message: "duplicate key" } };
            }
            const created: FoHedgeChecklistJournalRow = {
              id: `uuid-${rows.length + 1}`,
              ...pendingPayload,
              created_at: "2026-12-22T07:00:00.000Z",
              updated_at: "2026-12-22T07:00:00.000Z",
            };
            rows.push(created);
            return { data: created, error: null };
          }
          if (mode === "UPDATE") {
            const target = applyFilters()[0];
            if (!target) return { data: null, error: { code: "PGRST116", message: "not found" } };
            Object.assign(target, pendingPayload, {
              updated_at: "2026-12-22T08:00:00.000Z",
            });
            return { data: { ...target }, error: null };
          }
          return { data: applyFilters()[0] ?? null, error: null };
        },
        async maybeSingle() {
          if (missingErr) return { data: null, error: missingErr };
          return { data: applyFilters()[0] ?? null, error: null };
        },
        then(resolve: any, reject: any) {
          if (missingErr) {
            return Promise.resolve({ data: null, error: missingErr }).then(resolve, reject);
          }
          if (mode === "DELETE") {
            const keep = rows.filter((r) => {
              const idMatch = filterId === undefined || r.id === filterId;
              const userMatch =
                filterUserId === undefined ||
                (filterUserId === null ? r.user_id === null : r.user_id === filterUserId);
              return !(idMatch && userMatch);
            });
            rows.length = 0;
            rows.push(...keep);
            return Promise.resolve({ data: null, error: null }).then(resolve, reject);
          }
          return Promise.resolve({ data: applyFilters(), error: null }).then(resolve, reject);
        },
      };
      return builder;
    },
  };
  return client;
}

describe("FO_HEDGE_CHECKLIST — Durable Supabase Journal Persistence", () => {
  it("1. Migration SQL defines required columns, constraints, indexes, and owner-scoped RLS", () => {
    const migPath = path.resolve(
      __dirname,
      "../../../supabase/migrations/20261222_fo_hedge_checklist_journal.sql"
    );
    const sql = fs.readFileSync(migPath, "utf8");
    for (const col of [
      "id UUID PRIMARY KEY",
      "user_id UUID REFERENCES auth.users(id)",
      "trade_date DATE",
      "symbol TEXT NOT NULL",
      "direction TEXT NOT NULL",
      "score_out_of_7 SMALLINT",
      "entry_price NUMERIC",
      "stop_loss NUMERIC",
      "target_price NUMERIC",
      "hedge_structure TEXT",
      "india_vix NUMERIC",
      "lots INTEGER",
      "gross_pnl_inr NUMERIC",
      "charges_inr NUMERIC",
      "net_pnl_inr NUMERIC",
      "status TEXT NOT NULL",
      "notes TEXT",
      "paper_only BOOLEAN NOT NULL DEFAULT true CHECK (paper_only = true)",
      "created_at TIMESTAMPTZ",
      "updated_at TIMESTAMPTZ",
    ]) {
      expect(sql).toContain(col);
    }
    expect(sql).toContain("ENABLE ROW LEVEL SECURITY");
    expect(sql).toContain("TO authenticated");
    expect(sql).toContain("(select auth.uid()) = user_id");
    expect(sql).toContain("WITH CHECK (user_id IS NOT NULL AND (select auth.uid()) = user_id)");
  });

  it("2. Normalizes create/patch payloads, computes charges_inr & net_pnl_inr, and locks paper_only=true", () => {
    const created = normalizeJournalCreatePayload(
      {
        tradeId: "FO-HCJ-1",
        symbol: "reliance",
        direction: "LONG",
        scoreOutOf7: 6,
        entryPrice: 1300,
        stopLoss: 1270,
        targetPrice: 1365,
        hedgeStructure: "PUT_SPREAD",
        indiaVix: 15.6,
        lots: 2,
        grossPnlInr: 4500,
        sttInr: 120,
        brokerageInr: 40,
        slippageInr: 90,
        status: "CLOSED",
      },
      null
    );
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.payload.symbol).toBe("RELIANCE");
    expect(created.payload.charges_inr).toBe(250);
    expect(created.payload.net_pnl_inr).toBe(4250);
    expect(created.payload.paper_only).toBe(true);

    const patched = normalizeJournalPatchPayload(
      { status: "CLOSED", gross_pnl_inr: 6000, charges_inr: 300 },
      created.payload
    );
    expect(patched.ok).toBe(true);
    if (!patched.ok) return;
    expect(patched.payload.charges_inr).toBe(300);
    expect(patched.payload.net_pnl_inr).toBe(5700);
    expect(patched.payload.paper_only).toBe(true);
  });

  it("3. Store executes create/list/patch/delete cleanly and skips duplicate client_trade_id", async () => {
    const mock = makeMockSupabase();
    const norm1 = normalizeJournalCreatePayload(
      {
        tradeId: "FO-HCJ-101",
        symbol: "RELIANCE",
        direction: "LONG",
        scoreOutOf7: 7,
        status: "OPEN",
        grossPnlInr: 0,
        sttInr: 100,
        brokerageInr: 40,
        slippageInr: 60,
      },
      "user-1"
    );
    expect(norm1.ok).toBe(true);
    if (!norm1.ok) return;

    const ins = await createFoHedgeJournalRows({
      userId: "user-1",
      rows: [norm1.payload, norm1.payload], // second insert tests 23505 dedup
      client: mock,
    });
    expect(ins.persistenceMode).toBe("SUPABASE_DURABLE");
    expect(ins.created).toHaveLength(1);

    const listed = await listFoHedgeJournalRows({ userId: "user-1", client: mock });
    expect(listed.rows).toHaveLength(1);
    const id = listed.rows[0].id;

    // Cross-user isolation
    const otherUser = await listFoHedgeJournalRows({ userId: "user-2", client: mock });
    expect(otherUser.rows).toHaveLength(0);

    // Close OPEN row via PATCH
    const patched = await patchFoHedgeJournalRow({
      id,
      userId: "user-1",
      rawPatch: { status: "CLOSED", gross_pnl_inr: 2200 },
      client: mock,
    });
    expect(patched.persistenceMode).toBe("SUPABASE_DURABLE");
    expect(patched.row?.status).toBe("CLOSED");
    expect(patched.row?.net_pnl_inr).toBe(2000); // 2200 - 200

    const deleted = await deleteFoHedgeJournalRow({ id, userId: "user-1", client: mock });
    expect(deleted.deleted).toBe(true);
    const afterDel = await listFoHedgeJournalRows({ userId: "user-1", client: mock });
    expect(afterDel.rows).toHaveLength(0);
  });

  it("4. Gracefully degrades to LOCAL_FALLBACK when migration table is missing (42P01 / PGRST205)", async () => {
    const missingMock = makeMockSupabase({ missingTable: true });
    expect(isMissingTableError({ code: "42P01", message: "relation does not exist" })).toBe(true);
    expect(isMissingTableError({ code: "PGRST205", message: "Could not find the table" })).toBe(true);

    const listed = await listFoHedgeJournalRows({ userId: null, client: missingMock });
    expect(listed.persistenceMode).toBe("LOCAL_FALLBACK");
    expect(listed.tableAvailable).toBe(false);
    expect(listed.rows).toEqual([]);
  });

  it("5. Merges localStorage entries with remote rows without duplicates and excludes OPEN rows from 50-trade gate", () => {
    const remoteRow: FoHedgeChecklistJournalRow = {
      id: "uuid-1",
      client_trade_id: "FO-HCJ-1",
      user_id: null,
      trade_date: "2026-12-22",
      symbol: "NIFTY",
      direction: "LONG",
      score_out_of_7: 6,
      entry_price: 25200,
      stop_loss: 25000,
      target_price: 25650,
      hedge_structure: "PROTECTIVE_PUT",
      india_vix: 13.7,
      lots: 1,
      risk_amount_inr: 15000,
      stt_inr: 0,
      brokerage_inr: 0,
      slippage_inr: 0,
      gross_pnl_inr: 2500,
      charges_inr: 250,
      net_pnl_inr: 2250,
      status: "CLOSED",
      notes: "Synced from Supabase",
      paper_only: true,
      created_at: "2026-12-22T07:00:00.000Z",
      updated_at: "2026-12-22T07:00:00.000Z",
    };

    const remoteEntry = journalRowToEngineEntry(remoteRow);
    // Aggregate charges_inr mapped cleanly so net expectancy deducts ₹250
    expect(remoteEntry.brokerageInr).toBe(250);

    const localEntries: FOJournalTradeEntry[] = [
      { ...remoteEntry, notes: "Old local copy" }, // duplicate -> skipped
      {
        tradeId: "FO-HCJ-LOCAL-OPEN",
        symbol: "RELIANCE",
        direction: "LONG",
        closedAtIso: "2026-12-22T07:10:00.000Z",
        grossPnlInr: 5000,
        riskAmountInr: 10000,
        sttInr: 100,
        brokerageInr: 40,
        slippageInr: 60,
        status: "OPEN",
      },
    ];

    const { merged, unsyncedLocal } = mergeLocalAndRemoteJournalEntries(
      [remoteEntry],
      localEntries
    );
    expect(merged).toHaveLength(2);
    expect(unsyncedLocal).toHaveLength(1);
    expect(unsyncedLocal[0].tradeId).toBe("FO-HCJ-LOCAL-OPEN");

    const summary = evaluateFoPaperJournal(merged);
    expect(summary.completedTrades).toBe(1); // OPEN row excluded!
    expect(summary.expectancyNetInr).toBe(2250);
    expect(summary.journalGate.gatePassed).toBe(false);
    expect(FO_HEDGE_CHECKLIST_SAFETY_INVARIANTS).toEqual({
      liveTrading: false,
      brokerExecution: false,
      realBrokerOrders: 0,
      paperTradingOnly: true,
    });
  });
});

