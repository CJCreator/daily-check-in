import * as React from "react";
import logoMark from "@/assets/logo-mark-cropped.png";
import { isArchivedStatus } from "@/lib/fnf";
import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { LayoutGrid, LogOut, Menu, Search, ShieldAlert, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { AppNav, navIcon } from "@/components/AppNav";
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
  requestQueueQuery,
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
  getPrimaryNav,
} from "@/lib/nav";
import { clearActivity, readActivity, writeActivity } from "@/lib/idle";
import { idleTimeoutMs } from "@/lib/idle-session";
import { getTodayInIst } from "@/lib/timezone";
import { currentMonthKey } from "@/lib/month";
import { myWorkSessionQuery } from "@/lib/worktime";
import { cn } from "@/lib/utils";
import { ShiftStatusBadge } from "@/components/ui/shift-status-badge";

const TAB =
  "relative flex min-h-14 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 px-0.5 text-center text-meta text-muted-foreground transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";
// A bar on top as well as the colour, so the current tab does not rely on colour alone.
const TAB_ACTIVE =
  "font-semibold text-primary before:absolute before:inset-x-4 before:top-0 before:h-0.5 before:bg-primary";

/** First letters of the first and last name, for the avatar. */
function initialsOf(name: string): string {
  const words = name.split(/[\s@.]+/).filter(Boolean);
  const first = words[0]?.[0] ?? "?";
  const last = words.length > 1 ? (words[words.length - 1]?.[0] ?? "") : "";
  return (first + last).toUpperCase();
}

type AppShellProps = {
  title?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
  wide?: boolean;
};

/** True below a mounted AppFrame, so a page's AppShell does not draw the menu a second time. */
const InsideFrame = React.createContext(false);

/**
 * What a page renders: its heading, actions and content. The menu around it is AppFrame, which the
 * signed-in layout keeps mounted between pages. Outside that layout (the 404) it brings its own.
 */
export function AppShell(props: AppShellProps) {
  const insideFrame = React.useContext(InsideFrame);
  const page = <ShellPage {...props} />;
  return insideFrame ? page : <AppFrame>{page}</AppFrame>;
}

/** The menu lists this person can see; the same for the frame and the page inside it. */
function useNavOptions() {
  const { data: me } = useQuery(meQuery);
  const { data: skipLevelOverride = false } = useQuery(
    isSkipLevelOverriderQuery(me?.employee?.id),
  );
  const isSettledAlumni = isArchivedStatus(me?.employee?.offboarding_status);
  return { me, navOpts: { skipLevelOverride, isSettledAlumni } };
}

