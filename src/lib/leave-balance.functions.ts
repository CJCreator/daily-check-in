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
    return { ok: true as const };
  });
