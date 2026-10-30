/**
 * Single source of truth for approval-chain rules and the visible status of a
 * leave request / attendance entry. Mark Attendance, Report, My Requests and
 * the Approvals inbox all read from here.
 */

import type { Role } from "@/lib/roles";
import { holdsAtLeast, roleGrantsAtLeast } from "@/lib/permissions";
import {
  isStepInForStage,
  stageRoleMatchesActor,
} from "@/lib/approval-authority";

export type RequestStatus =
  | "pending"
  | "approved"
  | "rejected"
  | "withdrawn"
  | "cancelled";
export type VisibleStatus =
  | "applied"
  | "approved"
  | "rejected"
  | "withdrawn"
  | "cancelled";

export type ChainStage = {
  id?: string;
  stage_order: number;
  approver_role: Role;
  timeout_days: number | null;
};

export type RequestEvent = {
  id: string;
  request_id: string;
  stage_order: number | null;
  action: string;
  actor_employee_id: string | null;
  actor_role: Role | null;
  comment: string | null;
  created_at: string;
};

export type LeaveRequest = {
  id: string;
  employee_id: string;
  code_id: string;
  date: string;
  note: string | null;
  chain_id: string | null;
  current_stage: number;
  status: RequestStatus;
  visible_status: VisibleStatus;
  stage_entered_at: string;
  created_at: string;
  /** 'regularization' for an attendance correction (migration 0086). Absent on older rows. */
  request_kind?: "leave" | "regularization";
  /** Set while an employee's cancellation of an approved leave is open (migration 0083). */
  cancellation_requested_at?: string | null;
  cancellation_requested_by?: string | null;
};

/** Only a manager or HR can finalize an approval so the entry turns "approved". */
export function isFinalizingRole(role: Role | null | undefined): boolean {
  return (
    !!role &&
    (roleGrantsAtLeast([role], "manager", "request.approve", "managed") ||
      roleGrantsAtLeast([role], "hr_admin", "request.approve", "org"))
  );
}

/**
 * A chain must resolve to a finalizing stage held by a manager or HR / Admin.
 * A chain of team-lead stages alone can never produce an approved entry.
 */
export function validateChain(stages: ChainStage[]): {
  ok: boolean;
  message?: string;
} {
  if (stages.length === 0) {
    return { ok: false, message: "Add at least one approval stage." };
  }
  const ordered = [...stages].sort((a, b) => a.stage_order - b.stage_order);
  const last = ordered[ordered.length - 1]!;
  if (!isFinalizingRole(last.approver_role)) {
    return {
      ok: false,
      message:
        "The last stage must be a Manager or HR / Admin stage — a chain cannot end in a Team Lead stage.",
    };
  }
  // The final stage is where a human decides; it can never time out (L6).
  if (last.timeout_days !== null) {
    return {
      ok: false,
      message: "The last stage cannot have an auto-approve timeout.",
    };
  }
  if (
    ordered.some(
      (s) =>
        s.timeout_days !== null && (s.timeout_days < 1 || s.timeout_days > 365),
    )
  ) {
    return {
      ok: false,
      message: "Auto-approve timeouts must be between 1 and 365 days.",
    };
  }
  return { ok: true };
}

/** Out-of-band actions a skip-level manager can take, outside the configured route. */
export const SKIP_OVERRIDE_APPROVE = "skip_level_override";
export const SKIP_OVERRIDE_REJECT = "skip_level_override_rejected";

/** Someone listed as this employee's skip-level manager may override the route. */
export function isSkipLevelOverrider(
  employee: { skip_level_manager_id: string | null } | null | undefined,
  myEmployeeId: string | null | undefined,
): boolean {
  return (
    !!myEmployeeId &&
    !!employee?.skip_level_manager_id &&
    employee.skip_level_manager_id === myEmployeeId
  );
}

/**
 * "Approved" only once the last actionable stage has been decided (L4). A
 * stage decision by a manager or HR leaves the request "applied" while later
 * stages remain. A skip-level override always signs a request off.
 */
export function resolveVisibleStatus(
  status: RequestStatus,
  events: Pick<RequestEvent, "action" | "actor_role">[],
): VisibleStatus {
  if (status === "rejected") return "rejected";
  if (status === "withdrawn") return "withdrawn";
  if (status === "cancelled") return "cancelled";
  if (status === "approved") return "approved";
  const overridden = events.some((e) => e.action === SKIP_OVERRIDE_APPROVE);
  return overridden ? "approved" : "applied";
}

export const VISIBLE_STATUS_LABEL: Record<VisibleStatus, string> = {
  applied: "Applied",
  approved: "Approved",
  rejected: "Rejected",
  withdrawn: "Withdrawn",
  cancelled: "Cancelled",
};

