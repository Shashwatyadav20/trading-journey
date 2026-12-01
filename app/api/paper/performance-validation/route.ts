import { NextResponse } from "next/server";
import { paperPerformanceValidationEngine } from "../../../../backend/src/paper/PaperPerformanceValidationEngine";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const report = paperPerformanceValidationEngine.generateValidationReport();
    return NextResponse.json({
      ok: true,
      liveTrading: false,
      brokerExecution: false,
      realBrokerOrders: 0,
      paperTradingOnly: true,
      failClosedOnRiskFailure: true,
      report,
    });
  } catch (err: unknown) {
    return NextResponse.json(
      {
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : "Failed to generate Phase 18 Paper Trading Performance Validation Report",
      },
      { status: 500 }
    );
  }
}

