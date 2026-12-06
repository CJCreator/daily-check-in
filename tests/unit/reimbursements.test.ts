import { describe, expect, test } from "bun:test";

import {
  computePayslip,
  ruleFor,
  type RuleSnapshot,
} from "../../src/lib/payroll";
import {
  buildReimbursementItems,
  claimInputError,
  claimsPayableInRun,
  netPayWithReimbursements,
  receiptAttentionItems,
  type PayableClaim,
} from "../../src/lib/reimbursements";
import { loadRunReimbursements } from "../../src/lib/reimbursements.server";

const EMP_A = "11111111-1111-1111-1111-111111111111";
const EMP_B = "22222222-2222-2222-2222-222222222222";

function claim(over: Partial<PayableClaim> & { id: string }): PayableClaim {
  return {
    employee_id: EMP_A,
    amount: 500,
    expense_date: "2026-09-10",
    status: "approved",
    description: "Taxi",
    category_label: "Travel",
    ...over,
  };
}

/** A stand-in for the supabase client: one table, the filters loadRunReimbursements applies. */
type FakeQuery = {
  select: () => FakeQuery;
  eq: (col: string, v: unknown) => FakeQuery;
  lte: (col: string, v: string) => FakeQuery;
  in: (col: string, v: unknown[]) => FakeQuery;
  then: (resolve: (v: unknown) => unknown) => unknown;
};

function fakeDb(rows: Record<string, unknown>[]) {
  return {
    from(_table: string) {
      let filtered = rows;
      const q: FakeQuery = {
        select: () => q,
        eq: (col: string, v: unknown) => {
          filtered = filtered.filter((r) => r[col] === v);
          return q;
        },
        lte: (col: string, v: string) => {
          filtered = filtered.filter((r) => (r[col] as string) <= v);
          return q;
        },
        in: (col: string, v: unknown[]) => {
          filtered = filtered.filter((r) => v.includes(r[col]));
          return q;
        },
        then: (resolve: (v: unknown) => unknown) =>
          resolve({ data: filtered, error: null }),
      };
      return q;
    },
  };
}

function row(over: Record<string, unknown> & { id: string }) {
  return {
    employee_id: EMP_A,
    amount: 500,
    expense_date: "2026-09-10",
    status: "approved",
    description: "Taxi",
    category: { label: "Travel" },
    receipt: { archived_at: null },
    ...over,
  };
}

describe("claim input", () => {
  const ok = {
    categoryId: "c1",
    amount: 250.5,
    expenseDate: "2026-09-01",
    description: "Cab to client",
  };
  test("a complete claim passes", () => {
    expect(claimInputError(ok, "2026-09-30")).toBeNull();
  });
  test("zero, negative, three-decimal and future-dated claims are refused", () => {
    expect(claimInputError({ ...ok, amount: 0 }, "2026-09-30")).not.toBeNull();
    expect(claimInputError({ ...ok, amount: -5 }, "2026-09-30")).not.toBeNull();
    expect(
      claimInputError({ ...ok, amount: 10.123 }, "2026-09-30"),
    ).not.toBeNull();
    expect(
      claimInputError({ ...ok, expenseDate: "2026-10-01" }, "2026-09-30"),
    ).not.toBeNull();
    expect(
      claimInputError({ ...ok, description: "  " }, "2026-09-30"),
    ).not.toBeNull();
  });
});

describe("which claims a run pays", () => {
  const claims = [
    claim({ id: "a1", expense_date: "2026-09-05" }),
    claim({ id: "a2", expense_date: "2026-09-30" }),
    claim({ id: "a3", expense_date: "2026-10-01" }),
    claim({ id: "a4", status: "paid" }),
    claim({ id: "a5", status: "pending" }),
    claim({ id: "a6", status: "rejected" }),
    claim({ id: "b1", employee_id: EMP_B }),
  ];

  test("approved, unpaid claims dated on or before the period end, for that employee only", () => {
    const ids = claimsPayableInRun(claims, EMP_A, "2026-09-30").map(
      (c) => c.id,
    );
    expect(ids).toEqual(["a1", "a2"]);
  });

  test("a claim dated after the period end waits for the next run", () => {
    expect(
      claimsPayableInRun(claims, EMP_A, "2026-10-31").map((c) => c.id),
    ).toContain("a3");
  });

  test("items are itemised and totalled to two decimals", () => {
    const { items, total } = buildReimbursementItems([
      claim({ id: "x", amount: "100.10" }),
      claim({ id: "y", amount: 0.2 }),
    ]);
    expect(items.map((i) => i.amount)).toEqual([100.1, 0.2]);
    expect(total).toBe(100.3);
    expect(items[0]).toMatchObject({ claim_id: "x", category: "Travel" });
  });
});

