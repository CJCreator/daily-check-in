import { queryOptions } from "@tanstack/react-query";

import { supabase } from "@/integrations/supabase/client";
import type { AttendanceCode, AttendanceEntry } from "@/lib/attendance";
import { monthRange } from "@/lib/month";

export type Role = "employee" | "team_lead" | "manager" | "hr_admin";

export type Employee = {
  id: string;
  user_id: string | null;
  name: string;
  email: string;
  team_id: string | null;
  join_date: string;
  active: boolean;
  status: string;
  first_login_at?: string | null;
};

export type Team = { id: string; name: string; lead_employee_id: string | null };

export type Me = {
  userId: string;
  email: string;
  employee: Employee | null;
  roles: Role[];
};

export const ROLE_LABEL: Record<Role, string> = {
  employee: "Employee",
  team_lead: "Team Lead",
  manager: "Manager",
  hr_admin: "HR / Admin",
};

export function canSeeReport(roles: Role[]) {
  return roles.some((r) => r !== "employee");
}

export function canManage(roles: Role[]) {
  return roles.includes("manager") || roles.includes("hr_admin");
}

export const meQuery = queryOptions({
  queryKey: ["me"],
  queryFn: async (): Promise<Me | null> => {
    const { data: userData } = await supabase.auth.getUser();
    const user = userData.user;
    if (!user) return null;

    let [{ data: employee }, { data: roleRows }] = await Promise.all([
      supabase.from("employees").select("*").eq("user_id", user.id).maybeSingle(),
      supabase.from("user_roles").select("role").eq("user_id", user.id),
    ]);

    if (employee && (employee as Employee).status === "pending") {
      await supabase.rpc("mark_first_login");
      const refreshed = await supabase
        .from("employees")
        .select("*")
        .eq("user_id", user.id)
        .maybeSingle();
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

export const signupOpenQuery = queryOptions({
  queryKey: ["signup-open"],
  queryFn: async (): Promise<boolean> => {
    const { data, error } = await supabase.rpc("signup_open");
    if (error) throw error;
    return data === true;
  },
});

export const codesQuery = queryOptions({
  queryKey: ["codes"],
  queryFn: async (): Promise<AttendanceCode[]> => {
    const { data, error } = await supabase
      .from("attendance_codes")
      .select("*")
      .order("sort_order", { ascending: true });
    if (error) throw error;
    return (data ?? []) as AttendanceCode[];
  },
});

export const teamsQuery = queryOptions({
  queryKey: ["teams"],
  queryFn: async (): Promise<Team[]> => {
    const { data, error } = await supabase.from("teams").select("*").order("name");
    if (error) throw error;
    return (data ?? []) as Team[];
  },
});

export const employeesQuery = queryOptions({
  queryKey: ["employees"],
  queryFn: async (): Promise<Employee[]> => {
    const { data, error } = await supabase.from("employees").select("*").order("name");
    if (error) throw error;
    return (data ?? []) as Employee[];
  },
});

export const rolesQuery = queryOptions({
  queryKey: ["all-roles"],
  queryFn: async (): Promise<{ user_id: string; role: Role }[]> => {
    const { data, error } = await supabase.from("user_roles").select("user_id, role");
    if (error) throw error;
    return (data ?? []) as { user_id: string; role: Role }[];
  },
});

export function monthEntriesQuery(month: string, employeeId?: string) {
  const { from, to } = monthRange(month);
  return queryOptions({
    queryKey: ["entries", month, employeeId ?? "all"],
    queryFn: async (): Promise<AttendanceEntry[]> => {
      let q = supabase
        .from("attendance_entries")
        .select("id, employee_id, date, code_id, note")
        .gte("date", from)
        .lte("date", to);
      if (employeeId) q = q.eq("employee_id", employeeId);
      const { data, error } = await q;
      if (error) throw error;
      return (data ?? []) as AttendanceEntry[];
    },
  });
}

export const codeUsageQuery = queryOptions({
  queryKey: ["code-usage"],
  queryFn: async (): Promise<Record<string, number>> => {
    const { data, error } = await supabase.from("attendance_entries").select("code_id");
    if (error) throw error;
    const counts: Record<string, number> = {};
    for (const row of (data ?? []) as { code_id: string }[]) {
      counts[row.code_id] = (counts[row.code_id] ?? 0) + 1;
    }
    return counts;
  },
});
