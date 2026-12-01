import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";

import { AppShell } from "@/components/AppShell";
import { DataRequestsScreen } from "@/features/retention/DataRequestsScreen";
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
  const { data: me, isPending } = useQuery(meQuery);
  // HR only: people.edit at company scope is held by the HR role alone. The server checks it too.
  const allowed = holdsAtLeast(me?.roles ?? [], "people.edit", "org");

  return (
    <AppShell title="Data Requests">
      {isPending ? null : allowed ? (
        <DataRequestsScreen />
      ) : (
        <div className="mx-auto max-w-lg py-12 text-center text-xs text-muted-foreground">
          Only HR can see data requests and personal-data retention.
        </div>
      )}
    </AppShell>
  );
}
