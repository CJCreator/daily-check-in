import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";

import { AccessDenied } from "@/components/AccessDenied";
import { AppShell } from "@/components/AppShell";
import { RetentionScreen } from "@/features/retention/RetentionScreen";
import { LoadingState } from "@/components/ui/loading-state";
import { meQuery } from "@/lib/data";
import { holdsAtLeast } from "@/lib/permissions";

export const Route = createFileRoute("/_authenticated/data-retention")({
  head: () => ({
    meta: [
      { title: "Data Retention — CheckInDaily" },
      {
        name: "description",
        content: "Set how long each record type is kept and run the purge.",
      },
    ],
  }),
  component: DataRetentionPage,
});

function DataRetentionPage() {
  const { data: me, isPending } = useQuery(meQuery);
  const allowed = holdsAtLeast(me?.roles ?? [], "settings.manage", "org");

  return (
    <AppShell title="Data Retention">
      {isPending ? (
        <LoadingState message="Loading data retention" />
      ) : allowed ? (
        <RetentionScreen />
      ) : (
        <AccessDenied reason="Only people with the settings permission can manage data retention." />
      )}
    </AppShell>
  );
}
