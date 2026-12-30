# 0006: Automation job monitoring and dead-man snitch

We log every scheduled job run to `cron_job_runs`, support outbound heartbeat pings, and show an in-app warning banner on the HR dashboard when a job fails or goes overdue.

## Status

Accepted

## Context

The app runs scheduled jobs over HTTP endpoints. Without run history, failure logging, or absence detection, a stopped scheduler or thrown database error leaves workflows stalled silently. Originally the app had only `/api/public/cron/approval-timeouts`. It now runs 11 HTTP cron jobs tracked in `src/lib/cron-health.ts`. Migration `0057` schedules `approval-timeouts` through `pg_cron` at `01:20 UTC`.

## Considered options

1. **Email-on-throw handler only**: Catch errors and email HR. Rejected because it cannot detect when the scheduler stops calling the endpoint or fails authentication.
2. **Third-party APM agent**: Add heavy monitoring agents such as Datadog or New Relic. Rejected as disproportionate to the operational footprint.
3. **Database run log, dashboard banner, and heartbeat ping**: Record every run in `cron_job_runs`, flag overdue or failing jobs in the UI, and ping an external dead-man monitor on success.

## Consequences

- `cron_job_runs` records `job_name`, `started_at`, `completed_at`, `status`, `items_processed`, and `error_message`.
- `src/lib/cron-health.ts` monitors 11 HTTP jobs: `work_sessions`, `approval_timeouts`, `offboarding_advance`, `document_expiry`, `compoff_expiry`, `alumni_expiry`, `probation_review`, `fnf_overdue`, `retention`, `leave_accrual`, and `leave_rollover`.
- Migration `0057` schedules `approval-timeouts` via `pg_cron` at `01:20 UTC`.
- Overdue detection uses `GRACE_INTERVALS = 1.5` (36 hours for daily jobs) rather than a fixed 26-hour threshold.
- `src/lib/cron-job.server.ts` supports per-job `CRON_HEARTBEAT_URL_<JOB_NAME>` or slug-appended `CRON_HEARTBEAT_URL` pings on success, with a 5-second timeout that logs slow pings without failing the job.
- The HR dashboard queries `cron_job_runs` to show failing or overdue jobs.
