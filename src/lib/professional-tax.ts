/**
 * Professional Tax (CONTEXT.md): a state-level employment tax, governed by the state of the
 * employee's work location and returned separately per state.
 *
 * PT slabs are attached to a state (`salary_rules.pt_state_rules` on the org row, migration
 * 0125). Each employee's PT follows the state of their work location:
 *
 *   - state has slabs             -> that state's slabs
 *   - state marked "no PT"        -> 0 (correct, not an error; e.g. Delhi)
 *   - no work location            -> company default slabs, flagged for HR to fix
 *   - location has no state       -> company default slabs, flagged for HR to fix
 *   - state not set up yet        -> company default slabs, flagged for HR to fix
 *   - caller gave no location info (older callers, or before 0125)
 *                                 -> company default slabs (today's behaviour)
 *
 * The company default is the existing `pt_slabs`, else the flat `pt_amount` above
 * `pt_threshold_gross`. Nobody is ever silently charged 0 because their state is unknown.
 *
 * Pure module: no database or framework imports, so payroll.ts, the export and tests can use it.
 */

import { sanitizeCsvField } from "@/lib/csv";

export type PtSlabMonthOverride = {
  month: number; // 1-12 (e.g. 2 for February)
  amount: number; // e.g. 300
};

export type PtSlabGenderExemption = {
  gender: string; // e.g. 'female'
  max_gross: number; // e.g. 25000
};

export type PtSlab = {
  min_gross: number;
  max_gross: number | null;
  amount: number;
  month_override?: PtSlabMonthOverride | null | undefined;
  gender_exemption?: PtSlabGenderExemption | null | undefined;
};

/** One state's PT set-up. `no_pt: true` means the state levies no PT, so PT is 0. */
export type PtStateRule = {
  no_pt?: boolean | null | undefined;
  slabs?: PtSlab[] | null | undefined;
};

/** State name (as in INDIAN_STATES) -> that state's PT set-up. */
export type PtStateRules = Record<string, PtStateRule>;

/** Where an employee works, for PT. `null` = no work location on the employee. */
export type PtWorkLocation = { state: string | null | undefined } | null;

export type PtBasis =
  | "state_slabs"
  | "state_no_pt"
  | "default_no_location"
  | "default_no_state"
  | "default_state_not_set_up"
  | "company_default";

/** Indian states and union territories, with their two-letter codes. */
export const INDIAN_STATES: { code: string; name: string }[] = [
  { code: "AN", name: "Andaman and Nicobar Islands" },
  { code: "AP", name: "Andhra Pradesh" },
  { code: "AR", name: "Arunachal Pradesh" },
  { code: "AS", name: "Assam" },
  { code: "BR", name: "Bihar" },
  { code: "CH", name: "Chandigarh" },
  { code: "CG", name: "Chhattisgarh" },
  { code: "DH", name: "Dadra and Nagar Haveli and Daman and Diu" },
  { code: "DL", name: "Delhi" },
  { code: "GA", name: "Goa" },
  { code: "GJ", name: "Gujarat" },
  { code: "HR", name: "Haryana" },
  { code: "HP", name: "Himachal Pradesh" },
  { code: "JK", name: "Jammu and Kashmir" },
  { code: "JH", name: "Jharkhand" },
  { code: "KA", name: "Karnataka" },
  { code: "KL", name: "Kerala" },
  { code: "LA", name: "Ladakh" },
  { code: "LD", name: "Lakshadweep" },
  { code: "MP", name: "Madhya Pradesh" },
  { code: "MH", name: "Maharashtra" },
  { code: "MN", name: "Manipur" },
  { code: "ML", name: "Meghalaya" },
  { code: "MZ", name: "Mizoram" },
  { code: "NL", name: "Nagaland" },
  { code: "OD", name: "Odisha" },
  { code: "PY", name: "Puducherry" },
  { code: "PB", name: "Punjab" },
  { code: "RJ", name: "Rajasthan" },
  { code: "SK", name: "Sikkim" },
  { code: "TN", name: "Tamil Nadu" },
  { code: "TS", name: "Telangana" },
  { code: "TR", name: "Tripura" },
  { code: "UP", name: "Uttar Pradesh" },
  { code: "UK", name: "Uttarakhand" },
  { code: "WB", name: "West Bengal" },
];

const STATE_ALIASES: Record<string, string> = {
  "new delhi": "Delhi",
  "nct of delhi": "Delhi",
  orissa: "Odisha",
  pondicherry: "Puducherry",
  uttaranchal: "Uttarakhand",
  ts: "Telangana",
  tg: "Telangana",
  ut: "Uttarakhand",
  or: "Odisha",
};

