import type { AdminClient } from "@/lib/server-utils.server";
import { authenticateCronRequest } from "@/integrations/supabase/cron-auth";
import { SCHEDULED_JOBS } from "@/lib/cron-health";
import {
  finishCronRun,
  recordCronRun,
  startCronRun,
} from "@/lib/cron-runs.server";
import { safeCompareTokens } from "@/lib/security";

type CronJobResult = {
  itemsProcessed: number;
  body?: Record<string, unknown>;
};

type CronFailureAlert = {
  entityId: string;
  label: string;
};

type CronJob = {
  name: string;
  handler: (client: AdminClient) => Promise<CronJobResult>;
  heartbeat?: boolean;
  hrFailureAlert?: CronFailureAlert;
  completedAtKey?: string;
};

type CronJobDependencies = {
  client?: unknown;
  authenticate?: (request: Request) => Promise<Response | null>;
  notifyHrOfFailure?: (
    client: unknown,
    alert: CronFailureAlert,
    errorMessage: string,
  ) => Promise<void>;
  now?: () => Date;
  fetch?: (input: string, init?: RequestInit) => Promise<Response>;
  heartbeatTimeoutMs?: number;
};

/**
 * Upper bound on how long the job's response waits for the heartbeat ping. A ping that is
 * slower than this is abandoned and logged; it never fails the job.
 */
const DEFAULT_HEARTBEAT_TIMEOUT_MS = 5_000;

const REJECTED_PREFIX = "Rejected";
const REJECTION_WINDOW_MS = 10 * 60_000;

function bearer(request: Request): string | null {
  const match = /^Bearer ([^\s,]+)$/.exec(
    request.headers.get("authorization") ?? "",
  );
  return match?.[1] ?? null;
}

async function databaseSecretMatches(
  client: unknown,
  name: string,
  provided: string | null,
): Promise<boolean> {
  const { data, error } = await (
    client as {
      from: (table: "cron_secrets") => {
        select: (columns: "token") => {
          eq: (
            column: "name",
            value: string,
          ) => {
            maybeSingle: () => PromiseLike<{ data: unknown; error?: unknown }>;
          };
        };
      };
    }
  )
    .from("cron_secrets")
    .select("token")
    .eq("name", name)
    .maybeSingle();
  // A read that fails is not "no secret": the caller must not treat it as authorised.
  if (error) throw new Error("Could not read the scheduler's secret.");

  const expected = (data as { token?: string } | null)?.token;
  return safeCompareTokens(provided, expected);
}

async function notifyHrOfFailure(
  client: unknown,
  alert: CronFailureAlert,
  errorMessage: string,
): Promise<void> {
  const { data, error } = await (
    client as {
      from: (table: "user_roles") => {
        select: (columns: "user_id") => {
          eq: (
            column: "role",
            value: "hr_admin",
          ) => PromiseLike<{ data: unknown[] | null; error?: unknown }>;
        };
      };
    }
  )
    .from("user_roles")
    .select("user_id")
    .eq("role", "hr_admin");
  if (error) {
    console.error("Could not load HR users to report a cron failure:", error);
    return;
  }

  const userIds = (data ?? [])
    .map((row) => (row as { user_id?: string }).user_id)
    .filter((id): id is string => Boolean(id));

  if (userIds.length === 0) return;

  const { notify } = await import("@/lib/notify.server");
  await notify(
    client,
    userIds.map((userId) => ({
      userId,
      type: "approval_escalated",
      entityType: "system",
      entityId: alert.entityId,
      message: `Scheduled ${alert.label} sweep failed: ${errorMessage}`,
    })),
  );
}

/**
 * Ping the dead-man switch (ADR-0006). Awaited so the Workers runtime cannot cancel it
 * mid-flight. The abort signal is advisory only: a fetch that ignores it is still raced
 * against the same timeout, so the ping settles within timeoutMs either way. Never throws:
 * a failed or timed-out ping is logged only. The URL is never logged.
 */
