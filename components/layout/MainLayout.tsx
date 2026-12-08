"use client";

import React, { useState, useEffect, useRef, useContext } from "react";
import Sidebar, {
  NavTabId,
  MarketMode,
  FOREX_TABS,
  INDIAN_TABS,
} from "./Sidebar";
import Header from "./Header";

// ── Forex / Global views ──────────────────────────────────────────────────────
import GlobalQuantDeskView from "../forex/GlobalQuantDeskView";
import DashboardView from "../views/DashboardView";
import JournalView from "../views/JournalView";
import LiveChartsView from "../views/LiveChartsView";
import StrategiesView from "../views/StrategiesView";
import AnalyticsView from "../views/AnalyticsView";
import CalendarView from "../views/CalendarView";
import MonthlyReviewView from "../views/MonthlyReviewView";
import SettingsView from "../views/SettingsView";

// ── Indian Market views ───────────────────────────────────────────────────────
import IMOverviewView from "../indian-market/IMOverviewView";
import { IMPaperTradingView } from "../indian-market/IMPaperTradingView";
import IMOptionChain from "../indian-market/IMOptionChain";
import IMStrategy from "../indian-market/IMStrategy";
import IMPositions from "../indian-market/IMPositions";
import IMBacktestView from "../indian-market/IMBacktestView";
import BacktestLedgerView from "../indian-market/BacktestLedgerView";
import IMPostPhase40OperationsDashboard from "../indian-market/IMPostPhase40OperationsDashboard";
import IMSwingTradingView from "../indian-market/IMSwingTradingView"; // Legacy / Standard Swing
import FOQuantDeskView from "../indian-market/fo/FOQuantDeskView"; // Dedicated Isolated F&O Quant Desk
import IntradayDeskView from "../indian-market/intraday/IntradayDeskView"; // Dedicated Isolated Intraday Desk
import { AIBreakoutScannerView } from "../ai/breakout-scanner/AIBreakoutScannerView";
import AIResearchCommandCenter from "../ai/AIResearchCommandCenter";

// ── Providers ─────────────────────────────────────────────────────────────────
import { TradeProvider, useTrades } from "../../context/TradeContext";
import { AuthContext, AuthProvider, useAuth } from "../../context/AuthContext";
import { MarketDataProvider } from "../../context/MarketDataContext";
import AuthModal from "../auth/AuthModal";
import MigrationModal from "../auth/MigrationModal";
import PendingApprovalScreen from "../auth/PendingApprovalScreen";
import { Loader2, TrendingUp } from "lucide-react";

// ─── LocalStorage persistence keys ───────────────────────────────────────────
const MARKET_MODE_KEY = "tj-market-mode";
const ACTIVE_TAB_KEY = "tj-active-tab";

// ─── Helper: safely load persisted value from localStorage ───────────────────
function loadPersisted<T extends string>(key: string, fallback: T, allowed: T[]): T {
  if (typeof window === "undefined") return fallback;
  try {
    const saved = localStorage.getItem(key) as T | null;
    return saved && allowed.includes(saved) ? saved : fallback;
  } catch {
    return fallback;
  }
}

export function resolveValidActiveTab(
  marketMode: MarketMode,
  tab: NavTabId
): NavTabId {
  const allowed = marketMode === "indian" ? INDIAN_TABS : FOREX_TABS;
  if (allowed.includes(tab)) {
    return tab;
  }
  return marketMode === "indian" ? "im-overview" : "dashboard";
}

interface MainContentErrorBoundaryProps {
  tabId: NavTabId;
  onResetToDashboard: () => void;
  children: React.ReactNode;
}

interface MainContentErrorBoundaryState {
  hasError: boolean;
  errorMessage: string | null;
}

class MainContentErrorBoundary extends React.Component<
  MainContentErrorBoundaryProps,
  MainContentErrorBoundaryState
