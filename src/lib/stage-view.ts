/**
 * Turns a request plus its approval route into a stage-by-stage picture:
 * who approves each stage, what already happened there, and when an
 * undecided stage auto-advances. Used by the Approvals queue.
 */

import type { ChainStage, RequestEvent } from "@/lib/approval";
import { ROLE_LABEL, type Role } from "@/lib/roles";

type StageState = "done" | "current" | "upcoming";

export type StageView = {
  stage: ChainStage;
  state: StageState;
  approvers: string[];
  events: RequestEvent[];
  dueAt: string | null;
  overdue: boolean;
  daysLeft: number | null;
};

export type StagePeople = {
  employees: {
    id: string;
    name: string;
    user_id: string | null;
    status: string;
    active: boolean;
  }[];
  rolesByUser: Map<string, Role[]>;
  teams: { id: string; lead_employee_id: string | null }[];
  managerLinks: { manager_employee_id: string; team_id: string }[];
};

function hasRole(people: StagePeople, userId: string | null, role: Role) {
  return !!userId && (people.rolesByUser.get(userId) ?? []).includes(role);
}

/** Names of the people who can act on one stage for one employee's team. */
export function approversForStage(
  people: StagePeople,
  stage: ChainStage,
  targetTeamId: string | null,
): string[] {
  const byId = new Map(people.employees.map((e) => [e.id, e]));
  const usable = (id: string | null | undefined) => {
    const person = id ? byId.get(id) : undefined;
    if (!person || !person.active || !person.user_id) return null;
    return person.status === "active"
      ? person.name
      : `${person.name} (not signed in yet)`;
  };

  if (stage.approver_role === "hr_admin") {
    return people.employees
      .filter((e) => e.active && hasRole(people, e.user_id, "hr_admin"))
      .map((e) =>
        e.status === "active" ? e.name : `${e.name} (not signed in yet)`,
      );
  }
  if (stage.approver_role === "team_lead") {
    const team = people.teams.find((t) => t.id === targetTeamId);
    const name = usable(team?.lead_employee_id);
    return name ? [name] : [];
  }
  return people.managerLinks
    .filter((l) => l.team_id === targetTeamId)
    .map((l) => usable(l.manager_employee_id))
    .filter((n): n is string => !!n);
}

export function describeStages(input: {
  stages: ChainStage[];
  events: RequestEvent[];
  currentStage: number;
  status: string;
  stageEnteredAt: string;
  targetTeamId: string | null;
  people: StagePeople;
  now?: number;
}): StageView[] {
  const now = input.now ?? Date.now();
  const ordered = [...input.stages].sort(
    (a, b) => a.stage_order - b.stage_order,
  );

  return ordered.map((stage) => {
    const events = input.events.filter(
      (e) => e.stage_order === stage.stage_order,
    );
    const state: StageState =
      events.length > 0 || stage.stage_order < input.currentStage
        ? "done"
        : stage.stage_order === input.currentStage && input.status === "pending"
          ? "current"
          : stage.stage_order === input.currentStage
            ? "done"
            : "upcoming";

    let dueAt: string | null = null;
    let overdue = false;
    let daysLeft: number | null = null;
    if (state === "current" && stage.timeout_days !== null) {
      const due =
        new Date(input.stageEnteredAt).getTime() +
        stage.timeout_days * 86_400_000;
      dueAt = new Date(due).toISOString();
      overdue = due <= now;
      daysLeft = Math.ceil((due - now) / 86_400_000);
    }

    return {
      stage,
      state,
      approvers: approversForStage(input.people, stage, input.targetTeamId),
      events,
      dueAt,
      overdue,
      daysLeft,
    };
  });
}

export function escalationLabel(view: StageView): string | null {
  if (view.state !== "current") return null;
  if (view.stage.timeout_days === null) return "No auto-escalation";
  if (view.overdue) return "Overdue — auto-approves on the next daily run";
  return `Auto-approves in ${Math.max(1, view.daysLeft ?? 0)} day(s)`;
}

/**
 * Summarizes the current sign-off status of a leave request for display in
 * My Requests and audit tables, truthfully reflecting the real actor role and stage.
 */
export function getStageSummary(
  events: RequestEvent[],
  status: string,
  options?: {
    currentStage?: number;
    nameOf?: (employeeId: string | null) => string | null | undefined;
  },
): string {
  if (status === "withdrawn") return "Withdrawn by you";
  if (status === "cancelled") return "Cancelled";
  if (status === "rejected") {
    const rejectEvent = events.find(
      (e) =>
        e.action === "rejected" || e.action === "skip_level_override_rejected",
    );
    return rejectEvent?.comment
      ? `Rejected: ${rejectEvent.comment}`
      : "Rejected";
  }
  if (status === "approved") {
    const lastEvent = events
      .filter(
        (e) =>
          e.action === "approved" ||
          e.action === "auto_approved" ||
          e.action === "skip_level_override",
      )
      .at(-1);
    if (!lastEvent) return "Approved";
    if (lastEvent.action === "auto_approved") {
      return "Auto-approved by timeout";
    }
    if (lastEvent.action === "skip_level_override") {
      return "Approved by skip-level manager (override)";
    }
    const resolvedName = options?.nameOf
      ? options.nameOf(lastEvent.actor_employee_id)
      : null;
    const roleLabel = lastEvent.actor_role
      ? ROLE_LABEL[lastEvent.actor_role]
      : null;
    const actor =
      roleLabel && resolvedName
        ? `${roleLabel} (${resolvedName})`
        : resolvedName || roleLabel || "HR / Admin";
    return `Approved by ${actor}`;
  }

  // Pending status
  const approvalEvents = events.filter((e) => e.action === "approved");
  const skipEvents = events.filter((e) => e.action === "skipped");
  const escalated = events.find((e) => e.action === "escalated_to_admin");

  if (escalated) {
    return "Escalated to HR / Admin • Awaiting decision";
  }

  if (approvalEvents.length > 0) {
    const lastApprover = approvalEvents.at(-1);
    const resolvedName = options?.nameOf
      ? options.nameOf(lastApprover?.actor_employee_id ?? null)
      : null;
    const roleLabel = lastApprover?.actor_role
      ? ROLE_LABEL[lastApprover.actor_role]
      : "Approver";
    const actor = resolvedName || roleLabel;
    return `Signed off by ${actor} • Waiting for the next step`;
  }

  if (skipEvents.length > 0) {
    const lastSkipped = skipEvents.at(-1);
    const nextStage = (lastSkipped?.stage_order ?? 1) + 1;
    return `Step ${lastSkipped?.stage_order} skipped • Waiting for step ${options?.currentStage ?? nextStage}`;
  }

  if (options?.currentStage && options.currentStage > 1) {
    return `Waiting for step ${options.currentStage}`;
  }

  return "Waiting for first sign-off";
}
