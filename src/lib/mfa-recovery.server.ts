/**
 * Two-Step Sign-In recovery (migration 0146). Server only: it uses the service-role client and
 * the Supabase admin API.
 *
 * - Backup codes: ten one-time codes, made when a person sets up Two-Step Sign-In. Only a hash
 *   of each code is stored. A new set replaces the old one.
 * - Using a backup code: for a person signed in with their password who lost their
 *   authenticator app. It spends the code and removes their authenticator app, so they can set
 *   it up again. Wrong codes are counted in mfa_recovery_events, and too many in a short time
 *   are refused.
 * - HR reset: someone with roles.assign removes another person's authenticator app and backup
 *   codes. Never their own.
 *
 * Unverified: whether Supabase's admin factor removal also ends that person's other open
 * sessions. Using a backup code signs out this browser; an HR reset does not end sessions itself.
 * Before 0146 is applied, every action throws a message starting with "FEATURE_NOT_READY:"
 * and changes nothing.
 */
import { createHash, timingSafeEqual } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { AuditWriter } from "@/lib/audit-events.server";
import { recordCriticalAudit } from "@/lib/audit-events.server";
import { dbError } from "@/lib/user-message";

export const FEATURE_NOT_READY_PREFIX = "FEATURE_NOT_READY:";
export const MFA_RECOVERY_NOT_READY = `${FEATURE_NOT_READY_PREFIX} Backup codes and two-step sign-in reset aren't switched on yet. Ask your admin to finish the latest update, then try again.`;

export const BACKUP_CODE_COUNT = 10;
/** Characters per code, before the dashes. 12 characters of 32 = 60 bits. */
const CODE_LENGTH = 12;
/** Crockford base32: no I, L, O or U, so a code read aloud or retyped is not misread. */
const CODE_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** Wrong backup codes allowed per person in RATE_WINDOW_MINUTES before further tries wait. */
export const MAX_FAILED_ATTEMPTS = 5;
export const RATE_WINDOW_MINUTES = 15;

export const NEED_TWO_STEP_SESSION =
  "Enter the code from your authenticator app first, then make new backup codes.";
export const ALREADY_TWO_STEP =
  "You're already signed in with two-step sign-in. You don't need a backup code.";
export const WRONG_BACKUP_CODE =
  "That backup code is not correct, or it has already been used.";
export const TOO_MANY_BACKUP_TRIES = `Too many wrong backup codes. Wait ${RATE_WINDOW_MINUTES} minutes and try again, or ask your HR admin to reset your two-step sign-in.`;
export const RESET_OWN_REFUSED =
  "You can't reset your own two-step sign-in. Ask another HR admin to do it.";
export const RESET_NO_LOGIN =
  "This person hasn't signed in yet, so there's no two-step sign-in to reset.";
export const RESET_DENIED = "Only HR can reset someone's two-step sign-in.";
const FACTOR_REMOVE_FAILED =
  "Could not remove the authenticator app. Nothing was changed. Try again.";

const CODES_TABLE = "mfa_backup_codes";
const EVENTS_TABLE = "mfa_recovery_events";

/** Untyped: the generated Database types do not have the 0146 tables yet. */
export type RecoveryDb = SupabaseClient;

/** The part of the Supabase admin MFA API used here (tests pass a double). */
export type AdminMfaApi = {
  listFactors(params: { userId: string }): Promise<{
    data: { factors: { id: string; factor_type: string }[] } | null;
    error: { message: string } | null;
  }>;
  deleteFactor(params: { id: string; userId: string }): Promise<{
    error: { message: string } | null;
  }>;
};

/* ------------------------------------------------------------------ pure helpers */

/** True when the error says a 0146 table does not exist yet. */
export function isRecoveryTableMissing(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { code?: unknown; message?: unknown };
  if (e.code === "42P01" || e.code === "PGRST205") return true;
  const message = typeof e.message === "string" ? e.message : "";
  return (
    /mfa_backup_codes|mfa_recovery_events/.test(message) &&
    /does not exist|could not find/i.test(message)
  );
}

/** The verified token's level. Only "aal2" means the authenticator code was entered. */
export function sessionLevel(claims: unknown): string | null {
  const aal =
    claims && typeof claims === "object"
      ? (claims as { aal?: unknown }).aal
      : undefined;
  return typeof aal === "string" ? aal : null;
}

/** One code as shown to the person: XXXX-XXXX-XXXX. */
export function formatBackupCode(raw: string): string {
  return raw.match(/.{1,4}/g)?.join("-") ?? raw;
}

/**
 * Ten new codes. Each byte is reduced to 5 bits; 256 is a multiple of 32, so every character
 * is equally likely.
 */
