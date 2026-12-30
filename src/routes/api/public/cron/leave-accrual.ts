import { createFileRoute } from "@tanstack/react-router";

import { cronRoute } from "@/lib/cron-job.server";

/**
 * Leave balance accrual sweep: credits each month once, whenever it runs.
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
          // Derive year/month from IST, not server UTC — a run in the
          // last ~5.5 hours of a UTC month is already the next month in
          // IST (ADR-0009 requires IST for date-boundary decisions).
          // pg_cron fires at 00:10 IST every day (migration 0169; only on the
          // 1st before it). Re-runs are safe: leave_accrual_log makes each
          // (employee, code, year, month) credit happen once, and a late
          // joiner or a missed run is picked up the next day.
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
