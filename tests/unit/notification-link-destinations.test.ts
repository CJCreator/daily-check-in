import { describe, expect, it } from "bun:test";

import { canReachPath } from "@/lib/nav";
import { getNotificationDestination } from "@/lib/notifications";
import type { Role } from "@/lib/roles";
import { Route as ApprovalsRoute } from "@/routes/_authenticated/approvals";
import { Route as PeopleRoute } from "@/routes/_authenticated/employees";

const dest = (type: string, entityType: string | null) =>
  getNotificationDestination({
    id: "n",
    user_id: "u",
    type,
    related_entity_type: entityType,
    related_entity_id: "x1",
    message: "",
    read_at: null,
    created_at: "2026-12-01T00:00:00Z",
  });
const read = (route: { options: unknown }, search: unknown) =>
  (
    route.options as { validateSearch: (s: unknown) => Record<string, unknown> }
  ).validateSearch(search ?? {});

describe("a notice opens its item, on a page its receiver may open (item 69)", () => {
  it.each(["approval_waiting", "approval_escalated", "cancellation_requested"])(
    "%s tells the Approvals page which request to open",
    (type) => {
      expect(read(ApprovalsRoute, dest(type, "leave_request").search)).toEqual({
        request: "x1",
      });
    },
  );

  it("account_first_login tells the People page which person to open", () => {
    expect(
      read(PeopleRoute, dest("account_first_login", "employee").search)[
        "employee"
      ],
    ).toBe("x1");
  });

  const receivers: [string, string | null, Role[]][] = [
    ["announcement", null, ["employee"]],
    ["announcement", null, ["hr_admin"]],
    ["fnf_overdue", "fnf_settlements", ["admin"]],
    ["retention_report", "retention_runs", ["admin"]],
    ["approval_escalated", "system", ["hr_admin"]],
    ["document_expiring_hr", "employee_documents", ["hr_admin"]],
    ["offboarding_clearance", "employee", ["hr_admin"]],
    ["probation_review", "employees", ["team_lead"]],
    ["onboarding_task_overdue", "onboarding_tasks", ["manager"]],
    ["onboarding_task_overdue_own", "onboarding_tasks", ["employee"]],
    ["unconfirmed_day", "work_session", ["manager"]],
    ["unconfirmed_day_own", "work_session", ["employee"]],
    ["cancellation_approved", "leave_request", ["employee"]],
    ["document_expiring", "employee_documents", ["employee"]],
  ];
  it.each([
    ["request_approved", "leave_request", "/requests"],
    ["cancellation_rejected", "leave_request", "/requests"],
    ["payslip_published", "payslip", "/my-payslips"],
    ["payroll_ready", "payroll_run", "/payroll-runs"],
  ])(
    "%s puts no id on a page that would ignore it",
    (type, entityType, href) => {
      expect(dest(type, entityType)).toEqual({ to: href, href });
    },
  );

  it("sends an approved tax proof to the declaration", () => {
    expect(dest("tax_proof_checked", "employee_tax_declarations").to).toBe(
      "/tax-declaration",
    );
  });

  it.each(receivers)("%s (%s) opens for %p", (type, entityType, roles) => {
    expect(canReachPath(roles, dest(type, entityType).to)).toBe(true);
  });
});
