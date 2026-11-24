import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { fields, parseInput } from "@/lib/validation";
import { requirePermission } from "@/lib/authz.server";
import { dbError } from "@/lib/user-message";

export const updateLeaveBalance = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    parseInput(
      z.object({
        id: fields.id("Leave balance ID"),
        carriedForwardDays: z.coerce
          .number()
          .finite()
          .default(0)
          .transform((n) => Math.max(0, n)),
        accruedDays: z.coerce
          .number()
          .finite()
          .default(0)
          .transform((n) => Math.max(0, n)),
        usedDays: z.coerce
          .number()
          .finite()
          .default(0)
          .transform((n) => Math.max(0, n)),
        // WP 4.7: every manual adjustment needs a reason, kept in the audit row.
        reason: z
          .string()
          .trim()
          .min(1, "A reason is required for a balance adjustment.")
          .max(500, "The reason must be 500 characters or fewer."),
      }),
    ),
  )
  .handler(async ({ data, context }) => {
    const { supabase } = context;
    await requirePermission(
      supabase,
      "leave.balance.adjust",
      "Only HR Admins can perform this action.",
    );
    const { supabaseAdmin } =
      await import("@/integrations/supabase/client.server");
    const { adjustLeaveBalance } = await import("@/lib/leave-balance.server");

    const { data: row, error: readError } = await supabaseAdmin
      .from("leave_balances")
      .select("employee_id, code_id, year")
      .eq("id", data.id)
      .maybeSingle();
    if (readError) throw dbError(readError, "Could not load leave balances.");
    if (!row) throw new Error("Leave balance not found.");

    // The shared audited path: reason required, row locked, critical audit row, rollback on failure.
    await adjustLeaveBalance(supabaseAdmin, {
      employeeId: row.employee_id,
      codeId: row.code_id,
      year: row.year,
      actorUserId: context.userId,
      reason: data.reason,
      carriedForwardDays: data.carriedForwardDays,
      accruedDays: data.accruedDays,
      usedDays: data.usedDays,
    });

    return { ok: true as const };
  });

/** WP 4.7: HR approves a pending comp-off credit, which then adds to the balance. */
export const approveCompOffCredit = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    parseInput(
      z.object({
        creditId: fields.id("Comp-off credit ID"),
      }),
    ),
  )
  .handler(async ({ data, context }) => {
    const { supabase } = context;
    await requirePermission(
      supabase,
      "leave.balance.adjust",
      "Only HR Admins can perform this action.",
    );
    const { supabaseAdmin } =
      await import("@/integrations/supabase/client.server");
    const { approveCompOffCredit: approveRecord } =
      await import("@/lib/leave-balance.server");
    return approveRecord(supabaseAdmin, {
      creditId: data.creditId,
      approverUserId: context.userId,
    });
  });
