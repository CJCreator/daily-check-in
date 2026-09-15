import { Link, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { LogOut } from "lucide-react";

import { NotificationBell } from "@/components/NotificationBell";
import { supabase } from "@/integrations/supabase/client";
import { employeesQuery, meQuery, ROLE_LABEL } from "@/lib/data";
import { getNavForRole, type NavItem } from "@/lib/nav";
import { isSkipLevelOverrider } from "@/lib/approval";
import { cn } from "@/lib/utils";

function NavLink({ to, label }: NavItem) {
  return (
    <Link
      to={to}
      className="rounded-md px-2.5 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
      activeProps={{ className: "bg-accent text-foreground font-medium" }}
    >
      {label}
    </Link>
  );
}

export function AppShell({
  title,
  actions,
  children,
  wide,
}: {
  title: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
  wide?: boolean;
}) {
  const { data: me } = useQuery(meQuery);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { data: employees = [] } = useQuery(employeesQuery);
  const roles = me?.roles ?? [];
  const skipLevelOverride = employees.some((e) =>
    isSkipLevelOverrider(e, me?.employee?.id ?? null),
  );
  const nav = getNavForRole(roles, { skipLevelOverride });

  async function signOut() {
    await queryClient.cancelQueries();
    queryClient.clear();
    await supabase.auth.signOut();
    navigate({ to: "/auth", replace: true });
  }

  return (
    <div className="min-h-screen bg-background">
      <header className="sticky top-0 z-30 border-b bg-background/95 backdrop-blur">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center gap-2 px-4 py-2.5">
          <span className="mr-2 text-sm font-semibold tracking-tight">Attendance</span>
          <nav className="flex flex-wrap items-center gap-0.5">
            {nav.map((item) => (
              <NavLink key={item.to} to={item.to} label={item.label} />
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-3">
            <div className="hidden text-right sm:block">
              <div className="text-xs font-medium leading-tight">{me?.employee?.name ?? me?.email}</div>
              <div className="text-[11px] leading-tight text-muted-foreground">
                {roles.map((r) => ROLE_LABEL[r]).join(", ") || "—"}
              </div>
            </div>
            <NotificationBell />
            <button
              onClick={signOut}
              aria-label="Sign out"
              className="rounded-md border p-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <LogOut className="size-4" />
            </button>
          </div>
        </div>
      </header>

      <main className={cn("mx-auto px-4 py-6", wide ? "max-w-[1600px]" : "max-w-3xl")}>
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-lg font-semibold tracking-tight">{title}</h1>
          {actions}
        </div>
        {children}
      </main>
    </div>
  );
}
