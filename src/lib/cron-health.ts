/**
 * Health of the scheduled jobs, judged from `cron_job_runs`.
 *
 * A scheduler that silently stops calling the app leaves no failed run to show, so absence is the
 * signal: each job has an expected cadence, and a job with no recent successful run is overdue.
 */

import { formatDateIst } from "@/lib/format";

export type ScheduledJob = {
  /** Matches `cron_job_runs.job_name`. */
  name: string;
  label: string;
  /** How often the schedule is meant to fire. */
  everyHours: number;
  /** Set for jobs due on a calendar date: the 1st of each month, or 1 January (Indian time). */
  dueEvery?: "month" | "year";
};

export const SCHEDULED_JOBS: ScheduledJob[] = [
  { name: "work_sessions", label: "Work-session check", everyHours: 1 },
  {
    name: "approval_timeouts",
    label: "Approval timeout check",
    everyHours: 24,
  },
  { name: "offboarding_advance", label: "Offboarding advance", everyHours: 24 },
  { name: "document_expiry", label: "Document expiry", everyHours: 24 },
  { name: "compoff_expiry", label: "Comp-off expiry", everyHours: 24 },
  { name: "alumni_expiry", label: "Alumni expiry", everyHours: 24 },
  { name: "probation_review", label: "Probation review", everyHours: 24 },
  { name: "fnf_overdue", label: "Overdue F&F alert", everyHours: 24 },
  { name: "retention", label: "Old data clean-up", everyHours: 24 * 7 },
  {
    name: "leave_accrual",
    label: "Monthly leave accrual",
    everyHours: 24 * 31,
    dueEvery: "month",
  },
  {
    name: "leave_rollover",
    label: "Annual leave rollover",
    everyHours: 24 * 366,
    dueEvery: "year",
  },
];

export type JobRun = {
  job_name: string;
  status: string;
  started_at: string;
  error_message?: string | null;
};

type JobHealthState = "healthy" | "failing" | "overdue" | "never_run";

export type JobHealth = {
  job: ScheduledJob;
  state: JobHealthState;
  lastRunAt: string | null;
  lastSuccessAt: string | null;
  /** Monthly and annual jobs: "never run" is normal until their first date. */
  infrequent: boolean;
  message: string;
};

/** A job may be this many intervals late before it counts as overdue (schedulers drift). */
const GRACE_INTERVALS = 1.5;
/** Jobs that run less often than this are expected to have long quiet stretches. */
const INFREQUENT_HOURS = 24 * 28;
/** A calendar job has this long after midnight on its due date before it counts as missed. */
const DUE_GRACE_HOURS = 12;
/** Longer than any scheduled request can run, so a start with no end by then has died. */
const STUCK_AFTER_HOURS = 0.25;
const IST_OFFSET_MS = 5.5 * 3_600_000;
const DAY_MS = 24 * 3_600_000;
/** Two scheduled firsts are 28 days apart, so two nights this close mean a daily schedule. */
const DAILY_EVIDENCE_SPAN_DAYS = 10;

/**
 * Whether a "monthly" job is now scheduled daily. Only the timer's own runs count: they start just
 * after midnight in India, which a rerun by hand almost never does. The 1st is left out, since the
 * monthly timer runs then too.
 */
function runsDaily(runs: JobRun[]): boolean {
  const nights = runs
    .map((r) => new Date(new Date(r.started_at).getTime() + IST_OFFSET_MS))
    .filter((d) => d.getUTCHours() === 0 && d.getUTCDate() !== 1)
    .map((d) => Math.floor(d.getTime() / DAY_MS));
  return nights.some((n) =>
    nights.some((m) => n !== m && Math.abs(n - m) <= DAILY_EVIDENCE_SPAN_DAYS),
  );
}

/** Start of the latest due date whose grace period has passed. */
function dueSince(every: "month" | "year", now: Date): Date {
  const ist = new Date(
    now.getTime() + IST_OFFSET_MS - DUE_GRACE_HOURS * 3_600_000,
  );
  return new Date(
    Date.UTC(
      ist.getUTCFullYear(),
      every === "month" ? ist.getUTCMonth() : 0,
      1,
    ) - IST_OFFSET_MS,
  );
}

const hours = (ms: number) => ms / 3_600_000;

function describeAge(h: number): string {
  if (h < 1) return "under an hour";
  if (h < 48) return `${Math.floor(h)} hour${Math.floor(h) === 1 ? "" : "s"}`;
  return `${Math.floor(h / 24)} days`;
}

