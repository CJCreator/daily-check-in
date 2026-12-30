import { createServerFn } from "@tanstack/react-start";

import type { Tables } from "@/integrations/supabase/types";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  hasOrgPermission,
  requireOrgPermission,
  type UserClient,
} from "@/lib/authz.server";
import {
  DEFAULT_DECLARATION,
  financialYearOf,
  isFinancialYear,
  normalizeDeclaration,
  proofSizeProblem,
  TAX_PROOF_MAX_BYTES,
  type DeclarationFields,
} from "@/lib/tax-declarations";
import type { TaxProofDocument } from "@/lib/tax";
import { fetchAll } from "@/lib/fetch-all";
import { dbError } from "@/lib/user-message";

type AdminClient = Awaited<
  typeof import("@/integrations/supabase/client.server")
>["supabaseAdmin"];

async function admin(): Promise<AdminClient> {
  const mod = await import("@/integrations/supabase/client.server");
  return mod.supabaseAdmin;
}

type TaxDeclarationView = {
  employeeId: string;
  employeeName: string;
  financialYear: string;
  readOnly: boolean;
  filed: boolean;
  status: string | null;
  locked: boolean;
  cutoff: string;
  updatedAt: string | null;
  declaration: DeclarationFields;
};

// Not in the generated types until update 0179 is applied. The column holds a metro tick changed
// after HR's check, so that `metro_city` stays the one pay uses.
type MetroRow = { metro_city?: boolean | null; metro_city_claimed?: unknown };
const claimedMetro = (row: MetroRow): boolean =>
  Boolean(row.metro_city_claimed ?? row.metro_city);

export function rowToDeclaration(
  row: Tables<"employee_tax_declarations">,
): DeclarationFields {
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
    metro_city: claimedMetro(row as MetroRow),
    metro_city_verified:
      (row.verification_status ?? "pending") === "pending"
        ? null
        : Boolean(row.metro_city),
    other_exemptions: Number(row.other_exemptions ?? 0),
    section_80c_verified: Number(row.section_80c_verified ?? 0),
    section_80d_verified: Number(row.section_80d_verified ?? 0),
    section_80ccd_1b_verified: Number(row.section_80ccd_1b_verified ?? 0),
    section_80e_verified: Number(row.section_80e_verified ?? 0),
    section_80g_verified: Number(row.section_80g_verified ?? 0),
    section_80tta_verified: Number(row.section_80tta_verified ?? 0),
    section_24b_verified: Number(row.section_24b_verified ?? 0),
    annual_rent_paid_verified: Number(row.annual_rent_paid_verified ?? 0),
    other_exemptions_verified: Number(row.other_exemptions_verified ?? 0),
    proof_documents:
      (row.proof_documents as unknown as TaxProofDocument[] | null) ?? [],
    verification_status:
      (row.verification_status as DeclarationFields["verification_status"]) ??
      "pending",
    // Not in the generated types until update 0179 is applied.
    verification_note:
      (row as { verification_note?: string | null }).verification_note ?? null,
    // HR's check stamps verified_at; only a later change by the employee clears it.
    changed_after_check:
      (row.verification_status ?? "pending") !== "pending" && !row.verified_at,
  };
}

async function myEmployee(
  supabase: UserClient,
  userId: string,
): Promise<{ id: string; name: string }> {
  const { data, error } = await supabase
    .from("employees")
    .select("id, name")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw dbError(error, "Could not load your employee profile.");
  if (!data) throw new Error("No employee profile is linked to your account.");
  return data as { id: string; name: string };
}

const DEFAULT_TAX_CUTOFF = "02-15";

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

