import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { fields, parseInput } from "@/lib/validation";
import { requirePermission } from "@/lib/authz.server";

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
    const { recordAuditLog } = await import("@/lib/security");

    const { data: before, error: readError } = await supabaseAdmin
      .from("leave_balances")
      .select("carried_forward_days, accrued_days, used_days")
      .eq("id", data.id)
      .maybeSingle();
    if (readError) throw new Error(readError.message);
    if (!before) throw new Error("Leave balance not found.");

    const { error } = await supabaseAdmin
      .from("leave_balances")
      .update({
        carried_forward_days: data.carriedForwardDays,
        accrued_days: data.accruedDays,
        used_days: data.usedDays,
        updated_at: new Date().toISOString(),
      })
      .eq("id", data.id);

    if (error) throw new Error(error.message);

    try {
      await recordAuditLog(
        supabaseAdmin,
        {
          actorUserId: context.userId,
          entityType: "leave_balance",
          entityId: data.id,
          action: "leave_balance_adjusted",
          metadata: {
            reason: data.reason,
            before: {
              carried_forward_days: Number(before.carried_forward_days),
              accrued_days: Number(before.accrued_days),
              used_days: Number(before.used_days),
            },
            after: {
              carried_forward_days: data.carriedForwardDays,
              accrued_days: data.accruedDays,
              used_days: data.usedDays,
            },
          },
        },
        { critical: true },
      );
    } catch (err) {
      // No audit row, no change: put the old values back.
      await supabaseAdmin
        .from("leave_balances")
        .update({
          carried_forward_days: Number(before.carried_forward_days),
          accrued_days: Number(before.accrued_days),
          used_days: Number(before.used_days),
          updated_at: new Date().toISOString(),
        })
        .eq("id", data.id);
      throw err;
    }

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
