import test from "node:test";
import assert from "node:assert/strict";

import { fetchAll } from "@/lib/fetch-all";
import { InMemoryTestDatabase } from "../fixtures/test-db";
import { seedDatabase, TEST_IDS } from "../fixtures/seed";
import { AUTH_FIXTURES } from "../fixtures/auth-fixtures";
import { computePayslip, DEFAULT_RULE } from "../../src/lib/payroll";
import { buildPdf, type PdfLine } from "../../src/lib/pdf.server";

test("Performance: Payroll run calculation for 100 employees completes within 30s (NFR-1.3)", () => {
  const employeeCount = 100;
  const scopedDays = 30;
  const sampleCodes = ["P", "P", "WFH", "WO", "PH", "CL", "LA", "P", "P", "WO"];

  const startTime = performance.now();

  const payslips = [];
  for (let i = 0; i < employeeCount; i++) {
    const codes = Array.from(
      { length: scopedDays },
      (_, idx) => sampleCodes[(i + idx) % sampleCodes.length],
    );
    const baseSalary = 20000 + i * 1500;

    const payslip = computePayslip({
      approvedCodes: codes,
      scopedDays,
      baseSalary,
      rule: DEFAULT_RULE,
      isPfEligible: i % 5 !== 0,
      pfCapped: i % 2 === 0,
      isEsiEligible: baseSalary <= 21000,
      monthlyTds: (i * 200) % 5000,
    });
    payslips.push(payslip);
  }

  const durationMs = performance.now() - startTime;

  assert.equal(payslips.length, 100);
  // Requirement: must complete within 30 seconds (30,000 ms)
  assert.ok(
    durationMs < 30000,
    `Payroll calculation for 100 employees took ${durationMs}ms (target < 30,000ms)`,
  );
  // Typically takes < 50ms in pure JavaScript!
  assert.ok(
    durationMs < 1000,
    `Calculation exceeded expected 1s optimization: ${durationMs}ms`,
  );
});

test("Performance: PDF generation per payslip < 5s & batch scaling (NFR-1.4)", () => {
  const sampleLines: PdfLine[] = [
    {
      kind: "text",
      text: "Daily Check-In Technologies Pvt Ltd",
      size: 16,
      bold: true,
    },
    { kind: "text", text: "PAYSLIP - September 2026", size: 12 },
    { kind: "rule" },
    {
      kind: "text",
      text: "Employee: Aarav Sharma  |  ID: EMP001",
      size: 10,
      bold: true,
    },
    {
      kind: "text",
      text: "Present: 22  |  Paid Holidays: 2  |  Week Offs: 4  |  LOP: 2",
      size: 9,
    },
    { kind: "gap", height: 10 },
    { kind: "text", text: "Gross Pay: Rs. 28,000.00", size: 10 },
    { kind: "text", text: "Total Deductions: Rs. 2,135.00", size: 10 },
    { kind: "text", text: "Net Pay: Rs. 25,865.00", size: 12, bold: true },
  ];

  // 1. Single PDF generation test (target < 5,000 ms)
  const singleStart = performance.now();
  const pdfBytes = buildPdf(sampleLines);
  const singleDuration = performance.now() - singleStart;

  assert.ok(pdfBytes.byteLength > 0, "PDF should be generated");
  assert.ok(
    singleDuration < 5000,
    `Single PDF generation took ${singleDuration}ms (target < 5000ms)`,
  );
  assert.ok(
    singleDuration < 50,
    `Single PDF should take < 50ms: was ${singleDuration}ms`,
  );

  // 2. Batch generation test for 100 payslips
  const batchStart = performance.now();
  for (let i = 0; i < 100; i++) {
    const bytes = buildPdf(sampleLines);
    assert.ok(bytes.byteLength > 0);
  }
  const batchDuration = performance.now() - batchStart;

  assert.ok(
    batchDuration < 5000,
    `Batch 100 PDF generation took ${batchDuration}ms (target < 5000ms)`,
  );
});

