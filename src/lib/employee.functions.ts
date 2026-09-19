import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { Role } from "@/lib/roles";

type AdminClient = Awaited<typeof import("@/integrations/supabase/client.server")>["supabaseAdmin"];

async function admin(): Promise<AdminClient> {
  const mod = await import("@/integrations/supabase/client.server");
  return mod.supabaseAdmin;
}

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";

async function assertHrAdmin(supabase: SupabaseClient<Database>, userId: string) {
  const { data: roleRows, error } = await supabase
    .from("user_roles")
    .select("role")
    .eq("user_id", userId);
  if (error) throw new Error(error.message);
  const roles = ((roleRows ?? []) as { role: Role }[]).map((r) => r.role);
  if (!roles.includes("hr_admin")) {
    throw new Error("Only HR Admins can perform this action.");
  }
}

async function countActiveHrAdmins(db: AdminClient): Promise<number> {
  const { data: hrRoles } = await db.from("user_roles").select("user_id").eq("role", "hr_admin");

  const hrUserIds = Array.from(
    new Set(((hrRoles ?? []) as { user_id: string }[]).map((r) => r.user_id)),
  );
  if (hrUserIds.length === 0) return 0;

  const { data: activeEmployees } = await db
    .from("employees")
    .select("id")
    .in("user_id", hrUserIds)
    .eq("active", true);

  return (activeEmployees ?? []).length;
}

/* ------------------------------------------------------------- save employee */

export const saveEmployee = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    (input: {
      id?: string;
      name: string;
      email: string;
      team_id?: string | null;
      join_date: string;
      phone_number?: string | null;
      employee_code?: string | null;
      reporting_manager_id?: string | null;
      skip_level_manager_id?: string | null;
      hr_contact_id?: string | null;
      pan?: string | null;
      uan?: string | null;
      esi_number?: string | null;
      is_pf_eligible?: boolean;
      pf_capped?: boolean;
      is_esi_eligible?: boolean;
      monthly_tds?: number;
    }) => {
      const name = String(input?.name ?? "").trim();
      const email = String(input?.email ?? "")
        .trim()
        .toLowerCase();
      if (!name || name.length > 100) throw new Error("A name is required.");
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error("A valid email is required.");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(input?.join_date ?? "")))
        throw new Error("Valid join date required.");

      return {
        id: input.id ? String(input.id) : undefined,
        name,
        email,
        team_id: input.team_id ? String(input.team_id) : null,
        join_date: input.join_date,
        phone_number: input.phone_number ? String(input.phone_number).trim() : null,
        employee_code: input.employee_code ? String(input.employee_code).trim() : null,
        reporting_manager_id: input.reporting_manager_id
          ? String(input.reporting_manager_id)
          : null,
        skip_level_manager_id: input.skip_level_manager_id
          ? String(input.skip_level_manager_id)
          : null,
        hr_contact_id: input.hr_contact_id ? String(input.hr_contact_id) : null,
        pan: input.pan ? String(input.pan).trim().toUpperCase() : null,
        uan: input.uan ? String(input.uan).trim() : null,
        esi_number: input.esi_number ? String(input.esi_number).trim() : null,
        is_pf_eligible: input.is_pf_eligible ?? true,
        pf_capped: input.pf_capped ?? true,
        is_esi_eligible: input.is_esi_eligible ?? true,
        monthly_tds: Math.max(0, Number(input.monthly_tds ?? 0)),
      };
    },
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    await assertHrAdmin(supabase, userId);
    const db = await admin();

    const payload = {
      name: data.name,
      email: data.email,
      team_id: data.team_id,
      join_date: data.join_date,
      phone_number: data.phone_number,
      employee_code: data.employee_code,
      reporting_manager_id: data.reporting_manager_id,
      skip_level_manager_id: data.skip_level_manager_id,
      hr_contact_id: data.hr_contact_id,
      pan: data.pan,
      uan: data.uan,
      esi_number: data.esi_number,
      is_pf_eligible: data.is_pf_eligible,
      pf_capped: data.pf_capped,
      is_esi_eligible: data.is_esi_eligible,
      monthly_tds: data.monthly_tds,
    };

    if (data.id) {
      const { error } = await db.from("employees").update(payload).eq("id", data.id);
      if (error) throw new Error(error.message);
    } else {
      const { error } = await db.from("employees").insert(payload);
      if (error) throw new Error(error.message);
    }

    return { ok: true as const };
  });

