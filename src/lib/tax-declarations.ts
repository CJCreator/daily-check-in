/**
 * Pure rules for employee tax declarations and the TDS that payroll takes from them.
 * No database access here, so every rule can be tested directly. The server side is in
 * tax-payroll.server.ts (payroll) and tax.functions.ts (screens).
 */
import { parseAmountText } from "@/features/tax/amount";
import type { TaxDeclarations, TaxRegime } from "@/lib/tax";

export function financialYearOf(isoDate: string): string {
  const year = Number(isoDate.slice(0, 4));
  const month = Number(isoDate.slice(5, 7));
  const start = month >= 4 ? year : year - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}

export function isFinancialYear(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}$/.test(value)) return false;
  const start = Number(value.slice(0, 4));
  return Number(value.slice(5)) === (start + 1) % 100;
}

export function financialYearBounds(fy: string): {
  start: string;
  end: string;
} {
  if (!isFinancialYear(fy)) throw new Error("Invalid financial year.");
  const start = Number(fy.slice(0, 4));
  return { start: `${start}-04-01`, end: `${start + 1}-03-31` };
}

export function assessmentYearOf(fy: string): string {
  const start = Number(fy.slice(0, 4)) + 1;
  return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}

export function fiscalMonthIndex(isoDate: string): number {
  const month = Number(isoDate.slice(5, 7));
  return (month + 8) % 12;
}

export type DeclarationFields = TaxDeclarations & {
  landlord_pan: string | null;
};

export const DEFAULT_DECLARATION: DeclarationFields = {
  regime: "new",
  section_80c: 0,
  section_80d: 0,
  section_80ccd_1b: 0,
  section_80e: 0,
  section_80g: 0,
  section_80tta: 0,
  section_24b: 0,
  annual_rent_paid: 0,
  landlord_pan: null,
  metro_city: false,
  other_exemptions: 0,
};

// An upload travels as base64, a third larger, and the host refuses requests over 4.5 MB.
export const TAX_PROOF_MAX_BYTES = 3 * 1024 * 1024;

export function proofSizeProblem(bytes: number): string | null {
  return bytes > TAX_PROOF_MAX_BYTES
    ? "The file is larger than 3 MB. Upload a smaller scan or photo."
    : null;
}

const AMOUNT_LIMITS: {
  key: keyof DeclarationFields;
  label: string;
  max: number | null;
}[] = [
  { key: "section_80c", label: "Section 80C", max: 150000 },
  { key: "section_80d", label: "Section 80D", max: 100000 },
  { key: "section_80ccd_1b", label: "Section 80CCD(1B)", max: 50000 },
  { key: "section_80e", label: "Section 80E", max: null },
  { key: "section_80g", label: "Section 80G", max: null },
  { key: "section_80tta", label: "Section 80TTA", max: 10000 },
  { key: "section_24b", label: "Section 24(b)", max: 200000 },
  { key: "annual_rent_paid", label: "Annual rent paid", max: null },
  { key: "other_exemptions", label: "Other exemptions", max: null },
];

/** Rent above this a year needs the landlord's PAN (Rule 2A). */
const RENT_PAN_THRESHOLD = 100000;

/** Text is read as the screen reads it, so "1e5" and "0x10" are not numbers here either. */
function amountFrom(raw: unknown): number {
  if (typeof raw === "number") return raw;
  return typeof raw === "string" ? parseAmountText(raw) : NaN;
}

function assertWithinLimit(value: number, label: string, max: number | null) {
  if (max !== null && value > max)
    throw new Error(
      `${label} cannot be more than ${max.toLocaleString("en-IN")}.`,
    );
}

/**
 * HR's approved amounts, held to the employee's limits. The screen sends numbers, so anything
 * else, or a box left out, is refused.
 */
export function approvedAmounts(raw: Record<string, unknown>) {
  return Object.fromEntries(
    AMOUNT_LIMITS.map(({ key, label, max }) => {
      const sent = raw[key];
      const value = typeof sent === "number" ? sent : NaN;
      if (!Number.isFinite(value) || value < 0)
        throw new Error("Approved amounts must be numbers, zero or more.");
      assertWithinLimit(value, label, max);
      return [`${key}_verified`, Math.round(value * 100) / 100];
    }),
  );
}

/**
 * Validates what an employee typed. Throws a message the screen can show. Amounts are rupees with 2
 * decimals; the limits match the table's check constraints so the database never has to refuse.
 */
export function normalizeDeclaration(raw: unknown): DeclarationFields {
  if (!raw || typeof raw !== "object") throw new Error("Missing declaration.");
  const input = raw as Record<string, unknown>;
  const regime = input["regime"];
  if (regime !== "old" && regime !== "new")
    throw new Error("Choose the old or the new tax regime.");

  const out: DeclarationFields = { ...DEFAULT_DECLARATION, regime };
  for (const { key, label, max } of AMOUNT_LIMITS) {
    const value = amountFrom(input[key] ?? 0);
    if (!Number.isFinite(value) || value < 0)
      throw new Error(`${label} must be zero or more.`);
    assertWithinLimit(value, label, max);
    (out as Record<string, unknown>)[key] = Math.round(value * 100) / 100;
  }
  out.metro_city = input["metro_city"] === true;

  const pan = String(input["landlord_pan"] ?? "")
    .trim()
    .toUpperCase();
  if (pan && !/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(pan))
    throw new Error("Landlord PAN must look like ABCDE1234F.");
  out.landlord_pan = pan || null;
  if (out.annual_rent_paid > RENT_PAN_THRESHOLD && !out.landlord_pan)
    throw new Error(
      "Enter the landlord PAN when rent is over 1,00,000 a year.",
    );
  return out;
}

