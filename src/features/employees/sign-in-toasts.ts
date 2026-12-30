import { toast } from "sonner";

import { sendSignInLink } from "@/lib/employee.functions";
import { toastError } from "@/lib/friendly-error";

type SignIn = {
  link: "invite" | "reset" | "failed" | "none";
  signedOut: boolean;
};

/** Says what happened to someone's sign-in. A failure stays on screen until HR tries again. */
export function announceSignIn(
  signIn: SignIn | null | undefined,
  employeeId: string,
) {
  if (!signIn || signIn.link === "none") return;
  const resend = {
    label: "Try again",
    onClick: () => {
      void sendSignInLink({
        data: {
          employeeId,
          redirect_to: `${window.location.origin}/set-password`,
        },
      }).then(
        (result) => announceSignIn(result, employeeId),
        (e) => {
          toastError(e, "Could not send the link");
          announceSignIn({ link: "failed", signedOut: true }, employeeId);
        },
      );
    },
  };
  if (signIn.link === "failed" || !signIn.signedOut) {
    toast.warning(
      signIn.link === "failed"
        ? "The sign-in email was changed, but the email with the link couldn't be sent."
        : "The link was sent, but their old sign-in could not be ended.",
      { duration: Infinity, action: resend },
    );
    return;
  }
  toast.info(
    signIn.link === "invite"
      ? "They were signed out, and a new invitation went to the new email."
      : "They were signed out, and a link to set a new password was emailed to them.",
  );
}
