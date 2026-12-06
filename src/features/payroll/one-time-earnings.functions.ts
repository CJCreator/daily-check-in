/**
 * Server functions for One-Time Earnings and Payroll Adjustments (CONTEXT.md). The bodies live in
 * src/lib/payroll-lines.server.ts; these wrappers only check the input shape and pass the
 * production dependencies (service role, critical audit). Payroll permission is checked there.
 */
import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export const listRunOneTimeLinesFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { runId: string }) => {
    if (!input?.runId) throw new Error("Choose a payroll run.");
    return { runId: String(input.runId) };
  })
  .handler(async ({ data, context }) => {
    const { listRunOneTimeLinesCore, defaultOneTimeDeps } =
      await import("@/lib/payroll-lines.server");
    return listRunOneTimeLinesCore(data, context, defaultOneTimeDeps());
  });

export const addOneTimeLineFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    (input: {
      runId: string;
      employeeId: string;
      kind: string;
      direction: string;
      amount: number;
      reason: string;
    }) => {
      if (!input?.runId) throw new Error("Choose a payroll run.");
      if (!input.employeeId) throw new Error("Choose an employee.");
      return {
        runId: String(input.runId),
        employeeId: String(input.employeeId),
        kind: String(input.kind ?? ""),
        direction: String(input.direction ?? ""),
        amount: Number(input.amount),
        reason: String(input.reason ?? ""),
      };
    },
  )
  .handler(async ({ data, context }) => {
    const { addOneTimeLineCore, defaultOneTimeDeps } =
      await import("@/lib/payroll-lines.server");
    return addOneTimeLineCore(data, context, defaultOneTimeDeps());
  });

export const removeOneTimeLineFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { lineId: string }) => {
    if (!input?.lineId) throw new Error("Choose a line to remove.");
    return { lineId: String(input.lineId) };
  })
  .handler(async ({ data, context }) => {
    const { removeOneTimeLineCore, defaultOneTimeDeps } =
      await import("@/lib/payroll-lines.server");
    return removeOneTimeLineCore(data, context, defaultOneTimeDeps());
  });
