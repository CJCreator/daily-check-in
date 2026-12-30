import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  HeadContent,
  Scripts,
  type ErrorComponentProps,
} from "@tanstack/react-router";
import { useEffect, type ReactNode } from "react";

import appCss from "../styles.css?url";
import { AppShell } from "@/components/AppShell";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { createAuthChangeFilter } from "@/lib/auth-refresh";
import { meQuery } from "@/lib/data";
import {
  listenForUncaughtErrors,
  reportClientError,
} from "@/lib/report-client-error";
import { Toaster } from "@/components/ui/sonner";
import { Button } from "@/components/ui/button";
import { LiveAnnouncer } from "@/components/LiveAnnouncer";
import { supabase } from "@/integrations/supabase/client";

function NotFoundBody({ inShell }: { inShell: boolean }) {
  return (
    <div
      className={
        inShell
          ? "flex items-center justify-center px-4 py-16"
          : "flex min-h-screen items-center justify-center bg-background px-4"
      }
    >
      <div className="max-w-md text-center">
        <h1 className="text-7xl font-bold text-foreground">404</h1>
        <h2 className="mt-4 text-xl font-semibold text-foreground">
          Page not found
        </h2>
        <p className="mt-2 text-sm text-muted-foreground">
          The page you're looking for doesn't exist or has been moved.
        </p>
        <div className="mt-6">
          <Button asChild>
            <Link to="/home">Go to Home</Link>
          </Button>
        </div>
      </div>
    </div>
  );
}

/** Signed-in people see the 404 inside the app shell (menu and bottom bar); visitors see it bare. */
function NotFoundComponent() {
  const { data: me } = useQuery(meQuery);
  if (me) {
    return (
      <AppShell>
        <NotFoundBody inShell />
      </AppShell>
    );
  }
  return <NotFoundBody inShell={false} />;
}

function ErrorComponent({ error, reset }: ErrorComponentProps) {
  console.error(error);
  const router = useRouter();
  useEffect(() => reportClientError(error, "route"), [error]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-xl font-semibold tracking-tight text-foreground">
          This page didn't load
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {error instanceof Error && error.name === "ConnectionError"
            ? "We could not reach CheckInDaily. Check your internet connection, then try again. You are still signed in."
            : "Something went wrong on our end. Try again, or go back to Home."}
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <Button
            onClick={() => {
              router.invalidate();
              reset();
            }}
          >
            Try again
          </Button>
          <Button asChild variant="outline">
            <a href="/home">Go to Home</a>
          </Button>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()(
  {
    head: () => ({
      meta: [
        { charSet: "utf-8" },
        {
          name: "viewport",
          content: "width=device-width, initial-scale=1, viewport-fit=cover",
        },
        { title: "CheckInDaily" },
        { name: "robots", content: "noindex,nofollow" },
        { name: "color-scheme", content: "light dark" },
        {
          name: "theme-color",
          content: "#f7f8fa",
          media: "(prefers-color-scheme: light)",
        },
        {
          name: "theme-color",
          content: "#0f1115",
          media: "(prefers-color-scheme: dark)",
        },
        {
          name: "description",
          content:
            "CheckInDaily: attendance, leave, approvals and payroll for your team.",
        },
        { property: "og:title", content: "CheckInDaily" },
        {
          property: "og:description",
          content:
            "CheckInDaily: attendance, leave, approvals and payroll for your team.",
        },
        { property: "og:type", content: "website" },
      ],
      links: [
        {
          rel: "stylesheet",
          href: appCss,
        },
        { rel: "icon", href: "/favicon.png", type: "image/png" },
        { rel: "apple-touch-icon", href: "/icons/icon-192.png" },
        { rel: "manifest", href: "/manifest.webmanifest" },
        {
          rel: "preload",
          href: "/fonts/inter-latin-var.woff2",
          as: "font",
          type: "font/woff2",
          crossOrigin: "anonymous",
        },
      ],
    }),
    shellComponent: RootShell,
    component: RootComponent,
    notFoundComponent: NotFoundComponent,
    errorComponent: ErrorComponent,
  },
);

function RootShell({ children }: { children: ReactNode }) {
  const nonce = useRouter().options.ssr?.nonce;
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <HeadContent />
        <script
          nonce={nonce}
          // The browser hides a nonce from the page once it has checked it.
          suppressHydrationWarning
          dangerouslySetInnerHTML={{
            __html: `(function() {
              try {
                var theme = localStorage.getItem('theme');
                var isDark = theme === 'dark' || (!theme && window.matchMedia('(prefers-color-scheme: dark)').matches);
                if (isDark) document.documentElement.classList.add('dark');
                else document.documentElement.classList.remove('dark');
              } catch (e) {}
            })();`,
          }}
        />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();
  const router = useRouter();

  useEffect(() => {
    const isRealChange = createAuthChangeFilter();
    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      if (!isRealChange(event, session?.user.id ?? null)) return;
      // Cleared first, so a tab left open on another screen drops what it was showing.
      if (event === "SIGNED_OUT") queryClient.clear();
      router.invalidate();
      if (event !== "SIGNED_OUT") queryClient.invalidateQueries();
    });
    return () => data.subscription.unsubscribe();
  }, [router, queryClient]);

  useEffect(() => listenForUncaughtErrors(), []);

  return (
    <QueryClientProvider client={queryClient}>
      <ErrorBoundary
        boundaryName="RootApplicationBoundary"
        onReset={() => {
          queryClient.invalidateQueries();
          router.invalidate();
        }}
      >
        <Outlet />
      </ErrorBoundary>
      <Toaster />
      <LiveAnnouncer />
    </QueryClientProvider>
  );
}