function normalizeCutoff(cutoff: string | null | undefined): string {
  const value = String(cutoff ?? "").trim();
  const m = /^(\d{2})-(\d{2})$/.exec(value);
  if (!m) return DEFAULT_TAX_CUTOFF;
  const month = Number(m[1]);
  const day = Number(m[2]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return DEFAULT_TAX_CUTOFF;
  return value;
}

/**
 * Last day (IST) to change a year's regime, declarations or proofs: the company's tax verification
 * cutoff (MM-DD, default 15 Feb) inside that financial year (Jan-Mar fall in its closing year).
 */
export function proofCutoffDate(
  financialYear: string,
  cutoff?: string | null,
): string {
  const mmdd = normalizeCutoff(cutoff);
  const startYear = Number(financialYear.slice(0, 4));
  const year = Number(mmdd.slice(0, 2)) >= 4 ? startYear : startYear + 1;
  return `${year}-${mmdd}`;
}

/** True once today (an IST date, YYYY-MM-DD) is after the cutoff. The cutoff day itself is still open. */
export function isDeclarationLocked(
  financialYear: string,
  todayIst: string,
  cutoff?: string | null,
): boolean {
  return todayIst > proofCutoffDate(financialYear, cutoff);
}

export function cutoffLabel(
  financialYear: string,
  cutoff?: string | null,
): string {
  const date = proofCutoffDate(financialYear, cutoff);
  return `${Number(date.slice(8, 10))} ${MONTHS[Number(date.slice(5, 7)) - 1]} ${date.slice(0, 4)}`;
}

async function loadTaxCutoff(db: AdminClient): Promise<string> {
  const { data, error } = await db
    .from("company_profile")
    .select("tax_verification_cutoff_date")
    .eq("id", 1)
    .maybeSingle();
  if (error)
    throw dbError(error, "Could not load the tax verification cutoff.");
  return normalizeCutoff(data?.tax_verification_cutoff_date);
}

function openFinancialYears(todayIst: string): [string, string] {
  const current = financialYearOf(todayIst);
  const next = financialYearOf(`${Number(current.slice(0, 4)) + 1}-04-01`);
  return [current, next];
}

export function assertDeclarationEditable(
  financialYear: string,
  todayIst: string,
  cutoff?: string | null,
): void {
  const [current, next] = openFinancialYears(todayIst);
  if (financialYear !== current && financialYear !== next)
    throw new Error(
      `You can declare for ${current} or ${next}. Other years are closed.`,
    );
  if (isDeclarationLocked(financialYear, todayIst, cutoff))
    throw new Error(
      `Tax declarations for ${financialYear} closed on ${cutoffLabel(financialYear, cutoff)}. Ask HR if something needs to change.`,
    );
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A proof must point at a document we store: a document id, or a storage path inside the
 * employee's own folder. Web links, data: URLs and path tricks are refused.
 */
export function assertStoredDocumentRef(ref: string, employeeId: string): void {
  const value = ref.trim();
  const bad = () =>
    new Error(
      "Attach the proof by uploading the file. Links to other websites are not accepted.",
    );
  if (!value || value !== ref) throw bad();
  if (UUID_RE.test(value)) return;
  if (
    /^[a-z][a-z0-9+.-]*:/i.test(value) ||
    value.startsWith("/") ||
    value.includes("//") ||
    value.includes("\\") ||
    value.includes("..") ||
    /[?#%\s]/.test(value)
  )
    throw bad();
  if (!value.startsWith(`${employeeId}/`)) throw bad();
}

const PROOF_TYPES: Record<string, string> = {
  "application/pdf": ".pdf",
  "image/png": ".png",
  "image/jpeg": ".jpg",
};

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
    const [employeeRes, declarationRes] = await Promise.all([
      db.from("employees").select("id, name").eq("id", targetId).maybeSingle(),
      db
        .from("employee_tax_declarations")
        .select("*")
        .eq("employee_id", targetId)
        .eq("financial_year", data.financialYear)
        .maybeSingle(),
    ]);
    if (employeeRes.error)
      throw dbError(employeeRes.error, "Could not load the employee.");
    if (declarationRes.error)
      throw dbError(
        declarationRes.error,
        "Could not load the tax declaration.",
      );
    const employee = employeeRes.data;
    const row = declarationRes.data;
    if (!employee) throw new Error("Employee not found.");
    const cutoff = await loadTaxCutoff(db);

    if (!isSelf) {
      const { recordAuditLog } = await import("@/lib/security");
      await recordAuditLog(db, {
        actorUserId: context.userId,
        action: "read_employee_tax_declaration",
        entityType: "employee_tax_declarations",
        entityId: row?.id ?? null,
        metadata: { employeeId: targetId, financialYear: data.financialYear },
      });
    }
    return {
      employeeId: targetId,
      employeeName: employee.name as string,
      financialYear: data.financialYear,
      readOnly: !isSelf,
      filed: Boolean(row),
      status: row?.status ?? null,
      locked: isDeclarationLocked(
        data.financialYear,
        (await import("@/lib/timezone")).getTodayInIst(),
        cutoff,
      ),
      cutoff,
      updatedAt: row?.updated_at ?? null,
      declaration: row ? rowToDeclaration(row) : { ...DEFAULT_DECLARATION },
    };
  });

/** Employees whose declaration for the year differs from what HR checked. */
export async function handleListChangedDeclarations(
  dbInput: unknown,
  financialYear: string,
): Promise<string[]> {
  const db = dbInput as AdminClient;
  const rows = await fetchAll<{ employee_id: string }>(async (from, to) => {
    const result = await db
      .from("employee_tax_declarations")
      .select("employee_id")
      .eq("financial_year", financialYear)
      .neq("verification_status", "pending")
      .is("verified_at", null)
      .order("employee_id")
      .range(from, to);
    if (result.error) throw dbError(result.error, "Could not load this list.");
    return result;
  });
  return rows.map((row) => row.employee_id);
}

export const listChangedDeclarations = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { financialYear: string }) => ({
    financialYear: validateYear(input),
  }))
  .handler(async ({ data, context }) => {
    await requireOrgPermission(
      context.supabase,
      "salary.view",
      "Only HR can see who changed a declaration.",
    );
    return handleListChangedDeclarations(await admin(), data.financialYear);
  });

