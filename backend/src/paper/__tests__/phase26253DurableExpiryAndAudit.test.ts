import { describe, it, expect, beforeEach } from "vitest";
import { BreakoutRetestLifecycleManager } from "../../ai/breakout/BreakoutRetestLifecycleManager";

function makeLifecycleDbMock(options?: {
  initialRows?: Array<Record<string, unknown>>;
  failUpdate?: boolean;
  forceVersionConflict?: boolean;
}) {
  const rows: Array<Record<string, unknown>> = (options?.initialRows ?? []).map((r) => ({ ...r }));
  let updateCallCount = 0;

  const client = {
    from: (_table: string) => ({
      select: (_cols: string) => ({
        order: (_col: string, _opts: unknown) => ({
          eq: async (_colName: string, userId: string) => ({
            data: rows.filter((r) => r.user_id === userId),
            error: null,
          }),
        }),
      }),
      update: (payload: Record<string, unknown>) => ({
        eq: (_c1: string, uId: string) => ({
          eq: (_c2: string, cId: string) => ({
            eq: (_c3: string, expectedVer: number) => ({
              select: async () => {
                updateCallCount += 1;
                if (options?.failUpdate) {
                  return { data: null, error: { message: "Simulated Supabase write failure" } };
                }
                if (options?.forceVersionConflict) {
                  return { data: [], error: null };
                }
                const idx = rows.findIndex(
                  (r) =>
                    r.user_id === uId &&
                    r.cycle_id === cId &&
                    Number(r.version) === expectedVer
                );
                if (idx < 0) {
                  return { data: [], error: null };
                }
                rows[idx] = { ...rows[idx], ...payload };
                return { data: [{ cycle_id: cId }], error: null };
              },
            }),
          }),
        }),
      }),
      upsert: async () => ({ error: null }),
    }),
  };

  return {
    client,
    rows,
    getUpdateCallCount: () => updateCallCount,
  };
}

