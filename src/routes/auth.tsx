import logoMark from "@/assets/logo-mark-cropped.png";
import {
  createFileRoute,
  useNavigate,
  useRouter,
} from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";

import { companyProfileQuery } from "@/lib/data";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import { safeReturnPath } from "@/lib/session-return";

export const Route = createFileRoute("/auth")({
  ssr: false,
  validateSearch: (search: Record<string, unknown>): { redirect?: string } => {
    const back = safeReturnPath(search["redirect"]);
    return back ? { redirect: back } : {};
  },
  head: () => ({
    meta: [
      { title: "Sign in — CheckInDaily" },
      {
        name: "description",
        content: "Sign in to mark your attendance or review team reports.",
      },
      { name: "robots", content: "noindex,nofollow" },
      { property: "og:title", content: "Sign in — CheckInDaily" },
      {
        property: "og:description",
        content: "Sign in to mark attendance or review team reports.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: AuthPage,
});

// ISS-17 / REQ-008 AC-7: there is no self-service sign-up. Accounts are created by HR
// (onboarding), and the first admin of a fresh environment by scripts/grant-admin.ts; the
// auth.users trigger refuses anyone without an employee record (migration 0115).
// After the password, HR and Admin are sent to /mfa for Two-Step Sign-In by the
// _authenticated gate before any signed-in page opens.
function AuthPage() {
  const [mode, setMode] = useState<"signin" | "forgot">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [logoFailed, setLogoFailed] = useState(false);
  const navigate = useNavigate();
  const router = useRouter();
  const { redirect: returnTo } = Route.useSearch();
  const { data: profile } = useQuery(companyProfileQuery);
  const hasCustomBrand = Boolean(profile?.logo_url) && !logoFailed;

  // F27: there was no self-service recovery for a locked-out account —
  // resetPasswordForEmail is a public Supabase Auth call (it never reveals
  // whether the email exists, by design); redirectTo is the page's own
  // origin, never client-editable input, so no sanitizeRedirectUrl-style
  // validation is needed here.
  async function onForgotPassword(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: `${window.location.origin}/set-password`,
      });
      if (error) throw error;
      toast.success(
        "If that email has an account, a reset link is on its way.",
      );
      setMode("signin");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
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
      toast.error(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-background px-4 py-10">
      <main className="w-full max-w-sm rounded-md border bg-card p-6 text-card-foreground">
        <div className="flex items-center gap-2">
          {hasCustomBrand && profile?.logo_url ? (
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
            {hasCustomBrand
              ? profile?.brand_name || profile?.legal_name || "CheckInDaily"
              : "CheckInDaily"}
          </h1>
        </div>
        <p className="mt-1.5 text-xs text-muted-foreground">
          {mode === "signin"
            ? "Sign in to record attendance or review payroll."
            : "Enter your email and we'll send a reset link."}
        </p>

        {mode === "forgot" ? (
          <form onSubmit={onForgotPassword} className="mt-5 space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="forgot-email">Email</Label>
              <Input
                id="forgot-email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
            <Button type="submit" className="w-full" disabled={busy}>
              {busy ? "Please wait…" : "Send reset link"}
            </Button>
          </form>
        ) : (
          <form onSubmit={onSubmit} className="mt-5 space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="email">Email</Label>
              <Input
                id="email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label htmlFor="password">Password</Label>
                <button
                  type="button"
                  onClick={() => setMode("forgot")}
                  className="relative text-[11px] text-muted-foreground underline-offset-2 hover:underline inline-flex items-center min-h-[44px] sm:min-h-0 py-2 sm:py-0 after:absolute after:-inset-2 after:content-['']"
                >
                  Forgot password?
                </button>
              </div>
              <Input
                id="password"
                type="password"
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
            <Button type="submit" className="w-full" disabled={busy}>
              {busy ? "Please wait…" : "Sign in"}
            </Button>
          </form>
        )}

        {mode === "forgot" ? (
          <button
            type="button"
            onClick={() => setMode("signin")}
            className="mt-4 w-full text-center text-xs text-muted-foreground underline-offset-2 hover:underline inline-flex items-center justify-center min-h-[44px] py-2.5"
          >
            Back to sign in
          </button>
        ) : (
          <p className="mt-4 text-center text-xs text-muted-foreground">
            Accounts are created by your administrator. Check your email for an
            invitation.
          </p>
        )}
      </main>
    </div>
  );
}
