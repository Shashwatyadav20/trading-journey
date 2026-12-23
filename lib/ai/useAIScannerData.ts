"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  buildAiContext,
  getMarketUniverse,
  getTop5DiscoveryHistory,
  runTop5Discovery,
} from "./aiCommandCenterApi";
import {
  buildAIBreakoutStockRecords,
  buildUnifiedAIBreakoutPipelineRows,
  filterBreakoutWatch,
  filterConfirmedBreakouts,
  filterConviction85Plus,
  filterPriority4h85Plus,
  filterSetupForming,
  type AIBreakoutPipelineRow,
  type AIBreakoutStockRecord,
  type AIStockNormalizedBridgeRecord,
  type AIStocksDatasetSummaryCounts,
} from "./aiBreakoutScannerHelpers";
import {
  createDefaultAIBreakoutPaperLedger,
  mapBackendStateToPaperLedger,
  saveAIBreakoutPaperLedger,
  type AIBreakoutPaperLedgerState,
  type AIBreakoutPersistentState,
} from "./aiBreakoutPaperStore";
import type { CompanyResearchReport } from "./companyResearchEngine";
import type {
  InstitutionalResearchBriefSummary,
  MarketUniverseEquityItem,
  Top5DiscoveryScanResponse,
  UnifiedIntelligenceContextSummary,
} from "../../components/ai/command-center/types";
import type { AIStocksBridgeQueryResponse } from "./aiBreakoutTypes";

export interface AIScannerApiDiagnostics {
  bridgeStatus: "CONNECTED" | "ERROR" | "IDLE";
  pipelineStatus: "CONNECTED" | "ERROR" | "IDLE";
  discoveryAuthStatus: "AUTHENTICATED" | "UNAUTHENTICATED_LOCAL_BRIDGE_ACTIVE" | "ERROR" | "IDLE";
  lastSynchronizedAtIso: string | null;
  latest4hBlockTimestampIst: string | null;
  latestFundamentalScanDate: string | null;
}

interface AIScannerSharedStoreState {
  latestScan: Top5DiscoveryScanResponse | null;
  universeItems: MarketUniverseEquityItem[];
  bridgeRecords: AIStockNormalizedBridgeRecord[];
  bridgeCounts: AIStocksDatasetSummaryCounts | null;
  apiDiagnostics: AIScannerApiDiagnostics;
  reportsBySymbol: Record<string, CompanyResearchReport>;
  contextsBySymbol: Record<
    string,
    {
      unifiedContext?: UnifiedIntelligenceContextSummary;
      researchBrief?: InstitutionalResearchBriefSummary;
    }
  >;
  pipelineLedger: AIBreakoutPaperLedgerState;
  loading: boolean;
  runningScan: boolean;
  backendError: string | null;
  loadingDetail: boolean;
  detailError: string | null;
  pipelineError: string | null;
  hasLoadedOnce: boolean;
}

let sharedState: AIScannerSharedStoreState = {
  latestScan: null,
  universeItems: [],
  bridgeRecords: [],
  bridgeCounts: null,
  apiDiagnostics: {
    bridgeStatus: "IDLE",
    pipelineStatus: "IDLE",
    discoveryAuthStatus: "IDLE",
    lastSynchronizedAtIso: null,
    latest4hBlockTimestampIst: null,
    latestFundamentalScanDate: null,
  },
  reportsBySymbol: {},
  contextsBySymbol: {},
  pipelineLedger: createDefaultAIBreakoutPaperLedger(),
  loading: false,
  runningScan: false,
  backendError: null,
  loadingDetail: false,
  detailError: null,
  pipelineError: null,
  hasLoadedOnce: false,
};

let inflightLoad: Promise<void> | null = null;
const listeners = new Set<(next: AIScannerSharedStoreState) => void>();

function setSharedState(
  updater: (prev: AIScannerSharedStoreState) => AIScannerSharedStoreState
) {
  sharedState = updater(sharedState);
  listeners.forEach((cb) => cb(sharedState));
}

export function getAIScannerSharedStateSnapshot(): AIScannerSharedStoreState {
  return sharedState;
}

export type FetchErrorKind =
  | "TIMEOUT"
  | "AUTH_ERROR"
  | "HTTP_ERROR"
  | "INVALID_JSON"
  | "NETWORK_ERROR";

