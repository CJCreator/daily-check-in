import { describe, expect, test } from "bun:test";
import { requirePermission, type RpcCaller } from "../../src/lib/authz.server";

function caller(result: { data: unknown; error: { message: string } | null }) {
  const calls: Array<{
    fn: string;
    args: { _perm: string; _employee: string | null };
  }> = [];
  const client: RpcCaller = {
    rpc: (fn, args) => {
      calls.push({ fn, args });
      return Promise.resolve(result);
    },
  };
  return { client, calls };
}

describe("requirePermission", () => {
  test("passes when the database says true, and asks at any scope by default", async () => {
    const { client, calls } = caller({ data: true, error: null });
    await requirePermission(client, "payroll.run", "nope");
    expect(calls).toEqual([
      { fn: "can", args: { _perm: "payroll.run", _employee: null } },
    ]);
  });

  test("throws the caller's message when the database says false", async () => {
    const { client } = caller({ data: false, error: null });
    await expect(
      requirePermission(client, "payroll.run", "Only HR can run payroll."),
    ).rejects.toThrow("Only HR can run payroll.");
  });

  test("passes the employee through for relationship checks", async () => {
    const { client, calls } = caller({ data: true, error: null });
    await requirePermission(client, "people.view", "nope", "emp-1");
    expect(calls[0]?.args._employee).toBe("emp-1");
  });

  test("surfaces a database error instead of treating it as allowed", async () => {
    const { client } = caller({
      data: null,
      error: { message: "permission denied" },
    });
    await expect(
      requirePermission(client, "payroll.run", "nope"),
    ).rejects.toThrow("permission denied");
  });
});
