import { readFileSync } from "node:fs";

import { describe, expect, test } from "bun:test";

import { endEverySession } from "@/lib/mfa";

function fakeAuth(failing: "others" | null) {
  const scopes: string[] = [];
  return {
    scopes,
    auth: {
      signOut: async ({ scope }: { scope: "others" | "local" }) => {
        scopes.push(scope);
        return {
          error: scope === failing ? new Error("unreachable") : null,
        };
      },
    },
  };
}

describe("signing out after a backup code", () => {
  test("ends the person's other sessions, then this one", async () => {
    const { auth, scopes } = fakeAuth(null);
    expect(await endEverySession(auth)).toBe(true);
    expect(scopes).toEqual(["others", "local"]);
  });

  test("still signs this browser out, and says so, when the others can't be reached", async () => {
    const { auth, scopes } = fakeAuth("others");
    expect(await endEverySession(auth)).toBe(false);
    expect(scopes).toEqual(["others", "local"]);
  });
});

test("both sign-out texts say how long other devices keep working", () => {
  for (const file of ["src/components/AppShell.tsx", "src/routes/mfa.tsx"])
    expect(readFileSync(file, "utf8")).toContain("within about an hour");
});
