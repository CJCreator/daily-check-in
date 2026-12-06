import { describe, it, expect, beforeEach } from "bun:test";
import { InMemoryTestDatabase } from "../fixtures/test-db";
import { TEST_IDS } from "../fixtures/seed";
import {
  calculateFnfDraftCore,
  finalizeAndSettleFnfCore,
} from "@/lib/fnf.server";
import { computeFnfSettlement } from "@/lib/fnf";

/** The client the F&F core functions take (the service-role client type). */
type AdminClient = Parameters<typeof finalizeAndSettleFnfCore>[0];

/** D11: one HR user prepares, a different user confirms and settles. */
function settle(client: AdminClient, settlementId: string) {
  return finalizeAndSettleFnfCore(
    client,
    settlementId,
    TEST_IDS.users.hrAdmin,
  ).then(() =>
    finalizeAndSettleFnfCore(client, settlementId, "usr-hr-confirmer"),
  );
}

describe("Ticket 25: Offboarding Flow Sequence, Clearance Ordering, Impact Preview, and Hard Lock", () => {
  let db: InMemoryTestDatabase;
  let client: AdminClient;

  beforeEach(() => {
    db = new InMemoryTestDatabase();
    client = db.createSupabaseClient();
    db.tables.user_roles = [
      { id: "ur-hr", user_id: TEST_IDS.users.hrAdmin, role: "hr_admin" },
      { id: "ur-hr2", user_id: "usr-hr-confirmer", role: "hr_admin" },
    ];

    db.tables.employees = [
      {
        id: "emp-offboard-1",
        user_id: "user-offboard-1",
        name: "Devon Vance",
        active: true,
        team_id: null,
        join_date: "2021-01-01",
        base_salary: 60000,
        is_pf_eligible: false,
        is_esi_eligible: false,
        monthly_tds: 2000,
        offboarding_status: "clearance_pending",
        resignation_date: "2026-05-01",
        last_working_day: "2026-06-30",
        exit_date: null,
      },
    ];

    db.tables.attendance_codes = [
      {
        id: "code-p",
        short_code: "P",
        label: "Present",
        payroll_treatment: "paid_working",
      },
    ];

    db.tables.fnf_settings = [
      {
        id: 1,
        notice_period_days: 60,
        gratuity_min_tenure_years: 5.0,
        gratuity_wage_basis: "basic_only",
        gratuity_days_per_year: 15,
        gratuity_month_divisor: 26,
        gratuity_statutory_cap: 2000000,
        encashment_wage_basis: "basic_only",
        encashment_month_divisor: 30,
        statutory_basic_percentage: 50,
      },
    ];

    db.tables.fnf_settlements = [
      {
        id: "settlement-1",
        employee_id: "emp-offboard-1",
        status: "draft",
        resignation_date: "2026-05-01",
        last_working_day: "2026-06-30",
        notice_required_days: 60,
        notice_waived: false,
        gratuity_waived: false,
        net_settlement: 0,
        gross_settlement: 0,
        asset_recovery_amount: 0,
        notice_recovery_amount: 0,
        prorated_salary_amount: 0,
        leave_encashment_amount: 0,
        gratuity_amount: 0,
        settlement_tds: 2000,
      },
    ];

    db.tables.fnf_clearances = [
      {
        id: "clearance-it",
        settlement_id: "settlement-1",
        checkpoint_name: "IT Hardware Return",
        department: "IT",
        status: "pending",
        recovery_amount: 0,
      },
      {
        id: "clearance-admin",
        settlement_id: "settlement-1",
        checkpoint_name: "Access Badge Return",
        department: "Administration",
        status: "pending",
        recovery_amount: 0,
      },
    ];
  });

  describe("Clearance ordering and prerequisite gate", () => {
    it("refuses to finalize settlement when clearance checkpoints are pending", async () => {
      // Both checkpoints are pending
      await expect(
        finalizeAndSettleFnfCore(client, "settlement-1", "usr-hr-confirmer"),
      ).rejects.toThrow(
        /clearance checkpoints are still pending \(IT Hardware Return, Access Badge Return\)/,
      );
    });

    it("allows finalization once all clearance checkpoints are cleared or waived", async () => {
      // Mark clearances cleared and waived
      db.tables.fnf_clearances[0].status = "cleared";
      db.tables.fnf_clearances[1].status = "waived";

      // Compute and sync draft net
      const calc = await calculateFnfDraftCore(client, "settlement-1");
      db.tables.fnf_settlements[0].net_settlement = calc.net_settlement;
      db.tables.fnf_settlements[0].gross_settlement = calc.gross_settlement;
      db.tables.fnf_settlements[0].gratuity_amount = calc.gratuity_amount;
      db.tables.fnf_settlements[0].prorated_salary_amount =
        calc.prorated_salary_amount;
      db.tables.fnf_settlements[0].leave_encashment_amount =
        calc.leave_encashment_amount;

      const res = await settle(client, "settlement-1");
      expect(res.ok).toBe(true);
    });
  });

  describe("Impact preview calculations", () => {
    it("correctly computes open leave balance, notice recovery, and net settlement for impact preview", async () => {
      const calc = await calculateFnfDraftCore(client, "settlement-1");
      expect(calc.employee_name).toBe("Devon Vance");
      expect(calc.last_working_day).toBe("2026-06-30");
      expect(typeof calc.total_leave_balance).toBe("number");
      expect(typeof calc.leave_encashment_amount).toBe("number");
      expect(typeof calc.net_settlement).toBe("number");
      expect(calc.settlement_tds).toBe(2000);

      // Verify the formula consistency
      const totals = computeFnfSettlement({
        proratedSalary: calc.prorated_salary_amount,
        leaveEncashment: calc.leave_encashment_amount,
        gratuity: calc.gratuity_amount,
        noticeRecovery: calc.notice_recovery_amount,
        assetRecovery: calc.asset_recovery_amount,
        settlementTds: calc.settlement_tds,
        // Wave 4 item 2: the exit month's employee PF, ESI and PT are withheld too.
        statutoryDeductions: calc.statutory_deductions,
        oneTimeCredits: calc.one_time_credits,
        oneTimeDeductions: calc.one_time_deductions,
      });

      expect(calc.statutory_deductions).toBe(
        calc.deduction_pf + calc.deduction_esi + calc.deduction_pt,
      );
      expect(totals.netSettlement).toBe(calc.net_settlement);
      expect(totals.grossSettlement).toBe(calc.gross_settlement);
    });
  });

  describe("Hard irreversible gate and account termination", () => {
    it("moves the employee to alumni with a 90-day window and deactivates active status", async () => {
      db.tables.fnf_clearances[0].status = "cleared";
      db.tables.fnf_clearances[1].status = "cleared";

      const calc = await calculateFnfDraftCore(client, "settlement-1");
      db.tables.fnf_settlements[0].net_settlement = calc.net_settlement;
      db.tables.fnf_settlements[0].gross_settlement = calc.gross_settlement;
      db.tables.fnf_settlements[0].gratuity_amount = calc.gratuity_amount;
      db.tables.fnf_settlements[0].prorated_salary_amount =
        calc.prorated_salary_amount;

      await settle(client, "settlement-1");

      // Employee record verification
      const emp = db.tables.employees.find((e) => e.id === "emp-offboard-1");
      expect(emp.active).toBe(false);
      expect(emp.offboarding_status).toBe("alumni");
      // D6: the window is settlement time + 90 days (fnf_settings is empty here).
      const windowMs = Date.parse(emp.alumni_access_until) - Date.now();
      expect(windowMs).toBeGreaterThan(89 * 86_400_000);
      expect(windowMs).toBeLessThanOrEqual(90 * 86_400_000);

      // Settlement record verification
      const settlement = db.tables.fnf_settlements.find(
        (s) => s.id === "settlement-1",
      );
      expect(settlement.status).toBe("settled");
      expect(settlement.settled_at).toBeDefined();
    });

    it("prevents modifying or re-finalizing an already settled record", async () => {
      db.tables.fnf_clearances[0].status = "cleared";
      db.tables.fnf_clearances[1].status = "cleared";

      const calc = await calculateFnfDraftCore(client, "settlement-1");
      db.tables.fnf_settlements[0].net_settlement = calc.net_settlement;
      db.tables.fnf_settlements[0].gross_settlement = calc.gross_settlement;
      db.tables.fnf_settlements[0].gratuity_amount = calc.gratuity_amount;
      db.tables.fnf_settlements[0].prorated_salary_amount =
        calc.prorated_salary_amount;

      await settle(client, "settlement-1");

      // Finalising again writes nothing twice and reports it was already settled (wave 4 item 1).
      const again = await finalizeAndSettleFnfCore(
        client,
        "settlement-1",
        "usr-hr-confirmer",
      );
      expect(again).toMatchObject({
        ok: true,
        stage: "settled",
        alreadySettled: true,
      });
    });
  });
});
