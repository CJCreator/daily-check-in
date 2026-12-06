import { describe, expect, it } from "bun:test";

import {
  markDraftRunsNeedRecalc,
  payrollLockState,
  supersedeLeaveRequest,
} from "@/lib/attendance-correction.server";

type FakeRow = Record<string, unknown>;

type FakeQuery = {
  select: () => FakeQuery;
  in: () => FakeQuery;
  lte: () => FakeQuery;
  gte: () => FakeQuery;
  eq: () => FakeQuery;
  insert: () => Promise<FakeRow>;
  maybeSingle: () => Promise<{ data: FakeRow | undefined }>;
  update: (v: FakeRow) => FakeQuery;
  then: (r: (result: { data: FakeRow[] }) => unknown) => unknown;
};

function fakeDb(opts: {
  runs?: FakeRow[];
  request?: FakeRow;
  updateFails?: boolean;
}) {
  const updates: { table: string; v: FakeRow }[] = [];
  const db = {
    from(table: string) {
      const q: FakeQuery = {
        select: () => q,
        in: () => q,
        lte: () => q,
        gte: () => q,
        eq: () => q,
        insert: async () => ({}),
        maybeSingle: async () => ({ data: opts.request }),
        update: (v: FakeRow) => {
          if (opts.updateFails) throw new Error("column missing");
          updates.push({ table, v });
          return q;
        },
        then: (r) =>
          r({ data: table === "payroll_runs" ? (opts.runs ?? []) : [] }),
      };
      return q;
    },
  };
  return { db, updates };
}

const novRun = {
  id: "r",
  period_start: "2026-11-01",
  period_end: "2026-11-30",
};

describe("correction window", () => {
  it("draft periods are not locked", async () => {
    const { db } = fakeDb({ runs: [] });
    expect((await payrollLockState(db, ["e1"], ["2026-11-10"])).locked).toBe(
      false,
    );
  });

  it("finalized period stays locked", async () => {
    const { db } = fakeDb({ runs: [novRun] });
    expect((await payrollLockState(db, ["e1"], ["2026-11-10"])).locked).toBe(
      true,
    );
  });

  it("flags draft runs as needing recalculation", async () => {
    const { db, updates } = fakeDb({});
    await markDraftRunsNeedRecalc(db, ["2026-11-10"]);
    expect(updates[0].v).toEqual({ needs_recalc: true });
  });

  it("missing column does not break the override", async () => {
    const { db } = fakeDb({ updateFails: true });
    await markDraftRunsNeedRecalc(db, ["2026-11-10"]);
  });

  it("supersedeLeaveRequest refuses a locked period", async () => {
    const { db } = fakeDb({
      runs: [novRun],
      request: {
        id: "x",
        status: "approved",
        date: "2026-11-10",
        employee_id: "e1",
      },
    });
    await expect(
      supersedeLeaveRequest(
        db,
        { syncRequest: async () => {} },
        {
          requestId: "x",
          actorEmployeeId: null,
          actorRole: "hr_admin",
          comment: "c",
        },
      ),
    ).rejects.toThrow(/finalized or published/);
  });
});
