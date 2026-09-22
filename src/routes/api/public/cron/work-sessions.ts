import { createFileRoute } from "@tanstack/react-router";

import { authenticateCronRequest } from "@/integrations/supabase/cron-auth";

function bearer(request: Request): string | null {
  const match = /^Bearer ([^\s,]+)$/.exec(
    request.headers.get("authorization") ?? "",
  );
  return match?.[1] ?? null;
}

/** Hourly sweep: login/logout reminders and automatic logout at standard shift end. */
export const Route = createFileRoute("/api/public/cron/work-sessions")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { supabaseAdmin } =
          await import("@/integrations/supabase/client.server");

        const platformDenied = await authenticateCronRequest(request);
        if (platformDenied) {
          const token = bearer(request);
          const { data: row } = await supabaseAdmin
            .from("cron_secrets")
            .select("token")
            .eq("name", "work_sessions")
            .maybeSingle();
          const expected = (row as { token: string } | null)?.token;
          const { safeCompareTokens } = await import("@/lib/security");
          const matches = await safeCompareTokens(token, expected);
          if (!matches) {
            return new Response("Unauthorized", { status: 401 });
          }
        }

        const { recordCronRun } = await import("@/lib/cron-runs.server");
        const startedAt = new Date().toISOString();
        try {
          const { sweepWorkSessions } = await import("@/lib/worktime.server");
          const summary = await sweepWorkSessions(supabaseAdmin);
          const completedAt = new Date().toISOString();

          await recordCronRun(supabaseAdmin, {
            job_name: "work_sessions",
            status: "success",
            items_processed:
              summary.checkinReminders +
              summary.checkoutReminders +
              summary.autoCheckouts,
            started_at: startedAt,
            completed_at: completedAt,
          });

          return Response.json({
            ok: true,
            ...summary,
            startedAt,
            completedAt,
          });
        } catch (err: any) {
          const errorMsg = String(err?.message ?? err);
          await recordCronRun(supabaseAdmin, {
            job_name: "work_sessions",
            status: "failure",
            error_message: errorMsg,
            items_processed: 0,
            started_at: startedAt,
            completed_at: new Date().toISOString(),
          });
          return Response.json({ ok: false, error: errorMsg }, { status: 500 });
        }
      },
    },
  },
});
