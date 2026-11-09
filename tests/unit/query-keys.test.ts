import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  queryKeys,
  REFERENCE_DATA_TTL_MS,
  USER_SESSION_TTL_MS,
  DYNAMIC_DATA_TTL_MS,
} from "@/lib/queryKeys";
import {
  codesQuery,
  companyProfileQuery,
  holidaysQuery,
  salaryRulesQuery,
  teamsQuery,
} from "@/lib/data";

describe("Shared Data Access & Query Keys (Ticket 10)", () => {
  describe("1. Reference Data TTL & Caching", () => {
    it("defines 5-minute (300,000 ms) TTL for reference data", () => {
      expect(REFERENCE_DATA_TTL_MS).toBe(5 * 60 * 1000);
      expect(USER_SESSION_TTL_MS).toBe(60 * 1000);
      expect(DYNAMIC_DATA_TTL_MS).toBe(0);
    });

    it("applies 5-minute staleTime to attendance codes query", () => {
      expect(codesQuery.staleTime).toBe(5 * 60 * 1000);
    });

    it("applies 5-minute staleTime to holidays query", () => {
      expect(holidaysQuery.staleTime).toBe(5 * 60 * 1000);
    });

    it("applies 5-minute staleTime to salary rules query", () => {
      expect(salaryRulesQuery.staleTime).toBe(5 * 60 * 1000);
    });

    it("applies 5-minute staleTime to company profile query", () => {
      expect(companyProfileQuery.staleTime).toBe(5 * 60 * 1000);
    });

    it("applies 5-minute staleTime to teams query", () => {
      expect(teamsQuery.staleTime).toBe(5 * 60 * 1000);
    });
  });

  describe("2. Canonical Query Key Factories", () => {
    it("generates stable identity & auth keys", () => {
      expect(queryKeys.me()).toEqual(["me"]);
      expect(queryKeys.roles()).toEqual(["all-roles"]);
      expect(queryKeys.isSkipLevelOverrider("emp-1")).toEqual([
        "is-skip-level-overrider",
        "emp-1",
      ]);
      expect(queryKeys.managedTeams("emp-2")).toEqual([
        "managed-teams",
        "emp-2",
      ]);
    });

    it("generates reference data keys", () => {
      expect(queryKeys.companyProfile()).toEqual(["company_profile"]);
      expect(queryKeys.codes()).toEqual(["codes"]);
      expect(queryKeys.holidays()).toEqual(["holidays"]);
      expect(queryKeys.salaryRules()).toEqual(["salary-rules"]);
      expect(queryKeys.teams()).toEqual(["teams"]);
      expect(queryKeys.employees()).toEqual(["employees"]);
      expect(queryKeys.chains()).toEqual(["chains"]);
    });

    it("generates scoped attendance entries keys", () => {
      expect(queryKeys.entries.all()).toEqual(["entries"]);
      expect(queryKeys.entries.month("2026-10", "emp-10")).toEqual([
        "entries",
        "2026-10",
        "emp-10",
      ]);
      expect(queryKeys.entries.month("2026-10", null)).toEqual([
        "entries",
        "2026-10",
        "all",
      ]);
      expect(queryKeys.entries.day("2026-10-21")).toEqual([
        "entries",
        "day",
        "2026-10-21",
      ]);
    });

    it("generates scoped request and approval keys", () => {
      expect(queryKeys.requests.all()).toEqual(["requests"]);
      expect(queryKeys.requests.mine("emp-5")).toEqual([
        "requests",
        "mine",
        "emp-5",
      ]);
      expect(queryKeys.requests.mine(null)).toEqual([
        "requests",
        "mine",
        "none",
      ]);
      expect(queryKeys.requests.scoped()).toEqual(["requests", "scope"]);
      expect(queryKeys.requests.details("req-99")).toEqual([
        "requests",
        "detail",
        "req-99",
      ]);
    });

    it("generates payroll and payslip keys", () => {
      expect(queryKeys.payrollRuns()).toEqual(["payroll-runs"]);
      expect(queryKeys.payslips.mine("emp-1")).toEqual([
        "payslips",
        "mine",
        "emp-1",
      ]);
      expect(queryKeys.payslips.run("run-42")).toEqual([
        "payslips",
        "run",
        "run-42",
      ]);
      expect(queryKeys.payslips.runEmployeeKeys(["run-2", "run-1"])).toEqual([
        "payslips",
        "run-employee-keys",
        "run-1,run-2",
      ]);
    });
  });
});

/** Source text of one top-level export in data.ts (up to the next top-level export). */
function exportBlock(source: string, name: string): string {
  const start = source.search(new RegExp(`export (const|function) ${name}\\b`));
  expect(start).toBeGreaterThanOrEqual(0);
  const rest = source.slice(start + 1);
  const next = rest.search(/\nexport /);
  return next === -1
    ? source.slice(start)
    : source.slice(start, start + 1 + next);
}

function readSource(rel: string): string {
  return readFileSync(
    join((import.meta as ImportMeta & { dir: string }).dir, "../..", rel),
    "utf8",
  );
}

describe("REM-034 client data layer (FE-13, FE-15, FE-16)", () => {
  it("FE-13: company profile query uses the canonical queryKeys factory key", () => {
    expect(companyProfileQuery.queryKey).toEqual(queryKeys.companyProfile());
  });

  it("FE-13: organisation save and logo upload invalidate the header's company profile key", () => {
    const orgRoute = readSource(
      "src/routes/_authenticated/settings_.organization.tsx",
    );
    const logoHook = readSource("src/features/settings/useCompanyLogo.ts");
    expect(orgRoute).toContain("queryKeys.companyProfile()");
    expect(logoHook).toContain("queryKeys.companyProfile()");
    expect(logoHook).not.toContain('["company_profile"]');
  });

  it("FE-15: meQuery throws on a failed employee or role lookup instead of returning an unlinked account", () => {
    const block = exportBlock(readSource("src/lib/data.ts"), "meQuery");
    expect(block).toMatch(/employeeError[\s\S]*throw/);
    expect(block).toMatch(/roleError[\s\S]*throw/);
  });

  it("FE-15: payslip run employee keys do not swallow errors into an empty list", () => {
    const block = exportBlock(
      readSource("src/lib/data.ts"),
      "payslipRunEmployeeKeysQuery",
    );
    expect(block).not.toMatch(/catch\s*(\([^)]*\))?\s*\{\s*return \[\]/);
  });

  it("FE-16: the seven capped queries page through fetchAll", () => {
    const source = readSource("src/lib/data.ts");
    for (const name of [
      "employeesQuery",
      "rolesQuery",
      "leaveBalancesQuery",
      "payrollRunsQuery",
      "myRequestsQuery",
      "runPayslipsQuery",
      "myPayslipsQuery",
    ]) {
      expect(exportBlock(source, name)).toContain("fetchAll");
    }
  });
});
