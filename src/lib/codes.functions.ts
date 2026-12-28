/**
 * F49: Server-side validation and audit trail for attendance codes configuration.
 *
 * Prevents:
 * 1. Renaming short_code of an attendance code that is actively in use (breaks payroll engine).
 * 2. Scaffolding chains without proper error handling (F91).
 * 3. Deleting codes that have active attendance entries or leave requests.
 * 4. Unaudited writes to configuration tables from client browsers.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { PAYROLL_TREATMENTS } from "@/lib/attendance";
import { validateChain } from "@/lib/approval";
import { requirePermission } from "@/lib/authz.server";
import { dbError } from "@/lib/user-message";

type AdminClient = Awaited<
  typeof import("@/integrations/supabase/client.server")
>["supabaseAdmin"];

async function admin(): Promise<AdminClient> {
  const mod = await import("@/integrations/supabase/client.server");
  return mod.supabaseAdmin;
}

const codePayloadSchema = z.object({
  id: z.string().uuid().optional(),
  short_code: z.string().min(1, "Short code is required").max(10),
  label: z.string().min(1, "Label is required").max(100),
  color: z.string().min(1, "Color is required").max(50),
  requires_approval: z.boolean(),
  archived: z.boolean().optional().default(false),
  sort_order: z.number().int().optional().default(0),
  payroll_treatment: z.enum(PAYROLL_TREATMENTS).optional(),
  self_punchable: z.boolean().optional(),
  // attendance_codes.is_encashable arrives with migration 0128; the screen sends it only once the
  // column exists, so older databases never see it in the update.
  is_encashable: z.boolean().optional(),
});

export const saveAttendanceCode = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: z.infer<typeof codePayloadSchema>) => {
    return codePayloadSchema.parse(input);
  })
  .handler(async ({ data, context }) => {
    await requirePermission(
      context.supabase,
      "policies.manage",
      "Only HR / Admin can manage attendance codes.",
    );
    const db = await admin();
    const userId = context.userId;

    const shortCode = data.short_code.trim().toUpperCase();
    const label = data.label.trim();
    if (!shortCode) throw new Error("Short code is required.");
    if (!label) throw new Error("Label is required.");

    const payload = {
      short_code: shortCode,
      label,
      color: data.color,
      requires_approval: data.requires_approval,
      archived: data.archived ?? false,
      sort_order: data.sort_order ?? 0,
      self_punchable: data.self_punchable ?? !data.requires_approval,
      ...(data.payroll_treatment
        ? { payroll_treatment: data.payroll_treatment }
        : {}),
      ...(typeof data.is_encashable === "boolean"
        ? { is_encashable: data.is_encashable }
        : {}),
    };

    let codeId = data.id;

    if (codeId) {
      // Update existing code
      const { data: existing, error: loadError } = await db
        .from("attendance_codes")
        .select("id, short_code, requires_approval")
        .eq("id", codeId)
        .maybeSingle();

      if (loadError)
        throw dbError(loadError, "Could not load attendance codes.");
      if (!existing) throw new Error("Attendance code not found.");

      // F49: Lock short_code if code is in use
      if (existing.short_code !== shortCode) {
        const { count: entryCount, error: entryCountErr } = await db
          .from("attendance_entries")
          .select("id", { count: "exact", head: true })
          .eq("code_id", codeId);
        if (entryCountErr)
          throw dbError(entryCountErr, "Could not load attendance entries.");

        const { count: requestCount, error: requestCountErr } = await db
          .from("leave_requests")
          .select("id", { count: "exact", head: true })
          .eq("code_id", codeId);
        if (requestCountErr)
          throw dbError(requestCountErr, "Could not load leave requests.");

        if ((entryCount ?? 0) > 0 || (requestCount ?? 0) > 0) {
          throw new Error(
            `Cannot rename short code "${existing.short_code}" to "${shortCode}" because this code is already in active use.`,
          );
        }
      }

      const { error: updateError } = await db
        .from("attendance_codes")
        // is_encashable (0128) is not in the generated types yet.
        .update(payload as Omit<typeof payload, "is_encashable">)
        .eq("id", codeId);

      if (updateError)
        throw dbError(updateError, "Could not update attendance codes.");

      const { recordCriticalAudit } = await import("@/lib/audit-events.server");
      await recordCriticalAudit(db, {
        actorUserId: userId,
        action: "update_attendance_code",
        entityType: "attendance_codes",
        entityId: codeId,
        metadata: { ...payload, codeId },
      });
    } else {
      // Create new code
      const { data: duplicate, error: duplicateErr } = await db
        .from("attendance_codes")
        .select("id")
        .ilike("short_code", shortCode)
        .maybeSingle();
      if (duplicateErr)
        throw dbError(duplicateErr, "Could not load attendance codes.");

      if (duplicate) {
        throw new Error(
          `An attendance code with short code "${shortCode}" already exists.`,
        );
      }

      const { data: created, error: insertError } = await db
        .from("attendance_codes")
        .insert(payload as Omit<typeof payload, "is_encashable">)
        .select("id")
        .single();

      if (insertError || !created) {
        throw new Error(
          insertError?.message || "Failed to create attendance code.",
        );
      }

      codeId = created.id;

      const { recordCriticalAudit } = await import("@/lib/audit-events.server");
      await recordCriticalAudit(db, {
        actorUserId: userId,
        action: "create_attendance_code",
        entityType: "attendance_codes",
        entityId: codeId,
        metadata: { ...payload, codeId },
      });
    }

    // F49/F91: Auto-scaffold default approval chain if approval required and none exists
    if (data.requires_approval && codeId) {
      const { data: existingChains, error: chainQueryErr } = await db
        .from("approval_chains")
        .select("id, stages:approval_chain_stages(*)")
        .eq("code_id", codeId)
        .is("team_id", null);

      if (chainQueryErr)
        throw dbError(chainQueryErr, "Could not load approval chains.");

      if (!existingChains || existingChains.length === 0) {
        const defaultStages = [
          {
            stage_order: 1,
            approver_role: "team_lead" as const,
            timeout_days: 2,
          },
          {
            stage_order: 2,
            approver_role: "manager" as const,
            timeout_days: null,
          },
        ];

        const validation = validateChain(defaultStages);
        if (!validation.ok) {
          throw new Error(
            `Failed to validate default approval chain: ${validation.message}`,
          );
        }

        const { data: newChain, error: chainErr } = await db
          .from("approval_chains")
          .insert({ code_id: codeId, team_id: null })
          .select("id")
          .single();

        if (chainErr || !newChain) {
          throw new Error(
            `Failed to scaffold approval chain: ${chainErr?.message || "Unknown error"}`,
          );
        }

        const { error: stageErr } = await db
          .from("approval_chain_stages")
          .insert(
            defaultStages.map((s) => ({
              chain_id: newChain.id,
              stage_order: s.stage_order,
              approver_role: s.approver_role,
              timeout_days: s.timeout_days,
            })),
          );

        if (stageErr) {
          throw new Error(
            `Failed to scaffold approval chain stages: ${stageErr.message}`,
          );
        }
      }
    }

    return { ok: true as const, id: codeId };
  });

export const deleteAttendanceCode = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { id: string }) => {
    if (!input?.id) throw new Error("Missing code ID.");
    return { id: String(input.id) };
  })
  .handler(async ({ data, context }) => {
    await requirePermission(
      context.supabase,
      "policies.manage",
      "Only HR / Admin can manage attendance codes.",
    );
    const db = await admin();
    const userId = context.userId;

    const { count: entryCount, error: entryCountErr } = await db
      .from("attendance_entries")
      .select("id", { count: "exact", head: true })
      .eq("code_id", data.id);
    if (entryCountErr)
      throw dbError(entryCountErr, "Could not load attendance entries.");

    const { count: requestCount, error: requestCountErr } = await db
      .from("leave_requests")
      .select("id", { count: "exact", head: true })
      .eq("code_id", data.id);
    if (requestCountErr)
      throw dbError(requestCountErr, "Could not load leave requests.");

    if ((entryCount ?? 0) > 0 || (requestCount ?? 0) > 0) {
      throw new Error(
        "Cannot delete an attendance code that has active attendance entries or leave requests. Archive it instead.",
      );
    }

    // Delete associated approval chains first
    const { data: chains, error: chainsErr } = await db
      .from("approval_chains")
      .select("id")
      .eq("code_id", data.id);
    if (chainsErr) throw dbError(chainsErr, "Could not load approval chains.");

    if (chains && chains.length > 0) {
      const chainIds = chains.map((c) => c.id);
      const { error: stagesDeleteErr } = await db
        .from("approval_chain_stages")
        .delete()
        .in("chain_id", chainIds);
      if (stagesDeleteErr)
        throw dbError(stagesDeleteErr, "Could not delete approval chains.");
      const { error: chainsDeleteErr } = await db
        .from("approval_chains")
        .delete()
        .eq("code_id", data.id);
      if (chainsDeleteErr)
        throw dbError(chainsDeleteErr, "Could not delete approval chains.");
    }

    const { error: deleteError } = await db
      .from("attendance_codes")
      .delete()
      .eq("id", data.id);

    if (deleteError)
      throw dbError(deleteError, "Could not delete attendance codes.");

    const { recordCriticalAudit } = await import("@/lib/audit-events.server");
    await recordCriticalAudit(db, {
      actorUserId: userId,
      action: "delete_attendance_code",
      entityType: "attendance_codes",
      entityId: data.id,
      metadata: { codeId: data.id },
    });

    return { ok: true as const };
  });

export const toggleArchiveAttendanceCode = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { id: string }) => {
    if (!input?.id) throw new Error("Missing code ID.");
    return { id: String(input.id) };
  })
  .handler(async ({ data, context }) => {
    await requirePermission(
      context.supabase,
      "policies.manage",
      "Only HR / Admin can manage attendance codes.",
    );
    const db = await admin();
    const userId = context.userId;

    const { data: existing, error: loadError } = await db
      .from("attendance_codes")
      .select("id, archived, short_code")
      .eq("id", data.id)
      .maybeSingle();

    if (loadError) throw dbError(loadError, "Could not load attendance codes.");
    if (!existing) throw new Error("Attendance code not found.");

    const nextArchived = !existing.archived;
    const { error: updateError } = await db
      .from("attendance_codes")
      .update({ archived: nextArchived })
      .eq("id", data.id);

    if (updateError)
      throw dbError(updateError, "Could not update attendance codes.");

    const { recordCriticalAudit } = await import("@/lib/audit-events.server");
    await recordCriticalAudit(db, {
      actorUserId: userId,
      action: "toggle_archive_attendance_code",
      entityType: "attendance_codes",
      entityId: data.id,
      metadata: { codeId: data.id, archived: nextArchived },
    });

    return { ok: true as const, archived: nextArchived };
  });