function ShellPage({ title, actions, children, wide }: AppShellProps) {
  const queryClient = useQueryClient();
  const { me, navOpts } = useNavOptions();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const [accessNotice, setAccessNotice] = useState(false);

  // The menu decides the heading and the width; a page the menu does not list keeps what it passed.
  const pageTitle = getPageTitle(pathname, navOpts) ?? title;
  const isWide = findNavRoute(pathname)
    ? getContentLayout(pathname) === "wide"
    : Boolean(wide);
  const parentHub = getManageHubs(me?.roles ?? [], navOpts).find((hub) =>
    hub.links.some((link) => link.to === pathname),
  );

  // A page that was closed to this person sends them here with a one-time flag; keep the notice
  // on screen until they dismiss it (a toast disappears before it can be read).
  useEffect(() => {
    if (takeAccessDeniedNotice()) setAccessNotice(true);
  }, []);

  // Narrow pages stay on the same left edge as wide ones, so the title never jumps.
  return (
    <div className={cn(!isWide && "max-w-3xl")}>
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
            role doesn&apos;t include that page. Ask your HR admin if you think
            you should have access.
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
        <div className="mb-6 flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
          {pageTitle && (
            <div className="min-w-0">
              {/* Where this page lives in the menu; left out when it would only repeat the title. */}
              {parentHub && parentHub.label !== pageTitle && (
                <p className="mb-1 text-xs text-muted-foreground">
                  {parentHub.label}
                </p>
              )}
              <h1 className="text-page-title">{pageTitle}</h1>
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
    </div>
  );
}

/**
 * The sidebar, header, mobile bar, dialogs and idle sign-out. Mounted once by the signed-in layout
 * (routes/_authenticated/route.tsx) and kept while the page inside it changes.
 */
export function AppFrame({ children }: { children: React.ReactNode }) {
  const { me, navOpts } = useNavOptions();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const roles = me?.roles ?? [];
  const { data: profile } = useQuery(companyProfileQuery);
  const aliases =
    (profile?.display_aliases as Record<string, string> | undefined) ?? null;

  const pathname = useRouterState({ select: (s) => s.location.pathname });

  // One menu list drives the header, the mobile bar, the headings and the page width.
  const primaryNav = getPrimaryNav(roles, navOpts);
  const mobileBarNav = getMobileBarNav(roles, navOpts);
  const manageHubs = getManageHubs(roles, navOpts);
  const launcherLabel = getLauncherLabel(manageHubs);
  const personName = me?.employee?.name ?? me?.email ?? "";
  const roleNames =
    roles.map((r) => resolveRoleLabel(r, aliases)).join(", ") || "—";

  const timeoutMs = idleTimeoutMs(roles);
  const today = getTodayInIst();
  const currentMonth = currentMonthKey();
  const employeeId = me?.employee?.id;

  const { data: mySession = null } = useQuery(
    myWorkSessionQuery(today, me?.employee?.id),
  );
  const isClockedIn = Boolean(
    mySession?.check_in_at && !mySession?.check_out_at,
  );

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
        void queryClient.prefetchQuery(requestQueueQuery);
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
  // "Sign out everywhere" was pressed and is waiting on the same confirmation.
  const everywhereRef = useRef(false);
  // Set when a manual sign-out is waiting on the "not uploaded yet" confirmation.
  const [pendingSignOutCount, setPendingSignOutCount] = useState<number | null>(
    null,
  );
  const [selectedPersonId, setSelectedPersonId] = useState<string | null>(null);
  const [logoFailed, setLogoFailed] = useState(false);
  const [countdownSeconds, setCountdownSeconds] = useState<number | null>(null);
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

  // The frame outlives the page, so close whatever was open over the page that was left.
  useEffect(() => {
    setMobileOpen(false);
    setProfileOpen(false);
    setPaletteOpen(false);
    setSelectedPersonId(null);
  }, [pathname]);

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
    clearActivity();
    // "local" ends this device's session before asking the server, so it works offline and
    // leaves the person's other devices signed in.
    await supabase.auth.signOut({ scope: "local" });
    navigate({ to: "/auth", replace: true });
  }

  // Manual sign-out button: warn first if a leave withdrawal (still in its undo window or
  // in flight) hasn't finished sending; signing out clears it.
  function requestSignOut() {
    everywhereRef.current = false;
    signOutAfterCheck();
  }

  function requestSignOutEverywhere() {
    everywhereRef.current = true;
    signOutAfterCheck();
  }

  function signOutAfterCheck() {
    const count = countPendingRecords(
      queryClient.getQueryData(meQuery.queryKey)?.userId,
    );
    if (count > 0) {
      setPendingSignOutCount(count);
      return;
    }
    finishSignOut();
  }

  function finishSignOut() {
    if (everywhereRef.current) void signOutEverywhere();
    else void signOut();
  }

  async function signOutEverywhere() {
    const { error } = await supabase.auth.signOut({ scope: "others" });
    if (error) {
      toast.error(
        "Signed out on this device only. We could not reach your other devices. Sign in and try again when you are online.",
      );
    } else {
      toast.success("Signed out. Other devices stop within about an hour.");
    }
    await signOut();
  }

  const signOutRef = useRef(signOut);
  signOutRef.current = signOut;

  const userId = me?.userId;

  function stampActivity(at: number) {
    lastActivityRef.current = at;
    if (userId) writeActivity(userId, at);
  }

  useEffect(() => {
    if (!timeoutMs || !userId) return;

    const WARNING_WINDOW_MS = 60000;
    // Carries the limit across a closed browser: the stamp, not the page load, starts the clock.
    lastActivityRef.current = readActivity(userId) ?? Date.now();
    writeActivity(userId, lastActivityRef.current);
    const latest = () =>
      Math.max(lastActivityRef.current, readActivity(userId) ?? 0);
    const channel =
      typeof BroadcastChannel !== "undefined"
        ? new BroadcastChannel("app-idle-activity")
        : null;

    const resetTimer = () => {
      // Input after the limit (a laptop waking from sleep) must not revive the session.
      if (Date.now() - latest() >= timeoutMs) return;
      lastActivityRef.current = Date.now();
      setCountdownSeconds(null);
      writeActivity(userId, lastActivityRef.current);
      channel?.postMessage(lastActivityRef.current);
    };

    const onChannelMessage = (e: MessageEvent<number>) => {
      if (typeof e.data === "number" && e.data > lastActivityRef.current) {
        lastActivityRef.current = e.data;
        setCountdownSeconds(null);
      }
    };

    channel?.addEventListener("message", onChannelMessage);

    const events = ["mousedown", "keydown", "scroll", "touchstart"];
    events.forEach((evt) =>
      window.addEventListener(evt, resetTimer, { passive: true }),
    );

    const check = () => {
      const elapsed = Date.now() - latest();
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
    };
    const checkInterval = setInterval(check, 1000);
    check();

    return () => {
      events.forEach((evt) => window.removeEventListener(evt, resetTimer));
      channel?.removeEventListener("message", onChannelMessage);
      channel?.close();
      clearInterval(checkInterval);
    };
  }, [timeoutMs, userId]);

  const brand = (
    <Link
      to="/home"
      aria-label="CheckInDaily home"
      onMouseEnter={() => handlePrefetch("/home")}
      className="flex min-h-11 items-center gap-2.5 rounded-md text-base font-semibold tracking-tight text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {profile?.logo_url && !logoFailed ? (
        <img
          src={profile.logo_url}
          alt=""
          width={28}
          height={28}
          className="size-7 rounded-sm object-contain select-none"
          onError={() => setLogoFailed(true)}
        />
      ) : (
        <img
          src={logoMark}
          alt=""
          width={28}
          height={28}
          className="size-7 object-contain select-none dark:brightness-0 dark:invert"
        />
      )}
      <span className="whitespace-nowrap max-sm:sr-only">CheckInDaily</span>
    </Link>
  );

  // Theme and sign-out are rare, so they sit at the foot of the menu instead of the top bar.
  const menuFooter = (
    <div className="flex flex-wrap items-center justify-between gap-1 border-t border-sidebar-border p-3">
      <ThemeToggle />
      <Button
        variant="ghost"
        size="icon"
        onClick={requestSignOut}
        aria-label="Sign out"
        title="Sign out"
        className="text-muted-foreground hover:text-foreground"
      >
        <LogOut className="size-4" />
      </Button>
      <Button
        variant="ghost"
        size="sm"
        onClick={requestSignOutEverywhere}
        className="w-full justify-start text-xs text-muted-foreground hover:text-foreground"
      >
        Sign out everywhere
      </Button>
    </div>
  );

  return (
    <div className="min-h-dvh bg-background text-foreground antialiased min-[1280px]:pl-(--sidebar-width)">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:layer-skip-link focus:rounded-md focus:bg-primary focus:px-4 focus:py-3 focus:text-sm focus:font-semibold focus:text-primary-foreground focus:shadow-sm focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 focus:ring-offset-background"
      >
        Skip to main content
      </a>

      {/* Sidebar from 1280px. Below that the same menu opens as a drawer. */}
      <aside className="fixed inset-y-0 left-0 hidden w-(--sidebar-width) flex-col border-r border-sidebar-border bg-sidebar min-[1280px]:flex">
        <div className="flex h-(--header-height) shrink-0 items-center px-6">
          {brand}
        </div>
        <AppNav
          label="Main"
          primary={primaryNav}
          hubs={manageHubs}
          onPrefetch={handlePrefetch}
          className="flex-1"
        />
        {menuFooter}
      </aside>

      <header className="sticky top-0 layer-header border-b border-border bg-background/90 backdrop-blur">
        <div className="mx-auto flex min-h-(--header-height) max-w-[1600px] flex-wrap items-center justify-between gap-2 px-4 md:px-8">
          <div className="flex items-center gap-3 min-[1280px]:hidden">
            {/* Menu button for tablets and small laptops. Phones use the bottom bar instead, so
                there is only one way to open the menu at each width. */}
            <Button
              variant="ghost"
              size="icon"
              onClick={() => setMobileOpen(true)}
              className="-ml-3 text-muted-foreground hover:text-foreground max-md:hidden min-[1280px]:hidden"
              aria-label="Toggle navigation menu"
              aria-expanded={mobileOpen}
              aria-controls="mobile-nav-drawer"
              aria-haspopup="dialog"
            >
              <Menu className="size-5" />
            </Button>
            {brand}
          </div>

          {/* The shortcut hint sits outside the button so the button's name matches its text. */}
          <div className="relative ml-auto text-muted-foreground min-[1280px]:ml-0 min-[1280px]:mr-auto">
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              className="flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center gap-2.5 rounded-md text-sm transition-colors duration-150 hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:w-64 md:justify-start md:border md:border-input md:bg-card md:px-3 md:shadow-xs"
              aria-label="Search…"
              title={`Search and commands (${shortcutLabel})`}
            >
              <Search className="size-4 shrink-0" aria-hidden="true" />
              <span className="hidden md:inline">Search…</span>
            </button>
            <kbd
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 right-3 hidden -translate-y-1/2 rounded-sm border bg-muted px-1.5 py-0.5 font-sans text-meta select-none md:block"
            >
              {shortcutLabel}
            </kbd>
          </div>

          <div className="flex items-center gap-1 sm:gap-2">
            {me?.employee && (
              <Link
                to="/home"
                title={
                  isClockedIn
                    ? "Your shift is running. Open Home to check out."
                    : "You have not checked in today. Open Home to check in."
                }
                className="hidden min-h-11 items-center rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring min-[360px]:inline-flex"
              >
                <ShiftStatusBadge active={isClockedIn} />
              </Link>
            )}
            <NotificationBell />
            <button
              type="button"
              onClick={() => setProfileOpen(true)}
              title="View your profile"
              className="flex min-h-11 min-w-11 cursor-pointer items-center justify-center gap-2.5 rounded-md text-left transition-colors duration-150 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:px-2"
            >
              <span
                aria-hidden="true"
                className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-meta text-primary"
              >
                {initialsOf(personName)}
              </span>
              <span className="max-w-36 max-sm:sr-only">
                <span className="block truncate text-xs font-semibold leading-tight">
                  {personName}
                </span>{" "}
                <span className="block truncate text-meta text-muted-foreground">
                  {roleNames}
                </span>
              </span>
            </button>
          </div>
        </div>
      </header>

      <main
        id="main-content"
        tabIndex={-1}
        className="mx-auto max-w-[1600px] px-4 pt-6 pb-20 outline-none md:px-8 md:pt-8 md:pb-6"
      >
        <InsideFrame.Provider value={true}>{children}</InsideFrame.Provider>
      </main>

      <nav
        aria-label="Mobile primary navigation"
        className="fixed inset-x-0 bottom-0 layer-tabbar flex items-stretch justify-around border-t border-border bg-background/95 px-1 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden"
      >
        {mobileBarNav.map((item) => {
          const Icon = navIcon(item.to);
          return (
            <Link
              key={item.to}
              to={item.to}
              onMouseEnter={() => handlePrefetch(item.to)}
              className={TAB}
              activeProps={{ className: TAB_ACTIVE }}
            >
              <Icon className="size-5" aria-hidden="true" />
              <span>{item.label}</span>
            </Link>
          );
        })}
        <button
          type="button"
          onClick={() => setMobileOpen(true)}
          aria-haspopup="dialog"
          aria-controls="mobile-nav-drawer"
          className={cn(TAB, "cursor-pointer", mobileOpen && TAB_ACTIVE)}
          aria-expanded={mobileOpen}
        >
          <LayoutGrid className="size-5" aria-hidden="true" />
          <span>{launcherLabel}</span>
        </button>
      </nav>

      <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
        <SheetContent
          id="mobile-nav-drawer"
          side="left"
          className="flex flex-col gap-0 bg-sidebar p-0 pt-12 pb-[env(safe-area-inset-bottom)] min-[1280px]:hidden"
        >
          <SheetTitle className="sr-only">Navigation menu</SheetTitle>
          <SheetDescription className="sr-only">
            Main navigation links
          </SheetDescription>
          <AppNav
            label="Menu"
            primary={primaryNav}
            hubs={manageHubs}
            onNavigate={() => setMobileOpen(false)}
            onPrefetch={handlePrefetch}
            className="flex-1"
          />
          {menuFooter}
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

      <CommandPalette
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        onSelectPerson={(id) => {
          setSelectedPersonId(id);
          setProfileOpen(true);
        }}
      />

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
                finishSignOut();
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
            stampActivity(Date.now());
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
                stampActivity(Date.now());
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
