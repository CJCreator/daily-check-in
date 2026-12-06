/**
 * Makes every pg_cron job token in public.cron_secrets equal CRON_SECRET, the single secret the
 * production app accepts (src/integrations/supabase/cron-auth.ts). Without this, the app answers
 * every scheduled call with 401 and no scheduled job runs.
 *
 * Usage (reads DATABASE_URL and CRON_SECRET; CRON_SECRET must match the Vercel value):
 *   bun --env-file=.env.production scripts/sync-cron-secrets.ts            # report only
 *   bun --env-file=.env.production scripts/sync-cron-secrets.ts --apply    # write, then test
 *
 * Re-run after rotating CRON_SECRET in Vercel. Secrets are never printed.
 */

import postgres from "postgres";

const APPLY = process.argv.includes("--apply");

async function main() {
  const databaseUrl = process.env["DATABASE_URL"];
  const secret = process.env["CRON_SECRET"];
  if (!databaseUrl) throw new Error("DATABASE_URL is required.");
  if (!secret || secret.length < 16) {
    throw new Error("CRON_SECRET is required (at least 16 characters).");
  }

  const sql = postgres(databaseUrl, { max: 1, onnotice: () => {} });
  try {
    const rows = await sql<{ name: string; matches: boolean }[]>`
      SELECT name, token = ${secret} AS matches FROM public.cron_secrets ORDER BY name`;
    const stale = rows.filter((r) => !r.matches);
    console.log(
      `${rows.length} job token(s); ${stale.length} differ from CRON_SECRET.`,
    );
    for (const r of stale) console.log(`  differs: ${r.name}`);

    if (!APPLY) {
      console.log("Report only: nothing was changed. Add --apply to write.");
      return;
    }
    if (stale.length > 0) {
      await sql`UPDATE public.cron_secrets SET token = ${secret} WHERE token <> ${secret}`;
      console.log(`Updated ${stale.length} token(s).`);
    }

    // End-to-end proof: fire the hourly work-sessions job through the real scheduler path
    // (pg_net -> app) and read the app's answer. The job is idempotent and runs hourly anyway.
    const [{ id: before }] = await sql<{ id: number }[]>`
      SELECT coalesce(max(id), 0)::bigint AS id FROM net._http_response`;
    await sql`SELECT public.trigger_scheduled_route('work_sessions', '/api/public/cron/work-sessions')`;
    console.log(
      "Sent a test call for work_sessions; waiting for the app's answer...",
    );
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, 1500));
      const reply = await sql<
        { status_code: number | null; error_msg: string | null }[]
      >`
        SELECT status_code, error_msg FROM net._http_response
        WHERE id > ${before} ORDER BY id DESC LIMIT 1`;
      if (reply[0]) {
        const { status_code, error_msg } = reply[0];
        if (status_code && status_code >= 200 && status_code < 300) {
          console.log(
            `App accepted the call (HTTP ${status_code}). Scheduled jobs will run.`,
          );
        } else if (status_code === 401) {
          console.log(
            "App refused the call (HTTP 401): CRON_SECRET here differs from the one in Vercel. " +
              "Put the same value in both, then re-run with --apply.",
          );
          process.exitCode = 1;
        } else {
          console.log(
            `App answered HTTP ${status_code ?? "none"} ${error_msg ?? ""}`.trim(),
          );
          process.exitCode = 1;
        }
        return;
      }
    }
    console.log(
      "No answer within 30 seconds; run db:migrate:prod:check later to see it.",
    );
  } finally {
    await sql.end();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