export const EVENT_ACTION_LABEL: Record<string, string> = {
  submitted: "Submitted",
  approved: "Approved",
  auto_approved: "Auto-approved (timeout)",
  skipped: "Skipped (no active approver)",
  rejected: "Rejected",
  withdrawn: "Withdrawn",
  cancellation_requested: "Cancellation requested",
  cancellation_rejected: "Cancellation rejected",
  cancellation_approved: "Cancellation approved",
  [SKIP_OVERRIDE_APPROVE]: "Approved by skip-level manager (override)",
  [SKIP_OVERRIDE_REJECT]: "Rejected by skip-level manager (override)",
  escalated_to_admin:
    "Escalated to HR / Admin (no active approver on the chain)",
  needs_review: "Needs HR / Admin review (no eligible approver)",
};

/** Attendance cell styling with CSS custom properties for dual-theme calibration. */
export function cellStyle(
  visible: VisibleStatus | null | undefined,
  color: string,
  contrast: (hex: string) => string,
): React.CSSProperties | undefined {
  if (!visible || visible === "approved") {
    return {
      "--cell-bg": color,
      "--cell-color": contrast(color),
      backgroundColor: "var(--cell-bg)",
      color: "var(--cell-color)",
    } as React.CSSProperties;
  }
  return undefined;
}

export function neutralCellClass(
  visible: VisibleStatus | null | undefined,
): string {
  if (!visible || visible === "approved") return "";
  if (visible === "applied")
    return "bg-muted text-muted-foreground border border-dashed";
  return "bg-background text-muted-foreground line-through";
}

type AwaitableRequest = {
  id: string;
  employee_id: string;
  status: RequestStatus;
  chain_id: string | null;
  current_stage: number;
};

/**
 * Requests sitting at a stage this viewer can act on. Visibility itself is
 * already scoped by RLS — this only matches the stage role.
 * Includes documented step-in (manager for team_lead stages, HR for all).
 */
export function requestsAwaiting<T extends AwaitableRequest>(
  requests: T[],
  chains: { id: string; stages: ChainStage[] }[],
  roles: Role[],
  myEmployeeId?: string | null,
): { request: T; stage: ChainStage; isStepIn?: boolean }[] {
  const chainById = new Map(chains.map((c) => [c.id, c]));
  const result: { request: T; stage: ChainStage; isStepIn?: boolean }[] = [];
  const isHr = holdsAtLeast(roles, "request.approve", "org");

  for (const request of requests) {
    if (request.status !== "pending") continue;
    if (myEmployeeId && request.employee_id === myEmployeeId) continue;
    const chain = request.chain_id
      ? chainById.get(request.chain_id)
      : undefined;
    const stage = chain?.stages.find(
      (s) => s.stage_order === request.current_stage,
    );

    if (!stage) {
      if (isHr) {
        result.push({
          request,
          stage: {
            stage_order: request.current_stage,
            approver_role: "hr_admin",
            timeout_days: null,
          },
          isStepIn: false,
        });
      }
      continue;
    }

    if (stageRoleMatchesActor(stage, roles)) {
      result.push({ request, stage, isStepIn: false });
    } else if (isStepInForStage(stage, roles)) {
      result.push({ request, stage, isStepIn: true });
    }
  }
  return result;
}

export type CoverageConflictContext = {
  employeeTeamMap?: Map<string, string | null> | Record<string, string | null>;
  pendingRequests: { id: string; employee_id: string; date: string }[];
  approvedLeaves?: { employee_id: string; date: string }[];
};

/**
 * Checks whether a leave request has a team coverage conflict.
 * A conflict occurs if another teammate on the same team has a pending request
 * or already has an approved leave on the same date. Requests from different teams do NOT conflict.
 */
export function hasCoverageConflict(
  request: { id: string; employee_id: string; date: string },
  context: CoverageConflictContext,
): boolean {
  const getTeam = (empId: string): string | null => {
    if (!context.employeeTeamMap) return null;
    if (context.employeeTeamMap instanceof Map) {
      return context.employeeTeamMap.get(empId) ?? null;
    }
    return context.employeeTeamMap[empId] ?? null;
  };

  const myTeam = getTeam(request.employee_id);
  if (!myTeam) return false;

  const otherPendingInTeam = context.pendingRequests.some(
    (other) =>
      other.id !== request.id &&
      other.date === request.date &&
      getTeam(other.employee_id) === myTeam,
  );
  if (otherPendingInTeam) return true;

  if (context.approvedLeaves) {
    const approvedInTeam = context.approvedLeaves.some(
      (approved) =>
        approved.employee_id !== request.employee_id &&
        approved.date === request.date &&
        getTeam(approved.employee_id) === myTeam,
    );
    if (approvedInTeam) return true;
  }

  return false;
}

