import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Check, Copy, Download } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { LoadingState } from "@/components/ui/loading-state";
import { supabase } from "@/integrations/supabase/client";
import { meQuery } from "@/lib/data";
import { clearActivity } from "@/lib/idle";
import { endSessionIfIdle } from "@/lib/idle-session";
import { endEverySession, requiresTwoStep } from "@/lib/mfa";
import {
  featureNotReadyText,
  generateMfaBackupCodes,
  isFeatureNotReady,
  mfaBackupCodesRemaining,
  redeemMfaBackupCode,
} from "@/lib/mfa-recovery.functions";
import { plural } from "@/lib/format";
import { toUserMessage } from "@/lib/user-message";

// Two-step sign-in. Lives outside /_authenticated because that gate
// sends HR and Admin here until their session reaches aal2; a guard here instead
// sends anyone without a session back to /auth.
export const Route = createFileRoute("/mfa")({
  ssr: false,
  // `reset` marks a visit from the password reset page, which still needs a new password.
  validateSearch: (search: Record<string, unknown>): { reset?: boolean } =>
    search["reset"] ? { reset: true } : {},
  head: () => ({
    meta: [
      { title: "Two-step sign-in — CheckInDaily" },
      { name: "robots", content: "noindex,nofollow" },
    ],
  }),
  beforeLoad: async ({ context }) => {
    const me = await context.queryClient.ensureQueryData(meQuery);
    if (!me || (await endSessionIfIdle(me.userId)))
      throw redirect({ to: "/auth" });
    return { mustUseTwoStep: requiresTwoStep(me.roles) };
  },
  component: MfaPage,
});

type Stage =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "done" }
  | { kind: "challenge"; factorId: string }
  | { kind: "backup"; factorId: string }
  | {
      kind: "enrol";
      factorId: string;
      qrCode: string;
      secret: string;
    }
  | { kind: "codes"; codes: string[] }
  | { kind: "offer" };

type RemainingState =
  | { kind: "loading" }
  | { kind: "hidden" }
  | { kind: "error" }
  | { kind: "ready"; count: number };

const LOAD_FALLBACK = "Could not check two-step sign-in. Try again.";
const CODE_ERROR_ID = "mfa-code-error";
const BACKUP_HINT_ID = "backup-code-hint";
const BACKUP_ERROR_ID = "backup-code-error";
const LOST_APP_TEXT = "Ask your HR admin to reset your two-step sign-in.";

/** Text for the downloaded backup-codes file. Codes stay in the browser; nothing is logged. */
export function backupCodesFileText(codes: readonly string[]): string {
  return [
    "CheckInDaily backup codes for two-step sign-in",
    "",
    "Each code works once. Keep them somewhere safe.",
    "If you lose your authenticator app, sign in with your password and choose 'Use a backup code'.",
    "",
    ...codes,
    "",
  ].join("\n");
}

