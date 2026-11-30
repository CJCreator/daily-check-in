import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { createServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { companyProfileQuery } from "@/lib/data";

import logoMark from "@/assets/logo-mark-cropped.png";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { supabase } from "@/integrations/supabase/client";
import {
  MIN_PASSWORD_LENGTH,
  recordAuditLog,
  validatePasswordComplexity,
} from "@/lib/security";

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
 * tests/unit/set-password-rules.test.ts).
 */
export const PASSWORD_RULES = [
  { key: "length", label: `At least ${MIN_PASSWORD_LENGTH} characters` },
  { key: "uppercase", label: "One uppercase letter (A-Z)" },
  { key: "lowercase", label: "One lowercase letter (a-z)" },
  { key: "number", label: "One number (0-9)" },
  {
    key: "special",
    label: "One special character, such as ! @ # $ % & *",
  },
] as const;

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

function SetPasswordPage() {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [checked, setChecked] = useState(false);
  const [logoFailed, setLogoFailed] = useState(false);
  const [kind, setKind] = useState<LinkKind>("unknown");
  const [linkError, setLinkError] = useState(false);
  const [resendEmail, setResendEmail] = useState("");
  const [resendBusy, setResendBusy] = useState(false);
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

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const validation = validatePasswordComplexity(password);
      if (!validation.valid) {
        throw new Error(validation.error);
      }
      if (password !== confirm) {
        throw new Error("The two passwords do not match.");
      }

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
      toast.error(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  }

  async function onSendNewLink(e: React.FormEvent) {
    e.preventDefault();
    setResendBusy(true);
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(resendEmail, {
        redirectTo: `${window.location.origin}/set-password`,
      });
      if (error) throw error;
      setResent(true);
      toast.success("If that email has an account, a new link is on its way.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Something went wrong");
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

        {expired ? (
          <form onSubmit={onSendNewLink} className="mt-5 space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="resend-email">Email</Label>
              <Input
                id="resend-email"
                type="email"
                required
                autoComplete="email"
                value={resendEmail}
                onChange={(e) => setResendEmail(e.target.value)}
              />
            </div>
            <Button type="submit" className="w-full" disabled={resendBusy}>
              {resendBusy ? "Please wait…" : "Send me a new link"}
            </Button>
            {resent && (
              <p className="text-xs text-muted-foreground">
                Check your inbox for the new link, then open it on this device.
              </p>
            )}
            <a
              href="/auth"
              className="block text-center text-xs text-muted-foreground underline-offset-2 hover:underline"
            >
              Back to sign in
            </a>
          </form>
        ) : (
          <form onSubmit={onSubmit} className="mt-5 space-y-3">
            <div className="rounded-md bg-muted/50 p-3 text-xs text-muted-foreground">
              <p className="font-medium text-foreground">Your password needs</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-4">
                {PASSWORD_RULES.map((rule) => (
                  <li key={rule.key}>{rule.label}</li>
                ))}
              </ul>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="new-password">New password</Label>
              <Input
                id="new-password"
                type="password"
                required
                minLength={MIN_PASSWORD_LENGTH}
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="confirm-password">Confirm password</Label>
              <Input
                id="confirm-password"
                type="password"
                required
                minLength={MIN_PASSWORD_LENGTH}
                autoComplete="new-password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
              />
            </div>
            <Button type="submit" className="w-full" disabled={busy || !ready}>
              {busy ? "Please wait…" : "Save password"}
            </Button>
          </form>
        )}
      </main>
    </div>
  );
}
