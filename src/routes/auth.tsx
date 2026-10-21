import logoMark from "@/assets/logo-mark-cropped.png";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { companyProfileQuery, signupOpenQuery } from "@/lib/data";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";

import { validatePasswordComplexity } from "@/lib/security";

export const Route = createFileRoute("/auth")({
  ssr: false,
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

function AuthPage() {
  const [mode, setMode] = useState<"signin" | "signup" | "forgot">("signin");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [logoFailed, setLogoFailed] = useState(false);
  const navigate = useNavigate();
  const { data: signupOpen = false } = useQuery(signupOpenQuery);
  const { data: profile } = useQuery(companyProfileQuery);
  const hasCustomBrand = Boolean(profile?.logo_url) && !logoFailed;

  useEffect(() => {
    if (!signupOpen && mode === "signup") setMode("signin");
  }, [signupOpen, mode]);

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
      if (mode === "signin") {
        const { error } = await supabase.auth.signInWithPassword({
          email,
          password,
        });
        if (error) throw error;
        navigate({ to: "/home", replace: true });
      } else {
        const validation = validatePasswordComplexity(password);
        if (!validation.valid) {
          throw new Error(validation.error);
        }

        const { data, error } = await supabase.auth.signUp({
          email,
          password,
          options: {
            emailRedirectTo: window.location.origin,
            data: { name: name || email.split("@")[0] },
          },
        });
        if (error) throw error;
        if (data.session) {
          navigate({ to: "/home", replace: true });
        } else {
          toast.success(
            "Check your email to confirm your account, then sign in.",
          );
          setMode("signin");
        }
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-background px-4 py-10">
      <Link
        to="/"
        className="mb-4 inline-flex min-h-[44px] items-center text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
      >
        Back to CheckInDaily
      </Link>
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
              width={618}
              height={611}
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
            : mode === "signup"
              ? "Set up the administrative owner account."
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
            {mode === "signup" && (
              <div className="space-y-1.5">
                <Label htmlFor="name">Full name</Label>
                <Input
                  id="name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  maxLength={100}
                />
              </div>
            )}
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
                {mode === "signin" && (
                  <button
                    type="button"
                    onClick={() => setMode("forgot")}
                    className="text-[11px] text-muted-foreground underline-offset-2 hover:underline"
                  >
                    Forgot password?
                  </button>
                )}
              </div>
              <Input
                id="password"
                type="password"
                required
                minLength={6}
                autoComplete={
                  mode === "signin" ? "current-password" : "new-password"
                }
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
            <Button type="submit" className="w-full" disabled={busy}>
              {busy
                ? "Please wait…"
                : mode === "signin"
                  ? "Sign in"
                  : "Create account"}
            </Button>
          </form>
        )}

        {mode === "forgot" ? (
          <button
            type="button"
            onClick={() => setMode("signin")}
            className="mt-4 w-full text-center text-xs text-muted-foreground underline-offset-2 hover:underline"
          >
            Back to sign in
          </button>
        ) : signupOpen ? (
          <button
            type="button"
            onClick={() => setMode(mode === "signin" ? "signup" : "signin")}
            className="mt-4 w-full text-center text-xs text-muted-foreground underline-offset-2 hover:underline"
          >
            {mode === "signin"
              ? "First time here? Create the admin account"
              : "Already have an account? Sign in"}
          </button>
        ) : (
          <p className="mt-4 text-center text-xs text-muted-foreground">
            Accounts are created by your administrator. Check your email for an
            invitation.
          </p>
        )}
      </main>
      <div className="mt-4 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <span>New to CheckInDaily?</span>
        <Link
          to="/"
          hash="demo"
          className="inline-flex min-h-[44px] items-center font-medium text-foreground underline-offset-2 hover:underline"
        >
          Request a demo
        </Link>
      </div>
    </div>
  );
}