export function generateBackupCodes(
  count = BACKUP_CODE_COUNT,
  random: (bytes: Uint8Array) => Uint8Array = (b) =>
    globalThis.crypto.getRandomValues(b),
): string[] {
  const codes = new Set<string>();
  while (codes.size < count) {
    const bytes = random(new Uint8Array(CODE_LENGTH));
    let raw = "";
    for (const b of bytes) raw += CODE_ALPHABET[b & 31];
    codes.add(formatBackupCode(raw));
  }
  return [...codes];
}

/**
 * What the person typed, in the stored form: capitals, no spaces or dashes, and the letters
 * people confuse with digits read as those digits. Null when it can't be a code.
 */
export function normalizeBackupCode(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const text = input
    .toUpperCase()
    .replace(/[\s-]/g, "")
    .replace(/O/g, "0")
    .replace(/[IL]/g, "1");
  if (text.length !== CODE_LENGTH) return null;
  for (const ch of text) if (!CODE_ALPHABET.includes(ch)) return null;
  return text;
}

/** The stored hash. The user id salts it, so the same code for two people hashes differently. */
export function hashBackupCode(userId: string, normalized: string): string {
  const hex = createHash("sha256")
    .update(`mfa-backup-v1:${userId}:${normalized}`)
    .digest("hex");
  return `sha256$${hex}`;
}

/**
 * The id of the stored row whose hash matches, or null. Every row is compared, in constant time,
 * and the loop never stops early, so the time taken does not say which row (if any) matched.
 */
export function findMatchingCode(
  candidateHash: string,
  rows: readonly { id: string; code_hash: string }[],
): string | null {
  const candidate = Buffer.from(candidateHash, "utf8");
  let match: string | null = null;
  for (const row of rows) {
    const stored = Buffer.from(row.code_hash, "utf8");
    const same =
      stored.length === candidate.length && timingSafeEqual(stored, candidate);
    if (same && match === null) match = row.id;
  }
  return match;
}

/** True when the recent wrong tries have used up the allowance. */
export function isRateLimited(recentFailures: number): boolean {
  return recentFailures >= MAX_FAILED_ATTEMPTS;
}

/* ------------------------------------------------------------------ database steps */

/** Throws MFA_RECOVERY_NOT_READY before 0146, so nothing changes on an old database. */
export async function assertRecoveryReady(db: RecoveryDb): Promise<void> {
  const [codes, events] = await Promise.all([
    db.from(CODES_TABLE).select("id").limit(1),
    db.from(EVENTS_TABLE).select("id").limit(1),
  ]);
  for (const { error } of [codes, events]) {
    if (!error) continue;
    if (isRecoveryTableMissing(error)) throw new Error(MFA_RECOVERY_NOT_READY);
    throw dbError(error, "Could not check two-step sign-in recovery.");
  }
}

async function recordEvent(
  db: RecoveryDb,
  row: {
    userId: string;
    actorUserId: string | null;
    event:
      "codes_generated" | "code_redeemed" | "code_failed" | "reset_by_admin";
    metadata?: Record<string, unknown>;
  },
): Promise<void> {
  const { error } = await db.from(EVENTS_TABLE).insert({
    user_id: row.userId,
    actor_user_id: row.actorUserId,
    event: row.event,
    metadata: row.metadata ?? {},
  });
  if (error) {
    if (isRecoveryTableMissing(error)) throw new Error(MFA_RECOVERY_NOT_READY);
    throw dbError(error, "Could not record the two-step sign-in change.");
  }
}

/** Removes every authenticator app (TOTP factor) the person has. Returns how many. */
async function removeTotpFactors(
  mfa: AdminMfaApi,
  userId: string,
): Promise<number> {
  const { data, error } = await mfa.listFactors({ userId });
  if (error) {
    console.error("[mfa-recovery] listFactors failed:", error.message);
    throw new Error(FACTOR_REMOVE_FAILED);
  }
  const totp = (data?.factors ?? []).filter((f) => f.factor_type === "totp");
  for (const factor of totp) {
    const { error: deleteError } = await mfa.deleteFactor({
      id: factor.id,
      userId,
    });
    if (deleteError) {
      console.error("[mfa-recovery] deleteFactor failed:", deleteError.message);
      throw new Error(FACTOR_REMOVE_FAILED);
    }
  }
  return totp.length;
}

/* ------------------------------------------------------------------ actions */

type Deps = { db: RecoveryDb; audit?: AuditWriter };

