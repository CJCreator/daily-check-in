/**
 * REM-042 / FE-07: the organization shift standards are saved through a server function that
 * checks `policies.manage`, validates the times and hours, writes work_shift_settings and leaves
 * a critical audit row. The browser panel must not write the table directly.
 *
 * The server-function handler needs the framework, so the write path is exercised through the
 * exported core with a fake user client (rpc) and a fake admin client (table writes and audit).
 */
import { describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";

import {
  saveShiftStandardsCore,
  validateShiftTimes,
} from "@/lib/shift.functions";

const ROOT = path.resolve(
  (import.meta as ImportMeta & { dir: string }).dir,
  "../..",
);

type Row = {
  start_time: string;
  end_time: string;
  max_daily_hours: number;
  updated_at?: string;
};

function fakeSupabase(granted: boolean) {
  const rpcCalls: Array<{ name: string; args: unknown }> = [];
  return {
    rpcCalls,
    rpc: async (name: string, args: unknown) => {
      rpcCalls.push({ name, args });
      return { data: granted, error: null };
    },
  };
}

function fakeDb(opts: {
  current?: Row;
  updateError?: string | null;
  auditError?: string | null;
}) {
  const state = {
    row: opts.current ?? {
      start_time: "09:30:00",
      end_time: "18:30:00",
      max_daily_hours: 10,
    },
    updates: [] as Array<Partial<Row>>,
    audits: [] as Array<Record<string, unknown>>,
  };
  const db = {
    state,
    from(table: string) {
      if (table === "work_shift_settings") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: { ...state.row },
                error: null,
              }),
            }),
          }),
          update: (patch: Partial<Row>) => ({
            eq: async () => {
              state.updates.push(patch);
              if (opts.updateError) {
                return { error: { message: opts.updateError } };
              }
              state.row = { ...state.row, ...patch };
              return { error: null };
            },
          }),
        };
      }
      if (table === "audit_logs") {
        return {
          insert: async (row: Record<string, unknown>) => {
            state.audits.push(row);
            return {
              error: opts.auditError ? { message: opts.auditError } : null,
            };
          },
        };
      }
      throw new Error(`unexpected table ${table}`);
    },
  };
  return db;
}

const VALID = { startTime: "08:00", endTime: "17:00", maxDailyHours: 9 };

/** The fakes stand in for the two Supabase clients; they model only the calls the code makes. */
function coreContext(supabase: unknown, db: unknown, userId: string) {
  return { supabase, db, userId } as Parameters<
    typeof saveShiftStandardsCore
  >[0];
}

describe("saveShiftStandardsCore: permission", () => {
  it("refuses a caller without policies.manage and writes nothing", async () => {
    const supabase = fakeSupabase(false);
    const db = fakeDb({});
    await expect(
      saveShiftStandardsCore(coreContext(supabase, db, "u1"), VALID),
    ).rejects.toThrow(/policies/i);
    expect(supabase.rpcCalls).toEqual([
      { name: "has_org_permission", args: { _perm: "policies.manage" } },
    ]);
    expect(db.state.updates).toHaveLength(0);
    expect(db.state.audits).toHaveLength(0);
  });
});

describe("saveShiftStandardsCore: validation runs before any write", () => {
  it.each([
    [
      "start after end",
      { startTime: "18:00", endTime: "09:00", maxDailyHours: 9 },
    ],
    [
      "start equal to end",
      { startTime: "09:00", endTime: "09:00", maxDailyHours: 9 },
    ],
    [
      "malformed time",
      { startTime: "9am", endTime: "17:00", maxDailyHours: 9 },
    ],
    ["blank start", { startTime: "", endTime: "17:00", maxDailyHours: 9 }],
    ["zero hours", { startTime: "08:00", endTime: "17:00", maxDailyHours: 0 }],
    [
      "hours above a day",
      { startTime: "08:00", endTime: "17:00", maxDailyHours: 25 },
    ],
    [
      "NaN hours",
      { startTime: "08:00", endTime: "17:00", maxDailyHours: Number.NaN },
    ],
  ])("refuses %s", async (_label, input) => {
    const supabase = fakeSupabase(true);
    const db = fakeDb({});
    await expect(
      saveShiftStandardsCore(
        coreContext(supabase, db, "u1"),
        input as Parameters<typeof saveShiftStandardsCore>[1],
      ),
    ).rejects.toThrow();
    expect(db.state.updates).toHaveLength(0);
    expect(db.state.audits).toHaveLength(0);
  });
});

