import { createFileRoute } from "@tanstack/react-router";

import { cronRoute } from "@/lib/cron-job.server";

/** Scheduled sweep so stage timeouts advance even when nobody opens the app. */
export const Route = createFileRoute("/api/public/cron/approval-timeouts")({
  server: {
    handlers: {
      POST: cronRoute({
        name: "approval_timeouts",
        heartbeat: true,
        completedAtKey: "finishedAt",
        hrFailureAlert: {
          entityId: "cron_approval_timeouts",
          label: "approval timeout",
        },
        handler: async (supabaseAdmin) => {
          const { sweepApprovalTimeouts, remindWaitingCancellations } =
            await import("@/lib/chain-flow.server");
          // Both always run: a failure in one must not stop the other, and is still raised.
          const [sweep, reminders] = await Promise.allSettled([
            sweepApprovalTimeouts(supabaseAdmin),
            remindWaitingCancellations(supabaseAdmin),
          ]);
          if (sweep.status === "rejected") throw sweep.reason;
          if (reminders.status === "rejected") throw reminders.reason;
          const advanced = sweep.value;
          return { itemsProcessed: advanced, body: { advanced } };
        },
      }),
    },
  },
});
