import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { getCurrentYearInIst } from "@/lib/timezone";
import { z } from "zod";
import { fields, parseInput } from "@/lib/validation";
import { requirePermission } from "@/lib/authz.server";
import { dbError } from "@/lib/user-message";
import type { Database } from "@/integrations/supabase/types";

type AdminClient = Awaited<
  typeof import("@/integrations/supabase/client.server")
>["supabaseAdmin"];

// Optional fallback client lets unit tests inject an in-memory DB.
async function admin(fallback?: AdminClient): Promise<AdminClient> {
  if (
    !process.env["SUPABASE_SERVICE_ROLE_KEY"] ||
    !process.env["SUPABASE_URL"]
  ) {
    if (fallback) return fallback;
  }
  try {
    const mod = await import("@/integrations/supabase/client.server");
    return mod.supabaseAdmin;
  } catch (err) {
    if (fallback) return fallback;
    throw err;
  }
}

export type CompanyHoliday = {
  id: string;
  date: string;
  holiday_date: string;
  name: string;
  is_optional: boolean;
  year: number;
  /** Null: the holiday applies to every location. */
  location_id: string | null;
  created_at: string;
};

// SRV-17: intentionally authenticated-only (not role-gated) for public calendar data.
// Response is mapped explicitly via toCompanyHolidayRow so new table columns are not
// exposed automatically; review the map before adding fields.
export async function fetchCompanyHolidays(
  db: AdminClient,
  year: number,
): Promise<CompanyHoliday[]> {
  const { data: rows, error } = await db
    .from("company_holidays")
    .select("*")
    .eq("year", year)
    .order("date", { ascending: true });

  if (error) throw dbError(error, "Could not load company holidays.");
  return (rows ?? []).map(toCompanyHolidayRow);
}

/** SRV-17: explicit response field map (exported for unit tests). */
type CompanyHolidayRow =
  Database["public"]["Tables"]["company_holidays"]["Row"];

function toCompanyHolidayRow(r: CompanyHolidayRow): CompanyHoliday {
  return {
    id: r.id,
    date: r.date,
    holiday_date: r.date,
    name: r.name,
    is_optional: r.is_optional,
    year: r.year,
    location_id: r.location_id ?? null,
    created_at: r.created_at,
  };
}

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
    return fetchCompanyHolidays(db, data.year);
  });

export async function assertHolidayNotInLockedPayroll(
  db: AdminClient,
  date: string,
) {
  const { data: runs, error: runsErr } = await db
    .from("payroll_runs")
    .select("id, period_start, period_end, status")
    .lte("period_start", date)
    .gte("period_end", date)
    .in("status", ["finalized", "published"])
    .limit(1);
  if (runsErr) throw dbError(runsErr, "Could not load payroll runs.");

  const lockedRun = runs?.[0];
  if (lockedRun) {
    throw new Error(
      `Cannot modify holiday on ${date}: falls in a locked or finalized payroll period (${lockedRun.period_start} to ${lockedRun.period_end}).`,
    );
  }
}

type ApprovedLeaveOnHoliday = {
  employeeName: string;
  date: string;
};

/** Read-only: lists approved leave on `date` for affected employees without modifying it. */
export async function findApprovedLeaveOnDate(
  db: AdminClient,
  date: string,
  locationId: string | null,
): Promise<ApprovedLeaveOnHoliday[]> {
  const { data: requests, error: requestsErr } = await db
    .from("leave_requests")
    .select("employee_id, date, status")
    .eq("date", date)
    .eq("status", "approved");
  if (requestsErr) throw dbError(requestsErr, "Could not load leave requests.");
  const rows = (requests ?? []) as Array<{ employee_id: string; date: string }>;
  if (rows.length === 0) return [];

  const ids = [...new Set(rows.map((r) => r.employee_id))];
  const { data: people, error: peopleErr } = await db
    .from("employees")
    .select("id, name, location_id")
    .in("id", ids);
  if (peopleErr) throw dbError(peopleErr, "Could not load employee details.");
  const byId = new Map<string, { name: string; location_id: string | null }>();
  for (const p of people ?? []) byId.set(p.id, p);

  const out: ApprovedLeaveOnHoliday[] = [];
  for (const r of rows) {
    const person = byId.get(r.employee_id);
    if (!person) continue;
    if (locationId && person.location_id !== locationId) continue;
    out.push({ employeeName: person.name, date: r.date });
  }
  return out.sort((a, b) => a.employeeName.localeCompare(b.employeeName));
}

