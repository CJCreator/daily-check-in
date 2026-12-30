import { setDefaultTimeout } from "bun:test";

import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";

import { heartbeatUrlFor, runCronJob } from "../../src/lib/cron-job.server";

// This file reads many source files (or runs a linter); on a busy machine that can take
// longer than the default 5 s per test.
setDefaultTimeout(30_000);

type Row = Record<string, unknown>;

interface CronRunChain {
  eq: () => CronRunChain;
  like: () => CronRunChain;
  gte: () => CronRunChain;
  limit: () => Promise<{ data: Row[] }>;
}

function fakeClient(options: { dbToken?: string; hrAdmins?: string[] } = {}) {
  const runs: Row[] = [];
  const notifications: Row[] = [];

  const client = {
    from(table: string) {
      if (table === "cron_job_runs") {
        const chain: CronRunChain = {
          eq: () => chain,
          like: () => chain,
          gte: () => chain,
          limit: async () => ({
            data: runs.filter(
              (r) =>
                r["status"] === "failure" &&
                String(r["error_message"]).startsWith("Rejected"),
            ),
          }),
        };
        return {
          select: () => chain,
          insert: async (row: Row) => {
            runs.push({ ...row });
            return { error: null };
          },
          update: (patch: Row) => {
            const filters: [string, unknown][] = [];
            const update = {
              eq: (column: string, value: unknown) => {
                filters.push([column, value]);
                return update;
              },
              select: async () => {
                const hits = runs.filter((r) =>
                  filters.every(([column, value]) => r[column] === value),
                );
                for (const hit of hits) Object.assign(hit, patch);
                return { data: hits, error: null };
              },
            };
            return update;
          },
        };
      }
      if (table === "cron_secrets") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: options.dbToken ? { token: options.dbToken } : null,
              }),
            }),
          }),
        };
      }
      if (table === "user_roles") {
        return {
          select: () => ({
            eq: async () => ({
              data: (options.hrAdmins ?? []).map((user_id) => ({ user_id })),
            }),
          }),
        };
      }
      throw new Error(`unexpected table ${table}`);
    },
  };

  return { client, runs, notifications };
}

const fixedNow = () => new Date("2026-10-19T10:00:00.000Z");

function request(token = "platform-secret"): Request {
  return new Request("https://example.test/api/public/cron/job", {
    method: "POST",
    headers: { authorization: `Bearer ${token}` },
  });
}

test("Cron Job: a successful run is recorded and its result is returned", async () => {
  const fake = fakeClient();
  let handled = 0;

  const response = await runCronJob(
    {
      name: "work_sessions",
      handler: async () => {
        handled += 1;
        return { itemsProcessed: 3, body: { autoCheckouts: 3 } };
      },
    },
    request(),
    {
      client: fake.client,
      authenticate: async () => null,
      notifyHrOfFailure: async () => {},
      now: fixedNow,
    },
  );

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    ok: true,
    autoCheckouts: 3,
    startedAt: "2026-10-19T10:00:00.000Z",
    completedAt: "2026-10-19T10:00:00.000Z",
  });
  assert.equal(handled, 1);
  assert.deepEqual(fake.runs, [
    {
      job_name: "work_sessions",
      status: "success",
      items_processed: 3,
      started_at: "2026-10-19T10:00:00.000Z",
      completed_at: "2026-10-19T10:00:00.000Z",
    },
  ]);
});

test("Cron Job: the start is recorded before the work, so a job that dies half way shows (item 62)", async () => {
  const fake = fakeClient();
  let during: Row[] = [];

  await runCronJob(
    {
      name: "work_sessions",
      handler: async () => {
        during = fake.runs.map((r) => ({ ...r }));
        return { itemsProcessed: 1 };
      },
    },
    request(),
    {
      client: fake.client,
      authenticate: async () => null,
      notifyHrOfFailure: async () => {},
      now: fixedNow,
    },
  );

  assert.deepEqual(during, [
    {
      job_name: "work_sessions",
      status: "running",
      items_processed: 0,
      started_at: "2026-10-19T10:00:00.000Z",
    },
  ]);
  assert.equal(fake.runs.length, 1);
  assert.equal(fake.runs[0]?.status, "success");
});

