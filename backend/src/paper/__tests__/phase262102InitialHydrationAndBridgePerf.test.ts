import { describe, it, expect, vi } from "vitest";

vi.mock("../../../../lib/supabase", () => ({
  supabase: {
    auth: {
      getSession: vi.fn().mockResolvedValue({ data: { session: null } }),
      onAuthStateChange: vi.fn().mockReturnValue({
        data: { subscription: { unsubscribe: vi.fn() } },
      }),
    },
  },
}));

import {
  createPatternSnapshotCoordinator,
  fetchPatternScannerSnapshot,
} from "../../../../lib/ai/patternSnapshotHydrator";
import {
  getAIScannerSharedStateSnapshot,
  STOCKS_BRIDGE_PAGE_SIZE,
  syncAIStocksDataBridge,
} from "../../../../lib/ai/useAIScannerData";
import {
  buildAiStocksSummaryMetrics,
  selectBreakoutSetups,
  selectHistorySetups,
  selectOverviewSetups,
  selectQualifiedConsolidations,
  selectQualifiedImpulseMoves,
} from "../../../../lib/ai/aiStocksPageHelpers";
import { selectPendingRetestRecords } from "../../../../lib/ai/waitingForRetestHelpers";
import type {
  Phase20EvaluatedStockPatternRecord,
  Phase20PatternScannerSnapshot,
} from "../../../../lib/ai/aiStockPatternPhase20Types";

