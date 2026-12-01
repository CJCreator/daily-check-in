import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  ANONYMISE_CONFIRMATION_WORD,
  DATA_REQUEST_DEFAULT_DUE_DAYS,
  DEFAULT_RETENTION_YEARS,
  addYears,
  anonymisationEligibleFrom,
  dataRequestDueDate,
  isDataRequestOverdue,
  isDueForAnonymisation,
  isNotSwitchedOnError,
  parseNewDataRequest,
  todayIst,
  validateRetentionYears,
  type RetentionPerson,
} from "../../src/features/retention/pii-retention";

const root = join(import.meta.dir, "..", "..");
const sql = readFileSync(
  join(root, "drizzle", "migrations", "0137_pii_retention_and_data_requests.sql"),
  "utf8",
);
const serverFns = readFileSync(
  join(root, "src", "lib", "data-request.functions.ts"),
  "utf8",
);

/** 06:00 UTC is 11:30 IST on the same calendar day. */
const at = (date: string) => new Date(`${date}T06:00:00Z`);

const former: RetentionPerson = {
  active: false,
  archived: true,
  exitDate: "2018-03-15",
  alumniAccessUntil: null,
  alreadyAnonymised: false,
};

describe("retention_years setting", () => {
  test("defaults to 8 years until the CA confirms", () => {
    expect(DEFAULT_RETENTION_YEARS).toBe(8);
    expect(sql).toContain("retention_years integer NOT NULL DEFAULT 8");
    expect(sql).toMatch(/INSERT INTO public\.pii_retention_settings[\s\S]*VALUES \(true, 8\)/);
  });

  test("accepts whole years between 3 and 30 only", () => {
    expect(validateRetentionYears(8)).toBeNull();
    expect(validateRetentionYears(3)).toBeNull();
    expect(validateRetentionYears(2)).not.toBeNull();
    expect(validateRetentionYears(31)).not.toBeNull();
    expect(validateRetentionYears(7.5)).not.toBeNull();
  });
});

describe("calendar arithmetic (mirrors Postgres)", () => {
  test("adds calendar years, clamping 29 February", () => {
    expect(addYears("2018-03-15", 8)).toBe("2026-03-15");
    expect(addYears("2024-02-29", 1)).toBe("2025-02-28");
    expect(addYears("2024-02-29", 8)).toBe("2032-02-29");
  });

  test("eligible only from the day after exit date + retention years", () => {
    expect(anonymisationEligibleFrom("2018-03-15", 8)).toBe("2026-03-16");
    expect(anonymisationEligibleFrom("2024-02-29", 1)).toBe("2025-03-01");
  });

  test("uses the IST calendar day", () => {
    // 19:00 UTC on 15 March is 00:30 IST on 16 March.
    expect(todayIst(new Date("2026-03-15T19:00:00Z"))).toBe("2026-03-16");
    expect(todayIst(new Date("2026-03-15T18:00:00Z"))).toBe("2026-03-15");
  });
});