/** Makes a new set of ten codes, replacing any old set. The plain codes are returned once. */
export async function generateBackupCodesCore(
  input: { userId: string; claims: unknown },
  deps: Deps,
): Promise<{ codes: string[] }> {
  if (sessionLevel(input.claims) !== "aal2")
    throw new Error(NEED_TWO_STEP_SESSION);
  const { db } = deps;
  await assertRecoveryReady(db);

  const codes = generateBackupCodes();
  const rows = codes.map((code) => ({
    user_id: input.userId,
    code_hash: hashBackupCode(input.userId, normalizeBackupCode(code)!),
  }));
  // Order matters, so the person is never left without working codes:
  // 1. add the new set; 2. write the history and audit rows; 3. only then remove codes made
  // BEFORE the new set. If step 2 fails, the old codes still work (the unseen new ones are
  // cleaned up). Removing by age, not "everything but mine", means two tabs making codes at
  // once leave the later set working instead of deleting each other's.
  const { data: inserted, error: insertError } = await db
    .from(CODES_TABLE)
    .insert(rows)
    .select("id, created_at");
  if (insertError) {
    if (isRecoveryTableMissing(insertError))
      throw new Error(MFA_RECOVERY_NOT_READY);
    throw dbError(insertError, "Could not make backup codes. Try again.");
  }
  const newRows = (inserted ?? []) as { id: string; created_at: string }[];
  const newIds = newRows.map((r) => r.id);

  try {
    await recordEvent(db, {
      userId: input.userId,
      actorUserId: input.userId,
      event: "codes_generated",
      metadata: { count: codes.length },
    });
    await recordCriticalAudit(
      db,
      {
        actorUserId: input.userId,
        action: "mfa_backup_codes_generated",
        entityType: "auth_users",
        entityId: input.userId,
        metadata: { count: codes.length },
      },
      deps.audit,
    );
  } catch (e) {
    // Nobody has seen the new codes, so drop them; the old set stays as it was.
    if (newIds.length > 0) {
      const { error: dropErr } = await db
        .from(CODES_TABLE)
        .delete()
        .eq("user_id", input.userId)
        .in("id", newIds);
      if (dropErr)
        console.error(
          "[mfa-recovery] new backup codes not dropped:",
          dropErr.message,
        );
    }
    throw e;
  }

  const cutoff = newRows
    .map((r) => r.created_at)
    .filter(Boolean)
    .sort()[0];
  let remove = db.from(CODES_TABLE).delete().eq("user_id", input.userId);
  remove = cutoff
    ? remove.lt("created_at", cutoff)
    : remove.not("id", "in", `(${newIds.join(",")})`);
  const { error: deleteError } = await remove;
  if (deleteError) {
    // The new set is saved but never shown; the old codes still work. A retry replaces both.
    console.error(
      "[mfa-recovery] old backup codes not removed:",
      deleteError.message,
    );
    throw new Error(
      "Could not replace your old backup codes. Your old codes still work. Try again.",
    );
  }
  return { codes };
}

/** How many unused codes the signed-in person has left. */
export async function backupCodesRemainingCore(
  input: { userId: string },
  deps: Deps,
): Promise<{ remaining: number }> {
  const { db } = deps;
  await assertRecoveryReady(db);
  const { count, error } = await db
    .from(CODES_TABLE)
    .select("id", { count: "exact", head: true })
    .eq("user_id", input.userId)
    .is("used_at", null);
  if (error) {
    if (isRecoveryTableMissing(error)) throw new Error(MFA_RECOVERY_NOT_READY);
    throw dbError(error, "Could not count your backup codes.");
  }
  return { remaining: count ?? 0 };
}

/**
 * For a person signed in with their password only (aal1) who lost their authenticator app.
 * Spends one backup code and removes their authenticator app, so they can set it up again.
 * The screen then signs this browser out and sends them to sign in again.
 */
