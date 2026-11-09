/**
 * Week-off rules for the signed-in user's screens. `salary_rules` is
 * HR-only under RLS, so employees cannot read the patterns from the
 * browser. This returns only the week-off columns (no pay figures).
 */
import { createServerFn } from "@tanstack/react-start";
import { queryOptions } from "@tanstack/react-query";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { WeekOffRuleRow } from "@/lib/week-off";

// SRV-17: intentionally NOT permission-gated. Any signed-in user may read
// these three week-off columns, which are non-sensitive by design. salary_rules
// holds pay figures, so this read stays on this exact column list. Do not
// widen the select, and do not copy this ungated pattern for salary or PII
// data. Those reads must go through requirePermission.
export const getWeekOffRules = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async (): Promise<WeekOffRuleRow[]> => {
    const mod = await import("@/integrations/supabase/client.server");
    const { data, error } = await mod.supabaseAdmin
      .from("salary_rules")
      .select("team_id, week_off_pattern, custom_week_off_days");
    if (error) throw new Error("Could not load week-off rules.");
    return ((data ?? []) as any[]).map((r) => ({
      team_id: (r.team_id as string | null) ?? null,
      week_off_pattern: (r.week_off_pattern as string | null) ?? null,
      custom_week_off_days: Array.isArray(r.custom_week_off_days)
        ? r.custom_week_off_days.map((d: unknown) => Number(d))
        : null,
    }));
  });

export const weekOffRulesQuery = queryOptions({
  queryKey: ["week-off-rules"],
  queryFn: () => getWeekOffRules(),
  staleTime: 5 * 60 * 1000,
});
