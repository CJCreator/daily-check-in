import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireOrgPermission } from "@/lib/authz.server";
import {
  PURGE_CONFIRMATION_WORD,
  type RetentionAction,
  type RetentionPolicy,
  type RetentionRun,
} from "@/lib/retention";
import { dbError } from "@/lib/user-message";

const DENIED = "Only an Admin can manage data retention.";

type AdminClient = Awaited<
  typeof import("@/integrations/supabase/client.server")
>["supabaseAdmin"];

async function admin(): Promise<AdminClient> {
  const mod = await import("@/integrations/supabase/client.server");
  return mod.supabaseAdmin;
}

/** Policies and the latest runs. Row access is enforced by RLS (settings.manage). */
export const getRetentionOverview = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await requireOrgPermission(context.supabase, "settings.manage", DENIED);
    const db = context.supabase;
    const [policies, runs] = await Promise.all([
      db.from("retention_policies").select("*").order("record_type"),
      db
        .from("retention_runs")
        .select("*")
        .order("started_at", { ascending: false })
        .limit(10),
    ]);
    if (policies.error)
      throw dbError(policies.error, "Could not load retention policies.");
    if (runs.error) throw dbError(runs.error, "Could not load retention runs.");
    return {
      policies: (policies.data ?? []) as RetentionPolicy[],
      runs: (runs.data ?? []) as RetentionRun[],
    };
  });

export const updateRetentionPolicy = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    (input: {
      recordType: string;
      retentionDays: number;
      action: RetentionAction;
      enabled: boolean;
    }) => {
      if (!input?.recordType) throw new Error("Missing record type.");
      if (input.action !== "archive" && input.action !== "purge") {
        throw new Error("Action must be archive or purge.");
      }
      return {
        recordType: String(input.recordType),
        retentionDays: Number(input.retentionDays),
        action: input.action,
        enabled: Boolean(input.enabled),
      };
    },
  )
  .handler(async ({ data, context }) => {
    await requireOrgPermission(context.supabase, "settings.manage", DENIED);
    const db = await admin();
    // The statutory floor is a CHECK in the database; a lower value is rejected there.
    const { data: before, error: beforeErr } = await db
      .from("retention_policies")
      .select("retention_days, action, enabled")
      .eq("record_type", data.recordType)
      .maybeSingle();
    if (beforeErr)
      throw dbError(beforeErr, "Could not load retention policies.");
    if (!before) throw new Error("Unknown record type.");
    const { error } = await db
      .from("retention_policies")
      .update({
        retention_days: data.retentionDays,
        action: data.action,
        enabled: data.enabled,
        updated_by: context.userId,
        updated_at: new Date().toISOString(),
      })
      .eq("record_type", data.recordType);
    if (error) {
      if (error.message.includes("retention_policies_statutory_floor")) {
        throw new Error(
          "That period is shorter than the statutory minimum for this record type.",
        );
      }
      throw dbError(error, "Could not update retention policies.");
    }
    const { recordAuditLog } = await import("@/lib/security");
    await recordAuditLog(
      db,
      {
        actorUserId: context.userId,
        action: "update_retention_policy",
        entityType: "retention_policies",
        entityId: data.recordType,
        metadata: { before, after: data },
      },
      { critical: true },
    );
    return { ok: true as const };
  });

export const runRetentionDryRun = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await requireOrgPermission(context.supabase, "settings.manage", DENIED);
    const { runRetention } = await import("@/lib/retention.server");
    return runRetention(await admin(), "dry_run", context.userId);
  });

export const runRetentionPurge = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { confirmation: string }) => ({
    confirmation: String(input?.confirmation ?? ""),
  }))
  .handler(async ({ data, context }) => {
    await requireOrgPermission(context.supabase, "settings.manage", DENIED);
    if (data.confirmation !== PURGE_CONFIRMATION_WORD) {
      throw new Error(`Type ${PURGE_CONFIRMATION_WORD} to confirm.`);
    }
    const { runRetention } = await import("@/lib/retention.server");
    // The audit row (critical: true) is written by retention_run in the same transaction.
    return runRetention(await admin(), "execute", context.userId);
  });
