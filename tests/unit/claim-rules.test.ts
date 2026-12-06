import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  approvalProgress,
  base64Length,
  buildReimbursementItems,
  categoryCapError,
  claimFieldErrors,
  claimInputError,
  decisionOutcome,
  DECISION_MESSAGE,
  isMissingSchemaError,
  isPossibleDuplicate,
  MAX_RECEIPT_BYTES,
  needsSecondApproval,
  normaliseGstin,
  possibleDuplicates,
  receiptSizeError,
  VERCEL_REQUEST_LIMIT_BYTES,
  type DuplicateCandidate,
} from "../../src/lib/reimbursements";
import {
  claimSubmittedMessage,
  loadRunReimbursements,
} from "../../src/lib/reimbursements.server";

const root = join(import.meta.dir, "..", "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

const EMP = "11111111-1111-1111-1111-111111111111";
const OTHER = "22222222-2222-2222-2222-222222222222";
const TODAY = "2026-09-30";
const ok = {
  categoryId: "c1",
  amount: 2500,
  expenseDate: "2026-09-01",
  description: "Cab to client",
};

describe("per-claim cap", () => {
  const travel = { label: "Travel", capAmount: 2000 };
  test("a claim above its category's cap is refused with the cap in INR", () => {
    expect(categoryCapError(2500, travel)).toBe(
      "Travel claims are capped at ₹2,000.00 per claim.",
    );
    expect(claimFieldErrors(ok, TODAY, travel).amount).toContain("₹2,000.00");
    expect(claimInputError(ok, TODAY, travel)).toContain("capped");
  });
  test("at the cap, with no cap, or with no rules the claim passes", () => {
    expect(categoryCapError(2000, travel)).toBeNull();
    expect(
      categoryCapError(2500, { label: "Travel", capAmount: null }),
    ).toBeNull();
    expect(claimInputError(ok, TODAY)).toBeNull();
  });
});

describe("inline field errors", () => {
  test("each problem is keyed to its own field", () => {
    const errors = claimFieldErrors(
      {
        categoryId: "",
        amount: 0,
        expenseDate: "2026-10-05",
        description: " ",
        billNumber: "x".repeat(61),
        vendorGstin: "NOT-A-GSTIN",
      },
      TODAY,
    );
    expect(Object.keys(errors).sort()).toEqual(
      [
        "amount",
        "billNumber",
        "categoryId",
        "description",
        "expenseDate",
        "vendorGstin",
      ].sort(),
    );
    expect(claimInputError({ ...ok, categoryId: "" }, TODAY)).toBe(
      "Pick a category.",
    );
  });
  test("bill number and GSTIN are optional; a valid GSTIN is accepted in any case and spacing", () => {
    expect(
      claimFieldErrors({ ...ok, billNumber: "", vendorGstin: "" }, TODAY),
    ).toEqual({});
    expect(normaliseGstin(" 29abcde1234f1z5 ")).toBe("29ABCDE1234F1Z5");
    expect(
      claimFieldErrors({ ...ok, vendorGstin: "29abcde1234f1z5" }, TODAY),
    ).toEqual({});
    expect(
      claimFieldErrors({ ...ok, vendorGstin: "29ABCDE1234F1X5" }, TODAY)
        .vendorGstin,
    ).toBeDefined();
  });
  test("the form marks invalid fields with aria-invalid and does not rely on toasts", () => {
    const form = read(
      "src/features/reimbursements/components/NewClaimForm.tsx",
    );
    expect(form).toContain("aria-invalid");
    expect(form).toContain("aria-describedby");
    expect(form).not.toContain("toast.error");
  });
});

describe("double submit", () => {
  test("the form locks on the first click, before the receipt is read", () => {
    const form = read(
      "src/features/reimbursements/components/NewClaimForm.tsx",
    );
    const guard = form.indexOf("if (busyRef.current) return;");
    const lock = form.indexOf("busyRef.current = true;");
    const encode = form.indexOf("await fileToBase64(file)");
    expect(guard).toBeGreaterThan(-1);
    expect(lock).toBeGreaterThan(guard);
    expect(encode).toBeGreaterThan(lock);
  });
});

describe("withdraw", () => {
  test("withdrawing asks for confirmation first", () => {
    const table = read(
      "src/features/reimbursements/components/ClaimsTable.tsx",
    );
    expect(table).toContain("AlertDialog");
    expect(table).toContain("Withdraw this claim?");
    expect(table).toContain("onClick={() => setConfirming(claim)}");
  });
});

describe("receipt size", () => {
  test("a receipt at the limit, base64-encoded, fits Vercel's 4.5 MB request limit", () => {
    expect(base64Length(MAX_RECEIPT_BYTES) + 4096).toBeLessThan(
      VERCEL_REQUEST_LIMIT_BYTES,
    );
    expect(receiptSizeError(MAX_RECEIPT_BYTES)).toBeNull();
    expect(receiptSizeError(MAX_RECEIPT_BYTES + 1)).toContain("3 MB");
  });
});

describe("extra approval", () => {
  test("only claims above the configured amount need it; empty turns it off", () => {
    expect(needsSecondApproval(50_001, 50_000)).toBe(true);
    expect(needsSecondApproval(50_000, 50_000)).toBe(false);
    expect(needsSecondApproval(1_000_000, null)).toBe(false);
    expect(needsSecondApproval(1_000_000, 0)).toBe(false);
  });
  test("a first approval is its own outcome, never reported as a rejection", () => {
    expect(
      decisionOutcome({ status: "pending", awaiting_second_approval: true }),
    ).toBe("first_approved");
    expect(decisionOutcome({ status: "approved" })).toBe("approved");
    expect(decisionOutcome({ status: "rejected" })).toBe("rejected");
    expect(() => decisionOutcome({ status: "withdrawn" })).toThrow();
    expect(DECISION_MESSAGE.first_approved).toContain("Another approver");
  });
  test("progress shows on pending two-approval claims only", () => {
    expect(
      approvalProgress({ status: "pending", needs_second_approval: true }),
    ).toBe("Needs 2 approvals");
    expect(
      approvalProgress({
        status: "pending",
        needs_second_approval: true,
        first_approved_by: "e1",
      }),
    ).toBe("1 of 2 approvals given");
    expect(
      approvalProgress({ status: "approved", needs_second_approval: true }),
    ).toBeNull();
  });
});

describe("possible duplicate claims", () => {
  const c = (
    over: Partial<DuplicateCandidate> & { id: string; created_at: string },
  ): DuplicateCandidate => ({
    employee_id: EMP,
    amount: 500,
    expense_date: "2026-09-10",
    category_id: "travel",
    bill_number: null,
    status: "pending",
    ...over,
  });

  test("same amount, date and category flags the later claim, pointing at the earlier", () => {
    const dupes = possibleDuplicates([
      c({ id: "a", created_at: "2026-09-11T10:00:00Z" }),
      c({ id: "b", created_at: "2026-09-12T10:00:00Z", amount: "500.00" }),
    ]);
    expect(dupes.get("b")).toBe("a");
    expect(dupes.has("a")).toBe(false);
  });
  test("the same bill number flags it even on another date or amount", () => {
    const dupes = possibleDuplicates([
      c({ id: "a", created_at: "2026-09-11T10:00:00Z", bill_number: "INV-9" }),
      c({
        id: "b",
        created_at: "2026-09-12T10:00:00Z",
        bill_number: " inv-9 ",
        amount: 999,
        expense_date: "2026-09-01",
      }),
    ]);
    expect(dupes.get("b")).toBe("a");
  });
  test("other employees, other categories, withdrawn and rejected claims do not count", () => {
    const dupes = possibleDuplicates([
      c({ id: "w", created_at: "2026-09-10T10:00:00Z", status: "withdrawn" }),
      c({ id: "r", created_at: "2026-09-10T11:00:00Z", status: "rejected" }),
      c({ id: "o", created_at: "2026-09-10T12:00:00Z", employee_id: OTHER }),
      c({ id: "m", created_at: "2026-09-10T13:00:00Z", category_id: "meals" }),
      c({ id: "x", created_at: "2026-09-12T10:00:00Z" }),
    ]);
    expect(dupes.has("x")).toBe(false);
  });
  test("a new claim is checked against the employee's earlier claims", () => {
    const earlier = [
      c({ id: "a", created_at: "2026-09-11T10:00:00Z", status: "paid" }),
    ];
    expect(
      isPossibleDuplicate(
        {
          employee_id: EMP,
          amount: 500,
          expense_date: "2026-09-10",
          category_id: "travel",
        },
        earlier,
      ),
    ).toBe(true);
    expect(
      isPossibleDuplicate(
        {
          employee_id: EMP,
          amount: 501,
          expense_date: "2026-09-10",
          category_id: "travel",
        },
        earlier,
      ),
    ).toBe(false);
  });
  test("the approver's in-app message carries the flag", () => {
    expect(
      claimSubmittedMessage("Asha", 500, { possibleDuplicate: true }),
    ).toContain("Possible duplicate");
    expect(claimSubmittedMessage("Asha", 500)).not.toContain("duplicate");
  });
});

describe("taxable claims", () => {
  test("taxable amounts are totalled apart; the payslip total still covers every claim", () => {
    const { items, total, taxableTotal } = buildReimbursementItems([
      {
        id: "t",
        employee_id: EMP,
        amount: 1000,
        expense_date: "2026-09-01",
        status: "approved",
        taxable: true,
      },
      {
        id: "n",
        employee_id: EMP,
        amount: 250.5,
        expense_date: "2026-09-02",
        status: "approved",
      },
    ]);
    expect(total).toBe(1250.5);
    expect(taxableTotal).toBe(1000);
    expect(items.map((i) => i.taxable)).toEqual([true, false]);
  });

  type FakeQuery = {
    select: (c: string) => FakeQuery;
    eq: () => FakeQuery;
    lte: () => FakeQuery;
    in: () => FakeQuery;
    then: (resolve: (v: unknown) => unknown) => unknown;
  };

  function fakeDb(rows: Record<string, unknown>[], missingTaxable: boolean) {
    const selects: string[] = [];
    return {
      selects,
      from() {
        let columns = "";
        const q: FakeQuery = {
          select: (c: string) => {
            columns = c;
            selects.push(c);
            return q;
          },
          eq: () => q,
          lte: () => q,
          in: () => q,
          then: (resolve: (v: unknown) => unknown) =>
            resolve(
              missingTaxable && columns.includes("taxable")
                ? {
                    data: null,
                    error: {
                      code: "42703",
                      message:
                        "column reimbursement_claims.taxable does not exist",
                    },
                  }
                : { data: rows, error: null },
            ),
        };
        return q;
      },
    };
  }
  const row = {
    id: "a1",
    employee_id: EMP,
    amount: 800,
    expense_date: "2026-09-10",
    status: "approved",
    description: "Phone",
    category: { label: "Internet and phone" },
    receipt: { archived_at: null },
  };

  test("after 0136, a taxable claim reaches payroll as taxable", async () => {
    const db = fakeDb([{ ...row, taxable: true }], false);
    const run = await loadRunReimbursements(db, TODAY, [{ id: EMP }]);
    expect(run.byEmployee.get(EMP)?.taxableTotal).toBe(800);
    expect(run.byEmployee.get(EMP)?.total).toBe(800);
  });
  test("before 0136, payroll still runs and every claim stays non-taxable", async () => {
    const db = fakeDb([row], true);
    const run = await loadRunReimbursements(db, TODAY, [{ id: EMP }]);
    expect(run.byEmployee.get(EMP)?.total).toBe(800);
    expect(run.byEmployee.get(EMP)?.taxableTotal).toBe(0);
    expect(db.selects.length).toBe(2);
  });
  test("other database errors are not mistaken for a missing migration", () => {
    expect(
      isMissingSchemaError({ code: "42501", message: "permission denied" }),
    ).toBe(false);
    expect(isMissingSchemaError({ code: "PGRST204", message: "" })).toBe(true);
    expect(isMissingSchemaError(null)).toBe(false);
  });
  test("the page no longer says reimbursements are never taxed", () => {
    const page = read("src/routes/_authenticated/reimbursements.tsx");
    expect(page).not.toContain("Reimbursements are not taxed");
    expect(page).toContain("TDS applies");
  });
});

describe("orphaned receipt cleanup", () => {
  test("a failed cleanup is logged, not swallowed", () => {
    const fns = read("src/lib/reimbursements.functions.ts");
    expect(fns).not.toContain(
      ".catch(() => undefined);\n      throw new Error(error?.message",
    );
    expect(fns).toContain("Orphaned receipt");
    expect(fns).toContain("reimbursement_receipt_orphaned");
  });
});

describe("migration 0136", () => {
  const sql = read("drizzle/migrations/0136_claim_rules.sql");
  test("adds the cap, taxable flag, bill number, GSTIN and two-approval columns", () => {
    for (const col of [
      "cap_amount numeric(12,2)",
      "taxable boolean NOT NULL DEFAULT false",
      "bill_number text",
      "vendor_gstin text",
      "needs_second_approval boolean NOT NULL DEFAULT false",
      "first_approved_by uuid",
    ])
      expect(sql).toContain(col);
  });
  test("the new settings table has row-level security and no browser writes", () => {
    expect(sql).toContain(
      "ALTER TABLE public.reimbursement_settings ENABLE ROW LEVEL SECURITY",
    );
    expect(sql).toContain(
      "REVOKE ALL ON public.reimbursement_settings FROM PUBLIC, anon, authenticated",
    );
    expect(sql).toContain(
      "GRANT SELECT ON public.reimbursement_settings TO authenticated",
    );
  });
  test("the database enforces the cap and the second approval by a different approver", () => {
    expect(sql).toContain("BEFORE INSERT ON public.reimbursement_claims");
    expect(sql).toContain("NEW.amount > v_cap");
    expect(sql).toContain("'awaiting_second_approval', true");
    expect(sql).toContain("v_claim.first_approved_by = v_actor");
    expect(sql).toContain("This claim needs two approvals.");
  });
  test("restored rows skip the filing rules", () => {
    expect(sql).toContain(
      "NEW.status <> 'pending' OR NEW.created_at < now() - interval '5 minutes'",
    );
  });
});
