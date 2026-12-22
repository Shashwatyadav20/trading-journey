import {
  isTelegramConfigured,
  sanitizeTelegramBotToken,
  sanitizeTelegramChatId,
  sendTelegramMessage,
  type TelegramAlertContext,
  type TelegramSendResult,
} from "../alerts/telegram/TelegramClient";
import type { FundamentalMetricsSnapshot } from "../../../lib/ai/aiStockPatternPhase20Types";
import type { Phase23TelegramStatusSummary } from "../../../lib/paper/automatedBreakoutPaperTypes";

export type ScannerTelegramEventType =
  | "SUPPORT_TOUCH"
  | "CONSOLIDATION_OR_TRENDLINE_BREAKOUT"
  | "RETEST_CONFIRMED"
  | "PAPER_TRADE_ENTERED";

export interface ScannerTelegramAlertPayload {
  eventType: ScannerTelegramEventType;
  symbol: string;
  strategy: string;
  price: number;
  level: number;
  resistancePrice?: number | null;
  stopLossPrice?: number | null;
  targetPrice?: number | null;
  volumeRatio?: number | null;
  impulseMoveVolumeRatio?: number | null;
  consolidationBaseAvgVolume?: number | null;
  fundamentals?: FundamentalMetricsSnapshot | null;
  persistedTradeId?: string | null;
  nowMs?: number;
}

export interface ScannerTelegramDispatchResult {
  sent: boolean;
  deduped: boolean;
  reason?: string;
  error?: string;
}

const DEFAULT_COOLDOWN_MS = 4 * 60 * 60 * 1000;

function fmtInr(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  return `₹${v.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function fmtCompactVol(v: number): string {
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(2)}M`;
  if (v >= 1_000) return `${(v / 1_000).toFixed(1)}K`;
  return String(Math.round(v));
}

function fmtFundLine(f: FundamentalMetricsSnapshot | null | undefined): string {
  if (!f) return "";
  const parts: string[] = [];
  const mcapCr =
    f.marketCapCr ??
    (f.marketCapInr !== null &&
    f.marketCapInr !== undefined &&
    Number.isFinite(f.marketCapInr)
      ? Math.round((f.marketCapInr / 1e7) * 100) / 100
      : null);
  if (mcapCr !== null && Number.isFinite(mcapCr)) {
    parts.push(`MCap ₹${Math.round(mcapCr).toLocaleString("en-IN")} Cr`);
  }
  const pe = f.peRatio ?? f.trailingPE ?? f.forwardPE;
  if (pe !== null && Number.isFinite(pe)) {
    parts.push(`P/E ${pe.toFixed(1)}`);
  }
  if (f.earningsGrowthPct !== null && Number.isFinite(f.earningsGrowthPct)) {
    parts.push(
      `YoY Growth ${f.earningsGrowthPct >= 0 ? "+" : ""}${f.earningsGrowthPct.toFixed(1)}%`
    );
  }
  return parts.length > 0 ? `\nFundamentals: ${parts.join(" | ")}` : "";
}

export interface ScannerTelegramDeliveredInfo {
  symbol: string;
  strategy: string;
  eventType: ScannerTelegramEventType;
  messageText: string;
  deliveredAtIso: string;
}

export class TelegramScannerAlertService {
  private readonly cooldownByKey = new Map<string, number>();
  private readonly cooldownMs: number;
  private readonly sendFn: (
    text: string,
    ctx: TelegramAlertContext
  ) => Promise<TelegramSendResult>;
  private readonly isConfiguredFn: () => boolean;
  private onDeliveredFn: ((info: ScannerTelegramDeliveredInfo) => void) | null =
    null;
  private sentCount = 0;
  private skippedDuplicateCount = 0;
  private failedCount = 0;
  private lastSentAtIso: string | null = null;
  private lastError: string | null = null;

  constructor(options?: {
    cooldownMs?: number;
    sendFn?: (
      text: string,
      ctx: TelegramAlertContext
    ) => Promise<TelegramSendResult>;
    isConfiguredFn?: () => boolean;
    onDelivered?: (info: ScannerTelegramDeliveredInfo) => void;
  }) {
    this.cooldownMs = options?.cooldownMs ?? DEFAULT_COOLDOWN_MS;
    this.sendFn =
      options?.sendFn ??
      ((text, ctx) => sendTelegramMessage(text, ctx));
    this.isConfiguredFn =
      options?.isConfiguredFn ?? (() => isTelegramConfigured());
    this.onDeliveredFn = options?.onDelivered ?? null;
  }

  public setOnDeliveredListener(
    fn: ((info: ScannerTelegramDeliveredInfo) => void) | null
  ): void {
    this.onDeliveredFn = fn;
  }

  public hasOnDeliveredListener(): boolean {
    return Boolean(this.onDeliveredFn);
  }

