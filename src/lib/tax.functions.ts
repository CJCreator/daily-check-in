import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { hasOrgPermission, requireOrgPermission } from "@/lib/authz.server";
import {
  DEFAULT_DECLARATION,
  financialYearOf,
  isFinancialYear,
  normalizeDeclaration,
  type DeclarationFields,
} from "@/lib/tax-declarations";

type AdminClient = Awaited<
  typeof import("@/integrations/supabase/client.server")
>["supabaseAdmin"];

async function admin(): Promise<AdminClient> {
  const mod = await import("@/integrations/supabase/client.server");
  return mod.supabaseAdmin;
}

export type TaxDeclarationView = {
  employeeId: string;
  employeeName: string;
  financialYear: string;
  /** True when the viewer is HR looking at someone else's declaration. */
  readOnly: boolean;
  /** False when the employee has not filed one for the year. */
  filed: boolean;
  status: string | null;
  updatedAt: string | null;
  declaration: DeclarationFields;
};

function rowToDeclaration(row: any): DeclarationFields {
  return {
    ...DEFAULT_DECLARATION,
    regime: row.regime === "old" ? "old" : "new",
    section_80c: Number(row.section_80c ?? 0),
    section_80d: Number(row.section_80d ?? 0),
    section_80ccd_1b: Number(row.section_80ccd_1b ?? 0),
    section_80e: Number(row.section_80e ?? 0),
    section_80g: Number(row.section_80g ?? 0),
    section_80tta: Number(row.section_80tta ?? 0),
    section_24b: Number(row.section_24b ?? 0),
    annual_rent_paid: Number(row.annual_rent_paid ?? 0),
    landlord_pan: row.landlord_pan ?? null,
    metro_city: Boolean(row.metro_city),
    other_exemptions: Number(row.other_exemptions ?? 0),
  };
}

async function myEmployee(
  supabase: any,
  userId: string,
): Promise<{ id: string; name: string }> {
  const { data } = await supabase
    .from("employees")
    .select("id, name")
    .eq("user_id", userId)
    .maybeSingle();
  if (!data) throw new Error("No employee profile is linked to your account.");
  return data as { id: string; name: string };
}

function validateYear(input: unknown): string {
  const fy = (input as { financialYear?: unknown } | null)?.financialYear;
  if (!isFinancialYear(fy)) throw new Error("Choose a valid financial year.");
  return fy;
}

/**
 * An employee's own declaration, or, for HR (company-wide salary.view), any employee's, read only.
 * Passing someone else's id without that permission is refused.
 */
export const getTaxDeclaration = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    (input: { financialYear: string; employeeId?: string | null }) => ({
      financialYear: validateYear(input),
      employeeId: input?.employeeId ? String(input.employeeId) : null,
    }),
  )
  .handler(async ({ data, context }): Promise<TaxDeclarationView> => {
    const me = await myEmployee(context.supabase, context.userId);
    const targetId = data.employeeId ?? me.id;
    const isSelf = targetId === me.id;
    if (!isSelf) {
      await requireOrgPermission(
        context.supabase,
        "salary.view",
        "Only HR can view another employee's tax declaration.",
      );
    }
    const db = await admin();
    const [{ data: employee }, { data: row }] = await Promise.all([
      db.from("employees").select("id, name").eq("id", targetId).maybeSingle(),
      db
        .from("employee_tax_declarations")
        .select("*")
        .eq("employee_id", targetId)
        .eq("financial_year", data.financialYear)
        .maybeSingle(),
    ]);
    if (!employee) throw new Error("Employee not found.");

    if (!isSelf) {
      const { recordAuditLog } = await import("@/lib/security");
      await recordAuditLog(db, {
        actorUserId: context.userId,
        action: "read_employee_tax_declaration",
        entityType: "employee_tax_declarations",
        entityId: (row as any)?.id ?? null,
        metadata: { employeeId: targetId, financialYear: data.financialYear },
      });
    }
    return {
      employeeId: targetId,
      employeeName: employee.name as string,
      financialYear: data.financialYear,
      readOnly: !isSelf,
      filed: Boolean(row),
      status: (row as any)?.status ?? null,
      updatedAt: (row as any)?.updated_at ?? null,
      declaration: row ? rowToDeclaration(row) : { ...DEFAULT_DECLARATION },
    };
  });

