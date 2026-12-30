import { describe, it, expect, beforeEach } from "bun:test";
import { renderToString } from "react-dom/server";
import React from "react";
import { InMemoryTestDatabase } from "../fixtures/test-db";
import { TEST_IDS } from "../fixtures/seed";
import {
  expireStaleCompOffCredits,
  rolloverAnnualBalances,
  getOrInitializeLeaveBalance,
} from "@/lib/leave-balance.server";
import { calculateFnfDraftCore } from "@/lib/fnf.server";
import { LeaveBalanceSummary } from "@/components/LeaveBalanceSummary";

/** One row of an in-memory table; the tests read fields by name. */
type Row = Record<string, unknown>;
type TestClient = ReturnType<InMemoryTestDatabase["createSupabaseClient"]>;

describe("Ticket 09: Rolling 90-Day Comp-Off Token Validity & Encashment Ineligibility", () => {
  let db: InMemoryTestDatabase;
  let client: TestClient;

  const CL_CODE_ID = "code-cl-id";
  const COMP_OFF_CODE_ID = "code-ccl-id";

  beforeEach(() => {
    db = new InMemoryTestDatabase();
    client = db.createSupabaseClient();

    db.tables.attendance_codes = [
      {
        id: CL_CODE_ID,
        short_code: "CL",
        name: "Casual Leave",
        color: "#3b82f6",
        is_paid: true,
        counts_as_present: false,
        requires_leave_balance: true,
        is_comp_off_credit_target: false,
      },
      {
        id: COMP_OFF_CODE_ID,
        short_code: "CCL",
        name: "Compensatory Leave",
        color: "#10b981",
        is_paid: true,
        counts_as_present: false,
        requires_leave_balance: true,
        is_comp_off_credit_target: true,
      },
    ];

    db.tables.leave_rules = [
      {
        id: "rule-cl",
        code_id: CL_CODE_ID,
        team_id: null,
        monthly_allowance: 1.5,
        annual_quota: 18,
        max_carry_forward: 3,
        requires_balance_check: true,
      },
    ];

    db.tables.salary_rules = [
      {
        id: "sal-rule-1",
        team_id: null,
        max_cl_carry_forward: 3,
        basic_percentage: 50,
        standard_days_per_period: 30,
      },
    ];

    db.tables.employees = [
      {
        id: TEST_IDS.employees.employee,
        user_id: TEST_IDS.users.employee,
        name: "Test Employee",
        active: true,
        team_id: null,
        join_date: "2024-01-01",
        base_salary: 60000,
        is_pf_eligible: false,
        is_esi_eligible: false,
        monthly_tds: 0,
        offboarding_status: null,
      },
    ];
  });

  describe("1. Nightly scheduled sweep expires unavailed comp_off_credits older than 90 days", () => {
    it("expires unavailed approved tokens older than 90 days and decrements balance", async () => {
      // Balance currently has 2 comp-off days accrued, 0 used
      db.tables.leave_balances = [
        {
          id: "bal-ccl-2026",
          employee_id: TEST_IDS.employees.employee,
          code_id: COMP_OFF_CODE_ID,
          year: 2026,
          carried_forward_days: 0,
          accrued_days: 2,
          used_days: 0,
        },
      ];

      // Token 1: worked Jan 1, 2026 (expires April 1, 2026 - >90 days old on May 1)
      // Token 2: worked April 10, 2026 (expires July 9, 2026 - still active on May 1)
      db.tables.comp_off_credits = [
        {
          id: "credit-1",
          employee_id: TEST_IDS.employees.employee,
          code_id: COMP_OFF_CODE_ID,
          date: "2026-01-01",
          status: "approved",
          expires_on: "2026-04-01",
          created_at: "2026-01-01T10:00:00Z",
        },
        {
          id: "credit-2",
          employee_id: TEST_IDS.employees.employee,
          code_id: COMP_OFF_CODE_ID,
          date: "2026-04-10",
          status: "approved",
          expires_on: "2026-07-09",
          created_at: "2026-04-10T10:00:00Z",
        },
      ];

      // Run sweep as of May 1, 2026
      const result = await expireStaleCompOffCredits(client, "2026-05-01");
      expect(result.expiredCount).toBe(1);
      expect(result.decrementedDays).toBe(1);

      // Token 1 marked expired
      const c1 = db.tables.comp_off_credits.find(
        (c: Row) => c.id === "credit-1",
      );
      expect(c1.status).toBe("expired");

      // Token 2 remains approved
      const c2 = db.tables.comp_off_credits.find(
        (c: Row) => c.id === "credit-2",
      );
      expect(c2.status).toBe("approved");

      // Balance decremented from 2 to 1 accrued day
      const bal = db.tables.leave_balances.find(
        (b: Row) => b.id === "bal-ccl-2026",
      );
      expect(Number(bal.accrued_days)).toBe(1);
    });

    it("respects FIFO availed tokens so used days do not expire again", async () => {
      // Employee accrued 2 tokens, but availed (used) 1 day in March
      db.tables.leave_balances = [
        {
          id: "bal-ccl-2026",
          employee_id: TEST_IDS.employees.employee,
          code_id: COMP_OFF_CODE_ID,
          year: 2026,
          carried_forward_days: 0,
          accrued_days: 2,
          used_days: 1, // availed 1 day
        },
      ];

      // Token 1 (Jan 1) was availed by the 1 used day.
      // Token 2 (Feb 15, expires May 16) is the unavailed token.
      db.tables.comp_off_credits = [
        {
          id: "credit-1",
          employee_id: TEST_IDS.employees.employee,
          code_id: COMP_OFF_CODE_ID,
          date: "2026-01-01",
          status: "approved",
          expires_on: "2026-04-01",
          created_at: "2026-01-01T10:00:00Z",
        },
        {
          id: "credit-2",
          employee_id: TEST_IDS.employees.employee,
          code_id: COMP_OFF_CODE_ID,
          date: "2026-02-15",
          status: "approved",
          expires_on: "2026-05-16",
          created_at: "2026-02-15T10:00:00Z",
        },
      ];

      // Sweep on April 15, 2026:
      // Token 1 is >90 days old, BUT Token 1 was availed by the 1 day used!
      // Token 2 is unavailed, but Token 2 expiry (May 16) is still in the future!
      const res1 = await expireStaleCompOffCredits(client, "2026-04-15");
      expect(res1.expiredCount).toBe(0);
      expect(res1.decrementedDays).toBe(0);

      // Balance untouched: accrued 2, used 1
      const bal = db.tables.leave_balances.find(
        (b: Row) => b.id === "bal-ccl-2026",
      );
      expect(Number(bal.accrued_days)).toBe(2);

      // Now sweep on May 20, 2026:
      // Token 2 is unavailed and its expiry (May 16) has now passed!
      const res2 = await expireStaleCompOffCredits(client, "2026-05-20");
      expect(res2.expiredCount).toBe(1);
      expect(res2.decrementedDays).toBe(1);

      const c2 = db.tables.comp_off_credits.find(
        (c: Row) => c.id === "credit-2",
      );
      expect(c2.status).toBe("expired");

      // Balance decremented: accrued 1, used 1 -> 0 remaining
      const updatedBal = db.tables.leave_balances.find(
        (b: Row) => b.id === "bal-ccl-2026",
      );
      expect(Number(updatedBal.accrued_days)).toBe(1);
    });

    it("expires pending comp_off_credits that lapsed without approval", async () => {
      db.tables.comp_off_credits = [
        {
          id: "pending-credit-1",
          employee_id: TEST_IDS.employees.employee,
          code_id: COMP_OFF_CODE_ID,
          date: "2026-01-05",
          status: "pending",
          expires_on: "2026-04-05",
          created_at: "2026-01-05T10:00:00Z",
        },
      ];

      const res = await expireStaleCompOffCredits(client, "2026-04-10");
      expect(res.expiredCount).toBe(1);

      const p1 = db.tables.comp_off_credits.find(
        (c: Row) => c.id === "pending-credit-1",
      );
      expect(p1.status).toBe("expired");
    });
  });

  describe("2. Dec 31 annual leave rollover enforces a 0-day carry-forward cap on Comp-Off (CCL)", () => {
    it("rolls over CL up to cap but enforces 0 carry-forward for Comp-Off", async () => {
      // 2025 balances:
      // CL: 5 accrued, 1 used -> 4 closing (cap is 3, so should carry forward 3)
      // CCL: 3 accrued, 0 used -> 3 closing (cap is 0, so should carry forward 0)
      db.tables.leave_balances = [
        {
          id: "bal-cl-2025",
          employee_id: TEST_IDS.employees.employee,
          code_id: CL_CODE_ID,
          year: 2025,
          carried_forward_days: 0,
          accrued_days: 5,
          used_days: 1,
        },
        {
          id: "bal-ccl-2025",
          employee_id: TEST_IDS.employees.employee,
          code_id: COMP_OFF_CODE_ID,
          year: 2025,
          carried_forward_days: 0,
          accrued_days: 3,
          used_days: 0,
        },
      ];

      const rollover = await rolloverAnnualBalances(client, 2025, 2026);
      expect(rollover.processed).toBe(2);

      // Verify 2026 balances created
      const cl2026 = await getOrInitializeLeaveBalance(
        client,
        TEST_IDS.employees.employee,
        2026,
        CL_CODE_ID,
      );
      expect(cl2026.carried_forward_days).toBe(3); // Capped at max_carry_forward = 3

      const ccl2026 = await getOrInitializeLeaveBalance(
        client,
        TEST_IDS.employees.employee,
        2026,
        COMP_OFF_CODE_ID,
      );
      expect(ccl2026.carried_forward_days).toBe(0); // STRICT 0-DAY CARRY-FORWARD CAP
    });
  });

  describe("3. F&F settlement calculation engine explicitly filters out Comp-Off days from leave encashment", () => {
    it("encashes CL days but strictly excludes Comp-Off (CCL) balance", async () => {
      // Employee with base salary 60,000, basic 50% = 30,000
      // standard days = 30 -> daily basic rate = 1,000
      // 5 days CL remaining + 2 days Comp-Off remaining
      db.tables.employees[0].offboarding_status = "clearance_pending";
      db.tables.employees[0].resignation_date = "2026-05-01";
      db.tables.employees[0].last_working_day = "2026-06-30";

      db.tables.fnf_settlements = [
        {
          id: "settlement-ticket09",
          employee_id: TEST_IDS.employees.employee,
          resignation_date: "2026-05-01",
          last_working_day: "2026-06-30",
          notice_required_days: 60,
          notice_waived: false,
          gratuity_waived: false,
          status: "pending_review",
        },
      ];

      db.tables.fnf_settings = [
        {
          id: 1,
          default_notice_days: 60,
          gratuity_formula: "standard_15_26",
          gratuity_min_years: 5,
          encashment_wage_basis: "basic_salary", // Basic wage = 30,000 / 30 = 1,000/day
          encashment_divisor: "standard_days",
          alumni_access_days: 90,
        },
      ];

      db.tables.leave_balances = [
        {
          id: "bal-cl-2026",
          employee_id: TEST_IDS.employees.employee,
          code_id: CL_CODE_ID,
          year: 2026,
          carried_forward_days: 0,
          accrued_days: 5,
          used_days: 0, // 5 days CL
        },
        {
          id: "bal-ccl-2026",
          employee_id: TEST_IDS.employees.employee,
          code_id: COMP_OFF_CODE_ID,
          year: 2026,
          carried_forward_days: 0,
          accrued_days: 2,
          used_days: 0, // 2 days Comp-Off (INELIGIBLE)
        },
      ];

      const draft = await calculateFnfDraftCore(client, "settlement-ticket09");

      // Total leave balance must be 5 (only CL), NOT 7 (CL + CCL)
      expect(draft.total_leave_balance).toBe(5);

      // Leave encashment amount = 5 days * (30000 / 30) = 5,000 (NOT 7,000)
      expect(draft.leave_encashment_amount).toBe(5000);
    });
  });

  describe("4. Employee Home and balance summaries display individual expiring comp-off tokens with expiry dates", () => {
    it("renders expiring comp-off tokens with dates and status badges", () => {
      const html = renderToString(
        React.createElement(LeaveBalanceSummary, {
          balances: [
            {
              employee_id: "emp-1",
              code_id: CL_CODE_ID,
              year: 2026,
              carried_forward_days: 0,
              accrued_days: 3,
              used_days: 1,
            },
          ],
          codes: [
            {
              id: CL_CODE_ID,
              short_code: "CL",
            },
          ],
          year: 2026,
          compOffCredits: [
            {
              id: "token-1",
              employee_id: "e1",
              code_id: COMP_OFF_CODE_ID,
              date: "2026-03-01",
              status: "approved",
              worked_minutes: 480,
              expires_on: "2026-05-30",
              created_at: "2026-03-01T10:00:00Z",
            },
            {
              id: "token-2",
              employee_id: "e1",
              code_id: COMP_OFF_CODE_ID,
              date: "2026-04-10",
              status: "pending",
              worked_minutes: 300,
              expires_on: "2026-07-09",
              created_at: "2026-04-10T10:00:00Z",
            },
            {
              id: "token-3",
              employee_id: "e1",
              code_id: COMP_OFF_CODE_ID,
              date: "2025-11-01",
              status: "expired",
              worked_minutes: 480,
              expires_on: "2026-01-30",
              created_at: "2025-11-01T10:00:00Z",
            },
          ],
        }),
      );

      expect(html).toContain("Expiring comp-off tokens");
      expect(html).toContain("1 Mar 2026");
      expect(html).toContain("30 May 2026");
      expect(html).toContain("10 Apr 2026");
      expect(html).toContain("9 Jul 2026");
      expect(html).toContain("1 Nov 2025");
      // Comp-off ends with the leave year (issue 36), not on the 90th day.
      expect(html).toContain("31 Dec 2025");
    });
  });
});
