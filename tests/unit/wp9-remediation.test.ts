import { setDefaultTimeout } from "bun:test";

import { describe, expect, it } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { readReportSources } from "./report-sources";

// This file reads many source files (or runs a linter); on a busy machine that can take
// longer than the default 5 s per test.
setDefaultTimeout(30_000);

describe("WP9 Remediation Suite (F12, F13, F49, F52, F60, F63, F64)", () => {
  describe("F12: Design system token conformance", () => {
    it("eliminates non-conforming rounded-lg/xl/2xl, shadow-md/lg/xl, and bg-gradient in src/components and src/routes outside components/ui", () => {
      const dirs = [
        path.resolve(process.cwd(), "src/components"),
        path.resolve(process.cwd(), "src/routes"),
      ];
      const disallowed =
        /\b(rounded-(?:lg|xl|2xl)|shadow-(?:md|lg|xl)|bg-gradient)\b/;
      const violations: string[] = [];

      function walk(dir: string) {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            if (entry.name === "ui") continue; // allowed UI component primitives
            walk(full);
          } else if (
            entry.name.endsWith(".tsx") ||
            entry.name.endsWith(".ts")
          ) {
            const content = fs.readFileSync(full, "utf8");
            const lines = content.split("\n");
            lines.forEach((line, idx) => {
              if (
                disallowed.test(line) &&
                !line.includes("allowed exception")
              ) {
                violations.push(
                  `${path.relative(process.cwd(), full)}:${idx + 1}: ${line.trim()}`,
                );
              }
            });
          }
        }
      }

      for (const d of dirs) walk(d);
      expect(violations).toEqual([]);
    });
  });

  describe("F49: Server-side validation for configuration writes", () => {
    it("ensures zero direct .insert, .update, .upsert, or .delete calls on configuration tables from src/routes", () => {
      const routesDir = path.resolve(process.cwd(), "src/routes");
      const configTables = [
        "attendance_codes",
        "approval_chains",
        "approval_chain_stages",
        "salary_rules",
        "teams",
        "leave_rules",
        "company_holidays",
        "company_profile",
        "notification_templates",
        "attendance_entries",
      ];
      const violations: string[] = [];

      function walk(dir: string) {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            walk(full);
          } else if (
            entry.name.endsWith(".tsx") ||
            entry.name.endsWith(".ts")
          ) {
            const content = fs.readFileSync(full, "utf8");
            for (const table of configTables) {
              const regex = new RegExp(
                `from\\(["'\`]${table}["'\`]\\)\\s*\\.(?:insert|update|upsert|delete)\\(`,
                "g",
              );
              if (regex.test(content)) {
                violations.push(
                  `${path.relative(process.cwd(), full)} directly mutates ${table}`,
                );
              }
            }
          }
        }
      }

      walk(routesDir);
      expect(violations).toEqual([]);
    });

    it("chains.tsx provides impact preview query and displays impact warning when pending requests exist", () => {
      const chainsPath = path.resolve(
        process.cwd(),
        "src/routes/_authenticated/chains.tsx",
      );
      const content = fs.readFileSync(chainsPath, "utf8");
      expect(content).toContain("previewChainImpact");
      expect(content).toContain("Impact Preview:");
      expect(content).toContain("saveApprovalChainServer");
      expect(content).toContain("deleteApprovalChainServer");
    });

    it("codes.tsx uses server functions for save, delete, and archive mutations", () => {
      const codesPath = path.resolve(
        process.cwd(),
        "src/routes/_authenticated/codes.tsx",
      );
      const content = fs.readFileSync(codesPath, "utf8");
      expect(content).toContain("saveAttendanceCode");
      expect(content).toContain("deleteAttendanceCode");
      expect(content).toContain("toggleArchiveAttendanceCode");
      expect(content).not.toContain('from("attendance_codes")');
    });

    it("mark.tsx does not delete attendance_entries directly and offers no clearing (owner decision: corrections go through a request)", () => {
      const markPath = path.resolve(
        process.cwd(),
        "src/routes/_authenticated/mark.tsx",
      );
      const content = fs.readFileSync(markPath, "utf8");
      expect(content).not.toContain("clearAttendanceEntry");
      expect(content).not.toContain('from("attendance_entries")');
    });

    it("payroll-runs.tsx renders items_requiring_attention alert banner for unclassified attendance codes", () => {
      const attentionPanelPath = path.resolve(
        process.cwd(),
        "src/features/payroll/components/AttentionPanel.tsx",
      );
      const content = fs
        .readFileSync(attentionPanelPath, "utf8")
        .replace(/\s+/g, " ");
      expect(content).toContain("items_requiring_attention");
      expect(content).toContain("code(s) defaulted to Loss of Pay");
    });
  });

  describe("F52: Font privacy, popup blockers, error boundaries, and query error handling", () => {
    it("loads zero third-party Google Fonts stylesheets or preconnects in __root.tsx", () => {
      const rootPath = path.resolve(process.cwd(), "src/routes/__root.tsx");
      const content = fs.readFileSync(rootPath, "utf8");
      expect(content).not.toContain("fonts.googleapis.com");
      expect(content).not.toContain("fonts.gstatic.com");
    });

    it("excludes third-party fonts domains from CSP in server.ts", () => {
      const serverPath = path.resolve(process.cwd(), "src/server.ts");
      const content = fs.readFileSync(serverPath, "utf8");
      expect(content).not.toContain("https://fonts.googleapis.com");
      expect(content).not.toContain("https://fonts.gstatic.com");
    });

    it("my-payslips.tsx uses programmatic anchor click to open payslip without triggering mobile popup blockers", () => {
      const payslipsPath = path.resolve(
        process.cwd(),
        "src/routes/_authenticated/my-payslips.tsx",
      );
      const content = fs.readFileSync(payslipsPath, "utf8");
      expect(content).toContain('document.createElement("a")');
      expect(content).toContain('a.target = "_blank"');
      expect(content).toContain("a.click()");
      expect(content).not.toMatch(/window\.open\(url,\s*["']_blank["']/);
    });

    it("ErrorBoundary hides stack traces and debug diagnostics in production", () => {
      const errorBoundaryPath = path.resolve(
        process.cwd(),
        "src/components/ErrorBoundary.tsx",
      );
      const content = fs.readFileSync(errorBoundaryPath, "utf8");
      expect(content).toContain("import.meta.env.DEV");
      expect(content).toContain(
        "import.meta.env.DEV ? error?.stack : undefined",
      );
    });

    it("NotificationBell and Home render user-friendly error states", () => {
      const bell = fs.readFileSync(
        path.resolve(process.cwd(), "src/components/NotificationBell.tsx"),
        "utf8",
      );
      expect(bell).toContain("Unable to load notifications");

      const home = fs.readFileSync(
        path.resolve(process.cwd(), "src/routes/_authenticated/home.tsx"),
        "utf8",
      );
      expect(home).toContain("Failed to load account profile");
    });
  });

  describe("F60: Report CSV export escaping & bulk progress", () => {
    it("escapes spreadsheet formula characters in CSV export", () => {
      const content = readReportSources();
      expect(content).toContain("/^[=+\\-@\\t\\r]/");
      expect(content).toContain("str = `'${str}`;");
    });
  });

  describe("F63: System Health sweep schedule display", () => {
    it("displays schedule in IST and contains zero references to pg_cron", () => {
      const content = [
        "src/routes/_authenticated/system-health.tsx",
        "src/features/system-health/SweepsTab.tsx",
        "src/features/system-health/DbHealthTab.tsx",
        "src/features/system-health/PerformanceTab.tsx",
      ]
        .map((p) => fs.readFileSync(path.resolve(process.cwd(), p), "utf8"))
        .join("\n");
      expect(content).toContain("06:50 AM IST Daily");
      expect(content).not.toContain("pg_cron");
    });

    it("keeps the IST calendar year for leave balances (now under Policies)", () => {
      const content = fs.readFileSync(
        path.resolve(
          process.cwd(),
          "src/components/policies/LeaveBalancesPanel.tsx",
        ),
        "utf8",
      );
      expect(content).toContain("getCurrentYearInIst()");
    });
  });

  describe("F64: My Payslips compliance assertions", () => {
    it("contains zero pulsing animations and no unverified Tax Compliant static claim", () => {
      const payslipsPath = path.resolve(
        process.cwd(),
        "src/routes/_authenticated/my-payslips.tsx",
      );
      const content = fs.readFileSync(payslipsPath, "utf8");
      expect(content).not.toContain("Tax Compliant");
      expect(content).not.toContain("animate-pulse");
    });
  });
});
