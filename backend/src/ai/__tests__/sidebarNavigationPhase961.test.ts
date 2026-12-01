import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const routerPushMock = vi.fn();
let currentPathname = "/";

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: routerPushMock,
    replace: vi.fn(),
    prefetch: vi.fn(),
    back: vi.fn(),
  }),
  usePathname: () => currentPathname,
}));

vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    ...rest
  }: {
    href: string;
    children: React.ReactNode;
    [key: string]: unknown;
  }) => React.createElement("a", { href, ...rest }, children),
}));

vi.mock("@/lib/ai/aiCommandCenterApi", () => ({
  buildAiContext: vi.fn(),
  deleteAiConversation: vi.fn(),
  getAiConversation: vi.fn(),
  getAiHealth: vi.fn(),
  getAiPortfolioResearch: vi.fn(),
  getAiResearchHistory: vi.fn(),
  getAiUsage: vi.fn(),
  listAiConversations: vi.fn(),
  runAiPeerResearch: vi.fn(),
  sendAiChat: vi.fn(),
}));

import Sidebar, {
  FOREX_NAV_ITEMS,
  INDIAN_NAV_ITEMS,
  INDIAN_TABS,
  buildSidebarNavigationHref,
  isSidebarItemActive,
} from "../../../../components/layout/Sidebar";
import AIResearchCommandCenter, {
  AI_RESEARCH_OPEN_EVENT,
  AI_SELECTED_SYMBOL_STORAGE_KEY,
  openAIResearchPanel,
} from "../../../../components/ai/AIResearchCommandCenter";
import {
  AICommandCenter,
  resolveInitialCommandCenterState,
} from "../../../../components/ai/command-center/AICommandCenter";
import {
  AIInstitutionalResearchTerminal,
  TERMINAL_TABS,
} from "../../../../components/ai/command-center/AIInstitutionalResearchTerminal";

