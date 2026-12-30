import {
  createFileRoute,
  Outlet,
  redirect,
  useRouterState,
} from "@tanstack/react-router";
import type { QueryClient } from "@tanstack/react-query";

import { AppFrame } from "@/components/AppShell";
import { HealthGate } from "@/components/HealthGate";
import { supabase } from "@/integrations/supabase/client";
import { isArchivedStatus } from "@/lib/fnf";
import { isSkipLevelOverriderQuery, meQuery } from "@/lib/data";
import { endSessionIfIdle } from "@/lib/idle-session";
import { decideTwoStep, requiresTwoStep } from "@/lib/mfa";
import { dbError } from "@/lib/user-message";
import {
  findNavRoute,
  getContentLayout,
  LEGACY_REDIRECTS,
  resolveGuardRedirect,
  type NavPath,
} from "@/lib/nav";
import {
  flagAccessDenied,
  rememberReturnPath,
  safeReturnPath,
  takeReturnPath,
} from "@/lib/session-return";

const ROLE_RECHECK_MS = 60_000;

/** A blocked page sends the person Home and leaves a one-time notice for the layout to show. */
function redirectBlocked(to: NavPath, pathname: string) {
  if (to === "/home" && pathname !== "/home") flagAccessDenied();
  return redirect({ to });
}

async function gainedTwoStepRole(queryClient: QueryClient, userId: string) {
  const loaded = queryClient.getQueryState(meQuery.queryKey)?.dataUpdatedAt;
  if (loaded && Date.now() - loaded < ROLE_RECHECK_MS) return false;
  try {
    return await queryClient.fetchQuery({
      queryKey: ["two-step-role", userId],
      staleTime: ROLE_RECHECK_MS,
      retry: false,
      queryFn: async () => {
        const { data, error } = await supabase
          .from("user_roles")
          .select("role")
          .eq("user_id", userId);
        if (error) throw dbError(error, "Could not load user roles.");
        return requiresTwoStep(data.map((row) => row.role));
      },
    });
  } catch {
    // Unreadable right now: the roles already loaded stand, and the database still refuses.
    return false;
  }
}

// Note on ssr: false:
// Supabase auth sessions in this app are stored client-side in localStorage,
// not in HTTP-only cookies forwarded to the server.
// During SSR (server-side rendering), the server process has no window/localStorage access,
// so supabase.auth.getUser() in beforeLoad always returns null and redirects unauthenticated.
// Enabling SSR here would cause false redirects to /auth or hydration mismatches on cold loads.
// Instead, ssr: false keeps auth validation on the client while pendingComponent renders a lightweight
// AppShell skeleton instantly, eliminating blank white screens before auth resolution.
export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  pendingComponent: AuthenticatedPendingSkeleton,
  // beforeLoad runs on every navigation, so the auth + role bundle is resolved
  // through the router's QueryClient (`ensureQueryData`) rather than raw Supabase
  // calls. Without this, each click re-issued auth.getUser() + user_roles +
  // employees + the skip-level count — four network round trips before the
  // destination screen could render.
  beforeLoad: async ({ location, context }) => {
    const legacy = LEGACY_REDIRECTS[location.pathname];
    if (legacy) {
      throw redirect({ to: legacy });
    }
    const me = await context.queryClient.ensureQueryData(meQuery);
    if (!me) {
      // Carry the page they were after through sign-in (same-origin paths only).
      const back = safeReturnPath(location.href);
      throw redirect({
        to: "/auth",
        search: back ? { redirect: back } : {},
      });
    }

    if (await endSessionIfIdle(me.userId)) {
      const back = safeReturnPath(location.href);
      throw redirect({ to: "/auth", search: back ? { redirect: back } : {} });
    }

    const roles = me.roles;
    const employee = me.employee;

    // Two-Step Sign-In: checked before every other branch (alumni included) so no
    // signed-in page opens for HR or Admin until the session has passed the
    // authenticator code check (aal2). Read fresh on every navigation, never from
    // the query cache, so the level is the one in the session's current token.
    // A failed lookup leaves the levels unknown, which sends HR and Admin to /mfa.
    const { data: aal, error: aalError } =
      await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    const twoStep = decideTwoStep({
      roles,
      currentLevel: aalError ? null : aal?.currentLevel,
      nextLevel: aalError ? null : aal?.nextLevel,
    });
    // Remember the page across the /mfa hop; the code check sends people to Home, where it is
    // picked up below.
    if (twoStep !== "allow") rememberReturnPath(location.href);
    if (twoStep !== "allow") throw redirect({ to: "/mfa" });
    // HR or Admin given while signed in: the database already hides rows from this session, so
    // look at the roles again, at most once a minute, before opening a page.
    if (
      aal?.currentLevel !== "aal2" &&
      (await gainedTwoStepRole(context.queryClient, me.userId))
    ) {
      context.queryClient.removeQueries({ queryKey: meQuery.queryKey });
      rememberReturnPath(location.href);
      throw redirect({ to: "/mfa" });
    }
    if (location.pathname === "/home") {
      // The stored path was checked by safeReturnPath (same-origin only) when it was saved.
      const back = takeReturnPath() as NavPath | null;
      if (back && back !== "/home") throw redirect({ to: back });
    }

    const isSettledAlumni = isArchivedStatus(employee?.offboarding_status);

    // Settled alumni open only the alumni nav (ALUMNI_PATHS in nav.ts): Alumni Vault, payslips,
    // documents and profile. Decided before the skip-level probe, which alumni never need.
    if (isSettledAlumni) {
      const to = resolveGuardRedirect(roles, location.pathname, {
        isSettledAlumni,
      });
      if (to) throw redirectBlocked(to, location.pathname);
      return {
        user: { id: me.userId, email: me.email },
        roles,
        isSettledAlumni,
      };
    }

    // Check if user is a skip-level manager for anyone (which unblocks /approvals)
    const skipLevelOverride = await context.queryClient.ensureQueryData(
      isSkipLevelOverriderQuery(employee?.id),
    );

    // The same registry feeds the header, the Manage hubs and the command palette.
    const to = resolveGuardRedirect(roles, location.pathname, {
      skipLevelOverride,
    });
    if (to) throw redirectBlocked(to, location.pathname);

    return { user: { id: me.userId, email: me.email }, roles, isSettledAlumni };
  },
  component: AuthenticatedLayout,
});

