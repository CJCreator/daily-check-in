/** One place where admin-triggered notification emails are described and rendered. */

export type EmailTemplateKey = "welcome" | "announcement";

export type EmailVars = {
  name: string;
  subject?: string;
  body?: string;
  appUrl: string;
};

export const EMAIL_TEMPLATES: Record<
  EmailTemplateKey,
  { label: string; description: string; freeText: boolean }
> = {
  welcome: {
    label: "Account Setup Invitation",
    description:
      "Sends the official platform setup invitation email to the employee's inbox so they can set a password and activate their profile. Applies only to accounts pending first login.",
    freeText: false,
  },
  announcement: {
    label: "General Announcement (In-App & Webhook)",
    description:
      "Broadcasts your subject and message directly as in-app notifications to selected employees and posts to the team webhook channel.",
    freeText: true,
  },
};

export function renderEmail(
  template: EmailTemplateKey,
  vars: EmailVars,
): { subject: string; body: string } {
  if (template === "welcome") {
    // The invitation itself is sent by the platform's own sign-in mail, which
    // carries the secure set-password link. This text is only what we record
    // in the send log so HR can see what went out and to whom.
    return {
      subject: "Account setup invitation sent",
      body: `Invitation to set up an Attendance account sent to ${vars.name} (${vars.appUrl}).`,
    };
  }

  return {
    subject: (vars.subject ?? "").trim() || "A message from your HR team",
    body: [
      `Hi ${vars.name},`,
      "",
      (vars.body ?? "").trim(),
      "",
      vars.appUrl,
    ].join("\n"),
  };
}
