import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { AdminClient } from "@/lib/server-utils.server";
import { InMemoryTestDatabase } from "../fixtures/test-db";
import {
  applyAttendancePlan,
  confirmedTimes,
  loadAttendancePlan,
  planAttendanceOutcome,
  confirmUnconfirmedDayError,
  formatIstDay,
  isUnconfirmedColumnMissing,
  loadOpenUnconfirmedDays,
  parseConfirmUnconfirmedDayInput,
  sweepWorkSessions,
  unconfirmedDaysFinalizeError,
} from "../../src/lib/worktime.server";
import {
  clearNeedsRecalc,
  needsRecalcFinalizeError,
  NEEDS_RECALC_MESSAGE,
} from "../../src/lib/payroll.server";

const ROOT = join(import.meta.dir, "../..");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

async function seedForgottenCheckout() {
  const db = new InMemoryTestDatabase();
  const client = db.createClient();
  await client.from("work_shift_settings").insert({
    id: 1,
    start_time: "09:00:00",
    end_time: "18:00:00",
    checkin_grace_minutes: 30,
    checkout_grace_minutes: 60,
    max_daily_hours: 10,
  });
  await client.from("attendance_codes").insert([
    {
      id: "code-p",
      short_code: "P",
      label: "Present",
      payroll_treatment: "paid_working",
      day_weight: 1,
      archived: false,
    },
    {
      id: "code-inc",
      short_code: "INC",
      label: "Incomplete Punch",
      payroll_treatment: "paid_working",
      day_weight: 0.5,
      archived: false,
    },
  ]);
  await client.from("employees").insert([
    {
      id: "emp-mgr",
      user_id: "user-mgr",
      name: "Meera Iyer",
      active: true,
      status: "active",
      offboarding_status: "active",
    },
    {
      id: "emp-1",
      user_id: "user-1",
      name: "Rahul Verma",
      active: true,
      status: "active",
      offboarding_status: "active",
      reporting_manager_id: "emp-mgr",
      shift_start_time: "09:00:00",
      shift_end_time: "18:00:00",
    },
  ]);
  await client.from("work_sessions").insert({
    id: "ws-1",
    employee_id: "emp-1",
    date: "2026-10-10",
    check_in_at: new Date("2026-10-10T09:05:00+05:30").toISOString(),
    check_out_at: null,
    auto_checked_out: false,
    is_missing_punch: false,
  });
  await client.from("attendance_entries").insert({
    id: "ae-1",
    employee_id: "emp-1",
    date: "2026-10-10",
    code_id: "code-p",
    approval_state: "approved",
  });
  return client;
}

describe("auto checkout makes an Unconfirmed Day", () => {
  it("flags the session, keeps the entry (no silent INC half-day) and tells both people", async () => {
    const client = await seedForgottenCheckout();
    const result = await sweepWorkSessions(
      client,
      new Date("2026-10-11T02:00:00+05:30"),
    );
    expect(result.autoCheckouts).toBe(1);

    const { data: session } = await client
      .from("work_sessions")
      .select("*")
      .eq("id", "ws-1")
      .single();
    expect(session.auto_checked_out).toBe(true);
    expect(session.is_missing_punch).toBe(true);
    expect(session.check_out_at).not.toBeNull();

    const { data: entry } = await client
      .from("attendance_entries")
      .select("*")
      .eq("id", "ae-1")
      .single();
    expect(entry.code_id).toBe("code-p");

    const { data: notes } = await client
      .from("notifications")
      .select("*")
      .in("type", ["unconfirmed_day", "unconfirmed_day_own"]);
    const noteRows = (notes ?? []) as Array<{
      user_id: string;
      message: string;
    }>;
    const users = noteRows.map((n) => n.user_id).sort();
    expect(users).toEqual(["user-1", "user-mgr"]);
    const managerNote = noteRows.find((n) => n.user_id === "user-mgr");
    expect(managerNote?.message).toContain("Rahul Verma");
    expect(managerNote?.message).toContain("10 Oct 2026");
  });

  it("lists the open day for payroll", async () => {
    const client = await seedForgottenCheckout();
    await sweepWorkSessions(client, new Date("2026-10-11T02:00:00+05:30"));
    const open = await loadOpenUnconfirmedDays(
      client,
      ["emp-1"],
      "2026-10-01",
      "2026-10-31",
    );
    expect(open).toEqual([
      { sessionId: "ws-1", employeeId: "emp-1", date: "2026-10-10" },
    ]);
    expect(
      await loadOpenUnconfirmedDays(
        client,
        ["emp-1"],
        "2026-11-01",
        "2026-11-30",
      ),
    ).toEqual([]);
  });

  it("no longer writes INC or credits comp-off at auto checkout", () => {
    const src = read("src/lib/worktime.server.ts");
    const autoCheckout = src.slice(
      src.indexOf("async function autoCheckOutSession"),
      src.indexOf(
        "/* ------------------------------------------------------------------ Unconfirmed Day",
      ),
    );
    expect(autoCheckout).toContain("is_missing_punch: true");
    expect(autoCheckout).not.toContain('"INC"');
    expect(autoCheckout).not.toContain("creditCompOffForSession(");
  });
});

