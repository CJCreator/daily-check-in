import { queryOptions } from "@tanstack/react-query";

import { supabase } from "@/integrations/supabase/client";
import { fetchAll } from "@/lib/fetch-all";
import { queryKeys, REFERENCE_DATA_TTL_MS } from "@/lib/queryKeys";
import { ConnectionError, isTransientAuthError } from "@/lib/retry";
import type { Role } from "@/lib/roles";
import { holdsAtLeast, roleGrantsAtLeast } from "@/lib/permissions";
import { dbError } from "@/lib/user-message";

export type { Role } from "@/lib/roles";
export { ROLE_LABEL, resolveRoleLabel } from "@/lib/roles";

export type Employee = {
  id: string;
  user_id: string | null;
  name: string;
  email: string;
  team_id: string | null;
  /** Office the person works from; selects their holiday calendar. */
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

export function canManage(roles: Role[]) {
  return (
    roleGrantsAtLeast(roles, "manager", "people.view", "managed") ||
    holdsAtLeast(roles, "people.view", "org")
  );
}

export function isHrAdmin(roles: Role[]) {
  return holdsAtLeast(roles, "people.edit", "org");
}

export const meQuery = queryOptions({
  queryKey: queryKeys.me(),
  queryFn: async (): Promise<Me | null> => {
    const { data: userData, error: userError } = await supabase.auth.getUser();
    // Unreachable is not signed out: a refused or missing session goes to sign-in, a failed
    // connection to the retry screen.
    if (userError && isTransientAuthError(userError))
      throw new ConnectionError();
    const user = userData.user;
    if (!user) return null;

    // A transient failure must throw, not look like "no employee record"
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
    if (employeeError)
      throw dbError(employeeError, "Could not load user roles.");
    if (roleError) throw dbError(roleError, "Could not load user roles.");
    let employee = employeeInitial;

    if (employee && (employee as Employee).status === "pending") {
      await supabase.rpc("mark_first_login");
      const refreshed = await supabase
        .from("employees")
        .select(EMPLOYEE_COLUMNS)
        .eq("user_id", user.id)
        .maybeSingle();
      if (refreshed.error)
        throw dbError(refreshed.error, "Could not load employee details.");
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
  queryKey: queryKeys.companyProfile(),
  queryFn: async () => {
    // Statutory identifiers (GSTIN, PAN, CIN) are revoked from the browser role, so
    // `select("*")` would fail — HR reads the full row through the company server function.
    // A failed read must throw rather than returning null and blanking branding app-wide.
    const { data, error } = await supabase
      .from("company_profile")
      .select(
        "id, legal_name, brand_name, address_line1, address_line2, city, state, pincode, signatory_name, signatory_designation, logo_url, logo_pdf_url, payslip_title, other_deductions_label, payslip_disclaimer, show_late_arrivals, show_comp_off, display_aliases, updated_at",
      )
      .eq("id", 1)
      .maybeSingle();
    if (error) throw dbError(error, "Could not load the company profile.");
    return data ?? null;
  },
  staleTime: 5 * 60 * 1000,
});

export const signupOpenQuery = queryOptions({
  queryKey: queryKeys.signupOpen(),
  queryFn: async (): Promise<boolean> => {
    const { data, error } = await supabase.rpc("signup_open");
    if (error) throw dbError(error, "Could not process company profile.");
    return data === true;
  },
});

export const teamsQuery = queryOptions({
  queryKey: queryKeys.teams(),
  queryFn: async (): Promise<Team[]> => {
    const { data, error } = await supabase
      .from("teams")
      .select("*")
      .order("name");
    if (error) throw dbError(error, "Could not load teams.");
    return (data ?? []) as Team[];
  },
  staleTime: REFERENCE_DATA_TTL_MS,
});

export const employeesQuery = queryOptions({
  queryKey: queryKeys.employees(),
  queryFn: async (): Promise<Employee[]> => {
    // Paginate past PostgREST's 1,000-row default cap.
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
    queryKey: queryKeys.isSkipLevelOverrider(employeeId),
    queryFn: async (): Promise<boolean> => {
      if (!employeeId) return false;
      const { count, error } = await supabase
        .from("employees")
        .select("id", { count: "exact", head: true })
        .eq("skip_level_manager_id", employeeId);
      if (error) throw dbError(error, "Could not load employee details.");
      return (count ?? 0) > 0;
    },
    enabled: !!employeeId,
  });

export const rolesQuery = queryOptions({
  queryKey: queryKeys.roles(),
  queryFn: async (): Promise<{ user_id: string; role: Role }[]> => {
    // Paginate past PostgREST's 1,000-row default cap.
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

export function managedTeamsQuery(employeeId?: string | null) {
  return queryOptions({
    queryKey: queryKeys.managedTeams(employeeId),
    queryFn: async (): Promise<string[]> => {
      if (!employeeId) return [];
      const { data, error } = await supabase
        .from("manager_teams")
        .select("team_id")
        .eq("manager_employee_id", employeeId);
      if (error)
        throw dbError(error, "Could not load manager team assignments.");
      return ((data ?? []) as { team_id: string }[]).map((r) => r.team_id);
    },
  });
}

/** Manager ↔ team links, used to name the approvers of each chain stage. */
export const managerLinksQuery = queryOptions({
  queryKey: queryKeys.managerLinks(),
  queryFn: async (): Promise<
    { manager_employee_id: string; team_id: string }[]
  > => {
    const { data, error } = await supabase
      .from("manager_teams")
      .select("manager_employee_id, team_id");
    if (error) throw dbError(error, "Could not load manager team assignments.");
    return (data ?? []) as { manager_employee_id: string; team_id: string }[];
  },
});
