/**
 * TelegramClient
 * ==============
 * Focused backend client for Telegram Bot API sendMessage.
 *
 * Security rules (MUST NOT violate):
 *   - TELEGRAM_BOT_TOKEN is read ONLY from process.env at call time.
 *   - The token is NEVER logged, included in error messages returned to
 *     callers, or exposed in any API response.
 *   - TELEGRAM_CHAT_ID is never exposed in API responses.
 *   - Credentials are never accepted as function arguments so they cannot
 *     accidentally be passed from user-supplied input.
 *
 * Scope & Allowlist Policy (Phase 26.2.25):
 *   - Strictly AI Stock Swing Trading persisted paper trade events ONLY.
 *   - Explicitly excludes XAUUSD/Gold, BTC/Bitcoin, ETH/Ethereum, all crypto,
 *     Forex pairs, indices/F&O, and any unknown symbol/strategy by default.
 *
 * Reliability rules:
 *   - Never throws — all failure paths return { sent: false, error }.
 *   - Applies a 10-second fetch timeout so Telegram outages cannot stall
 *     the market-data processing pipeline.
 */

const TELEGRAM_API_TIMEOUT_MS = 10_000;

export interface TelegramAlertContext {
  source: "AI_STOCK_SWING_PAPER" | "CONTROLLED_TEST" | string;
  strategy?: string;
  symbol?: string;
  persistedTradeId?: string;
  eventType?: string;
}

export interface TelegramSendResult {
  sent: boolean;
  blocked?: boolean;
  reason?: string;
  error?: string;
}

const EXCLUDED_EXACT_SYMBOLS = new Set([
  "XAUUSD",
  "XAU/USD",
  "XAGUSD",
  "XAG/USD",
  "GOLD",
  "SILVER",
  "BTC",
  "BTCUSD",
  "BTC/USD",
  "BITCOIN",
  "ETH",
  "ETHUSD",
  "ETH/USD",
  "ETHEREUM",
  "SOL",
  "SOLUSD",
  "SOL/USD",
  "XRP",
  "DOGE",
  "BNB",
  "USDT",
  "USDC",
  "EURUSD",
  "EUR/USD",
  "GBPUSD",
  "GBP/USD",
  "USDJPY",
  "USD/JPY",
  "AUDUSD",
  "AUD/USD",
  "USDCHF",
  "USD/CHF",
  "USDCAD",
  "USD/CAD",
  "NZDUSD",
  "NZD/USD",
  "EURGBP",
  "EURJPY",
  "GBPJPY",
  "NIFTY",
  "NIFTY50",
  "BANKNIFTY",
  "FINNIFTY",
  "MIDCPNIFTY",
  "SENSEX",
]);

const EXCLUDED_TEXT_PATTERNS: RegExp[] = [
  /\bXAU\s*\/?\s*USD\b/i,
  /\bXAG\s*\/?\s*USD\b/i,
  /\bGOLD\b/i,
  /\bBTC\s*\/?\s*USD\b/i,
  /\bBTCUSD\b/i,
  /\bBITCOIN\b/i,
  /\bETH\s*\/?\s*USD\b/i,
  /\bETHUSD\b/i,
  /\bETHEREUM\b/i,
  /\b(EUR|GBP|AUD|NZD|CAD|CHF|JPY)\s*\/\s*(USD|EUR|GBP|JPY|CHF|CAD)\b/i,
  /\b(EURUSD|GBPUSD|USDJPY|AUDUSD|USDCHF|USDCAD|NZDUSD|EURGBP|EURJPY|GBPJPY)\b/i,
  /\b[A-Z]{2,10}\s*\/\s*USDT?\b/i,
];

const ALLOWED_STRATEGIES = new Set([
  "AI STOCK SWING TRADING",
  "AI_STOCK_SWING",
  "STRATEGY 03 4H CONSOLIDATION BREAKOUT",
  "AI_BREAKOUT_5M",
  "AI STOCK BREAKOUT",
  "CONFIRMED BREAKOUT",
  "FUNDAMENTAL RANGE BOX",
  "1–2M TRENDLINE BREAKOUT",
  "1-2M TRENDLINE BREAKOUT",
  "4H IMPULSE TRENDLINE (15M BREAKOUT)",
  "CONSOLIDATION BREAKOUT",
  "WAITING FOR RETEST HOLD",
  "CONTROLLED_TEST",
]);

