import { createFileRoute } from "@tanstack/react-router";

import { authenticateCronRequest } from "@/integrations/supabase/cron-auth";

function bearer(request: Request): string | null {
  const match = /^Bearer ([^\s,]+)$/.exec(request.headers.get("authorization") ?? "");
  return match?.[1] ?? null;
}

/** Scheduled sweep so stage timeouts advance even when nobody opens the app. */
export const Route = createFileRoute("/api/public/cron/approval-timeouts")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

        // Either the platform cron secret, or the token held for the database schedule.
        const platformDenied = await authenticateCronRequest(request);
        if (platformDenied) {
          const token = bearer(request);
          const { data: row } = await supabaseAdmin
            .from("cron_secrets")
            .select("token")
            .eq("name", "approval_timeouts")
            .maybeSingle();
          const expected = (row as { token: string } | null)?.token;
          if (!token || !expected || token !== expected) {
            return new Response("Unauthorized", { status: 401 });
          }
        }

        const { sweepApprovalTimeouts } = await import("@/lib/chain-flow.server");
        const advanced = await sweepApprovalTimeouts(supabaseAdmin);
        return Response.json({ ok: true, advanced });
      },
    },
  },
});
