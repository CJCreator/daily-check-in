/**
 * Professional Tax by state: read and save `salary_rules.pt_state_rules` on the org row
 * (migration 0125). Works before 0125 too: reading reports `available: false` and saving is
 * refused with a message that the database update has to be applied first.
 */
import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { TablesUpdate } from "@/integrations/supabase/types";
import { requirePermission } from "@/lib/authz.server";
import {
  canonicalState,
  parsePtStateRules,
  validatePtStateRules,
  type PtStateRules,
} from "@/lib/professional-tax";
import { dbError } from "@/lib/user-message";

type AdminClient = Awaited<
  typeof import("@/integrations/supabase/client.server")
>["supabaseAdmin"];

async function admin(): Promise<AdminClient> {
  const mod = await import("@/integrations/supabase/client.server");
  return mod.supabaseAdmin;
}

const NOT_APPLIED =
  "PT by state needs a database update (0125) that has not been applied yet. Until then everyone gets the company default PT.";

async function loadOrgRule(db: AdminClient) {
  const { data, error } = await db
    .from("salary_rules")
    .select("*")
    .is("team_id", null)
    .maybeSingle();
  if (error) throw dbError(error, "Could not load salary rules.");
  // select("*"): pt_state_rules is simply absent from the row before migration 0125.
  return data as ({ id: string; pt_state_rules?: unknown } & object) | null;
}

type PtStateSettings = {
  /** False until migration 0125 is applied. */
  available: boolean;
  rules: PtStateRules;
  /** States used by active work locations, with how many active people work there. */
  statesInUse: { state: string; people: number }[];
  /** Active people with no work location, or whose location has no state. */
  peopleWithoutState: number;
};

export const getPtStateSettings = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<PtStateSettings> => {
    await requirePermission(
      context.supabase,
      "payroll.run",
      "Only HR / Admin can manage salary rules.",
    );
    const db = await admin();
    const org = await loadOrgRule(db);
    const available = !!org && "pt_state_rules" in org;
    const rules = parsePtStateRules(org?.pt_state_rules) ?? {};

    const [{ data: locs, error: locsErr }, { data: emps, error: empsErr }] =
      await Promise.all([
        db.from("locations").select("id, state"),
        db.from("employees").select("id, location_id").eq("active", true),
      ]);
    if (locsErr) throw dbError(locsErr, "Could not load the work locations.");
    if (empsErr) throw dbError(empsErr, "Could not load the employees.");
    const stateByLocation = new Map<string, string | null>(
      ((locs ?? []) as { id: string; state: string | null }[]).map((l) => [
        l.id as string,
        canonicalState(l.state),
      ]),
    );
    const counts = new Map<string, number>();
    let peopleWithoutState = 0;
    for (const e of (emps ?? []) as { location_id: string | null }[]) {
      const state = e.location_id ? stateByLocation.get(e.location_id) : null;
      if (!state) {
        peopleWithoutState++;
        continue;
      }
      counts.set(state, (counts.get(state) ?? 0) + 1);
    }
    return {
      available,
      rules,
      statesInUse: [...counts.entries()]
        .map(([state, people]) => ({ state, people }))
        .sort((a, b) => a.state.localeCompare(b.state)),
      peopleWithoutState,
    };
  });

export const savePtStateSettings = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { rules: unknown }) => ({
    rules: validatePtStateRules(input?.rules),
  }))
  .handler(async ({ data, context }) => {
    await requirePermission(
      context.supabase,
      "payroll.run",
      "Only HR / Admin can manage salary rules.",
    );
    const db = await admin();
    const org = await loadOrgRule(db);
    if (!org) throw new Error("Company salary rules were not found.");
    if (!("pt_state_rules" in org)) throw new Error(NOT_APPLIED);

    const { error } = await db
      .from("salary_rules")
      // pt_state_rules is absent from the generated types until migration 0125 is applied.
      .update({ pt_state_rules: data.rules } as TablesUpdate<"salary_rules">)
      .eq("id", org.id);
    if (error) throw dbError(error, "Could not save PT by state.");

    const { recordCriticalAudit } = await import("@/lib/audit-events.server");
    await recordCriticalAudit(db, {
      actorUserId: context.userId,
      action: "pt_state_rules_saved",
      entityType: "salary_rules",
      entityId: org.id,
      metadata: { before: org.pt_state_rules ?? null, after: data.rules },
    });
    return { ok: true as const };
  });
