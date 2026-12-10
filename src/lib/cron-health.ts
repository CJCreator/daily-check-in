/**
 * Health of the scheduled jobs, judged from `cron_job_runs`.
 *
 * A scheduler that silently stops calling the app leaves no failed run to show, so absence is the
 * signal: each job has an expected cadence, and a job with no recent successful run is overdue.
 */

export type ScheduledJob = {
  /** Matches `cron_job_runs.job_name`. */
  name: string;
  label: string;
  /** How often the schedule is meant to fire. */
  everyHours: number;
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
  },
  {
    name: "leave_rollover",
    label: "Annual leave rollover",
    everyHours: 24 * 366,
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
  return jobs.map((job) => {
    // Exact name only: `approval_timeouts_manual` is a person pressing a button, not the schedule.
    const own = runs
      .filter(
        (r) =>
          r.job_name === job.name &&
          (r.status === "success" || r.status === "failure"),
      )
      .sort(
        (a, b) =>
          new Date(b.started_at).getTime() - new Date(a.started_at).getTime(),
      );
    const last = own[0] ?? null;
    const lastSuccess = own.find((r) => r.status === "success") ?? null;
    const base = {
      job,
      lastRunAt: last?.started_at ?? null,
      lastSuccessAt: lastSuccess?.started_at ?? null,
      infrequent: job.everyHours >= INFREQUENT_HOURS,
    };

    if (!last) {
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
    if (age > job.everyHours * GRACE_INTERVALS) {
      return {
        ...base,
        state: "overdue" as const,
        message: `Last ran ${describeAge(age)} ago; expected about every ${describeAge(job.everyHours)}.`,
      };
    }
    return {
      ...base,
      state: "healthy" as const,
      message: `Last ran ${describeAge(age)} ago.`,
    };
  });
}
