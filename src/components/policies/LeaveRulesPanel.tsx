import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { QueryState } from "@/components/QueryState";
import { useServerFn } from "@tanstack/react-start";
import { Plus } from "lucide-react";
import { useState } from "react";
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
import { FieldError } from "@/components/ui/field-error";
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
import { toastError } from "@/lib/friendly-error";
import { codesQuery, teamsQuery } from "@/lib/data";
import {
  listLeaveRules,
  saveLeaveRule,
  deleteLeaveRule,
} from "@/lib/leave-rules.functions";

/** Leave rules and allowances (moved from Organization Settings, behavior unchanged). */
export function LeaveRulesPanel({
  onDirtyChange,
}: {
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const fetchLeaveRules = useServerFn(listLeaveRules);
  const mutateLeaveRule = useServerFn(saveLeaveRule);
  const removeLeaveRule = useServerFn(deleteLeaveRule);

  const leaveRulesResult = useQuery({
    queryKey: ["leave-rules"],
    queryFn: () => fetchLeaveRules(),
  });
  const existingRules = leaveRulesResult.data ?? [];
  const { data: codes = [] } = useQuery(codesQuery);
  const { data: teams = [] } = useQuery(teamsQuery);

  const [leaveRuleDraft, setLeaveRuleDraft] = useState<{
    id?: string;
    code_id: string;
    team_id: string | null;
    monthly_allowance: number;
    annual_quota: number | null;
    max_carry_forward: number;
    requires_balance_check: boolean;
    policy_warning_threshold: number | null;
    sandwich_rule_enabled: boolean;
  } | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<{
    id: string;
    label: string;
  } | null>(null);
  useReportDirty(useDraftChanged(leaveRuleDraft), onDirtyChange);

  const saveLeaveRuleMutation = useMutation({
    mutationFn: async (d: NonNullable<typeof leaveRuleDraft>) => {
      await mutateLeaveRule({ data: d });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["leave-rules"] });
      setLeaveRuleDraft(null);
      toast.success("Leave rule saved");
    },
    onError: (e) => toastError(e, "Could not save the leave rule."),
  });

  const deleteLeaveRuleMutation = useMutation({
    mutationFn: async (id: string) => {
      await removeLeaveRule({ data: { id } });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["leave-rules"] });
      toast.success("Leave rule removed");
    },
  });

  const teamName = (id: string | null) =>
    id
      ? (teams.find((t) => t.id === id)?.name ?? "Unknown team")
      : "All teams (company default)";
  const codeLabel = (id: string) => {
    const c = codes.find((code) => code.id === id);
    return c ? `${c.label} (${c.short_code})` : "Removed attendance code";
  };

  const codeError =
    leaveRuleDraft && !leaveRuleDraft.code_id
      ? "Choose an attendance code."
      : leaveRuleDraft &&
          existingRules.some(
            (r) =>
              r.id !== leaveRuleDraft.id &&
              r.code_id === leaveRuleDraft.code_id &&
              (r.team_id ?? null) === leaveRuleDraft.team_id,
          )
        ? "A rule for this code and team already exists. Edit that rule instead."
        : null;

  return (
    <>
      <div className="rounded-md border bg-card p-5 text-card-foreground space-y-4">
        <div className="flex items-center justify-between border-b pb-3">
          <div>
            <h2 className="text-sm font-semibold text-foreground">
              Leave rules and allowances
            </h2>
            <p className="text-xs text-muted-foreground">
              Set how many days people earn each month, the yearly limit and how
              many unused days carry into next year, for each leave code.
            </p>
          </div>
          <Button
            size="sm"
            onClick={() =>
              setLeaveRuleDraft({
                code_id: "",
                team_id: null,
                monthly_allowance: 1.5,
                annual_quota: null,
                max_carry_forward: 0,
                requires_balance_check: true,
                policy_warning_threshold: null,
                sandwich_rule_enabled: false,
              })
            }
            className="gap-1.5"
          >
            <Plus className="size-4" />
            Add leave rule
          </Button>
        </div>

        <QueryState
          query={leaveRulesResult}
          empty={{
            heading: "No custom leave rules yet.",
            subtext: "Default leave settings apply until you add one.",
          }}
          className="py-8"
        >
          {(rules) => (
            <DataTableFrame className="rounded-md border">
              <table className="w-full text-sm">
                <thead className="bg-muted/60 text-xs">
                  <tr>
                    <th className="px-3 py-2 text-left font-medium">
                      Leave code
                    </th>
                    <th className="px-3 py-2 text-left font-medium">Team</th>
                    <th className="px-3 py-2 text-right font-medium">
                      Days earned per month
                    </th>
                    <th className="px-3 py-2 text-right font-medium">
                      Yearly limit
                    </th>
                    <th className="px-3 py-2 text-right font-medium">
                      Carry forward limit
                    </th>
                    <th className="px-3 py-2 text-center font-medium">
                      Sandwich rule
                    </th>
                    <th className="px-3 py-2 text-right font-medium">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rules.map((rule) => (
                    <tr
                      key={rule.id}
                      className="border-t hover:bg-muted/30 transition-colors"
                    >
                      <td className="px-3 py-2 font-medium">
                        {codeLabel(rule.code_id)}
                      </td>
                      <td className="px-3 py-2 text-xs text-muted-foreground">
                        {teamName(rule.team_id)}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums text-xs">
                        {rule.monthly_allowance} days
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums text-xs">
                        {rule.annual_quota !== null
                          ? `${rule.annual_quota} days`
                          : "Unlimited"}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums text-xs">
                        {rule.max_carry_forward !== null
                          ? `${rule.max_carry_forward} days`
                          : "0 days"}
                      </td>
                      <td className="px-3 py-2 text-center text-xs">
                        {rule.sandwich_rule_enabled ? (
                          <span className="inline-flex items-center rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">
                            Enabled
                          </span>
                        ) : (
                          <span className="text-muted-foreground">
                            Disabled
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right">
                        <div className="flex justify-end gap-1.5">
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => setLeaveRuleDraft({ ...rule })}
                          >
                            Edit
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() =>
                              setDeleteTarget({
                                id: rule.id,
                                label: `${codeLabel(rule.code_id)} for ${teamName(rule.team_id)}`,
                              })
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
        open={!!leaveRuleDraft}
        onOpenChange={(open) => !open && setLeaveRuleDraft(null)}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {leaveRuleDraft?.id ? "Edit leave rule" : "New leave rule"}
            </DialogTitle>
            <DialogDescription>
              Set how many days people earn and carry forward for one attendance
              code.
            </DialogDescription>
          </DialogHeader>
          {leaveRuleDraft && (
            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="lr-code">
                  Attendance code{" "}
                  <span aria-hidden="true" className="text-destructive-text">
                    *
                  </span>
                </Label>
                <Select
                  value={leaveRuleDraft.code_id}
                  onValueChange={(val) =>
                    setLeaveRuleDraft({ ...leaveRuleDraft, code_id: val })
                  }
                >
                  <SelectTrigger
                    id="lr-code"
                    aria-required="true"
                    aria-invalid={!!codeError}
                    aria-describedby={codeError ? "lr-code-err" : undefined}
                  >
                    <SelectValue placeholder="Select code" />
                  </SelectTrigger>
                  <SelectContent>
                    {codes.map((c) => (
                      <SelectItem key={c.id} value={c.id}>
                        {c.label} ({c.short_code})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FieldError id="lr-code-err">{codeError}</FieldError>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="lr-team">Team</Label>
                <Select
                  value={leaveRuleDraft.team_id ?? "all"}
                  onValueChange={(val) =>
                    setLeaveRuleDraft({
                      ...leaveRuleDraft,
                      team_id: val === "all" ? null : val,
                    })
                  }
                >
                  <SelectTrigger id="lr-team">
                    <SelectValue placeholder="Select team scope" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">
                      All teams (company default)
                    </SelectItem>
                    {teams.map((t) => (
                      <SelectItem key={t.id} value={t.id}>
                        {t.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="lr-monthly">Days earned per month</Label>
                  <Input
                    id="lr-monthly"
                    type="number"
                    min={0}
                    step="0.5"
                    value={leaveRuleDraft.monthly_allowance}
                    onChange={(e) =>
                      setLeaveRuleDraft({
                        ...leaveRuleDraft,
                        monthly_allowance: Number(e.target.value),
                      })
                    }
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="lr-annual">Yearly limit (days)</Label>
                  <Input
                    id="lr-annual"
                    type="number"
                    min={0}
                    step="1"
                    placeholder="Unlimited"
                    value={leaveRuleDraft.annual_quota ?? ""}
                    onChange={(e) =>
                      setLeaveRuleDraft({
                        ...leaveRuleDraft,
                        annual_quota: e.target.value
                          ? Number(e.target.value)
                          : null,
                      })
                    }
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="lr-carry">Carry forward limit (days)</Label>
                <Input
                  id="lr-carry"
                  type="number"
                  min={0}
                  step="0.5"
                  value={leaveRuleDraft.max_carry_forward}
                  onChange={(e) =>
                    setLeaveRuleDraft({
                      ...leaveRuleDraft,
                      max_carry_forward: Number(e.target.value),
                    })
                  }
                />
              </div>

              <div className="flex items-center justify-between rounded-md border p-3">
                <Label htmlFor="lr-check" className="text-sm font-normal">
                  Block requests above the balance
                </Label>
                <Switch
                  id="lr-check"
                  checked={leaveRuleDraft.requires_balance_check}
                  onCheckedChange={(v) =>
                    setLeaveRuleDraft({
                      ...leaveRuleDraft,
                      requires_balance_check: v,
                    })
                  }
                />
              </div>

              <div className="flex items-center justify-between rounded-md border p-3">
                <div className="space-y-0.5">
                  <Label htmlFor="lr-sandwich" className="text-sm font-normal">
                    Sandwich rule
                  </Label>
                  <p className="text-xs text-muted-foreground">
                    Count week-offs and holidays between two leave days as leave
                    too. Example: leave on Friday and Monday also uses Saturday
                    and Sunday.
                  </p>
                </div>
                <Switch
                  id="lr-sandwich"
                  checked={leaveRuleDraft.sandwich_rule_enabled}
                  onCheckedChange={(v) =>
                    setLeaveRuleDraft({
                      ...leaveRuleDraft,
                      sandwich_rule_enabled: v,
                    })
                  }
                />
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setLeaveRuleDraft(null)}>
              Cancel
            </Button>
            <Button
              onClick={() =>
                leaveRuleDraft && saveLeaveRuleMutation.mutate(leaveRuleDraft)
              }
              loading={saveLeaveRuleMutation.isPending}
              disabled={saveLeaveRuleMutation.isPending || !!codeError}
            >
              Save rule
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={!!deleteTarget}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title={`Delete the rule for ${deleteTarget?.label ?? "this leave code"}?`}
        description="People covered by this rule fall back to the default leave settings."
        tone="destructive"
        irreversible
        confirmLabel="Delete rule"
        onConfirm={async () => {
          if (deleteTarget)
            await deleteLeaveRuleMutation.mutateAsync(deleteTarget.id);
        }}
      />
    </>
  );
}
