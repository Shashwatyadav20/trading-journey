/**
 * Phase 26.2.15 — Safe JSON-to-Supabase Paper Trading Migration / Import Tool
 * --------------------------------------------------------------------------
 * - Defaults to DRY-RUN mode (dryRun = true).
 * - Never deletes or modifies source JSON files.
 * - Requires explicit operator authorization (confirmImport: true, authorizeExecution: true)
 *   before writing to Supabase.
 */
import fs from "node:fs";
import path from "node:path";
import type { Phase15PersistedState } from "./AutomatedBreakoutPaperTradingEngine";
import type { PaperTradingOperationsPersistedData } from "./PaperTradingOperationsEngine";
import type { Phase14PersistedRiskState } from "../risk/CentralizedRiskManagementEngine";
import { getAdminSupabaseClient, isSupabaseConfigured } from "../db/supabaseClient";

export interface PaperImportAuditReport {
  mode: "DRY_RUN" | "LIVE_IMPORT";
  engineKey: string;
  sourceFiles: {
    phase13Path: string;
    phase13Found: boolean;
    phase14Path: string;
    phase14Found: boolean;
    phase15Path: string;
    phase15Found: boolean;
  };
  validation: {
    valid: boolean;
    errors: string[];
    warnings: string[];
  };
  counts: {
    openPositions: number;
    closedTradeJournals: number;
    processedSignals: number;
    auditEvents: number;
    duplicateTradeIdsDetected: number;
    duplicateSignalIdsDetected: number;
  };
  preservedRecords: {
    autoPaperTradingEnabled: boolean | null;
    openTradeIds: string[];
    closedTradeIds: string[];
  };
  reconciliation: {
    alreadyImportedTradeIds: string[];
    missingTradeIds: string[];
    importedTradeIds: string[];
    conflictingRecords: Array<{ tradeId: string; symbol: string; reason: string }>;
  };
  executedWrite: boolean;
}

