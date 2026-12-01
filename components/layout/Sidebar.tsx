"use client";

import React from "react";
import { usePathname, useRouter } from "next/navigation";
import {
  LayoutDashboard,
  BookOpen,
  Zap,
  BarChart3,
  Calendar,
  PieChart,
  Settings,
  TrendingUp,
  X,
  ChevronLeft,
  ChevronRight,
  ShieldCheck,
  Activity,
  Globe2,
  Flag,
  LineChart,
  ListOrdered,
  FlaskConical,
  ShieldAlert,
  Layers3,
  Crosshair,
  Bot,
  Radar,
} from "lucide-react";
import { AI_SELECTED_SYMBOL_STORAGE_KEY } from "../ai/AIResearchCommandCenter";

// ─── Market Mode ─────────────────────────────────────────────────────────────
export type MarketMode = "indian" | "forex";

// ─── All possible nav tab IDs ─────────────────────────────────────────────────
export type NavTabId =
  // Forex / Global tabs
  | "global-quant-desk" // Dedicated Global & Forex Quant Desk (Gold, BTC, ETH)
  | "dashboard"
  | "journal"
  | "live-charts"
  | "strategies"
  | "analytics"
  | "calendar"
  | "monthly-review"
  | "settings"
  // Indian Market tabs
  | "im-overview"
  | "im-intraday-desk" // Dedicated Isolated Intraday Desk Tab (9:15-9:45 ORB / VWAP)
  | "im-swing-trade"
  | "im-institutional-swing" // Naya 4-Strategy Institutional Swing Tab
  | "im-fo-quant-desk" // Dedicated Isolated F&O Quant Desk Tab
  | "im-ai-breakout-scanner" // Independent AI Breakout Scanner (/ai-breakout-scanner)
  | "im-ai-terminal" // Phase 9.6 Institutional AI Research Terminal (/ai)
  | "im-paper-trading"
  | "im-option-chain"
  | "im-strategy"
  | "im-positions"
  | "im-backtest"
  | "im-operations";

export interface NavItem {
  id: NavTabId;
  label: string;
  icon: React.ElementType;
  badge?: string;
  href?: string;
}

// Forex / Global nav items
export const FOREX_NAV_ITEMS: NavItem[] = [
  { id: "global-quant-desk", label: "Global Quant Desk", icon: Globe2, badge: "Gold · BTC" },
  { id: "dashboard", label: "Dashboard", icon: LayoutDashboard },
  { id: "journal", label: "Trade Journal", icon: BookOpen },
  { id: "live-charts", label: "Live Charts", icon: Activity, badge: "Live" },
  { id: "strategies", label: "Strategies", icon: Zap },
  { id: "analytics", label: "Analytics", icon: BarChart3 },
  { id: "calendar", label: "Calendar", icon: Calendar },
  { id: "monthly-review", label: "Monthly Review", icon: PieChart },
  { id: "settings", label: "Settings", icon: Settings },
];

// Indian Market nav items
export const INDIAN_NAV_ITEMS: NavItem[] = [
  { id: "im-overview", label: "Dashboard", icon: LayoutDashboard, badge: "Live" },
  { id: "im-intraday-desk", label: "Intraday Desk", icon: Zap, badge: "ORB · VWAP" },
  { id: "im-institutional-swing", label: "Institutional Swing", icon: Crosshair, badge: "4H OB" },
  { id: "im-fo-quant-desk", label: "F&O Quant Desk", icon: Layers3, badge: "Spreads" },
  { id: "im-ai-breakout-scanner", label: "AI Stocks", icon: Radar, badge: "AI", href: "/ai-breakout-scanner" },
  { id: "im-paper-trading", label: "Paper Trading", icon: ShieldCheck, badge: "Desk" },
  { id: "im-ai-terminal", label: "Institutional AI Terminal", icon: Bot, badge: "AI 9.6", href: "/ai?terminal=1" },
  { id: "im-backtest", label: "Backtest Ledger", icon: Calendar, badge: "Audit" },
  { id: "settings", label: "Settings", icon: Settings },
];

// Legacy export so Header.tsx can still call NAV_ITEMS.find()
export const NAV_ITEMS: NavItem[] = [...FOREX_NAV_ITEMS, ...INDIAN_NAV_ITEMS];

