import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { isArchivedStatus } from "@/lib/fnf";
import { useEffect, useState } from "react";

import { holdsAtLeast } from "@/lib/permissions";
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
      { title: "Home — CheckInDaily" },
      {
        name: "description",
        content:
          "Your day at a glance: attendance, shift progress, approvals and your team today.",
      },
      { property: "og:title", content: "Home — CheckInDaily" },
      {
        property: "og:description",
        content:
          "Check in and out, see your leave balance and handle team approvals in one place.",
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
  // The same rule the server applies in getAttentionStrip, so nobody else sees a loading tile.
  const showAttention =
    holdsAtLeast(me?.roles ?? [], "people.edit", "org") ||
    holdsAtLeast(me?.roles ?? [], "payroll.publish", "org");
  const [secondaryReady, setSecondaryReady] = useState(false);

  useEffect(() => {
    // Secondary panels defer until initial frame paints to keep p75 < 2s
    const timer = setTimeout(() => setSecondaryReady(true), 50);
    return () => clearTimeout(timer);
  }, []);

  if (meError) {
    return (
      <AppShell wide={true} title="Home">
        <div className="rounded-md border border-destructive/30 bg-destructive/5 p-4 text-xs text-destructive-text">
          Failed to load account profile. Please refresh the page or sign in
          again.
        </div>
      </AppShell>
    );
  }

  // F55: a settled alumnus gets the vault instead of the work cockpit.
  if (isSettledAlumni) {
    return (
      <AppShell wide={true} title="Former employee">
        <AlumniVault />
      </AppShell>
    );
  }

  return (
    <AppShell wide={true} title="Home">
      <div className="space-y-8 pb-12">
        {showAttention && <AttentionStrip />}
        <section aria-label="Me" className="space-y-4">
          {showTeam && <h2 className="text-section">Me</h2>}
          <CockpitHome />
        </section>

        {showTeam && (
          <section
            aria-label="Team"
            className="space-y-4 border-t border-border pt-8"
          >
            <h2 className="text-section">Team</h2>
            {secondaryReady ? (
              <TeamBlock />
            ) : (
              // Reserves the space so the page does not jump when the team block loads.
              <div
                role="status"
                aria-busy="true"
                className="min-h-96 animate-pulse rounded-md border border-border bg-muted/40"
              >
                <span className="sr-only">Loading your team…</span>
              </div>
            )}
          </section>
        )}
      </div>
    </AppShell>
  );
}
