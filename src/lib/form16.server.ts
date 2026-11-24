/**
 * Loads what Form 16 needs and renders the PDF. Service-role client only; the caller has already
 * checked who may see this employee's Form 16.
 */
import { buildForm16, form16Lines } from "@/lib/form16";
import { buildPdf, loadLogoBytes } from "@/lib/pdf.server";
import {
  DEFAULT_DECLARATION,
  financialYearBounds,
} from "@/lib/tax-declarations";
import { dbError } from "@/lib/server-utils.server";
import type { Tables } from "@/integrations/supabase/types";

type PublishedPayslip = Pick<
  Tables<"payslips">,
  | "period_end"
  | "gross_pay"
  | "basic_wage"
  | "hra"
  | "deduction_pf"
  | "deduction_esi"
  | "deduction_pt"
  | "deduction_tds"
>;

type Db = any;

/** Published payslips of an employee in a financial year, oldest first. */
export async function publishedPayslipsForYear(
  db: Db,
  employeeId: string,
  financialYear: string,
) {
  const { start, end } = financialYearBounds(financialYear);
  const { data: runs, error: runError } = await db
    .from("payroll_runs")
    .select("id")
    .eq("status", "published")
    .gte("period_end", start)
    .lte("period_end", end);
  if (runError) throw dbError(runError, "Could not load payroll runs.");
  const runIds = ((runs ?? []) as { id: string }[]).map((r) => r.id);
  if (runIds.length === 0) return [];
  const { data, error } = await db
    .from("payslips")
    .select(
      "period_end, gross_pay, basic_wage, hra, deduction_pf, deduction_esi, deduction_pt, deduction_tds",
    )
    .eq("employee_id", employeeId)
    .in("payroll_run_id", runIds)
    .order("period_end");
  if (error) throw dbError(error, "Could not load payslips.");
  return (data ?? []) as PublishedPayslip[];
}

export async function renderForm16(
  db: Db,
  employeeId: string,
  financialYear: string,
): Promise<{ bytes: Uint8Array; employeeName: string }> {
  const payslips = await publishedPayslipsForYear(
    db,
    employeeId,
    financialYear,
  );
  if (payslips.length === 0)
    throw new Error(
      `There are no published payslips for ${financialYear}, so there is no Form 16 to download.`,
    );

  const [{ data: employee }, { data: profile }, { data: declaration }] =
    await Promise.all([
      db
        .from("employees")
        .select("name, pan, employee_code")
        .eq("id", employeeId)
        .maybeSingle(),
      db.from("company_profile").select("*").eq("id", 1).maybeSingle(),
      db
        .from("employee_tax_declarations")
        .select("*")
        .eq("employee_id", employeeId)
        .eq("financial_year", financialYear)
        .maybeSingle(),
    ]);
  if (!employee) throw new Error("Employee not found.");

  const declared = Boolean(declaration);
  const regime = declaration?.regime === "old" ? "old" : "new";
  const input = {
    financialYear,
    employer: {
      legalName: profile?.legal_name ?? "",
      pan: profile?.pan ?? "",
      tan: profile?.tan ?? "",
      address: [profile?.address_line1, profile?.address_line2]
        .filter(Boolean)
        .join(", "),
      city: profile?.city ?? "",
      state: profile?.state ?? "",
      pincode: profile?.pincode ?? "",
      signatoryName: profile?.signatory_name ?? "",
      signatoryDesignation: profile?.signatory_designation ?? "",
    },
    employee: {
      name: employee.name as string,
      pan: (employee.pan as string | null) ?? "",
      employeeCode: (employee.employee_code as string | null) ?? "",
    },
    regime: regime as "old" | "new",
    declared,
    declarations: declaration
      ? {
          ...DEFAULT_DECLARATION,
          regime: regime as "old" | "new",
          section_80c: Number(declaration.section_80c),
          section_80d: Number(declaration.section_80d),
          section_80ccd_1b: Number(declaration.section_80ccd_1b),
          section_80e: Number(declaration.section_80e),
          section_80g: Number(declaration.section_80g),
          section_80tta: Number(declaration.section_80tta),
          section_24b: Number(declaration.section_24b),
          annual_rent_paid: Number(declaration.annual_rent_paid),
          metro_city: Boolean(declaration.metro_city),
          other_exemptions: Number(declaration.other_exemptions),
        }
      : undefined,
    payslips,
  };
  const result = buildForm16(input);
  const professionalTax = payslips.reduce(
    (sum, p) => sum + Number(p.deduction_pt ?? 0),
    0,
  );

  const lines = form16Lines(input, result, professionalTax);
  const logo = await loadLogoBytes(profile?.logo_pdf_url || profile?.logo_url);
  if (logo) {
    lines.unshift(
      {
        kind: "image",
        jpegBytes: logo.bytes,
        width: logo.width,
        height: logo.height,
      },
      { kind: "gap", height: 4 },
    );
  }
  return { bytes: buildPdf(lines), employeeName: employee.name as string };
}
