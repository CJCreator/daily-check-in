import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { UserX } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { AppShell } from "@/components/AppShell";
import { QueryState } from "@/components/QueryState";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ClearanceDialog } from "@/features/offboarding/ClearanceDialog";
import { ImpactDialog } from "@/features/offboarding/ImpactDialog";
import { InitiateOffboardingDialog } from "@/features/offboarding/InitiateOffboardingDialog";
import { OffboardingMetrics } from "@/features/offboarding/OffboardingMetrics";
import { OffboardingPipeline } from "@/features/offboarding/OffboardingPipeline";
import { SettlementDialog } from "@/features/offboarding/SettlementDialog";
import { useOffboarding } from "@/features/offboarding/useOffboarding";
import { meQuery } from "@/lib/data";
import {
  finalizeAndSettleFnf,
  listOffboardingEmployees,
} from "@/lib/fnf.functions";
import { formatMoney } from "@/lib/payroll";
import { offboardingScreenAccess } from "@/lib/permissions";
import { toUserMessage } from "@/lib/user-message";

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
  const { data: me } = useQuery(meQuery);
  // Admin (fnf.settle without HR offboarding rights) gets the confirm-only view. It must not mount
  // useOffboarding, which sends anyone who is not HR back to /home. Wait for the roles first.
  if (me === undefined) return null;
  if (me && offboardingScreenAccess(me.roles) === "confirm")
    return <ConfirmOnlyOffboardingPage userId={me.userId} />;
  return <HrOffboardingPage />;
}

function HrOffboardingPage() {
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

type ConfirmRow = {
  id: string;
  name: string;
  employee_code: string | null;
  last_working_day: string | null;
  settlement: {
    id: string;
    status: string;
    net_settlement: number | string | null;
    prepared_by_user_id?: string | null;
  } | null;
};

/** True when someone else prepared the settlement and it waits for this user's confirmation. */
function awaitsConfirmationBy(row: ConfirmRow, userId: string): boolean {
  const s = row.settlement;
  return (
    !!s &&
    s.status !== "settled" &&
    !!s.prepared_by_user_id &&
    s.prepared_by_user_id !== userId
  );
}

/**
 * Admin confirm-only view: settlements HR has prepared, each with a Confirm button. Nothing here
 * starts an offboarding, edits a clearance or changes a settlement figure.
 */
function ConfirmOnlyOffboardingPage({ userId }: { userId: string }) {
  const queryClient = useQueryClient();
  const listFn = useServerFn(listOffboardingEmployees);
  const confirmFn = useServerFn(finalizeAndSettleFnf);
  const listQuery = useQuery({
    queryKey: ["offboarding-employees"],
    queryFn: () => listFn(),
  });
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [toConfirm, setToConfirm] = useState<ConfirmRow | null>(null);
  const confirm = useMutation({
    mutationFn: (settlementId: string) =>
      confirmFn({ data: { settlement_id: settlementId } }),
    onSuccess: () => {
      toast.success("Full and final settlement confirmed and locked.");
      void queryClient.invalidateQueries({
        queryKey: ["offboarding-employees"],
      });
    },
    onError: (e) =>
      toast.error(toUserMessage(e, "Could not confirm this settlement.")),
    onSettled: () => setPendingId(null),
  });
  const rows = ((listQuery.data ?? []) as unknown as ConfirmRow[]).filter((r) =>
    awaitsConfirmationBy(r, userId),
  );

  return (
    <AppShell title="Employee Offboarding & F&F">
      <p className="mb-4 rounded-md border border-border/70 bg-card px-4 py-2.5 text-xs text-muted-foreground">
        Confirm-only view. HR prepares each full and final settlement; you check
        it and confirm. Confirming locks the settlement for good.
      </p>
      <QueryState
        query={listQuery}
        empty={{ heading: "No settlements are waiting for you." }}
      >
        {() =>
          rows.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No settlements are waiting for you.
            </p>
          ) : (
            <ul className="divide-y divide-border/70 rounded-md border border-border/80 bg-card">
              {rows.map((r) => (
                <li
                  key={r.id}
                  className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm"
                >
                  <div className="mr-auto">
                    <p className="font-medium text-foreground">
                      {r.name}
                      {r.employee_code ? ` (${r.employee_code})` : ""}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Last working day {r.last_working_day ?? "not set"}. Net
                      settlement{" "}
                      {formatMoney(Number(r.settlement?.net_settlement ?? 0))}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    disabled={confirm.isPending}
                    onClick={() => setToConfirm(r)}
                  >
                    {pendingId === r.settlement?.id
                      ? "Confirming..."
                      : "Confirm settlement"}
                  </Button>
                </li>
              ))}
            </ul>
          )
        }
      </QueryState>

      <Dialog
        open={toConfirm !== null}
        onOpenChange={(open) => {
          if (!open) setToConfirm(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-destructive-text">
              Confirm full and final settlement
            </DialogTitle>
            <DialogDescription>
              {toConfirm
                ? `${toConfirm.name}: net settlement ${formatMoney(
                    Number(toConfirm.settlement?.net_settlement ?? 0),
                  )}. Confirming locks this settlement for good and archives the employee.`
                : ""}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setToConfirm(null)}>
              Cancel
            </Button>
            <Button
              disabled={confirm.isPending}
              onClick={() => {
                const id = toConfirm?.settlement?.id;
                if (!id) return;
                setPendingId(id);
                setToConfirm(null);
                confirm.mutate(id);
              }}
            >
              Confirm and lock
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}