test("Performance: Report grid responsiveness with 1000+ attendance records (NFR-2.3)", async () => {
  const db = new InMemoryTestDatabase();
  const client = db.createClient();

  // Generate 1200 attendance entries spanning across 12 months for 20 employees
  const entries = [];
  for (let empIdx = 1; empIdx <= 20; empIdx++) {
    for (let day = 1; day <= 60; day++) {
      const month = String(1 + (day % 12)).padStart(2, "0");
      const d = String(1 + (day % 28)).padStart(2, "0");
      entries.push({
        id: `att-${empIdx}-${day}`,
        employee_id: `emp-${empIdx}`,
        date: `2026-${month}-${d}`,
        code_id: TEST_IDS.codes.noApproval,
        approval_state: "approved",
      });
    }
  }
  db.tables.attendance_entries = entries;
  assert.equal(entries.length, 1200);

  // Measure filter query performance across 12+ months
  const queryStart = performance.now();
  // One request returns at most 1,000 rows, so the report reads in pages.
  const rows = await fetchAll((from, to) =>
    client
      .from("attendance_entries")
      .select("*")
      .gte("date", "2026-01-01")
      .lte("date", "2026-12-31")
      .order("id")
      .range(from, to),
  );

  const queryDuration = performance.now() - queryStart;

  assert.equal(rows.length, 1200);
  assert.ok(
    queryDuration < 1000,
    `1200-row filtering query took ${queryDuration}ms (target < 1000ms)`,
  );
});

test("Performance: Home screen load time under 2s for each role with realistic seeded data (NFR-1.1)", async () => {
  const db = new InMemoryTestDatabase();
  await seedDatabase(db);

  // Seed realistic volume: 50 attendance entries, 15 leave requests, 5 payroll runs
  for (let i = 0; i < 50; i++) {
    db.tables.attendance_entries.push({
      id: `att-seed-${i}`,
      employee_id: TEST_IDS.employees.employee,
      date: `2026-08-${String((i % 28) + 1).padStart(2, "0")}`,
      code_id: TEST_IDS.codes.noApproval,
      approval_state: "approved",
    });
  }

  for (let i = 0; i < 15; i++) {
    db.tables.leave_requests.push({
      id: `req-seed-${i}`,
      employee_id: TEST_IDS.employees.employee,
      date: `2026-09-${String((i % 28) + 1).padStart(2, "0")}`,
      code_id: TEST_IDS.codes.requiresApproval,
      status: "pending",
      visible_status: "applied",
    });
  }

  const roles = [
    { name: "employee", session: AUTH_FIXTURES.employee },
    { name: "team_lead", session: AUTH_FIXTURES.teamLead },
    { name: "manager", session: AUTH_FIXTURES.manager },
    { name: "hr_admin", session: AUTH_FIXTURES.hrAdmin },
  ];

  for (const role of roles) {
    const client = db.createClient(role.session);
    const start = performance.now();

    // Home screen queries data: employee info, today's attendance, pending approvals / requests, announcements
    const [empRes] = await Promise.all([
      client
        .from("employees")
        .select("*")
        .eq("id", role.session.employeeId)
        .maybeSingle(),
      client
        .from("attendance_entries")
        .select("*")
        .eq("employee_id", role.session.employeeId),
      client.from("leave_requests").select("*"),
    ]);

    const loadTime = performance.now() - start;

    assert.ok(empRes.data !== null || role.name === "hr_admin");
    assert.ok(
      loadTime < 2000,
      `Home screen load for ${role.name} took ${loadTime}ms (target < 2000ms)`,
    );
  }
});

test("Performance: 100 simultaneous concurrent-user simulation (NFR-2.1)", async () => {
  const db = new InMemoryTestDatabase();
  await seedDatabase(db);

  const totalConcurrentUsers = 100;
  const start = performance.now();

  const promises = Array.from(
    { length: totalConcurrentUsers },
    async (_, i) => {
      // 50% perform mark-attendance, 50% perform read-report
      const isMarker = i % 2 === 0;
      const client = db.createClient(AUTH_FIXTURES.employee);

      if (isMarker) {
        return client.from("attendance_entries").insert({
          id: `att-concurrent-${i}`,
          employee_id: TEST_IDS.employees.employee,
          date: `2026-09-17`,
          code_id: TEST_IDS.codes.noApproval,
          approval_state: "approved",
        });
      } else {
        return client.from("attendance_entries").select("*");
      }
    },
  );

  const results = await Promise.all(promises);
  const totalDuration = performance.now() - start;

  assert.equal(results.length, 100);
  assert.ok(
    totalDuration < 5000,
    `100 concurrent user simulation took ${totalDuration}ms (target < 5000ms)`,
  );
});
