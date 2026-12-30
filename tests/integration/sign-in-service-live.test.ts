/**
 * Item 47 against a real sign-in service (GoTrue 2.198 in a throwaway container, GOTRUE_URL), with
 * a tiny mail server here that keeps the invitation links. Skipped when GOTRUE_URL is not set.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createHmac, randomUUID } from "node:crypto";
import { GoTrueAdminApi, GoTrueClient } from "@supabase/auth-js";
import { changeSignInEmail } from "../../src/lib/onboarding.server";

const url = process.env["GOTRUE_URL"];
const b64 = (v: unknown) =>
  Buffer.from(typeof v === "string" ? v : JSON.stringify(v)).toString(
    "base64url",
  );
const now = Math.floor(Date.now() / 1000);
const body = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ role: "service_role", aud: "authenticated", iat: now, exp: now + 3600 })}`;
const key = `${body}.${createHmac("sha256", process.env["GOTRUE_SECRET"] ?? "x")
  .update(body)
  .digest("base64url")}`;

const mails: { to: string; link: string }[] = [];
let smtp: { stop: () => void };
const admin = new GoTrueAdminApi({
  url: url ?? "http://127.0.0.1",
  headers: { Authorization: `Bearer ${key}` },
});
const person = () =>
  new GoTrueClient({
    url: url!,
    persistSession: false,
    autoRefreshToken: false,
  });
/** Opens an invitation link; the session it gives, or null when the link no longer works. */
async function open(link: string) {
  const res = await fetch(link, { redirect: "manual" });
  const to = res.headers.get("location") ?? "";
  const hash = new URLSearchParams(to.split("#")[1] ?? "");
  return hash.get("refresh_token");
}
const refreshWorks = async (token: string) =>
  !(await person().refreshSession({ refresh_token: token })).error;
const linkFor = (to: string) => mails.findLast((m) => m.to === to)!.link;

const db = {
  from: (table: string) => {
    const q: any = {
      select: () => q,
      ilike: () => q,
      neq: () => q,
      eq: () => q,
      limit: () => q,
      then: (ok: (v: unknown) => unknown) =>
        ok({
          data: table === "user_roles" ? [{ role: "employee" }] : [],
          error: null,
        }),
    };
    return q;
  },
  auth: {
    admin,
    resetPasswordForEmail: async (email: string) =>
      person().resetPasswordForEmail(email),
  },
};
const change = (id: string, status: string, email: string, newEmail: string) =>
  changeSignInEmail(
    db,
    {
      employee: { id: "e", name: "Test", email, user_id: id, status },
      newEmail,
    },
    {
      requireRoleChangePermission: async () => {},
      requireAdmin: async () => {},
      requireTwoStep: async () => {},
    },
    async () => {},
  );
const addresses = () => {
  const n = randomUUID().slice(0, 8);
  return [`wrong-${n}@example.com`, `right-${n}@example.com`] as const;
};
async function invite(email: string) {
  const { data, error } = await admin.inviteUserByEmail(email);
  if (error) throw error;
  return data.user.id;
}

describe.skipIf(!url)("item 47 with a real sign-in service", () => {
  beforeAll(() => {
    smtp = Bun.listen<{ mail: string; data: boolean }>({
      hostname: "0.0.0.0",
      port: 55446,
      socket: {
        open(s) {
          s.data = { mail: "", data: false };
          s.write("220 test\r\n");
        },
        data(s, chunk) {
          const text = chunk.toString();
          if (s.data.data) {
            s.data.mail += text;
            if (!s.data.mail.includes("\r\n.\r\n")) return;
            const raw = s.data.mail
              .replace(/=\r\n/g, "")
              .replace(/=3D/g, "=")
              .replaceAll("&amp;", "&");
            mails.push({
              to: /^To: <?([^>\r\n]+)/m.exec(raw)![1]!,
              link: /http:\/\/[^\s"<>]*\/verify\?[^\s"<>]+/.exec(raw)![0],
            });
            s.data = { mail: "", data: false };
            s.write("250 ok\r\n");
          } else if (/^DATA/i.test(text)) {
            s.data.data = true;
            s.write("354 go\r\n");
          } else if (/^QUIT/i.test(text)) s.end("221 bye\r\n");
          else s.write("250 ok\r\n");
        },
      },
    });
  });
  afterAll(() => smtp.stop());

  test("invited, link not opened: the new address is invited and the old link stops working", async () => {
    const [wrong, right] = addresses();
    const id = await invite(wrong);
    const old = linkFor(wrong);
    expect(await change(id, "pending", wrong, right)).toEqual({
      link: "invite",
      signedOut: true,
    });
    expect(await open(old)).toBeNull();
    expect(await open(linkFor(right))).toBeTruthy();
  });

  test("invited, link already opened by the wrong mailbox: the right person gets a password link", async () => {
    const [wrong, right] = addresses();
    const id = await invite(wrong);
    expect(await open(linkFor(wrong))).toBeTruthy();
    expect(await change(id, "pending", wrong, right)).toEqual({
      link: "reset",
      signedOut: true,
    });
    expect(await open(linkFor(right))).toBeTruthy();
  });

  test("after a correction, whoever signed in from the wrong mailbox is signed out", async () => {
    const [wrong, right] = addresses();
    const id = await invite(wrong);
    const session = (await open(linkFor(wrong)))!;
    await change(id, "active", wrong, right);
    expect(await refreshWorks(session)).toBe(false);
  });

  test("active person: the old password stops working and a link goes to the new address", async () => {
    const [old, next] = addresses();
    const { data } = await admin.createUser({
      email: old,
      password: "Review-only-1!",
      email_confirm: true,
    });
    await change(data.user!.id, "active", old, next);
    const sign = async (email: string) =>
      (
        await person().signInWithPassword({
          email,
          password: "Review-only-1!",
        })
      ).error?.code ?? "signed in";
    expect([await sign(next), await sign(old)]).toEqual([
      "invalid_credentials",
      "invalid_credentials",
    ]);
    expect(await open(linkFor(next))).toBeTruthy();
  });

  test("an address with a sign-in but no record is refused in plain words", async () => {
    const [a, b] = addresses();
    await admin.createUser({ email: b, email_confirm: true });
    const id = await invite(a);
    const error = await change(id, "pending", a, b).catch(
      (e: Error) => e.message,
    );
    console.log("message:", error);
    expect(error).toContain("Someone else already uses this email.");
  });
});
