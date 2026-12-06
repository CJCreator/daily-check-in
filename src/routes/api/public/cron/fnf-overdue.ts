import { createFileRoute } from "@tanstack/react-router";

import { cronRoute } from "@/lib/cron-job.server";
import { getTodayInIst } from "@/lib/timezone";

type AdminClient = Awaited<
  typeof import("@/integrations/supabase/client.server")
>["supabaseAdmin"];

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
        handler: async (supabaseAdmin: AdminClient) => {
          const { alertOverdueFnfSettlementsCore } =
            await import("@/lib/fnf.server");
          const today = getTodayInIst();
          const alerted = await alertOverdueFnfSettlementsCore(
            supabaseAdmin,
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
