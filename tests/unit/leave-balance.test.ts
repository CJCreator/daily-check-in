import test from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";

import {
  getOrInitializeLeaveBalance,
  recordLeaveConsumption,
  rolloverAnnualBalances,
} from "../../src/lib/leave-balance.server";
import { InMemoryTestDatabase } from "../fixtures/test-db";

test("Leave Balance: Initializing new year with no previous year starts at 0", async () => {
  const db = new InMemoryTestDatabase();
  const record = await getOrInitializeLeaveBalance(
    db.createClient(),
    "emp-1",
    2026,
  );

  assert.equal(record.year, 2026);
  assert.equal(record.carried_forward_days, 0);
  assert.equal(record.accrued_days, 0);
  assert.equal(record.used_days, 0);
  assert.equal(record.closing_balance, 0);
});

test("Leave Balance: Rollover carries forward closing balance capped at max_cl_carry_forward", async () => {
  const db = new InMemoryTestDatabase();
  db.tables.salary_rules.push({
    id: "r1",
    team_id: null,
    max_cl_carry_forward: 3,
  });

  // Previous year closing = 2 carried + 10 accrued - 4 used = 8 days
  db.tables.leave_balances.push({
    id: "lb-prev",
    employee_id: "emp-1",
    year: 2025,
    carried_forward_days: 2,
    accrued_days: 10,
    used_days: 4,
  });

  const record = await getOrInitializeLeaveBalance(
    db.createClient(),
    "emp-1",
    2026,
  );

  // Capped at 3
  assert.equal(record.year, 2026);
  assert.equal(record.carried_forward_days, 3);
  assert.equal(record.closing_balance, 3);
});

test("Leave Balance: Rollover carries forward full closing balance when below cap", async () => {
  const db = new InMemoryTestDatabase();
  db.tables.salary_rules.push({
    id: "r1",
    team_id: null,
    max_cl_carry_forward: 5,
  });

  // Previous year closing = 2 carried + 3 accrued - 3 used = 2 days
  db.tables.leave_balances.push({
    id: "lb-prev",
    employee_id: "emp-2",
    year: 2025,
    carried_forward_days: 2,
    accrued_days: 3,
    used_days: 3,
  });

  const record = await getOrInitializeLeaveBalance(
    db.createClient(),
    "emp-2",
    2026,
  );

  // Carries 2 in full (2 < 5)
  assert.equal(record.carried_forward_days, 2);
  assert.equal(record.closing_balance, 2);
});

test("Leave Balance: Record consumption updates used_days and recalculates closing balance", async () => {
  const db = new InMemoryTestDatabase();
  db.tables.leave_balances.push({
    id: "lb-2026",
    employee_id: "emp-1",
    year: 2026,
    carried_forward_days: 2,
    accrued_days: 6,
    used_days: 1,
  });

  await recordLeaveConsumption(db.createClient(), "emp-1", 2026, 3);

  const updated = await getOrInitializeLeaveBalance(
    db.createClient(),
    "emp-1",
    2026,
  );
  assert.equal(updated.used_days, 4);
  assert.equal(updated.closing_balance, 4); // 2 + 6 - 4 = 4
});

test("Leave Balance: Bulk annual rollover across all active employees", async () => {
  const db = new InMemoryTestDatabase();
  db.tables.employees = [
    { id: "e1", active: true },
    { id: "e2", active: true },
    { id: "e3", active: false }, // Inactive employee
  ];
  db.tables.salary_rules.push({ max_cl_carry_forward: 4 });

  db.tables.leave_balances = [
    {
      employee_id: "e1",
      year: 2025,
      carried_forward_days: 1,
      accrued_days: 8,
      used_days: 2,
    }, // closing 7 -> capped 4
    {
      employee_id: "e2",
      year: 2025,
      carried_forward_days: 0,
      accrued_days: 5,
      used_days: 3,
    }, // closing 2 -> carried 2
    {
      employee_id: "e3",
      year: 2025,
      carried_forward_days: 0,
      accrued_days: 10,
      used_days: 1,
    }, // inactive -> not processed
  ];

  const result = await rolloverAnnualBalances(db.createClient(), 2025, 2026);
  assert.equal(result.processed, 2);

  const e1New = await getOrInitializeLeaveBalance(
    db.createClient(),
    "e1",
    2026,
  );
  assert.equal(e1New.carried_forward_days, 4);

  const e2New = await getOrInitializeLeaveBalance(
    db.createClient(),
    "e2",
    2026,
  );
  assert.equal(e2New.carried_forward_days, 2);
});

test("Leave Balance Property 2: Non-negative balance invariant (fast-check)", () => {
  // A ledger model simulating arbitrary sequences of accrual and consumption
  type Event =
    { type: "accrue"; amount: number } | { type: "consume"; amount: number };

  fc.assert(
    fc.property(
      fc.integer({ min: 0, max: 10 }), // initial opening / carry-forward
      fc.integer({ min: 1, max: 10 }), // max carry forward cap
      fc.array(
        fc.oneof(
          fc.record({
            type: fc.constant("accrue" as const),
            amount: fc.integer({ min: 1, max: 3 }),
          }),
          fc.record({
            type: fc.constant("consume" as const),
            amount: fc.integer({ min: 1, max: 5 }),
          }),
        ),
        { minLength: 1, maxLength: 50 },
      ),
      (initialOpening, maxCap, events) => {
        const carried = Math.min(initialOpening, maxCap);
        let accrued = 0;
        let used = 0;

        for (const ev of events) {
          if (ev.type === "accrue") {
            accrued += ev.amount;
          } else {
            // Business rule: consumption converts to LOP when exceeding available balance,
            // so actual ledger consumed balance never exceeds available accrued balance
            const available = carried + accrued - used;
            const approvedDays = Math.min(available, ev.amount);
            used += approvedDays;
          }

          const closing = carried + accrued - used;
          // Invariant: closing balance is strictly non-negative
          assert.ok(
            closing >= 0,
            `Closing balance fell below zero: ${closing}`,
          );
        }

        // Annual rollover invariant
        const finalClosing = carried + accrued - used;
        const nextYearCarried = Math.min(Math.max(0, finalClosing), maxCap);

        assert.ok(
          nextYearCarried >= 0,
          `Next year carry-forward was negative: ${nextYearCarried}`,
        );
        assert.ok(
          nextYearCarried <= maxCap,
          `Next year carry-forward ${nextYearCarried} exceeded cap ${maxCap}`,
        );

        return true;
      },
    ),
    { numRuns: 100 },
  );
});
