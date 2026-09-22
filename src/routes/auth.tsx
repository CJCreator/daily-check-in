import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { signupOpenQuery } from "@/lib/data";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";

import { validatePasswordComplexity } from "@/lib/security";

export const Route = createFileRoute("/auth")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Sign in — Attendance Tracker" },
      {
        name: "description",
        content: "Sign in to mark your attendance or review team reports.",
      },
      { property: "og:title", content: "Sign in — Attendance Tracker" },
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
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  const { data: signupOpen = false } = useQuery(signupOpenQuery);

  useEffect(() => {
    if (!signupOpen && mode === "signup") setMode("signin");
  }, [signupOpen, mode]);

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
        navigate({ to: "/mark", replace: true });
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
          navigate({ to: "/mark", replace: true });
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
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="w-full max-w-sm rounded-md border bg-card p-6 text-card-foreground">
        <div className="flex items-center gap-2">
          <span className="flex size-6 items-center justify-center rounded bg-primary text-xs font-bold text-primary-foreground select-none">
            AP
          </span>
          <h1 className="text-base font-semibold tracking-tight text-foreground">
            Attendance &amp; Payroll
          </h1>
        </div>
        <p className="mt-1.5 text-xs text-muted-foreground">
          {mode === "signin"
            ? "Sign in to record attendance or review payroll."
            : "Set up the administrative owner account."}
        </p>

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
            <Label htmlFor="password">Password</Label>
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

        {signupOpen ? (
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
      </div>
    </div>
  );
}