/** The unique rule is one row per date for all locations plus one per date per location. */
async function assertLocationUsable(
  db: AdminClient,
  locationId: string | null,
) {
  if (!locationId) return;
  const { data, error: dataErr } = await db
    .from("locations")
    .select("id, active")
    .eq("id", locationId)
    .maybeSingle();
  if (dataErr) throw dbError(dataErr, "Could not load locations.");
  if (!data) throw new Error("Location not found.");
  if (!data.active) throw new Error("That location is inactive.");
}

type HolidayWrite = {
  date: string;
  name: string;
  is_optional: boolean;
  year: number;
  location_id: string | null;
};

async function upsertHoliday(db: AdminClient, row: HolidayWrite) {
  let q = db.from("company_holidays").select("id").eq("date", row.date);
  q = row.location_id
    ? q.eq("location_id", row.location_id)
    : q.is("location_id", null);
  const { data: existing, error: existingErr } = await q.maybeSingle();
  if (existingErr)
    throw dbError(existingErr, "Could not load company holidays.");
  const { error } = existing
    ? await db.from("company_holidays").update(row).eq("id", existing.id)
    : await db.from("company_holidays").insert(row);
  if (error) throw holidayError(error, "Could not save company holiday.");
}

function holidayError(
  error: { code?: string; message?: string },
  fallback: string,
): Error {
  if (
    /company_holidays_(all_locations|location)_date/.test(error.message ?? "")
  ) {
    return new Error(
      "A holiday already exists on that date for this location.",
    );
  }
  return dbError(error, fallback);
}

export const saveCompanyHoliday = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    parseInput(
      z.object({
        id: z.string().min(1).optional(),
        holiday_date: fields.isoDate("Holiday date"),
        name: fields.requiredText("Holiday name"),
        is_optional: z.coerce.boolean().optional().default(false),
        location_id: z.string().uuid().nullable().optional().default(null),
      }),
    ),
  )
  .handler(async ({ data, context }) => {
    const { supabase } = context;
    await requirePermission(
      supabase,
      "policies.manage",
      "Only HR Admins can perform this action.",
    );
    const db = await admin();
    await assertLocationUsable(db, data.location_id);

    if (data.id) {
      const { data: existing, error: existingErr } = await db
        .from("company_holidays")
        .select("date")
        .eq("id", data.id)
        .maybeSingle();
      if (existingErr)
        throw dbError(existingErr, "Could not load company holidays.");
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
      location_id: data.location_id,
    };

    if (data.id) {
      const { error } = await db
        .from("company_holidays")
        .update(payload)
        .eq("id", data.id);
      if (error) throw holidayError(error, "Could not save company holiday.");
    } else {
      await upsertHoliday(db, payload);
    }

    const { recordRoutineAudit } = await import("@/lib/audit-events.server");
    await recordRoutineAudit(db, {
      actorUserId: context.userId,
      action: "holiday_saved",
      entityType: "company_holidays",
      entityId: data.id ?? null,
      metadata: { ...payload },
    });

    // Approved leave on this date is intentionally not altered; return it for HR review.
    const leaveOnThatDate = data.is_optional
      ? []
      : await findApprovedLeaveOnDate(db, data.holiday_date, data.location_id);

    return { ok: true as const, leaveOnThatDate };
  });

