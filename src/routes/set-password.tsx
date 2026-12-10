import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { createServerFn } from "@tanstack/react-start";
import { Check, Eye, EyeOff, MailCheck, X } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { companyProfileQuery } from "@/lib/data";

import logoMark from "@/assets/logo-mark-cropped.png";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { LoadingState } from "@/components/ui/loading-state";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { supabase } from "@/integrations/supabase/client";
import {
  MIN_PASSWORD_LENGTH,
  recordAuditLog,
  validatePasswordComplexity,
} from "@/lib/security";
import { toUserMessage } from "@/lib/user-message";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/set-password")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Set your password — CheckInDaily" },
      {
        name: "description",
        content: "Choose a password for your CheckInDaily account.",
      },
      { name: "robots", content: "noindex,nofollow" },
      {
        property: "og:title",
        content: "Set your password — CheckInDaily",
      },
      {
        property: "og:description",
        content: "Choose a password for your CheckInDaily account.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: SetPasswordPage,
});

type LinkKind = "invite" | "recovery" | "unknown";

/**
 * The checklist shown on this screen. Each `key` matches one rule enforced by
 * validatePasswordComplexity in src/lib/security.ts (tested in
 * tests/unit/set-password-rules.test.ts and tests/unit/audit-auth-password-rules.test.ts).
 * `test` repeats that rule so the checklist can tick off each item as the person types;
 * the regexes are copied from validatePasswordComplexity and must stay in step with it.
 */