function MfaPage() {
  const { mustUseTwoStep } = Route.useRouteContext();
  const { reset } = Route.useSearch();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const makeBackupCodes = useServerFn(generateMfaBackupCodes);
  const redeemBackupCode = useServerFn(redeemMfaBackupCode);
  const backupCodesRemaining = useServerFn(mfaBackupCodesRemaining);
  const [stage, setStage] = useState<Stage>({ kind: "loading" });
  const [code, setCode] = useState("");
  const [codeError, setCodeError] = useState<string | null>(null);
  const [backupCode, setBackupCode] = useState("");
  const [backupError, setBackupError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [keyCopied, setKeyCopied] = useState(false);
  const [codesCopied, setCodesCopied] = useState(false);
  const [confirmRedeem, setConfirmRedeem] = useState(false);
  const [confirmNewCodes, setConfirmNewCodes] = useState(false);
  const [remaining, setRemaining] = useState<RemainingState>({
    kind: "loading",
  });
  const started = useRef(false);
  const codeInputRef = useRef<HTMLInputElement>(null);
  const backupInputRef = useRef<HTMLInputElement>(null);

  function goHome() {
    navigate({ to: "/home", replace: true });
  }

  // A visit from the password reset page still has a password to choose.
  function goOn() {
    if (!reset) return goHome();
    navigate({ to: "/set-password", hash: "type=recovery", replace: true });
  }

  async function startEnrolment() {
    setStage({ kind: "loading" });
    setCode("");
    setCodeError(null);
    // An abandoned set-up leaves an unverified factor behind, and Supabase refuses a
    // second one with the same name, so clear those first.
    const { data: factors, error: listError } =
      await supabase.auth.mfa.listFactors();
    if (listError) {
      setStage({
        kind: "error",
        message: toUserMessage(listError, LOAD_FALLBACK),
      });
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
      setStage({
        kind: "error",
        message: toUserMessage(
          error,
          "Could not start setting up two-step sign-in. Try again.",
        ),
      });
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
      setStage({
        kind: "error",
        message: toUserMessage(aalError, LOAD_FALLBACK),
      });
      return;
    }
    if (aal.currentLevel === "aal2") {
      // This page is also the "Two-step sign-in" entry in the Me menu, so an
      // already-passed sign-in gets a status page with backup codes, not a dead end.
      setStage({ kind: "done" });
      void loadRemaining();
      return;
    }
    const { data: factors, error: listError } =
      await supabase.auth.mfa.listFactors();
    if (listError) {
      setStage({
        kind: "error",
        message: toUserMessage(listError, LOAD_FALLBACK),
      });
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

  function focusAndSelect(input: HTMLInputElement | null) {
    // After the busy re-render, so the field is ready to take focus.
    requestAnimationFrame(() => {
      input?.focus();
      input?.select();
    });
  }

  async function onVerify(e: React.FormEvent) {
    e.preventDefault();
    if (stage.kind !== "challenge" && stage.kind !== "enrol") return;
    const enrolling = stage.kind === "enrol";
    setBusy(true);
    setCodeError(null);
    try {
      const { error } = await supabase.auth.mfa.challengeAndVerify({
        factorId: stage.factorId,
        code: code.trim(),
      });
      if (error) throw error;
      await queryClient.invalidateQueries({ queryKey: meQuery.queryKey });
      if (enrolling) {
        // The session is at aal2 now, so the server will make backup codes.
        try {
          const { codes } = await makeBackupCodes();
          toast.success("Two-step sign-in is on for your account.");
          setStage({ kind: "codes", codes });
          return;
        } catch (codesErr) {
          // Before migration 0146 there are no backup codes yet: skip quietly.
          if (!isFeatureNotReady(codesErr)) {
            toast.warning(
              "Two-step sign-in is on, but we could not make your backup codes. If you lose your phone, ask your HR admin to reset your two-step sign-in.",
            );
            goHome();
            return;
          }
        }
      }
      toast.success(
        enrolling
          ? "Two-step sign-in is on for your account."
          : "Code accepted.",
      );
      goOn();
    } catch (err) {
      // Keep the code, explain inline and put focus back to retype.
      const message = toUserMessage(
        err,
        "That code did not work. Try the newest code in your app.",
      );
      setCodeError(
        enrolling && /backup code/i.test(message)
          ? "That code is not correct. Enter the newest 6-digit code from your app."
          : message,
      );
      focusAndSelect(codeInputRef.current);
    } finally {
      setBusy(false);
    }
  }

  // A backup code removes the lost authenticator app. This browser is then signed
  // out; they sign in again and set up two-step sign-in on their new phone.
  // Spending a code can't be undone, so the form only opens the confirm dialog.
  function onRedeemSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!backupCode.trim()) {
      setBackupError("Enter a backup code.");
      focusAndSelect(backupInputRef.current);
      return;
    }
    setBackupError(null);
    setConfirmRedeem(true);
  }

  async function onRedeem() {
    try {
      await redeemBackupCode({ data: { code: backupCode } });
    } catch (err) {
      // Check the "not ready" marker first, so its prefix never reaches the screen.
      const message = isFeatureNotReady(err)
        ? `${featureNotReadyText(err)} ${LOST_APP_TEXT}`
        : toUserMessage(err, "Could not check your backup code. Try again.");
      setBackupError(message);
      // The dialog stays open and shows this plain message.
      throw new Error(message);
    }
    setBackupCode("");
    let othersEnded = false;
    try {
      // The lost phone is signed out too.
      othersEnded = await endEverySession(supabase.auth);
    } catch {
      // Reported below: the other devices may still be signed in.
    }
    clearActivity();
    queryClient.clear();
    if (!othersEnded) {
      toast.warning(
        "We could not sign out your other devices. After you sign in, use 'Sign out everywhere' from the menu.",
      );
    }
    toast.success(
      reset
        ? "Backup code accepted and your old authenticator app is removed. Choose 'Forgot password' again to set your new password."
        : mustUseTwoStep
          ? "Backup code accepted and your old authenticator app is removed. Sign in again, then set up two-step sign-in on your new phone."
          : "Backup code accepted and your old authenticator app is removed. Sign in again. To turn two-step sign-in back on, open Two-step sign-in from the menu.",
    );
    navigate({ to: "/auth", replace: true });
  }

  async function loadRemaining() {
    try {
      const { remaining } = await backupCodesRemaining();
      setRemaining({ kind: "ready", count: remaining });
    } catch (err) {
      // Before migration 0146: hide the backup-codes block instead of showing an error.
      setRemaining(
        isFeatureNotReady(err) ? { kind: "hidden" } : { kind: "error" },
      );
    }
  }

  async function onMakeNewCodes() {
    try {
      const { codes } = await makeBackupCodes();
      setCodesCopied(false);
      setStage({ kind: "codes", codes });
    } catch (err) {
      throw new Error(
        isFeatureNotReady(err)
          ? featureNotReadyText(err)
          : toUserMessage(err, "Could not make new backup codes. Try again."),
      );
    }
  }

  async function onSignOut() {
    await supabase.auth.signOut({ scope: "local" });
    queryClient.clear();
    navigate({ to: "/auth", replace: true });
  }

  async function copyText(text: string, onDone: () => void) {
    try {
      await navigator.clipboard.writeText(text);
      onDone();
    } catch {
      toast.error("Could not copy. Select the text and copy it yourself.");
    }
  }

  function downloadCodes(codes: readonly string[]) {
    const blob = new Blob([backupCodesFileText(codes)], {
      type: "text/plain;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "checkindaily-backup-codes.txt";
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const codeForm = (
    <form onSubmit={onVerify} className="mt-4 space-y-3">
      <div className="space-y-1.5">
        <Label htmlFor="mfa-code">
          6-digit code from your authenticator app
        </Label>
        <Input
          id="mfa-code"
          ref={codeInputRef}
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]{6}"
          maxLength={6}
          required
          autoFocus
          value={code}
          aria-invalid={codeError ? true : undefined}
          aria-describedby={codeError ? CODE_ERROR_ID : undefined}
          onChange={(e) => {
            setCode(e.target.value.replace(/\D/g, ""));
            setCodeError(null);
          }}
        />
        <FieldError id={CODE_ERROR_ID}>{codeError}</FieldError>
      </div>
      <Button
        type="submit"
        className="w-full"
        loading={busy}
        disabled={code.length !== 6}
      >
        Continue
      </Button>
    </form>
  );

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-background px-4 py-10">
      <main className="w-full max-w-sm surface p-6 text-card-foreground">
        <h1 className="text-base font-semibold tracking-tight">
          Two-step sign-in
        </h1>

        {stage.kind === "loading" && (
          <LoadingState className="py-6" message="Loading…" />
        )}

        {stage.kind === "error" && (
          <div className="mt-3 space-y-3">
            <p className="text-sm text-destructive-text" role="alert">
              {stage.message}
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
              Two-step sign-in is on for your account, and this sign-in has
              passed it.
            </p>
            {remaining.kind === "loading" && (
              <LoadingState
                className="justify-start py-2"
                message="Checking your backup codes…"
              />
            )}
            {remaining.kind === "error" && (
              <p className="text-sm text-muted-foreground">
                Could not check your backup codes right now.
              </p>
            )}
            {remaining.kind === "ready" && (
              <div className="space-y-3 rounded-md border p-3 text-sm">
                <p
                  className={
                    remaining.count <= 2
                      ? "text-warning-text"
                      : "text-foreground"
                  }
                >
                  {remaining.count === 0
                    ? "You have no unused backup codes. Make new ones so you can get back in if you lose your phone."
                    : `You have ${plural(remaining.count, "unused backup code")}.`}
                </p>
                <Button
                  variant="outline"
                  className="w-full"
                  onClick={() => setConfirmNewCodes(true)}
                >
                  Make new backup codes
                </Button>
              </div>
            )}
            <Button className="w-full" onClick={goHome}>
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
            <div className="mt-6 space-y-3 border-t pt-4 text-sm text-muted-foreground">
              <p>
                Lost your authenticator app? {LOST_APP_TEXT} Or use one of the
                backup codes you saved when you set it up.
              </p>
              <Button
                variant="outline"
                className="w-full"
                onClick={() => {
                  setBackupError(null);
                  setStage({ kind: "backup", factorId: stage.factorId });
                }}
              >
                Use a backup code
              </Button>
            </div>
          </>
        )}

        {stage.kind === "backup" && (
          <form onSubmit={onRedeemSubmit} className="mt-3 space-y-3">
            <p className="text-sm text-muted-foreground">
              Enter one of your backup codes. This removes your old
              authenticator app and signs you out, so you can sign in again and
              set it up on your new phone.
            </p>
            <div className="space-y-1.5">
              <Label htmlFor="backup-code">Backup code</Label>
              <Input
                id="backup-code"
                ref={backupInputRef}
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                autoFocus
                value={backupCode}
                aria-invalid={backupError ? true : undefined}
                aria-describedby={
                  backupError
                    ? `${BACKUP_HINT_ID} ${BACKUP_ERROR_ID}`
                    : BACKUP_HINT_ID
                }
                onChange={(e) => {
                  setBackupCode(e.target.value);
                  setBackupError(null);
                }}
              />
              <p id={BACKUP_HINT_ID} className="text-xs text-muted-foreground">
                It looks like ABCD-EFGH-JKLM. Each code works once.
              </p>
              <FieldError id={BACKUP_ERROR_ID}>{backupError}</FieldError>
            </div>
            <Button type="submit" className="w-full">
              Use backup code
            </Button>
            <Button
              type="button"
              variant="outline"
              className="w-full"
              onClick={() => {
                setBackupCode("");
                setBackupError(null);
                setStage({ kind: "challenge", factorId: stage.factorId });
              }}
            >
              Use my authenticator app instead
            </Button>
            <p className="text-sm text-muted-foreground">
              No backup codes? {LOST_APP_TEXT}
            </p>
          </form>
        )}

        <ConfirmDialog
          open={confirmRedeem}
          onOpenChange={setConfirmRedeem}
          title="Remove your old authenticator app?"
          description="Using this backup code removes your authenticator app from your account and signs you out on every device (others within about an hour). Then sign in again and set up two-step sign-in on your new phone."
          irreversible
          confirmLabel="Use backup code"
          onConfirm={onRedeem}
        />

        <ConfirmDialog
          open={confirmNewCodes}
          onOpenChange={setConfirmNewCodes}
          title="Make new backup codes?"
          description="Your current backup codes will stop working. You'll see 10 new codes once, so have somewhere ready to save them."
          irreversible
          confirmLabel="Make new codes"
          onConfirm={onMakeNewCodes}
        />

        {stage.kind === "enrol" && (
          <>
            <p className="mt-3 text-sm text-muted-foreground">
              {mustUseTwoStep
                ? "HR and Admin accounts need two-step sign-in. "
                : ""}
              Scan this code with an authenticator app (Google Authenticator,
              Microsoft Authenticator or similar), then enter the 6-digit code
              it shows.
            </p>
            {/* White behind the QR code in both themes, so phone cameras can read it. */}
            <img
              src={stage.qrCode}
              alt="QR code to add CheckInDaily to your authenticator app"
              className="mx-auto mt-4 size-44 rounded bg-white p-2"
            />
            <p className="mt-3 text-xs text-muted-foreground">
              Can't scan, or setting up on this phone? Add this key to the app
              instead:
            </p>
            <div className="mt-1 flex items-center gap-2">
              <p
                id="mfa-setup-key"
                className="min-w-0 flex-1 break-all rounded bg-muted px-2 py-1 font-mono text-xs select-all"
              >
                {stage.secret}
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                aria-describedby="mfa-setup-key"
                onClick={() =>
                  void copyText(stage.secret, () => setKeyCopied(true))
                }
              >
                {keyCopied ? (
                  <Check aria-hidden="true" />
                ) : (
                  <Copy aria-hidden="true" />
                )}
                {keyCopied ? "Copied" : "Copy key"}
              </Button>
            </div>
            <p role="status" className="sr-only">
              {keyCopied ? "Key copied" : ""}
            </p>
            {codeForm}
          </>
        )}

        {stage.kind === "codes" && (
          <div className="mt-3 space-y-3">
            <p className="text-sm text-muted-foreground">
              Two-step sign-in is on. Save these 10 backup codes somewhere safe,
              such as a password manager or a printed page. If you lose your
              phone, one code lets you back in. Each code works once.
            </p>
            <p className="text-sm font-medium text-foreground">
              You won't see these codes again.
            </p>
            <ol
              aria-label="Backup codes"
              className="grid grid-cols-2 gap-x-4 gap-y-1 rounded bg-muted p-3 font-mono text-sm select-all"
            >
              {stage.codes.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ol>
            <div className="grid grid-cols-2 gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() =>
                  void copyText(stage.codes.join("\n"), () =>
                    setCodesCopied(true),
                  )
                }
              >
                {codesCopied ? (
                  <Check aria-hidden="true" />
                ) : (
                  <Copy aria-hidden="true" />
                )}
                {codesCopied ? "Copied" : "Copy codes"}
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => downloadCodes(stage.codes)}
              >
                <Download aria-hidden="true" />
                Download codes
              </Button>
            </div>
            <p role="status" className="sr-only">
              {codesCopied ? "Backup codes copied" : ""}
            </p>
            <Button className="w-full" onClick={goHome}>
              I've saved these
            </Button>
          </div>
        )}

        {stage.kind === "offer" && (
          <div className="mt-3 space-y-3">
            <p className="text-sm text-muted-foreground">
              Add a code from an authenticator app to your sign-in. It is
              optional for your account.
            </p>
            <Button className="w-full" onClick={() => void startEnrolment()}>
              Set up two-step sign-in
            </Button>
            <Button variant="outline" className="w-full" onClick={goHome}>
              Not now
            </Button>
          </div>
        )}

        {stage.kind !== "codes" && (
          <div className="mt-6 flex justify-center border-t pt-2">
            <Button
              type="button"
              variant="ghost"
              className="text-muted-foreground"
              onClick={onSignOut}
            >
              Sign out
            </Button>
          </div>
        )}
      </main>
    </div>
  );
}
