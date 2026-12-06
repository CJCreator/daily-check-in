import { describe, it, expect, beforeEach } from "bun:test";
import { InMemoryTestDatabase } from "../fixtures/test-db";
import { TEST_IDS } from "../fixtures/seed";
import {
  validateChain,
  requestsAwaiting,
  type ChainStage,
} from "@/lib/approval";
import {
  resolveLeaveRule,
  accrueMonthlyLeaveBalances,
} from "@/lib/leave-balance.server";
import { computePayslip, type RuleParams } from "@/lib/payroll";
import { finalizeAndSettleFnfCore } from "@/lib/fnf.server";

describe("Batch 2: Policies and Leave Rules Engine", () => {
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
        id: "code-cl",
        code: "CL",
        label: "Casual Leave",
        requires_approval: true,
        is_leave: true,
      },
    ];
  });

  describe("1. Forbid TL-only final chains", () => {
    it("rejects chains where the final stage is team_lead", () => {
      const tlOnlyStages: ChainStage[] = [
        { stage_order: 1, approver_role: "team_lead", timeout_days: 2 },
      ];
      const res = validateChain(tlOnlyStages);
      expect(res.ok).toBe(false);
      expect(res.message).toContain("cannot end in a Team Lead stage");
    });

    it("accepts chains ending with manager or hr_admin", () => {
      const validChain: ChainStage[] = [
        { stage_order: 1, approver_role: "team_lead", timeout_days: 2 },
        { stage_order: 2, approver_role: "manager", timeout_days: null },
      ];
      const res = validateChain(validChain);
      expect(res.ok).toBe(true);
    });
  });

  describe("2. Clearance gate & Pending leave gate in F&F settlement", () => {
    it("hard blocks F&F settlement while clearances are pending", async () => {
      db.tables.fnf_settlements = [
        {
          id: "settle-1",
          employee_id: TEST_IDS.employees.employee,
          status: "pending_clearance",
        },
      ];
      db.tables.fnf_clearances = [
        {
          id: "clear-1",
          settlement_id: "settle-1",
          status: "pending",
          checkpoint_name: "IT Asset Return",
        },
      ];

      await expect(
        finalizeAndSettleFnfCore(client, "settle-1", TEST_IDS.users.hrAdmin),
      ).rejects.toThrow(
        "Cannot finalize settlement: clearance checkpoints are still pending",
      );
    });

    it("hard blocks F&F settlement while leave on or before LWD is pending", async () => {
      db.tables.fnf_settlements = [
        {
          id: "settle-2",
          employee_id: TEST_IDS.employees.employee,
          status: "clearance_complete",
          last_working_day: "2026-06-30",
        },
      ];
      db.tables.fnf_clearances = [
        {
          id: "clear-2",
          settlement_id: "settle-2",
          status: "cleared",
          checkpoint_name: "IT Asset Return",
        },
      ];
      db.tables.leave_requests = [
        {
          id: "lr-pending-lwd",
          employee_id: TEST_IDS.employees.employee,
          date: "2026-06-15", // on or before LWD 2026-06-30
          status: "pending",
        },
      ];

      await expect(
        finalizeAndSettleFnfCore(client, "settle-2", TEST_IDS.users.hrAdmin),
      ).rejects.toThrow(
        "pending leave request(s) exist on or before Last Working Day",
      );
    });
  });

  describe("3. HR force-resolve for orphaned requests", () => {
    it("exposes orphaned requests to HR Admin via requestsAwaiting", () => {
      const requests = [
        {
          id: "orphan-req-1",
          employee_id: TEST_IDS.employees.employee,
          status: "pending" as const,
          chain_id: null,
          current_stage: 1,
        },
      ];

      // Non-HR cannot act
      const awaitingNonHr = requestsAwaiting(
        requests,
        [],
        ["team_lead", "manager"],
      );
      expect(awaitingNonHr.length).toBe(0);

      // HR Admin can act on the orphan
      const awaitingHr = requestsAwaiting(requests, [], ["hr_admin"]);
      expect(awaitingHr.length).toBe(1);
      expect(awaitingHr[0].request.id).toBe("orphan-req-1");
      expect(awaitingHr[0].stage.approver_role).toBe("hr_admin");
    });
  });

  describe("4. Leave Rules engine & Monthly accrual", () => {
    it("resolves team override over org default", () => {
      const rules = [
        {
          code_id: "code-cl",
          team_id: null,
          monthly_allowance: 1,
          annual_quota: 12,
          max_carry_forward: 3,
          requires_balance_check: true,
          policy_warning_threshold: 2,
        },
        {
          code_id: "code-cl",
          team_id: TEST_IDS.teams.withLead,
          monthly_allowance: 2,
          annual_quota: 24,
          max_carry_forward: 5,
          requires_balance_check: true,
          policy_warning_threshold: 3,
        },
      ];

      // Team with lead gets team-specific rule
      const teamRule = resolveLeaveRule(
        rules,
        "code-cl",
        TEST_IDS.teams.withLead,
      );
      expect(teamRule?.monthly_allowance).toBe(2);
      expect(teamRule?.annual_quota).toBe(24);

      // Other team gets org default
      const orgRule = resolveLeaveRule(rules, "code-cl", "other-team");
      expect(orgRule?.monthly_allowance).toBe(1);
      expect(orgRule?.annual_quota).toBe(12);
    });

    it("accrues leave days monthly respecting annual quota cap", async () => {
      db.tables.leave_rules = [
        {
          id: "rule-1",
          code_id: "code-cl",
          team_id: null,
          monthly_allowance: 1.5,
          annual_quota: 10,
          max_carry_forward: 3,
          requires_balance_check: true,
        },
      ];

      // Start with 9 accrued days
      db.tables.leave_balances = [
        {
          id: "lb-1",
          employee_id: TEST_IDS.employees.employee,
          year: 2026,
          code_id: "code-cl",
          carried_forward_days: 0,
          accrued_days: 9,
          used_days: 0,
        },
      ];

      // Accruing 1.5 should be capped at annual_quota = 10 for emp 1, and credit emp 2
      const res = await accrueMonthlyLeaveBalances(client, 2026, 6);
      expect(res.processed).toBe(2);

      const updated = db.tables.leave_balances.find((b) => b.id === "lb-1");
      expect(updated.accrued_days).toBe(10);
    });

    it("computePayslip accurately docks LOP when availableLeaveBalance is provided", () => {
      // 20P, 4WO, 2PH, 4CL
      const codes = [
        ...Array(20).fill("P"),
        ...Array(4).fill("WO"),
        ...Array(2).fill("PH"),
        ...Array(4).fill("CL"),
      ];

      // Case A: 4 CL taken with availableLeaveBalance = 3 => 1 excess CL LOP
      const resWith3 = computePayslip({
        approvedCodes: codes,
        scopedDays: 30,
        baseSalary: 30000,
        rule: {
          standard_days_per_period: 30,
          cl_monthly_allowance: 1,
        } as RuleParams,
        availableLeaveBalance: 3,
      });
      expect(resWith3.loss_of_pay_days).toBe(1);
      expect(resWith3.payable_days).toBe(29);

      // Case B: 4 CL taken with availableLeaveBalance = 5 => 0 excess CL LOP
      const resWith5 = computePayslip({
        approvedCodes: codes,
        scopedDays: 30,
        baseSalary: 30000,
        rule: {
          standard_days_per_period: 30,
          cl_monthly_allowance: 1,
        } as RuleParams,
        availableLeaveBalance: 5,
      });
      expect(resWith5.loss_of_pay_days).toBe(0);
      expect(resWith5.payable_days).toBe(30);
    });

    it("submitLeaveRequestRangeCore enforces requires_balance_check against the ledger", async () => {
      const { submitLeaveRequestRangeCore } =
        await import("@/lib/approvals.functions");

      // Setup chain
      db.tables.approval_chains = [
        {
          id: "chain-cl",
          code_id: "code-cl",
          team_id: null,
        },
      ];
      db.tables.approval_chain_stages = [
        {
          id: "stage-1",
          chain_id: "chain-cl",
          stage_order: 1,
          approver_role: "manager",
          timeout_days: null,
        },
      ];

      // Setup rule requiring balance check
      db.tables.leave_rules = [
        {
          id: "rule-cl",
          code_id: "code-cl",
          team_id: null,
          monthly_allowance: 1,
          annual_quota: 12,
          max_carry_forward: 3,
          requires_balance_check: true,
        },
      ];

      // Setup balance: 2 days available (carried 0, accrued 2, used 0)
      db.tables.leave_balances = [
        {
          id: "lb-test-emp",
          employee_id: TEST_IDS.employees.employee,
          year: 2026,
          code_id: "code-cl",
          carried_forward_days: 0,
          accrued_days: 2,
          used_days: 0,
        },
      ];

      // Requesting 3 days (June 10, 11, 12) must fail
      await expect(
        submitLeaveRequestRangeCore({
          startDate: "2026-06-10",
          endDate: "2026-06-12",
          codeId: "code-cl",
          note: "Family event",
          context: { supabase: client, userId: TEST_IDS.users.employee },
        }),
      ).rejects.toThrow(
        "Insufficient leave balance. Requested 3 day(s), but only 2 day(s) available.",
      );

      // Requesting 2 days (June 10, 11) succeeds
      const result = await submitLeaveRequestRangeCore({
        startDate: "2026-06-10",
        endDate: "2026-06-11",
        codeId: "code-cl",
        note: "Family event",
        context: { supabase: client, userId: TEST_IDS.users.employee },
      });
      expect(result.count).toBe(2);
    });
  });
});
