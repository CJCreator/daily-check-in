import { createFileRoute } from "@tanstack/react-router";

import { cronRoute } from "@/lib/cron-job.server";
import { getTodayInIst } from "@/lib/timezone";

/**
 * Daily alert for Full & Final settlements past their final-dues deadline (wave 4 item 2).
 * Notifies HR and Admin at most once per settlement per IST day.
 */
export const Route = createFileRoute("/api/public/cron/fnf-overdue")({
  server: {
    handlers: {
      POST: cronRoute({
        name: "fnf_overdue",
        heartbeat: true,
        handler: async (supabaseAdmin) => {
          const { alertOverdueFnfSettlementsCore } =
            await import("@/lib/fnf.server");
          const today = getTodayInIst();
          const alerted = await alertOverdueFnfSettlementsCore(
            supabaseAdmin as any,
            today,
          );
          return {
            itemsProcessed: alerted,
            body: { alerted, today },
          };
        },
      }),
    },
  },
});
