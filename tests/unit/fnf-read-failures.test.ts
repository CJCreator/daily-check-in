/**
 * Wave 4 money-3 (audit MAIN): a settlement read that fails must stop the settlement, not pass
 * quietly. Supabase returns { error } rather than throwing, so each read is checked by hand.
 * Before this change a failed read came back as "no rows" and the gates passed.
 */
import { describe, it, expect } from "bun:test";
import { InMemoryTestDatabase } from "../fixtures/test-db";
import {
  calculateFnfDraftCore,
  finalizeAndSettleFnfCore,
} from "@/lib/fnf.server";

const E = "e1";
const SET = "s";

/** Every read of `table` fails with a timeout; everything else works. */
function failing(client: any, table: string) {
  const bad: any = new Proxy(function () {}, {
    get: (_t, p) =>
      p === "then"
        ? (ok: any) =>
            ok({
              data: null,
              count: null,
              error: { code: "57014", message: "timeout" },
            })
        : () => bad,
  });
  return new Proxy(client, {
    get: (t, p) =>
      p === "from" ? (n: string) => (n === table ? bad : t.from(n)) : t[p],
  });
}

/** A June 2026 settlement with a joined employee, present every day up to the LWD. */
function seed(lwd: string, status = "clearance_pending") {
  const db = new InMemoryTestDatabase();
  const days = Number(lwd.slice(8));
  db.tables.employees = [
    {
      id: E,
      user_id: "u",
      name: "A",
      active: true,
      team_id: null,
      join_date: "2020-01-01",
      base_salary: 60000,
      is_pf_eligible: false,
      is_esi_eligible: false,
      monthly_tds: 0,
      offboarding_status: "clearance_pending",
      last_working_day: lwd,
    },
  ] as any;
  db.tables.attendance_codes = [
    { id: "p", short_code: "P", label: "P", payroll_treatment: "paid_working" },
  ] as any;
  db.tables.attendance_entries = Array.from({ length: days }, (_, i) => ({
    id: "a" + i,
    employee_id: E,
    date: `2026-06-${String(i + 1).padStart(2, "0")}`,
    code_id: "p",
    approval_state: "approved",
  })) as any;
  for (const t of [
    "fnf_clearances",
    "leave_balances",
    "fnf_settings",
    "payroll_runs",
    "payslips",
    "leave_requests",
    "salary_rules",
    "employee_salary_history",
  ]) {
    (db.tables as any)[t] = [];
  }
  db.tables.fnf_settlements = [
    {
      id: SET,
      employee_id: E,
      status,
      resignation_date: "2026-04-01",
      last_working_day: lwd,
      notice_required_days: 0,
      notice_waived: true,
      gratuity_waived: false,
    },
  ] as any;
  return db;
}

describe("draft calculation fails loudly when a read fails", () => {
  it("rejects when fnf_clearances cannot be read", async () => {
    const db = seed("2026-06-30");
    const client = failing(db.createSupabaseClient(), "fnf_clearances");
    await expect(calculateFnfDraftCore(client as any, SET)).rejects.toThrow(
      "Could not load fnf clearances.",
    );
  });

  it("rejects when salary_rules cannot be read", async () => {
    const db = seed("2026-06-30");
    const client = failing(db.createSupabaseClient(), "salary_rules");
    await expect(calculateFnfDraftCore(client as any, SET)).rejects.toThrow(
      "Could not load salary rules.",
    );
  });

  it("rejects when employee_salary_history cannot be read", async () => {
    const db = seed("2026-06-30");
    const client = failing(
      db.createSupabaseClient(),
      "employee_salary_history",
    );
    await expect(calculateFnfDraftCore(client as any, SET)).rejects.toThrow(
      "Could not load salary history.",
    );
  });

  it("rejects when payslips cannot be read for an exit month already in a locked run", async () => {
    const db = seed("2026-06-30");
    db.tables.payroll_runs = [
      {
        id: "r1",
        period_start: "2026-06-01",
        period_end: "2026-06-30",
        status: "finalized",
      },
    ] as any;
    const client = failing(db.createSupabaseClient(), "payslips");
    await expect(calculateFnfDraftCore(client as any, SET)).rejects.toThrow(
      "Could not load payslips.",
    );
  });
});

describe("finalize fails loudly when a gate read fails", () => {
  it("rejects, and writes nothing, when fnf_clearances cannot be read", async () => {
    const db = seed("2026-06-30");
    const client = failing(db.createSupabaseClient(), "fnf_clearances");
    await expect(
      finalizeAndSettleFnfCore(client as any, SET, "usr-hr"),
    ).rejects.toThrow("Could not load fnf clearances.");
    expect(db.tables.fnf_settlements[0]!.status).toBe("clearance_pending");
  });

  it("rejects, and writes nothing, when leave_requests cannot be read", async () => {
    const db = seed("2026-06-30");
    const client = failing(db.createSupabaseClient(), "leave_requests");
    await expect(
      finalizeAndSettleFnfCore(client as any, SET, "usr-hr"),
    ).rejects.toThrow("Could not load leave requests.");
    expect(db.tables.fnf_settlements[0]!.status).toBe("clearance_pending");
  });
});
