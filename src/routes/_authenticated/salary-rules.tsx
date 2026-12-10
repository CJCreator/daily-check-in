import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { useServerFn } from "@tanstack/react-start";

import { AccessDenied } from "@/components/AccessDenied";
import { AppShell } from "@/components/AppShell";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { QueryState } from "@/components/QueryState";
import { RuleFields } from "@/features/salary-rules/RuleFields";
import {
  statutoryChanges,
  type StatutoryChange,
} from "@/features/salary-rules/statutory-changes";
import { toastError } from "@/lib/friendly-error";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { isHrAdmin, meQuery, salaryRulesQuery, teamsQuery } from "@/lib/data";
import {
  DEFAULT_RULE,
  toParams,
  type RuleParams,
  type SalaryRule,
} from "@/lib/payroll";
import {
  addTeamSalaryRuleOverride,
  removeTeamSalaryRuleOverride,
  saveSalaryRule,
} from "@/lib/salary-rules.functions";

export const Route = createFileRoute("/_authenticated/salary-rules")({
  head: () => ({
    meta: [
      { title: "Salary rules — CheckInDaily" },
      {
        name: "description",
        content:
          "Set the company pay rule, PF and ESI rates, week-off schedules, and per-team overrides.",
      },
      { property: "og:title", content: "Salary rules" },
      {
        property: "og:description",
        content: "Company pay rule and per-team overrides.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: SalaryRulesPage,
});

function SalaryRulesPage() {
  const queryClient = useQueryClient();
  const { data: me } = useQuery(meQuery);
  const rulesQuery = useQuery(salaryRulesQuery);
  const teamsQueryResult = useQuery(teamsQuery);
  const rules = rulesQuery.data ?? [];
  const teams = teamsQueryResult.data ?? [];
  const [drafts, setDrafts] = useState<Record<string, RuleParams>>({});
  const [newTeamId, setNewTeamId] = useState("");
  const [pendingSave, setPendingSave] = useState<{
    rule: SalaryRule;
    value: RuleParams;
    changes: StatutoryChange[];
  } | null>(null);
  const [removeTarget, setRemoveTarget] = useState<SalaryRule | null>(null);

  // F41: every write now goes through HR-checked, range-validated server
  // functions (src/lib/salary-rules.functions.ts) instead of the browser
  // writing salary_rules directly.
  const saveSalaryRuleServer = useServerFn(saveSalaryRule);
  const addTeamSalaryRuleOverrideServer = useServerFn(
    addTeamSalaryRuleOverride,
  );
  const removeTeamSalaryRuleOverrideServer = useServerFn(
    removeTeamSalaryRuleOverride,
  );

  const isHr = isHrAdmin(me?.roles ?? []);
  const orgRule = rules.find((r) => r.team_id === null);
  const teamRules = rules.filter((r) => r.team_id !== null);
  const teamName = (id: string | null) =>
    teams.find((t) => t.id === id)?.name ?? "Unknown team";

  const resolvedOrgRule = toParams(orgRule, DEFAULT_RULE);
  const keyOf = (rule: SalaryRule) => rule.id;
  const valueOf = (rule: SalaryRule): RuleParams =>
    drafts[keyOf(rule)] ?? toParams(rule, resolvedOrgRule);

  const save = useMutation({
    mutationFn: async ({
      rule,
      value,
    }: {
      rule: SalaryRule;
      value: RuleParams;
    }) => {
      const payload = {
        standard_days_per_period: value.standard_days_per_period,
        cl_monthly_allowance: value.cl_monthly_allowance,
        late_arrivals_per_lop: value.late_arrivals_per_lop,
        basic_percentage: value.basic_percentage,
        pt_amount: value.pt_amount,
        pt_threshold_gross: value.pt_threshold_gross,
        max_cl_carry_forward: value.max_cl_carry_forward,
        week_off_pattern: value.week_off_pattern,
        custom_week_off_days:
          value.week_off_pattern === "custom"
            ? value.custom_week_off_days
            : null,
        payroll_cutoff_day: value.payroll_cutoff_day,
        pay_divisor_strategy: value.pay_divisor_strategy,
        hra_percentage: value.hra_percentage,
        pt_slabs: value.pt_slabs,
        ...(rule.team_id === null
          ? {
              pf_rate_percentage: value.pf_rate_percentage,
              pf_wage_ceiling: value.pf_wage_ceiling,
              esi_rate_percentage: value.esi_rate_percentage,
              esi_wage_ceiling: value.esi_wage_ceiling,
            }
          : {}),
      };
      await saveSalaryRuleServer({ data: { ruleId: rule.id, payload } });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["salary-rules"] });
      toast.success(
        "Salary rule saved. It applies to payroll runs created from now on.",
      );
    },
    onError: (e: unknown) => toastError(e),
  });

  const addOverride = useMutation({
    mutationFn: async (teamId: string) => {
      if (!teamId) throw new Error("Pick a team.");
      // F41: the new row starts with nulls everywhere (Sparse Rule
      // Inheritance) — it is created server-side with only the team id,
      // never copied from the org's current values.
      await addTeamSalaryRuleOverrideServer({ data: { teamId } });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["salary-rules"] });
      setNewTeamId("");
      toast.success("Team override added.");
    },
    onError: (e: unknown) => toastError(e),
  });

  const removeOverride = useMutation({
    mutationFn: async (id: string) => {
      await removeTeamSalaryRuleOverrideServer({ data: { ruleId: id } });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["salary-rules"] });
      toast.success("Team override removed.");
    },
    onError: (e: unknown) => toastError(e),
  });

  const requestSave = (rule: SalaryRule) => {
    const value = valueOf(rule);
    // PF and ESI values are company-wide, so changing them gets a before/after check.
    const changes =
      rule.team_id === null ? statutoryChanges(resolvedOrgRule, value) : [];
    if (changes.length > 0) setPendingSave({ rule, value, changes });
    else save.mutate({ rule, value });
  };

  if (!isHr) {
    return (
      <AppShell title="Salary rules">
        <AccessDenied reason="Only HR admins can change salary rules." />
      </AppShell>
    );
  }

  const teamsWithoutOverride = teams.filter(
    (t) => !teamRules.some((r) => r.team_id === t.id),
  );

  return (
    <AppShell title="Salary rules">
      <QueryState query={rulesQuery}>
        {() => (
          <div className="max-w-4xl space-y-6">
            <div className="rounded-md border bg-card p-4 space-y-4">
              <div className="flex items-center justify-between border-b pb-3">
                <div>
                  <h2 className="font-semibold text-foreground">
                    Company default rule
                  </h2>
                  <p className="text-xs text-muted-foreground">
                    Pay settings and PF and ESI rates for every team that has no
                    override.
                  </p>
                </div>
                {orgRule && (
                  <Button
                    size="sm"
                    disabled={save.isPending}
                    loading={save.isPending}
                    onClick={() => requestSave(orgRule)}
                  >
                    Save company default
                  </Button>
                )}
              </div>
              {orgRule ? (
                <RuleFields
                  idPrefix="org"
                  value={valueOf(orgRule)}
                  onChange={(next) =>
                    setDrafts((d) => ({ ...d, [keyOf(orgRule)]: next }))
                  }
                  isOrg={true}
                />
              ) : (
                <p className="text-xs text-muted-foreground">
                  No company default rule found.
                </p>
              )}
            </div>

            <QueryState query={teamsQueryResult}>
              {() => (
                <div className="space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <h2 className="font-semibold text-foreground">
                        Team overrides
                      </h2>
                      <p className="text-xs text-muted-foreground">
                        Different pay settings for specific teams. PF and ESI
                        rates always follow the company default.
                      </p>
                    </div>
                    {teamsWithoutOverride.length > 0 && (
                      <div className="flex items-center gap-2">
                        <Select
                          value={newTeamId}
                          onValueChange={setNewTeamId}
                          aria-label="Select team to add salary rule override"
                        >
                          <SelectTrigger
                            className="w-[180px] h-8 text-xs"
                            aria-label="Select team to add salary rule override"
                          >
                            <SelectValue placeholder="Add team override…" />
                          </SelectTrigger>
                          <SelectContent>
                            {teamsWithoutOverride.map((t) => (
                              <SelectItem key={t.id} value={t.id}>
                                {t.name}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <Button
                          size="sm"
                          aria-label={
                            newTeamId
                              ? `Add salary rule override for ${teamsWithoutOverride.find((t) => t.id === newTeamId)?.name ?? "selected team"}`
                              : "Add salary rule override for selected team"
                          }
                          disabled={!newTeamId || addOverride.isPending}
                          onClick={() => addOverride.mutate(newTeamId)}
                        >
                          Add override
                        </Button>
                      </div>
                    )}
                  </div>

                  {teamRules.length === 0 ? (
                    <div className="rounded-md border border-dashed p-6 text-center text-xs text-muted-foreground">
                      No team overrides configured. All teams currently inherit
                      the company default rule.
                    </div>
                  ) : (
                    <div className="space-y-4">
                      {teamRules.map((rule) => (
                        <div
                          key={rule.id}
                          className="rounded-md border bg-card p-4 space-y-4"
                        >
                          <div className="flex items-center justify-between border-b pb-3">
                            <div>
                              <h3 className="font-semibold text-foreground">
                                {teamName(rule.team_id)}
                              </h3>
                              <p className="text-xs text-muted-foreground">
                                Overrides the company default for members of
                                this team.
                              </p>
                            </div>
                            <div className="flex items-center gap-2">
                              <Button
                                variant="outline"
                                size="sm"
                                aria-label={`Remove override for ${teamName(rule.team_id)}`}
                                disabled={removeOverride.isPending}
                                onClick={() => setRemoveTarget(rule)}
                              >
                                Remove
                              </Button>
                              <Button
                                size="sm"
                                aria-label={`Save salary rule for ${teamName(rule.team_id)}`}
                                disabled={save.isPending}
                                loading={save.isPending}
                                onClick={() => requestSave(rule)}
                              >
                                Save team rule
                              </Button>
                            </div>
                          </div>
                          <RuleFields
                            idPrefix={`team-${rule.id}`}
                            value={valueOf(rule)}
                            onChange={(next) =>
                              setDrafts((d) => ({ ...d, [keyOf(rule)]: next }))
                            }
                            isOrg={false}
                          />
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </QueryState>
          </div>
        )}
      </QueryState>

      <ConfirmDialog
        open={pendingSave !== null}
        onOpenChange={(o) => {
          if (!o) setPendingSave(null);
        }}
        title="Change PF and ESI values?"
        description="These apply to payroll runs created from now on. Runs already created keep their old values."
        confirmLabel="Save changes"
        onConfirm={async () => {
          if (pendingSave)
            await save.mutateAsync({
              rule: pendingSave.rule,
              value: pendingSave.value,
            });
        }}
      >
        <ul className="space-y-1 text-sm">
          {pendingSave?.changes.map((c) => (
            <li key={c.label}>
              <span className="font-medium">{c.label}:</span> {c.from} to {c.to}
            </li>
          ))}
        </ul>
      </ConfirmDialog>

      <ConfirmDialog
        open={removeTarget !== null}
        onOpenChange={(o) => {
          if (!o) setRemoveTarget(null);
        }}
        title={`Remove the override for ${removeTarget ? teamName(removeTarget.team_id) : "this team"}?`}
        description="This team will use the company default rule from now on."
        tone="destructive"
        irreversible
        confirmLabel="Remove override"
        onConfirm={async () => {
          if (removeTarget) await removeOverride.mutateAsync(removeTarget.id);
        }}
      />
    </AppShell>
  );
}
