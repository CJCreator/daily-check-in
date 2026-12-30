import { beforeEach, describe, expect, test } from "bun:test";

import { caller, EMP, reset, seedPeople, state, UID } from "./harness";

const { saveEmployee, changeAdminSignInEmail, sendSignInLink } =
  (await import("../../../src/lib/employee.functions")) as any;

beforeEach(() => {
  reset();
  seedPeople();
});

const record = (who: "staff" | "admin") =>
  state.tables["employees"]!.find((r) => r["id"] === EMP[who])!;
const save = (
  who: "staff" | "admin",
  email: string,
  context: unknown = caller(UID.hr),
) =>
  saveEmployee({
    data: {
      id: EMP[who],
      name: `Test ${who}`,
      email,
      join_date: "2026-01-01",
    },
    context,
  });
const calls = () => state.calls.map(([what]) => what);
const signIn = (who: "staff" | "admin") => state.signIns[UID[who]]!;

describe("item 47: a corrected sign-in email", () => {
  test("changes both, ends the old sign-in after saving and mails a password link", async () => {
    const result = await save("staff", "New@Example.com");
    expect([record("staff")["email"], signIn("staff").email]).toEqual([
      "new@example.com",
      "new@example.com",
    ]);
    expect(signIn("staff").password?.length).toBeGreaterThan(20);
    expect(calls()).toEqual(["set-email", "set-password", "reset-mail"]);
    expect(result.signIn).toEqual({ link: "reset", signedOut: true });
  });

  test("a person yet to sign in gets the invitation again", async () => {
    record("staff")["status"] = "pending";
    const result = await save("staff", "new@example.com");
    expect(calls()).toEqual(["set-email", "set-password", "invite-mail"]);
    expect(result.signIn.link).toBe("invite");
  });

  test("an invitation refused as already registered becomes a password link", async () => {
    record("staff")["status"] = "pending";
    state.authErrors["inviteUserByEmail"] = {
      message: "A user with this email address has already been registered",
      code: "email_exists",
    };
    const result = await save("staff", "new@example.com");
    expect(result.signIn.link).toBe("reset");
  });

  test("HR is told when the mail or the sign-out fails", async () => {
    state.authErrors["resetPasswordForEmail"] = { message: "smtp down" };
    state.authErrors["setPassword"] = { message: "down" };
    const result = await save("staff", "new@example.com");
    expect(result.signIn).toEqual({ link: "failed", signedOut: false });
  });

  test("HR can send it again", async () => {
    const result = await sendSignInLink({
      data: { employeeId: EMP.staff },
      context: caller(UID.hr),
    });
    expect(calls()).toEqual(["set-password", "reset-mail"]);
    expect(result).toEqual({ link: "reset", signedOut: true });
  });

  test("a record corrected earlier: saving again repairs the sign-in", async () => {
    signIn("staff").email = "mistyped@example.com";
    await save("staff", "staff@example.com");
    expect(signIn("staff").email).toBe("staff@example.com");
  });

  test("a failed save puts back the sign-in the person really had", async () => {
    signIn("staff").email = "mistyped@example.com";
    state.failWrites = "employees";
    await save("staff", "newer@example.com").catch(() => {});
    expect(signIn("staff").email).toBe("mistyped@example.com");
    expect(calls()).not.toContain("set-password");
  });

  test("an address another sign-in holds is refused in plain words", async () => {
    state.authErrors["updateUserById"] = {
      message: "A user with this email address has already been registered",
      code: "email_exists",
    };
    await expect(save("staff", "taken@example.com")).rejects.toThrow(
      "Someone else already uses this email.",
    );
  });

  test("HR without a two-step session cannot change an email", async () => {
    await expect(
      save("staff", "new@example.com", caller(UID.hr, "aal1")),
    ).rejects.toThrow("Two-Step");
    expect(signIn("staff").email).toBe("staff@example.com");
  });
});

