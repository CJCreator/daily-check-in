import test from "node:test";
import assert from "node:assert/strict";

import { runCronJob } from "../../src/lib/cron-job.server";

type Row = Record<string, unknown>;

function fakeClient(options: { dbToken?: string; hrAdmins?: string[] } = {}) {
  const runs: Row[] = [];
  const notifications: Row[] = [];

  const client = {
    from(table: string) {
      if (table === "cron_job_runs") {
        return {
          insert: async (row: Row) => {
            runs.push(row);
            return { error: null };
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
  assert.deepEqual(fake.runs, []);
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
