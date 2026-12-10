/**
 * Design-audit fixes on the sign-in, set-password and two-step sign-in screens
 * (AUTH-01 to AUTH-11, plus backup codes after set-up). Source-text checks, the house style.
 */
import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(
  (import.meta as ImportMeta & { dir: string }).dir,
  "..",
  "..",
);
const read = (...p: string[]) => readFileSync(join(root, ...p), "utf8");

const auth = read("src", "routes", "auth.tsx");
const setPassword = read("src", "routes", "set-password.tsx");
const mfa = read("src", "routes", "mfa.tsx");
const all = [auth, setPassword, mfa];

describe("all three screens", () => {
  it("show errors inline through toUserMessage, never raw err.message in a toast", () => {
    for (const src of all) {
      expect(src).toContain("toUserMessage(");
      expect(src).toContain("<FieldError");
      expect(src).not.toMatch(/err instanceof Error \? err\.message/);
      expect(src).not.toMatch(/toast\.error\([^)]*\.message/);
    }
  });

  it("use no 11px text, no raw palette colours and no text-destructive for text", () => {
    for (const src of all) {
      expect(src).not.toContain("text-[11px]");
      expect(src).not.toMatch(
        /\b(?:text|bg|border)-(?:red|rose|amber|yellow|orange|emerald|green|sky|blue)-\d{2,3}/,
      );
      expect(src).not.toMatch(/text-destructive(?!-text)/);
    }
  });

  it("uses sentence case for two-step sign-in", () => {
    for (const src of all) expect(src).not.toContain("Two-Step Sign-In");
  });
});

describe("/auth", () => {
  it("AUTH-01: links the inline error from the fields", () => {
    expect(auth).toContain("aria-invalid={invalid}");
    expect(auth).toContain("aria-describedby={describedBy}");
  });

  it("AUTH-03: has a show-password toggle with aria-pressed", () => {
    expect(auth).toContain('aria-label="Show password"');
    expect(auth).toContain("aria-pressed={showPassword}");
  });

  it("AUTH-06: Forgot password uses text-xs and keeps the 44px phone target", () => {
    expect(auth).toMatch(
      /min-h-\[44px\][^"]*text-xs|text-xs[^"]*min-h-\[44px\]/,
    );
  });

  it("AUTH-07: shows a lasting 'Check your email' panel after the reset request", () => {
    expect(auth).toContain('setMode("sent")');
    expect(auth).toContain("Check your email");
    expect(auth).not.toContain("toast.success");
  });

  it("says check in, not mark attendance", () => {
    expect(auth).not.toMatch(/mark (?:your )?attendance/i);
  });
});

describe("/set-password", () => {
  it("AUTH-02: the checklist is live and the match check runs as they type", () => {
    expect(setPassword).toContain("checkPasswordRules(password)");
    expect(setPassword).toContain("The passwords do not match yet.");
    // The new-password field points at the checklist so screen readers hear the rules.
    expect(setPassword).toMatch(
      /id="new-password"[\s\S]*?aria-describedby=\{\s*passwordError\s*\?\s*`\$\{RULES_ID\}/,
    );
  });

  it("AUTH-02: rule state is said in words, not colour alone", () => {
    expect(setPassword).toContain('{met ? "(done)" : "(not yet)"}');
  });

  it("AUTH-03: has a show-passwords toggle with aria-pressed", () => {
    expect(setPassword).toContain("aria-pressed={showPasswords}");
  });

  it("AUTH-04: explains the link check instead of an unexplained disabled button", () => {
    expect(setPassword).toContain(
      '<LoadingState message="Checking your link…"',
    );
  });

  it("AUTH-05: Back to sign in is a router Link with a 44px target", () => {
    expect(setPassword).toMatch(
      /<Link\s+to="\/auth"\s+className="[^"]*min-h-\[44px\]/,
    );
    expect(setPassword).not.toContain('href="/auth"');
  });
});

describe("/mfa", () => {
  it("AUTH-08: lost authenticator asks the HR admin and offers a backup code", () => {
    expect(mfa).toContain("Ask your HR admin to reset your two-step sign-in.");
    expect(mfa).toContain("Use a backup code");
    expect(mfa).toContain("redeemBackupCode({ data: { code: backupCode } })");
    expect(mfa).not.toMatch(/runbook/i);
  });

  it("AUTH-08: spending a backup code is confirmed first, since it can't be undone", () => {
    expect(mfa).toMatch(
      /<ConfirmDialog\s+open=\{confirmRedeem\}[\s\S]*?irreversible[\s\S]*?onConfirm=\{onRedeem\}/,
    );
    expect(mfa).toContain("<form onSubmit={onRedeemSubmit}");
  });

  it("AUTH-08: after a backup code, signs out locally and goes to /auth", () => {
    const redeem = mfa.slice(
      mfa.indexOf("async function onRedeem"),
      mfa.indexOf("async function loadRemaining"),
    );
    expect(redeem).toContain('supabase.auth.signOut({ scope: "local" })');
    expect(redeem).toContain("queryClient.clear()");
    expect(redeem).toContain('navigate({ to: "/auth", replace: true })');
    expect(redeem.indexOf("isFeatureNotReady(err)")).toBeLessThan(
      redeem.indexOf("toUserMessage(err"),
    );
  });

  it("AUTH-09: a wrong code keeps the field and focus, with an inline error", () => {
    expect(mfa).not.toContain('setCode("");\n      toast');
    expect(mfa).toContain("focusAndSelect(codeInputRef.current)");
    expect(mfa).toContain(
      "aria-describedby={codeError ? CODE_ERROR_ID : undefined}",
    );
  });

  it("AUTH-10: an already-passed sign-in gets a status page with backup codes, not a dead end", () => {
    const aal2 = mfa.slice(mfa.indexOf('aal.currentLevel === "aal2"'));
    expect(aal2.slice(0, 400)).toContain("void loadRemaining()");
    expect(mfa).toContain("useServerFn(mfaBackupCodesRemaining)");
    expect(mfa).toContain("Make new backup codes");
    expect(mfa).toMatch(
      /<ConfirmDialog\s+open=\{confirmNewCodes\}[\s\S]*?irreversible[\s\S]*?onConfirm=\{onMakeNewCodes\}/,
    );
    // Before migration 0146 the block hides instead of showing an error.
    const load = mfa.slice(mfa.indexOf("async function loadRemaining"));
    expect(load.slice(0, 500)).toContain('{ kind: "hidden" }');
  });

  it("AUTH-11: uses a status loading state and offers Copy key", () => {
    expect(mfa).toContain("<LoadingState");
    expect(mfa).not.toMatch(/<p[^>]*>Loading…<\/p>/);
    expect(mfa).toContain("Copy key");
  });

  it("makes backup codes only after a new set-up, and skips them before migration 0146", () => {
    expect(mfa).toContain("useServerFn(generateMfaBackupCodes)");
    const verify = mfa.slice(
      mfa.indexOf("async function onVerify"),
      mfa.indexOf("async function onRedeem"),
    );
    expect(verify).toMatch(/if \(enrolling\) \{[\s\S]*makeBackupCodes\(\)/);
    expect(verify).toContain("isFeatureNotReady(codesErr)");
    expect(mfa).toContain("I've saved these");
    expect(mfa).toContain("Download codes");
    expect(mfa).toContain("Copy codes");
  });

  it("never logs or toasts backup codes", () => {
    expect(mfa).not.toMatch(/console\.\w+\([^)]*codes?\b/i);
    expect(mfa).not.toMatch(/toast[^(]*\([^)]*\bcodes\.join/);
  });
});
