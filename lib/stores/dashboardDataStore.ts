/**
 * Phase 26.2.48 — Authenticated In-Memory Persistent Dashboard Store
 * -------------------------------------------------------------------
 * - Preserves successfully loaded dashboard data across Next.js route/tab navigation
 *   without storing sensitive portfolio/trading data in localStorage or sessionStorage.
 * - Keyed/scoped to the active authenticated user ID.
 * - Automatically clears all cached module data on logout or user switch.
 * - Never clears existing data on component unmount, auth revalidation, or failed refresh.
 * - Strictly manual-only: never initiates background polling or automatic fetches.
 */

export type DashboardModuleKey =
  | "dedicatedPaperDesk"
  | "aiPatternScanner"
  | "paperOperations"
  | "autoBreakoutPaper"
  | "paperPerformanceValidation"
  | "riskEmergencyControl";

export interface DashboardModuleEntry<T = unknown> {
  data: T;
  loadedAtIso: string;
  error: string | null;
}

class InMemoryDashboardDataStore {
  private activeUserId: string | null = null;
  private readonly entries = new Map<
    DashboardModuleKey,
    DashboardModuleEntry<unknown>
  >();
  private readonly listeners = new Set<() => void>();

  private notify(): void {
    for (const listener of this.listeners) {
      try {
        listener();
      } catch {
        // Ignore subscriber errors
      }
    }
  }

  public getActiveUserId(): string | null {
    return this.activeUserId;
  }

  /**
   * Synchronizes the store with the active authenticated user.
   * Clears all in-memory data immediately on logout or user change.
   * Preserves data when the same user refreshes their token or revalidates session.
   */
  public setAuthenticatedUser(userId: string | null): void {
    if (userId === null) {
      if (this.activeUserId !== null || this.entries.size > 0) {
        this.activeUserId = null;
        this.entries.clear();
        this.notify();
      }
      return;
    }

    if (this.activeUserId !== null && this.activeUserId !== userId) {
      this.entries.clear();
    }
    this.activeUserId = userId;
    this.notify();
  }

  public getModuleEntry<T>(
    key: DashboardModuleKey
  ): DashboardModuleEntry<T> | null {
    return (this.entries.get(key) as DashboardModuleEntry<T> | undefined) ?? null;
  }

  public setModuleData<T>(
    key: DashboardModuleKey,
    data: T,
    loadedAtIso = new Date().toISOString()
  ): void {
    this.entries.set(key, {
      data,
      loadedAtIso,
      error: null,
    });
    this.notify();
  }

  public setModuleError(key: DashboardModuleKey, error: string | null): void {
    const existing = this.entries.get(key);
    if (!existing) return;
    this.entries.set(key, {
      ...existing,
      error,
    });
    this.notify();
  }

  public clearModule(key: DashboardModuleKey): void {
    if (this.entries.delete(key)) {
      this.notify();
    }
  }

  public clearAll(): void {
    this.activeUserId = null;
    if (this.entries.size > 0) {
      this.entries.clear();
    }
    this.notify();
  }

  public subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
}

export const dashboardDataStore = new InMemoryDashboardDataStore();

export function resetDashboardDataStoreForTests(): void {
  dashboardDataStore.clearAll();
}

