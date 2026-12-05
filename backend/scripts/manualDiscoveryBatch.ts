import "dotenv/config";
import { marketUniverseService } from "../src/ai/discovery/MarketUniverseService";
import { top5DiscoveryEngine } from "../src/ai/discovery/Top5DiscoveryEngine";
import { getAdminSupabaseClient } from "../src/db/supabaseClient";

function getArg(name: string): string | undefined {
  const prefix = `--${name}=`;
  const hit = process.argv.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : undefined;
}

async function main() {
  const mode = process.argv[2] ?? "status";
  const supabase = getAdminSupabaseClient();

  const restored = await marketUniverseService.loadUniverseFromSupabase();
  if (restored === 0) {
    throw new Error("Persisted universe is empty in Supabase.");
  }

  if (mode === "status") {
    const scanId = getArg("scanId");
    const query = (supabase as any)
      .from("market_discovery_scans")
      .select(
        "id, user_id, status, scan_completeness, published_final_top5, completion_pct, total_universe_count, scanned_count, succeeded_count, failed_count, cursor_offset, started_at, completed_at"
      )
      .order("started_at", { ascending: false })
      .limit(scanId ? 1 : 5);
    const { data, error } = scanId ? await query.eq("id", scanId) : await query;
    if (error) throw new Error(error.message);

    const { count: withSector } = await (supabase as any)
      .from("market_universe_equities")
      .select("*", { count: "exact", head: true })
      .not("sector", "is", null);

    console.log(
      JSON.stringify(
        {
          universeEligible: restored,
          sectorEnriched: withSector ?? 0,
          sectorMissing: restored - (withSector ?? 0),
          scans: data,
        },
        null,
        2
      )
    );
    return;
  }

  if (mode === "discovery") {
    const scanId = getArg("scanId");
    if (!scanId) {
      throw new Error("Missing --scanId=<uuid> for manual discovery batch.");
    }
    const batchSize = Math.min(Math.max(Number(getArg("batchSize") ?? "10"), 1), 100);
    const retryFailed = getArg("retryFailed") !== "false";
    const retryOnly = getArg("retryOnly") === "true";

    const { data: scanRow, error } = await (supabase as any)
      .from("market_discovery_scans")
      .select("id, user_id")
      .eq("id", scanId)
      .single();
    if (error || !scanRow) {
      throw new Error(`Scan ${scanId} not found in Supabase: ${error?.message}`);
    }

    const res = await top5DiscoveryEngine.resumeDiscoveryScan({
      scanId: scanRow.id,
      userId: scanRow.user_id,
      batchSize,
      retryFailed,
      retryOnly,
    });

    console.log(
      JSON.stringify(
        {
          scanId: res.scanId,
          status: res.status,
          scanCompleteness: res.scanCompleteness,
          publishedFinalTop5: res.publishedFinalTop5,
          publicationLabel: res.publicationLabel,
          completionPct: res.completionPct,
          totalUniverseCount: res.totalUniverseCount,
          scannedCount: res.scannedCount,
          succeededCount: res.succeededCount,
          failedCount: res.failedCount,
          pendingCount: res.pendingCount ?? res.remainingCount,
          retryPendingCount: res.retryPendingCount ?? 0,
          cursorOffset: res.cursorOffset,
          nextCursorOffset: res.nextCursorOffset,
        },
        null,
        2
      )
    );
    return;
  }

  if (mode === "sector") {
    const batchSize = Math.min(Math.max(Number(getArg("batchSize") ?? "10"), 1), 100);
    const missingOnly = getArg("missingOnly") !== "false";
    let cursorOffset = Number(getArg("cursorOffset") ?? "0");
    if (missingOnly && !getArg("cursorOffset")) {
      const all = marketUniverseService.getAllEligible();
      const firstMissingIdx = all.findIndex((e) => !e.sector);
      cursorOffset = firstMissingIdx >= 0 ? firstMissingIdx : all.length;
    }

    const res = await marketUniverseService.enrichSectorsBatch({
      batchSize,
      cursorOffset,
    });
    console.log(
      JSON.stringify(
        {
          cursorUsed: cursorOffset,
          nextCursorOffset: res.nextCursorOffset,
          summary: res.summary,
        },
        null,
        2
      )
    );
    return;
  }

  throw new Error(`Unknown mode "${mode}". Use: status | discovery | sector`);
}

main().catch((err) => {
  console.error("MANUAL_BATCH_ERROR:", err instanceof Error ? err.message : err);
  process.exit(1);
});