function AuthenticatedLayout() {
  // The "no access" notice is shown by AppShell (a banner that stays until dismissed), because the
  // shell is where the page the redirect landed on is drawn.
  return (
    <HealthGate>
      <AppFrame>
        <Outlet />
      </AppFrame>
    </HealthGate>
  );
}

// Same sizes as AppShell: the sidebar, a 64px header, then <main> at the page's own width.
function AuthenticatedPendingSkeleton() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const wide = findNavRoute(pathname) && getContentLayout(pathname) === "wide";
  const block = "motion-safe:animate-pulse rounded-md bg-muted";
  return (
    <div
      className="min-h-dvh bg-background text-foreground min-[1280px]:pl-(--sidebar-width)"
      data-testid="authenticated-pending-skeleton"
      role="status"
      aria-busy="true"
    >
      <span className="sr-only">Loading…</span>
      <div className="fixed inset-y-0 left-0 hidden w-(--sidebar-width) flex-col gap-3 border-r border-sidebar-border bg-sidebar p-6 min-[1280px]:flex">
        <div className={`mb-4 h-7 w-32 ${block}`} />
        {[24, 28, 24, 20, 28].map((width, i) => (
          <div
            key={i}
            className={`h-5 ${block}`}
            style={{ width: `${width * 0.25}rem` }}
          />
        ))}
      </div>
      <header className="sticky top-0 layer-header border-b border-border bg-background">
        <div className="mx-auto flex h-(--header-height) max-w-[1600px] items-center justify-between gap-2 px-4 md:px-8">
          <div className={`h-8 w-28 md:h-11 md:w-64 ${block}`} />
          <div className="flex items-center gap-2">
            <div className={`h-7 w-20 ${block}`} />
            {/* allowed exception: avatar skeleton */}
            <div className="size-8 motion-safe:animate-pulse rounded-full bg-muted" />
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-[1600px] px-4 pt-6 pb-20 md:px-8 md:pt-8 md:pb-6">
        <div className={wide ? "space-y-6" : "max-w-3xl space-y-6"}>
          <div className={`h-8 w-48 ${block}`} />
          <div className="surface h-40 motion-safe:animate-pulse" />
          <div className="surface h-64 motion-safe:animate-pulse" />
        </div>
      </main>
    </div>
  );
}
