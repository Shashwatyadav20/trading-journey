"use client";

import React, { useCallback, useEffect, useState } from "react";
import { RefreshCw, ShieldCheck, Sliders, TrendingUp, TrendingDown } from "lucide-react";
import {
  DEFAULT_FO_ORDER_BLOCK_CONFIG,
  type FOOrderBlockConfig,
  type FOOrderBlockEvaluationResult,
  type FOOrderBlockSymbol,
} from "@/lib/indian/foOrderBlockEngine";

const SYMBOLS: FOOrderBlockSymbol[] = ["NIFTY", "BANKNIFTY", "SENSEX"];

export default function FOOrderBlockEmaView() {
  const [symbol, setSymbol] = useState<FOOrderBlockSymbol>("NIFTY");
  const [config, setConfig] = useState<FOOrderBlockConfig>(
    DEFAULT_FO_ORDER_BLOCK_CONFIG
  );
  const [evaluation, setEvaluation] =
    useState<FOOrderBlockEvaluationResult | null>(null);
  const [candleCounts, setCandleCounts] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const runScan = useCallback(
    async (targetSym: FOOrderBlockSymbol, targetCfg: FOOrderBlockConfig) => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch("/api/indian/fo/order-block", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ symbol: targetSym, config: targetCfg }),
        });
        const json = await res.json();
        if (!res.ok || !json.ok || !json.evaluation) {
          throw new Error(json.error ?? "Failed to evaluate F&O Order Blocks");
        }
        setEvaluation(json.evaluation as FOOrderBlockEvaluationResult);
        setCandleCounts(json.candleCounts ?? {});
      } catch (err: unknown) {
        setError(
          err instanceof Error
            ? err.message
            : "Failed to evaluate F&O Order Blocks"
        );
      } finally {
        setLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    void runScan(symbol, config);
    // Initial load & symbol switch; parameter edits apply on button click
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol]);

  const updateNum = (key: keyof FOOrderBlockConfig, raw: string) => {
    const v = Number(raw);
    if (!Number.isFinite(v)) return;
    setConfig((prev) => ({ ...prev, [key]: v }));
  };

  const updateBool = (
    key: "use15m" | "use1H" | "use4H" | "onlyTrendAligned" | "requireRejectionCandle",
    checked: boolean
  ) => {
    setConfig((prev) => {
      const next = { ...prev, [key]: checked };
      const timeframes: ("15m" | "1H" | "4H")[] = [];
      if (next.use15m) timeframes.push("15m");
      if (next.use1H) timeframes.push("1H");
      if (next.use4H) timeframes.push("4H");
      return { ...next, timeframes };
    });
  };

  return (
    <div className="space-y-4">
      {/* Header & Symbol Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-2xl bg-[#0d1322]/95 border border-slate-800/80">
        <div>
          <h3 className="text-sm font-bold text-slate-100 flex items-center gap-2">
            <span>15m / 1H / 4H Order Block + EMA 20 F&amp;O Spot Strategy</span>
            <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 text-[10px]">
              REAL SPOT · ZERO MOCK · PAPER ONLY
            </span>
          </h3>
          <p className="text-[11px] text-slate-400 mt-0.5">
            Closed candles only · No 5m/LTF · No volume filter · Entry {config.noEntryBeforeHHMM}–{config.noEntryHHMM} IST · Square off {config.exitAllHHMM} IST · BE @{config.breakevenAtRR}R
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {SYMBOLS.map((sym) => (
            <button
              key={sym}
              type="button"
              onClick={() => setSymbol(sym)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold border cursor-pointer transition-colors ${
                symbol === sym
                  ? "bg-violet-600/30 text-violet-200 border-violet-500/60"
                  : "bg-slate-900 text-slate-400 border-slate-800 hover:text-slate-100"
              }`}
            >
              {sym}
            </button>
          ))}
          <button
            type="button"
            disabled={loading}
            onClick={() => void runScan(symbol, config)}
            className="px-3 py-1.5 rounded-xl bg-cyan-600/20 hover:bg-cyan-600/30 text-cyan-200 border border-cyan-500/40 text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            <span>Apply &amp; Run</span>
          </button>
        </div>
      </div>

      {/* Configurable Strategy Parameters */}
      <div className="p-4 rounded-2xl bg-[#0d1322]/90 border border-slate-800/80 space-y-3">
        <div className="text-xs font-bold text-slate-300 flex items-center gap-1.5">
          <Sliders className="w-3.5 h-3.5 text-cyan-400" />
          <span>Strategy &amp; Backtest Parameters</span>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2.5 text-[11px]">
          <label className="space-y-1">
            <span className="text-slate-400 block">ATR Period</span>
            <input
              type="number"
              value={config.atrPeriod}
              onChange={(e) => updateNum("atrPeriod", e.target.value)}
              className="w-full px-2 py-1 rounded-lg bg-slate-900 border border-slate-800 text-slate-100"
            />
          </label>
          <label className="space-y-1">
            <span className="text-slate-400 block">EMA Period</span>
            <input
              type="number"
              value={config.emaPeriod}
              onChange={(e) => updateNum("emaPeriod", e.target.value)}
              className="w-full px-2 py-1 rounded-lg bg-slate-900 border border-slate-800 text-slate-100"
            />
          </label>
          <label className="space-y-1">
            <span className="text-slate-400 block">Impulse ATR Mult</span>
            <input
              type="number"
              step="0.1"
              value={config.impulseAtrMultiplier}
              onChange={(e) => updateNum("impulseAtrMultiplier", e.target.value)}
              className="w-full px-2 py-1 rounded-lg bg-slate-900 border border-slate-800 text-slate-100"
            />
          </label>
          <label className="space-y-1">
            <span className="text-slate-400 block">Min Body/Range</span>
            <input
              type="number"
              step="0.05"
              value={config.minBodyToRange}
              onChange={(e) => updateNum("minBodyToRange", e.target.value)}
              className="w-full px-2 py-1 rounded-lg bg-slate-900 border border-slate-800 text-slate-100"
            />
          </label>
          <label className="space-y-1">
            <span className="text-slate-400 block">Extend Bars</span>
            <input
              type="number"
              value={config.boxExtendBars}
              onChange={(e) => updateNum("boxExtendBars", e.target.value)}
              className="w-full px-2 py-1 rounded-lg bg-slate-900 border border-slate-800 text-slate-100"
            />
          </label>
          <label className="space-y-1">
            <span className="text-slate-400 block">Max Boxes / Side</span>
            <input
              type="number"
              value={config.maxBoxesPerSidePerTf}
              onChange={(e) => updateNum("maxBoxesPerSidePerTf", e.target.value)}
              className="w-full px-2 py-1 rounded-lg bg-slate-900 border border-slate-800 text-slate-100"
            />
          </label>
          <label className="space-y-1">
            <span className="text-slate-400 block">Reversal Window</span>
            <input
              type="number"
              value={config.reversalWindowCandles}
              onChange={(e) => updateNum("reversalWindowCandles", e.target.value)}
              className="w-full px-2 py-1 rounded-lg bg-slate-900 border border-slate-800 text-slate-100"
            />
          </label>
          <label className="space-y-1">
            <span className="text-slate-400 block">SL Buffer (%)</span>
            <input
              type="number"
              step="0.01"
              value={Number((config.slBufferPct * 100).toFixed(4))}
              onChange={(e) => {
                const pct = Number(e.target.value);
                if (Number.isFinite(pct) && pct >= 0) {
                  setConfig((prev) => ({ ...prev, slBufferPct: pct / 100 }));
                }
              }}
              className="w-full px-2 py-1 rounded-lg bg-slate-900 border border-slate-800 text-slate-100"
            />
          </label>
          <label className="space-y-1">
            <span className="text-slate-400 block">Target R:R (x)</span>
            <input
              type="number"
              step="0.5"
              value={config.riskRewardRatio}
              onChange={(e) => updateNum("riskRewardRatio", e.target.value)}
              className="w-full px-2 py-1 rounded-lg bg-slate-900 border border-slate-800 text-slate-100"
            />
          </label>
          <label className="space-y-1">
            <span className="text-slate-400 block">Commission (₹/Trade)</span>
            <input
              type="number"
              value={config.commissionPerTradeInr}
              onChange={(e) => updateNum("commissionPerTradeInr", e.target.value)}
              className="w-full px-2 py-1 rounded-lg bg-slate-900 border border-slate-800 text-slate-100"
            />
          </label>
          <label className="space-y-1">
            <span className="text-slate-400 block">Slippage (bps)</span>
            <input
              type="number"
              step="0.5"
              value={config.slippageBps}
              onChange={(e) => updateNum("slippageBps", e.target.value)}
              className="w-full px-2 py-1 rounded-lg bg-slate-900 border border-slate-800 text-slate-100"
            />
          </label>
          <label className="space-y-1">
            <span className="text-slate-400 block">Capital / Trade (₹)</span>
            <input
              type="number"
              step="10000"
              value={config.capitalPerTradeInr}
              onChange={(e) => updateNum("capitalPerTradeInr", e.target.value)}
              className="w-full px-2 py-1 rounded-lg bg-slate-900 border border-slate-800 text-slate-100"
            />
          </label>
          <label className="space-y-1">
            <span className="text-slate-400 block">Breakeven @ R:R</span>
            <input
              type="number"
              step="0.1"
              value={config.breakevenAtRR}
              onChange={(e) => updateNum("breakevenAtRR", e.target.value)}
              className="w-full px-2 py-1 rounded-lg bg-slate-900 border border-slate-800 text-slate-100"
            />
          </label>
          <label className="space-y-1">
            <span className="text-slate-400 block">No Entry Before</span>
            <input
              type="number"
              value={config.noEntryBeforeHHMM}
              onChange={(e) => updateNum("noEntryBeforeHHMM", e.target.value)}
              className="w-full px-2 py-1 rounded-lg bg-slate-900 border border-slate-800 text-slate-100"
            />
          </label>
          <label className="space-y-1">
            <span className="text-slate-400 block">No Entry After</span>
            <input
              type="number"
              value={config.noEntryHHMM}
              onChange={(e) => updateNum("noEntryHHMM", e.target.value)}
              className="w-full px-2 py-1 rounded-lg bg-slate-900 border border-slate-800 text-slate-100"
            />
          </label>
          <label className="space-y-1">
            <span className="text-slate-400 block">Exit All HHMM</span>
            <input
              type="number"
              value={config.exitAllHHMM}
              onChange={(e) => updateNum("exitAllHHMM", e.target.value)}
              className="w-full px-2 py-1 rounded-lg bg-slate-900 border border-slate-800 text-slate-100"
            />
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-4 pt-1 border-t border-slate-800/70 text-[11px] text-slate-300">
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={config.use15m}
              onChange={(e) => updateBool("use15m", e.target.checked)}
              className="accent-cyan-500"
            />
            <span>15m OB</span>
          </label>
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={config.use1H}
              onChange={(e) => updateBool("use1H", e.target.checked)}
              className="accent-cyan-500"
            />
            <span>1H OB</span>
          </label>
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={config.use4H}
              onChange={(e) => updateBool("use4H", e.target.checked)}
              className="accent-cyan-500"
            />
            <span>4H OB</span>
          </label>
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={config.onlyTrendAligned}
              onChange={(e) => updateBool("onlyTrendAligned", e.target.checked)}
              className="accent-cyan-500"
            />
            <span>EMA20 Trend + Slope</span>
          </label>
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={config.requireRejectionCandle}
              onChange={(e) => updateBool("requireRejectionCandle", e.target.checked)}
              className="accent-cyan-500"
            />
            <span>Rejection Candle</span>
          </label>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/40 text-xs text-rose-200">
          {error}
        </div>
      )}

      {evaluation && (
        <>
          {/* Summary KPIs */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
            <div className="p-3 rounded-xl bg-slate-900/90 border border-slate-800">
              <div className="text-slate-400 text-[10px]">SPOT &amp; EMA 20</div>
              <div className="text-sm font-bold text-slate-100 mt-1">
                ₹{evaluation.currentPrice?.toLocaleString("en-IN") ?? "—"}
              </div>
              <div className="text-[10px] text-cyan-300 mt-1">
                15m: {evaluation.ema20ByTimeframe["15m"] ?? "—"} · 1H:{" "}
                {evaluation.ema20ByTimeframe["1H"] ?? "—"} · 4H:{" "}
                {evaluation.ema20ByTimeframe["4H"] ?? "—"}
              </div>
            </div>

            <div className="p-3 rounded-xl bg-slate-900/90 border border-slate-800">
              <div className="text-slate-400 text-[10px]">LIVE OB BOXES</div>
              <div className="text-sm font-bold text-slate-100 mt-1">
                {evaluation.liveBoxes.length}
              </div>
              <div className="text-[10px] text-slate-400 mt-1">
                Candles: 15m({candleCounts["15m"] ?? 0}) 1H({candleCounts["1H"] ?? 0}) 4H({candleCounts["4H"] ?? 0})
              </div>
            </div>

            <div className="p-3 rounded-xl bg-slate-900/90 border border-slate-800">
              <div className="text-slate-400 text-[10px]">BACKTEST TRADES</div>
              <div className="text-sm font-bold text-slate-100 mt-1">
                {evaluation.backtest.closedTrades} Closed ({evaluation.backtest.winRatePct}% Win)
              </div>
              <div className="text-[10px] text-slate-400 mt-1">
                PF: {evaluation.backtest.profitFactor} · MaxDD: ₹{evaluation.backtest.maxDrawdownInr}
              </div>
            </div>

            <div className="p-3 rounded-xl bg-slate-900/90 border border-slate-800">
              <div className="text-slate-400 text-[10px]">NET P&amp;L (AFTER FEES)</div>
              <div
                className={`text-sm font-bold mt-1 ${
                  evaluation.backtest.netPnlInr >= 0
                    ? "text-emerald-300"
                    : "text-rose-300"
                }`}
              >
                ₹{evaluation.backtest.netPnlInr.toLocaleString("en-IN")}
              </div>
              <div className="text-[10px] text-slate-400 mt-1">
                Fees+Slip: ₹
                {(
                  evaluation.backtest.totalCommissionInr +
                  evaluation.backtest.totalSlippageInr
                ).toFixed(2)}
              </div>
            </div>

            <div className="p-3 rounded-xl bg-slate-900/90 border border-slate-800">
              <div className="text-slate-400 text-[10px]">EXECUTION MODE</div>
              <div className="text-xs font-bold text-emerald-300 mt-1 flex items-center gap-1">
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>PAPER SIMULATION</span>
              </div>
              <div className="text-[10px] text-slate-400 mt-1">
                Real Broker Orders: {evaluation.safetyInvariants.realBrokerOrders}
              </div>
            </div>
          </div>

          {/* Live Order Block Boxes */}
          <div className="p-4 rounded-2xl bg-[#0d1322]/90 border border-slate-800/80 space-y-2">
            <div className="text-xs font-bold text-slate-200">
              Live Order Block Zones ({evaluation.liveBoxes.length})
            </div>
            {evaluation.liveBoxes.length === 0 ? (
              <div className="text-xs text-slate-400">
                No active 15m/1H/4H Order Block boxes currently live for {symbol}.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-[11px]">
                  <thead className="text-slate-400 border-b border-slate-800">
                    <tr>
                      <th className="py-1.5 pr-3">Label</th>
                      <th className="py-1.5 pr-3">Zone [Low - High]</th>
                      <th className="py-1.5 pr-3">Impulse / ATR</th>
                      <th className="py-1.5 pr-3">EMA 20</th>
                      <th className="py-1.5 pr-3">Formed</th>
                    </tr>
                  </thead>
                  <tbody>
                    {evaluation.liveBoxes.map((b) => (
                      <tr key={b.id} className="border-b border-slate-800/50">
                        <td className="py-1.5 pr-3 font-bold">
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded ${
                              b.side === "Bull"
                                ? "bg-emerald-500/15 text-emerald-300"
                                : "bg-rose-500/15 text-rose-300"
                            }`}
                          >
                            {b.side === "Bull" ? (
                              <TrendingUp className="w-3 h-3" />
                            ) : (
                              <TrendingDown className="w-3 h-3" />
                            )}
                            {b.label}
                          </span>
                        </td>
                        <td className="py-1.5 pr-3 text-slate-200">
                          {b.low.toFixed(2)} – {b.high.toFixed(2)}
                        </td>
                        <td className="py-1.5 pr-3 text-slate-300">
                          {b.impulseBodyAtrRatio}x
                        </td>
                        <td className="py-1.5 pr-3 text-slate-300">
                          {b.ema20AtFormation ?? "—"}
                        </td>
                        <td className="py-1.5 pr-3 text-slate-400">
                          {b.formedAtIso.slice(0, 16).replace("T", " ")}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Simulated Trade Ledger (Recent 15) */}
          <div className="p-4 rounded-2xl bg-[#0d1322]/90 border border-slate-800/80 space-y-2">
            <div className="text-xs font-bold text-slate-200">
              Order Block Trade Log (Latest {Math.min(15, evaluation.trades.length)} of {evaluation.trades.length})
            </div>
            {evaluation.trades.length === 0 ? (
              <div className="text-xs text-slate-400">
                No completed 15m/1H/4H Order Block trades in the loaded window.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-[11px]">
                  <thead className="text-slate-400 border-b border-slate-800">
                    <tr>
                      <th className="py-1.5 pr-3">Box</th>
                      <th className="py-1.5 pr-3">Side</th>
                      <th className="py-1.5 pr-3">Entry</th>
                      <th className="py-1.5 pr-3">SL / TP</th>
                      <th className="py-1.5 pr-3">Exit</th>
                      <th className="py-1.5 pr-3">Reason</th>
                      <th className="py-1.5 pr-3">Net P&amp;L</th>
                    </tr>
                  </thead>
                  <tbody>
                    {evaluation.trades
                      .slice(-15)
                      .reverse()
                      .map((t) => (
                        <tr key={t.tradeId} className="border-b border-slate-800/50">
                          <td className="py-1.5 pr-3 font-bold text-slate-200">
                            {t.boxLabel}
                          </td>
                          <td className="py-1.5 pr-3">
                            <span
                              className={
                                t.direction === "BUY"
                                  ? "text-emerald-300 font-bold"
                                  : "text-rose-300 font-bold"
                              }
                            >
                              {t.direction}
                            </span>
                          </td>
                          <td className="py-1.5 pr-3 text-slate-200">
                            {t.entryPrice.toFixed(2)}
                          </td>
                          <td className="py-1.5 pr-3 text-slate-400">
                            {t.stopLossPrice.toFixed(2)} / {t.targetPrice.toFixed(2)}
                          </td>
                          <td className="py-1.5 pr-3 text-slate-200">
                            {t.exitPrice !== null ? t.exitPrice.toFixed(2) : "OPEN"}
                          </td>
                          <td className="py-1.5 pr-3 text-slate-400">
                            {t.exitReason ?? "ACTIVE"}
                          </td>
                          <td
                            className={`py-1.5 pr-3 font-bold ${
                              t.netPnlInr >= 0 ? "text-emerald-300" : "text-rose-300"
                            }`}
                          >
                            ₹{t.netPnlInr.toLocaleString("en-IN")}
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

