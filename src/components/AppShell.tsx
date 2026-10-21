import logoMark from "@/assets/logo-mark-cropped.png";
import { Link, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, LogOut, Menu, User, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { EmployeeProfileDialog } from "@/components/EmployeeProfileDialog";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { NotificationBell } from "@/components/NotificationBell";
import { ThemeToggle } from "@/components/ThemeToggle";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { supabase } from "@/integrations/supabase/client";
import {
  companyProfileQuery,
  isSkipLevelOverriderQuery,
  meQuery,
  resolveRoleLabel,
  ROLE_LABEL,
} from "@/lib/data";
import { getNavForRole, type NavItem } from "@/lib/nav";
import {
  HR_ADMIN_IDLE_TIMEOUT_MS,
  MANAGER_IDLE_TIMEOUT_MS,
} from "@/lib/security";
import { getTodayInIst } from "@/lib/timezone";
import { myWorkSessionQuery } from "@/lib/worktime";
import { cn } from "@/lib/utils";
import { ShiftStatusBadge } from "@/components/ui/shift-status-badge";

function NavLink({
  to,
  label,
  onClick,
}: {
  to: any;
  label: string;
  onClick?: () => void;
}) {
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
  const { data: profile } = useQuery(companyProfileQuery);
  const aliases =
    (profile?.display_aliases as Record<string, string> | undefined) ?? null;

  const isSettledAlumni =
    me?.employee?.offboarding_status === "settled_and_archived";
  const primaryRoleBadge = isSettledAlumni
    ? "Alumni"
    : roles.includes("hr_admin")
      ? resolveRoleLabel("hr_admin", aliases)
      : roles.includes("manager")
        ? resolveRoleLabel("manager", aliases)
        : roles.includes("team_lead")
          ? resolveRoleLabel("team_lead", aliases)
          : null;
  const { data: skipLevelOverride = false } = useQuery(
    isSkipLevelOverriderQuery(me?.employee?.id),
  );
  const nav = getNavForRole(roles, { skipLevelOverride, isSettledAlumni });
  const isHr = roles.includes("hr_admin");
  const isManagerOrLead =
    roles.includes("manager") || roles.includes("team_lead");
  const timeoutMs = isHr
    ? HR_ADMIN_IDLE_TIMEOUT_MS
    : isManagerOrLead
      ? MANAGER_IDLE_TIMEOUT_MS
      : null;
  const today = getTodayInIst();
  const { data: mySession = null } = useQuery(
    myWorkSessionQuery(today, me?.employee?.id),
  );
  const isClockedIn = Boolean(
    mySession?.check_in_at && !mySession?.check_out_at,
  );

  const lastActivityRef = useRef(Date.now());
  const [mobileOpen, setMobileOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [logoFailed, setLogoFailed] = useState(false);
  const [countdownSeconds, setCountdownSeconds] = useState<number | null>(null);
  const navToggleRef = useRef<HTMLButtonElement>(null);
  const drawerRef = useRef<HTMLDivElement>(null);

  // F77: the mobile/sub-1400px drawer needs Escape-to-close (returning focus
  // to the toggle) and focus moved to its first link on open, matching the
  // Sheet/Dialog primitives used elsewhere in the app.
  useEffect(() => {
    if (!mobileOpen) return;

    const firstLink =
      drawerRef.current?.querySelector<HTMLElement>("a, button");
    firstLink?.focus();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setMobileOpen(false);
        navToggleRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mobileOpen]);

  async function signOut() {
    await queryClient.cancelQueries();
    queryClient.clear();
    await supabase.auth.signOut();
    navigate({ to: "/auth", replace: true });
  }

  const signOutRef = useRef(signOut);
  signOutRef.current = signOut;

  useEffect(() => {
    if (!timeoutMs) return;

    const WARNING_WINDOW_MS = 60000;

    // F32: the idle timer used to be per-tab, so an idle second tab would
    // sign the whole session out while the user was active in another.
    // Broadcast local activity to every tab sharing this origin (and read
    // it back) so any tab's activity resets every tab's timer.
    const ACTIVITY_KEY = "app:last-activity-at";
    const channel =
      typeof BroadcastChannel !== "undefined"
        ? new BroadcastChannel("app-idle-activity")
        : null;

    const recordActivity = (broadcast: boolean) => {
      lastActivityRef.current = Date.now();
      setCountdownSeconds(null);
      if (!broadcast) return;
      try {
        window.localStorage.setItem(
          ACTIVITY_KEY,
          String(lastActivityRef.current),
        );
      } catch {
        // localStorage unavailable (private mode, quota) — BroadcastChannel still works
      }
      channel?.postMessage(lastActivityRef.current);
    };

    const resetTimer = () => recordActivity(true);

    const onChannelMessage = (e: MessageEvent<number>) => {
      if (typeof e.data === "number" && e.data > lastActivityRef.current) {
        lastActivityRef.current = e.data;
        setCountdownSeconds(null);
      }
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key !== ACTIVITY_KEY || !e.newValue) return;
      const ts = Number(e.newValue);
      if (Number.isFinite(ts) && ts > lastActivityRef.current) {
        lastActivityRef.current = ts;
        setCountdownSeconds(null);
      }
    };

    channel?.addEventListener("message", onChannelMessage);
    window.addEventListener("storage", onStorage);

    const events = ["mousedown", "keydown", "scroll", "touchstart"];
    events.forEach((evt) =>
      window.addEventListener(evt, resetTimer, { passive: true }),
    );

    const checkInterval = setInterval(() => {
      const elapsed = Date.now() - lastActivityRef.current;
      const remainingMs = timeoutMs - elapsed;

      if (remainingMs <= 0) {
        clearInterval(checkInterval);
        setCountdownSeconds(null);
        const minutes = Math.round(timeoutMs / 60000);
        toast.error(
          `Session timed out after ${minutes} minutes of inactivity.`,
        );
        signOutRef.current();
      } else if (remainingMs <= WARNING_WINDOW_MS) {
        setCountdownSeconds(Math.ceil(remainingMs / 1000));
      } else {
        setCountdownSeconds((prev) => (prev !== null ? null : prev));
      }
    }, 1000);

    return () => {
      events.forEach((evt) => window.removeEventListener(evt, resetTimer));
      channel?.removeEventListener("message", onChannelMessage);
      channel?.close();
      window.removeEventListener("storage", onStorage);
      clearInterval(checkInterval);
    };
  }, [timeoutMs]);

  return (
    <div className="min-h-screen bg-background text-foreground antialiased">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-md focus:bg-primary focus:px-4 focus:py-2.5 focus:text-xs focus:font-semibold focus:text-primary-foreground focus:shadow-xs focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2"
      >
        Skip to main content
      </a>
      <header className="sticky top-0 z-30 border-b border-border bg-background/95 backdrop-blur">
        <div className="mx-auto flex max-w-[1600px] items-center justify-between gap-2 px-4 py-2">
          <div className="flex items-center gap-3">
            <button
              ref={navToggleRef}
              onClick={() => setMobileOpen(!mobileOpen)}
              className="h-11 w-11 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-md border text-muted-foreground transition-colors hover:bg-accent hover:text-foreground min-[1400px]:hidden"
              aria-label="Toggle navigation menu"
              aria-expanded={mobileOpen}
              aria-controls="mobile-nav-drawer"
            >
              {mobileOpen ? (
                <X className="size-4" />
              ) : (
                <Menu className="size-4" />
              )}
            </button>
            <Link
              to="/home"
              className="flex items-center gap-2 text-sm font-semibold tracking-tight text-foreground transition-opacity hover:opacity-90"
            >
              {profile?.logo_url && !logoFailed ? (
                <img
                  src={profile.logo_url}
                  alt=""
                  className="size-5 rounded object-contain select-none"
                  onError={() => setLogoFailed(true)}
                />
              ) : (
                <img
                  src={logoMark}
                  alt=""
                  width={618}
                  height={611}
                  className="size-6 object-contain select-none dark:brightness-0 dark:invert"
                />
              )}
              <span className="hidden whitespace-nowrap sm:inline">
                Attendance &amp; Payroll
              </span>
            </Link>
            <nav className="hidden min-[1400px]:flex items-center gap-0.5">
              {nav.map((item) => {
                if (item.children && item.children.length > 0) {
                  return (
                    <DropdownMenu key={item.label}>
                      <DropdownMenuTrigger asChild>
                        <button className="flex items-center gap-1 whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground cursor-pointer">
                          <span>{item.label}</span>
                          <ChevronDown className="size-3 opacity-60" />
                        </button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent
                        align="start"
                        className="w-44 shadow-xs"
                      >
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
                return (
                  <NavLink key={item.to} to={item.to} label={item.label} />
                );
              })}
            </nav>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2.5">
            {me?.employee && (
              <Link
                to="/home"
                title={
                  isClockedIn
                    ? "Shift is actively running — click to view cockpit"
                    : "Not clocked in today — click to check in"
                }
                className="hidden min-[360px]:inline-flex hover:opacity-90 transition-opacity"
              >
                <ShiftStatusBadge active={isClockedIn} />
              </Link>
            )}

            <button
              type="button"
              onClick={() => setProfileOpen(true)}
              title="View your profile"
              className="hidden max-w-[9rem] text-right sm:block hover:opacity-80 transition-opacity cursor-pointer text-left"
            >
              <div className="truncate text-xs font-medium leading-tight underline decoration-dotted underline-offset-2">
                {me?.employee?.name ?? me?.email}
              </div>
              <div className="truncate text-[11px] leading-tight text-muted-foreground">
                {roles.map((r) => resolveRoleLabel(r, aliases)).join(", ") ||
                  "—"}
              </div>
            </button>
            <ThemeToggle />
            <NotificationBell />
            <button
              onClick={signOut}
              aria-label="Sign out"
              title="Sign out"
              className="h-11 w-11 min-h-[44px] min-w-[44px] flex shrink-0 items-center justify-center rounded-md border text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <LogOut className="size-4" />
            </button>
          </div>
        </div>

        {/* Mobile / sub-1400px Navigation Drawer */}
        {mobileOpen && (
          <div
            id="mobile-nav-drawer"
            role="dialog"
            aria-modal="true"
            aria-label="Navigation menu"
            ref={drawerRef}
            className="border-t border-border bg-card px-4 py-3 min-[1400px]:hidden duration-200 animate-in fade-in-0 slide-in-from-top-1 ease-out"
          >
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

      <main
        id="main-content"
        tabIndex={-1}
        className={cn(
          "mx-auto px-4 py-6 outline-none",
          wide ? "max-w-[1600px]" : "max-w-3xl",
        )}
      >
        {(title || actions) && (
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            {title && (
              <div className="flex items-center gap-2">
                <h1 className="text-base font-semibold tracking-tight">
                  {title}
                </h1>
                {primaryRoleBadge && (
                  <span className="rounded border border-border/80 bg-muted/50 px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground uppercase tracking-wider select-none">
                    [{primaryRoleBadge}]
                  </span>
                )}
              </div>
            )}
            {actions}
          </div>
        )}
        <ErrorBoundary
          boundaryName="AppShellContentBoundary"
          onReset={() => {
            queryClient.invalidateQueries();
          }}
        >
          {children}
        </ErrorBoundary>
      </main>

      <EmployeeProfileDialog
        open={profileOpen}
        onOpenChange={setProfileOpen}
        employeeId={me?.employee?.id ?? null}
      />

      <Dialog
        open={countdownSeconds !== null}
        onOpenChange={(open) => {
          if (!open) {
            lastActivityRef.current = Date.now();
            setCountdownSeconds(null);
          }
        }}
      >
        <DialogContent
          className="sm:max-w-md"
          onPointerDownOutside={(e) => e.preventDefault()}
        >
          <DialogHeader>
            <DialogTitle>Session Inactivity Warning</DialogTitle>
            <DialogDescription>
              You have been inactive. For your security, your session will
              automatically log out in{" "}
              <span className="font-semibold text-foreground">
                {countdownSeconds ?? 60} second
                {(countdownSeconds ?? 60) === 1 ? "" : "s"}
              </span>
              .
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="flex flex-row justify-end gap-2 pt-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setCountdownSeconds(null);
                signOutRef.current();
              }}
            >
              Sign Out
            </Button>
            <Button
              size="sm"
              onClick={() => {
                lastActivityRef.current = Date.now();
                setCountdownSeconds(null);
              }}
            >
              Stay Signed In
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
