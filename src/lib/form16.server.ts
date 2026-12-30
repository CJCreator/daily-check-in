/**
 * Loads what Form 16 needs and renders the PDF. Service-role client only; the caller has already
 * checked who may see this employee's Form 16.
 */
import { buildForm16, form16Lines } from "@/lib/form16";
import type { TaxDeclarations } from "@/lib/tax";
import { buildPdf, loadLogoBytes } from "@/lib/pdf.server";
import {
  DEFAULT_DECLARATION,
  financialYearBounds,
} from "@/lib/tax-declarations";
import { dbError } from "@/lib/server-utils.server";
import { creditsByRunAndEmployee } from "@/lib/payroll-reports";
import { supabaseOneTimeLineStore } from "@/lib/payroll-lines.server";
import {
  employerNpsMonthlyFor,
  loadPreviousEmployerIncome,
  loadSeparationSlips,
  taxableClaimsByRunAndEmployee,
  withSeparationIncome,
} from "@/lib/tax-payroll.server";
import type { Database, Tables } from "@/integrations/supabase/types";
import type { SupabaseClient } from "@supabase/supabase-js";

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

type Db = Pick<SupabaseClient<Database>, "from">;

/**
 * Published payslips of an employee in a financial year, oldest first. Each payslip's gross_pay
 * includes the One-Time Earnings credits paid in that run (taxable salary paid outside gross_pay),
 * the same way the TDS engine counts them. Recoveries do not reduce it. Before migration 0122 there
 * are no lines and gross_pay is used as is.
 */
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
  let runRows: (PublishedPayslip & {
    id?: string;
    employee_id?: string;
    payroll_run_id: string | null;
  })[] = [];
  if (runIds.length > 0) {
    const { data, error } = await db
      .from("payslips")
      .select(
        "id, employee_id, payroll_run_id, period_end, gross_pay, basic_wage, hra, deduction_pf, deduction_esi, deduction_pt, deduction_tds",
      )
      .eq("employee_id", employeeId)
      .in("payroll_run_id", runIds)
      .order("period_end");
    if (error) throw dbError(error, "Could not load payslips.");
    runRows = (data ?? []) as typeof runRows;
  }
  // Settlement income: taxable leave encashment/gratuity and off-cycle separation payslips.
  const rows = (
    await withSeparationIncome(
      db,
      runRows,
      await loadSeparationSlips(db, [employeeId], start, { through: end }),
      runIds,
    )
  ).sort((a, b) => String(a.period_end).localeCompare(String(b.period_end)));
  if (rows.length === 0) return [];

  const credits = creditsByRunAndEmployee(
    await supabaseOneTimeLineStore(db).listForRuns(runIds),
  );
  // Taxable reimbursement claims (0136) paid in the run count as taxable salary.
  const claims = await taxableClaimsByRunAndEmployee(db, runIds, [employeeId]);
  return rows.map(({ payroll_run_id, id: _id, employee_id: _e, ...slip }) => {
    const key = `${payroll_run_id}|${employeeId}`;
    const extra = (credits.get(key) ?? 0) + (claims.get(key) ?? 0);
    return extra
      ? {
          ...slip,
          gross_pay:
            Math.round((Number(slip.gross_pay ?? 0) + extra) * 100) / 100,
        }
      : slip;
  }) as PublishedPayslip[];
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

  const [employeeRes, profileRes, declarationRes, previousByEmployee] =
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
      // Missing table (before migration 0126) means no previous employer income.
      loadPreviousEmployerIncome(db, [employeeId], financialYear),
    ]);
  if (employeeRes.error)
    throw dbError(employeeRes.error, "Could not load the employee.");
  if (profileRes.error)
    throw dbError(profileRes.error, "Could not load the company profile.");
  if (declarationRes.error)
    throw dbError(declarationRes.error, "Could not load the tax declaration.");
  const employee = employeeRes.data;
  const profile = profileRes.data;
  const declaration = declarationRes.data;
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
          // Verified amounts: they alone count after HR's check or the proof cutoff, as in the
          // TDS engine.
          verification_status:
            (declaration.verification_status as TaxDeclarations["verification_status"]) ??
            "pending",
          section_80c_verified: Number(declaration.section_80c_verified ?? 0),
          section_80d_verified: Number(declaration.section_80d_verified ?? 0),
          section_80ccd_1b_verified: Number(
            declaration.section_80ccd_1b_verified ?? 0,
          ),
          section_80e_verified: Number(declaration.section_80e_verified ?? 0),
          section_80g_verified: Number(declaration.section_80g_verified ?? 0),
          section_80tta_verified: Number(
            declaration.section_80tta_verified ?? 0,
          ),
          section_24b_verified: Number(declaration.section_24b_verified ?? 0),
          annual_rent_paid_verified: Number(
            declaration.annual_rent_paid_verified ?? 0,
          ),
          other_exemptions_verified: Number(
            declaration.other_exemptions_verified ?? 0,
          ),
        }
      : undefined,
    payslips,
    cutoffDate:
      (profile?.tax_verification_cutoff_date as string | null) || "02-15",
    previousEmployer: previousByEmployee.get(employeeId) ?? null,
    // Section 80CCD(2): the monthly employer NPS over the months actually paid (0 today).
    employerNpsForYear:
      employerNpsMonthlyFor({ id: employeeId }) *
      new Set(payslips.map((p) => p.period_end.slice(0, 7))).size,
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
  const heading = `${employee.name}, Form 16 for ${financialYear}`;
  return {
    bytes: buildPdf(lines, heading),
    employeeName: employee.name as string,
  };
}