function mockJsonResponse(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers({ "content-type": "application/json" }),
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

function makeEval(
  overrides: Partial<Phase20EvaluatedStockPatternRecord> & { symbol: string }
): Phase20EvaluatedStockPatternRecord {
  return {
    symbol: overrides.symbol,
    companyName: overrides.companyName ?? overrides.symbol,
    sector: overrides.sector ?? "IT",
    currentLtp: 120,
    priceStatus: "DELAYED",
    freshnessStatus: "DELAYED",
    consolidationLifecycleState: "NONE",
    unifiedLifecycleStatus: "NONE",
    breakoutLevel: null,
    consolidation: {
      detected: false,
      state: "NONE",
      consolidationStartTimestampIso: null,
      consolidationEndTimestampIso: null,
      candleCount: 0,
      consolidationHigh: null,
      consolidationLow: null,
      rangePct: null,
    },
    impulse: {
      detected: false,
      state: "NONE",
      direction: null,
      movePct: null,
      candleCount: 0,
      impulseStartPrice: null,
    },
    breakoutConfirmation: {
      confirmed: false,
      direction: null,
      confirmationPrice: null,
      confirmedAtIso: null,
    },
    retestLifecycle: null,
    ...overrides,
  } as unknown as Phase20EvaluatedStockPatternRecord;
}

function makeSnapshot(
  evaluatedStocks: Phase20EvaluatedStockPatternRecord[] = [],
  retestCategoryRecords: Phase20PatternScannerSnapshot["retestCategoryRecords"] = [],
  retestHistoryRecords: Phase20PatternScannerSnapshot["retestHistoryRecords"] = []
): Phase20PatternScannerSnapshot {
  return {
    generatedAtIso: "2026-12-10T10:05:00Z",
    evaluatedStocks,
    retestCategoryRecords,
    retestHistoryRecords,
    decisionAuditLog: [],
  } as unknown as Phase20PatternScannerSnapshot;
}

describe("Phase 26.2.102 — Initial Pattern Snapshot Hydration & Stocks Bridge Performance", () => {
  it("1. hydrates pattern snapshot once per authenticated user session initialization", async () => {
    const snap = makeSnapshot([makeEval({ symbol: "INFY" })]);
    const fetchMock = vi
      .fn()
      .mockResolvedValue(mockJsonResponse({ ok: true, snapshot: snap }));
    const onSnapshot = vi.fn();
    const onClearSnapshot = vi.fn();

    const coordinator = createPatternSnapshotCoordinator({
      fetchSnapshot: () =>
        fetchPatternScannerSnapshot({ fetchFn: fetchMock as unknown as typeof fetch }),
      onSnapshot,
      onClearSnapshot,
      onLoadingChange: vi.fn(),
      onErrorChange: vi.fn(),
    });

    const first = coordinator.setAuthenticatedUser("user-a");
    expect(first.shouldHydrate).toBe(true);
    await coordinator.loadSnapshot("user-a");

    const second = coordinator.setAuthenticatedUser("user-a");
    expect(second.shouldHydrate).toBe(false);
    await coordinator.loadSnapshot("user-a");

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/ai/pattern-scanner?view=setups",
      expect.objectContaining({ cache: "no-store" })
    );
    expect(onSnapshot).toHaveBeenCalledTimes(1);
    expect(onSnapshot).toHaveBeenCalledWith(snap, "user-a");
  });

  it("2. does not fetch when unauthenticated (userId is null)", async () => {
    const fetchMock = vi.fn();
    const coordinator = createPatternSnapshotCoordinator({
      fetchSnapshot: () =>
        fetchPatternScannerSnapshot({ fetchFn: fetchMock as unknown as typeof fetch }),
      onSnapshot: vi.fn(),
      onClearSnapshot: vi.fn(),
      onLoadingChange: vi.fn(),
      onErrorChange: vi.fn(),
    });

    const res = coordinator.setAuthenticatedUser(null);
    expect(res.shouldHydrate).toBe(false);
    await coordinator.loadSnapshot(null);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("3. clears snapshot on logout and discards in-flight response for logged-out user", async () => {
    let resolveFetch!: (val: unknown) => void;
    const pendingFetch = new Promise((r) => {
      resolveFetch = r;
    });
    const fetchMock = vi.fn().mockReturnValue(pendingFetch);
    const onSnapshot = vi.fn();
    const onClearSnapshot = vi.fn();

    const coordinator = createPatternSnapshotCoordinator({
      fetchSnapshot: () =>
        fetchPatternScannerSnapshot({ fetchFn: fetchMock as unknown as typeof fetch }),
      onSnapshot,
      onClearSnapshot,
      onLoadingChange: vi.fn(),
      onErrorChange: vi.fn(),
    });

    coordinator.setAuthenticatedUser("user-a");
    const inflight = coordinator.loadSnapshot("user-a");

    coordinator.setAuthenticatedUser(null);
    expect(onClearSnapshot).toHaveBeenCalled();

    resolveFetch(
      mockJsonResponse({
        ok: true,
        snapshot: makeSnapshot([makeEval({ symbol: "TCS" })]),
      })
    );
    await inflight;

    expect(onSnapshot).not.toHaveBeenCalled();
  });

  it("4. clears user-a data on account switch and hydrates user-b independently", async () => {
    const snapA = makeSnapshot([makeEval({ symbol: "INFY" })]);
    const snapB = makeSnapshot([makeEval({ symbol: "RELIANCE" })]);
    let resolveA!: (val: unknown) => void;
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(() => new Promise((r) => (resolveA = r)))
      .mockResolvedValueOnce(mockJsonResponse({ ok: true, snapshot: snapB }));

    const onSnapshot = vi.fn();
    const onClearSnapshot = vi.fn();
    const coordinator = createPatternSnapshotCoordinator({
      fetchSnapshot: () =>
        fetchPatternScannerSnapshot({ fetchFn: fetchMock as unknown as typeof fetch }),
      onSnapshot,
      onClearSnapshot,
      onLoadingChange: vi.fn(),
      onErrorChange: vi.fn(),
    });

    coordinator.setAuthenticatedUser("user-a");
    const promiseA = coordinator.loadSnapshot("user-a");

    const switchRes = coordinator.setAuthenticatedUser("user-b");
    expect(switchRes.shouldHydrate).toBe(true);
    await coordinator.loadSnapshot("user-b");

    resolveA(mockJsonResponse({ ok: true, snapshot: snapA }));
    await promiseA;

    expect(onSnapshot).toHaveBeenCalledTimes(1);
    expect(onSnapshot).toHaveBeenCalledWith(snapB, "user-b");
    expect(onClearSnapshot).toHaveBeenCalled();
  });

  it("5. prevents race condition between initial hydration and manual Refresh (latest wins)", async () => {
    const staleSnap = makeSnapshot([makeEval({ symbol: "OLD" })]);
    const freshSnap = makeSnapshot([makeEval({ symbol: "FRESH" })]);
    let resolveInitial!: (val: unknown) => void;
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(() => new Promise((r) => (resolveInitial = r)))
      .mockResolvedValueOnce(mockJsonResponse({ ok: true, snapshot: freshSnap }));

    const onSnapshot = vi.fn();
    const coordinator = createPatternSnapshotCoordinator({
      fetchSnapshot: () =>
        fetchPatternScannerSnapshot({ fetchFn: fetchMock as unknown as typeof fetch }),
      onSnapshot,
      onClearSnapshot: vi.fn(),
      onLoadingChange: vi.fn(),
      onErrorChange: vi.fn(),
    });

    coordinator.setAuthenticatedUser("user-a");
    const initialPromise = coordinator.loadSnapshot("user-a");
    await coordinator.loadSnapshot("user-a", { force: true });

    resolveInitial(mockJsonResponse({ ok: true, snapshot: staleSnap }));
    await initialPromise;

    expect(onSnapshot).toHaveBeenCalledTimes(1);
    expect(onSnapshot).toHaveBeenCalledWith(freshSnap, "user-a");
  });

  it("6. classifies 401, 503 persistence unavailable, invalid JSON, timeout, and valid empty response", async () => {
    const authRes = await fetchPatternScannerSnapshot({
      fetchFn: vi
        .fn()
        .mockResolvedValue(mockJsonResponse({ error: "Unauthorized" }, 401)) as unknown as typeof fetch,
    });
    expect(authRes.ok).toBe(false);
    expect(authRes.errorKind).toBe("AUTH_ERROR");

    const persistRes = await fetchPatternScannerSnapshot({
      fetchFn: vi
        .fn()
        .mockResolvedValue(
          mockJsonResponse({ ok: false, error: "Supabase unavailable" }, 503)
        ) as unknown as typeof fetch,
    });
    expect(persistRes.ok).toBe(false);
    expect(persistRes.errorKind).toBe("PERSISTENCE_UNAVAILABLE");

    const invalidJsonRes = await fetchPatternScannerSnapshot({
      fetchFn: vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Headers({ "content-type": "application/json" }),
        json: async () => {
          throw new SyntaxError("Unexpected token");
        },
      }) as unknown as typeof fetch,
    });
    expect(invalidJsonRes.ok).toBe(false);
    expect(invalidJsonRes.errorKind).toBe("INVALID_JSON");

    const timeoutRes = await fetchPatternScannerSnapshot({
      fetchFn: vi.fn().mockRejectedValue(
        Object.assign(new Error("Aborted"), { name: "AbortError" })
      ) as unknown as typeof fetch,
    });
    expect(timeoutRes.ok).toBe(false);
    expect(timeoutRes.errorKind).toBe("TIMEOUT");

    const emptyValidSnap = makeSnapshot([], [], []);
    const emptyValidRes = await fetchPatternScannerSnapshot({
      fetchFn: vi
        .fn()
        .mockResolvedValue(
          mockJsonResponse({ ok: true, snapshot: emptyValidSnap }, 200)
        ) as unknown as typeof fetch,
    });
    expect(emptyValidRes.ok).toBe(true);
    expect(emptyValidRes.snapshot?.evaluatedStocks).toEqual([]);
  });

  it("7. paginates Stocks Bridge in 500-item chunks and passes force=true only on page 1", async () => {
    expect(STOCKS_BRIDGE_PAGE_SIZE).toBe(500);
    const makeItems = (start: number, count: number) =>
      Array.from({ length: count }, (_, idx) => ({
        symbol: `SYM${start + idx}`,
      }));

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        mockJsonResponse({
          ok: true,
          items: makeItems(0, 500),
          totalMatching: 1200,
          counts: { totalUniverse: 1200 },
        })
      )
      .mockResolvedValueOnce(
        mockJsonResponse({
          ok: true,
          items: makeItems(500, 500),
          totalMatching: 1200,
          counts: { totalUniverse: 1200 },
        })
      )
      .mockResolvedValueOnce(
        mockJsonResponse({
          ok: true,
          items: makeItems(1000, 200),
          totalMatching: 1200,
          counts: { totalUniverse: 1200 },
        })
      );

    const result = await syncAIStocksDataBridge(true, {
      fetchFn: fetchMock as unknown as typeof fetch,
    });

    expect(result).not.toBeNull();
    expect(result?.items).toHaveLength(1200);
    expect(fetchMock).toHaveBeenCalledTimes(3);

    const urls = fetchMock.mock.calls.map((c) => String(c[0]));
    expect(urls[0]).toContain("limit=500&offset=0&force=true");
    expect(urls[1]).toContain("limit=500&offset=500");
    expect(urls[1]).not.toContain("force=true");
    expect(urls[2]).toContain("limit=500&offset=1000");
    expect(urls[2]).not.toContain("force=true");
  });

  it("8. handles valid empty Stocks Bridge response cleanly without error", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      mockJsonResponse({
        ok: true,
        items: [],
        totalMatching: 0,
        counts: { totalUniverse: 0 },
      })
    );

    const result = await syncAIStocksDataBridge(false, {
      fetchFn: fetchMock as unknown as typeof fetch,
    });

    expect(result?.ok).toBe(true);
    expect(result?.items).toEqual([]);
    expect(result?.totalMatching).toBe(0);
    expect(getAIScannerSharedStateSnapshot().apiDiagnostics.bridgeStatus).toBe(
      "CONNECTED"
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("9. distinguishes timeout, 401 auth error, 500 HTTP error, and invalid JSON on Stocks Bridge", async () => {
    const resTimeout = await syncAIStocksDataBridge(false, {
      fetchFn: vi.fn().mockRejectedValue(
        Object.assign(new Error("Aborted"), { name: "AbortError" })
      ) as unknown as typeof fetch,
    });
    expect(resTimeout).toBeNull();
    expect(getAIScannerSharedStateSnapshot().backendError).toMatch(/timed out/i);
    expect(getAIScannerSharedStateSnapshot().apiDiagnostics.bridgeStatus).toBe("ERROR");

    const res401 = await syncAIStocksDataBridge(false, {
      fetchFn: vi
        .fn()
        .mockResolvedValue(mockJsonResponse({ error: "Unauthorized" }, 401)) as unknown as typeof fetch,
    });
    expect(res401).toBeNull();
    expect(getAIScannerSharedStateSnapshot().backendError).toMatch(/authentication required/i);

    const res500 = await syncAIStocksDataBridge(false, {
      fetchFn: vi
        .fn()
        .mockResolvedValue(
          mockJsonResponse({ ok: false, error: "Internal Server Error" }, 500)
        ) as unknown as typeof fetch,
    });
    expect(res500).toBeNull();
    expect(getAIScannerSharedStateSnapshot().backendError).toMatch(/Internal Server Error/i);

    const resInvalidJson = await syncAIStocksDataBridge(false, {
      fetchFn: vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Headers({ "content-type": "application/json" }),
        json: async () => {
          throw new SyntaxError("bad json");
        },
      }) as unknown as typeof fetch,
    });
    expect(resInvalidJson).toBeNull();
    expect(getAIScannerSharedStateSnapshot().backendError).toMatch(/invalid JSON/i);
  });

  it("10. marks bridgeStatus ERROR on invalid-schema response so silent 5-stock fallback is blocked", async () => {
    const res = await syncAIStocksDataBridge(false, {
      fetchFn: vi
        .fn()
        .mockResolvedValue(
          mockJsonResponse({ ok: true, items: "not-an-array" }, 200)
        ) as unknown as typeof fetch,
    });
    expect(res).toBeNull();
    const state = getAIScannerSharedStateSnapshot();
    expect(state.apiDiagnostics.bridgeStatus).toBe("ERROR");
    expect(state.backendError).toMatch(/invalid response schema/i);
  });

  it("11. routes hydrated patternSnapshot cleanly to all 7 tabs with zero duplicates in Waiting for Retest", () => {
    const olaLifecycle = {
      cycleId: "CYCLE-OLA-1",
      userId: "user-a",
      symbol: "OLA",
      state: "RETEST_PENDING",
      direction: "BULLISH",
      breakoutLevel: 33,
      retestToleranceInr: 0.4,
      retestZoneLow: 32.6,
      retestZoneHigh: 33.4,
      currentLtp: 34.1,
      sessionsElapsed: 1,
      maxSessions: 5,
    } as unknown as Phase20PatternScannerSnapshot["retestCategoryRecords"][number];

    const pendingRetestEval = makeEval({
      symbol: "OLA",
      consolidationLifecycleState: "BREAKOUT_CONFIRMED",
      unifiedLifecycleStatus: "RETEST_PENDING",
      breakoutLevel: 33,
      currentLtp: 34.1,
      retestLifecycle: olaLifecycle,
    });
    const confirmedBreakoutEval = makeEval({
      symbol: "INFY",
      consolidationLifecycleState: "BREAKOUT_CONFIRMED",
      unifiedLifecycleStatus: "BREAKOUT_CONFIRMED",
      breakoutLevel: 1850,
      currentLtp: 1862,
      breakoutConfirmation: {
        confirmed: true,
        direction: "BULLISH",
        confirmationPrice: 1860,
        confirmedAtIso: "2026-12-10T09:45:00Z",
      },
    });
    const consolidationEval = makeEval({
      symbol: "TCS",
      consolidationLifecycleState: "CONSOLIDATION_VALID",
      unifiedLifecycleStatus: "CONSOLIDATION_VALID",
      breakoutLevel: 4100,
      currentLtp: 4070,
      consolidation: {
        detected: true,
        state: "VALID",
        consolidationStartTimestampIso: "2026-12-07T09:15:00Z",
        consolidationEndTimestampIso: "2026-12-09T15:15:00Z",
        candleCount: 6,
        consolidationHigh: 4100,
        consolidationLow: 4010,
        rangePct: 2.24,
      },
    });
    const impulseEval = makeEval({
      symbol: "BEL",
      consolidationLifecycleState: "BREAKOUT_READY",
      unifiedLifecycleStatus: "BREAKOUT_READY",
      breakoutLevel: 300,
      currentLtp: 298,
      bullishImpulse: {
        detected: true,
        impulseMovePct: 6.4,
        consecutiveBullishCandles: 3,
        impulseStartTimestampIso: "2026-12-08T09:15:00Z",
        impulseEndTimestampIso: "2026-12-09T11:15:00Z",
        impulseStartPrice: 280,
      },
    } as unknown as Partial<Phase20EvaluatedStockPatternRecord> & { symbol: string });

    const snap = makeSnapshot(
      [pendingRetestEval, confirmedBreakoutEval, consolidationEval, impulseEval],
      [olaLifecycle],
      []
    );

    const pendingRetests = selectPendingRetestRecords({
      retestCategoryRecords: snap.retestCategoryRecords,
      evaluatedStocks: snap.evaluatedStocks,
      userId: "user-a",
    });
    const overview = selectOverviewSetups({ scannerSnapshot: snap, userId: "user-a" });
    const breakouts = selectBreakoutSetups({ scannerSnapshot: snap, userId: "user-a" });
    const consolidations = selectQualifiedConsolidations({
      scannerSnapshot: snap,
      userId: "user-a",
    });
    const impulses = selectQualifiedImpulseMoves({
      scannerSnapshot: snap,
      userId: "user-a",
    });
    const history = selectHistorySetups({ scannerSnapshot: snap });
    const metrics = buildAiStocksSummaryMetrics({
      stocksFoundCount: 4,
      scannerSnapshot: snap,
      openPaperPositionsCount: 0,
      userId: "user-a",
    });

    expect(pendingRetests.map((r) => r.symbol)).toEqual(["OLA"]);
    expect(overview.map((r) => r.symbol)).not.toContain("OLA");
    expect(breakouts.map((r) => r.symbol)).toEqual(["INFY"]);
    expect(consolidations.map((r) => r.symbol)).toEqual(["TCS"]);
    expect(impulses.map((r) => r.symbol)).toEqual(["BEL"]);
    expect(Array.isArray(history)).toBe(true);
    expect(metrics.waitingForRetest).toBe(1);
    expect(metrics.breakoutsConfirmed).toBe(1);
  });

  it("12. preserves strict 2-4 day consolidation qualification on hydrated snapshot", () => {
    const tooLong = makeEval({
      symbol: "OLDCON",
      consolidationLifecycleState: "CONSOLIDATION_VALID",
      consolidation: {
        detected: true,
        state: "VALID",
        consolidationStartTimestampIso: "2026-12-01T09:15:00Z",
        consolidationEndTimestampIso: "2026-12-09T15:15:00Z",
        candleCount: 14,
        consolidationHigh: 105,
        consolidationLow: 100,
        rangePct: 5,
      },
    });
    const missingTimestamps = makeEval({
      symbol: "NOTS",
      consolidationLifecycleState: "CONSOLIDATION_VALID",
      consolidation: {
        detected: true,
        state: "VALID",
        consolidationStartTimestampIso: null,
        consolidationEndTimestampIso: null,
        candleCount: 6,
        consolidationHigh: 105,
        consolidationLow: 100,
        rangePct: 5,
      },
    });
    const valid = makeEval({
      symbol: "VALIDCON",
      consolidationLifecycleState: "CONSOLIDATION_VALID",
      consolidation: {
        detected: true,
        state: "VALID",
        consolidationStartTimestampIso: "2026-12-07T09:15:00Z",
        consolidationEndTimestampIso: "2026-12-09T15:15:00Z",
        candleCount: 6,
        consolidationHigh: 105,
        consolidationLow: 100,
        rangePct: 5,
      },
    });

    const snap = makeSnapshot([tooLong, missingTimestamps, valid]);
    const consolidations = selectQualifiedConsolidations({ scannerSnapshot: snap });
    expect(consolidations.map((c) => c.symbol)).toEqual(["VALIDCON"]);
  });
});
