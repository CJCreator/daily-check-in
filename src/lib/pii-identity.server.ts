import type { SupabaseClient } from "@supabase/supabase-js";

import { dbError } from "@/lib/user-message";

/**
 * Replaces an anonymised person's sign-in email with a placeholder and blocks the account. The
 * account itself stays, so records that point at it keep working.
 */
export async function closeSignIn(
  db: SupabaseClient,
  employeeId: string,
): Promise<void> {
  const { data, error } = await db
    .from("employees")
    .select("user_id")
    .eq("id", employeeId)
    .maybeSingle();
  if (error) throw dbError(error, "Could not load employee details.");
  const userId = (data as { user_id: string | null } | null)?.user_id;
  if (!userId) return;
  const { error: updateError } = await db.auth.admin.updateUserById(userId, {
    email: `former-${employeeId}@anonymised.invalid`,
    email_confirm: true,
    user_metadata: { name: null, full_name: null },
    ban_duration: "876000h",
  });
  if (updateError && updateError.status !== 404) {
    const { code, message } = updateError;
    throw dbError(
      { code: code ?? null, message },
      "Could not remove their sign-in email.",
    );
  }
}