/** Employees save only their own declaration. HR cannot write one on someone's behalf. */
export const saveTaxDeclaration = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { financialYear: string; declaration: unknown }) => ({
    financialYear: validateYear(input),
    declaration: normalizeDeclaration(input?.declaration),
  }))
  .handler(async ({ data, context }) => {
    const me = await myEmployee(context.supabase, context.userId);
    const { getTodayInIst } = await import("@/lib/timezone");
    const current = financialYearOf(getTodayInIst());
    const next = financialYearOf(`${Number(current.slice(0, 4)) + 1}-04-01`);
    if (data.financialYear !== current && data.financialYear !== next)
      throw new Error(
        `You can declare for ${current} or ${next}. Other years are closed.`,
      );

    const db = await admin();
    const d = data.declaration;
    const { error } = await db.from("employee_tax_declarations").upsert(
      {
        employee_id: me.id,
        financial_year: data.financialYear,
        regime: d.regime,
        section_80c: d.section_80c,
        section_80d: d.section_80d,
        section_80ccd_1b: d.section_80ccd_1b,
        section_80e: d.section_80e,
        section_80g: d.section_80g,
        section_80tta: d.section_80tta,
        section_24b: d.section_24b,
        annual_rent_paid: d.annual_rent_paid,
        landlord_pan: d.landlord_pan,
        metro_city: d.metro_city,
        other_exemptions: d.other_exemptions,
        status: "submitted",
        verified_by: null,
        verified_at: null,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "employee_id,financial_year" },
    );
    if (error) throw new Error(error.message);

    const { recordAuditLog } = await import("@/lib/security");
    await recordAuditLog(
      db,
      {
        actorUserId: context.userId,
        action: "save_tax_declaration",
        entityType: "employee_tax_declarations",
        entityId: me.id,
        metadata: {
          employeeId: me.id,
          financialYear: data.financialYear,
          regime: d.regime,
        },
      },
      { critical: true },
    );
    return { ok: true as const };
  });

/**
 * Form 16 as a PDF for a financial year with published payslips. The owner downloads their own,
 * inside the same alumni window as payslips; HR (company-wide salary.view) downloads anyone's and
 * that read is audited.
 */
export const downloadForm16 = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    (input: { financialYear: string; employeeId?: string | null }) => ({
      financialYear: validateYear(input),
      employeeId: input?.employeeId ? String(input.employeeId) : null,
    }),
  )
  .handler(async ({ data, context }) => {
    const db = await admin();
    const { data: me } = await db
      .from("employees")
      .select(
        "id, offboarding_status, alumni_access_until, last_working_day, exit_date",
      )
      .eq("user_id", context.userId)
      .maybeSingle();
    const isHr = await hasOrgPermission(context.supabase, "salary.view");
    const targetId = data.employeeId ?? me?.id ?? null;
    if (!targetId)
      throw new Error("No employee profile is linked to your account.");
    const isOwner = Boolean(me?.id && me.id === targetId);
    if (!isOwner && !isHr) throw new Error("You can't open this Form 16.");

    if (!isHr && isOwner && me) {
      const { isArchivedStatus, DEFAULT_FNF_SETTINGS } =
        await import("@/lib/fnf");
      const { isOwnerPayslipWindowOpen } =
        await import("@/lib/payroll.functions");
      let allowedDays = DEFAULT_FNF_SETTINGS.alumni_portal_days;
      if (isArchivedStatus(me.offboarding_status)) {
        const { data: settings, error } = await db
          .from("fnf_settings")
          .select("alumni_portal_days")
          .eq("id", 1)
          .maybeSingle();
        if (error) throw new Error("You can't open this Form 16.");
        allowedDays = settings?.alumni_portal_days ?? allowedDays;
      }
      if (!isOwnerPayslipWindowOpen(me, allowedDays))
        throw new Error("You can't open this Form 16.");
    }

    const { renderForm16 } = await import("@/lib/form16.server");
    const { bytes, employeeName } = await renderForm16(
      db,
      targetId,
      data.financialYear,
    );

    if (!isOwner) {
      const { recordAuditLog } = await import("@/lib/security");
      await recordAuditLog(db, {
        actorUserId: context.userId,
        action: "read_employee_form16",
        entityType: "employee_tax_declarations",
        entityId: targetId,
        metadata: { employeeId: targetId, financialYear: data.financialYear },
      });
    }

    let binary = "";
    for (let i = 0; i < bytes.length; i += 0x8000)
      binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return {
      fileName: `Form16-${data.financialYear}-${employeeName.replace(/[^A-Za-z0-9]+/g, "_")}.pdf`,
      base64: btoa(binary),
    };
  });
