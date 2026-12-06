import { describe, expect, test } from "bun:test";

import {
  sendDocumentExpiryReminders as runJob,
  type ExpiryDeps,
} from "../../src/lib/documents-expiry.server";

const sent: { userId: string; message: string }[] = [];
const deps = {
  notify: async (
    _db: unknown,
    rows: { userId: string | null; message: string }[],
  ) => {
    for (const r of rows)
      if (r.userId) sent.push({ userId: r.userId, message: r.message });
  },
  userIdsWithOrgPermission: async () => ["hr-user"],
} as unknown as ExpiryDeps;

/** The fake is not a full Supabase client: the job only uses the builder that fakeDb provides. */
const sendDocumentExpiryReminders = (
  db: ReturnType<typeof fakeDb>,
  today: string,
) => runJob(db as unknown as Parameters<typeof runJob>[0], today, deps);

type FakeQuery = {
  select: () => FakeQuery;
  is: () => FakeQuery;
  not: () => FakeQuery;
  gte: () => FakeQuery;
  lte: () => Promise<{ data: unknown[]; error: null }>;
};

type NoticeUpsert = {
  document_id: string;
  window_days: number;
  expires_on: string;
};

/** Just enough of the Supabase builder for the job, with a real primary key on the notices. */
function fakeDb(docs: unknown[]) {
  const notices = new Set<string>();
  return {
    notices,
    from(table: string) {
      if (table === "employee_documents") {
        const q: FakeQuery = {
          select: () => q,
          is: () => q,
          not: () => q,
          gte: () => q,
          lte: () => Promise.resolve({ data: docs, error: null }),
        };
        return q;
      }
      return {
        upsert: (row: NoticeUpsert) => ({
          select: () => {
            const key = `${row.document_id}|${row.window_days}|${row.expires_on}`;
            if (notices.has(key))
              return Promise.resolve({ data: [], error: null });
            notices.add(key);
            return Promise.resolve({
              data: [{ document_id: row.document_id }],
              error: null,
            });
          },
        }),
        delete: () => ({
          eq: () => ({ eq: () => ({ eq: () => Promise.resolve({}) }) }),
        }),
      };
    },
  };
}

const doc = (id: string, expires_on: string) => ({
  id,
  title: "Passport",
  expires_on,
  employee: { id: "e1", name: "Asha", user_id: "emp-user" },
});

describe("sendDocumentExpiryReminders", () => {
  test("notifies the employee and HR once per window, never twice", async () => {
    sent.length = 0;
    const db = fakeDb([doc("d1", "2026-11-29")]); // 30 days out
    expect(
      (await sendDocumentExpiryReminders(db, "2026-10-30")).reminders,
    ).toBe(1);
    expect(sent.map((s) => s.userId).sort()).toEqual(["emp-user", "hr-user"]);

    expect(
      (await sendDocumentExpiryReminders(db, "2026-10-30")).reminders,
    ).toBe(0);
    // The next day is still the 30-day window: nothing new.
    expect(
      (await sendDocumentExpiryReminders(db, "2026-10-31")).reminders,
    ).toBe(0);
    expect(sent.length).toBe(2);
  });

  test("fires again when the document enters the 7-day window and on the day", async () => {
    sent.length = 0;
    const db = fakeDb([doc("d1", "2026-11-29")]);
    await sendDocumentExpiryReminders(db, "2026-10-30");
    expect(
      (await sendDocumentExpiryReminders(db, "2026-11-22")).reminders,
    ).toBe(1);
    expect(
      (await sendDocumentExpiryReminders(db, "2026-11-29")).reminders,
    ).toBe(1);
    expect(
      (await sendDocumentExpiryReminders(db, "2026-11-29")).reminders,
    ).toBe(0);
    expect(sent.length).toBe(6);
    expect(sent[sent.length - 1]!.message).toContain("expires today");
  });
});
