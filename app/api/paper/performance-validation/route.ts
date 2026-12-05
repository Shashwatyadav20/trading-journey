import { NextRequest, NextResponse } from "next/server";
import { paperPerformanceValidationEngine } from "../../../../backend/src/paper/PaperPerformanceValidationEngine";
import {
  authErrorToResponse,
  verifyNextApiAuth,
  type VerifyNextApiDeps,
} from "../../../../lib/auth/verifyNextApiAuth";

export const dynamic = "force-dynamic";

export async function handlePerformanceValidationGet(
  req: NextRequest,
  authDeps?: VerifyNextApiDeps
) {
  try {
    await verifyNextApiAuth(req, authDeps);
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
    const authResp = authErrorToResponse(err);
    if (authResp) return authResp;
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

export async function GET(req: NextRequest) {
  return handlePerformanceValidationGet(req);
}