const ALLOWED_EVENT_TYPES = new Set([
  "PAPER_TRADE_OPENED",
  "PAPER_TRADE_ENTERED",
  "STOP_LOSS_HIT",
  "TAKE_PROFIT_HIT",
  "TRAILING_STOP_HIT",
  "TARGET_HIT",
  "MANUAL_EXIT",
  "RISK_EXIT",
  "SUPPORT_TOUCH",
  "CONSOLIDATION_OR_TRENDLINE_BREAKOUT",
  "RETEST_CONFIRMED",
  "CONTROLLED_TEST_EVENT",
]);

const PRE_ENTRY_SCANNER_EVENT_TYPES = new Set([
  "SUPPORT_TOUCH",
  "CONSOLIDATION_OR_TRENDLINE_BREAKOUT",
  "RETEST_CONFIRMED",
]);

const NSE_EQUITY_SYMBOL_RE = /^[A-Z0-9&-]{1,20}$/;

function isExcludedSymbol(rawSymbol: string): boolean {
  const sym = rawSymbol.trim().toUpperCase();
  if (!sym) return true;
  if (EXCLUDED_EXACT_SYMBOLS.has(sym)) return true;
  if (sym.includes("/") || sym.endsWith("USDT") || sym.endsWith("USDC")) return true;
  if (/(CE|PE|FUT)$/.test(sym) && sym.length > 5) return true;
  if (/^(EUR|GBP|AUD|NZD|USD|JPY|CHF|CAD){2}$/.test(sym)) return true;
  return false;
}

export function evaluateTelegramAlertEligibility(
  text: string,
  context?: TelegramAlertContext
): { allowed: boolean; reason?: string } {
  for (const rx of EXCLUDED_TEXT_PATTERNS) {
    if (rx.test(text)) {
      return {
        allowed: false,
        reason: "EXCLUDED_NON_STOCK_INSTRUMENT_IN_TEXT",
      };
    }
  }

  if (!context) {
    return {
      allowed: false,
      reason: "MISSING_AI_STOCK_SWING_CONTEXT",
    };
  }

  if (
    context.source !== "AI_STOCK_SWING_PAPER" &&
    context.source !== "CONTROLLED_TEST"
  ) {
    return {
      allowed: false,
      reason: `UNAUTHORIZED_ALERT_SOURCE:${String(context.source)}`,
    };
  }

  const sym = (context.symbol ?? "").trim().toUpperCase();
  if (!sym || isExcludedSymbol(sym) || !NSE_EQUITY_SYMBOL_RE.test(sym)) {
    return {
      allowed: false,
      reason: `EXCLUDED_OR_INVALID_NSE_SYMBOL:${sym || "EMPTY"}`,
    };
  }

  const strat = (context.strategy ?? "").trim().toUpperCase();
  if (!strat || !ALLOWED_STRATEGIES.has(strat)) {
    return {
      allowed: false,
      reason: `UNAUTHORIZED_STRATEGY:${strat || "EMPTY"}`,
    };
  }

  const evt = (context.eventType ?? "").trim().toUpperCase();
  if (!evt || !ALLOWED_EVENT_TYPES.has(evt)) {
    return {
      allowed: false,
      reason: `UNAUTHORIZED_EVENT_TYPE:${evt || "EMPTY"}`,
    };
  }

  if (
    !PRE_ENTRY_SCANNER_EVENT_TYPES.has(evt) &&
    (!context.persistedTradeId || !context.persistedTradeId.trim())
  ) {
    return {
      allowed: false,
      reason: "MISSING_PERSISTED_TRADE_ID",
    };
  }

  return { allowed: true };
}

export function sanitizeTelegramChatId(raw: string | undefined | null): string {
  if (!raw) return "";
  let cleaned = raw.trim();
  while (
    cleaned.length >= 2 &&
    ((cleaned.startsWith('"') && cleaned.endsWith('"')) ||
      (cleaned.startsWith("'") && cleaned.endsWith("'")))
  ) {
    cleaned = cleaned.slice(1, -1).trim();
  }
  return cleaned;
}

export function sanitizeTelegramBotToken(raw: string | undefined | null): string {
  const cleaned = sanitizeTelegramChatId(raw);
  if (!cleaned) return "";
  return cleaned.replace(/^bot(?=\d)/i, "").trim();
}

