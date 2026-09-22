import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export type MyProfile = {
  name: string;
  email: string;
  employee_code: string | null;
  phone_number: string | null;
  join_date: string;
  exit_date: string | null;
  status: string;
  active: boolean;
  team_name: string | null;
  reporting_manager: string | null;
  skip_level_manager: string | null;
  hr_contact: string | null;
};

/**
 * An employee's own profile, including the names of the people above them.
 * Those rows are not readable over the data API for an ordinary employee,
 * so the lookup happens here with the privileged client after the caller has
 * been identified from their session.
 */
export const myProfile = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<MyProfile | null> => {
    const { userId } = context;
    const { supabaseAdmin } =
      await import("@/integrations/supabase/client.server");

    const { data: me } = await supabaseAdmin
      .from("employees")
      .select(
        "id, name, email, employee_code, phone_number, join_date, exit_date, status, active, team_id, reporting_manager_id, skip_level_manager_id, hr_contact_id",
      )
      .eq("user_id", userId)
      .maybeSingle();
    if (!me) return null;

    const ids = [
      me.reporting_manager_id,
      me.skip_level_manager_id,
      me.hr_contact_id,
    ].filter((id): id is string => !!id);

    const [{ data: people }, { data: team }] = await Promise.all([
      ids.length
        ? supabaseAdmin.from("employees").select("id, name").in("id", ids)
        : Promise.resolve({ data: [] as { id: string; name: string }[] }),
      me.team_id
        ? supabaseAdmin
            .from("teams")
            .select("name")
            .eq("id", me.team_id)
            .maybeSingle()
        : Promise.resolve({ data: null }),
    ]);

    const nameById = new Map(
      (people ?? []).map((p: any) => [p.id as string, p.name as string]),
    );
    const lookup = (id: string | null) =>
      id ? (nameById.get(id) ?? null) : null;

    return {
      name: me.name,
      email: me.email,
      employee_code: me.employee_code,
      phone_number: me.phone_number,
      join_date: me.join_date,
      exit_date: me.exit_date,
      status: me.status,
      active: me.active,
      team_name: (team as any)?.name ?? null,
      reporting_manager: lookup(me.reporting_manager_id),
      skip_level_manager: lookup(me.skip_level_manager_id),
      hr_contact: lookup(me.hr_contact_id),
    };
  });
