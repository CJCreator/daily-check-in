import { queryOptions } from "@tanstack/react-query";

import { supabase } from "@/integrations/supabase/client";
import type { AttendanceCode, AttendanceEntry } from "@/lib/attendance";
import { SCHEDULED_JOBS, type JobRun } from "@/lib/cron-health";
import { fetchAll } from "@/lib/fetch-all";
import { monthRange } from "@/lib/month";
import { queryKeys, REFERENCE_DATA_TTL_MS } from "@/lib/queryKeys";

import { holdsElevatedRole, type Role } from "@/lib/roles";
import { holdsAtLeast, roleGrantsAtLeast } from "@/lib/permissions";
import type { ChainStage, LeaveRequest, RequestEvent } from "@/lib/approval";
import type {
  PayDivisorStrategy,
  PayrollRun,
  Payslip,
  PtSlab,
  SalaryRule,
} from "@/lib/payroll";

export type { Role } from "@/lib/roles";
export { ROLE_LABEL, resolveRoleLabel } from "@/lib/roles";
export { queryKeys, REFERENCE_DATA_TTL_MS } from "@/lib/queryKeys";

export type Employee = {
  id: string;
  user_id: string | null;
  name: string;
  email: string;
  team_id: string | null;
  /** Office the person works from (WP 6.8); selects their holiday calendar. */
  location_id?: string | null;
  join_date: string;
  exit_date?: string | null;
  active: boolean;
  status: string;
  first_login_at?: string | null;
  phone_number: string | null;
  employee_code: string | null;
  reporting_manager_id: string | null;
  skip_level_manager_id: string | null;
  hr_contact_id: string | null;
  pan?: string | null;
  uan?: string | null;
  esi_number?: string | null;
  is_pf_eligible?: boolean;
  pf_capped?: boolean;
  is_esi_eligible?: boolean;
  monthly_tds?: number;
  offboarding_status?: string | null;
  last_working_day?: string | null;
  resignation_date?: string | null;
  exit_reason?: string | null;
  shift_start_time?: string | null;
  shift_end_time?: string | null;
};

/**
 * base_salary, pan, uan, esi_number and monthly_tds are deliberately excluded —
 * the database revokes those columns from the `authenticated` role. They are
 * reachable only through HR-only server functions (listStatutoryDetails,
 * listBaseSalaries), which record an audit entry for every read.
 */
export const EMPLOYEE_COLUMNS =
  "id, user_id, name, email, team_id, location_id, join_date, exit_date, active, status, first_login_at, phone_number, employee_code, reporting_manager_id, skip_level_manager_id, hr_contact_id, is_pf_eligible, pf_capped, is_esi_eligible, offboarding_status, last_working_day, resignation_date, exit_reason, shift_start_time, shift_end_time";

export type Team = {
  id: string;
  name: string;
  lead_employee_id: string | null;
  department?: string | null;
};

export type Me = {
  userId: string;
  email: string;
  employee: Employee | null;
  roles: Role[];
};

export function canSeeReport(roles: Role[]) {
  return holdsElevatedRole(roles);
}

export function canManage(roles: Role[]) {
  return (
    roleGrantsAtLeast(roles, "manager", "people.view", "managed") ||
    holdsAtLeast(roles, "people.view", "org")
  );
}

