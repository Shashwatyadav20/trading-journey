import { NextRequest, NextResponse } from "next/server";
import {
  centralizedRiskManagementEngine,
  type CentralizedRiskEntryRequest,
} from "../../../../backend/src/risk/CentralizedRiskManagementEngine";
import type { KillSwitchTriggerSource } from "../../../../lib/risk/centralizedRiskTypes";
import {
  authErrorToResponse,
  verifyNextApiAuth,
} from "../../../../lib/auth/verifyNextApiAuth";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    await verifyNextApiAuth(req);
    const snapshot = centralizedRiskManagementEngine.getSnapshot();
    return NextResponse.json({
      ok: true,
      liveTradingEnabled: false,
      brokerExecutionEnabled: false,
      snapshot,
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
            : "Failed to load Phase 14 Risk Control snapshot",
      },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    await verifyNextApiAuth(req);
    const body = (await req.json()) as {
      action?: string;
      actor?: string;
      reason?: string;
      resetReason?: string;
      reviewedTriggerReason?: boolean;
      explicitConfirmation?: boolean;
      source?: KillSwitchTriggerSource;
      entry?: CentralizedRiskEntryRequest;
      settings?: Record<string, unknown>;
    };

    const actor = body.actor || "RISK_CONTROL_PANEL_USER";

    switch (body.action) {
      case "STOP_NEW_ENTRIES": {
        centralizedRiskManagementEngine.setManualEntryStop({
          stopped: true,
          reason: body.reason ?? "Operator clicked STOP NEW ENTRIES",
          actor,
        });
        return NextResponse.json({
          ok: true,
          snapshot: centralizedRiskManagementEngine.getSnapshot(),
        });
      }

      case "RESUME_ENTRIES": {
        centralizedRiskManagementEngine.setManualEntryStop({
          stopped: false,
          reason: body.reason ?? "Operator clicked RESUME ENTRIES",
          actor,
        });
        return NextResponse.json({
          ok: true,
          snapshot: centralizedRiskManagementEngine.getSnapshot(),
        });
      }

      case "TRIGGER_KILL_SWITCH": {
        centralizedRiskManagementEngine.triggerKillSwitch({
          source: body.source ?? "MANUAL_EMERGENCY_BUTTON",
          reason:
            body.reason ??
            "Manual emergency Kill Switch activated from Risk Control Dashboard",
          actor,
        });
        return NextResponse.json({
          ok: true,
          snapshot: centralizedRiskManagementEngine.getSnapshot(),
        });
      }

      case "ACKNOWLEDGE_KILL_SWITCH": {
        centralizedRiskManagementEngine.acknowledgeKillSwitch({
          actor,
          reviewNote: body.reason,
        });
        return NextResponse.json({
          ok: true,
          snapshot: centralizedRiskManagementEngine.getSnapshot(),
        });
      }

      case "RESET_KILL_SWITCH": {
        centralizedRiskManagementEngine.resetKillSwitch({
          actor,
          resetReason: body.resetReason ?? body.reason ?? "",
          reviewedTriggerReason: Boolean(body.reviewedTriggerReason),
          explicitConfirmation: Boolean(body.explicitConfirmation),
        });
        return NextResponse.json({
          ok: true,
          snapshot: centralizedRiskManagementEngine.getSnapshot(),
        });
      }

      case "UPDATE_RISK_SETTINGS": {
        if (!body.settings || typeof body.settings !== "object") {
          return NextResponse.json(
            { ok: false, error: "settings object is required" },
            { status: 400 }
          );
        }
        const updated = centralizedRiskManagementEngine.updateRiskSettings({
          ...(body.settings as Record<string, number>),
          actor,
        });
        return NextResponse.json({
          ok: true,
          settings: updated,
          snapshot: centralizedRiskManagementEngine.getSnapshot(),
        });
      }

      case "EVALUATE_ENTRY_RISK": {
        if (!body.entry) {
          return NextResponse.json(
            { ok: false, error: "entry request is required" },
            { status: 400 }
          );
        }
        const evaluation =
          centralizedRiskManagementEngine.evaluatePaperTradeEntryRisk(
            body.entry
          );
        return NextResponse.json({
          ok: true,
          evaluation,
          snapshot: centralizedRiskManagementEngine.getSnapshot(),
        });
      }

      case "AUDIT_GUARDRAILS": {
        const anomalies =
          centralizedRiskManagementEngine.auditPositionsAndPortfolioGuardrails();
        return NextResponse.json({
          ok: true,
          anomalies,
          snapshot: centralizedRiskManagementEngine.getSnapshot(),
        });
      }

      default:
        return NextResponse.json(
          { ok: false, error: `Unknown risk control action: ${String(body.action)}` },
          { status: 400 }
        );
    }
  } catch (err: unknown) {
    const authResp = authErrorToResponse(err);
    if (authResp) return authResp;
    return NextResponse.json(
      {
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : "Centralized Risk Control action rejected",
      },
      { status: 400 }
    );
  }
}

