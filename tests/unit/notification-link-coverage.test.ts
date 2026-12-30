import { describe, expect, it } from "bun:test";

import { getNotificationDestination } from "@/lib/notifications";

const open = (type: string, entityType: string | null = null, id = "x1") =>
  getNotificationDestination({
    id: "n",
    user_id: "u",
    type,
    related_entity_type: entityType,
    related_entity_id: id,
    message: "",
    read_at: null,
    created_at: "2026-12-01T00:00:00Z",
  }).href;

describe("every notice opens a page, not Home (item 69)", () => {
  it.each([
    ["approval_waiting", "leave_request", "/approvals?request=x1"],
    ["approval_escalated", "leave_request", "/approvals?request=x1"],
    ["approval_escalated", "system", "/system-health"],
    ["request_stage", "leave_request", "/requests"],
    ["cancellation_requested", "leave_request", "/approvals?request=x1"],
    ["cancellation_approved", "leave_request", "/requests"],
    ["cancellation_rejected", "leave_request", "/requests"],
    ["attendance_overridden", "attendance_entries", "/mark"],
    ["team_lead_appointed", "teams", "/approvals"],
    ["leave_override_executed", "leave_request", "/approvals?request=x1"],
    ["leave_carry_forward_changed", "employee", "/policies"],
    ["document_expiring", "employee_documents", "/my-documents"],
    ["document_expiring_hr", "employee_documents", "/documents"],
    [
      "offboarding_clearance",
      "employee",
      "/employees/offboarding?employeeId=x1",
    ],
    ["fnf_overdue", "fnf_settlements", "/employees/offboarding"],
    ["probation_review", "employees", "/onboarding-checklist?tab=probation"],
    ["onboarding_task_overdue", "onboarding_tasks", "/onboarding-checklist"],
    ["onboarding_task_overdue_own", "onboarding_tasks", "/profile"],
    ["retention_report", "retention_runs", "/data-retention"],
    ["announcement", null, "/notifications"],
    ["unconfirmed_day", "work_session", "/approvals"],
    ["unconfirmed_day_own", "work_session", "/mark"],
    ["unconfirmed_day_confirmed", "work_session", "/mark"],
    ["payslip_published", "payslip", "/my-payslips"],
    ["payroll_ready", "payroll_run", "/payroll-runs"],
    ["account_first_login", "employee", "/employees?employee=x1"],
    ["reimbursement_submitted", "reimbursement_claim", "/approvals"],
    ["reimbursement_approved", "reimbursement_claim", "/reimbursements"],
    ["reimbursement_rejected", "reimbursement_claim", "/reimbursements"],
    ["reimbursement_paid", "reimbursement_claim", "/reimbursements"],
    [
      "reimbursement_payment_reversed",
      "reimbursement_claim",
      "/reimbursements",
    ],
    ["mfa_reset", "employee", "/mfa"],
    ["work_checkin_reminder", null, "/mark"],
    ["work_checkout_reminder", null, "/mark"],
  ])("%s (%s) opens %s", (type, entityType, href) => {
    expect(open(type, entityType)).toBe(href);
  });
});
