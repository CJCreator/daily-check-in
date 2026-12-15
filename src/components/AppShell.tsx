import * as React from "react";
import logoMark from "@/assets/logo-mark-cropped.png";
import { isArchivedStatus } from "@/lib/fnf";
import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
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
  ShieldAlert,
  User,
  Wallet,
  WifiOff,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { CommandPalette } from "@/components/CommandPalette";
import { announce } from "@/components/LiveAnnouncer";
import { LeaveSheetHost } from "@/components/leave/LeaveSheetHost";
import { EmployeeProfileDialog } from "@/components/EmployeeProfileDialog";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { NotificationBell } from "@/components/NotificationBell";
import { ThemeToggle } from "@/components/ThemeToggle";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "@/components/ui/sheet";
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
import {
  ACCESS_DENIED_NOTICE,
  takeAccessDeniedNotice,
} from "@/lib/session-return";
import { clearPendingRecords, countPendingRecords } from "@/lib/pending-store";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  findNavRoute,
  getContentLayout,
  getLauncherLabel,
  getManageHubs,
  getMobileBarNav,
  getPageTitle,
  getPrimaryNavSplit,
  type NavPath,
} from "@/lib/nav";
import {
  HR_ADMIN_IDLE_TIMEOUT_MS,
  MANAGER_IDLE_TIMEOUT_MS,
} from "@/lib/security";
import { holdsAtLeast, roleGrantsAtLeast } from "@/lib/permissions";
import { hasRole } from "@/lib/roles";
import { getTodayInIst } from "@/lib/timezone";
import { currentMonthKey } from "@/lib/month";
import { myWorkSessionQuery } from "@/lib/worktime";
import { cn } from "@/lib/utils";
import { ShiftStatusBadge } from "@/components/ui/shift-status-badge";

/** Employees are signed out after 8 idle hours (HR and managers have shorter timeouts in security.ts). */
const EMPLOYEE_IDLE_TIMEOUT_MS = 8 * 60 * 60 * 1000;

const BAR_ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  "/home": Home,
  "/mark": CalendarCheck,
  "/requests": FileText,
  "/approvals": CheckSquare,
  "/my-payslips": Wallet,
  "/my-documents": FileText,
  "/profile": User,
};

