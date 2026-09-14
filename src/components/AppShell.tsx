import { Link, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { LogOut } from "lucide-react";

import { supabase } from "@/integrations/supabase/client";
import { canManage, canSeeReport, meQuery, ROLE_LABEL } from "@/lib/data";
import { cn } from "@/lib/utils";

type NavPath =
  | "/mark"
  | "/requests"
  | "/approvals"
  | "/report"
  | "/codes"
  | "/chains"
  | "/employees"
  | "/onboard"
  | "/my-payslips"
  | "/payroll-runs"
  | "/salary-rules";

function NavLink({ to, label }: { to: NavPath; label: string }) {
  return (
    <Link
      to={to}
      className="rounded-md px-3 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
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
  const roles = me?.roles ?? [];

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
          <nav className="flex items-center gap-0.5">
            <NavLink to="/mark" label="Mark" />
            <NavLink to="/requests" label="My Requests" />
            {canSeeReport(roles) && <NavLink to="/approvals" label="Approvals" />}
            {canSeeReport(roles) && <NavLink to="/report" label="Report" />}
            {canManage(roles) && <NavLink to="/codes" label="Codes" />}
            {canManage(roles) && <NavLink to="/chains" label="Chains" />}
            {canManage(roles) && <NavLink to="/employees" label="Employees" />}
            {canManage(roles) && <NavLink to="/onboard" label="Onboard" />}
            <NavLink to="/my-payslips" label="My Payslips" />
            {roles.includes("hr_admin") && <NavLink to="/payroll-runs" label="Payroll" />}
            {roles.includes("hr_admin") && <NavLink to="/salary-rules" label="Salary Rules" />}
          </nav>
          <div className="ml-auto flex items-center gap-3">
            <div className="hidden text-right sm:block">
              <div className="text-xs font-medium leading-tight">{me?.employee?.name ?? me?.email}</div>
              <div className="text-[11px] leading-tight text-muted-foreground">
                {roles.map((r) => ROLE_LABEL[r]).join(", ") || "—"}
              </div>
            </div>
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
