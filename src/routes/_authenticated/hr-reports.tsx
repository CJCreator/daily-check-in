import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";

import { AppShell } from "@/components/AppShell";
import { HrReportsView } from "@/features/hr-reports/HrReportsView";
import { meQuery } from "@/lib/data";
import { canViewHrReports } from "@/lib/nav";

export const Route = createFileRoute("/_authenticated/hr-reports")({
  head: () => ({
    meta: [
      { title: "HR Reports — CheckInDaily" },
      {
        name: "description",
        content:
          "Monthly tables for headcount, joiners and leavers, attrition, leave used and attendance exceptions, with CSV export.",
      },
    ],
  }),
  component: HrReportsPage,
});

function HrReportsPage() {
  const { data: me } = useQuery(meQuery);
  if (me && !canViewHrReports(me.roles)) {
    return (
      <AppShell title="HR Reports">
        <p className="text-sm text-muted-foreground">
          You do not have access to HR reports.
        </p>
      </AppShell>
    );
  }
  return (
    <AppShell title="HR Reports">
      <HrReportsView />
    </AppShell>
  );
}