/** The boxes and choices an employee fills in. */
const CLAIMED_KEYS = [
  "regime",
  "section_80c",
  "section_80d",
  "section_80ccd_1b",
  "section_80e",
  "section_80g",
  "section_80tta",
  "section_24b",
  "annual_rent_paid",
  "landlord_pan",
  "metro_city",
  "other_exemptions",
] as const;

export async function handleSaveTaxDeclaration(
  dbInput: unknown,
  employeeId: string,
  data: { financialYear: string; declaration: DeclarationFields },
  todayIst?: string,
) {
  const db = dbInput as AdminClient;
  const today = todayIst ?? (await import("@/lib/timezone")).getTodayInIst();
  assertDeclarationEditable(data.financialYear, today, await loadTaxCutoff(db));

  const { data: row, error: readError } = await db
    .from("employee_tax_declarations")
    .select("*")
    .eq("employee_id", employeeId)
    .eq("financial_year", data.financialYear)
    .maybeSingle();
  if (readError)
    throw dbError(readError, "Could not save employee tax declarations.");

  const d = data.declaration;
  const before = row ? rowToDeclaration(row) : null;
  const unchanged =
    before !== null && CLAIMED_KEYS.every((key) => before[key] === d[key]);
  // After HR's check a changed tick waits in its own column until HR checks again. A row without
  // the column (before update 0179) keeps the old behaviour.
  let metro: MetroRow = { metro_city: d.metro_city };
  if (row && "metro_city_claimed" in row) {
    const paid = Boolean(row.metro_city);
    const checked = (row.verification_status ?? "pending") !== "pending";
    metro = checked
      ? {
          metro_city: paid,
          metro_city_claimed: d.metro_city === paid ? null : d.metro_city,
        }
      : { metro_city: d.metro_city, metro_city_claimed: null };
  }
  const { error } = await db.from("employee_tax_declarations").upsert(
    {
      employee_id: employeeId,
      financial_year: data.financialYear,
      ...(Object.fromEntries(CLAIMED_KEYS.map((key) => [key, d[key]])) as Pick<
        DeclarationFields,
        (typeof CLAIMED_KEYS)[number]
      >),
      ...(metro as { metro_city: boolean }),
      status: "submitted",
      // A real change clears HR's check stamp, which the screens read as "changed after HR's check".
      ...(unchanged ? {} : { verified_by: null, verified_at: null }),
      updated_at: new Date().toISOString(),
    },
    { onConflict: "employee_id,financial_year" },
  );
  if (error) throw dbError(error, "Could not save employee tax declarations.");

  return { ok: true as const };
}

