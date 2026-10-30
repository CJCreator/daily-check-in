import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";

import { AppShell } from "@/components/AppShell";
import { RetentionScreen } from "@/features/retention/RetentionScreen";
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
      {isPending ? null : allowed ? (
        <RetentionScreen />
      ) : (
        <div className="mx-auto max-w-lg py-12 text-center text-xs text-muted-foreground">
          You need the settings permission to manage data retention.
        </div>
      )}
    </AppShell>
  );
}
