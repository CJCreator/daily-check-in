import { describe, it, expect, beforeEach } from "bun:test";
import { InMemoryTestDatabase } from "../fixtures/test-db";
import { TEST_IDS } from "../fixtures/seed";
import { resolveRoleLabel } from "@/lib/roles";
import {
  approveCompOffCredit,
  creditCompOffIfEligible,
} from "@/lib/leave-balance.server";
import { assertHolidayNotInLockedPayroll } from "@/lib/holidays.functions";
import { finalizeAndSettleFnfCore } from "@/lib/fnf.server";

describe("Batch 3: Mediums and Features", () => {
  let db: InMemoryTestDatabase;
  let client: ReturnType<InMemoryTestDatabase["createSupabaseClient"]>;

  beforeEach(() => {
    db = new InMemoryTestDatabase();
    client = db.createSupabaseClient();

    db.tables.employees = [
      {
        id: TEST_IDS.employees.employee,
        user_id: TEST_IDS.users.employee,
        name: "Test Employee",
        active: true,
        team_id: TEST_IDS.teams.withLead,
        last_working_day: "2026-06-30",
        offboarding_status: null,
      },
      {
        id: TEST_IDS.employees.hrAdmin,
        user_id: TEST_IDS.users.hrAdmin,
        name: "HR Admin",
        active: true,
        team_id: null,
      },
    ];

    db.tables.user_roles = [
      { user_id: TEST_IDS.users.employee, role: "employee" },
      { user_id: TEST_IDS.users.hrAdmin, role: "hr_admin" },
    ];

    db.tables.attendance_codes = [
      {
        id: "code-p",
        short_code: "P",
        label: "Present",
        requires_approval: false,
        payroll_treatment: "paid_working",
      },
      {
        id: "code-ccl",
        short_code: "CCL",
        label: "Comp-off",
        requires_approval: true,
        payroll_treatment: "leave_deduction",
        is_comp_off_credit_target: true,
      },
      {
        id: "code-ph",
        short_code: "PH",
        label: "Paid Holiday",
        requires_approval: false,
        payroll_treatment: "paid_non_working",
      },
    ];

    db.tables.company_holidays = [];
    db.tables.salary_rules = [];
    db.tables.leave_balances = [];
    db.tables.audit_logs = [];
    db.tables.payroll_runs = [];
    db.tables.fnf_settlements = [];
    db.tables.fnf_clearances = [];
    db.tables.leave_requests = [];
    // WP 4.7: comp-off needs the minimum worked hours on the day.
    db.tables.work_sessions = [
      {
        employee_id: TEST_IDS.employees.employee,
        date: "2026-01-26",
        worked_minutes: 480,
      },
    ];
  });

  describe("1. Display Alias resolution", () => {
    it("returns default role labels when no aliases are configured", () => {
      expect(resolveRoleLabel("hr_admin")).toBe("HR");
      expect(resolveRoleLabel("manager")).toBe("Manager");
      expect(resolveRoleLabel("team_lead")).toBe("Team Lead");
      expect(resolveRoleLabel("employee")).toBe("Employee");
    });

    it("uses configured display aliases when provided", () => {
      const aliases = {
        hr_admin: "People Operations",
        manager: "Engineering Lead",
        team_lead: "Squad Lead",
        employee: "Contributor",
      };
      expect(resolveRoleLabel("hr_admin", aliases)).toBe("People Operations");
      expect(resolveRoleLabel("manager", aliases)).toBe("Engineering Lead");
      expect(resolveRoleLabel("team_lead", aliases)).toBe("Squad Lead");
      expect(resolveRoleLabel("employee", aliases)).toBe("Contributor");
    });
  });

  describe("2. Comp-off Accrual Engine", () => {
    it("rejects comp-off for non-working codes", async () => {
      const res = await creditCompOffIfEligible(client, {
        employeeId: TEST_IDS.employees.employee,
        date: "2026-01-26",
        codeShortCode: "CL",
      });
      expect(res.credited).toBe(false);
      expect(res.reason).toBe("not_working_code");
    });

    it("credits comp-off when an employee works on a mandatory company holiday", async () => {
      db.tables.company_holidays = [
        {
          id: "h1",
          date: "2026-01-26",
          name: "Republic Day",
          is_optional: false,
          year: 2026,
        },
      ];

      const res = await creditCompOffIfEligible(client, {
        employeeId: TEST_IDS.employees.employee,
        date: "2026-01-26",
        codeShortCode: "P",
      });

      // WP 4.7: raised as pending, so the balance moves only on approval.
      expect(res.reason).toBe("pending_approval");
      expect(db.tables.leave_balances.length).toBe(0);

      db.tables.comp_off_credits[0].expires_on = "2099-01-01"; // fixture checks the real clock
      await approveCompOffCredit(client, {
        creditId: res.creditId as string,
        approverUserId: TEST_IDS.users.hrAdmin,
      });

      // Verify leave balance was incremented on approval
      const balances = db.tables.leave_balances;
      expect(balances.length).toBeGreaterThan(0);
      expect(balances[0].accrued_days).toBe(1);

      // Verify audit log was created
      const audits = db.tables.audit_logs;
      expect(audits.length).toBe(1);
      expect(audits[0].entity_type).toBe("comp_off_credit");
    });

    it("prevents double-crediting comp-off on the same date", async () => {
      db.tables.company_holidays = [
        {
          id: "h1",
          date: "2026-01-26",
          name: "Republic Day",
          is_optional: false,
          year: 2026,
        },
      ];

      const first = await creditCompOffIfEligible(client, {
        employeeId: TEST_IDS.employees.employee,
        date: "2026-01-26",
        codeShortCode: "P",
      });
      expect(first.reason).toBe("pending_approval");

      const second = await creditCompOffIfEligible(client, {
        employeeId: TEST_IDS.employees.employee,
        date: "2026-01-26",
        codeShortCode: "P",
      });
      expect(second.credited).toBe(false);
      expect(second.reason).toBe("already_credited");
    });
  });

  describe("3. Holiday Payroll Guardrail", () => {
    it("blocks modifying holidays inside finalized or published payroll runs", async () => {
      db.tables.payroll_runs = [
        {
          id: "run-locked",
          period_start: "2026-01-01",
          period_end: "2026-01-31",
          status: "finalized",
        },
      ];

      await expect(
        assertHolidayNotInLockedPayroll(client, "2026-01-26"),
      ).rejects.toThrow(/falls in a locked or finalized payroll period/);
    });

    it("allows modifying holidays in unfinalized periods", async () => {
      db.tables.payroll_runs = [
        {
          id: "run-draft",
          period_start: "2026-01-01",
          period_end: "2026-01-31",
          status: "draft",
        },
      ];

      await expect(
        assertHolidayNotInLockedPayroll(client, "2026-01-26"),
      ).resolves.toBeUndefined();
    });
  });

  describe("4. F&F Lifecycle State Machine", () => {
    it("refuses to settle an employee who is already settled and archived", async () => {
      db.tables.employees[0].offboarding_status = "settled_and_archived";
      db.tables.fnf_settlements = [
        {
          id: "set-1",
          employee_id: TEST_IDS.employees.employee,
          status: "draft",
          last_working_day: "2026-06-30",
        },
      ];

      await expect(finalizeAndSettleFnfCore(client, "set-1")).rejects.toThrow(
        /already settled and archived/,
      );
    });

    it("refuses to settle an employee if settlement has not been drafted", async () => {
      db.tables.employees[0].offboarding_status = "notice_period";
      db.tables.fnf_settlements = [
        {
          id: "set-2",
          employee_id: TEST_IDS.employees.employee,
          status: "draft",
          last_working_day: "2026-06-30",
        },
      ];

      await expect(finalizeAndSettleFnfCore(client, "set-2")).rejects.toThrow(
        /Settlement must be drafted first/,
      );
    });
  });
});