function installMockBrowserStorage() {
  const store = new Map<string, string>();
  const localStorageMock = {
    getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
    setItem: (key: string, value: string) => {
      store.set(key, String(value));
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => {
      store.clear();
    },
  };
  Object.defineProperty(globalThis, "localStorage", {
    value: localStorageMock,
    configurable: true,
    writable: true,
  });
  return store;
}

describe("Phase 9.6.1 — Institutional AI Terminal Sidebar Navigation & Integration", () => {
  beforeEach(() => {
    routerPushMock.mockReset();
    currentPathname = "/";
    installMockBrowserStorage();
  });

  it("1. im-ai-terminal exists exactly once in Indian Market navigation and allowlist", () => {
    const matches = INDIAN_NAV_ITEMS.filter(
      (item) => item.id === "im-ai-terminal"
    );
    expect(matches).toHaveLength(1);
    expect(matches[0]).toMatchObject({
      id: "im-ai-terminal",
      label: "Institutional AI Terminal",
      badge: "AI 9.6",
      href: "/ai?terminal=1",
    });

    const forexMatches = FOREX_NAV_ITEMS.filter(
      (item) => item.id === "im-ai-terminal"
    );
    expect(forexMatches).toHaveLength(0);

    const allowlistMatches = INDIAN_TABS.filter(
      (tab) => tab === "im-ai-terminal"
    );
    expect(allowlistMatches).toHaveLength(1);
  });

  it("2. Sidebar renders Institutional AI Terminal on desktop, collapsed, and mobile Indian Market layouts", () => {
    const desktopHtml = renderToStaticMarkup(
      React.createElement(Sidebar, {
        marketMode: "indian",
        onSelectMarketMode: () => {},
        activeTab: "im-overview",
        onSelectTab: () => {},
        mobileOpen: false,
        onCloseMobile: () => {},
        collapsed: false,
        onToggleCollapse: () => {},
      })
    );

    expect(desktopHtml).toContain('id="nav-im-ai-terminal"');
    expect(desktopHtml).toContain('data-testid="nav-im-ai-terminal"');
    expect(desktopHtml).toContain("Institutional AI Terminal");
    expect(desktopHtml).toContain("AI 9.6");

    // Collapsed desktop layout still renders the button with title tooltip
    const collapsedHtml = renderToStaticMarkup(
      React.createElement(Sidebar, {
        marketMode: "indian",
        onSelectMarketMode: () => {},
        activeTab: "im-overview",
        onSelectTab: () => {},
        mobileOpen: false,
        onCloseMobile: () => {},
        collapsed: true,
        onToggleCollapse: () => {},
      })
    );
    expect(collapsedHtml).toContain('id="nav-im-ai-terminal"');
    expect(collapsedHtml).toContain('title="Institutional AI Terminal"');

    // Mobile drawer open layout renders both backdrop and nav button
    const mobileHtml = renderToStaticMarkup(
      React.createElement(Sidebar, {
        marketMode: "indian",
        onSelectMarketMode: () => {},
        activeTab: "im-overview",
        onSelectTab: () => {},
        mobileOpen: true,
        onCloseMobile: () => {},
        collapsed: false,
        onToggleCollapse: () => {},
      })
    );
    expect(mobileHtml).toContain("translate-x-0");
    expect(mobileHtml).toContain('id="nav-im-ai-terminal"');
    expect(mobileHtml).toContain("Institutional AI Terminal");
  });

  it("3. Clicking Institutional AI Terminal navigates to /ai?terminal=1", () => {
    const aiItem = INDIAN_NAV_ITEMS.find(
      (item) => item.id === "im-ai-terminal"
    )!;
    const targetHref = buildSidebarNavigationHref(aiItem, null);
    expect(targetHref).toBe("/ai?terminal=1");

    // Verify Sidebar component click handler invokes router.push('/ai?terminal=1')
    const onCloseMobile = vi.fn();
    const onSelectTab = vi.fn();
    Object.defineProperty(globalThis, "window", {
      value: globalThis,
      configurable: true,
      writable: true,
    });

    const element = Sidebar({
      marketMode: "indian",
      onSelectMarketMode: () => {},
      activeTab: "im-overview",
      onSelectTab,
      mobileOpen: true,
      onCloseMobile,
      collapsed: false,
      onToggleCollapse: () => {},
    });

    // Find the button with id="nav-im-ai-terminal" in the rendered element tree
    function findButtonById(
      node: unknown,
      targetId: string
    ): { props: { onClick: () => void } } | null {
      if (!node || typeof node !== "object") return null;
      if (Array.isArray(node)) {
        for (const item of node) {
          const found = findButtonById(item, targetId);
          if (found) return found;
        }
        return null;
      }
      const el = node as {
        props?: { id?: string; onClick?: () => void; children?: unknown };
      };
      if (el.props?.id === targetId && typeof el.props.onClick === "function") {
        return el as { props: { onClick: () => void } };
      }
      return findButtonById(el.props?.children, targetId);
    }

    const aiNavButton = findButtonById(element, "nav-im-ai-terminal");
    expect(aiNavButton).not.toBeNull();
    aiNavButton!.props.onClick();

    expect(onCloseMobile).toHaveBeenCalledTimes(1);
    expect(routerPushMock).toHaveBeenCalledWith("/ai?terminal=1");
    expect(onSelectTab).not.toHaveBeenCalled();
  });

  it("4. Active state works when current route is /ai", () => {
    const aiItem = INDIAN_NAV_ITEMS.find(
      (item) => item.id === "im-ai-terminal"
    )!;
    const overviewItem = INDIAN_NAV_ITEMS.find(
      (item) => item.id === "im-overview"
    )!;

    expect(isSidebarItemActive(aiItem, "im-overview", "/")).toBe(false);
    expect(isSidebarItemActive(aiItem, "im-overview", "/ai")).toBe(true);
    expect(isSidebarItemActive(overviewItem, "im-overview", "/ai")).toBe(true);

    currentPathname = "/ai";
    const htmlOnAiRoute = renderToStaticMarkup(
      React.createElement(Sidebar, {
        marketMode: "indian",
        onSelectMarketMode: () => {},
        activeTab: "im-overview",
        onSelectTab: () => {},
        mobileOpen: false,
        onCloseMobile: () => {},
        collapsed: false,
        onToggleCollapse: () => {},
      })
    );
    expect(htmlOnAiRoute).toContain(
      'id="nav-im-ai-terminal" data-testid="nav-im-ai-terminal" aria-current="page"'
    );
  });

  it("5. Saved symbol in tj-ai-selected-symbol is preserved during sidebar navigation and terminal initialization", () => {
    const aiItem = INDIAN_NAV_ITEMS.find(
      (item) => item.id === "im-ai-terminal"
    )!;
    localStorage.setItem(AI_SELECTED_SYMBOL_STORAGE_KEY, "NSE:RELIANCE.NS");

    const targetHref = buildSidebarNavigationHref(
      aiItem,
      localStorage.getItem(AI_SELECTED_SYMBOL_STORAGE_KEY)
    );
    expect(targetHref).toBe("/ai?terminal=1&symbol=RELIANCE");

    const resolvedState = resolveInitialCommandCenterState(
      "?terminal=1&symbol=RELIANCE",
      null
    );
    expect(resolvedState).toEqual({
      terminalExpanded: true,
      selectedSymbol: "RELIANCE",
    });

    const terminalHtml = renderToStaticMarkup(
      React.createElement(AIInstitutionalResearchTerminal, {
        initialSymbol: resolvedState.selectedSymbol,
      })
    );
    expect(terminalHtml).toContain('value="RELIANCE"');
  });

  it("6. Direct /ai navigation works and renders Back to Dashboard action + expanded terminal", () => {
    const pageHtml = renderToStaticMarkup(
      React.createElement(AICommandCenter)
    );
    expect(pageHtml).toContain("INSTITUTIONAL RESEARCH TERMINAL");
    expect(pageHtml).toContain("Hide Institutional Research Terminal");
    expect(pageHtml).toContain("Back to Dashboard");
    expect(pageHtml).toContain('href="/"');
    expect(pageHtml).toContain("Unified AI Command Center");
  });

  it("7. Browser refresh preserves terminal expansion and saved symbol", () => {
    // Refresh on /ai?terminal=1 with stored symbol HDFCBANK
    const refreshedWithQuery = resolveInitialCommandCenterState(
      "?terminal=1",
      "HDFCBANK"
    );
    expect(refreshedWithQuery).toEqual({
      terminalExpanded: true,
      selectedSymbol: "HDFCBANK",
    });

    // Refresh on bare /ai with stored symbol INFY
    const refreshedBareAi = resolveInitialCommandCenterState("", "INFY");
    expect(refreshedBareAi).toEqual({
      terminalExpanded: true,
      selectedSymbol: "INFY",
    });
  });

  it("8. All four tabs remain accessible in AIInstitutionalResearchTerminal", () => {
    expect(TERMINAL_TABS.map((t) => t.id)).toEqual([
      "DASHBOARD",
      "PEERS",
      "PORTFOLIO",
      "HISTORY",
    ]);

    const dashboardHtml = renderToStaticMarkup(
      React.createElement(AIInstitutionalResearchTerminal, {
        initialTab: "DASHBOARD",
        initialSymbol: "TCS",
      })
    );
    expect(dashboardHtml).toContain("1. Research Dashboard");
    expect(dashboardHtml).toContain("2. Peer Comparison (Up to 6)");
    expect(dashboardHtml).toContain("3. Portfolio Intelligence");
    expect(dashboardHtml).toContain("4. Research History");
    expect(dashboardHtml).toContain("Analyze Company");

    const peersHtml = renderToStaticMarkup(
      React.createElement(AIInstitutionalResearchTerminal, {
        initialTab: "PEERS",
        initialSymbol: "RELIANCE",
      })
    );
    expect(peersHtml).toContain(
      "Multi-Company Institutional Peer Research &amp; Live Validation"
    );
    expect(peersHtml).toContain('value="RELIANCE"');

    const portfolioHtml = renderToStaticMarkup(
      React.createElement(AIInstitutionalResearchTerminal, {
        initialTab: "PORTFOLIO",
      })
    );
    expect(portfolioHtml).toContain(
      "Authenticated Portfolio Research Intelligence"
    );
    expect(portfolioHtml).toContain("Generate Missing Holding Briefs");

    const historyHtml = renderToStaticMarkup(
      React.createElement(AIInstitutionalResearchTerminal, {
        initialTab: "HISTORY",
      })
    );
    expect(historyHtml).toContain("Filter by Symbol (optional)");
    expect(historyHtml).toContain("Filter History");
  });

  it("9. Old AI Research Copilot remains functional and dispatches open-ai-research event", () => {
    const copilotHtml = renderToStaticMarkup(
      React.createElement(AIResearchCommandCenter)
    );
    expect(copilotHtml).toContain("AI Research Copilot");
    expect(copilotHtml).toContain(
      'title="Open AI Research &amp; Company Intelligence Copilot"'
    );

    const dispatchEventMock = vi.fn();
    Object.defineProperty(globalThis, "window", {
      value: {
        dispatchEvent: dispatchEventMock,
      },
      configurable: true,
      writable: true,
    });
    if (typeof globalThis.CustomEvent === "undefined") {
      class MockCustomEvent<T> {
        readonly type: string;
        readonly detail?: T;
        constructor(type: string, init?: { detail?: T }) {
          this.type = type;
          this.detail = init?.detail;
        }
      }
      Object.defineProperty(globalThis, "CustomEvent", {
        value: MockCustomEvent,
        configurable: true,
        writable: true,
      });
    }

    openAIResearchPanel("NSE:BAJFINANCE.NS");
    expect(localStorage.getItem(AI_SELECTED_SYMBOL_STORAGE_KEY)).toBe(
      "BAJFINANCE"
    );
    expect(dispatchEventMock).toHaveBeenCalledTimes(1);
    const dispatchedEvent = dispatchEventMock.mock.calls[0][0] as {
      type: string;
      detail: { symbol: string };
    };
    expect(dispatchedEvent.type).toBe(AI_RESEARCH_OPEN_EVENT);
    expect(dispatchedEvent.detail).toEqual({ symbol: "BAJFINANCE" });
  });

  it("10. No duplicate terminal component is mounted on /ai", () => {
    const commandCenterHtml = renderToStaticMarkup(
      React.createElement(AICommandCenter)
    );
    const occurrences =
      commandCenterHtml.split("INSTITUTIONAL RESEARCH TERMINAL").length - 1;
    expect(occurrences).toBe(1);
  });
});
