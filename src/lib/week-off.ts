/**
 * One week-off resolver (spec 4.5, bug L8). Pure: callers pass the
 * week-off columns of `salary_rules` (team rows plus the company row).
 * Pattern math lives in `isWeekOff` in ./payroll.
 */
import { isWeekOff, type WeekOffPattern } from "./payroll";

export type WeekOffRuleRow = {
  team_id: string | null;
  week_off_pattern?: string | null;
  custom_week_off_days?: number[] | null;
};

export type WeekOffRuleSource = "team" | "company_default" | "built_in_default";

export type ResolvedWeekOffRule = {
  pattern: WeekOffPattern;
  customDays: number[];
  source: WeekOffRuleSource;
};

/** Used only when HR has configured no week-off pattern at all. */
const BUILT_IN_PATTERN: WeekOffPattern = "five_day";
const BUILT_IN_CUSTOM_DAYS = [0, 6];

/**
 * The pattern that applies to a team: the team's own row if it sets a
 * pattern, else the company default row (team_id null), else five-day.
 * Mirrors the sparse inheritance in `ruleFor` (payroll.ts).
 */
export function resolveWeekOffRule(
  teamId: string | null,
  rules: WeekOffRuleRow[],
): ResolvedWeekOffRule {
  const company = rules.find((r) => !r.team_id);
  const team = teamId ? rules.find((r) => r.team_id === teamId) : undefined;
  const companyCustom = company?.custom_week_off_days ?? BUILT_IN_CUSTOM_DAYS;

  if (team?.week_off_pattern) {
    return {
      pattern: team.week_off_pattern as WeekOffPattern,
      customDays: team.custom_week_off_days ?? companyCustom,
      source: "team",
    };
  }
  if (company?.week_off_pattern) {
    return {
      pattern: company.week_off_pattern as WeekOffPattern,
      customDays: companyCustom,
      source: "company_default",
    };
  }
  return {
    pattern: BUILT_IN_PATTERN,
    customDays: BUILT_IN_CUSTOM_DAYS,
    source: "built_in_default",
  };
}

/** True when `date` (YYYY-MM-DD) is a scheduled week-off for the employee. */
export function resolveWeekOff(
  employee: { team_id: string | null },
  date: string,
  rules: WeekOffRuleRow[],
): boolean {
  const rule = resolveWeekOffRule(employee.team_id, rules);
  return isWeekOff(date, rule.pattern, rule.customDays);
}

/** A day test for one employee, for helpers that take a predicate. */
export function weekOffTest(
  employee: { team_id: string | null },
  rules: WeekOffRuleRow[],
): (iso: string) => boolean {
  return (iso) => resolveWeekOff(employee, iso, rules);
}

/** A day test for the company default (no employee team). */
export function companyWeekOffTest(
  rules: WeekOffRuleRow[],
): (iso: string) => boolean {
  return weekOffTest({ team_id: null }, rules);
}
