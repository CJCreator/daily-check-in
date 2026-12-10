import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { UserX } from "lucide-react";
import { useCallback, useState } from "react";
import { toast } from "sonner";

import { AppShell } from "@/components/AppShell";
import { BackLink } from "@/components/BackLink";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { QueryState } from "@/components/QueryState";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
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
import { formatDayShortIst } from "@/lib/format";
import {
  finalizeAndSettleFnf,
  listOffboardingEmployees,
} from "@/lib/fnf.functions";
import { formatMoney } from "@/features/offboarding/format";
import { withdrawResignation } from "@/lib/rehire.functions";
import { offboardingScreenAccess } from "@/lib/permissions";
import { toUserMessage } from "@/lib/user-message";

export const Route = createFileRoute("/_authenticated/employees_/offboarding")({
  head: () => ({
    meta: [
      { title: "Employee offboarding and final settlement — CheckInDaily" },
      {
        name: "description",
        content: "Manage employee departures, clearances and final settlement.",
      },
      {
        property: "og:title",
        content: "Employee offboarding and final settlement",
      },
      {
        property: "og:description",
        content: "Offboarding steps from notice to final settlement.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  // EMP-05: the People list links here with ?employeeId=<id> to start offboarding that person.
  validateSearch: (
    search: Record<string, unknown>,
  ): { employeeId?: string } => {
    const id = search["employeeId"];
    return typeof id === "string" && id.length > 0 ? { employeeId: id } : {};
  },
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
  const { employeeId } = Route.useSearch();
  const navigate = useNavigate();
  // Drop the param once it has been used, so a refresh doesn't reopen the dialog.
  const clearEmployeeParam = useCallback(() => {
    void navigate({
      to: "/employees/offboarding",
      search: {},
      replace: true,
    });
  }, [navigate]);
  const o = useOffboarding({
    preselectEmployeeId: employeeId,
    onPreselectHandled: clearEmployeeParam,
  });

  if (!o.isHr) {
    // Rendered only for the instant before the redirect effect fires.
    return null;
  }

  return (
    <AppShell
      title="Employee offboarding and final settlement"
      actions={
        <div className="flex items-center gap-2">
          <BackLink to="/employees" label="Employees" />
          <Button
            size="sm"
            onClick={() => o.setInitiateModalOpen(true)}
            className="gap-1.5"
          >
            <UserX className="size-4" />
            Start offboarding
          </Button>
        </div>
      }
    >
      <div className="space-y-6">
        <QueryState query={o.listQuery}>
          {() => (
            <>
              <OffboardingMetrics o={o} />
              <OffboardingPipeline o={o} />
              <WithdrawExitSection
                rows={o.employees as unknown as WithdrawRow[]}
              />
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

type WithdrawRow = {
  id: string;
  name: string;
  employee_code: string | null;
  offboarding_status: string | null;
  last_working_day: string | null;
};

// Exits that can still be taken back: nothing has been finalised yet.
const WITHDRAWABLE_STATUSES = [
  "notice_period",
  "clearance_pending",
  "settlement_drafted",
];
const MIN_WITHDRAW_REASON = 5;

/** HR: take back an exit that is not finalised yet. A reason is required and kept on record. */
function WithdrawExitSection({ rows }: { rows: WithdrawRow[] }) {
  const queryClient = useQueryClient();
  const withdrawFn = useServerFn(withdrawResignation);
  const [target, setTarget] = useState<WithdrawRow | null>(null);
  const [reason, setReason] = useState("");
  const pending = rows.filter((r) =>
    WITHDRAWABLE_STATUSES.includes(String(r.offboarding_status)),
  );
  const reasonOk = reason.trim().length >= MIN_WITHDRAW_REASON;

  const withdraw = useMutation({
    mutationFn: (v: { employeeId: string; reason: string }) =>
      withdrawFn({ data: v }),
    onSuccess: () => {
      toast.success("Exit withdrawn. The employee stays on the team.");
      setTarget(null);
      setReason("");
      void queryClient.invalidateQueries({
        queryKey: ["offboarding-employees"],
      });
      void queryClient.invalidateQueries({ queryKey: ["employees"] });
    },
    onError: (e) =>
      toast.error(toUserMessage(e, "Could not withdraw this exit.")),
  });

  if (pending.length === 0) return null;

  return (
    <section className="space-y-2" aria-labelledby="withdraw-exit-heading">
      <h2
        id="withdraw-exit-heading"
        className="text-sm font-semibold text-foreground"
      >
        Withdraw an exit
      </h2>
      <p className="text-xs text-muted-foreground">
        If someone decides to stay, you can take their exit back until the full
        and final settlement is confirmed.
      </p>
      <ul className="divide-y divide-border/70 rounded-md border border-border/80 bg-card">
        {pending.map((r) => (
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
                Last working day{" "}
                {formatDayShortIst(r.last_working_day) || "not set"}
              </p>
            </div>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setReason("");
                setTarget(r);
              }}
            >
              Withdraw exit
            </Button>
          </li>
        ))}
      </ul>

      <Dialog
        open={target !== null}
        onOpenChange={(open) => {
          if (!open && !withdraw.isPending) setTarget(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Withdraw exit</DialogTitle>
            <DialogDescription>
              {target
                ? `This cancels ${target.name}'s exit and keeps them as a current employee. Any unfinished settlement draft is discarded. Tell us why, so there is a record.`
                : ""}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <label
              htmlFor="withdraw-reason"
              className="text-sm font-medium text-foreground"
            >
              Reason (at least {MIN_WITHDRAW_REASON} characters)
            </label>
            <Textarea
              id="withdraw-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={1000}
              rows={3}
            />
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              disabled={withdraw.isPending}
              onClick={() => setTarget(null)}
            >
              Keep the exit
            </Button>
            <Button
              disabled={!reasonOk || withdraw.isPending}
              onClick={() => {
                if (!target) return;
                withdraw.mutate({
                  employeeId: target.id,
                  reason: reason.trim(),
                });
              }}
            >
              {withdraw.isPending ? "Withdrawing..." : "Yes, withdraw exit"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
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
  });
  const rows = ((listQuery.data ?? []) as unknown as ConfirmRow[]).filter((r) =>
    awaitsConfirmationBy(r, userId),
  );

  return (
    <AppShell
      title="Employee offboarding and final settlement"
      actions={<BackLink to="/employees" label="Employees" />}
    >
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
                      Last working day{" "}
                      {formatDayShortIst(r.last_working_day) || "not set"}. Net
                      settlement{" "}
                      {formatMoney(Number(r.settlement?.net_settlement ?? 0))}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    disabled={confirm.isPending}
                    onClick={() => setToConfirm(r)}
                  >
                    Confirm settlement
                  </Button>
                </li>
              ))}
            </ul>
          )
        }
      </QueryState>

      <ConfirmDialog
        open={toConfirm !== null}
        onOpenChange={(open) => {
          if (!open) setToConfirm(null);
        }}
        title={
          toConfirm
            ? `Confirm and lock ${toConfirm.name}'s final settlement?`
            : "Confirm final settlement?"
        }
        description={
          toConfirm
            ? `Net settlement ${formatMoney(
                Number(toConfirm.settlement?.net_settlement ?? 0),
              )}. Confirming archives the employee as a former employee.`
            : ""
        }
        tone="destructive"
        irreversible
        confirmLabel="Confirm and lock"
        onConfirm={async () => {
          const id = toConfirm?.settlement?.id;
          if (!id) return;
          await confirm.mutateAsync(id);
        }}
      />
    </AppShell>
  );
}
