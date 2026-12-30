/**
 * Someone with no approved attendance at all in the period holds the run until HR confirms them;
 * confirmed, they are paid nothing (ADR 0031). January 2026: the 31st is a Saturday.
 */
import { describe, expect, it, mock } from "bun:test";

import {
  hrContext,
  markDays,
  payrollWorld,
  RUN,
} from "../fixtures/payroll-run-world";

let currentAdmin: any = null;
mock.module("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: new Proxy({}, { get: (_t, p) => (currentAdmin as any)[p] }),
}));

const payroll = await import("@/lib/payroll.server");

type World = ReturnType<typeof payrollWorld>;

async function calculated(
  setup: (db: World) => void = () => {},
  opts: Partial<Parameters<typeof payrollWorld>[0]> = {},
) {
  const db = payrollWorld({ from: "2026-01-01", to: "2026-01-31", ...opts });
  setup(db);
  currentAdmin = db.createClient();
  await payroll.calculatePayrollRunCore({ runId: RUN }, hrContext(db));
  return db;
}

/** The finalize database function is not part of the in-memory database. */
function finalize(db: World) {
  const context = hrContext(db);
  const rpc = context.supabase.rpc;
  const finalized: string[] = [];
  context.supabase.rpc = async (name: string, args: any) => {
    if (name !== "finalize_payroll_run") return rpc(name, args);
    finalized.push(args._run_id);
    return { data: null, error: null };
  };
  return payroll
    .finalizePayrollRunCore({ runId: RUN }, context)
    .then(() => finalized);
}

const listed = (db: World) =>
  payroll.listRunBlockersCore({ runId: RUN }, hrContext(db));

const override = (db: World, kind: "no_attendance" | "missing_salary") =>
  payroll.overrideBlockerCore(
    {
      runId: RUN,
      leaveRequestId: null,
      employeeId: "e1",
      kind,
      note: null,
    },
    hrContext(db),
  );

const overrides = (db: World) =>
  (db.tables.payroll_run_overrides ?? []) as any[];

describe("a person with no approved attendance in the period", () => {
  it("holds the run and is named", async () => {
    const db = await calculated();
    await expect(finalize(db)).rejects.toThrow(
      "Asha has no approved attendance in this period",
    );
    expect(await listed(db)).toMatchObject([
      {
        kind: "no_attendance",
        employee_id: "e1",
        employee_name: "Asha",
        reason: "No approved attendance in this period",
      },
    ]);
  });

  it("says when their attendance is waiting for approval", async () => {
    const db = await calculated((w) => {
      markDays(w, "2026-01-05", "2026-01-07");
      for (const e of w.tables.attendance_entries) e.approval_state = "applied";
    });
    await expect(finalize(db)).rejects.toThrow("waiting for approval");
    expect(await listed(db)).toMatchObject([
      { reason: "Attendance is still waiting for approval" },
    ]);
  });

  it("is paid nothing once HR confirms, and the confirmation is recorded", async () => {
    const db = await calculated();
    await override(db, "no_attendance");
    expect(await listed(db)).toEqual([]);
    expect(await finalize(db)).toEqual([RUN]);
    expect(db.tables.payslips[0]!.net_pay).toBe(0);
    expect(overrides(db)).toMatchObject([
      { employee_id: "e1", kind: "no_attendance" },
    ]);
    expect(JSON.stringify(db.tables.audit_logs)).toContain("no_attendance");
  });

  it("is paid for days approved after the confirmation", async () => {
    const db = await calculated();
    await override(db, "no_attendance");
    markDays(db, "2026-01-05", "2026-01-09");
    await expect(finalize(db)).rejects.toThrow("recalculate");
    currentAdmin = db.createClient();
    await payroll.calculatePayrollRunCore({ runId: RUN }, hrContext(db));
    expect(Number(db.tables.payslips[0]!.gross_pay)).toBeGreaterThan(0);
    expect(await finalize(db)).toEqual([RUN]);
  });

  it("is covered when HR already allowed zero salary", async () => {
    const db = await calculated();
    await override(db, "missing_salary");
    expect(await listed(db)).toEqual([]);
    await override(db, "no_attendance");
    expect(overrides(db)).toMatchObject([{ kind: "missing_salary" }]);
    expect(overrides(db)).toHaveLength(1);
    expect(await finalize(db)).toEqual([RUN]);
  });

  it("does not have a missing salary waived by the confirmation", async () => {
    const db = payrollWorld({
      from: "2026-01-01",
      to: "2026-01-31",
      salary: 0,
    });
    currentAdmin = db.createClient();
    await override(db, "no_attendance");
    expect(await listed(db)).toMatchObject([{ kind: "missing_salary" }]);
    await expect(
      payroll.calculatePayrollRunCore({ runId: RUN }, hrContext(db)),
    ).rejects.toThrow("missing base salary");
    await override(db, "missing_salary");
    expect(overrides(db)).toMatchObject([{ kind: "missing_salary" }]);
    expect(await listed(db)).toEqual([]);
  });

  it("cannot be confirmed when they are not being held", async () => {
    const db = await calculated((w) => markDays(w, "2026-01-05", "2026-01-05"));
    await expect(override(db, "no_attendance")).rejects.toThrow(
      "not waiting for this confirmation",
    );
    expect(overrides(db)).toEqual([]);
  });

  it("refuses to finalize when the attendance cannot be read", async () => {
    const db = await calculated();
    const client = db.createClient() as any;
    currentAdmin = {
      ...client,
      rpc: client.rpc?.bind(client),
      storage: client.storage,
      from: (table: string) => {
        const query = client.from(table);
        if (table !== "attendance_entries") return query;
        const failed = { data: null, error: { message: "boom" } };
        const chain: any = new Proxy(
          {},
          {
            get: (_t, p) =>
              p === "then"
                ? (ok: any, no: any) => Promise.resolve(failed).then(ok, no)
                : () => chain,
          },
        );
        return chain;
      },
    };
    await expect(listed(db)).rejects.toThrow("Could not load the attendance");
  });
});

describe("who is not held", () => {
  it.each(["unpaid_loss_of_pay", "leave_deduction"])(
    "someone marked with a %s day",
    async (treatment) => {
      const db = await calculated((w) => {
        w.tables.attendance_codes.push({
          id: "c-x",
          short_code: "X",
          payroll_treatment: treatment,
          day_weight: 1,
        });
        markDays(w, "2026-01-05", "2026-01-05", "c-x");
      });
      expect(await listed(db)).toEqual([]);
    },
  );

  it("someone whose time here has no working day", async () => {
    const db = await calculated(() => {}, {
      employee: { join_date: "2026-01-31" },
    });
    expect(await listed(db)).toEqual([]);
    expect(await finalize(db)).toEqual([RUN]);
  });

  it("someone whose only working day was a holiday", async () => {
    const db = await calculated(
      (w) =>
        w.tables.company_holidays.push({
          date: "2026-01-30",
          location_id: null,
          is_optional: false,
        }),
      { employee: { join_date: "2026-01-30" } },
    );
    expect(await listed(db)).toEqual([]);
  });

  it("anyone while the period is still running", async () => {
    const db = payrollWorld({ from: "2099-01-01", to: "2099-01-31" });
    currentAdmin = db.createClient();
    expect(await listed(db)).toEqual([]);
  });
});