test("Cron Job: a failure is recorded, alerted and returned as a 500", async () => {
  const fake = fakeClient();
  let alert = "";

  const response = await runCronJob(
    {
      name: "approval_timeouts",
      hrFailureAlert: {
        entityId: "cron_approval_timeouts",
        label: "approval timeout",
      },
      handler: async () => {
        throw new Error("sweep exploded");
      },
    },
    request(),
    {
      client: fake.client,
      authenticate: async () => null,
      notifyHrOfFailure: async (_client, failureAlert, message) => {
        assert.equal(failureAlert.entityId, "cron_approval_timeouts");
        alert = message;
      },
      now: fixedNow,
    },
  );

  assert.equal(response.status, 500);
  assert.deepEqual(await response.json(), {
    ok: false,
    error: "sweep exploded",
    startedAt: "2026-10-19T10:00:00.000Z",
    completedAt: "2026-10-19T10:00:00.000Z",
  });
  assert.equal(fake.runs[0]?.status, "failure");
  assert.equal(fake.runs[0]?.items_processed, 0);
  assert.equal(alert, "sweep exploded");
});

test("Cron Job: unauthorized requests never reach the handler", async () => {
  const fake = fakeClient();
  let handled = false;

  const response = await runCronJob(
    {
      name: "leave_accrual",
      handler: async () => {
        handled = true;
        return { itemsProcessed: 1 };
      },
    },
    request("wrong-secret"),
    {
      client: fake.client,
      authenticate: async () => new Response("Unauthorized", { status: 401 }),
      notifyHrOfFailure: async () => {},
      now: fixedNow,
    },
  );

  assert.equal(response.status, 401);
  assert.equal(handled, false);
  assert.equal(fake.runs.length, 1);
  assert.equal(fake.runs[0]?.job_name, "leave_accrual");
  assert.equal(fake.runs[0]?.status, "failure");
  assert.match(String(fake.runs[0]?.error_message), /401/);
});

test("Cron Job: the database secret authorizes when the platform secret does not", async () => {
  const fake = fakeClient({ dbToken: "database-secret" });

  const response = await runCronJob(
    {
      name: "leave_rollover",
      handler: async () => ({ itemsProcessed: 2 }),
    },
    request("database-secret"),
    {
      client: fake.client,
      authenticate: async () => new Response("Unauthorized", { status: 401 }),
      notifyHrOfFailure: async () => {},
      now: fixedNow,
    },
  );

  assert.equal(response.status, 200);
  assert.equal(fake.runs.length, 1);
});

test("Cron Job: in production with CRON_SECRET configured, DB lookup is disabled on platform failure", async () => {
  const previousEnv = process.env.NODE_ENV;
  const previousSecret = process.env["CRON_SECRET"];
  process.env.NODE_ENV = "production";
  process.env["CRON_SECRET"] = "platform-secret";

  const touched: string[] = [];
  const client = {
    from(table: string) {
      touched.push(table);
      throw new Error("DB should not be queried");
    },
  };

  try {
    const response = await runCronJob(
      {
        name: "leave_rollover",
        handler: async () => ({ itemsProcessed: 1 }),
      },
      request("wrong-secret"),
      {
        client,
        authenticate: async () => new Response("Unauthorized", { status: 401 }),
        notifyHrOfFailure: async () => {},
        now: fixedNow,
      },
    );

    assert.equal(response.status, 401);
    // The secrets table is never read; the only write is the failed-run record.
    assert.deepEqual(touched, ["cron_job_runs"]);
  } finally {
    process.env.NODE_ENV = previousEnv;
    if (previousSecret === undefined) delete process.env["CRON_SECRET"];
    else process.env["CRON_SECRET"] = previousSecret;
  }
});

const HEARTBEAT_URL = "https://heartbeat.example.test/ping/fixture";

test("Cron Job: a request without a bearer header is refused before any database read", async () => {
  const touched: string[] = [];
  const client = {
    from(table: string) {
      touched.push(table);
      throw new Error(
        "the database must not be read for an unauthenticated probe",
      );
    },
  };
  let handled = false;

  const response = await runCronJob(
    {
      name: "work_sessions",
      handler: async () => {
        handled = true;
        return { itemsProcessed: 1 };
      },
    },
    new Request("https://example.test/api/public/cron/work-sessions", {
      method: "POST",
    }),
    {
      client,
      authenticate: async () => null,
      notifyHrOfFailure: async () => {},
      now: fixedNow,
    },
  );

  assert.equal(response.status, 401);
  assert.equal(handled, false);
  assert.deepEqual(touched, []);
});

