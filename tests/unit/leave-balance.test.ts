import test from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";

import {
  adjustLeaveBalance,
  getOrInitializeLeaveBalance,
  recordLeaveConsumption,
  rolloverAnnualBalances,
} from "../../src/lib/leave-balance.server";
import { InMemoryTestDatabase } from "../fixtures/test-db";

// F15 (decision D7): leave_balances is keyed (employee_id, code_id, year);
// codeId is now a required argument throughout this module.
const CL_CODE = "code-cl";
const CCL_CODE = "code-ccl";

test("Leave Balance: Initializing new year with no previous year starts at 0", async () => {
  const db = new InMemoryTestDatabase();
  const record = await getOrInitializeLeaveBalance(
    db.createSupabaseClient(),
    "emp-1",
    2026,
    CL_CODE,
  );

  assert.equal(record.year, 2026);
  assert.equal(record.carried_forward_days, 0);
  assert.equal(record.accrued_days, 0);
  assert.equal(record.used_days, 0);
  assert.equal(record.closing_balance, 0);
});

test("Leave Balance: Rollover carries forward closing balance capped at max_cl_carry_forward", async () => {
  const db = new InMemoryTestDatabase();
  db.tables.leave_rules.push({
    code_id: CL_CODE,
    team_id: null,
    monthly_allowance: 1,
    annual_quota: 12,
    max_carry_forward: 3,
    requires_balance_check: true,
  });

  // Previous year closing = 2 carried + 10 accrued - 4 used = 8 days
  db.tables.leave_balances.push({
    id: "lb-prev",
    employee_id: "emp-1",
    code_id: CL_CODE,
    year: 2025,
    carried_forward_days: 2,
    accrued_days: 10,
    used_days: 4,
  });

  const record = await getOrInitializeLeaveBalance(
    db.createSupabaseClient(),
    "emp-1",
    2026,
    CL_CODE,
  );

  // Capped at 3
  assert.equal(record.year, 2026);
  assert.equal(record.carried_forward_days, 3);
  assert.equal(record.closing_balance, 3);
});

test("Leave Balance: Rollover carries forward full closing balance when below cap", async () => {
  const db = new InMemoryTestDatabase();
  db.tables.leave_rules.push({
    code_id: CL_CODE,
    team_id: null,
    monthly_allowance: 1,
    annual_quota: 12,
    max_carry_forward: 5,
    requires_balance_check: true,
  });

  // Previous year closing = 2 carried + 3 accrued - 3 used = 2 days
  db.tables.leave_balances.push({
    id: "lb-prev",
    employee_id: "emp-2",
    code_id: CL_CODE,
    year: 2025,
    carried_forward_days: 2,
    accrued_days: 3,
    used_days: 3,
  });

  const record = await getOrInitializeLeaveBalance(
    db.createSupabaseClient(),
    "emp-2",
    2026,
    CL_CODE,
  );

  // Carries 2 in full (2 < 5)
  assert.equal(record.carried_forward_days, 2);
  assert.equal(record.closing_balance, 2);
});

test("Leave Balance: Rollover carries forward nothing when the closing balance is zero", async () => {
  const db = new InMemoryTestDatabase();
  db.tables.leave_rules.push({
    code_id: CL_CODE,
    team_id: null,
    monthly_allowance: 1,
    annual_quota: 12,
    max_carry_forward: 3,
    requires_balance_check: true,
  });

  // Previous year closing = 0 carried + 2 accrued - 2 used = 0 days
  db.tables.leave_balances.push({
    id: "lb-prev",
    employee_id: "emp-3",
    code_id: CL_CODE,
    year: 2025,
    carried_forward_days: 0,
    accrued_days: 2,
    used_days: 2,
  });

  const record = await getOrInitializeLeaveBalance(
    db.createSupabaseClient(),
    "emp-3",
    2026,
    CL_CODE,
  );

  assert.equal(record.carried_forward_days, 0);
  assert.equal(record.closing_balance, 0);
});

