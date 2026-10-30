/**
 * Go-live readiness: a plain snapshot of the data (gathered by go-live.functions.ts) turned into a
 * checklist. No database access here, so every check can be tested with a small snapshot.
 * Types, constants, labels and the text export live in go-live-types.ts and are re-exported here.
 */
import { assessJobHealth } from "@/lib/cron-health";
import {
  BALANCES_FIX_LINK,
  EXPECTED_CRON_SECRETS,
  GO_LIVE_JOBS,
  blank,
  check,
  isUsableBaseUrl,
  listCheck,
  plural,
  type ReadinessCheck,
  type ReadinessSnapshot,
} from "@/lib/go-live-types";

export * from "@/lib/go-live-types";

function accessChecks(s: ReadinessSnapshot): ReadinessCheck[] {
  const area = "access" as const;
  const roles = { to: "/access", label: "Open Roles & access" };
  const a = s.access;
  const confirmers = a.payrollConfirmers.length;
  return [
    a.activeAdmins.length > 0
      ? check(
          {
            id: "access.admin",
            area,
            title: "An active admin exists",
            link: roles,
          },
          "pass",
          `${plural(a.activeAdmins.length, "active admin", "active admins")}.`,
          a.activeAdmins,
        )
      : check(
          {
            id: "access.admin",
            area,
            title: "An active admin exists",
            link: roles,
          },
          "fail",
          "No active user holds the admin role, so nobody can manage access or system health.",
        ),
    confirmers >= 2
      ? check(
          {
            id: "access.second_person",
            area,
            title: "Two people can confirm payroll and F&F",
            link: roles,
          },
          "pass",
          `${confirmers} active users can confirm a payroll publish or F&F settlement.`,
          a.payrollConfirmers,
        )
      : check(
          {
            id: "access.second_person",
            area,
            title: "Two people can confirm payroll and F&F",
            link: roles,
          },
          "fail",
          confirmers === 1
            ? "Only one active user can confirm a payroll publish or F&F settlement, so the second-person rule cannot be met."
            : "Nobody active can confirm a payroll publish or F&F settlement.",
          a.payrollConfirmers,
        ),
    listCheck(
      {
        id: "access.team_leads",
        area,
        title: "Every team has a lead",
        link: { to: "/employees", label: "Open directory and teams" },
      },
      a.teamsWithoutLead,
      "warn",
      "Every team has a lead.",
      (n) =>
        `${plural(n, "team has", "teams have")} no lead, so approvals skip that stage.`,
    ),
    listCheck(
      {
        id: "access.managers",
        area,
        title: "Every manager manages a team",
        link: roles,
      },
      a.managersWithoutTeam,
      "warn",
      "Every manager manages at least one team.",
      (n) => `${plural(n, "manager manages", "managers manage")} no team.`,
    ),
    listCheck(
      {
        id: "access.deactivated",
        area,
        title: "No deactivated employee keeps an elevated role",
        link: roles,
      },
      a.deactivatedWithElevatedRole,
      "warn",
      "No deactivated employee holds an elevated role.",
      (n) =>
        `${plural(n, "deactivated employee still holds", "deactivated employees still hold")} an elevated role.`,
    ),
  ];
}

