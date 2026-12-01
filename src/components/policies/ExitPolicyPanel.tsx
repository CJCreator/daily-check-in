import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { QueryState } from "@/components/QueryState";
import { useServerFn } from "@tanstack/react-start";
import { Plus, Save } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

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
import {
  getFnfSettings,
  saveFnfSettings,
  listClearanceCatalog,
  saveClearanceCheckpoint,
  deleteClearanceCheckpoint,
} from "@/lib/fnf.functions";
import type { FnfSettings } from "@/lib/fnf";

/** Exit and settlement policy (moved from Organization Settings, behavior unchanged). */
export function ExitPolicyPanel() {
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

  const saveFnfMutation = useMutation({
    mutationFn: async (d: FnfSettings) => {
      await mutateFnf({ data: d });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["fnf-settings"] });
      toast.success("Separation & F&F policies saved.");
    },
    onError: (e: Error) => toast.error(e.message),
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
    onError: (e: Error) => toast.error(e.message),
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
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <>
      <div className="rounded-md border bg-card p-5 text-card-foreground space-y-4">
        <div className="flex items-center justify-between border-b pb-3">
          <div>
            <h2 className="text-sm font-semibold text-foreground">
              Leave Encashment Policy
            </h2>
            <p className="text-xs text-muted-foreground">
              Determines how accrued, unavailed leaves are valued at employee
              separation.
            </p>
          </div>
          {fnfDraft && (
            <Button
              size="sm"
              disabled={saveFnfMutation.isPending || !fnfDirty}
              onClick={() => saveFnfMutation.mutate(fnfDraft)}
              className="gap-1.5"
            >
              <Save className="size-3.5" /> Save Policies
            </Button>
          )}
        </div>

        {fnfDraft && (
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="encash-basis">Encashment Wage Basis</Label>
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
                  <SelectItem value="basic_only">
                    Basic Wage Only (Standard Corporate)
                  </SelectItem>
                  <SelectItem value="gross_salary">
                    Gross Salary (Factories / Industrial Standard)
                  </SelectItem>
                </SelectContent>
              </Select>
              <p className="text-[11px] text-muted-foreground">
                Base salary component applied to calculate the daily leave
                encashment rate.
              </p>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="encash-divisor">Day Divisor Formula</Label>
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
                    Standard Rule Days (from Team Salary Rule)
                  </SelectItem>
                  <SelectItem value="fixed_30_days">
                    Fixed 30 Days Basis
                  </SelectItem>
                  <SelectItem value="calendar_days">
                    Actual Calendar Days in Exit Month
                  </SelectItem>
                </SelectContent>
              </Select>
              <p className="text-[11px] text-muted-foreground">
                Denominator used to derive per-day wage value for leave
                encashment.
              </p>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="notice-divisor">Notice pay divisor</Label>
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
                  <SelectItem value="same">Same as encashment</SelectItem>
                  <SelectItem value="standard_days">
                    Standard Rule Days (from Team Salary Rule)
                  </SelectItem>
                  <SelectItem value="fixed_30_days">
                    Fixed 30 Days Basis
                  </SelectItem>
                  <SelectItem value="calendar_days">
                    Actual Calendar Days in Exit Month
                  </SelectItem>
                </SelectContent>
              </Select>
              <p className="text-[11px] text-muted-foreground">
                Denominator for the per-day wage in the Notice Buyout.
              </p>
            </div>
          </div>
        )}
      </div>

      <div className="rounded-md border bg-card p-5 text-card-foreground space-y-4">
        <div className="border-b pb-3">
          <h2 className="text-sm font-semibold text-foreground">
            Notice Period &amp; Gratuity Standards
          </h2>
          <p className="text-xs text-muted-foreground">
            Statutory gratuity thresholds under Payment of Gratuity Act 1972 and
            separation notice defaults.
          </p>
        </div>

        {fnfDraft && (
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-1.5">
              <Label htmlFor="fnf-notice">Default Notice Period (Days)</Label>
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
                Gratuity Min Tenure (Years)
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
              <Label htmlFor="fnf-grat-cap">Statutory Gratuity Cap (₹)</Label>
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
              <Label htmlFor="fnf-grat-mult">Gratuity Days Multiplier</Label>
              <Input
                id="fnf-grat-mult"
                type="number"
                value={fnfDraft.gratuity_days_multiplier}
                onChange={(e) =>
                  setFnfDraft({
                    ...fnfDraft,
                    gratuity_days_multiplier: Number(e.target.value),
                  })
                }
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="fnf-grat-div">Gratuity Month Divisor</Label>
              <Input
                id="fnf-grat-div"
                type="number"
                value={fnfDraft.gratuity_month_divisor}
                onChange={(e) =>
                  setFnfDraft({
                    ...fnfDraft,
                    gratuity_month_divisor: Number(e.target.value),
                  })
                }
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="fnf-alumni">Alumni Vault Access (Days)</Label>
              <Input
                id="fnf-alumni"
                type="number"
                value={fnfDraft.alumni_portal_days}
                onChange={(e) =>
                  setFnfDraft({
                    ...fnfDraft,
                    alumni_portal_days: Number(e.target.value),
                  })
                }
              />
            </div>
          </div>
        )}
      </div>

      <div className="rounded-md border bg-card p-5 text-card-foreground space-y-4">
        <div className="flex items-center justify-between border-b pb-3">
          <div>
            <h2 className="text-sm font-semibold text-foreground">
              Departmental Clearance Catalog
            </h2>
            <p className="text-xs text-muted-foreground">
              Checkpoints automatically scaffolded when an employee enters
              separation clearance.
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
            <Plus className="size-3.5" /> Add Checkpoint
          </Button>
        </div>

        <QueryState
          query={clearanceCatalogResult}
          empty={{ heading: "No clearance checkpoints in catalog." }}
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
                        <span className="rounded bg-muted px-1.5 py-0.5 font-medium uppercase text-[11px]">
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
                              deleteCheckpointMutation.mutate(c.id)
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
                ? "Edit Clearance Checkpoint"
                : "New Clearance Checkpoint"}
            </DialogTitle>
            <DialogDescription>
              Configure an offboarding clearance item automatically assigned
              during separation.
            </DialogDescription>
          </DialogHeader>
          {checkpointDraft && (
            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="cp-title">Checkpoint Title</Label>
                <Input
                  id="cp-title"
                  value={checkpointDraft.title}
                  placeholder="e.g. Laptop & Hardware Handover"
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
                    <SelectValue placeholder="Select Department" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="IT">IT &amp; Assets</SelectItem>
                    <SelectItem value="Finance">
                      Finance &amp; Accounts
                    </SelectItem>
                    <SelectItem value="Operations">Operations</SelectItem>
                    <SelectItem value="HR">Human Resources</SelectItem>
                    <SelectItem value="Administration">
                      Administration &amp; Facilities
                    </SelectItem>
                    <SelectItem value="Legal">
                      Legal &amp; Compliance
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="cp-desc">Description / Instructions</Label>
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
                <Label htmlFor="cp-sort">Sort Order</Label>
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
              disabled={
                !checkpointDraft?.title || saveCheckpointMutation.isPending
              }
              onClick={() =>
                checkpointDraft &&
                saveCheckpointMutation.mutate(checkpointDraft)
              }
            >
              Save Checkpoint
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