async function fetchJsonWithTimeout(
  url: string,
  timeoutMs = 15_000,
  fetchFn: typeof fetch = fetch
): Promise<{
  ok: boolean;
  status: number;
  json: unknown;
  error?: string;
  errorKind?: FetchErrorKind;
}> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchFn(url, {
      cache: "no-store",
      signal: controller.signal,
    });
    const contentType = res.headers.get("content-type") ?? "";
    let parsed: unknown = null;
    let jsonParseFailed = false;
    if (contentType.includes("application/json")) {
      try {
        parsed = await res.json();
      } catch {
        parsed = null;
        jsonParseFailed = true;
      }
    } else {
      const txt = await res.text().catch(() => "");
      try {
        parsed = JSON.parse(txt);
      } catch {
        parsed = null;
        jsonParseFailed = true;
      }
    }
    if (!res.ok) {
      const serverErr =
        parsed &&
        typeof parsed === "object" &&
        "error" in parsed &&
        typeof (parsed as { error?: unknown }).error === "string"
          ? (parsed as { error: string }).error
          : `HTTP ${res.status}`;
      const errorKind: FetchErrorKind =
        res.status === 401 || res.status === 403 ? "AUTH_ERROR" : "HTTP_ERROR";
      return {
        ok: false,
        status: res.status,
        json: parsed,
        error: serverErr,
        errorKind,
      };
    }
    if (jsonParseFailed || parsed === null) {
      return {
        ok: false,
        status: res.status,
        json: null,
        error: "Server returned invalid JSON",
        errorKind: "INVALID_JSON",
      };
    }
    return { ok: true, status: res.status, json: parsed };
  } catch (err: unknown) {
    const isTimeout = err instanceof Error && err.name === "AbortError";
    const msg = isTimeout
      ? "Request timed out"
      : err instanceof Error
      ? err.message
      : "Network request failed";
    return {
      ok: false,
      status: 0,
      json: null,
      error: msg,
      errorKind: isTimeout ? "TIMEOUT" : "NETWORK_ERROR",
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function syncAIBreakoutPipelineLedger(): Promise<AIBreakoutPaperLedgerState | null> {
  const result = await fetchJsonWithTimeout("/api/ai/breakout-pipeline", 12_000);
  if (!result.ok) {
    setSharedState((prev) => ({
      ...prev,
      pipelineError: `AI Breakout Pipeline unavailable (${result.error ?? `HTTP ${result.status}`}).`,
      apiDiagnostics: {
        ...prev.apiDiagnostics,
        pipelineStatus: "ERROR",
      },
    }));
    return null;
  }
  const json = result.json as (AIBreakoutPersistentState & { ok?: boolean }) | null;
  if (!json?.ok) {
    setSharedState((prev) => ({
      ...prev,
      pipelineError: "AI Breakout Pipeline returned an invalid payload.",
      apiDiagnostics: {
        ...prev.apiDiagnostics,
        pipelineStatus: "ERROR",
      },
    }));
    return null;
  }
  const mapped = mapBackendStateToPaperLedger(json);
  saveAIBreakoutPaperLedger(mapped);
  setSharedState((prev) => ({
    ...prev,
    pipelineLedger: mapped,
    pipelineError: null,
    apiDiagnostics: {
      ...prev.apiDiagnostics,
      pipelineStatus: "CONNECTED",
    },
  }));
  return mapped;
}

export const STOCKS_BRIDGE_PAGE_SIZE = 500;

function formatBridgeFetchError(res: {
  status: number;
  error?: string;
  errorKind?: FetchErrorKind;
}): string {
  switch (res.errorKind) {
    case "TIMEOUT":
      return "AI Stocks Data Bridge timed out while loading stocks. Click Retry to try again.";
    case "AUTH_ERROR":
      return `Authentication required for AI Stocks Data Bridge (HTTP ${res.status}).`;
    case "INVALID_JSON":
      return "AI Stocks Data Bridge returned invalid JSON.";
    case "HTTP_ERROR":
      return `AI Stocks Data Bridge failed (${res.error ?? `HTTP ${res.status}`}).`;
    default:
      return `AI Stocks Data Bridge unavailable (${res.error ?? "Network error"}).`;
  }
}

export async function syncAIStocksDataBridge(
  force = false,
  deps?: {
    fetchFn?: typeof fetch;
    pageSize?: number;
    timeoutMs?: number;
  }
): Promise<AIStocksBridgeQueryResponse | null> {
  const pageSize = Math.max(50, Math.min(1000, deps?.pageSize ?? STOCKS_BRIDGE_PAGE_SIZE));
  const timeoutMs = deps?.timeoutMs ?? 20_000;
  const fetchFn = deps?.fetchFn ?? fetch;

  const firstQs = `?limit=${pageSize}&offset=0${force ? "&force=true" : ""}`;
  const firstRes = await fetchJsonWithTimeout(
    `/api/ai/stocks-bridge${firstQs}`,
    timeoutMs,
    fetchFn
  );
  if (!firstRes.ok) {
    const msg = formatBridgeFetchError(firstRes);
    setSharedState((prev) => ({
      ...prev,
      backendError: msg,
      apiDiagnostics: {
        ...prev.apiDiagnostics,
        bridgeStatus: "ERROR",
      },
    }));
    return null;
  }

  const firstJson = firstRes.json as AIStocksBridgeQueryResponse | null;
  if (
    !firstJson ||
    firstJson.ok !== true ||
    !Array.isArray(firstJson.items) ||
    !firstJson.counts
  ) {
    setSharedState((prev) => ({
      ...prev,
      backendError: "AI Stocks Data Bridge returned an invalid response schema.",
      apiDiagnostics: {
        ...prev.apiDiagnostics,
        bridgeStatus: "ERROR",
      },
    }));
    return null;
  }

  const bySymbol = new Map<string, (typeof firstJson.items)[number]>();
  for (const item of firstJson.items) {
    if (item?.symbol) bySymbol.set(item.symbol, item);
  }

  const totalMatching = Number.isFinite(firstJson.totalMatching)
    ? firstJson.totalMatching
    : firstJson.items.length;

  // Publish first page immediately while fetching remaining pages
  setSharedState((prev) => ({
    ...prev,
    bridgeRecords: Array.from(bySymbol.values()),
    bridgeCounts: firstJson.counts,
    backendError: null,
    apiDiagnostics: {
      ...prev.apiDiagnostics,
      bridgeStatus: "CONNECTED",
      lastSynchronizedAtIso: firstJson.dataFreshness?.lastSynchronizedAtIso ?? null,
      latest4hBlockTimestampIst:
        firstJson.dataFreshness?.latest4hBlockTimestampIst ?? null,
      latestFundamentalScanDate:
        firstJson.dataFreshness?.latestFundamentalScanDate ?? null,
    },
  }));

  if (totalMatching > pageSize && firstJson.items.length > 0) {
    const offsets: number[] = [];
    for (let off = pageSize; off < totalMatching; off += pageSize) {
      offsets.push(off);
    }

    // Fetch remaining pages in bounded batches of 2 (reusing server cache without force=true)
    for (let i = 0; i < offsets.length; i += 2) {
      const chunk = offsets.slice(i, i + 2);
      const pageResults = await Promise.all(
        chunk.map((off) =>
          fetchJsonWithTimeout(
            `/api/ai/stocks-bridge?limit=${pageSize}&offset=${off}`,
            timeoutMs,
            fetchFn
          )
        )
      );
      for (const pageRes of pageResults) {
        if (!pageRes.ok) {
          const msg = formatBridgeFetchError(pageRes);
          setSharedState((prev) => ({
            ...prev,
            backendError: msg,
            apiDiagnostics: {
              ...prev.apiDiagnostics,
              bridgeStatus: "ERROR",
            },
          }));
          return null;
        }
        const pageJson = pageRes.json as AIStocksBridgeQueryResponse | null;
        if (!pageJson || pageJson.ok !== true || !Array.isArray(pageJson.items)) {
          setSharedState((prev) => ({
            ...prev,
            backendError:
              "AI Stocks Data Bridge returned an invalid paginated response.",
            apiDiagnostics: {
              ...prev.apiDiagnostics,
              bridgeStatus: "ERROR",
            },
          }));
          return null;
        }
        for (const item of pageJson.items) {
          if (item?.symbol) bySymbol.set(item.symbol, item);
        }
      }
    }

    const mergedItems = Array.from(bySymbol.values());
    setSharedState((prev) => ({
      ...prev,
      bridgeRecords: mergedItems,
    }));
    return {
      ...firstJson,
      items: mergedItems,
      limit: totalMatching,
      offset: 0,
    };
  }

  return firstJson;
}

export async function loadSharedAIScannerData(force = false): Promise<void> {
  if (inflightLoad && !force) {
    return inflightLoad;
  }
  if (sharedState.hasLoadedOnce && !force) {
    return;
  }

  const run = (async () => {
    setSharedState((prev) => ({
      ...prev,
      loading: true,
      backendError: null,
    }));

    // 1. Always load the Full Universe AI Stocks Data Bridge + Durable Pipeline Ledger first
    const [, bridgeRes] = await Promise.all([
      syncAIBreakoutPipelineLedger(),
      syncAIStocksDataBridge(force),
    ]);

    // Unblock the AI Stocks UI immediately as soon as the local Full Universe Data Bridge
    // and Durable Pipeline Ledger finish loading (sub-second), rather than waiting for
    // external Render/Supabase discovery endpoints or 5x live Yahoo Finance research scrapes.
    setSharedState((prev) => ({
      ...prev,
      loading: false,
      hasLoadedOnce: true,
    }));

    try {
      const withShortTimeout = <T,>(promise: Promise<T>, ms = 3000): Promise<T> =>
        new Promise<T>((resolve, reject) => {
          const timer = setTimeout(
            () => reject(new Error("AI Discovery background sync timed out.")),
            ms
          );
          promise.then(
            (val) => {
              clearTimeout(timer);
              resolve(val);
            },
            (err) => {
              clearTimeout(timer);
              reject(err);
            }
          );
        });

      const [historyRes, universeRes] = await Promise.all([
        withShortTimeout(getTop5DiscoveryHistory({ limit: 10, offset: 0 }), 3000),
        withShortTimeout(getMarketUniverse({ limit: 100, offset: 0 }), 3000),
      ]);
      const latest = historyRes.scans?.[0] ?? null;
      const topSymbols = (latest?.topPicks ?? []).map((p) => p.symbol);
      const nextReports: Record<string, CompanyResearchReport> = {};

      if (topSymbols.length > 0) {
        const enriched = await Promise.allSettled(
          topSymbols.map(async (sym) => {
            const res = await withShortTimeout(
              fetch(
                `/api/ai/company-research?symbol=${encodeURIComponent(sym)}`,
                { cache: "no-store" }
              ),
              3500
            );
            if (!res.ok) return null;
            const json = (await res.json()) as {
              success?: boolean;
              report?: CompanyResearchReport;
            };
            return json.report ? { sym, report: json.report } : null;
          })
        );
        for (const item of enriched) {
          if (item.status === "fulfilled" && item.value) {
            nextReports[item.value.sym.toUpperCase()] = item.value.report;
          }
        }
      }

      // Automatically evaluate any verified >=85 candidates into the durable lifecycle engine
      for (const pick of latest?.topPicks ?? []) {
        const sym = pick.symbol.toUpperCase();
        const rep = nextReports[sym] ?? sharedState.reportsBySymbol[sym];
        if (pick.compositeResearchScore >= 85 && rep?.technicals.ltp) {
          await fetch("/api/ai/breakout-pipeline", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              action: "EVALUATE_CANDIDATE",
              candidate: {
                symbol: sym,
                companyName: pick.companyName,
                exchange: pick.exchange,
                sector: pick.sector,
                industry: pick.industry,
                aiConvictionScore: pick.compositeResearchScore,
                verificationStatus: pick.dataProvenance.metricVerificationStatus,
                freshnessStatus:
                  pick.metricVerificationSummary?.freshnessStatus ?? "FRESH",
                missingCriticalFields:
                  pick.investmentResearchView.missingInformation,
                currentPrice: rep.technicals.ltp,
                marketCapCr: pick.marketCapCr,
                supportZoneLow: rep.technicals.orderBlock4H.bottomPrice,
                supportZoneHigh: rep.technicals.orderBlock4H.topPrice,
                consolidationLow: rep.technicals.orderBlock4H.bottomPrice,
                consolidationHigh: rep.technicals.orderBlock4H.topPrice,
                breakoutTriggerPrice:
                  rep.fundamentals.fiftyTwoWeekHigh ??
                  rep.technicals.orderBlock4H.topPrice,
              },
            }),
          }).catch(() => null);
        }
      }

      await syncAIBreakoutPipelineLedger();

      setSharedState((prev) => ({
        ...prev,
        latestScan: latest,
        universeItems: universeRes.items ?? [],
        reportsBySymbol: { ...prev.reportsBySymbol, ...nextReports },
        loading: false,
        hasLoadedOnce: true,
        apiDiagnostics: {
          ...prev.apiDiagnostics,
          discoveryAuthStatus: "AUTHENTICATED",
        },
      }));
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : "AI Backend Discovery API (/api/ai/top5-discovery/history) is unavailable.";
      const lowerMsg = msg.toLowerCase();
      const isSignInNotice = lowerMsg.includes("sign in");
      const isNonBlockingBackgroundError =
        isSignInNotice ||
        lowerMsg.includes("timed out") ||
        lowerMsg.includes("failed to fetch") ||
        lowerMsg.includes("network") ||
        lowerMsg.includes("load failed") ||
        lowerMsg.includes("abort");
      const hasBridgeData = (bridgeRes?.items?.length ?? sharedState.bridgeRecords.length) > 0;

      if (hasBridgeData) {
        console.warn("[useAIScannerData] Optional background discovery sync failed:", msg);
      }

      setSharedState((prev) => ({
        ...prev,
        loading: false,
        hasLoadedOnce: true,
        // Keep loaded primary scanner data visible without surfacing optional remote discovery network/auth errors
        backendError: hasBridgeData && isNonBlockingBackgroundError ? null : msg,
        apiDiagnostics: {
          ...prev.apiDiagnostics,
          discoveryAuthStatus: isSignInNotice
            ? "UNAUTHENTICATED_LOCAL_BRIDGE_ACTIVE"
            : "ERROR",
        },
      }));
    } finally {
      inflightLoad = null;
    }
  })();

  inflightLoad = run;
  return run;
}