/**
 * Calculates quantitative coverage metrics (team size, pending and approved counts, month-end status)
 * for a leave request to support graded coverage severity evaluation.
 */
export function getCoverageConflictMetrics(
  request: { id: string; employee_id: string; date: string },
  context: CoverageConflictContext,
  allEmployees?: Array<{ id: string; team_id?: string | null }>,
): {
  teamSize: number;
  approvedOutCount: number;
  pendingCount: number;
  isMonthEnd: boolean;
} {
  const getTeam = (empId: string): string | null => {
    if (!context.employeeTeamMap) return null;
    if (context.employeeTeamMap instanceof Map) {
      return context.employeeTeamMap.get(empId) ?? null;
    }
    return context.employeeTeamMap[empId] ?? null;
  };

  const myTeam = getTeam(request.employee_id);
  const teamSize =
    allEmployees && myTeam
      ? allEmployees.filter((e) => e.team_id === myTeam).length || 1
      : 1;

  const pendingCount = context.pendingRequests.filter(
    (other) =>
      other.date === request.date && getTeam(other.employee_id) === myTeam,
  ).length;

  const approvedOutCount = context.approvedLeaves
    ? context.approvedLeaves.filter(
        (approved) =>
          approved.date === request.date &&
          getTeam(approved.employee_id) === myTeam,
      ).length
    : 0;

  const day = parseInt(request.date.slice(8, 10), 10);
  const isMonthEnd = day >= 27;

  return {
    teamSize,
    approvedOutCount,
    pendingCount,
    isMonthEnd,
  };
}

/**
 * The approval route that applies to one person: the route set up for their
 * team and this leave type, otherwise the organisation-wide one for the type.
 */
export function pickChain<
  T extends { code_id: string; team_id: string | null },
>(chains: T[], codeId: string, teamId: string | null | undefined): T | null {
  const forCode = chains.filter((c) => c.code_id === codeId);
  const scoped = teamId ? forCode.find((c) => c.team_id === teamId) : undefined;
  return scoped ?? forCode.find((c) => c.team_id === null) ?? null;
}

/* --------------------------------------------- F59 policy-warning advisory */

function ordinal(n: number): string {
  const rem100 = n % 100;
  if (rem100 >= 11 && rem100 <= 13) return `${n}th`;
  switch (n % 10) {
    case 1:
      return `${n}st`;
    case 2:
      return `${n}nd`;
    case 3:
      return `${n}rd`;
    default:
      return `${n}th`;
  }
}

/**
 * F59: `leave_rules.policy_warning_threshold` was collected and stored but
 * nothing ever read it, although the glossary documents WFH/On-Duty
 * thresholds alerting approvers. Counts the employee's approved-or-pending
 * requests for this code in the request's calendar month (including the
 * request itself) and, once that count exceeds the configured threshold,
 * returns an advisory string for the approver — never a block.
 */
export function countMonthlyCodeRequests<
  T extends {
    employee_id: string;
    code_id: string;
    date: string;
    status: string;
  },
>(
  requests: T[],
  employeeId: string,
  codeId: string,
  monthKey: string, // "YYYY-MM"
): number {
  return requests.filter(
    (r) =>
      r.employee_id === employeeId &&
      r.code_id === codeId &&
      r.date.startsWith(monthKey) &&
      (r.status === "approved" || r.status === "pending"),
  ).length;
}

/**
 * Returns an advisory string like "3rd WFH day this month (limit 2)" once
 * the count exceeds the threshold, or null when there's nothing to warn
 * about (no threshold configured, or the count is still at or under it).
 * Never returns anything that should block a decision — this is advisory
 * only, per F59's resolution.
 */
export function policyWarningAdvisory(params: {
  codeLabel: string;
  monthlyCount: number;
  threshold: number | null | undefined;
}): string | null {
  const { codeLabel, monthlyCount, threshold } = params;
  if (threshold == null || threshold <= 0) return null;
  if (monthlyCount <= threshold) return null;
  return `${ordinal(monthlyCount)} ${codeLabel} day this month (limit ${threshold})`;
}

/**
 * F59 pure helper: given just `{ threshold, currentCount }` (no label),
 * returns an ordinal advisory string like "3rd day this month (limit 2)"
 * once currentCount exceeds threshold, otherwise null.
 *
 * Use `policyWarningAdvisory` when a code label is available; use this in
 * unit tests and contexts where label is not needed.
 */
export function computeLeaveThresholdWarning(params: {
  threshold: number | null;
  currentCount: number;
}): string | null {
  const { threshold, currentCount } = params;
  if (threshold == null || threshold <= 0) return null;
  if (currentCount <= threshold) return null;
  return `${ordinal(currentCount)} day this month (limit ${threshold})`;
}
