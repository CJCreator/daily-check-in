import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { hasOrgPermission, requireOrgPermission } from "@/lib/authz.server";
import { isLetterType, validateTemplate, type LetterType } from "@/lib/letters";
import { dbError } from "@/lib/user-message";

type AdminClient = Awaited<
  typeof import("@/integrations/supabase/client.server")
>["supabaseAdmin"];

async function admin(): Promise<AdminClient> {
  return (await import("@/integrations/supabase/client.server")).supabaseAdmin;
}

const DENIED = "Only HR can issue letters.";
const MAX_BODY = 8000;

export type LetterTemplateRow = {
  key: LetterType;
  label: string;
  body: string;
  enabled: boolean;
  updated_at: string;
};

type IssuedLetterRow = {
  id: string;
  employee_id: string;
  employee_name: string;
  template_key: LetterType;
  letter_number: string;
  salary_included: boolean;
  document_id: string | null;
  issued_at: string;
};

function letterType(value: unknown): LetterType {
  if (!isLetterType(value)) throw new Error("Choose a letter type.");
  return value;
}

function uuid(value: unknown, label: string): string {
  const s = String(value ?? "").trim();
  if (!/^[0-9a-f-]{36}$/i.test(s)) throw new Error(`${label} is required.`);
  return s;
}

type LetterRequest = {
  employeeId: string;
  type: LetterType;
  designation: string;
};

type LetterRequestInput = {
  employeeId?: unknown;
  type?: unknown;
  designation?: unknown;
};

function parseRequest(input: unknown): LetterRequest {
  const body = input as LetterRequestInput | null | undefined;
  return {
    employeeId: uuid(body?.employeeId, "Employee"),
    type: letterType(body?.type),
    designation: String(body?.designation ?? "").trim(),
  };
}

export const listLetterTemplates = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<LetterTemplateRow[]> => {
    await requireOrgPermission(context.supabase, "letters.issue", DENIED);
    const { data, error } = await context.supabase
      .from("letter_templates")
      .select("key, label, body, enabled, updated_at")
      .order("label");
    if (error) throw dbError(error, "Could not load letter templates.");
    return (data ?? []) as LetterTemplateRow[];
  });

export const updateLetterTemplate = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { key: LetterType; body: string; enabled: boolean }) => {
    const body = String(input?.body ?? "");
    if (body.length > MAX_BODY) throw new Error("The letter text is too long.");
    const check = validateTemplate(body);
    if (!check.ok) throw new Error(check.error);
    return {
      key: letterType(input?.key),
      body,
      enabled: input?.enabled !== false,
    };
  })
  .handler(async ({ data, context }) => {
    await requireOrgPermission(context.supabase, "letters.issue", DENIED);
    const db = await admin();
    const { data: before } = await db
      .from("letter_templates")
      .select("body, enabled")
      .eq("key", data.key)
      .maybeSingle();
    if (!before) throw new Error("That letter type has no template.");
    const { error } = await db
      .from("letter_templates")
      .update({
        body: data.body,
        enabled: data.enabled,
        updated_by: context.userId,
        updated_at: new Date().toISOString(),
      })
      .eq("key", data.key);
    if (error) throw dbError(error, "Could not update letter templates.");
    const { recordAuditLog } = await import("@/lib/security");
    await recordAuditLog(
      db,
      {
        actorUserId: context.userId,
        action: "letter_template_updated",
        entityType: "letter_templates",
        entityId: data.key,
        metadata: {
          key: data.key,
          bodyChanged: before.body !== data.body,
          enabledBefore: before.enabled,
          enabledAfter: data.enabled,
        },
      },
      { critical: true },
    );
    return { ok: true as const };
  });

export const listIssuedLetters = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<IssuedLetterRow[]> => {
    await requireOrgPermission(context.supabase, "letters.issue", DENIED);
    const { data, error } = await context.supabase
      .from("issued_letters")
      .select(
        "id, employee_id, template_key, letter_number, salary_included, document_id, issued_at, employee:employees(name)",
      )
      .order("issued_at", { ascending: false })
      .limit(500);
    if (error) throw dbError(error, "Could not load issued letters.");
    return (data ?? []).map((r) => ({
      id: r.id,
      employee_id: r.employee_id,
      employee_name: r.employee?.name ?? "Unknown",
      // The column is a plain string in the generated types; the database only stores known letter types.
      template_key: r.template_key as LetterType,
      letter_number: r.letter_number,
      salary_included: r.salary_included,
      document_id: r.document_id,
      issued_at: r.issued_at,
    }));
  });

/** The filled text for the screen, with no number taken. Refuses what issuing would refuse. */
export const previewLetter = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(parseRequest)
  .handler(async ({ data, context }) => {
    await requireOrgPermission(context.supabase, "letters.issue", DENIED);
    const canViewSalary = await hasOrgPermission(
      context.supabase,
      "salary.view",
    );
    if (canViewSalary)
      await (await import("@/lib/mfa.server")).requireTwoStepSession(context);
    const { previewLetterText } = await import("@/lib/letters.server");
    return previewLetterText(await admin(), { ...data, canViewSalary });
  });

export const issueHrLetter = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(parseRequest)
  .handler(async ({ data, context }) => {
    await requireOrgPermission(context.supabase, "letters.issue", DENIED);
    const canViewSalary = await hasOrgPermission(
      context.supabase,
      "salary.view",
    );
    if (canViewSalary)
      await (await import("@/lib/mfa.server")).requireTwoStepSession(context);
    const { issueLetter } = await import("@/lib/letters.server");
    return issueLetter(await admin(), {
      ...data,
      canViewSalary,
      issuedBy: context.userId,
    });
  });

/** A 60-second signed link to an issued letter's PDF. */
export const issuedLetterDownloadUrl = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { letterId: string }) => ({
    letterId: uuid(input?.letterId, "Letter"),
  }))
  .handler(async ({ data, context }) => {
    await requireOrgPermission(context.supabase, "letters.issue", DENIED);
    const db = await admin();
    const { data: letter } = await db
      .from("issued_letters")
      .select(
        "id, employee_id, letter_number, document:employee_documents(storage_path, file_name)",
      )
      .eq("id", data.letterId)
      .maybeSingle();
    const doc = letter?.document as unknown as {
      storage_path: string;
      file_name: string;
    } | null;
    if (!letter || !doc)
      throw new Error("This letter's file is not available.");
    const { recordAuditLog } = await import("@/lib/security");
    await recordAuditLog(
      db,
      {
        actorUserId: context.userId,
        action: "hr_letter_downloaded",
        entityType: "issued_letters",
        entityId: letter.id,
        metadata: {
          employeeId: letter.employee_id,
          letterNumber: letter.letter_number,
        },
      },
      { critical: true },
    );
    const { data: signed, error } = await db.storage
      .from("employee-documents")
      .createSignedUrl(doc.storage_path, 60, { download: doc.file_name });
    if (error || !signed) throw new Error("Could not open the letter.");
    return { url: signed.signedUrl };
  });