test("Cron Job: the heartbeat is awaited before the response is returned", async () => {
  const fake = fakeClient();
  const previous = process.env["CRON_HEARTBEAT_URL"];
  process.env["CRON_HEARTBEAT_URL"] = HEARTBEAT_URL;
  let pinged: string | null = null;
  let pingFinished = false;

  try {
    const response = await runCronJob(
      {
        name: "leave_accrual",
        heartbeat: true,
        handler: async () => ({ itemsProcessed: 1 }),
      },
      request(),
      {
        client: fake.client,
        authenticate: async () => null,
        notifyHrOfFailure: async () => {},
        now: fixedNow,
        fetch: async (url) => {
          pinged = url;
          await new Promise((resolve) => setTimeout(resolve, 10));
          pingFinished = true;
          return new Response("OK", { status: 200 });
        },
      },
    );

    assert.equal(response.status, 200);
    assert.equal(pinged, `${HEARTBEAT_URL}/leave-accrual`);
    assert.equal(pingFinished, true);
  } finally {
    if (previous === undefined) delete process.env["CRON_HEARTBEAT_URL"];
    else process.env["CRON_HEARTBEAT_URL"] = previous;
  }
});

test("Cron Job: a hung heartbeat is abandoned at the timeout and never fails the job", async () => {
  const fake = fakeClient();
  const previous = process.env["CRON_HEARTBEAT_URL"];
  process.env["CRON_HEARTBEAT_URL"] = HEARTBEAT_URL;
  let signalSeen: AbortSignal | undefined;

  try {
    const response = await runCronJob(
      {
        name: "retention",
        heartbeat: true,
        handler: async () => ({ itemsProcessed: 0 }),
      },
      request(),
      {
        client: fake.client,
        authenticate: async () => null,
        notifyHrOfFailure: async () => {},
        now: fixedNow,
        heartbeatTimeoutMs: 20,
        fetch: (_url, init) => {
          signalSeen = init?.signal ?? undefined;
          return new Promise<Response>((_resolve, reject) => {
            signalSeen?.addEventListener("abort", () =>
              reject(new Error("aborted")),
            );
          });
        },
      },
    );

    assert.equal(response.status, 200);
    assert.equal(signalSeen?.aborted, true);
  } finally {
    if (previous === undefined) delete process.env["CRON_HEARTBEAT_URL"];
    else process.env["CRON_HEARTBEAT_URL"] = previous;
  }
});

test("Cron Job: a heartbeat that ignores the abort signal cannot hold the response", async () => {
  const fake = fakeClient();
  const previous = process.env["CRON_HEARTBEAT_URL"];
  process.env["CRON_HEARTBEAT_URL"] = HEARTBEAT_URL;
  const timeoutMs = 20;
  const guardMs = 2_000;
  let guard: ReturnType<typeof setTimeout> | undefined;

  try {
    const started = Date.now();
    const response = await Promise.race([
      runCronJob(
        {
          name: "document_expiry",
          heartbeat: true,
          handler: async () => ({ itemsProcessed: 0 }),
        },
        request(),
        {
          client: fake.client,
          authenticate: async () => null,
          notifyHrOfFailure: async () => {},
          now: fixedNow,
          heartbeatTimeoutMs: timeoutMs,
          // Ignores init.signal and never settles, as a fetch that does not honour abort would.
          fetch: () => new Promise<Response>(() => {}),
        },
      ),
      new Promise<"hung">((resolve) => {
        guard = setTimeout(() => resolve("hung"), guardMs);
      }),
    ]);
    const elapsed = Date.now() - started;

    assert.notEqual(response, "hung", "the response was held by the heartbeat");
    assert.ok(response instanceof Response);
    assert.equal(response.status, 200);
    assert.ok(
      elapsed < guardMs,
      `the response took ${elapsed}ms; expected it to return at the ${timeoutMs}ms heartbeat timeout`,
    );
    assert.equal(fake.runs[0]?.status, "success");
  } finally {
    clearTimeout(guard);
    if (previous === undefined) delete process.env["CRON_HEARTBEAT_URL"];
    else process.env["CRON_HEARTBEAT_URL"] = previous;
  }
});

