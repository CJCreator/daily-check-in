import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { isArchivedStatus } from "@/lib/fnf";
import { useEffect, useState } from "react";

import { AppShell } from "@/components/AppShell";
import { AlumniVault } from "@/components/home/AlumniVault";
import { CockpitHome } from "@/components/home/CockpitHome";
import { NeedsAttentionQueue } from "@/components/home/NeedsAttentionQueue";
import { TodayStatus } from "@/components/home/TodayStatus";
import { meQuery } from "@/lib/data";
import { getHomeTitleForRole } from "@/lib/nav";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/home")({
  head: () => ({
    meta: [
      { title: "Home — Attendance Tracker" },
      {
        name: "description",
        content:
          "Your day at a glance: attendance, live shift progress, approvals and team overview.",
      },
      { property: "og:title", content: "Home — Attendance Tracker" },
      {
        property: "og:description",
        content:
          "A unified cockpit for attendance, work clock and team approvals.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: HomePage,
});

const TITLE: Record<string, string> = {
  employee: "My Day",
  team_lead: "Team Overview",
  manager: "Management Overview",
  hr_admin: "Operations Overview",
};

function HomePage() {
  const { data: me, isError: meError } = useQuery(meQuery);
  const isSettledAlumni = isArchivedStatus(me?.employee?.offboarding_status);
  const kind = getHomeTitleForRole(me?.roles ?? []);
  const isManagementRole =
    kind === "hr_admin" || kind === "manager" || kind === "team_lead";
  const [activePersona, setActivePersona] = useState<
    "all" | "personal" | "management"
  >("all");
  const [secondaryReady, setSecondaryReady] = useState(false);

  useEffect(() => {
    // Secondary panels defer until initial frame paints to keep p75 < 2s
    const timer = setTimeout(() => setSecondaryReady(true), 50);
    return () => clearTimeout(timer);
  }, []);

  if (meError) {
    return (
      <AppShell wide={true} title="Home">
        <div className="rounded-md border border-destructive/30 bg-destructive/5 p-4 text-xs text-destructive">
          Failed to load account profile. Please refresh the page or sign in
          again.
        </div>
      </AppShell>
    );
  }

  // F55: a settled alumnus gets the vault instead of the work cockpit —
  // no check-in controls, no approvals, no persona switcher.
  if (isSettledAlumni) {
    return (
      <AppShell wide={true} title="Alumni Vault">
        <AlumniVault />
      </AppShell>
    );
  }

  const personaSwitcher = isManagementRole ? (
    <div className="flex items-center rounded-md border bg-muted/40 p-0.5 text-xs">
      <button
        type="button"
        onClick={() => setActivePersona("all")}
        className={cn(
          "px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer",
          activePersona === "all"
            ? "bg-background text-foreground shadow-xs"
            : "text-muted-foreground hover:text-foreground",
        )}
      >
        Unified View
      </button>
      <button
        type="button"
        onClick={() => setActivePersona("personal")}
        className={cn(
          "px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer",
          activePersona === "personal"
            ? "bg-background text-foreground shadow-xs"
            : "text-muted-foreground hover:text-foreground",
        )}
      >
        My Day
      </button>
      <button
        type="button"
        onClick={() => setActivePersona("management")}
        className={cn(
          "px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer",
          activePersona === "management"
            ? "bg-background text-foreground shadow-xs"
            : "text-muted-foreground hover:text-foreground",
        )}
      >
        {kind === "hr_admin" ? "Operations" : "Team & Approvals"}
      </button>
    </div>
  ) : null;

  const showPersonal =
    !isManagementRole ||
    activePersona === "all" ||
    activePersona === "personal";
  const showManagement =
    isManagementRole &&
    (activePersona === "all" || activePersona === "management");

  return (
    <AppShell
      wide={true}
      title={activePersona === "personal" ? "My Day" : (TITLE[kind] ?? "Home")}
      actions={personaSwitcher}
    >
      <div className="space-y-6 pb-12">
        {showPersonal && <CockpitHome />}

        {showManagement && secondaryReady && (
          <div
            className={cn(
              "space-y-4",
              showPersonal && "mt-8 pt-6 border-t border-border",
            )}
          >
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-sm font-bold text-foreground">
                  Manager &amp; Approver Operations
                </h2>
                <p className="text-xs text-muted-foreground">
                  Pending actions and team attendance status for your role (
                  {TITLE[kind]}).
                </p>
              </div>
            </div>
            <NeedsAttentionQueue />
            <TodayStatus />
          </div>
        )}
      </div>
    </AppShell>
  );
}