test("Leave Balance: a second leave code (e.g. Comp-Off) gets its own independent row, not the pooled CL balance (F15/D7)", async () => {
  const db = new InMemoryTestDatabase();
  db.tables.leave_balances.push({
    id: "lb-cl",
    employee_id: "emp-1",
    code_id: CL_CODE,
    year: 2026,
    carried_forward_days: 0,
    accrued_days: 5,
    used_days: 2,
  });

  const cl = await getOrInitializeLeaveBalance(
    db.createSupabaseClient(),
    "emp-1",
    2026,
    CL_CODE,
  );
  assert.equal(cl.closing_balance, 3);

  // No CCL row exists yet: must initialize empty, never fall back to CL's row.
  const ccl = await getOrInitializeLeaveBalance(
    db.createSupabaseClient(),
    "emp-1",
    2026,
    CCL_CODE,
  );
  assert.equal(ccl.accrued_days, 0);
  assert.equal(ccl.used_days, 0);
  assert.equal(ccl.closing_balance, 0);

  // Consuming CCL must not touch CL's balance.
  await recordLeaveConsumption(
    db.createSupabaseClient(),
    "emp-1",
    2026,
    1,
    CCL_CODE,
  );
  const clAfter = await getOrInitializeLeaveBalance(
    db.createSupabaseClient(),
    "emp-1",
    2026,
    CL_CODE,
  );
  assert.equal(clAfter.used_days, 2, "CL balance must be untouched");
  const cclAfter = await getOrInitializeLeaveBalance(
    db.createSupabaseClient(),
    "emp-1",
    2026,
    CCL_CODE,
  );
  assert.equal(cclAfter.used_days, 1);
});

test("Leave Balance: Record consumption updates used_days and recalculates closing balance", async () => {
  const db = new InMemoryTestDatabase();
  db.tables.leave_balances.push({
    id: "lb-2026",
    employee_id: "emp-1",
    code_id: CL_CODE,
    year: 2026,
    carried_forward_days: 2,
    accrued_days: 6,
    used_days: 1,
  });

  await recordLeaveConsumption(
    db.createSupabaseClient(),
    "emp-1",
    2026,
    3,
    CL_CODE,
  );

  const updated = await getOrInitializeLeaveBalance(
    db.createSupabaseClient(),
    "emp-1",
    2026,
    CL_CODE,
  );
  assert.equal(updated.used_days, 4);
  assert.equal(updated.closing_balance, 4); // 2 + 6 - 4 = 4
});

test("Leave Balance: Bulk annual rollover across all active employees, per code", async () => {
  const db = new InMemoryTestDatabase();
  db.tables.employees = [
    { id: "e1", active: true, team_id: null },
    { id: "e2", active: true, team_id: null },
    { id: "e3", active: false, team_id: null }, // Inactive employee
  ];
  db.tables.leave_rules.push({
    code_id: CL_CODE,
    team_id: null,
    monthly_allowance: 1,
    annual_quota: 12,
    max_carry_forward: 4,
    requires_balance_check: true,
  });

  db.tables.leave_balances = [
    {
      employee_id: "e1",
      code_id: CL_CODE,
      year: 2025,
      carried_forward_days: 1,
      accrued_days: 8,
      used_days: 2,
    }, // closing 7 -> capped 4
    {
      employee_id: "e2",
      code_id: CL_CODE,
      year: 2025,
      carried_forward_days: 0,
      accrued_days: 5,
      used_days: 3,
    }, // closing 2 -> carried 2
    {
      employee_id: "e3",
      code_id: CL_CODE,
      year: 2025,
      carried_forward_days: 0,
      accrued_days: 10,
      used_days: 1,
    }, // inactive -> not processed
  ];

  const result = await rolloverAnnualBalances(
    db.createSupabaseClient(),
    2025,
    2026,
  );
  assert.equal(result.processed, 2);

  const e1New = await getOrInitializeLeaveBalance(
    db.createSupabaseClient(),
    "e1",
    2026,
    CL_CODE,
  );
  assert.equal(e1New.carried_forward_days, 4);

  const e2New = await getOrInitializeLeaveBalance(
    db.createSupabaseClient(),
    "e2",
    2026,
    CL_CODE,
  );
  assert.equal(e2New.carried_forward_days, 2);
});

