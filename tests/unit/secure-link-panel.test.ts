import { describe, expect, test } from "bun:test";

import {
  LINK_HR_ONLY,
  listShareableDocumentsAsHr,
  normaliseLinkDocuments,
} from "../../src/lib/secure-document-link.server";

const rows: Record<string, unknown[]> = {
  payslips: [
    {
      id: "d1000000-0000-4000-8000-000000000001",
      pdf_url: "a.pdf",
      period_start: "2026-03-01",
    },
    {
      id: "d1000000-0000-4000-8000-000000000002",
      pdf_url: null,
      period_start: "2026-04-01",
    },
  ],
  issued_letters: [
    {
      id: "e1000000-0000-4000-8000-000000000001",
      letter_number: "EXP-7",
      document_id: "x",
    },
    {
      id: "e1000000-0000-4000-8000-000000000002",
      letter_number: "EXP-8",
      document_id: null,
    },
  ],
};
const asked: string[] = [];
const db = {
  from: (table: string) => {
    const q: any = {
      select: () => q,
      eq: (column: string, value: string) => (
        asked.push(`${column}=${value}`),
        q
      ),
      order: () => Promise.resolve({ data: rows[table], error: null }),
    };
    return q;
  },
};
const session = (allowed: boolean) => ({
  userId: "u1",
  supabase: { rpc: async () => ({ data: allowed, error: null }) },
});

describe("item 48: documents HR can share", () => {
  test("only this person's documents that have a file, ready to be put on a link", async () => {
    const docs = await listShareableDocumentsAsHr(session(true), "emp-1", {
      db,
    });
    expect(docs.map((d) => d.label)).toEqual([
      "Payslip for March 2026",
      "Form 16 for 2025-26",
      "Letter EXP-7",
    ]);
    expect(asked).toEqual(["employee_id=emp-1", "employee_id=emp-1"]);
    expect(normaliseLinkDocuments(docs)).toHaveLength(3);
  });

  test("needs the offboarding permission", async () => {
    await expect(
      listShareableDocumentsAsHr(session(false), "emp-1", { db }),
    ).rejects.toThrow(LINK_HR_ONLY);
  });
});