// All valid tab IDs per mode (used by MainLayout to validate persisted value)
export const FOREX_TABS: NavTabId[] = [
  "global-quant-desk",
  "dashboard",
  "journal",
  "live-charts",
  "strategies",
  "analytics",
  "calendar",
  "monthly-review",
  "settings",
];

export const INDIAN_TABS: NavTabId[] = [
  "im-overview",
  "im-intraday-desk",
  "im-swing-trade",
  "im-institutional-swing",
  "im-fo-quant-desk",
  "im-ai-breakout-scanner",
  "im-ai-terminal",
  "im-paper-trading",
  "im-operations",
  "im-option-chain",
  "im-strategy",
  "im-positions",
  "im-backtest",
  "settings",
];

export function buildSidebarNavigationHref(
  item: Pick<NavItem, "id" | "href">,
  savedSymbol?: string | null
): string | null {
  if (!item.href) return null;
  const [basePath, existingQuery = ""] = item.href.split("?");
  const params = new URLSearchParams(existingQuery);
  if (basePath === "/ai" && !params.has("terminal")) {
    params.set("terminal", "1");
  }
  const cleanSym = (savedSymbol ?? "")
    .trim()
    .toUpperCase()
    .replace(/^NSE:/i, "")
    .replace(/\.NS$/i, "")
    .replace(/\.BO$/i, "");
  if (cleanSym) {
    params.set("symbol", cleanSym);
  }
  const queryString = params.toString();
  return queryString ? `${basePath}?${queryString}` : basePath;
}

export function isSidebarItemActive(
  item: Pick<NavItem, "id" | "href">,
  activeTab: NavTabId,
  pathname?: string | null
): boolean {
  if (item.href) {
    const basePath = item.href.split("?")[0];
    if (
      pathname === basePath ||
      (basePath && pathname?.startsWith(`${basePath}/`))
    ) {
      return true;
    }
  }
  return activeTab === item.id;
}

interface SidebarProps {
  marketMode: MarketMode;
  onSelectMarketMode: (mode: MarketMode) => void;
  activeTab: NavTabId;
  onSelectTab: (tab: NavTabId) => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
}

