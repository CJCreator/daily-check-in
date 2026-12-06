/**
 * Server-side Two-Step Sign-In check for sensitive server functions (payroll finalize and
 * publish, bank payout files, role changes, payroll owner, F&F finalize, bank detail approval).
 *
 * `claims` come from `requireSupabaseAuth`, which verifies the token signature, so `aal` can be
 * trusted. Roles are read with the caller's own client (a person can read their own roles).
 * People who are not HR or Admin are never blocked here; see assertTwoStepSession in mfa.ts.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/integrations/supabase/types";
import { assertTwoStepSession } from "@/lib/mfa";

export async function requireTwoStepSession(context: {
  supabase: SupabaseClient<Database>;
  userId: string;
  claims?: { aal?: unknown } | null;
}): Promise<void> {
  const { data, error } = await context.supabase
    .from("user_roles")
    .select("role")
    .eq("user_id", context.userId);
  if (error) throw new Error("Could not check your sign-in level. Try again.");
  const roles = ((data ?? []) as { role: string }[]).map((r) => r.role);
  assertTwoStepSession(context.claims, roles);
}
