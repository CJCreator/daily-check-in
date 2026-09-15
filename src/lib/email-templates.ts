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
    label: "Welcome — set up your account",
    description:
      "Sends the first-login invitation again so the person can choose a password. Only for accounts still pending first login.",
    freeText: false,
  },
  announcement: {
    label: "General announcement",
    description: "Your own subject and message, sent to the people you pick.",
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
