/**
 * Data retention rules that run in the browser and in tests. The database is the authority
 * (migration 0092 enforces the statutory floor); these helpers mirror its cutoff arithmetic.
 */

export type RetentionAction = "archive" | "purge";
export type RetentionMode = "dry_run" | "execute";

export type RetentionPolicy = {
  record_type: string;
  label: string;
  description: string;
  retention_days: number;
  statutory_minimum_days: number;
  action: RetentionAction;
  enabled: boolean;
  implemented: boolean;
  updated_at: string;
};

export type RetentionRun = {
  id: string;
  started_at: string;
  mode: RetentionMode;
  counts: Record<string, number>;
  started_by: string | null;
};

/** Record types that can never be configured. The database refuses them as well. */
export const NEVER_RETENTION_TYPES = ["audit_logs"] as const;

/** Word an admin types to run a purge. */
export const PURGE_CONFIRMATION_WORD = "PURGE";

/** A dry run older than this cannot authorise a purge (mirrors retention_run in 0092). */
export const DRY_RUN_FRESH_HOURS = 24;

const IST_OFFSET_MINUTES = 330;

/**
 * Records dated before the returned IST calendar date (YYYY-MM-DD) are past their period.
 * Mirrors public.retention_cutoff(): today in IST minus the retention days.
 */
export function retentionCutoffDate(now: Date, retentionDays: number): string {
  if (!Number.isInteger(retentionDays) || retentionDays < 0) {
    throw new Error("Retention days must be a whole number of days.");
  }
  const ist = new Date(now.getTime() + IST_OFFSET_MINUTES * 60_000);
  const day = Date.UTC(
    ist.getUTCFullYear(),
    ist.getUTCMonth(),
    ist.getUTCDate() - retentionDays,
  );
  return new Date(day).toISOString().slice(0, 10);
}

/** Whole years for display, for example 2920 days is "8 years". */
export function formatRetentionPeriod(days: number): string {
  if (days >= 365 && days % 365 === 0) {
    const years = days / 365;
    return `${years} year${years === 1 ? "" : "s"}`;
  }
  return `${days} day${days === 1 ? "" : "s"}`;
}

/** Returns an error message, or null when the period is allowed. */
export function validateRetentionDays(
  days: number,
  statutoryMinimumDays: number,
): string | null {
  if (!Number.isInteger(days) || days <= 0) {
    return "Enter a whole number of days greater than zero.";
  }
  if (days < statutoryMinimumDays) {
    return `This record type must be kept for at least ${statutoryMinimumDays} days (${formatRetentionPeriod(statutoryMinimumDays)}).`;
  }
  return null;
}

/** True when a dry run is recent enough, and newer than the last policy change, to allow a purge. */
export function isDryRunFresh(
  run: Pick<RetentionRun, "mode" | "started_at"> | null | undefined,
  policies: Pick<RetentionPolicy, "updated_at">[],
  now: Date,
): boolean {
  if (!run || run.mode !== "dry_run") return false;
  const started = Date.parse(run.started_at);
  if (Number.isNaN(started)) return false;
  if (now.getTime() - started > DRY_RUN_FRESH_HOURS * 3_600_000) return false;
  const lastChange = policies.reduce(
    (max, p) => Math.max(max, Date.parse(p.updated_at) || 0),
    0,
  );
  return started >= lastChange;
}

export function totalCount(counts: Record<string, number>): number {
  return Object.values(counts).reduce((sum, n) => sum + n, 0);
}
