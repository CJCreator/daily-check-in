import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { isArchivedStatus } from "@/lib/fnf";
import { useEffect, useState } from "react";

import { AppShell } from "@/components/AppShell";
import { AlumniVault } from "@/components/home/AlumniVault";
import { CockpitHome } from "@/components/home/CockpitHome";
import { TeamBlock } from "@/components/home/TeamBlock";
import { AttentionStrip } from "@/features/home/AttentionStrip";
import { meQuery } from "@/lib/data";
import { canSeeTeamBlock } from "@/lib/home-team";

export const Route = createFileRoute("/_authenticated/home")({
  head: () => ({
    meta: [
      { title: "Home — Attendance Tracker" },
      {
        name: "description",
        content:
          "Your day at a glance: attendance, live shift progress, approvals and team today.",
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

function HomePage() {
  const { data: me, isError: meError } = useQuery(meQuery);
  const isSettledAlumni = isArchivedStatus(me?.employee?.offboarding_status);
  const showTeam = canSeeTeamBlock(me?.roles ?? []);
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

  // F55: a settled alumnus gets the vault instead of the work cockpit.
  if (isSettledAlumni) {
    return (
      <AppShell wide={true} title="Alumni Vault">
        <AlumniVault />
      </AppShell>
    );
  }

  return (
    <AppShell wide={true} title="Home">
      <div className="space-y-6 pb-12">
        <AttentionStrip />
        <section aria-label="Me" className="space-y-4">
          {showTeam && (
            <h2 className="text-sm font-bold text-foreground">Me</h2>
          )}
          <CockpitHome />
        </section>

        {showTeam && secondaryReady && (
          <section
            aria-label="Team"
            className="space-y-4 border-t border-border pt-6"
          >
            <h2 className="text-sm font-bold text-foreground">Team</h2>
            <TeamBlock />
          </section>
        )}
      </div>
    </AppShell>
  );
}
