import { createFileRoute } from "@tanstack/react-router";

import { cronRoute } from "@/lib/cron-job.server";

/**
 * Daily offboarding sweep: moves people whose last working day has arrived from `notice_period`
 * to `clearance_pending` (audit B9). The date is IST, not server UTC (ADR-0009).
 */
export const Route = createFileRoute("/api/public/cron/offboarding-advance")({
  server: {
    handlers: {
      POST: cronRoute({
        name: "offboarding_advance",
        heartbeat: true,
        handler: async (supabaseAdmin) => {
          const { advanceNoticePeriodEmployees } =
            await import("@/lib/offboarding.server");
          const { getTodayInIst } = await import("@/lib/timezone");
          const today = getTodayInIst();

          const result = await advanceNoticePeriodEmployees(
            supabaseAdmin,
            today,
          );
          // The people were moved already; the asset sync failure is raised only after all of them.
          if (result.assetSyncFailed > 0) {
            throw new Error(
              `Asset clearance sync failed for ${result.assetSyncFailed} of ${result.advanced} people`,
            );
          }

          return {
            itemsProcessed: result.advanced,
            body: { advanced: result.advanced, today },
          };
        },
      }),
    },
  },
});
