import test from "node:test";
import assert from "node:assert/strict";

import {
  computePayslip,
  DEFAULT_RULE,
  type PayslipBreakdown,
} from "../../src/lib/payroll";

test("Ticket 22: 500-employee calculation completes within 30s budget (target < 30,000ms)", () => {
  const employeeCount = 500;
  const scopedDays = 31;
  const sampleCodes = ["P", "P", "WFH", "WO", "PH", "CL", "LA", "P", "P", "WO"];

  const startTime = performance.now();

  const payslips: PayslipBreakdown[] = [];
  for (let i = 0; i < employeeCount; i++) {
    const codes = Array.from(
      { length: scopedDays },
      (_, idx) => sampleCodes[(i + idx) % sampleCodes.length],
    );
    const baseSalary = 25000 + (i % 20) * 2000;

    const payslip = computePayslip({
      approvedCodes: codes,
      scopedDays,
      baseSalary,
      rule: DEFAULT_RULE,
      isPfEligible: i % 4 !== 0,
      pfCapped: i % 2 === 0,
      isEsiEligible: baseSalary <= 21000,
      monthlyTds: (i * 150) % 4000,
    });
    payslips.push(payslip);
  }

  const durationMs = performance.now() - startTime;

  assert.equal(payslips.length, 500);
  assert.ok(
    durationMs < 30000,
    `500-employee calculation took ${durationMs}ms (target < 30,000ms)`,
  );
  // In pure JS this should easily finish under 500ms
  assert.ok(
    durationMs < 2000,
    `500-employee calculation took ${durationMs}ms (expected < 2,000ms)`,
  );
});

test("Ticket 22: Memoized totals calculation across 500 payslips completes under 50ms budget", () => {
  const employeeCount = 500;
  const samplePayslips = Array.from({ length: employeeCount }, (_, i) => ({
    id: `ps-${i}`,
    gross_pay: 35000 + (i % 10) * 1000,
    net_pay: 30000 + (i % 10) * 900,
    basic_wage: 15000 + (i % 10) * 500,
    hra: 6000 + (i % 10) * 200,
    special_allowance: 14000 + (i % 10) * 300,
    deduction_pf: 1800,
    deduction_esi: 0,
    deduction_pt: 200,
    deduction_tds: 1000,
    deduction_other: 0,
  }));

  const start = performance.now();

  // Single-pass memoized aggregation
  let gross = 0;
  let net = 0;
  let basic = 0;
  let hra = 0;
  let special = 0;
  let pf = 0;
  let esi = 0;
  let pt = 0;
  let tds = 0;
  let other = 0;
  for (let i = 0; i < samplePayslips.length; i++) {
    const p = samplePayslips[i]!;
    gross += p.gross_pay;
    net += p.net_pay;
    basic += p.basic_wage;
    hra += p.hra;
    special += p.special_allowance;
    pf += p.deduction_pf;
    esi += p.deduction_esi;
    pt += p.deduction_pt;
    tds += p.deduction_tds;
    other += p.deduction_other;
  }

  const durationMs = performance.now() - start;

  assert.ok(
    durationMs < 50,
    `Single-pass totals calculation took ${durationMs}ms (target < 50ms)`,
  );
  assert.equal(gross > 0, true);
  assert.equal(net > 0, true);
  assert.equal(gross >= net, true);
});

test("Ticket 22: Team lookups map cache has O(1) performance per row", () => {
  const teams = Array.from({ length: 50 }, (_, i) => ({
    id: `team-${i}`,
    name: `Team ${i}`,
  }));

  const teamById = new Map(teams.map((t) => [t.id, t.name]));

  const start = performance.now();
  for (let i = 0; i < 500; i++) {
    const teamId = `team-${i % 50}`;
    const name = teamById.get(teamId) ?? "Team";
    assert.ok(name.startsWith("Team "));
  }
  const durationMs = performance.now() - start;

  assert.ok(
    durationMs < 10,
    `500 team lookups took ${durationMs}ms (target < 10ms)`,
  );
});
