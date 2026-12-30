/**
 * Paged reads in payroll get a fixed order before each range. Without one, PostgREST may return the
 * same row on two pages and skip another, so a run could drop or double an attendance row.
 *
 * Each read is recorded on the in-memory client. The leave requests read sits behind the casual
 * leave codes, so it is checked through loadLeavePools directly.
 */
import { beforeEach, describe, expect, it, mock } from "bun:test";

import { InMemoryTestDatabase } from "../fixtures/test-db";

let currentAdmin: any = null;
mock.module("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: new Proxy({}, { get: (_t, p) => (currentAdmin as any)[p] }),
}));

const payroll = await import("@/lib/payroll.server");
const { loadLeavePools } = await import("@/lib/payroll-inputs.server");

type Call = { table: string; method: string; args: unknown[] };

/** Every chained call on the admin client, per table. */
function recording(client: any, log: Call[]) {
  const trace = (q: any, table: string): any =>
    new Proxy(q, {
      get: (t, p) => {
        const v = t[p];
        if (typeof v !== "function") return v;
        return (...args: unknown[]) => {
          log.push({ table, method: String(p), args });
          const r = v.apply(t, args);
          return r === t ? trace(t, table) : r;
        };
      },
    });
  return new Proxy(client, {
    get: (t, p) => (p === "from" ? (n: string) => trace(t.from(n), n) : t[p]),
  });
}

function contextFor(db: InMemoryTestDatabase) {
  const supabase: any = db.createClient();
  supabase.rpc = async (name: string, args: Record<string, unknown>) =>
    name === "can" ? { data: true, error: null } : db.callRpc(name, args);
  return { supabase, userId: "usr-hr" };
}

/** The method names on `table`, keeping only order and range, in call order. */
function pagingCalls(log: Call[], table: string): string[] {
  return log
    .filter(
      (c) =>
        c.table === table && (c.method === "order" || c.method === "range"),
    )
    .map((c) =>
      c.method === "order" ? `order:${String(c.args[0])}` : "range",
    );
}

const RUN = "run-1";

let db: InMemoryTestDatabase;
beforeEach(() => {
  db = new InMemoryTestDatabase();
  db.tables.employees.push({
    id: "e1",
    user_id: "usr-e1",
    name: "Asha",
    team_id: null,
    location_id: null,
    join_date: "2020-01-01",
    exit_date: null,
    active: true,
    base_salary: 50000,
    offboarding_status: null,
  });
  db.tables.attendance_codes.push({
    id: "c-p",
    short_code: "P",
    label: "Present",
    payroll_treatment: "paid_working",
    day_weight: 1,
    archived: false,
  });
  db.tables.employee_salary_history.push({
    id: "h-1",
    employee_id: "e1",
    base_salary: 50000,
    effective_from: "2020-01-01",
    effective_to: null,
  });
  db.tables.payroll_runs.push({
    id: RUN,
    team_id: null,
    status: "draft",
    calculated_at: null,
    input_hash: null,
    rule_snapshot: null,
    period_start: "2026-01-01",
    period_end: "2026-01-31",
  });
});

describe("payroll paging reads", () => {
  it("calculate orders attendance, salary history and leave balances by id before range", async () => {
    const log: Call[] = [];
    currentAdmin = recording(db.createClient(), log);

    await payroll.calculatePayrollRunCore({ runId: RUN }, contextFor(db));

    for (const table of [
      "attendance_entries",
      "employee_salary_history",
      "leave_balances",
    ]) {
      const calls = pagingCalls(log, table);
      const rangeAt = calls.indexOf("range");
      expect(rangeAt).toBeGreaterThan(-1);
      expect(calls.slice(0, rangeAt)).toContain("order:id");
    }
  });

  it("leave requests are ordered by id before range", async () => {
    const log: Call[] = [];
    const client = recording(db.createClient(), log);
    db.tables.leave_requests.push({
      id: "lr-1",
      employee_id: "e1",
      date: "2026-01-05",
      code_id: "c-cl",
      status: "approved",
      slot: null,
    });
    await loadLeavePools(client as any, {
      codes: [{ id: "c-cl", short_code: "CL", day_weight: 1 }],
      codeTreatmentMap: { CL: { treatment: "leave_deduction" } },
      year: 2026,
      from: "2026-01-01",
      asOf: "2026-01-31",
    });

    const calls = pagingCalls(log, "leave_requests");
    const rangeAt = calls.indexOf("range");
    expect(rangeAt).toBeGreaterThan(-1);
    expect(calls.slice(0, rangeAt)).toContain("order:id");
  });
});
