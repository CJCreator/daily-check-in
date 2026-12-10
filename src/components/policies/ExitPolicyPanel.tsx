import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { QueryState } from "@/components/QueryState";
import { useServerFn } from "@tanstack/react-start";
import { Plus, Save } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { ConfirmDialog } from "@/components/ConfirmDialog";
import { useDraftChanged, useReportDirty } from "@/components/policies/dirty";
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
import { toastError } from "@/lib/friendly-error";
import {
  getFnfSettings,
  saveFnfSettings,
  listClearanceCatalog,
  saveClearanceCheckpoint,
  deleteClearanceCheckpoint,
} from "@/lib/fnf.functions";
import type { FnfSettings } from "@/lib/fnf";

/** Exit and settlement policy (moved from Organization Settings, behavior unchanged). */
export function ExitPolicyPanel({
  onDirtyChange,
}: {
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const fetchFnf = useServerFn(getFnfSettings);
  const mutateFnf = useServerFn(saveFnfSettings);
  const fetchClearanceCatalog = useServerFn(listClearanceCatalog);
  const mutateClearanceCheckpoint = useServerFn(saveClearanceCheckpoint);
  const removeClearanceCheckpoint = useServerFn(deleteClearanceCheckpoint);

  const { data: fnfConfig } = useQuery({
    queryKey: ["fnf-settings"],
    queryFn: () => fetchFnf(),
  });
  const clearanceCatalogResult = useQuery({
    queryKey: ["clearance-checkpoints-catalog"],
    queryFn: () => fetchClearanceCatalog(),
  });

  const [fnfDraft, setFnfDraft] = useState<FnfSettings | null>(null);
  useEffect(() => {
    if (fnfConfig && !fnfDraft) setFnfDraft(fnfConfig);
  }, [fnfConfig, fnfDraft]);
  const fnfDirty =
    !!fnfDraft &&
    !!fnfConfig &&
    JSON.stringify(fnfDraft) !== JSON.stringify(fnfConfig);

  const [checkpointDraft, setCheckpointDraft] = useState<{
    id?: string;
    title: string;
    department: string;
    description: string;
    sort_order: number;
  } | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<{
    id: string;
    title: string;
  } | null>(null);
  const checkpointChanged = useDraftChanged(checkpointDraft);
  useReportDirty(fnfDirty || checkpointChanged, onDirtyChange);

  const saveFnfMutation = useMutation({
    mutationFn: async (d: FnfSettings) => {
      await mutateFnf({ data: d });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["fnf-settings"] });
      toast.success("Exit policy saved.");
    },
    onError: (e) => toastError(e, "Could not save the exit policy."),
  });

  const saveCheckpointMutation = useMutation({
    mutationFn: async (d: NonNullable<typeof checkpointDraft>) => {
      await mutateClearanceCheckpoint({ data: d });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ["clearance-checkpoints-catalog"],
      });
      setCheckpointDraft(null);
      toast.success("Clearance checkpoint saved");
    },
    onError: (e) => toastError(e, "Could not save the checkpoint."),
  });

  const deleteCheckpointMutation = useMutation({
    mutationFn: async (id: string) => {
      await removeClearanceCheckpoint({ data: { id } });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ["clearance-checkpoints-catalog"],
      });
      toast.success("Clearance checkpoint removed");
    },
  });

  return (
    <>
      <div className="rounded-md border bg-card p-5 text-card-foreground space-y-4">
        <div className="flex items-center justify-between border-b pb-3">
          <div>
            <h2 className="text-sm font-semibold text-foreground">
              Leave encashment
            </h2>
            <p className="text-xs text-muted-foreground">
              How unused leave is paid out when someone leaves.
            </p>
          </div>
          {fnfDraft && (
            <Button
              size="sm"
              loading={saveFnfMutation.isPending}
              disabled={saveFnfMutation.isPending || !fnfDirty}
              onClick={() => saveFnfMutation.mutate(fnfDraft)}
              className="gap-1.5"
            >
              <Save className="size-3.5" /> Save exit policy
            </Button>
          )}
        </div>

        {fnfDraft && (
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="encash-basis">Pay used for encashment</Label>
              <Select
                value={fnfDraft.encashment_wage_basis}
                onValueChange={(val: "basic_only" | "gross_salary") =>
                  setFnfDraft({ ...fnfDraft, encashment_wage_basis: val })
                }
              >
                <SelectTrigger id="encash-basis">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="basic_only">Basic pay only</SelectItem>
                  <SelectItem value="gross_salary">Gross salary</SelectItem>
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                Which part of salary is used to work out one day of leave pay.
              </p>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="encash-divisor">
                Days in a month for encashment
              </Label>
              <Select
                value={fnfDraft.encashment_divisor}
                onValueChange={(
                  val: "standard_days" | "calendar_days" | "fixed_30_days",
                ) => setFnfDraft({ ...fnfDraft, encashment_divisor: val })}
              >
                <SelectTrigger id="encash-divisor">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="standard_days">
                    Days from the team salary rule
                  </SelectItem>
                  <SelectItem value="fixed_30_days">Always 30 days</SelectItem>
                  <SelectItem value="calendar_days">
                    Actual days in the last month
                  </SelectItem>
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                Monthly pay is divided by this many days to get one day of leave
                pay. Example: with 30 days, 30,000 a month is 1,000 a day.
              </p>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="notice-divisor">
                Days in a month for notice pay
              </Label>
              <Select
                value={fnfDraft.notice_divisor ?? "same"}
                onValueChange={(
                  val:
                    | "same"
                    | "standard_days"
                    | "calendar_days"
                    | "fixed_30_days",
                ) =>
                  setFnfDraft({
                    ...fnfDraft,
                    notice_divisor: val === "same" ? null : val,
                  })
                }
              >
                <SelectTrigger id="notice-divisor">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="same">Same as leave encashment</SelectItem>
                  <SelectItem value="standard_days">
                    Days from the team salary rule
                  </SelectItem>
                  <SelectItem value="fixed_30_days">Always 30 days</SelectItem>
                  <SelectItem value="calendar_days">
                    Actual days in the last month
                  </SelectItem>
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                Used the same way to get one day of pay when notice pay is
                worked out.
              </p>
            </div>
          </div>
        )}
      </div>

      <div className="rounded-md border bg-card p-5 text-card-foreground space-y-4">
        <div className="border-b pb-3">
          <h2 className="text-sm font-semibold text-foreground">
            Notice period and gratuity
          </h2>
          <p className="text-xs text-muted-foreground">
            Default notice period and the numbers used to work out gratuity.
          </p>
        </div>

        {fnfDraft && (
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-1.5">
              <Label htmlFor="fnf-notice">Default notice period (days)</Label>
              <Input
                id="fnf-notice"
                type="number"
                value={fnfDraft.default_notice_days}
                onChange={(e) =>
                  setFnfDraft({
                    ...fnfDraft,
                    default_notice_days: Number(e.target.value),
                  })
                }
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="fnf-grat-years">
                Years of service before gratuity is paid
              </Label>
              <Input
                id="fnf-grat-years"
                type="number"
                step="0.5"
                value={fnfDraft.gratuity_min_years}
                onChange={(e) =>
                  setFnfDraft({
                    ...fnfDraft,
                    gratuity_min_years: Number(e.target.value),
                  })
                }
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="fnf-grat-cap">Gratuity cap (₹)</Label>
              <Input
                id="fnf-grat-cap"
                type="number"
                step="50000"
                value={fnfDraft.gratuity_statutory_cap}
                onChange={(e) =>
                  setFnfDraft({
                    ...fnfDraft,
                    gratuity_statutory_cap: Number(e.target.value),
                  })
                }
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="fnf-grat-mult">
                Days of pay per year of service
              </Label>
              <Input
                id="fnf-grat-mult"
                type="number"
                aria-describedby="fnf-grat-mult-help"
                value={fnfDraft.gratuity_days_multiplier}
                onChange={(e) =>
                  setFnfDraft({
                    ...fnfDraft,
                    gratuity_days_multiplier: Number(e.target.value),
                  })
                }
              />
              <p
                id="fnf-grat-mult-help"
                className="text-xs text-muted-foreground"
              >
                Most companies use 15.
              </p>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="fnf-grat-div">Days in a month for gratuity</Label>
              <Input
                id="fnf-grat-div"
                type="number"
                aria-describedby="fnf-grat-div-help"
                value={fnfDraft.gratuity_month_divisor}
                onChange={(e) =>
                  setFnfDraft({
                    ...fnfDraft,
                    gratuity_month_divisor: Number(e.target.value),
                  })
                }
              />
              <p
                id="fnf-grat-div-help"
                className="text-xs text-muted-foreground"
              >
                Most companies use 26.
              </p>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="fnf-alumni">Former employee access (days)</Label>
              <Input
                id="fnf-alumni"
                type="number"
                aria-describedby="fnf-alumni-help"
                value={fnfDraft.alumni_portal_days}
                onChange={(e) =>
                  setFnfDraft({
                    ...fnfDraft,
                    alumni_portal_days: Number(e.target.value),
                  })
                }
              />
              <p id="fnf-alumni-help" className="text-xs text-muted-foreground">
                How long a former employee can still open their settlement
                statement, payslips and certificates after their last day.
              </p>
            </div>
          </div>
        )}
      </div>

      <div className="rounded-md border bg-card p-5 text-card-foreground space-y-4">
        <div className="flex items-center justify-between border-b pb-3">
          <div>
            <h2 className="text-sm font-semibold text-foreground">
              Exit clearance checklist
            </h2>
            <p className="text-xs text-muted-foreground">
              These checkpoints are added automatically when someone starts exit
              clearance.
            </p>
          </div>
          <Button
            size="sm"
            onClick={() =>
              setCheckpointDraft({
                title: "",
                department: "IT",
                description: "",
                sort_order: 10,
              })
            }
            className="gap-1.5"
          >
            <Plus className="size-3.5" /> Add checkpoint
          </Button>
        </div>

        <QueryState
          query={clearanceCatalogResult}
          empty={{ heading: "No clearance checkpoints yet." }}
          className="py-8"
        >
          {(clearanceCatalog) => (
            <DataTableFrame className="rounded-md border">
              <table className="w-full text-sm">
                <thead className="bg-muted/60 text-xs">
                  <tr>
                    <th className="px-3 py-2 text-left font-medium">
                      Checkpoint
                    </th>
                    <th className="px-3 py-2 text-left font-medium">
                      Department
                    </th>
                    <th className="px-3 py-2 text-left font-medium">
                      Description
                    </th>
                    <th className="px-3 py-2 text-right font-medium">Order</th>
                    <th className="px-3 py-2 text-right font-medium">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {clearanceCatalog.map((c) => (
                    <tr
                      key={c.id}
                      className="border-t hover:bg-muted/30 transition-colors"
                    >
                      <td className="px-3 py-2 font-medium">{c.title}</td>
                      <td className="px-3 py-2 text-xs">
                        <span className="rounded bg-muted px-1.5 py-0.5 text-xs font-medium uppercase">
                          {c.department}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-xs text-muted-foreground">
                        {c.description || "—"}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums text-xs">
                        {c.sort_order}
                      </td>
                      <td className="px-3 py-2 text-right">
                        <div className="flex justify-end gap-1.5">
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() =>
                              setCheckpointDraft({
                                id: c.id,
                                title: c.title,
                                department: c.department,
                                description: c.description || "",
                                sort_order: c.sort_order,
                              })
                            }
                          >
                            Edit
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() =>
                              setDeleteTarget({ id: c.id, title: c.title })
                            }
                          >
                            Delete
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </DataTableFrame>
          )}
        </QueryState>
      </div>
      <Dialog
        open={!!checkpointDraft}
        onOpenChange={(open) => !open && setCheckpointDraft(null)}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {checkpointDraft?.id
                ? "Edit clearance checkpoint"
                : "New clearance checkpoint"}
            </DialogTitle>
            <DialogDescription>
              A checklist item that is added when someone leaves.
            </DialogDescription>
          </DialogHeader>
          {checkpointDraft && (
            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="cp-title">Checkpoint title</Label>
                <Input
                  id="cp-title"
                  value={checkpointDraft.title}
                  placeholder="e.g. Laptop and hardware handover"
                  onChange={(e) =>
                    setCheckpointDraft({
                      ...checkpointDraft,
                      title: e.target.value,
                    })
                  }
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="cp-dept">Department</Label>
                <Select
                  value={checkpointDraft.department}
                  onValueChange={(val) =>
                    setCheckpointDraft({ ...checkpointDraft, department: val })
                  }
                >
                  <SelectTrigger id="cp-dept">
                    <SelectValue placeholder="Select department" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="IT">IT and assets</SelectItem>
                    <SelectItem value="Finance">
                      Finance and accounts
                    </SelectItem>
                    <SelectItem value="Operations">Operations</SelectItem>
                    <SelectItem value="HR">Human resources</SelectItem>
                    <SelectItem value="Administration">
                      Administration and facilities
                    </SelectItem>
                    <SelectItem value="Legal">Legal and compliance</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="cp-desc">Description or instructions</Label>
                <Input
                  id="cp-desc"
                  value={checkpointDraft.description}
                  placeholder="e.g. Confirm return of laptop charger, access card, and peripherals"
                  onChange={(e) =>
                    setCheckpointDraft({
                      ...checkpointDraft,
                      description: e.target.value,
                    })
                  }
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="cp-sort">Sort order</Label>
                <Input
                  id="cp-sort"
                  type="number"
                  value={checkpointDraft.sort_order}
                  onChange={(e) =>
                    setCheckpointDraft({
                      ...checkpointDraft,
                      sort_order: Number(e.target.value) || 0,
                    })
                  }
                />
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setCheckpointDraft(null)}>
              Cancel
            </Button>
            <Button
              loading={saveCheckpointMutation.isPending}
              disabled={
                !checkpointDraft?.title.trim() ||
                saveCheckpointMutation.isPending
              }
              onClick={() =>
                checkpointDraft &&
                saveCheckpointMutation.mutate(checkpointDraft)
              }
            >
              Save checkpoint
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={!!deleteTarget}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title={`Delete the "${deleteTarget?.title ?? "clearance"}" checkpoint?`}
        description="It will no longer be added when someone starts exit clearance."
        tone="destructive"
        irreversible
        confirmLabel="Delete checkpoint"
        onConfirm={async () => {
          if (deleteTarget)
            await deleteCheckpointMutation.mutateAsync(deleteTarget.id);
        }}
      />
    </>
  );
}
