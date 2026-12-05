import { describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";
import {
  authenticatedFetch,
  getValidAccessToken,
  ApiClientError,
  clearAuthCircuitBreaker,
  getAuthCircuitBreakerState,
  isAuthStopError,
  resetAuthenticatedFetchStateForTests,
} from "../../../../lib/auth/authenticatedFetch";
import { handleAutoBreakoutGet } from "../../../../app/api/paper/auto-breakout/route";
import { handlePatternScannerGet } from "../../../../app/api/ai/pattern-scanner/route";
import { verifyNextApiAuth, NextApiAuthError } from "../../../../lib/auth/verifyNextApiAuth";
import { setSupabaseConfiguredOverride } from "../../db/supabaseClient";

function makeJwt(expSeconds: number): string {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(
    JSON.stringify({ sub: "11111111-2222-3333-4444-555555555555", exp: expSeconds })
  ).toString("base64url");
  return `${header}.${payload}.sig`;
}

describe("Phase 26.2.22 — Auth Lifecycle, Refresh, Circuit Breaker & Polling Safety (12 Tests)", () => {
  beforeEach(() => {
    resetAuthenticatedFetchStateForTests();
    setSupabaseConfiguredOverride(null);
  });

  it("1. Valid session over repeated polling attaches Bearer token without unnecessary refresh", async () => {
    const validExp = Math.floor(Date.now() / 1000) + 3600;
    const validJwt = makeJwt(validExp);
    const refreshSpy = vi.fn(async () => ({ data: { session: null } }));
    const fetchSpy = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      expect(new Headers(init?.headers).get("Authorization")).toBe(`Bearer ${validJwt}`);
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });

    const auth = {
      getSession: async () => ({
        data: { session: { access_token: validJwt, expires_at: validExp } },
      }),
      refreshSession: refreshSpy,
    };

    for (let i = 0; i < 4; i++) {
      const res = await authenticatedFetch("/api/paper/auto-breakout?live=1", undefined, {
        auth,
        fetchFn: fetchSpy as unknown as typeof fetch,
      });
      expect(res.status).toBe(200);
    }
    expect(fetchSpy).toHaveBeenCalledTimes(4);
    expect(refreshSpy).not.toHaveBeenCalled();
  });

  it("2. Expiring session (within skew) refreshes successfully once", async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const expiringJwt = makeJwt(nowSec + 5);
    const freshJwt = makeJwt(nowSec + 3600);
    const refreshSpy = vi.fn(async () => ({
      data: { session: { access_token: freshJwt, expires_at: nowSec + 3600 } },
    }));
    const fetchSpy = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      expect(new Headers(init?.headers).get("Authorization")).toBe(`Bearer ${freshJwt}`);
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });

    const res = await authenticatedFetch("/api/paper/operations", undefined, {
      auth: {
        getSession: async () => ({
          data: { session: { access_token: expiringJwt, expires_at: nowSec + 5 } },
        }),
        refreshSession: refreshSpy,
      },
      fetchFn: fetchSpy as unknown as typeof fetch,
    });
    expect(res.status).toBe(200);
    expect(refreshSpy).toHaveBeenCalledTimes(1);
  });

  it("3. Expired access token with valid refresh token refreshes and succeeds", async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const expiredJwt = makeJwt(nowSec - 120);
    const freshJwt = makeJwt(nowSec + 3600);
    const refreshSpy = vi.fn(async () => ({
      data: { session: { access_token: freshJwt, expires_at: nowSec + 3600 } },
    }));
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));

    const res = await authenticatedFetch("/api/ai/pattern-scanner", undefined, {
      auth: {
        getSession: async () => ({
          data: { session: { access_token: expiredJwt, expires_at: nowSec - 120 } },
        }),
        refreshSession: refreshSpy,
      },
      fetchFn: fetchSpy as unknown as typeof fetch,
    });
    expect(res.status).toBe(200);
    expect(refreshSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("4. Invalid/revoked refresh token throws SESSION_EXPIRED and opens circuit breaker", async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const expiredJwt = makeJwt(nowSec - 60);
    const refreshSpy = vi.fn(async () => ({
      data: { session: null },
      error: { message: "Invalid Refresh Token" },
    }));
    const fetchSpy = vi.fn();

    await expect(
      authenticatedFetch("/api/paper/operations", undefined, {
        auth: {
          getSession: async () => ({
            data: { session: { access_token: expiredJwt, expires_at: nowSec - 60 } },
          }),
          refreshSession: refreshSpy,
        },
        fetchFn: fetchSpy as unknown as typeof fetch,
      })
    ).rejects.toMatchObject({ code: "SESSION_EXPIRED" } satisfies Partial<ApiClientError>);

    expect(getAuthCircuitBreakerState()).toBe("SESSION_EXPIRED");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("5. Concurrent API requests share one single-flight refreshSession call", async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const expiredJwt = makeJwt(nowSec - 60);
    const freshJwt = makeJwt(nowSec + 3600);
    const refreshSpy = vi.fn(async () => {
      await new Promise((r) => setTimeout(r, 15));
      return { data: { session: { access_token: freshJwt, expires_at: nowSec + 3600 } } };
    });

    const auth = {
      getSession: async () => ({
        data: { session: { access_token: expiredJwt, expires_at: nowSec - 60 } },
      }),
      refreshSession: refreshSpy,
    };

    const [t1, t2, t3] = await Promise.all([
      getValidAccessToken({ auth }),
      getValidAccessToken({ auth }),
      getValidAccessToken({ auth }),
    ]);

    expect(t1).toBe(freshJwt);
    expect(t2).toBe(freshJwt);
    expect(t3).toBe(freshJwt);
    expect(refreshSpy).toHaveBeenCalledTimes(1);
  });

  it("6. HTTP 401 after a valid refreshed token stops after 1 retry and opens circuit breaker", async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const initialJwt = makeJwt(nowSec + 3600);
    const refreshedJwt = makeJwt(nowSec + 7200);
    const refreshSpy = vi.fn(async () => ({
      data: { session: { access_token: refreshedJwt, expires_at: nowSec + 7200 } },
    }));
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({ error: "Invalid" }), { status: 401 }));

    await expect(
      authenticatedFetch("/api/paper/auto-breakout?live=1", undefined, {
        auth: {
          getSession: async () => ({
            data: { session: { access_token: initialJwt, expires_at: nowSec + 3600 } },
          }),
          refreshSession: refreshSpy,
        },
        fetchFn: fetchSpy as unknown as typeof fetch,
      })
    ).rejects.toMatchObject({ code: "SESSION_EXPIRED" } satisfies Partial<ApiClientError>);

    expect(refreshSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(getAuthCircuitBreakerState()).toBe("SESSION_EXPIRED");
  });

  it("7. HTTP 403 does NOT trigger session refresh or circuit breaker", async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const validJwt = makeJwt(nowSec + 3600);
    const refreshSpy = vi.fn();
    const fetchSpy = vi.fn(async () =>
      new Response(JSON.stringify({ error: "Pending approval" }), { status: 403 })
    );

    const res = await authenticatedFetch("/api/paper/operations", undefined, {
      auth: {
        getSession: async () => ({
          data: { session: { access_token: validJwt, expires_at: nowSec + 3600 } },
        }),
        refreshSession: refreshSpy,
      },
      fetchFn: fetchSpy as unknown as typeof fetch,
    });

    expect(res.status).toBe(403);
    expect(refreshSpy).not.toHaveBeenCalled();
    expect(getAuthCircuitBreakerState()).toBeNull();
  });

  it("8. Backend HTTP 500 does NOT trigger session refresh or circuit breaker", async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const validJwt = makeJwt(nowSec + 3600);
    const refreshSpy = vi.fn();
    const fetchSpy = vi.fn(async () =>
      new Response(JSON.stringify({ error: "Internal Server Error" }), { status: 500 })
    );

    const res = await authenticatedFetch("/api/paper/operations", undefined, {
      auth: {
        getSession: async () => ({
          data: { session: { access_token: validJwt, expires_at: nowSec + 3600 } },
        }),
        refreshSession: refreshSpy,
      },
      fetchFn: fetchSpy as unknown as typeof fetch,
    });

    expect(res.status).toBe(500);
    expect(refreshSpy).not.toHaveBeenCalled();
    expect(getAuthCircuitBreakerState()).toBeNull();
  });

  it("9. Missing session opens AUTH_REQUIRED circuit breaker and stops subsequent poll calls", async () => {
    const getSessionSpy = vi.fn(async () => ({ data: { session: null } }));
    const refreshSpy = vi.fn(async () => ({ data: { session: null } }));
    const fetchSpy = vi.fn();
    const deps = {
      auth: { getSession: getSessionSpy, refreshSession: refreshSpy },
      fetchFn: fetchSpy as unknown as typeof fetch,
    };

    await expect(authenticatedFetch("/api/paper/operations", undefined, deps)).rejects.toMatchObject({
      code: "AUTH_REQUIRED",
    } satisfies Partial<ApiClientError>);

    // Second poll immediately stops via circuit breaker without calling getSession/refresh/fetch
    await expect(authenticatedFetch("/api/paper/operations", undefined, deps)).rejects.toMatchObject({
      code: "AUTH_REQUIRED",
    } satisfies Partial<ApiClientError>);

    expect(getSessionSpy).toHaveBeenCalledTimes(1);
    expect(refreshSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("10. Successful re-authentication clears circuit breaker and resumes polling", async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const validJwt = makeJwt(nowSec + 3600);

    await expect(
      authenticatedFetch("/api/paper/operations", undefined, {
        auth: {
          getSession: async () => ({ data: { session: null } }),
          refreshSession: async () => ({ data: { session: null } }),
        },
        fetchFn: vi.fn() as unknown as typeof fetch,
      })
    ).rejects.toMatchObject({ code: "AUTH_REQUIRED" });

    clearAuthCircuitBreaker();
    expect(getAuthCircuitBreakerState()).toBeNull();

    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
    const res = await authenticatedFetch("/api/paper/operations", undefined, {
      auth: {
        getSession: async () => ({
          data: { session: { access_token: validJwt, expires_at: nowSec + 3600 } },
        }),
        refreshSession: vi.fn(),
      },
      fetchFn: fetchSpy as unknown as typeof fetch,
    });
    expect(res.status).toBe(200);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("11. SSE auth failure classifies as stop error and prevents repeated reconnects", async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const expiredJwt = makeJwt(nowSec - 10);
    const refreshSpy = vi.fn(async () => ({ data: { session: null } }));

    let caught: unknown = null;
    try {
      await authenticatedFetch("/api/paper/live-stream", undefined, {
        auth: {
          getSession: async () => ({
            data: { session: { access_token: expiredJwt, expires_at: nowSec - 10 } },
          }),
          refreshSession: refreshSpy,
        },
        fetchFn: vi.fn() as unknown as typeof fetch,
      });
    } catch (err) {
      caught = err;
    }

    expect(isAuthStopError(caught)).toBe(true);
    expect(getAuthCircuitBreakerState()).toBe("SESSION_EXPIRED");
  });

  it("12. verifyNextApiAuth returns 503 when backend Supabase config is missing and enforces 401/403", async () => {
    const unauthAuto = await handleAutoBreakoutGet(
      new NextRequest("http://localhost:3000/api/paper/auto-breakout?live=1")
    );
    expect(unauthAuto.status).toBe(401);

    const unauthAi = await handlePatternScannerGet(
      new NextRequest("http://localhost:3000/api/ai/pattern-scanner")
    );
    expect(unauthAi.status).toBe(401);

    setSupabaseConfiguredOverride(false);
    await expect(
      verifyNextApiAuth(
        new NextRequest("http://localhost:3000/api/paper/operations", {
          headers: { authorization: "Bearer some.valid.jwt" },
        })
      )
    ).rejects.toMatchObject({ statusCode: 503 } satisfies Partial<NextApiAuthError>);
  });
});