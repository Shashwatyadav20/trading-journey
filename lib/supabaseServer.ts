import { createClient, type SupabaseClient } from "@supabase/supabase-js";

let cachedServerAdminClient: SupabaseClient | null = null;

/**
 * Server-only Supabase admin client using `SUPABASE_SERVICE_ROLE_KEY`.
 * Bypasses RLS for trusted Next.js API routes and server actions.
 * Never import this file into `"use client"` components.
 */
export function getServerSupabaseAdminClient(): SupabaseClient {
  if (typeof window !== "undefined") {
    throw new Error(
      "getServerSupabaseAdminClient() must only be called on the server."
    );
  }

  if (cachedServerAdminClient) {
    return cachedServerAdminClient;
  }

  const supabaseUrl =
    process.env.NEXT_PUBLIC_SUPABASE_URL ?? process.env.SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error(
      "Missing server Supabase credentials. Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env.local."
    );
  }

  cachedServerAdminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });

  return cachedServerAdminClient;
}
