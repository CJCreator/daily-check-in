import { describe, expect, test } from "bun:test";
import { fallbackAssessLeaveRisk } from "@/lib/leave-risk.server";
import { fallbackEvaluateOverrideIntegrity } from "@/lib/override-integrity.server";
import { fallbackAssessCoverageSeverity } from "@/lib/coverage-severity.server";
import { fallbackTriageBlocker } from "@/lib/blocker-triage.server";
import { getCoverageConflictMetrics } from "@/lib/approval";

describe("TypeSafe Opportunity 1: Leave-Note Risk Scorer", () => {
  test("evaluates routine medical and appointment notes as routine", () => {
    const res1 = fallbackAssessLeaveRisk(
      "Doctor appointment in the morning",
      "SICK",
    );
    expect(res1.isRoutine).toBe(true);
    expect(res1.riskCategory).toBe("routine");
    expect(res1.negativeSentiment).toBe(false);

    const res2 = fallbackAssessLeaveRisk(
      "Dentist visit and fever checkup",
      "SICK",
    );
    expect(res2.isRoutine).toBe(true);
    expect(res2.riskCategory).toBe("routine");
  });

  test("evaluates empty or null notes as routine", () => {
    const resEmpty = fallbackAssessLeaveRisk("");
    expect(resEmpty.isRoutine).toBe(true);
    expect(resEmpty.riskCategory).toBe("routine");

    const resNull = fallbackAssessLeaveRisk(null);
    expect(resNull.isRoutine).toBe(true);
    expect(resNull.riskCategory).toBe("routine");
  });

  test("evaluates escalation and conflict notes with high risk and sentiment", () => {
    const resIncident = fallbackAssessLeaveRisk(
      "I need to take off due to Friday's incident and harassment dispute",
      "CASUAL",
    );
    expect(resIncident.isRoutine).toBe(false);
    expect(resIncident.riskCategory).toBe("escalate");
    expect(resIncident.negativeSentiment).toBe(true);
    expect(resIncident.riskScore).toBeGreaterThanOrEqual(1.5);

    const resGrievance = fallbackAssessLeaveRisk(
      "Unacceptable hostile management conflict emergency",
      "CASUAL",
    );
    expect(resGrievance.isRoutine).toBe(false);
    expect(resGrievance.riskCategory).toBe("escalate");
  });

  test("evaluates lengthy unclassified narrative notes as moderate for human review", () => {
    const longNote =
      "I have several personal commitments and need some time off to sort through various matters at home and attend to pending family errands across the city.";
    const res = fallbackAssessLeaveRisk(longNote, "CASUAL");
    expect(res.riskCategory).toBe("moderate");
    expect(res.isRoutine).toBe(false);
  });
});

describe("TypeSafe Opportunity 2: Attendance Override Intent Classifier", () => {
  test("evaluates normal recent manager correction as routine", () => {
    const res = fallbackEvaluateOverrideIntegrity({
      actorUserId: "user-1",
      actorEmployeeId: "emp-manager",
      actorRoles: ["manager"],
      targetEmployeeId: "emp-developer",
      date: "2026-09-20",
      today: "2026-09-24",
      codeShort: "PRESENT",
      isPayrollRunOpen: false,
    });
    expect(res.suspicionLevel).toBe("routine_correction");
    expect(res.flaggedForReview).toBe(false);
  });

  test("flags self-override attempts on past days for review", () => {
    const res = fallbackEvaluateOverrideIntegrity({
      actorUserId: "user-2",
      actorEmployeeId: "emp-hr",
      actorRoles: ["hr_admin"],
      targetEmployeeId: "emp-hr",
      date: "2026-08-10",
      today: "2026-09-24",
      codeShort: "PRESENT",
      isPayrollRunOpen: false,
    });
    expect(res.suspicionLevel).toBe("review_required");
    expect(res.flaggedForReview).toBe(true);
    expect(
      res.reasons.some((r) => r.toLowerCase().includes("self-override")),
    ).toBe(true);
  });

  test("flags historical override during active payroll run", () => {
    const res = fallbackEvaluateOverrideIntegrity({
      actorUserId: "user-3",
      actorEmployeeId: "emp-lead",
      actorRoles: ["team_lead"],
      targetEmployeeId: "emp-dev",
      date: "2026-05-15",
      today: "2026-09-24",
      codeShort: "WFH",
      isPayrollRunOpen: true,
    });
    expect(res.suspicionLevel).toBe("review_required");
    expect(res.flaggedForReview).toBe(true);
  });

  test("flags notable edits older than 60 days", () => {
    const res = fallbackEvaluateOverrideIntegrity({
      actorUserId: "user-4",
      actorEmployeeId: "emp-hr",
      actorRoles: ["hr_admin"],
      targetEmployeeId: "emp-dev",
      date: "2026-07-01",
      today: "2026-09-24",
      codeShort: "PRESENT",
      isPayrollRunOpen: false,
    });
    expect(res.suspicionLevel).toBe("notable");
  });
});