describe("Phase 26.2.53 — Durable Offline Expiry Persistence (9 Tests)", () => {
  const userA = "11111111-1111-4111-8111-111111111111";
  const userB = "22222222-2222-4222-8222-222222222222";
  const pendingRow = (userId = userA) => ({
    cycle_id: "BRK-JAYAGROGN-BULLISH-2026-12-01T06:00:00.000Z-240",
    user_id: userId,
    symbol: "JAYAGROGN",
    direction: "BULLISH",
    state: "RETEST_PENDING",
    breakout_level: 240,
    retest_tolerance_inr: 2.5,
    breakout_confirmed_at: "2026-12-01T06:00:00.000Z",
    breakout_confirmed_session_date_ist: "2026-12-01",
    sessions_elapsed: 0,
    sessions_remaining: 5,
    max_sessions: 5,
    version: 1,
    updated_at: "2026-12-01T06:00:00.000Z",
  });

  beforeEach(() => {
    // isolated per test
  });

  it("1. Offline expiry is detected and durably persisted on hydration", async () => {
    const db = makeLifecycleDbMock({ initialRows: [pendingRow(userA)] });
    const mgr = new BreakoutRetestLifecycleManager(() => db.client as never);

    const res = await mgr.hydrateFromSupabaseAsync(userA, "2026-12-08T06:00:00.000Z");
    expect(res.hydrated).toBe(true);
    expect(db.getUpdateCallCount()).toBe(1);
    expect(db.rows[0].state).toBe("RETEST_EXPIRED");
  });

  it("2. Offline expiry persistence uses exact user_id and cycle_id", async () => {
    const db = makeLifecycleDbMock({ initialRows: [pendingRow(userA)] });
    const mgr = new BreakoutRetestLifecycleManager(() => db.client as never);

    await mgr.hydrateFromSupabaseAsync(userA, "2026-12-08T06:00:00.000Z");
    expect(db.rows[0].user_id).toBe(userA);
    expect(db.rows[0].cycle_id).toBe("BRK-JAYAGROGN-BULLISH-2026-12-01T06:00:00.000Z-240");
  });

  it("3. Offline expiry increments version and updates updated_at and expired_at consistently", async () => {
    const db = makeLifecycleDbMock({ initialRows: [pendingRow(userA)] });
    const mgr = new BreakoutRetestLifecycleManager(() => db.client as never);
    const nowIso = "2026-12-08T06:00:00.000Z";

    await mgr.hydrateFromSupabaseAsync(userA, nowIso);
    expect(db.rows[0].version).toBe(2);
    expect(db.rows[0].updated_at).toBe(nowIso);
    expect(db.rows[0].expired_at).toBe(nowIso);
  });

  it("4. Optimistic-lock conflict prevents successful hydration and does not commit unpersisted state", async () => {
    const db = makeLifecycleDbMock({
      initialRows: [pendingRow(userA)],
      forceVersionConflict: true,
    });
    const mgr = new BreakoutRetestLifecycleManager(() => db.client as never);

    const res = await mgr.hydrateFromSupabaseAsync(userA, "2026-12-08T06:00:00.000Z");
    expect(res.hydrated).toBe(false);
    expect(res.error).toBe("OPTIMISTIC_LOCK_CONFLICT");
    expect(mgr.isHydratedForUser(userA)).toBe(false);
    expect(mgr.getPersistenceStatus().healthy).toBe(false);
    expect(mgr.getCategoryViews(userA).retestHistory).toHaveLength(0);
  });

  it("5. Supabase write failure prevents successful hydration with bounded retry", async () => {
    const db = makeLifecycleDbMock({
      initialRows: [pendingRow(userA)],
      failUpdate: true,
    });
    const mgr = new BreakoutRetestLifecycleManager(() => db.client as never);

    const res = await mgr.hydrateFromSupabaseAsync(userA, "2026-12-08T06:00:00.000Z");
    expect(res.hydrated).toBe(false);
    expect(res.error).toContain("Simulated Supabase write failure");
    // 1 initial attempt + 1 bounded retry = 2 total
    expect(db.getUpdateCallCount()).toBe(2);
    expect(mgr.isHydratedForUser(userA)).toBe(false);
    expect(mgr.getCategoryViews(userA).retestHistory).toHaveLength(0);
  });

  it("6. Failed offline-expiry persistence leaves in-memory state rolled back cleanly", async () => {
    const db = makeLifecycleDbMock({
      initialRows: [pendingRow(userA)],
      failUpdate: true,
    });
    const mgr = new BreakoutRetestLifecycleManager(() => db.client as never);

    await mgr.hydrateFromSupabaseAsync(userA, "2026-12-08T06:00:00.000Z");
    const views = mgr.getCategoryViews(userA);
    expect(views.retestCategory).toHaveLength(0);
    expect(views.retestHistory).toHaveLength(0);
  });

  it("7. Repeated hydration does NOT rewrite an already-persisted RETEST_EXPIRED record", async () => {
    const db = makeLifecycleDbMock({ initialRows: [pendingRow(userA)] });
    const mgr = new BreakoutRetestLifecycleManager(() => db.client as never);

    // First hydration expires & persists (1 update)
    const first = await mgr.hydrateFromSupabaseAsync(userA, "2026-12-08T06:00:00.000Z");
    expect(first.hydrated).toBe(true);
    expect(db.getUpdateCallCount()).toBe(1);

    // Second hydration sees RETEST_EXPIRED already in DB -> 0 additional updates
    const second = await mgr.hydrateFromSupabaseAsync(userA, "2026-12-09T06:00:00.000Z");
    expect(second.hydrated).toBe(true);
    expect(db.getUpdateCallCount()).toBe(1);
    expect(db.rows[0].version).toBe(2);
  });

  it("8. User isolation prevents User B hydration from touching or seeing User A expired rows", async () => {
    const db = makeLifecycleDbMock({ initialRows: [pendingRow(userA)] });
    const mgr = new BreakoutRetestLifecycleManager(() => db.client as never);

    const resB = await mgr.hydrateFromSupabaseAsync(userB, "2026-12-08T06:00:00.000Z");
    expect(resB.hydrated).toBe(true);
    expect(resB.restoredCount).toBe(0);
    expect(db.getUpdateCallCount()).toBe(0);
    expect(db.rows[0].state).toBe("RETEST_PENDING");
    expect(mgr.getCategoryViews(userB).retestHistory).toHaveLength(0);
  });

  it("9. Five-NSE-session window remains unchanged (day 4 stays RETEST_PENDING without write)", async () => {
    const db = makeLifecycleDbMock({ initialRows: [pendingRow(userA)] });
    const mgr = new BreakoutRetestLifecycleManager(() => db.client as never);

    // Dec 01 -> Dec 07 is 4 NSE sessions (excludes Sat Dec 05, Sun Dec 06)
    const res = await mgr.hydrateFromSupabaseAsync(userA, "2026-12-07T06:00:00.000Z");
    expect(res.hydrated).toBe(true);
    expect(db.getUpdateCallCount()).toBe(0);
    expect(db.rows[0].state).toBe("RETEST_PENDING");
    expect(mgr.getCategoryViews(userA).retestCategory[0].sessionsRemaining).toBe(1);
  });
});