function squash(raw: string): string {
  return raw.trim().replace(/\s+/g, " ").toLowerCase().replace(/&/g, "and");
}

/**
 * The state's standard name for free-text `locations.state` ("KA", " karnataka ", "Orissa").
 * Unknown text comes back trimmed as typed; blank comes back as null.
 */
export function canonicalState(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const trimmed = String(raw).trim().replace(/\s+/g, " ");
  if (!trimmed) return null;
  const key = squash(trimmed);
  const byName = INDIAN_STATES.find((s) => squash(s.name) === key);
  if (byName) return byName.name;
  const byCode = INDIAN_STATES.find((s) => s.code.toLowerCase() === key);
  if (byCode) return byCode.name;
  if (STATE_ALIASES[key]) return STATE_ALIASES[key]!;
  return trimmed;
}

/** The set-up for a state, matched on its standard name (case and spelling variants ignored). */
export function findStateRule(
  rules: PtStateRules | null | undefined,
  state: string | null | undefined,
): PtStateRule | undefined {
  const canonical = canonicalState(state);
  if (!rules || !canonical) return undefined;
  const target = squash(canonical);
  for (const [name, rule] of Object.entries(rules)) {
    if (!rule) continue;
    const c = canonicalState(name);
    if (c && squash(c) === target) return rule;
  }
  return undefined;
}

/** A state counts as set up when it is marked "no PT" or has at least one slab. */
export function isStateSetUp(rule: PtStateRule | undefined): boolean {
  if (!rule) return false;
  if (rule.no_pt) return true;
  return Array.isArray(rule.slabs) && rule.slabs.length > 0;
}

/** Reads `pt_state_rules` from a row or snapshot; anything malformed becomes null. */
export function parsePtStateRules(value: unknown): PtStateRules | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const out: PtStateRules = {};
  for (const [name, raw] of Object.entries(value as Record<string, unknown>)) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as { no_pt?: unknown; slabs?: unknown };
    out[name] = {
      no_pt: r.no_pt === true,
      slabs: Array.isArray(r.slabs) ? (r.slabs as PtSlab[]) : null,
    };
  }
  return out;
}

/**
 * Checks PT-by-state settings before they are saved and returns them with standard state names.
 * Throws a plain-English message on the first problem.
 */
export function validatePtStateRules(input: unknown): PtStateRules {
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw new Error("PT by state settings are not in the expected format.");
  const out: PtStateRules = {};
  for (const [rawName, raw] of Object.entries(
    input as Record<string, unknown>,
  )) {
    const state = canonicalState(rawName);
    if (!state) throw new Error("Every PT entry needs a state.");
    if (!INDIAN_STATES.some((s) => s.name === state))
      throw new Error(
        `"${rawName}" is not an Indian state or union territory.`,
      );
    if (out[state]) throw new Error(`${state} is listed twice.`);
    if (!raw || typeof raw !== "object")
      throw new Error(
        `PT settings for ${state} are not in the expected format.`,
      );
    const r = raw as { no_pt?: unknown; slabs?: unknown };
    const noPt = r.no_pt === true;
    const slabsRaw = r.slabs ?? [];
    if (!Array.isArray(slabsRaw))
      throw new Error(`PT slabs for ${state} must be a list.`);
    if (!noPt && slabsRaw.length === 0)
      throw new Error(
        `Add at least one PT slab for ${state}, or mark it as a state with no PT.`,
      );
    const slabs: PtSlab[] = [];
    const mins = new Set<number>();
    type RawSlab = {
      min_gross?: unknown;
      max_gross?: unknown;
      amount?: unknown;
      month_override?: unknown;
      gender_exemption?: unknown;
    } | null;
    for (const s of noPt ? [] : (slabsRaw as RawSlab[])) {
      const min = Number(s?.min_gross);
      const max =
        s?.max_gross === null ||
        s?.max_gross === undefined ||
        s?.max_gross === ""
          ? null
          : Number(s.max_gross);
      const amount = Number(s?.amount);
      if (!Number.isFinite(min) || min < 0)
        throw new Error(
          `A PT slab for ${state} has a gross "from" amount that is not valid.`,
        );
      if (max !== null && (!Number.isFinite(max) || max < min))
        throw new Error(`A PT slab for ${state} ends below where it starts.`);
      if (!Number.isFinite(amount) || amount < 0 || amount > 2500)
        // ₹2,500 is the yearly PT ceiling (Constitution, Article 276), so no month can be above it.
        throw new Error(`PT for ${state} must be between ₹0 and ₹2,500.`);
      if (mins.has(min))
        throw new Error(`Two PT slabs for ${state} start at the same gross.`);
      mins.add(min);
      const slab: PtSlab = { min_gross: min, max_gross: max, amount };
      const mo = s?.month_override as
        { month?: unknown; amount?: unknown } | null | undefined;
      if (
        mo &&
        mo.month !== undefined &&
        mo.month !== null &&
        mo.month !== ""
      ) {
        const month = Number(mo.month);
        const moAmount = Number(mo.amount);
        if (!Number.isInteger(month) || month < 1 || month > 12)
          throw new Error(`The special month for ${state} must be 1 to 12.`);
        if (!Number.isFinite(moAmount) || moAmount < 0 || moAmount > 2500)
          throw new Error(
            `The special month PT for ${state} must be between ₹0 and ₹2,500.`,
          );
        slab.month_override = { month, amount: moAmount };
      }
      const ge = s?.gender_exemption as
        { gender?: unknown; max_gross?: unknown } | null | undefined;
      if (ge && typeof ge.gender === "string" && ge.gender.trim()) {
        const geMax = Number(ge.max_gross);
        if (!Number.isFinite(geMax) || geMax < 0)
          throw new Error(`The exemption limit for ${state} is not valid.`);
        slab.gender_exemption = {
          gender: ge.gender.trim().toLowerCase(),
          max_gross: geMax,
        };
      }
      slabs.push(slab);
    }
    slabs.sort((a, b) => a.min_gross - b.min_gross);
    out[state] = { no_pt: noPt, slabs };
  }
  return out;
}

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/**
 * Professional Tax slab for a gross, with no gap for paise: slabs are sorted by min_gross and a
 * slab covers gross >= its min and < the next slab's min. The top slab's max_gross (if any) is
 * read up to the next whole rupee, so ₹10,000.50 still falls in a top slab that ends at ₹10,000.
 */