describe("an Admin's sign-in email", () => {
  const change = (context: unknown, over: object = {}) =>
    changeAdminSignInEmail({
      data: {
        employeeId: EMP.admin,
        email: "new.admin@example.com",
        confirm_email: "new.admin@example.com",
        reason: "Typed wrong",
        ...over,
      },
      context,
    });

  test("HR cannot change it", async () => {
    await expect(save("admin", "hr.owns@example.com")).rejects.toThrow(
      "Only an Admin",
    );
    await expect(change(caller(UID.hr))).rejects.toThrow("Only an Admin");
    expect([record("admin")["email"], signIn("admin").email]).toEqual([
      "admin@example.com",
      "admin@example.com",
    ]);
  });

  test("HR cannot change it for someone who is both HR and Admin", async () => {
    state.tables["user_roles"]!.push({ user_id: UID.admin, role: "hr_admin" });
    await expect(save("admin", "hr.owns@example.com")).rejects.toThrow(
      "Only an Admin",
    );
  });

  test("HR can still edit other details of an Admin", async () => {
    signIn("admin").email = "older@example.com";
    await save("admin", "admin@example.com");
    expect(signIn("admin").email).toBe("older@example.com");
  });

  test("an Admin changes it with a reason, a two-step session and an audit entry", async () => {
    await expect(change(caller(UID.admin, "aal1"))).rejects.toThrow("Two-Step");
    await expect(change(caller(UID.admin), { reason: "" })).rejects.toThrow(
      "reason",
    );
    await change(caller(UID.admin));
    expect([record("admin")["email"], signIn("admin").email]).toEqual([
      "new.admin@example.com",
      "new.admin@example.com",
    ]);
    const audit = state.tables["audit_logs"]!.find(
      (a) => a["action"] === "admin_sign_in_email_changed",
    )!;
    expect(audit["metadata"]["reason"]).toBe("Typed wrong");
  });

  test("the Admin action is for Admin accounts only", async () => {
    await expect(
      change(caller(UID.admin), { employeeId: EMP.staff }),
    ).rejects.toThrow("People page");
  });
});

test("resend invite sends a password link when the earlier link was already opened", async () => {
  state.tables["employees"]!.find((r) => r["id"] === EMP.staff)!["status"] =
    "pending";
  state.authErrors["inviteUserByEmail"] = {
    message: "A user with this email address has already been registered",
  };
  const { resendInvitation } =
    (await import("../../../src/lib/employee.functions")) as any;
  await resendInvitation({
    data: { employeeId: EMP.staff },
    context: caller(UID.hr),
  });
  expect(state.calls.map((c) => (c as unknown[])[0])).toEqual([
    "invite-mail",
    "reset-mail",
  ]);
});

const MISMATCH = "The two email addresses don't match.";
const saveOwn = (email: string, confirm_email?: string) =>
  saveEmployee({
    data: {
      id: EMP.hr,
      name: "Test hr",
      email,
      join_date: "2026-01-01",
      confirm_email,
    },
    context: caller(UID.hr),
  });
const hrRecord = () =>
  state.tables["employees"]!.find((r) => r["id"] === EMP.hr)!;

describe("an address typed once is not enough where a typo locks someone out", () => {
  test("HR changing their own email types it twice", async () => {
    for (const second of [undefined, "new.hr@exmaple.com"]) {
      await expect(saveOwn("new.hr@example.com", second)).rejects.toThrow(
        MISMATCH,
      );
    }
    expect([hrRecord()["email"], state.calls]).toEqual(["hr@example.com", []]);
    await saveOwn("new.hr@example.com", "New.HR@example.com");
    expect(state.signIns[UID.hr]!.email).toBe("new.hr@example.com");
  });

  test("HR editing their own other details types nothing twice", async () => {
    await saveOwn("hr@example.com");
  });

  test("the Admin action always asks twice", async () => {
    for (const confirm_email of [undefined, "new.admin@exmaple.com"])
      await expect(
        changeAdminSignInEmail({
          data: {
            employeeId: EMP.admin,
            email: "new.admin@example.com",
            confirm_email,
            reason: "Typed wrong",
          },
          context: caller(UID.admin),
        }),
      ).rejects.toThrow(MISMATCH);
    expect([record("admin")["email"], state.calls]).toEqual([
      "admin@example.com",
      [],
    ]);
  });
});

describe("while the sign-in service can't be read", () => {
  beforeEach(() => {
    state.authErrors["getUserById"] = { message: "down" };
  });

  test("an edit that leaves the email alone still saves", async () => {
    await save("staff", "staff@example.com");
    expect(state.calls).toEqual([]);
  });

  test("a change of email is refused", async () => {
    await expect(save("staff", "new@example.com")).rejects.toThrow(
      "Could not check the sign-in email.",
    );
    expect(record("staff")["email"]).toBe("staff@example.com");
  });
});

test("only an Admin may resend an Admin's link", async () => {
  await expect(
    sendSignInLink({
      data: { employeeId: EMP.admin },
      context: caller(UID.hr),
    }),
  ).rejects.toThrow("Only an Admin");
  expect(state.calls).toEqual([]);
});
