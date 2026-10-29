import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { companyProfileQuery } from "@/lib/data";

import logoMark from "@/assets/logo-mark-cropped.png";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import { validatePasswordComplexity } from "@/lib/security";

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

function SetPasswordPage() {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [logoFailed, setLogoFailed] = useState(false);
  const navigate = useNavigate();
  const { data: profile } = useQuery(companyProfileQuery);

  useEffect(() => {
    let active = true;
    supabase.auth.getSession().then(({ data }) => {
      if (active) setReady(!!data.session);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      if (session) setReady(true);
    });
    return () => {
      active = false;
      sub.subscription.unsubscribe();
    };
  }, []);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const validation = validatePasswordComplexity(password);
      if (!validation.valid) {
        throw new Error(validation.error);
      }

      const { error } = await supabase.auth.updateUser({ password });
      if (error) throw error;
      // F27: this result was previously ignored; a failed mark_first_login
      // call vanished silently. It's non-fatal to the password change
      // itself (which already succeeded), so surface it rather than block.
      const { error: markError } = await supabase.rpc("mark_first_login");
      if (markError) {
        console.error("mark_first_login failed:", markError.message);
      }
      toast.success("Password set. Welcome!");
      navigate({
        to: "/mark",
        replace: true,
        search: { month: undefined, employeeId: undefined },
      });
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
            Set your password
          </h1>
        </div>
        <p className="mt-1.5 text-xs text-muted-foreground">
          {ready
            ? "Create a secure password to complete setting up your account."
            : "Please open this page from the invitation link delivered to your email."}
        </p>

        <form onSubmit={onSubmit} className="mt-5 space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="new-password">New password</Label>
            <Input
              id="new-password"
              type="password"
              required
              minLength={8}
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
          <Button type="submit" className="w-full" disabled={busy || !ready}>
            {busy ? "Please wait…" : "Save password"}
          </Button>
        </form>
      </main>
    </div>
  );
}
