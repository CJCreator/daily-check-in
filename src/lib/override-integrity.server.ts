import { noul, score } from "@typesafe-ai/sdk";
import { recordAuditLog } from "./security";
import { getTypeSafeClient } from "./typesafe.server";

export type OverrideIntegrityParams = {
  actorUserId: string;
  actorEmployeeId: string;
  actorRoles: string[];
  targetEmployeeId: string;
  date: string;
  today: string;
  codeShort: string | null;
  reason?: string | null;
  isPayrollRunOpen?: boolean;
};

export type OverrideIntegrityResult = {
  suspicionScore: number;
  suspicionLevel: "routine_correction" | "notable" | "review_required";
  flaggedForReview: boolean;
  complianceRiskProb: number;
  reasons: string[];
};

/**
 * Calculates calendar day difference between two YYYY-MM-DD dates.
 */
function diffDays(dateStr: string, todayStr: string): number {
  const d1 = new Date(dateStr);
  const d2 = new Date(todayStr);
  const diffTime = Math.abs(d2.getTime() - d1.getTime());
  return Math.ceil(diffTime / (1000 * 60 * 60 * 24));
}

/**
 * Deterministic fallback logic when TypeSafe client is not configured or fails.
 */
export function fallbackEvaluateOverrideIntegrity(
  params: OverrideIntegrityParams,
): OverrideIntegrityResult {
  const daysAgo = diffDays(params.date, params.today);
  const isSelf = params.actorEmployeeId === params.targetEmployeeId;
  const reasons: string[] = [];

  let suspicionScore = 0.2;
  let suspicionLevel: "routine_correction" | "notable" | "review_required" =
    "routine_correction";

  if (isSelf) {
    suspicionScore = 2.0;
    suspicionLevel = "review_required";
    reasons.push("Self-override attempted on past record");
  } else if (daysAgo > 90 && params.isPayrollRunOpen) {
    suspicionScore = 2.0;
    suspicionLevel = "review_required";
    reasons.push(
      `Override on historical record (${daysAgo} days ago) while payroll run is active`,
    );
  } else if (daysAgo > 60) {
    suspicionScore = 1.2;
    suspicionLevel = "notable";
    reasons.push(`Override on record more than 60 days ago (${daysAgo} days)`);
  } else if (
    params.isPayrollRunOpen &&
    !params.actorRoles.includes("hr_admin")
  ) {
    suspicionScore = 1.0;
    suspicionLevel = "notable";
    reasons.push(
      "Non-HR approver override during open payroll calculation period",
    );
  }

  return {
    suspicionScore,
    suspicionLevel,
    flaggedForReview: suspicionScore >= 1.5,
    complianceRiskProb:
      suspicionScore >= 1.5 ? 0.8 : suspicionScore >= 1.0 ? 0.4 : 0.1,
    reasons,
  };
}

/**
 * Evaluates the integrity risk of an attendance override using TypeSafe System One.
 */
export async function evaluateOverrideIntegrity(
  params: OverrideIntegrityParams,
): Promise<OverrideIntegrityResult> {
  const client = getTypeSafeClient();
  const daysAgo = diffDays(params.date, params.today);
  const isSelf = params.actorEmployeeId === params.targetEmployeeId;

  if (!client) {
    return fallbackEvaluateOverrideIntegrity(params);
  }

  try {
    const response = await client.systemOne({
      state: {
        actor_roles: params.actorRoles,
        is_self_override: isSelf,
        days_ago: daysAgo,
        target_date: params.date,
        code: params.codeShort ?? "CLEARED",
        override_reason: params.reason ?? "None provided",
        payroll_run_open: Boolean(params.isPayrollRunOpen),
      },
      questions: {
        suspicion: score(
          "How suspicious is this attendance override combination from a payroll-integrity and audit compliance perspective?",
          ["routine_correction", "notable", "review_required"],
        ),
        compliance_risk: noul(
          "Does this override pattern warrant formal compliance review or potential payroll audit investigation?",
        ),
      },
    });

    const suspicionScore = response.answers.suspicion.score;
    const complianceRiskProb = response.answers.compliance_risk.noul;

    let suspicionLevel: "routine_correction" | "notable" | "review_required" =
      "routine_correction";
    if (suspicionScore >= 1.5 || complianceRiskProb >= 0.7) {
      suspicionLevel = "review_required";
    } else if (suspicionScore >= 0.7 || complianceRiskProb >= 0.4) {
      suspicionLevel = "notable";
    }

    const reasons: string[] = [];
    if (suspicionLevel === "review_required") {
      reasons.push("TypeSafe flagged high suspicion on override parameters");
    } else if (suspicionLevel === "notable") {
      reasons.push("Notable override activity flagged for audit awareness");
    }

    return {
      suspicionScore,
      suspicionLevel,
      flaggedForReview: suspicionLevel === "review_required",
      complianceRiskProb,
      reasons,
    };
  } catch {
    return fallbackEvaluateOverrideIntegrity(params);
  }
}

/**
 * Evaluates override integrity and silently records an audit alert if flagged for review.
 */
export async function auditCheckOverrideIntegrity(
  db: any,
  params: OverrideIntegrityParams,
): Promise<OverrideIntegrityResult> {
  const result = await evaluateOverrideIntegrity(params);

  if (result.flaggedForReview) {
    await recordAuditLog(db, {
      actorUserId: params.actorUserId,
      action: "override_integrity_flag",
      entityType: "attendance_entries",
      entityId: `${params.targetEmployeeId}:${params.date}`,
      metadata: {
        suspicionScore: result.suspicionScore,
        suspicionLevel: result.suspicionLevel,
        complianceRiskProb: result.complianceRiskProb,
        reasons: result.reasons,
        actorRoles: params.actorRoles,
        date: params.date,
        codeShort: params.codeShort,
      },
    });
  }

  return result;
}