export const meQuery = queryOptions({
  queryKey: ["me"],
  queryFn: async (): Promise<Me | null> => {
    const { data: userData } = await supabase.auth.getUser();
    const user = userData.user;
    if (!user) return null;

    // FE-15: a transient failure must throw, not look like "no employee record"
    // (which would strip navigation and show the account as unlinked).
    const [
      { data: employeeInitial, error: employeeError },
      { data: roleRows, error: roleError },
    ] = await Promise.all([
      supabase
        .from("employees")
        .select(EMPLOYEE_COLUMNS)
        .eq("user_id", user.id)
        .maybeSingle(),
      supabase.from("user_roles").select("role").eq("user_id", user.id),
    ]);
    if (employeeError) throw new Error(employeeError.message);
    if (roleError) throw new Error(roleError.message);
    let employee = employeeInitial;

    if (employee && (employee as Employee).status === "pending") {
      await supabase.rpc("mark_first_login");
      const refreshed = await supabase
        .from("employees")
        .select(EMPLOYEE_COLUMNS)
        .eq("user_id", user.id)
        .maybeSingle();
      if (refreshed.error) throw new Error(refreshed.error.message);
      employee = refreshed.data ?? employee;
    }

    return {
      userId: user.id,
      email: user.email ?? "",
      employee: (employee as Employee | null) ?? null,
      roles: ((roleRows ?? []) as { role: Role }[]).map((r) => r.role),
    };
  },
});

export const companyProfileQuery = queryOptions({
  queryKey: ["company_profile"],
  queryFn: async () => {
    // Statutory identifiers (GSTIN, PAN, CIN) are not readable from the browser role, so a
    // `select("*")` would fail — HR reads the full row through the company server function.
    // UIS-01: a failed read must surface as a query error (so screens can show it), never as a
    // silent `null` that blanks the brand name, logo and display aliases app-wide.
    const { data, error } = await supabase
      .from("company_profile")
      .select(
        "id, legal_name, brand_name, address_line1, address_line2, city, state, pincode, signatory_name, signatory_designation, logo_url, logo_pdf_url, payslip_title, other_deductions_label, payslip_disclaimer, show_late_arrivals, show_comp_off, display_aliases, updated_at",
      )
      .eq("id", 1)
      .maybeSingle();
    if (error) throw error;
    return data ?? null;
  },
  staleTime: 5 * 60 * 1000,
});

export const signupOpenQuery = queryOptions({
  queryKey: ["signup-open"],
  queryFn: async (): Promise<boolean> => {
    const { data, error } = await supabase.rpc("signup_open");
    if (error) throw error;
    return data === true;
  },
});

export const codesQuery = queryOptions({
  queryKey: queryKeys.codes(),
  queryFn: async (): Promise<AttendanceCode[]> => {
    const { data, error } = await supabase
      .from("attendance_codes")
      .select("*")
      .order("sort_order", { ascending: true });
    if (error) throw error;
    return (data ?? []) as AttendanceCode[];
  },
  staleTime: REFERENCE_DATA_TTL_MS,
});

export const teamsQuery = queryOptions({
  queryKey: queryKeys.teams(),
  queryFn: async (): Promise<Team[]> => {
    const { data, error } = await supabase
      .from("teams")
      .select("*")
      .order("name");
    if (error) throw error;
    return (data ?? []) as Team[];
  },
  staleTime: REFERENCE_DATA_TTL_MS,
});

export const employeesQuery = queryOptions({
  queryKey: ["employees"],
  queryFn: async (): Promise<Employee[]> => {
    // FE-16: page past PostgREST's 1,000-row cap.
    return fetchAll<Employee>((rangeFrom, rangeTo) => {
      const q = supabase
        .from("employees")
        .select(EMPLOYEE_COLUMNS)
        .order("name", { ascending: true })
        .order("id", { ascending: true })
        .range(rangeFrom, rangeTo);
      return q as unknown as PromiseLike<{
        data: Employee[] | null;
        error: { message: string } | null;
      }>;
    });
  },
});

export const isSkipLevelOverriderQuery = (employeeId?: string | null) =>
  queryOptions({
    queryKey: ["is-skip-level-overrider", employeeId],
    queryFn: async (): Promise<boolean> => {
      if (!employeeId) return false;
      const { count, error } = await supabase
        .from("employees")
        .select("id", { count: "exact", head: true })
        .eq("skip_level_manager_id", employeeId);
      if (error) throw error;
      return (count ?? 0) > 0;
    },
    enabled: !!employeeId,
  });

