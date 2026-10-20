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
          const { getCurrentYearInIst, getCurrentMonthInIst } =
            await import("@/lib/timezone");
          const currentYear = getCurrentYearInIst();
          const currentMonth = getCurrentMonthInIst();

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
