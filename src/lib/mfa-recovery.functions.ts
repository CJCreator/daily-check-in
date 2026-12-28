/**
 * Two-Step Sign-In recovery (migration 0146): backup codes and the HR reset. The rules live in
 * mfa-recovery.server.ts; these are the server-function adapters.
 *
 * Before 0146 is applied, every function throws an Error whose message starts with
 * FEATURE_NOT_READY_PREFIX and changes nothing. Use isFeatureNotReady / featureNotReadyText.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { fields, parseInput } from "@/lib/validation";

/** Same text as FEATURE_NOT_READY_PREFIX in mfa-recovery.server.ts and payroll.server.ts. */
export const FEATURE_NOT_READY_PREFIX = "FEATURE_NOT_READY:";

/** True when a server function refused because its database update is not applied yet. */
export function isFeatureNotReady(error: unknown): boolean {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : "";
  return message.startsWith(FEATURE_NOT_READY_PREFIX);
}

/** The plain-English part of a FEATURE_NOT_READY message, without the prefix. */
export function featureNotReadyText(error: unknown): string {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : "";
  return message.startsWith(FEATURE_NOT_READY_PREFIX)
    ? message.slice(FEATURE_NOT_READY_PREFIX.length).trim()
    : message;
}

async function serviceDb() {
  const { admin } = await import("@/lib/server-utils.server");
  return admin();
}

/**
 * Makes ten new backup codes and replaces any old set. Needs a session that has passed the
 * authenticator code (aal2). Returns the plain codes once; only hashes are stored.
 */
export const generateMfaBackupCodes = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { generateBackupCodesCore } =
      await import("@/lib/mfa-recovery.server");
    const db = await serviceDb();
    return generateBackupCodesCore(
      { userId: context.userId, claims: context.claims },
      { db: db as any },
    );
  });

/** How many unused backup codes the signed-in person has. */
export const mfaBackupCodesRemaining = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { backupCodesRemainingCore } =
      await import("@/lib/mfa-recovery.server");
    const db = await serviceDb();
    return backupCodesRemainingCore(
      { userId: context.userId },
      { db: db as any },
    );
  });

/**
 * For a person signed in with their password who lost their authenticator app: spends one
 * backup code and removes their authenticator app. That signs them out everywhere; the screen
 * should sign out locally and send them to sign in and set up again. No two-step gate here:
 * it exists for people who can't pass one.
 */
export const redeemMfaBackupCode = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    parseInput(
      z.object({
        code: z
          .string({ required_error: "Enter a backup code." })
          .trim()
          .min(1, "Enter a backup code.")
          .max(64, "That backup code is not correct."),
      }),
    ),
  )
  .handler(async ({ data, context }) => {
    const { redeemBackupCodeCore } = await import("@/lib/mfa-recovery.server");
    const db = await serviceDb();
    return redeemBackupCodeCore(
      { userId: context.userId, claims: context.claims, code: data.code },
      { db: db as any, mfa: db.auth.admin.mfa as any },
    );
  });

/**
 * HR reset of another person's two-step sign-in: removes their authenticator app and backup
 * codes, and tells them. Needs roles.assign at company scope and a two-step session. Refuses
 * the caller's own account.
 */
export const resetEmployeeMfa = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(parseInput(z.object({ employeeId: fields.id("Employee") })))
  .handler(async ({ data, context }) => {
    await (await import("@/lib/mfa.server")).requireTwoStepSession(context);
    const { requireOrgPermission } = await import("@/lib/authz.server");
    const { RESET_DENIED, resetEmployeeMfaCore } =
      await import("@/lib/mfa-recovery.server");
    await requireOrgPermission(context.supabase, "roles.assign", RESET_DENIED);
    const db = await serviceDb();
    const { notify } = await import("@/lib/notify.server");
    return resetEmployeeMfaCore(
      { actorUserId: context.userId, employeeId: data.employeeId },
      {
        db: db as any,
        mfa: db.auth.admin.mfa as any,
        notify: async (client, rows) => {
          await notify(client as any, rows);
        },
      },
    );
  });
