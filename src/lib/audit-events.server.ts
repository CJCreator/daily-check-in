/**
 * Audit helper for paths where the action must not succeed without its audit row (financial
 * actions, permission changes, pay and tax record changes). A failed write throws, so the
 * server function fails with it. The writer is injectable so tests can observe the call.
 */
import { recordAuditLog, type AuditLogInput } from "@/lib/security";

export type AuditWriter = (
  db: unknown,
  entry: AuditLogInput,
  options?: { critical?: boolean },
) => Promise<void>;

export async function recordCriticalAudit(
  db: unknown,
  entry: AuditLogInput,
  write: AuditWriter = recordAuditLog,
): Promise<void> {
  await write(db, entry, { critical: true });
}

/** Non-critical audit row (descriptive changes where the change itself must not be blocked). */
export async function recordRoutineAudit(
  db: unknown,
  entry: AuditLogInput,
  write: AuditWriter = recordAuditLog,
): Promise<void> {
  await write(db, entry);
}
