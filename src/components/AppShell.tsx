import { Link, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { LogOut, Menu, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { NotificationBell } from "@/components/NotificationBell";
import { ThemeToggle } from "@/components/ThemeToggle";
import { supabase } from "@/integrations/supabase/client";
import { employeesQuery, meQuery, ROLE_LABEL } from "@/lib/data";
import { getNavForRole, type NavItem } from "@/lib/nav";
import { isSkipLevelOverrider } from "@/lib/approval";
import { PRIVILEGED_IDLE_TIMEOUT_MS } from "@/lib/security";
import { cn } from "@/lib/utils";

function NavLink({ to, label, onClick }: NavItem & { onClick?: () => void }) {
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
  const isHr = roles.includes("hr_admin");
  const lastActivityRef = useRef(Date.now());
  const [mobileOpen, setMobileOpen] = useState(false);

  async function signOut() {
    await queryClient.cancelQueries();
    queryClient.clear();
    await supabase.auth.signOut();
    navigate({ to: "/auth", replace: true });
  }

  useEffect(() => {
    if (!isHr) return;

    const resetTimer = () => {
      lastActivityRef.current = Date.now();
    };

    const events = ["mousedown", "keydown", "scroll", "touchstart"];
    events.forEach((evt) => window.addEventListener(evt, resetTimer, { passive: true }));

    const checkInterval = setInterval(() => {
      if (Date.now() - lastActivityRef.current > PRIVILEGED_IDLE_TIMEOUT_MS) {
        clearInterval(checkInterval);
        toast.error("Session timed out after 30 minutes of inactivity.");
        signOut();
      }
    }, 15000);

    return () => {
      events.forEach((evt) => window.removeEventListener(evt, resetTimer));
      clearInterval(checkInterval);
    };
  }, [isHr]);

  return (
    <div className="min-h-screen bg-background text-foreground antialiased">
      <header className="sticky top-0 z-30 border-b bg-background/95 backdrop-blur">
        <div className="mx-auto flex max-w-[1600px] items-center justify-between gap-2 px-4 py-2">
          <div className="flex items-center gap-3">
            <button
              onClick={() => setMobileOpen(!mobileOpen)}
              className="rounded-md border p-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground md:hidden"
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
            <nav className="hidden md:flex items-center gap-0.5">
              {nav.map((item) => (
                <NavLink key={item.to} to={item.to} label={item.label} />
              ))}
            </nav>
          </div>

          <div className="flex items-center gap-2">
            <div className="hidden text-right sm:block">
              <div className="text-xs font-medium leading-tight">
                {me?.employee?.name ?? me?.email}
              </div>
              <div className="text-[11px] leading-tight text-muted-foreground">
                {roles.map((r) => ROLE_LABEL[r]).join(", ") || "—"}
              </div>
            </div>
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
          <div className="border-t bg-card px-4 py-3 md:hidden">
            <nav className="flex flex-col gap-1">
              {nav.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  label={item.label}
                  onClick={() => setMobileOpen(false)}
                />
              ))}
            </nav>
          </div>
        )}
      </header>

      <main className={cn("mx-auto px-4 py-6", wide ? "max-w-[1600px]" : "max-w-3xl")}>
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-base font-semibold tracking-tight">{title}</h1>
          {actions}
        </div>
        {children}
      </main>
    </div>
  );
}
