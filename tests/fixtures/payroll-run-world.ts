/**
 * One organisation-wide draft run over the in-memory database, for unit tests that drive the real
 * payroll server functions. The caller must point `@/integrations/supabase/client.server` at
 * `db.createClient()` before calculating.
 */
import { InMemoryTestDatabase } from "./test-db";

export const RUN = "run-1";

export function payrollWorld(opts: {
  from: string;
  to: string;
  salary?: number;
  employee?: Record<string, unknown>;
}) {
  const db = new InMemoryTestDatabase();
  const salary = opts.salary ?? 60000;
  db.tables.employees.push({
    id: "e1",
    user_id: "usr-e1",
    name: "Asha",
    team_id: null,
    location_id: null,
    join_date: "2020-01-01",
    exit_date: null,
    active: true,
    base_salary: salary,
    offboarding_status: null,
    is_pf_eligible: false,
    is_esi_eligible: false,
    pan: "ABCDE1234F",
    ...opts.employee,
  });
  db.tables.attendance_codes.push(
    {
      id: "c-p",
      short_code: "P",
      label: "Present",
      payroll_treatment: "paid_working",
      day_weight: 1,
      archived: false,
    },
    {
      id: "c-cl",
      short_code: "CL",
      label: "Casual Leave",
      payroll_treatment: "leave_deduction",
      day_weight: 1,
      archived: false,
    },
  );
  db.tables.employee_salary_history.push({
    id: "h-1",
    employee_id: "e1",
    base_salary: salary,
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
    period_start: opts.from,
    period_end: opts.to,
  });
  return db;
}

/** Marks every day from `from` to `to` (same month) with `codeId`, approved. */
export function markDays(
  db: InMemoryTestDatabase,
  from: string,
  to: string,
  codeId = "c-p",
  employeeId = "e1",
) {
  const month = from.slice(0, 8);
  for (let d = Number(from.slice(8)); d <= Number(to.slice(8)); d++) {
    const date = `${month}${String(d).padStart(2, "0")}`;
    db.tables.attendance_entries.push({
      id: `a-${employeeId}-${date}`,
      employee_id: employeeId,
      date,
      code_id: codeId,
      slot: "full_day",
      approval_state: "approved",
      updated_at: `${date}T00:00:00Z`,
    });
  }
}

/** Service context whose permission checks all pass. */
export function hrContext(db: InMemoryTestDatabase) {
  const supabase: any = db.createClient();
  supabase.rpc = async (name: string, args: Record<string, unknown>) =>
    name === "can" ? { data: true, error: null } : db.callRpc(name, args);
  return { supabase, userId: "usr-hr" };
}
