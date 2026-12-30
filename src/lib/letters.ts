/**
 * Pure HR letter template helpers. Unknown placeholders, missing values, or salary
 * placeholders without salary access are errors (never prints "{{x}}" or a blank).
 */

export const LETTER_TYPES = [
  "offer",
  "appointment",
  "experience",
  "relieving",
] as const;
export type LetterType = (typeof LETTER_TYPES)[number];

export const LETTER_TYPE_INFO: Record<
  LetterType,
  { label: string; title: string; prefix: string; documentTypeKey: string }
> = {
  offer: {
    label: "Offer letter",
    title: "OFFER LETTER",
    prefix: "OFF",
    documentTypeKey: "offer_letter",
  },
  appointment: {
    label: "Appointment letter",
    title: "APPOINTMENT LETTER",
    prefix: "APP",
    documentTypeKey: "appointment_letter",
  },
  experience: {
    label: "Experience certificate",
    title: "EXPERIENCE CERTIFICATE",
    prefix: "EXP",
    documentTypeKey: "experience_certificate",
  },
  relieving: {
    label: "Relieving letter",
    title: "RELIEVING LETTER",
    prefix: "REL",
    documentTypeKey: "relieving_letter",
  },
};

export function isLetterType(value: unknown): value is LetterType {
  return (
    typeof value === "string" &&
    (LETTER_TYPES as readonly string[]).includes(value)
  );
}

export type PlaceholderInfo = { label: string; salary?: boolean };

export const LETTER_PLACEHOLDERS = {
  employee_name: { label: "Employee name" },
  employee_code: { label: "Employee code" },
  designation: { label: "Designation" },
  join_date: { label: "Joining date" },
  resignation_date: { label: "Resignation date" },
  last_working_day: { label: "Last working day" },
  letter_date: { label: "Letter date" },
  letter_number: { label: "Letter number" },
  company_name: { label: "Company name" },
  company_address: { label: "Company address" },
  signatory_name: { label: "Signatory name" },
  signatory_designation: { label: "Signatory designation" },
  monthly_salary: { label: "Monthly salary", salary: true },
  annual_salary: { label: "Annual salary", salary: true },
} as const satisfies Record<string, PlaceholderInfo>;

export type PlaceholderKey = keyof typeof LETTER_PLACEHOLDERS;

export const SALARY_PLACEHOLDERS: PlaceholderKey[] = (
  Object.keys(LETTER_PLACEHOLDERS) as PlaceholderKey[]
).filter((k) => (LETTER_PLACEHOLDERS[k] as PlaceholderInfo).salary);

const PLACEHOLDER_PATTERN = /\{\{\s*([^{}]*?)\s*\}\}/g;

export function extractPlaceholders(body: string): string[] {
  const found: string[] = [];
  for (const m of body.matchAll(PLACEHOLDER_PATTERN)) {
    const name = m[1] ?? "";
    if (!found.includes(name)) found.push(name);
  }
  return found;
}

function isKnown(name: string): name is PlaceholderKey {
  return Object.prototype.hasOwnProperty.call(LETTER_PLACEHOLDERS, name);
}

type TemplateCheck =
  | { ok: true; placeholders: PlaceholderKey[]; usesSalary: boolean }
  | { ok: false; error: string; unknown: string[] };

export function validateTemplate(body: string): TemplateCheck {
  if (!body.trim())
    return { ok: false, error: "The letter text is empty.", unknown: [] };
  const names = extractPlaceholders(body);
  const unknown = names.filter((n) => !isKnown(n));
  if (unknown.length > 0) {
    return {
      ok: false,
      error: `Unknown placeholder${unknown.length > 1 ? "s" : ""}: ${unknown
        .map((n) => `{{${n}}}`)
        .join(", ")}.`,
      unknown,
    };
  }
  const withoutPlaceholders = body.replace(PLACEHOLDER_PATTERN, "");
  if (/[{}]/.test(withoutPlaceholders)) {
    return {
      ok: false,
      error:
        "The letter text has a stray brace. Placeholders look like {{employee_name}}.",
      unknown: [],
    };
  }
  const placeholders = names.filter(isKnown);
  return {
    ok: true,
    placeholders,
    usesSalary: placeholders.some((p) => SALARY_PLACEHOLDERS.includes(p)),
  };
}

