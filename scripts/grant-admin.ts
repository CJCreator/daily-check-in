/**
 * Break-Glass Admin Recovery Script
 * Usage: bun scripts/grant-admin.ts <user-email>
 *
 * Additive only. Adds `admin` and `hr_admin` to the user's existing roles (ON CONFLICT DO
 * NOTHING), never deletes a role, writes one audit_logs row, and never reactivates or grants
 * anything to an employee whose offboarding lifecycle is not `active`.
 * See docs/adr/0005-admin-recovery-and-zero-admin-guardrails.md and
 * docs/runbooks/admin-recovery.md.
 */

import { hostname, userInfo } from "node:os";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

export const BREAK_GLASS_ROLES = ["admin", "hr_admin"] as const;
export type BreakGlassRole = (typeof BREAK_GLASS_ROLES)[number];

export const BREAK_GLASS_ACTION = "break_glass_admin_grant";
/** audit_logs.actor_user_id is NOT NULL. A CLI run has no signed-in user, so it uses the system id. */
export const SYSTEM_ACTOR_ID = "00000000-0000-0000-0000-000000000000";
export const AUTH_PAGE_SIZE = 1000;

export type AuthUser = { id: string; email?: string | null };

export type EmployeeRecord = {
  id: string;
  name: string;
  active: boolean;
  is_archived?: boolean | null;
  deleted_at?: string | null;
  offboarding_status: string;
  exit_date: string | null;
};

export type BreakGlassPlan =
  | {
      ok: true;
      /** Roles written with ON CONFLICT DO NOTHING. Always both, so the grant is idempotent. */
      rolesToGrant: BreakGlassRole[];
      /** The subset of rolesToGrant the user did not already hold. */
      rolesNew: BreakGlassRole[];
      reactivate: boolean;
      warnings: string[];
    }
  | {
      ok: false;
      code: "offboarding_state" | "archived_or_deleted";
      message: string;
    };

export type RunResult = { exitCode: number };

export type Io = {
  info: (message: string) => void;
  error: (message: string) => void;
};

export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

/**
 * Pure decision. Refuses any employee whose lifecycle is not `active` (notice period, clearance,
 * settlement, archived). Reactivation is only offered for an inactive flag on an `active`
 * lifecycle, which is the one case the original script handled and that the runbook describes.
 */
export function planBreakGlass(input: {
  heldRoles: readonly string[];
  employee: EmployeeRecord | null;
}): BreakGlassPlan {
  const rolesToGrant = [...BREAK_GLASS_ROLES];
  const rolesNew = rolesToGrant.filter((r) => !input.heldRoles.includes(r));
  const warnings: string[] = [];
  const employee = input.employee;

  if (employee) {
    if (employee.is_archived || employee.deleted_at) {
      return {
        ok: false,
        code: "archived_or_deleted",
        message: `Employee record for ${employee.name} is archived or deleted. Refusing break-glass grant; use the HR process to restore the employee first.`,
      };
    }
    if (employee.offboarding_status !== "active") {
      return {
        ok: false,
        code: "offboarding_state",
        message: `Employee record for ${employee.name} is in offboarding state "${employee.offboarding_status}". Refusing break-glass grant and reactivation. Resolve the offboarding case through HR first.`,
      };
    }
    return {
      ok: true,
      rolesToGrant,
      rolesNew,
      reactivate: !employee.active,
      warnings,
    };
  }

  warnings.push(
    "No employee record is linked to this account. Roles were granted to the auth account only.",
  );
  return { ok: true, rolesToGrant, rolesNew, reactivate: false, warnings };
}

