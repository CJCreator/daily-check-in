import {
  createFileRoute,
  Outlet,
  redirect,
  useRouterState,
} from "@tanstack/react-router";

import { HealthGate } from "@/components/HealthGate";
import { supabase } from "@/integrations/supabase/client";
import { isArchivedStatus } from "@/lib/fnf";
import { isSkipLevelOverriderQuery, meQuery } from "@/lib/data";
import { decideTwoStep } from "@/lib/mfa";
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

/** A blocked page sends the person Home and leaves a one-time notice for the layout to show. */
function redirectBlocked(to: NavPath, pathname: string) {
  if (to === "/home" && pathname !== "/home") flagAccessDenied();
  return redirect({ to });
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
      <Outlet />
    </HealthGate>
  );
}

// Same sizes as AppShell: a 44px-button header row (py-2), then <main> at the page's own width.
function AuthenticatedPendingSkeleton() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const wide = findNavRoute(pathname) && getContentLayout(pathname) === "wide";
  return (
    <div
      className="min-h-screen bg-background text-foreground"
      data-testid="authenticated-pending-skeleton"
      role="status"
      aria-busy="true"
    >
      <span className="sr-only">Loading…</span>
      <header className="sticky top-0 z-30 border-b border-border bg-background/95 backdrop-blur">
        <div className="mx-auto flex max-w-[1600px] items-center justify-between gap-2 px-4 py-2">
          <div className="flex items-center gap-3">
            <div className="h-6 w-28 motion-safe:animate-pulse rounded bg-muted" />
            <div className="hidden min-[1280px]:flex items-center gap-2">
              <div className="h-4 w-12 motion-safe:animate-pulse rounded bg-muted" />
              <div className="h-4 w-20 motion-safe:animate-pulse rounded bg-muted" />
              <div className="h-4 w-16 motion-safe:animate-pulse rounded bg-muted" />
            </div>
          </div>
          <div className="flex h-11 items-center gap-2">
            {/* allowed exception: avatar skeleton */}
            <div className="h-7 w-7 motion-safe:animate-pulse rounded-full bg-muted" />
            <div className="h-7 w-16 motion-safe:animate-pulse rounded bg-muted" />
          </div>
        </div>
      </header>
      <main
        className={`mx-auto px-4 pt-6 pb-20 md:pb-6 space-y-4 ${
          wide ? "max-w-[1600px]" : "max-w-3xl"
        }`}
      >
        <div className="mb-5 flex items-center justify-between">
          <div className="h-6 w-48 motion-safe:animate-pulse rounded bg-muted" />
          <div className="h-8 w-24 motion-safe:animate-pulse rounded bg-muted" />
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="h-20 motion-safe:animate-pulse rounded-md border bg-card/40" />
          <div className="h-20 motion-safe:animate-pulse rounded-md border bg-card/40" />
          <div className="h-20 motion-safe:animate-pulse rounded-md border bg-card/40" />
          <div className="h-20 motion-safe:animate-pulse rounded-md border bg-card/40" />
        </div>
        <div className="h-64 motion-safe:animate-pulse rounded-md border bg-card/40" />
      </main>
    </div>
  );
}
