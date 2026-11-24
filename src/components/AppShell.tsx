import * as React from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import logoMark from "@/assets/logo-mark-cropped.png";
import { isArchivedStatus } from "@/lib/fnf";
import { Link, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CalendarCheck,
  CheckSquare,
  ChevronDown,
  FileText,
  Home,
  LayoutGrid,
  LogOut,
  Menu,
  Search,
  User,
  Wallet,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { CommandPalette } from "@/components/CommandPalette";
import { LeaveSheetHost } from "@/components/leave/LeaveSheetHost";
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
  codesQuery,
  companyProfileQuery,
  dayEntriesQuery,
  isSkipLevelOverriderQuery,
  meQuery,
  monthEntriesQuery,
  myPayslipsQuery,
  myRequestsQuery,
  resolveRoleLabel,
  scopedRequestsQuery,
} from "@/lib/data";
import { clearPendingRecords } from "@/lib/pending-store";
import { roleLabelFor } from "@/lib/roles";
import { getManageHubs, getPrimaryNav } from "@/lib/nav";
import {
  HR_ADMIN_IDLE_TIMEOUT_MS,
  MANAGER_IDLE_TIMEOUT_MS,
} from "@/lib/security";
import { holdsAtLeast, roleGrantsAtLeast } from "@/lib/permissions";
import { getTodayInIst } from "@/lib/timezone";
import { currentMonthKey } from "@/lib/month";
import { myWorkSessionQuery } from "@/lib/worktime";
import { cn } from "@/lib/utils";
import { ShiftStatusBadge } from "@/components/ui/shift-status-badge";

