import { describe, expect, it } from "bun:test";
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
