import { describe, expect, test } from "bun:test";
import { getCoverageConflictMetrics } from "@/lib/approval";

describe("Coverage conflict metrics helper", () => {
  test("computes coverage conflict metrics helper correctly", () => {
    const teamMap = new Map([
      ["emp-1", "team-eng"],
      ["emp-2", "team-eng"],
      ["emp-3", "team-eng"],
      ["emp-4", "team-product"],
    ]);

    const metrics = getCoverageConflictMetrics(
      { id: "r1", employee_id: "emp-1", date: "2026-09-28" },
      {
        employeeTeamMap: teamMap,
        pendingRequests: [
          { id: "r1", employee_id: "emp-1", date: "2026-09-28" },
          { id: "r2", employee_id: "emp-2", date: "2026-09-28" },
        ],
        approvedLeaves: [
          { employee_id: "emp-3", date: "2026-09-28" },
          { employee_id: "emp-4", date: "2026-09-28" },
        ],
      },
      [
        { id: "emp-1", team_id: "team-eng" },
        { id: "emp-2", team_id: "team-eng" },
        { id: "emp-3", team_id: "team-eng" },
        { id: "emp-4", team_id: "team-product" },
      ],
    );

    expect(metrics.teamSize).toBe(3);
    expect(metrics.approvedOutCount).toBe(1);
    expect(metrics.pendingCount).toBe(2);
    expect(metrics.isMonthEnd).toBe(true);
  });
});
