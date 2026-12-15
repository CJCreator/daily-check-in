import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";

import { AccessDenied } from "@/components/AccessDenied";
import { AppShell } from "@/components/AppShell";
import { QueryErrorState } from "@/components/QueryErrorState";
import { GoLiveScreen } from "@/features/go-live/GoLiveScreen";
import { LoadingState } from "@/components/ui/loading-state";
import { meQuery } from "@/lib/data";
import { holdsAtLeast } from "@/lib/permissions";

export const Route = createFileRoute("/_authenticated/go-live")({
  head: () => ({
    meta: [
      { title: "Go-live Readiness — CheckInDaily" },
      {
        name: "description",
        content:
          "See what still needs fixing before you go live, check by check.",
      },
    ],
  }),
  component: GoLivePage,
});

function GoLivePage() {
  const { data: me, isPending, isError, error, refetch } = useQuery(meQuery);
  const allowed = holdsAtLeast(me?.roles ?? [], "system.health", "org");

  return (
    <AppShell title="Go-live Readiness">
      {isPending ? (
        <LoadingState message="Checking your access" />
      ) : isError ? (
        <QueryErrorState error={error} refetch={refetch} />
      ) : allowed ? (
        <GoLiveScreen />
      ) : (
        <AccessDenied reason="Only people with system health access can open go-live readiness." />
      )}
    </AppShell>
  );
}