export function matchPtSlab(
  slabs: PtSlab[],
  gross: number,
): PtSlab | undefined {
  const sorted = [...slabs]
    .filter((s) => s && Number.isFinite(Number(s.min_gross)))
    .sort((a, b) => Number(a.min_gross) - Number(b.min_gross));
  for (let i = sorted.length - 1; i >= 0; i--) {
    const slab = sorted[i]!;
    if (gross < Number(slab.min_gross)) continue;
    if (i === sorted.length - 1) {
      const max = slab.max_gross;
      if (max === null || max === undefined) return slab;
      const upper = Number.isInteger(Number(max))
        ? Number(max) + 1
        : Number(max);
      return gross < upper || gross <= Number(max) ? slab : undefined;
    }
    return slab;
  }
  return undefined;
}

/** PT from a slab table for one month, applying the month override and gender exemption. */
export function ptFromSlabs(args: {
  slabs: PtSlab[];
  gross: number;
  month?: number | undefined;
  gender?: string | null | undefined;
}): number {
  const slab = matchPtSlab(args.slabs, args.gross);
  if (!slab) return 0;
  const ex = slab.gender_exemption;
  const isGenderExempt = Boolean(
    ex &&
    args.gender &&
    ex.gender.trim().toLowerCase() === args.gender.trim().toLowerCase() &&
    (ex.max_gross === null ||
      ex.max_gross === undefined ||
      args.gross <= ex.max_gross),
  );
  if (isGenderExempt) return 0;
  if (
    slab.month_override &&
    args.month !== undefined &&
    args.month === slab.month_override.month
  ) {
    return round2(slab.month_override.amount);
  }
  return round2(slab.amount);
}

/** The company default: `pt_slabs` when set, else the flat amount at or above the threshold. */
export function companyDefaultPt(args: {
  ptSlabs: PtSlab[] | null | undefined;
  ptAmount: number;
  ptThresholdGross: number;
  gross: number;
  month?: number | undefined;
  gender?: string | null | undefined;
}): number {
  if (Array.isArray(args.ptSlabs) && args.ptSlabs.length > 0) {
    return ptFromSlabs({
      slabs: args.ptSlabs,
      gross: args.gross,
      month: args.month,
      gender: args.gender,
    });
  }
  return args.gross >= args.ptThresholdGross ? round2(args.ptAmount) : 0;
}

export type PtResult = {
  amount: number;
  basis: PtBasis;
  /** Standard state name the PT was worked out for; null when the company default was used. */
  state: string | null;
  /** True when HR should fix the employee's location or the state's set-up. */
  needsFixing: boolean;
  /** Plain-English reason, set when needsFixing. */
  reason: string | null;
};

export const PT_REASON: Record<
  "default_no_location" | "default_no_state" | "default_state_not_set_up",
  (state: string | null) => string