export async function runSharedAIDiscoveryScan(): Promise<void> {
  setSharedState((prev) => ({
    ...prev,
    runningScan: true,
    backendError: null,
  }));
  try {
    const res = await runTop5Discovery({
      marketCap: "ALL",
      riskProfile: "BALANCED",
      minDataQuality: "ANY",
      batchSize: 25,
    });
    setSharedState((prev) => ({ ...prev, latestScan: res }));
    await loadSharedAIScannerData(true);
  } catch (err: unknown) {
    setSharedState((prev) => ({
      ...prev,
      backendError:
        err instanceof Error ? err.message : "Failed to run AI Discovery scan.",
    }));
  } finally {
    setSharedState((prev) => ({ ...prev, runningScan: false }));
  }
}

export async function fetchSharedAIStockDetail(symbol: string): Promise<void> {
  const clean = symbol.trim().toUpperCase();
  if (!clean) return;
  setSharedState((prev) => ({
    ...prev,
    loadingDetail: true,
    detailError: null,
  }));
  try {
    const [reportRes, ctxRes] = await Promise.allSettled([
      fetch(`/api/ai/company-research?symbol=${encodeURIComponent(clean)}`, {
        cache: "no-store",
      }).then(async (r) => {
        if (!r.ok) throw new Error(`Company research returned HTTP ${r.status}`);
        return (await r.json()) as { report?: CompanyResearchReport };
      }),
      buildAiContext({ symbol: clean }),
    ]);

    if (reportRes.status === "fulfilled" && reportRes.value.report) {
      const rep = reportRes.value.report;
      if (
        rep.conviction.overallScore !== null &&
        rep.conviction.overallScore >= 85 &&
        rep.technicals.ltp !== null
      ) {
        await fetch("/api/ai/breakout-pipeline", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "EVALUATE_CANDIDATE",
            candidate: {
              symbol: clean,
              companyName: rep.companyName,
              exchange: "NSE",
              sector: rep.fundamentals.sector,
              industry: rep.fundamentals.industry,
              aiConvictionScore: rep.conviction.overallScore,
              verificationStatus:
                rep.dataTelemetry.feedStatus === "LIVE DATA"
                  ? "VERIFIED"
                  : rep.dataTelemetry.feedStatus === "PARTIAL LIVE DATA"
                  ? "PARTIAL"
                  : "MISSING",
              freshnessStatus:
                rep.dataTelemetry.feedStatus === "CACHED DATA" ? "STALE" : "FRESH",
              currentPrice: rep.technicals.ltp,
              marketCapCr: rep.fundamentals.marketCapCr,
              supportZoneLow: rep.technicals.orderBlock4H.bottomPrice,
              supportZoneHigh: rep.technicals.orderBlock4H.topPrice,
              consolidationLow: rep.technicals.orderBlock4H.bottomPrice,
              consolidationHigh: rep.technicals.orderBlock4H.topPrice,
              breakoutTriggerPrice:
                rep.fundamentals.fiftyTwoWeekHigh ??
                rep.technicals.orderBlock4H.topPrice,
            },
          }),
        }).catch(() => null);
        await syncAIBreakoutPipelineLedger();
      }
    }

    setSharedState((prev) => {
      const nextReports = { ...prev.reportsBySymbol };
      const nextContexts = { ...prev.contextsBySymbol };
      if (reportRes.status === "fulfilled" && reportRes.value.report) {
        nextReports[clean] = reportRes.value.report;
      }
      if (ctxRes.status === "fulfilled") {
        nextContexts[clean] = {
          unifiedContext: ctxRes.value.unifiedContext ?? ctxRes.value.context,
          researchBrief: ctxRes.value.researchBrief,
        };
      }
      return {
        ...prev,
        reportsBySymbol: nextReports,
        contextsBySymbol: nextContexts,
        detailError:
          reportRes.status === "rejected" && ctxRes.status === "rejected"
            ? `Live research unavailable for ${clean}. Showing persisted dataset metadata.`
            : null,
      };
    });
  } catch (err: unknown) {
    setSharedState((prev) => ({
      ...prev,
      detailError:
        err instanceof Error ? err.message : "Failed to load detailed research.",
    }));
  } finally {
    setSharedState((prev) => ({ ...prev, loadingDetail: false }));
  }
}

