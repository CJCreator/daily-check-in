import { describe, expect, test } from "bun:test";

import {
  applyAttendanceOverrides,
  type OverrideCell,
} from "@/lib/attendance-override-apply.server";

type RpcResponse = {
  data: unknown;
  error: { code?: string; message: string } | null;
};

function fakeDb(response: RpcResponse) {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const db = {
    rpc: async (name: string, args: Record<string, unknown>) => {
      calls.push({ name, args });
      return response;
    },
  };
  return { db, calls };
}

const input = {
  actorUserId: "00000000-0000-0000-0000-0000000000u1",
  actorEmployeeId: "00000000-0000-0000-0000-0000000000a1",
  actorRole: "hr_admin" as const,
  comment: "Superseded by attendance override",
  auditAction: "override_attendance_entry" as const,
};

const cell = (over: Partial<OverrideCell>): OverrideCell => ({
  employeeId: "emp-1",
  date: "2026-11-10",
  codeId: "code-p",
  metadata: { reason: "fix" },
  ...over,
});

describe("applyAttendanceOverrides", () => {
  test("returns null when migration 0154 is not applied (PGRST202)", async () => {
    const { db } = fakeDb({
      data: null,
      error: { code: "PGRST202", message: "Could not find the function" },
    });
    expect(
      await applyAttendanceOverrides(db, { ...input, cells: [cell({})] }),
    ).toBeNull();
  });

  test("returns null when the error names the function as missing", async () => {
    const { db } = fakeDb({
      data: null,
      error: {
        message:
          "Could not find the function public.apply_attendance_overrides in the schema cache",
      },
    });
    expect(
      await applyAttendanceOverrides(db, { ...input, cells: [cell({})] }),
    ).toBeNull();
  });

  test("rejects with the database's own refusal (payroll lock)", async () => {
    const { db } = fakeDb({
      data: null,
      error: {
        code: "P0001",
        message:
          "Cannot edit attendance for a finalized or published payroll period.",
      },
    });
    await expect(
      applyAttendanceOverrides(db, { ...input, cells: [cell({})] }),
    ).rejects.toThrow();
  });

  test("rejects a missing leave_code_weight function (42883), not treated as old database", async () => {
    const { db } = fakeDb({
      data: null,
      error: {
        code: "42883",
        message: "function public.leave_code_weight(uuid) does not exist",
      },
    });
    await expect(
      applyAttendanceOverrides(db, { ...input, cells: [cell({})] }),
    ).rejects.toThrow();
  });

  test("sends one cell per employee and date, the last one", async () => {
    const { db, calls } = fakeDb({
      data: { changed: [], balances: [] },
      error: null,
    });
    await applyAttendanceOverrides(db, {
      ...input,
      cells: [
        cell({ codeId: "code-p" }),
        cell({ codeId: "code-cl" }),
        cell({ employeeId: "emp-2", codeId: "code-p" }),
      ],
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.name).toBe("apply_attendance_overrides");
    const sent = calls[0]!.args["p_cells"] as {
      employee_id: string;
      date: string;
      code_id: string | null;
    }[];
    expect(sent).toHaveLength(2);
    expect(sent.find((c) => c.employee_id === "emp-1")?.code_id).toBe(
      "code-cl",
    );
  });

  test("an empty list changes nothing and does not call the database", async () => {
    const { db, calls } = fakeDb({ data: null, error: null });
    expect(await applyAttendanceOverrides(db, { ...input, cells: [] })).toEqual(
      {
        changed: [],
        balances: [],
      },
    );
    expect(calls).toHaveLength(0);
  });

  test("maps changed and balance rows to camel case", async () => {
    const { db } = fakeDb({
      data: {
        changed: [
          { employee_id: "emp-1", date: "2026-11-10", withdrawn_requests: 1 },
        ],
        balances: [{ employee_id: "emp-1", code_id: "code-cl", year: 2026 }],
      },
      error: null,
    });
    expect(
      await applyAttendanceOverrides(db, { ...input, cells: [cell({})] }),
    ).toEqual({
      changed: [
        { employeeId: "emp-1", date: "2026-11-10", withdrawnRequests: 1 },
      ],
      balances: [{ employeeId: "emp-1", codeId: "code-cl", year: 2026 }],
    });
  });
});
