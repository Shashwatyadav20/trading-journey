"use client";

import React, { useMemo } from "react";
import {
  Area,
  AreaChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

export interface PaperChartPricePoint {
  timestampIso: string;
  price: number;
}

interface PaperTradeLivePriceChartProps {
  symbol: string;
  side: "LONG" | "SHORT";
  entryPrice: number;
  currentPrice: number;
  stopLossPrice: number;
  targetPrice: number;
  unrealizedPnlInr: number;
  unrealizedPnlPct: number;
  openedAtIso: string;
  lastUpdatedIso: string;
  points: PaperChartPricePoint[];
}

function fmtInr(v: number): string {
  return `₹${v.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function fmtTime(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "—";
  return new Date(ms).toLocaleTimeString("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

export function PaperTradeLivePriceChart({
  symbol,
  side,
  entryPrice,
  currentPrice,
  stopLossPrice,
  targetPrice,
  unrealizedPnlInr,
  unrealizedPnlPct,
  openedAtIso,
  lastUpdatedIso,
  points,
}: PaperTradeLivePriceChartProps) {
  const chartData = useMemo(() => {
    const valid = (points ?? [])
      .filter((p) => Number.isFinite(p.price) && p.price > 0)
      .map((p) => ({
        time: fmtTime(p.timestampIso),
        timestampIso: p.timestampIso,
        price: p.price,
      }));

    if (valid.length === 0) {
      return [
        {
          time: fmtTime(openedAtIso),
          timestampIso: openedAtIso,
          price: entryPrice,
        },
        {
          time: fmtTime(lastUpdatedIso),
          timestampIso: lastUpdatedIso,
          price: currentPrice,
        },
      ];
    }

    const last = valid[valid.length - 1];
    if (Math.abs(last.price - currentPrice) > 0.005) {
      valid.push({
        time: fmtTime(lastUpdatedIso),
        timestampIso: lastUpdatedIso,
        price: currentPrice,
      });
    }
    return valid;
  }, [points, entryPrice, currentPrice, openedAtIso, lastUpdatedIso]);

  const [yMin, yMax] = useMemo(() => {
    const prices = [
      entryPrice,
      currentPrice,
      stopLossPrice,
      targetPrice,
      ...chartData.map((d) => d.price),
    ].filter((v) => Number.isFinite(v) && v > 0);
    const min = Math.min(...prices);
    const max = Math.max(...prices);
    const pad = Math.max((max - min) * 0.12, min * 0.005);
    return [Number((min - pad).toFixed(2)), Number((max + pad).toFixed(2))];
  }, [chartData, entryPrice, currentPrice, stopLossPrice, targetPrice]);

  const isPositive = unrealizedPnlInr > 0;
  const isNegative = unrealizedPnlInr < 0;
  const strokeColor = isPositive
    ? "#34d399"
    : isNegative
    ? "#fb7185"
    : "#38bdf8";

  return (
    <div
      className="p-3 rounded-xl bg-slate-950/90 border border-slate-800 space-y-2"
      data-testid="phase25-live-price-chart"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="font-bold text-slate-200 uppercase tracking-wider">
          {symbol} ({side}) · Live Price &amp; Levels
        </div>
        <div className="flex items-center gap-3 font-mono">
          <span className="text-slate-400">
            LTP: <strong className="text-white">{fmtInr(currentPrice)}</strong>
          </span>
          <span
            className={`font-bold ${
              isPositive
                ? "text-emerald-400"
                : isNegative
                ? "text-rose-400"
                : "text-slate-300"
            }`}
          >
            {unrealizedPnlInr >= 0 ? "+" : ""}
            {fmtInr(unrealizedPnlInr)} ({unrealizedPnlPct >= 0 ? "+" : ""}
            {unrealizedPnlPct.toFixed(2)}%)
          </span>
        </div>
      </div>

      <div className="h-44 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart
            data={chartData}
            margin={{ top: 8, right: 12, left: 0, bottom: 0 }}
          >
            <defs>
              <linearGradient id={`pnlGrad-${symbol}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor={strokeColor} stopOpacity={0.28} />
                <stop offset="95%" stopColor={strokeColor} stopOpacity={0.02} />
              </linearGradient>
            </defs>
            <XAxis
              dataKey="time"
              tick={{ fill: "#64748b", fontSize: 10 }}
              axisLine={false}
              tickLine={false}
              minTickGap={24}
            />
            <YAxis
              domain={[yMin, yMax]}
              tick={{ fill: "#64748b", fontSize: 10 }}
              axisLine={false}
              tickLine={false}
              width={62}
              tickFormatter={(v: number) => `₹${v.toFixed(0)}`}
            />
            <Tooltip
              contentStyle={{
                backgroundColor: "#0f172a",
                border: "1px solid #334155",
                borderRadius: "8px",
                fontSize: "11px",
                color: "#f8fafc",
              }}
              formatter={(value: unknown) => [fmtInr(Number(value)), "Price"]}
            />
            <ReferenceLine
              y={targetPrice}
              stroke="#34d399"
              strokeDasharray="4 4"
              label={{
                value: `TP ${fmtInr(targetPrice)}`,
                position: "insideTopRight",
                fill: "#34d399",
                fontSize: 9,
              }}
            />
            <ReferenceLine
              y={entryPrice}
              stroke="#38bdf8"
              strokeDasharray="4 4"
              label={{
                value: `Entry ${fmtInr(entryPrice)}`,
                position: "insideTopLeft",
                fill: "#38bdf8",
                fontSize: 9,
              }}
            />
            <ReferenceLine
              y={stopLossPrice}
              stroke="#fb7185"
              strokeDasharray="4 4"
              label={{
                value: `SL ${fmtInr(stopLossPrice)}`,
                position: "insideBottomRight",
                fill: "#fb7185",
                fontSize: 9,
              }}
            />
            <Area
              type="monotone"
              dataKey="price"
              stroke={strokeColor}
              strokeWidth={2}
              fill={`url(#pnlGrad-${symbol})`}
              isAnimationActive={false}
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>

      <div className="flex flex-wrap items-center gap-3 text-[10px] font-mono text-slate-400">
        <span className="text-cyan-300">--- Entry: {fmtInr(entryPrice)}</span>
        <span className="text-rose-300">--- SL: {fmtInr(stopLossPrice)}</span>
        <span className="text-emerald-300">--- TP: {fmtInr(targetPrice)}</span>
      </div>
    </div>
  );
}
