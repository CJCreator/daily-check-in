/**
 * Server-side permission gate. The database decides: `public.can(perm, employee)` (migration 0068)
 * answers from the caller's active roles, their scope and the target's relationship, and
 * `public.has_org_permission(perm)` (migration 0074) answers only for company-wide grants. The
 * server and the database therefore cannot disagree about who may do what.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/integrations/supabase/types";
import type { PermissionKey } from "@/lib/permissions";
import { dbError } from "@/lib/server-utils.server";

/** The caller's own (user-scoped) client. Server functions pass context.supabase. */
export type UserClient = SupabaseClient<Database>;

/** Turns a database answer into a yes or no. An error is never treated as allowed. */
export function grantedFrom(
  data: unknown,
  error: { message: string } | null,
): boolean {
  if (error) throw dbError(error, "Could not granted from.");
  return data === true;
}

/**
 * Throws `message` unless the caller holds `perm`. With no `employeeId` it answers "does the caller
 * hold this at any scope", so use it only for permissions that are granted company-wide.
 */
export async function requirePermission(
  supabase: UserClient,
  perm: PermissionKey,
  message: string,
  employeeId: string | null = null,
): Promise<void> {
  const { data, error } = await supabase.rpc("can", {
    _perm: perm,
    // Omit the key when there is no employee: can() defaults _employee to NULL.
    ...(employeeId ? { _employee: employeeId } : {}),
  });
  if (!grantedFrom(data, error)) throw new Error(message);
}

/** Same question as requirePermission, returned as a boolean for code that branches on the answer. */
export async function hasPermission(
  supabase: UserClient,
  perm: PermissionKey,
  employeeId: string | null = null,
): Promise<boolean> {
  const { data, error } = await supabase.rpc("can", {
    _perm: perm,
    // Omit the key when there is no employee: can() defaults _employee to NULL.
    ...(employeeId ? { _employee: employeeId } : {}),
  });
  return grantedFrom(data, error);
}

/**
 * Throws `message` unless the caller holds `perm` at company-wide (org) scope. Use this for HR-only
 * actions. A team or managed grant must never pass an HR-only check.
 */
export async function requireOrgPermission(
  supabase: UserClient,
  perm: PermissionKey,
  message: string,
): Promise<void> {
  const { data, error } = await supabase.rpc("has_org_permission", {
    _perm: perm,
  });
  if (!grantedFrom(data, error)) throw new Error(message);
}

/** Boolean form of requireOrgPermission, for code that branches on a company-wide answer. */
export async function hasOrgPermission(
  supabase: UserClient,
  perm: PermissionKey,
): Promise<boolean> {
  const { data, error } = await supabase.rpc("has_org_permission", {
    _perm: perm,
  });
  return grantedFrom(data, error);
}