export async function runPhase131415JsonImport(options?: {
  engineKey?: string;
  dataDir?: string;
  dryRun?: boolean;
  confirmImport?: boolean;
  authorizeExecution?: boolean;
}): Promise<PaperImportAuditReport> {
  const engineKey = options?.engineKey ?? "PHASE15_GLOBAL";
  const dryRun = options?.dryRun !== false;
  const dataDir =
    options?.dataDir ??
    (fs.existsSync(path.resolve(process.cwd(), "backend/data/research"))
      ? path.resolve(process.cwd(), "backend/data/research")
      : path.resolve(process.cwd(), "data/research"));

  const phase13Path = path.join(dataDir, "paper_trading_operations_state.json");
  const phase14Path = path.join(dataDir, "phase14_centralized_risk_state.json");
  const phase15Path = path.join(dataDir, "phase15_auto_breakout_paper_state.json");

  const errors: string[] = [];
  const warnings: string[] = [];

  const readJson = <T>(filePath: string, label: string): { found: boolean; data: T | null } => {
    if (!fs.existsSync(filePath)) {
      warnings.push(`${label} file not found at ${filePath}`);
      return { found: false, data: null };
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, "utf8")) as T;
      if (!parsed || typeof parsed !== "object") {
        errors.push(`${label} JSON root is not an object`);
        return { found: true, data: null };
      }
      return { found: true, data: parsed };
    } catch (err) {
      errors.push(
        `${label} JSON parse failed: ${err instanceof Error ? err.message : String(err)}`
      );
      return { found: true, data: null };
    }
  };

  const p13 = readJson<PaperTradingOperationsPersistedData>(phase13Path, "Phase 13");
  const p14 = readJson<Phase14PersistedRiskState>(phase14Path, "Phase 14");
  const p15 = readJson<Phase15PersistedState>(phase15Path, "Phase 15");

  const openPositions = (
    Array.isArray(p13.data?.positions) ? p13.data.positions : []
  ).filter((p) => p && p.status === "OPEN");
  const closedJournals = Array.isArray(p15.data?.closedTradeJournals)
    ? p15.data.closedTradeJournals
    : [];
  const auditEvents = Array.isArray(p15.data?.lifecycleEvents)
    ? p15.data.lifecycleEvents
    : [];
  const processedSignals = Array.isArray(p13.data?.processedSignalMap)
    ? p13.data.processedSignalMap
    : [];

  const seenTradeIds = new Set<string>();
  const seenSignalIds = new Set<string>();
  let duplicateTradeIdsDetected = 0;
  let duplicateSignalIdsDetected = 0;

  for (const pos of openPositions) {
    if (
      !pos.tradeId ||
      !pos.originatingSignalId ||
      !pos.symbol ||
      (pos.side !== "LONG" && pos.side !== "SHORT") ||
      pos.entryPrice <= 0 ||
      pos.quantity <= 0 ||
      !pos.entryTimestampIso
    ) {
      errors.push(`Invalid Phase 13 position record: ${JSON.stringify({ tradeId: pos.tradeId, symbol: pos.symbol })}`);
    }
    if ((pos.stopLossPrice ?? 0) <= 0 || (pos.targetPrice ?? 0) <= 0) {
      errors.push(`Missing mandatory SL/TP on open position ${pos.tradeId}`);
    }
    if (seenTradeIds.has(pos.tradeId)) duplicateTradeIdsDetected += 1;
    seenTradeIds.add(pos.tradeId);
    if (pos.originatingSignalId) {
      if (seenSignalIds.has(pos.originatingSignalId)) duplicateSignalIdsDetected += 1;
      seenSignalIds.add(pos.originatingSignalId);
    }
  }

  for (const j of closedJournals) {
    if (!j.tradeId || !j.journalId || j.entryPrice <= 0 || j.exitPrice <= 0 || j.quantity <= 0) {
      errors.push(`Invalid Phase 15 closed journal record: ${j.tradeId}`);
    }
    if (seenTradeIds.has(j.tradeId)) duplicateTradeIdsDetected += 1;
    seenTradeIds.add(j.tradeId);
  }

  const autoPaperSetting =
    typeof p15.data?.autoPaperTradingEnabled === "boolean"
      ? p15.data.autoPaperTradingEnabled
      : null;

  const report: PaperImportAuditReport = {
    mode: dryRun ? "DRY_RUN" : "LIVE_IMPORT",
    engineKey,
    sourceFiles: {
      phase13Path,
      phase13Found: p13.found,
      phase14Path,
      phase14Found: p14.found,
      phase15Path,
      phase15Found: p15.found,
    },
    validation: {
      valid: errors.length === 0,
      errors,
      warnings,
    },
    counts: {
      openPositions: openPositions.length,
      closedTradeJournals: closedJournals.length,
      processedSignals: processedSignals.length,
      auditEvents: auditEvents.length,
      duplicateTradeIdsDetected,
      duplicateSignalIdsDetected,
    },
    preservedRecords: {
      autoPaperTradingEnabled: autoPaperSetting,
      openTradeIds: openPositions.map((p) => p.tradeId),
      closedTradeIds: closedJournals.map((j) => j.tradeId),
    },
    reconciliation: {
      alreadyImportedTradeIds: [],
      missingTradeIds: openPositions.map((p) => p.tradeId),
      importedTradeIds: [],
      conflictingRecords: [],
    },
    executedWrite: false,
  };

  if (isSupabaseConfigured()) {
    const client = getAdminSupabaseClient();
    const { data: existingRows, error: existingErr } = await client
      .from("paper_positions")
      .select("trade_id, signal_id, symbol, side, status, entry_price, stop_loss_price, target_price, quantity")
      .eq("engine_key", engineKey);

    if (existingErr) {
      errors.push(`Failed to query existing paper_positions: ${existingErr.message}`);
      report.validation.valid = false;
    } else {
      const existingList = (
        Array.isArray(existingRows) ? existingRows : []
      ) as Array<{
        trade_id: string;
        signal_id: string;
        symbol: string;
        side: string;
        status: string;
        entry_price: number;
        stop_loss_price: number;
        target_price: number;
        quantity: number;
      }>;
      const byTradeId = new Map(existingList.map((r) => [String(r.trade_id), r]));
      const openBySymbol = new Map(
        existingList.filter((r) => r.status === "OPEN").map((r) => [String(r.symbol), r])
      );
      const bySignalId = new Map(existingList.map((r) => [String(r.signal_id), r]));

      const alreadyImported: string[] = [];
      const missing: string[] = [];
      const conflicts: Array<{ tradeId: string; symbol: string; reason: string }> = [];

      const approxEq = (a: number, b: number) => Math.abs(Number(a) - Number(b)) <= 0.01;

      for (const pos of openPositions) {
        const hitById = byTradeId.get(pos.tradeId);
        if (hitById) {
          if (hitById.status !== "OPEN") {
            conflicts.push({
              tradeId: pos.tradeId,
              symbol: pos.symbol,
              reason: `Existing production trade ${pos.tradeId} has status=${String(hitById.status)}; refusing to reopen.`,
            });
            continue;
          }
          const matches =
            String(hitById.symbol) === pos.symbol &&
            String(hitById.side) === pos.side &&
            Number(hitById.quantity) === pos.quantity &&
            approxEq(Number(hitById.entry_price), pos.entryPrice) &&
            approxEq(Number(hitById.stop_loss_price), pos.stopLossPrice) &&
            approxEq(Number(hitById.target_price), pos.targetPrice ?? 0);
          if (matches) {
            alreadyImported.push(pos.tradeId);
          } else {
            conflicts.push({
              tradeId: pos.tradeId,
              symbol: pos.symbol,
              reason: `Existing production trade ${pos.tradeId} differs in symbol/side/qty/entry/SL/TP.`,
            });
          }
          continue;
        }

        const hitOpenSym = openBySymbol.get(pos.symbol);
        if (hitOpenSym) {
          conflicts.push({
            tradeId: pos.tradeId,
            symbol: pos.symbol,
            reason: `Symbol ${pos.symbol} already has OPEN production trade ${String(hitOpenSym.trade_id)}.`,
          });
          continue;
        }

        const hitSignal = pos.originatingSignalId ? bySignalId.get(pos.originatingSignalId) : undefined;
        if (hitSignal) {
          conflicts.push({
            tradeId: pos.tradeId,
            symbol: pos.symbol,
            reason: `Signal ${pos.originatingSignalId} already exists on production trade ${String(hitSignal.trade_id)}.`,
          });
          continue;
        }

        missing.push(pos.tradeId);
      }

      report.reconciliation.alreadyImportedTradeIds = alreadyImported;
      report.reconciliation.missingTradeIds = missing;
      report.reconciliation.conflictingRecords = conflicts;
    }
  }

  if (dryRun) {
    return report;
  }

  if (options?.confirmImport !== true || options?.authorizeExecution !== true) {
    throw new Error(
      "OPERATOR_AUTHORIZATION_REQUIRED: Live import requires confirmImport=true and authorizeExecution=true."
    );
  }

  if (!report.validation.valid) {
    throw new Error(`Import validation failed: ${errors.join("; ")}`);
  }

  if (!isSupabaseConfigured()) {
    throw new Error("Supabase is not configured for live import.");
  }

  const client = getAdminSupabaseClient();
  const { data: existingStateRow, error: stateReadErr } = await client
    .from("paper_engine_state")
    .select("engine_key, phase13_state")
    .eq("engine_key", engineKey)
    .maybeSingle();

  if (stateReadErr) {
    throw new Error(`Failed to check paper_engine_state: ${stateReadErr.message}`);
  }

  // Never overwrite existing production engine settings (Auto Paper Trading, Kill Switch, risk_settings).
  // Only seed a fail-closed row if engine_key does not exist yet; otherwise merge missing OPEN positions into phase13_state.
  if (!existingStateRow) {
    const { error: stateErr } = await client.from("paper_engine_state").insert({
      engine_key: engineKey,
      auto_paper_trading_enabled: false,
      entries_paused: false,
      scanner_status: "STOPPED",
      last_scan_time_iso: p15.data?.lastScanTimeIso ?? null,
      next_scan_time_iso: p15.data?.nextScanTimeIso ?? null,
      starting_capital_inr: p13.data?.startingCapitalInr ?? 500000,
      peak_equity_inr: p13.data?.peakEquityInr ?? 500000,
      kill_switch_active: Boolean(p14.data?.killSwitch?.isActive),
      kill_switch_state: p14.data?.killSwitch?.state ?? "ARMED",
      risk_settings: p14.data?.settings ?? {},
      phase13_state: p13.data ?? {},
      phase14_state: p14.data ?? {},
      phase15_meta: {
        activeSignals: p15.data?.activeSignals ?? [],
        tradeMetaByTradeId: p15.data?.tradeMetaByTradeId ?? {},
        telegramDeliveries: p15.data?.telegramDeliveries ?? [],
      },
      updated_at: new Date().toISOString(),
    } as never);

    if (stateErr) {
      throw new Error(`Failed to insert paper_engine_state: ${stateErr.message}`);
    }
  } else if (p13.data && openPositions.length > 0) {
    const curP13 = ((existingStateRow as { phase13_state?: PaperTradingOperationsPersistedData | null }).phase13_state ?? {}) as Partial<PaperTradingOperationsPersistedData>;
    const curPositions = Array.isArray(curP13.positions) ? curP13.positions : [];
    const curPosIds = new Set(curPositions.map((p) => p.tradeId));
    const missingForP13 = openPositions.filter((p) => !curPosIds.has(p.tradeId));
    if (missingForP13.length > 0) {
      const curSignalMap = new Map<string, string>(
        Array.isArray(curP13.processedSignalMap) ? curP13.processedSignalMap : []
      );
      for (const pos of missingForP13) {
        if (pos.originatingSignalId && !curSignalMap.has(pos.originatingSignalId)) {
          curSignalMap.set(pos.originatingSignalId, pos.tradeId);
        }
      }
      const mergedP13: PaperTradingOperationsPersistedData = {
        ...p13.data,
        positions: [...curPositions, ...missingForP13],
        processedSignalMap: Array.from(curSignalMap.entries()),
      };
      const { error: p13UpdateErr } = await client
        .from("paper_engine_state")
        .update({
          phase13_state: mergedP13,
          updated_at: new Date().toISOString(),
        } as never)
        .eq("engine_key", engineKey);

      if (p13UpdateErr) {
        throw new Error(`Failed to merge phase13_state into paper_engine_state: ${p13UpdateErr.message}`);
      }
    }
  }

  const missingSet = new Set(report.reconciliation.missingTradeIds);
  const toInsert = openPositions.filter((p) => missingSet.has(p.tradeId));

  if (toInsert.length > 0) {
    const posRows = toInsert.map((pos) => {
      const riskAtStop =
        pos.riskExposureInr ??
        Math.round(Math.abs(pos.entryPrice - pos.stopLossPrice) * pos.quantity * 100) / 100;
      const allocCap =
        pos.allocatedCapitalInr ?? Math.round(pos.entryPrice * pos.quantity * 100) / 100;
      const curPrice =
        typeof pos.currentPrice === "number" && pos.currentPrice > 0
          ? pos.currentPrice
          : pos.entryPrice;
      const unreal =
        typeof pos.unrealizedPnlInr === "number"
          ? pos.unrealizedPnlInr
          : Math.round(
              (pos.side === "LONG" ? curPrice - pos.entryPrice : pos.entryPrice - curPrice) *
                pos.quantity *
                100
            ) / 100;
      return {
        trade_id: pos.tradeId,
        engine_key: engineKey,
        signal_id: pos.originatingSignalId,
        symbol: pos.symbol,
        company_name: pos.companyName ?? "",
        sector: "UNKNOWN_ISOLATED",
        strategy: pos.strategy,
        side: pos.side,
        status: "OPEN",
        entry_price: pos.entryPrice,
        current_market_price: curPrice,
        stop_loss_price: pos.stopLossPrice,
        target_price: pos.targetPrice,
        quantity: pos.quantity,
        allocated_capital_inr: allocCap,
        risk_at_stop_inr: riskAtStop,
        unrealized_pnl_inr: unreal,
        opened_at: pos.entryTimestampIso,
        updated_at: pos.lastPriceUpdateTimestampIso ?? pos.updatedAtIso ?? pos.entryTimestampIso,
        metadata: {
          importedFrom: "paper_trading_operations_state.json",
          idempotencyKey: pos.idempotencyKey ?? null,
        },
      };
    });

    const { error: posInsertErr } = await client
      .from("paper_positions")
      .insert(posRows as never);

    if (posInsertErr) {
      throw new Error(`Failed to insert missing paper_positions: ${posInsertErr.message}`);
    }

    const sigRows = toInsert
      .filter((pos) => Boolean(pos.originatingSignalId))
      .map((pos) => ({
        signal_id: pos.originatingSignalId,
        engine_key: engineKey,
        symbol: pos.symbol,
        trade_id: pos.tradeId,
        stage: "PAPER_TRADE_OPENED",
        status_reason: "IMPORTED_FROM_LOCAL_PHASE13_STATE",
        processed_at: pos.entryTimestampIso,
        payload: {
          entryPrice: pos.entryPrice,
          stopLossPrice: pos.stopLossPrice,
          targetPrice: pos.targetPrice,
          quantity: pos.quantity,
        },
      }));

    if (sigRows.length > 0) {
      const { error: sigInsertErr } = await client
        .from("paper_processed_signals")
        .upsert(sigRows as never, { onConflict: "signal_id", ignoreDuplicates: true });

      if (sigInsertErr) {
        throw new Error(`Failed to upsert paper_processed_signals: ${sigInsertErr.message}`);
      }
    }

    report.reconciliation.importedTradeIds = toInsert.map((p) => p.tradeId);
  }

  report.executedWrite = true;
  return report;
}
