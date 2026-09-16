import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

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
  .inputValidator(
    (input: {
      id: string;
      carriedForwardDays: number;
      accruedDays: number;
      usedDays: number;
    }) => {
      if (!input?.id) throw new Error("Missing leave balance ID.");
      return {
        id: String(input.id),
        carriedForwardDays: Math.max(0, Number(input.carriedForwardDays ?? 0)),
        accruedDays: Math.max(0, Number(input.accruedDays ?? 0)),
        usedDays: Math.max(0, Number(input.usedDays ?? 0)),
      };
    },
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    await assertHrAdmin(supabase, userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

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