export type LetterVariables = Partial<
  Record<PlaceholderKey, string | null | undefined>
>;

type RenderOptions = { canViewSalary: boolean };

export function renderLetter(
  body: string,
  variables: LetterVariables,
  options: RenderOptions,
): string {
  const check = validateTemplate(body);
  if (!check.ok) throw new Error(check.error);
  if (check.usesSalary && !options.canViewSalary) {
    throw new Error(
      "This letter includes salary. You need permission to view salary to issue it.",
    );
  }
  const missing = check.placeholders.filter(
    (p) => !(variables[p] ?? "").toString().trim(),
  );
  if (missing.length > 0) {
    throw new Error(
      `Missing: ${missing.map((p) => LETTER_PLACEHOLDERS[p].label).join(", ")}.`,
    );
  }
  return body.replace(PLACEHOLDER_PATTERN, (_all, name: string) =>
    String(variables[name as PlaceholderKey]).trim(),
  );
}

export function snapshotVariables(
  body: string,
  variables: LetterVariables,
): Record<string, string> {
  const check = validateTemplate(body);
  if (!check.ok) return {};
  const out: Record<string, string> = {};
  for (const p of check.placeholders) {
    if (SALARY_PLACEHOLDERS.includes(p)) continue;
    out[p] = String(variables[p] ?? "").trim();
  }
  return out;
}

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

export function formatLetterDate(
  value: string | Date | null | undefined,
): string {
  if (value == null || value === "") return "";
  let iso: string;
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    iso = value;
  } else {
    const d = value instanceof Date ? value : new Date(value);
    if (isNaN(d.getTime())) return "";
    iso = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(d);
  }
  const [y, m, day] = iso.split("-");
  const month = MONTHS[Number(m) - 1];
  if (!y || !month || !day) return "";
  return `${Number(day)} ${month} ${y}`;
}

/** "INR 45,000.00" (Indian digit grouping). The PDF font has no rupee sign. */
export function formatLetterMoney(amount: number | null | undefined): string {
  if (amount == null || !Number.isFinite(amount)) return "";
  return `INR ${new Intl.NumberFormat("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount)}`;
}

export function formatLetterNumber(
  type: LetterType,
  year: number,
  sequence: number,
): string {
  return `${LETTER_TYPE_INFO[type].prefix}/${year}/${String(sequence).padStart(4, "0")}`;
}

export function hasStartedLeaving(
  offboardingStatus: string | null | undefined,
) {
  return !!offboardingStatus && offboardingStatus !== "active";
}

export function letterEligibilityError(
  type: LetterType,
  offboardingStatus: string | null | undefined,
): string | null {
  if (
    (type === "experience" || type === "relieving") &&
    !hasStartedLeaving(offboardingStatus)
  ) {
    return "An experience or relieving letter can only be issued once the employee is serving notice or has left.";
  }
  return null;
}

export function wrapLetterText(text: string, max = 92): string[] {
  const out: string[] = [];
  for (const paragraph of text.replace(/\r\n/g, "\n").split("\n")) {
    if (!paragraph.trim()) {
      out.push("");
      continue;
    }
    let line = "";
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      if (!line) line = word;
      else if (line.length + 1 + word.length <= max) line += ` ${word}`;
      else {
        out.push(line);
        line = word;
      }
    }
    if (line) out.push(line);
  }
  return out;
}

/** The PDF writer draws one A4 page; a letter that would run past it is refused, not cut off. */
export const MAX_LETTER_LINES = 40;
