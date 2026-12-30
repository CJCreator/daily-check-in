import { describe, expect, test } from "bun:test";

import { readFileSync } from "node:fs";

import { closeSignIn } from "@/lib/pii-identity.server";

function fakeDb(options: {
  userId: string | null;
  updateError?: { status?: number; message: string };
}) {
  const updates: [string, Record<string, unknown>][] = [];
  const db = {
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data: { user_id: options.userId },
            error: null,
          }),
        }),
      }),
    }),
    auth: {
      admin: {
        updateUserById: async (
          id: string,
          attributes: Record<string, unknown>,
        ) => {
          updates.push([id, attributes]);
          return { error: options.updateError ?? null };
        },
      },
    },
  };
  return { db: db as never, updates };
}

test("both texts on the screen say what anonymising removes", () => {
  const screen = readFileSync(
    "src/features/retention/DataRequestsScreen.tsx",
    "utf8",
  ).replace(/\s+/g, " ");
  for (const text of [
    "the landlord's PAN and personal details in audit entries) will be removed, and their sign-in closed, for good. Tax proofs are removed only for those who left more than",
    "the landlord's PAN and personal details in audit entries are kept",
    "Tax proofs are kept for at least",
    "then anonymised and their sign-in is closed for good",
  ])
    expect(screen).toContain(text);
});

describe("anonymising a sign-in", () => {
  test("replaces the sign-in email and blocks the account", async () => {
    const { db, updates } = fakeDb({ userId: "user-1" });
    await closeSignIn(db, "emp-1");
    expect(updates).toHaveLength(1);
    expect(updates[0]![0]).toBe("user-1");
    expect(updates[0]![1]).toMatchObject({
      email: "former-emp-1@anonymised.invalid",
      email_confirm: true,
      ban_duration: "876000h",
    });
  });

  test("does nothing for someone who never had a sign-in", async () => {
    const { db, updates } = fakeDb({ userId: null });
    await closeSignIn(db, "emp-1");
    expect(updates).toEqual([]);
  });

  test("accepts an account that is already gone", async () => {
    const { db } = fakeDb({
      userId: "user-1",
      updateError: { status: 404, message: "User not found" },
    });
    await closeSignIn(db, "emp-1");
  });

  test("fails when the account could not be changed", async () => {
    const { db } = fakeDb({
      userId: "user-1",
      updateError: { status: 500, message: "boom" },
    });
    await expect(closeSignIn(db, "emp-1")).rejects.toThrow();
  });
});
