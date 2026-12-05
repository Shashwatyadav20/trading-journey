/**
 * Phase 26.2.22 — Centralized Authenticated API Client
 * ----------------------------------------------------
 * - Uses Supabase's native session lifecycle (autoRefreshToken + persistSession).
 * - Listens to onAuthStateChange so re-authentication automatically clears circuit-breaker state.
 * - Uses single-flight refreshSession() only when session is missing/expired or on HTTP 401.
 * - Retries HTTP 401 at most once after a validated refresh; never refreshes on 403 or 5xx.
 * - Stops repeated polling loops via an auth circuit breaker until re-authenticated.
 * - Never sends literal "undefined", "null", or empty Bearer tokens, and never logs tokens.
 */

export type AuthFailureCode =
  | "AUTH_REQUIRED"
  | "SESSION_EXPIRED"
  | "ACCESS_DENIED"
  | "API_UNAVAILABLE";

export class ApiClientError extends Error {
  public readonly code: AuthFailureCode;
  public readonly statusCode?: number;

  constructor(code: AuthFailureCode, message: string, statusCode?: number) {
    super(message);
    this.code = code;
    this.statusCode = statusCode;
    this.name = "ApiClientError";
  }
}

export interface SupabaseSessionLike {
  access_token?: string | null;
  expires_at?: number | null;
}

export interface SupabaseAuthAdapter {
  getSession: () => Promise<{
    data: { session: SupabaseSessionLike | null };
    error?: { message?: string } | null;
  }>;
  refreshSession: () => Promise<{
    data: { session: SupabaseSessionLike | null };
    error?: { message?: string } | null;
  }>;
  onAuthStateChange?: (
    callback: (event: string, session: SupabaseSessionLike | null) => void
  ) => { data: { subscription: { unsubscribe: () => void } } };
}

export interface AuthenticatedFetchDeps {
  auth?: SupabaseAuthAdapter;
  fetchFn?: typeof fetch;
  nowMs?: () => number;
}

const EXPIRY_SKEW_MS = 10_000;
let inFlightRefreshPromise: Promise<string | null> | null = null;
let authCircuitOpenReason: "AUTH_REQUIRED" | "SESSION_EXPIRED" | null = null;
let authListenerBound = false;

export function resetAuthenticatedFetchStateForTests(): void {
  inFlightRefreshPromise = null;
  authCircuitOpenReason = null;
  authListenerBound = false;
}

export function clearAuthCircuitBreaker(): void {
  authCircuitOpenReason = null;
}

export function getAuthCircuitBreakerState(): "AUTH_REQUIRED" | "SESSION_EXPIRED" | null {
  return authCircuitOpenReason;
}

export function isAuthStopError(err: unknown): boolean {
  return (
    err instanceof ApiClientError &&
    (err.code === "AUTH_REQUIRED" || err.code === "SESSION_EXPIRED")
  );
}

function isValidBearerToken(token: unknown): token is string {
  if (typeof token !== "string") return false;
  const trimmed = token.trim();
  return (
    trimmed.length > 0 &&
    trimmed !== "undefined" &&
    trimmed !== "null"
  );
}

function normalizeExpiresAtMs(expiresAt: number | null | undefined): number | null {
  if (typeof expiresAt !== "number" || !Number.isFinite(expiresAt) || expiresAt <= 0) {
    return null;
  }
  // Supabase session.expires_at is in Unix seconds; normalize to ms safely.
  return expiresAt < 1e12 ? expiresAt * 1000 : expiresAt;
}

function isSessionExpiredOrExpiring(
  session: SupabaseSessionLike | null,
  nowMs: number
): boolean {
  if (!session) return true;
  const expMs = normalizeExpiresAtMs(session.expires_at);
  if (expMs === null) return false;
  return expMs <= nowMs + EXPIRY_SKEW_MS;
}

async function resolveDefaultAuth(): Promise<SupabaseAuthAdapter> {
  const { supabase } = await import("../supabase");
  if (!authListenerBound && typeof supabase.auth.onAuthStateChange === "function") {
    authListenerBound = true;
    supabase.auth.onAuthStateChange((event, session) => {
      if (
        (event === "SIGNED_IN" || event === "TOKEN_REFRESHED") &&
        isValidBearerToken(session?.access_token)
      ) {
        authCircuitOpenReason = null;
      } else if (event === "SIGNED_OUT") {
        authCircuitOpenReason = "AUTH_REQUIRED";
      }
    });
  }
  return supabase.auth;
}

