import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";

import { supabase } from "@/integrations/supabase/client";
import { canReachPath } from "@/lib/nav";
import type { Role } from "@/lib/roles";

// Note on ssr: false:
// Supabase auth sessions in this app are stored client-side in localStorage (and brokered
// via postMessage in Lovable iframe preview mode), not in HTTP-only cookies forwarded to the server.
// During SSR (server-side rendering), the server process has no window/localStorage access,
// so supabase.auth.getUser() in beforeLoad always returns null and redirects unauthenticated.
// Enabling SSR here would cause false redirects to /auth or hydration mismatches on cold loads.
// Instead, ssr: false keeps auth validation on the client while pendingComponent renders a lightweight
// AppShell skeleton instantly, eliminating blank white screens before auth resolution.
export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  pendingComponent: AuthenticatedPendingSkeleton,
  beforeLoad: async ({ location }) => {
    const { data, error } = await supabase.auth.getUser();
    if (error || !data.user) throw redirect({ to: "/auth" });

    // Fetch user roles and employee info to validate route reachability
    const [{ data: roleRows }, { data: employee }] = await Promise.all([
      supabase.from("user_roles").select("role").eq("user_id", data.user.id),
      supabase
        .from("employees")
        .select("id, offboarding_status")
        .eq("user_id", data.user.id)
        .maybeSingle(),
    ]);

    const roles = (roleRows?.map((r: { role: Role }) => r.role) ?? ["employee"]) as Role[];
    const isSettledAlumni = employee?.offboarding_status === "settled_and_archived";

    // Alumni may only access three pages — enforce before role-based guard.
    const ALUMNI_ALLOWED = ["/home", "/my-payslips", "/profile"];
    if (
      isSettledAlumni &&
      !ALUMNI_ALLOWED.some(
        (p) => location.pathname === p || location.pathname.startsWith(p + "/"),
      )
    ) {
      throw redirect({ to: "/home" });
    }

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

    return { user: data.user, roles, isSettledAlumni };
  },
  component: () => <Outlet />,
});

function AuthenticatedPendingSkeleton() {
  return (
    <div className="min-h-screen bg-background text-foreground" data-testid="authenticated-pending-skeleton">
      <header className="sticky top-0 z-30 flex h-12 w-full items-center justify-between border-b bg-background/95 px-4 backdrop-blur">
        <div className="flex items-center gap-3">
          <div className="h-6 w-28 animate-pulse rounded bg-muted" />
          <div className="hidden md:flex items-center gap-2">
            <div className="h-4 w-12 animate-pulse rounded bg-muted" />
            <div className="h-4 w-20 animate-pulse rounded bg-muted" />
            <div className="h-4 w-16 animate-pulse rounded bg-muted" />
          </div>
        </div>
        <div className="flex items-center gap-2">
          <div className="h-7 w-7 animate-pulse rounded-full bg-muted" />
          <div className="h-7 w-16 animate-pulse rounded bg-muted" />
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-6 space-y-4">
        <div className="flex items-center justify-between">
          <div className="h-7 w-48 animate-pulse rounded bg-muted" />
          <div className="h-8 w-24 animate-pulse rounded bg-muted" />
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="h-20 animate-pulse rounded-lg border bg-card/40" />
          <div className="h-20 animate-pulse rounded-lg border bg-card/40" />
          <div className="h-20 animate-pulse rounded-lg border bg-card/40" />
          <div className="h-20 animate-pulse rounded-lg border bg-card/40" />
        </div>
        <div className="h-64 animate-pulse rounded-lg border bg-card/40" />
      </main>
    </div>
  );
}
