import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireOrgPermission } from "@/lib/authz.server";
import { parseInput } from "@/lib/validation";
import { normalizeLocationCode, validateLocationFields } from "@/lib/locations";
import { dbError } from "@/lib/user-message";

const DENIED = "Only people who can manage policies can change locations.";

type AdminClient = Awaited<
  typeof import("@/integrations/supabase/client.server")
>["supabaseAdmin"];

async function admin(): Promise<AdminClient> {
  const mod = await import("@/integrations/supabase/client.server");
  return mod.supabaseAdmin;
}

function locationError(
  error: { code?: string; message?: string },
  fallback: string,
): Error {
  const message = error.message ?? "";
  if (/locations_code_uidx/.test(message))
    return new Error("Another location already uses that code.");
  if (/locations_name_uidx/.test(message))
    return new Error("Another location already has that name.");
  return dbError(error, fallback);
}

export const saveLocation = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    parseInput(
      z.object({
        id: z.string().uuid().optional(),
        name: z.string().max(200),
        code: z.string().max(40),
        city: z.string().trim().max(100).default(""),
        state: z.string().trim().max(100).default(""),
      }),
    ),
  )
  .handler(async ({ data, context }) => {
    await requireOrgPermission(context.supabase, "policies.manage", DENIED);
    const problem = validateLocationFields(data);
    if (problem) throw new Error(problem);
    const db = await admin();
    const row = {
      name: data.name.trim(),
      code: normalizeLocationCode(data.code),
      city: data.city,
      state: data.state,
    };
    let id = data.id;
    if (id) {
      const { error } = await db
        .from("locations")
        .update({ ...row, updated_at: new Date().toISOString() })
        .eq("id", id);
      if (error) throw locationError(error, "Could not update location.");
    } else {
      const { data: created, error } = await db
        .from("locations")
        .insert(row)
        .select("id")
        .single();
      if (error) throw locationError(error, "Could not create location.");
      id = created.id as string;
    }
    const { recordAuditLog } = await import("@/lib/security");
    await recordAuditLog(
      db,
      {
        actorUserId: context.userId,
        action: data.id ? "update_location" : "create_location",
        entityType: "location",
        entityId: id ?? null,
        metadata: row,
      },
      { critical: true },
    );
    return { ok: true as const, id: id as string };
  });

export const setLocationActive = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    parseInput(z.object({ id: z.string().uuid(), active: z.boolean() })),
  )
  .handler(async ({ data, context }) => {
    await requireOrgPermission(context.supabase, "policies.manage", DENIED);
    const db = await admin();
    if (!data.active) {
      // The database trigger enforces this too; checking first gives a clear message.
      const { count, error: countErr } = await db
        .from("employees")
        .select("id", { count: "exact", head: true })
        .eq("location_id", data.id)
        .eq("active", true);
      if (countErr) throw dbError(countErr, "Could not load employee details.");
      if ((count ?? 0) > 0) {
        throw new Error(
          `${count} active employee(s) are assigned to this location. Move them to another location before deactivating it.`,
        );
      }
    }
    const { error } = await db
      .from("locations")
      .update({ active: data.active, updated_at: new Date().toISOString() })
      .eq("id", data.id);
    if (error) throw dbError(error, "Could not update locations.");
    const { recordAuditLog } = await import("@/lib/security");
    await recordAuditLog(
      db,
      {
        actorUserId: context.userId,
        action: data.active ? "activate_location" : "deactivate_location",
        entityType: "location",
        entityId: data.id,
        metadata: { active: data.active },
      },
      { critical: true },
    );
    return { ok: true as const };
  });

export const getLocationHeadcounts = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await requireOrgPermission(context.supabase, "policies.manage", DENIED);
    const db = await admin();
    const { data, error: dataErr } = await db
      .from("employees")
      .select("location_id")
      .eq("active", true);
    if (dataErr) throw dbError(dataErr, "Could not load employee details.");
    const counts: Record<string, number> = {};
    for (const r of (data ?? []) as { location_id: string }[]) {
      counts[r.location_id] = (counts[r.location_id] ?? 0) + 1;
    }
    return counts;
  });
