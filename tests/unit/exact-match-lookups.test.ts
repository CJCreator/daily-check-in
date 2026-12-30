import { describe, expect, test } from "bun:test";

import { createPendingAccount } from "../../src/lib/onboarding.server";

/** Postgres ILIKE: _ is any one character, % any run, backslash escapes. */
function ilikeMatches(value: string, pattern: string): boolean {
  const source = pattern.replace(
    /\\(.)|([_%])|([.*+?^${}()|[\]\\])/g,
    (_m, escaped: string, wildcard: string, special: string) =>
      escaped
        ? escaped.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
        : wildcard
          ? wildcard === "_"
            ? "."
            : ".*"
          : `\\${special}`,
  );
  return new RegExp(`^${source}$`, "i").test(value);
}

const people = [
  { email: "john.s@example.com", employee_code: "EMP.1" },
] as const;

/** Stops at the insert: getting that far means both duplicate checks passed. */
function admin() {
  return {
    from: () => {
      let found: unknown = null;
      const q: any = {
        select: () => q,
        ilike: (column: "email" | "employee_code", pattern: string) => {
          found = people.find((p) => ilikeMatches(p[column], pattern)) ?? null;
          return q;
        },
        maybeSingle: async () => ({ data: found, error: null }),
        insert: () => {
          throw new Error("reached insert");
        },
      };
      return q;
    },
  };
}

const create = (email: string, employeeCode: string) =>
  createPendingAccount(admin(), {
    name: "Test Person",
    email,
    employeeCode,
    teamId: null,
    role: "employee",
    joinDate: "2026-01-05",
    actorUserId: "u1",
  } as never);

describe("duplicate checks treat _ and % as ordinary characters", () => {
  test("an underscore in a new email does not match someone else", () =>
    expect(create("john_s@example.com", "EMP2")).rejects.toThrow(
      "reached insert",
    ));
  test("an underscore in a new employee ID does not match someone else", () =>
    expect(create("new@example.com", "EMP_1")).rejects.toThrow(
      "reached insert",
    ));
  test("the same email in capitals is still refused", () =>
    expect(create("John.S@example.com", "EMP2")).rejects.toThrow(
      "Someone with that email already exists.",
    ));
});
