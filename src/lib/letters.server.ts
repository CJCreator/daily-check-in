/**
 * Server-side half of HR letters: loads the employee and company profile, fills the template,
 * draws the letter on the company letterhead and files it. Callers check permissions first
 * (requireOrgPermission('letters.issue'), plus salary.view for a salary letter).
 */

import {
  formatLetterDate,
  formatLetterMoney,
  formatLetterNumber,
  LETTER_TYPE_INFO,
  letterEligibilityError,
  MAX_LETTER_LINES,
  renderLetter,
  snapshotVariables,
  validateTemplate,
  wrapLetterText,
  type LetterType,
  type LetterVariables,
} from "@/lib/letters";
import { buildPdf, loadLogoBytes, type PdfLine } from "@/lib/pdf.server";
import { getCurrentYearInIst, getTodayInIst } from "@/lib/timezone";
import { dbError } from "@/lib/server-utils.server";

type AdminClient = Awaited<
  typeof import("@/integrations/supabase/client.server")
>["supabaseAdmin"];

export const PREVIEW_LETTER_NUMBER = "(assigned on issue)";
const MAX_DESIGNATION = 120;

type LetterInput = {
  employeeId: string;
  type: LetterType;
  designation: string;
  canViewSalary: boolean;
};

type CompanyRow = {
  legal_name: string;
  brand_name: string | null;
  address_line1: string | null;
  address_line2: string | null;
  city: string | null;
  state: string | null;
  pincode: string | null;
  signatory_name: string | null;
  signatory_designation: string | null;
  logo_url: string | null;
  logo_pdf_url: string | null;
};

type PreparedLetter = {
  employee: { id: string; name: string };
  body: string;
  variables: LetterVariables;
  usesSalary: boolean;
  company: CompanyRow | null;
};

function companyAddress(c: CompanyRow | null): string {
  if (!c) return "";
  return [
    c.address_line1,
    c.address_line2,
    [c.city, c.state].filter(Boolean).join(", "),
    c.pincode,
  ]
    .filter((p) => p && String(p).trim())
    .join(", ");
}

/**
 * Loads everything a letter needs and validates it (template, eligibility, salary access, missing
 * values) without taking a letter number, so a refusal never burns one.
 */
export async function prepareLetter(
  db: AdminClient,
  input: LetterInput,
): Promise<PreparedLetter> {
  const designation = input.designation.trim();
  if (designation.length > MAX_DESIGNATION)
    throw new Error("The designation is too long.");

  const { data: template, error: tErr } = await db
    .from("letter_templates")
    .select("key, body, enabled")
    .eq("key", input.type)
    .maybeSingle();
  if (tErr) throw dbError(tErr, "Could not load letter templates.");
  if (!template) throw new Error("That letter type has no template.");
  if (!template.enabled) throw new Error("That letter type is switched off.");

  const check = validateTemplate(template.body);
  if (!check.ok) throw new Error(check.error);
  // Refuse before reading any salary: the issuer must hold salary.view for a salary letter.
  if (check.usesSalary && !input.canViewSalary)
    throw new Error(
      "This letter includes salary. You need permission to view salary to issue it.",
    );

  const { data: employee, error: eErr } = await db
    .from("employees")
    .select(
      "id, name, employee_code, join_date, resignation_date, last_working_day, exit_date, offboarding_status, base_salary",
    )
    .eq("id", input.employeeId)
    .maybeSingle();
  if (eErr) throw dbError(eErr, "Could not load employee details.");
  if (!employee) throw new Error("Employee not found.");

  const ineligible = letterEligibilityError(
    input.type,
    employee.offboarding_status,
  );
  if (ineligible) throw new Error(ineligible);

  const { data: company, error: companyErr } = await db
    .from("company_profile")
    .select(
      "legal_name, brand_name, address_line1, address_line2, city, state, pincode, signatory_name, signatory_designation, logo_url, logo_pdf_url",
    )
    .eq("id", 1)
    .maybeSingle();
  if (companyErr) throw dbError(companyErr, "Could not load company profile.");

  const monthly =
    check.usesSalary && employee.base_salary != null
      ? Number(employee.base_salary)
      : null;

  const variables: LetterVariables = {
    employee_name: employee.name,
    employee_code: employee.employee_code,
    designation,
    join_date: formatLetterDate(employee.join_date),
    resignation_date: formatLetterDate(employee.resignation_date),
    last_working_day: formatLetterDate(
      employee.last_working_day ?? employee.exit_date,
    ),
    letter_date: formatLetterDate(getTodayInIst()),
    letter_number: PREVIEW_LETTER_NUMBER,
    company_name: company?.legal_name ?? null,
    company_address: companyAddress(company ?? null),
    signatory_name: company?.signatory_name,
    signatory_designation: company?.signatory_designation,
    monthly_salary: formatLetterMoney(monthly),
    annual_salary: formatLetterMoney(monthly == null ? null : monthly * 12),
  };

  // Dry run: surfaces missing values now, before a number is taken.
  const text = renderLetter(template.body, variables, {
    canViewSalary: input.canViewSalary,
  });
  checkFitsOnePage(text);

  return {
    employee: { id: employee.id, name: employee.name },
    body: template.body,
    variables,
    usesSalary: check.usesSalary,
    company: company ?? null,
  };
}

function checkFitsOnePage(text: string) {
  if (wrapLetterText(text).length > MAX_LETTER_LINES)
    throw new Error(
      "This letter is too long for one page. Shorten the template text.",
    );
}

