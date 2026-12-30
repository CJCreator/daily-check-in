/**
 * A failed read of the job log must show as a failure, never as jobs that have not run yet (item 62).
 */
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  spyOn,
} from "bun:test";
import type { SupabaseClient } from "@supabase/supabase-js";

import { supabase } from "@/integrations/supabase/client";
import { loadJobRuns, SCHEDULED_JOBS } from "@/lib/cron-health";
import { scheduledJobRunsQuery } from "@/lib/data";
import { gatherSnapshot } from "@/lib/go-live.functions";
import { GO_LIVE_JOBS } from "@/lib/go-live-types";

// The unit files share one process, so the quietened console is handed back afterwards.
let quiet: { mockRestore: () => void };
beforeAll(() => {
  quiet = spyOn(console, "error").mockImplementation(() => {});
});
afterAll(() => quiet.mockRestore());

const FAILURE = { code: "08006", message: "db down" };

/**
 * A query builder that answers every read with no rows, except the `failing`th read of the job log
 * (counted from 0).
 */
function jobLogFailingAt(failing: number) {
  let read = 0;
  return (table: string) => {
    const error =
      table === "cron_job_runs" && read++ === failing ? FAILURE : null;
    const answer = { data: error ? null : [], error, count: 0 };
    const chain: unknown = new Proxy(
      {},
      {
        get: (_, method) =>
          method === "then"
            ? (resolve: (v: unknown) => unknown) =>
                Promise.resolve(answer).then(resolve)
            : () => chain,
      },
    );
    return chain;
  };
}

/** The oldest run of any job, then each job's latest and last success. */
const reads = (jobs: number) =>
  Array.from({ length: 1 + 2 * jobs }, (_, i) => i);

// The exported `supabase` is a get-only Proxy; patch its inner PostgREST client instead.
// Same setup as requests-queries.test.ts.
type PostgrestLike = { from: (table: string) => unknown };
const ENV_KEYS = ["SUPABASE_URL", "SUPABASE_PUBLISHABLE_KEY"] as const;
const savedEnv = ENV_KEYS.map((k) => [k, process.env[k]] as const);
process.env["SUPABASE_URL"] ||= "http://127.0.0.1:9";
process.env["SUPABASE_PUBLISHABLE_KEY"] ||= "test-publishable-key";
let rest: PostgrestLike;
try {
  rest = (supabase as unknown as { rest: PostgrestLike }).rest;
} finally {
  for (const [k, v] of savedEnv) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
}
const originalFrom = rest.from;
afterEach(() => {
  rest.from = originalFrom;
});

describe("a failed read of the job log", () => {
  it.each(reads(SCHEDULED_JOBS.length))(
    "read %i failing is returned as an error",
    async (failing) => {
      const client = { from: jobLogFailingAt(failing) };
      const { error } = await loadJobRuns(client, SCHEDULED_JOBS);
      expect(error).toEqual(FAILURE);
    },
  );

  it.each(reads(SCHEDULED_JOBS.length))(
    "fails System health when read %i fails",
    async (failing) => {
      rest.from = jobLogFailingAt(failing);
      const load = scheduledJobRunsQuery.queryFn as () => Promise<unknown>;
      await expect(load()).rejects.toThrow(
        "Could not load scheduled job runs.",
      );
    },
  );

  it.each(reads(GO_LIVE_JOBS.length))(
    "fails Go-live when read %i fails",
    async (failing) => {
      const db = { from: jobLogFailingAt(failing) };
      await expect(
        gatherSnapshot(db as unknown as SupabaseClient),
      ).rejects.toThrow("Could not load cron job runs.");
    },
  );
});
