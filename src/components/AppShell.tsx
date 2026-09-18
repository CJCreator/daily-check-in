import { Link, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, LogOut, Menu, User, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { EmployeeProfileDialog } from "@/components/EmployeeProfileDialog";
import { NotificationBell } from "@/components/NotificationBell";
import { ThemeToggle } from "@/components/ThemeToggle";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { supabase } from "@/integrations/supabase/client";
import { isSkipLevelOverriderQuery, meQuery, ROLE_LABEL } from "@/lib/data";
import { getNavForRole, type NavItem } from "@/lib/nav";
import { HR_ADMIN_IDLE_TIMEOUT_MS, MANAGER_IDLE_TIMEOUT_MS } from "@/lib/security";
import { getTodayInIst } from "@/lib/timezone";
import { workSessionsQuery } from "@/lib/worktime";
import { cn } from "@/lib/utils";

function NavLink({ to, label, onClick }: { to: any; label: string; onClick?: () => void }) {
  return (
    <Link
      to={to}
      onClick={onClick}
      className="rounded-md px-2.5 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
      activeProps={{ className: "bg-accent text-foreground font-semibold" }}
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
  title?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
  wide?: boolean;
}) {
  const { data: me } = useQuery(meQuery);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const roles = me?.roles ?? [];
  const isSettledAlumni = me?.employee?.offboarding_status === "settled_and_archived";
  const primaryRoleBadge = isSettledAlumni
    ? "Alumni"
    : roles.includes("hr_admin")
      ? "HR / Admin"
      : roles.includes("manager")
        ? "Manager"
        : roles.includes("team_lead")
          ? "Team Lead"
          : null;
  const { data: skipLevelOverride = false } = useQuery(
    isSkipLevelOverriderQuery(me?.employee?.id),
  );
  const nav = getNavForRole(roles, { skipLevelOverride, isSettledAlumni });
  const isHr = roles.includes("hr_admin");
  const isManagerOrLead = roles.includes("manager") || roles.includes("team_lead");
  const timeoutMs = isHr
    ? HR_ADMIN_IDLE_TIMEOUT_MS
    : isManagerOrLead
      ? MANAGER_IDLE_TIMEOUT_MS
      : null;
  const today = getTodayInIst();
  const { data: sessions = [] } = useQuery(workSessionsQuery(today));
  const mySession = sessions.find((s) => s.employee_id === me?.employee?.id);
  const isClockedIn = Boolean(mySession?.check_in_at && !mySession?.check_out_at);

  const lastActivityRef = useRef(Date.now());
  const [mobileOpen, setMobileOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);

  async function signOut() {
    await queryClient.cancelQueries();
    queryClient.clear();
    await supabase.auth.signOut();
    navigate({ to: "/auth", replace: true });
  }

  useEffect(() => {
    if (!timeoutMs) return;

    const resetTimer = () => {
      lastActivityRef.current = Date.now();
    };

    const events = ["mousedown", "keydown", "scroll", "touchstart"];
    events.forEach((evt) => window.addEventListener(evt, resetTimer, { passive: true }));

    const checkInterval = setInterval(() => {
      if (Date.now() - lastActivityRef.current > timeoutMs) {
        clearInterval(checkInterval);
        const minutes = Math.round(timeoutMs / 60000);
        toast.error(`Session timed out after ${minutes} minutes of inactivity.`);
        signOut();
      }
    }, 15000);

    return () => {
      events.forEach((evt) => window.removeEventListener(evt, resetTimer));
      clearInterval(checkInterval);
    };
  }, [timeoutMs]);

  return (
    <div className="min-h-screen bg-background text-foreground antialiased">
      <header className="sticky top-0 z-30 border-b border-border bg-background/95 backdrop-blur">
        <div className="mx-auto flex max-w-[1600px] items-center justify-between gap-2 px-4 py-2">
          <div className="flex items-center gap-3">
            <button
              onClick={() => setMobileOpen(!mobileOpen)}
              className="rounded-md border p-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground lg:hidden"
              aria-label="Toggle navigation menu"
            >
              {mobileOpen ? <X className="size-4" /> : <Menu className="size-4" />}
            </button>
            <Link
              to="/home"
              className="flex items-center gap-2 text-sm font-semibold tracking-tight text-foreground transition-opacity hover:opacity-90"
            >
              <span className="flex size-5 items-center justify-center rounded bg-primary text-[10px] font-bold text-primary-foreground select-none">
                AP
              </span>
              <span>Attendance &amp; Payroll</span>
            </Link>
            <nav className="hidden lg:flex items-center gap-0.5">
              {nav.map((item) => {
                if (item.children && item.children.length > 0) {
                  return (
                    <DropdownMenu key={item.label}>
                      <DropdownMenuTrigger asChild>
                        <button className="flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground cursor-pointer">
                          <span>{item.label}</span>
                          <ChevronDown className="size-3 opacity-60" />
                        </button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="start" className="w-44 shadow-xs">
                        {item.children.map((sub) => (
                          <DropdownMenuItem key={sub.to} asChild>
                            <Link to={sub.to} className="w-full text-xs">
                              {sub.label}
                            </Link>
                          </DropdownMenuItem>
                        ))}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  );
                }
                return <NavLink key={item.to} to={item.to} label={item.label} />;
              })}
            </nav>
          </div>

          <div className="flex items-center gap-2.5">
            {me?.employee && (
              <Link
                to="/home"
                title={
                  isClockedIn
                    ? "Shift is actively running — click to view cockpit"
                    : "Not clocked in today — click to check in"
                }
                className={cn(
                  "hidden sm:flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-all hover:opacity-90 shadow-2xs",
                  isClockedIn
                    ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                    : "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
                )}
              >
                <span
                  className={cn(
                    "size-1.5 rounded-full",
                    isClockedIn ? "bg-emerald-500 animate-pulse" : "bg-amber-500",
                  )}
                />
                <span>{isClockedIn ? "Shift Active" : "Check In"}</span>
              </Link>
            )}

            <button
              type="button"
              onClick={() => setProfileOpen(true)}
              title="View your profile"
              className="hidden text-right sm:block hover:opacity-80 transition-opacity cursor-pointer text-left"
            >
              <div className="text-xs font-medium leading-tight underline decoration-dotted underline-offset-2">
                {me?.employee?.name ?? me?.email}
              </div>
              <div className="text-[11px] leading-tight text-muted-foreground">
                {roles.map((r) => ROLE_LABEL[r]).join(", ") || "—"}
              </div>
            </button>
            <ThemeToggle />
            <NotificationBell />
            <button
              onClick={signOut}
              aria-label="Sign out"
              title="Sign out"
              className="rounded-md border p-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <LogOut className="size-4" />
            </button>
          </div>
        </div>

        {/* Mobile Navigation Drawer */}
        {mobileOpen && (
          <div className="border-t border-border bg-card px-4 py-3 lg:hidden duration-200 animate-in fade-in-0 slide-in-from-top-1 ease-out">
            <nav className="flex flex-col gap-1">
              {nav.map((item) => {
                if (item.children && item.children.length > 0) {
                  return (
                    <div key={item.label} className="py-1">
                      <div className="px-2.5 py-1 text-[11px] font-semibold text-muted-foreground uppercase tracking-wider">
                        {item.label}
                      </div>
                      {item.children.map((sub) => (
                        <NavLink
                          key={sub.to}
                          to={sub.to}
                          label={sub.label}
                          onClick={() => setMobileOpen(false)}
                        />
                      ))}
                    </div>
                  );
                }
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    label={item.label}
                    onClick={() => setMobileOpen(false)}
                  />
                );
              })}
              <button
                type="button"
                onClick={() => {
                  setMobileOpen(false);
                  setProfileOpen(true);
                }}
                className="mt-2 flex items-center gap-2 rounded-md border p-2 text-xs font-medium text-foreground hover:bg-accent"
              >
                <User className="size-4" />
                <span>View My Profile</span>
              </button>
            </nav>
          </div>
        )}
      </header>

      <main className={cn("mx-auto px-4 py-6", wide ? "max-w-[1600px]" : "max-w-3xl")}>
        {(title || actions) && (
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            {title && (
              <div className="flex items-center gap-2">
                <h1 className="text-base font-semibold tracking-tight">{title}</h1>
                {primaryRoleBadge && (
                  <span className="rounded border border-border/80 bg-muted/50 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground uppercase tracking-wider select-none">
                    [{primaryRoleBadge}]
                  </span>
                )}
              </div>
            )}
            {actions}
          </div>
        )}
        {children}
      </main>

      <EmployeeProfileDialog
        open={profileOpen}
        onOpenChange={setProfileOpen}
        employeeId={me?.employee?.id ?? null}
      />
    </div>
  );
}
