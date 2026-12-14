import assert from "node:assert/strict";
import { describe, it } from "bun:test";

import { runCronJob } from "../../src/lib/cron-job.server";

function makeClient() {
  const touched: string[] = [];
  const runs: Record<string, unknown>[] = [];

  const client = {
    from(table: string) {
      touched.push(table);
      if (table === "cron_job_runs") {
        return {
          insert: async (row: Record<string, unknown>) => {
            runs.push(row);
            return { error: null };
          },
        };
      }
      throw new Error(`Unexpected DB read on table: ${table}`);
    },
  };

  return { client, touched, runs };
}

function withEnv(
  overrides: Partial<
    Record<
      "NODE_ENV" | "CRON_SECRET" | "CRON_SECRET_PREVIOUS",
      string | undefined
    >
  >,
  fn: () => Promise<void>,
): Promise<void> {
  const prev = {
    NODE_ENV: process.env.NODE_ENV,
    CRON_SECRET: process.env["CRON_SECRET"],
    CRON_SECRET_PREVIOUS: process.env["CRON_SECRET_PREVIOUS"],
  };

  for (const key of [
    "NODE_ENV",
    "CRON_SECRET",
    "CRON_SECRET_PREVIOUS",
  ] as const) {
    const val = overrides[key];
    if (val === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = val;
    }
  }

  return fn().finally(() => {
    for (const key of [
      "NODE_ENV",
      "CRON_SECRET",
      "CRON_SECRET_PREVIOUS",
    ] as const) {
      const val = prev[key];
      if (val === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = val;
      }
    }
  });
}

describe("cron fail-closed auth", () => {
  it("returns 500 with logged error and no DB call when CRON_SECRET is missing in production", async () => {
    for (const missingSecret of [undefined, ""]) {
      await withEnv(
        { NODE_ENV: "production", CRON_SECRET: missingSecret },
        async () => {
          const { client, touched } = makeClient();
          let handled = false;
          const loggedErrors: unknown[][] = [];
          const originalError = console.error;
          console.error = (...args: unknown[]) => {
            loggedErrors.push(args);
          };

          try {
            const response = await runCronJob(
              {
                name: "leave_accrual",
                handler: async () => {
                  handled = true;
                  return { itemsProcessed: 1 };
                },
              },
              new Request(
                "https://example.test/api/public/cron/leave-accrual",
                {
                  method: "POST",
                  headers: { authorization: "Bearer some-token" },
                },
              ),
              {
                client,
                now: () => new Date("2026-12-14T00:00:00.000Z"),
              },
            );

            assert.equal(response.status, 500);
            assert.equal(handled, false);
            assert.deepEqual(touched, []);
            assert.equal(loggedErrors.length, 1);
          } finally {
            console.error = originalError;
          }
        },
      );
    }
  });

  it("returns 401 without calling reject() or touching the DB for malformed Bearer headers", async () => {
    const malformedHeaders = [
      "Basic dXNlcjpwYXNz",
      "Bearer",
      "Bearer ",
      "bearer valid-token",
      "Bearer two words",
      "Bearer token1,token2",
    ];

    await withEnv(
      { NODE_ENV: "production", CRON_SECRET: "expected-secret" },
      async () => {
        for (const authorization of malformedHeaders) {
          const { client, touched } = makeClient();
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
              headers: { authorization },
            }),
            {
              client,
              now: () => new Date("2026-12-14T00:00:00.000Z"),
            },
          );

          assert.equal(
            response.status,
            401,
            `Expected 401 for header: ${authorization}`,
          );
          assert.equal(handled, false);
          assert.deepEqual(touched, []);
        }
      },
    );
  });

  it("proceeds when CRON_SECRET matches in production", async () => {
    await withEnv(
      { NODE_ENV: "production", CRON_SECRET: "expected-secret" },
      async () => {
        const { client, touched, runs } = makeClient();
        let handled = false;

        const response = await runCronJob(
          {
            name: "leave_accrual",
            handler: async () => {
              handled = true;
              return { itemsProcessed: 4, body: { processed: 4 } };
            },
          },
          new Request("https://example.test/api/public/cron/leave-accrual", {
            method: "POST",
            headers: { authorization: "Bearer expected-secret" },
          }),
          {
            client,
            now: () => new Date("2026-12-14T00:00:00.000Z"),
          },
        );

        assert.equal(response.status, 200);
        assert.equal(handled, true);
        assert.deepEqual(touched, ["cron_job_runs"]);
        assert.equal(runs.length, 1);
        assert.equal(runs[0]?.status, "success");
        assert.equal(runs[0]?.items_processed, 4);
      },
    );
  });
});