> {
  constructor(props: MainContentErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, errorMessage: null };
  }

  static getDerivedStateFromError(error: Error): MainContentErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || "Unexpected rendering error in this view.",
    };
  }

  componentDidUpdate(prevProps: MainContentErrorBoundaryProps) {
    if (prevProps.tabId !== this.props.tabId && this.state.hasError) {
      this.setState({ hasError: false, errorMessage: null });
    }
  }

  componentDidCatch(error: Error) {
    console.error(`[MainLayout] View render error on tab "${this.props.tabId}":`, error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          data-testid="main-content-error-fallback"
          className="p-6 rounded-2xl bg-[#0d1322] border border-rose-500/40 text-slate-100 space-y-4 max-w-2xl mx-auto my-6 shadow-xl"
        >
          <div className="space-y-1">
            <h2 className="text-base font-bold text-rose-300 font-mono">
              Unable to render this page
            </h2>
            <p className="text-xs text-slate-300 font-mono">
              {this.state.errorMessage || "An unexpected client error occurred."}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => this.setState({ hasError: false, errorMessage: null })}
              className="px-3.5 py-2 rounded-xl bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-500/40 text-cyan-200 text-xs font-mono font-bold cursor-pointer"
            >
              Retry Page
            </button>
            <button
              type="button"
              onClick={() => {
                this.setState({ hasError: false, errorMessage: null });
                this.props.onResetToDashboard();
              }}
              className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-mono font-semibold cursor-pointer"
            >
              Return to Dashboard
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export { FOREX_TABS, INDIAN_TABS };

function MainContent() {
  const { user, loading, approved, approvalLoading, authWarning } = useAuth();
  const { refreshCloudData } = useTrades();

  // ── Persistent market mode ─────────────────────────────────────────────────
  const [marketMode, setMarketMode] = useState<MarketMode>(() =>
    loadPersisted<MarketMode>(MARKET_MODE_KEY, "forex", ["indian", "forex"])
  );

  // ── Persistent active tab ──────────────────────────────────────────────────
  const [activeTab, setActiveTab] = useState<NavTabId>(() => {
    const mode = loadPersisted<MarketMode>(MARKET_MODE_KEY, "forex", ["indian", "forex"]);
    const allowed = mode === "indian" ? INDIAN_TABS : FOREX_TABS;
    return loadPersisted<NavTabId>(ACTIVE_TAB_KEY, mode === "indian" ? "im-overview" : "dashboard", allowed);
  });

  const [mobileOpen, setMobileOpen] = useState<boolean>(false);
  const [collapsed, setCollapsed] = useState<boolean>(false);

  const resolvedActiveTab = resolveValidActiveTab(marketMode, activeTab);
  const [visitedTabs, setVisitedTabs] = useState<NavTabId[]>(() => [
    resolvedActiveTab,
  ]);
  const scrollByTabRef = useRef<Partial<Record<NavTabId, number>>>({});
  const prevTabRef = useRef<NavTabId>(resolvedActiveTab);

  useEffect(() => {
    setVisitedTabs((prev) =>
      prev.includes(resolvedActiveTab) ? prev : [...prev, resolvedActiveTab]
    );
    if (prevTabRef.current !== resolvedActiveTab && typeof window !== "undefined") {
      scrollByTabRef.current[prevTabRef.current] = window.scrollY;
      prevTabRef.current = resolvedActiveTab;
      const savedY = scrollByTabRef.current[resolvedActiveTab] ?? 0;
      requestAnimationFrame(() => window.scrollTo(0, savedY));
    }
  }, [resolvedActiveTab]);

  // Persist selections whenever they change
  useEffect(() => {
    try {
      localStorage.setItem(MARKET_MODE_KEY, marketMode);
    } catch {
      // ignore storage errors
    }
  }, [marketMode]);

  useEffect(() => {
    try {
      localStorage.setItem(ACTIVE_TAB_KEY, resolvedActiveTab);
    } catch {
      // ignore storage errors
    }
  }, [resolvedActiveTab]);

  // Keep activeTab synchronized if marketMode changes externally or from storage
  useEffect(() => {
    if (activeTab !== resolvedActiveTab) {
      setActiveTab(resolvedActiveTab);
    }
  }, [activeTab, resolvedActiveTab]);

  const handleSelectMarketMode = (mode: MarketMode) => {
    setMarketMode(mode);
    setActiveTab((prev) => resolveValidActiveTab(mode, prev));
  };

  // ── Auth guards ────────────────────────────────────────────────────────────

  // STEP 1: Auth session is still resolving → show spinner
  if (loading) {
    return (
      <div className="min-h-screen bg-[#090d16] flex flex-col items-center justify-center space-y-4">
        <div className="w-12 h-12 rounded-xl bg-cyan-500/10 border border-cyan-500/30 flex items-center justify-center text-cyan-400 animate-pulse">
          <TrendingUp className="w-6 h-6" />
        </div>
        <div className="flex items-center gap-2 text-slate-400 font-mono text-xs">
          <Loader2 className="w-4 h-4 text-cyan-400 animate-spin" />
          <span>Authenticating Supabase Session...</span>
        </div>
      </div>
    );
  }

  // STEP 2: Not logged in → show auth modal
  if (!user) {
    return <AuthModal />;
  }

  // STEP 3: Logged in, but initial approval status is not yet resolved → show spinner
  // Note: When `approved` is already resolved (e.g., true), background re-checks
  // or token refreshes must never unmount mounted tabs.
  if (approved === null) {
    return (
      <div className="min-h-screen bg-[#090d16] flex flex-col items-center justify-center space-y-4">
        <div className="w-12 h-12 rounded-xl bg-cyan-500/10 border border-cyan-500/30 flex items-center justify-center text-cyan-400 animate-pulse">
          <TrendingUp className="w-6 h-6" />
        </div>
        <div className="flex items-center gap-2 text-slate-400 font-mono text-xs">
          <Loader2 className="w-4 h-4 text-cyan-400 animate-spin" />
          <span>{approvalLoading ? "Checking account authorization..." : "Resolving account authorization..."}</span>
        </div>
      </div>
    );
  }

  // STEP 4: Approval check complete — user is NOT approved
  if (approved === false) {
    return <PendingApprovalScreen />;
  }

  const renderViewForTab = (tab: NavTabId): React.ReactNode => {
    switch (tab) {
      // ── Forex / Global views ────────────────────
      case "global-quant-desk":
        return <GlobalQuantDeskView />;
      case "dashboard":
        return <DashboardView />;
      case "journal":
        return <JournalView />;
      case "live-charts":
        return <LiveChartsView />;
      case "strategies":
        return <StrategiesView />;
      case "analytics":
        return <AnalyticsView />;
      case "calendar":
        return <CalendarView />;
      case "monthly-review":
        return <MonthlyReviewView />;

      // ── Indian Market views ─────────────────────
      case "im-overview":
      case "im-ai-terminal":
        return <IMOverviewView onSelectTab={setActiveTab} />;
      case "im-intraday-desk":
        return <IntradayDeskView />;
      case "im-institutional-swing":
      case "im-swing-trade":
        return <IMSwingTradingView />;
      case "im-fo-quant-desk":
        return <FOQuantDeskView />;
      case "im-ai-breakout-scanner":
        return (
          <div data-testid="main-layout-ai-stocks-view">
            <AIBreakoutScannerView />
          </div>
        );
      case "im-paper-trading":
        return <IMPaperTradingView />;
      case "im-operations":
        return <IMPostPhase40OperationsDashboard />;
      case "im-option-chain":
        return <IMOptionChain />;
      case "im-strategy":
        return <IMStrategy />;
      case "im-positions":
        return <IMPositions />;
      case "im-backtest":
        return <BacktestLedgerView onSelectTab={setActiveTab} />;

      // ── Shared across both modes ────────────────
      case "settings":
        return <SettingsView />;

      // ── Safe fallback: main panel can never render blank ──
      default:
        return marketMode === "indian" ? (
          <IMOverviewView onSelectTab={setActiveTab} />
        ) : (
          <DashboardView />
        );
    }
  };

  return (
    <div className="min-h-screen bg-[#090d16] text-slate-100 flex flex-col font-sans selection:bg-cyan-500/30 selection:text-cyan-200">
      {/* LocalStorage Data Migration Modal */}
      <MigrationModal onMigrationComplete={() => refreshCloudData()} />

      {/* Sidebar Component */}
      <Sidebar
        marketMode={marketMode}
        onSelectMarketMode={handleSelectMarketMode}
        activeTab={resolvedActiveTab}
        onSelectTab={setActiveTab}
        mobileOpen={mobileOpen}
        onCloseMobile={() => setMobileOpen(false)}
        collapsed={collapsed}
        onToggleCollapse={() => setCollapsed(!collapsed)}
      />

      {/* Main Content Area Wrapper */}
      <div
        className={`
          flex-1 flex flex-col min-w-0 transition-all duration-300 ease-in-out
          ${collapsed ? "lg:pl-20" : "lg:pl-64"}
        `}
      >
        {/* Header Top Bar Component */}
        <Header
          marketMode={marketMode}
          activeTab={resolvedActiveTab}
          onOpenMobileMenu={() => setMobileOpen(true)}
          collapsed={collapsed}
        />

        {/* ── Main Content Views (visited-tab preserved rendering + error boundary) ── */}
        <main
          data-testid="main-content-panel"
          data-active-tab={resolvedActiveTab}
          className="flex-1 min-w-0 p-4 sm:p-6 md:p-8 max-w-7xl w-full mx-auto space-y-6"
        >
          {authWarning && (
            <div
              role="status"
              className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-2 text-xs text-amber-200 font-mono"
            >
              {authWarning}
            </div>
          )}
          {visitedTabs
            .filter((tab) => resolveValidActiveTab(marketMode, tab) === tab)
            .map((tab) => (
              <div
                key={tab}
                data-testid={`tab-panel-${tab}`}
                className={resolvedActiveTab === tab ? "block" : "hidden"}
              >
                <MainContentErrorBoundary
                  tabId={tab}
                  onResetToDashboard={() =>
                    setActiveTab(marketMode === "indian" ? "im-overview" : "dashboard")
                  }
                >
                  {renderViewForTab(tab)}
                </MainContentErrorBoundary>
              </div>
            ))}
        </main>

        {/* Global AI Research & Company Intelligence Copilot Drawer */}
        {marketMode === "indian" && <AIResearchCommandCenter />}

        {/* Status Footer */}
        <footer className="py-3 px-6 border-t border-slate-800/60 bg-[#0d1322]/50 text-center text-xs font-mono text-slate-500 flex flex-col sm:flex-row items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-emerald-500 pulse-dot" />
            <span>Trading Journey v1.0 Terminal</span>
            <span className="text-cyan-400/80">Cloud Synced</span>
          </div>
          <div>
            Mode:{" "}
            <span className={`capitalize font-semibold ${marketMode === "indian" ? "text-orange-400" : "text-cyan-400"}`}>
              {marketMode === "indian" ? "🇮🇳 Indian Market" : "🌐 Forex / Global"}
            </span>
            {" "}·{" "}
            Tab: <span className="text-cyan-400 capitalize">{resolvedActiveTab.replace("im-", "").replace(/-/g, " ")}</span>
          </div>
        </footer>
      </div>
    </div>
  );
}

export default function MainLayout() {
  const existingAuth = useContext(AuthContext);
  const content = (
    <TradeProvider>
      <MarketDataProvider>
        <MainContent />
      </MarketDataProvider>
    </TradeProvider>
  );

  if (existingAuth) {
    return content;
  }

  return <AuthProvider>{content}</AuthProvider>;
}