/** Renders the filled text for the preview. */
export async function previewLetterText(
  db: AdminClient,
  input: LetterInput,
): Promise<{ text: string; employeeName: string; usesSalary: boolean }> {
  const p = await prepareLetter(db, input);
  return {
    text: renderLetter(p.body, p.variables, {
      canViewSalary: input.canViewSalary,
    }),
    employeeName: p.employee.name,
    usesSalary: p.usesSalary,
  };
}

/** Draws the letter on the company letterhead (logo, name, address), one A4 page. */
export async function buildLetterPdf(args: {
  type: LetterType;
  letterNumber: string;
  letterDate: string;
  text: string;
  company: CompanyRow | null;
}): Promise<Uint8Array> {
  const { company } = args;
  const lines: PdfLine[] = [];
  const logo = await loadLogoBytes(company?.logo_pdf_url || company?.logo_url);
  if (logo) {
    lines.push({
      kind: "image",
      jpegBytes: logo.bytes,
      width: logo.width,
      height: logo.height,
    });
    lines.push({ kind: "gap", height: 4 });
  }
  lines.push({
    kind: "text",
    text: company?.legal_name || "Company",
    size: 16,
    bold: true,
  });
  const address = companyAddress(company);
  if (address) lines.push({ kind: "text", text: address, size: 9 });
  lines.push({ kind: "rule" });
  lines.push({
    kind: "text",
    text: LETTER_TYPE_INFO[args.type].title,
    size: 13,
    bold: true,
  });
  lines.push({ kind: "gap", height: 4 });
  lines.push({
    kind: "text",
    text: `Ref: ${args.letterNumber}        Date: ${args.letterDate}`,
    size: 10,
  });
  lines.push({ kind: "gap", height: 8 });
  for (const line of wrapLetterText(args.text)) {
    if (line === "") lines.push({ kind: "gap", height: 6 });
    else lines.push({ kind: "text", text: line, size: 10 });
  }
  return buildPdf(lines);
}

async function removeStoredDocument(
  db: AdminClient,
  documentId: string,
  storagePath: string,
) {
  const { error: docErr } = await db
    .from("employee_documents")
    .delete()
    .eq("id", documentId);
  if (docErr) console.error("Could not remove the employee document.", docErr);
  await db.storage.from("employee-documents").remove([storagePath]);
}

type IssuedLetterResult = {
  id: string;
  letterNumber: string;
  documentId: string;
};

/**
 * Issues a letter: takes the next number, renders, files the PDF as an employee document and writes
 * the issued_letters row. If a later step fails the earlier ones are undone (the file and document
 * row removed, the letter row removed), so there is never a letter without its document or the
 * reverse. The number taken stays used, which is why numbers can have gaps but never repeat.
 */
export async function issueLetter(
  db: AdminClient,
  input: LetterInput & { issuedBy: string },
): Promise<IssuedLetterResult> {
  const prepared = await prepareLetter(db, input);

  const year = getCurrentYearInIst();
  const { data: seq, error: numErr } = await db.rpc("next_letter_number", {
    _letter_type: input.type,
    _year: year,
  });
  if (numErr || typeof seq !== "number")
    throw new Error("Could not take a letter number. Try again.");
  const letterNumber = formatLetterNumber(input.type, year, seq);

  const variables: LetterVariables = {
    ...prepared.variables,
    letter_number: letterNumber,
  };
  const text = renderLetter(prepared.body, variables, {
    canViewSalary: input.canViewSalary,
  });
  const pdf = await buildLetterPdf({
    type: input.type,
    letterNumber,
    letterDate: variables.letter_date ?? "",
    text,
    company: prepared.company,
  });

  const { storeEmployeeDocument } = await import("@/lib/documents.server");
  const info = LETTER_TYPE_INFO[input.type];
  const doc = await storeEmployeeDocument({
    employeeId: input.employeeId,
    typeKey: info.documentTypeKey,
    title: `${info.label} ${letterNumber}`,
    fileName: `${letterNumber.replace(/\//g, "-")}.pdf`,
    bytes: pdf,
    contentType: "application/pdf",
    issuedOn: getTodayInIst(),
    uploadedBy: input.issuedBy,
    db,
  });

  let letterId: string | null = null;
  try {
    const { data: row, error } = await db
      .from("issued_letters")
      .insert({
        employee_id: input.employeeId,
        template_key: input.type,
        letter_number: letterNumber,
        variables: snapshotVariables(prepared.body, variables),
        salary_included: prepared.usesSalary,
        document_id: doc.id,
        issued_by: input.issuedBy,
      })
      .select("id")
      .single();
    if (error || !row)
      throw new Error(
        `Could not record the letter: ${error?.message ?? "unknown error"}`,
      );
    letterId = row.id;

    const { recordAuditLog } = await import("@/lib/security");
    await recordAuditLog(
      db,
      {
        actorUserId: input.issuedBy,
        action: "hr_letter_issued",
        entityType: "issued_letters",
        entityId: row.id,
        metadata: {
          employeeId: input.employeeId,
          type: input.type,
          letterNumber,
          documentId: doc.id,
          salaryIncluded: prepared.usesSalary,
        },
      },
      { critical: true },
    );
  } catch (e) {
    if (letterId) {
      const { error: letterErr } = await db
        .from("issued_letters")
        .delete()
        .eq("id", letterId);
      if (letterErr)
        console.error("Could not remove the issued letter.", letterErr);
    }
    await removeStoredDocument(db, doc.id, doc.storagePath);
    throw e;
  }

  return { id: letterId, letterNumber, documentId: doc.id };
}