export const deleteCompanyHoliday = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(parseInput(z.object({ id: fields.id("Holiday ID") })))
  .handler(async ({ data, context }) => {
    const { supabase } = context;
    await requirePermission(
      supabase,
      "policies.manage",
      "Only HR Admins can perform this action.",
    );
    const db = await admin();

    const { data: existing, error: existingErr } = await db
      .from("company_holidays")
      .select("date")
      .eq("id", data.id)
      .maybeSingle();
    if (existingErr)
      throw dbError(existingErr, "Could not load company holidays.");
    if (existing) {
      await assertHolidayNotInLockedPayroll(db, existing.date);
    }

    const { error } = await db
      .from("company_holidays")
      .delete()
      .eq("id", data.id);
    if (error) throw dbError(error, "Could not delete company holidays.");
    const { recordRoutineAudit } = await import("@/lib/audit-events.server");
    await recordRoutineAudit(db, {
      actorUserId: context.userId,
      action: "holiday_deleted",
      entityType: "company_holidays",
      entityId: data.id,
      metadata: { date: existing?.date ?? null },
    });
    return { ok: true as const };
  });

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
              location_id: z
                .string()
                .uuid()
                .nullable()
                .optional()
                .default(null),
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
    const { supabase } = context;
    await requirePermission(
      supabase,
      "policies.manage",
      "Only HR Admins can perform this action.",
    );
    const db = await admin();

    for (const h of data.holidays) {
      await assertHolidayNotInLockedPayroll(db, h.holiday_date);
    }
    for (const id of new Set(data.holidays.map((h) => h.location_id))) {
      await assertLocationUsable(db, id);
    }

    for (const h of data.holidays) {
      await upsertHoliday(db, {
        date: h.holiday_date,
        name: h.name,
        is_optional: h.is_optional,
        year: h.year,
        location_id: h.location_id,
      });
    }
    const { recordRoutineAudit } = await import("@/lib/audit-events.server");
    await recordRoutineAudit(db, {
      actorUserId: context.userId,
      action: "holidays_bulk_imported",
      entityType: "company_holidays",
      entityId: null,
      metadata: {
        count: data.holidays.length,
        dates: data.holidays.map((h) => h.holiday_date),
      },
    });
    return { ok: true as const, count: data.holidays.length };
  });

// Prefix distinguishes optional-holiday claims from plain attendance marks in quota checks.
const OPTIONAL_HOLIDAY_CLAIM_PREFIX = "Optional Holiday:";

// Strip leading "[tag] " markers (e.g. "[Past-dated] ") so past claims remain counted.
function isOptionalHolidayClaimNote(note: unknown): boolean {
  return (
    typeof note === "string" &&
    note
      .replace(/^(?:\[[^\]]*\]\s*)*/, "")
      .startsWith(OPTIONAL_HOLIDAY_CLAIM_PREFIX)
  );
}

/** SRV-17: reads only the quota column (exported for unit tests). */
export async function resolveOptionalHolidayQuota(
  db: AdminClient,
): Promise<number> {
  const { data, error: dataErr } = await db
    .from("company_profile")
    .select("optional_holiday_quota")
    .eq("id", 1)
    .maybeSingle();
  if (dataErr) throw dbError(dataErr, "Could not load company profile.");
  return data?.optional_holiday_quota != null
    ? Number(data.optional_holiday_quota)
    : 2;
}

export const OPTIONAL_HOLIDAY_CODE_KEY = "optional_holiday_leave_code_id";

export async function resolveOptionalHolidayCodeId(
  db: AdminClient,
): Promise<string | null> {
  const { data, error: dataErr } = await db
    .from("app_config")
    .select("value")
    .eq("key", OPTIONAL_HOLIDAY_CODE_KEY)
    .maybeSingle();
  if (dataErr) throw dbError(dataErr, "Could not load app settings.");
  const v = typeof data?.value === "string" ? data.value.trim() : "";
  return v || null;
}

