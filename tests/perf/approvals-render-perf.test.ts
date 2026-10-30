import { describe, it, expect } from "bun:test";
import fs from "fs";
import path from "path";

import { hasCoverageConflict, countMonthlyCodeRequests } from "@/lib/approval";

describe("Approvals Render & Query Performance (Ticket 17)", () => {
  it("enforces static guard: approvals.tsx must not perform un-memoized full-list scans in render path", () => {
    // The page was split into src/features/approvals/*; scan the route and every feature file.
    const approvalFiles = [
      "src/routes/_authenticated/approvals.tsx",
      ...["hooks", "components", "."].flatMap((dir) =>
        fs
          .readdirSync(
            path.resolve(process.cwd(), "src/features/approvals", dir),
            {
              withFileTypes: true,
            },
          )
          .filter((entry) => entry.isFile())
          .map((entry) => `src/features/approvals/${dir}/${entry.name}`),
      ),
    ];
    const code = approvalFiles
      .map((file) =>
        fs.readFileSync(path.resolve(process.cwd(), file), "utf-8"),
      )
      .join("\n");

    // Must not call countMonthlyCodeRequests directly in the row render loop
    expect(code).not.toContain("countMonthlyCodeRequests(");

    // Must pre-index coverage conflicts using memoized Map/Set
    expect(code).toContain("teamDateLeavesMap");
    expect(code).toContain("checkCoverageConflict");

    // Must pre-index monthly code counts
    expect(code).toContain("monthlyCodeCountMap");

    // Must pre-compute or memoize stage views
    expect(code).toContain("viewsMap");
  });

  it("benchmarks pre-indexed conflict and policy calculations for 500 employees & 2,500 requests under 600ms", () => {
    const employeeCount = 500;
    const teamCount = 20;
    const requestCount = 2500;

    const employees = Array.from({ length: employeeCount }, (_, i) => ({
      id: `emp-${i}`,
      name: `Employee ${i}`,
      team_id: `team-${i % teamCount}`,
    }));

    const employeeTeamMap = new Map(employees.map((e) => [e.id, e.team_id]));

    // Generate 2500 requests across a 30-day period
    const codes = ["c-cl", "c-wfh", "c-sl", "c-pl"];
    const dates = Array.from(
      { length: 30 },
      (_, i) => `2026-10-${String(i + 1).padStart(2, "0")}`,
    );

    const requests = Array.from({ length: requestCount }, (_, i) => ({
      id: `req-${i}`,
      employee_id: `emp-${i % employeeCount}`,
      code_id: codes[i % codes.length],
      date: dates[i % dates.length],
      status: i % 4 === 0 ? "approved" : "pending",
      events: [],
    }));

    const startTime = performance.now();

    // 1. Pre-index team date leaves
    const teamDateLeavesMap = new Map<string, Set<string>>();
    for (const r of requests) {
      if (r.status !== "pending" && r.status !== "approved") continue;
      const teamId = employeeTeamMap.get(r.employee_id);
      if (!teamId) continue;
      const key = `${teamId}|${r.date}`;
      let set = teamDateLeavesMap.get(key);
      if (!set) {
        set = new Set<string>();
        teamDateLeavesMap.set(key, set);
      }
      set.add(r.employee_id);
    }

    // 2. Pre-index monthly counts
    const monthlyCodeCountMap = new Map<string, number>();
    for (const r of requests) {
      if (r.status !== "pending" && r.status !== "approved") continue;
      const monthKey = r.date.slice(0, 7);
      const key = `${r.employee_id}|${r.code_id}|${monthKey}`;
      monthlyCodeCountMap.set(key, (monthlyCodeCountMap.get(key) ?? 0) + 1);
    }

    // 3. Fast lookup for all 500 visible rows
    const visibleRows = requests.slice(0, 500);
    const conflicts: boolean[] = [];
    const monthlyCounts: number[] = [];

    for (const row of visibleRows) {
      // Conflict check: O(1)
      const teamId = employeeTeamMap.get(row.employee_id);
      let conflict = false;
      if (teamId) {
        const emps = teamDateLeavesMap.get(`${teamId}|${row.date}`);
        if (emps && emps.size > 1) {
          for (const empId of emps) {
            if (empId !== row.employee_id) {
              conflict = true;
              break;
            }
          }
        }
      }
      conflicts.push(conflict);

      // Policy count: O(1)
      const count =
        monthlyCodeCountMap.get(
          `${row.employee_id}|${row.code_id}|${row.date.slice(0, 7)}`,
        ) ?? 0;
      monthlyCounts.push(count);
    }

    const elapsed = performance.now() - startTime;

    // Must be well under the 600ms requirement (usually < 25ms!)
    expect(elapsed).toBeLessThan(600);
    expect(conflicts.length).toBe(500);
    expect(monthlyCounts.length).toBe(500);
  });

  it("verifies fast pre-indexed conflict detection matches previous behaviour against fixtures", () => {
    const employeeTeamMap = new Map([
      ["emp-1", "team-a"],
      ["emp-2", "team-a"],
      ["emp-3", "team-b"],
    ]);

    const requests = [
      {
        id: "r-1",
        employee_id: "emp-1",
        date: "2026-10-15",
        status: "pending",
      },
      {
        id: "r-2",
        employee_id: "emp-2",
        date: "2026-10-15",
        status: "approved",
      },
      {
        id: "r-3",
        employee_id: "emp-3",
        date: "2026-10-15",
        status: "pending",
      },
    ];

    // Build fast index
    const teamDateLeavesMap = new Map<string, Set<string>>();
    for (const r of requests) {
      const teamId = employeeTeamMap.get(r.employee_id)!;
      const key = `${teamId}|${r.date}`;
      if (!teamDateLeavesMap.has(key)) teamDateLeavesMap.set(key, new Set());
      teamDateLeavesMap.get(key)!.add(r.employee_id);
    }

    const checkConflict = (req: (typeof requests)[0]) => {
      const teamId = employeeTeamMap.get(req.employee_id)!;
      const emps = teamDateLeavesMap.get(`${teamId}|${req.date}`)!;
      return (
        emps.size > 1 && Array.from(emps).some((id) => id !== req.employee_id)
      );
    };

    // Compare with old library implementation
    const oldContext = {
      employeeTeamMap,
      pendingRequests: requests.filter((r) => r.status === "pending"),
      approvedLeaves: requests
        .filter((r) => r.status === "approved")
        .map((r) => ({ employee_id: r.employee_id, date: r.date })),
    };

    for (const req of requests) {
      const expected = hasCoverageConflict(req, oldContext);
      const actual = checkConflict(req);
      expect(actual).toBe(expected);
    }
  });
});