  public resetForTests(): void {
    this.cooldownByKey.clear();
    this.sentCount = 0;
    this.skippedDuplicateCount = 0;
    this.failedCount = 0;
    this.lastSentAtIso = null;
    this.lastError = null;
  }

  public getStatus() {
    return {
      configured: this.isConfiguredFn(),
      envConfigured: {
        botTokenSet: Boolean(
          sanitizeTelegramBotToken(process.env.TELEGRAM_BOT_TOKEN)
        ),
        chatIdSet: Boolean(
          sanitizeTelegramChatId(process.env.TELEGRAM_CHAT_ID)
        ),
      },
      sentCount: this.sentCount,
      skippedDuplicateCount: this.skippedDuplicateCount,
      failedCount: this.failedCount,
      lastSentAtIso: this.lastSentAtIso,
      lastError: this.lastError,
    };
  }

  private buildDedupeKey(payload: ScannerTelegramAlertPayload): string {
    const sym = payload.symbol.trim().toUpperCase();
    const roundedLvl = Math.round(payload.level * 10) / 10;
    return `${sym}::${payload.eventType}::${roundedLvl}`;
  }

  private formatMessage(payload: ScannerTelegramAlertPayload): string {
    const sym = payload.symbol.trim().toUpperCase();
    const fundLine = fmtFundLine(payload.fundamentals);
    const impulseVolLine =
      payload.impulseMoveVolumeRatio !== null &&
      payload.impulseMoveVolumeRatio !== undefined &&
      Number.isFinite(payload.impulseMoveVolumeRatio) &&
      payload.impulseMoveVolumeRatio > 0
        ? `\nImpulse Volume: ${payload.impulseMoveVolumeRatio.toFixed(2)}x vs base` +
          (payload.consolidationBaseAvgVolume !== null &&
          payload.consolidationBaseAvgVolume !== undefined &&
          Number.isFinite(payload.consolidationBaseAvgVolume) &&
          payload.consolidationBaseAvgVolume > 0
            ? ` (base avg ${fmtCompactVol(payload.consolidationBaseAvgVolume)})`
            : "")
        : "";

    switch (payload.eventType) {
      case "SUPPORT_TOUCH":
        return (
          `[SUPPORT TOUCH] ${sym} (${payload.strategy})\n` +
          `Live Price: ${fmtInr(payload.price)} | Support: ${fmtInr(payload.level)}` +
          (payload.resistancePrice
            ? ` | Resistance: ${fmtInr(payload.resistancePrice)}`
            : "") +
          fundLine
        );
      case "CONSOLIDATION_OR_TRENDLINE_BREAKOUT":
        return (
          `[BREAKOUT CONFIRMED] ${sym} (${payload.strategy})\n` +
          `Price: ${fmtInr(payload.price)} | Breakout Level: ${fmtInr(payload.level)}` +
          (payload.stopLossPrice
            ? `\nSL: ${fmtInr(payload.stopLossPrice)} | Target: ${fmtInr(payload.targetPrice)}`
            : "") +
          impulseVolLine +
          fundLine
        );
      case "RETEST_CONFIRMED":
        return (
          `[RETEST CONFIRMED] ${sym} (${payload.strategy})\n` +
          `Price: ${fmtInr(payload.price)} | Retest Zone: ${fmtInr(payload.level)}` +
          (payload.stopLossPrice
            ? `\nSL: ${fmtInr(payload.stopLossPrice)} | Target: ${fmtInr(payload.targetPrice)}`
            : "") +
          impulseVolLine +
          fundLine
        );
      case "PAPER_TRADE_ENTERED":
        return (
          `[PAPER TRADE ENTERED] ${sym} (${payload.strategy})\n` +
          `Trade ID: ${payload.persistedTradeId ?? "PAPER"}\n` +
          `Entry: ${fmtInr(payload.price)} | SL: ${fmtInr(payload.stopLossPrice)} | Target: ${fmtInr(payload.targetPrice)}` +
          fundLine
        );
    }
  }

