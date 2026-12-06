import { describe, expect, test } from "bun:test";

import { createOnboardingChecklist } from "@/lib/onboarding-checklist.server";

/** A tiny recording stand-in for the Supabase client: every query resolves from `answers`. */
function fakeDb(
  answers: Record<
    string,
    { data?: unknown; error?: { message: string } | null }
  >,
) {
  const audits: Record<string, unknown>[] = [];
  const upserts: { table: string; rows: unknown }[] = [];
  const updates: { table: string; patch: unknown }[] = [];
  const db = {
    from(table: string) {
      const answer = answers[table] ?? { data: [], error: null };
      type FakeChain = {
        select: () => FakeChain;
        eq: () => FakeChain;
        order: () => FakeChain;
        maybeSingle: () => Promise<{ data: unknown; error: unknown }>;
        insert: (row: Record<string, unknown>) => Promise<{ error: null }>;
        upsert: (rows: unknown) => FakeChain;
        update: (patch: unknown) => FakeChain;
        then: (resolve: (v: unknown) => unknown) => unknown;
      };
      const chain: FakeChain = {
        select: () => chain,
        eq: () => chain,
        order: () => chain,
        maybeSingle: () =>
          Promise.resolve({
            data: answer.data ?? null,
            error: answer.error ?? null,
          }),
        insert: (row: Record<string, unknown>) => {
          if (table === "audit_logs") audits.push(row);
          return Promise.resolve({ error: null });
        },
        upsert: (rows: unknown) => {
          upserts.push({ table, rows });
          return chain;
        },
        update: (patch: unknown) => {
          updates.push({ table, patch });
          return chain;
        },
        then: (resolve: (v: unknown) => unknown) =>
          resolve({ data: answer.data ?? [], error: answer.error ?? null }),
      };
      return chain;
    },
  };
  return { db, audits, upserts, updates };
}

describe("createOnboardingChecklist", () => {
  test("creates tasks and sets probation, then audits", async () => {
    const { db, audits, upserts, updates } = fakeDb({
      onboarding_settings: {
        data: { probation_months: 6, review_reminder_days: 7 },
      },
      onboarding_task_templates: {
        data: [
          {
            key: "a",
            title: "A",
            category: "accounts",
            owner: "hr",
            due_offset_days: 0,
            required: true,
          },
          {
            key: "b",
            title: "B",
            category: "documents",
            owner: "employee",
            due_offset_days: 3,
            required: true,
          },
        ],
      },
      onboarding_tasks: { data: [{ id: "1" }, { id: "2" }] },
    });
    const result = await createOnboardingChecklist(db, {
      employeeId: "e1",
      joinDate: "2026-08-31",
      actorUserId: "u1",
    });
    expect(result).toEqual({
      ok: true,
      tasksCreated: 2,
      probationEndDate: "2027-02-27",
    });
    expect(
      (upserts[0]!.rows as { due_on: string }[]).map((r) => r.due_on),
    ).toEqual(["2026-08-31", "2026-09-03"]);
    expect(updates[0]!.patch).toMatchObject({
      probation_status: "on_probation",
      probation_end_date: "2027-02-27",
    });
    expect(audits.map((a) => a["action"])).toEqual([
      "onboarding_checklist_created",
    ]);
  });

  test("a failure is audited and returned as a warning, never thrown", async () => {
    const { db, audits } = fakeDb({
      onboarding_task_templates: { data: null, error: { message: "boom" } },
    });
    const result = await createOnboardingChecklist(db, {
      employeeId: "e1",
      joinDate: "2026-08-31",
      actorUserId: "u1",
    });
    expect(result.ok).toBe(false);
    expect(result.warning).toContain("could not be set up");
    expect(audits.map((a) => a["action"])).toEqual([
      "onboarding_checklist_failed",
    ]);
    // REM-035: the audit row keeps the fixed message; the raw database text goes to the server log only.
    expect(audits[0]!["metadata"]).toEqual({
      error: "Could not load onboarding task templates.",
    });
  });

  test("an invalid join date is a warning too", async () => {
    const { db, audits } = fakeDb({});
    const result = await createOnboardingChecklist(db, {
      employeeId: "e1",
      joinDate: "nope",
      actorUserId: "u1",
    });
    expect(result.ok).toBe(false);
    expect(audits[0]!["action"]).toBe("onboarding_checklist_failed");
  });
});