export default function Sidebar({
  marketMode,
  onSelectMarketMode,
  activeTab,
  onSelectTab,
  mobileOpen,
  onCloseMobile,
  collapsed,
  onToggleCollapse,
}: SidebarProps) {
  const router = useRouter();
  const pathname = usePathname();
  const navItems = marketMode === "indian" ? INDIAN_NAV_ITEMS : FOREX_NAV_ITEMS;

  const handleNavigateItem = (item: NavItem) => {
    onCloseMobile();
    // When already inside the main terminal ("/") and clicking AI Stocks,
    // switch activeTab instantaneously inside MainLayout without waiting for
    // a full-page Next.js route transition.
    if (item.id === "im-ai-breakout-scanner" && (!pathname || pathname === "/")) {
      onSelectTab(item.id);
      return;
    }
    if (item.href) {
      let savedSymbol: string | null = null;
      if (typeof window !== "undefined") {
        try {
          savedSymbol = localStorage.getItem(AI_SELECTED_SYMBOL_STORAGE_KEY);
          localStorage.setItem("tj-market-mode", "indian");
        } catch {
          // ignore storage errors
        }
      }
      const targetUrl = buildSidebarNavigationHref(item, savedSymbol) ?? item.href;
      router.push(targetUrl);
      return;
    }
    onSelectTab(item.id);
  };

  return (
    <>
      {/* Mobile Overlay Backdrop */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/70 backdrop-blur-sm lg:hidden transition-opacity duration-300"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
      )}

      {/* Sidebar Container */}
      <aside
        className={`
          fixed top-0 bottom-0 left-0 z-50 flex flex-col bg-[#0d1322]/95 border-r border-slate-800/80 backdrop-blur-xl transition-all duration-300 ease-in-out
          ${mobileOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0"}
          ${collapsed ? "lg:w-20" : "lg:w-64"}
          w-72
        `}
      >
        {/* Brand Header */}
        <div className="flex items-center justify-between h-16 px-4 border-b border-slate-800/80 shrink-0">
          <div className="flex items-center gap-3 overflow-hidden">
            <div className="flex items-center justify-center w-10 h-10 rounded-xl bg-gradient-to-br from-cyan-500 to-emerald-500 text-slate-950 shadow-lg shadow-cyan-500/20 shrink-0">
              <TrendingUp className="w-5 h-5 font-bold" />
            </div>
            {!collapsed && (
              <div className="flex flex-col whitespace-nowrap overflow-hidden">
                <div className="flex items-center gap-2">
                  <span className="font-bold text-base tracking-tight text-slate-100">
                    Trading<span className="text-cyan-400">Journey</span>
                  </span>
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-cyan-500/10 text-cyan-400 font-mono border border-cyan-500/20">
                    PRO
                  </span>
                </div>
                <span className="text-xs text-slate-400 font-mono">
                  v1.0 Terminal
                </span>
              </div>
            )}
          </div>

          {/* Mobile Close Button */}
          <button
            onClick={onCloseMobile}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800/60 lg:hidden"
            aria-label="Close sidebar"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* ── Market Mode Switcher ── */}
        {!collapsed ? (
          <div className="px-3 pt-3 pb-1 shrink-0">
            <p className="text-[10px] font-semibold tracking-wider text-slate-500 uppercase font-mono mb-1.5 px-1">
              Market
            </p>
            <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-900/70 border border-slate-800/60">
              {/* Indian Market button */}
              <button
                id="market-mode-indian"
                onClick={() => {
                  onSelectMarketMode("indian");
                  onSelectTab("im-overview");
                }}
                className={`
                  flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg text-xs font-semibold font-mono transition-all duration-200
                  ${marketMode === "indian"
                    ? "bg-gradient-to-r from-orange-500/20 to-amber-500/10 text-orange-300 border border-orange-500/30 shadow-sm"
                    : "text-slate-400 hover:text-slate-200 hover:bg-slate-800/40"
                  }
                `}
                title="Indian Market (NIFTY)"
              >
                <Flag className="w-3.5 h-3.5 shrink-0" />
                <span>India</span>
              </button>

              {/* Forex / Global button */}
              <button
                id="market-mode-forex"
                onClick={() => {
                  onSelectMarketMode("forex");
                  onSelectTab("dashboard");
                }}
                className={`
                  flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg text-xs font-semibold font-mono transition-all duration-200
                  ${marketMode === "forex"
                    ? "bg-gradient-to-r from-cyan-500/20 to-emerald-500/10 text-cyan-300 border border-cyan-500/30 shadow-sm"
                    : "text-slate-400 hover:text-slate-200 hover:bg-slate-800/40"
                  }
                `}
                title="Forex / Global Markets"
              >
                <Globe2 className="w-3.5 h-3.5 shrink-0" />
                <span>Global</span>
              </button>
            </div>
          </div>
        ) : (
          /* Collapsed: show icon-only switcher */
          <div className="px-2 pt-3 pb-1 flex flex-col gap-1 shrink-0">
            <button
              id="market-mode-indian-collapsed"
              onClick={() => {
                onSelectMarketMode("indian");
                onSelectTab("im-overview");
              }}
              title="Indian Market"
              className={`
                flex items-center justify-center w-full py-1.5 rounded-lg transition-colors duration-200
                ${marketMode === "indian"
                  ? "bg-orange-500/20 text-orange-300 border border-orange-500/30"
                  : "text-slate-500 hover:text-slate-300 hover:bg-slate-800/40"
                }
              `}
            >
              <Flag className="w-4 h-4" />
            </button>
            <button
              id="market-mode-forex-collapsed"
              onClick={() => {
                onSelectMarketMode("forex");
                onSelectTab("dashboard");
              }}
              title="Forex / Global"
              className={`
                flex items-center justify-center w-full py-1.5 rounded-lg transition-colors duration-200
                ${marketMode === "forex"
                  ? "bg-cyan-500/20 text-cyan-300 border border-cyan-500/30"
                  : "text-slate-500 hover:text-slate-300 hover:bg-slate-800/40"
                }
              `}
            >
              <Globe2 className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Navigation Items */}
        <nav className="flex-1 px-3 py-2 space-y-1.5 overflow-y-auto">
          <div className={`px-3 mb-2 text-[10px] font-semibold tracking-wider text-slate-500 uppercase font-mono ${collapsed ? "hidden lg:block text-center" : ""}`}>
            {collapsed ? "•••" : marketMode === "indian" ? "Indian Market" : "Forex / Global"}
          </div>

          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = isSidebarItemActive(item, activeTab, pathname);
            return (
              <button
                key={item.id}
                id={`nav-${item.id}`}
                data-testid={`nav-${item.id}`}
                aria-current={isActive ? "page" : undefined}
                onClick={() => handleNavigateItem(item)}
                title={collapsed ? item.label : undefined}
                className={`
                  w-full flex items-center gap-3 px-3 py-2.5 rounded-xl font-medium text-sm transition-all duration-200 group relative
                  ${isActive
                    ? marketMode === "indian"
                      ? "bg-gradient-to-r from-orange-500/15 to-amber-500/10 text-orange-300 border border-orange-500/30 shadow-md shadow-orange-950/40"
                      : "bg-gradient-to-r from-cyan-500/15 to-emerald-500/10 text-cyan-300 border border-cyan-500/30 shadow-md shadow-cyan-950/40"
                    : "text-slate-400 hover:text-slate-200 hover:bg-slate-800/40 border border-transparent"
                  }
                  ${collapsed ? "justify-center" : ""}
                `}
              >
                {/* Active Indicator Bar */}
                {isActive && (
                  <span
                    className={`absolute left-0 top-2 bottom-2 w-1 rounded-r-full shadow-sm ${marketMode === "indian"
                        ? "bg-gradient-to-b from-orange-400 to-amber-400 shadow-orange-400"
                        : "bg-gradient-to-b from-cyan-400 to-emerald-400 shadow-cyan-400"
                      }`}
                  />
                )}

                <Icon
                  className={`w-5 h-5 shrink-0 transition-transform duration-200 ${isActive
                      ? marketMode === "indian"
                        ? "text-orange-400 scale-110"
                        : "text-cyan-400 scale-110"
                      : "text-slate-400 group-hover:text-slate-200 group-hover:scale-105"
                    }`}
                />

                {!collapsed && (
                  <span className="truncate flex-1 text-left">
                    {item.label}
                  </span>
                )}

                {!collapsed && item.badge && (
                  <span
                    className={`text-[10px] px-2 py-0.5 rounded-full font-mono font-medium border ${item.badge === "Paper"
                        ? "bg-amber-500/10 text-amber-400 border-amber-500/20"
                        : item.badge === "4-Strategy"
                          ? "bg-violet-500/10 text-violet-300 border-violet-500/30"
                          : item.badge === "AI 9.6"
                            ? "bg-cyan-500/15 text-cyan-300 border-cyan-500/30"
                            : "bg-emerald-500/10 text-emerald-400 border-emerald-500/20"
                      }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Footer / User Profile & Desktop Collapse Toggle */}
        <div className="p-3 border-t border-slate-800/80 shrink-0 space-y-3">
          {/* User Status Card */}
          <div className="flex items-center gap-3 p-2 rounded-xl bg-slate-900/60 border border-slate-800/60">
            <div className="relative shrink-0">
              <div className="w-9 h-9 rounded-lg bg-slate-800 border border-slate-700 flex items-center justify-center font-bold text-xs text-cyan-400 font-mono">
                TJ
              </div>
              <span className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-emerald-500 border-2 border-slate-900 pulse-dot" />
            </div>

            {!collapsed && (
              <div className="flex flex-col min-w-0 flex-1">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-200 truncate">
                    Alex Mercer
                  </span>
                  <ShieldCheck className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                </div>
                <div className="flex items-center gap-1.5 text-[11px] text-slate-400 font-mono">
                  <Activity className="w-3 h-3 text-emerald-400" />
                  <span>Paper Mode</span>
                </div>
              </div>
            )}
          </div>

          {/* Desktop Sidebar Collapse Toggle */}
          <button
            onClick={onToggleCollapse}
            className="hidden lg:flex w-full items-center justify-center gap-2 py-1.5 rounded-lg text-xs text-slate-400 hover:text-slate-200 hover:bg-slate-800/50 transition-colors border border-slate-800/40 font-mono"
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            {collapsed ? (
              <ChevronRight className="w-4 h-4" />
            ) : (
              <>
                <ChevronLeft className="w-4 h-4" />
                <span>Collapse Sidebar</span>
              </>
            )}
          </button>
        </div>
      </aside>
    </>
  );
}