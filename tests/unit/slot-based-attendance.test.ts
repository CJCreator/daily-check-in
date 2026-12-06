import test from "node:test";
import assert from "node:assert/strict";

import { InMemoryTestDatabase } from "../fixtures/test-db";
import { seedDatabase, TEST_IDS } from "../fixtures/seed";
import { submitLeaveRequestRangeCore } from "../../src/lib/approvals.functions";
import { computePayslip, DEFAULT_RULE } from "../../src/lib/payroll";

test("Composite half-day entry creation: employee can have first_half and second_half on same date", async () => {
  const db = new InMemoryTestDatabase();
  await seedDatabase(db);
  const client = db.createClient();

  const employeeId = TEST_IDS.employees.employee;
  const testDate = "2026-06-15";

  // 1. Insert first_half entry (e.g. Present at office)
  const { data: firstHalf, error: err1 } = await client
    .from("attendance_entries")
    .insert({
      employee_id: employeeId,
      date: testDate,
      slot: "first_half",
      code_id: TEST_IDS.codes.noApproval, // P
      approval_state: "approved",
    });
  assert.equal(err1, null);
  assert.ok(firstHalf);

  // 2. Insert second_half entry on the EXACT SAME date (e.g. Casual Leave)
  const { data: secondHalf, error: err2 } = await client
    .from("attendance_entries")
    .insert({
      employee_id: employeeId,
      date: testDate,
      slot: "second_half",
      code_id: TEST_IDS.codes.requiresApproval, // CL
      approval_state: "applied",
    });
  assert.equal(err2, null);
  assert.ok(secondHalf);

  // 3. Query all entries for that employee on that date
  const { data: entries, error: queryErr } = await client
    .from("attendance_entries")
    .select("id, slot, code_id, approval_state")
    .eq("employee_id", employeeId)
    .eq("date", testDate);

  assert.equal(queryErr, null);
  assert.equal(entries?.length, 2);

  const slots = entries?.map((e: { slot: string }) => e.slot).sort();
  assert.deepEqual(slots, ["first_half", "second_half"]);
});

test("Slot collision prevention: duplicate slot is rejected, opposite half is allowed", async () => {
  const db = new InMemoryTestDatabase();
  await seedDatabase(db);
  const client = db.createClient();

  const employeeId = TEST_IDS.employees.employee;
  const testDate = "2026-06-16";

  // 1. Insert first_half
  const { error: err1 } = await client.from("attendance_entries").insert({
    employee_id: employeeId,
    date: testDate,
    slot: "first_half",
    code_id: TEST_IDS.codes.noApproval,
    approval_state: "approved",
  });
  assert.equal(err1, null);

  // 2. Attempt duplicate insert of first_half on the same date for the same employee
  const { error: duplicateErr } = await client
    .from("attendance_entries")
    .insert({
      employee_id: employeeId,
      date: testDate,
      slot: "first_half",
      code_id: TEST_IDS.codes.wfh,
      approval_state: "applied",
    });

  assert.ok(
    duplicateErr,
    "Expected duplicate key violation for identical slot",
  );
  assert.equal((duplicateErr as { code?: string } | null)?.code, "23505");

  // 3. Insert opposite half (second_half) -> must succeed without conflict
  const { error: oppositeErr } = await client
    .from("attendance_entries")
    .insert({
      employee_id: employeeId,
      date: testDate,
      slot: "second_half",
      code_id: TEST_IDS.codes.wfh,
      approval_state: "applied",
    });
  assert.equal(oppositeErr, null, "Opposite half-day slot must be allowed");
});

