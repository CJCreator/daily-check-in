import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { renderEmail, type EmailTemplateKey } from "@/lib/email-templates";
import { isTransientAuthError, retryTransient } from "@/lib/retry";
import { sanitizeRedirectUrl } from "@/lib/security";
import { dbError } from "@/lib/user-message";

type SendInput = {
  employeeIds: string[];
  template: EmailTemplateKey;
  subject: string;
  body: string;
  redirectTo: string;
};

/**
 * Input validator for sendNotificationEmails. Exported so unit tests can
 * exercise it directly (createServerFn instances cannot be invoked outside
 * a request).
 *
 * SRV-16: redirectTo is the invite redirect AND the base of the e-mail link,
 * so it goes through sanitizeRedirectUrl, the same guard the other invite
 * paths (employee, onboarding, bulk onboarding) use. That restricts it to
 * the app origin and to /set-password or /auth.
 */
export function validateSendNotificationInput(input: SendInput): SendInput {
  const employeeIds = Array.isArray(input?.employeeIds)
    ? input.employeeIds.map(String)
    : [];
  if (!employeeIds.length) throw new Error("Pick at least one person.");
  if (employeeIds.length > 200)
    throw new Error("Send to at most 200 people at a time.");
  const template =
    input?.template === "announcement" ? "announcement" : "welcome";
  if (template === "announcement" && !String(input?.body ?? "").trim()) {
    throw new Error("Write a message first.");
  }
  if (!/^https?:\/\//.test(String(input?.redirectTo ?? "")))
    throw new Error("Invalid link.");
  return {
    employeeIds,
    template,
    subject: String(input?.subject ?? "").slice(0, 200),
    body: String(input?.body ?? "").slice(0, 4000),
    redirectTo: sanitizeNotifyRedirect(String(input.redirectTo)),
  };
}

/** Messages from sanitizeRedirectUrl that reveal deployment configuration. */
const APP_URL_CONFIG_ERRORS = [
  "APP_URL must be configured to validate redirect destinations.",
  "Cannot validate redirect URL without APP_URL or host.",
];

/**
 * Runs sanitizeRedirectUrl for a signed-in caller. The APP_URL-missing
 * messages name server configuration, so they are replaced with a generic
 * message. Other validation messages (origin and path checks) pass through.
 */
function sanitizeNotifyRedirect(redirectTo: string): string {
  try {
    return sanitizeRedirectUrl(redirectTo);
  } catch (err) {
    const message = err instanceof Error ? err.message : "";
    if (APP_URL_CONFIG_ERRORS.includes(message)) {
      throw new Error("Invalid redirect destination.");
    }
    throw err;
  }
}

export const sendNotificationEmails = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(validateSendNotificationInput)
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { loadScope } = await import("@/lib/onboarding.server");
    const scope = await loadScope(supabase, userId);

    if (data.template === "announcement" && !scope.isHr) {
      throw new Error(
        "Only HR administrators can broadcast company announcements.",
      );
    }

    const { supabaseAdmin } =
      await import("@/integrations/supabase/client.server");

    const { data: people, error } = await supabaseAdmin
      .from("employees")
      .select("id, name, email, team_id, status, user_id")
      .in("id", data.employeeIds);
    if (error) throw dbError(error, "Could not load employee details.");

    const sent: string[] = [];
    const skipped: { name: string; reason: string }[] = [];

    // F13: Send exactly one Zoho Cliq webhook message per announcement broadcast
    if (data.template === "announcement") {
      const { sendZohoCliqNotification } = await import("@/lib/notify.server");
      try {
        await sendZohoCliqNotification(
          `📢 Company Announcement:\n*${data.subject}*\n${data.body}`,
          "Company Announcement",
          supabaseAdmin,
        );
      } catch (cliqErr) {
        console.error("Zoho Cliq announcement webhook failure:", cliqErr);
        try {
          const { error: auditWriteErr } = await supabaseAdmin
            .from("audit_logs")
            .insert({
              action: "zoho_cliq_webhook_failed",
              actor_user_id: userId,
              entity_type: "zoho_cliq_webhook",
              metadata: {
                error:
                  cliqErr instanceof Error ? cliqErr.message : String(cliqErr),
                template: data.template,
                event: "announcement",
              },
            });
          if (auditWriteErr)
            throw dbError(
              auditWriteErr,
              "Could not record Zoho Cliq webhook failure.",
            );
        } catch (auditErr) {
          console.error(
            "Failed to record Zoho Cliq webhook failure to audit_logs:",
            auditErr,
          );
        }
      }
    }

    for (const person of people ?? []) {
      if (
        !scope.isHr &&
        (person.team_id === null ||
          !scope.managedTeamIds.includes(person.team_id))
      ) {
        skipped.push({
          name: person.name,
          reason: "outside the teams you manage",
        });
        continue;
      }

      const rendered = renderEmail(data.template, {
        name: person.name,
        subject: data.subject,
        body: data.body,
        appUrl: data.redirectTo.replace(/\/set-password$/, ""),
      });

      let failure: string | null = null;

      if (data.template === "welcome") {
        if (person.status !== "pending") {
          skipped.push({ name: person.name, reason: "already signed in" });
          continue;
        }
        // The mail provider behind Auth fails briefly now and then; retry those, not a rejected address.
        const invite = await retryTransient(
          () =>
            supabaseAdmin.auth.admin.inviteUserByEmail(person.email, {
              data: { name: person.name },
              redirectTo: data.redirectTo,
            }),
          { isTransient: isTransientAuthError },
        );
        failure = invite.error?.message ?? null;
      } else {
        // F13: Honest per-recipient delivery reporting:
        // If employee has no user_id account, mark not delivered and skip
        if (!person.user_id) {
          skipped.push({
            name: person.name,
            reason: "no active user account (not delivered)",
          });
          await supabaseAdmin.from("notification_emails_sent").insert({
            employee_id: person.id,
            template: data.template,
            subject: rendered.subject,
            status: "failed",
            error: "no active user account",
            sent_by: userId,
          });
          continue;
        }

        const { error: notifError } = await supabaseAdmin
          .from("notifications")
          .insert({
            user_id: person.user_id,
            type: "announcement",
            message: `${data.subject}: ${data.body}`,
          });
        if (notifError) failure = notifError.message;
      }

      await supabaseAdmin.from("notification_emails_sent").insert({
        employee_id: person.id,
        template: data.template,
        subject: rendered.subject,
        status: failure ? "failed" : "sent",
        error: failure,
        sent_by: userId,
      });

      if (failure) skipped.push({ name: person.name, reason: failure });
      else sent.push(person.name);
    }

    return { sent, skipped };
  });