export const rolesQuery = queryOptions({
  queryKey: ["all-roles"],
  queryFn: async (): Promise<{ user_id: string; role: Role }[]> => {
    // FE-16: page past PostgREST's 1,000-row cap.
    return fetchAll<{ user_id: string; role: Role }>((rangeFrom, rangeTo) => {
      const q = supabase
        .from("user_roles")
        .select("user_id, role")
        .order("user_id", { ascending: true })
        .order("role", { ascending: true })
        .range(rangeFrom, rangeTo);
      return q as unknown as PromiseLike<{
        data: { user_id: string; role: Role }[] | null;
        error: { message: string } | null;
      }>;
    });
  },
});

export function monthEntriesQuery(month: string, employeeId?: string | null) {
  const { from, to } = monthRange(month);
  return queryOptions({
    queryKey: ["entries", month, employeeId ?? "all"],
    queryFn: async (): Promise<AttendanceEntry[]> => {
      // F35: a month of entries across every employee can exceed
      // PostgREST's 1,000-row default cap; page through with fetchAll so
      // the Report/Mark grids never silently truncate.
      return fetchAll<AttendanceEntry>((rangeFrom, rangeTo) => {
        let q = supabase
          .from("attendance_entries")
          .select(
            "id, employee_id, date, code_id, note, approval_state, leave_request_id, created_by",
          )
          .gte("date", from)
          .lte("date", to)
          .order("id", { ascending: true })
          .range(rangeFrom, rangeTo);
        if (employeeId) q = q.eq("employee_id", employeeId);
        return q as unknown as PromiseLike<{
          data: AttendanceEntry[] | null;
          error: { message: string } | null;
        }>;
      });
    },
  });
}

/** Every visible entry for one day — used by the role home screens. */
export function dayEntriesQuery(date: string) {
  return queryOptions({
    queryKey: ["entries", "day", date],
    queryFn: async (): Promise<AttendanceEntry[]> => {
      // F35: paginate — a large org's single-day entries can also exceed
      // the 1,000-row cap.
      return fetchAll<AttendanceEntry>((rangeFrom, rangeTo) => {
        const q = supabase
          .from("attendance_entries")
          .select(
            "id, employee_id, date, code_id, note, approval_state, leave_request_id",
          )
          .eq("date", date)
          .order("id", { ascending: true })
          .range(rangeFrom, rangeTo);
        return q as unknown as PromiseLike<{
          data: AttendanceEntry[] | null;
          error: { message: string } | null;
        }>;
      });
    },
  });
}

/** Teams one manager covers. */
export function managedTeamsQuery(employeeId?: string | null) {
  return queryOptions({
    queryKey: ["managed-teams", employeeId ?? "none"],
    queryFn: async (): Promise<string[]> => {
      if (!employeeId) return [];
      const { data, error } = await supabase
        .from("manager_teams")
        .select("team_id")
        .eq("manager_employee_id", employeeId);
      if (error) throw error;
      return ((data ?? []) as { team_id: string }[]).map((r) => r.team_id);
    },
  });
}

/**
 * Entry count per attendance code, for the codes admin screen.
 *
 * Counted with one `head` request per code (count-only, no rows on the wire).
 * The previous implementation downloaded every attendance entry ever recorded
 * just to tally them client-side, so its cost grew with the whole history of
 * the table rather than with the number of codes.
 */
export function codeUsageQuery(codeIds: string[]) {
  const sortedIds = [...codeIds].sort();
  return queryOptions({
    queryKey: ["code-usage", sortedIds.join(",")] as const,
    enabled: sortedIds.length > 0,
    queryFn: async (): Promise<Record<string, number>> => {
      const rows = await Promise.all(
        sortedIds.map(async (id) => {
          const { count, error } = await supabase
            .from("attendance_entries")
            .select("id", { count: "exact", head: true })
            .eq("code_id", id);
          if (error) throw error;
          return [id, count ?? 0] as const;
        }),
      );
      return Object.fromEntries(rows);
    },
  });
}

