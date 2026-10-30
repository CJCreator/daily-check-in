import { createFileRoute } from "@tanstack/react-router";
import { UserX } from "lucide-react";

import { AppShell } from "@/components/AppShell";
import { QueryState } from "@/components/QueryState";
import { Button } from "@/components/ui/button";
import { ClearanceDialog } from "@/features/offboarding/ClearanceDialog";
import { ImpactDialog } from "@/features/offboarding/ImpactDialog";
import { InitiateOffboardingDialog } from "@/features/offboarding/InitiateOffboardingDialog";
import { OffboardingMetrics } from "@/features/offboarding/OffboardingMetrics";
import { OffboardingPipeline } from "@/features/offboarding/OffboardingPipeline";
import { SettlementDialog } from "@/features/offboarding/SettlementDialog";
import { useOffboarding } from "@/features/offboarding/useOffboarding";

export const Route = createFileRoute("/_authenticated/employees_/offboarding")({
  head: () => ({
    meta: [
      { title: "Employee Offboarding & F&F — CheckInDaily" },
      {
        name: "description",
        content:
          "Manage employee departures, departmental clearances, and full & final settlement execution.",
      },
      { property: "og:title", content: "Employee Offboarding & F&F" },
      {
        property: "og:description",
        content: "End-to-end offboarding and separation settlement pipeline.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: OffboardingPage,
});

function OffboardingPage() {
  const o = useOffboarding();

  if (!o.isHr) {
    // Rendered only for the instant before the redirect effect fires.
    return null;
  }

  return (
    <AppShell
      title="Employee Offboarding & F&F"
      actions={
        <Button
          size="sm"
          onClick={() => o.setInitiateModalOpen(true)}
          className="gap-1.5"
        >
          <UserX className="size-4" />
          Initiate Offboarding
        </Button>
      }
    >
      <div className="space-y-6">
        <QueryState query={o.listQuery}>
          {() => (
            <>
              <OffboardingMetrics o={o} />
              <OffboardingPipeline o={o} />
            </>
          )}
        </QueryState>
      </div>

      <InitiateOffboardingDialog o={o} />
      <ClearanceDialog o={o} />
      <SettlementDialog o={o} />
      <ImpactDialog o={o} />
    </AppShell>
  );
}
