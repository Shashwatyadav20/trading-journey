import { authenticatedFetch } from "../auth/authenticatedFetch";
import type { Phase20PatternScannerSnapshot } from "./aiStockPatternPhase20Types";

export type PatternSnapshotFetchErrorKind =
  | "AUTH_ERROR"
  | "PERSISTENCE_UNAVAILABLE"
  | "HTTP_ERROR"
  | "INVALID_JSON"
  | "TIMEOUT"
  | "NETWORK_ERROR";

export interface PatternSnapshotFetchResult {
  ok: boolean;
  snapshot: Phase20PatternScannerSnapshot | null;
  error: string | null;
  errorKind: PatternSnapshotFetchErrorKind | null;
  statusCode: number | null;
}

export interface FetchPatternScannerSnapshotDeps {
  fetchFn?: typeof fetch;
  timeoutMs?: number;
  view?: "setups" | "full";
}

const DEFAULT_PATTERN_SNAPSHOT_TIMEOUT_MS = 25_000;

export async function fetchPatternScannerSnapshot(
  deps?: FetchPatternScannerSnapshotDeps
): Promise<PatternSnapshotFetchResult> {
  const fetchFn = deps?.fetchFn ?? authenticatedFetch;
  const timeoutMs = deps?.timeoutMs ?? DEFAULT_PATTERN_SNAPSHOT_TIMEOUT_MS;
  const view = deps?.view ?? "setups";
  const endpoint =
    view === "setups"
      ? "/api/ai/pattern-scanner?view=setups"
      : "/api/ai/pattern-scanner?all=true";
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetchFn(endpoint, {
      signal: controller.signal,
      cache: "no-store",
    });

    if (res.status === 401 || res.status === 403) {
      return {
        ok: false,
        snapshot: null,
        error: "Please sign in to load your AI stock setups.",
        errorKind: "AUTH_ERROR",
        statusCode: res.status,
      };
    }

    let json: {
      ok?: boolean;
      error?: string;
      snapshot?: Phase20PatternScannerSnapshot;
    } | null = null;

    try {
      json = (await res.json()) as {
        ok?: boolean;
        error?: string;
        snapshot?: Phase20PatternScannerSnapshot;
      };
    } catch {
      if (res.status === 503) {
        return {
          ok: false,
          snapshot: null,
          error:
            "Setup persistence is temporarily unavailable. Use Refresh to retry.",
          errorKind: "PERSISTENCE_UNAVAILABLE",
          statusCode: res.status,
        };
      }
      return {
        ok: false,
        snapshot: null,
        error: "Pattern scanner returned an invalid JSON response.",
        errorKind: "INVALID_JSON",
        statusCode: res.status,
      };
    }

    if (res.status === 503) {
      return {
        ok: false,
        snapshot: null,
        error:
          json?.error ??
          "Setup persistence is temporarily unavailable. Use Refresh to retry.",
        errorKind: "PERSISTENCE_UNAVAILABLE",
        statusCode: res.status,
      };
    }

    if (!res.ok || !json || json.ok !== true || !json.snapshot || typeof json.snapshot !== "object") {
      return {
        ok: false,
        snapshot: null,
        error: json?.error ?? "Failed to load setup status.",
        errorKind: "HTTP_ERROR",
        statusCode: res.status,
      };
    }

    return {
      ok: true,
      snapshot: json.snapshot,
      error: null,
      errorKind: null,
      statusCode: res.status,
    };
  } catch (err: unknown) {
    if (err instanceof Error && err.name === "AbortError") {
      return {
        ok: false,
        snapshot: null,
        error: "Setup hydration timed out. Use Refresh to retry.",
        errorKind: "TIMEOUT",
        statusCode: null,
      };
    }
    return {
      ok: false,
      snapshot: null,
      error:
        err instanceof Error ? err.message : "Failed to refresh setup data.",
      errorKind: "NETWORK_ERROR",
      statusCode: null,
    };
  } finally {
    clearTimeout(timer);
  }
}

export interface PatternSnapshotCoordinatorCallbacks {
  fetchSnapshot?: () => Promise<PatternSnapshotFetchResult>;
  onSnapshot: (snapshot: Phase20PatternScannerSnapshot, userId: string) => void;
  onClearSnapshot: () => void;
  onLoadingChange: (loading: boolean) => void;
  onErrorChange: (error: string | null) => void;
}

export interface PatternSnapshotCoordinator {
  setAuthenticatedUser: (userId: string | null) => { shouldHydrate: boolean };
  loadSnapshot: (
    userId: string | null,
    options?: { force?: boolean }
  ) => Promise<PatternSnapshotFetchResult | null>;
  getState: () => {
    activeUserId: string | null;
    hydratedUserId: string | null;
    inFlightUserId: string | null;
    requestSeq: number;
  };
}

export function createPatternSnapshotCoordinator(
  callbacks: PatternSnapshotCoordinatorCallbacks
): PatternSnapshotCoordinator {
  const fetchSnapshot = callbacks.fetchSnapshot ?? (() => fetchPatternScannerSnapshot());
  let activeUserId: string | null = null;
  let hydratedUserId: string | null = null;
  let inFlightUserId: string | null = null;
  let requestSeq = 0;

  return {
    setAuthenticatedUser(userId: string | null) {
      if (userId !== activeUserId) {
        activeUserId = userId;
        hydratedUserId = null;
        inFlightUserId = null;
        requestSeq += 1;
        callbacks.onClearSnapshot();
        callbacks.onLoadingChange(false);
        callbacks.onErrorChange(null);
      }

      if (!userId) {
        return { shouldHydrate: false };
      }

      const shouldHydrate =
        hydratedUserId !== userId && inFlightUserId !== userId;
      return { shouldHydrate };
    },

    async loadSnapshot(
      userId: string | null,
      options?: { force?: boolean }
    ): Promise<PatternSnapshotFetchResult | null> {
      if (!userId) {
        return null;
      }

      if (
        !options?.force &&
        (hydratedUserId === userId || inFlightUserId === userId)
      ) {
        return null;
      }

      requestSeq += 1;
      const seq = requestSeq;
      inFlightUserId = userId;
      callbacks.onLoadingChange(true);
      callbacks.onErrorChange(null);

      const result = await fetchSnapshot();

      if (seq !== requestSeq || activeUserId !== userId) {
        return result;
      }

      inFlightUserId = null;
      callbacks.onLoadingChange(false);

      if (result.ok && result.snapshot) {
        hydratedUserId = userId;
        callbacks.onSnapshot(result.snapshot, userId);
        callbacks.onErrorChange(null);
      } else {
        if (result.errorKind === "AUTH_ERROR") {
          callbacks.onClearSnapshot();
        }
        callbacks.onErrorChange(result.error ?? "Failed to load setup status.");
      }

      return result;
    },

    getState() {
      return {
        activeUserId,
        hydratedUserId,
        inFlightUserId,
        requestSeq,
      };
    },
  };
}

