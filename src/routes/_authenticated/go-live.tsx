import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";

import { AppShell } from "@/components/AppShell";
import { GoLiveScreen } from "@/features/go-live/GoLiveScreen";
import { meQuery } from "@/lib/data";
import { holdsAtLeast } from "@/lib/permissions";

export const Route = createFileRoute("/_authenticated/go-live")({
  head: () => ({
    meta: [
      { title: "Go-live Readiness — CheckInDaily" },
      {
        name: "description",
        content: "See what still blocks cutover, check by check.",
      },
    ],
  }),
  component: GoLivePage,
});

function GoLivePage() {
  const { data: me, isPending } = useQuery(meQuery);
  const allowed = holdsAtLeast(me?.roles ?? [], "system.health", "org");

  return (
    <AppShell title="Go-live Readiness">
      {isPending ? null : allowed ? (
        <GoLiveScreen />
      ) : (
        <div className="mx-auto max-w-lg py-12 text-center text-xs text-muted-foreground">
          You need the system health permission to view go-live readiness.
        </div>
      )}
    </AppShell>
  );
}
