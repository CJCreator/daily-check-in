import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { parseConfirmUnconfirmedDayInput } from "@/lib/worktime.server";

/*
 * Unconfirmed Day (CONTEXT.md): a day closed automatically because the employee forgot to log
 * out. The bodies live in src/lib/worktime.server.ts, which takes the actor from the session,
 * lets the employee confirm their own day and anyone else only with attendance.correct over the
 * employee, refuses locked payroll periods, and records a critical audit row.
 */

export const listUnconfirmedDays = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) =>
    (await import("@/lib/worktime.server")).listUnconfirmedDaysCore(context),
  );

export const confirmUnconfirmedDay = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    (input: {
      sessionId: string;
      outcome: string;
      checkInTime?: string | null;
      checkOutTime?: string | null;
      note?: string | null;
    }) => parseConfirmUnconfirmedDayInput(input),
  )
  .handler(async ({ data, context }) =>
    (await import("@/lib/worktime.server")).confirmUnconfirmedDayCore(
      data,
      context,
    ),
  );