/** Minimal shape of the Supabase admin client calls this script makes. */
export async function runGrantAdmin(
  client: SupabaseClient,
  rawEmail: string,
  io: Io,
): Promise<RunResult> {
  const email = normalizeEmail(rawEmail);
  io.info(`[Admin Recovery] Searching for user: ${email}...`);

  const users = await listAllAuthUsers(client);
  if (!users.ok) {
    io.error(`Error fetching users from Supabase Auth: ${users.message}`);
    return { exitCode: 1 };
  }

  const user = users.users.find((u) => u.email?.toLowerCase() === email);
  if (!user) {
    io.error(
      `Error: No auth user found with email "${email}". Please onboard or sign up first.`,
    );
    return { exitCode: 1 };
  }
  io.info(`[Admin Recovery] Found user: ${user.id} (${user.email})`);

  const { data: roleRows, error: roleError } = await client
    .from("user_roles")
    .select("role")
    .eq("user_id", user.id);
  if (roleError) {
    io.error(`Error checking user roles: ${roleError.message}`);
    return { exitCode: 1 };
  }
  const heldRoles = ((roleRows ?? []) as Array<{ role: string }>).map(
    (r) => r.role,
  );

  const { data: employeeRow, error: empError } = await client
    .from("employees")
    .select(
      "id, name, active, is_archived, deleted_at, offboarding_status, exit_date",
    )
    .eq("user_id", user.id)
    .maybeSingle();
  if (empError) {
    io.error(`Error reading employee profile: ${empError.message}`);
    return { exitCode: 1 };
  }
  const employee = (employeeRow ?? null) as EmployeeRecord | null;

  const plan = planBreakGlass({ heldRoles, employee });
  if (!plan.ok) {
    io.error(`Error: ${plan.message}`);
    return { exitCode: 2 };
  }
  for (const warning of plan.warnings)
    io.info(`[Admin Recovery] Warning: ${warning}`);

  const { error: upsertError } = await client.from("user_roles").upsert(
    plan.rolesToGrant.map((role) => ({ user_id: user.id, role })),
    { onConflict: "user_id,role", ignoreDuplicates: true },
  );
  if (upsertError) {
    io.error(`Error assigning break-glass roles: ${upsertError.message}`);
    return { exitCode: 1 };
  }
  io.info(
    plan.rolesNew.length > 0
      ? `[Admin Recovery] Granted ${plan.rolesNew.map((r) => `"${r}"`).join(" and ")} to ${email}. Existing roles were kept.`
      : `[Admin Recovery] "${email}" already holds ${plan.rolesToGrant.map((r) => `"${r}"`).join(" and ")}. Nothing new granted.`,
  );

  // Roles are already granted at this point, so the audit row is written on every path below,
  // including a failed reactivation. The exit code is decided after the audit row.
  let reactivatedEmployeeId: string | null = null;
  let reactivationFailed = false;
  if (plan.reactivate && employee) {
    const { error: reactivateError } = await client
      .from("employees")
      .update({ active: true, exit_date: null })
      .eq("id", employee.id);
    if (reactivateError) {
      reactivationFailed = true;
      io.error(
        `Roles were granted, but the employee record could not be reactivated: ${reactivateError.message}. Reactivate it in the app.`,
      );
    } else {
      reactivatedEmployeeId = employee.id;
      io.info(
        `[Admin Recovery] Reactivated employee record for ${employee.name}.`,
      );
    }
  }

  const { error: auditError } = await client.from("audit_logs").insert({
    actor_user_id: SYSTEM_ACTOR_ID,
    action: BREAK_GLASS_ACTION,
    entity_type: "user_roles",
    entity_id: user.id,
    metadata: {
      source: "break-glass-cli",
      operator: operatorLabel(),
      targetUserId: user.id,
      targetEmail: email,
      targetEmployeeId: employee?.id ?? null,
      previousRoles: heldRoles,
      rolesGranted: plan.rolesNew,
      reactivatedEmployeeId,
      reactivationFailed,
    },
  });
  if (auditError) {
    const reactivatedNote = reactivatedEmployeeId
      ? " and the employee record was reactivated"
      : "";
    io.error(
      `Roles were granted${reactivatedNote}, but the audit row could not be written: ${auditError.message}. Nothing was removed. Record this break-glass grant for ${email} in the audit log by hand before closing the incident.`,
    );
    return { exitCode: 1 };
  }
  if (reactivationFailed) return { exitCode: 1 };

  io.info("\n SUCCESS: Admin access restored successfully.");
  io.info(`Log in as "${email}" to access HR Admin capabilities.`);
  return { exitCode: 0 };
}

/** Pages through every auth user. The original single call stopped at 1000 accounts. */
async function listAllAuthUsers(
  client: SupabaseClient,
): Promise<{ ok: true; users: AuthUser[] } | { ok: false; message: string }> {
  const users: AuthUser[] = [];
  for (let page = 1; ; page += 1) {
    const { data, error } = await client.auth.admin.listUsers({
      page,
      perPage: AUTH_PAGE_SIZE,
    });
    if (error) return { ok: false, message: error.message };
    const batch = (data?.users ?? []) as AuthUser[];
    users.push(...batch);
    if (batch.length < AUTH_PAGE_SIZE) break;
  }
  return { ok: true, users };
}

function operatorLabel(): string {
  let user = "unknown";
  try {
    user = userInfo().username;
  } catch {
    // userInfo can throw when the uid has no passwd entry; the label stays "unknown".
  }
  return `${user}@${hostname()}`;
}

async function main(): Promise<void> {
  const email = process.argv[2];

  if (!email || !normalizeEmail(email).includes("@")) {
    console.error("Usage: bun scripts/grant-admin.ts <email>");
    process.exitCode = 1;
    return;
  }

  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!supabaseUrl || !serviceRoleKey) {
    console.error(
      "Error: Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY environment variables.",
    );
    process.exitCode = 1;
    return;
  }

  const client = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const result = await runGrantAdmin(client, email, {
    info: (m) => console.log(m),
    error: (m) => console.error(m),
  });
  process.exitCode = result.exitCode;
}

if (import.meta.main) {
  main().catch((err) => {
    console.error(
      "Unexpected error:",
      err instanceof Error ? err.message : String(err),
    );
    process.exitCode = 1;
  });
}
