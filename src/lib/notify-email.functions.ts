import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { renderEmail, type EmailTemplateKey } from "@/lib/email-templates";

type SendInput = {
  employeeIds: string[];
  template: EmailTemplateKey;
  subject: string;
  body: string;
  redirectTo: string;
};

export const sendNotificationEmails = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: SendInput): SendInput => {
    const employeeIds = Array.isArray(input?.employeeIds) ? input.employeeIds.map(String) : [];
    if (!employeeIds.length) throw new Error("Pick at least one person.");
    if (employeeIds.length > 200) throw new Error("Send to at most 200 people at a time.");
    const template = input?.template === "announcement" ? "announcement" : "welcome";
    if (template === "announcement" && !String(input?.body ?? "").trim()) {
      throw new Error("Write a message first.");
    }
    if (!/^https?:\/\//.test(String(input?.redirectTo ?? ""))) throw new Error("Invalid link.");
    return {
      employeeIds,
      template,
      subject: String(input?.subject ?? "").slice(0, 200),
      body: String(input?.body ?? "").slice(0, 4000),
      redirectTo: String(input.redirectTo),
    };
  })
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { loadScope } = await import("@/lib/onboarding.server");
    const scope = await loadScope(supabase, userId);

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { data: people, error } = await supabaseAdmin
      .from("employees")
      .select("id, name, email, team_id, status")
      .in("id", data.employeeIds);
    if (error) throw new Error(error.message);

    const sent: string[] = [];
    const skipped: { name: string; reason: string }[] = [];

    for (const person of (people ?? []) as any[]) {
      if (!scope.isHr && !scope.managedTeamIds.includes(person.team_id)) {
        skipped.push({ name: person.name, reason: "outside the teams you manage" });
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
        const invite = await supabaseAdmin.auth.admin.inviteUserByEmail(person.email, {
          data: { name: person.name },
          redirectTo: data.redirectTo,
        });
        failure = invite.error?.message ?? null;
      } else {
        // Free-text mail needs a verified sender domain for this project.
        failure = "Announcement emails need a verified sender domain for this app.";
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
