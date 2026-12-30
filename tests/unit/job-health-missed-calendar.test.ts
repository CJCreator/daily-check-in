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
  it("is judged daily after the timer has run on two nights", () => {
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

/** A leave credit run at the given India time. */
const credit = (ist: string, status = "success"): JobRun => ({
  job_name: "leave_accrual",
  status,
  started_at: new Date(`${ist}:00+05:30`).toISOString(),
});
const creditAt = (ist: string, runs: JobRun[]) =>
  state("leave_accrual", new Date(`${ist}:00+05:30`).toISOString(), runs);

describe("reruns by hand do not change monthly or daily (item 62)", () => {
  it("stays monthly after a failed 1st and reruns on the next two days", () => {
    const runs = [
      credit("2027-01-03T10:00"),
      credit("2027-01-02T10:00", "failure"),
      credit("2027-01-01T00:10", "failure"),
      credit("2026-12-01T00:10"),
    ];
    expect(creditAt("2027-01-05T09:00", runs)).toBe("healthy");
  });

  it("still sees a daily credit that stopped, after one rerun by hand", () => {
    const runs = [
      credit("2027-02-20T10:00"),
      ...["05", "04", "03", "02", "01"].map((d) =>
        credit(`2027-02-${d}T00:10`),
      ),
    ];
    expect(creditAt("2027-02-27T12:30", runs)).toBe("overdue");
  });
});

describe("the year-end (item 62)", () => {
  const before = [
    credit("2026-12-01T00:10"),
    credit("2027-12-01T00:10"),
    ok("leave_rollover", "2026-12-31T18:40:00Z"),
  ];
  const due = ["leave_accrual", "leave_rollover"];

  it.each(due)("%s is overdue from noon when nothing ran", (job) => {
    expect(state(job, "2028-01-01T06:29:00Z", before)).toBe("healthy");
    expect(state(job, "2028-01-01T06:30:00Z", before)).toBe("overdue");
  });

  const ran = [
    ...before,
    credit("2028-01-01T00:10"),
    ok("leave_rollover", "2027-12-31T18:40:00Z"),
  ];

  it.each(due)("%s is healthy when it ran", (job) => {
    for (const ist of [
      "2028-01-01T00:15",
      "2028-01-01T12:05",
      "2028-01-01T13:00",
      "2028-01-02T13:00",
    ]) {
      const now = new Date(`${ist}:00+05:30`).toISOString();
      expect(state(job, now, ran)).toBe("healthy");
    }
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
