import { createFileRoute } from "@tanstack/react-router";

import { authenticateCronRequest } from "@/integrations/supabase/cron-auth";

function bearer(request: Request): string | null {
  const match = /^Bearer ([^\s,]+)$/.exec(
    request.headers.get("authorization") ?? "",
  );
  return match?.[1] ?? null;
}

/**
 * Monthly leave balance accrual sweep.
 * Credits accrued days per leave_rules (code+team, org fallback), or salary_rules fallback.
 */
export const Route = createFileRoute("/api/public/cron/leave-accrual")({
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
            .eq("name", "leave_accrual")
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
          const { accrueMonthlyLeaveBalances } =
            await import("@/lib/leave-balance.server");
          // F16: derive year/month from IST, not server UTC — a run in the
          // last ~5.5 hours of a UTC month is already the next month in
          // IST (ADR-0009 requires IST for date-boundary decisions).
          const { getCurrentYearInIst, getCurrentMonthInIst } =
            await import("@/lib/timezone");
          const currentYear = getCurrentYearInIst();
          const currentMonth = getCurrentMonthInIst();

          const result = await accrueMonthlyLeaveBalances(
            supabaseAdmin,
            currentYear,
            currentMonth,
          );
          const completedAt = new Date().toISOString();

          await recordCronRun(supabaseAdmin, {
            job_name: "leave_accrual",
            status: "success",
            items_processed: result.processed,
            started_at: startedAt,
            completed_at: completedAt,
          });

          // Optional dead man's snitch / healthchecks ping
          const heartbeatUrl = process.env["CRON_HEARTBEAT_URL"];
          if (heartbeatUrl) {
            fetch(heartbeatUrl).catch((e) =>
              console.error("Heartbeat ping failed:", e),
            );
          }

          return Response.json({
            ok: true,
            processed: result.processed,
            skipped: result.skipped,
            year: currentYear,
            month: currentMonth,
            startedAt,
            completedAt,
          });
        } catch (err: any) {
          const completedAt = new Date().toISOString();
          const errorMsg = String(err?.message ?? err);

          await recordCronRun(supabaseAdmin, {
            job_name: "leave_accrual",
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