/* ----------------------------------------------------------- set employee role */

export const setEmployeeRole = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { userId: string; role: Role }) => {
    const ROLES: Role[] = ["employee", "team_lead", "manager", "hr_admin"];
    if (!input?.userId) throw new Error("User ID is required.");
    if (!ROLES.includes(input.role)) throw new Error("Invalid role.");
    return { userId: String(input.userId), role: input.role };
  })
  .handler(async ({ data, context }) => {
    const { supabase, userId: callerId } = context;
    await assertHrAdmin(supabase, callerId);
    const db = await admin();

    // Check zero-admin guardrail if changing role away from hr_admin
    if (data.role !== "hr_admin") {
      const { data: targetRoles } = await db
        .from("user_roles")
        .select("role")
        .eq("user_id", data.userId);
      const isTargetHr = ((targetRoles ?? []) as { role: Role }[]).some(
        (r) => r.role === "hr_admin",
      );

      if (isTargetHr) {
        const activeHrCount = await countActiveHrAdmins(db);
        if (activeHrCount <= 1) {
          throw new Error(
            "Cannot remove the last active HR Admin. At least one active HR Admin is required to manage the organization.",
          );
        }
      }
    }

    const { error: delError } = await db.from("user_roles").delete().eq("user_id", data.userId);
    if (delError) throw new Error(delError.message);

    const { error: insError } = await db
      .from("user_roles")
      .insert({ user_id: data.userId, role: data.role });
    if (insError) throw new Error(insError.message);

    const { recordAuditLog } = await import("@/lib/security");
    await recordAuditLog(db, {
      actorUserId: callerId,
      action: "set_employee_role",
      entityType: "user_roles",
      entityId: data.userId,
      metadata: { targetUserId: data.userId, role: data.role },
    });

    return { ok: true as const };
  });

/* --------------------------------------------------------- offboard employee */

export const offboardEmployee = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { employeeId: string; exitDate: string }) => {
    if (!input?.employeeId) throw new Error("Employee ID required.");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(input?.exitDate ?? ""))) {
      throw new Error("Valid exit date required (YYYY-MM-DD).");
    }
    return { employeeId: String(input.employeeId), exitDate: input.exitDate };
  })
  .handler(async ({ data, context }) => {
    const { supabase, userId: callerId } = context;
    await assertHrAdmin(supabase, callerId);
    const db = await admin();

    const { data: targetEmployee } = await db
      .from("employees")
      .select("id, user_id, active, name")
      .eq("id", data.employeeId)
      .maybeSingle();

    if (!targetEmployee) throw new Error("Employee not found.");

    // Zero-admin guardrail: cannot offboard the last active HR admin
    if (targetEmployee.user_id && targetEmployee.active) {
      const { data: targetRoles } = await db
        .from("user_roles")
        .select("role")
        .eq("user_id", targetEmployee.user_id);
      const isTargetHr = ((targetRoles ?? []) as { role: Role }[]).some(
        (r) => r.role === "hr_admin",
      );

      if (isTargetHr) {
        const activeHrCount = await countActiveHrAdmins(db);
        if (activeHrCount <= 1) {
          throw new Error(
            "Cannot offboard the last active HR Admin. Promote another user to HR Admin before offboarding.",
          );
        }
      }
    }

    // Mark inactive and set exit_date
    const { error: empError } = await db
      .from("employees")
      .update({ active: false, exit_date: data.exitDate })
      .eq("id", data.employeeId);
    if (empError) throw new Error(empError.message);

    const { syncRequest } = await import("@/lib/chain-flow.server");

    // Clean up leave requests:
    // 1. Pending requests
    const { data: pendingRequests } = await db
      .from("leave_requests")
      .select("id, date")
      .eq("employee_id", data.employeeId)
      .eq("status", "pending");

    for (const req of pendingRequests ?? []) {
      if (req.date > data.exitDate) {
        await db.from("leave_request_events").insert({
          request_id: req.id,
          action: "withdrawn",
          comment: "Auto-withdrawn due to employee offboarding",
        });
        await syncRequest(db, req.id, "withdrawn");
      } else {
        await db.from("leave_request_events").insert({
          request_id: req.id,
          action: "rejected",
          comment: "Auto-rejected due to employee offboarding",
        });
        await syncRequest(db, req.id, "rejected");
      }
    }

    // 2. Approved future requests after exit_date
    const { data: futureApprovedRequests } = await db
      .from("leave_requests")
      .select("id, date")
      .eq("employee_id", data.employeeId)
      .eq("status", "approved")
      .gt("date", data.exitDate);

    for (const req of futureApprovedRequests ?? []) {
      await db.from("leave_request_events").insert({
        request_id: req.id,
        action: "withdrawn",
        comment: "Auto-withdrawn due to employee offboarding",
      });
      await syncRequest(db, req.id, "withdrawn");
    }

    // 3. Clear direct attendance entries strictly after exit_date
    await db
      .from("attendance_entries")
      .delete()
      .eq("employee_id", data.employeeId)
      .gt("date", data.exitDate)
      .is("leave_request_id", null);

    return { ok: true as const };
  });

