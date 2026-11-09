import { createFileRoute } from "@tanstack/react-router";

import { cronRoute } from "@/lib/cron-job.server";
import { getTodayInIst } from "@/lib/timezone";

/**
 * Daily onboarding reminders (WP 6.5): probation review reminders to the reporting manager (else
 * team lead, else HR) and HR before and on the end date, and a reminder to whoever owns an overdue
 * onboarding task.
 */
export const Route = createFileRoute("/api/public/cron/probation-review")({
  server: {
    handlers: {
      POST: cronRoute({
        name: "probation_review",
        heartbeat: true,
        handler: async (supabaseAdmin) => {
          const { sendProbationReviewReminders, sendOverdueTaskReminders } =
            await import("@/lib/onboarding-checklist.server");
          const today = getTodayInIst();
          const probation = await sendProbationReviewReminders(
            supabaseAdmin,
            today,
          );
          const overdue = await sendOverdueTaskReminders(supabaseAdmin, today);
          return {
            itemsProcessed: probation.reminders + overdue.tasks,
            body: {
              probationReminders: probation.reminders,
              probationPeople: probation.people,
              overdueTasks: overdue.tasks,
              overdueRecipients: overdue.recipients,
            },
          };
        },
      }),
    },
  },
});
