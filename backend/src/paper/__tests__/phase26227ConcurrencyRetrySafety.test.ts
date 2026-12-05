import { describe, expect, it } from "vitest";
import { SupabasePhase15StorageAdapter } from "../SupabasePaperStorageAdapters";
import type { Phase15PersistedState } from "../AutomatedBreakoutPaperTradingEngine";

function makeConcurrentMockSupabase(initialVersion = 445) {
  const row: Record<string, unknown> = {
    engine_key: "PHASE15_GLOBAL",
    auto_paper_trading_enabled: true,
    entries_paused: false,
    scanner_status: "ACTIVE",
    last_scan_time_iso: null,
    next_scan_time_iso: null,
    starting_capital_inr: 500000,
    peak_equity_inr: 500000,
    kill_switch_active: false,
    kill_switch_state: "ARMED",
    risk_settings: {},
    phase13_state: { positions: [], closedTradeJournals: [], alerts: [], processedSignalMap: [] },
    phase14_state: {},
    phase15_meta: {
      activeSignals: [
        {
          signalId: "SIG-EXTERNAL-1",
          symbol: "INFY",
          stage: "SIGNAL_DETECTED",
        },
      ],
      tradeMetaByTradeId: { "T-EXT": { note: "external" } },
      telegramDeliveries: [
        {
          dedupKey: "OPEN::T-EXT",
          status: "SENT",
          lastAttemptAtIso: "2026-12-05T05:00:00.000Z",
        },
      ],
    },
    version: initialVersion,
    updated_at: "2026-12-05T05:00:00.000Z",
  };

  let bumpOnEveryUpdate = false;

  const client = {
    from(table: string) {
      if (table === "paper_engine_state") {
        return {
          select(_cols?: string) {
            const filters: Record<string, unknown> = {};
            const chain = {
              eq(col: string, val: unknown) {
                filters[col] = val;
                return chain;
              },
              async maybeSingle() {
                if (filters.engine_key && filters.engine_key !== row.engine_key) {
                  return { data: null, error: null };
                }
                return { data: structuredClone(row), error: null };
              },
            };
            return chain;
          },
          update(payload: Record<string, unknown>) {
            const filters: Record<string, unknown> = {};
            const chain = {
              eq(col: string, val: unknown) {
                filters[col] = val;
                return chain;
              },
              async select(_cols?: string) {
                if (bumpOnEveryUpdate) {
                  row.version = Number(row.version) + 1;
                }
                if (
                  filters.engine_key !== row.engine_key ||
                  filters.version !== row.version
                ) {
                  return { data: [], error: null };
                }
                Object.assign(row, payload);
                return { data: [{ version: row.version }], error: null };
              },
            };
            return chain;
          },
        };
      }
      return {
        select() {
          const chain = {
            eq() {
              return chain;
            },
            order() {
              return chain;
            },
            limit() {
              return Promise.resolve({ data: [], error: null });
            },
            then(resolve: (v: { data: unknown[]; error: null }) => void) {
              resolve({ data: [], error: null });
            },
          };
          return chain;
        },
      };
    },
    async rpc() {
      return { data: { ok: false, reason: "MOCK_RPC" }, error: null };
    },
  };

  return {
    client: client as never,
    row,
    bumpVersionExternally(overrides?: Record<string, unknown>) {
      row.version = Number(row.version) + 1;
      if (overrides) Object.assign(row, overrides);
    },
    setBumpOnEveryUpdate(val: boolean) {
      bumpOnEveryUpdate = val;
    },
  };
}

function makeSampleState(overrides?: Partial<Phase15PersistedState>): Phase15PersistedState {
  return {
    autoPaperTradingEnabled: true,
    entriesPaused: false,
    scannerStatus: "ACTIVE",
    lastScanTimeIso: null,
    nextScanTimeIso: null,
    activeSignals: [],
    tradeMetaByTradeId: {},
    closedTradeJournals: [],
    lifecycleEvents: [],
    telegramDeliveries: [],
    ...overrides,
  };
}

describe("Phase 26.2.27 — Concurrent paper_engine_state Retry & Fail-Closed Safety", () => {
  it("1. saveStateWithRetry recovers from VERSION_CONFLICT, reads fresh version, preserves external entries_paused and merges phase15_meta", async () => {
    const mock = makeConcurrentMockSupabase(445);
    const adapter = new SupabasePhase15StorageAdapter({ client: mock.client });
    await adapter.hydrateFromSupabase();

    // External writer bumps version to 446 and sets entries_paused = true
    mock.bumpVersionExternally({ entries_paused: true });

    const res = await adapter.saveStateWithRetry(
      makeSampleState({
        activeSignals: [
          {
            signalId: "SIG-LOCAL-2",
            symbol: "TCS",
            stage: "SIGNAL_DETECTED",
          } as never,
        ],
      }),
      { maxRetries: 3, baseDelayMs: 2 }
    );

    expect(res.ok).toBe(true);
    expect(res.attempts).toBe(2);
    expect(res.version).toBe(447);
    expect(adapter.getLastWriteError()).toBeNull();
    // Preserved external entries_paused=true without overwriting
    expect(mock.row.entries_paused).toBe(true);
    // Merged both external and local signals without data loss
    const meta = mock.row.phase15_meta as Phase15PersistedState;
    expect(meta.activeSignals.map((s) => s.signalId).sort()).toEqual([
      "SIG-EXTERNAL-1",
      "SIG-LOCAL-2",
    ]);
  });

  it("2. saveStateWithRetry fails closed with VERSION_CONFLICT when bounded retries are exhausted", async () => {
    const mock = makeConcurrentMockSupabase(445);
    const adapter = new SupabasePhase15StorageAdapter({ client: mock.client });
    await adapter.hydrateFromSupabase();

    mock.setBumpOnEveryUpdate(true);

    const res = await adapter.saveStateWithRetry(makeSampleState(), {
      maxRetries: 2,
      baseDelayMs: 2,
    });

    expect(res.ok).toBe(false);
    expect(res.attempts).toBe(3);
    expect(res.error).toContain("VERSION_CONFLICT");
    expect(adapter.getLastWriteError()).toContain("VERSION_CONFLICT");
  });
});