/** Employees save only their own declaration. HR cannot write one on someone's behalf. */
export const saveTaxDeclaration = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { financialYear: string; declaration: unknown }) => ({
    financialYear: validateYear(input),
    declaration: normalizeDeclaration(input?.declaration),
  }))
  .handler(async ({ data, context }) => {
    const me = await myEmployee(context.supabase, context.userId);
    const db = await admin();
    await handleSaveTaxDeclaration(db, me.id, data);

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
          regime: data.declaration.regime,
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
    const { data: me, error: meErr } = await db
      .from("employees")
      .select(
        "id, offboarding_status, alumni_access_until, last_working_day, exit_date",
      )
      .eq("user_id", context.userId)
      .maybeSingle();
    if (meErr) throw dbError(meErr, "Could not load your employee profile.");
    const isHr = await hasOrgPermission(context.supabase, "salary.view");
    const targetId = data.employeeId ?? me?.id ?? null;
    if (!targetId)
      throw new Error("No employee profile is linked to your account.");
    const isOwner = Boolean(me?.id && me.id === targetId);
    if (!isOwner && !isHr) throw new Error("You can't open this Form 16.");

    if (!isHr && isOwner && me) {
      const { isArchivedStatus, DEFAULT_FNF_SETTINGS } =
        await import("@/lib/fnf");
      const { isOwnerPayslipWindowOpen } = await import("@/lib/payroll.server");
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
      fileName: `Form16-working-paper-${data.financialYear}-${employeeName.replace(/[^A-Za-z0-9]+/g, "_")}.pdf`,
      base64: btoa(binary),
    };
  });

