import logoMark from "@/assets/logo-mark-cropped.png";
import {
  createFileRoute,
  useNavigate,
  useRouter,
} from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Eye, EyeOff, MailCheck } from "lucide-react";
import { useState } from "react";

import { companyProfileQuery } from "@/lib/data";

import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import { safeReturnPath } from "@/lib/session-return";
import { toUserMessage } from "@/lib/user-message";

export const Route = createFileRoute("/auth")({
  ssr: false,
  // The page renders in the browser only; without this it is blank until the script arrives.
  pendingMs: 0,
  pendingComponent: SignInPlaceholder,
  validateSearch: (search: Record<string, unknown>): { redirect?: string } => {
    const back = safeReturnPath(search["redirect"]);
    return back ? { redirect: back } : {};
  },
  head: () => ({
    meta: [
      { title: "Sign in — CheckInDaily" },
      {
        name: "description",
        content: "Sign in to check in or review team reports.",
      },
      { name: "robots", content: "noindex,nofollow" },
      { property: "og:title", content: "Sign in — CheckInDaily" },
      {
        property: "og:description",
        content: "Sign in to check in or review team reports.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: AuthPage,
});

const FORM_ERROR_ID = "auth-form-error";

// ISS-17 / REQ-008 AC-7: there is no self-service sign-up. Accounts are created by HR
// (onboarding), and the first admin of a fresh environment by scripts/grant-admin.ts; the
// auth.users trigger refuses anyone without an employee record (migration 0115).
// After the password, HR and Admin are sent to /mfa for two-step sign-in by the
// _authenticated gate before any signed-in page opens.
/** Same card, same place, same height as the form that replaces it. */
function SignInPlaceholder() {
  return (
    <div
      role="status"
      aria-busy="true"
      className="flex min-h-dvh flex-col items-center justify-center bg-background px-4 py-10"
    >
      <span className="sr-only">Loading…</span>
      <div className="surface h-[30rem] w-full max-w-md p-6 sm:p-10">
        <div className="flex items-center gap-3">
          <div className="size-9 rounded-sm bg-muted" />
          <div className="h-7 w-40 rounded-sm bg-muted" />
        </div>
      </div>
    </div>
  );
}

function AuthPage() {
  const [mode, setMode] = useState<"signin" | "forgot" | "sent">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [logoFailed, setLogoFailed] = useState(false);
  const navigate = useNavigate();
  const router = useRouter();
  const { redirect: returnTo } = Route.useSearch();
  const { data: profile } = useQuery(companyProfileQuery);
  const hasCustomBrand = Boolean(profile?.logo_url) && !logoFailed;

  function switchMode(next: "signin" | "forgot") {
    setFormError(null);
    setMode(next);
  }

  // F27: there was no self-service recovery for a locked-out account —
  // resetPasswordForEmail is a public Supabase Auth call (it never reveals
  // whether the email exists, by design); redirectTo is the page's own
  // origin, never client-editable input, so no sanitizeRedirectUrl-style
  // validation is needed here.
  async function onForgotPassword(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setFormError(null);
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: `${window.location.origin}/set-password`,
      });
      if (error) throw error;
      // AUTH-07: a lasting panel instead of a toast that disappears.
      setMode("sent");
    } catch (err) {
      setFormError(
        toUserMessage(err, "Could not send the reset link. Try again."),
      );
    } finally {
      setBusy(false);
    }
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setFormError(null);
    try {
      const { error } = await supabase.auth.signInWithPassword({
        email,
        password,
      });
      if (error) throw error;
      // Back to the page they were trying to open; anything not a same-site path means Home.
      const back = safeReturnPath(returnTo);
      if (back) router.history.replace(back);
      else navigate({ to: "/home", replace: true });
    } catch (err) {
      setFormError(toUserMessage(err, "Could not sign you in. Try again."));
    } finally {
      setBusy(false);
    }
  }

  // AUTH-01: one inline error under the form, linked from each field.
  const invalid = formError ? true : undefined;
  const describedBy = formError ? FORM_ERROR_ID : undefined;

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-background px-4 py-10">
      <main className="surface w-full max-w-md p-6 sm:p-10">
        <div className="flex items-center gap-3">
          {hasCustomBrand && profile?.logo_url ? (
            <img
              src={profile.logo_url}
              alt=""
              className="size-9 rounded-sm object-contain select-none"
              onError={() => setLogoFailed(true)}
            />
          ) : (
            <img
              src={logoMark}
              alt=""
              width={36}
              height={36}
              className="size-9 object-contain select-none dark:brightness-0 dark:invert"
            />
          )}
          <h1 className="text-page-title text-foreground">
            {hasCustomBrand
              ? profile?.brand_name || profile?.legal_name || "CheckInDaily"
              : "CheckInDaily"}
          </h1>
        </div>
        <p className="mt-3 text-sm text-muted-foreground">
          {mode === "signin"
            ? "Sign in to record attendance or review payroll."
            : mode === "forgot"
              ? "Enter your email and we'll send a reset link."
              : "Reset link requested."}
        </p>

        {mode === "sent" ? (
          <div
            role="status"
            className="mt-5 rounded-md border bg-muted/50 p-4 text-sm"
          >
            <p className="flex items-center gap-2 font-medium text-foreground">
              <MailCheck className="size-4 shrink-0" aria-hidden="true" />
              Check your email
            </p>
            <p className="mt-1.5 text-xs text-muted-foreground">
              If <span className="font-medium text-foreground">{email}</span>{" "}
              has an account, a link to reset your password is on its way. Open
              it on this device. It can take a few minutes, so check your spam
              folder too.
            </p>
          </div>
        ) : mode === "forgot" ? (
          <form onSubmit={onForgotPassword} className="mt-8 space-y-5">
            <div className="space-y-1.5">
              <Label htmlFor="forgot-email">Email</Label>
              <Input
                id="forgot-email"
                type="email"
                required
                autoComplete="email"
                value={email}
                aria-invalid={invalid}
                aria-describedby={describedBy}
                onChange={(e) => {
                  setEmail(e.target.value);
                  setFormError(null);
                }}
              />
            </div>
            <FieldError id={FORM_ERROR_ID}>{formError}</FieldError>
            <Button type="submit" size="lg" className="w-full" loading={busy}>
              Send reset link
            </Button>
          </form>
        ) : (
          <form onSubmit={onSubmit} className="mt-8 space-y-5">
            <div className="space-y-1.5">
              <Label htmlFor="email">Email</Label>
              <Input
                id="email"
                type="email"
                required
                autoComplete="email"
                value={email}
                aria-invalid={invalid}
                aria-describedby={describedBy}
                onChange={(e) => {
                  setEmail(e.target.value);
                  setFormError(null);
                }}
              />
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label htmlFor="password">Password</Label>
                {/* AUTH-06: 44px tall on phones; the ::after layer widens the hit area on desktop. */}
                <button
                  type="button"
                  onClick={() => switchMode("forgot")}
                  className="relative inline-flex min-h-[44px] items-center py-2 text-xs text-muted-foreground underline-offset-2 after:absolute after:-inset-2 after:content-[''] hover:underline sm:min-h-0 sm:py-0"
                >
                  Forgot password?
                </button>
              </div>
              <div className="relative">
                <Input
                  id="password"
                  type={showPassword ? "text" : "password"}
                  required
                  autoComplete="current-password"
                  className="pr-12"
                  value={password}
                  aria-invalid={invalid}
                  aria-describedby={describedBy}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    setFormError(null);
                  }}
                />
                {/* AUTH-03: a toggle button, so the name stays fixed and aria-pressed says the state. */}
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  className="absolute top-0 right-0"
                  aria-label="Show password"
                  aria-pressed={showPassword}
                  aria-controls="password"
                  onClick={() => setShowPassword((v) => !v)}
                >
                  {showPassword ? (
                    <EyeOff aria-hidden="true" />
                  ) : (
                    <Eye aria-hidden="true" />
                  )}
                </Button>
              </div>
            </div>
            <FieldError id={FORM_ERROR_ID}>{formError}</FieldError>
            <Button type="submit" size="lg" className="w-full" loading={busy}>
              Sign in
            </Button>
          </form>
        )}

        {mode !== "signin" ? (
          <button
            type="button"
            onClick={() => switchMode("signin")}
            className="mt-4 inline-flex min-h-[44px] w-full items-center justify-center py-2.5 text-center text-xs text-muted-foreground underline-offset-2 hover:underline"
          >
            Back to sign in
          </button>
        ) : (
          <p className="mt-6 text-center text-xs text-muted-foreground">
            Accounts are created by your administrator. Check your email for an
            invitation.
          </p>
        )}
      </main>
    </div>
  );
}
