import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";

import { AppShell } from "@/components/AppShell";
import { CockpitHome } from "@/components/home/CockpitHome";
import { ApprovalInbox } from "@/components/home/ApprovalInbox";
import { TodayStatus } from "@/components/home/TodayStatus";
import { meQuery } from "@/lib/data";
import { getHomeTitleForRole } from "@/lib/nav";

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
        content: "A unified cockpit for attendance, work clock and team approvals.",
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
  const { data: me } = useQuery(meQuery);
  const kind = getHomeTitleForRole(me?.roles ?? []);
  const isManagementRole = kind === "hr_admin" || kind === "manager" || kind === "team_lead";

  return (
    <AppShell wide={true} title={TITLE[kind] ?? "Home"}>
      <div className="space-y-6 pb-12">
        {/* Finalized Cockpit Design */}
        <CockpitHome />

        {/* Manager & Approver Operations for supervisory roles */}
        {isManagementRole && (
          <div className="mt-8 pt-6 border-t border-border space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-foreground">
                  Manager &amp; Approver Operations
                </h3>
                <p className="text-xs text-muted-foreground">
                  Pending actions and team attendance status for your role ({TITLE[kind]}).
                </p>
              </div>
            </div>
            <ApprovalInbox />
            <TodayStatus />
          </div>
        )}
      </div>
    </AppShell>
  );
}