describe("saveShiftStandardsCore: save and audit", () => {
  it("writes the standards and records an audit row with previous and new values", async () => {
    const supabase = fakeSupabase(true);
    const db = fakeDb({});
    const result = await saveShiftStandardsCore(
      coreContext(supabase, db, "actor-1"),
      VALID,
    );
    expect(result).toEqual({ ok: true });
    expect(db.state.updates).toHaveLength(1);
    expect(db.state.updates[0]).toMatchObject({
      start_time: "08:00",
      end_time: "17:00",
      max_daily_hours: 9,
    });
    expect(db.state.row).toMatchObject({
      start_time: "08:00",
      end_time: "17:00",
      max_daily_hours: 9,
    });
    expect(db.state.audits).toHaveLength(1);
    expect(db.state.audits[0]).toMatchObject({
      actor_user_id: "actor-1",
      action: "update_shift_standards",
      entity_type: "work_shift_settings",
      entity_id: "1",
      metadata: {
        previousStart: "09:30:00",
        previousEnd: "18:30:00",
        previousMaxDailyHours: 10,
        start: "08:00",
        end: "17:00",
        maxDailyHours: 9,
      },
    });
  });

  it("fails the save and restores the previous standards when the audit row cannot be written", async () => {
    const supabase = fakeSupabase(true);
    const db = fakeDb({ auditError: "rls denied" });
    await expect(
      saveShiftStandardsCore(coreContext(supabase, db, "u1"), VALID),
    ).rejects.toThrow(/audit/i);
    // The new values were written, then put back: no unaudited change is left behind.
    expect(db.state.updates).toHaveLength(2);
    expect(db.state.updates[1]).toMatchObject({
      start_time: "09:30:00",
      end_time: "18:30:00",
      max_daily_hours: 10,
    });
    expect(db.state.row).toMatchObject({
      start_time: "09:30:00",
      end_time: "18:30:00",
      max_daily_hours: 10,
    });
  });

  it("surfaces a failed write and records no audit row", async () => {
    const supabase = fakeSupabase(true);
    const db = fakeDb({ updateError: "boom" });
    await expect(
      saveShiftStandardsCore(coreContext(supabase, db, "u1"), VALID),
      // REM-035: raw database text is logged server-side and replaced with a fixed message.
    ).rejects.toThrow("Could not update work shift settings.");
    expect(db.state.audits).toHaveLength(0);
  });
});

describe("shift time validation (unchanged contract)", () => {
  it("accepts both times, or neither", () => {
    expect(validateShiftTimes("09:30", "18:00")).toBeNull();
    expect(validateShiftTimes(null, null)).toBeNull();
  });
});

describe("ShiftPolicyPanel no longer writes the table from the browser", () => {
  const source = fs.readFileSync(
    path.join(ROOT, "src/components/policies/ShiftPolicyPanel.tsx"),
    "utf8",
  );

  it("has no direct work_shift_settings write", () => {
    expect(source).not.toMatch(/from\(\s*["']work_shift_settings["']\s*\)/);
    expect(source).not.toMatch(/\.update\(/);
  });

  it("saves through the server function", () => {
    expect(source).toMatch(/saveShiftStandards/);
    expect(source).toMatch(/@\/lib\/shift\.functions/);
  });
});
