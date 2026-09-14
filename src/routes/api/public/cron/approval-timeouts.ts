import { createFileRoute } from "@tanstack/react-router";

import { authenticateCronRequest } from "@/integrations/supabase/cron-auth";

/** Scheduled sweep so stage timeouts advance even when nobody opens the app. */
export const Route = createFileRoute("/api/public/cron/approval-timeouts")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const denied = await authenticateCronRequest(request);
        if (denied) return denied;

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { sweepApprovalTimeouts } = await import("@/lib/chain-flow.server");
        const advanced = await sweepApprovalTimeouts(supabaseAdmin);
        return Response.json({ ok: true, advanced });
      },
    },
  },
});
