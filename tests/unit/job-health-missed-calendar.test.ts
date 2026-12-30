import { describe, expect, it } from "bun:test";

import {
  assessJobHealth,
  loadJobRuns,
  SCHEDULED_JOBS,
  type JobRun,
} from "@/lib/cron-health";

const ok = (job_name: string, started_at: string): JobRun => ({
  job_name,
  status: "success",
  started_at,
});
const health = (job: string, now: string, runs: JobRun[]) =>
  assessJobHealth(SCHEDULED_JOBS, runs, new Date(now)).find(
    (h) => h.job.name === job,
  )!;
const state = (job: string, now: string, runs: JobRun[]) =>
  health(job, now, runs).state;

/** The job's run at 00:10 India time on the day after the given UTC date. */
const at = (utcDay: string) => ok("leave_accrual", `${utcDay}T18:40:00Z`);

describe("a calendar job that has never run (item 62)", () => {
  const log = [at("2026-11-30"), ok("work_sessions", "2027-01-02T07:05:00Z")];

  it("is overdue once its date passes and the job log goes back further", () => {
    expect(state("leave_rollover", "2027-01-02T07:30:00Z", log)).toBe(
      "overdue",
    );
  });

  it("is still waiting when the job log started after that date", () => {
    expect(
      state("leave_rollover", "2027-01-02T07:30:00Z", [
        ok("work_sessions", "2027-01-02T07:05:00Z"),
      ]),
    ).toBe("never_run");
  });
});

describe("the leave credit, monthly or daily (item 62)", () => {
  it("is judged daily after runs on 3 different days", () => {
    const runs = [at("2027-02-02"), at("2027-02-03"), at("2027-02-04")];
    expect(state("leave_accrual", "2027-02-05T12:00:00Z", runs)).toBe(
      "healthy",
    );
    expect(state("leave_accrual", "2027-02-07T12:00:00Z", runs)).toBe(
      "overdue",
    );
  });

  it("stays monthly after one manual rerun", () => {
    const runs = [at("2026-12-31"), at("2027-01-31"), at("2027-02-09")];
    expect(state("leave_accrual", "2027-02-20T12:00:00Z", runs)).toBe(
      "healthy",
    );
    expect(
      state("leave_accrual", "2027-02-20T12:00:00Z", [
        at("2027-01-31"),
        at("2027-02-01"),
      ]),
    ).toBe("healthy");
  });
});

/** Answers like the database: filters, orders and limits the rows it holds. */
function jobLog(rows: JobRun[]) {
  return {
    from: () => {
      const where: [keyof JobRun, unknown][] = [];
      let ascending = true;
      const chain = {
        select: () => chain,
        eq: (column: keyof JobRun, value: unknown) => {
          where.push([column, value]);
          return chain;
        },
        order: (_: string, o: { ascending: boolean }) => {
          ascending = o.ascending;
          return chain;
        },
        limit: async (n: number) => ({
          data: rows
            .filter((r) => where.every(([c, v]) => r[c] === v))
            .sort(
              (a, b) =>
                (ascending ? 1 : -1) * a.started_at.localeCompare(b.started_at),
            )
            .slice(0, n),
          error: null,
        }),
      };
      return chain;
    },
  };
}

describe("the runs read for System health and Go-live (item 62)", () => {
  it("is enough to judge a daily leave credit and to date the log", async () => {
    const rows = [
      ok("work_sessions", "2026-11-01T00:00:00Z"),
      ok("work_sessions", "2027-02-07T11:00:00Z"),
      ok("work_sessions", "2027-02-07T11:30:00Z"),
      at("2027-02-02"),
      at("2027-02-03"),
      at("2027-02-04"),
    ];
    const { data } = await loadJobRuns(jobLog(rows), SCHEDULED_JOBS);
    const now = "2027-02-07T12:00:00Z";
    expect(state("leave_accrual", now, data)).toBe("overdue");
    expect(state("leave_rollover", now, data)).toBe("overdue");
  });

  it("keeps the last failure in view while the job runs again", async () => {
    const rows: JobRun[] = [
      {
        job_name: "retention",
        status: "failure",
        started_at: "2027-02-01T00:00:00Z",
      },
      {
        job_name: "retention",
        status: "running",
        started_at: "2027-02-07T11:59:00Z",
      },
    ];
    const { data } = await loadJobRuns(jobLog(rows), SCHEDULED_JOBS);
    expect(state("retention", "2027-02-07T12:00:00Z", data)).toBe("failing");
  });
});
