/**
 * Phase 26.2.21 — Centralized Authenticated API Client
 * ----------------------------------------------------
 * - Retrieves the current Supabase session before protected API requests.
 * - Proactively refreshes expired/expiring JWTs via single-flight refreshSession().
 * - Retries 401 responses once after refreshing the session.
 * - Never sends literal "undefined", "null", or empty Bearer tokens.
 * - Never logs JWTs or refresh tokens.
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

export interface SupabaseAuthAdapter {
  getSession: () => Promise<{
    data: { session: { access_token?: string | null; expires_at?: number | null } | null };
    error?: { message?: string } | null;
  }>;
  refreshSession: () => Promise<{
    data: { session: { access_token?: string | null; expires_at?: number | null } | null };
    error?: { message?: string } | null;
  }>;
}

export interface AuthenticatedFetchDeps {
  auth?: SupabaseAuthAdapter;
  fetchFn?: typeof fetch;
  nowMs?: () => number;
}

const EXPIRY_SKEW_MS = 30_000;
let inFlightRefreshPromise: Promise<string | null> | null = null;

export function resetAuthenticatedFetchStateForTests(): void {
  inFlightRefreshPromise = null;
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

function decodeJwtExpiryMs(token: string): number | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), "=");
    const jsonStr =
      typeof atob === "function"
        ? atob(padded)
        : Buffer.from(padded, "base64").toString("utf8");
    const payload = JSON.parse(jsonStr) as { exp?: unknown };
    return typeof payload.exp === "number" && Number.isFinite(payload.exp)
      ? payload.exp * 1000
      : null;
  } catch {
    return null;
  }
}

function isTokenExpiredOrExpiring(
  token: string,
  expiresAtSec: number | null | undefined,
  nowMs: number
): boolean {
  const jwtExpMs = decodeJwtExpiryMs(token);
  const expMs =
    jwtExpMs ??
    (typeof expiresAtSec === "number" && Number.isFinite(expiresAtSec)
      ? expiresAtSec * 1000
      : null);
  if (expMs === null) return false;
  return expMs <= nowMs + EXPIRY_SKEW_MS;
}

async function resolveDefaultAuth(): Promise<SupabaseAuthAdapter> {
  const { supabase } = await import("../supabase");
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
      if (error) return null;
      const refreshed = data?.session?.access_token;
      return isValidBearerToken(refreshed) ? refreshed.trim() : null;
    } catch {
      return null;
    } finally {
      inFlightRefreshPromise = null;
    }
  })();
  return inFlightRefreshPromise;
}

export async function getValidAccessToken(
  deps?: AuthenticatedFetchDeps
): Promise<string> {
  const auth = deps?.auth ?? (await resolveDefaultAuth());
  const nowMs = deps?.nowMs ? deps.nowMs() : Date.now();

  let session: { access_token?: string | null; expires_at?: number | null } | null = null;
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
    !isTokenExpiredOrExpiring(candidate.trim(), session?.expires_at, nowMs)
  ) {
    return candidate.trim();
  }

  // Missing or expired/expiring token: attempt single-flight refresh
  const refreshed = await refreshSessionSingleFlight(auth);
  if (isValidBearerToken(refreshed)) {
    return refreshed.trim();
  }

  if (isValidBearerToken(candidate)) {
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

  if (res.status === 401) {
    const refreshed = await refreshSessionSingleFlight(auth);
    if (!isValidBearerToken(refreshed)) {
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
      throw new ApiClientError(
        "SESSION_EXPIRED",
        "Invalid or expired access token. Please sign in again.",
        401
      );
    }
  }

  return res;
}