export function assessJobHealth(
  jobs: ScheduledJob[],
  runs: JobRun[],
  now: Date,
): JobHealth[] {
  const logStart = Math.min(
    ...runs.map((r) => new Date(r.started_at).getTime()),
  );
  return jobs.map((scheduled) => {
    // Exact name only: `approval_timeouts_manual` is a person pressing a button, not the schedule.
    const all = runs
      .filter((r) => r.job_name === scheduled.name)
      .sort(
        (a, b) =>
          new Date(b.started_at).getTime() - new Date(a.started_at).getTime(),
      );
    // The leave credit is monthly until update 0169 reschedules it, which may be days after the code.
    const job: ScheduledJob =
      scheduled.dueEvery === "month" && runsDaily(all)
        ? { name: scheduled.name, label: scheduled.label, everyHours: 24 }
        : scheduled;
    const newest = all[0];
    const unfinished =
      newest?.status === "running" ? newest.started_at : undefined;
    const inProgress =
      unfinished !== undefined &&
      hours(now.getTime() - new Date(unfinished).getTime()) <=
        STUCK_AFTER_HOURS;
    const own = all.filter(
      (r) => r.status === "success" || r.status === "failure",
    );
    const last = own[0] ?? null;
    const lastSuccess = own.find((r) => r.status === "success") ?? null;
    const base = {
      job,
      lastRunAt: unfinished ?? last?.started_at ?? null,
      lastSuccessAt: lastSuccess?.started_at ?? null,
      infrequent: job.everyHours >= INFREQUENT_HOURS,
    };

    if (unfinished && !inProgress) {
      const age = hours(now.getTime() - new Date(unfinished).getTime());
      return {
        ...base,
        state: "failing" as const,
        message: `Started ${describeAge(age)} ago and did not finish.`,
      };
    }
    if (!last) {
      if (inProgress) {
        return {
          ...base,
          state: "healthy" as const,
          message: "Running now.",
        };
      }
      const passed = job.dueEvery ? dueSince(job.dueEvery, now) : null;
      if (passed && logStart < passed.getTime()) {
        return {
          ...base,
          state: "overdue" as const,
          message: `Was due on ${formatDateIst(passed)} and has not run.`,
        };
      }
      return {
        ...base,
        state: "never_run" as const,
        message: base.infrequent
          ? "Not run yet; expected on its first scheduled date."
          : "No run has ever been recorded. Check the schedule and the deployment.",
      };
    }
    if (last.status === "failure") {
      return {
        ...base,
        state: "failing" as const,
        message: `Last run failed: ${last.error_message ?? "no error recorded"}`,
      };
    }
    const age = hours(now.getTime() - new Date(last.started_at).getTime());
    const due = job.dueEvery ? dueSince(job.dueEvery, now) : null;
    const missed = due
      ? new Date(last.started_at) < due
      : age > job.everyHours * GRACE_INTERVALS;
    if (missed && !inProgress) {
      return {
        ...base,
        state: "overdue" as const,
        message: due
          ? `Was due on ${formatDateIst(due)} and has not run. Last ran ${describeAge(age)} ago.`
          : `Last ran ${describeAge(age)} ago; expected about every ${describeAge(job.everyHours)}.`,
      };
    }
    return {
      ...base,
      state: "healthy" as const,
      message: `Last ran ${describeAge(age)} ago.`,
    };
  });
}

type RunRows = PromiseLike<{
  data: unknown[] | null;
  error: { code?: string; message: string } | null;
}>;
type RunQuery = {
  eq: (column: string, value: string) => RunQuery;
  order: (column: string, options: { ascending: boolean }) => RunQuery;
  limit: (rows: number) => RunRows;
};

/**
 * The runs `assessJobHealth` needs: each job's latest and last success, and the oldest run of any
 * job, which dates the log. `client` is a Supabase client.
 */
export async function loadJobRuns(client: unknown, jobs: ScheduledJob[]) {
  const db = client as {
    from: (table: string) => { select: (columns: string) => RunQuery };
  };
  const rows = () =>
    db
      .from("cron_job_runs")
      .select("job_name, status, started_at, error_message");
  const latestFirst = { ascending: false };
  const results = await Promise.all([
    rows().order("started_at", { ascending: true }).limit(1),
    ...jobs.flatMap((job) => [
      rows()
        .eq("job_name", job.name)
        .order("started_at", latestFirst)
        // Enough to see a daily pattern even with a few reruns on one day.
        .limit(job.dueEvery === "month" ? 10 : 2),
      rows()
        .eq("job_name", job.name)
        .eq("status", "success")
        .order("started_at", latestFirst)
        .limit(1),
    ]),
  ]);
  return {
    data: results.flatMap((r) => (r.data ?? []) as JobRun[]),
    error: results.find((r) => r.error)?.error ?? null,
  };
}
