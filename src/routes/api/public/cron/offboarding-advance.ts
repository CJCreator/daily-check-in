import { createFileRoute } from "@tanstack/react-router";

import { authenticateCronRequest } from "@/integrations/supabase/cron-auth";

function bearer(request: Request): string | null {
  const match = /^Bearer ([^\s,]+)$/.exec(
    request.headers.get("authorization") ?? "",
  );
  return match?.[1] ?? null;
}

/**
 * Daily offboarding sweep: moves people whose last working day has arrived from `notice_period`
 * to `clearance_pending` (audit B9). The date is IST, not server UTC (ADR-0009).
 */
export const Route = createFileRoute("/api/public/cron/offboarding-advance")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { supabaseAdmin } =
          await import("@/integrations/supabase/client.server");

        // Either the platform cron secret, or the token held for the database schedule.
        const platformDenied = await authenticateCronRequest(request);
        if (platformDenied) {
          const token = bearer(request);
          const { data: row } = await supabaseAdmin
            .from("cron_secrets")
            .select("token")
            .eq("name", "offboarding_advance")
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
          const { advanceNoticePeriodEmployees } =
            await import("@/lib/offboarding.server");
          const { getTodayInIst } = await import("@/lib/timezone");
          const today = getTodayInIst();

          const result = await advanceNoticePeriodEmployees(
            supabaseAdmin,
            today,
          );
          const completedAt = new Date().toISOString();

          await recordCronRun(supabaseAdmin, {
            job_name: "offboarding_advance",
            status: "success",
            items_processed: result.advanced,
            started_at: startedAt,
            completed_at: completedAt,
          });

          return Response.json({
            ok: true,
            advanced: result.advanced,
            today,
            startedAt,
            completedAt,
          });
        } catch (err: any) {
          const completedAt = new Date().toISOString();
          const errorMsg = String(err?.message ?? err);

          await recordCronRun(supabaseAdmin, {
            job_name: "offboarding_advance",
            status: "failure",
            error_message: errorMsg,
            items_processed: 0,
            started_at: startedAt,
            completed_at: completedAt,
          });

          return Response.json(
            { ok: false, error: errorMsg, startedAt, completedAt },
            { status: 500 },
          );
        }
      },
    },
  },
});