export async function setOptionalHolidayCodeCore(
  db: AdminClient,
  codeId: string,
) {
  const { data: code, error: codeErr } = await db
    .from("attendance_codes")
    .select("id, archived, requires_approval")
    .eq("id", codeId)
    .maybeSingle();
  if (codeErr) throw dbError(codeErr, "Could not load attendance codes.");
  if (!code) throw new Error("That leave type was not found.");
  if (code.archived) throw new Error("That leave type is archived.");
  if (!code.requires_approval) {
    throw new Error(
      "Optional holiday claims need approval, so pick a leave type that requires approval.",
    );
  }
  const { error } = await db.from("app_config").upsert(
    {
      key: OPTIONAL_HOLIDAY_CODE_KEY,
      value: codeId,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "key" },
  );
  if (error)
    throw dbError(error, "Could not save the optional holiday leave type.");
}

export const getOptionalHolidayCode = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async () => {
    const db = await admin();
    return { codeId: await resolveOptionalHolidayCodeId(db) };
  });

export const setOptionalHolidayCode = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(parseInput(z.object({ codeId: fields.id("Leave type") })))
  .handler(async ({ data, context }) => {
    await requirePermission(
      context.supabase,
      "policies.manage",
      "Only HR Admins can perform this action.",
    );
    const db = await admin();
    await setOptionalHolidayCodeCore(db, data.codeId);
    return { ok: true as const };
  });

/**
 * SRV-17: intentionally NOT permission-gated (`company_profile` itself is HR-only).
 * Returns only `optional_holiday_quota`; do not expose other columns here.
 */
export const getOptionalHolidayQuota = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async () => {
    const db = await admin();
    return { quota: await resolveOptionalHolidayQuota(db) };
  });

// Exported core so unit tests bypass TanStack Start's AsyncLocalStorage request context.
export async function claimOptionalHolidayCore({
  holidayId,
  context,
}: {
  holidayId: string;
  context: { supabase: AdminClient; userId: string };
}) {
  const db = await admin(context.supabase);
  const { data: holiday, error: holidayErr } = await db
    .from("company_holidays")
    .select("*")
    .eq("id", holidayId)
    .maybeSingle();
  if (holidayErr) throw dbError(holidayErr, "Could not load company holidays.");

  if (!holiday) throw new Error("Holiday not found.");
  if (!holiday.is_optional) {
    throw new Error(
      "This holiday is mandatory and cannot be claimed as an optional holiday.",
    );
  }

  const { data: employee, error: employeeErr } = await db
    .from("employees")
    .select("*")
    .eq("user_id", context.userId)
    .maybeSingle();
  if (employeeErr)
    throw dbError(employeeErr, "Could not load employee details.");

  if (!employee) throw new Error("Employee record not found.");

  // The server refuses leave before the join date for normal requests; an
  // optional-holiday claim is leave too, so it gets the same check.
  const joinDate = employee.join_date
    ? String(employee.join_date).slice(0, 10)
    : null;
  if (joinDate && holiday.date < joinDate) {
    throw new Error(
      `You can't request leave before your join date (${joinDate}).`,
    );
  }

  // Optional holidays use only the leave type HR chose. Until HR has chosen
  // one, claims are refused (there is no quiet fallback to Casual Leave).
  const designatedCodeId = await resolveOptionalHolidayCodeId(db);
  if (!designatedCodeId) {
    throw new Error(
      "HR hasn't chosen which leave type optional holidays use yet, so this can't be claimed. Ask HR to pick one on the Holidays page.",
    );
  }

  // Location-specific holidays can only be claimed by employees at that location.
  if (holiday.location_id && holiday.location_id !== employee.location_id) {
    throw new Error("This holiday does not apply to your location.");
  }

  await assertHolidayNotInLockedPayroll(db, holiday.date);

  // Refuse past-dated claims in periods with an existing payslip (prevents retroactive LOP edits).
  const { getTodayInIst } = await import("@/lib/timezone");
  if (holiday.date < getTodayInIst()) {
    const { data: coveredPayslips, error: coveredPayslipsErr } = await db
      .from("payslips")
      .select("id")
      .eq("employee_id", employee.id)
      .lte("period_start", holiday.date)
      .gte("period_end", holiday.date)
      .limit(1);
    if (coveredPayslipsErr)
      throw dbError(coveredPayslipsErr, "Could not load payslips.");
    if (coveredPayslips && coveredPayslips.length > 0) {
      throw new Error(
        `Cannot claim ${holiday.date}: a payslip has already been generated for this period.`,
      );
    }
  }

  const quota = await resolveOptionalHolidayQuota(db);
  const { data: yearRequests, error: yearRequestsErr } = await db
    .from("leave_requests")
    .select("id, date, status, note")
    .eq("employee_id", employee.id)
    .gte("date", `${holiday.year}-01-01`)
    .lte("date", `${holiday.year}-12-31`);
  if (yearRequestsErr)
    throw dbError(yearRequestsErr, "Could not load leave requests.");
  const claims = (yearRequests ?? []).filter(
    (r) =>
      isOptionalHolidayClaimNote(r.note) &&
      r.status !== "rejected" &&
      r.status !== "withdrawn" &&
      r.status !== "cancelled",
  );

  if (claims.some((r) => r.date === holiday.date)) {
    throw new Error("You have already claimed this optional holiday.");
  }
  if (claims.length >= quota) {
    throw new Error(
      `Annual quota of ${quota} optional holiday(s) reached for ${holiday.year}.`,
    );
  }

  // Optional-holiday claims go through the normal approval chain, so the code must still need approval.
  const { data: code, error: codeErr } = await db
    .from("attendance_codes")
    .select("*")
    .eq("id", designatedCodeId)
    .maybeSingle();
  if (codeErr) throw dbError(codeErr, "Could not load attendance codes.");
  if (!code || code.archived || !code.requires_approval) {
    throw new Error(
      "The leave type HR chose for optional holidays is no longer available. Ask HR to pick another one on the Holidays page.",
    );
  }

  const { submitLeaveRequestRangeCore } =
    await import("@/lib/approvals.functions");
  const res = await submitLeaveRequestRangeCore({
    startDate: holiday.date,
    endDate: holiday.date,
    codeId: code.id,
    note: `${OPTIONAL_HOLIDAY_CLAIM_PREFIX} ${holiday.name}`,
    context,
  });
  return { ok: true as const, requestId: res.requestIds[0] };
}

