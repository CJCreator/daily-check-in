import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";

import { AppShell } from "@/components/AppShell";
import { AuditLogScreen } from "@/features/audit-log/AuditLogScreen";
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
  const { data: me, isPending } = useQuery(meQuery);
  const allowed = holdsAtLeast(me?.roles ?? [], "audit.view", "org");

  return (
    <AppShell title="Audit Log">
      {isPending ? null : allowed ? (
        <AuditLogScreen />
      ) : (
        <div className="mx-auto max-w-lg py-12 text-center text-xs text-muted-foreground">
          You need the audit permission to view the audit log.
        </div>
      )}
    </AppShell>
  );
}
