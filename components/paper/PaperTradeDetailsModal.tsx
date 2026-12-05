"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ColorType,
  CrosshairMode,
  createChart,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type UTCTimestamp,
} from "lightweight-charts";
import {
  ChevronLeft,
  ChevronRight,
  PlusCircle,
  RefreshCw,
  X,
  XCircle,
} from "lucide-react";
import {
  PHASE22_OPTIONAL_AVERAGING_CAPITAL_INR,
  type Phase15ClosedTradeJournalRecord,
  type Phase15EnrichedOpenPosition,
} from "../../lib/paper/automatedBreakoutPaperTypes";
import type { PaperChartTimeframe, PaperOhlcvBar } from "../../app/api/paper/candles/route";

export type PaperModalTradeSelection =
  | { kind: "OPEN"; trade: Phase15EnrichedOpenPosition }
  | { kind: "CLOSED"; trade: Phase15ClosedTradeJournalRecord };

interface PaperTradeDetailsModalProps {
  selectedTrade: PaperModalTradeSelection;
  allTrades: PaperModalTradeSelection[];
  feedConnection: "CONNECTED" | "RECONNECTING" | "DISCONNECTED";
  priceTickDirection?: "UP" | "DOWN" | "FLAT";
  actionLoading?: boolean;
  onSelectTrade: (trade: PaperModalTradeSelection) => void;
  onClose: () => void;
  onAveragePosition?: (pos: Phase15EnrichedOpenPosition) => void;
  onClosePosition?: (pos: Phase15EnrichedOpenPosition) => void;
}

const TIMEFRAMES: PaperChartTimeframe[] = ["1m", "5m", "15m", "1H", "4H", "1D"];

function fmtInr(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "—";
  const abs = Math.abs(val);
  const formatted = abs.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${val < 0 ? "-" : ""}₹${formatted}`;
}

function fmtSignedInr(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "—";
  const abs = Math.abs(val);
  const formatted = abs.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${val > 0 ? "+" : val < 0 ? "-" : ""}₹${formatted}`;
}

function fmtSignedPct(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "—";
  return `${val > 0 ? "+" : ""}${val.toFixed(2)}%`;
}

function fmtDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toISOString().replace("T", " ").slice(0, 19);
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function PaperTradeDetailsModal({
  selectedTrade,
  allTrades,
  feedConnection,
  priceTickDirection = "FLAT",
  actionLoading = false,
  onSelectTrade,
  onClose,
  onAveragePosition,
  onClosePosition,
}: PaperTradeDetailsModalProps) {
  const isOpen = selectedTrade.kind === "OPEN";
  const trade = selectedTrade.trade;
  const tradeId = trade.tradeId;
  const symbol = trade.symbol;

  const [timeframe, setTimeframe] = useState<PaperChartTimeframe>("15m");
  const [candles, setCandles] = useState<PaperOhlcvBar[]>([]);
  const [chartLoading, setChartLoading] = useState<boolean>(false);
  const [chartError, setChartError] = useState<string | null>(null);

  const chartContainerRef = useRef<HTMLDivElement | null>(null);
  const chartInstanceRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const livePriceLineRef = useRef<IPriceLine | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const currentIndex = useMemo(
    () => allTrades.findIndex((t) => t.trade.tradeId === tradeId),
    [allTrades, tradeId]
  );

  const handlePrev = () => {
    if (allTrades.length <= 1 || currentIndex < 0) return;
    const prevIdx = (currentIndex - 1 + allTrades.length) % allTrades.length;
    onSelectTrade(allTrades[prevIdx]);
  };

  const handleNext = () => {
    if (allTrades.length <= 1 || currentIndex < 0) return;
    const nextIdx = (currentIndex + 1) % allTrades.length;
    onSelectTrade(allTrades[nextIdx]);
  };

  // Close on Escape key
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCloseRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Fetch real OHLCV candles whenever symbol or timeframe changes
  const loadCandles = async (sym: string, tf: PaperChartTimeframe) => {
    setChartLoading(true);
    setChartError(null);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    try {
      let authHeaders: Record<string, string> = {};
      try {
        const { supabase } = await import("../../lib/supabase");
        const { data } = await supabase.auth.getSession();
        if (data?.session?.access_token) {
          authHeaders = { Authorization: `Bearer ${data.session.access_token}` };
        }
      } catch {
        // SSR / test fallback
      }
      const res = await fetch(
        `/api/paper/candles?symbol=${encodeURIComponent(sym)}&timeframe=${encodeURIComponent(tf)}`,
        { cache: "no-store", headers: authHeaders, signal: controller.signal }
      );
      const json = (await res.json()) as {
        ok?: boolean;
        error?: string;
        candles?: PaperOhlcvBar[];
      };
      if (!res.ok || !json.ok || !Array.isArray(json.candles)) {
        throw new Error(json.error ?? `Failed to load ${sym} (${tf}) candles`);
      }
      setCandles(json.candles);
    } catch (err: unknown) {
      setCandles([]);
      setChartError(
        err instanceof Error ? err.message : "Market candles unavailable"
      );
    } finally {
      clearTimeout(timer);
      setChartLoading(false);
    }
  };

  useEffect(() => {
    void loadCandles(symbol, timeframe);
  }, [symbol, timeframe, tradeId]);

  const origEntry = trade.originalEntryPrice ?? trade.entryPrice;
  const avgEntry = trade.averageEntryPrice ?? trade.entryPrice;
  const livePrice = isOpen
    ? (trade as Phase15EnrichedOpenPosition).currentMarketPrice
    : (trade as Phase15ClosedTradeJournalRecord).exitPrice;
  const qty = isOpen
    ? (trade as Phase15EnrichedOpenPosition).totalQuantity ?? trade.quantity
    : trade.quantity;
  const invested = isOpen
    ? (trade as Phase15EnrichedOpenPosition).totalInvestedInr ??
    trade.allocatedCapitalInr
    : (trade as Phase15ClosedTradeJournalRecord).totalInvestedInr ??
    trade.allocatedCapitalInr;
  const marketVal = isOpen
    ? (trade as Phase15EnrichedOpenPosition).currentMarketValueInr ??
    round2(livePrice * qty)
    : round2(livePrice * qty);
  const pnlInr = isOpen
    ? (trade as Phase15EnrichedOpenPosition).unrealizedPnlInr
    : (trade as Phase15ClosedTradeJournalRecord).realizedPnlInr;
  const pnlPct = isOpen
    ? (trade as Phase15EnrichedOpenPosition).unrealizedPnlPct
    : (trade as Phase15ClosedTradeJournalRecord).realizedPnlPct;
  const riskAmount = isOpen
    ? (trade as Phase15EnrichedOpenPosition).riskAtStopInr
    : round2(Math.abs(avgEntry - trade.stopLossPrice) * qty);
  const rrRatio =
    Math.abs(avgEntry - trade.stopLossPrice) > 0
      ? Math.abs(trade.targetPrice - avgEntry) /
      Math.abs(avgEntry - trade.stopLossPrice)
      : 2.0;

  const freshnessStatus: "LIVE" | "STALE" | "DISCONNECTED" = !isOpen
    ? "LIVE"
    : feedConnection === "DISCONNECTED" ||
      (trade as Phase15EnrichedOpenPosition).dataFreshness === "DATA_UNAVAILABLE"
      ? "DISCONNECTED"
      : (trade as Phase15EnrichedOpenPosition).dataFreshness === "DATA_STALE"
        ? "STALE"
        : "LIVE";

  // Render interactive lightweight-charts candlestick + volume + Entry/Live/SL/TP lines
  useEffect(() => {
    const container = chartContainerRef.current;
    if (!container) return;

    if (chartInstanceRef.current) {
      chartInstanceRef.current.remove();
      chartInstanceRef.current = null;
    }

    if (candles.length === 0) return;

    const chart = createChart(container, {
      width: container.clientWidth,
      height: 340,
      layout: {
        background: { type: ColorType.Solid, color: "#060b16" },
        textColor: "#94a3b8",
      },
      grid: {
        vertLines: { color: "#1e293b" },
        horzLines: { color: "#1e293b" },
      },
      crosshair: { mode: CrosshairMode.Normal },
      rightPriceScale: { borderColor: "#1e293b" },
      timeScale: { borderColor: "#1e293b", timeVisible: true },
    });
    chartInstanceRef.current = chart;

    const candleSeries = chart.addCandlestickSeries({
      upColor: "#10b981",
      downColor: "#f43f5e",
      borderUpColor: "#10b981",
      borderDownColor: "#f43f5e",
      wickUpColor: "#10b981",
      wickDownColor: "#f43f5e",
    });
    candleSeriesRef.current = candleSeries;

    const displayCandles = candles.map((c) => ({
      time: c.time as UTCTimestamp,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
    }));

    candleSeries.setData(displayCandles);

    // Volume histogram
    const volumeSeries = chart.addHistogramSeries({
      priceFormat: { type: "volume" },
      priceScaleId: "",
    });
    volumeSeries.priceScale().applyOptions({
      scaleMargins: { top: 0.82, bottom: 0 },
    });
    volumeSeries.setData(
      candles.map((c) => ({
        time: c.time as UTCTimestamp,
        value: c.volume,
        color:
          c.close >= c.open
            ? "rgba(16, 185, 129, 0.25)"
            : "rgba(244, 63, 94, 0.25)",
      }))
    );

    // Entry Price, Current Live Price, Stop Loss, Take Profit horizontal lines
    candleSeries.createPriceLine({
      price: origEntry,
      color: "#38bdf8",
      lineWidth: 2,
      lineStyle: 2,
      axisLabelVisible: true,
      title: `Entry ${fmtInr(origEntry)}`,
    });
    livePriceLineRef.current = candleSeries.createPriceLine({
      price: livePrice,
      color: "#f59e0b",
      lineWidth: 1,
      lineStyle: 1,
      axisLabelVisible: true,
      title: `${isOpen ? "Live" : "Exit"} ${fmtInr(livePrice)}`,
    });
    candleSeries.createPriceLine({
      price: trade.stopLossPrice,
      color: "#fb7185",
      lineWidth: 2,
      lineStyle: 2,
      axisLabelVisible: true,
      title: `SL ${fmtInr(trade.stopLossPrice)}`,
    });
    candleSeries.createPriceLine({
      price: trade.targetPrice,
      color: "#34d399",
      lineWidth: 2,
      lineStyle: 2,
      axisLabelVisible: true,
      title: `TP ${fmtInr(trade.targetPrice)}`,
    });

    chart.timeScale().fitContent();

    const handleResize = () => {
      if (chartContainerRef.current && chartInstanceRef.current) {
        chartInstanceRef.current.applyOptions({
          width: chartContainerRef.current.clientWidth,
        });
      }
    };
    window.addEventListener("resize", handleResize);

    return () => {
      window.removeEventListener("resize", handleResize);
      candleSeriesRef.current = null;
      livePriceLineRef.current = null;
      if (chartInstanceRef.current) {
        chartInstanceRef.current.remove();
        chartInstanceRef.current = null;
      }
    };
  }, [candles, origEntry, trade.stopLossPrice, trade.targetPrice, tradeId]);

  // Incrementally update live price line & latest candle without destroying/remounting the chart
  useEffect(() => {
    if (livePriceLineRef.current && Number.isFinite(livePrice) && livePrice > 0) {
      livePriceLineRef.current.applyOptions({
        price: livePrice,
        title: `${isOpen ? "Live" : "Exit"} ${fmtInr(livePrice)}`,
      });
    }
    if (
      isOpen &&
      candleSeriesRef.current &&
      candles.length > 0 &&
      Number.isFinite(livePrice) &&
      livePrice > 0
    ) {
      const last = candles[candles.length - 1];
      candleSeriesRef.current.update({
        time: last.time as UTCTimestamp,
        open: last.open,
        high: Math.max(last.high, livePrice),
        low: Math.min(last.low, livePrice),
        close: livePrice,
      });
    }
  }, [livePrice, isOpen, candles]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label={`${symbol} Trade Details Modal`}
      data-testid="phase26-trade-details-modal"
      data-trade-id={tradeId}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-[92vw] max-w-[1440px] max-h-[90vh] flex flex-col rounded-2xl bg-[#090e1a] border border-cyan-500/30 shadow-2xl overflow-hidden text-slate-100 font-mono">
        {/* Modal Header + Prev/Next Position Navigation */}
        <div className="px-5 py-3.5 bg-[#0d1424] border-b border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 flex-wrap">
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-lg font-bold text-white">{symbol}</span>
                <span className="text-xs text-slate-400">
                  {trade.companyName}
                </span>
                <span
                  className={`px-2 py-0.5 rounded text-[10px] font-bold border ${trade.side === "LONG"
                    ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                    : "bg-rose-500/15 text-rose-300 border-rose-500/30"
                    }`}
                >
                  {trade.side}
                </span>
                <span
                  className={`px-2 py-0.5 rounded text-[10px] font-bold border ${isOpen
                    ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/40"
                    : "bg-slate-800 text-slate-300 border-slate-700"
                    }`}
                >
                  {isOpen ? "OPEN" : "CLOSED"}
                </span>
                <span
                  className={`px-2 py-0.5 rounded text-[10px] font-bold border ${freshnessStatus === "LIVE"
                    ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                    : freshnessStatus === "STALE"
                      ? "bg-amber-500/15 text-amber-300 border-amber-500/30"
                      : "bg-rose-500/15 text-rose-300 border-rose-500/40"
                    }`}
                  data-testid="phase26-modal-freshness"
                >
                  {freshnessStatus}
                </span>
              </div>
              <div className="text-[11px] text-slate-400 mt-0.5">
                Trade ID: <span className="text-cyan-300">{tradeId}</span> · Strategy:{" "}
                <span className="text-slate-200">{trade.strategy}</span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {allTrades.length > 1 && (
              <div className="flex items-center gap-1.5 mr-2">
                <button
                  type="button"
                  onClick={handlePrev}
                  data-testid="phase26-modal-prev-btn"
                  className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs text-slate-200 flex items-center gap-1 cursor-pointer"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  <span>Prev</span>
                </button>
                <span className="text-[11px] text-slate-400 px-1">
                  {currentIndex >= 0 ? currentIndex + 1 : 1} / {allTrades.length}
                </span>
                <button
                  type="button"
                  onClick={handleNext}
                  data-testid="phase26-modal-next-btn"
                  className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs text-slate-200 flex items-center gap-1 cursor-pointer"
                >
                  <span>Next</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={onClose}
              data-testid="phase26-modal-close-btn"
              aria-label="Close trade details modal"
              className="p-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Modal Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Top KPI Row */}
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3">
            <div className="p-3 rounded-xl bg-[#0d1424] border border-slate-800">
              <div className="text-[10px] text-slate-400 uppercase">
                Entry Price
              </div>
              <div className="text-sm font-bold text-slate-100 mt-1">
                {fmtInr(origEntry)}
              </div>
              <div className="text-[10px] text-cyan-300">
                Avg: {fmtInr(avgEntry)}
              </div>
            </div>

            <div className="p-3 rounded-xl bg-[#0d1424] border border-slate-800">
              <div className="text-[10px] text-slate-400 uppercase">
                {isOpen ? "Live Market Price" : "Exit Price"}
              </div>
              <div
                className={`text-sm font-bold mt-1 flex items-center gap-1 ${priceTickDirection === "UP"
                  ? "text-emerald-300"
                  : priceTickDirection === "DOWN"
                    ? "text-rose-300"
                    : "text-white"
                  }`}
              >
                <span>{fmtInr(livePrice)}</span>
                {isOpen && priceTickDirection === "UP" && (
                  <span className="text-[10px] text-emerald-400">▲</span>
                )}
                {isOpen && priceTickDirection === "DOWN" && (
                  <span className="text-[10px] text-rose-400">▼</span>
                )}
              </div>
              <div className="text-[10px] text-slate-500">
                Qty: {qty} shares
              </div>
            </div>

            <div className="p-3 rounded-xl bg-[#0d1424] border border-slate-800">
              <div className="text-[10px] text-slate-400 uppercase">
                Invested Capital
              </div>
              <div className="text-sm font-bold text-slate-100 mt-1">
                {fmtInr(invested)}
              </div>
              <div className="text-[10px] text-slate-500">
                Mkt Val: {fmtInr(marketVal)}
              </div>
            </div>

            <div className="p-3 rounded-xl bg-[#0d1424] border border-slate-800">
              <div className="text-[10px] text-slate-400 uppercase">
                {isOpen ? "Live Unrealized P&L" : "Realized P&L"}
              </div>
              <div
                className={`text-sm font-bold mt-1 ${pnlInr > 0
                  ? "text-emerald-400"
                  : pnlInr < 0
                    ? "text-rose-400"
                    : "text-slate-200"
                  }`}
              >
                {fmtSignedInr(pnlInr)}
              </div>
              <div
                className={`text-[10px] ${pnlPct > 0
                  ? "text-emerald-400"
                  : pnlPct < 0
                    ? "text-rose-400"
                    : "text-slate-400"
                  }`}
              >
                {fmtSignedPct(pnlPct)}
              </div>
            </div>

            <div className="p-3 rounded-xl bg-[#0d1424] border border-slate-800">
              <div className="text-[10px] text-slate-400 uppercase">
                Stop Loss / Target
              </div>
              <div className="text-xs font-bold mt-1 space-y-0.5">
                <div className="text-rose-300">SL: {fmtInr(trade.stopLossPrice)}</div>
                <div className="text-emerald-300">TP: {fmtInr(trade.targetPrice)}</div>
              </div>
            </div>

            <div className="p-3 rounded-xl bg-[#0d1424] border border-slate-800">
              <div className="text-[10px] text-slate-400 uppercase">
                Risk &amp; R:R
              </div>
              <div className="text-sm font-bold text-amber-300 mt-1">
                {fmtInr(riskAmount)}
              </div>
              <div className="text-[10px] text-cyan-300">
                R:R 1:{rrRatio.toFixed(2)}
              </div>
            </div>
          </div>

          {/* Interactive Candlestick Chart Section */}
          <div className="p-4 rounded-xl bg-[#060b16] border border-slate-800 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold text-slate-200 uppercase tracking-wider">
                  {symbol} Candlestick Chart ({timeframe}) · {trade.side}
                </span>
                <button
                  type="button"
                  onClick={() => void loadCandles(symbol, timeframe)}
                  disabled={chartLoading}
                  className="px-2 py-0.5 rounded bg-slate-900 hover:bg-slate-800 border border-slate-700 text-[10px] text-slate-300 flex items-center gap-1 cursor-pointer"
                >
                  <RefreshCw
                    className={`w-3 h-3 ${chartLoading ? "animate-spin" : ""}`}
                  />
                  <span>Sync Candles</span>
                </button>
              </div>

              <div className="flex items-center gap-1">
                {TIMEFRAMES.map((tf) => (
                  <button
                    key={tf}
                    type="button"
                    onClick={() => setTimeframe(tf)}
                    data-testid={`phase26-tf-${tf}`}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer ${timeframe === tf
                      ? "bg-cyan-500/20 text-cyan-300 border-cyan-500/40"
                      : "bg-slate-900 text-slate-400 border-slate-800 hover:text-slate-200"
                      }`}
                  >
                    {tf}
                  </button>
                ))}
              </div>
            </div>

            {chartError && (
              <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-200 text-xs">
                {chartError}
              </div>
            )}

            <div className="relative min-h-[340px]">
              {chartLoading && candles.length === 0 && (
                <div className="absolute inset-0 flex items-center justify-center text-xs text-slate-400">
                  Loading live {symbol} ({timeframe}) candles...
                </div>
              )}
              <div ref={chartContainerRef} className="w-full h-[340px]" />
            </div>

            <div className="flex flex-wrap items-center gap-4 text-[10px] text-slate-400">
              <span className="text-cyan-300">--- Entry: {fmtInr(origEntry)}</span>
              <span className="text-amber-300">--- {isOpen ? "Live" : "Exit"}: {fmtInr(livePrice)}</span>
              <span className="text-rose-300">--- Stop Loss: {fmtInr(trade.stopLossPrice)}</span>
              <span className="text-emerald-300">--- Take Profit: {fmtInr(trade.targetPrice)}</span>
            </div>
          </div>

          {/* Lower Detail Grid: Consolidation / Execution Audit + Actions */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="p-4 rounded-xl bg-[#0d1424] border border-slate-800 space-y-2 text-xs">
              <div className="text-[10px] text-cyan-300 uppercase font-bold">
                Execution &amp; Pattern Metadata
              </div>
              <div className="grid grid-cols-2 gap-2 text-[11px]">
                <div>
                  <span className="text-slate-400">Original Entry:</span>{" "}
                  <strong className="text-slate-100">{fmtInr(origEntry)}</strong>
                </div>
                <div>
                  <span className="text-slate-400">Average Entry:</span>{" "}
                  <strong className="text-cyan-300">{fmtInr(avgEntry)}</strong>
                </div>
                <div>
                  <span className="text-slate-400">Entry Timestamp:</span>{" "}
                  <strong className="text-slate-200">
                    {fmtDateTime(trade.openedAtIso)}
                  </strong>
                </div>
                <div>
                  <span className="text-slate-400">
                    {isOpen ? "Last Price Update:" : "Closed Timestamp:"}
                  </span>{" "}
                  <strong className="text-slate-200">
                    {fmtDateTime(
                      isOpen
                        ? (trade as Phase15EnrichedOpenPosition).lastUpdatedIso
                        : (trade as Phase15ClosedTradeJournalRecord).closedAtIso
                    )}
                  </strong>
                </div>
                {trade.consolidationLow != null &&
                  trade.consolidationHigh != null && (
                    <div>
                      <span className="text-slate-400">Consolidation Zone:</span>{" "}
                      <strong className="text-cyan-300">
                        {fmtInr(trade.consolidationLow)} –{" "}
                        {fmtInr(trade.consolidationHigh)}
                      </strong>
                    </div>
                  )}
                {trade.breakoutTriggerPrice != null && (
                  <div>
                    <span className="text-slate-400">Breakout Trigger:</span>{" "}
                    <strong className="text-amber-300">
                      {fmtInr(trade.breakoutTriggerPrice)}
                    </strong>
                  </div>
                )}
                {trade.entryPriceSource && (
                  <div className="col-span-2">
                    <span className="text-slate-400">Entry Price Source:</span>{" "}
                    <strong className="text-slate-200">
                      {trade.entryPriceSource}
                    </strong>
                  </div>
                )}
                {!isOpen && (
                  <div className="col-span-2">
                    <span className="text-slate-400">Exit Reason:</span>{" "}
                    <strong className="text-slate-100">
                      {(trade as Phase15ClosedTradeJournalRecord)
                        .canonicalExitReasonLabel ??
                        (trade as Phase15ClosedTradeJournalRecord).exitReason}
                    </strong>
                  </div>
                )}
              </div>
            </div>

            {isOpen && (
              <div className="p-4 rounded-xl bg-[#0d1424] border border-slate-800 space-y-2.5 text-xs">
                <div className="text-[10px] text-cyan-300 uppercase font-bold">
                  Position Controls (Paper Only)
                </div>
                {onAveragePosition && (
                  <button
                    type="button"
                    disabled={
                      actionLoading ||
                      !(trade as Phase15EnrichedOpenPosition).canAverage
                    }
                    onClick={() =>
                      onAveragePosition(trade as Phase15EnrichedOpenPosition)
                    }
                    className="w-full py-2 px-3 rounded-xl text-xs font-bold bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-200 border border-cyan-500/40 flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    <PlusCircle className="w-3.5 h-3.5" />
                    <span>
                      AVERAGE / ADD{" "}
                      {fmtInr(PHASE22_OPTIONAL_AVERAGING_CAPITAL_INR)}
                    </span>
                  </button>
                )}
                {(trade as Phase15EnrichedOpenPosition).averagingBlockReason && (
                  <div className="text-[10px] text-amber-300">
                    Averaging Unavailable:{" "}
                    {(trade as Phase15EnrichedOpenPosition).averagingBlockReason}
                  </div>
                )}
                {onClosePosition && (
                  <button
                    type="button"
                    disabled={actionLoading}
                    onClick={() =>
                      onClosePosition(trade as Phase15EnrichedOpenPosition)
                    }
                    className="w-full py-2 px-3 rounded-xl text-xs font-bold bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-40"
                  >
                    <XCircle className="w-3.5 h-3.5" />
                    <span>Close Position Manually</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
