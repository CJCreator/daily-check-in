import { describe, it, expect, beforeEach } from "bun:test";
import { InMemoryTestDatabase } from "../fixtures/test-db";
import { TEST_IDS } from "../fixtures/seed";
import { canReachPath } from "@/lib/nav";
import { resendInvitation } from "@/lib/employee.functions";

describe("Batch 4: LOWs and Cleanup", () => {
  let db: InMemoryTestDatabase;
  let client: any;

  beforeEach(() => {
    db = new InMemoryTestDatabase();
    client = db.createClient();

    db.tables.employees = [
      {
        id: TEST_IDS.employees.employee,
        user_id: TEST_IDS.users.employee,
        name: "Regular Employee",
        email: "employee@example.com",
        status: "active",
        active: true,
        team_id: TEST_IDS.teams.withLead,
      },
      {
        id: "emp-pending",
        user_id: "user-pending",
        name: "Pending Joiner",
        email: "pending@example.com",
        status: "pending",
        active: true,
        team_id: TEST_IDS.teams.withLead,
      },
      {
        id: TEST_IDS.employees.hrAdmin,
        user_id: TEST_IDS.users.hrAdmin,
        name: "HR Admin",
        email: "hr@example.com",
        status: "active",
        active: true,
        team_id: null,
      },
    ];

    db.tables.user_roles = [
      { user_id: TEST_IDS.users.employee, role: "employee" },
      { user_id: "user-pending", role: "employee" },
      { user_id: TEST_IDS.users.hrAdmin, role: "hr_admin" },
    ];
  });

  describe("1. Single-source nav / reachability", () => {
    it("allows standard base paths for regular employees", () => {
      expect(canReachPath(["employee"], "/home")).toBe(true);
      expect(canReachPath(["employee"], "/mark")).toBe(true);
      expect(canReachPath(["employee"], "/requests")).toBe(true);
      expect(canReachPath(["employee"], "/my-payslips")).toBe(true);
      expect(canReachPath(["employee"], "/profile")).toBe(true);
      expect(canReachPath(["employee"], "/holidays")).toBe(true);
    });

    it("blocks privileged paths for regular employees", () => {
      expect(canReachPath(["employee"], "/approvals")).toBe(false);
      expect(canReachPath(["employee"], "/report")).toBe(false);
      expect(canReachPath(["employee"], "/employees")).toBe(false);
      expect(canReachPath(["employee"], "/payroll-runs")).toBe(false);
      expect(canReachPath(["employee"], "/chains")).toBe(false);
      expect(canReachPath(["employee"], "/settings/organization")).toBe(false);
    });

    it("unblocks approvals, report, and work-hours for team_lead", () => {
      expect(canReachPath(["team_lead"], "/approvals")).toBe(true);
      expect(canReachPath(["team_lead"], "/report")).toBe(true);
      expect(canReachPath(["team_lead"], "/work-hours")).toBe(true);
      expect(canReachPath(["team_lead"], "/employees")).toBe(false);
      expect(canReachPath(["team_lead"], "/payroll-runs")).toBe(false);
    });

    it("unblocks employee directory and onboarding for manager, but NOT offboarding (F54, HR-only)", () => {
      expect(canReachPath(["manager"], "/employees")).toBe(true);
      expect(canReachPath(["manager"], "/employees/bulk-upload")).toBe(true);
      expect(canReachPath(["manager"], "/employees/offboarding")).toBe(false);
      expect(canReachPath(["manager"], "/onboard")).toBe(true);
      expect(canReachPath(["manager"], "/payroll-runs")).toBe(false);
    });

    it("F54: team_lead cannot reach offboarding either", () => {
      expect(canReachPath(["team_lead"], "/employees/offboarding")).toBe(
        false,
      );
    });

    it("unblocks full HR workspaces for hr_admin", () => {
      expect(canReachPath(["hr_admin"], "/employees/offboarding")).toBe(true);
      expect(canReachPath(["hr_admin"], "/payroll-runs")).toBe(true);
      expect(canReachPath(["hr_admin"], "/employees/bulk-salaries")).toBe(true);
      expect(canReachPath(["hr_admin"], "/chains")).toBe(true);
      expect(canReachPath(["hr_admin"], "/codes")).toBe(true);
      expect(canReachPath(["hr_admin"], "/salary-rules")).toBe(true);
      expect(canReachPath(["hr_admin"], "/settings/organization")).toBe(true);
      expect(canReachPath(["hr_admin"], "/system-health")).toBe(true);
    });

    it("restricts settled alumni strictly to vault, payslips, and profile", () => {
      const opts = { isSettledAlumni: true };
      expect(canReachPath(["employee"], "/home", opts)).toBe(true);
      expect(canReachPath(["employee"], "/my-payslips", opts)).toBe(true);
      expect(canReachPath(["employee"], "/profile", opts)).toBe(true);
      expect(canReachPath(["employee"], "/mark", opts)).toBe(false);
      expect(canReachPath(["employee"], "/requests", opts)).toBe(false);
      expect(canReachPath(["employee"], "/holidays", opts)).toBe(false);
    });

    it("unblocks approvals for skip-level managers", () => {
      expect(
        canReachPath(["employee"], "/approvals", { skipLevelOverride: true }),
      ).toBe(true);
    });
  });
});
