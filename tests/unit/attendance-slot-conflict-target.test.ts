import { setDefaultTimeout } from "bun:test";

import { describe, it, expect } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { syncRequest } from "@/lib/chain-flow.server";

// This file reads many source files (or runs a linter); on a busy machine that can take
// longer than the default 5 s per test.
setDefaultTimeout(30_000);

// Bug: 0110 replaced attendance_entries' UNIQUE (employee_id, date) with UNIQUE (employee_id, date,
// slot), but transition_request and some app upserts still used ON CONFLICT (employee_id, date), so
// Postgres refused every approval. These tests pin the slot-aware conflict target.

const ROOT = process.cwd();

/** The chainable query double that `syncRequest` drives; every builder method returns it. */
type FakeQuery = {
  select: () => FakeQuery;
  eq: () => FakeQuery;
  update: () => FakeQuery;
  delete: () => FakeQuery;
  maybeSingle: () => Promise<{
    data: Record<string, unknown> | null;
    error: null;
  }>;
  upsert: (
    row: Record<string, unknown>,
    options: { onConflict: string },
  ) => Promise<{ error: { message: string } | null }>;
  then: (resolve: (v: unknown) => void) => void;
};

describe("attendance_entries conflict target is slot-aware", () => {
  it("0117 transition_request writes the request's slot and targets (employee_id, date, slot)", () => {
    const sql = readFileSync(
      join(
        ROOT,
        "drizzle/migrations/0117_transition_request_slot_conflict.sql",
      ),
      "utf8",
    );
    expect(sql).toContain(
      "CREATE OR REPLACE FUNCTION public.transition_request",
    );
    expect(sql).toContain(
      "INSERT INTO public.attendance_entries (employee_id, date, slot, code_id, note, approval_state, leave_request_id)",
    );
    expect(sql).toContain("COALESCE(v_req.slot, 'full_day')");
    expect(sql).toContain(
      "ON CONFLICT (employee_id, date, slot) DO UPDATE SET",
    );
    expect(sql).not.toContain("ON CONFLICT (employee_id, date) DO UPDATE");
    expect(sql).toContain(
      "REVOKE ALL ON FUNCTION public.transition_request(uuid, text, text) FROM PUBLIC, anon;",
    );
    expect(sql).toContain(
      "GRANT EXECUTE ON FUNCTION public.transition_request(uuid, text, text) TO authenticated, service_role;",
    );
  });

  it("0168 is the newest definition of transition_request and keeps the slot-aware target", () => {
    const files = readdirSync(join(ROOT, "drizzle/migrations"))
      .filter((f) => /^\d{4}_.*\.sql$/.test(f))
      .sort();
    const defining = files.filter((f) =>
      readFileSync(join(ROOT, "drizzle/migrations", f), "utf8").includes(
        "FUNCTION public.transition_request(",
      ),
    );
    // 0133 (final-stage escalation) and 0135 (half-day weight) redefine it on top of the 0117 body;
    // 0141 adds the Two-Step Sign-In check, 0167 the Admin stand-in, 0168 the balance check.
    const newest = defining[defining.length - 1]!;
    expect(newest).toBe("0168_leave_balance_checked_on_approval.sql");
    const sql = readFileSync(join(ROOT, "drizzle/migrations", newest), "utf8");
    expect(sql).toContain(
      "v_weight := public.leave_code_weight(v_req.code_id, v_req.slot);",
    );
    expect(sql).toContain("the sweep escalates the request to HR Admin");
    expect(sql).toContain(
      "ON CONFLICT (employee_id, date, slot) DO UPDATE SET",
    );
    expect(sql).not.toContain("ON CONFLICT (employee_id, date) DO UPDATE");
    // Reads every migration file; give it more than the default 5 s on a slow disk.
  }, 30_000);

  it("no app code upserts attendance_entries on (employee_id, date) alone", () => {
    const files = [
      "src/lib/chain-flow.server.ts",
      "src/lib/approvals.functions.ts",
    ];
    for (const f of files) {
      const src = readFileSync(join(ROOT, f), "utf8");
      expect(src).not.toContain('onConflict: "employee_id,date"');
    }
  });

  it("syncRequest upserts the approved entry on the request's slot and surfaces errors", async () => {
    const upserts: {
      row: Record<string, unknown>;
      options: { onConflict: string };
    }[] = [];
    let upsertError: { message: string } | null = null;
    const db = {
      from(table: string) {
        const q: FakeQuery = {
          select: () => q,
          eq: () => q,
          update: () => q,
          delete: () => q,
          maybeSingle: async () =>
            table === "leave_requests"
              ? {
                  data: {
                    employee_id: "emp-1",
                    date: "2026-04-06",
                    slot: "first_half",
                    code_id: "code-sl",
                    note: null,
                  },
                  error: null,
                }
              : { data: null, error: null },
          upsert: async (
            row: Record<string, unknown>,
            options: { onConflict: string },
          ) => {
            upserts.push({ row, options });
            return { error: upsertError };
          },
          then: (resolve: (v: unknown) => void) =>
            resolve({ data: [], error: null }),
        };
        return q;
      },
    };

    await syncRequest(db, "req-1", "approved");
    expect(upserts).toHaveLength(1);
    expect(upserts[0]!.row.slot).toBe("first_half");
    expect(upserts[0]!.options.onConflict).toBe("employee_id,date,slot");

    upsertError = { message: "boom" };
    await expect(syncRequest(db, "req-1", "approved")).rejects.toThrow();
  });
});