async function pingHeartbeat(
  fetchImpl: (input: string, init?: RequestInit) => Promise<Response>,
  url: string,
  timeoutMs: number,
): Promise<void> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error(`Heartbeat ping timed out after ${timeoutMs}ms`));
    }, timeoutMs);
  });

  try {
    const response = await Promise.race([
      fetchImpl(url, { signal: controller.signal }),
      timedOut,
    ]);
    if (!response.ok) {
      console.error(`Heartbeat ping returned HTTP ${response.status}`);
    }
  } catch (error) {
    console.error("Heartbeat ping failed:", error);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Each job pings its own dead-man switch (ADR-0006), so one healthy job cannot hide another that
 * stopped. `CRON_HEARTBEAT_URL_<JOB_NAME>` (for example CRON_HEARTBEAT_URL_WORK_SESSIONS) wins;
 * otherwise the job name is added to the end of `CRON_HEARTBEAT_URL` (Healthchecks.io slug style:
 * `<base>/work-sessions`).
 */
export function heartbeatUrlFor(jobName: string): string | undefined {
  const own = process.env[`CRON_HEARTBEAT_URL_${jobName.toUpperCase()}`];
  if (own) return own;
  const base = process.env["CRON_HEARTBEAT_URL"];
  if (!base) return undefined;
  return `${base.replace(/\/+$/, "")}/${jobName.replace(/_/g, "-")}`;
}

function errorMessage(error: unknown): string {
  if (
    error &&
    typeof error === "object" &&
    "message" in error &&
    (error as { message?: unknown }).message != null
  ) {
    return String((error as { message: unknown }).message);
  }
  return String(error);
}

export async function runCronJob(
  job: CronJob,
  request: Request,
  dependencies: CronJobDependencies = {},
): Promise<Response> {
  // Unauthenticated probes stop here: no client, no platform check and no database read.
  const token = bearer(request);
  if (!token) {
    return new Response("Unauthorized", { status: 401 });
  }

  const client =
    dependencies.client ??
    (await import("@/integrations/supabase/client.server")).supabaseAdmin;
  const authenticate = dependencies.authenticate ?? authenticateCronRequest;
  const notifyFailure = dependencies.notifyHrOfFailure ?? notifyHrOfFailure;
  const now = dependencies.now ?? (() => new Date());

  // A rejected call is recorded as a failed run, so a wrong or rotated secret shows on the
  // health page instead of hiding behind a quiet 401.
  // Limits: only the known jobs, and at most one such row per job per 10 minutes, so a flood of
  // bad calls cannot fill the table or keep a job looking broken.
  const reject = async (): Promise<Response> => {
    try {
      if (SCHEDULED_JOBS.some((j) => j.name === job.name)) {
        const at = now();
        const since = new Date(
          at.getTime() - REJECTION_WINDOW_MS,
        ).toISOString();
        const { data, error: lookupError } = await (
          client as {
            from: (t: "cron_job_runs") => {
              select: (c: "id") => {
                eq: (
                  c: string,
                  v: string,
                ) => {
                  eq: (
                    c: string,
                    v: string,
                  ) => {
                    like: (
                      c: string,
                      v: string,
                    ) => {
                      gte: (
                        c: string,
                        v: string,
                      ) => {
                        limit: (n: number) => PromiseLike<{
                          data: unknown[] | null;
                          error?: unknown;
                        }>;
                      };
                    };
                  };
                };
              };
            };
          }
        )
          .from("cron_job_runs")
          .select("id")
          .eq("job_name", job.name)
          .eq("status", "failure")
          .like("error_message", `${REJECTED_PREFIX}%`)
          .gte("started_at", since)
          .limit(1);
        // A failed lookup writes no row: a flood of bad calls must not fill the table.
        if (lookupError) {
          console.error(
            "Could not check recent rejected cron calls:",
            lookupError,
          );
        } else if (!data || data.length === 0) {
          const iso = at.toISOString();
          await recordCronRun(client, {
            job_name: job.name,
            status: "failure",
            error_message: `${REJECTED_PREFIX}: the scheduler sent a wrong secret (401)`,
            items_processed: 0,
            started_at: iso,
            completed_at: iso,
          });
        }
      }
    } catch (error) {
      console.error("Could not record a rejected cron call:", error);
    }
    return new Response("Unauthorized", { status: 401 });
  };

  const platformDenied = await authenticate(request);
  if (platformDenied) {
    // In production with platform secret configured, disable database secret lookup
    // to guard against unauthenticated DB query amplification.
    if (
      process.env["NODE_ENV"] === "production" &&
      process.env["CRON_SECRET"]
    ) {
      return reject();
    }

    let authorized: boolean;
    try {
      authorized = await databaseSecretMatches(client, job.name, token);
    } catch (error) {
      console.error("Could not check the scheduler's secret:", error);
      const at = now().toISOString();
      if (SCHEDULED_JOBS.some((j) => j.name === job.name)) {
        await recordCronRun(client, {
          job_name: job.name,
          status: "failure",
          error_message: "Could not check the scheduler's secret",
          items_processed: 0,
          started_at: at,
          completed_at: at,
        });
      }
      return Response.json(
        { ok: false, error: "Could not check the scheduler's secret" },
        { status: 500 },
      );
    }
    if (!authorized) {
      return reject();
    }
  }

  const startedAt = now().toISOString();
  await startCronRun(client, job.name, startedAt);

  try {
    const result = await job.handler(client as AdminClient);
    const completedAt = now().toISOString();

    await finishCronRun(client, {
      job_name: job.name,
      status: "success",
      items_processed: result.itemsProcessed,
      started_at: startedAt,
      completed_at: completedAt,
    });

    if (job.heartbeat) {
      const heartbeatUrl = heartbeatUrlFor(job.name);
      if (heartbeatUrl) {
        await pingHeartbeat(
          dependencies.fetch ?? fetch,
          heartbeatUrl,
          dependencies.heartbeatTimeoutMs ?? DEFAULT_HEARTBEAT_TIMEOUT_MS,
        );
      }
    }

    return Response.json({
      ok: true,
      ...result.body,
      startedAt,
      [job.completedAtKey ?? "completedAt"]: completedAt,
    });
  } catch (error) {
    const completedAt = now().toISOString();
    const message = errorMessage(error);

    await finishCronRun(client, {
      job_name: job.name,
      status: "failure",
      error_message: message,
      items_processed: 0,
      started_at: startedAt,
      completed_at: completedAt,
    });

    if (job.hrFailureAlert) {
      try {
        await notifyFailure(client, job.hrFailureAlert, message);
      } catch (notifyError) {
        console.error("Failed to notify HR of cron failure:", notifyError);
      }
    }

    return Response.json(
      { ok: false, error: message, startedAt, completedAt },
      { status: 500 },
    );
  }
}

export function cronRoute(job: CronJob) {
  return ({ request }: { request: Request }) => runCronJob(job, request);
}