> = {
  default_no_location: () =>
    "No work location set. Company default PT was used.",
  default_no_state: () =>
    "Work location has no state. Company default PT was used.",
  default_state_not_set_up: (state) =>
    `No PT slabs set up for ${state ?? "this state"}. Company default PT was used.`,
};

/**
 * Professional Tax for one employee for one month. `workLocation` undefined means the caller
 * did not say where the employee works (today's behaviour: company default, not flagged).
 */
export function computeProfessionalTax(args: {
  gross: number;
  month?: number | undefined;
  gender?: string | null | undefined;
  ptSlabs: PtSlab[] | null | undefined;
  ptAmount: number;
  ptThresholdGross: number;
  ptStateRules?: PtStateRules | null | undefined;
  workLocation?: PtWorkLocation | undefined;
}): PtResult {
  const fallback = () =>
    companyDefaultPt({
      ptSlabs: args.ptSlabs,
      ptAmount: args.ptAmount,
      ptThresholdGross: args.ptThresholdGross,
      gross: args.gross,
      month: args.month,
      gender: args.gender,
    });

  if (args.workLocation === undefined) {
    return {
      amount: fallback(),
      basis: "company_default",
      state: null,
      needsFixing: false,
      reason: null,
    };
  }
  if (args.workLocation === null) {
    return {
      amount: fallback(),
      basis: "default_no_location",
      state: null,
      needsFixing: true,
      reason: PT_REASON.default_no_location(null),
    };
  }
  const state = canonicalState(args.workLocation.state);
  if (!state) {
    return {
      amount: fallback(),
      basis: "default_no_state",
      state: null,
      needsFixing: true,
      reason: PT_REASON.default_no_state(null),
    };
  }
  const rule = findStateRule(args.ptStateRules, state);
  if (rule?.no_pt) {
    return {
      amount: 0,
      basis: "state_no_pt",
      state,
      needsFixing: false,
      reason: null,
    };
  }
  if (rule && Array.isArray(rule.slabs) && rule.slabs.length > 0) {
    return {
      amount: ptFromSlabs({
        slabs: rule.slabs,
        gross: args.gross,
        month: args.month,
        gender: args.gender,
      }),
      basis: "state_slabs",
      state,
      needsFixing: false,
      reason: null,
    };
  }
  return {
    amount: fallback(),
    basis: "default_state_not_set_up",
    state,
    needsFixing: true,
    reason: PT_REASON.default_state_not_set_up(state),
  };
}

/* ------------------------------------------------------------ PT return export */

const inr = (n: number) =>
  n.toLocaleString("en-IN", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });

/** Plain-English slab label for a PT rate, read from that state's own slabs. */
export function slabLabelFor(
  slabs: PtSlab[] | null | undefined,
  rate: number,
): string {
  if (rate === 0) return "Below PT threshold or exempt";
  const sorted = [...(slabs ?? [])].sort(
    (a, b) => Number(a.min_gross) - Number(b.min_gross),
  );
  for (let i = 0; i < sorted.length; i++) {
    const s = sorted[i]!;
    const normal = round2(Number(s.amount)) === rate;
    const special =
      s.month_override && round2(Number(s.month_override.amount)) === rate;
    if (!normal && !special) continue;
    const next = sorted[i + 1];
    const upper =
      next !== undefined
        ? Number(next.min_gross) - 1
        : s.max_gross === null || s.max_gross === undefined
          ? null
          : Number(s.max_gross);
    const range =
      upper === null
        ? `Gross ₹${inr(Number(s.min_gross))} and above`
        : `Gross ₹${inr(Number(s.min_gross))} to ₹${inr(upper)}`;
    return special && !normal ? `${range} (special month rate)` : range;
  }
  return `PT charged ₹${inr(rate)}`;
}

export type PtReturnPayslip = {
  employee_id: string | null;
  employee_name?: string | null | undefined;
  gross_pay: number | string | null;
  deduction_pt: number | string | null;
};

export type PtReturnEmployee = {
  name: string | null;
  /** null = no work location. */
  location: PtWorkLocation;
};

export type PtReturnStateFile = {
  state: string;
  filename: string;
  content: string;
  employeeCount: number;
  totalPt: number;
};

export type PtNeedsFixingRow = {
  employeeId: string | null;
  name: string;
  reason: string;
  gross: number;
  ptCharged: number;
};

export type PtReturnByState = {
  files: PtReturnStateFile[];
  /** Employees whose PT used the company default because their state is missing or not set up. */
  needsFixing: PtNeedsFixingRow[];
  /** CSV listing needsFixing, or null when everyone's state is set up. */
  needsFixingFile: { filename: string; content: string } | null;
  /** States marked "no PT" that had employees this month (no return needed). */
  noPtStates: string[];
};