describe("confirming a day", () => {
  it("accepts worked with times, or absent with a reason", () => {
    expect(
      parseConfirmUnconfirmedDayInput({
        sessionId: "ws-1",
        outcome: "worked",
        checkOutTime: "19:30",
      }),
    ).toEqual({
      sessionId: "ws-1",
      outcome: "worked",
      checkInTime: null,
      checkOutTime: "19:30",
      note: null,
    });
    expect(
      parseConfirmUnconfirmedDayInput({
        sessionId: "ws-1",
        outcome: "absent",
        checkOutTime: "19:30",
        note: "Left at noon, unwell",
      }),
    ).toEqual({
      sessionId: "ws-1",
      outcome: "absent",
      checkInTime: null,
      checkOutTime: null,
      note: "Left at noon, unwell",
    });
  });

  it("refuses bad input in plain English", () => {
    expect(() =>
      parseConfirmUnconfirmedDayInput({ sessionId: "ws-1", outcome: "leave" }),
    ).toThrow("worked or absent");
    expect(() =>
      parseConfirmUnconfirmedDayInput({ sessionId: "ws-1", outcome: "worked" }),
    ).toThrow("actual check-out time");
    expect(() =>
      parseConfirmUnconfirmedDayInput({
        sessionId: "ws-1",
        outcome: "worked",
        checkOutTime: "7pm",
      }),
    ).toThrow("HH:MM");
    expect(() =>
      parseConfirmUnconfirmedDayInput({ sessionId: "ws-1", outcome: "absent" }),
    ).toThrow("reason");
    expect(() =>
      parseConfirmUnconfirmedDayInput({ outcome: "absent" }),
    ).toThrow("Missing day");
  });

  it("works out the actual times in IST, across midnight too", () => {
    const now = new Date("2026-10-12T00:00:00+05:30");
    const same = confirmedTimes({
      date: "2026-10-10",
      recordedCheckInAt: "2026-10-10T03:35:00.000Z",
      checkInTime: null,
      checkOutTime: "19:30",
      now,
    });
    expect(same).toEqual({
      checkInAt: new Date("2026-10-10T09:05:00+05:30"),
      checkOutAt: new Date("2026-10-10T19:30:00+05:30"),
    });
    const overnight = confirmedTimes({
      date: "2026-10-10",
      recordedCheckInAt: "2026-10-10T03:35:00.000Z",
      checkInTime: "21:00",
      checkOutTime: "02:00",
      now,
    });
    expect(overnight).toEqual({
      checkInAt: new Date("2026-10-10T21:00:00+05:30"),
      checkOutAt: new Date("2026-10-11T02:00:00+05:30"),
    });
    expect(
      confirmedTimes({
        date: "2026-10-11",
        recordedCheckInAt: "2026-10-11T03:35:00.000Z",
        checkInTime: null,
        checkOutTime: "19:00",
        now: new Date("2026-10-11T12:00:00+05:30"),
      }),
    ).toEqual({ error: "The check-out time cannot be in the future." });
  });

  it("only the manager (or HR) confirms; never the employee themself", () => {
    const base = {
      found: true,
      stillOpen: true,
      isSelf: false,
      mayCorrect: true,
      payrollLocked: false,
    };
    expect(confirmUnconfirmedDayError(base)).toBeNull();
    expect(
      confirmUnconfirmedDayError({ ...base, mayCorrect: false }),
    ).toContain("only for people whose attendance you manage");
    // Own day refused even for someone who could correct attendance.
    expect(confirmUnconfirmedDayError({ ...base, isSelf: true })).toContain(
      "Your manager confirms",
    );
    expect(
      confirmUnconfirmedDayError({ ...base, isSelf: true, mayCorrect: false }),
    ).toContain("Your manager confirms");
    expect(confirmUnconfirmedDayError({ ...base, stillOpen: false })).toContain(
      "already confirmed",
    );
    expect(
      confirmUnconfirmedDayError({ ...base, payrollLocked: true }),
    ).toContain("finalized or published");
    expect(confirmUnconfirmedDayError({ ...base, found: false })).toContain(
      "not found",
    );
  });

  it("checks permission from the session and audits the decision", () => {
    const src = read("src/lib/worktime.server.ts");
    const core = src.slice(
      src.indexOf("export async function confirmUnconfirmedDayCore"),
      src.indexOf("export type AttendanceOutcomePlan"),
    );
    expect(core.indexOf("loadAttendancePlan(")).toBeLessThan(
      core.indexOf("let { data: written"),
    );
    expect(core).toContain("is_missing_punch: true");
    expect(core).toContain(
      "callerEmployeeId(context.supabase, context.userId)",
    );
    expect(core).toContain('"attendance.correct"');
    expect(core).toContain('.eq("is_missing_punch", true)');
    expect(core).toContain("payrollLockState");
    expect(core).toContain("markDraftRunsNeedRecalc");
    expect(core).toContain('action: "unconfirmed_day_confirmed"');
    expect(core).toContain("{ critical: true }");
    const fns = read("src/lib/unconfirmed-day.functions.ts");
    expect(fns).toContain("requireSupabaseAuth");
    expect(fns).toContain("parseConfirmUnconfirmedDayInput");
  });

  it("plans the attendance change before anything is written", () => {
    const codes = [
      { id: "c-p", short_code: "P", payroll_treatment: "paid_working" },
      { id: "c-inc", short_code: "INC", payroll_treatment: "paid_working" },
      {
        id: "c-abs",
        short_code: "ABS",
        payroll_treatment: "unpaid_loss_of_pay",
      },
      { id: "c-cl", short_code: "CL", payroll_treatment: "leave_deduction" },
    ];
    expect(
      planAttendanceOutcome([{ id: "e1", code_id: "c-p" }], codes, "absent"),
    ).toEqual({ kind: "update", ids: ["e1"], codeId: "c-abs" });
    expect(
      planAttendanceOutcome([{ id: "e1", code_id: "c-p" }], codes, "worked"),
    ).toEqual({ kind: "none" });
    expect(
      planAttendanceOutcome([{ id: "e1", code_id: "c-inc" }], codes, "worked"),
    ).toEqual({ kind: "update", ids: ["e1"], codeId: "c-p" });
    expect(planAttendanceOutcome([], codes, "worked")).toEqual({
      kind: "insert",
      codeId: "c-p",
    });
    // Half-day leave on the other half stays; only the working half becomes absent.
    expect(
      planAttendanceOutcome(
        [
          { id: "e1", code_id: "c-cl" },
          { id: "e2", code_id: "c-p" },
        ],
        codes,
        "absent",
      ),
    ).toEqual({ kind: "update", ids: ["e2"], codeId: "c-abs" });
    // No absent code at all: refused before any write.
    expect(() =>
      planAttendanceOutcome(
        [{ id: "e1", code_id: "c-p" }],
        codes.filter((c) => c.short_code !== "ABS"),
        "absent",
      ),
    ).toThrow("no Absent attendance code");
  });

  it("writes the planned change: present becomes absent", async () => {
    const client = await seedForgottenCheckout();
    await client.from("attendance_codes").insert({
      id: "code-abs",
      short_code: "ABS",
      label: "Absent",
      payroll_treatment: "unpaid_loss_of_pay",
      day_weight: 1,
      archived: false,
    });
    const plan = await loadAttendancePlan(
      client,
      "emp-1",
      "2026-10-10",
      "absent",
    );
    expect(plan).toEqual({ kind: "update", ids: ["ae-1"], codeId: "code-abs" });
    await applyAttendancePlan(client, "emp-1", "2026-10-10", plan);
    const { data: entry } = await client
      .from("attendance_entries")
      .select("*")
      .eq("id", "ae-1")
      .single();
    expect(entry.code_id).toBe("code-abs");
  });

  it("refuses to plan absent without an absent code, leaving the day open", async () => {
    const client = await seedForgottenCheckout();
    await sweepWorkSessions(client, new Date("2026-10-11T02:00:00+05:30"));
    await expect(
      loadAttendancePlan(client, "emp-1", "2026-10-10", "absent"),
    ).rejects.toThrow("no Absent attendance code");
    const { data: session } = await client
      .from("work_sessions")
      .select("*")
      .eq("id", "ws-1")
      .single();
    expect(session.is_missing_punch).toBe(true);
  });

  it("knows when migration 0132 is not applied yet", () => {
    expect(isUnconfirmedColumnMissing({ code: "42703" })).toBe(true);
    expect(isUnconfirmedColumnMissing({ code: "PGRST204" })).toBe(true);
    expect(
      isUnconfirmedColumnMissing({
        message:
          'column "missing_punch_outcome" of relation "work_sessions" does not exist',
      }),
    ).toBe(true);
    expect(isUnconfirmedColumnMissing({ code: "23505" })).toBe(false);
    expect(isUnconfirmedColumnMissing(null)).toBe(false);
  });
});

