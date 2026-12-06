import { recordAuditLog } from "./security";
import { holdsAtLeast, ROLE_KEYS, type RoleKey } from "./permissions";

function isRoleKey(value: string): value is RoleKey {
  return ROLE_KEYS.some((key) => key === value);
}

/**
 * Deterministic rule tags for attendance overrides.
 *
 * Replaces the former TypeSafe-scored override integrity check. Each rule is a
 * plain boolean condition; no scores or probabilities are produced.
 */

export type OverrideRuleTag =
  "self_edit" | "older_than_60_days" | "during_draft_run" | "non_hr_override";

export type OverrideRuleParams = {
  actorUserId: string;
  actorEmployeeId: string;
  actorRoles: string[];
  targetEmployeeId: string;
  date: string;
  today: string;
  codeShort: string | null;
  /**
   * True when a finalized or published payroll run locks this date
   * (the `hasLockedRun` value from payrollLockState).
   *
   * Note: the old call sites passed `lockedState.hasLockedRun` as
   * `isPayrollRunOpen`, which had the opposite meaning. This parameter is named
   * for what the value actually says, and the rules below negate it where
   * "open" is needed.
   */
  isPayrollLocked: boolean;
};

/**
 * Calendar-day difference between two YYYY-MM-DD dates (rounded up).
 */
function calendarDaysBetween(dateStr: string, todayStr: string): number {
  const diffTime = Math.abs(
    new Date(todayStr).getTime() - new Date(dateStr).getTime(),
  );
  return Math.ceil(diffTime / (1000 * 60 * 60 * 24));
}

/**
 * Returns the rule tags that apply to an override. Empty array means none apply.
 *
 * - self_edit: the actor is the employee whose record is being overridden.
 * - older_than_60_days: the record date is more than 60 days from today.
 * - during_draft_run: no finalized or published payroll run locks the date.
 * - non_hr_override: the actor does not hold company-wide people.edit reach.
 */
export function overrideRuleTags(
  params: OverrideRuleParams,
): OverrideRuleTag[] {
  const tags: OverrideRuleTag[] = [];

  if (params.actorEmployeeId === params.targetEmployeeId) {
    tags.push("self_edit");
  }
  if (calendarDaysBetween(params.date, params.today) > 60) {
    tags.push("older_than_60_days");
  }
  if (!params.isPayrollLocked) {
    tags.push("during_draft_run");
  }
  // Company-wide edit reach: the same people who may edit employee records.
  if (
    !holdsAtLeast(params.actorRoles.filter(isRoleKey), "people.edit", "org")
  ) {
    tags.push("non_hr_override");
  }

  return tags;
}

/**
 * Computes the override rule tags and, when any apply, writes them to the
 * audit log as an `override_rule_tags` row. Returns the tags.
 */
export async function recordOverrideRuleTags(
  db: unknown,
  params: OverrideRuleParams,
): Promise<OverrideRuleTag[]> {
  const rules = overrideRuleTags(params);

  if (rules.length > 0) {
    await recordAuditLog(db, {
      actorUserId: params.actorUserId,
      action: "override_rule_tags",
      entityType: "attendance_entries",
      entityId: `${params.targetEmployeeId}:${params.date}`,
      metadata: {
        rules,
        actorRoles: params.actorRoles,
        date: params.date,
        codeShort: params.codeShort,
      },
    });
  }

  return rules;
}
