import "dotenv/config";
import { marketUniverseService } from "../src/ai/discovery/MarketUniverseService";
import { top5DiscoveryEngine } from "../src/ai/discovery/Top5DiscoveryEngine";
import { getAdminSupabaseClient } from "../src/db/supabaseClient";

const DEFAULT_SCAN_ID = "d5387305-4113-4b05-b284-5c3eee1f22f2";

function getArg(name: string): string | undefined {
  const prefix = `--${name}=`;
  const hit = process.argv.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : undefined;
}

async function main() {
  const scanId = getArg("scanId") ?? DEFAULT_SCAN_ID;
  const batchSize = Math.min(Math.max(Number(getArg("batchSize") ?? "100"), 1), 100);
  const delayMs = Math.max(Number(getArg("delayMs") ?? "1500"), 500);
  const supabase = getAdminSupabaseClient();

  const restored = await marketUniverseService.loadUniverseFromSupabase();
  if (restored === 0) {
    throw new Error("Persisted universe is empty in Supabase.");
  }

  const { data: initialRow, error: initErr } = await (supabase as any)
    .from("market_discovery_scans")
    .select("id, user_id, cursor_offset, scanned_count, succeeded_count, failed_count, total_universe_count, completion_pct")
    .eq("id", scanId)
    .single();
  if (initErr || !initialRow) {
    throw new Error(`Scan ${scanId} not found in Supabase: ${initErr?.message}`);
  }

  console.log(
    `START_AUTONOMOUS_RESUME: scanId=${scanId} universe=${restored} cursor=${initialRow.cursor_offset} succeeded=${initialRow.succeeded_count} failed=${initialRow.failed_count} completion=${initialRow.completion_pct}%`
  );

  let batchNum = 0;
  let prevCursor = Number(initialRow.cursor_offset ?? 0);

  while (prevCursor < restored) {
    batchNum += 1;
    const res = await top5DiscoveryEngine.resumeDiscoveryScan({
      scanId,
      userId: initialRow.user_id,
      batchSize,
      retryFailed: false,
    });

    // Verify persisted progress in Supabase after every batch
    const { data: persisted, error: verifyErr } = await (supabase as any)
      .from("market_discovery_scans")
      .select("cursor_offset, scanned_count, succeeded_count, failed_count, completion_pct, status, scan_completeness, published_final_top5")
      .eq("id", scanId)
      .single();
    if (verifyErr || !persisted) {
      throw new Error(`Failed to verify Supabase persistence after batch ${batchNum}: ${verifyErr?.message}`);
    }

    const pending = Math.max(0, restored - Number(persisted.cursor_offset));
    console.log(
      `BATCH_${batchNum}: scanned=${persisted.scanned_count}/${restored} (${persisted.completion_pct}%) succeeded=${persisted.succeeded_count} failed=${persisted.failed_count} pending=${pending} cursor=${persisted.cursor_offset} published=${persisted.published_final_top5}`
    );

    if (Number(persisted.cursor_offset) <= prevCursor && pending > 0) {
      throw new Error(
        `Zero-progress guard triggered at cursor=${prevCursor}. Stopping safely.`
      );
    }
    prevCursor = Number(persisted.cursor_offset);

    if (pending > 0) {
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }

  // Final status read
  const { data: finalRow } = await (supabase as any)
    .from("market_discovery_scans")
    .select("*")
    .eq("id", scanId)
    .single();

  console.log(
    "FINAL_SCAN_STATE:",
    JSON.stringify(
      {
        scanId: finalRow.id,
        status: finalRow.status,
        scanCompleteness: finalRow.scan_completeness,
        publishedFinalTop5: finalRow.published_final_top5,
        completionPct: finalRow.completion_pct,
        totalUniverseCount: finalRow.total_universe_count,
        scannedCount: finalRow.scanned_count,
        succeededCount: finalRow.succeeded_count,
        failedCount: finalRow.failed_count,
        cursorOffset: finalRow.cursor_offset,
        failedSymbols: finalRow.failed_symbols,
        topPicks: (finalRow.top_picks || []).map((p: any) => ({
          rank: p.rank,
          symbol: p.symbol,
          companyName: p.companyName,
          exchange: p.exchange,
          marketCapCategory: p.marketCapCategory,
          sector: p.sector,
          compositeResearchScore: p.compositeResearchScore,
          evidenceConfidence: p.evidenceConfidence,
        })),
      },
      null,
      2
    )
  );
}

main().catch((err) => {
  console.error("AUTONOMOUS_SCAN_ERROR:", err instanceof Error ? err.message : err);
  process.exit(1);
});
