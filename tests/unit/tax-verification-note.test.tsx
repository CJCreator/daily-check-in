import { describe, expect, it } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";

import { DeclarationForm } from "@/features/tax/components/DeclarationForm";
import {
  DEFAULT_DECLARATION,
  type DeclarationFields,
} from "@/lib/tax-declarations";
import { handleVerifyTaxDeclaration } from "@/lib/tax.functions";
import { NOTHING_APPROVED } from "../fixtures/tax-amounts";

type Row = Record<string, unknown>;

/** Just enough of the client for the handler. `noteColumn: false` is a database without 0179. */
function fakeDb({ noteColumn = true, filed = true } = {}) {
  const updates: Row[] = [];
  const audits: Row[] = [];
  const notices: Row[] = [];
  const db = {
    from(table: string) {
      if (table === "employee_tax_declarations") {
        const read = {
          eq: () => read,
          maybeSingle: async () => ({ data: null, error: null }),
        };
        return {
          select: () => read,
          update(patch: Row) {
            const missing = !noteColumn && "verification_note" in patch;
            const result = missing
              ? {
                  error: {
                    code: "PGRST204",
                    message:
                      "Could not find the 'verification_note' column of 'employee_tax_declarations' in the schema cache",
                  },
                  count: null,
                }
              : { error: null, count: filed ? 1 : 0 };
            if (!missing && filed) updates.push(patch);
            const chain = {
              eq: () => chain,
              then: (resolve: (v: typeof result) => unknown) => resolve(result),
            };
            return chain;
          },
        };
      }
      if (table === "employees") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: { user_id: "user-emp" },
                error: null,
              }),
            }),
          }),
        };
      }
      return {
        insert: async (rows: Row | Row[]) => {
          if (table === "notifications") notices.push(...(rows as Row[]));
          if (table === "audit_logs") audits.push(rows as Row);
          return { error: null };
        },
      };
    },
  };
  return { db, updates, audits, notices };
}

const REASON = "The LIC receipt is for last year.";

const verify = (db: unknown, note: string | null = REASON) =>
  handleVerifyTaxDeclaration(db, "emp-hr", "user-hr", {
    employeeId: "emp-1",
    financialYear: "2026-27",
    verifiedAmounts: NOTHING_APPROVED,
    verificationStatus: "partially_verified",
    note,
  });

describe("saving HR's reason", () => {
  it("keeps the note on the declaration and tells the employee", async () => {
    const { db, updates, audits, notices } = fakeDb();
    const res = await verify(db);
    expect(res).toEqual({ ok: true, notified: true });
    expect(updates[0]!["verification_note"]).toBe(REASON);
    expect(notices).toHaveLength(1);
    expect(notices[0]!["user_id"]).toBe("user-emp");
    expect(notices[0]!["type"]).toBe("tax_proof_checked");
    // The reason is read on the declaration only, not copied into other tables.
    expect(JSON.stringify([notices, audits])).not.toContain(REASON);
  });

  it("clears an earlier note when HR checks again without one", async () => {
    const { db, updates } = fakeDb();
    await verify(db, null);
    expect(updates[0]!["verification_note"]).toBeNull();
  });

  it("refuses, naming the update, when the note has nowhere to go", async () => {
    const { db, updates, notices } = fakeDb({ noteColumn: false });
    await expect(verify(db)).rejects.toThrow("update 0179");
    expect(updates).toHaveLength(0);
    expect(notices).toHaveLength(0);
  });

  it("still saves a check without a note before update 0179", async () => {
    const { db, updates } = fakeDb({ noteColumn: false });
    await verify(db, null);
    expect(updates).toHaveLength(1);
    expect(updates[0]).not.toHaveProperty("verification_note");
  });

  it("refuses when no declaration is filed, so nothing is silently lost", async () => {
    const { db, notices } = fakeDb({ filed: false });
    await expect(verify(db)).rejects.toThrow("has not filed");
    expect(notices).toHaveLength(0);
  });
});

function render(declaration: Partial<DeclarationFields>, readOnly: boolean) {
  return renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <DeclarationForm
        initial={{ ...DEFAULT_DECLARATION, regime: "old", ...declaration }}
        readOnly={readOnly}
        isHr={readOnly}
        saving={false}
        onSave={() => {}}
        financialYear="2026-27"
        employeeId="emp-1"
      />
    </QueryClientProvider>,
  );
}

describe("showing HR's reason", () => {
  const checked = {
    section_80c: 25000,
    section_80c_verified: 0,
    verification_status: "partially_verified" as const,
    verification_note: REASON,
  };

  it("shows the employee the reason and a ₹0 approval", () => {
    const html = render(checked, false);
    expect(html).toContain(REASON);
    expect(html).toContain("Verified by HR: ₹0");
  });

  it("starts HR's note box with the saved note", () => {
    const html = render(checked, true);
    const box = html.match(/<input[^>]*\sid="hr-audit-note"[^>]*>/)?.[0];
    expect(box).toContain(`value="${REASON}"`);
  });

  it("shows no approval figure before HR has checked", () => {
    const html = render(
      { section_80c: 25000, verification_status: "pending" },
      false,
    );
    expect(html).not.toContain("Verified by HR: ₹");
  });
});