describe("payslip effect", () => {
  const snapshot: RuleSnapshot | null = null;
  const base = {
    approvedCodes: Array(30).fill("P"),
    scopedDays: 30,
    baseSalary: 60000,
    rule: ruleFor(snapshot, null),
    fullPeriod: true,
  };

  test("taxable gross and deductions are unchanged, net pay goes up by the claims", () => {
    const breakdown = computePayslip(base);
    const net = netPayWithReimbursements(
      breakdown.gross_pay,
      breakdown.total_deductions,
      1500.5,
    );
    expect(net).toBe(Math.round((breakdown.net_pay + 1500.5) * 100) / 100);
    // computePayslip never sees a claim, so the gross used for TDS and statutory deductions
    // is the same with or without one.
    expect(computePayslip(base).gross_pay).toBe(breakdown.gross_pay);
    expect(computePayslip(base).deduction_tds).toBe(breakdown.deduction_tds);
  });

  test("no claims leaves net pay as before", () => {
    const breakdown = computePayslip(base);
    expect(
      netPayWithReimbursements(
        breakdown.gross_pay,
        breakdown.total_deductions,
        0,
      ),
    ).toBe(breakdown.net_pay);
  });
});

describe("loading a run's reimbursements", () => {
  const employees = [
    { id: EMP_A, name: "Asha" },
    { id: EMP_B, name: "Bala" },
  ];

  test("recalculating gives the same lines (idempotent, nothing is reserved)", async () => {
    const db = fakeDb([
      row({ id: "a1" }),
      row({ id: "a2", amount: 250.25, expense_date: "2026-09-20" }),
      row({ id: "b1", employee_id: EMP_B, amount: 99 }),
    ]);
    const first = await loadRunReimbursements(db, "2026-09-30", employees);
    const second = await loadRunReimbursements(db, "2026-09-30", employees);
    expect([...second.byEmployee]).toEqual([...first.byEmployee]);
    expect(first.byEmployee.get(EMP_A)?.total).toBe(750.25);
    expect(first.byEmployee.get(EMP_B)?.total).toBe(99);
  });

  test("a claim approved after the calculation is not in it and is in the next one", async () => {
    const rows = [row({ id: "a1" })];
    const calculated = await loadRunReimbursements(
      fakeDb(rows),
      "2026-09-30",
      employees,
    );
    expect(
      calculated.byEmployee.get(EMP_A)?.items.map((i) => i.claim_id),
    ).toEqual(["a1"]);
    // The first run is finalized: a1 is paid. A claim approved afterwards waits.
    const afterFinalize = [
      row({ id: "a1", status: "paid" }),
      row({ id: "a2", expense_date: "2026-09-25" }),
    ];
    const next = await loadRunReimbursements(
      fakeDb(afterFinalize),
      "2026-10-31",
      employees,
    );
    expect(next.byEmployee.get(EMP_A)?.items.map((i) => i.claim_id)).toEqual([
      "a2",
    ]);
  });

  test("deleting a draft run releases its claims: they are payable again by the next run", async () => {
    const rows = [row({ id: "a1" })];
    const draft = await loadRunReimbursements(
      fakeDb(rows),
      "2026-09-30",
      employees,
    );
    expect(draft.byEmployee.has(EMP_A)).toBe(true);
    // The draft (and its payslips) is deleted. The claim row never changed.
    const again = await loadRunReimbursements(
      fakeDb(rows),
      "2026-09-30",
      employees,
    );
    expect(again.byEmployee.get(EMP_A)?.total).toBe(500);
  });

  test("an employee removed from the run no longer carries the claim; it is not lost", async () => {
    const rows = [row({ id: "a1" })];
    const without = await loadRunReimbursements(fakeDb(rows), "2026-09-30", [
      { id: EMP_B, name: "Bala" },
    ]);
    expect(without.byEmployee.size).toBe(0);
    const withAsha = await loadRunReimbursements(
      fakeDb(rows),
      "2026-09-30",
      employees,
    );
    expect(withAsha.byEmployee.get(EMP_A)?.total).toBe(500);
  });

  test("an approved claim with an archived receipt raises an attention item", async () => {
    const db = fakeDb([
      row({ id: "a1", receipt: { archived_at: "2026-09-12T00:00:00Z" } }),
      row({ id: "a2" }),
    ]);
    const result = await loadRunReimbursements(db, "2026-09-30", employees);
    expect(result.attention).toHaveLength(1);
    expect(result.attention[0]).toMatchObject({
      kind: "reimbursement_receipt_archived",
      claimId: "a1",
      employeeId: EMP_A,
    });
    expect(result.attention[0]!.message).toContain("Asha");
  });

  test("receiptAttentionItems ignores claims whose receipt is fine", () => {
    expect(receiptAttentionItems([claim({ id: "ok" })])).toEqual([]);
  });
});
