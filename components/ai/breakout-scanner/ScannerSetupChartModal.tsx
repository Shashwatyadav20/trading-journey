"use client";

import React, { useEffect, useMemo, useState } from "react";
import { X, Loader2, BarChart3, Layers, FileText } from "lucide-react";
import type {
  BreakoutRetestLifecycleRecord,
  Phase20EvaluatedStockPatternRecord,
  Phase20OhlcvCandle,
} from "../../../lib/ai/aiStockPatternPhase20Types";
import type { AiStocksMainTabId } from "../../../lib/ai/aiStocksPageHelpers";
import {
  alignTrendlineToVisibleCandles,
  buildScannerChartOverlays,
  computeNonOverlappingLabelPositions,
  selectChartDisplayCandles,
} from "../../../lib/ai/scannerChartOverlayHelpers";

interface ScannerSetupChartModalProps {
  symbol: string | null;
  activeTab: AiStocksMainTabId;
  evaluatedRecord?: Phase20EvaluatedStockPatternRecord | null;
  retestRecord?: BreakoutRetestLifecycleRecord | null;
  onClose: () => void;
  onOpenResearchDrawer?: (symbol: string) => void;
}

function fmtPrice(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "—";
  return `₹${val.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function fmtTime(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  return new Date(ms).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

export function ScannerSetupChartModal({
  symbol,
  activeTab,
  evaluatedRecord,
  retestRecord,
  onClose,
  onOpenResearchDrawer,
}: ScannerSetupChartModalProps) {
  const [candles, setCandles] = useState<Phase20OhlcvCandle[]>([]);
  const [fetchedEval, setFetchedEval] =
    useState<Phase20EvaluatedStockPatternRecord | null>(null);
  const [fetchedRetest, setFetchedRetest] =
    useState<BreakoutRetestLifecycleRecord | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const [showTrendlines, setShowTrendlines] = useState(true);
  const [showBoxesAndSr, setShowBoxesAndSr] = useState(true);
  const [showRetestZone, setShowRetestZone] = useState(true);
  const [showSlTp, setShowSlTp] = useState(true);
  const [viewMode, setViewMode] = useState<"full" | "focused">("full");

  useEffect(() => {
    if (!symbol) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setHoverIdx(null);

    const fallbackCandles = evaluatedRecord?.chartMarkings?.candles ?? [];
    if (fallbackCandles.length > 0) {
      setCandles(fallbackCandles);
    }

    (async () => {
      try {
        const { authenticatedFetch } = await import(
          "../../../lib/auth/authenticatedFetch"
        );
        const res = await authenticatedFetch(
          `/api/ai/pattern-scanner?chartSymbol=${encodeURIComponent(symbol)}`
        );
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const json = (await res.json()) as {
          ok?: boolean;
          candles?: Phase20OhlcvCandle[];
          evaluatedRecord?: Phase20EvaluatedStockPatternRecord | null;
          retestRecord?: BreakoutRetestLifecycleRecord | null;
        };
        if (cancelled) return;
        if (Array.isArray(json.candles) && json.candles.length > 0) {
          setCandles(json.candles);
        }
        setFetchedEval(json.evaluatedRecord ?? null);
        setFetchedRetest(json.retestRecord ?? null);
      } catch (err) {
        if (cancelled) return;
        if (fallbackCandles.length === 0) {
          setError(
            err instanceof Error ? err.message : "Failed to load chart candles"
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [symbol, evaluatedRecord]);

  const effectiveEval = fetchedEval ?? evaluatedRecord ?? null;
  const effectiveRetest = fetchedRetest ?? retestRecord ?? null;
  const displayCandles = useMemo(
    () =>
      selectChartDisplayCandles({
        candles,
        viewMode,
        evaluatedRecord: effectiveEval,
        retestRecord: effectiveRetest,
        activeTab,
      }),
    [candles, viewMode, effectiveEval, effectiveRetest, activeTab]
  );

  const overlays = useMemo(
    () =>
      buildScannerChartOverlays({
        candles: displayCandles,
        evaluatedRecord: effectiveEval,
        retestRecord: effectiveRetest,
        activeTab,
      }),
    [displayCandles, effectiveEval, effectiveRetest, activeTab]
  );

  if (!symbol) return null;

  const livePrice =
    effectiveEval?.ltp ??
    effectiveEval?.currentPrice ??
    effectiveRetest?.currentLtp ??
    displayCandles[displayCandles.length - 1]?.close ??
    null;

  const fund =
    effectiveEval?.fundamentalRangeBox?.fundamentals ??
    effectiveEval?.fundamentals ??
    null;

  // Chart layout constants
  const W = 880;
  const H = 390;
  const PAD_L = 16;
  const PAD_R = 76;
  const PAD_T = 18;
  const PRICE_H = 265;
  const VOL_TOP = 295;
  const VOL_H = 72;
  const plotW = W - PAD_L - PAD_R;

  const minMax = (() => {
    let minP = Infinity;
    let maxP = -Infinity;
    let maxV = 0;
    for (const c of displayCandles) {
      if (c.low < minP) minP = c.low;
      if (c.high > maxP) maxP = c.high;
      if ((c.volume || 0) > maxV) maxV = c.volume || 0;
    }
    for (const l of overlays.horizontalLines) {
      if (l.price < minP) minP = l.price;
      if (l.price > maxP) maxP = l.price;
    }
    for (const b of overlays.boxes) {
      if (b.lowPrice < minP) minP = b.lowPrice;
      if (b.highPrice > maxP) maxP = b.highPrice;
    }
    for (const t of overlays.trendlines) {
      minP = Math.min(minP, t.startPrice, t.endPrice);
      maxP = Math.max(maxP, t.startPrice, t.endPrice);
    }
    if (!Number.isFinite(minP) || !Number.isFinite(maxP) || maxP <= minP) {
      minP = 90;
      maxP = 110;
    }
    const pad = (maxP - minP) * 0.08 || 1;
    return { minP: minP - pad, maxP: maxP + pad, maxV: Math.max(1, maxV) };
  })();

  const n = Math.max(1, displayCandles.length);
  const xAt = (idx: number) => PAD_L + ((idx + 0.5) / n) * plotW;
  const yAt = (price: number) =>
    PAD_T +
    ((minMax.maxP - price) / Math.max(0.0001, minMax.maxP - minMax.minP)) *
      PRICE_H;

  const findNearestIdx = (iso: string): number => {
    if (displayCandles.length === 0) return 0;
    const target = Date.parse(iso);
    if (!Number.isFinite(target)) return 0;
    let bestIdx = 0;
    let bestDiff = Infinity;
    for (let i = 0; i < displayCandles.length; i++) {
      const diff = Math.abs(Date.parse(displayCandles[i].timestampIso) - target);
      if (diff < bestDiff) {
        bestDiff = diff;
        bestIdx = i;
      }
    }
    return bestIdx;
  };

  const hoveredCandle =
    hoverIdx !== null && displayCandles[hoverIdx]
      ? displayCandles[hoverIdx]
      : displayCandles[displayCandles.length - 1] ?? null;

  const candleWidth = Math.max(2, Math.min(10, (plotW / n) * 0.68));

  return (
    <div
      data-testid="scanner-setup-chart-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-3 sm:p-6"
      onClick={onClose}
    >
      <div
        className="w-full max-w-5xl rounded-2xl bg-[#0b1120] border border-slate-700/80 shadow-2xl overflow-hidden text-slate-100"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <header className="px-5 py-3.5 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 flex-wrap">
            <div className="w-8 h-8 rounded-lg bg-cyan-500/15 border border-cyan-500/30 flex items-center justify-center">
              <BarChart3 className="w-4 h-4 text-cyan-300" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-base font-bold text-white">{symbol}</h2>
                <span className="text-xs font-mono font-semibold px-2 py-0.5 rounded bg-slate-800 text-cyan-300 border border-slate-700">
                  {fmtPrice(livePrice)}
                </span>
                {fund?.peRatio !== null && fund?.peRatio !== undefined && (
                  <span className="text-[11px] px-2 py-0.5 rounded bg-indigo-500/15 text-indigo-300 border border-indigo-500/30">
                    P/E {fund.peRatio.toFixed(1)}
                    {fund.earningsGrowthPct !== null
                      ? ` · Growth ${fund.earningsGrowthPct >= 0 ? "+" : ""}${fund.earningsGrowthPct.toFixed(1)}%`
                      : ""}
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-400">
                {effectiveEval?.companyName ?? symbol} · Annotated 4H Pattern Chart
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {onOpenResearchDrawer && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenResearchDrawer(symbol);
                }}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <FileText className="w-3.5 h-3.5 text-cyan-300" />
                <span>Research Brief</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close chart modal"
              className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Legend Toggles + OHLCV Crosshair Readout */}
        <div className="px-5 py-2.5 border-b border-slate-800/80 bg-[#0d1426] flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-slate-400 inline-flex items-center gap-1 mr-1">
              <Layers className="w-3.5 h-3.5" />
              Overlays:
            </span>
            <button
              type="button"
              onClick={() => setShowTrendlines((v) => !v)}
              className={`px-2 py-0.5 rounded border cursor-pointer ${
                showTrendlines
                  ? "bg-teal-500/20 text-teal-200 border-teal-500/40"
                  : "bg-slate-900 text-slate-500 border-slate-800"
              }`}
            >
              Trendline
            </button>
            <button
              type="button"
              onClick={() => setShowBoxesAndSr((v) => !v)}
              className={`px-2 py-0.5 rounded border cursor-pointer ${
                showBoxesAndSr
                  ? "bg-blue-500/20 text-blue-200 border-blue-500/40"
                  : "bg-slate-900 text-slate-500 border-slate-800"
              }`}
            >
              S&amp;R / Box
            </button>
            <button
              type="button"
              onClick={() => setShowRetestZone((v) => !v)}
              className={`px-2 py-0.5 rounded border cursor-pointer ${
                showRetestZone
                  ? "bg-amber-500/20 text-amber-200 border-amber-500/40"
                  : "bg-slate-900 text-slate-500 border-slate-800"
              }`}
            >
              Retest Zone
            </button>
            <button
              type="button"
              onClick={() => setShowSlTp((v) => !v)}
              className={`px-2 py-0.5 rounded border cursor-pointer ${
                showSlTp
                  ? "bg-rose-500/20 text-rose-200 border-rose-500/40"
                  : "bg-slate-900 text-slate-500 border-slate-800"
              }`}
            >
              SL / Target
            </button>
            <div className="inline-flex items-center rounded border border-slate-700/80 overflow-hidden ml-1">
              <button
                type="button"
                data-testid="chart-view-mode-full"
                onClick={() => setViewMode("full")}
                className={`px-2 py-0.5 cursor-pointer ${
                  viewMode === "full"
                    ? "bg-cyan-500/20 text-cyan-200 font-semibold"
                    : "bg-slate-900 text-slate-400 hover:text-slate-200"
                }`}
              >
                Full History
              </button>
              <button
                type="button"
                data-testid="chart-view-mode-focused"
                onClick={() => setViewMode("focused")}
                className={`px-2 py-0.5 border-l border-slate-700/80 cursor-pointer ${
                  viewMode === "focused"
                    ? "bg-cyan-500/20 text-cyan-200 font-semibold"
                    : "bg-slate-900 text-slate-400 hover:text-slate-200"
                }`}
              >
                Focused Setup Window
              </button>
            </div>
          </div>

          {hoveredCandle && (
            <div className="font-mono text-slate-300 flex items-center gap-2.5 flex-wrap">
              <span className="text-slate-400">
                {fmtTime(hoveredCandle.timestampIso)}
              </span>
              <span>O {hoveredCandle.open.toFixed(2)}</span>
              <span>H {hoveredCandle.high.toFixed(2)}</span>
              <span>L {hoveredCandle.low.toFixed(2)}</span>
              <span className="text-white font-semibold">
                C {hoveredCandle.close.toFixed(2)}
              </span>
              <span className="text-slate-400">
                Vol {(hoveredCandle.volume || 0).toLocaleString("en-IN")}
              </span>
            </div>
          )}
        </div>

        {/* SVG Chart */}
        <div className="p-4 bg-[#090f1d] relative">
          {loading && displayCandles.length === 0 ? (
            <div className="h-[360px] flex items-center justify-center text-slate-400 text-xs gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-cyan-400" />
              <span>Loading 4H candlestick history...</span>
            </div>
          ) : error && displayCandles.length === 0 ? (
            <div className="h-[360px] flex items-center justify-center text-rose-300 text-xs">
              {error}
            </div>
          ) : displayCandles.length === 0 ? (
            <div className="h-[360px] flex items-center justify-center text-slate-400 text-xs">
              No historical candles available for {symbol}.
            </div>
          ) : (
            <svg
              viewBox={`0 0 ${W} ${H}`}
              className="w-full h-auto select-none"
              onMouseLeave={() => setHoverIdx(null)}
            >
              {/* Grid lines */}
              {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
                const p =
                  minMax.minP + (minMax.maxP - minMax.minP) * (1 - frac);
                const y = PAD_T + frac * PRICE_H;
                return (
                  <g key={frac}>
                    <line
                      x1={PAD_L}
                      y1={y}
                      x2={W - PAD_R}
                      y2={y}
                      stroke="#1e293b"
                      strokeDasharray="3 3"
                    />
                    <text
                      x={W - PAD_R + 6}
                      y={y + 3}
                      fill="#94a3b8"
                      fontSize="10"
                      fontFamily="monospace"
                    >
                      {p.toFixed(1)}
                    </text>
                  </g>
                );
              })}

              {/* Shaded Boxes (Consolidation / Retest Zone / Range Box / Impulse) */}
              {overlays.boxes.map((box) => {
                if (box.tone === "RETEST_ZONE" && !showRetestZone) return null;
                if (box.tone !== "RETEST_ZONE" && !showBoxesAndSr) return null;
                const x1 = Math.max(
                  PAD_L,
                  xAt(findNearestIdx(box.startTimestampIso)) - candleWidth / 2
                );
                const x2 = Math.min(
                  W - PAD_R,
                  xAt(findNearestIdx(box.endTimestampIso)) + candleWidth / 2
                );
                const yTop = yAt(box.highPrice);
                const yBot = yAt(box.lowPrice);
                const fill =
                  box.tone === "RETEST_ZONE"
                    ? "rgba(245, 158, 11, 0.14)"
                    : box.tone === "IMPULSE"
                    ? "rgba(16, 185, 129, 0.13)"
                    : box.tone === "RANGE_BOX"
                    ? "rgba(99, 102, 241, 0.13)"
                    : "rgba(59, 130, 246, 0.13)";
                const stroke =
                  box.tone === "RETEST_ZONE"
                    ? "#f59e0b"
                    : box.tone === "IMPULSE"
                    ? "#10b981"
                    : box.tone === "RANGE_BOX"
                    ? "#818cf8"
                    : "#60a5fa";
                return (
                  <g key={box.id}>
                    <rect
                      x={x1}
                      y={Math.min(yTop, yBot)}
                      width={Math.max(4, x2 - x1)}
                      height={Math.max(2, Math.abs(yBot - yTop))}
                      fill={fill}
                      stroke={stroke}
                      strokeWidth="1"
                      strokeDasharray="4 3"
                    />
                  </g>
                );
              })}

              {/* Horizontal S/R, Breakout, SL, TP, Live lines */}
              {(() => {
                const visibleLines = overlays.horizontalLines.filter((line) => {
                  if (
                    (line.kind === "STOP_LOSS" || line.kind === "TARGET") &&
                    !showSlTp
                  ) {
                    return false;
                  }
                  if (
                    (line.kind === "RESISTANCE" ||
                      line.kind === "SUPPORT" ||
                      line.kind === "IMPULSE_START") &&
                    !showBoxesAndSr
                  ) {
                    return false;
                  }
                  if (
                    line.kind === "BREAKOUT" &&
                    !showRetestZone &&
                    !showBoxesAndSr
                  ) {
                    return false;
                  }
                  return true;
                });

                const labelYById = computeNonOverlappingLabelPositions(
                  visibleLines.map((l) => ({ id: l.id, rawY: yAt(l.price) })),
                  PAD_T + 10,
                  PAD_T + PRICE_H - 6,
                  15
                );

                return visibleLines.map((line) => {
                  const rawY = yAt(line.price);
                  const labelY = labelYById[line.id] ?? rawY;
                  const color =
                    line.kind === "STOP_LOSS"
                      ? "#f43f5e"
                      : line.kind === "TARGET"
                      ? "#10b981"
                      : line.kind === "LIVE"
                      ? "#22d3ee"
                      : line.kind === "BREAKOUT"
                      ? "#f59e0b"
                      : line.kind === "RESISTANCE"
                      ? "#38bdf8"
                      : "#818cf8";
                  const labelText = `${line.label}: ${line.price.toFixed(2)}`;
                  const pillW = Math.max(78, labelText.length * 5.8 + 12);
                  return (
                    <g key={line.id}>
                      <line
                        x1={PAD_L}
                        y1={rawY}
                        x2={W - PAD_R}
                        y2={rawY}
                        stroke={color}
                        strokeWidth={line.kind === "LIVE" ? 1.5 : 1.2}
                        strokeDasharray={line.kind === "LIVE" ? "2 2" : "5 4"}
                      />
                      {Math.abs(labelY - rawY) > 4 && (
                        <line
                          x1={PAD_L + 4}
                          y1={rawY}
                          x2={PAD_L + 8}
                          y2={labelY}
                          stroke={color}
                          strokeWidth="1"
                          strokeOpacity="0.65"
                        />
                      )}
                      <rect
                        x={PAD_L + 4}
                        y={labelY - 7}
                        width={pillW}
                        height={14}
                        rx="3"
                        fill="rgba(9, 15, 29, 0.9)"
                        stroke={color}
                        strokeOpacity="0.45"
                        strokeWidth="0.8"
                      />
                      <text
                        x={PAD_L + 10}
                        y={labelY + 3.2}
                        fill={color}
                        fontSize="9.5"
                        fontWeight="600"
                      >
                        {labelText}
                      </text>
                    </g>
                  );
                });
              })()}

              {/* Candlesticks + Volume Bars */}
              {displayCandles.map((c, idx) => {
                const x = xAt(idx);
                const isGreen = c.close >= c.open;
                const color = isGreen ? "#22c55e" : "#ef4444";
                const yHigh = yAt(c.high);
                const yLow = yAt(c.low);
                const yOpen = yAt(c.open);
                const yClose = yAt(c.close);
                const bodyTop = Math.min(yOpen, yClose);
                const bodyH = Math.max(1.5, Math.abs(yClose - yOpen));
                const volH = ((c.volume || 0) / minMax.maxV) * VOL_H;

                return (
                  <g
                    key={`${c.timestampIso}-${idx}`}
                    onMouseEnter={() => setHoverIdx(idx)}
                  >
                    <line
                      x1={x}
                      y1={yHigh}
                      x2={x}
                      y2={yLow}
                      stroke={color}
                      strokeWidth="1.2"
                    />
                    <rect
                      x={x - candleWidth / 2}
                      y={bodyTop}
                      width={candleWidth}
                      height={bodyH}
                      fill={color}
                    />
                    <rect
                      x={x - candleWidth / 2}
                      y={VOL_TOP + (VOL_H - volH)}
                      width={candleWidth}
                      height={Math.max(1, volH)}
                      fill={
                        isGreen
                          ? "rgba(34, 197, 94, 0.45)"
                          : "rgba(239, 68, 68, 0.45)"
                      }
                    />
                    {/* Invisible hover column */}
                    <rect
                      x={x - plotW / n / 2}
                      y={PAD_T}
                      width={plotW / n}
                      height={H - PAD_T}
                      fill="transparent"
                    />
                  </g>
                );
              })}

              {/* Diagonal Descending Trendlines + Touchpoints */}
              {showTrendlines &&
                overlays.trendlines.map((tl) => {
                  const aligned = alignTrendlineToVisibleCandles(
                    displayCandles,
                    tl
                  );
                  const x1 = xAt(aligned.startIdx);
                  const y1 = yAt(aligned.startPrice);
                  const x2 = xAt(aligned.endIdx);
                  const y2 = yAt(aligned.endPrice);
                  return (
                    <g key={tl.id}>
                      <line
                        x1={x1}
                        y1={y1}
                        x2={x2}
                        y2={y2}
                        stroke="#2dd4bf"
                        strokeWidth="2"
                      />
                      {aligned.alignedTouchpoints.map((tp, tIdx) => (
                        <circle
                          key={`${tl.id}-tp-${tIdx}`}
                          cx={xAt(tp.idx)}
                          cy={yAt(tp.price)}
                          r="4"
                          fill="#14b8a6"
                          stroke="#042f2e"
                          strokeWidth="1.5"
                        />
                      ))}
                    </g>
                  );
                })}

              {/* Crosshair */}
              {hoverIdx !== null && displayCandles[hoverIdx] && (
                <line
                  x1={xAt(hoverIdx)}
                  y1={PAD_T}
                  x2={xAt(hoverIdx)}
                  y2={VOL_TOP + VOL_H}
                  stroke="#64748b"
                  strokeWidth="1"
                  strokeDasharray="3 3"
                />
              )}
            </svg>
          )}
        </div>
      </div>
    </div>
  );
}

