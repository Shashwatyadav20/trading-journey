import { describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";
import {
  authenticatedFetch,
  getValidAccessToken,
  ApiClientError,
  resetAuthenticatedFetchStateForTests,
} from "../../../../lib/auth/authenticatedFetch";
import { handleAutoBreakoutGet } from "../../../../app/api/paper/auto-breakout/route";
import { handlePatternScannerGet } from "../../../../app/api/ai/pattern-scanner/route";

function makeJwt(expSeconds: number): string {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(JSON.stringify({ sub: "11111111-2222-3333-4444-555555555555", exp: expSeconds })).toString("base64url");
  return `${header}.${payload}.sig`;
}

describe("Phase 26.2.21 — Centralized Auth Client & Protected API Authorization", () => {
  beforeEach(() => {
    resetAuthenticatedFetchStateForTests();
  });

  it("1. Attaches valid Bearer token from active session", async () => {
    const validJwt = makeJwt(Math.floor(Date.now() / 1000) + 3600);
    const fetchSpy = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const h = new Headers(init?.headers);
      expect(h.get("Authorization")).toBe(`Bearer ${validJwt}`);
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });

    const res = await authenticatedFetch(
      "/api/paper/operations",
      { cache: "no-store" },
      {
        auth: {
          getSession: async () => ({ data: { session: { access_token: validJwt } } }),
          refreshSession: async () => ({ data: { session: null } }),
        },
        fetchFn: fetchSpy as unknown as typeof fetch,
      }
    );
    expect(res.status).toBe(200);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("2. Proactively refreshes expired JWT before sending request", async () => {
    const expiredJwt = makeJwt(Math.floor(Date.now() / 1000) - 60);
    const freshJwt = makeJwt(Math.floor(Date.now() / 1000) + 3600);
    const refreshSpy = vi.fn(async () => ({
      data: { session: { access_token: freshJwt } },
    }));
    const fetchSpy = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const h = new Headers(init?.headers);
      expect(h.get("Authorization")).toBe(`Bearer ${freshJwt}`);
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });

    const res = await authenticatedFetch(
      "/api/ai/pattern-scanner",
      undefined,
      {
        auth: {
          getSession: async () => ({ data: { session: { access_token: expiredJwt } } }),
          refreshSession: refreshSpy,
        },
        fetchFn: fetchSpy as unknown as typeof fetch,
      }
    );
    expect(res.status).toBe(200);
    expect(refreshSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("3. Retries once after 401 by refreshing session, and stops after 1 retry", async () => {
    const initialJwt = makeJwt(Math.floor(Date.now() / 1000) + 3600);
    const refreshedJwt = makeJwt(Math.floor(Date.now() / 1000) + 7200);
    const refreshSpy = vi.fn(async () => ({
      data: { session: { access_token: refreshedJwt } },
    }));
    const fetchSpy = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: "Invalid" }), { status: 401 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }));

    const res = await authenticatedFetch(
      "/api/paper/auto-breakout?live=1",
      undefined,
      {
        auth: {
          getSession: async () => ({ data: { session: { access_token: initialJwt } } }),
          refreshSession: refreshSpy,
        },
        fetchFn: fetchSpy as unknown as typeof fetch,
      }
    );
    expect(res.status).toBe(200);
    expect(refreshSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it("4. Deduplicates concurrent refreshSession calls (single-flight)", async () => {
    const expiredJwt = makeJwt(Math.floor(Date.now() / 1000) - 60);
    const freshJwt = makeJwt(Math.floor(Date.now() / 1000) + 3600);
    const refreshSpy = vi.fn(async () => {
      await new Promise((r) => setTimeout(r, 15));
      return { data: { session: { access_token: freshJwt } } };
    });

    const auth = {
      getSession: async () => ({ data: { session: { access_token: expiredJwt } } }),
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

  it("5. Missing session throws AUTH_REQUIRED and never sends literal undefined/null", async () => {
    const fetchSpy = vi.fn();
    await expect(
      authenticatedFetch(
        "/api/paper/operations",
        undefined,
        {
          auth: {
            getSession: async () => ({ data: { session: { access_token: "undefined" } } }),
            refreshSession: async () => ({ data: { session: null } }),
          },
          fetchFn: fetchSpy as unknown as typeof fetch,
        }
      )
    ).rejects.toMatchObject({ code: "AUTH_REQUIRED" } satisfies Partial<ApiClientError>);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("6. Protected Next.js routes reject unauthenticated calls and succeed with valid auth", async () => {
    const unauthAuto = await handleAutoBreakoutGet(
      new NextRequest("http://localhost:3000/api/paper/auto-breakout?live=1")
    );
    expect(unauthAuto.status).toBe(401);

    const unauthAi = await handlePatternScannerGet(
      new NextRequest("http://localhost:3000/api/ai/pattern-scanner")
    );
    expect(unauthAi.status).toBe(401);

    const validDeps = {
      verifyToken: async () => "11111111-2222-3333-4444-555555555555",
      checkApproved: async () => true,
    };
    const authAuto = await handleAutoBreakoutGet(
      new NextRequest("http://localhost:3000/api/paper/auto-breakout?live=1", {
        headers: { authorization: "Bearer valid-test-token" },
      }),
      validDeps
    );
    expect(authAuto.status).toBe(200);
  });
});