export async function updateSetupManualStopLossAction(params: {
  setupId: string;
  manualStopLoss: number;
  reason?: string;
}): Promise<void> {
  const res = await fetch("/api/ai/breakout-pipeline", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      action: "SET_SETUP_MANUAL_SL",
      setupId: params.setupId,
      manualStopLoss: params.manualStopLoss,
      reason: params.reason,
    }),
  });
  const json = await res.json();
  if (!res.ok || !json.ok) {
    const errMsg = json?.error || "Failed to set manual Stop Loss";
    setSharedState((prev) => ({ ...prev, pipelineError: errMsg }));
    throw new Error(errMsg);
  }
  const mapped = mapBackendStateToPaperLedger(json.state);
  saveAIBreakoutPaperLedger(mapped);
  setSharedState((prev) => ({
    ...prev,
    pipelineLedger: mapped,
    pipelineError: null,
  }));
  await syncAIStocksDataBridge(true);
}

export async function activatePaperTradeAction(params: {
  setupId: string;
  manualStopLoss?: number;
  allowWhenAutoDisabled?: boolean;
}): Promise<void> {
  const res = await fetch("/api/ai/breakout-pipeline", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      action: "ACTIVATE_PAPER_TRADE",
      setupId: params.setupId,
      manualStopLoss: params.manualStopLoss,
      allowWhenAutoDisabled: params.allowWhenAutoDisabled,
    }),
  });
  const json = await res.json();
  if (!res.ok || !json.ok) {
    const errMsg = json?.error || "Failed to activate paper trade";
    setSharedState((prev) => ({ ...prev, pipelineError: errMsg }));
    throw new Error(errMsg);
  }
  const mapped = mapBackendStateToPaperLedger(json.state);
  saveAIBreakoutPaperLedger(mapped);
  setSharedState((prev) => ({
    ...prev,
    pipelineLedger: mapped,
    pipelineError: null,
  }));
  await syncAIStocksDataBridge(true);
}