export const claimOptionalHoliday = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(parseInput(z.object({ holidayId: fields.id("Holiday ID") })))
  .handler(async ({ data, context }) =>
    claimOptionalHolidayCore({ holidayId: data.holidayId, context }),
  );

export async function getMyOptionalHolidayClaimsCore({
  year,
  context,
}: {
  year: number;
  context: { supabase?: AdminClient; userId: string };
}) {
  const db = await admin(context.supabase);
  const quota = await resolveOptionalHolidayQuota(db);
  const { data: emp, error: empErr } = await db
    .from("employees")
    .select("id")
    .eq("user_id", context.userId)
    .maybeSingle();
  if (empErr) throw dbError(empErr, "Could not load employee details.");
  if (!emp) return { claimedDates: [] as string[], remainingQuota: quota };

  const { data: yearRequests, error: yearRequestsErr } = await db
    .from("leave_requests")
    .select("date, status, note")
    .eq("employee_id", emp.id)
    .gte("date", `${year}-01-01`)
    .lte("date", `${year}-12-31`);
  if (yearRequestsErr)
    throw dbError(yearRequestsErr, "Could not load leave requests.");

  const active = (yearRequests ?? []).filter(
    (r) =>
      isOptionalHolidayClaimNote(r.note) &&
      r.status !== "rejected" &&
      r.status !== "withdrawn" &&
      r.status !== "cancelled",
  );
  const claimedDates = active.map((r) => r.date);
  const remainingQuota = Math.max(0, quota - claimedDates.length);
  return { claimedDates, remainingQuota };
}

export const getMyOptionalHolidayClaims = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input?: { year?: number }) => {
    return { year: input?.year ?? getCurrentYearInIst() };
  })
  .handler(async ({ data, context }) =>
    getMyOptionalHolidayClaimsCore({ year: data.year, context }),
  );
