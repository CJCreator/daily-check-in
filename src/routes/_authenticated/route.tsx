import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";

import { supabase } from "@/integrations/supabase/client";
import { canReachPath } from "@/lib/nav";
import type { Role } from "@/lib/roles";

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  beforeLoad: async ({ location }) => {
    const { data, error } = await supabase.auth.getUser();
    if (error || !data.user) throw redirect({ to: "/auth" });

    // Fetch user roles and employee info to validate route reachability
    const [{ data: roleRows }, { data: employee }] = await Promise.all([
      supabase.from("user_roles").select("role").eq("user_id", data.user.id),
      supabase.from("employees").select("id").eq("user_id", data.user.id).maybeSingle(),
    ]);

    const roles = (roleRows?.map((r: { role: Role }) => r.role) ?? ["employee"]) as Role[];

    // Check if user is a skip-level manager for anyone (which unblocks /approvals)
    let skipLevelOverride = false;
    if (employee?.id) {
      const { count } = await supabase
        .from("employees")
        .select("id", { count: "exact", head: true })
        .eq("skip_level_manager_id", employee.id);
      skipLevelOverride = (count ?? 0) > 0;
    }

    if (!canReachPath(roles, location.pathname, { skipLevelOverride })) {
      throw redirect({ to: "/home" });
    }

    return { user: data.user, roles };
  },
  component: () => <Outlet />,
});