export async function updateActiveTradeManualStopLossAction(params: {
  tradeId: string;
  newStopLoss: number;
  reason?: string;
  explicitUserWidenConfirmed?: boolean;
}): Promise<void> {
  const res = await fetch("/api/ai/breakout-pipeline", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      action: "UPDATE_ACTIVE_TRADE_SL",
      tradeId: params.tradeId,
      newStopLoss: params.newStopLoss,
      reason: params.reason,
      explicitUserWidenConfirmed: params.explicitUserWidenConfirmed,
    }),
  });
  const json = await res.json();
  if (!res.ok || !json.ok) {
    const errMsg = json?.error || "Failed to update Stop Loss";
    setSharedState((prev) => ({ ...prev, pipelineError: errMsg }));
    throw new Error(errMsg);
  }
  const mapped = mapBackendStateToPaperLedger(json.state);
  saveAIBreakoutPaperLedger(mapped);
  setSharedState((prev) => ({
    ...prev,
    pipelineLedger: mapped,
    pipelineError: null,
  }));
  await syncAIStocksDataBridge(true);
}

export async function closeActivePaperTradeAction(params: {
  tradeId: string;
  exitPrice?: number;
  reason?: string;
}): Promise<void> {
  const res = await fetch("/api/ai/breakout-pipeline", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      action: "CLOSE_PAPER_TRADE",
      tradeId: params.tradeId,
      exitPrice: params.exitPrice,
      reason: params.reason,
    }),
  });
  const json = await res.json();
  if (!res.ok || !json.ok) {
    const errMsg = json?.error || "Failed to close paper trade";
    setSharedState((prev) => ({ ...prev, pipelineError: errMsg }));
    throw new Error(errMsg);
  }
  const mapped = mapBackendStateToPaperLedger(json.state);
  saveAIBreakoutPaperLedger(mapped);
  setSharedState((prev) => ({
    ...prev,
    pipelineLedger: mapped,
    pipelineError: null,
  }));
  await syncAIStocksDataBridge(true);
}

