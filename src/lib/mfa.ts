/**
 * Two-Step Sign-In: sign-in with a password plus a code from an
 * authenticator app. Mandatory for HR and Admin roles, optional for everyone else.
 *
 * Built on Supabase's own TOTP factors (supabase.auth.mfa.*). A session that has
 * passed the code check carries `aal: "aal2"` in its signed access token; a
 * password-only session carries `aal1`.
 *
 * The decision itself is a pure function so the gate in
 * src/routes/_authenticated/route.tsx and the unit test share one rule.
 */
import { hasRole, type Role } from "@/lib/roles";

const TWO_STEP_REQUIRED_ROLES: readonly Role[] = ["hr_admin", "admin"];

/**
 * - `allow`: the session may open signed-in pages.
 * - `enrol`: the person must set up an authenticator app first (HR and Admin only).
 * - `challenge`: the person has an authenticator app and must enter its code.
 */
type TwoStepDecision = "allow" | "enrol" | "challenge";

export function requiresTwoStep(roles: readonly string[]): boolean {
  return TWO_STEP_REQUIRED_ROLES.some((role) =>
    hasRole(roles as readonly Role[], role),
  );
}

/**
 * `currentLevel` is the level this session has reached; `nextLevel` is the level it
 * could reach (`aal2` once the person has a verified authenticator app). Unknown
 * levels (null, or a failed lookup) fail closed for HR and Admin.
 */
export function decideTwoStep(input: {
  roles: readonly string[];
  currentLevel: string | null | undefined;
  nextLevel: string | null | undefined;
}): TwoStepDecision {
  const { roles, currentLevel, nextLevel } = input;
  if (currentLevel === "aal2") return "allow";
  // Anyone who has turned it on, required or not, must enter the code; otherwise
  // optional enrolment would protect nothing.
  if (nextLevel === "aal2") return "challenge";
  if (requiresTwoStep(roles)) return "enrol";
  return "allow";
}

export const TWO_STEP_REQUIRED_MESSAGE =
  "Two-Step Sign-In is required for HR and Admin. Sign in again and enter the code from your authenticator app.";

/**
 * Server-side check for sensitive server functions. Pass the verified claims from
 * `requireSupabaseAuth` (it runs `auth.getClaims(token)`, which checks the token's
 * signature) and the caller's roles from `user_roles`. Throws when an HR or Admin
 * caller's session has not passed the code check, so a client that skips the page
 * gate still cannot act.
 */
export function assertTwoStepSession(
  claims: { aal?: unknown } | null | undefined,
  roles: readonly string[],
): void {
  if (!requiresTwoStep(roles)) return;
  if (claims?.aal !== "aal2") throw new Error(TWO_STEP_REQUIRED_MESSAGE);
}

type SessionEnder = {
  signOut(options: { scope: "others" | "local" }): Promise<{ error: unknown }>;
};

/**
 * Ends the person's sessions on other devices, then on this one, which is signed out even if
 * the others could not be reached. False when they could not.
 */
export async function endEverySession(auth: SessionEnder): Promise<boolean> {
  const { error } = await auth.signOut({ scope: "others" });
  await auth.signOut({ scope: "local" });
  return !error;
}
