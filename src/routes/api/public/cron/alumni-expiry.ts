import { createFileRoute } from "@tanstack/react-router";

import { cronRoute } from "@/lib/cron-job.server";

/**
 * Daily alumni sweep (D6): bans the login of alumni whose portal window has
 * ended (alumni_access_until has passed) and archives the employee row.
 */
export const Route = createFileRoute("/api/public/cron/alumni-expiry")({
  server: {
    handlers: {
      POST: cronRoute({
        name: "alumni_expiry",
        heartbeat: true,
        handler: async (supabaseAdmin) => {
          const { expireAlumniAccess } =
            await import("@/lib/offboarding.server");

          const result = await expireAlumniAccess(
            supabaseAdmin,
            new Date().toISOString(),
          );

          return {
            itemsProcessed: result.expired,
            body: { expired: result.expired },
          };
        },
      }),
    },
  },
});