function peopleChecks(s: ReadinessSnapshot): ReadinessCheck[] {
  const area = "people" as const;
  const dir = { to: "/employees", label: "Open directory and teams" };
  const salary = {
    to: "/employees/bulk-salaries",
    label: "Open bulk salaries",
  };
  const p = s.people;
  return [
    listCheck(
      {
        id: "people.join_date",
        area,
        title: "Every active employee has a join date",
        link: dir,
      },
      p.missingJoinDate,
      "fail",
      "Every active employee has a join date.",
      (n) =>
        `${plural(n, "active employee has", "active employees have")} no join date.`,
    ),
    listCheck(
      {
        id: "people.team",
        area,
        title: "Every active employee has a team",
        link: dir,
      },
      p.missingTeam,
      "fail",
      "Every active employee is in a team.",
      (n) =>
        `${plural(n, "active employee is", "active employees are")} not in a team.`,
    ),
    listCheck(
      {
        id: "people.location",
        area,
        title: "Every active employee has a location",
        link: dir,
      },
      p.missingLocation,
      "warn",
      "Every active employee has a location.",
      (n) =>
        `${plural(n, "active employee has", "active employees have")} no location, so no holiday calendar applies.`,
    ),
    listCheck(
      {
        id: "people.salary",
        area,
        title: "Every active employee has a base salary",
        link: salary,
      },
      p.missingBaseSalary,
      "warn",
      "Every active employee has a base salary.",
      (n) =>
        `${plural(n, "active employee has", "active employees have")} no base salary and would be paid nothing.`,
    ),
    listCheck(
      {
        id: "people.tax_regime",
        area,
        title: "Every active employee has a tax regime",
        link: dir,
      },
      p.missingTaxRegime,
      "warn",
      "Every active employee has a tax regime declaration or the default.",
      (n) =>
        `${plural(n, "active employee has", "active employees have")} no tax regime.`,
    ),
    listCheck(
      {
        id: "people.approver",
        area,
        title: "Every active employee has an approver",
        link: dir,
      },
      p.missingApprover,
      "warn",
      "Every active employee has a reporting manager or team lead.",
      (n) =>
        `${plural(n, "active employee has", "active employees have")} no reporting manager or team lead who can approve.`,
    ),
  ];
}

function companyChecks(s: ReadinessSnapshot): ReadinessCheck[] {
  const area = "company" as const;
  const link = {
    to: "/settings/organization",
    label: "Open Organization and payslips",
  };
  const c = s.company;
  const missing = [
    blank(c.address) ? "Address" : null,
    blank(c.pan) ? "PAN" : null,
    blank(c.tan) ? "TAN" : null,
  ].filter((x): x is string => x !== null);
  return [
    blank(c.legalName)
      ? check(
          { id: "company.name", area, title: "Company name is set", link },
          "fail",
          "The company profile has no name; payslips and letters would print without it.",
        )
      : check(
          { id: "company.name", area, title: "Company name is set", link },
          "pass",
          "The company name is set.",
        ),
    listCheck(
      {
        id: "company.statutory",
        area,
        title: "Address, PAN and TAN are set",
        link,
      },
      missing,
      "warn",
      "Address, PAN and TAN are set.",
      (n) =>
        `${plural(n, "company detail is", "company details are")} missing.`,
    ),
    blank(c.payslipTemplate)
      ? check(
          {
            id: "company.payslip",
            area,
            title: "Payslip template is set",
            link,
          },
          "warn",
          "No payslip title is configured.",
        )
      : check(
          {
            id: "company.payslip",
            area,
            title: "Payslip template is set",
            link,
          },
          "pass",
          "A payslip template is configured.",
        ),
    c.hasLogo
      ? check(
          {
            id: "company.logo",
            area,
            title: "Letterhead logo is uploaded",
            link,
          },
          "pass",
          "A logo is uploaded.",
        )
      : check(
          {
            id: "company.logo",
            area,
            title: "Letterhead logo is uploaded",
            link,
          },
          "warn",
          "No logo is uploaded (optional); letters print without a letterhead.",
        ),
  ];
}

