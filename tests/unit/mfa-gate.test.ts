/**
 * Two-Step Sign-In (CONTEXT.md): mandatory for HR and Admin, optional for others.
 * The decision is a pure function in src/lib/mfa.ts; the source checks pin that the
 * /_authenticated gate uses it, reads the session's real level, and runs before the
 * alumni branch so no signed-in page skips it.
 */
import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  assertTwoStepSession,
  decideTwoStep,
  requiresTwoStep,
  TWO_STEP_REQUIRED_MESSAGE,
} from "@/lib/mfa";

const root = join(
  (import.meta as ImportMeta & { dir: string }).dir,
  "..",
  "..",
);
const read = (...p: string[]) => readFileSync(join(root, ...p), "utf8");

describe("requiresTwoStep", () => {
  it("is required for hr_admin and admin only", () => {
    expect(requiresTwoStep(["hr_admin"])).toBe(true);
    expect(requiresTwoStep(["admin"])).toBe(true);
    expect(requiresTwoStep(["employee", "manager", "admin"])).toBe(true);
    expect(requiresTwoStep(["employee"])).toBe(false);
    expect(requiresTwoStep(["manager", "team_lead"])).toBe(false);
    expect(requiresTwoStep([])).toBe(false);
  });
});

describe("decideTwoStep", () => {
  const hr = ["employee", "hr_admin"];
  const emp = ["employee"];

  it("sends HR/Admin with no authenticator to set one up", () => {
    expect(
      decideTwoStep({ roles: hr, currentLevel: "aal1", nextLevel: "aal1" }),
    ).toBe("enrol");
    expect(
      decideTwoStep({
        roles: ["admin"],
        currentLevel: "aal1",
        nextLevel: "aal1",
      }),
    ).toBe("enrol");
  });

  it("asks HR/Admin with an authenticator for the code until aal2", () => {
    expect(
      decideTwoStep({ roles: hr, currentLevel: "aal1", nextLevel: "aal2" }),
    ).toBe("challenge");
    expect(
      decideTwoStep({ roles: hr, currentLevel: "aal2", nextLevel: "aal2" }),
    ).toBe("allow");
  });

  it("fails closed for HR/Admin when the level is unknown", () => {
    expect(
      decideTwoStep({ roles: hr, currentLevel: null, nextLevel: null }),
    ).toBe("enrol");
    expect(
      decideTwoStep({
        roles: hr,
        currentLevel: undefined,
        nextLevel: undefined,
      }),
    ).toBe("enrol");
  });

  it("lets other roles in without an authenticator (optional)", () => {
    expect(
      decideTwoStep({ roles: emp, currentLevel: "aal1", nextLevel: "aal1" }),
    ).toBe("allow");
    expect(
      decideTwoStep({ roles: [], currentLevel: null, nextLevel: null }),
    ).toBe("allow");
  });

  it("still asks for the code once another role has turned it on", () => {
    expect(
      decideTwoStep({ roles: emp, currentLevel: "aal1", nextLevel: "aal2" }),
    ).toBe("challenge");
    expect(
      decideTwoStep({ roles: emp, currentLevel: "aal2", nextLevel: "aal2" }),
    ).toBe("allow");
  });
});

describe("assertTwoStepSession (server-side check on verified claims)", () => {
  it("refuses an HR/Admin password-only session", () => {
    expect(() => assertTwoStepSession({ aal: "aal1" }, ["hr_admin"])).toThrow(
      TWO_STEP_REQUIRED_MESSAGE,
    );
    expect(() => assertTwoStepSession({}, ["admin"])).toThrow();
    expect(() => assertTwoStepSession(null, ["admin"])).toThrow();
  });

  it("accepts an aal2 session, and any session for other roles", () => {
    expect(() =>
      assertTwoStepSession({ aal: "aal2" }, ["hr_admin"]),
    ).not.toThrow();
    expect(() =>
      assertTwoStepSession({ aal: "aal1" }, ["employee"]),
    ).not.toThrow();
  });
});

describe("the /_authenticated gate", () => {
  const src = read("src", "routes", "_authenticated", "route.tsx");

  it("reads the session's real level from Supabase and uses the shared rule", () => {
    expect(src).toContain("supabase.auth.mfa.getAuthenticatorAssuranceLevel()");
    expect(src).toContain("decideTwoStep(");
    expect(src).toMatch(
      /if \(twoStep !== "allow"\) throw redirect\(\{ to: "\/mfa" \}\)/,
    );
  });

  it("runs before the alumni branch and the role redirects", () => {
    const gate = src.indexOf("getAuthenticatorAssuranceLevel()");
    expect(gate).toBeGreaterThan(
      src.indexOf('throw redirect({ to: "/auth" })'),
    );
    expect(gate).toBeLessThan(src.indexOf("if (isSettledAlumni)"));
    expect(gate).toBeLessThan(src.indexOf("resolveGuardRedirect("));
  });

  it("has no bypass switch", () => {
    expect(src).not.toMatch(
      /MFA_DISABLED|SKIP_MFA|DISABLE_TWO_STEP|import\.meta\.env\.VITE_[A-Z_]*MFA/,
    );
  });
});

describe("the /mfa page", () => {
  const src = read("src", "routes", "mfa.tsx");

  it("uses Supabase TOTP enrol, challenge and verify", () => {
    expect(src).toContain("supabase.auth.mfa.enroll(");
    expect(src).toContain('factorType: "totp"');
    expect(src).toContain("supabase.auth.mfa.challengeAndVerify(");
    expect(src).toContain("supabase.auth.mfa.listFactors()");
  });

  it("sends anyone without a session to /auth and offers sign-out", () => {
    expect(src).toContain('throw redirect({ to: "/auth" })');
    expect(src).toContain('supabase.auth.signOut({ scope: "local" })');
  });

  it("is registered in the route tree", () => {
    expect(read("src", "routeTree.gen.ts")).toContain("from './routes/mfa'");
  });
});

describe("docs and comments", () => {
  it("auth.tsx cites migration 0115 for the sign-up lockdown, not 0106", () => {
    const src = read("src", "routes", "auth.tsx");
    expect(src).toContain("migration 0115");
    expect(src).not.toContain("0106");
  });

  it("the recovery runbook explains resetting a lost authenticator in Supabase", () => {
    const doc = read("docs", "runbooks", "admin-recovery.md");
    expect(doc).toContain("Lost Authenticator App");
    expect(doc).toContain("auth.mfa_factors");
    expect(doc).toMatch(/Never switch the check off in the code/);
  });
});
