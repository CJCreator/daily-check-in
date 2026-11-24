import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requirePermission } from "@/lib/authz.server";
import {
  ASSET_CATEGORIES,
  ASSET_STATUSES,
  parseRecoveredValue,
  type AssetStatus,
} from "@/lib/assets";
import { dbError } from "@/lib/user-message";

type AdminClient = Awaited<
  typeof import("@/integrations/supabase/client.server")
>["supabaseAdmin"];

async function admin(): Promise<AdminClient> {
  const mod = await import("@/integrations/supabase/client.server");
  return mod.supabaseAdmin;
}

const NOT_ALLOWED = "Only HR / Admin can manage company assets.";
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function text(v: unknown, max = 500): string | null {
  const s = typeof v === "string" ? v.trim() : "";
  return s ? s.slice(0, max) : null;
}

function isoOrNull(v: unknown, label: string): string | null {
  if (v == null || v === "") return null;
  if (typeof v !== "string" || !ISO_DATE.test(v))
    throw new Error(`${label} must be a date.`);
  return v;
}

async function audit(
  db: AdminClient,
  actorUserId: string,
  action: string,
  entityId: string,
  metadata: Record<string, unknown>,
) {
  const { recordAuditLog } = await import("@/lib/security");
  await recordAuditLog(
    db,
    { actorUserId, action, entityType: "assets", entityId, metadata },
    { critical: true },
  );
}

export type AssetRow = {
  id: string;
  tag: string;
  name: string;
  category: string;
  serial_number: string | null;
  purchase_date: string | null;
  status: AssetStatus;
  holder: {
    assignment_id: string;
    employee_id: string;
    employee_name: string;
    assigned_on: string;
  } | null;
};

export type AssignmentRow = {
  id: string;
  asset_id: string;
  asset_name: string;
  asset_tag: string;
  employee_id: string;
  employee_name: string;
  assigned_on: string;
  returned_on: string | null;
  returned_condition: string | null;
  recovered_value: number | null;
  recovered_on: string | null;
  notes: string | null;
};

/** HR register: every asset with its current holder. Read through the caller's own RLS. */
export const listAssets = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<AssetRow[]> => {
    await requirePermission(context.supabase, "assets.manage", NOT_ALLOWED);
    const { data: assets, error } = await context.supabase
      .from("assets")
      .select("id, tag, name, category, serial_number, purchase_date, status")
      .order("tag", { ascending: true });
    if (error) throw dbError(error, "Could not load assets.");
    const { data: open, error: oErr } = await context.supabase
      .from("asset_assignments")
      .select("id, asset_id, employee_id, assigned_on, employees(name)")
      .is("returned_on", null)
      .is("recovered_on", null);
    if (oErr) throw dbError(oErr, "Could not load asset assignments.");
    const holders = new Map<string, AssetRow["holder"]>();
    for (const a of open ?? []) {
      holders.set(a.asset_id, {
        assignment_id: a.id,
        employee_id: a.employee_id,
        employee_name:
          (a.employees as unknown as { name: string } | null)?.name ?? "",
        assigned_on: a.assigned_on,
      });
    }
    return (assets ?? []).map((a) => ({
      ...a,
      status: a.status as AssetStatus,
      holder: holders.get(a.id) ?? null,
    }));
  });

/** HR: assignment history for one asset. */
export const listAssetHistory = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input: { asset_id: string }) => ({
    asset_id: String(input?.asset_id ?? ""),
  }))
  .handler(async ({ data, context }): Promise<AssignmentRow[]> => {
    await requirePermission(context.supabase, "assets.manage", NOT_ALLOWED);
    return fetchAssignments(context.supabase, { asset_id: data.asset_id });
  });

/** The signed-in employee's own assignments (RLS limits this to their own rows). */
export const getMyAssets = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<AssignmentRow[]> => {
    const { data: me, error } = await context.supabase.rpc(
      "current_employee_id",
    );
    if (error) throw dbError(error, "Could not process asset assignments.");
    if (!me) return [];
    return fetchAssignments(context.supabase, { employee_id: String(me) });
  });

async function fetchAssignments(
  supabase: Parameters<typeof requirePermission>[0],
  filter: { asset_id?: string; employee_id?: string },
): Promise<AssignmentRow[]> {
  let q = supabase
    .from("asset_assignments")
    .select(
      "id, asset_id, employee_id, assigned_on, returned_on, returned_condition, recovered_value, recovered_on, notes, assets(name, tag), employees(name)",
    )
    .order("assigned_on", { ascending: false });
  if (filter.asset_id) q = q.eq("asset_id", filter.asset_id);
  if (filter.employee_id) q = q.eq("employee_id", filter.employee_id);
  const { data, error } = await q;
  if (error) throw dbError(error, "Could not load asset assignments.");
  return (data ?? []).map((a) => {
    const asset = a.assets as unknown as { name: string; tag: string } | null;
    const emp = a.employees as unknown as { name: string } | null;
    return {
      id: a.id,
      asset_id: a.asset_id,
      asset_name: asset?.name ?? "",
      asset_tag: asset?.tag ?? "",
      employee_id: a.employee_id,
      employee_name: emp?.name ?? "",
      assigned_on: a.assigned_on,
      returned_on: a.returned_on,
      returned_condition: a.returned_condition,
      recovered_value:
        a.recovered_value == null ? null : Number(a.recovered_value),
      recovered_on: a.recovered_on,
      notes: a.notes,
    };
  });
}

