import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { hasOrgPermission, requireOrgPermission } from "@/lib/authz.server";
import {
  AUDIT_EXPORT_CAP,
  AUDIT_PAGE_SIZE,
  applyAuditFilters,
  auditRowsToCsv,
  decodeCursor,
  encodeCursor,
  escapeLike,
  normalizeFilters,
  redactMetadata,
  redactPayAmounts,
  type AuditFilters,
  type AuditRow,
} from "@/lib/audit-log";
import { dbError } from "@/lib/user-message";

type AdminClient = Awaited<
  typeof import("@/integrations/supabase/client.server")
>["supabaseAdmin"];

const DENIED = "You need the audit permission to view the audit log.";
const EXPORT_BATCH = 1000;

async function admin(): Promise<AdminClient> {
  const mod = await import("@/integrations/supabase/client.server");
  return mod.supabaseAdmin;
}

/** Resolves a typed actor name to user ids. null means no actor filter was typed. */
async function resolveActorIds(
  db: AdminClient,
  actor: string,
): Promise<string[] | null> {
  if (!actor) return null;
  const { data, error } = await db
    .from("employees")
    .select("user_id")
    .ilike("name", `%${escapeLike(actor)}%`)
    .not("user_id", "is", null)
    .limit(200);
  if (error) throw dbError(error, "Could not load employee details.");
  return (data ?? []).map((r: { user_id: string }) => r.user_id);
}

async function actorNames(
  db: AdminClient,
  userIds: string[],
): Promise<Map<string, string>> {
  const ids = [...new Set(userIds)];
  const names = new Map<string, string>();
  if (ids.length === 0) return names;
  const { data, error } = await db
    .from("employees")
    .select("user_id, name")
    .in("user_id", ids);
  if (error) throw dbError(error, "Could not load employee details.");
  for (const r of data ?? []) names.set(r.user_id as string, r.name as string);
  return names;
}

type DbRow = {
  id: string;
  created_at: string;
  actor_user_id: string;
  action: string;
  entity_type: string;
  entity_id: string | null;
  metadata: unknown;
};

const COLUMNS =
  "id, created_at, actor_user_id, action, entity_type, entity_id, metadata";

function toRows(
  rows: DbRow[],
  names: Map<string, string>,
  canSeePay: boolean,
): AuditRow[] {
  return rows.map((r) => {
    // Secrets are masked here, so they never leave the server. Pay amounts too, unless the
    // viewer has salary access (owner's choice: Admins see who changed pay, not the amounts).
    const safe = redactMetadata(r.metadata);
    return {
      id: r.id,
      createdAt: r.created_at,
      actorUserId: r.actor_user_id,
      actorName: names.get(r.actor_user_id) ?? null,
      action: r.action,
      entityType: r.entity_type,
      entityId: r.entity_id,
      metadata: (canSeePay
        ? safe
        : redactPayAmounts(safe)) as AuditRow["metadata"],
    };
  });
}

type PageInput = { filters: AuditFilters; cursor: string | null };

function validatePage(input: Partial<PageInput>): PageInput {
  return {
    filters: normalizeFilters(input?.filters ?? {}),
    cursor: input?.cursor ? String(input.cursor) : null,
  };
}

type AuditPage = { rows: AuditRow[]; nextCursor: string | null };

/** One page, newest first, 50 rows. Needs `audit.view` at org scope. */
export const listAuditLogs = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(validatePage)
  .handler(async ({ data, context }): Promise<AuditPage> => {
    await requireOrgPermission(context.supabase, "audit.view", DENIED);
    await (await import("@/lib/mfa.server")).requireTwoStepSession(context);
    const db = await admin();
    const actorIds = await resolveActorIds(db, data.filters.actor);
    if (actorIds && actorIds.length === 0)
      return { rows: [], nextCursor: null };

    const base = db.from("audit_logs").select(COLUMNS);
    const { data: found, error } = await applyAuditFilters(
      base,
      data.filters,
      actorIds,
      decodeCursor(data.cursor),
    )
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(AUDIT_PAGE_SIZE + 1);
    if (error) throw dbError(error, "Could not load audit logs.");

    const all = (found ?? []) as DbRow[];
    const page = all.slice(0, AUDIT_PAGE_SIZE);
    const names = await actorNames(
      db,
      page.map((r) => r.actor_user_id),
    );
    const last = page[page.length - 1];
    const canSeePay = await hasOrgPermission(context.supabase, "salary.view");
    return {
      rows: toRows(page, names, canSeePay),
      nextCursor:
        all.length > AUDIT_PAGE_SIZE && last
          ? encodeCursor({ createdAt: last.created_at, id: last.id })
          : null,
    };
  });

type AuditExport = {
  csv: string;
  filename: string;
  rowCount: number;
  truncated: boolean;
};

/**
 * CSV of the filtered range, newest first, capped at 5,000 rows. The export itself is audited,
 * and a failed audit write fails the export.
 */
export const exportAuditLogs = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { filters: AuditFilters }) => ({
    filters: normalizeFilters(input?.filters ?? {}),
  }))
  .handler(async ({ data, context }): Promise<AuditExport> => {
    await requireOrgPermission(context.supabase, "audit.view", DENIED);
    await (await import("@/lib/mfa.server")).requireTwoStepSession(context);
    const db = await admin();
    const actorIds = await resolveActorIds(db, data.filters.actor);

    const collected: DbRow[] = [];
    let cursor: string | null = null;
    let more = actorIds === null || actorIds.length > 0;
    while (more && collected.length < AUDIT_EXPORT_CAP) {
      const size = Math.min(EXPORT_BATCH, AUDIT_EXPORT_CAP - collected.length);
      const { data: batch, error } = await applyAuditFilters(
        db.from("audit_logs").select(COLUMNS),
        data.filters,
        actorIds,
        decodeCursor(cursor),
      )
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(size);
      if (error) throw dbError(error, "Could not load audit logs.");
      const rows = (batch ?? []) as DbRow[];
      collected.push(...rows);
      const last = rows[rows.length - 1];
      more = rows.length === size && Boolean(last);
      cursor = last
        ? encodeCursor({ createdAt: last.created_at, id: last.id })
        : null;
    }

    const names = await actorNames(
      db,
      collected.map((r) => r.actor_user_id),
    );
    const canSeePay = await hasOrgPermission(context.supabase, "salary.view");
    const rows = toRows(collected, names, canSeePay);
    const truncated = more && collected.length >= AUDIT_EXPORT_CAP;

    const { recordCriticalAudit } = await import("@/lib/audit-events.server");
    await recordCriticalAudit(db, {
      actorUserId: context.userId,
      action: "audit_log_exported",
      entityType: "audit_logs",
      entityId: null,
      metadata: { filters: data.filters, rowCount: rows.length, truncated },
    });

    const stamp = new Date().toISOString().slice(0, 10);
    return {
      csv: auditRowsToCsv(rows),
      filename: `audit-log-${stamp}.csv`,
      rowCount: rows.length,
      truncated,
    };
  });
