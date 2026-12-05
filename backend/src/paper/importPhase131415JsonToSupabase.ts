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

  const openPositions = Array.isArray(p13.data?.positions) ? p13.data.positions : [];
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
    if (!pos.tradeId || !pos.symbol || pos.entryPrice <= 0 || pos.quantity <= 0) {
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
    executedWrite: false,
  };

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
  const { error: stateErr } = await client.from("paper_engine_state").upsert(
    {
      engine_key: engineKey,
      auto_paper_trading_enabled: autoPaperSetting ?? false,
      entries_paused: Boolean(p15.data?.entriesPaused),
      scanner_status: p15.data?.scannerStatus ?? "STOPPED",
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
    } as never,
    { onConflict: "engine_key" }
  );

  if (stateErr) {
    throw new Error(`Failed to upsert paper_engine_state: ${stateErr.message}`);
  }

  report.executedWrite = true;
  return report;
}
