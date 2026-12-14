import { createFileRoute } from "@tanstack/react-router";

import { cronRoute } from "@/lib/cron-job.server";

/**
 * Monthly leave balance accrual sweep.
 * Credits accrued days per leave_rules (code+team, org fallback), or salary_rules fallback.
 */
export const Route = createFileRoute("/api/public/cron/leave-accrual")({
  server: {
    handlers: {
      POST: cronRoute({
        name: "leave_accrual",
        heartbeat: true,
        handler: async (supabaseAdmin) => {
          const { accrueMonthlyLeaveBalances } =
            await import("@/lib/leave-balance.server");
          // F16: derive year/month from IST, not server UTC — a run in the
          // last ~5.5 hours of a UTC month is already the next month in
          // IST (ADR-0009 requires IST for date-boundary decisions).
          // pg_cron fires at 00:10 IST on the 1st (migration 0118), so this
          // is the month that has just started. Other callers (such as a manual
          // run of the GitHub workflow) re-run the same month; leave_accrual_log
          // makes each (employee, code, year, month) credit happen once.
          const { accrualPeriodAt } = await import("@/lib/timezone");
          const { year: currentYear, month: currentMonth } = accrualPeriodAt(
            new Date(),
          );

          const result = await accrueMonthlyLeaveBalances(
            supabaseAdmin,
            currentYear,
            currentMonth,
          );

          return {
            itemsProcessed: result.processed,
            body: {
              processed: result.processed,
              skipped: result.skipped,
              year: currentYear,
              month: currentMonth,
            },
          };
        },
      }),
    },
  },
});