describe("TypeSafe Opportunity 3: Coverage Conflict Severity Ranker", () => {
  test("identifies critical coverage risk when >= 50% of the team is out", () => {
    const res = fallbackAssessCoverageSeverity({
      requestId: "req-1",
      teamSize: 4,
      approvedOutCount: 1,
      pendingCount: 2, // Total 3 out of 4 (75%)
    });
    expect(res.severity).toBe("critical");
    expect(res.isConflict).toBe(true);
    expect(res.score).toBeGreaterThanOrEqual(1.5);
  });

  test("identifies critical coverage in small teams when 2 or more members are out", () => {
    const res = fallbackAssessCoverageSeverity({
      requestId: "req-2",
      teamSize: 3,
      approvedOutCount: 1,
      pendingCount: 1, // 2 out of 3
    });
    expect(res.severity).toBe("critical");
    expect(res.isConflict).toBe(true);
  });

  test("identifies tight coverage when staffing ratio is stressed or near month-end", () => {
    const res = fallbackAssessCoverageSeverity({
      requestId: "req-3",
      teamSize: 10,
      approvedOutCount: 2,
      pendingCount: 1, // 3 out of 10 (30%)
    });
    expect(res.severity).toBe("tight");
    expect(res.isConflict).toBe(true);

    const monthEndRes = fallbackAssessCoverageSeverity({
      requestId: "req-4",
      teamSize: 10,
      approvedOutCount: 1,
      pendingCount: 1,
      isMonthEnd: true,
    });
    expect(monthEndRes.severity).toBe("tight");
  });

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

describe("TypeSafe Opportunity 4: Payroll Blocker Auto-Triage", () => {
  test("triages missing salary as must_resolve_first", () => {
    const res = fallbackTriageBlocker({
      id: "salary-emp-1",
      kind: "missing_salary",
      date: "2026-09-01",
      employee_id: "emp-1",
      employee_name: "Jane Doe",
      has_salary: false,
    });
    expect(res.action).toBe("must_resolve_first");
    expect(res.label).toBe("Suggested: Must Resolve");
  });

  test("triages old pending leave (>7 days) as override_and_proceed", () => {
    const res = fallbackTriageBlocker({
      id: "req-100",
      kind: "pending_leave",
      date: "2026-09-05",
      employee_id: "emp-2",
      employee_name: "John Smith",
      days_pending: 10,
    });
    expect(res.action).toBe("override_and_proceed");
    expect(res.label).toBe("Suggested: Override");
  });

  test("triages recent pending leave (<7 days) as contact_manager", () => {
    const res = fallbackTriageBlocker({
      id: "req-101",
      kind: "pending_leave",
      date: "2026-09-22",
      employee_id: "emp-3",
      employee_name: "Alex Doe",
      days_pending: 2,
    });
    expect(res.action).toBe("contact_manager");
    expect(res.label).toBe("Suggested: Remind Manager");
  });
});
