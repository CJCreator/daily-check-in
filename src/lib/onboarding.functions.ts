import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const ROLES = ["employee", "team_lead", "manager", "hr_admin"] as const;
type Role = (typeof ROLES)[number];

type OnboardInput = {
  name: string;
  email: string;
  role: Role;
  teamId: string | null;
  redirectTo: string;
};

function validate(input: OnboardInput): OnboardInput {
  const name = String(input?.name ?? "").trim();
  const email = String(input?.email ?? "").trim().toLowerCase();
  const role = input?.role;
  const teamId = input?.teamId ? String(input.teamId) : null;
  const redirectTo = String(input?.redirectTo ?? "");

  if (!name || name.length > 100) throw new Error("A name is required.");
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error("A valid email is required.");
  if (!ROLES.includes(role)) throw new Error("Pick a valid role.");
  if (!/^https?:\/\//.test(redirectTo)) throw new Error("Invalid redirect.");

  return { name, email, role, teamId, redirectTo };
}

export const onboardUser = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(validate)
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;

    const { data: roleRows, error: roleError } = await supabase
      .from("user_roles")
      .select("role")
      .eq("user_id", userId);
    if (roleError) throw new Error(roleError.message);

    const roles = (roleRows ?? []).map((r) => r.role as Role);
    const isHr = roles.includes("hr_admin");
    const isManager = roles.includes("manager");
    if (!isHr && !isManager) throw new Error("You are not allowed to onboard people.");

    if (!isHr) {
      if (data.role !== "employee" && data.role !== "team_lead") {
        throw new Error("Managers can onboard employees and team leads only.");
      }
      if (!data.teamId) throw new Error("Pick one of your teams.");

      const { data: self } = await supabase
        .from("employees")
        .select("id")
        .eq("user_id", userId)
        .maybeSingle();
      if (!self) throw new Error("Your own employee record is missing.");

      const { data: covered } = await supabase
        .from("manager_teams")
        .select("team_id")
        .eq("manager_employee_id", self.id)
        .eq("team_id", data.teamId)
        .maybeSingle();
      if (!covered) throw new Error("You can only onboard into teams you manage.");
    }

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { data: existing } = await supabaseAdmin
      .from("employees")
      .select("id")
      .ilike("email", data.email)
      .maybeSingle();
    if (existing) throw new Error("Someone with that email already exists.");

    const { data: created, error: insertError } = await supabaseAdmin
      .from("employees")
      .insert({
        name: data.name,
        email: data.email,
        team_id: data.teamId,
        status: "pending",
      })
      .select("id")
      .single();
    if (insertError) throw new Error(insertError.message);

    const invite = await supabaseAdmin.auth.admin.inviteUserByEmail(data.email, {
      data: { name: data.name },
      redirectTo: data.redirectTo,
    });

    if (invite.error || !invite.data?.user) {
      await supabaseAdmin.from("employees").delete().eq("id", created.id);
      throw new Error(invite.error?.message ?? "Could not send the invitation.");
    }

    const { error: roleInsertError } = await supabaseAdmin
      .from("user_roles")
      .insert({ user_id: invite.data.user.id, role: data.role });
    if (roleInsertError) throw new Error(roleInsertError.message);

    return { ok: true as const, employeeId: created.id };
  });
