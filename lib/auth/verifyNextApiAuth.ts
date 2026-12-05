/**
 * Phase 26.2.15 — Server-Side Next.js API Authentication & Profile Approval
 * ------------------------------------------------------------------------
 * Verifies Supabase user JWT (Authorization: Bearer <token>) server-side
 * and checks profiles.approved === true using server-only service-role client.
 * Never trusts x-user-id, query params, or user-provided service-role keys.
 */
import { NextRequest, NextResponse } from "next/server";
import {
  getAdminSupabaseClient,
  isSupabaseConfigured,
} from "../../backend/src/db/supabaseClient";

export class NextApiAuthError extends Error {
  public readonly statusCode: 401 | 403 | 503;
  constructor(statusCode: 401 | 403 | 503, message: string) {
    super(message);
    this.statusCode = statusCode;
    this.name = "NextApiAuthError";
  }
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface VerifiedNextApiUser {
  userId: string;
}

export interface VerifyNextApiDeps {
  verifyToken?: (token: string) => Promise<string>;
  checkApproved?: (userId: string) => Promise<boolean>;
}

export async function verifyNextApiAuth(
  req: NextRequest,
  deps?: VerifyNextApiDeps
): Promise<VerifiedNextApiUser> {
  const authHeader = req.headers.get("authorization");
  if (!authHeader) {
    throw new NextApiAuthError(401, "Missing Authorization header.");
  }
  if (!authHeader.startsWith("Bearer ")) {
    throw new NextApiAuthError(
      401,
      "Authorization header must use the Bearer scheme."
    );
  }
  const token = authHeader.slice(7).trim();
  if (!token) {
    throw new NextApiAuthError(401, "Bearer token is empty.");
  }

  let userId: string;
  if (deps?.verifyToken) {
    userId = await deps.verifyToken(token);
  } else {
    if (!isSupabaseConfigured()) {
      throw new NextApiAuthError(
        503,
        "Authentication service is temporarily unavailable."
      );
    }
    try {
      const supabase = getAdminSupabaseClient();
      const { data, error } = await supabase.auth.getUser(token);
      if (error || !data?.user?.id || !UUID_RE.test(data.user.id)) {
        throw new NextApiAuthError(401, "Invalid or expired access token.");
      }
      userId = data.user.id;
    } catch (err) {
      if (err instanceof NextApiAuthError) throw err;
      throw new NextApiAuthError(401, "Invalid or expired access token.");
    }
  }

  let approved = false;
  if (deps?.checkApproved) {
    approved = await deps.checkApproved(userId);
  } else {
    try {
      const supabase = getAdminSupabaseClient();
      const { data, error } = await supabase
        .from("profiles")
        .select("approved")
        .eq("id", userId)
        .maybeSingle<{ approved: boolean }>();
      if (error) {
        throw new NextApiAuthError(
          403,
          "Could not verify account approval status. Access denied."
        );
      }
      approved = data?.approved === true;
    } catch (err) {
      if (err instanceof NextApiAuthError) throw err;
      throw new NextApiAuthError(
        403,
        "Could not verify account approval status. Access denied."
      );
    }
  }

  if (!approved) {
    throw new NextApiAuthError(
      403,
      "Your account is pending admin approval."
    );
  }

  return { userId };
}

export function authErrorToResponse(err: unknown): NextResponse | null {
  if (err instanceof NextApiAuthError) {
    return NextResponse.json(
      { ok: false, error: err.message },
      { status: err.statusCode }
    );
  }
  return null;
}