function NavLink({
  to,
  label,
  onClick,
  onPrefetch,
}: {
  to: any;
  label: string;
  onClick?: () => void;
  onPrefetch?: () => void;
}) {
  return (
    <Link
      to={to}
      onClick={onClick}
      onMouseEnter={onPrefetch}
      onFocus={onPrefetch}
      className="rounded-md px-2.5 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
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

  const isSettledAlumni = isArchivedStatus(me?.employee?.offboarding_status);
  const primaryRoleBadge = isSettledAlumni
    ? "Alumni"
    : roleLabelFor(roles, aliases);
  const { data: skipLevelOverride = false } = useQuery(
    isSkipLevelOverriderQuery(me?.employee?.id),
  );

  // New IA (Ticket 05): 5 primary daily destinations + Manage launcher hubs
  const primaryNav = getPrimaryNav(roles, {
    skipLevelOverride,
    isSettledAlumni,
  });
  const manageHubs = getManageHubs(roles);
  const canApprove =
    holdsAtLeast(roles, "request.approve", "team") || skipLevelOverride;

  const isHr = holdsAtLeast(roles, "people.edit", "org");
  const isManagerOrLead =
    roleGrantsAtLeast(roles, "manager", "request.approve", "managed") ||
    roleGrantsAtLeast(roles, "team_lead", "request.approve", "team");
  const timeoutMs = isHr
    ? HR_ADMIN_IDLE_TIMEOUT_MS
    : isManagerOrLead
      ? MANAGER_IDLE_TIMEOUT_MS
      : null;
  const today = getTodayInIst();
  const currentMonth = currentMonthKey();
  const employeeId = me?.employee?.id;

  const { data: mySession = null } = useQuery(
    myWorkSessionQuery(today, me?.employee?.id),
  );
  const isClockedIn = Boolean(
    mySession?.check_in_at && !mySession?.check_out_at,
  );

  // Intent prefetching for core routes (Ticket 06)
  const handlePrefetch = (path: string) => {
    switch (path) {
      case "/home":
        void queryClient.prefetchQuery(dayEntriesQuery(today));
        break;
      case "/mark":
        void queryClient.prefetchQuery(codesQuery);
        if (employeeId) {
          void queryClient.prefetchQuery(
            monthEntriesQuery(currentMonth, employeeId),
          );
        }
        break;
      case "/requests":
        if (employeeId) {
          void queryClient.prefetchQuery(myRequestsQuery(employeeId));
        }
        break;
      case "/approvals":
        void queryClient.prefetchQuery(scopedRequestsQuery);
        break;
      case "/my-payslips":
        if (employeeId) {
          void queryClient.prefetchQuery(myPayslipsQuery(employeeId));
        }
        break;
    }
  };

  const lastActivityRef = useRef(Date.now());
  const [mobileOpen, setMobileOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [selectedPersonId, setSelectedPersonId] = useState<string | null>(null);
  const [logoFailed, setLogoFailed] = useState(false);
  const [countdownSeconds, setCountdownSeconds] = useState<number | null>(null);
  const navToggleRef = useRef<HTMLButtonElement>(null);
  const drawerRef = useRef<HTMLDivElement>(null);

  // Global Cmd+K / Ctrl+K keyboard shortcut
  useEffect(() => {
    const handlePaletteShortcut = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", handlePaletteShortcut);
    return () => window.removeEventListener("keydown", handlePaletteShortcut);
  }, []);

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
    // Read the user id before the cache is cleared; clears only this user's pending records.
    clearPendingRecords(queryClient.getQueryData(meQuery.queryKey)?.userId);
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
        // localStorage unavailable (private mode, quota)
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
            {/* Nav toggle button below 1400px (F71: replaces the old lg:hidden toggle that overflowed at 1024–1366px) */}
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
              onMouseEnter={() => handlePrefetch("/home")}
              className="flex items-center gap-2 text-sm font-semibold tracking-tight text-foreground transition-opacity hover:opacity-90"
            >
              {profile?.logo_url && !logoFailed ? (
                <img
                  src={profile.logo_url}
                  alt=""
                  width={24}
                  height={24}
                  className="size-5 rounded object-contain select-none"
                  onError={() => setLogoFailed(true)}
                />
              ) : (
                <img
                  src={logoMark}
                  alt=""
                  width={24}
                  height={24}
                  className="size-6 object-contain select-none dark:brightness-0 dark:invert"
                />
              )}
              <span className="hidden whitespace-nowrap sm:inline">
                CheckInDaily
              </span>
            </Link>

            {/* Desktop Navigation starting at 1400px without wrapping (F71) */}
            <nav className="hidden min-[1400px]:flex items-center gap-1">
              {primaryNav.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  label={item.label}
                  onPrefetch={() => handlePrefetch(item.to)}
                />
              ))}

              {/* Manage Launcher Hubs for Managers and HR */}
              {manageHubs.length > 0 && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button
                      className="flex items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-semibold text-muted-foreground transition-colors hover:bg-accent hover:text-foreground cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      aria-label="Open management launcher"
                    >
                      <LayoutGrid className="size-3.5 text-primary" />
                      <span>Manage</span>
                      <ChevronDown className="size-3 opacity-60" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent
                    align="start"
                    className="w-80 p-3 shadow-sm border bg-popover"
                  >
                    <div className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider px-2 pb-2 border-b">
                      Management Hubs
                    </div>
                    <div className="grid grid-cols-2 gap-3 pt-2">
                      {manageHubs.map((hub) => (
                        <div key={hub.id} className="space-y-1">
                          <div className="px-2 text-xs font-semibold text-foreground">
                            {hub.label}
                          </div>
                          <div className="space-y-0.5">
                            {hub.links.map((link) => (
                              <DropdownMenuItem key={link.to} asChild>
                                <Link
                                  to={link.to}
                                  className="w-full text-xs cursor-pointer rounded px-2 py-1 hover:bg-accent"
                                >
                                  {link.label}
                                </Link>
                              </DropdownMenuItem>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </nav>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2.5">
            {/* Command Palette Trigger (Cmd+K / Ctrl+K) */}
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              className="flex items-center gap-1.5 rounded-md border border-input bg-background/50 px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground cursor-pointer min-h-[44px]"
              aria-label="Open command palette"
              title="Search and commands (⌘K or Ctrl+K)"
            >
              <Search className="size-3.5" />
              <span className="hidden md:inline">Search...</span>
              <kbd className="hidden md:inline-flex pointer-events-none h-4 select-none items-center gap-0.5 rounded border bg-muted px-1 font-mono text-[11px] font-medium text-muted-foreground">
                ⌘K
              </kbd>
            </button>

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

        {/* Mobile / Tablet Drawer (Ticket 05 & Ticket 26) */}
        <DialogPrimitive.Root open={mobileOpen} onOpenChange={setMobileOpen}>
          {mobileOpen && (
            <DialogPrimitive.Content
              id="mobile-nav-drawer"
              role="dialog"
              aria-modal="true"
              aria-label="Navigation menu"
              ref={drawerRef}
              className="border-t border-border bg-card px-4 py-3 min-[1400px]:hidden duration-200 animate-in fade-in-0 slide-in-from-top-1 ease-out"
            >
              <DialogPrimitive.Title className="sr-only">
                Navigation menu
              </DialogPrimitive.Title>
              <DialogPrimitive.Description className="sr-only">
                Main navigation links
              </DialogPrimitive.Description>
              <nav className="flex flex-col gap-1">
                <div className="px-2.5 py-1 text-[11px] font-semibold text-muted-foreground uppercase tracking-wider">
                  Daily Destinations
                </div>
                {primaryNav.map((item) => (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    label={item.label}
                    onClick={() => setMobileOpen(false)}
                    onPrefetch={() => handlePrefetch(item.to)}
                  />
                ))}

                {manageHubs.length > 0 && (
                  <div className="pt-2">
                    <div className="px-2.5 py-1 text-[11px] font-semibold text-muted-foreground uppercase tracking-wider">
                      Management Hubs
                    </div>
                    {manageHubs.map((hub) => (
                      <div key={hub.id} className="py-1">
                        <div className="px-2.5 text-xs font-semibold text-foreground">
                          {hub.label}
                        </div>
                        <div className="flex flex-col gap-0.5 pt-0.5">
                          {hub.links.map((link) => (
                            <NavLink
                              key={link.to}
                              to={link.to}
                              label={link.label}
                              onClick={() => setMobileOpen(false)}
                            />
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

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
            </DialogPrimitive.Content>
          )}
        </DialogPrimitive.Root>
      </header>

      {/* Main Content Area */}
      <main
        id="main-content"
        tabIndex={-1}
        className={cn(
          "mx-auto px-4 pt-6 pb-20 lg:pb-6 outline-none",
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

      {/* Mobile 5-Item Bottom Bar (Ticket 05) */}
      <nav
        aria-label="Mobile primary navigation"
        className="fixed bottom-0 left-0 right-0 z-40 flex h-14 items-center justify-around border-t border-border bg-background/95 backdrop-blur px-2 pb-[env(safe-area-inset-bottom)] md:hidden"
      >
        <Link
          to={"/home" as any}
          onMouseEnter={() => handlePrefetch("/home")}
          className="flex flex-1 flex-col items-center justify-center py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          activeProps={{ className: "text-primary font-semibold" }}
        >
          <Home className="size-4" />
          <span>Home</span>
        </Link>
        <Link
          to={"/mark" as any}
          onMouseEnter={() => handlePrefetch("/mark")}
          className="flex flex-1 flex-col items-center justify-center py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          activeProps={{ className: "text-primary font-semibold" }}
        >
          <CalendarCheck className="size-4" />
          <span>Attendance</span>
        </Link>
        <Link
          to={"/requests" as any}
          onMouseEnter={() => handlePrefetch("/requests")}
          className="flex flex-1 flex-col items-center justify-center py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          activeProps={{ className: "text-primary font-semibold" }}
        >
          <FileText className="size-4" />
          <span>Requests</span>
        </Link>
        {canApprove ? (
          <Link
            to={"/approvals" as any}
            onMouseEnter={() => handlePrefetch("/approvals")}
            className="flex flex-1 flex-col items-center justify-center py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            activeProps={{ className: "text-primary font-semibold" }}
          >
            <CheckSquare className="size-4" />
            <span>Approvals</span>
          </Link>
        ) : (
          <Link
            to={"/my-payslips" as any}
            onMouseEnter={() => handlePrefetch("/my-payslips")}
            className="flex flex-1 flex-col items-center justify-center py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            activeProps={{ className: "text-primary font-semibold" }}
          >
            <Wallet className="size-4" />
            <span>Payslips</span>
          </Link>
        )}
        <button
          type="button"
          onClick={() => setMobileOpen(!mobileOpen)}
          className={cn(
            "flex flex-1 flex-col items-center justify-center py-1 text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
            mobileOpen
              ? "text-primary font-semibold"
              : "text-muted-foreground hover:text-foreground",
          )}
          aria-label="Toggle navigation drawer"
          aria-expanded={mobileOpen}
        >
          <LayoutGrid className="size-4" />
          <span>{manageHubs.length > 0 ? "Manage" : "More"}</span>
        </button>
      </nav>

      <EmployeeProfileDialog
        open={profileOpen}
        onOpenChange={(open) => {
          setProfileOpen(open);
          if (!open) setSelectedPersonId(null);
        }}
        employeeId={selectedPersonId ?? me?.employee?.id ?? null}
      />

      {/* Global Command Palette (Cmd+K / Ctrl+K) */}
      <CommandPalette
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        onSelectPerson={(id) => {
          setSelectedPersonId(id);
          setProfileOpen(true);
        }}
      />

      {/* The one leave sheet; open it with useLeaveSheet() */}
      <LeaveSheetHost />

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
