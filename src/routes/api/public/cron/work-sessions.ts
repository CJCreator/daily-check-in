import { createFileRoute } from "@tanstack/react-router";

import { cronRoute } from "@/lib/cron-job.server";

/** Hourly sweep: login/logout reminders and automatic logout at standard shift end. */
export const Route = createFileRoute("/api/public/cron/work-sessions")({
  server: {
    handlers: {
      POST: cronRoute({
        name: "work_sessions",
        heartbeat: true,
        handler: async (supabaseAdmin) => {
          const { sweepWorkSessions } = await import("@/lib/worktime.server");
          const summary = await sweepWorkSessions(supabaseAdmin);

          return {
            itemsProcessed:
              summary.checkinReminders +
              summary.checkoutReminders +
              summary.autoCheckouts,
            body: { ...summary },
          };
        },
      }),
    },
  },
});
