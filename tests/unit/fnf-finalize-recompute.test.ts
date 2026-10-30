import { describe, it, expect, beforeEach } from "bun:test";
import { InMemoryTestDatabase } from "../fixtures/test-db";
import { TEST_IDS } from "../fixtures/seed";
import {
  calculateFnfDraftCore,
  finalizeAndSettleFnfCore,
} from "@/lib/fnf.functions";

/**
 * F46: editing an fnf_clearances row after the draft was saved used to have
 * no effect on finalize — the stored draft numbers were trusted as-is, so a
 * stale net could be settled. finalizeAndSettleFnfCore now recomputes from
 * current inputs and refuses to finalize if that disagrees with what's
 * stored, forcing an explicit re-draft.
 */
describe("F46: finalize recomputes and refuses a stale settlement", () => {
  let db: InMemoryTestDatabase;
  let client: any;

  const JUNE_DAYS = Array.from(
    { length: 15 },
    (_, i) => `2026-06-${String(i + 1).padStart(2, "0")}`,
  );

  beforeEach(() => {
    db = new InMemoryTestDatabase();
    client = db.createClient();

    db.tables.employees = [
      {
        id: TEST_IDS.employees.employee,
        user_id: TEST_IDS.users.employee,
        name: "Test Employee",
        active: true,
        team_id: null,
        join_date: "2020-01-01",
        base_salary: 30000,
        is_pf_eligible: false,
        is_esi_eligible: false,
        monthly_tds: 0,
        offboarding_status: "clearance_pending",
        resignation_date: "2026-04-01",
        last_working_day: "2026-06-15",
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

    db.tables.attendance_entries = JUNE_DAYS.map((date, i) => ({
      id: `entry-${i}`,
      employee_id: TEST_IDS.employees.employee,
      date,
      code_id: "code-p",
      approval_state: "approved",
    }));

    db.tables.fnf_clearances = [
      {
        id: "clear-1",
        settlement_id: "set-1",
        status: "cleared",
        checkpoint_name: "IT Asset Return",
        recovery_amount: 0,
      },
    ];

    db.tables.leave_balances = [];
    db.tables.fnf_settings = [];
    db.tables.payroll_runs = [];
    db.tables.payslips = [];
    db.tables.leave_requests = [];

    db.tables.fnf_settlements = [
      {
        id: "set-1",
        employee_id: TEST_IDS.employees.employee,
        status: "clearance_pending",
        resignation_date: "2026-04-01",
        last_working_day: "2026-06-15",
        notice_required_days: 0,
        notice_waived: true,
        gratuity_waived: false,
        prorated_salary_amount: 0,
        net_settlement: 0,
        gross_settlement: 0,
      },
    ];
  });

  it("finalizes cleanly when the stored draft matches a fresh recompute", async () => {
    const calculated = await calculateFnfDraftCore(client, "set-1");
    Object.assign(db.tables.fnf_settlements[0], {
      prorated_salary_amount: calculated.prorated_salary_amount,
      net_settlement: calculated.net_settlement,
      gross_settlement: calculated.gross_settlement,
    });

    // D11: the preparer's call only records the preparer.
    await expect(
      finalizeAndSettleFnfCore(client, "set-1", TEST_IDS.users.hrAdmin),
    ).resolves.toEqual(expect.objectContaining({ stage: "prepared" }));
    expect(
      db.tables.fnf_settlements.find((s: any) => s.id === "set-1").status,
    ).toBe("clearance_pending");

    // A different HR or Admin user confirms and settles.
    await expect(
      finalizeAndSettleFnfCore(client, "set-1", "usr-hr-confirmer"),
    ).resolves.toEqual(
      expect.objectContaining({ ok: true, stage: "settled" }),
    );

    expect(
      db.tables.fnf_settlements.find((s: any) => s.id === "set-1").status,
    ).toBe("settled");
    // D6: settling opens the alumni window; the login is banned later by the
    // alumni-expiry job, not here.
    expect(db.bannedUserIds?.has(TEST_IDS.users.employee)).toBeFalsy();
    const emp = db.tables.employees.find(
      (e: any) => e.id === TEST_IDS.employees.employee,
    );
    expect(emp.offboarding_status).toBe("alumni");
    expect(Date.parse(emp.alumni_access_until)).toBeGreaterThan(Date.now());
  });

  it("refuses to finalize once a clearance changes after the draft was saved", async () => {
    const calculated = await calculateFnfDraftCore(client, "set-1");
    Object.assign(db.tables.fnf_settlements[0], {
      prorated_salary_amount: calculated.prorated_salary_amount,
      net_settlement: calculated.net_settlement,
      gross_settlement: calculated.gross_settlement,
    });

    // A clearance's recovery amount is edited (e.g. a damaged laptop found
    // during handover) without re-drafting the settlement.
    db.tables.fnf_clearances[0].recovery_amount = 5000;

    await expect(
      finalizeAndSettleFnfCore(client, "set-1", TEST_IDS.users.hrAdmin),
    ).rejects.toThrow(/no longer matches what current inputs compute/);

    // Refused, so nothing was locked or archived.
    expect(
      db.tables.fnf_settlements.find((s: any) => s.id === "set-1").status,
    ).toBe("clearance_pending");
  });

  it("refuses to confirm by the same user who prepared it", async () => {
    const calculated = await calculateFnfDraftCore(client, "set-1");
    Object.assign(db.tables.fnf_settlements[0], {
      prorated_salary_amount: calculated.prorated_salary_amount,
      net_settlement: calculated.net_settlement,
      gross_settlement: calculated.gross_settlement,
    });

    await finalizeAndSettleFnfCore(client, "set-1", TEST_IDS.users.hrAdmin);
    await expect(
      finalizeAndSettleFnfCore(client, "set-1", TEST_IDS.users.hrAdmin),
    ).rejects.toThrow(/cannot confirm it. A different HR or Admin user/);
    expect(
      db.tables.fnf_settlements.find((s: any) => s.id === "set-1").status,
    ).toBe("clearance_pending");
  });

  it("refuses to prepare without a signed-in user", async () => {
    const calculated = await calculateFnfDraftCore(client, "set-1");
    Object.assign(db.tables.fnf_settlements[0], {
      prorated_salary_amount: calculated.prorated_salary_amount,
      net_settlement: calculated.net_settlement,
      gross_settlement: calculated.gross_settlement,
    });

    await expect(finalizeAndSettleFnfCore(client, "set-1")).rejects.toThrow(
      /Sign in to finalize/,
    );
  });
});