export type YtdTotals = {
  monthsProcessed: number;
  /** Payslips with basic pay: the months the HRA exemption covers. Settlement-only slips have none. */
  monthsWithBasic: number;
  gross: number;
  basic: number;
  hra: number;
  pf: number;
  esi: number;
  pt: number;
  tds: number;
};

export const EMPTY_YTD: YtdTotals = {
  monthsProcessed: 0,
  monthsWithBasic: 0,
  gross: 0,
  basic: 0,
  hra: 0,
  pf: 0,
  esi: 0,
  pt: 0,
  tds: 0,
};

export type YtdPayslip = {
  gross_pay: number | string | null;
  basic_wage: number | string | null;
  hra: number | string | null;
  deduction_pf: number | string | null;
  deduction_esi: number | string | null;
  deduction_pt: number | string | null;
  deduction_tds: number | string | null;
};

const money = (v: unknown) => Math.round(Number(v ?? 0) * 100) / 100;

export function sumYtd(payslips: YtdPayslip[]): YtdTotals {
  const t = { ...EMPTY_YTD };
  for (const p of payslips) {
    t.monthsProcessed += 1;
    if (money(p.basic_wage) > 0) t.monthsWithBasic += 1;
    t.gross += money(p.gross_pay);
    t.basic += money(p.basic_wage);
    t.hra += money(p.hra);
    t.pf += money(p.deduction_pf);
    t.esi += money(p.deduction_esi);
    t.pt += money(p.deduction_pt);
    t.tds += money(p.deduction_tds);
  }
  for (const key of Object.keys(t) as (keyof YtdTotals)[])
    t[key] = money(t[key]);
  return t;
}

type TdsSource = "hr_override" | "declaration" | "default_new_regime";

export type ResolvedTds = {
  source: TdsSource;
  /** Pass to computePayslip as `monthlyTds`. Non-zero only for an HR override. */
  monthlyTds: number;
  /** Pass to computePayslip as `taxProfile`. Absent for an HR override. */
  taxProfile?: {
    regime: TaxRegime;
    ytdGross: number;
    ytdTdsDeducted: number;
    ytdBasic: number;
    ytdHra: number;
    monthsPaidHere: number;
    monthsCompleted: number;
    declarations: Partial<TaxDeclarations>;
    currentDate?: string;
    cutoffDate?: string;
    isPostCutoff?: boolean;
  };
};

/**
 * Decides how an employee's TDS is worked out for a run.
 *
 * Precedence: a flat monthly TDS that HR set on the employee (above zero) wins and is used as is. Zero
 * means "not set", so the declaration decides. An employee with no declaration is taxed under the new
 * regime with no investments, and the run says so. A per-payslip TDS edit made on the run screen sits
 * above all of this and is applied by computePayslip.
 */
export function resolveTds(params: {
  flatMonthlyTds: number;
  declaration: DeclarationFields | null;
  ytd: YtdTotals;
  periodEnd: string;
  cutoffDate?: string;
  isPostCutoff?: boolean;
}): ResolvedTds {
  const flat = Math.round(Number(params.flatMonthlyTds || 0) * 100) / 100;
  if (flat > 0) return { source: "hr_override", monthlyTds: flat };

  const declaration = params.declaration;
  return {
    source: declaration ? "declaration" : "default_new_regime",
    monthlyTds: 0,
    taxProfile: {
      regime: declaration?.regime ?? "new",
      ytdGross: params.ytd.gross,
      ytdTdsDeducted: params.ytd.tds,
      ytdBasic: params.ytd.basic,
      ytdHra: params.ytd.hra,
      // Months already paid here plus this month and the rest of the year.
      monthsPaidHere: Math.min(
        12,
        params.ytd.monthsWithBasic + 12 - fiscalMonthIndex(params.periodEnd),
      ),
      monthsCompleted: fiscalMonthIndex(params.periodEnd),
      declarations: declaration ?? {},
      currentDate: params.periodEnd,
      ...(params.cutoffDate ? { cutoffDate: params.cutoffDate } : {}),
      ...(params.isPostCutoff !== undefined
        ? { isPostCutoff: params.isPostCutoff }
        : {}),
    },
  };
}

const TDS_RULES_VERSION = "tds-3";

/**
 * Text that goes into the run's input fingerprint, so a declaration edited or a year-to-date total
 * changed after calculation forces a recalculation before finalize.
 */
export function taxInputFingerprint(
  rows: {
    employeeId: string;
    source: TdsSource;
    regime: TaxRegime | "";
    declarationUpdatedAt: string;
    ytdGross: number;
    ytdTds: number;
    months: number;
  }[],
): string {
  return rows
    .map((r) =>
      [
        TDS_RULES_VERSION,
        r.employeeId,
        r.source,
        r.regime,
        r.declarationUpdatedAt,
        r.ytdGross,
        r.ytdTds,
        r.months,
      ].join("|"),
    )
    .sort()
    .join("\n");
}