export async function setAIBreakoutAutomationConfigAction(params: {
  autoPaperEnabled: boolean;
  unlockApproval?: boolean;
  paperOnlyConfirmation?: boolean;
}): Promise<void> {
  const res = await fetch("/api/ai/breakout-pipeline", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      action: "SET_AUTOMATION_CONFIG",
      autoPaperEnabled: params.autoPaperEnabled,
      unlockApproval: params.unlockApproval,
      paperOnlyConfirmation: params.paperOnlyConfirmation,
    }),
  });
  const json = await res.json();
  if (!res.ok || !json.ok) {
    const errMsg = json?.error || "Failed to update paper automation config";
    setSharedState((prev) => ({ ...prev, pipelineError: errMsg }));
    throw new Error(errMsg);
  }
  const mapped = mapBackendStateToPaperLedger(json.state);
  saveAIBreakoutPaperLedger(mapped);
  setSharedState((prev) => ({
    ...prev,
    pipelineLedger: mapped,
    pipelineError: null,
  }));
}

export function useAIScannerData(autoLoad = true) {
  const [state, setState] = useState<AIScannerSharedStoreState>(sharedState);

  useEffect(() => {
    listeners.add(setState);
    if (autoLoad && !sharedState.hasLoadedOnce) {
      void loadSharedAIScannerData(false);
    }
    return () => {
      listeners.delete(setState);
    };
  }, [autoLoad]);

  const rawTrades = useMemo(
    () => [
      ...state.pipelineLedger.openPositions.map((p) => ({
        tradeId: p.id,
        idempotencyKey: `AI_BREAKOUT_PAPER::${p.symbol}::${p.id}`,
        setupId: p.setupId ?? p.id,
        label: p.label,
        strategyName: p.strategyName,
        symbol: p.symbol,
        companyName: p.companyName,
        exchange: "NSE",
        side: "LONG" as const,
        aiConvictionScore: p.aiConvictionScore ?? 85,
        entryPrice: p.entryPrice,
        currentPrice: p.currentPrice ?? p.entryPrice,
        exitPrice: null,
        quantity: p.quantity,
        allocatedCapitalInr: p.allocatedCapitalInr ?? p.entryPrice * p.quantity,
        suggestedStopLoss: p.suggestedStopLoss ?? p.stopLoss,
        manualStopLoss: p.stopLoss,
        aiTargetPrice: p.targetPrice,
        aiTargetRationale: p.targetRationale ?? p.auditNote,
        aiTargetConfidence: p.targetConfidence ?? "HIGH",
        aiTargetRecalculatedAt: p.targetRecalculatedAt ?? p.openedAtIso,
        riskAmountInr: p.riskAmountInr,
        riskPct: p.riskPct ?? 0,
        rewardAmountInr: p.rewardAmountInr ?? 0,
        rewardPct: 0,
        riskRewardRatio: p.riskRewardRatio ?? 2,
        expectedDuration: p.expectedDuration ?? "5–15 Trading Days",
        invalidationConditions: p.invalidationConditions ?? [],
        unrealizedPnlInr: p.pnlInr ?? 0,
        unrealizedPnlPct: p.pnlPct ?? 0,
        realizedPnlInr: null,
        realizedPnlPct: null,
        status: "OPEN" as const,
        lifecycleOutcome: "PAPER_TRADE_ACTIVE" as const,
        openedAt: p.openedAtIso,
        closedAt: null,
        exitReason: null,
        setupSnapshot: {},
        createdAt: p.openedAtIso,
        updatedAt: p.openedAtIso,
      })),
      ...state.pipelineLedger.closedPositions.map((p) => ({
        tradeId: p.id,
        idempotencyKey: `AI_BREAKOUT_PAPER::${p.symbol}::${p.id}`,
        setupId: p.setupId ?? p.id,
        label: p.label,
        strategyName: p.strategyName,
        symbol: p.symbol,
        companyName: p.companyName,
        exchange: "NSE",
        side: "LONG" as const,
        aiConvictionScore: p.aiConvictionScore ?? 85,
        entryPrice: p.entryPrice,
        currentPrice: p.closePrice ?? p.entryPrice,
        exitPrice: p.closePrice,
        quantity: p.quantity,
        allocatedCapitalInr: p.allocatedCapitalInr ?? p.entryPrice * p.quantity,
        suggestedStopLoss: p.suggestedStopLoss ?? p.stopLoss,
        manualStopLoss: p.stopLoss,
        aiTargetPrice: p.targetPrice,
        aiTargetRationale: p.targetRationale ?? p.auditNote,
        aiTargetConfidence: p.targetConfidence ?? "HIGH",
        aiTargetRecalculatedAt: p.targetRecalculatedAt ?? p.openedAtIso,
        riskAmountInr: p.riskAmountInr,
        riskPct: p.riskPct ?? 0,
        rewardAmountInr: p.rewardAmountInr ?? 0,
        rewardPct: 0,
        riskRewardRatio: p.riskRewardRatio ?? 2,
        expectedDuration: p.expectedDuration ?? "5–15 Trading Days",
        invalidationConditions: p.invalidationConditions ?? [],
        unrealizedPnlInr: 0,
        unrealizedPnlPct: 0,
        realizedPnlInr: p.pnlInr,
        realizedPnlPct: p.pnlPct,
        status: "CLOSED" as const,
        lifecycleOutcome: (p.lifecycleOutcome as any) ?? "TARGET_HIT",
        openedAt: p.openedAtIso,
        closedAt: p.closedAtIso,
        exitReason: p.exitReason,
        setupSnapshot: {},
        createdAt: p.openedAtIso,
        updatedAt: p.closedAtIso ?? p.openedAtIso,
      })),
    ],
    [state.pipelineLedger.openPositions, state.pipelineLedger.closedPositions]
  );

  const allRecords: AIBreakoutStockRecord[] = useMemo(
    () =>
      buildAIBreakoutStockRecords({
        latestScan:
          state.apiDiagnostics.bridgeStatus === "ERROR" &&
          state.bridgeRecords.length === 0
            ? null
            : state.latestScan,
        universeItems: state.universeItems,
        bridgeRecords: state.bridgeRecords,
        reportsBySymbol: state.reportsBySymbol,
        contextsBySymbol: state.contextsBySymbol,
        persistedSetups: state.pipelineLedger.setups,
        persistedTrades: rawTrades,
      }),
    [
      state.apiDiagnostics.bridgeStatus,
      state.latestScan,
      state.universeItems,
      state.bridgeRecords,
      state.reportsBySymbol,
      state.contextsBySymbol,
      state.pipelineLedger.setups,
      rawTrades,
    ]
  );

  const pipelineRows: AIBreakoutPipelineRow[] = useMemo(
    () =>
      buildUnifiedAIBreakoutPipelineRows({
        stockRecords: allRecords,
        persistedSetups: state.pipelineLedger.setups,
        persistedTrades: rawTrades,
      }),
    [allRecords, state.pipelineLedger.setups, rawTrades]
  );

  const conviction85Records = useMemo(
    () => filterConviction85Plus(allRecords),
    [allRecords]
  );
  const priority4h85Records = useMemo(
    () => filterPriority4h85Plus(allRecords),
    [allRecords]
  );
  const setupFormingRecords = useMemo(
    () => filterSetupForming(allRecords),
    [allRecords]
  );
  const breakoutWatchRecords = useMemo(
    () => filterBreakoutWatch(allRecords),
    [allRecords]
  );
  const confirmedRecords = useMemo(
    () => filterConfirmedBreakouts(allRecords),
    [allRecords]
  );

  const loadScannerData = useCallback(
    (force = true) => loadSharedAIScannerData(force),
    []
  );

  return {
    ...state,
    allRecords,
    pipelineRows,
    conviction85Records,
    priority4h85Records,
    setupFormingRecords,
    breakoutWatchRecords,
    confirmedRecords,
    loadScannerData,
    runDiscoveryScan: runSharedAIDiscoveryScan,
    fetchStockDetail: fetchSharedAIStockDetail,
    syncPipelineLedger: syncAIBreakoutPipelineLedger,
    syncDataBridge: syncAIStocksDataBridge,
    updateSetupManualStopLoss: updateSetupManualStopLossAction,
    activatePaperTrade: activatePaperTradeAction,
    updateActiveTradeManualStopLoss: updateActiveTradeManualStopLossAction,
    closeActivePaperTrade: closeActivePaperTradeAction,
    setPaperAutomationConfig: setAIBreakoutAutomationConfigAction,
  };
}
