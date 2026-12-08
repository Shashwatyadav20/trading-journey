"use client";

import React, { createContext, useContext, useEffect, useRef, useState } from "react";
import { User, Session } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabase";
import { dashboardDataStore } from "@/lib/stores/dashboardDataStore";

interface AuthContextType {
  user: User | null;
  session: Session | null;
  loading: boolean;
  /** null = not yet fetched, true/false = actual server value */
  approved: boolean | null;
  approvalLoading: boolean;
  authWarning: string | null;
  signUp: (email: string, password: string) => Promise<{ error: Error | null }>;
  signIn: (email: string, password: string) => Promise<{ error: Error | null }>;
  signOut: () => Promise<{ error: Error | null }>;
  loginAsLocalDev: () => void;
}

const DEV_USER: User = {
  id: "local-trader-01",
  app_metadata: { provider: "local" },
  user_metadata: { name: "Local Trader" },
  aud: "authenticated",
  created_at: new Date().toISOString(),
  email: "trader@local.dev",
} as unknown as User;

export const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [approved, setApproved] = useState<boolean | null>(null);
  const [approvalLoading, setApprovalLoading] = useState<boolean>(false);
  const [authWarning, setAuthWarning] = useState<string | null>(null);

  const approvedUserIdRef = useRef<string | null>(null);
  const approvedValueRef = useRef<boolean | null>(null);
  const inFlightApprovalRef = useRef<{
    userId: string;
    promise: Promise<void>;
  } | null>(null);

  /** Fetches the server-side approval status for the current user using single-flight
   *  deduplication. Reuses already-resolved approval during token refreshes so tabs
   *  do not flash "Checking account authorization..." or lose mounted state. */
  async function fetchApprovalStatus(userId: string) {
    dashboardDataStore.setAuthenticatedUser(userId);

    if (userId === "local-trader-01") {
      approvedUserIdRef.current = userId;
      approvedValueRef.current = true;
      setApproved(true);
      setAuthWarning(null);
      return;
    }

    if (inFlightApprovalRef.current?.userId === userId) {
      return inFlightApprovalRef.current.promise;
    }

    const alreadyResolvedForUser =
      approvedUserIdRef.current === userId && approvedValueRef.current !== null;

    if (!alreadyResolvedForUser) {
      setApprovalLoading(true);
    }

    const run = (async () => {
      try {
        const { data, error } = await supabase
          .from("profiles")
          .select("approved")
          .eq("id", userId)
          .maybeSingle();

        if (error) {
          console.error("[AUTH] Failed to fetch approval status:", error.message);
          if (alreadyResolvedForUser && approvedValueRef.current === true) {
            setAuthWarning(
              "Temporary authorization check issue; retained verified session."
            );
          } else {
            approvedUserIdRef.current = userId;
            approvedValueRef.current = false;
            setApproved(false);
          }
        } else {
          const approvedValue = data?.approved ?? false;
          approvedUserIdRef.current = userId;
          approvedValueRef.current = approvedValue;
          setApproved(approvedValue);
          setAuthWarning(null);
        }
      } catch (err) {
        console.error("[AUTH] Exception fetching approval status:", err);
        if (alreadyResolvedForUser && approvedValueRef.current === true) {
          setAuthWarning(
            "Temporary authorization check issue; retained verified session."
          );
        } else {
          approvedUserIdRef.current = userId;
          approvedValueRef.current = false;
          setApproved(false);
        }
      } finally {
        if (!alreadyResolvedForUser) {
          setApprovalLoading(false);
        }
        if (inFlightApprovalRef.current?.userId === userId) {
          inFlightApprovalRef.current = null;
        }
      }
    })();

    inFlightApprovalRef.current = { userId, promise: run };
    return run;
  }

  const loginAsLocalDev = () => {
    if (typeof window !== "undefined") {
      localStorage.setItem("tj-dev-user", "true");
    }
    dashboardDataStore.setAuthenticatedUser(DEV_USER.id);
    approvedUserIdRef.current = DEV_USER.id;
    approvedValueRef.current = true;
    setUser(DEV_USER);
    setApproved(true);
    setAuthWarning(null);
    setLoading(false);
  };

  useEffect(() => {
    const getInitialSession = async () => {
      try {
        if (typeof window !== "undefined" && localStorage.getItem("tj-dev-user") === "true") {
          setUser(DEV_USER);
          setApproved(true);
          setLoading(false);
          return;
        }

        const isPlaceholder =
          !process.env.NEXT_PUBLIC_SUPABASE_URL ||
          process.env.NEXT_PUBLIC_SUPABASE_URL.includes("placeholder-project");

        if (isPlaceholder) {
          // Auto-enable local developer session if placeholder Supabase is configured
          setUser(DEV_USER);
          setApproved(true);
          setLoading(false);
          return;
        }

        const { data } = await supabase.auth.getSession();
        const s = data.session;
        const u = s?.user ?? null;
        console.log(`[AUTH] session restored: ${u ? u.id : "null"}`);
        setSession(s);
        setUser(u);
        if (u) {
          await fetchApprovalStatus(u.id);
        } else {
          dashboardDataStore.setAuthenticatedUser(null);
          approvedUserIdRef.current = null;
          approvedValueRef.current = null;
          setApproved(null);
          setAuthWarning(null);
        }
      } catch (err) {
        console.error("[AUTH] Error getting initial session:", err);
        // Fallback to dev user on network/config failure
        setUser(DEV_USER);
        setApproved(true);
      } finally {
        setLoading(false);
      }
    };

    getInitialSession();

    const { data: authListener } = supabase.auth.onAuthStateChange(
      async (event, currentSession) => {
        const u = currentSession?.user ?? null;
        console.log(`[AUTH] onAuthStateChange event=${event} user_id=${u?.id ?? "none"}`);
        setSession(currentSession);
        setUser(u);
        setLoading(false);

        if (u) {
          await fetchApprovalStatus(u.id);
        } else {
          dashboardDataStore.setAuthenticatedUser(null);
          approvedUserIdRef.current = null;
          approvedValueRef.current = null;
          setApproved(null);
          setAuthWarning(null);
        }
      }
    );

    return () => {
      authListener.subscription.unsubscribe();
    };
  }, []);

  const signUp = async (email: string, password: string) => {
    try {
      const { error } = await supabase.auth.signUp({ email, password });
      return { error };
    } catch (err: any) {
      return { error: err };
    }
  };

  const signIn = async (email: string, password: string) => {
    try {
      const { error } = await supabase.auth.signInWithPassword({
        email,
        password,
      });
      return { error };
    } catch (err: any) {
      return { error: err };
    }
  };

  const signOut = async () => {
    try {
      if (typeof window !== "undefined") {
        localStorage.removeItem("tj-dev-user");
      }
      dashboardDataStore.setAuthenticatedUser(null);
      approvedUserIdRef.current = null;
      approvedValueRef.current = null;
      setUser(null);
      setSession(null);
      setApproved(null);
      setAuthWarning(null);
      const { error } = await supabase.auth.signOut();
      return { error };
    } catch (err: any) {
      return { error: err };
    }
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        session,
        loading,
        approved,
        approvalLoading,
        authWarning,
        signUp,
        signIn,
        signOut,
        loginAsLocalDev,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
}
