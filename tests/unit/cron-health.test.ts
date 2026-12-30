/**
 * Audit R1 / ADR 0006: System Health was pull-only. It showed the last approval-timeout run and a
 * list of the latest 50 runs (crowded out by the hourly job), so a job that never ran, or stopped
 * running, raised nothing. `assessJobHealth` turns run history into a verdict per scheduled job.
 */
import { describe, expect, it } from "bun:test";
import {
  SCHEDULED_JOBS,
  assessJobHealth,
  type JobRun,
} from "@/lib/cron-health";

const NOW = new Date("2026-09-29T12:00:00Z");
const hoursAgo = (h: number) =>
  new Date(NOW.getTime() - h * 3_600_000).toISOString();

const run = (
  job: string,
  hAgo: number,
  status = "success",
  error?: string,
): JobRun => ({
  job_name: job,
  status,
  started_at: hoursAgo(hAgo),
  error_message: error ?? null,
});

const stateOf = (runs: JobRun[], job: string) =>
  assessJobHealth(SCHEDULED_JOBS, runs, NOW).find((j) => j.job.name === job)!;

describe("assessJobHealth", () => {
  it("covers every scheduled job the application defines", () => {
    expect(SCHEDULED_JOBS.map((j) => j.name).sort()).toEqual([
      "alumni_expiry",
      "approval_timeouts",
      "compoff_expiry",
      "document_expiry",
      "fnf_overdue",
      "leave_accrual",
      "leave_rollover",
      "offboarding_advance",
      "probation_review",
      "retention",
      "work_sessions",
    ]);
  });

  it("reports a job with no history as never run", () => {
    const h = stateOf([], "work_sessions");
    expect(h.state).toBe("never_run");
    expect(h.lastRunAt).toBeNull();
  });

  it("is healthy when the last run succeeded within the expected interval", () => {
    expect(stateOf([run("work_sessions", 0.5)], "work_sessions").state).toBe(
      "healthy",
    );
    expect(
      stateOf([run("approval_timeouts", 20)], "approval_timeouts").state,
    ).toBe("healthy");
  });

  it("goes overdue when the schedule stops firing (hourly job silent for 3 hours)", () => {
    const h = stateOf([run("work_sessions", 3)], "work_sessions");
    expect(h.state).toBe("overdue");
    expect(h.message).toContain("3");
  });

  it("gives a daily job a day and a half before calling it overdue", () => {
    expect(
      stateOf([run("approval_timeouts", 30)], "approval_timeouts").state,
    ).toBe("healthy");
    expect(
      stateOf([run("approval_timeouts", 60)], "approval_timeouts").state,
    ).toBe("overdue");
  });

  it("reports failing when the latest run failed, even after an earlier success", () => {
    const h = stateOf(
      [
        run("approval_timeouts", 30),
        run("approval_timeouts", 2, "failure", "app_base_url not configured"),
      ],
      "approval_timeouts",
    );
    expect(h.state).toBe("failing");
    expect(h.message).toContain("app_base_url not configured");
  });

  it("recovers to healthy once a run succeeds after a failure", () => {
    const h = stateOf(
      [
        run("approval_timeouts", 5, "failure", "boom"),
        run("approval_timeouts", 1),
      ],
      "approval_timeouts",
    );
    expect(h.state).toBe("healthy");
  });

  it("does not count a manual sweep as the scheduled job running", () => {
    const h = stateOf(
      [run("approval_timeouts_manual", 1)],
      "approval_timeouts",
    );
    expect(h.state).toBe("never_run");
  });

  it("keeps jobs independent of each other", () => {
    const runs = [run("work_sessions", 0.2), run("approval_timeouts", 100)];
    expect(stateOf(runs, "work_sessions").state).toBe("healthy");
    expect(stateOf(runs, "approval_timeouts").state).toBe("overdue");
    expect(stateOf(runs, "offboarding_advance").state).toBe("never_run");
  });

  it("marks monthly and annual jobs as infrequent, so 'never run' is expected rather than alarming", () => {
    expect(stateOf([], "leave_accrual").infrequent).toBe(true);
    expect(stateOf([], "leave_rollover").infrequent).toBe(true);
    expect(stateOf([], "work_sessions").infrequent).toBe(false);
  });

  it("reports the last run and last success times", () => {
    const h = stateOf(
      [run("work_sessions", 5), run("work_sessions", 1, "failure", "x")],
      "work_sessions",
    );
    expect(h.lastRunAt).toBe(hoursAgo(1));
    expect(h.lastSuccessAt).toBe(hoursAgo(5));
  });
});

describe("assessJobHealth against the real due date (item 62)", () => {
  const at = (now: string, job: string, runs: JobRun[]) =>
    assessJobHealth(SCHEDULED_JOBS, runs, new Date(now)).find(
      (j) => j.job.name === job,
    )!;
  const ran = (job: string, startedAt: string, status = "success"): JobRun => ({
    job_name: job,
    status,
    started_at: startedAt,
  });

  // pg_cron fires the monthly credit at 18:40 UTC on the last day, 00:10 IST on the 1st.
  const septemberRun = ran("leave_accrual", "2026-08-31T18:40:00Z");

  it("flags a monthly job the day it is missed, not 46 days later", () => {
    expect(
      at("2026-10-01T06:00:00Z", "leave_accrual", [septemberRun]).state,
    ).toBe("healthy");
    expect(
      at("2026-10-02T06:00:00Z", "leave_accrual", [septemberRun]).state,
    ).toBe("overdue");
  });

  it("stays healthy all month after a run on the 1st, or a later one", () => {
    expect(
      at("2026-09-30T12:00:00Z", "leave_accrual", [septemberRun]).state,
    ).toBe("healthy");
    expect(
      at("2026-09-30T12:00:00Z", "leave_accrual", [
        ran("leave_accrual", "2026-09-29T18:40:00Z"),
      ]).state,
    ).toBe("healthy");
  });

  it("flags a yearly job missed on 1 January, and not before", () => {
    const lastYear = ran("leave_rollover", "2025-12-31T18:35:00Z");
    expect(at("2026-12-30T12:00:00Z", "leave_rollover", [lastYear]).state).toBe(
      "healthy",
    );
    expect(at("2027-01-02T06:00:00Z", "leave_rollover", [lastYear]).state).toBe(
      "overdue",
    );
  });

  it("shows a job that started and never finished", () => {
    const earlier = ran("approval_timeouts", "2026-10-18T01:20:00Z");
    const stuck = ran("approval_timeouts", "2026-10-19T01:20:00Z", "running");
    const h = at("2026-10-19T03:00:00Z", "approval_timeouts", [earlier, stuck]);
    expect(h.state).toBe("failing");
    expect(h.message).toContain("did not finish");
  });

  it("does not alarm while a job is still running", () => {
    const earlier = ran("approval_timeouts", "2026-10-18T01:20:00Z");
    const now = ran("approval_timeouts", "2026-10-19T01:20:00Z", "running");
    expect(
      at("2026-10-19T01:22:00Z", "approval_timeouts", [earlier, now]).state,
    ).toBe("healthy");
  });
});
