import { createFileRoute } from "@tanstack/react-router";

import { cronRoute } from "@/lib/cron-job.server";
import { getTodayInIst } from "@/lib/timezone";

/**
 * Nightly scheduled sweep for rolling comp-off token validity (Ticket 09 / ADR-0031):
 * Inspects comp_off_credits and expires unavailed tokens older than 90 days.
 */
export const Route = createFileRoute("/api/public/cron/compoff-expiry")({
  server: {
    handlers: {
      POST: cronRoute({
        name: "compoff_expiry",
        heartbeat: true,
        handler: async (supabaseAdmin) => {
          const { expireStaleCompOffCredits } =
            await import("@/lib/leave-balance.server");
          const today = getTodayInIst();
          const result = await expireStaleCompOffCredits(supabaseAdmin, today);
          return {
            itemsProcessed: result.expiredCount,
            body: {
              expiredCount: result.expiredCount,
              decrementedDays: result.decrementedDays,
              today,
            },
          };
        },
      }),
    },
  },
});
