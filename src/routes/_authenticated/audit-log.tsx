import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";

import { AccessDenied } from "@/components/AccessDenied";
import { AppShell } from "@/components/AppShell";
import { QueryErrorState } from "@/components/QueryErrorState";
import { AuditLogScreen } from "@/features/audit-log/AuditLogScreen";
import { LoadingState } from "@/components/ui/loading-state";
import { meQuery } from "@/lib/data";
import { holdsAtLeast } from "@/lib/permissions";

export const Route = createFileRoute("/_authenticated/audit-log")({
  head: () => ({
    meta: [
      { title: "Audit Log — CheckInDaily" },
      {
        name: "description",
        content: "Search the record of sensitive changes and export it.",
      },
    ],
  }),
  component: AuditLogPage,
});

function AuditLogPage() {
  const { data: me, isPending, isError, error, refetch } = useQuery(meQuery);
  const allowed = holdsAtLeast(me?.roles ?? [], "audit.view", "org");

  return (
    <AppShell title="Audit Log">
      {isPending ? (
        <LoadingState message="Checking your access" />
      ) : isError ? (
        <QueryErrorState error={error} refetch={refetch} />
      ) : allowed ? (
        <AuditLogScreen />
      ) : (
        <AccessDenied reason="Only people with audit access can open the audit log." />
      )}
    </AppShell>
  );
}