/* ----------------------------------------------------- approval workflow */

/**
 * F59: only the fields an approver's advisory chip needs (never the
 * accrual/quota fields `listLeaveRules` gates HR-only per F66). The
 * `leave_rules` RLS policy already allows any signed-in user to read the
 * whole table, so this is a narrower client-side projection of that same
 * read, not a privilege change.
 */
export type PolicyWarningThresholdRule = {
  code_id: string;
  team_id: string | null;
  policy_warning_threshold: number | null;
};

export const policyWarningThresholdsQuery = queryOptions({
  queryKey: ["policy-warning-thresholds"],
  queryFn: async (): Promise<PolicyWarningThresholdRule[]> => {
    const { data, error } = await supabase
      .from("leave_rules")
      .select("code_id, team_id, policy_warning_threshold")
      .not("policy_warning_threshold", "is", null);
    if (error) throw error;
    return (data ?? []) as PolicyWarningThresholdRule[];
  },
});

export type ChainWithStages = {
  id: string;
  code_id: string;
  team_id: string | null;
  stages: ChainStage[];
};

export const chainsQuery = queryOptions({
  queryKey: ["chains"],
  queryFn: async (): Promise<ChainWithStages[]> => {
    const { data, error } = await supabase
      .from("approval_chains")
      .select(
        "id, code_id, team_id, approval_chain_stages(id, stage_order, approver_role, timeout_days)",
      );
    if (error) throw error;
    return ((data ?? []) as any[]).map((row) => ({
      id: row.id as string,
      code_id: row.code_id as string,
      team_id: (row.team_id as string | null) ?? null,
      stages: ((row.approval_chain_stages ?? []) as ChainStage[])
        .slice()
        .sort((a, b) => a.stage_order - b.stage_order),
    }));
  },
});

export type RequestWithEvents = LeaveRequest & { events: RequestEvent[] };

function mapRequests(rows: any[]): RequestWithEvents[] {
  return rows
    .map((row) => ({
      ...(row as LeaveRequest),
      events: ((row.leave_request_events ?? []) as RequestEvent[])
        .slice()
        .sort((a, b) => a.created_at.localeCompare(b.created_at)),
    }))
    .sort((a, b) => b.date.localeCompare(a.date));
}

const REQUEST_SELECT =
  "id, employee_id, code_id, date, note, chain_id, current_stage, status, visible_status, stage_entered_at, created_at, request_kind, cancellation_requested_at, cancellation_requested_by, leave_request_events(id, request_id, stage_order, action, actor_employee_id, actor_role, comment, created_at)";

export function myRequestsQuery(employeeId?: string | null) {
  return queryOptions({
    queryKey: ["requests", "mine", employeeId ?? "none"],
    queryFn: async (): Promise<RequestWithEvents[]> => {
      if (!employeeId) return [];
      // FE-16: page past PostgREST's 1,000-row cap.
      const rows = await fetchAll<any>((rangeFrom, rangeTo) => {
        const q = supabase
          .from("leave_requests")
          .select(REQUEST_SELECT)
          .eq("employee_id", employeeId)
          .order("id", { ascending: true })
          .range(rangeFrom, rangeTo);
        return q as unknown as PromiseLike<{
          data: any[] | null;
          error: { message: string } | null;
        }>;
      });
      return mapRequests(rows);
    },
  });
}

/** Every request visible to me (RLS already scopes this to my team / org). */
export const scopedRequestsQuery = queryOptions({
  queryKey: ["requests", "scope"],
  queryFn: async (): Promise<RequestWithEvents[]> => {
    // F35: page — the number of requests visible to a manager/HR viewer
    // can exceed the 1,000-row cap.
    const rows = await fetchAll<any>((rangeFrom, rangeTo) => {
      const q = supabase
        .from("leave_requests")
        .select(REQUEST_SELECT)
        .order("id", { ascending: true })
        .range(rangeFrom, rangeTo);
      return q as unknown as PromiseLike<{
        data: any[] | null;
        error: { message: string } | null;
      }>;
    });
    return mapRequests(rows);
  },
});

