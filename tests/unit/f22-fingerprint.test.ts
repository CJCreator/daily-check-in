import { describe, it, expect } from "bun:test";
import { computeInputFingerprint } from "@/lib/payroll.functions";

// F22: the finalize freshness check hashes everything a payslip's numbers
// are derived from. Before this fix the hash only covered attendance
// entries, employee salary/statutory fields and the holiday calendar —
// an edit to a code's Payroll Treatment (Codes screen) or to `leave_rules`
// (Leave Rules screen) made after `calculatePayrollRun` but before
// `finalizePayrollRun` went completely undetected, so finalize proceeded
// on stale numbers. These tests fail (identical hash) on the pre-fix
// 3-argument signature and pass once code treatments and leave rules are
// hashed too.

const baseEntries = [
  {
    employee_id: "emp-1",
    date: "2026-01-05",
    code_id: "code-p",
    approval_state: "approved",
    updated_at: "2026-01-05T10:00:00Z",
  },
];
const baseEmployees = [
  {
    id: "emp-1",
    base_salary: 30000,
    is_pf_eligible: true,
    pf_capped: false,
    is_esi_eligible: false,
    monthly_tds: 0,
    join_date: "2020-01-01",
    exit_date: null,
    team_id: "team-1",
  },
];
const baseHolidays = ["2026-01-26"];
const baseCodeTreatments = [
  {
    id: "code-p",
    short_code: "P",
    payroll_treatment: "paid_working",
    day_weight: 1,
  },
  {
    id: "code-unpaid",
    short_code: "LWP",
    payroll_treatment: "unpaid_loss_of_pay",
    day_weight: 0,
  },
];
const baseLeaveRules = [
  {
    code_id: "code-cl",
    team_id: null,
    monthly_allowance: 1,
    annual_quota: 12,
    max_carry_forward: 5,
  },
];

describe("F22: computeInputFingerprint covers code treatments and leave rules", () => {
  it("produces the same hash when nothing changed", async () => {
    const a = await computeInputFingerprint(
      baseEntries,
      baseEmployees,
      baseHolidays,
      baseCodeTreatments,
      baseLeaveRules,
    );
    const b = await computeInputFingerprint(
      baseEntries,
      baseEmployees,
      baseHolidays,
      baseCodeTreatments,
      baseLeaveRules,
    );
    expect(a).toBe(b);
  });

  it("changes when an attendance code's payroll_treatment changes (Codes screen edit after calculation)", async () => {
    const before = await computeInputFingerprint(
      baseEntries,
      baseEmployees,
      baseHolidays,
      baseCodeTreatments,
      baseLeaveRules,
    );
    const editedTreatments = baseCodeTreatments.map((c) =>
      c.id === "code-unpaid" ? { ...c, payroll_treatment: "paid_working" } : c,
    );
    const after = await computeInputFingerprint(
      baseEntries,
      baseEmployees,
      baseHolidays,
      editedTreatments,
      baseLeaveRules,
    );
    expect(after).not.toBe(before);
  });

  it("changes when a code's day_weight changes", async () => {
    const before = await computeInputFingerprint(
      baseEntries,
      baseEmployees,
      baseHolidays,
      baseCodeTreatments,
      baseLeaveRules,
    );
    const editedTreatments = baseCodeTreatments.map((c) =>
      c.id === "code-p" ? { ...c, day_weight: 0.5 } : c,
    );
    const after = await computeInputFingerprint(
      baseEntries,
      baseEmployees,
      baseHolidays,
      editedTreatments,
      baseLeaveRules,
    );
    expect(after).not.toBe(before);
  });

  it("changes when a leave_rules row is edited (Leave Rules screen edit after calculation)", async () => {
    const before = await computeInputFingerprint(
      baseEntries,
      baseEmployees,
      baseHolidays,
      baseCodeTreatments,
      baseLeaveRules,
    );
    const editedRules = baseLeaveRules.map((r) => ({
      ...r,
      monthly_allowance: 2,
    }));
    const after = await computeInputFingerprint(
      baseEntries,
      baseEmployees,
      baseHolidays,
      baseCodeTreatments,
      editedRules,
    );
    expect(after).not.toBe(before);
  });

  it("changes when a leave_rules row is added or removed", async () => {
    const before = await computeInputFingerprint(
      baseEntries,
      baseEmployees,
      baseHolidays,
      baseCodeTreatments,
      baseLeaveRules,
    );
    const after = await computeInputFingerprint(
      baseEntries,
      baseEmployees,
      baseHolidays,
      baseCodeTreatments,
      [],
    );
    expect(after).not.toBe(before);
  });

  it("is order-independent (sorted before hashing)", async () => {
    const reorderedTreatments = [...baseCodeTreatments].reverse();
    const reorderedRules = [...baseLeaveRules].reverse();
    const a = await computeInputFingerprint(
      baseEntries,
      baseEmployees,
      baseHolidays,
      baseCodeTreatments,
      baseLeaveRules,
    );
    const b = await computeInputFingerprint(
      baseEntries,
      baseEmployees,
      baseHolidays,
      reorderedTreatments,
      reorderedRules,
    );
    expect(a).toBe(b);
  });

  it("still changes when only the pre-existing inputs (attendance/holiday) change", async () => {
    const before = await computeInputFingerprint(
      baseEntries,
      baseEmployees,
      baseHolidays,
      baseCodeTreatments,
      baseLeaveRules,
    );
    const after = await computeInputFingerprint(
      baseEntries,
      baseEmployees,
      ["2026-01-27"],
      baseCodeTreatments,
      baseLeaveRules,
    );
    expect(after).not.toBe(before);
  });
});
