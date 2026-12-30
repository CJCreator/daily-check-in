import { describe, expect, test } from "bun:test";

import { assertMayUpload } from "../../src/lib/bulk-upload.server";

type Who = { roles: string[]; grants: string[] };

function client({ roles, grants }: Who) {
  const rows = (data: unknown) => {
    const q: any = {
      select: () => q,
      eq: () => q,
      maybeSingle: async () => ({ data: { id: "e1" }, error: null }),
      then: (ok: (v: unknown) => unknown) => ok({ data, error: null }),
    };
    return q;
  };
  return {
    from: (table: string) =>
      rows(table === "user_roles" ? roles.map((role) => ({ role })) : []),
    rpc: async (fn: string, args: Record<string, string>) => ({
      data:
        fn === "has_role"
          ? roles.includes(args["_role"]!)
          : grants.includes(args["_perm"]!),
      error: null,
    }),
  } as never;
}

const employee = client({ roles: ["employee"], grants: [] });
const manager = client({ roles: ["manager"], grants: [] });
const hr = client({
  roles: ["hr_admin"],
  grants: ["people.edit", "policies.manage"],
});

describe("who may make the server read a spreadsheet", () => {
  test("an ordinary employee may not, for any upload", async () => {
    for (const kind of ["employees", "salaries", "holidays"])
      await expect(assertMayUpload(employee, "u1", kind)).rejects.toThrow();
  });
  test("HR may, for all three", async () => {
    for (const kind of ["employees", "salaries", "holidays"])
      await assertMayUpload(hr, "u1", kind);
  });
  test("a manager may read a people file only", async () => {
    await assertMayUpload(manager, "u1", "employees");
    await expect(assertMayUpload(manager, "u1", "salaries")).rejects.toThrow(
      "Only HR",
    );
    await expect(assertMayUpload(manager, "u1", "holidays")).rejects.toThrow();
  });
  test("an unknown upload type is refused", async () => {
    await expect(assertMayUpload(hr, "u1", "nonsense")).rejects.toThrow(
      "Unknown upload type",
    );
  });
});
