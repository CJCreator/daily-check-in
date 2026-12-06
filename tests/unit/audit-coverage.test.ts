/**
 * WP 3.6 coverage sweep. Sensitive paths must write an audit row, and where the action is
 * financial, a permission change or a pay or tax record change, the row is critical so a
 * failed audit write fails the action.
 *
 * The server-function handlers cannot be called without the framework, so the sweep has two
 * halves: the helper is exercised with an injected writer, and a source check pins the action
 * name and criticality at each call site. createPendingAccount takes its database as an
 * argument and is exercised for real.
 */
import { describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";

import {
  recordCriticalAudit,
  recordRoutineAudit,
  type AuditWriter,
} from "@/lib/audit-events.server";
import { createPendingAccount, type NewAccount } from "@/lib/onboarding.server";

const entry = {
  actorUserId: "u1",
  action: "x",
  entityType: "t",
  entityId: "1",
};

describe("audit helpers", () => {
  it("critical audit passes critical: true to the writer", async () => {
    const seen: unknown[][] = [];
    const write: AuditWriter = async (_db, e, o) => {
      seen.push([e, o]);
    };
    await recordCriticalAudit({}, entry, write);
    expect(seen).toEqual([[entry, { critical: true }]]);
  });

  it("critical audit propagates a failed write", async () => {
    const write: AuditWriter = async () => {
      throw new Error("audit down");
    };
    await expect(recordCriticalAudit({}, entry, write)).rejects.toThrow(
      "audit down",
    );
  });

  it("routine audit is not critical", async () => {
    const seen: unknown[] = [];
    await recordRoutineAudit({}, entry, async (_d, _e, o) => {
      seen.push(o);
    });
    expect(seen).toEqual([undefined]);
  });
});

const SRC = path.resolve(__dirname, "../../src/lib");

/**
 * The text of one exported server function or core function. Payroll handler bodies live
 * in payroll.server.ts as `<name>Core` (REM-046), so payroll.functions.ts entries also read
 * that module.
 */
function handlerSource(file: string, name: string): string {
  const candidates =
    file === "payroll.functions.ts" ? ["payroll.server.ts", file] : [file];
  for (const candidate of candidates) {
    const text = fs.readFileSync(path.join(SRC, candidate), "utf8");
    const start = text.search(
      new RegExp(
        `export (?:const|async function|function) ${name}(?:Core)?\\b`,
      ),
    );
    if (start < 0) continue;
    const rest = text.slice(start + 10);
    const next = rest.search(/\nexport (?:const|async function|function) /);
    return next < 0 ? rest : rest.slice(0, next);
  }
  expect(false, `export ${name} not found in ${candidates.join(", ")}`).toBe(
    true,
  );
  return "";
}

type Path = {
  file: string;
  fn: string;
  action: string;
  critical: boolean;
};

const PATHS: Path[] = [
  // Payroll
  {
    file: "payroll.functions.ts",
    fn: "setBaseSalary",
    action: "set_base_salary",
    critical: true,
  },
  {
    file: "payroll.functions.ts",
    fn: "createPayrollRun",
    action: "create_payroll_run",
    critical: true,
  },
  {
    file: "payroll.functions.ts",
    fn: "overrideBlocker",
    action: "override_payroll_blocker",
    critical: true,
  },
  {
    file: "payroll.functions.ts",
    fn: "calculatePayrollRun",
    action: "calculate_payroll_run",
    critical: true,
  },
  {
    file: "payroll.functions.ts",
    fn: "setPayslipDeduction",
    action: "set_payslip_deduction",
    critical: true,
  },
  {
    file: "payroll.functions.ts",
    fn: "finalizePayrollRun",
    action: "finalize_payroll_run",
    critical: true,
  },
  {
    file: "payroll.functions.ts",
    fn: "deletePayrollRun",
    action: "delete_payroll_run",
    critical: true,
  },
  {
    file: "payroll.functions.ts",
    fn: "publishPayrollRun",
    action: "publish_payroll_run",
    critical: true,
  },
  // Statutory exports
  {
    file: "payroll-reports.functions.ts",
    fn: "exportEpfEcrFn",
    action: "statutory_export_epf_ecr",
    critical: true,
  },
  {
    file: "payroll-reports.functions.ts",
    fn: "exportEsicReturnFn",
    action: "statutory_export_esic_return",
    critical: true,
  },
  {
    file: "payroll-reports.functions.ts",
    fn: "exportPtReturnFn",
    action: "statutory_export_pt_return",
    critical: true,
  },
  {
    file: "payroll-reports.functions.ts",
    fn: "exportForm24QFn",
    action: "statutory_export_form24q",
    critical: true,
  },
  {
    file: "payroll-reports.functions.ts",
    fn: "exportPayrollRunSummaryFn",
    action: "payroll_export_run_summary",
    critical: true,
  },
  // F&F steps
  {
    file: "fnf.functions.ts",
    fn: "saveFnfSettings",
    action: "fnf_settings_saved",
    critical: true,
  },
  {
    file: "fnf.functions.ts",
    fn: "initiateOffboarding",
    action: "fnf_offboarding_initiated",
    critical: true,
  },
  {
    file: "fnf.functions.ts",
    fn: "updateClearanceCheckpoint",
    action: "fnf_clearance_updated",
    critical: true,
  },
  {
    file: "fnf.functions.ts",
    fn: "saveFnfDraft",
    action: "fnf_draft_saved",
    critical: true,
  },
  {
    // The finalize handler in fnf.functions.ts delegates to this core in fnf.server.ts.
    file: "fnf.server.ts",
    fn: "finalizeAndSettleFnfCore",
    action: "fnf_prepared",
    critical: true,
  },
  {
    // The finalize handler in fnf.functions.ts delegates to this core in fnf.server.ts.
    file: "fnf.server.ts",
    fn: "finalizeAndSettleFnfCore",
    action: "finalize_fnf_settlement",
    critical: true,
  },
  {
    file: "fnf.functions.ts",
    fn: "saveClearanceCheckpoint",
    action: "clearance_checkpoint_updated",
    critical: false,
  },
  {
    file: "fnf.functions.ts",
    fn: "deleteClearanceCheckpoint",
    action: "clearance_checkpoint_deleted",
    critical: false,
  },
  // Leave balance
  {
    file: "leave-balance.server.ts",
    fn: "adjustLeaveBalance",
    action: "leave_balance_adjusted",
    critical: true,
  },
  {
    file: "leave-balance.server.ts",
    fn: "approveCompOffCredit",
    action: "comp_off_approved",
    critical: true,
  },
  {
    file: "balances-import.server.ts",
    fn: "finishBalancesImport",
    action: "leave_balances_imported",
    critical: true,
  },
  // Salary rules, bulk salaries, attendance codes, chains
  {
    file: "salary-rules.functions.ts",
    fn: "saveSalaryRule",
    action: "salary_rule_saved",
    critical: true,
  },
  {
    file: "salary-rules.functions.ts",
    fn: "addTeamSalaryRuleOverride",
    action: "salary_rule_override_added",
    critical: true,
  },
  {
    file: "salary-rules.functions.ts",
    fn: "removeTeamSalaryRuleOverride",
    action: "salary_rule_override_removed",
    critical: true,
  },
  {
    file: "bulk-salaries.functions.ts",
    fn: "commitSalaryBatch",
    action: "commit_salary_batch",
    critical: true,
  },
  {
    file: "codes.functions.ts",
    fn: "saveAttendanceCode",
    action: "update_attendance_code",
    critical: true,
  },
  {
    file: "codes.functions.ts",
    fn: "saveAttendanceCode",
    action: "create_attendance_code",
    critical: true,
  },
  {
    file: "codes.functions.ts",
    fn: "deleteAttendanceCode",
    action: "delete_attendance_code",
    critical: true,
  },
  {
    file: "codes.functions.ts",
    fn: "toggleArchiveAttendanceCode",
    action: "toggle_archive_attendance_code",
    critical: true,
  },
  {
    file: "chains.functions.ts",
    fn: "saveApprovalChain",
    action: "save_approval_chain",
    critical: true,
  },
  {
    file: "chains.functions.ts",
    fn: "deleteApprovalChain",
    action: "delete_approval_chain",
    critical: true,
  },
  // Tax
  {
    file: "tax.functions.ts",
    fn: "saveTaxDeclaration",
    action: "save_tax_declaration",
    critical: true,
  },
  // Policy and system configuration
  {
    file: "holidays.functions.ts",
    fn: "saveCompanyHoliday",
    action: "holiday_saved",
    critical: false,
  },
  {
    file: "holidays.functions.ts",
    fn: "deleteCompanyHoliday",
    action: "holiday_deleted",
    critical: false,
  },
  {
    file: "holidays.functions.ts",
    fn: "bulkImportCompanyHolidays",
    action: "holidays_bulk_imported",
    critical: false,
  },
  {
    file: "leave-rules.functions.ts",
    fn: "saveLeaveRule",
    action: "leave_rule_saved",
    critical: false,
  },
  {
    file: "leave-rules.functions.ts",
    fn: "deleteLeaveRule",
    action: "leave_rule_deleted",
    critical: false,
  },
  {
    file: "templates.functions.ts",
    fn: "saveNotificationTemplate",
    action: "notification_template_saved",
    critical: false,
  },
  {
    file: "templates.functions.ts",
    fn: "deleteNotificationTemplate",
    action: "notification_template_deleted",
    critical: false,
  },
  {
    file: "company.functions.ts",
    fn: "saveCompanyProfile",
    action: "company_profile_saved",
    critical: false,
  },
  {
    file: "bulk-onboarding.functions.ts",
    fn: "commitEmployeeBatch",
    action: "commit_employee_batch",
    critical: false,
  },
  // Employee master and salary (employee.functions.ts), shift times
  {
    file: "employee.functions.ts",
    fn: "saveEmployee",
    action: "employee_updated",
    critical: true,
  },
  {
    file: "employee.functions.ts",
    fn: "saveEmployee",
    action: "employee_created",
    critical: true,
  },
  {
    file: "employee.functions.ts",
    fn: "assignTeam",
    action: "assign_team",
    critical: true,
  },
  {
    file: "employee.functions.ts",
    fn: "listStatutoryDetails",
    action: "read_statutory_identifiers",
    critical: true,
  },
  {
    file: "employee.functions.ts",
    fn: "recordSalaryRevision",
    action: "record_salary_revision",
    critical: true,
  },
  {
    file: "employee.functions.ts",
    fn: "getSalaryAsOf",
    action: "read_salary_as_of",
    critical: true,
  },
  {
    file: "shift.functions.ts",
    fn: "setEmployeeShift",
    action: "employee_shift_changed",
    critical: true,
  },
  // Audit viewer
  {
    file: "audit-log.functions.ts",
    fn: "exportAuditLogs",
    action: "audit_log_exported",
    critical: true,
  },
];

describe("sensitive paths write an audit row", () => {
  for (const p of PATHS) {
    it(`${p.file} ${p.fn}: ${p.action} (${p.critical ? "critical" : "routine"})`, () => {
      const src = handlerSource(p.file, p.fn);
      const at = src.indexOf(`"${p.action}"`);
      expect(at).toBeGreaterThanOrEqual(0);
      // The call that carries this action name.
      const callStart = Math.max(
        src.lastIndexOf("recordCriticalAudit(", at),
        src.lastIndexOf("recordRoutineAudit(", at),
        src.lastIndexOf("recordAuditLog(", at),
        src.lastIndexOf("auditExport(", at),
      );
      const call = src.slice(callStart, at + 1200);
      if (p.critical) {
        const viaHelper =
          src.lastIndexOf("recordCriticalAudit(", at) === callStart ||
          src.lastIndexOf("auditExport(", at) === callStart;
        const viaOption = /\{\s*critical:\s*true\s*\}/.test(
          call.slice(0, call.indexOf(");") + 2 || undefined),
        );
        expect(viaHelper || viaOption).toBe(true);
      } else {
        expect(src.lastIndexOf("recordCriticalAudit(", at)).toBeLessThan(
          callStart,
        );
      }
    });
  }

  it("the statutory export helper audits critically", () => {
    const text = fs.readFileSync(
      path.join(SRC, "payroll-reports.functions.ts"),
      "utf8",
    );
    const helper = text.slice(
      text.indexOf("async function auditExport"),
      text.indexOf("export const exportPayrollRunSummaryFn"),
    );
    expect(helper).toContain("recordCriticalAudit(");
  });
});

/** A database double for createPendingAccount: records audit rows and deletions. */
function onboardingDb(opts: { failAuditFor?: string }) {
  const audits: Record<string, unknown>[] = [];
  const deleted: string[] = [];
  const roles: unknown[] = [];
  let deletedAuthUser = false;
  interface FakeChain {
    select: () => FakeChain;
    ilike: () => FakeChain;
    maybeSingle: () => Promise<{ data: null }>;
    single: () => Promise<{ data: { id: string }; error: null }>;
    insert: (
      row: Record<string, unknown>,
    ) => FakeChain | Promise<{ error: { message: string } | null }>;
    delete: () => {
      eq: (column: string, id: string) => Promise<{ error: null }>;
    };
  }
  const db = {
    from(table: string) {
      const chain: FakeChain = {
        select: () => chain,
        ilike: () => chain,
        maybeSingle: async () => ({ data: null }),
        single: async () => ({ data: { id: "emp-1" }, error: null }),
        insert: (row: Record<string, unknown>) => {
          if (table === "audit_logs") {
            audits.push(row);
            return Promise.resolve({
              error:
                row.action === opts.failAuditFor
                  ? { message: "audit write refused" }
                  : null,
            });
          }
          if (table === "user_roles") {
            roles.push(row);
            return Promise.resolve({ error: null });
          }
          return chain;
        },
        delete: () => ({
          eq: async (_c: string, id: string) => {
            deleted.push(`${table}:${id}`);
            return { error: null };
          },
        }),
      };
      return chain;
    },
    auth: {
      admin: {
        inviteUserByEmail: async () => ({ data: { user: { id: "auth-1" } } }),
        deleteUser: async () => {
          deletedAuthUser = true;
          return { error: null };
        },
      },
    },
  };
  return {
    db,
    audits,
    deleted,
    roles,
    wasAuthUserDeleted: () => deletedAuthUser,
  };
}

const NEW_ACCOUNT: NewAccount = {
  name: "Asha",
  email: "asha@example.test",
  teamId: "team-1",
  role: "manager",
  joinDate: "2026-04-01",
  actorUserId: "admin-user",
  redirectTo: "https://example.test",
};

describe("onboarding audits the role grant", () => {
  it("writes role_granted and employee_onboarded", async () => {
    const { db, audits } = onboardingDb({});
    await createPendingAccount(db, NEW_ACCOUNT);
    expect(audits.map((a) => a.action)).toEqual([
      "role_granted",
      "employee_onboarded",
    ]);
    expect(audits[0]?.metadata).toMatchObject({
      role: "manager",
      via: "onboarding",
    });
  });

  it("a failed role-grant audit fails the hire and undoes it", async () => {
    const { db, deleted, wasAuthUserDeleted } = onboardingDb({
      failAuditFor: "role_granted",
    });
    await expect(createPendingAccount(db, NEW_ACCOUNT)).rejects.toThrow(
      /audit/i,
    );
    expect(deleted).toContain("employees:emp-1");
    expect(wasAuthUserDeleted()).toBe(true);
  });
});