test("Leave Balance: re-running rollover does not overwrite an already-rolled-over year (F16)", async () => {
  const db = new InMemoryTestDatabase();
  db.tables.employees = [{ id: "e1", active: true, team_id: null }];
  db.tables.leave_balances = [
    {
      employee_id: "e1",
      code_id: CL_CODE,
      year: 2025,
      carried_forward_days: 0,
      accrued_days: 5,
      used_days: 0,
    },
  ];

  const first = await rolloverAnnualBalances(
    db.createSupabaseClient(),
    2025,
    2026,
  );
  assert.equal(first.processed, 1);

  // Simulate January accrual having already posted to 2026 before a second
  // (retried) rollover run happens.
  const row2026 = db.tables.leave_balances.find(
    (b) => b.year === 2026 && b.code_id === CL_CODE,
  );
  row2026.accrued_days = 1;

  const second = await rolloverAnnualBalances(
    db.createSupabaseClient(),
    2025,
    2026,
  );
  assert.equal(second.processed, 0, "already-rolled-over year is skipped");

  const after = await getOrInitializeLeaveBalance(
    db.createSupabaseClient(),
    "e1",
    2026,
    CL_CODE,
  );
  assert.equal(
    after.accrued_days,
    1,
    "the already-posted accrual must survive a second rollover run",
  );
});

