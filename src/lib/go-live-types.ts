/**
 * Go-live readiness types, constants, labels and the text export. The checks are in go-live.ts.
 */
import {
  SCHEDULED_JOBS,
  type JobRun,
  type ScheduledJob,
} from "@/lib/cron-health";

export type ReadinessStatus = "pass" | "warn" | "fail" | "not_checked";

export type ReadinessArea =
  "access" | "people" | "company" | "calendar" | "operations" | "safety";

export const AREA_ORDER: ReadinessArea[] = [
  "access",
  "people",
  "company",
  "calendar",
  "operations",
  "safety",
];

export const AREA_LABELS: Record<ReadinessArea, string> = {
  access: "Access",
  people: "People",
  company: "Company",
  calendar: "Calendar and rules",
  operations: "Operations",
  safety: "Safety",
};

export type ReadinessCheck = {
  id: string;
  area: ReadinessArea;
  title: string;
  status: ReadinessStatus;
  /** One line: what was found, or what the check could not do. */
  explanation: string;
  count: number;
  /** At most MAX_EXAMPLES names. */
  examples: string[];
  /** The screen where this is fixed. */
  link: { to: string; label: string } | null;
};

export type Banner = "ready" | "ready_with_warnings" | "not_ready";

export const MAX_EXAMPLES = 10;

/** Cron secrets the code expects, in the same order as check C04 in scripts/verify-production.sql. */
export const EXPECTED_CRON_SECRETS = [
  "alumni_expiry",
  "approval_timeouts",
  "compoff_expiry",
  "document_expiry",
  "fnf_overdue",
  "leave_accrual",
  "leave_rollover",
  "offboarding_advance",
  "probation_review",
  "retention",
  "work_sessions",
] as const;

/** Jobs that record runs but are not on the system health screen. */
const EXTRA_JOBS: ScheduledJob[] = [
  { name: "alumni_expiry", label: "Alumni access expiry", everyHours: 24 },
  {
    name: "document_expiry",
    label: "Document expiry reminders",
    everyHours: 24,
  },
  { name: "probation_review", label: "Probation review", everyHours: 24 },
  { name: "retention", label: "Data retention", everyHours: 24 * 7 },
];

export const GO_LIVE_JOBS: ScheduledJob[] = [...SCHEDULED_JOBS, ...EXTRA_JOBS];

/** Where leave balances are loaded. Point at the import screen once it exists. */
export const BALANCES_FIX_LINK = {
  to: "/balances-import",
  label: "Open balances import",
};

export type ReadinessSnapshot = {
  /** ISO date in IST. */
  today: string;
  year: number;
  now: string;
  access: {
    activeAdmins: string[];
    /** Distinct active users who can confirm a payroll publish or an F&F settlement. */
    payrollConfirmers: string[];
    teamsWithoutLead: string[];
    managersWithoutTeam: string[];
    deactivatedWithElevatedRole: string[];
  };
  people: {
    activeCount: number;
    missingJoinDate: string[];
    missingTeam: string[];
    missingLocation: string[];
    missingBaseSalary: string[];
    missingTaxRegime: string[];
    missingApprover: string[];
  };
  company: {
    legalName: string | null;
    address: string | null;
    pan: string | null;
    tan: string | null;
    payslipTemplate: string | null;
    hasLogo: boolean;
  };
  calendar: {
    activeLocations: { id: string; name: string }[];
    /** Holidays dated in the current year; location null means every location. */
    holidayLocationIds: (string | null)[];
    weekOffRuleCount: number;
    leaveRuleCount: number;
    approvalCodesWithoutChain: string[];
    /** Missing (employee, leave code) rows for the current year, as "Name - CODE". */
    missingBalances: string[];
  };
  operations: {
    cronSecretNames: string[];
    jobRuns: JobRun[];
    appBaseUrl: string | null;
    notificationTemplateCount: number;
  };
  safety: {
    retentionPolicyCount: number;
    /** Finalized or published runs with no preparer recorded, as period labels. */
    runsWithoutPreparer: string[];
  };
};

export function check(
  base: Pick<ReadinessCheck, "id" | "area" | "title" | "link">,
  status: ReadinessStatus,
  explanation: string,
  items: string[] = [],
): ReadinessCheck {
  return {
    ...base,
    status,
    explanation,
    count: items.length,
    examples: items.slice(0, MAX_EXAMPLES),
  };
}

/** pass when the list is empty, otherwise the given failing status. */
export function listCheck(
  base: Pick<ReadinessCheck, "id" | "area" | "title" | "link">,
  items: string[],
  bad: "warn" | "fail",
  okText: string,
  badText: (n: number) => string,
): ReadinessCheck {
  return items.length === 0
    ? check(base, "pass", okText)
    : check(base, bad, badText(items.length), items);
}

export const plural = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

export const blank = (v: string | null | undefined) => !v || v.trim() === "";

export function isUsableBaseUrl(raw: string | null | undefined): boolean {
  if (blank(raw)) return false;
  try {
    const url = new URL(raw as string);
    const host = url.hostname.toLowerCase();
    return (
      url.protocol === "https:" &&
      host !== "localhost" &&
      host !== "127.0.0.1" &&
      host !== "[::1]" &&
      host !== "::1" &&
      !host.endsWith(".localhost")
    );
  } catch {
    return false;
  }
}

export function overallBanner(checks: ReadinessCheck[]): Banner {
  if (checks.some((c) => c.status === "fail")) return "not_ready";
  if (checks.some((c) => c.status === "warn")) return "ready_with_warnings";
  return "ready";
}

export const BANNER_LABELS: Record<Banner, string> = {
  ready: "Ready",
  ready_with_warnings: "Ready with warnings",
  not_ready: "Not ready",
};

export const STATUS_LABELS: Record<ReadinessStatus, string> = {
  pass: "Pass",
  warn: "Warn",
  fail: "Fail",
  not_checked: "Not checked",
};

export function countByStatus(
  checks: ReadinessCheck[],
): Record<ReadinessStatus, number> {
  const out: Record<ReadinessStatus, number> = {
    pass: 0,
    warn: 0,
    fail: 0,
    not_checked: 0,
  };
  for (const c of checks) out[c.status] += 1;
  return out;
}

/** Plain text for the cutover record. */
export function readinessToText(
  checks: ReadinessCheck[],
  generatedAt: string,
): string {
  const lines = [
    `CheckInDaily go-live readiness, ${generatedAt}`,
    `Overall: ${BANNER_LABELS[overallBanner(checks)]}`,
    "",
  ];
  for (const area of AREA_ORDER) {
    lines.push(AREA_LABELS[area].toUpperCase());
    for (const c of checks.filter((x) => x.area === area)) {
      lines.push(
        `[${STATUS_LABELS[c.status].toUpperCase()}] ${c.title}: ${c.explanation}${c.status === "pass" || c.status === "not_checked" ? "" : ` (${c.count} affected)`}`,
      );
      if (c.examples.length > 0)
        lines.push(`    e.g. ${c.examples.join("; ")}`);
      if (c.link && c.status !== "pass") lines.push(`    Fix at ${c.link.to}`);
    }
    lines.push("");
  }
  return lines.join("\n").trimEnd();
}