function fileSlug(state: string): string {
  return state
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function stateReturnCsv(
  state: string,
  monthStr: string,
  rows: { label: string; count: number; rate: number; total: number }[],
): string {
  const headers = [
    "State",
    "Month",
    "Gross Wage Slab",
    "Number of Employees",
    "Rate of Tax (INR)",
    "Total Tax Deducted (INR)",
  ];
  const lines = rows.map((r) =>
    [
      sanitizeCsvField(state),
      sanitizeCsvField(monthStr),
      sanitizeCsvField(r.label),
      r.count,
      r.rate.toFixed(2),
      r.total.toFixed(2),
    ].join(","),
  );
  const count = rows.reduce((s, r) => s + r.count, 0);
  const total = round2(rows.reduce((s, r) => s + r.total, 0));
  return [
    headers.join(","),
    ...lines,
    ["TOTAL", "", "", count, "", total.toFixed(2)].join(","),
  ].join("\r\n");
}

/**
 * Builds the PT return per state from the PT actually deducted on each payslip. Employees with
 * no location, no state, or a state that is not set up are not put in any state's return: they
 * are listed in a separate "needs fixing" file so HR can correct them.
 */
export function buildPtReturnByState(args: {
  monthStr: string;
  payslips: PtReturnPayslip[];
  employees: Map<string, PtReturnEmployee>;
  ptStateRules: PtStateRules | null | undefined;
}): PtReturnByState {
  const byState = new Map<
    string,
    Map<number, { count: number; total: number }>
  >();
  const needsFixing: PtNeedsFixingRow[] = [];
  const noPt = new Set<string>();

  for (const p of args.payslips) {
    const pt = round2(Number(p.deduction_pt || 0));
    const gross = round2(Number(p.gross_pay || 0));
    const emp = p.employee_id ? args.employees.get(p.employee_id) : undefined;
    const name = p.employee_name || emp?.name || "Unknown employee";
    const location = emp ? emp.location : null;
    const state = location ? canonicalState(location.state) : null;
    const rule = state ? findStateRule(args.ptStateRules, state) : undefined;

    let reason: string | null = null;
    if (!location) reason = PT_REASON.default_no_location(null);
    else if (!state) reason = PT_REASON.default_no_state(null);
    else if (!isStateSetUp(rule))
      reason = PT_REASON.default_state_not_set_up(state);

    if (reason || !state) {
      needsFixing.push({
        employeeId: p.employee_id ?? null,
        name,
        reason: reason ?? PT_REASON.default_no_state(null),
        gross,
        ptCharged: pt,
      });
      continue;
    }
    if (rule?.no_pt && pt === 0) {
      noPt.add(state);
      continue;
    }
    let groups = byState.get(state);
    if (!groups) {
      groups = new Map();
      byState.set(state, groups);
    }
    const g = groups.get(pt) ?? { count: 0, total: 0 };
    g.count++;
    g.total = round2(g.total + pt);
    groups.set(pt, g);
  }

  const files: PtReturnStateFile[] = [...byState.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([state, groups]) => {
      const slabs = findStateRule(args.ptStateRules, state)?.slabs;
      const rows = [...groups.entries()]
        .sort(([a], [b]) => a - b)
        .map(([rate, g]) => ({
          label: slabLabelFor(slabs, rate),
          count: g.count,
          rate,
          total: g.total,
        }));
      return {
        state,
        filename: `pt_return_${fileSlug(state)}_${args.monthStr}.csv`,
        content: stateReturnCsv(state, args.monthStr, rows),
        employeeCount: rows.reduce((s, r) => s + r.count, 0),
        totalPt: round2(rows.reduce((s, r) => s + r.total, 0)),
      };
    });

  needsFixing.sort((a, b) => a.name.localeCompare(b.name));
  const needsFixingFile =
    needsFixing.length === 0
      ? null
      : {
          filename: `pt_needs_work_state_${args.monthStr}.csv`,
          content: [
            [
              "Employee",
              "Month",
              "Gross Pay (INR)",
              "PT Deducted (INR)",
              "What to fix",
            ].join(","),
            ...needsFixing.map((r) =>
              [
                sanitizeCsvField(r.name),
                sanitizeCsvField(args.monthStr),
                r.gross.toFixed(2),
                r.ptCharged.toFixed(2),
                sanitizeCsvField(r.reason),
              ].join(","),
            ),
          ].join("\r\n"),
        };

  return {
    files,
    needsFixing,
    needsFixingFile,
    noPtStates: [...noPt].sort(),
  };
}