test("Cron Job: a rejected heartbeat is logged and the job still succeeds", async () => {
  const fake = fakeClient();
  const previous = process.env["CRON_HEARTBEAT_URL"];
  process.env["CRON_HEARTBEAT_URL"] = HEARTBEAT_URL;

  try {
    const response = await runCronJob(
      {
        name: "document_expiry",
        heartbeat: true,
        handler: async () => ({ itemsProcessed: 2 }),
      },
      request(),
      {
        client: fake.client,
        authenticate: async () => null,
        notifyHrOfFailure: async () => {},
        now: fixedNow,
        fetch: async () => {
          throw new TypeError("network down");
        },
      },
    );

    assert.equal(response.status, 200);
    assert.equal(fake.runs[0]?.status, "success");
  } finally {
    if (previous === undefined) delete process.env["CRON_HEARTBEAT_URL"];
    else process.env["CRON_HEARTBEAT_URL"] = previous;
  }
});

test("Cron Job: no heartbeat is sent when the job does not opt in or no URL is configured", async () => {
  const fake = fakeClient();
  const previous = process.env["CRON_HEARTBEAT_URL"];
  let calls = 0;
  const fetchSpy = async () => {
    calls += 1;
    return new Response("OK");
  };

  try {
    process.env["CRON_HEARTBEAT_URL"] = HEARTBEAT_URL;
    await runCronJob(
      {
        name: "probation_review",
        handler: async () => ({ itemsProcessed: 0 }),
      },
      request(),
      {
        client: fake.client,
        authenticate: async () => null,
        now: fixedNow,
        fetch: fetchSpy,
      },
    );

    delete process.env["CRON_HEARTBEAT_URL"];
    await runCronJob(
      {
        name: "probation_review",
        heartbeat: true,
        handler: async () => ({ itemsProcessed: 0 }),
      },
      request(),
      {
        client: fake.client,
        authenticate: async () => null,
        now: fixedNow,
        fetch: fetchSpy,
      },
    );
  } finally {
    if (previous === undefined) delete process.env["CRON_HEARTBEAT_URL"];
    else process.env["CRON_HEARTBEAT_URL"] = previous;
  }

  assert.equal(calls, 0);
});

test("Cron Job: all eleven cron routes opt into the heartbeat", () => {
  const dir = new URL("../../src/routes/api/public/cron/", import.meta.url);
  const files = readdirSync(dir).filter((file) => file.endsWith(".ts"));

  assert.equal(files.length, 11);
  for (const file of files) {
    const source = readFileSync(new URL(file, dir), "utf8");
    assert.match(
      source,
      /heartbeat: true,/,
      `${file} must set heartbeat: true`,
    );
  }
});

test("Cron Job: each job pings its own heartbeat address", () => {
  const keep = {
    base: process.env["CRON_HEARTBEAT_URL"],
    own: process.env["CRON_HEARTBEAT_URL_RETENTION"],
  };
  try {
    process.env["CRON_HEARTBEAT_URL"] = "https://hc.example.test/key/";
    delete process.env["CRON_HEARTBEAT_URL_RETENTION"];
    assert.equal(
      heartbeatUrlFor("offboarding_advance"),
      "https://hc.example.test/key/offboarding-advance",
    );
    process.env["CRON_HEARTBEAT_URL_RETENTION"] = "https://hc.example.test/own";
    assert.equal(heartbeatUrlFor("retention"), "https://hc.example.test/own");
  } finally {
    if (keep.base === undefined) delete process.env["CRON_HEARTBEAT_URL"];
    else process.env["CRON_HEARTBEAT_URL"] = keep.base;
    if (keep.own === undefined)
      delete process.env["CRON_HEARTBEAT_URL_RETENTION"];
    else process.env["CRON_HEARTBEAT_URL_RETENTION"] = keep.own;
  }
});

test("Cron Job: a rejected call is recorded only for known jobs, once per 10 minutes", async () => {
  const fake = fakeClient({ dbToken: "right" });
  const deny = async () => new Response("Unauthorized", { status: 401 });
  const call = (name: string, at: Date) =>
    runCronJob(
      { name, handler: async () => ({ itemsProcessed: 0 }) },
      request("wrong"),
      {
        client: fake.client,
        authenticate: deny,
        notifyHrOfFailure: async () => {},
        now: () => at,
      },
    );
  const t0 = new Date("2026-01-01T00:00:00Z");

  await call("not_a_real_job", t0);
  assert.equal(fake.runs.length, 0, "unknown job names are not recorded");

  await call("work_sessions", t0);
  await call("work_sessions", t0);
  await call("work_sessions", t0);
  assert.equal(fake.runs.length, 1, "a flood writes one row");
});