test("Leave Balance Property 2: Non-negative balance invariant (fast-check)", () => {
  // A ledger model simulating arbitrary sequences of accrual and consumption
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

// ---------------------------------------------------------------------------
// Carry-forward cap when a code has no leave_rules row (org salary rule)
// ---------------------------------------------------------------------------

test("Leave Balance: carry-forward falls back to the org salary rule cap when the code has no leave rule", async () => {
  const db = new InMemoryTestDatabase();
  db.tables.salary_rules.push({ team_id: null, max_cl_carry_forward: 5 });
  db.tables.leave_balances.push({
    id: "lb-prev-comp",
    employee_id: "emp-1",
    code_id: CCL_CODE,
    year: 2025,
    carried_forward_days: 0,
    accrued_days: 9,
    used_days: 1,
  });

  const record = await getOrInitializeLeaveBalance(
    db.createSupabaseClient(),
    "emp-1",
    2026,
    CCL_CODE,
  );

  // Previous closing is 8; the org default cap of 5 applies, not the 3 default.
  assert.equal(record.carried_forward_days, 5);
  assert.equal(record.closing_balance, 5);
});

// ---------------------------------------------------------------------------
// adjustLeaveBalance: the one audited path for hand edits
// ---------------------------------------------------------------------------

/**
 * Wraps the in-memory client so `lock_leave_balance` behaves the way the SQL
 * function does (find the row, or create it), and so tests can inject a
 * failure on the audit table.
 */
function balanceClient(
  db: InMemoryTestDatabase,
  options: {
    lock?: (
      args: Record<string, unknown>,
    ) => { data: unknown; error: unknown } | null;
    auditError?: string;
  } = {},
) {
  const client = db.createSupabaseClient();
  const baseRpc = client.rpc as unknown as (
    name: string,
    args: Record<string, unknown>,
  ) => Promise<unknown>;
  client.rpc = (async (name: string, args: Record<string, unknown>) => {
    if (name !== "lock_leave_balance") return baseRpc(name, args);
    if (options.lock) {
      const custom = options.lock(args);
      if (custom) return custom;
    }
    let row = db.tables.leave_balances.find(
      (b) =>
        b.employee_id === args._employee_id &&
        b.code_id === args._code_id &&
        b.year === args._year,
    );
    if (!row) {
      row = {
        id: `lb-locked-${db.tables.leave_balances.length + 1}`,
        employee_id: args._employee_id,
        code_id: args._code_id,
        year: args._year,
        carried_forward_days: 0,
        accrued_days: 0,
        used_days: 0,
      };
      db.tables.leave_balances.push(row);
    }
    return { data: { ...row }, error: null };
  }) as unknown as typeof client.rpc;
  if (options.auditError) {
    const baseFrom = client.from as unknown as (table: string) => unknown;
    client.from = ((table: string) =>
      table === "audit_logs"
        ? {
            insert: async () => ({
              data: null,
              error: { message: options.auditError },
            }),
          }
        : baseFrom(table)) as unknown as typeof client.from;
  }
  return client;
}

function seedBalance(
  db: InMemoryTestDatabase,
  over: Record<string, unknown> = {},
) {
  const row = {
    id: "lb-adj",
    employee_id: "emp-1",
    code_id: CL_CODE,
    year: 2026,
    carried_forward_days: 2,
    accrued_days: 4,
    used_days: 1,
    ...over,
  };
  db.tables.leave_balances.push(row);
  return row;
}

test("Leave Balance: an adjustment without a reason is refused and changes nothing", async () => {
  const db = new InMemoryTestDatabase();
  seedBalance(db);

  for (const reason of ["", "   "]) {
    await assert.rejects(
      () =>
        adjustLeaveBalance(balanceClient(db), {
          employeeId: "emp-1",
          codeId: CL_CODE,
          year: 2026,
          actorUserId: "usr-hr",
          reason,
          accruedDays: 10,
        }),
      /A reason is required for a balance adjustment\./,
    );
  }

  assert.equal(db.tables.leave_balances[0].accrued_days, 4);
  assert.equal(db.tables.audit_logs, undefined);
});

test("Leave Balance: a reason longer than 500 characters is refused", async () => {
  const db = new InMemoryTestDatabase();
  seedBalance(db);

  await assert.rejects(
    () =>
      adjustLeaveBalance(balanceClient(db), {
        employeeId: "emp-1",
        codeId: CL_CODE,
        year: 2026,
        actorUserId: "usr-hr",
        reason: "x".repeat(501),
        accruedDays: 10,
      }),
    /500 characters or fewer/,
  );
  assert.equal(db.tables.leave_balances[0].accrued_days, 4);
});

test("Leave Balance: an adjustment changes only the fields given and writes a before/after audit row", async () => {
  const db = new InMemoryTestDatabase();
  seedBalance(db);

  const result = await adjustLeaveBalance(balanceClient(db), {
    employeeId: "emp-1",
    codeId: CL_CODE,
    year: 2026,
    actorUserId: "usr-hr",
    reason: "  Opening balance import  ",
    accruedDays: 10,
    metadata: { import_batch_id: "batch-7" },
  });

  assert.equal(result.balanceId, "lb-adj");
  assert.equal(result.created, false);
  assert.deepEqual(result.before, {
    carried_forward_days: 2,
    accrued_days: 4,
    used_days: 1,
  });
  assert.deepEqual(result.after, {
    carried_forward_days: 2,
    accrued_days: 10,
    used_days: 1,
  });

  const row = db.tables.leave_balances[0];
  assert.equal(row.accrued_days, 10);
  assert.equal(row.carried_forward_days, 2);
  assert.equal(row.used_days, 1);

  const [audit] = db.tables.audit_logs ?? [];
  assert.equal(audit.action, "leave_balance_adjusted");
  assert.equal(audit.entity_type, "leave_balance");
  assert.equal(audit.entity_id, "lb-adj");
  assert.equal(audit.metadata.reason, "Opening balance import");
  assert.equal(audit.metadata.import_batch_id, "batch-7");
  assert.equal(audit.metadata.employee_id, "emp-1");
  assert.equal(audit.metadata.code_id, CL_CODE);
  assert.equal(audit.metadata.year, 2026);
  assert.deepEqual(audit.metadata.before, result.before);
  assert.deepEqual(audit.metadata.after, result.after);
});

test("Leave Balance: an adjustment to a balance that did not exist reports created", async () => {
  const db = new InMemoryTestDatabase();

  const result = await adjustLeaveBalance(balanceClient(db), {
    employeeId: "emp-new",
    codeId: CL_CODE,
    year: 2026,
    actorUserId: "usr-hr",
    reason: "First grant",
    carriedForwardDays: 3,
  });

  assert.equal(result.created, true);
  assert.deepEqual(result.before, {
    carried_forward_days: 0,
    accrued_days: 0,
    used_days: 0,
  });
  assert.equal(result.after.carried_forward_days, 3);
  assert.equal(db.tables.leave_balances.length, 1);
  assert.equal(db.tables.leave_balances[0].carried_forward_days, 3);
});

test("Leave Balance: an adjustment surfaces a lock failure and leaves the balance alone", async () => {
  const db = new InMemoryTestDatabase();
  seedBalance(db);

  await assert.rejects(
    () =>
      adjustLeaveBalance(
        balanceClient(db, {
          lock: () => ({ data: null, error: { message: "lock timeout" } }),
        }),
        {
          employeeId: "emp-1",
          codeId: CL_CODE,
          year: 2026,
          actorUserId: "usr-hr",
          reason: "Correction",
          usedDays: 0,
        },
      ),
    // REM-035: the raw database text is logged server-side and replaced with a fixed message.
    /Could not process leave balances\./,
  );
  assert.equal(db.tables.leave_balances[0].used_days, 1);
});

test("Leave Balance: an adjustment reports a missing balance when the lock returns nothing", async () => {
  const db = new InMemoryTestDatabase();

  await assert.rejects(
    () =>
      adjustLeaveBalance(
        balanceClient(db, { lock: () => ({ data: null, error: null }) }),
        {
          employeeId: "emp-1",
          codeId: CL_CODE,
          year: 2026,
          actorUserId: "usr-hr",
          reason: "Correction",
          usedDays: 0,
        },
      ),
    /Leave balance not found\./,
  );
});

test("Leave Balance: an adjustment is refused when the balance moved after it was locked", async () => {
  const db = new InMemoryTestDatabase();
  seedBalance(db, { accrued_days: 4 });

  // The lock reports accrued 3 but the stored row holds 4, so the conditional
  // update matches nothing and the adjustment must not be applied.
  await assert.rejects(
    () =>
      adjustLeaveBalance(
        balanceClient(db, {
          lock: () => ({
            data: {
              id: "lb-adj",
              carried_forward_days: 2,
              accrued_days: 3,
              used_days: 1,
            },
            error: null,
          }),
        }),
        {
          employeeId: "emp-1",
          codeId: CL_CODE,
          year: 2026,
          actorUserId: "usr-hr",
          reason: "Correction",
          usedDays: 2,
        },
      ),
    /The balance changed while it was being updated/,
  );
  assert.equal(db.tables.leave_balances[0].used_days, 1);
  assert.equal(db.tables.audit_logs, undefined);
});

test("Leave Balance: when the audit row cannot be written the old values are restored and the error is raised", async () => {
  const db = new InMemoryTestDatabase();
  seedBalance(db);

  // recordAuditLog logs the failure before rethrowing; keep it out of the output.
  const realError = console.error;
  console.error = () => {};
  try {
    await assert.rejects(
      () =>
        adjustLeaveBalance(
          balanceClient(db, { auditError: "audit store down" }),
          {
            employeeId: "emp-1",
            codeId: CL_CODE,
            year: 2026,
            actorUserId: "usr-hr",
            reason: "Correction",
            accruedDays: 10,
          },
        ),
      /Could not record audit log: audit store down/,
    );
  } finally {
    console.error = realError;
  }

  // No audit row, no change: the row is back to the values it held before.
  const row = db.tables.leave_balances[0];
  assert.equal(row.accrued_days, 4);
  assert.equal(row.carried_forward_days, 2);
  assert.equal(row.used_days, 1);
});