/* ---------------------------------------------------------------- payroll */

export function isHrAdmin(roles: Role[]) {
  return holdsAtLeast(roles, "people.edit", "org");
}

// F41: keep NULL columns as `null` (Sparse Rule Inheritance) instead of
// coercing with `Number(null) === 0`, which would otherwise pin an unset
// team field to zero and defeat `toParams`'s `??` fallback to the org
// default. Also surface pf/esi/week-off fields, which this query silently
// dropped before — the UI's RuleFields component reads them but they were
// always falling back to DEFAULT_RULE regardless of what was saved.
const num = (v: unknown): number | null =>
  v === null || v === undefined ? null : Number(v);

export const salaryRulesQuery = queryOptions({
  queryKey: queryKeys.salaryRules(),
  queryFn: async (): Promise<SalaryRule[]> => {
    const { data, error } = await supabase.from("salary_rules").select("*");
    if (error) throw error;
    return ((data ?? []) as any[]).map((r) => ({
      id: r.id as string,
      team_id: (r.team_id as string | null) ?? null,
      standard_days_per_period: num(r.standard_days_per_period),
      cl_monthly_allowance: num(r.cl_monthly_allowance),
      late_arrivals_per_lop: num(r.late_arrivals_per_lop),
      basic_percentage: num(r.basic_percentage),
      pt_amount: num(r.pt_amount),
      pt_threshold_gross: num(r.pt_threshold_gross),
      max_cl_carry_forward: num(r.max_cl_carry_forward),
      pf_rate_percentage: num(r.pf_rate_percentage),
      pf_wage_ceiling: num(r.pf_wage_ceiling),
      esi_rate_percentage: num(r.esi_rate_percentage),
      esi_wage_ceiling: num(r.esi_wage_ceiling),
      week_off_pattern: (r.week_off_pattern as string | null) ?? null,
      custom_week_off_days: Array.isArray(r.custom_week_off_days)
        ? r.custom_week_off_days.map((d: unknown) => Number(d))
        : null,
      payroll_cutoff_day: num(r.payroll_cutoff_day),
      pay_divisor_strategy:
        (r.pay_divisor_strategy as PayDivisorStrategy | null) ?? null,
      hra_percentage: num(r.hra_percentage),
      pt_slabs: Array.isArray(r.pt_slabs) ? (r.pt_slabs as PtSlab[]) : null,
    }));
  },
  staleTime: REFERENCE_DATA_TTL_MS,
});

export const payrollRunsQuery = queryOptions({
  queryKey: ["payroll-runs"],
  queryFn: async (): Promise<PayrollRun[]> => {
    // FE-16: page past PostgREST's 1,000-row cap.
    return fetchAll<PayrollRun>((rangeFrom, rangeTo) => {
      const q = supabase
        .from("payroll_runs")
        .select("*")
        .order("period_start", { ascending: false })
        .order("id", { ascending: true })
        .range(rangeFrom, rangeTo);
      return q as unknown as PromiseLike<{
        data: PayrollRun[] | null;
        error: { message: string } | null;
      }>;
    });
  },
});