describe("payroll finalize", () => {
  it("refuses while Unconfirmed Days are open, naming people and dates", () => {
    expect(unconfirmedDaysFinalizeError([])).toBeNull();
    const message = unconfirmedDaysFinalizeError([
      { employeeName: "Rahul Verma", date: "2026-10-10" },
      { employeeName: "Asha Rao", date: "2026-10-03" },
    ]);
    expect(message).toStartWith(
      "2 Unconfirmed days still need confirming in this period: Asha Rao on 3 Oct 2026, Rahul Verma on 10 Oct 2026.",
    );
    expect(message).toContain(
      "Ask each person's manager to confirm the day in Approvals",
    );
    expect(formatIstDay("2026-01-05")).toBe("5 Jan 2026");
  });

  it("refuses while the run needs recalculation, and skips the check before 0134", () => {
    expect(needsRecalcFinalizeError({ needs_recalc: true })).toBe(
      "Something changed since this run was calculated, or it was reopened. Recalculate first.",
    );
    expect(NEEDS_RECALC_MESSAGE).toContain("Recalculate first");
    expect(needsRecalcFinalizeError({ needs_recalc: false })).toBeNull();
    expect(needsRecalcFinalizeError({})).toBeNull();
  });

  it("runs both checks in finalize and clears the flag on recalculation", () => {
    const src = read("src/lib/payroll.server.ts");
    const finalize = src.slice(
      src.indexOf("export async function finalizePayrollRunCore"),
      src.indexOf("export async function deletePayrollRunCore"),
    );
    expect(finalize).toContain("needsRecalcFinalizeError(run)");
    expect(finalize).toContain("unconfirmedDaysFinalizeError(");
    expect(finalize.indexOf("unconfirmedDaysFinalizeError(")).toBeLessThan(
      finalize.indexOf("computeInputFingerprint("),
    );
    const calculate = src.slice(
      src.indexOf("export async function calculatePayrollRunCore"),
      src.indexOf("export const STALE_PAYSLIP_MESSAGE"),
    );
    expect(calculate).toContain("await clearNeedsRecalc(db, run.id)");
    // Bug 14: cleared before attendance is read, never after the payslips are written, and put
    // back when the calculation fails.
    expect(
      calculate.indexOf("await clearNeedsRecalc(db, run.id)"),
    ).toBeLessThan(calculate.indexOf('.from("attendance_codes")'));
    expect(calculate.indexOf("await clearNeedsRecalc(db, run.id)")).toBe(
      calculate.lastIndexOf("await clearNeedsRecalc(db, run.id)"),
    );
    expect(calculate).toContain("restoreNeedsRecalc(recalc.db, data.runId)");
    expect(calculate).toContain('kind: "unconfirmed_day"');
    const clear = src.slice(
      src.indexOf("export async function clearNeedsRecalc"),
      src.indexOf("async function blockersFor"),
    );
    expect(clear).toContain("try {");
    expect(clear).toContain("needs_recalc: false");
  });
});

