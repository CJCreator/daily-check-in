import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { AppShell } from "@/components/AppShell";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { QueryState } from "@/components/QueryState";
import { StatusChip } from "@/components/StatusChip";
import { Button } from "@/components/ui/button";
import { DataTableFrame } from "@/components/ui/data-table-frame";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { useServerFn } from "@tanstack/react-start";
import type { AttendanceCode, PayrollTreatment } from "@/lib/attendance";

import {
  deleteAttendanceCode,
  saveAttendanceCode,
  toggleArchiveAttendanceCode,
} from "@/lib/codes.functions";
import { codesQuery, codeUsageQuery, meQuery } from "@/lib/data";
import { toastError } from "@/lib/friendly-error";
import { holdsAtLeast } from "@/lib/permissions";

export const Route = createFileRoute("/_authenticated/codes")({
  head: () => ({
    meta: [
      { title: "Attendance Codes — CheckInDaily" },
      {
        name: "description",
        content:
          "Add, edit and archive the attendance status codes used across the app.",
      },
      { property: "og:title", content: "Attendance Codes" },
      {
        property: "og:description",
        content:
          "Maintain attendance status codes, colours and approval flags.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: CodesPage,
});

type Draft = {
  id?: string;
  short_code: string;
  label: string;
  color: string;
  requires_approval: boolean;
  archived: boolean;
  sort_order: number;
  payroll_treatment: PayrollTreatment;
  /** Paid out in a Full & Final settlement (0128). Undefined before the column exists. */
  is_encashable?: boolean;
};

const BLANK: Draft = {
  short_code: "",
  label: "",
  color: "#64748b",
  requires_approval: false,
  archived: false,
  sort_order: 100,
  payroll_treatment: "paid_working",
};

function CodesPage() {
  const queryClient = useQueryClient();
  const { data: me, isPending: meLoading } = useQuery(meQuery);
  const isHr = holdsAtLeast(me?.roles ?? [], "policies.manage", "org");
  const codesQ = useQuery(codesQuery);
  const codes = codesQ.data ?? [];
  const { data: usage = {} } = useQuery(codeUsageQuery(codes.map((c) => c.id)));
  const [pendingDelete, setPendingDelete] = useState<AttendanceCode | null>(
    null,
  );
  const [draft, setDraft] = useState<Draft | null>(null);
  // The "Encashable at exit" switch appears only once migration 0128 has added the column.
  const hasEncashableColumn = codes.some((c) => "is_encashable" in c);

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["codes"] });
    queryClient.invalidateQueries({ queryKey: ["code-usage"] });
    queryClient.invalidateQueries({ queryKey: ["chains"] });
  };

  const saveAttendanceCodeServer = useServerFn(saveAttendanceCode);
  const deleteAttendanceCodeServer = useServerFn(deleteAttendanceCode);
  const toggleArchiveAttendanceCodeServer = useServerFn(
    toggleArchiveAttendanceCode,
  );

  const save = useMutation({
    mutationFn: async (d: Draft) => {
      await saveAttendanceCodeServer({
        data: {
          id: d.id || undefined,
          short_code: d.short_code,
          label: d.label,
          color: d.color,
          requires_approval: d.requires_approval,
          archived: d.archived,
          sort_order: d.sort_order,
          payroll_treatment: d.payroll_treatment,
          ...(hasEncashableColumn
            ? { is_encashable: Boolean(d.is_encashable) }
            : {}),
        },
      });
    },
    onSuccess: () => {
      refresh();
      setDraft(null);
      toast.success("Code saved");
    },
    onError: (e: unknown) => toastError(e),
  });

  const remove = useMutation({
    mutationFn: async (code: AttendanceCode) => {
      await deleteAttendanceCodeServer({ data: { id: code.id } });
    },
    onSuccess: () => {
      refresh();
      toast.success("Code deleted");
    },
    onError: (e: unknown) => toastError(e),
  });

  const toggleArchive = useMutation({
    mutationFn: async (code: AttendanceCode) => {
      await toggleArchiveAttendanceCodeServer({ data: { id: code.id } });
    },
    onSuccess: refresh,
    onError: (e: unknown) => toastError(e),
  });

  if (meLoading) {
    return (
      <AppShell title="Attendance codes">
        <p className="text-sm text-muted-foreground" role="status">
          Loading...
        </p>
      </AppShell>
    );
  }

  if (!isHr) {
    return (
      <AppShell title="Attendance codes">
        <p className="text-sm text-muted-foreground">
          Only HR / Admin can configure attendance codes.
        </p>
      </AppShell>
    );
  }

  return (
    <AppShell
      title="Attendance codes"
      actions={
        <Button size="sm" onClick={() => setDraft({ ...BLANK })}>
          <Plus className="mr-1.5 size-4" /> Add code
        </Button>
      }
    >
      <QueryState
        query={codesQ}
        empty={{
          heading: "No attendance codes yet",
          subtext: 'Click "Add code" to create the first one.',
        }}
      >
        {() => (
          <DataTableFrame className="rounded-md border bg-card text-card-foreground">
            <table className="w-full text-sm">
              <thead className="bg-muted/60 text-xs">
                <tr>
                  <th className="px-3 py-2 text-left font-medium text-foreground">
                    Code
                  </th>
                  <th className="px-3 py-2 text-left font-medium text-foreground">
                    Label
                  </th>
                  <th className="px-3 py-2 text-left font-medium text-foreground">
                    Approval policy
                  </th>
                  <th className="px-3 py-2 text-left font-medium text-foreground">
                    Payroll Treatment
                  </th>
                  <th className="px-3 py-2 text-left font-medium text-foreground">
                    Usage count
                  </th>
                  <th className="px-3 py-2 text-right font-medium text-foreground">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody>
                {codes.map((code) => {
                  const used = usage[code.id] ?? 0;
                  return (
                    <tr
                      key={code.id}
                      className="border-t hover:bg-muted/30 transition-colors"
                    >
                      <td className="px-3 py-2">
                        <div className="flex items-center gap-2">
                          <StatusChip
                            code={code.short_code}
                            status={code.short_code}
                          />
                          {code.archived && (
                            <StatusChip variant="neutral" label="Archived" />
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2 font-medium text-foreground">
                        {code.label}
                      </td>
                      <td className="px-3 py-2 text-muted-foreground text-xs">
                        {code.requires_approval ? (
                          <StatusChip
                            variant="warning"
                            label="Approval required"
                          />
                        ) : (
                          "Direct check-in"
                        )}
                      </td>
                      <td className="px-3 py-2 text-xs">
                        {code.payroll_treatment === "paid_non_working" ? (
                          <span className="rounded bg-info/10 px-1.5 py-0.5 font-medium text-info-text">
                            Paid (Non-working)
                          </span>
                        ) : code.payroll_treatment === "leave_deduction" ? (
                          <span className="rounded bg-muted px-1.5 py-0.5 font-medium text-foreground">
                            Leave deduction
                          </span>
                        ) : code.payroll_treatment === "unpaid_loss_of_pay" ? (
                          <span className="rounded bg-destructive/10 px-1.5 py-0.5 font-medium text-destructive-text">
                            Loss of Pay (LOP)
                          </span>
                        ) : (
                          <span className="rounded bg-success/10 px-1.5 py-0.5 font-medium text-success-text">
                            Paid (Working)
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2 tabular-nums text-xs text-muted-foreground">
                        {used} entries
                      </td>
                      <td className="px-3 py-2 text-right">
                        <div className="flex justify-end gap-1.5">
                          <Button
                            variant="outline"
                            size="sm"
                            className="min-h-[44px] sm:min-h-0 sm:h-8"
                            onClick={() =>
                              setDraft({
                                ...code,
                                is_encashable: Boolean(
                                  (code as { is_encashable?: boolean | null })
                                    .is_encashable,
                                ),
                                payroll_treatment:
                                  (code.payroll_treatment as PayrollTreatment) ??
                                  "paid_working",
                              })
                            }
                          >
                            Edit
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            className="min-h-[44px] sm:min-h-0 sm:h-8"
                            onClick={() => toggleArchive.mutate(code)}
                          >
                            {code.archived ? "Restore" : "Archive"}
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            className="min-h-[44px] sm:min-h-0 sm:h-8"
                            disabled={used > 0}
                            aria-describedby={
                              used > 0
                                ? `code-delete-note-${code.id}`
                                : undefined
                            }
                            onClick={() => setPendingDelete(code)}
                          >
                            Delete
                          </Button>
                          {used > 0 && (
                            <span
                              id={`code-delete-note-${code.id}`}
                              className="self-center text-xs text-muted-foreground"
                            >
                              In use. Archive instead.
                            </span>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </DataTableFrame>
        )}
      </QueryState>
      <p className="mt-2.5 text-xs text-muted-foreground">
        Attendance codes actively recorded in employee entries cannot be
        permanently deleted. Archive them to prevent new entries.
      </p>

      <ConfirmDialog
        open={!!pendingDelete}
        onOpenChange={(o) => !o && setPendingDelete(null)}
        title={`Delete code ${pendingDelete?.short_code ?? ""}?`}
        description={`${pendingDelete?.label ?? "This code"} and its approval steps will be removed.`}
        tone="destructive"
        irreversible
        confirmLabel="Delete code"
        onConfirm={async () => {
          if (pendingDelete) await remove.mutateAsync(pendingDelete);
        }}
      />

      <Dialog open={!!draft} onOpenChange={(open) => !open && setDraft(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{draft?.id ? "Edit code" : "New code"}</DialogTitle>
            <DialogDescription>
              Short label, colour, payroll treatment, and whether it needs
              approval later.
            </DialogDescription>
          </DialogHeader>
          {draft && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="short">Short code</Label>
                  <Input
                    id="short"
                    value={draft.short_code}
                    maxLength={6}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        short_code: e.target.value.toUpperCase(),
                      })
                    }
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="color">Colour</Label>
                  <Input
                    id="color"
                    type="color"
                    className="h-9 p-1"
                    value={draft.color}
                    onChange={(e) =>
                      setDraft({ ...draft, color: e.target.value })
                    }
                  />
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="label">Label</Label>
                <Input
                  id="label"
                  value={draft.label}
                  maxLength={60}
                  onChange={(e) =>
                    setDraft({ ...draft, label: e.target.value })
                  }
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="treatment">Payroll Treatment</Label>
                <Select
                  value={draft.payroll_treatment}
                  onValueChange={(val: PayrollTreatment) =>
                    setDraft({ ...draft, payroll_treatment: val })
                  }
                >
                  <SelectTrigger id="treatment">
                    <SelectValue placeholder="Select treatment" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="paid_working">
                      Paid Working Day (Present, WFH, On-Duty)
                    </SelectItem>
                    <SelectItem value="paid_non_working">
                      Paid Non-Working Day (Holiday, Week Off)
                    </SelectItem>
                    <SelectItem value="leave_deduction">
                      Leave Deduction (Deducts from Leave Balance)
                    </SelectItem>
                    <SelectItem value="unpaid_loss_of_pay">
                      Unpaid / Loss of Pay (LOP)
                    </SelectItem>
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">
                  Determines how this code impacts monthly pay and attendance
                  credit in payroll runs.
                </p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="order">Sort order</Label>
                <Input
                  id="order"
                  type="number"
                  value={draft.sort_order}
                  onChange={(e) =>
                    setDraft({ ...draft, sort_order: Number(e.target.value) })
                  }
                />
              </div>
              <div className="flex items-center justify-between rounded-md border px-3 py-2">
                <div>
                  <Label htmlFor="approval" className="text-sm font-normal">
                    Requires approval
                  </Label>
                  <p className="text-xs text-muted-foreground">
                    Auto-scaffolds a default team-lead approval route if none
                    exists.
                  </p>
                </div>
                <Switch
                  id="approval"
                  checked={draft.requires_approval}
                  onCheckedChange={(v) =>
                    setDraft({ ...draft, requires_approval: v })
                  }
                />
              </div>
              {hasEncashableColumn && (
                <div className="flex items-center justify-between rounded-md border px-3 py-2">
                  <div>
                    <Label htmlFor="encashable" className="text-sm font-normal">
                      Encashable at exit
                    </Label>
                    <p className="text-xs text-muted-foreground">
                      Unused balance of this leave type is paid out in the Full
                      &amp; Final settlement.
                    </p>
                  </div>
                  <Switch
                    id="encashable"
                    checked={Boolean(draft.is_encashable)}
                    onCheckedChange={(v) =>
                      setDraft({ ...draft, is_encashable: v })
                    }
                  />
                </div>
              )}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setDraft(null)}>
              Cancel
            </Button>
            <Button
              onClick={() => draft && save.mutate(draft)}
              disabled={save.isPending}
            >
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}
