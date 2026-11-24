import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { QueryState } from "@/components/QueryState";
import { useServerFn } from "@tanstack/react-start";
import { Plus } from "lucide-react";
import { useState } from "react";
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
import { Switch } from "@/components/ui/switch";
import { codesQuery, teamsQuery } from "@/lib/data";
import {
  listLeaveRules,
  saveLeaveRule,
  deleteLeaveRule,
} from "@/lib/leave-rules.functions";

/** Leave rules and allowances (moved from Organization Settings, behavior unchanged). */
export function LeaveRulesPanel() {
  const queryClient = useQueryClient();
  const fetchLeaveRules = useServerFn(listLeaveRules);
  const mutateLeaveRule = useServerFn(saveLeaveRule);
  const removeLeaveRule = useServerFn(deleteLeaveRule);

  const leaveRulesResult = useQuery({
    queryKey: ["leave-rules"],
    queryFn: () => fetchLeaveRules(),
  });
  const { data: _leaveRules = [] } = leaveRulesResult;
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

  const saveLeaveRuleMutation = useMutation({
    mutationFn: async (d: NonNullable<typeof leaveRuleDraft>) => {
      await mutateLeaveRule({ data: d });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["leave-rules"] });
      setLeaveRuleDraft(null);
      toast.success("Leave rule saved");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const deleteLeaveRuleMutation = useMutation({
    mutationFn: async (id: string) => {
      await removeLeaveRule({ data: { id } });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["leave-rules"] });
      toast.success("Leave rule removed");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const teamName = (id: string | null) =>
    id
      ? (teams.find((t) => t.id === id)?.name ?? "Unknown team")
      : "All teams (org default)";
  const codeLabel = (id: string) => {
    const c = codes.find((code) => code.id === id);
    return c ? `${c.label} (${c.short_code})` : id;
  };

  return (
    <>
      <div className="rounded-md border bg-card p-5 text-card-foreground space-y-4">
        <div className="flex items-center justify-between border-b pb-3">
          <div>
            <h2 className="text-sm font-semibold text-foreground">
              Leave Rules &amp; Allowances
            </h2>
            <p className="text-xs text-muted-foreground">
              Define monthly accruals, annual limits, carry-forward caps, and
              policy thresholds for each leave code.
            </p>
          </div>
          <Button
            size="sm"
            onClick={() =>
              setLeaveRuleDraft({
                code_id: codes[0]?.id ?? "",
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
            Add Leave Rule
          </Button>
        </div>

        <QueryState
          query={leaveRulesResult}
          empty={{
            heading: "No customized leave rules configured yet.",
            subtext: "Default casual leave settings apply.",
          }}
          className="py-8"
        >
          {(rules) => (
            <DataTableFrame className="rounded-md border">
              <table className="w-full text-sm">
                <thead className="bg-muted/60 text-xs">
                  <tr>
                    <th className="px-3 py-2 text-left font-medium">
                      Leave Code
                    </th>
                    <th className="px-3 py-2 text-left font-medium">
                      Team Scope
                    </th>
                    <th className="px-3 py-2 text-right font-medium">
                      Monthly Accrual
                    </th>
                    <th className="px-3 py-2 text-right font-medium">
                      Annual Quota
                    </th>
                    <th className="px-3 py-2 text-right font-medium">
                      Max Carry Forward
                    </th>
                    <th className="px-3 py-2 text-center font-medium">
                      Sandwich Rule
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
                              deleteLeaveRuleMutation.mutate(rule.id)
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
              {leaveRuleDraft?.id ? "Edit Leave Rule" : "New Leave Rule"}
            </DialogTitle>
            <DialogDescription>
              Configure monthly allowances and carry-forward limits for an
              attendance code.
            </DialogDescription>
          </DialogHeader>
          {leaveRuleDraft && (
            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="lr-code">Attendance Code</Label>
                <Select
                  value={leaveRuleDraft.code_id}
                  onValueChange={(val) =>
                    setLeaveRuleDraft({ ...leaveRuleDraft, code_id: val })
                  }
                >
                  <SelectTrigger id="lr-code">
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
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="lr-team">Team Scope</Label>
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
                      All teams (Organization Default)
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
                  <Label htmlFor="lr-monthly">Monthly Accrual (days)</Label>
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
                  <Label htmlFor="lr-annual">Annual Quota</Label>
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
                <Label htmlFor="lr-carry">Max Carry Forward (days)</Label>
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
                  Enforce Balance Check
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
                    Sandwich Rule
                  </Label>
                  <p className="text-xs text-muted-foreground">
                    Include intervening week-offs and company holidays as
                    deducted leave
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
              disabled={saveLeaveRuleMutation.isPending}
            >
              Save Rule
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
