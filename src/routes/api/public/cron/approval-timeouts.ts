import { createFileRoute } from "@tanstack/react-router";

import { authenticateCronRequest } from "@/integrations/supabase/cron-auth";

function bearer(request: Request): string | null {
  const match = /^Bearer ([^\s,]+)$/.exec(
    request.headers.get("authorization") ?? "",
  );
  return match?.[1] ?? null;
}

/** Scheduled sweep so stage timeouts advance even when nobody opens the app. */
export const Route = createFileRoute("/api/public/cron/approval-timeouts")({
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
            .eq("name", "approval_timeouts")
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
          const { sweepApprovalTimeouts } =
            await import("@/lib/chain-flow.server");
          const advanced = await sweepApprovalTimeouts(supabaseAdmin);
          const finishedAt = new Date().toISOString();

          await recordCronRun(supabaseAdmin, {
            job_name: "approval_timeouts",
            status: "success",
            items_processed: advanced,
            started_at: startedAt,
            completed_at: finishedAt,
          });

          // Optional dead man's snitch / healthchecks ping
          const heartbeatUrl = process.env["CRON_HEARTBEAT_URL"];
          if (heartbeatUrl) {
            fetch(heartbeatUrl).catch((e) =>
              console.error("Heartbeat ping failed:", e),
            );
          }

          return Response.json({ ok: true, advanced, startedAt, finishedAt });
        } catch (err: any) {
          const finishedAt = new Date().toISOString();
          const errorMsg = String(err?.message ?? err);
          await recordCronRun(supabaseAdmin, {
            job_name: "approval_timeouts",
            status: "failure",
            error_message: errorMsg,
            items_processed: 0,
            started_at: startedAt,
            completed_at: finishedAt,
          });

          // In-app failure alerting for all HR Admins
          try {
            const { notify } = await import("@/lib/notify.server");
            const { data: hrAdmins } = await supabaseAdmin
              .from("user_roles")
              .select("user_id")
              .eq("role", "hr_admin");
            const hrUserIds = (hrAdmins ?? [])
              .map((r: any) => r.user_id as string)
              .filter(Boolean);
            if (hrUserIds.length > 0) {
              await notify(
                supabaseAdmin,
                hrUserIds.map((uid) => ({
                  userId: uid,
                  type: "approval_escalated",
                  entityType: "system",
                  entityId: "cron_approval_timeouts",
                  message: `Scheduled approval timeout sweep failed: ${errorMsg}`,
                })),
              );
            }
          } catch (notifyErr) {
            console.error("Failed to notify HR of cron failure:", notifyErr);
          }

          return Response.json({ ok: false, error: errorMsg }, { status: 500 });
        }
      },
    },
  },
});