/** Keys of `${payroll_run_id}:${employee_id}` for every payslip the viewer can read. */
export function payslipRunEmployeeKeysQuery(runIds?: string[]) {
  return queryOptions({
    queryKey: [
      "payslips",
      "run-employee-keys",
      runIds ? [...runIds].sort().join(",") : "all",
    ] as const,
    queryFn: async (): Promise<string[]> => {
      if (runIds !== undefined && runIds.length === 0) return [];
      // F35: page — payslips across every run can exceed the 1,000-row cap.
      // FE-15: errors propagate; an empty list here would make finalized cells look editable.
      const rows = await fetchAll<{
        payroll_run_id: string;
        employee_id: string;
      }>((rangeFrom, rangeTo) => {
        let q = supabase
          .from("payslips")
          .select("payroll_run_id,employee_id")
          .order("payroll_run_id", { ascending: true })
          .order("employee_id", { ascending: true })
          .range(rangeFrom, rangeTo);
        if (runIds && runIds.length > 0) {
          q = q.in("payroll_run_id", runIds);
        }
        return q as unknown as PromiseLike<{
          data: { payroll_run_id: string; employee_id: string }[] | null;
          error: { message: string } | null;
        }>;
      });
      return rows.map((r) => `${r.payroll_run_id}:${r.employee_id}`);
    },
  });
}

function mapPayslips(rows: any[]): Payslip[] {
  return rows.map((row) => ({
    ...(row as Payslip),
    present_days: Number(row.present_days),
    paid_holidays: Number(row.paid_holidays),
    week_offs: Number(row.week_offs),
    on_duty_wfh_days: Number(row.on_duty_wfh_days),
    comp_off_days: Number(row.comp_off_days),
    casual_leave_days: Number(row.casual_leave_days),
    late_arrivals: Number(row.late_arrivals),
    loss_of_pay_days: Number(row.loss_of_pay_days),
    payable_days: Number(row.payable_days),
    base_salary: Number(row.base_salary),
    gross_pay: Number(row.gross_pay),
    basic_wage: Number(row.basic_wage ?? 0),
    hra: Number(row.hra ?? 0),
    special_allowance: Number(row.special_allowance ?? 0),
    deduction_pf: Number(row.deduction_pf ?? 0),
    deduction_esi: Number(row.deduction_esi ?? 0),
    deduction_pt: Number(row.deduction_pt ?? 0),
    deduction_tds: Number(row.deduction_tds ?? 0),
    deduction_other: Number(row.deduction_other ?? 0),
    total_deductions: Number(row.total_deductions ?? row.deductions ?? 0),
    deductions: Number(row.deductions),
    net_pay: Number(row.net_pay),
    reimbursements: Number(row.reimbursements ?? 0),
    reimbursement_items: Array.isArray(row.reimbursement_items)
      ? row.reimbursement_items
      : [],
    manual_deductions: row.manual_deductions ?? null,
  }));
}

export function runPayslipsQuery(runId: string | null) {
  return queryOptions({
    queryKey: ["payslips", "run", runId ?? "none"],
    queryFn: async (): Promise<Payslip[]> => {
      if (!runId) return [];
      // FE-16: page past PostgREST's 1,000-row cap.
      const rows = await fetchAll<any>((rangeFrom, rangeTo) => {
        const q = supabase
          .from("payslips")
          .select("*")
          .eq("payroll_run_id", runId)
          .order("employee_name", { ascending: true })
          .order("id", { ascending: true })
          .range(rangeFrom, rangeTo);
        return q as unknown as PromiseLike<{
          data: any[] | null;
          error: { message: string } | null;
        }>;
      });
      return mapPayslips(rows);
    },
  });
}

export function myPayslipsQuery(employeeId?: string | null) {
  return queryOptions({
    queryKey: ["payslips", "mine", employeeId ?? "none"],
    queryFn: async (): Promise<Payslip[]> => {
      if (!employeeId) return [];
      // FE-16: page past PostgREST's 1,000-row cap.
      const rows = await fetchAll<any>((rangeFrom, rangeTo) => {
        const q = supabase
          .from("payslips")
          .select("*")
          .eq("employee_id", employeeId)
          .order("period_start", { ascending: false })
          .order("id", { ascending: true })
          .range(rangeFrom, rangeTo);
        return q as unknown as PromiseLike<{
          data: any[] | null;
          error: { message: string } | null;
        }>;
      });
      return mapPayslips(rows);
    },
  });
}