test("Slot conflict logic: validates full_day vs half-day collision guards", () => {
  // Simulates the conflict resolution logic in punchAttendance
  function checkSlotConflict(
    existingEntries: { slot?: string }[],
    punchSlot: "full_day" | "first_half" | "second_half",
  ) {
    return existingEntries.find((e) => {
      const entrySlot = e.slot ?? "full_day";
      if (punchSlot === "full_day" || entrySlot === "full_day") return true;
      return entrySlot === punchSlot;
    });
  }

  // 1. Existing full_day blocks everything
  const fullDayEntry = [{ slot: "full_day" }];
  assert.ok(checkSlotConflict(fullDayEntry, "full_day"));
  assert.ok(checkSlotConflict(fullDayEntry, "first_half"));
  assert.ok(checkSlotConflict(fullDayEntry, "second_half"));

  // 2. Existing first_half blocks full_day and first_half, but allows second_half
  const firstHalfEntry = [{ slot: "first_half" }];
  assert.ok(checkSlotConflict(firstHalfEntry, "full_day"));
  assert.ok(checkSlotConflict(firstHalfEntry, "first_half"));
  assert.equal(checkSlotConflict(firstHalfEntry, "second_half"), undefined);

  // 3. Existing second_half blocks full_day and second_half, but allows first_half
  const secondHalfEntry = [{ slot: "second_half" }];
  assert.ok(checkSlotConflict(secondHalfEntry, "full_day"));
  assert.ok(checkSlotConflict(secondHalfEntry, "second_half"));
  assert.equal(checkSlotConflict(secondHalfEntry, "first_half"), undefined);

  // 4. Existing both halves block everything
  const bothHalves = [{ slot: "first_half" }, { slot: "second_half" }];
  assert.ok(checkSlotConflict(bothHalves, "full_day"));
  assert.ok(checkSlotConflict(bothHalves, "first_half"));
  assert.ok(checkSlotConflict(bothHalves, "second_half"));
});

test("Leave application with slots: supports first_half and second_half range core", async () => {
  const db = new InMemoryTestDatabase();
  await seedDatabase(db);
  const client = db.createClient();

  // Employee applies for first_half on 2026-06-17
  const res1 = await submitLeaveRequestRangeCore({
    startDate: "2026-06-17",
    endDate: "2026-06-17",
    codeId: TEST_IDS.codes.requiresApproval,
    slot: "first_half",
    note: "Doctor appointment morning",
    context: { supabase: client, userId: TEST_IDS.users.employee },
  });
  assert.equal(res1.ok, true);

  // Employee applies for second_half on same date 2026-06-17
  const res2 = await submitLeaveRequestRangeCore({
    startDate: "2026-06-17",
    endDate: "2026-06-17",
    codeId: TEST_IDS.codes.requiresApproval,
    slot: "second_half",
    note: "Personal work afternoon",
    context: { supabase: client, userId: TEST_IDS.users.employee },
  });
  assert.equal(res2.ok, true);

  // Verify both leave requests exist with their respective slots
  const { data: requests } = await client
    .from("leave_requests")
    .select("id, slot, date")
    .eq("employee_id", TEST_IDS.employees.employee)
    .eq("date", "2026-06-17");

  assert.equal(requests?.length, 2);
  const reqSlots = requests?.map((r: { slot: string }) => r.slot).sort();
  assert.deepEqual(reqSlots, ["first_half", "second_half"]);

  // Verify both attendance_entries exist with their respective slots
  const { data: entries } = await client
    .from("attendance_entries")
    .select("id, slot, date, approval_state")
    .eq("employee_id", TEST_IDS.employees.employee)
    .eq("date", "2026-06-17");

  assert.equal(entries?.length, 2);
  const entrySlots = entries?.map((e: { slot: string }) => e.slot).sort();
  assert.deepEqual(entrySlots, ["first_half", "second_half"]);
});

test("computePayslip summation across slots: two half-days on same day sum to exactly 1.0 day", () => {
  // Period: May 2026 (31 days). 30 days full day Present, May 15 has 0.5 first_half Present and 0.5 second_half CL.
  const datedAttendance: {
    date: string;
    code: string;
    slot?: "full_day" | "first_half" | "second_half";
  }[] = [];

  for (let d = 1; d <= 31; d++) {
    const dayStr = d < 10 ? `0${d}` : `${d}`;
    const date = `2026-05-${dayStr}`;
    if (d === 15) {
      datedAttendance.push({ date, code: "P", slot: "first_half" });
      datedAttendance.push({ date, code: "CL", slot: "second_half" });
    } else {
      datedAttendance.push({ date, code: "P", slot: "full_day" });
    }
  }

  const result = computePayslip({
    approvedCodes: datedAttendance.map((e) => e.code),
    datedAttendance,
    scopedDays: 31,
    baseSalary: 31000,
    rule: {
      ...DEFAULT_RULE,
      standard_days_per_period: 31,
      pay_divisor_strategy: "actual_calendar_days",
      cl_monthly_allowance: 2,
    },
    fullPeriod: true,
    calendarDaysInPeriod: 31,
  });

  // Exactly 31 payable days (30 full days + 0.5 P + 0.5 CL = 31.0)
  assert.equal(result.payable_days, 31);
  assert.equal(result.loss_of_pay_days, 0);
  assert.equal(result.gross_pay, 31000);
});

