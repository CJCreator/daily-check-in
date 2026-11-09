import { createFileRoute } from "@tanstack/react-router";

import { cronRoute } from "@/lib/cron-job.server";

/**
 * Weekly data-retention report. Always a dry run: it counts what is past its retention period,
 * stores the counts in retention_runs and notifies the admins. A purge only ever runs when an
 * admin confirms it on the Data Retention screen after viewing a fresh dry run.
 */
export const Route = createFileRoute("/api/public/cron/retention")({
  server: {
    handlers: {
      POST: cronRoute({
        name: "retention",
        heartbeat: true,
        handler: async (supabaseAdmin) => {
          const { runScheduledRetentionReport } =
            await import("@/lib/retention.server");
          const result = await runScheduledRetentionReport(supabaseAdmin);
          const total = Object.values(result.counts).reduce(
            (sum, n) => sum + n,
            0,
          );
          return {
            itemsProcessed: total,
            body: {
              mode: result.mode,
              runId: result.runId,
              counts: result.counts,
            },
          };
        },
      }),
    },
  },
});