  public async sendScannerAlertAsync(
    payload: ScannerTelegramAlertPayload
  ): Promise<ScannerTelegramDispatchResult> {
    if (payload.eventType === "CONSOLIDATION_OR_TRENDLINE_BREAKOUT") {
      if (
        !Number.isFinite(payload.price) ||
        payload.price <= 0 ||
        !Number.isFinite(payload.level) ||
        payload.level <= 0 ||
        payload.price <= payload.level
      ) {
        return {
          sent: false,
          deduped: false,
          reason: "BREAKOUT_PRICE_NOT_ABOVE_LEVEL",
        };
      }
      if (payload.price > payload.level * 1.05) {
        return {
          sent: false,
          deduped: false,
          reason: "BREAKOUT_OVEREXTENDED_GT_5PCT",
        };
      }
    }

    const nowMs = payload.nowMs ?? Date.now();
    const key = this.buildDedupeKey(payload);
    const prevMs = this.cooldownByKey.get(key);
    if (prevMs !== undefined && nowMs - prevMs < this.cooldownMs) {
      this.skippedDuplicateCount += 1;
      return {
        sent: false,
        deduped: true,
        reason: "COOLDOWN_DEDUPED",
      };
    }

    if (!this.isConfiguredFn()) {
      this.lastError = "Telegram env vars not configured (graceful no-op).";
      return {
        sent: false,
        deduped: false,
        reason: "TELEGRAM_NOT_CONFIGURED",
      };
    }

    const text = this.formatMessage(payload);
    const ctx: TelegramAlertContext = {
      source: "AI_STOCK_SWING_PAPER",
      strategy: payload.strategy,
      symbol: payload.symbol.trim().toUpperCase(),
      persistedTradeId: payload.persistedTradeId ?? undefined,
      eventType: payload.eventType,
    };

    const res = await this.sendFn(text, ctx);
    if (res.sent) {
      const deliveredAtIso = new Date(nowMs).toISOString();
      this.cooldownByKey.set(key, nowMs);
      this.sentCount += 1;
      this.lastSentAtIso = deliveredAtIso;
      this.lastError = null;
      try {
        this.onDeliveredFn?.({
          symbol: ctx.symbol ?? payload.symbol.trim().toUpperCase(),
          strategy: payload.strategy,
          eventType: payload.eventType,
          messageText: text,
          deliveredAtIso,
        });
      } catch {
        // Non-fatal status listener error
      }
      return { sent: true, deduped: false };
    }

    this.failedCount += 1;
    this.lastError = res.error ?? res.reason ?? "TELEGRAM_SEND_FAILED";
    return {
      sent: false,
      deduped: false,
      reason: res.reason,
      error: res.error,
    };
  }

  public async sendTestAlertAsync(symbol = "TCS"): Promise<ScannerTelegramDispatchResult> {
    return this.sendScannerAlertAsync({
      eventType: "SUPPORT_TOUCH",
      symbol,
      strategy: "CONTROLLED_TEST",
      price: 3950,
      level: 3940,
      resistancePrice: 4120,
      nowMs: Date.now(),
    });
  }
}

export const telegramScannerAlertService = new TelegramScannerAlertService();

export interface ScannerTelegramStatusLike {
  configured?: boolean;
  sentCount?: number;
  lastSentAtIso?: string | null;
  lastError?: string | null;
}

export function mergeTelegramStatusSummary(
  engineStatus: Phase23TelegramStatusSummary | null | undefined,
  scannerStatus: ScannerTelegramStatusLike | null | undefined
): Phase23TelegramStatusSummary {
  const scannerSentIso = scannerStatus?.lastSentAtIso ?? null;
  const engineAttemptIso = engineStatus?.lastAttemptAtIso ?? null;
  const engineDeliveredIso = engineStatus?.lastAlertDeliveredAtIso ?? null;

  const scannerNewer = Boolean(
    scannerSentIso && (!engineAttemptIso || scannerSentIso > engineAttemptIso)
  );

  let lastAlertDeliveredAtIso = engineDeliveredIso;
  if (
    scannerSentIso &&
    (!lastAlertDeliveredAtIso || scannerSentIso > lastAlertDeliveredAtIso)
  ) {
    lastAlertDeliveredAtIso = scannerSentIso;
  }

  let lastAttemptAtIso = engineAttemptIso;
  if (scannerSentIso && (!lastAttemptAtIso || scannerSentIso > lastAttemptAtIso)) {
    lastAttemptAtIso = scannerSentIso;
  }

  const configured = Boolean(
    engineStatus?.configured || scannerStatus?.configured
  );

  return {
    status: configured ? "CONNECTED" : "DISCONNECTED",
    configured,
    lastAlertDeliveredAtIso,
    lastAttemptAtIso,
    lastDeliveryError: scannerNewer
      ? null
      : engineStatus?.lastDeliveryError ?? null,
    totalSentCount: Math.max(
      engineStatus?.totalSentCount ?? 0,
      scannerStatus?.sentCount ?? 0
    ),
    totalFailedCount: engineStatus?.totalFailedCount ?? 0,
  };
}

export function shouldClearTelegramTestErrorFeedback(
  feedback: { kind: "success" | "error"; recordedAtIso?: string | null } | null,
  status: Phase23TelegramStatusSummary | null | undefined
): boolean {
  if (!feedback || feedback.kind !== "error" || !status) {
    return false;
  }
  if (status.lastDeliveryError !== null) {
    return false;
  }
  if (!status.lastAlertDeliveredAtIso) {
    return false;
  }
  if (!feedback.recordedAtIso) {
    return true;
  }
  return status.lastAlertDeliveredAtIso >= feedback.recordedAtIso;
}
