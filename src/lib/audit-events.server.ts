/**
 * Audit helper for paths where the action must not succeed without its audit row (financial
 * actions, permission changes, pay and tax record changes). A failed write throws, so the
 * server function fails with it. The writer is injectable so tests can observe the call.
 */
import { recordAuditLog, type AuditLogInput } from "@/lib/security";

export type AuditWriter = (
  db: any,
  entry: AuditLogInput,
  options?: { critical?: boolean },
) => Promise<void>;

export async function recordCriticalAudit(
  db: any,
  entry: AuditLogInput,
  write: AuditWriter = recordAuditLog,
): Promise<void> {
  await write(db, entry, { critical: true });
}

/** Non-critical audit row (descriptive changes where the change itself must not be blocked). */
export async function recordRoutineAudit(
  db: any,
  entry: AuditLogInput,
  write: AuditWriter = recordAuditLog,
): Promise<void> {
  await write(db, entry);
}

/**
 * Runs a step that undoes a change. If it fails, the change is left standing, so the failure is
 * logged and written to the audit log. Never throws; false means the undo did not happen.
 */
export async function undoStep(
  db: any,
  trace: AuditLogInput,
  step: () => PromiseLike<unknown>,
  write: AuditWriter = recordAuditLog,
): Promise<boolean> {
  let failure: unknown;
  try {
    failure = ((await step()) as { error?: unknown } | undefined)?.error;
  } catch (caught) {
    failure = caught;
  }
  if (!failure) return true;
  const { code, message } = failure as { code?: string; message?: string };
  console.error(`${trace.action}:`, trace.metadata, code, message);
  try {
    await recordRoutineAudit(db, trace, write);
  } catch (auditFailure) {
    console.error("Could not record the failed undo:", auditFailure);
  }
  return false;
}
