import { describe, it, expect } from "bun:test";
import { InMemoryTestDatabase } from "../fixtures/test-db";
import {
  decide,
  decideBatch,
  restoreApprovedLeaveBalance,
} from "@/lib/leave-approval.server";
import { computePayslip, DEFAULT_RULE } from "@/lib/payroll";
import type { CodeTreatmentMap } from "@/lib/attendance";

const SL_CODE = {
  id: "code-sl",
  short_code: "SL",
  label: "Sick Leave",
  payroll_treatment: "leave_deduction",
  requires_approval: true,
  archived: false,
  sort_order: 1,
};

const LWP_CODE = {
  id: "code-lwp",
  short_code: "LWP",
  label: "Leave Without Pay",
  payroll_treatment: "unpaid_loss_of_pay",
  requires_approval: true,
  archived: false,
  sort_order: 2,
};

const P_CODE = {
  id: "code-p",
  short_code: "P",
  label: "Present",
  payroll_treatment: "paid_working",
  requires_approval: false,
  archived: false,
  sort_order: 0,
};

const actor = {
  employeeId: "emp-mgr",
  roles: ["manager" as const, "hr_admin" as const],
};

function setupTestScenario(options: {
  accruedDays: number;
  requestDates: string[];
}) {
  const db = new InMemoryTestDatabase();
  db.tables.audit_logs = [];

  const empId = "emp-requester";
  db.tables.employees = [
    {
      id: empId,
      name: "Requester Employee",
      team_id: "team-1",
      reporting_manager_id: actor.employeeId,
      active: true,
      status: "active",
    },
    {
      id: actor.employeeId,
      name: "Approving Manager",
      team_id: "team-1",
      active: true,
      status: "active",
    },
  ];

  db.tables.attendance_codes = [{ ...P_CODE }, { ...SL_CODE }, { ...LWP_CODE }];

  db.tables.leave_rules = [
    {
      id: "rule-sl",
      code_id: SL_CODE.id,
      team_id: null,
      monthly_allowance: 1,
      annual_quota: 12,
      max_carry_forward: 5,
      requires_balance_check: true,
    },
  ];

  db.tables.leave_balances = [
    {
      id: "lb-sl",
      employee_id: empId,
      code_id: SL_CODE.id,
      year: 2026,
      carried_forward_days: 0,
      accrued_days: options.accruedDays,
      used_days: 0,
    },
  ];

  const chainId = "chain-1";
  db.tables.approval_chains = [
    { id: chainId, code_id: SL_CODE.id, team_id: "team-1" },
  ];
  db.tables.approval_chain_stages = [
    {
      id: "stage-1",
      chain_id: chainId,
      stage_order: 1,
      approver_role: "manager",
      timeout_days: null,
    },
  ];

  db.tables.leave_requests = [];
  db.tables.attendance_entries = [];

  options.requestDates.forEach((date, idx) => {
    const reqId = `req-${idx + 1}`;
    db.tables.leave_requests.push({
      id: reqId,
      employee_id: empId,
      date,
      code_id: SL_CODE.id,
      slot: "full_day",
      note: "Need sick leave",
      chain_id: chainId,
      current_stage: 1,
      request_kind: "leave",
      status: "pending",
      visible_status: "applied",
    });

    db.tables.attendance_entries.push({
      id: `entry-${idx + 1}`,
      employee_id: empId,
      date,
      code_id: SL_CODE.id,
      slot: "full_day",
      note: "Need sick leave",
      approval_state: "applied",
      leave_request_id: reqId,
    });
  });

  const flowFns = {
    loadStages: async () => [
      {
        id: "stage-1",
        stage_order: 1,
        approver_role: "manager" as const,
        timeout_days: null,
      },
    ],
    callTransition: async (
      _client: unknown,
      requestId: string,
      action: string,
      _comment: string | null,
    ) => {
      const req = db.tables.leave_requests.find((r) => r.id === requestId);
      if (req && (action === "approve" || action === "force_approve")) {
        req.status = "approved";
        req.visible_status = "approved";
        const entry = db.tables.attendance_entries.find(
          (e) => e.leave_request_id === requestId,
        );
        if (entry) {
          entry.approval_state = "approved";
        }
        // If it's a paid leave code, debit balance
        if (req.code_id === SL_CODE.id) {
          const bal = db.tables.leave_balances.find(
            (b) =>
              b.employee_id === req.employee_id &&
              b.code_id === req.code_id &&
              b.year === parseInt(req.date.slice(0, 4), 10),
          );
          if (bal) {
            bal.used_days += 1;
          }
        }
      }
      return { visible_status: "approved", status: "approved" };
    },
    notifyAfterTransition: async () => {},
    syncRequest: async () => {},
  };

  return { db, client: db.createClient(), flowFns, empId };
}

