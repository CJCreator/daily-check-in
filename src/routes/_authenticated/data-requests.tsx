import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";

import { AccessDenied } from "@/components/AccessDenied";
import { AppShell } from "@/components/AppShell";
import { QueryErrorState } from "@/components/QueryErrorState";
import { DataRequestsScreen } from "@/features/retention/DataRequestsScreen";
import { LoadingState } from "@/components/ui/loading-state";
import { meQuery } from "@/lib/data";
import { holdsAtLeast } from "@/lib/permissions";

export const Route = createFileRoute("/_authenticated/data-requests")({
  head: () => ({
    meta: [
      { title: "Data Requests — CheckInDaily" },
      {
        name: "description",
        content:
          "Log requests to see, correct or erase personal data, and anonymise former employees after the retention period.",
      },
    ],
  }),
  component: DataRequestsPage,
});

function DataRequestsPage() {
  const { data: me, isPending, isError, error, refetch } = useQuery(meQuery);
  // HR only: people.edit at company scope is held by the HR role alone. The server checks it too.
  const allowed = holdsAtLeast(me?.roles ?? [], "people.edit", "org");

  return (
    <AppShell title="Data Requests">
      {isPending ? (
        <LoadingState message="Loading data requests" />
      ) : isError ? (
        <QueryErrorState error={error} refetch={refetch} />
      ) : allowed ? (
        <DataRequestsScreen />
      ) : (
        <AccessDenied reason="Only HR admins can see data requests and personal-data retention." />
      )}
    </AppShell>
  );
}