function NavLink({
  to,
  label,
  onClick,
  onPrefetch,
  className,
}: {
  to: NavPath;
  label: string;
  onClick?: () => void;
  onPrefetch?: () => void;
  className?: string;
}) {
  return (
    <Link
      to={to}
      onClick={onClick}
      onMouseEnter={onPrefetch}
      onFocus={onPrefetch}
      className={cn(
        "rounded-md px-2.5 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        className,
      )}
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
  const { data: skipLevelOverride = false } = useQuery(
    isSkipLevelOverriderQuery(me?.employee?.id),
  );
  const pathname = useRouterState({ select: (s) => s.location.pathname });

  // One menu list drives the header, the mobile bar, the headings and the page width.
  const navOpts = { skipLevelOverride, isSettledAlumni };
  // `main` always shows in the header. `more` (Payslips, Documents) folds into a menu on laptop widths.
  const { main: mainNav, more: moreNav } = getPrimaryNavSplit(roles, navOpts);
  const primaryNav = [...mainNav, ...moreNav];
  const mobileBarNav = getMobileBarNav(roles, navOpts);
  const manageHubs = getManageHubs(roles, navOpts);
  const launcherLabel = getLauncherLabel(manageHubs);
  // The menu decides the heading and the width; a page the menu does not list keeps what it passed.
  const pageTitle = getPageTitle(pathname, navOpts) ?? title;
  const isWide = findNavRoute(pathname)
    ? getContentLayout(pathname) === "wide"
    : Boolean(wide);

  const isHr = holdsAtLeast(roles, "people.edit", "org");
  const isManagerOrLead =
    roleGrantsAtLeast(roles, "manager", "request.approve", "managed") ||
    roleGrantsAtLeast(roles, "team_lead", "request.approve", "team");
  // HR and Admin share the HR timeout (owner decision); managers keep theirs; everyone else
  // (employees) is signed out after 8 idle hours.
  const isAdmin = hasRole(roles, "admin");
  const timeoutMs =
    isHr || isAdmin
      ? HR_ADMIN_IDLE_TIMEOUT_MS
      : isManagerOrLead
        ? MANAGER_IDLE_TIMEOUT_MS
        : EMPLOYEE_IDLE_TIMEOUT_MS;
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
  // Set when a manual sign-out is waiting on the "not uploaded yet" confirmation.
  const [pendingSignOutCount, setPendingSignOutCount] = useState<number | null>(
    null,
  );
  const [selectedPersonId, setSelectedPersonId] = useState<string | null>(null);
  const [logoFailed, setLogoFailed] = useState(false);
  const [countdownSeconds, setCountdownSeconds] = useState<number | null>(null);
  const [accessNotice, setAccessNotice] = useState(false);
  const [isOffline, setIsOffline] = useState(false);
  // "Ctrl K" until we know the person is on a Mac.
  const [isMac, setIsMac] = useState(false);
  const shortcutLabel = isMac ? "⌘K" : "Ctrl K";
  // Which idle warnings have already been spoken to screen readers in this countdown.
  const announcedRef = useRef<{ minute: boolean; final: boolean }>({
    minute: false,
    final: false,
  });

  useEffect(() => {
    setIsMac(
      /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent),
    );
  }, []);

  // A page that was closed to this person sends them here with a one-time flag; keep the notice
  // on screen until they dismiss it (a toast disappears before it can be read).
  useEffect(() => {
    if (takeAccessDeniedNotice()) setAccessNotice(true);
  }, []);

  useEffect(() => {
    const syncOnline = () => setIsOffline(navigator.onLine === false);
    syncOnline();
    window.addEventListener("online", syncOnline);
    window.addEventListener("offline", syncOnline);
    return () => {
      window.removeEventListener("online", syncOnline);
      window.removeEventListener("offline", syncOnline);
    };
  }, []);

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

  async function signOut(options?: { keepPendingRecords?: boolean }) {
    // Read the user id before the cache is cleared; clears only this user's pending records.
    // An automatic (idle) sign-out keeps them: they stay keyed to this user and are sent the
    // next time that user opens My Requests (requests.tsx replays them), so walking away
    // never drops a leave withdrawal.
    if (!options?.keepPendingRecords) {
      clearPendingRecords(queryClient.getQueryData(meQuery.queryKey)?.userId);
    }
    await queryClient.cancelQueries();
    queryClient.clear();
    await supabase.auth.signOut();
    navigate({ to: "/auth", replace: true });
  }

  // Manual sign-out button: warn first if a leave withdrawal (still in its undo window or
  // in flight) hasn't finished sending; signing out clears it.
  function requestSignOut() {
    const count = countPendingRecords(
      queryClient.getQueryData(meQuery.queryKey)?.userId,
    );
    if (count > 0) {
      setPendingSignOutCount(count);
      return;
    }
    void signOut();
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
        const span =
          minutes >= 60 && minutes % 60 === 0
            ? `${minutes / 60} hours`
            : `${minutes} minutes`;
        toast.error(`Session timed out after ${span} of inactivity.`);
        signOutRef.current({ keepPendingRecords: true });
      } else if (remainingMs <= WARNING_WINDOW_MS) {
        setCountdownSeconds(Math.ceil(remainingMs / 1000));
        // The on-screen number changes every second, so speak only two moments.
        if (!announcedRef.current.minute) {
          announcedRef.current.minute = true;
          announce(
            "You will be signed out in 1 minute because of inactivity. Press any key to stay signed in.",
          );
        }
        if (remainingMs <= 10000 && !announcedRef.current.final) {
          announcedRef.current.final = true;
          announce("You will be signed out in 10 seconds.", "assertive");
        }
      } else {
        announcedRef.current = { minute: false, final: false };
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
            {/* Menu button for tablets and small laptops. Phones use the bottom bar instead, so
                there is only one way to open the menu at each width. */}
            <Button
              variant="outline"
              size="icon"
              onClick={() => setMobileOpen(true)}
              className="text-muted-foreground hover:text-foreground max-md:hidden min-[1280px]:hidden"
              aria-label="Toggle navigation menu"
              aria-expanded={mobileOpen}
              aria-controls="mobile-nav-drawer"
              aria-haspopup="dialog"
            >
              <Menu className="size-4" />
            </Button>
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

            {/* Header links from 1280px. Payslips and Documents sit in the More menu until 1400px. */}
            <nav
              aria-label="Main"
              className="hidden min-[1280px]:flex items-center gap-1"
            >
              {mainNav.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  label={item.label}
                  onPrefetch={() => handlePrefetch(item.to)}
                />
              ))}
              {moreNav.map((item) => (
                <span key={item.to} className="hidden min-[1400px]:inline-flex">
                  <NavLink
                    to={item.to}
                    label={item.label}
                    onPrefetch={() => handlePrefetch(item.to)}
                  />
                </span>
              ))}

              {/* One menu: the Manage hubs, plus the More links while they are hidden from the bar. */}
              {(manageHubs.length > 0 || moreNav.length > 0) && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button
                      type="button"
                      className={cn(
                        "flex items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-semibold text-muted-foreground transition-colors hover:bg-accent hover:text-foreground cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        manageHubs.length === 0 && "min-[1400px]:hidden",
                      )}
                      aria-label={`Open ${launcherLabel.toLowerCase()} menu`}
                    >
                      <LayoutGrid className="size-3.5 text-primary" />
                      <span>{launcherLabel}</span>
                      <ChevronDown className="size-3 opacity-60" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent
                    align="start"
                    className="w-80 p-3 shadow-sm border bg-popover"
                  >
                    {moreNav.length > 0 && (
                      <div className="min-[1400px]:hidden pb-2 mb-2 border-b">
                        <div className="px-2 pb-1 text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                          {launcherLabel === "Manage" ? "More pages" : "Pages"}
                        </div>
                        {moreNav.map((item) => (
                          <DropdownMenuItem key={item.to} asChild>
                            <Link
                              to={item.to}
                              className="w-full text-xs cursor-pointer rounded px-2 py-1 hover:bg-accent"
                            >
                              {item.label}
                            </Link>
                          </DropdownMenuItem>
                        ))}
                      </div>
                    )}
                    {manageHubs.length > 0 && (
                      <>
                        <div className="text-xs font-semibold text-muted-foreground uppercase tracking-wider px-2 pb-2 border-b">
                          {launcherLabel === "Manage"
                            ? "Management hubs"
                            : "More"}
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
                      </>
                    )}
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
              title={`Search and commands (${shortcutLabel})`}
            >
              <Search className="size-3.5" />
              <span className="hidden md:inline">Search…</span>
              <kbd className="hidden md:inline-flex pointer-events-none h-4 select-none items-center gap-0.5 rounded border bg-muted px-1 font-mono text-xs font-medium text-muted-foreground">
                {shortcutLabel}
              </kbd>
            </button>

            {me?.employee && (
              <Link
                to="/home"
                title={
                  isClockedIn
                    ? "Your shift is running. Open Home to check out."
                    : "You have not checked in today. Open Home to check in."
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
              className="hidden max-w-[9rem] sm:block hover:opacity-80 transition-opacity cursor-pointer text-left"
            >
              <div className="truncate text-xs font-medium leading-tight underline decoration-dotted underline-offset-2">
                {me?.employee?.name ?? me?.email}
              </div>
              <div className="truncate text-xs leading-tight text-muted-foreground">
                {roles.map((r) => resolveRoleLabel(r, aliases)).join(", ") ||
                  "—"}
              </div>
            </button>
            <ThemeToggle />
            <NotificationBell />
            <Button
              variant="outline"
              size="icon"
              onClick={requestSignOut}
              aria-label="Sign out"
              title="Sign out"
              className="shrink-0 text-muted-foreground hover:text-foreground"
            >
              <LogOut className="size-4" />
            </Button>
          </div>
        </div>
      </header>

      {/* Main Content Area */}
      <main
        id="main-content"
        tabIndex={-1}
        className={cn(
          "mx-auto px-4 pt-6 pb-20 md:pb-6 outline-none",
          isWide ? "max-w-[1600px]" : "max-w-3xl",
        )}
      >
        {isOffline && (
          <div
            role="status"
            className="mb-4 flex items-center gap-3 rounded-md border border-warning/30 bg-warning/10 p-3 text-sm text-foreground"
          >
            <WifiOff
              className="size-4 shrink-0 text-warning-text"
              aria-hidden="true"
            />
            <p className="flex-1">
              <span className="font-medium">You are offline.</span> Changes may
              not save until your connection returns.
            </p>
          </div>
        )}
        {accessNotice && (
          <div
            role="status"
            className="mb-4 flex items-start gap-3 rounded-md border border-warning/30 bg-warning/10 p-3 text-sm text-foreground"
          >
            <ShieldAlert
              className="mt-0.5 size-4 shrink-0 text-warning-text"
              aria-hidden="true"
            />
            <p className="flex-1">
              <span className="font-medium">{ACCESS_DENIED_NOTICE}.</span> Your
              role doesn&apos;t include that page. Ask your HR admin if you
              think you should have access.
            </p>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Dismiss notice"
              onClick={() => setAccessNotice(false)}
            >
              <X />
            </Button>
          </div>
        )}
        {(pageTitle || actions) && (
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            {pageTitle && (
              <h1 className="text-base font-semibold tracking-tight">
                {pageTitle}
              </h1>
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

      {/* Mobile bottom bar: the role-aware tabs from getMobileBarNav, then Manage or More */}
      <nav
        aria-label="Mobile primary navigation"
        className="fixed bottom-0 left-0 right-0 z-40 flex h-14 items-center justify-around border-t border-border bg-background/95 backdrop-blur px-2 pb-[env(safe-area-inset-bottom)] md:hidden"
      >
        {mobileBarNav.map((item) => {
          const Icon = BAR_ICONS[item.to] ?? LayoutGrid;
          return (
            <Link
              key={item.to}
              to={item.to}
              onMouseEnter={() => handlePrefetch(item.to)}
              className="flex flex-1 flex-col items-center justify-center py-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              activeProps={{ className: "text-primary font-semibold" }}
            >
              <Icon className="size-4" />
              <span>{item.label}</span>
            </Link>
          );
        })}
        <button
          type="button"
          onClick={() => setMobileOpen(true)}
          aria-haspopup="dialog"
          aria-controls="mobile-nav-drawer"
          className={cn(
            "flex flex-1 flex-col items-center justify-center py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
            mobileOpen
              ? "text-primary font-semibold"
              : "text-muted-foreground hover:text-foreground",
          )}
          aria-expanded={mobileOpen}
        >
          <LayoutGrid className="size-4" />
          <span>{launcherLabel}</span>
        </button>
      </nav>

      {/* Navigation menu for widths where the header links do not fit */}
      <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
        <SheetContent
          id="mobile-nav-drawer"
          side="left"
          className="overflow-y-auto p-4 pt-12 min-[1280px]:hidden"
        >
          <SheetTitle className="sr-only">Navigation menu</SheetTitle>
          <SheetDescription className="sr-only">
            Main navigation links
          </SheetDescription>
          <nav aria-label="Menu" className="flex flex-col gap-1">
            <div className="px-2.5 py-1 text-xs font-semibold text-muted-foreground uppercase tracking-wider">
              Main pages
            </div>
            {primaryNav.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                label={item.label}
                onClick={() => setMobileOpen(false)}
                onPrefetch={() => handlePrefetch(item.to)}
                className="py-2.5"
              />
            ))}

            {manageHubs.length > 0 && (
              <div className="pt-2">
                <div className="px-2.5 py-1 text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                  {launcherLabel === "Manage" ? "Management hubs" : "More"}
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
                          className="py-2.5"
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
              className="mt-2 flex min-h-[44px] items-center gap-2 rounded-md border p-2 text-xs font-medium text-foreground hover:bg-accent"
            >
              <User className="size-4" />
              <span>View my profile</span>
            </button>
          </nav>
        </SheetContent>
      </Sheet>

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

      <AlertDialog
        open={pendingSignOutCount !== null}
        onOpenChange={(open) => {
          if (!open) setPendingSignOutCount(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Leave withdrawal still being sent
            </AlertDialogTitle>
            <AlertDialogDescription>
              {pendingSignOutCount === 1
                ? "Your leave withdrawal hasn't finished sending. If you sign out now, it may not go through."
                : `${pendingSignOutCount} leave withdrawals haven't finished sending. If you sign out now, they may not go through.`}{" "}
              Wait a few seconds, then sign out.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel autoFocus>Stay signed in</AlertDialogCancel>
            <AlertDialogAction
              className={buttonVariants({ variant: "destructive" })}
              onClick={() => {
                setPendingSignOutCount(null);
                void signOut();
              }}
            >
              Sign out anyway
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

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
            <DialogTitle>Session inactivity warning</DialogTitle>
            <DialogDescription>
              You have been inactive. To keep your account safe, you will be
              signed out in{" "}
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
                requestSignOut();
              }}
            >
              Sign out
            </Button>
            <Button
              size="sm"
              onClick={() => {
                lastActivityRef.current = Date.now();
                setCountdownSeconds(null);
              }}
            >
              Stay signed in
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