export async function redeemBackupCodeCore(
  input: { userId: string; claims: unknown; code: string },
  deps: Deps & { mfa: AdminMfaApi; now?: () => Date },
): Promise<{ factorsRemoved: number; remaining: number | null }> {
  if (sessionLevel(input.claims) === "aal2") throw new Error(ALREADY_TWO_STEP);
  const { db } = deps;
  await assertRecoveryReady(db);

  const now = deps.now?.() ?? new Date();
  const since = new Date(
    now.getTime() - RATE_WINDOW_MINUTES * 60_000,
  ).toISOString();
  const { count: failures, error: countError } = await db
    .from(EVENTS_TABLE)
    .select("id", { count: "exact", head: true })
    .eq("user_id", input.userId)
    .eq("event", "code_failed")
    .gte("created_at", since);
  if (countError)
    throw dbError(countError, "Could not check your backup code. Try again.");
  if (isRateLimited(failures ?? 0)) throw new Error(TOO_MANY_BACKUP_TRIES);

  const { data: rows, error: loadError } = await db
    .from(CODES_TABLE)
    .select("id, code_hash")
    .eq("user_id", input.userId)
    .is("used_at", null);
  if (loadError)
    throw dbError(loadError, "Could not check your backup code. Try again.");

  const normalized = normalizeBackupCode(input.code);
  // A malformed code is still compared (against an impossible hash), so it takes the same time.
  const candidate = hashBackupCode(input.userId, normalized ?? "-");
  const matchId = findMatchingCode(
    candidate,
    (rows ?? []) as { id: string; code_hash: string }[],
  );

  const fail = async (): Promise<never> => {
    await recordEvent(db, {
      userId: input.userId,
      actorUserId: input.userId,
      event: "code_failed",
    });
    throw new Error(WRONG_BACKUP_CODE);
  };
  if (!normalized || !matchId) return fail();

  // Spend the code. Only one request can win; a second gets "already used".
  const usedAt = now.toISOString();
  const { data: spent, error: spendError } = await db
    .from(CODES_TABLE)
    .update({ used_at: usedAt })
    .eq("id", matchId)
    .is("used_at", null)
    .select("id");
  if (spendError)
    throw dbError(spendError, "Could not use your backup code. Try again.");
  if (!spent || spent.length === 0) return fail();

  let factorsRemoved: number;
  try {
    factorsRemoved = await removeTotpFactors(deps.mfa, input.userId);
  } catch (e) {
    // Give the code back, so a failure here never costs the person a code.
    const { error: restoreErr } = await db
      .from(CODES_TABLE)
      .update({ used_at: null })
      .eq("id", matchId)
      .eq("used_at", usedAt);
    if (restoreErr)
      console.error(
        "[mfa-recovery] backup code not restored:",
        restoreErr.message,
      );
    throw e;
  }

  await recordEvent(db, {
    userId: input.userId,
    actorUserId: input.userId,
    event: "code_redeemed",
    metadata: { factorsRemoved },
  });
  await recordCriticalAudit(
    db,
    {
      actorUserId: input.userId,
      action: "mfa_backup_code_redeemed",
      entityType: "auth_users",
      entityId: input.userId,
      metadata: { factorsRemoved },
    },
    deps.audit,
  );

  // The code is already spent; a failed count must not report the redeem as failed.
  const { count: left, error: leftErr } = await db
    .from(CODES_TABLE)
    .select("id", { count: "exact", head: true })
    .eq("user_id", input.userId)
    .is("used_at", null);
  if (leftErr)
    console.error(
      "[mfa-recovery] could not count backup codes left:",
      leftErr.message,
    );
  return { factorsRemoved, remaining: leftErr ? null : (left ?? 0) };
}

/**
 * HR reset: removes another person's authenticator app and backup codes. The caller's
 * permission and two-step level are checked by the server function before this runs.
 */
export async function resetEmployeeMfaCore(
  input: { actorUserId: string; employeeId: string },
  deps: Deps & {
    mfa: AdminMfaApi;
    notify?: (
      db: RecoveryDb,
      rows: {
        userId: string;
        type: string;
        entityType: string;
        entityId: string;
        message: string;
      }[],
    ) => Promise<void>;
  },
): Promise<{ factorsRemoved: number }> {
  const { db } = deps;
  const { data: employee, error: employeeError } = await db
    .from("employees")
    .select("id, user_id")
    .eq("id", input.employeeId)
    .maybeSingle();
  if (employeeError)
    throw dbError(employeeError, "Could not load this employee.");
  if (!employee) throw new Error("Employee not found.");
  const targetUserId = (employee as { user_id: string | null }).user_id;
  if (!targetUserId) throw new Error(RESET_NO_LOGIN);
  if (targetUserId === input.actorUserId) throw new Error(RESET_OWN_REFUSED);

  // Before anything changes, so an old database refuses with nothing half done.
  await assertRecoveryReady(db);

  const factorsRemoved = await removeTotpFactors(deps.mfa, targetUserId);
  const { error: deleteError } = await db
    .from(CODES_TABLE)
    .delete()
    .eq("user_id", targetUserId);
  if (deleteError)
    throw dbError(deleteError, "Could not remove their backup codes.");

  await recordEvent(db, {
    userId: targetUserId,
    actorUserId: input.actorUserId,
    event: "reset_by_admin",
    metadata: { employeeId: input.employeeId, factorsRemoved },
  });
  await recordCriticalAudit(
    db,
    {
      actorUserId: input.actorUserId,
      action: "mfa_reset_by_admin",
      entityType: "employees",
      entityId: input.employeeId,
      metadata: { targetUserId, factorsRemoved, severity: "critical" },
    },
    deps.audit,
  );

  if (deps.notify) {
    try {
      await deps.notify(db, [
        {
          userId: targetUserId,
          type: "mfa_reset",
          entityType: "employee",
          entityId: input.employeeId,
          message:
            "HR reset your two-step sign-in. Set it up again the next time you sign in.",
        },
      ]);
    } catch (e) {
      console.error("[mfa-recovery] reset notification failed:", e);
    }
  }
  return { factorsRemoved };
}
