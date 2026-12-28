/**
 * Data retention runs (WP 6.9). The deletion, the run record and the audit row happen inside the
 * database function `retention_run` (migration 0092), so they commit or fail together.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/integrations/supabase/types";
import type { Role } from "@/lib/roles";
import { totalCount, type RetentionMode } from "@/lib/retention";
import { dbError } from "@/lib/server-utils.server";

type Db = SupabaseClient<Database>;

type RetentionRunResult = {
  runId: string;
  mode: RetentionMode;
  counts: Record<string, number>;
};

export async function runRetention(
  db: Db,
  mode: RetentionMode,
  startedBy: string | null,
): Promise<RetentionRunResult> {
  const { data, error } = await db.rpc("retention_run", {
    _mode: mode,
    // The generated RPC type omits null, but retention_run accepts a null starter.
    _started_by: startedBy as string,
  });
  if (error) throw dbError(error, "Could not run retention.");
  const row = data as {
    run_id: string;
    mode: RetentionMode;
    counts: Record<string, number>;
  };
  return { runId: row.run_id, mode: row.mode, counts: row.counts ?? {} };
}

/** Everyone whose roles grant settings.manage at company scope. */
export async function retentionAdminUserIds(db: Db): Promise<string[]> {
  const { data: grants, error: grantsError } = await db
    .from("role_permissions")
    .select("role_key")
    .eq("permission_key", "settings.manage")
    .eq("scope", "org");
  if (grantsError)
    throw dbError(grantsError, "Could not load retention access.");
  const roleKeys = [
    ...new Set(((grants ?? []) as { role_key: Role }[]).map((g) => g.role_key)),
  ];
  if (roleKeys.length === 0) return [];
  const { data: holders, error: holdersError } = await db
    .from("user_roles")
    .select("user_id")
    .in("role", roleKeys);
  if (holdersError)
    throw dbError(holdersError, "Could not load retention access.");
  return [
    ...new Set(
      ((holders ?? []) as { user_id: string }[]).map((h) => h.user_id),
    ),
  ];
}

/** Scheduled entry point: always a dry run, then tell the admins the numbers. */
export async function runScheduledRetentionReport(
  db: Db,
): Promise<RetentionRunResult> {
  const result = await runRetention(db, "dry_run", null);
  const total = totalCount(result.counts);
  const adminIds = await retentionAdminUserIds(db);
  if (adminIds.length > 0) {
    const { notify } = await import("@/lib/notify.server");
    await notify(
      db,
      adminIds.map((userId) => ({
        userId,
        type: "retention_report",
        entityType: "retention_runs",
        entityId: result.runId,
        message:
          total === 0
            ? "Weekly data retention report: nothing is past its retention period."
            : `Weekly data retention report: ${total} records are past their retention period. Open Data Retention to review and run the purge.`,
      })),
    );
  }
  return result;
}
