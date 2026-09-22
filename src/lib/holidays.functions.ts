import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { getCurrentYearInIst } from "@/lib/timezone";
import { z } from "zod";
import { fields, parseInput } from "@/lib/validation";
import type { Role } from "@/lib/roles";

type AdminClient = Awaited<
  typeof import("@/integrations/supabase/client.server")
>["supabaseAdmin"];

async function admin(): Promise<AdminClient> {
  const mod = await import("@/integrations/supabase/client.server");
  return mod.supabaseAdmin;
}

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";

async function assertHrAdmin(
  supabase: SupabaseClient<Database>,
  userId: string,
) {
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
  .validator((input?: { year?: number }) => {
    const { year } = parseInput(
      z.object({ year: z.number().int().min(1970).max(2200).optional() }),
    )(input ?? {});
    return { year: year ?? getCurrentYearInIst() };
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

export async function assertHolidayNotInLockedPayroll(
  db: AdminClient,
  date: string,
) {
  const { data: runs } = await db
    .from("payroll_runs")
    .select("id, period_start, period_end, status")
    .lte("period_start", date)
    .gte("period_end", date)
    .in("status", ["finalized", "published"])
    .limit(1);

  const lockedRun = runs?.[0];
  if (lockedRun) {
    throw new Error(
      `Cannot modify holiday on ${date}: falls in a locked or finalized payroll period (${lockedRun.period_start} to ${lockedRun.period_end}).`,
    );
  }
}

/* ------------------------------------------------------------- save holiday */

export const saveCompanyHoliday = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    parseInput(
      z.object({
        id: z.string().min(1).optional(),
        holiday_date: fields.isoDate("Holiday date"),
        name: fields.requiredText("Holiday name"),
        is_optional: z.coerce.boolean().optional().default(false),
      }),
    ),
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    await assertHrAdmin(supabase, userId);
    const db = await admin();

    if (data.id) {
      const { data: existing } = await db
        .from("company_holidays")
        .select("date")
        .eq("id", data.id)
        .maybeSingle();
      if (existing) {
        await assertHolidayNotInLockedPayroll(db, existing.date);
      }
    }
    await assertHolidayNotInLockedPayroll(db, data.holiday_date);

    const year = Number(data.holiday_date.slice(0, 4));
    const payload = {
      date: data.holiday_date,
      name: data.name,
      is_optional: data.is_optional,
      year,
    };

    if (data.id) {
      const { error } = await db
        .from("company_holidays")
        .update(payload)
        .eq("id", data.id);
      if (error) throw new Error(error.message);
    } else {
      const { error } = await db
        .from("company_holidays")
        .upsert(payload, { onConflict: "date" });
      if (error) throw new Error(error.message);
    }

    return { ok: true as const };
  });

/* ----------------------------------------------------------- delete holiday */

export const deleteCompanyHoliday = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(parseInput(z.object({ id: fields.id("Holiday ID") })))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    await assertHrAdmin(supabase, userId);
    const db = await admin();

    const { data: existing } = await db
      .from("company_holidays")
      .select("date")
      .eq("id", data.id)
      .maybeSingle();
    if (existing) {
      await assertHolidayNotInLockedPayroll(db, existing.date);
    }

    const { error } = await db
      .from("company_holidays")
      .delete()
      .eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true as const };
  });

/* ----------------------------------------------------- bulk import holidays */

export const bulkImportCompanyHolidays = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    parseInput(
      z.object({
        holidays: z
          .array(
            z.object({
              holiday_date: fields.isoDate("Holiday date"),
              name: fields.requiredText("Name"),
              is_optional: z.coerce.boolean().optional().default(false),
            }),
            { required_error: "No holidays provided for import." },
          )
          .min(1, "No holidays provided for import.")
          .transform((rows) =>
            rows.map((h) => ({
              ...h,
              year: Number(h.holiday_date.slice(0, 4)),
            })),
          ),
      }),
    ),
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    await assertHrAdmin(supabase, userId);
    const db = await admin();

    for (const h of data.holidays) {
      await assertHolidayNotInLockedPayroll(db, h.holiday_date);
    }

    const items = data.holidays.map((h) => ({
      date: h.holiday_date,
      name: h.name,
      is_optional: h.is_optional,
      year: h.year,
    }));

    const { error } = await db
      .from("company_holidays")
      .upsert(items, { onConflict: "date" });

    if (error) throw new Error(error.message);
    return { ok: true as const, count: data.holidays.length };
  });