/* ------------------------------------------- statutory identifiers (HR only) */

/**
 * PAN / UAN / ESI / monthly TDS are revoked from the `authenticated` role at the
 * column level, so they can only be read here. Every read is persisted to
 * public.audit_logs (NFR-4.1).
 */
export const listStatutoryDetails = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabase, userId } = context;
    await assertHrAdmin(supabase, userId);
    const db = await admin();

    const { data, error } = await db
      .from("employees")
      .select("id, pan, uan, esi_number, monthly_tds")
      .order("name");
    if (error) throw new Error(error.message);

    const { recordAuditLog } = await import("@/lib/security");
    await recordAuditLog(db, {
      actorUserId: userId,
      action: "read_statutory_identifiers",
      entityType: "employee",
      entityId: null,
      metadata: { fields: ["pan", "uan", "esi_number", "monthly_tds"], count: (data ?? []).length },
    });

    return (data ?? []) as {
      id: string;
      pan: string | null;
      uan: string | null;
      esi_number: string | null;
      monthly_tds: number | null;
    }[];
  });

/* -------------------------------------------------------- resend invitation */

export const resendInvitation = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { employeeId: string; redirectTo?: string }) => {
    if (!input?.employeeId) throw new Error("Employee ID is required.");
    return {
      employeeId: String(input.employeeId),
      redirectTo: input.redirectTo ? String(input.redirectTo) : undefined,
    };
  })
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const db = await admin();

    const { data: roleRows } = await supabase
      .from("user_roles")
      .select("role")
      .eq("user_id", userId);
    const roles = ((roleRows ?? []) as { role: Role }[]).map((r) => r.role);
    const isHr = roles.includes("hr_admin");
    const isManager = roles.includes("manager");
    if (!isHr && !isManager) {
      throw new Error("Only HR Admins or Managers can resend invitations.");
    }

    const { data: emp, error: empErr } = await db
      .from("employees")
      .select("id, name, email, status, team_id")
      .eq("id", data.employeeId)
      .maybeSingle();

    if (empErr || !emp) throw new Error("Employee not found.");
    if (emp.status !== "pending") {
      throw new Error("Employee has already completed their first login.");
    }

    if (isManager && !isHr) {
      const { data: myEmp } = await db
        .from("employees")
        .select("id")
        .eq("user_id", userId)
        .maybeSingle();

      const { data: mgrTeams } = await db
        .from("manager_teams")
        .select("team_id")
        .eq("manager_employee_id", myEmp?.id ?? "");
      const managedIds = (mgrTeams ?? []).map((t: any) => t.team_id);
      if (!emp.team_id || !managedIds.includes(emp.team_id)) {
        throw new Error("You can only resend invitations for employees in teams you manage.");
      }
    }

    const { sanitizeRedirectUrl } = await import("@/lib/security");
    let redirectTo = data.redirectTo;
    if (redirectTo) {
      redirectTo = sanitizeRedirectUrl(redirectTo);
    }

    const invite = await db.auth.admin.inviteUserByEmail(emp.email, {
      data: { name: emp.name },
      ...(redirectTo ? { redirectTo } : {}),
    });

    if (invite.error) {
      throw new Error(invite.error.message || "Failed to resend invitation.");
    }

    const { recordAuditLog } = await import("@/lib/security");
    await recordAuditLog(db, {
      actorUserId: userId,
      action: "resend_invitation",
      entityType: "employee",
      entityId: emp.id,
      metadata: { email: emp.email },
    });

    return { ok: true as const };
  });
