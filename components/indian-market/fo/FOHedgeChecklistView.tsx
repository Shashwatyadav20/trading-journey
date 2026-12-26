"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  XCircle,
} from "lucide-react";
import { FO_UNIVERSE } from "@/lib/indian/foQuantEngine";
import {
  FO_HEDGE_PAPER_JOURNAL_REQUIRED_TRADES,
  buildAutoHedgedPaperTrade,
  evaluateFoHedgeChecklist,
  type FOAutoTradeLevels,
  type FODirection,
  type FOInstrumentKind,
  type FOJournalTradeEntry,
  type FOVcpEvaluationResult,
  type FOVcpStage,
  type FOWeeklyStructure,
} from "@/lib/indian/foHedgeChecklistEngine";
import {
  mergeLocalAndRemoteJournalEntries,
  type FoHedgeJournalPersistenceMode,
} from "@/lib/indian/foHedgeChecklistJournalStore";

const STORAGE_KEY_JOURNAL = "nse_fo_hedge_checklist_journal_v1";

type FeedStatus = "LIVE" | "UNAVAILABLE";

interface FeedAvailability {
  marketTechnicals?: FeedStatus;
  stockTechnicals?: FeedStatus;
  indiaVix?: FeedStatus;
  fiiCashNetCr?: FeedStatus;
  fiiIndexFuturesNetCr?: FeedStatus;
  optionOiSpread?: FeedStatus;
  earningsEvent?: FeedStatus;
}

