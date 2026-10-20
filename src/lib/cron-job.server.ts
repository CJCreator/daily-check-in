import { authenticateCronRequest } from "@/integrations/supabase/cron-auth";
import { recordCronRun } from "@/lib/cron-runs.server";
import { safeCompareTokens } from "@/lib/security";

export type CronJobResult = {
  itemsProcessed: number;
  body?: Record<string, unknown>;
};

export type CronFailureAlert = {
  entityId: string;
  label: string;
};

export type CronJob = {
  name: string;
  handler: (client: any) => Promise<CronJobResult>;
  heartbeat?: boolean;
  hrFailureAlert?: CronFailureAlert;
  completedAtKey?: string;
};

export type CronJobDependencies = {
  client?: unknown;
  authenticate?: (request: Request) => Promise<Response | null>;
  notifyHrOfFailure?: (
    client: unknown,
    alert: CronFailureAlert,
    errorMessage: string,
  ) => Promise<void>;
  now?: () => Date;
};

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
  const { data } = await (
    client as {
      from: (table: "cron_secrets") => {
        select: (columns: "token") => {
          eq: (
            column: "name",
            value: string,
          ) => {
            maybeSingle: () => PromiseLike<{ data: unknown }>;
          };
        };
      };
    }
  )
    .from("cron_secrets")
    .select("token")
    .eq("name", name)
    .maybeSingle();

  const expected = (data as { token?: string } | null)?.token;
  return safeCompareTokens(provided, expected);
}

async function notifyHrOfFailure(
  client: unknown,
  alert: CronFailureAlert,
  errorMessage: string,
): Promise<void> {
  const { data } = await (
    client as {
      from: (table: "user_roles") => {
        select: (columns: "user_id") => {
          eq: (
            column: "role",
            value: "hr_admin",
          ) => PromiseLike<{ data: unknown[] | null }>;
        };
      };
    }
  )
    .from("user_roles")
    .select("user_id")
    .eq("role", "hr_admin");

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
  const client =
    dependencies.client ??
    (await import("@/integrations/supabase/client.server")).supabaseAdmin;
  const authenticate = dependencies.authenticate ?? authenticateCronRequest;
  const notifyFailure = dependencies.notifyHrOfFailure ?? notifyHrOfFailure;
  const now = dependencies.now ?? (() => new Date());

  const platformDenied = await authenticate(request);
  if (platformDenied) {
    const authorized = await databaseSecretMatches(
      client,
      job.name,
      bearer(request),
    );
    if (!authorized) {
      return new Response("Unauthorized", { status: 401 });
    }
  }

  const startedAt = now().toISOString();

  try {
    const result = await job.handler(client);
    const completedAt = now().toISOString();

    await recordCronRun(client, {
      job_name: job.name,
      status: "success",
      items_processed: result.itemsProcessed,
      started_at: startedAt,
      completed_at: completedAt,
    });

    if (job.heartbeat) {
      const heartbeatUrl = process.env["CRON_HEARTBEAT_URL"];
      if (heartbeatUrl) {
        fetch(heartbeatUrl).catch((error) =>
          console.error("Heartbeat ping failed:", error),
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

    await recordCronRun(client, {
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
