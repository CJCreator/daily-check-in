import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";

import { AppShell } from "@/components/AppShell";
import { BackLink } from "@/components/BackLink";
import { PilotReconciliationView } from "@/features/pilot-reconciliation/PilotReconciliationView";
import { meQuery } from "@/lib/data";
import { canReachPath } from "@/lib/nav";

export const Route = createFileRoute("/_authenticated/pilot-reconciliation")({
  head: () => ({
    meta: [
      { title: "Pilot Reconciliation — CheckInDaily" },
      {
        name: "description",
        content:
          "Compare payable days per employee with the current process for a payroll run.",
      },
    ],
  }),
  component: PilotReconciliationPage,
});

function PilotReconciliationPage() {
  const { data: me } = useQuery(meQuery);
  if (me && !canReachPath(me.roles, "/pilot-reconciliation")) {
    return (
      <AppShell
        title="Pilot Reconciliation"
        actions={<BackLink to="/payroll-runs" label="Payroll" />}
      >
        <p className="text-sm text-muted-foreground">
          You do not have access to pilot reconciliation.
        </p>
      </AppShell>
    );
  }
  return (
    <AppShell
      title="Pilot Reconciliation"
      actions={<BackLink to="/payroll-runs" label="Payroll" />}
    >
      <PilotReconciliationView />
    </AppShell>
  );
}
