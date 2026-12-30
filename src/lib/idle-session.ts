/**
 * The idle limit, shared by the signed-in layout and the pages outside it.
 */
import { toast } from "sonner";

import { supabase } from "@/integrations/supabase/client";
import { clearActivity, readActivity, writeActivity } from "@/lib/idle";
import { holdsAtLeast, roleGrantsAtLeast } from "@/lib/permissions";
import { hasRole, type Role } from "@/lib/roles";
import {
  EMPLOYEE_IDLE_TIMEOUT_MS,
  HR_ADMIN_IDLE_TIMEOUT_MS,
  MANAGER_IDLE_TIMEOUT_MS,
} from "@/lib/security";

// HR and Admin share the HR timeout (owner decision); managers keep theirs.
export function idleTimeoutMs(roles: Role[]): number {
  if (holdsAtLeast(roles, "people.edit", "org") || hasRole(roles, "admin"))
    return HR_ADMIN_IDLE_TIMEOUT_MS;
  return roleGrantsAtLeast(roles, "manager", "request.approve", "managed") ||
    roleGrantsAtLeast(roles, "team_lead", "request.approve", "team")
    ? MANAGER_IDLE_TIMEOUT_MS
    : EMPLOYEE_IDLE_TIMEOUT_MS;
}

/** Signs this device out when its session has sat idle past the limit. True when it did. */
export async function endSessionIfIdle(userId: string): Promise<boolean> {
  const stamp = readActivity(userId);
  // Nothing to look up while inside the shortest limit.
  if (!stamp || Date.now() - stamp < HR_ADMIN_IDLE_TIMEOUT_MS) return false;

  // A session newer than the stamp (an email link just opened) is judged by its own sign-in.
  const { data } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  const signIns = (data?.currentAuthenticationMethods ?? []).map((method) =>
    typeof method === "object" ? method.timestamp * 1000 : 0,
  );
  const lastSeen = Math.max(
    stamp,
    Math.min(Math.max(0, ...signIns), Date.now()),
  );
  const { data: rows, error } = await supabase
    .from("user_roles")
    .select("role")
    .eq("user_id", userId);
  // Roles unknown: the shortest limit.
  const limit = error
    ? HR_ADMIN_IDLE_TIMEOUT_MS
    : idleTimeoutMs((rows as { role: Role }[]).map((row) => row.role));
  if (Date.now() - lastSeen < limit) {
    writeActivity(userId, lastSeen);
    return false;
  }
  clearActivity();
  await supabase.auth.signOut({ scope: "local" });
  toast.error("Session timed out after inactivity. Sign in again.");
  return true;
}