/**
 * Returns true if both TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID are set
 * in the environment. Does NOT expose the values.
 */
export function isTelegramConfigured(): boolean {
  return Boolean(
    sanitizeTelegramBotToken(process.env.TELEGRAM_BOT_TOKEN) &&
      sanitizeTelegramChatId(process.env.TELEGRAM_CHAT_ID)
  );
}

// Startup diagnostic — credentials are NEVER logged, only the boolean result.
console.log(
  `[TelegramClient] Startup check: configured=${isTelegramConfigured()} ` +
  `(TELEGRAM_BOT_TOKEN set=${Boolean(sanitizeTelegramBotToken(process.env.TELEGRAM_BOT_TOKEN))} ` +
  `TELEGRAM_CHAT_ID set=${Boolean(sanitizeTelegramChatId(process.env.TELEGRAM_CHAT_ID))})`
);

/**
 * Sends a plain-text message to the configured Telegram chat ONLY when
 * permitted by the central AI Stock Swing Paper Trading filter.
 */
export async function sendTelegramMessage(
  text: string,
  context?: TelegramAlertContext
): Promise<TelegramSendResult> {
  const eligibility = evaluateTelegramAlertEligibility(text, context);
  if (!eligibility.allowed) {
    return {
      sent: false,
      blocked: true,
      reason: eligibility.reason,
      error: `Blocked by Telegram policy (${eligibility.reason})`,
    };
  }

  const token = sanitizeTelegramBotToken(process.env.TELEGRAM_BOT_TOKEN);
  const chatId = sanitizeTelegramChatId(process.env.TELEGRAM_CHAT_ID);

  // ── Dry-run mode: credentials not configured ──────────────────────────────
  if (!token || !chatId) {
    console.log('[TelegramClient] (Dry-Run) Credentials not configured. Alert would send:\n' + text);
    return { sent: false, error: 'Telegram credentials not configured (TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID).' };
  }

  // Build URL in a way that keeps the token out of any logs that might
  // capture the full request URL at the application layer.
  const url = `https://api.telegram.org/bot${token}/sendMessage`;

  const body = JSON.stringify({
    chat_id: chatId,
    text,
  });

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), TELEGRAM_API_TIMEOUT_MS);

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      signal: controller.signal,
    });

    clearTimeout(timeoutId);

    // ── Non-2xx HTTP status ───────────────────────────────────────────────
    if (!res.ok) {
      let description = 'no description';
      try {
        const errJson: any = await res.json();
        if (errJson && typeof errJson.description === 'string') {
          description = errJson.description;
        }
      } catch {
        // Ignored — fallback to 'no description'
      }
      const safeDescription = description.replace(/bot\d+:[A-Za-z0-9_-]+/g, 'bot[REDACTED]');
      // Log only the HTTP status and safe description, never the request URL (which contains the token)
      console.error(`[TelegramClient] HTTP error: ${res.status} ${res.statusText} - ${safeDescription}`);
      return { sent: false, error: `Telegram API HTTP error: ${res.status} (${safeDescription})` };
    }

    // ── Telegram ok=false ─────────────────────────────────────────────────
    let json: { ok: boolean; description?: string } | undefined;
    try {
      json = await res.json();
    } catch {
      console.error('[TelegramClient] Failed to parse Telegram API response JSON.');
      return { sent: false, error: 'Telegram API response parse error.' };
    }

    if (!json?.ok) {
      const desc = json?.description ?? 'unknown';
      console.error(`[TelegramClient] Telegram API returned ok=false: ${desc}`);
      return { sent: false, error: `Telegram API error: ${desc}` };
    }

    console.log('[TelegramClient] Alert delivered successfully.');
    return { sent: true };

  } catch (err: any) {
    clearTimeout(timeoutId);

    // ── Timeout ───────────────────────────────────────────────────────────
    if (err?.name === 'AbortError') {
      console.error(`[TelegramClient] Request timed out after ${TELEGRAM_API_TIMEOUT_MS}ms.`);
      return { sent: false, error: 'Telegram request timed out.' };
    }

    // ── Network / other error ─────────────────────────────────────────────
    // Log err.message only — it cannot contain the token because the token
    // is embedded in the URL, which fetch does not include in error messages.
    console.error(`[TelegramClient] Network error: ${err?.message ?? 'unknown'}`);
    return { sent: false, error: 'Telegram network error.' };
  }
}