async function refreshSessionSingleFlight(
  auth: SupabaseAuthAdapter
): Promise<string | null> {
  if (inFlightRefreshPromise) {
    return inFlightRefreshPromise;
  }
  inFlightRefreshPromise = (async () => {
    try {
      const { data, error } = await auth.refreshSession();
      if (error || !data?.session) return null;
      const refreshed = data.session.access_token;
      if (!isValidBearerToken(refreshed)) return null;
      authCircuitOpenReason = null;
      return refreshed.trim();
    } catch {
      return null;
    } finally {
      inFlightRefreshPromise = null;
    }
  })();
  return inFlightRefreshPromise;
}

function throwCircuitError(): never {
  if (authCircuitOpenReason === "SESSION_EXPIRED") {
    throw new ApiClientError(
      "SESSION_EXPIRED",
      "Your session has expired. Please sign in again.",
      401
    );
  }
  throw new ApiClientError(
    "AUTH_REQUIRED",
    "Authentication required. Please sign in to continue.",
    401
  );
}

export async function getValidAccessToken(
  deps?: AuthenticatedFetchDeps
): Promise<string> {
  if (authCircuitOpenReason) {
    throwCircuitError();
  }

  const auth = deps?.auth ?? (await resolveDefaultAuth());
  const nowMs = deps?.nowMs ? deps.nowMs() : Date.now();

  let session: SupabaseSessionLike | null = null;
  try {
    const { data, error } = await auth.getSession();
    if (!error) {
      session = data?.session ?? null;
    }
  } catch {
    session = null;
  }

  const candidate = session?.access_token;
  if (
    isValidBearerToken(candidate) &&
    !isSessionExpiredOrExpiring(session, nowMs)
  ) {
    return candidate.trim();
  }

  // Session is missing or expired/expiring: attempt single-flight refresh
  const refreshed = await refreshSessionSingleFlight(auth);
  if (isValidBearerToken(refreshed)) {
    return refreshed.trim();
  }

  if (isValidBearerToken(candidate)) {
    authCircuitOpenReason = "SESSION_EXPIRED";
    throw new ApiClientError(
      "SESSION_EXPIRED",
      "Your session has expired. Please sign in again.",
      401
    );
  }

  authCircuitOpenReason = "AUTH_REQUIRED";
  throw new ApiClientError(
    "AUTH_REQUIRED",
    "Authentication required. Please sign in to continue.",
    401
  );
}

export async function getAuthenticatedHeaders(
  extra?: Record<string, string>,
  deps?: AuthenticatedFetchDeps
): Promise<Record<string, string>> {
  const token = await getValidAccessToken(deps);
  return {
    ...(extra ?? {}),
    Authorization: `Bearer ${token}`,
  };
}

export async function authenticatedFetch(
  input: RequestInfo | URL,
  init?: RequestInit,
  deps?: AuthenticatedFetchDeps
): Promise<Response> {
  if (authCircuitOpenReason) {
    throwCircuitError();
  }

  const auth = deps?.auth ?? (await resolveDefaultAuth());
  const fetchFn = deps?.fetchFn ?? fetch;
  const token = await getValidAccessToken({ ...deps, auth });

  const buildHeaders = (bearer: string): Headers => {
    const h = new Headers(init?.headers);
    h.set("Authorization", `Bearer ${bearer}`);
    return h;
  };

  let res: Response;
  try {
    res = await fetchFn(input, {
      ...init,
      headers: buildHeaders(token),
    });
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      throw err;
    }
    throw new ApiClientError(
      "API_UNAVAILABLE",
      err instanceof Error ? err.message : "Network request failed."
    );
  }

  // Only HTTP 401 triggers a single refresh+retry. Never refresh on 403 or 5xx.
  if (res.status === 401) {
    const refreshed = await refreshSessionSingleFlight(auth);
    if (!isValidBearerToken(refreshed)) {
      authCircuitOpenReason = "SESSION_EXPIRED";
      throw new ApiClientError(
        "SESSION_EXPIRED",
        "Your session has expired. Please sign in again.",
        401
      );
    }

    try {
      res = await fetchFn(input, {
        ...init,
        headers: buildHeaders(refreshed.trim()),
      });
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") {
        throw err;
      }
      throw new ApiClientError(
        "API_UNAVAILABLE",
        err instanceof Error ? err.message : "Network request failed."
      );
    }

    if (res.status === 401) {
      authCircuitOpenReason = "SESSION_EXPIRED";
      throw new ApiClientError(
        "SESSION_EXPIRED",
        "Your session could not be verified. Please sign in again.",
        401
      );
    }
  }

  return res;
}