describe("Ticket 07: Leave Shortfall Discretionary Conversion & Explicit LWP Splitting", () => {
  it("detects balance shortfall when a request exceeds available balance without convertToLwp", async () => {
    const { client, flowFns } = setupTestScenario({
      accruedDays: 0,
      requestDates: ["2026-04-06"],
    });

    // Attempting to approve when balance is 0 and convertToLwp is not set
    await expect(
      decide(
        client,
        flowFns,
        {
          requestId: "req-1",
          action: "approve",
          comment: null,
          convertToLwp: false,
        },
        actor,
      ),
    ).rejects.toThrow(
      /Insufficient leave balance.*Enable 'Convert balance shortfall to Loss of Pay' to approve/i,
    );
  });

  it("splits a multi-day request into paid leave (SL) for funded days and LWP for excess days with convertToLwp: true", async () => {
    // 4 days requested, but only 1 day of Sick Leave available
    const requestDates = [
      "2026-04-06",
      "2026-04-07",
      "2026-04-08",
      "2026-04-09",
    ];
    const { db, client, flowFns } = setupTestScenario({
      accruedDays: 1,
      requestDates,
    });

    const requestIds = ["req-1", "req-2", "req-3", "req-4"];
    const batchResult = await decideBatch(
      client,
      flowFns,
      requestIds,
      "approve",
      null,
      actor,
      true, // convertToLwp: true
    );

    expect(batchResult.total).toBe(4);
    expect(batchResult.succeeded.length).toBe(4);
    expect(batchResult.failed.length).toBe(0);

    // Day 1 (funded): remains SL
    const req1 = db.tables.leave_requests.find((r) => r.id === "req-1");
    expect(req1?.code_id).toBe(SL_CODE.id);
    expect(req1?.status).toBe("approved");

    // Days 2, 3, 4 (unfunded shortfall): converted to LWP
    const req2 = db.tables.leave_requests.find((r) => r.id === "req-2");
    const req3 = db.tables.leave_requests.find((r) => r.id === "req-3");
    const req4 = db.tables.leave_requests.find((r) => r.id === "req-4");

    expect(req2?.code_id).toBe(LWP_CODE.id);
    expect(req2?.note).toContain("[Converted to LWP due to balance shortfall]");
    expect(req2?.status).toBe("approved");

    expect(req3?.code_id).toBe(LWP_CODE.id);
    expect(req3?.note).toContain("[Converted to LWP due to balance shortfall]");
    expect(req3?.status).toBe("approved");

    expect(req4?.code_id).toBe(LWP_CODE.id);
    expect(req4?.note).toContain("[Converted to LWP due to balance shortfall]");
    expect(req4?.status).toBe("approved");

    // Audit logs recorded for the converted requests
    const shortfallAuditLogs = (db.tables.audit_logs || []).filter(
      (log) => log.action === "convert_leave_shortfall_to_lwp",
    );
    expect(shortfallAuditLogs.length).toBe(3);
    expect(shortfallAuditLogs.map((l) => l.entity_id)).toEqual([
      "req-2",
      "req-3",
      "req-4",
    ]);
  });

  it("verifies attendance_entries records distinct codes (SL vs LWP)", async () => {
    const requestDates = [
      "2026-04-06",
      "2026-04-07",
      "2026-04-08",
      "2026-04-09",
    ];
    const { db, client, flowFns } = setupTestScenario({
      accruedDays: 1,
      requestDates,
    });

    await decideBatch(
      client,
      flowFns,
      ["req-1", "req-2", "req-3", "req-4"],
      "approve",
      null,
      actor,
      true,
    );

    const entry1 = db.tables.attendance_entries.find(
      (e) => e.leave_request_id === "req-1",
    );
    const entry2 = db.tables.attendance_entries.find(
      (e) => e.leave_request_id === "req-2",
    );
    const entry3 = db.tables.attendance_entries.find(
      (e) => e.leave_request_id === "req-3",
    );
    const entry4 = db.tables.attendance_entries.find(
      (e) => e.leave_request_id === "req-4",
    );

    expect(entry1?.code_id).toBe(SL_CODE.id);
    expect(entry1?.approval_state).toBe("approved");

    expect(entry2?.code_id).toBe(LWP_CODE.id);
    expect(entry2?.approval_state).toBe("approved");
    expect(entry2?.note).toContain(
      "[Converted to LWP due to balance shortfall]",
    );

    expect(entry3?.code_id).toBe(LWP_CODE.id);
    expect(entry3?.approval_state).toBe("approved");

    expect(entry4?.code_id).toBe(LWP_CODE.id);
    expect(entry4?.approval_state).toBe("approved");
  });

  it("computes payslip with LWP entries docked as Loss of Pay deductions", () => {
    const codeTreatmentMap: CodeTreatmentMap = {
      P: { category: "present", weight: 1, treatment: "paid_working" },
      SL: { category: "casual_leave", weight: 1, treatment: "leave_deduction" },
      LWP: { category: "other", weight: 1, treatment: "unpaid_loss_of_pay" },
    };

    // 30 days in April: 26 Present, 1 Sick Leave (funded), 3 LWP (shortfall conversion)
    const approvedCodes: string[] = [
      ...Array(26).fill("P"),
      "SL",
      "LWP",
      "LWP",
      "LWP",
    ];

    const result = computePayslip({
      baseSalary: 30000,
      scopedDays: 30,
      approvedCodes,
      availableLeaveBalance: 1, // Covers the 1 SL
      codeTreatmentMap,
      rule: DEFAULT_RULE,
    });

    expect(result.summary.present).toBe(26);
    expect(result.summary.casual_leave).toBe(1);
    expect(result.summary.other).toBe(3); // 3 LWP days
    expect(result.loss_of_pay_days).toBe(3); // 3 days docked
    expect(result.payable_days).toBe(27); // 30 - 3 = 27 payable
    expect(result.gross_pay).toBe(27000); // (30000 / 30) * 27 = 27000
    expect(result.deduction_pf).toBe(1620); // 12% of basic wage (13500)
    expect(result.deduction_pt).toBe(200); // Standard PT
    expect(result.net_pay).toBe(25180); // 27000 - 1620 (PF) - 200 (PT) = 25180
  });

  it("restoreApprovedLeaveBalance does not restore leave pool when canceling or withdrawing LWP", async () => {
    const { db, client } = setupTestScenario({
      accruedDays: 1,
      requestDates: ["2026-04-06"],
    });

    const bal = db.tables.leave_balances.find((b) => b.id === "lb-sl")!;
    bal.used_days = 1; // 1 day used

    // Canceling an LWP request should NOT restore paid leave pool
    await restoreApprovedLeaveBalance(client, {
      employee_id: "emp-requester",
      date: "2026-04-07",
      code_id: LWP_CODE.id,
    });

    // Paid leave balance used_days remains unchanged at 1
    const balAfterLwp = db.tables.leave_balances.find((b) => b.id === "lb-sl")!;
    expect(balAfterLwp.used_days).toBe(1);

    // In contrast, canceling an SL request DOES restore paid leave pool
    await restoreApprovedLeaveBalance(client, {
      employee_id: "emp-requester",
      date: "2026-04-06",
      code_id: SL_CODE.id,
    });

    const balAfterSl = db.tables.leave_balances.find((b) => b.id === "lb-sl")!;
    expect(balAfterSl.used_days).toBe(0);
  });
});
