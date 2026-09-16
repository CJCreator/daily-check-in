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
    return {
      subject: "Set up your Attendance account",
      body: [
        `Hi ${vars.name},`,
        "",
        "An account has been created for you in Attendance.",
        "Use the invitation link in this email to choose your password and sign in.",
        "",
        vars.appUrl,
      ].join("\n"),
    };
  }

  return {
    subject: (vars.subject ?? "").trim() || "A message from your HR team",
    body: [`Hi ${vars.name},`, "", (vars.body ?? "").trim(), "", vars.appUrl].join("\n"),
  };
}