function toNumOrNull(raw: string): number | null {
  if (raw.trim() === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

async function getOptionalAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  try {
    const mod = await import("@/lib/supabase");
    const { data } = await mod.supabase.auth.getSession();
    const token = data?.session?.access_token;
    if (token && token !== "undefined" && token !== "null") {
      headers.Authorization = `Bearer ${token}`;
    }
  } catch {
    // Allow unauthenticated desk access using nullable user_id rows / localStorage fallback
  }
  return headers;
}

function vcpStageBadgeClass(stage: FOVcpStage): string {
  switch (stage) {
    case "READY":
      return "bg-emerald-500/20 border-emerald-400/50 text-emerald-200";
    case "BREAKOUT":
      return "bg-cyan-500/20 border-cyan-400/50 text-cyan-200";
    case "FORMING":
      return "bg-amber-500/20 border-amber-400/50 text-amber-200";
    case "EXTENDED":
      return "bg-violet-500/20 border-violet-400/50 text-violet-200";
    case "INVALIDATED":
      return "bg-rose-500/20 border-rose-400/50 text-rose-200";
    case "REJECTED":
    default:
      return "bg-slate-800 border-slate-600 text-slate-300";
  }
}

function FeedNaBadge({ status }: { status?: FeedStatus }) {
  if (status !== "UNAVAILABLE") return null;
  return (
    <span className="ml-1 px-1.5 py-0.2 rounded bg-slate-800 border border-slate-700 text-[9px] text-amber-300 font-semibold whitespace-nowrap">
      Live Feed N/A
    </span>
  );
}

export default function FOHedgeChecklistView() {
  const [symbol, setSymbol] = useState<string>("RELIANCE");
  const [direction, setDirection] = useState<FODirection>("LONG");
  const [instrumentType, setInstrumentType] = useState<FOInstrumentKind>("STOCK");
  const [loading, setLoading] = useState<boolean>(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [lastSyncedIso, setLastSyncedIso] = useState<string | null>(null);
  const [feedAvailability, setFeedAvailability] = useState<FeedAvailability>({});
  const [eventDetail, setEventDetail] = useState<string | null>(null);
  const [stockContractValueInr, setStockContractValueInr] = useState<number | null>(
    null
  );
  const [lotSize, setLotSize] = useState<number | null>(null);
  const [autoLevelsByDir, setAutoLevelsByDir] = useState<{
    LONG: FOAutoTradeLevels | null;
    SHORT: FOAutoTradeLevels | null;
  }>({ LONG: null, SHORT: null });
  const [vcpEvaluation, setVcpEvaluation] = useState<FOVcpEvaluationResult | null>(
    null
  );

  // Market Gate inputs (auto-populated)
  const [niftyClose, setNiftyClose] = useState<string>("");
  const [nifty50Dma, setNifty50Dma] = useState<string>("");
  const [nifty200Dma, setNifty200Dma] = useState<string>("");
  const [weeklyStructure, setWeeklyStructure] = useState<FOWeeklyStructure>("SIDEWAYS");
  const [fiiCashNetCr, setFiiCashNetCr] = useState<string>("");
  const [fiiFutNetCr, setFiiFutNetCr] = useState<string>("");

  // Stock Gate inputs (auto-populated)
  const [spotPrice, setSpotPrice] = useState<string>("");
  const [dma50, setDma50] = useState<string>("");
  const [dma200, setDma200] = useState<string>("");
  const [stkRet1m, setStkRet1m] = useState<string>("");
  const [niftyRet1m, setNiftyRet1m] = useState<string>("");
  const [stkRet3m, setStkRet3m] = useState<string>("");
  const [niftyRet3m, setNiftyRet3m] = useState<string>("");
  const [currVol, setCurrVol] = useState<string>("");
  const [avgVol20d, setAvgVol20d] = useState<string>("");
  const [rsi14, setRsi14] = useState<string>("");
  const [optionOi, setOptionOi] = useState<string>("");
  const [spreadPct, setSpreadPct] = useState<string>("");
  const [hasEvent, setHasEvent] = useState<"CLEAR" | "EVENT" | "UNKNOWN">("UNKNOWN");
  const [entryPrice, setEntryPrice] = useState<string>("");
  const [stopLossPrice, setStopLossPrice] = useState<string>("");
  const [targetPrice, setTargetPrice] = useState<string>("");

  // Hedge & Sizing inputs (auto-populated)
  const [indiaVix, setIndiaVix] = useState<string>("");
  const [portfolioValue, setPortfolioValue] = useState<string>("2500000");
  const [portfolioBeta, setPortfolioBeta] = useState<string>("1.0");
  const [niftyLotSize, setNiftyLotSize] = useState<string>("75");

  // Risk Guardrail inputs
  const [accountCapital, setAccountCapital] = useState<string>("2500000");
  const [maxRiskInr, setMaxRiskInr] = useState<string>("20000");
  const [daysToExpiry, setDaysToExpiry] = useState<string>("14");
  const [holdingDaysPlanned, setHoldingDaysPlanned] = useState<string>("5");
  const [isAveraging, setIsAveraging] = useState<boolean>(false);
  const [unrealizedPnl, setUnrealizedPnl] = useState<string>("0");

  // 50-Trade Paper Journal (Supabase durable + localStorage cache/fallback)
  const [journalEntries, setJournalEntries] = useState<FOJournalTradeEntry[]>([]);
  const [hydrated, setHydrated] = useState<boolean>(false);
  const [persistenceMode, setPersistenceMode] =
    useState<FoHedgeJournalPersistenceMode>("LOCAL_FALLBACK");
  const [journalWarning, setJournalWarning] = useState<string | null>(null);
  const [journalBusy, setJournalBusy] = useState<boolean>(false);

  const [jSymbol, setJSymbol] = useState<string>("RELIANCE");
  const [jDir, setJDir] = useState<FODirection>("LONG");
  const [jStatus, setJStatus] = useState<"OPEN" | "CLOSED">("CLOSED");
  const [jGross, setJGross] = useState<string>("");
  const [jRisk, setJRisk] = useState<string>("20000");
  const [jStt, setJStt] = useState<string>("120");
  const [jBrok, setJBrok] = useState<string>("40");
  const [jSlip, setJSlip] = useState<string>("100");
  const [jNotes, setJNotes] = useState<string>("");

  // Opt-in auto-match paper hedge controls (OFF by default)
  const [autoExecuteOnMatch, setAutoExecuteOnMatch] = useState<boolean>(false);
  const [autoLogFeedback, setAutoLogFeedback] = useState<string | null>(null);
  const lastAutoLoggedSetupKeyRef = useRef<string | null>(null);

  const fetchSeqRef = useRef<number>(0);

  // First-load journal hydration: localStorage immediately, then Supabase + backfill
  useEffect(() => {
    let localEntries: FOJournalTradeEntry[] = [];
    try {
      const raw = localStorage.getItem(STORAGE_KEY_JOURNAL);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          localEntries = parsed as FOJournalTradeEntry[];
          setJournalEntries(localEntries);
        }
      }
    } catch {
      // ignore storage errors
    } finally {
      setHydrated(true);
    }

    let cancelled = false;
    (async () => {
      try {
        const headers = await getOptionalAuthHeaders();
        const res = await fetch("/api/indian/fo/hedge-checklist?mode=journal", {
          headers,
          cache: "no-store",
        });
        if (!res.ok || cancelled) return;
        const json = await res.json();
        if (!json.ok || cancelled) return;

        const remoteMode: FoHedgeJournalPersistenceMode =
          json.persistenceMode === "SUPABASE_DURABLE"
            ? "SUPABASE_DURABLE"
            : "LOCAL_FALLBACK";
        setPersistenceMode(remoteMode);
        setJournalWarning(typeof json.warning === "string" ? json.warning : null);

        const remoteEntries: FOJournalTradeEntry[] = Array.isArray(json.entries)
          ? json.entries
          : [];
        const { merged, unsyncedLocal } = mergeLocalAndRemoteJournalEntries(
          remoteEntries,
          localEntries
        );
        if (!cancelled) {
          setJournalEntries(merged);
        }

        if (remoteMode === "SUPABASE_DURABLE" && unsyncedLocal.length > 0) {
          const syncRes = await fetch("/api/indian/fo/hedge-checklist", {
            method: "POST",
            headers,
            body: JSON.stringify({
              action: "SYNC_JOURNAL_ENTRIES",
              journalEntries: unsyncedLocal,
            }),
          });
          if (syncRes.ok && !cancelled) {
            const syncJson = await syncRes.json();
            if (syncJson.ok && Array.isArray(syncJson.entries)) {
              setJournalEntries(syncJson.entries as FOJournalTradeEntry[]);
            }
          }
        }
      } catch {
        // Keep localStorage cache intact when offline
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    try {
      localStorage.setItem(STORAGE_KEY_JOURNAL, JSON.stringify(journalEntries));
    } catch {
      // ignore storage errors
    }
  }, [journalEntries, hydrated]);

  const applyLevelsForDirection = useCallback(
    (
      levelsMap: {
        LONG: FOAutoTradeLevels | null;
        SHORT: FOAutoTradeLevels | null;
      },
      dir: FODirection
    ) => {
      const lvl = levelsMap[dir];
      if (!lvl) return;
      setEntryPrice(String(lvl.entryPrice));
      setStopLossPrice(String(lvl.stopLossPrice));
      setTargetPrice(String(lvl.targetPrice));
    },
    []
  );

  const fetchLiveMetrics = useCallback(
    async (sym: string, dir: FODirection) => {
      const seq = ++fetchSeqRef.current;
      setLoading(true);
      setFetchError(null);
      try {
        const res = await fetch(
          `/api/indian/fo/hedge-checklist?symbol=${encodeURIComponent(
            sym
          )}&direction=${encodeURIComponent(dir)}&holdingDays=${encodeURIComponent(
            holdingDaysPlanned || "5"
          )}`,
          { cache: "no-store" }
        );
        const json = await res.json();
        if (seq !== fetchSeqRef.current) return;
        if (!res.ok || !json.ok) {
          throw new Error(json.error ?? "Failed to fetch live daily snapshots.");
        }

        const m = json.marketSnapshot ?? {};
        const s = json.stockSnapshot ?? {};
        const e = json.liveEnrichment ?? {};
        const avail: FeedAvailability = json.feedAvailability ?? {};
        const levels = json.autoTradeLevels ?? { LONG: null, SHORT: null };

        setFeedAvailability(avail);
        setAutoLevelsByDir(levels);
        setVcpEvaluation(json.vcp ?? s.vcp ?? null);

        if (m.niftyDailyClose != null) setNiftyClose(String(m.niftyDailyClose));
        if (m.nifty50Dma != null) setNifty50Dma(String(m.nifty50Dma));
        if (m.nifty200Dma != null) setNifty200Dma(String(m.nifty200Dma));
        if (m.weeklyStructure) setWeeklyStructure(m.weeklyStructure);
        if (m.indiaVix != null) setIndiaVix(String(m.indiaVix));
        if (m.niftyReturn1MPct != null) setNiftyRet1m(String(m.niftyReturn1MPct));
        if (m.niftyReturn3MPct != null) setNiftyRet3m(String(m.niftyReturn3MPct));
        if (m.niftyLotSize != null) setNiftyLotSize(String(m.niftyLotSize));

        if (s.instrumentType) setInstrumentType(s.instrumentType);
        if (s.lotSize != null) setLotSize(Number(s.lotSize));
        if (s.stockContractValueInr != null) {
          setStockContractValueInr(Number(s.stockContractValueInr));
        } else if (s.spotPrice != null && s.lotSize != null) {
          setStockContractValueInr(Math.round(s.spotPrice * s.lotSize * 100) / 100);
        }
        if (s.spotPrice != null) setSpotPrice(String(s.spotPrice));
        if (s.dma50 != null) setDma50(String(s.dma50));
        if (s.dma200 != null) setDma200(String(s.dma200));
        if (s.stockReturn1MPct != null) setStkRet1m(String(s.stockReturn1MPct));
        if (s.stockReturn3MPct != null) setStkRet3m(String(s.stockReturn3MPct));
        if (s.currentVolume != null) setCurrVol(String(s.currentVolume));
        if (s.avgVolume20d != null) setAvgVol20d(String(s.avgVolume20d));
        if (s.rsi14 != null) setRsi14(String(s.rsi14));
        if (s.beta != null) setPortfolioBeta(String(Math.max(0.1, s.beta)));

        // Auto-apply Entry = Spot, SL = 1.5x ATR(14) (or 20d swing), Target = 1:2.2 R:R
        applyLevelsForDirection(levels, dir);

        // Live enrichment: never leave stale values from prior symbols
        setFiiCashNetCr(e.fiiCashNetCr != null ? String(e.fiiCashNetCr) : "");
        setFiiFutNetCr(
          e.fiiIndexFuturesNetCr != null ? String(e.fiiIndexFuturesNetCr) : ""
        );
        setOptionOi(
          e.optionOpenInterest != null ? String(e.optionOpenInterest) : ""
        );
        setSpreadPct(
          e.bidAskSpreadPct != null ? String(e.bidAskSpreadPct) : ""
        );
        if (e.daysToExpiry != null) setDaysToExpiry(String(e.daysToExpiry));
        setEventDetail(typeof e.eventDetail === "string" ? e.eventDetail : null);
        if (e.hasEarningsOrEventInHoldingWindow === false) {
          setHasEvent("CLEAR");
        } else if (e.hasEarningsOrEventInHoldingWindow === true) {
          setHasEvent("EVENT");
        } else {
          setHasEvent("UNKNOWN");
        }

        setJSymbol(sym);
        setJDir(dir);
        setLastSyncedIso(json.fetchedAtIso ?? new Date().toISOString());
      } catch (err: unknown) {
        if (seq !== fetchSeqRef.current) return;
        setFetchError(
          err instanceof Error ? err.message : "Failed to hydrate live snapshots."
        );
      } finally {
        if (seq === fetchSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [applyLevelsForDirection, holdingDaysPlanned]
  );

  // Auto-fetch immediately on mount and whenever symbol or direction changes
  useEffect(() => {
    applyLevelsForDirection(autoLevelsByDir, direction);
    void fetchLiveMetrics(symbol, direction);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol, direction]);

  const activeAutoLevel = autoLevelsByDir[direction];

  const result = useMemo(
    () =>
      evaluateFoHedgeChecklist({
        market: {
          direction,
          niftyDailyClose: toNumOrNull(niftyClose),
          nifty50Dma: toNumOrNull(nifty50Dma),
          nifty200Dma: toNumOrNull(nifty200Dma),
          weeklyStructure,
          fiiCashNetCr: toNumOrNull(fiiCashNetCr),
          fiiIndexFuturesNetCr: toNumOrNull(fiiFutNetCr),
        },
        stock: {
          symbol,
          direction,
          spotPrice: toNumOrNull(spotPrice),
          dma50: toNumOrNull(dma50),
          dma200: toNumOrNull(dma200),
          stockReturn1MPct: toNumOrNull(stkRet1m),
          niftyReturn1MPct: toNumOrNull(niftyRet1m),
          stockReturn3MPct: toNumOrNull(stkRet3m),
          niftyReturn3MPct: toNumOrNull(niftyRet3m),
          currentVolume: toNumOrNull(currVol),
          avgVolume20d: toNumOrNull(avgVol20d),
          rsi14: toNumOrNull(rsi14),
          optionOpenInterest: toNumOrNull(optionOi),
          bidAskSpreadPct: toNumOrNull(spreadPct),
          hasEarningsOrEventInHoldingWindow:
            hasEvent === "CLEAR" ? false : hasEvent === "EVENT" ? true : null,
          entryPrice: toNumOrNull(entryPrice),
          stopLossPrice: toNumOrNull(stopLossPrice),
          targetPrice: toNumOrNull(targetPrice),
        },
        hedge: {
          indiaVix: toNumOrNull(indiaVix),
          portfolioValueInr: Number(portfolioValue) || 0,
          portfolioBeta: Number(portfolioBeta) || 0,
          indexSpotPrice: toNumOrNull(niftyClose),
          indexLotSize: Number(niftyLotSize) || 75,
        },
        risk: {
          accountCapitalInr: Number(accountCapital) || 0,
          maxRiskInr: Number(maxRiskInr) || 0,
          instrumentType,
          daysToExpiry: toNumOrNull(daysToExpiry),
          holdingDaysPlanned: toNumOrNull(holdingDaysPlanned),
          isAveragingAction: isAveraging,
          currentUnrealizedPnlInr: toNumOrNull(unrealizedPnl),
        },
        journalEntries,
      }),
    [
      direction,
      niftyClose,
      nifty50Dma,
      nifty200Dma,
      weeklyStructure,
      fiiCashNetCr,
      fiiFutNetCr,
      symbol,
      spotPrice,
      dma50,
      dma200,
      stkRet1m,
      niftyRet1m,
      stkRet3m,
      niftyRet3m,
      currVol,
      avgVol20d,
      rsi14,
      optionOi,
      spreadPct,
      hasEvent,
      entryPrice,
      stopLossPrice,
      targetPrice,
      indiaVix,
      portfolioValue,
      portfolioBeta,
      niftyLotSize,
      accountCapital,
      maxRiskInr,
      instrumentType,
      daysToExpiry,
      holdingDaysPlanned,
      isAveraging,
      unrealizedPnl,
      journalEntries,
    ]
  );

  const addJournalTrade = async () => {
    const gross = jStatus === "OPEN" ? toNumOrNull(jGross) ?? 0 : toNumOrNull(jGross);
    if (gross === null) return;

    const stt = Number(jStt) || 0;
    const brok = Number(jBrok) || 0;
    const slip = Number(jSlip) || 0;
    const charges = stt + brok + slip;
    const localEntry: FOJournalTradeEntry = {
      tradeId: `FO-HCJ-${Date.now()}`,
      tradeDate: new Date().toISOString().slice(0, 10),
      symbol: jSymbol.trim().toUpperCase() || symbol,
      direction: jDir,
      scoreOutOf7: result.stockGate.score,
      entryPrice: toNumOrNull(entryPrice),
      stopLoss: toNumOrNull(stopLossPrice),
      targetPrice: toNumOrNull(targetPrice),
      hedgeStructure: result.hedgeSizing.vixMapping?.structure ?? null,
      indiaVix: toNumOrNull(indiaVix),
      lots: result.hedgeSizing.recommendedLots,
      closedAtIso: new Date().toISOString(),
      grossPnlInr: gross,
      riskAmountInr: Number(jRisk) || 0,
      sttInr: stt,
      brokerageInr: brok,
      slippageInr: slip,
      chargesInr: charges,
      netPnlInr: gross - charges,
      status: jStatus,
      notes: jNotes.trim() || undefined,
    };

    setJournalEntries((prev) => [localEntry, ...prev]);
    setJGross("");
    setJNotes("");

    setJournalBusy(true);
    try {
      const headers = await getOptionalAuthHeaders();
      const res = await fetch("/api/indian/fo/hedge-checklist", {
        method: "POST",
        headers,
        body: JSON.stringify({
          action: "CREATE_JOURNAL_ENTRY",
          entry: localEntry,
        }),
      });
      if (res.ok) {
        const json = await res.json();
        if (json.ok) {
          const mode: FoHedgeJournalPersistenceMode =
            json.persistenceMode === "SUPABASE_DURABLE"
              ? "SUPABASE_DURABLE"
              : "LOCAL_FALLBACK";
          setPersistenceMode(mode);
          setJournalWarning(typeof json.warning === "string" ? json.warning : null);
          if (mode === "SUPABASE_DURABLE" && Array.isArray(json.entries)) {
            setJournalEntries(json.entries as FOJournalTradeEntry[]);
          }
        }
      }
    } catch {
      setPersistenceMode("LOCAL_FALLBACK");
    } finally {
      setJournalBusy(false);
    }
  };

  const closeOpenEntry = async (entry: FOJournalTradeEntry) => {
    const rawGross = window.prompt(
      `Realized Gross P&L (₹) to close ${entry.symbol} (${entry.direction}):`,
      String(entry.grossPnlInr || 0)
    );
    if (rawGross === null) return;
    const gross = Number(rawGross);
    if (!Number.isFinite(gross)) return;
    const charges =
      entry.chargesInr ?? entry.sttInr + entry.brokerageInr + entry.slippageInr;

    setJournalEntries((prev) =>
      prev.map((x) =>
        x.tradeId === entry.tradeId
          ? {
              ...x,
              status: "CLOSED",
              grossPnlInr: gross,
              chargesInr: charges,
              netPnlInr: gross - charges,
              closedAtIso: new Date().toISOString(),
            }
          : x
      )
    );

    if (!entry.id) return;
    try {
      const headers = await getOptionalAuthHeaders();
      const res = await fetch("/api/indian/fo/hedge-checklist", {
        method: "PATCH",
        headers,
        body: JSON.stringify({
          id: entry.id,
          status: "CLOSED",
          gross_pnl_inr: gross,
        }),
      });
      if (res.ok) {
        const json = await res.json();
        if (json.ok && json.persistenceMode === "SUPABASE_DURABLE" && Array.isArray(json.entries)) {
          setPersistenceMode("SUPABASE_DURABLE");
          setJournalEntries(json.entries as FOJournalTradeEntry[]);
        }
      }
    } catch {
      // Keep local update
    }
  };

  const removeJournalEntry = async (entry: FOJournalTradeEntry) => {
    setJournalEntries((prev) => prev.filter((x) => x.tradeId !== entry.tradeId));
    if (!entry.id) return;
    try {
      const headers = await getOptionalAuthHeaders();
      const res = await fetch(
        `/api/indian/fo/hedge-checklist?id=${encodeURIComponent(entry.id)}`,
        { method: "DELETE", headers }
      );
      if (res.ok) {
        const json = await res.json();
        if (json.ok && json.persistenceMode === "SUPABASE_DURABLE" && Array.isArray(json.entries)) {
          setJournalEntries(json.entries as FOJournalTradeEntry[]);
        }
      }
    } catch {
      // Keep local removal
    }
  };

  const journalSummary = result.journalSummary!;
  const openCount = journalEntries.filter((e) => e.status === "OPEN").length;

  const autoHedgePreview = useMemo(
    () =>
      buildAutoHedgedPaperTrade({
        evaluation: result,
        symbol,
        direction,
        entryPrice: toNumOrNull(entryPrice),
        stopLossPrice: toNumOrNull(stopLossPrice),
        targetPrice: toNumOrNull(targetPrice),
        indiaVix: toNumOrNull(indiaVix),
        riskAmountInr: Number(maxRiskInr) || 0,
        hedgeUnderlyingSymbol: "NIFTY",
        hedgeSpotPrice: toNumOrNull(niftyClose),
      }),
    [
      result,
      symbol,
      direction,
      entryPrice,
      stopLossPrice,
      targetPrice,
      indiaVix,
      maxRiskInr,
      niftyClose,
    ]
  );

  const logAutoHedgedPair = useCallback(
    async (triggerSource: "MANUAL" | "AUTO") => {
      const built = buildAutoHedgedPaperTrade({
        evaluation: result,
        symbol,
        direction,
        entryPrice: toNumOrNull(entryPrice),
        stopLossPrice: toNumOrNull(stopLossPrice),
        targetPrice: toNumOrNull(targetPrice),
        indiaVix: toNumOrNull(indiaVix),
        riskAmountInr: Number(maxRiskInr) || 0,
        hedgeUnderlyingSymbol: "NIFTY",
        hedgeSpotPrice: toNumOrNull(niftyClose),
      });
      if (!built.eligible || !built.primaryLeg || !built.hedgeLeg) {
        setAutoLogFeedback(
          `Blocked: ${built.blockingReasons.join(" · ") || "Checklist not eligible"}`
        );
        return;
      }

      setJournalEntries((prev) => [built.primaryLeg!, built.hedgeLeg!, ...prev]);
      setJournalBusy(true);
      try {
        const headers = await getOptionalAuthHeaders();
        const res = await fetch("/api/indian/fo/hedge-checklist", {
          method: "POST",
          headers,
          body: JSON.stringify({
            action: "SYNC_JOURNAL_ENTRIES",
            journalEntries: built.legs,
          }),
        });
        let mode: FoHedgeJournalPersistenceMode = "LOCAL_FALLBACK";
        if (res.ok) {
          const json = await res.json();
          if (json.ok) {
            mode =
              json.persistenceMode === "SUPABASE_DURABLE"
                ? "SUPABASE_DURABLE"
                : "LOCAL_FALLBACK";
            setPersistenceMode(mode);
            setJournalWarning(typeof json.warning === "string" ? json.warning : null);
            if (mode === "SUPABASE_DURABLE" && Array.isArray(json.entries)) {
              setJournalEntries(json.entries as FOJournalTradeEntry[]);
            }
          }
        }
        setAutoLogFeedback(
          `${triggerSource === "AUTO" ? "Auto-logged" : "Logged"} paper pair ${built.hedgeGroupId}: ` +
            `${built.primaryLeg.symbol} ${built.primaryLeg.direction} (${built.primaryLeg.lots} lot) + ` +
            `${built.hedgeLeg.hedgeStructure} (${built.hedgeLeg.lots} lot) [${mode}]`
        );
      } catch {
        setPersistenceMode("LOCAL_FALLBACK");
        setAutoLogFeedback(
          `${triggerSource === "AUTO" ? "Auto-logged" : "Logged"} paper pair ${built.hedgeGroupId} to localStorage fallback.`
        );
      } finally {
        setJournalBusy(false);
      }
    },
    [
      result,
      symbol,
      direction,
      entryPrice,
      stopLossPrice,
      targetPrice,
      indiaVix,
      maxRiskInr,
      niftyClose,
    ]
  );

  // Opt-in auto-execute on match (strictly OFF by default, paper-only, deduplicated per setup)
  useEffect(() => {
    if (!autoExecuteOnMatch || loading || journalBusy || !autoHedgePreview.eligible) {
      return;
    }
    const setupKey = `${symbol}::${direction}::${entryPrice}::${stopLossPrice}`;
    if (lastAutoLoggedSetupKeyRef.current === setupKey) return;
    lastAutoLoggedSetupKeyRef.current = setupKey;
    void logAutoHedgedPair("AUTO");
  }, [
    autoExecuteOnMatch,
    loading,
    journalBusy,
    autoHedgePreview.eligible,
    symbol,
    direction,
    entryPrice,
    stopLossPrice,
    logAutoHedgedPair,
  ]);

  return (
    <div className="space-y-4">
      {/* Header & Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-2xl bg-[#0d1322]/95 border border-slate-800/80">
        <div>
          <h3 className="text-sm font-bold text-slate-100 flex flex-wrap items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-400" />
            <span>FO_HEDGE_CHECKLIST — Auto-Hydrated Gate &amp; 50-Trade Paper Journal</span>
            <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 text-[10px]">
              PAPER ONLY · LIVE: false · BROKER: false · ORDERS: 0
            </span>
          </h3>
          <p className="text-[11px] text-slate-400 mt-0.5">
            Auto-fetches live Yahoo/NSE metrics on load &amp; symbol/direction switch · SL: 1.5×ATR(14) / 20d swing · Target: 1:2.2 R:R
            {lastSyncedIso ? ` · Synced ${lastSyncedIso.slice(11, 19)} UTC` : loading ? " · Auto-syncing..." : ""}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={symbol}
            onChange={(e) => setSymbol(e.target.value)}
            className="px-3 py-1.5 rounded-xl bg-slate-900 border border-slate-700 text-xs text-slate-100 font-bold"
          >
            {FO_UNIVERSE.map((u) => (
              <option key={u.cleanSymbol} value={u.cleanSymbol}>
                {u.cleanSymbol} ({u.instrumentType})
              </option>
            ))}
          </select>
          <div className="flex rounded-xl overflow-hidden border border-slate-700">
            {(["LONG", "SHORT"] as const).map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setDirection(d)}
                className={`px-3 py-1.5 text-xs font-bold cursor-pointer ${
                  direction === d
                    ? d === "LONG"
                      ? "bg-emerald-600/30 text-emerald-200"
                      : "bg-rose-600/30 text-rose-200"
                    : "bg-slate-900 text-slate-400"
                }`}
              >
                {d}
              </button>
            ))}
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={() => void fetchLiveMetrics(symbol, direction)}
            className="px-3 py-1.5 rounded-xl bg-cyan-600/20 hover:bg-cyan-600/30 text-cyan-200 border border-cyan-500/40 text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            <span>{loading ? "Syncing..." : "Refresh"}</span>
          </button>
        </div>
      </div>

      {fetchError && (
        <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
          {fetchError}
        </div>
      )}

      {/* Verdict Banner */}
      <div
        className={`p-4 rounded-2xl border flex flex-wrap items-center justify-between gap-3 ${
          result.overallApproved
            ? "bg-emerald-500/10 border-emerald-500/40"
            : "bg-rose-500/10 border-rose-500/40"
        }`}
      >
        <div className="flex items-center gap-2.5">
          {result.overallApproved ? (
            <CheckCircle2 className="w-5 h-5 text-emerald-400" />
          ) : (
            <XCircle className="w-5 h-5 text-rose-400" />
          )}
          <div>
            <div className="text-sm font-extrabold text-white">
              {result.overallApproved
                ? "FO_HEDGE_CHECKLIST: APPROVED (PAPER ONLY)"
                : "FO_HEDGE_CHECKLIST: BLOCKED"}
            </div>
            <div className="text-[11px] text-slate-300 mt-0.5">
              {result.overallApproved
                ? `All gates satisfied · Recommended Hedge: ${result.hedgeSizing.vixMapping?.label} (${result.hedgeSizing.recommendedLots} lots)`
                : result.blockingReasons.join(" · ")}
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold">
          <span className="px-2.5 py-1 rounded-lg bg-slate-900/80 border border-slate-700 text-slate-200">
            Market: {result.marketGate.score}/3
          </span>
          <span className="px-2.5 py-1 rounded-lg bg-slate-900/80 border border-slate-700 text-slate-200">
            Stock: {result.stockGate.score}/7
          </span>
          <span className="px-2.5 py-1 rounded-lg bg-slate-900/80 border border-slate-700 text-slate-200">
            Journal: {journalSummary.completedTrades}/{FO_HEDGE_PAPER_JOURNAL_REQUIRED_TRADES}
          </span>
          <button
            type="button"
            disabled={!autoHedgePreview.eligible || journalBusy}
            onClick={() => void logAutoHedgedPair("MANUAL")}
            className="px-3 py-1 rounded-lg bg-emerald-600/30 hover:bg-emerald-600/40 border border-emerald-400/50 text-emerald-100 font-bold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          >
            Auto-Log Hedged Paper Trade
            {autoHedgePreview.eligible && autoHedgePreview.hedgeLeg
              ? ` (${autoHedgePreview.hedgeLeg.hedgeStructure} · ${autoHedgePreview.hedgeLeg.lots}L)`
              : ""}
          </button>
          <label className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-900/80 border border-slate-700 text-slate-300 text-[10px] cursor-pointer">
            <input
              type="checkbox"
              checked={autoExecuteOnMatch}
              onChange={(e) => setAutoExecuteOnMatch(e.target.checked)}
            />
            <span>Auto-Execute on Match (Paper Only)</span>
          </label>
        </div>
      </div>

      {autoLogFeedback && (
        <div className="px-3.5 py-2 rounded-xl bg-slate-900/90 border border-emerald-500/30 text-emerald-200 text-xs">
          {autoLogFeedback}
        </div>
      )}

      {/* 2x2 Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        {/* Card 1: Market Gate */}
        <div className="p-4 rounded-2xl bg-[#0d1322]/90 border border-slate-800/80 space-y-3">
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-bold uppercase text-cyan-300">
              1. Market Gate (Min 2 of 3)
            </h4>
            <span
              className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                result.marketGate.passed
                  ? "bg-emerald-500/20 text-emerald-300"
                  : "bg-rose-500/20 text-rose-300"
              }`}
            >
              {result.marketGate.score}/3 {result.marketGate.passed ? "PASS" : "BLOCK"}
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-[11px]">
            <label className="space-y-1 text-slate-400">
              <span>Nifty Close</span>
              <input value={niftyClose} onChange={(e) => setNiftyClose(e.target.value)} className="w-full px-2 py-1 rounded bg-slate-950 border border-slate-700 text-white" />
            </label>
            <label className="space-y-1 text-slate-400">
              <span>Nifty 50 DMA</span>
              <input value={nifty50Dma} onChange={(e) => setNifty50Dma(e.target.value)} className="w-full px-2 py-1 rounded bg-slate-950 border border-slate-700 text-white" />
            </label>
            <label className="space-y-1 text-slate-400">
              <span>Nifty 200 DMA</span>
              <input value={nifty200Dma} onChange={(e) => setNifty200Dma(e.target.value)} className="w-full px-2 py-1 rounded bg-slate-950 border border-slate-700 text-white" />
            </label>
            <label className="space-y-1 text-slate-400">
              <span>Weekly Structure</span>
              <select value={weeklyStructure} onChange={(e) => setWeeklyStructure(e.target.value as FOWeeklyStructure)} className="w-full px-2 py-1 rounded bg-slate-950 border border-slate-700 text-white">
                <option value="HH_HL">HH-HL</option>
                <option value="LH_LL">LH-LL</option>
                <option value="SIDEWAYS">SIDEWAYS</option>
              </select>
            </label>
            <label className="space-y-1 text-slate-400">
              <span className="flex items-center flex-wrap">
                FII Cash (Cr) <FeedNaBadge status={feedAvailability.fiiCashNetCr} />
              </span>
              <input value={fiiCashNetCr} onChange={(e) => setFiiCashNetCr(e.target.value)} placeholder="Live Feed N/A" className="w-full px-2 py-1 rounded bg-slate-950 border border-slate-700 text-white" />
            </label>
            <label className="space-y-1 text-slate-400">
              <span className="flex items-center flex-wrap">
                FII Index Fut <FeedNaBadge status={feedAvailability.fiiIndexFuturesNetCr} />
              </span>
              <input value={fiiFutNetCr} onChange={(e) => setFiiFutNetCr(e.target.value)} placeholder="Live Feed N/A" className="w-full px-2 py-1 rounded bg-slate-950 border border-slate-700 text-white" />
            </label>
          </div>
          <div className="space-y-1.5">
            {result.marketGate.checks.map((c) => (
              <div key={c.id} className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-slate-950/70 border border-slate-800/80 text-[11px]">
                <span className="text-slate-200">{c.label}</span>
                <span className={c.passed ? "text-emerald-400 font-bold" : "text-rose-400 font-bold"}>
                  {c.valueLabel} · {c.passed ? "PASS" : "FAIL"}
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* Card 2: Stock Gate */}
        <div className="p-4 rounded-2xl bg-[#0d1322]/90 border border-slate-800/80 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-xs font-bold uppercase text-fuchsia-300">
              2. Stock Gate (Min 6 of 7 + Hard Vetoes)
            </h4>
            <div className="flex flex-wrap items-center gap-1.5">
              {vcpEvaluation && (
                <span
                  className={`px-2 py-0.5 rounded border text-[10px] font-bold ${vcpStageBadgeClass(
                    vcpEvaluation.vcpStage
                  )}`}
                >
                  VCP: {vcpEvaluation.vcpStage} ({vcpEvaluation.vcpScore}/100)
                </span>
              )}
              {activeAutoLevel && (
                <span className="px-2 py-0.5 rounded bg-cyan-500/15 border border-cyan-500/30 text-cyan-200 text-[10px] font-semibold">
                  {activeAutoLevel.slMethod === "ATR_14_1_5X"
                    ? `ATR(14): ₹${activeAutoLevel.atr14}`
                    : "SL: 20d Swing"}
                </span>
              )}
              {result.stockGate.hardVetoes.map((v) => (
                <span key={v} className="px-2 py-0.5 rounded bg-rose-600/30 border border-rose-500/50 text-rose-200 text-[10px] font-bold flex items-center gap-1">
                  <AlertTriangle className="w-3 h-3" /> VETO
                </span>
              ))}
              <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${result.stockGate.passed ? "bg-emerald-500/20 text-emerald-300" : "bg-rose-500/20 text-rose-300"}`}>
                {result.stockGate.score}/7 {result.stockGate.passed ? "PASS" : "BLOCK"}
              </span>
            </div>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
            <label className="space-y-1 text-slate-400"><span>Spot ₹</span><input value={spotPrice} onChange={(e) => setSpotPrice(e.target.value)} className="w-full px-2 py-1 rounded bg-slate-950 border border-slate-700 text-white" /></label>
            <label className="space-y-1 text-slate-400"><span>50 DMA</span><input value={dma50} onChange={(e) => setDma50(e.target.value)} className="w-full px-2 py-1 rounded bg-slate-950 border border-slate-700 text-white" /></label>
            <label className="space-y-1 text-slate-400"><span>200 DMA</span><input value={dma200} onChange={(e) => setDma200(e.target.value)} className="w-full px-2 py-1 rounded bg-slate-950 border border-slate-700 text-white" /></label>
            <label className="space-y-1 text-slate-400"><span>RSI(14)</span><input value={rsi14} onChange={(e) => setRsi14(e.target.value)} className="w-full px-2 py-1 rounded bg-slate-950 border border-slate-700 text-white" /></label>
            <label className="space-y-1 text-slate-400"><span>1M Stk/Nifty %</span><div className="flex gap-1"><input value={stkRet1m} onChange={(e) => setStkRet1m(e.target.value)} placeholder="S" className="w-1/2 px-1.5 py-1 rounded bg-slate-950 border border-slate-700 text-white" /><input value={niftyRet1m} onChange={(e) => setNiftyRet1m(e.target.value)} placeholder="N" className="w-1/2 px-1.5 py-1 rounded bg-slate-950 border border-slate-700 text-white" /></div></label>
            <label className="space-y-1 text-slate-400"><span>3M Stk/Nifty %</span><div className="flex gap-1"><input value={stkRet3m} onChange={(e) => setStkRet3m(e.target.value)} placeholder="S" className="w-1/2 px-1.5 py-1 rounded bg-slate-950 border border-slate-700 text-white" /><input value={niftyRet3m} onChange={(e) => setNiftyRet3m(e.target.value)} placeholder="N" className="w-1/2 px-1.5 py-1 rounded bg-slate-950 border border-slate-700 text-white" /></div></label>
            <label className="space-y-1 text-slate-400"><span>Vol / 20d Avg</span><div className="flex gap-1"><input value={currVol} onChange={(e) => setCurrVol(e.target.value)} placeholder="V" className="w-1/2 px-1.5 py-1 rounded bg-slate-950 border border-slate-700 text-white" /><input value={avgVol20d} onChange={(e) => setAvgVol20d(e.target.value)} placeholder="A" className="w-1/2 px-1.5 py-1 rounded bg-slate-950 border border-slate-700 text-white" /></div></label>
            <label className="space-y-1 text-slate-400">
              <span className="flex items-center flex-wrap">
                OI / Spread % <FeedNaBadge status={feedAvailability.optionOiSpread} />
              </span>
              <div className="flex gap-1">
                <input value={optionOi} onChange={(e) => setOptionOi(e.target.value)} placeholder="N/A" className="w-1/2 px-1.5 py-1 rounded bg-slate-950 border border-slate-700 text-white" />
                <input value={spreadPct} onChange={(e) => setSpreadPct(e.target.value)} placeholder="%" className="w-1/2 px-1.5 py-1 rounded bg-slate-950 border border-slate-700 text-white" />
              </div>
            </label>
            <label className="space-y-1 text-slate-400">
              <span className="flex items-center flex-wrap">
                Event Window <FeedNaBadge status={feedAvailability.earningsEvent} />
              </span>
              <select value={hasEvent} onChange={(e) => setHasEvent(e.target.value as "CLEAR" | "EVENT" | "UNKNOWN")} className="w-full px-2 py-1 rounded bg-slate-950 border border-slate-700 text-white">
                <option value="CLEAR">Clear</option>
                <option value="EVENT">Event (Veto)</option>
                <option value="UNKNOWN">Live Feed N/A</option>
              </select>
            </label>
            <label className="space-y-1 text-slate-400"><span>Entry ₹ (Auto)</span><input value={entryPrice} onChange={(e) => setEntryPrice(e.target.value)} className="w-full px-2 py-1 rounded bg-slate-950 border border-slate-700 text-white" /></label>
            <label className="space-y-1 text-slate-400"><span>SL ₹ (1.5×ATR)</span><input value={stopLossPrice} onChange={(e) => setStopLossPrice(e.target.value)} className="w-full px-2 py-1 rounded bg-slate-950 border border-slate-700 text-white" /></label>
            <label className="space-y-1 text-slate-400"><span>Target ₹ (1:2.2)</span><input value={targetPrice} onChange={(e) => setTargetPrice(e.target.value)} className="w-full px-2 py-1 rounded bg-slate-950 border border-slate-700 text-white" /></label>
          </div>
          {eventDetail && (
            <div className="text-[10px] text-slate-400 px-1">{eventDetail}</div>
          )}
          <div className="space-y-1">
            {result.stockGate.checks.map((c) => (
              <div key={c.id} className="flex items-center justify-between px-2.5 py-1 rounded-lg bg-slate-950/70 border border-slate-800/80 text-[11px]">
                <span className="text-slate-200">{c.label}</span>
                <span className={c.passed ? "text-emerald-400 font-bold" : "text-rose-400 font-bold"}>
                  {c.valueLabel} · {c.passed ? "PASS" : c.hardVeto ? "VETO" : "FAIL"}
                </span>
              </div>
            ))}
          </div>
          {vcpEvaluation && (
            <div className="p-2.5 rounded-xl bg-slate-950/85 border border-slate-800/90 space-y-2 text-[11px]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-wide text-slate-300">
                    NSE VCP Pattern Filter (Minervini READY)
                  </span>
                  <span
                    className={`px-1.5 py-0.5 rounded border text-[10px] font-bold ${vcpStageBadgeClass(
                      vcpEvaluation.vcpStage
                    )}`}
                  >
                    {vcpEvaluation.vcpStage}
                  </span>
                </div>
                <span className="font-bold text-slate-100">
                  Score: {vcpEvaluation.vcpScore}/100
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[10px]">
                <div className="p-1.5 rounded-lg bg-slate-900/70 border border-slate-800/80">
                  <div className="text-slate-400">Pivot</div>
                  <div className="text-slate-100 font-bold">
                    {vcpEvaluation.pivot != null
                      ? `₹${vcpEvaluation.pivot.toLocaleString("en-IN")}`
                      : "—"}
                    {vcpEvaluation.distanceBelowPivotPct != null
                      ? ` (${
                          vcpEvaluation.distanceBelowPivotPct >= 0
                            ? `-${vcpEvaluation.distanceBelowPivotPct}%`
                            : `+${Math.abs(vcpEvaluation.distanceBelowPivotPct)}%`
                        })`
                      : ""}
                  </div>
                </div>
                <div className="p-1.5 rounded-lg bg-slate-900/70 border border-slate-800/80">
                  <div className="text-slate-400">Contractions</div>
                  <div className="text-slate-100 font-bold truncate" title={vcpEvaluation.contractionsPct.join("% → ")}>
                    {vcpEvaluation.contractionsPct.length > 0
                      ? `${vcpEvaluation.contractionsPct.join("% → ")}%`
                      : "—"}
                  </div>
                </div>
                <div className="p-1.5 rounded-lg bg-slate-900/70 border border-slate-800/80">
                  <div className="text-slate-400">Base Length</div>
                  <div className="text-slate-100 font-bold">
                    {vcpEvaluation.baseLengthBars != null
                      ? `${vcpEvaluation.baseLengthBars} bars`
                      : "—"}
                  </div>
                </div>
                <div className="p-1.5 rounded-lg bg-slate-900/70 border border-slate-800/80">
                  <div className="text-slate-400">5d/20d Vol Dry-Up</div>
                  <div
                    className={`font-bold ${
                      vcpEvaluation.passedVolumeDryup
                        ? "text-emerald-300"
                        : "text-amber-300"
                    }`}
                  >
                    {vcpEvaluation.volumeDryupRatio != null
                      ? `${vcpEvaluation.volumeDryupRatio.toFixed(2)}× ${
                          vcpEvaluation.passedVolumeDryup ? "PASS" : "HIGH"
                        }`
                      : "—"}
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5 text-[10px]">
                {[
                  {
                    label: "Liquidity/250d",
                    ok: vcpEvaluation.passedLiquidityHistory,
                  },
                  {
                    label: "Trend Template",
                    ok: vcpEvaluation.passedTrendTemplate,
                  },
                  {
                    label: "Shrink ≤0.80× / Final ≤8%",
                    ok: vcpEvaluation.passedContractions,
                  },
                  {
                    label: "Vol Dry-Up",
                    ok: vcpEvaluation.passedVolumeDryup,
                  },
                ].map((chip) => (
                  <span
                    key={chip.label}
                    className={`px-1.5 py-0.5 rounded border font-semibold ${
                      chip.ok
                        ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
                        : "bg-slate-900 border-slate-700 text-slate-400"
                    }`}
                  >
                    {chip.ok ? "✓" : "×"} {chip.label}
                  </span>
                ))}
              </div>
              {vcpEvaluation.vcpStage !== "READY" &&
                vcpEvaluation.vcpStage !== "BREAKOUT" &&
                vcpEvaluation.reasons.length > 0 && (
                  <div className="text-[10px] text-slate-400">
                    {vcpEvaluation.reasons.join(" · ")}
                  </div>
                )}
            </div>
          )}
        </div>

        {/* Card 3: Hedge & Sizing */}
        <div className="p-4 rounded-2xl bg-[#0d1322]/90 border border-slate-800/80 space-y-3">
          <h4 className="text-xs font-bold uppercase text-amber-300">
            3. India VIX Hedge Band &amp; Beta-Weighted Sizing
          </h4>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
            <label className="space-y-1 text-slate-400"><span>India VIX</span><input value={indiaVix} onChange={(e) => setIndiaVix(e.target.value)} placeholder="Auto" className="w-full px-2 py-1 rounded bg-slate-950 border border-slate-700 text-white" /></label>
            <label className="space-y-1 text-slate-400"><span>Portfolio ₹</span><input value={portfolioValue} onChange={(e) => setPortfolioValue(e.target.value)} className="w-full px-2 py-1 rounded bg-slate-950 border border-slate-700 text-white" /></label>
            <label className="space-y-1 text-slate-400"><span>Beta (60d)</span><input value={portfolioBeta} onChange={(e) => setPortfolioBeta(e.target.value)} className="w-full px-2 py-1 rounded bg-slate-950 border border-slate-700 text-white" /></label>
            <label className="space-y-1 text-slate-400"><span>Nifty Lot Size</span><input value={niftyLotSize} onChange={(e) => setNiftyLotSize(e.target.value)} className="w-full px-2 py-1 rounded bg-slate-950 border border-slate-700 text-white" /></label>
          </div>
          <div className="grid grid-cols-3 gap-2 text-[11px]">
            {[
              { key: "PROTECTIVE_PUT", title: "VIX < 14", name: "Protective Put" },
              { key: "PUT_SPREAD", title: "14 ≤ VIX ≤ 20", name: "Put Spread" },
              { key: "COLLAR", title: "VIX > 20", name: "Collar" },
            ].map((b) => {
              const active = result.hedgeSizing.vixMapping?.structure === b.key;
              return (
                <div key={b.key} className={`p-2.5 rounded-xl border text-center ${active ? "bg-amber-500/15 border-amber-400/60 text-amber-200" : "bg-slate-950/60 border-slate-800 text-slate-400"}`}>
                  <div className="text-[10px]">{b.title}</div>
                  <div className="font-bold mt-0.5">{b.name}</div>
                </div>
              );
            })}
          </div>
          <div className="p-3 rounded-xl bg-slate-950/80 border border-slate-800 text-xs flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-slate-400 text-[10px]">Formula: lots = (portfolioValue × beta) / contractValue</div>
              <div className="text-white font-bold mt-0.5">
                Recommended Hedge: {result.hedgeSizing.recommendedLots} lot(s)
                {result.hedgeSizing.rawLots != null ? ` (raw ${result.hedgeSizing.rawLots})` : ""}
              </div>
              <div className="text-[10px] text-slate-400 mt-0.5">
                {symbol} Lot Value:{" "}
                {stockContractValueInr
                  ? `₹${stockContractValueInr.toLocaleString("en-IN")} (${lotSize ?? "—"} qty)`
                  : "—"}
              </div>
            </div>
            <div className="text-right text-[11px] text-slate-300">
              <div>Hedge Contract Val: {result.hedgeSizing.contractValueInr ? `₹${result.hedgeSizing.contractValueInr.toLocaleString("en-IN")}` : "—"}</div>
              <div>Coverage: {result.hedgeSizing.hedgeCoveragePct != null ? `${result.hedgeSizing.hedgeCoveragePct}%` : "—"}</div>
            </div>
          </div>
        </div>

        {/* Card 4: Risk Guardrails */}
        <div className="p-4 rounded-2xl bg-[#0d1322]/90 border border-slate-800/80 space-y-3">
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-bold uppercase text-rose-300">
              4. F&amp;O Risk Guardrails
            </h4>
            <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${result.riskRules.passed ? "bg-emerald-500/20 text-emerald-300" : "bg-rose-500/20 text-rose-300"}`}>
              {result.riskRules.passed ? "PASS" : "BLOCKED"}
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-[11px]">
            <label className="space-y-1 text-slate-400"><span>Account Capital ₹</span><input value={accountCapital} onChange={(e) => setAccountCapital(e.target.value)} className="w-full px-2 py-1 rounded bg-slate-950 border border-slate-700 text-white" /></label>
            <label className="space-y-1 text-slate-400"><span>Trade Risk ₹</span><input value={maxRiskInr} onChange={(e) => setMaxRiskInr(e.target.value)} className="w-full px-2 py-1 rounded bg-slate-950 border border-slate-700 text-white" /></label>
            <label className="space-y-1 text-slate-400"><span>Instrument</span><select value={instrumentType} onChange={(e) => setInstrumentType(e.target.value as FOInstrumentKind)} className="w-full px-2 py-1 rounded bg-slate-950 border border-slate-700 text-white"><option value="STOCK">STOCK F&amp;O</option><option value="INDEX">INDEX F&amp;O</option></select></label>
            <label className="space-y-1 text-slate-400"><span>Days to Expiry</span><input value={daysToExpiry} onChange={(e) => setDaysToExpiry(e.target.value)} className="w-full px-2 py-1 rounded bg-slate-950 border border-slate-700 text-white" /></label>
            <label className="space-y-1 text-slate-400"><span>Hold Days Planned</span><input value={holdingDaysPlanned} onChange={(e) => setHoldingDaysPlanned(e.target.value)} className="w-full px-2 py-1 rounded bg-slate-950 border border-slate-700 text-white" /></label>
            <label className="space-y-1 text-slate-400"><span>Unrealized P&amp;L ₹</span><input value={unrealizedPnl} onChange={(e) => setUnrealizedPnl(e.target.value)} className="w-full px-2 py-1 rounded bg-slate-950 border border-slate-700 text-white" /></label>
          </div>
          <label className="flex items-center gap-2 text-[11px] text-slate-300 cursor-pointer">
            <input type="checkbox" checked={isAveraging} onChange={(e) => setIsAveraging(e.target.checked)} />
            <span>Check as averaging / add-on order on existing F&amp;O leg</span>
          </label>
          <div className="space-y-1.5">
            {result.riskRules.checks.map((c) => (
              <div key={c.id} className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-slate-950/70 border border-slate-800/80 text-[11px]">
                <span className="text-slate-200">{c.label}</span>
                <span className={c.passed ? "text-emerald-400 font-bold" : "text-rose-400 font-bold"}>
                  {c.valueLabel} · {c.passed ? "PASS" : "BLOCK"}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* 50-Trade Paper Journal & Net-of-Cost Expectancy */}
      <div className="p-4 rounded-2xl bg-[#0d1322]/90 border border-slate-800/80 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="text-xs font-bold uppercase text-emerald-300 flex flex-wrap items-center gap-2">
              <span>50-Trade Paper Journal Gate (STT, Brokerage &amp; Slippage Deducted)</span>
              <span
                className={`px-2 py-0.5 rounded text-[10px] font-bold flex items-center gap-1 border ${
                  persistenceMode === "SUPABASE_DURABLE"
                    ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/40"
                    : "bg-amber-500/15 text-amber-300 border-amber-500/40"
                }`}
              >
                <Database className="w-3 h-3" />
                {persistenceMode === "SUPABASE_DURABLE"
                  ? "Supabase Durable"
                  : "Local Cache Fallback"}
              </span>
            </h4>
            <p className="text-[11px] text-slate-400 mt-0.5">
              {journalSummary.journalGate.statusLabel}
              {openCount > 0 ? ` · ${openCount} OPEN row(s) excluded until closed` : ""}
              {journalWarning ? ` · ${journalWarning}` : ""}
            </p>
          </div>
          <div className="flex flex-wrap gap-2 text-[11px] font-bold">
            <span className="px-2.5 py-1 rounded-lg bg-slate-950 border border-slate-800 text-slate-200">
              Win Rate: {journalSummary.winRatePct}%
            </span>
            <span className="px-2.5 py-1 rounded-lg bg-slate-950 border border-slate-800 text-slate-200">
              Costs: ₹{journalSummary.totalTransactionCostsInr.toLocaleString("en-IN")}
            </span>
            <span className={`px-2.5 py-1 rounded-lg bg-slate-950 border border-slate-800 ${journalSummary.expectancyNetInr > 0 ? "text-emerald-300" : "text-rose-300"}`}>
              Net Expectancy: ₹{journalSummary.expectancyNetInr.toLocaleString("en-IN")}
              {journalSummary.expectancyR != null ? ` (${journalSummary.expectancyR}R)` : ""}
            </span>
          </div>
        </div>
        <div className="w-full h-2 rounded-full bg-slate-800 overflow-hidden">
          <div
            className={`h-full transition-all ${journalSummary.journalGate.gatePassed ? "bg-emerald-500" : "bg-cyan-500"}`}
            style={{ width: `${journalSummary.journalGate.progressPct}%` }}
          />
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-10 gap-2 text-[11px]">
          <input value={jSymbol} onChange={(e) => setJSymbol(e.target.value)} placeholder="Symbol" className="px-2 py-1.5 rounded bg-slate-950 border border-slate-700 text-white" />
          <select value={jDir} onChange={(e) => setJDir(e.target.value as FODirection)} className="px-2 py-1.5 rounded bg-slate-950 border border-slate-700 text-white"><option value="LONG">LONG</option><option value="SHORT">SHORT</option></select>
          <select value={jStatus} onChange={(e) => setJStatus(e.target.value as "OPEN" | "CLOSED")} className="px-2 py-1.5 rounded bg-slate-950 border border-slate-700 text-white"><option value="CLOSED">CLOSED</option><option value="OPEN">OPEN</option></select>
          <input value={jGross} onChange={(e) => setJGross(e.target.value)} placeholder="Gross P&L ₹" className="px-2 py-1.5 rounded bg-slate-950 border border-slate-700 text-white" />
          <input value={jRisk} onChange={(e) => setJRisk(e.target.value)} placeholder="Risk ₹" className="px-2 py-1.5 rounded bg-slate-950 border border-slate-700 text-white" />
          <input value={jStt} onChange={(e) => setJStt(e.target.value)} placeholder="STT ₹" className="px-2 py-1.5 rounded bg-slate-950 border border-slate-700 text-white" />
          <input value={jBrok} onChange={(e) => setJBrok(e.target.value)} placeholder="Brok ₹" className="px-2 py-1.5 rounded bg-slate-950 border border-slate-700 text-white" />
          <input value={jSlip} onChange={(e) => setJSlip(e.target.value)} placeholder="Slip ₹" className="px-2 py-1.5 rounded bg-slate-950 border border-slate-700 text-white" />
          <input value={jNotes} onChange={(e) => setJNotes(e.target.value)} placeholder="Notes" className="px-2 py-1.5 rounded bg-slate-950 border border-slate-700 text-white" />
          <button
            type="button"
            disabled={journalBusy}
            onClick={() => void addJournalTrade()}
            className="px-3 py-1.5 rounded-lg bg-emerald-600/25 hover:bg-emerald-600/35 border border-emerald-500/40 text-emerald-200 font-bold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
          >
            <Plus className="w-3.5 h-3.5" /> Log Paper
          </button>
        </div>

        {journalEntries.length > 0 && (
          <div className="max-h-56 overflow-auto rounded-xl border border-slate-800">
            <table className="w-full text-left text-[11px]">
              <thead className="bg-slate-950 text-slate-400 sticky top-0">
                <tr>
                  <th className="px-2.5 py-1.5">Symbol</th>
                  <th className="px-2.5 py-1.5">Dir</th>
                  <th className="px-2.5 py-1.5">Score</th>
                  <th className="px-2.5 py-1.5">Status</th>
                  <th className="px-2.5 py-1.5">Gross ₹</th>
                  <th className="px-2.5 py-1.5">Costs ₹</th>
                  <th className="px-2.5 py-1.5">Net ₹</th>
                  <th className="px-2.5 py-1.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {journalEntries.map((e) => {
                  const costs =
                    e.chargesInr ?? e.sttInr + e.brokerageInr + e.slippageInr;
                  const net = e.netPnlInr ?? e.grossPnlInr - costs;
                  return (
                    <tr key={e.tradeId} className="bg-slate-900/40">
                      <td className="px-2.5 py-1.5 font-bold text-slate-200">
                        <span>{e.symbol}</span>
                        {(e.legRole === "PRIMARY" || e.notes?.includes("] PRIMARY ")) && (
                          <span className="ml-1.5 px-1.5 py-0.5 rounded bg-cyan-500/20 text-cyan-300 text-[9px] font-bold">
                            PRIMARY
                          </span>
                        )}
                        {(e.legRole === "HEDGE" || e.notes?.includes("] HEDGE (")) && (
                          <span className="ml-1.5 px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 text-[9px] font-bold">
                            HEDGE
                          </span>
                        )}
                      </td>
                      <td className="px-2.5 py-1.5 text-slate-300">{e.direction}</td>
                      <td className="px-2.5 py-1.5 text-slate-300">{e.scoreOutOf7 ?? 0}/7</td>
                      <td className="px-2.5 py-1.5">
                        <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${e.status === "OPEN" ? "bg-cyan-500/20 text-cyan-300" : "bg-slate-700/60 text-slate-200"}`}>
                          {e.status ?? "CLOSED"}
                        </span>
                      </td>
                      <td className="px-2.5 py-1.5 text-slate-300">₹{e.grossPnlInr.toFixed(0)}</td>
                      <td className="px-2.5 py-1.5 text-amber-300">₹{costs.toFixed(0)}</td>
                      <td className={`px-2.5 py-1.5 font-bold ${net >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                        ₹{net.toFixed(0)}
                      </td>
                      <td className="px-2.5 py-1.5 text-right space-x-2">
                        {e.status === "OPEN" && (
                          <button
                            type="button"
                            onClick={() => void closeOpenEntry(e)}
                            className="px-1.5 py-0.5 rounded bg-emerald-600/25 text-emerald-300 hover:bg-emerald-600/40 text-[10px] font-bold cursor-pointer"
                          >
                            Close
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void removeJournalEntry(e)}
                          className="text-slate-500 hover:text-rose-400 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5 inline" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