/* ------------------------------------------------ claim optional holiday */

export const claimOptionalHoliday = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(parseInput(z.object({ holidayId: fields.id("Holiday ID") })))
  .handler(async ({ data, context }) => {
    const db = await admin();
    const { data: holiday } = await db
      .from("company_holidays")
      .select("*")
      .eq("id", data.holidayId)
      .maybeSingle();

    if (!holiday) throw new Error("Holiday not found.");
    if (!holiday.is_optional) {
      throw new Error(
        "This holiday is mandatory and cannot be claimed as an optional holiday.",
      );
    }

    const { data: employee } = await db
      .from("employees")
      .select("*")
      .eq("user_id", context.userId)
      .maybeSingle();

    if (!employee) throw new Error("Employee record not found.");

    await assertHolidayNotInLockedPayroll(db, holiday.date);

    // Check optional holiday quota for the year (default 2)
    const { data: optHolidays } = await db
      .from("company_holidays")
      .select("date")
      .eq("year", holiday.year)
      .eq("is_optional", true);

    const optDates = (optHolidays ?? []).map((h) => h.date as string);

    const { data: existingEntries } = await db
      .from("attendance_entries")
      .select("date, approval_state")
      .eq("employee_id", employee.id)
      .in("date", optDates);

    const alreadyClaimedThis = (existingEntries ?? []).some(
      (e) => e.date === holiday.date && e.approval_state !== "rejected",
    );
    if (alreadyClaimedThis) {
      throw new Error("You have already claimed this optional holiday.");
    }

    const activeClaims = (existingEntries ?? []).filter(
      (e) => e.approval_state !== "rejected",
    );
    if (activeClaims.length >= 2) {
      throw new Error(
        `Annual quota of 2 optional holidays reached for ${holiday.year}.`,
      );
    }

    // Determine attendance code (PH preferred, or CL, or first code)
    const { data: codes } = await db
      .from("attendance_codes")
      .select("*")
      .eq("archived", false);
    const code =
      (codes ?? []).find((c: any) => c.short_code === "PH") ??
      (codes ?? []).find((c: any) => c.short_code === "CL") ??
      codes?.[0];
    if (!code) throw new Error("No attendance code available.");

    if (code.requires_approval) {
      const { submitLeaveRequestRangeCore } =
        await import("@/lib/approvals.functions");
      const res = await submitLeaveRequestRangeCore({
        startDate: holiday.date,
        endDate: holiday.date,
        codeId: code.id,
        note: `Optional Holiday: ${holiday.name}`,
        context,
      });
      return { ok: true as const, requestId: res.requestIds[0] };
    } else {
      const { error: attErr } = await db.from("attendance_entries").upsert(
        {
          employee_id: employee.id,
          date: holiday.date,
          code_id: code.id,
          note: `Optional Holiday: ${holiday.name}`,
          approval_state: "approved",
        },
        { onConflict: "employee_id,date" },
      );
      if (attErr) throw new Error(attErr.message);
      return { ok: true as const };
    }
  });

export const getMyOptionalHolidayClaims = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input?: { year?: number }) => {
    return { year: input?.year ?? getCurrentYearInIst() };
  })
  .handler(async ({ data, context }) => {
    const db = await admin();
    const { data: emp } = await db
      .from("employees")
      .select("id")
      .eq("user_id", context.userId)
      .maybeSingle();
    if (!emp) return { claimedDates: [] as string[], remainingQuota: 2 };

    const { data: optHolidays } = await db
      .from("company_holidays")
      .select("date")
      .eq("year", data.year)
      .eq("is_optional", true);

    const optDates = (optHolidays ?? []).map((h) => h.date as string);
    if (optDates.length === 0)
      return { claimedDates: [] as string[], remainingQuota: 2 };

    const { data: entries } = await db
      .from("attendance_entries")
      .select("date, approval_state")
      .eq("employee_id", emp.id)
      .in("date", optDates);

    const active = (entries ?? []).filter(
      (e) => e.approval_state !== "rejected",
    );
    const claimedDates = active.map((e) => e.date as string);
    const remainingQuota = Math.max(0, 2 - claimedDates.length);
    return { claimedDates, remainingQuota };
  });