function calendarChecks(s: ReadinessSnapshot): ReadinessCheck[] {
  const area = "calendar" as const;
  const c = s.calendar;
  const holidayLink = { to: "/holidays", label: "Open holidays" };
  const companyWide = c.holidayLocationIds.some((id) => id === null);
  const withHolidays = new Set(
    c.holidayLocationIds.filter((id) => id !== null),
  );
  const noHolidays = companyWide
    ? []
    : c.activeLocations
        .filter((l) => !withHolidays.has(l.id))
        .map((l) => l.name);
  const codesLink = { to: "/chains", label: "Open approval chains" };
  const balanceLink = BALANCES_FIX_LINK;
  return [
    listCheck(
      {
        id: "calendar.holidays",
        area,
        title: `Holidays exist for ${s.year} at every location`,
        link: holidayLink,
      },
      noHolidays,
      "fail",
      `Every active location has holidays for ${s.year}.`,
      (n) =>
        `${plural(n, "active location has", "active locations have")} no holidays for ${s.year}; attendance and payroll would treat holidays as working days.`,
    ),
    c.weekOffRuleCount > 0
      ? check(
          {
            id: "calendar.week_offs",
            area,
            title: "Week-off rules exist",
            link: { to: "/salary-rules", label: "Open salary rules" },
          },
          "pass",
          "Week-off rules are configured.",
        )
      : check(
          {
            id: "calendar.week_offs",
            area,
            title: "Week-off rules exist",
            link: { to: "/salary-rules", label: "Open salary rules" },
          },
          "warn",
          "No week-off rule is configured; the five-day default would apply.",
        ),
    c.leaveRuleCount > 0
      ? check(
          {
            id: "calendar.leave_rules",
            area,
            title: "Leave rules exist",
            link: { to: "/policies", label: "Open policies" },
          },
          "pass",
          `${plural(c.leaveRuleCount, "leave rule", "leave rules")} configured.`,
        )
      : check(
          {
            id: "calendar.leave_rules",
            area,
            title: "Leave rules exist",
            link: { to: "/policies", label: "Open policies" },
          },
          "fail",
          "No leave rule is configured, so no leave can be balanced or accrued.",
        ),
    listCheck(
      {
        id: "calendar.chains",
        area,
        title: "Codes that need approval have an approval chain",
        link: codesLink,
      },
      c.approvalCodesWithoutChain,
      "fail",
      "Every attendance code that needs approval has a chain with at least one stage.",
      (n) =>
        `${plural(n, "code needs", "codes need")} approval but ${n === 1 ? "has" : "have"} no chain with a stage, so requests cannot be approved.`,
    ),
    listCheck(
      {
        id: "calendar.balances",
        area,
        title: `Leave balances exist for ${s.year}`,
        link: balanceLink,
      },
      c.missingBalances,
      "warn",
      `Every active employee has a ${s.year} balance row for each leave code that uses balances.`,
      (n) =>
        `${plural(n, "balance row is", "balance rows are")} missing for ${s.year}.`,
    ),
  ];
}

