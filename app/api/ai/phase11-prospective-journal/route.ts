import { NextResponse } from "next/server";
import * as fs from "fs";
import * as path from "path";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const reportPath = path.resolve(
      process.cwd(),
      "backend",
      "data",
      "research",
      "phase11_prospective_signal_journal_report.json"
    );

    if (!fs.existsSync(reportPath)) {
      return NextResponse.json(
        {
          ok: false,
          error: "Phase 11 Prospective Signal Journal report not yet generated.",
        },
        { status: 404 }
      );
    }

    const raw = fs.readFileSync(reportPath, "utf-8");
    const report = JSON.parse(raw);

    return NextResponse.json({
      ok: true,
      report,
    });
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : "Failed to load Phase 11 journal report",
      },
      { status: 500 }
    );
  }
}