export const PASSWORD_RULES = [
  {
    key: "length",
    label: `At least ${MIN_PASSWORD_LENGTH} characters`,
    test: (pw: string) => pw.length >= MIN_PASSWORD_LENGTH,
  },
  {
    key: "uppercase",
    label: "One uppercase letter (A-Z)",
    test: (pw: string) => /[A-Z]/.test(pw),
  },
  {
    key: "lowercase",
    label: "One lowercase letter (a-z)",
    test: (pw: string) => /[a-z]/.test(pw),
  },
  {
    key: "number",
    label: "One number (0-9)",
    test: (pw: string) => /[0-9]/.test(pw),
  },
  {
    key: "special",
    label: "One special character, such as ! @ # $ % & *",
    test: (pw: string) => /[!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?`~]/.test(pw),
  },
] as const;

export type PasswordRuleKey = (typeof PASSWORD_RULES)[number]["key"];

/** Pass or fail for each checklist rule, for the live checklist (AUTH-02). */
export function checkPasswordRules(
  password: string,
): Record<PasswordRuleKey, boolean> {
  const result = {} as Record<PasswordRuleKey, boolean>;
  for (const rule of PASSWORD_RULES) result[rule.key] = rule.test(password);
  return result;
}

/**
 * Writes an audit entry when mark_first_login fails. The browser can't write to
 * audit_logs directly (only the server can), so this runs on the server.
 */
const reportFirstLoginFailure = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { message: string }) => ({
    message: String(input?.message ?? "").slice(0, 300),
  }))
  .handler(async ({ data, context }) => {
    const mod = await import("@/integrations/supabase/client.server");
    await recordAuditLog(
      mod.supabaseAdmin,
      {
        actorUserId: context.userId,
        action: "first_login_mark_failed",
        entityType: "auth_user",
        entityId: context.userId,
        metadata: { reason: data.message },
      },
      { critical: true },
    );
    return { ok: true };
  });

/** Reads what Supabase put in the URL: link type and any link error (expired, used). */
function readLinkParams(): { kind: LinkKind; linkError: boolean } {
  if (typeof window === "undefined")
    return { kind: "unknown", linkError: false };
  const params = new URLSearchParams(
    `${window.location.hash.replace(/^#/, "")}&${window.location.search.replace(/^\?/, "")}`,
  );
  const type = params.get("type");
  const kind: LinkKind =
    type === "recovery" ? "recovery" : type === "invite" ? "invite" : "unknown";
  const linkError = Boolean(params.get("error") || params.get("error_code"));
  return { kind, linkError };
}

const RULES_ID = "password-rules";
const PASSWORD_ERROR_ID = "new-password-error";
const CONFIRM_STATUS_ID = "confirm-password-status";
const FORM_ERROR_ID = "set-password-error";
const RESEND_ERROR_ID = "resend-email-error";

type SubmitError = { field: "password" | "confirm" | "form"; message: string };

function SetPasswordPage() {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPasswords, setShowPasswords] = useState(false);
  const [busy, setBusy] = useState(false);
  const [submitError, setSubmitError] = useState<SubmitError | null>(null);
  const [ready, setReady] = useState(false);
  const [checked, setChecked] = useState(false);
  const [logoFailed, setLogoFailed] = useState(false);
  const [kind, setKind] = useState<LinkKind>("unknown");
  const [linkError, setLinkError] = useState(false);
  const [resendEmail, setResendEmail] = useState("");
  const [resendBusy, setResendBusy] = useState(false);
  const [resendError, setResendError] = useState<string | null>(null);
  const [resent, setResent] = useState(false);
  const navigate = useNavigate();
  const { data: profile } = useQuery(companyProfileQuery);

  useEffect(() => {
    let active = true;
    const params = readLinkParams();
    setKind(params.kind);
    setLinkError(params.linkError);
    supabase.auth.getSession().then(({ data }) => {
      if (!active) return;
      setReady(!!data.session);
      setChecked(true);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "PASSWORD_RECOVERY") setKind("recovery");
      if (session) {
        setReady(true);
        setChecked(true);
      }
    });
    return () => {
      active = false;
      sub.subscription.unsubscribe();
    };
  }, []);

  const isReset = kind === "recovery";
  // No session once the check has finished: the link is missing, used or
  // expired. Offer a fresh one instead of a dead form.
  const expired = checked && !ready;

  const ruleState = checkPasswordRules(password);
  const confirmTouched = confirm.length > 0;
  const passwordsMatch = password === confirm;

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitError(null);
    const validation = validatePasswordComplexity(password);
    if (!validation.valid) {
      setSubmitError({
        field: "password",
        message:
          validation.error ?? "This password does not meet every rule yet.",
      });
      return;
    }
    if (!passwordsMatch) {
      setSubmitError({
        field: "confirm",
        message: "The two passwords do not match.",
      });
      return;
    }
    setBusy(true);
    try {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) throw error;
      // F27: this result was previously ignored; a failed mark_first_login
      // call vanished silently. It's non-fatal to the password change
      // itself (which already succeeded), so surface it rather than block.
      const { error: markError } = await supabase.rpc("mark_first_login");
      if (markError) {
        console.error("mark_first_login failed:", markError.message);
        try {
          await reportFirstLoginFailure({
            data: { message: markError.message },
          });
        } catch (auditErr) {
          console.error("Could not record first-login failure:", auditErr);
        }
        toast.error(
          "Your password is saved, but we could not finish setting up your account. Please tell HR so they can check it.",
        );
      } else {
        toast.success(isReset ? "Password updated." : "Password set. Welcome!");
      }
      navigate({ to: "/home", replace: true });
    } catch (err) {
      setSubmitError({
        field: "form",
        message: toUserMessage(err, "Could not save your password. Try again."),
      });
    } finally {
      setBusy(false);
    }
  }

  async function onSendNewLink(e: React.FormEvent) {
    e.preventDefault();
    setResendBusy(true);
    setResendError(null);
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(resendEmail, {
        redirectTo: `${window.location.origin}/set-password`,
      });
      if (error) throw error;
      setResent(true);
    } catch (err) {
      setResendError(
        toUserMessage(err, "Could not send a new link. Try again."),
      );
    } finally {
      setResendBusy(false);
    }
  }

  const title = isReset ? "Reset your password" : "Set your password";
  const intro = expired
    ? linkError
      ? "This link has expired or was already used."
      : "Open this page from the link in your email."
    : isReset
      ? "Choose a new password for your account."
      : "Welcome to CheckInDaily. Create a password to finish setting up your account.";

  const passwordError =
    submitError?.field === "password" ? submitError.message : null;
  const confirmError =
    submitError?.field === "confirm" ? submitError.message : null;
  const formError = submitError?.field === "form" ? submitError.message : null;

  const backToSignIn = (
    <Link
      to="/auth"
      className="flex min-h-[44px] items-center justify-center text-center text-xs text-muted-foreground underline-offset-2 hover:underline"
    >
      Back to sign in
    </Link>
  );

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-background px-4 py-10">
      <main className="w-full max-w-sm rounded-md border bg-card p-6 text-card-foreground">
        <div className="flex items-center gap-2">
          {profile?.logo_url && !logoFailed ? (
            <img
              src={profile.logo_url}
              alt=""
              className="size-6 rounded object-contain select-none"
              onError={() => setLogoFailed(true)}
            />
          ) : (
            <img
              src={logoMark}
              alt=""
              width={28}
              height={28}
              className="size-7 object-contain select-none dark:brightness-0 dark:invert"
            />
          )}
          <h1 className="text-base font-semibold tracking-tight text-foreground">
            {title}
          </h1>
        </div>
        <p className="mt-1.5 text-xs text-muted-foreground">{intro}</p>

        {!checked ? (
          // AUTH-04: say what is happening instead of an unexplained disabled button.
          <LoadingState message="Checking your link…" className="py-8" />
        ) : expired ? (
          resent ? (
            <div className="mt-5 space-y-3">
              <div
                role="status"
                className="rounded-md border bg-muted/50 p-4 text-sm"
              >
                <p className="flex items-center gap-2 font-medium text-foreground">
                  <MailCheck className="size-4 shrink-0" aria-hidden="true" />
                  Check your email
                </p>
                <p className="mt-1.5 text-xs text-muted-foreground">
                  If{" "}
                  <span className="font-medium text-foreground">
                    {resendEmail}
                  </span>{" "}
                  has an account, a new link is on its way. Open it on this
                  device.
                </p>
              </div>
              {backToSignIn}
            </div>
          ) : (
            <form onSubmit={onSendNewLink} className="mt-5 space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="resend-email">Email</Label>
                <Input
                  id="resend-email"
                  type="email"
                  required
                  autoComplete="email"
                  value={resendEmail}
                  aria-invalid={resendError ? true : undefined}
                  aria-describedby={resendError ? RESEND_ERROR_ID : undefined}
                  onChange={(e) => {
                    setResendEmail(e.target.value);
                    setResendError(null);
                  }}
                />
                <FieldError id={RESEND_ERROR_ID}>{resendError}</FieldError>
              </div>
              <Button type="submit" className="w-full" loading={resendBusy}>
                Send me a new link
              </Button>
              {backToSignIn}
            </form>
          )
        ) : (
          <form onSubmit={onSubmit} className="mt-5 space-y-3" noValidate>
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label htmlFor="new-password">New password</Label>
                {/* AUTH-03: shows or hides both password fields. */}
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="text-xs text-muted-foreground"
                  aria-pressed={showPasswords}
                  aria-controls="new-password confirm-password"
                  onClick={() => setShowPasswords((v) => !v)}
                >
                  {showPasswords ? (
                    <EyeOff aria-hidden="true" />
                  ) : (
                    <Eye aria-hidden="true" />
                  )}
                  Show passwords
                </Button>
              </div>
              <Input
                id="new-password"
                type={showPasswords ? "text" : "password"}
                required
                minLength={MIN_PASSWORD_LENGTH}
                autoComplete="new-password"
                value={password}
                aria-invalid={passwordError ? true : undefined}
                aria-describedby={
                  passwordError ? `${RULES_ID} ${PASSWORD_ERROR_ID}` : RULES_ID
                }
                onChange={(e) => {
                  setPassword(e.target.value);
                  setSubmitError(null);
                }}
              />
              <FieldError id={PASSWORD_ERROR_ID}>{passwordError}</FieldError>
            </div>
            {/* AUTH-02: each rule ticks off live, in words as well as an icon. */}
            <div
              id={RULES_ID}
              className="rounded-md bg-muted/50 p-3 text-xs text-muted-foreground"
            >
              <p className="font-medium text-foreground">Your password needs</p>
              <ul className="mt-1.5 space-y-1">
                {PASSWORD_RULES.map((rule) => {
                  const met = ruleState[rule.key];
                  return (
                    <li
                      key={rule.key}
                      className={cn(
                        "flex items-center gap-1.5",
                        met && "text-success-text",
                      )}
                    >
                      {met ? (
                        <Check className="size-3.5 shrink-0" aria-hidden />
                      ) : (
                        <X className="size-3.5 shrink-0" aria-hidden />
                      )}
                      <span>{rule.label}</span>
                      <span className="sr-only">
                        {met ? "(done)" : "(not yet)"}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="confirm-password">Confirm password</Label>
              <Input
                id="confirm-password"
                type={showPasswords ? "text" : "password"}
                required
                minLength={MIN_PASSWORD_LENGTH}
                autoComplete="new-password"
                value={confirm}
                aria-invalid={confirmError ? true : undefined}
                aria-describedby={
                  confirmError || confirmTouched ? CONFIRM_STATUS_ID : undefined
                }
                onChange={(e) => {
                  setConfirm(e.target.value);
                  setSubmitError(null);
                }}
              />
              {/* AUTH-02: the match check runs as they type; only a failed save is an alert. */}
              {confirmError ? (
                <FieldError id={CONFIRM_STATUS_ID}>{confirmError}</FieldError>
              ) : confirmTouched ? (
                <p
                  id={CONFIRM_STATUS_ID}
                  className={cn(
                    "flex items-center gap-1.5 text-xs",
                    passwordsMatch
                      ? "text-success-text"
                      : "text-muted-foreground",
                  )}
                >
                  {passwordsMatch ? (
                    <Check className="size-3.5 shrink-0" aria-hidden />
                  ) : (
                    <X className="size-3.5 shrink-0" aria-hidden />
                  )}
                  {passwordsMatch
                    ? "The passwords match."
                    : "The passwords do not match yet."}
                </p>
              ) : null}
            </div>
            <FieldError id={FORM_ERROR_ID}>{formError}</FieldError>
            <Button
              type="submit"
              className="w-full"
              loading={busy}
              disabled={!ready}
            >
              Save password
            </Button>
          </form>
        )}
      </main>
    </div>
  );
}
