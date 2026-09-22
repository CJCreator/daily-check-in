import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { fields, parseInput } from "@/lib/validation";

async function assertHrAdmin(supabase: any, userId: string) {
  const { data, error } = await supabase
    .from("user_roles")
    .select("role")
    .eq("user_id", userId);
  if (error) throw new Error(error.message);
  const roles = ((data ?? []) as { role: string }[]).map((r) => r.role);
  if (!roles.includes("hr_admin")) {
    throw new Error("Only HR Admins can perform this action.");
  }
}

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
    const { supabase, userId } = context;
    await assertHrAdmin(supabase, userId);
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
