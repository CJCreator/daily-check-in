import { describe, expect, test } from "bun:test";

import {
  describeConflicts,
  findPayPeriodConflicts,
  type PayslipLike,
  type RunLike,
} from "../../src/lib/payroll-overlap";

const TEAM_A = "team-a";
const TEAM_B = "team-b";
const company: RunLike = {
  id: "c",
  period_start: "2026-09-01",
  period_end: "2026-09-30",
  team_id: null,
  status: "published",
};
const teamA: RunLike = {
  id: "a",
  period_start: "2026-09-01",
  period_end: "2026-09-30",
  team_id: TEAM_A,
  status: "finalized",
};
const teamB: RunLike = {
  id: "b",
  period_start: "2026-09-01",
  period_end: "2026-09-30",
  team_id: TEAM_B,
  status: "draft",
};
const octA: RunLike = {
  id: "o",
  period_start: "2026-10-01",
  period_end: "2026-10-31",
  team_id: TEAM_A,
  status: "draft",
};

const slip = (
  run: string,
  emp: string,
  s = "2026-09-01",
  e = "2026-09-30",
): PayslipLike => ({
  payroll_run_id: run,
  employee_id: emp,
  employee_name: emp.toUpperCase(),
  period_start: s,
  period_end: e,
});

describe("pay-period overlap detection", () => {
  test("team run inside a company-wide run is a conflict, naming shared employees", () => {
    const c = findPayPeriodConflicts(
      teamA,
      [company, teamA],
      [slip("c", "ravi"), slip("a", "ravi")],
    );
    expect(c).toHaveLength(1);
    expect(c[0]!.otherRunId).toBe("c");
    expect(c[0]!.employees.map((e) => e.name)).toEqual(["RAVI"]);
  });

  test("company run blocks publish when a team run already pays the same month", () => {
    const c = findPayPeriodConflicts(company, [company, teamA], []);
    expect(c.map((x) => x.otherRunId)).toEqual(["a"]);
    expect(describeConflicts(c)).toMatch(/Remove the duplicate run/);
  });

  test("two different teams in the same month do not conflict", () => {
    expect(
      findPayPeriodConflicts(
        teamA,
        [teamA, teamB],
        [slip("a", "x"), slip("b", "y")],
      ),
    ).toEqual([]);
  });

  test("an employee moved between teams mid-month is caught even across teams", () => {
    const c = findPayPeriodConflicts(
      teamA,
      [teamA, teamB],
      [
        slip("a", "meena", "2026-09-01", "2026-09-20"),
        slip("b", "meena", "2026-09-15", "2026-09-30"),
      ],
    );
    expect(c[0]!.employees.map((e) => e.id)).toEqual(["meena"]);
  });

  test("adjacent months never conflict", () => {
    expect(findPayPeriodConflicts(octA, [teamA, octA, company], [])).toEqual(
      [],
    );
  });

  test("a run never conflicts with itself", () => {
    expect(
      findPayPeriodConflicts(company, [company], [slip("c", "a")]),
    ).toEqual([]);
  });
});
