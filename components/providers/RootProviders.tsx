"use client";

import React from "react";
import { AuthProvider } from "@/context/AuthContext";

/**
 * Phase 26.2.48: Root-level client providers mounted in app/layout.tsx so
 * authentication and approval state persist across Next.js route/tab navigation
 * without unmounting or re-running "Checking account authorization...".
 */
export function RootProviders({ children }: { children: React.ReactNode }) {
  return <AuthProvider>{children}</AuthProvider>;
}