export const createAsset = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    (input: {
      tag: string;
      name: string;
      category?: string;
      serial_number?: string | null;
      purchase_date?: string | null;
    }) => {
      const tag = text(input?.tag, 60);
      const name = text(input?.name, 120);
      if (!tag) throw new Error("Asset tag is required.");
      if (!name) throw new Error("Asset name is required.");
      const category = (ASSET_CATEGORIES as readonly string[]).includes(
        input.category ?? "",
      )
        ? (input.category as string)
        : "other";
      return {
        tag,
        name,
        category,
        serial_number: text(input.serial_number, 120),
        purchase_date: isoOrNull(input.purchase_date, "Purchase date"),
      };
    },
  )
  .handler(async ({ data, context }) => {
    await requirePermission(context.supabase, "assets.manage", NOT_ALLOWED);
    const db = await admin();
    const { data: row, error } = await db
      .from("assets")
      .insert(data)
      .select("id")
      .single();
    if (error) {
      if (error.code === "23505")
        throw new Error("An asset with this tag already exists.");
      throw dbError(error, "Could not load assets.");
    }
    await audit(db, context.userId, "asset_created", row.id, { ...data });
    return { ok: true as const, id: row.id };
  });

/** Set available, lost or retired by hand. Assigned and returned go through assign and return. */
export const setAssetStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { asset_id: string; status: AssetStatus }) => {
    if (!input?.asset_id) throw new Error("Asset is required.");
    if (
      !(ASSET_STATUSES as readonly string[]).includes(input.status) ||
      input.status === "assigned"
    )
      throw new Error("Choose available, lost or retired.");
    return { asset_id: String(input.asset_id), status: input.status };
  })
  .handler(async ({ data, context }) => {
    await requirePermission(context.supabase, "assets.manage", NOT_ALLOWED);
    const db = await admin();
    const { error } = await db
      .from("assets")
      .update({ status: data.status })
      .eq("id", data.asset_id);
    if (error) throw dbError(error, "Could not update assets.");
    await audit(db, context.userId, "asset_status_set", data.asset_id, {
      status: data.status,
    });
    return { ok: true as const };
  });

export const assignAsset = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    (input: {
      asset_id: string;
      employee_id: string;
      assigned_on?: string | null;
      notes?: string | null;
    }) => {
      if (!input?.asset_id) throw new Error("Asset is required.");
      if (!input?.employee_id) throw new Error("Employee is required.");
      return {
        asset_id: String(input.asset_id),
        employee_id: String(input.employee_id),
        assigned_on: isoOrNull(input.assigned_on, "Assigned on"),
        notes: text(input.notes),
      };
    },
  )
  .handler(async ({ data, context }) => {
    await requirePermission(context.supabase, "assets.manage", NOT_ALLOWED);
    const db = await admin();
    const { getTodayInIst } = await import("@/lib/timezone");
    const { data: row, error } = await db
      .from("asset_assignments")
      .insert({
        asset_id: data.asset_id,
        employee_id: data.employee_id,
        assigned_on: data.assigned_on ?? getTodayInIst(),
        assigned_by: context.userId,
        notes: data.notes,
      })
      .select("id")
      .single();
    if (error) throw dbError(error, "Could not load asset assignments.");
    await audit(db, context.userId, "asset_assigned", data.asset_id, {
      assignmentId: row.id,
      employeeId: data.employee_id,
    });
    return { ok: true as const, id: row.id };
  });

export const returnAsset = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    (input: {
      assignment_id: string;
      returned_on?: string | null;
      returned_condition?: string | null;
    }) => {
      if (!input?.assignment_id) throw new Error("Assignment is required.");
      return {
        assignment_id: String(input.assignment_id),
        returned_on: isoOrNull(input.returned_on, "Returned on"),
        returned_condition: text(input.returned_condition),
      };
    },
  )
  .handler(async ({ data, context }) => {
    await requirePermission(context.supabase, "assets.manage", NOT_ALLOWED);
    const db = await admin();
    const { getTodayInIst } = await import("@/lib/timezone");
    const { data: row, error } = await db
      .from("asset_assignments")
      .update({
        returned_on: data.returned_on ?? getTodayInIst(),
        returned_condition: data.returned_condition,
      })
      .eq("id", data.assignment_id)
      .select("asset_id, employee_id")
      .single();
    if (error) throw dbError(error, "Could not load asset assignments.");
    await audit(db, context.userId, "asset_returned", row.asset_id, {
      assignmentId: data.assignment_id,
      employeeId: row.employee_id,
      condition: data.returned_condition,
    });
    return { ok: true as const };
  });

/** An unreturned asset recorded as recovered or written off, with an amount (0 allowed). */
export const recoverAsset = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    (input: {
      assignment_id: string;
      recovered_value: number | string;
      notes?: string | null;
    }) => {
      if (!input?.assignment_id) throw new Error("Assignment is required.");
      return {
        assignment_id: String(input.assignment_id),
        recovered_value: parseRecoveredValue(input.recovered_value),
        notes: text(input.notes),
      };
    },
  )
  .handler(async ({ data, context }) => {
    await requirePermission(context.supabase, "assets.manage", NOT_ALLOWED);
    const db = await admin();
    const { getTodayInIst } = await import("@/lib/timezone");
    const { data: row, error } = await db
      .from("asset_assignments")
      .update({
        recovered_value: data.recovered_value,
        recovered_on: getTodayInIst(),
        ...(data.notes ? { notes: data.notes } : {}),
      })
      .eq("id", data.assignment_id)
      .select("asset_id, employee_id")
      .single();
    if (error) throw dbError(error, "Could not load asset assignments.");
    await audit(db, context.userId, "asset_recovered", row.asset_id, {
      assignmentId: data.assignment_id,
      employeeId: row.employee_id,
      recoveredValue: data.recovered_value,
    });
    return { ok: true as const };
  });