describe("who is due for anonymisation", () => {
  test("not on the anniversary, yes the day after", () => {
    expect(isDueForAnonymisation(former, 8, at("2026-03-14"))).toBe(false);
    expect(isDueForAnonymisation(former, 8, at("2026-03-15"))).toBe(false);
    expect(isDueForAnonymisation(former, 8, at("2026-03-16"))).toBe(true);
  });

  test("the IST midnight boundary decides, not UTC", () => {
    expect(
      isDueForAnonymisation(former, 8, new Date("2026-03-15T18:00:00Z")),
    ).toBe(false);
    expect(
      isDueForAnonymisation(former, 8, new Date("2026-03-15T19:00:00Z")),
    ).toBe(true);
  });

  test("a current employee is never due, however old the exit date", () => {
    expect(
      isDueForAnonymisation({ ...former, active: true }, 8, at("2040-01-01")),
    ).toBe(false);
    expect(
      isDueForAnonymisation({ ...former, archived: false }, 8, at("2040-01-01")),
    ).toBe(false);
  });

  test("no exit date means never due", () => {
    expect(
      isDueForAnonymisation({ ...former, exitDate: null }, 8, at("2040-01-01")),
    ).toBe(false);
  });

  test("alumni access still open or already anonymised means not due", () => {
    expect(
      isDueForAnonymisation(
        { ...former, alumniAccessUntil: "2041-01-01T00:00:00Z" },
        8,
        at("2040-01-01"),
      ),
    ).toBe(false);
    expect(
      isDueForAnonymisation(
        { ...former, alumniAccessUntil: "2019-01-01T00:00:00Z" },
        8,
        at("2040-01-01"),
      ),
    ).toBe(true);
    expect(
      isDueForAnonymisation(
        { ...former, alreadyAnonymised: true },
        8,
        at("2040-01-01"),
      ),
    ).toBe(false);
  });

  test("a longer retention period pushes the date out", () => {
    expect(isDueForAnonymisation(former, 10, at("2026-03-16"))).toBe(false);
    expect(isDueForAnonymisation(former, 10, at("2028-03-16"))).toBe(true);
  });
});

describe("Data Request log", () => {
  test("due date defaults to the configured number of days", () => {
    expect(DATA_REQUEST_DEFAULT_DUE_DAYS).toBe(30);
    expect(dataRequestDueDate("2026-12-01")).toBe("2026-12-31");
    expect(dataRequestDueDate("2026-01-31", 30)).toBe("2026-03-02");
  });

  test("overdue only while open and after the due date in IST", () => {
    const r = { status: "open" as const, due_on: "2026-12-10" };
    expect(isDataRequestOverdue(r, at("2026-12-10"))).toBe(false);
    expect(isDataRequestOverdue(r, at("2026-12-11"))).toBe(true);
    expect(
      isDataRequestOverdue({ ...r, status: "completed" }, at("2027-01-01")),
    ).toBe(false);
  });

  test("validates a new request", () => {
    const ok = parseNewDataRequest({
      requesterName: "  Asha  ",
      requestType: "erase",
      receivedOn: "2026-12-01",
    });
    expect(ok.requesterName).toBe("Asha");
    expect(ok.dueOn).toBe("2026-12-31");
    expect(ok.employeeId).toBeNull();
    expect(() =>
      parseNewDataRequest({ requesterName: "", requestType: "see", receivedOn: "2026-12-01" }),
    ).toThrow();
    expect(() =>
      parseNewDataRequest({ requesterName: "A", requestType: "delete", receivedOn: "2026-12-01" }),
    ).toThrow();
    expect(() =>
      parseNewDataRequest({
        requesterName: "A",
        requestType: "see",
        receivedOn: "2026-12-01",
        dueOn: "2026-11-30",
      }),
    ).toThrow();
    expect(() =>
      parseNewDataRequest({ requesterName: "A", requestType: "see", receivedOn: "2026-02-30" }),
    ).toThrow();
  });

  test("only see, correct and erase are allowed, and the log cannot be deleted", () => {
    expect(sql).toContain("request_type IN ('see', 'correct', 'erase')");
    expect(sql).toContain("Data requests are a log and cannot be deleted.");
    expect(sql).toMatch(/GRANT SELECT, INSERT, UPDATE ON public\.data_requests TO service_role/);
  });
});

describe("before the migration is applied", () => {
  test("missing tables and functions read as not switched on", () => {
    expect(isNotSwitchedOnError({ code: "42P01" })).toBe(true);
    expect(isNotSwitchedOnError({ code: "PGRST205" })).toBe(true);
    expect(isNotSwitchedOnError({ code: "PGRST202" })).toBe(true);
    expect(isNotSwitchedOnError({ code: "42883" })).toBe(true);
    expect(isNotSwitchedOnError({ code: "23505", message: "duplicate" })).toBe(false);
    expect(isNotSwitchedOnError(null)).toBe(false);
  });

  test("the server answers 'not switched on' instead of failing", () => {
    expect(serverFns).toContain("return { available: false }");
    expect(serverFns).toContain("isNotSwitchedOnError");
  });
});

