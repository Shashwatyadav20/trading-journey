import { NextResponse } from "next/server";
import fs from "node:fs";
import path from "node:path";
import type { Phase8ImpulseConsolidationResearchReport } from "../../../../lib/ai/aiImpulseConsolidationResearchTypes";

function resolvePhase8ReportPath(): string | null {
  const candidates = [
    path.resolve(process.cwd(), "backend/data/research/phase8_impulse_consolidation_research.json"),
    path.resolve(process.cwd(), "data/research/phase8_impulse_consolidation_research.json"),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

export async function GET() {
  try {
    const filePath = resolvePhase8ReportPath();
    if (!filePath) {
      return NextResponse.json(
        {
          ok: false,
          error: "Phase 8 4H Impulse + Consolidation Research report artifact not found on disk.",
        },
        { status: 404 }
      );
    }

    const report = JSON.parse(
      fs.readFileSync(filePath, "utf8")
    ) as Phase8ImpulseConsolidationResearchReport;

    return NextResponse.json({
      ok: true,
      report,
    });
  } catch (err: unknown) {
    return NextResponse.json(
      {
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : "Failed to load Phase 8 4H Impulse + Consolidation Research report",
      },
      { status: 500 }
    );
  }
}