/** Manager ↔ team links, used to name the approvers of each chain stage. */
export const managerLinksQuery = queryOptions({
  queryKey: ["manager-links"],
  queryFn: async (): Promise<
    { manager_employee_id: string; team_id: string }[]
  > => {
    const { data, error } = await supabase
      .from("manager_teams")
      .select("manager_employee_id, team_id");
    if (error) throw error;
    return (data ?? []) as { manager_employee_id: string; team_id: string }[];
  },
});

export type CronRun = {
  id: string;
  job_name: string;
  status: "success" | "failure" | string;
  items_processed: number | null;
  error_message: string | null;
  started_at: string;
  completed_at?: string | null;
  finished_at?: string | null;
};

export const latestCronRunQuery = queryOptions({
  queryKey: ["cron-latest", "approval_timeouts"],
  queryFn: async (): Promise<CronRun | null> => {
    const { data, error } = await supabase
      .from("cron_job_runs")
      .select("*")
      .eq("job_name", "approval_timeouts")
      .order("started_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) return null;
    return (data as unknown as CronRun) ?? null;
  },
});

/**
 * Latest run and latest success of every scheduled job. One small query per job and kind, rather
 * than "the latest 50 rows", which the hourly work-session sweep alone would crowd out within
 * two days, hiding the daily, monthly and annual jobs.
 */
export const scheduledJobRunsQuery = queryOptions({
  queryKey: ["cron-scheduled-job-runs"],
  queryFn: async (): Promise<JobRun[]> => {
    const columns = "job_name, status, started_at, error_message";
    const results = await Promise.all(
      SCHEDULED_JOBS.flatMap((job) => [
        supabase
          .from("cron_job_runs")
          .select(columns)
          .eq("job_name", job.name)
          .order("started_at", { ascending: false })
          .limit(1),
        supabase
          .from("cron_job_runs")
          .select(columns)
          .eq("job_name", job.name)
          .eq("status", "success")
          .order("started_at", { ascending: false })
          .limit(1),
      ]),
    );
    const failed = results.find((r) => r.error);
    if (failed?.error) throw failed.error;
    return results.flatMap((r) => (r.data ?? []) as JobRun[]);
  },
});

export const cronRunsQuery = queryOptions({
  queryKey: ["cron-runs"],
  queryFn: async (): Promise<CronRun[]> => {
    const { data, error } = await supabase
      .from("cron_job_runs")
      .select("*")
      .order("started_at", { ascending: false })
      .limit(50);
    if (error) throw error;
    return (data ?? []) as unknown as CronRun[];
  },
});

export type LeaveBalance = {
  id: string;
  employee_id: string;
  code_id?: string | null;
  year: number;
  carried_forward_days: number;
  accrued_days: number;
  used_days: number;
  updated_at?: string | null;
};

/** Every employee's balances. HR-only screens (Policies > Leave balances) use this; it relies on RLS. */
export const leaveBalancesQuery = queryOptions({
  queryKey: ["leave-balances"],
  queryFn: async (): Promise<LeaveBalance[]> => {
    // FE-16: page past PostgREST's 1,000-row cap. Org-wide, so HR can exceed it quickly.
    return fetchAll<LeaveBalance>((rangeFrom, rangeTo) => {
      const q = supabase
        .from("leave_balances")
        .select("*")
        .order("year", { ascending: false })
        .order("id", { ascending: true })
        .range(rangeFrom, rangeTo);
      return q as unknown as PromiseLike<{
        data: LeaveBalance[] | null;
        error: { message: string } | null;
      }>;
    });
  },
});

/**
 * Balances for one employee only. Use this for the viewer's own screens: `leaveBalancesQuery` returns
 * every row the viewer can read, which for HR is the whole organisation.
 * Key starts with ["leave-balances"], so existing invalidations also refresh it.
 */
export function ownLeaveBalancesQuery(employeeId?: string | null) {
  return queryOptions({
    queryKey: ["leave-balances", "employee", employeeId ?? "none"],
    queryFn: async (): Promise<LeaveBalance[]> => {
      if (!employeeId) return [];
      const { data, error } = await supabase
        .from("leave_balances")
        .select("*")
        .eq("employee_id", employeeId)
        .order("year", { ascending: false });
      if (error) throw error;
      return (data ?? []) as LeaveBalance[];
    },
  });
}

/**
 * Keep only `employeeId`'s rows, one per leave type and year (the most recently updated wins).
 *
 * UIS-03: HR can read every employee's balances, so an unscoped list rendered under "Your leave
 * balance" showed all 26 employees' rows as HR's own, with duplicate React keys per leave type.
 * Pure, so the scoping can be unit-tested without a database.
 */
export function scopeLeaveBalancesToEmployee<
  T extends Pick<LeaveBalance, "employee_id" | "code_id" | "year"> & {
    updated_at?: string | null;
  },
>(rows: readonly T[], employeeId: string | null | undefined): T[] {
  if (!employeeId) return [];
  const byTypeAndYear = new Map<string, T>();
  for (const row of rows) {
    if (row.employee_id !== employeeId) continue;
    const key = `${row.code_id ?? ""}:${row.year}`;
    const existing = byTypeAndYear.get(key);
    if (!existing || (row.updated_at ?? "") > (existing.updated_at ?? "")) {
      byTypeAndYear.set(key, row);
    }
  }
  return [...byTypeAndYear.values()];
}

/** The signed-in user's own balances; `[]` until the employee is known (same shape as `myRequestsQuery`). */
export function myLeaveBalancesQuery(employeeId?: string | null) {
  return queryOptions({
    queryKey: ["leave-balances", "mine", employeeId ?? "none"],
    queryFn: async (): Promise<LeaveBalance[]> => {
      if (!employeeId) return [];
      const { data, error } = await supabase
        .from("leave_balances")
        .select("*")
        .eq("employee_id", employeeId)
        .order("year", { ascending: false });
      if (error) throw error;
      return scopeLeaveBalancesToEmployee(
        (data ?? []) as LeaveBalance[],
        employeeId,
      );
    },
  });
}

export type CompOffCreditRow = {
  id: string;
  employee_id: string;
  code_id: string;
  date: string;
  status: string;
  worked_minutes: number | null;
  expires_on: string | null;
  created_at: string;
};

/** Comp-off credits waiting for HR approval. RLS limits the rows to what the viewer can see. */
export const pendingCompOffCreditsQuery = queryOptions({
  queryKey: ["comp-off-credits", "pending"],
  queryFn: async (): Promise<CompOffCreditRow[]> => {
    const { data, error } = await supabase
      .from("comp_off_credits")
      .select(
        "id, employee_id, code_id, date, status, worked_minutes, expires_on, created_at",
      )
      .eq("status", "pending")
      .order("date", { ascending: true });
    if (error) throw error;
    return (data ?? []) as CompOffCreditRow[];
  },
});

export type CompanyHoliday = {
  id: string;
  name: string;
  date: string;
  is_optional: boolean;
  /** Null: applies to every location. */
  location_id: string | null;
};

export const holidaysQuery = queryOptions({
  queryKey: queryKeys.holidays(),
  queryFn: async (): Promise<CompanyHoliday[]> => {
    const { data, error } = await supabase
      .from("company_holidays")
      .select("id, name, date, is_optional, location_id")
      .order("date", { ascending: true });
    if (error) throw error;
    return ((data ?? []) as any[]).map((h) => ({
      id: h.id,
      name: h.name,
      date: h.date,
      is_optional: Boolean(h.is_optional),
      location_id: (h.location_id ?? null) as string | null,
    }));
  },
  staleTime: REFERENCE_DATA_TTL_MS,
});
