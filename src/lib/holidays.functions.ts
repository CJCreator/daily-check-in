import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { getCurrentYearInIst } from "@/lib/timezone";
import type { Role } from "@/lib/roles";

type AdminClient = Awaited<typeof import("@/integrations/supabase/client.server")>["supabaseAdmin"];

async function admin(): Promise<AdminClient> {
  const mod = await import("@/integrations/supabase/client.server");
  return mod.supabaseAdmin;
}

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";

async function assertHrAdmin(supabase: SupabaseClient<Database>, userId: string) {
  const { data: roleRows, error } = await supabase
    .from("user_roles")
    .select("role")
    .eq("user_id", userId);
  if (error) throw new Error(error.message);
  const roles = ((roleRows ?? []) as { role: Role }[]).map((r) => r.role);
  if (!roles.includes("hr_admin")) {
    throw new Error("Only HR Admins can perform this action.");
  }
}

export type CompanyHoliday = {
  id: string;
  date: string;
  holiday_date: string;
  name: string;
  is_optional: boolean;
  year: number;
  created_at: string;
};

/* ------------------------------------------------------------- list holidays */

export const listCompanyHolidays = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input?: { year?: number }) => {
    return { year: input?.year ?? getCurrentYearInIst() };
  })
  .handler(async ({ data }) => {
    const db = await admin();
    const { data: rows, error } = await db
      .from("company_holidays")
      .select("*")
      .eq("year", data.year)
      .order("date", { ascending: true });

    if (error) throw new Error(error.message);
    return (rows ?? []).map((r) => ({
      id: r.id,
      date: r.date,
      holiday_date: r.date,
      name: r.name,
      is_optional: r.is_optional,
      year: r.year,
      created_at: r.created_at,
    })) as CompanyHoliday[];
  });

/* ------------------------------------------------------------- save holiday */

export const saveCompanyHoliday = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    (input: { id?: string; holiday_date: string; name: string; is_optional?: boolean }) => {
      const name = String(input?.name ?? "").trim();
      if (!name) throw new Error("Holiday name is required.");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(input?.holiday_date ?? ""))) {
        throw new Error("Valid holiday date required (YYYY-MM-DD).");
      }
      return {
        id: input.id ? String(input.id) : undefined,
        holiday_date: input.holiday_date,
        name,
        is_optional: Boolean(input.is_optional),
      };
    },
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    await assertHrAdmin(supabase, userId);
    const db = await admin();

    const year = Number(data.holiday_date.slice(0, 4));
    const payload = {
      date: data.holiday_date,
      name: data.name,
      is_optional: data.is_optional,
      year,
    };

    if (data.id) {
      const { error } = await db.from("company_holidays").update(payload).eq("id", data.id);
      if (error) throw new Error(error.message);
    } else {
      const { error } = await db.from("company_holidays").upsert(payload, { onConflict: "date" });
      if (error) throw new Error(error.message);
    }

    return { ok: true as const };
  });

/* ----------------------------------------------------------- delete holiday */

export const deleteCompanyHoliday = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { id: string }) => {
    if (!input?.id) throw new Error("Holiday ID is required.");
    return { id: String(input.id) };
  })
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    await assertHrAdmin(supabase, userId);
    const db = await admin();

    const { error } = await db.from("company_holidays").delete().eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true as const };
  });

/* ----------------------------------------------------- bulk import holidays */

export const bulkImportCompanyHolidays = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    (input: { holidays: Array<{ holiday_date: string; name: string; is_optional?: boolean }> }) => {
      if (!Array.isArray(input?.holidays) || input.holidays.length === 0) {
        throw new Error("No holidays provided for import.");
      }
      const validated = input.holidays.map((h, idx) => {
        const name = String(h.name ?? "").trim();
        const date = String(h.holiday_date ?? "").trim();
        if (!name) throw new Error(`Row ${idx + 1}: Name is required.`);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
          throw new Error(`Row ${idx + 1}: Invalid date "${date}". Expected YYYY-MM-DD.`);
        }
        return {
          holiday_date: date,
          name,
          is_optional: Boolean(h.is_optional),
          year: Number(date.slice(0, 4)),
        };
      });
      return { holidays: validated };
    },
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    await assertHrAdmin(supabase, userId);
    const db = await admin();

    const items = data.holidays.map((h) => ({
      date: h.holiday_date,
      name: h.name,
      is_optional: h.is_optional,
      year: h.year,
    }));

    const { error } = await db.from("company_holidays").upsert(items, { onConflict: "date" });

    if (error) throw new Error(error.message);
    return { ok: true as const, count: data.holidays.length };
  });