describe("migration 0137 safety", () => {
  const tables = [
    "pii_retention_settings",
    "pii_anonymised_employees",
    "data_requests",
  ];

  test("RLS on every new table, and no browser role holds any privilege", () => {
    for (const t of tables) {
      expect(sql).toContain(`ALTER TABLE public.${t} ENABLE ROW LEVEL SECURITY;`);
      expect(sql).toContain(`REVOKE ALL ON public.${t} FROM PUBLIC, anon, authenticated;`);
    }
    expect(sql).not.toMatch(/GRANT [^;]* TO (anon|authenticated)/);
    expect(sql).not.toMatch(/CREATE POLICY/);
  });

  test("functions are for the service role only", () => {
    const fns = [...sql.matchAll(/CREATE OR REPLACE FUNCTION public\.(\w+)\(/g)].map(
      (m) => m[1],
    );
    expect(fns.length).toBeGreaterThan(0);
    for (const fn of fns) {
      expect(sql).toMatch(
        new RegExp(`REVOKE EXECUTE ON FUNCTION public\\.${fn}\\([^)]*\\) FROM PUBLIC, anon, authenticated;`),
      );
    }
    expect(sql).not.toContain("SECURITY DEFINER");
  });

  test("adds no schedule and never deletes or edits wage, attendance or payroll records", () => {
    expect(sql).not.toContain("cron.schedule");
    const protectedTables = [
      "payroll_runs",
      "payslips",
      "fnf_settlements",
      "employee_salary_history",
      "employee_tax_declarations",
      "attendance_entries",
      "work_sessions",
      "leave_requests",
      "leave_balances",
      "payroll_ytd_accumulators",
      "audit_logs",
    ];
    for (const t of protectedTables) {
      expect(sql).not.toMatch(new RegExp(`(UPDATE|DELETE FROM)\\s+public\\.${t}\\b`));
    }
    // Audit rows are only ever added.
    expect(sql).toContain("INSERT INTO public.audit_logs");
  });

  test("current employees and people inside the retention period are never candidates", () => {
    expect(sql).toContain("e.exit_date IS NOT NULL");
    expect(sql).toContain("AND NOT e.active");
    expect(sql).toContain(
      "(e.is_archived OR e.offboarding_status = 'settled_and_archived')",
    );
    expect(sql).toContain("make_interval(years => p.years)");
    expect(sql).toContain("(now() AT TIME ZONE 'Asia/Kolkata')::date");
  });

  test("anonymisation re-checks eligibility, clears the listed personal data and keeps claim receipts", () => {
    const fn = sql.slice(sql.indexOf("FUNCTION public.pii_anonymise_employee"));
    expect(fn).toContain("FROM public.pii_retention_candidates() c");
    for (const col of [
      "pan = NULL",
      "dob = NULL",
      "current_address = NULL",
      "permanent_address = NULL",
      "bank_account_number = NULL",
      "bank_ifsc = NULL",
    ]) {
      expect(fn).toContain(col);
    }
    expect(fn).toContain("UPDATE public.issued_letters");
    expect(fn).toContain("DELETE FROM public.employee_documents");
    expect(fn).toContain("reimbursement_claims rc WHERE rc.receipt_document_id = doc.id");
    expect(fn).toContain("to_regclass('public.bank_detail_changes')");
  });

  test("anonymising needs HR, a typed confirmation, and removes files before the record", () => {
    expect(ANONYMISE_CONFIRMATION_WORD).toBe("ANONYMISE");
    expect(serverFns).toContain('"people.edit"');
    expect(serverFns).not.toContain('"settings.manage"');
    const fn = serverFns.slice(serverFns.indexOf("anonymiseFormerEmployees"));
    expect(fn.indexOf(".remove(paths)")).toBeGreaterThan(0);
    expect(fn.indexOf(".remove(paths)")).toBeLessThan(
      fn.indexOf('"pii_anonymise_employee"'),
    );
  });
});