test("computePayslip summation across slots: single half-day sums to 0.5 day with 0.5 LOP", () => {
  // Period: May 2026 (31 days). 30 days full day Present, May 15 has only 0.5 first_half Present (second half missing).
  const datedAttendance: {
    date: string;
    code: string;
    slot?: "full_day" | "first_half" | "second_half";
  }[] = [];

  for (let d = 1; d <= 31; d++) {
    const dayStr = d < 10 ? `0${d}` : `${d}`;
    const date = `2026-05-${dayStr}`;
    if (d === 15) {
      datedAttendance.push({ date, code: "P", slot: "first_half" });
      // No second half entry -> 0.5 day absent
    } else {
      datedAttendance.push({ date, code: "P", slot: "full_day" });
    }
  }

  const result = computePayslip({
    approvedCodes: datedAttendance.map((e) => e.code),
    datedAttendance,
    scopedDays: 31,
    baseSalary: 31000,
    rule: {
      ...DEFAULT_RULE,
      standard_days_per_period: 31,
      pay_divisor_strategy: "actual_calendar_days",
    },
    fullPeriod: true,
    calendarDaysInPeriod: 31,
  });

  // 30 full days + 0.5 half day = 30.5 payable days, 0.5 loss of pay day
  assert.equal(result.payable_days, 30.5);
  assert.equal(result.loss_of_pay_days, 0.5);
  // Daily rate is 31000 / 31 = 1000. 0.5 LOP deduction = 500. Gross = 30500.
  assert.equal(result.gross_pay, 30500);
});

test("computePayslip summation across slots: half-day unpaid LWP docks 0.5 LOP", () => {
  // Period: May 2026 (31 days). 30 days full day Present, May 15 has 0.5 first_half Present and 0.5 second_half LWP.
  const datedAttendance: {
    date: string;
    code: string;
    slot?: "full_day" | "first_half" | "second_half";
  }[] = [];

  for (let d = 1; d <= 31; d++) {
    const dayStr = d < 10 ? `0${d}` : `${d}`;
    const date = `2026-05-${dayStr}`;
    if (d === 15) {
      datedAttendance.push({ date, code: "P", slot: "first_half" });
      datedAttendance.push({ date, code: "LWP", slot: "second_half" });
    } else {
      datedAttendance.push({ date, code: "P", slot: "full_day" });
    }
  }

  const result = computePayslip({
    approvedCodes: datedAttendance.map((e) => e.code),
    datedAttendance,
    scopedDays: 31,
    baseSalary: 31000,
    rule: {
      ...DEFAULT_RULE,
      standard_days_per_period: 31,
      pay_divisor_strategy: "actual_calendar_days",
    },
    fullPeriod: true,
    calendarDaysInPeriod: 31,
  });

  // 30 full days + 0.5 P = 30.5 payable days. The 0.5 LWP is unpaid loss of pay.
  assert.equal(result.payable_days, 30.5);
  assert.equal(result.loss_of_pay_days, 0.5);
  // 31000 - 500 = 30500 gross pay
  assert.equal(result.gross_pay, 30500);
});

test("computePayslip summation across slots: composite two half-day LWP docks 1.0 LOP", () => {
  // Period: May 2026 (31 days). 30 days full day Present, May 15 has first_half LWP and second_half LWP.
  const datedAttendance: {
    date: string;
    code: string;
    slot?: "full_day" | "first_half" | "second_half";
  }[] = [];

  for (let d = 1; d <= 31; d++) {
    const dayStr = d < 10 ? `0${d}` : `${d}`;
    const date = `2026-05-${dayStr}`;
    if (d === 15) {
      datedAttendance.push({ date, code: "LWP", slot: "first_half" });
      datedAttendance.push({ date, code: "LWP", slot: "second_half" });
    } else {
      datedAttendance.push({ date, code: "P", slot: "full_day" });
    }
  }

  const result = computePayslip({
    approvedCodes: datedAttendance.map((e) => e.code),
    datedAttendance,
    scopedDays: 31,
    baseSalary: 31000,
    rule: {
      ...DEFAULT_RULE,
      standard_days_per_period: 31,
      pay_divisor_strategy: "actual_calendar_days",
    },
    fullPeriod: true,
    calendarDaysInPeriod: 31,
  });

  assert.equal(result.payable_days, 30);
  assert.equal(result.loss_of_pay_days, 1);
  assert.equal(result.gross_pay, 30000);
});