export async function handleUploadTaxProof(
  dbInput: unknown,
  employeeId: string,
  data: {
    financialYear: string;
    section: string;
    fileName: string;
    fileUrl: string;
    amount?: number;
  },
  todayIst?: string,
) {
  const db = dbInput as AdminClient;
  const today = todayIst ?? (await import("@/lib/timezone")).getTodayInIst();
  assertDeclarationEditable(data.financialYear, today, await loadTaxCutoff(db));
  assertStoredDocumentRef(data.fileUrl, employeeId);
  const amount = data.amount ?? 0;
  if (!Number.isFinite(amount) || amount < 0)
    throw new Error("Enter the claimed amount as a number, zero or more.");

  const { data: decl, error: declErr } = await db
    .from("employee_tax_declarations")
    .select("id, proof_documents")
    .eq("employee_id", employeeId)
    .eq("financial_year", data.financialYear)
    .maybeSingle();
  if (declErr) throw dbError(declErr, "Could not load the tax declaration.");

  // proof_documents is a Json column; the rows were written by this module.
  const existingDocs: TaxProofDocument[] = Array.isArray(decl?.proof_documents)
    ? (decl.proof_documents as unknown as TaxProofDocument[])
    : [];

  const newDoc = {
    id: crypto.randomUUID(),
    section: data.section,
    fileName: data.fileName,
    fileUrl: data.fileUrl,
    amount,
    uploadedAt: new Date().toISOString(),
  };

  const updatedDocs = [...existingDocs, newDoc];

  if (decl) {
    const { error } = await db
      .from("employee_tax_declarations")
      .update({
        proof_documents: updatedDocs,
        // A proof HR has not seen: a checked form shows as changed until they check again.
        verified_by: null,
        verified_at: null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", decl.id);
    if (error)
      throw dbError(error, "Could not update employee tax declarations.");
  } else {
    const { error } = await db.from("employee_tax_declarations").insert({
      employee_id: employeeId,
      financial_year: data.financialYear,
      proof_documents: updatedDocs,
      regime: "new",
      status: "submitted",
    });
    if (error)
      throw dbError(error, "Could not save employee tax declarations.");
  }

  return { ok: true as const, document: newDoc };
}

export async function handleVerifyTaxDeclaration(
  dbInput: unknown,
  verifierEmployeeId: string,
  verifierUserId: string,
  data: {
    employeeId: string;
    financialYear: string;
    verifiedAmounts: {
      section_80c?: number;
      section_80d?: number;
      section_80ccd_1b?: number;
      section_80e?: number;
      section_80g?: number;
      section_80tta?: number;
      section_24b?: number;
      annual_rent_paid?: number;
      other_exemptions?: number;
    };
    verificationStatus: "verified" | "rejected" | "partially_verified";
    note?: string | null;
    seenUpdatedAt?: string;
  },
) {
  // Separation of duties: nobody verifies their own declaration. Checked before any write.
  if (verifierEmployeeId === data.employeeId) {
    throw new Error(
      "You can't verify your own tax declaration. Ask another HR person.",
    );
  }
  const badAmount = Object.values(data.verifiedAmounts).some(
    (value) => !Number.isFinite(Number(value)) || Number(value) < 0,
  );
  if (badAmount)
    throw new Error("Approved amounts must be numbers, zero or more.");
  const db = dbInput as AdminClient;

  const now = new Date().toISOString();

  const patch = {
    section_80c_verified: Math.max(
      0,
      Number(data.verifiedAmounts.section_80c ?? 0),
    ),
    section_80d_verified: Math.max(
      0,
      Number(data.verifiedAmounts.section_80d ?? 0),
    ),
    section_80ccd_1b_verified: Math.max(
      0,
      Number(data.verifiedAmounts.section_80ccd_1b ?? 0),
    ),
    section_80e_verified: Math.max(
      0,
      Number(data.verifiedAmounts.section_80e ?? 0),
    ),
    section_80g_verified: Math.max(
      0,
      Number(data.verifiedAmounts.section_80g ?? 0),
    ),
    section_80tta_verified: Math.max(
      0,
      Number(data.verifiedAmounts.section_80tta ?? 0),
    ),
    section_24b_verified: Math.max(
      0,
      Number(data.verifiedAmounts.section_24b ?? 0),
    ),
    annual_rent_paid_verified: Math.max(
      0,
      Number(data.verifiedAmounts.annual_rent_paid ?? 0),
    ),
    other_exemptions_verified: Math.max(
      0,
      Number(data.verifiedAmounts.other_exemptions ?? 0),
    ),
    verification_status: data.verificationStatus,
    verified_by: verifierEmployeeId,
    verified_at: now,
    updated_at: now,
  };
  const { data: row, error: readError } = await db
    .from("employee_tax_declarations")
    .select("*")
    .eq("employee_id", data.employeeId)
    .eq("financial_year", data.financialYear)
    .maybeSingle();
  if (readError) throw dbError(readError, "Could not update data.");
  const seen = data.seenUpdatedAt;
  if (row && seen !== undefined && row.updated_at !== seen)
    throw new Error(FORM_CHANGED);
  // HR's check accepts a tick that was waiting.
  const metro =
    row && "metro_city_claimed" in row
      ? { metro_city: claimedMetro(row as MetroRow), metro_city_claimed: null }
      : {};
  const note = data.note?.trim() || null;
  const write = (
    values: typeof patch & { verification_note?: string | null },
  ) => {
    const query = db
      .from("employee_tax_declarations")
      .update(values as typeof patch, { count: "exact" })
      .eq("employee_id", data.employeeId)
      .eq("financial_year", data.financialYear);
    // Also refuses a change that lands between the read above and this write.
    return row && seen !== undefined ? query.eq("updated_at", seen) : query;
  };

  let { error, count } = await write({
    ...patch,
    ...(metro as { metro_city?: boolean }),
    verification_note: note,
  });
  if (
    error &&
    (error.code === "PGRST204" || error.code === "42703") &&
    error.message.includes("verification_note")
  ) {
    if (note)
      throw new Error(
        "Your note cannot be saved yet, so nothing was changed. Ask your admin to apply update 0179, or clear the note and save again.",
      );
    ({ error, count } = await write(patch));
  }
  if (error) throw dbError(error, "Could not update data.");
  if (count === 0 && row && seen !== undefined) throw new Error(FORM_CHANGED);
  if (count === 0)
    throw new Error(
      "This person has not filed a declaration for that year, so there is nothing to check.",
    );

  const { recordAuditLog } = await import("@/lib/security");
  await recordAuditLog(
    db,
    {
      actorUserId: verifierUserId,
      action: "verify_tax_declaration",
      entityType: "employee_tax_declarations",
      entityId: data.employeeId,
      metadata: {
        employeeId: data.employeeId,
        financialYear: data.financialYear,
        status: data.verificationStatus,
        verifiedAmounts: data.verifiedAmounts,
        hasNote: Boolean(note),
      },
    },
    { critical: true },
  );

  const notified = await tellEmployeeAboutCheck(db, data, note);
  return { ok: true as const, notified };
}

const CHECK_OUTCOMES = {
  verified: "approved them",
  partially_verified: "approved part of them",
  rejected: "rejected them",
} as const;

/** The check is already saved, so a failed notice is reported to HR instead of thrown. */
async function tellEmployeeAboutCheck(
  db: AdminClient,
  data: {
    employeeId: string;
    financialYear: string;
    verificationStatus: keyof typeof CHECK_OUTCOMES;
  },
  note: string | null,
): Promise<boolean> {
  try {
    const { notify, employeeUserId } = await import("@/lib/notify.server");
    const userId = await employeeUserId(db, data.employeeId);
    if (!userId) return false;
    return await notify(db, [
      {
        userId,
        type: "tax_proof_checked",
        message: `HR checked your tax proofs for ${data.financialYear} and ${CHECK_OUTCOMES[data.verificationStatus]}. Open Tax declaration to see the approved amounts${note ? " and HR's note" : ""}.`,
      },
    ]);
  } catch (e) {
    console.error("Could not notify the employee about the tax check:", e);
    return false;
  }
}

export const uploadTaxProof = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    (input: {
      financialYear: string;
      section: string;
      fileName: string;
      fileUrl: string;
      amount?: number;
    }) => {
      if (!input?.section) throw new Error("Section is required.");
      if (!input?.fileName || !input?.fileUrl)
        throw new Error("Proof document file is required.");
      return {
        financialYear: validateYear(input),
        section: String(input.section),
        fileName: String(input.fileName),
        fileUrl: String(input.fileUrl),
        // Checked in handleUploadTaxProof.
        amount: input.amount ?? 0,
      };
    },
  )
  .handler(async ({ data, context }) => {
    const me = await myEmployee(context.supabase, context.userId);
    const db = await admin();
    return handleUploadTaxProof(db, me.id, data);
  });

const FORM_CHANGED =
  "This declaration changed while you were checking it. Reload the page and check it again.";

export function verifyInput(input: {
  employeeId: string;
  financialYear: string;
  verifiedAmounts: {
    section_80c?: number;
    section_80d?: number;
    section_80ccd_1b?: number;
    section_80e?: number;
    section_80g?: number;
    section_80tta?: number;
    section_24b?: number;
    annual_rent_paid?: number;
    other_exemptions?: number;
  };
  verificationStatus: "verified" | "rejected" | "partially_verified";
  note?: string;
  seenUpdatedAt?: string;
}) {
  if (!input?.employeeId) throw new Error("Employee ID is required.");
  if (
    !input?.verificationStatus ||
    !["verified", "rejected", "partially_verified"].includes(
      input.verificationStatus,
    )
  ) {
    throw new Error("Invalid verification status.");
  }
  // The copy of the form HR was looking at; a screen that cannot say is out of date.
  if (typeof input.seenUpdatedAt !== "string") throw new Error(FORM_CHANGED);
  return {
    seenUpdatedAt: input.seenUpdatedAt,
    employeeId: String(input.employeeId),
    financialYear: validateYear(input),
    verifiedAmounts: input.verifiedAmounts ?? {},
    verificationStatus: input.verificationStatus,
    note: input.note ? String(input.note).slice(0, 300) : null,
  };
}

export const verifyTaxDeclaration = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(verifyInput)
  .handler(async ({ data, context }) => {
    await requireOrgPermission(
      context.supabase,
      "salary.view",
      "Only HR administrators can verify employee tax declarations.",
    );

    const db = await admin();
    const me = await myEmployee(context.supabase, context.userId);
    return handleVerifyTaxDeclaration(db, me.id, context.userId, data);
  });

export const storeTaxProofFile = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    (input: {
      financialYear: string;
      fileName: string;
      contentType: string;
      base64: string;
    }) => {
      if (!PROOF_TYPES[String(input?.contentType)])
        throw new Error("Upload a PDF, PNG or JPG file.");
      const base64 = String(input?.base64 ?? "");
      if (!base64) throw new Error("Proof document file is required.");
      if (base64.length > Math.ceil((TAX_PROOF_MAX_BYTES * 4) / 3) + 8)
        throw new Error(proofSizeProblem(Infinity)!);
      return {
        financialYear: validateYear(input),
        fileName: String(input.fileName ?? "proof").slice(0, 120),
        contentType: String(input.contentType),
        base64,
      };
    },
  )
  .handler(async ({ data, context }) => {
    const me = await myEmployee(context.supabase, context.userId);
    const { getTodayInIst } = await import("@/lib/timezone");
    const db = await admin();
    assertDeclarationEditable(
      data.financialYear,
      getTodayInIst(),
      await loadTaxCutoff(db),
    );
    const bytes = Uint8Array.from(atob(data.base64), (c) => c.charCodeAt(0));
    const tooLarge = proofSizeProblem(bytes.byteLength);
    if (tooLarge) throw new Error(tooLarge);
    const ext = PROOF_TYPES[data.contentType];
    const safeName =
      data.fileName.replace(/\.[^.]*$/, "").replace(/[^A-Za-z0-9_-]+/g, "_") ||
      "proof";
    const path = `${me.id}/tax-proof-${crypto.randomUUID()}-${safeName}${ext}`;
    const { error } = await db.storage
      .from("employee-documents")
      .upload(path, bytes, { contentType: data.contentType, upsert: false });
    if (error) throw new Error("Could not store the file. Please try again.");
    return { path };
  });

export const getTaxProofLink = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { employeeId?: string | null; path: string }) => ({
    employeeId: input?.employeeId ? String(input.employeeId) : null,
    path: String(input?.path ?? ""),
  }))
  .handler(async ({ data, context }) => {
    const me = await myEmployee(context.supabase, context.userId);
    const targetId = data.employeeId ?? me.id;
    if (targetId !== me.id)
      await requireOrgPermission(
        context.supabase,
        "salary.view",
        "Only HR can open another employee's proof.",
      );
    assertStoredDocumentRef(data.path, targetId);
    if (UUID_RE.test(data.path)) throw new Error("This proof has no file.");
    const db = await admin();
    const { data: signed, error } = await db.storage
      .from("employee-documents")
      .createSignedUrl(data.path, 120);
    if (error || !signed) throw new Error("Could not open the proof.");
    return { url: signed.signedUrl };
  });
