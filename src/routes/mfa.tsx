import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import { meQuery } from "@/lib/data";
import { requiresTwoStep } from "@/lib/mfa";

// Two-Step Sign-In (CONTEXT.md). Lives outside /_authenticated because that gate
// sends HR and Admin here until their session reaches aal2; a guard here instead
// sends anyone without a session back to /auth.
export const Route = createFileRoute("/mfa")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Two-Step Sign-In — CheckInDaily" },
      { name: "robots", content: "noindex,nofollow" },
    ],
  }),
  beforeLoad: async ({ context }) => {
    const me = await context.queryClient.ensureQueryData(meQuery);
    if (!me) throw redirect({ to: "/auth" });
    return { mustUseTwoStep: requiresTwoStep(me.roles) };
  },
  component: MfaPage,
});

type Stage =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "done" }
  | { kind: "challenge"; factorId: string }
  | {
      kind: "enrol";
      factorId: string;
      qrCode: string;
      secret: string;
    }
  | { kind: "offer" };

function MfaPage() {
  const { mustUseTwoStep } = Route.useRouteContext();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [stage, setStage] = useState<Stage>({ kind: "loading" });
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const started = useRef(false);

  async function startEnrolment() {
    setStage({ kind: "loading" });
    // An abandoned set-up leaves an unverified factor behind, and Supabase refuses a
    // second one with the same name, so clear those first.
    const { data: factors, error: listError } =
      await supabase.auth.mfa.listFactors();
    if (listError) {
      setStage({ kind: "error", message: listError.message });
      return;
    }
    for (const f of factors.all) {
      if (f.status === "unverified") {
        await supabase.auth.mfa.unenroll({ factorId: f.id });
      }
    }
    const { data, error } = await supabase.auth.mfa.enroll({
      factorType: "totp",
      friendlyName: "Authenticator app",
    });
    if (error) {
      setStage({ kind: "error", message: error.message });
      return;
    }
    setStage({
      kind: "enrol",
      factorId: data.id,
      qrCode: data.totp.qr_code,
      secret: data.totp.secret,
    });
  }

  async function load() {
    const { data: aal, error: aalError } =
      await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    if (aalError) {
      setStage({ kind: "error", message: aalError.message });
      return;
    }
    if (aal.currentLevel === "aal2") {
      setStage({ kind: "done" });
      return;
    }
    const { data: factors, error: listError } =
      await supabase.auth.mfa.listFactors();
    if (listError) {
      setStage({ kind: "error", message: listError.message });
      return;
    }
    const verified = factors.totp.find((f) => f.status === "verified");
    if (verified) {
      setStage({ kind: "challenge", factorId: verified.id });
      return;
    }
    if (mustUseTwoStep) {
      await startEnrolment();
    } else {
      setStage({ kind: "offer" });
    }
  }

  useEffect(() => {
    // Strict Mode runs effects twice in development; enrol only once.
    if (started.current) return;
    started.current = true;
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function onVerify(e: React.FormEvent) {
    e.preventDefault();
    if (stage.kind !== "challenge" && stage.kind !== "enrol") return;
    setBusy(true);
    try {
      const { error } = await supabase.auth.mfa.challengeAndVerify({
        factorId: stage.factorId,
        code: code.trim(),
      });
      if (error) throw error;
      toast.success(
        stage.kind === "enrol"
          ? "Two-Step Sign-In is on for your account."
          : "Code accepted.",
      );
      await queryClient.invalidateQueries({ queryKey: meQuery.queryKey });
      navigate({ to: "/home", replace: true });
    } catch (err) {
      setCode("");
      toast.error(
        err instanceof Error
          ? `That code did not work: ${err.message}`
          : "That code did not work. Try the newest code in your app.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function onSignOut() {
    await supabase.auth.signOut();
    queryClient.clear();
    navigate({ to: "/auth", replace: true });
  }

  const codeForm = (
    <form onSubmit={onVerify} className="mt-4 space-y-3">
      <div className="space-y-1.5">
        <Label htmlFor="mfa-code">
          6-digit code from your authenticator app
        </Label>
        <Input
          id="mfa-code"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]{6}"
          maxLength={6}
          required
          autoFocus
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
        />
      </div>
      <Button
        type="submit"
        className="w-full"
        disabled={busy || code.length !== 6}
      >
        {busy ? "Checking…" : "Continue"}
      </Button>
    </form>
  );

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-background px-4 py-10">
      <main className="w-full max-w-sm rounded-md border bg-card p-6 text-card-foreground">
        <h1 className="text-base font-semibold tracking-tight">
          Two-Step Sign-In
        </h1>

        {stage.kind === "loading" && (
          <p className="mt-3 text-sm text-muted-foreground">Loading…</p>
        )}

        {stage.kind === "error" && (
          <div className="mt-3 space-y-3">
            <p className="text-sm text-destructive" role="alert">
              Could not check Two-Step Sign-In: {stage.message}
            </p>
            <Button
              variant="outline"
              className="w-full"
              onClick={() => {
                setStage({ kind: "loading" });
                void load();
              }}
            >
              Try again
            </Button>
          </div>
        )}

        {stage.kind === "done" && (
          <div className="mt-3 space-y-3">
            <p className="text-sm text-muted-foreground">
              Two-Step Sign-In is on and this sign-in has passed it.
            </p>
            <Button
              className="w-full"
              onClick={() => navigate({ to: "/home", replace: true })}
            >
              Go to home
            </Button>
          </div>
        )}

        {stage.kind === "challenge" && (
          <>
            <p className="mt-3 text-sm text-muted-foreground">
              Open your authenticator app and enter the code it shows for
              CheckInDaily.
            </p>
            {codeForm}
          </>
        )}

        {stage.kind === "enrol" && (
          <>
            <p className="mt-3 text-sm text-muted-foreground">
              {mustUseTwoStep
                ? "HR and Admin accounts need Two-Step Sign-In. "
                : ""}
              Scan this code with an authenticator app (Google Authenticator,
              Microsoft Authenticator or similar), then enter the 6-digit code
              it shows.
            </p>
            <img
              src={stage.qrCode}
              alt="QR code to add CheckInDaily to your authenticator app"
              className="mx-auto mt-4 size-44 rounded bg-white p-2"
            />
            <p className="mt-3 text-xs text-muted-foreground">
              Can't scan? Type this key into the app instead:
            </p>
            <p className="mt-1 break-all rounded bg-muted px-2 py-1 font-mono text-xs select-all">
              {stage.secret}
            </p>
            {codeForm}
          </>
        )}

        {stage.kind === "offer" && (
          <div className="mt-3 space-y-3">
            <p className="text-sm text-muted-foreground">
              Add a code from an authenticator app to your sign-in. It is
              optional for your account.
            </p>
            <Button className="w-full" onClick={() => void startEnrolment()}>
              Set up Two-Step Sign-In
            </Button>
            <Button
              variant="outline"
              className="w-full"
              onClick={() => navigate({ to: "/home", replace: true })}
            >
              Not now
            </Button>
          </div>
        )}

        <div className="mt-6 border-t pt-4 text-sm text-muted-foreground">
          Lost your authenticator app? Ask another HR admin or the account owner
          to reset it (see the admin recovery runbook).{" "}
          <button
            type="button"
            className="underline underline-offset-2"
            onClick={onSignOut}
          >
            Sign out
          </button>
        </div>
      </main>
    </div>
  );
}
