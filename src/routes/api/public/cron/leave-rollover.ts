import { createFileRoute } from "@tanstack/react-router";

import { cronRoute } from "@/lib/cron-job.server";

/**
 * Annual leave balance rollover sweep.
 * Carries forward unused Casual Leave (up to max_cl_carry_forward, default 3 days)
 * for all active employees into the new calendar year.
 */
export const Route = createFileRoute("/api/public/cron/leave-rollover")({
  server: {
    handlers: {
      POST: cronRoute({
        name: "leave_rollover",
        heartbeat: true,
        handler: async (supabaseAdmin) => {
          const { rolloverAnnualBalances } =
            await import("@/lib/leave-balance.server");
          // F16: IST, not server UTC (ADR-0009).
          const { getCurrentYearInIst } = await import("@/lib/timezone");
          const currentYear = getCurrentYearInIst();
          const fromYear = currentYear - 1;
          const toYear = currentYear;

          const result = await rolloverAnnualBalances(
            supabaseAdmin,
            fromYear,
            toYear,
          );

          return {
            itemsProcessed: result.processed,
            body: { processed: result.processed, fromYear, toYear },
          };
        },
      }),
    },
  },
});
