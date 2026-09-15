# 0006: Automation Job Monitoring and Dead-Man Snitch

To eliminate the risk of the daily approval sweep failing or stalling silently without detection, we decided to record every execution into a database audit table `cron_job_runs`, support an outbound heartbeat ping to external monitoring services, and display a proactive in-app health warning on the HR dashboard if a run has not succeeded in the last 26 hours.

## Status

Accepted

## Context

The system runs a daily automation job at `/api/public/cron/approval-timeouts` (scheduled for 01:15 UTC) to evaluate leave request approval timeouts, auto-advance stages, and auto-approve stalled requests. The previous endpoint had no error handling, no persistent run history, and no failure notifications. If the external scheduler failed or the job threw a database error, requests would silently stall indefinitely without alert.

## Considered Options

1. **Email-on-throw error handler only**: Catch server exceptions and send an email to HR. Rejected because it fails to detect the most common failure mode: the scheduler itself failing to call the endpoint or failing authentication.
2. **Third-party APM agent (Datadog/New Relic)**: Heavy infrastructure footprint and cost disproportionate to current requirements.
3. **Database Audit Log + In-App Admin Banner + Heartbeat Ping**: Persist execution metrics in `cron_job_runs`, flag missed runs directly in the UI, and ping an external dead-man's snitch (e.g. Healthchecks.io).

## Consequences

- New `cron_job_runs` table (`job_name`, `started_at`, `completed_at`, `status`, `items_processed`, `error_message`).
- Route `/api/public/cron/approval-timeouts` logs execution duration, status, and exceptions.
- Optional ping to `CRON_HEARTBEAT_URL` upon successful completion.
- HR dashboard queries `cron_job_runs` to surface any outage older than 26 hours.