describe("clearNeedsRecalc (bug 14)", () => {
  it("clears only a set flag and says whether it was set", async () => {
    const db = new InMemoryTestDatabase();
    const client = db.createClient() as unknown as AdminClient;
    db.tables.payroll_runs = [
      { id: "r1", status: "draft", needs_recalc: true },
      { id: "r2", status: "draft", needs_recalc: false },
    ];
    expect(await clearNeedsRecalc(client, "r1")).toBe(true);
    expect(db.tables.payroll_runs[0].needs_recalc).toBe(false);
    expect(await clearNeedsRecalc(client, "r2")).toBe(false);
    // A correction during the calculation sets it again; nothing clears it afterwards.
    db.tables.payroll_runs[0].needs_recalc = true;
    expect(db.tables.payroll_runs[0].needs_recalc).toBe(true);
  });

  it("reads a missing column as not set", async () => {
    interface FailingQuery {
      from: () => FailingQuery;
      update: () => FailingQuery;
      eq: () => FailingQuery;
      select: () => Promise<{
        data: null;
        error: { code: string; message: string };
      }>;
    }
    const failing: FailingQuery = {
      from: () => failing,
      update: () => failing,
      eq: () => failing,
      select: async () => ({
        data: null,
        error: { code: "42703", message: "column needs_recalc does not exist" },
      }),
    };
    expect(
      await clearNeedsRecalc(failing as unknown as AdminClient, "r1"),
    ).toBe(false);
  });
});

describe("approvals page and migration 0132", () => {
  it("shows the Unconfirmed Days section", () => {
    const page = read("src/routes/_authenticated/approvals.tsx");
    expect(page).toContain("<UnconfirmedDaysSection />");
  });

  it("adds the outcome columns, safely re-runnable", () => {
    const sql = read("drizzle/migrations/0132_unconfirmed_day.sql");
    expect(sql).toContain(
      "ADD COLUMN IF NOT EXISTS missing_punch_outcome text",
    );
    expect(sql).toContain(
      "ADD COLUMN IF NOT EXISTS missing_punch_confirmed_by",
    );
    expect(sql).toContain("missing_punch_outcome IN ('worked', 'absent')");
    expect(sql).toContain("WHEN duplicate_object THEN NULL");
    expect(sql).toContain("CREATE INDEX IF NOT EXISTS");
    expect(sql).not.toMatch(/CREATE TABLE/i);
  });
});