function operationsChecks(s: ReadinessSnapshot): ReadinessCheck[] {
  const area = "operations" as const;
  const o = s.operations;
  const health = { to: "/system-health", label: "Open System Health" };
  const have = new Set(o.cronSecretNames);
  const missingSecrets = EXPECTED_CRON_SECRETS.filter((n) => !have.has(n));

  const jobs = assessJobHealth(GO_LIVE_JOBS, o.jobRuns, new Date(s.now));
  const failing = jobs.filter((j) => j.state === "failing");
  const quiet = jobs.filter(
    (j) => j.state === "never_run" || j.state === "overdue",
  );
  const jobBase = {
    id: "operations.jobs",
    area,
    title: "Scheduled jobs have run recently",
    link: health,
  };
  let jobCheck: ReadinessCheck;
  if (failing.length > 0) {
    jobCheck = check(
      jobBase,
      "fail",
      `${plural(failing.length, "scheduled job's", "scheduled jobs'")} last run failed.`,
      failing.map((j) => `${j.job.label}: ${j.message}`),
    );
  } else if (quiet.length > 0) {
    jobCheck = check(
      jobBase,
      "warn",
      `${plural(quiet.length, "scheduled job has", "scheduled jobs have")} not run when expected (monthly and annual jobs may be waiting for their first date).`,
      quiet.map((j) => `${j.job.label}: ${j.message}`),
    );
  } else {
    jobCheck = check(
      jobBase,
      "pass",
      "Every scheduled job has a recent successful run.",
    );
  }

  const urlBase = {
    id: "operations.base_url",
    area,
    title: "App base URL is a public https address",
    link: health,
  };
  return [
    listCheck(
      {
        id: "operations.cron_secrets",
        area,
        title: "Every cron secret is present",
        link: health,
      },
      [...missingSecrets],
      "fail",
      "Every cron secret the code expects is present.",
      (n) =>
        `${plural(n, "cron secret is", "cron secrets are")} missing, so those scheduled jobs are refused.`,
    ),
    jobCheck,
    isUsableBaseUrl(o.appBaseUrl)
      ? check(
          urlBase,
          "pass",
          "app_config.app_base_url is set to an https address.",
        )
      : check(
          urlBase,
          "fail",
          blank(o.appBaseUrl)
            ? "app_config.app_base_url is not set; scheduled jobs and email links have no address to call."
            : `app_config.app_base_url is ${o.appBaseUrl}, which is not a public https address.`,
        ),
    o.notificationTemplateCount > 0
      ? check(
          {
            id: "operations.templates",
            area,
            title: "Notification templates exist",
            link: {
              to: "/settings/organization",
              label: "Open Organization and payslips",
            },
          },
          "pass",
          `${plural(o.notificationTemplateCount, "template", "templates")} configured.`,
        )
      : check(
          {
            id: "operations.templates",
            area,
            title: "Notification templates exist",
            link: {
              to: "/settings/organization",
              label: "Open Organization and payslips",
            },
          },
          "warn",
          "No notification template exists, so emails fall back to plain defaults.",
        ),
  ];
}

function safetyChecks(s: ReadinessSnapshot): ReadinessCheck[] {
  const area = "safety" as const;
  const health = { to: "/system-health", label: "Open System Health" };
  const f = s.safety;
  return [
    check(
      {
        id: "safety.audit_triggers",
        area,
        title: "Audit log is append-only",
        link: health,
      },
      "not_checked",
      "Cannot be read from the app. Run: select tgname, tgenabled from pg_trigger where tgrelid = 'public.audit_logs'::regclass and not tgisinternal (expect audit_logs_no_update_delete and audit_logs_no_truncate, enabled 'O').",
    ),
    f.retentionPolicyCount > 0
      ? check(
          {
            id: "safety.retention",
            area,
            title: "Retention policies are seeded",
            link: { to: "/data-retention", label: "Open Data Retention" },
          },
          "pass",
          `${plural(f.retentionPolicyCount, "retention policy", "retention policies")} seeded.`,
        )
      : check(
          {
            id: "safety.retention",
            area,
            title: "Retention policies are seeded",
            link: { to: "/data-retention", label: "Open Data Retention" },
          },
          "warn",
          "No retention policy is seeded.",
        ),
    listCheck(
      {
        id: "safety.pre_two_person",
        area,
        title: "No payroll run was finalized before the two-person rule",
        link: { to: "/payroll-runs", label: "Open payroll runs" },
      },
      f.runsWithoutPreparer,
      "warn",
      "Every finalized payroll run records who prepared it.",
      (n) =>
        `${plural(n, "finalized run has", "finalized runs have")} no preparer recorded; re-run payroll for those months before relying on them.`,
    ),
    check(
      {
        id: "safety.rls",
        area,
        title: "Row-level security is on for every table",
        link: health,
      },
      "not_checked",
      "Cannot be read from the app. Run check B02 in scripts/verify-production.sql (expect none).",
    ),
  ];
}

export function evaluateReadiness(s: ReadinessSnapshot): ReadinessCheck[] {
  return [
    ...accessChecks(s),
    ...peopleChecks(s),
    ...companyChecks(s),
    ...calendarChecks(s),
    ...operationsChecks(s),
    ...safetyChecks(s),
  ];
}
