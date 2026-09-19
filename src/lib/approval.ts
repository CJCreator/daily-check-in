/**
 * Single source of truth for approval-chain rules and the visible status of a
 * leave request / attendance entry. Mark Attendance, Report, My Requests and
 * the Approvals inbox all read from here.
 */

import type { Role } from "@/lib/roles";

export type RequestStatus = "pending" | "approved" | "rejected" | "withdrawn";
export type VisibleStatus = "applied" | "approved" | "rejected" | "withdrawn";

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
};

/** Only these roles can finalize an approval so the entry turns "approved". */
export const FINALIZING_ROLES: Role[] = ["manager", "hr_admin"];

export function isFinalizingRole(role: Role | null | undefined): boolean {
  return !!role && FINALIZING_ROLES.includes(role);
}

/**
 * A chain must resolve to a finalizing stage held by a manager or HR / Admin.
 * A chain of team-lead stages alone can never produce an approved entry.
 */
export function validateChain(stages: ChainStage[]): { ok: boolean; message?: string } {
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
  if (
    ordered.some((s) => s.timeout_days !== null && (s.timeout_days < 1 || s.timeout_days > 365))
  ) {
    return { ok: false, message: "Auto-approve timeouts must be between 1 and 365 days." };
  }
  return { ok: true };
}

/**
 * A skipped stage is *not* an approval — nobody decided anything. Only a real
 * decision (manual or by timeout) can colour the day in.
 */
const APPROVING_ACTIONS = new Set(["approved", "auto_approved"]);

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
 * Applied until an approving event (manual or by timeout) is recorded whose
 * actor role at the time of the action was manager or hr_admin.
 */
export function resolveVisibleStatus(
  status: RequestStatus,
  events: Pick<RequestEvent, "action" | "actor_role">[],
): VisibleStatus {
  if (status === "rejected") return "rejected";
  if (status === "withdrawn") return "withdrawn";
  // The route only reaches "approved" once every stage has been decided.
  if (status === "approved") return "approved";
  const finalized = events.some(
    (e) =>
      // A skip-level override always signs a request off, whatever stage it sat on.
      e.action === SKIP_OVERRIDE_APPROVE ||
      (APPROVING_ACTIONS.has(e.action) && isFinalizingRole(e.actor_role)),
  );
  return finalized ? "approved" : "applied";
}

export const VISIBLE_STATUS_LABEL: Record<VisibleStatus, string> = {
  applied: "Applied",
  approved: "Approved",
  rejected: "Rejected",
  withdrawn: "Withdrawn",
};

export const EVENT_ACTION_LABEL: Record<string, string> = {
  submitted: "Submitted",
  approved: "Approved",
  auto_approved: "Auto-approved (timeout)",
  skipped: "Skipped (no active approver)",
  rejected: "Rejected",
  withdrawn: "Withdrawn",
  [SKIP_OVERRIDE_APPROVE]: "Approved by skip-level manager (override)",
  [SKIP_OVERRIDE_REJECT]: "Rejected by skip-level manager (override)",
  escalated_to_admin: "Escalated to HR / Admin (no active approver on the chain)",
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

export function neutralCellClass(visible: VisibleStatus | null | undefined): string {
  if (!visible || visible === "approved") return "";
  if (visible === "applied") return "bg-muted text-muted-foreground border border-dashed";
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
 */
export function requestsAwaiting<T extends AwaitableRequest>(
  requests: T[],
  chains: { id: string; stages: ChainStage[] }[],
  roles: Role[],
  myEmployeeId?: string | null,
): { request: T; stage: ChainStage }[] {
  const chainById = new Map(chains.map((c) => [c.id, c]));
  const result: { request: T; stage: ChainStage }[] = [];
  for (const request of requests) {
    if (request.status !== "pending") continue;
    if (myEmployeeId && request.employee_id === myEmployeeId) continue;
    const chain = request.chain_id ? chainById.get(request.chain_id) : undefined;
    const stage = chain?.stages.find((s) => s.stage_order === request.current_stage);
    const isHr = roles.includes("hr_admin");
    if (!stage) {
      if (isHr) {
        result.push({
          request,
          stage: {
            stage_order: request.current_stage,
            approver_role: "hr_admin",
            timeout_days: null,
          },
        });
      }
      continue;
    }
    if (!isHr && !roles.includes(stage.approver_role)) continue;
    result.push({ request, stage });
  }
  return result;
}

/**
 * The approval route that applies to one person: the route set up for their
 * team and this leave type, otherwise the organisation-wide one for the type.
 */
export function pickChain<T extends { code_id: string; team_id: string | null }>(
  chains: T[],
  codeId: string,
  teamId: string | null | undefined,
): T | null {
  const forCode = chains.filter((c) => c.code_id === codeId);
  const scoped = teamId ? forCode.find((c) => c.team_id === teamId) : undefined;
  return scoped ?? forCode.find((c) => c.team_id === null) ?? null;
}
