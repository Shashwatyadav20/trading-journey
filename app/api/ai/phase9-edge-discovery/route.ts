import { NextResponse } from "next/server";
import fs from "node:fs";
import path from "node:path";
import type { Phase9EdgeDiscoveryReport } from "../../../../lib/ai/aiPhase9EdgeDiscoveryTypes";

function resolvePhase9ReportPath(): string | null {
  const candidates = [
    path.resolve(process.cwd(), "backend/data/research/phase9_edge_discovery_report.json"),
    path.resolve(process.cwd(), "data/research/phase9_edge_discovery_report.json"),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

export async function GET() {
  try {
    const filePath = resolvePhase9ReportPath();
    if (!filePath) {
      return NextResponse.json(
        {
          ok: false,
          error: "Phase 9 4H Edge Discovery & Robustness report artifact not found on disk.",
        },
        { status: 404 }
      );
    }

    const report = JSON.parse(
      fs.readFileSync(filePath, "utf8")
    ) as Phase9EdgeDiscoveryReport;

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
            : "Failed to load Phase 9 4H Edge Discovery report",
      },
      { status: 500 }
    );
  }
}

