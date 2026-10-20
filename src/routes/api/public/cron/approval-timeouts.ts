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
          const { sweepApprovalTimeouts } =
            await import("@/lib/chain-flow.server");
          const advanced = await sweepApprovalTimeouts(supabaseAdmin);
          return { itemsProcessed: advanced, body: { advanced } };
        },
      }),
    },
  },
});
