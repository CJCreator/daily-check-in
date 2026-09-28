import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { useServerFn } from "@tanstack/react-start";

import { AppShell } from "@/components/AppShell";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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
  type WeekOffPattern,
} from "@/lib/payroll";
import {
  addTeamSalaryRuleOverride,
  removeTeamSalaryRuleOverride,
  saveSalaryRule,
} from "@/lib/salary-rules.functions";

const WEEKDAY_LABELS = [
  { value: 0, label: "Sun" },
  { value: 1, label: "Mon" },
  { value: 2, label: "Tue" },
  { value: 3, label: "Wed" },
  { value: 4, label: "Thu" },
  { value: 5, label: "Fri" },
  { value: 6, label: "Sat" },
];

export const Route = createFileRoute("/_authenticated/salary-rules")({
  head: () => ({
    meta: [
      { title: "Salary Rules — Attendance Tracker" },
      {
        name: "description",
        content:
          "Set the org-wide pay rule, statutory rates, week-off schedules, and per-team overrides.",
      },
      { property: "og:title", content: "Salary Rules" },
      {
        property: "og:description",
        content: "Org-wide pay rule and per-team overrides.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: SalaryRulesPage,
});

function RuleFields({
  value,
  onChange,
  idPrefix,
  isOrg = false,
}: {
  value: RuleParams;
  onChange: (next: RuleParams) => void;
  idPrefix: string;
  isOrg?: boolean;
}) {
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-days`}>Standard days per period</Label>
          <Input
            id={`${idPrefix}-days`}
            type="number"
            min={1}
            step="0.5"
            value={value.standard_days_per_period}
            onChange={(e) =>
              onChange({
                ...value,
                standard_days_per_period: Number(e.target.value),
              })
            }
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-cl`}>Casual leave allowance (mo)</Label>
          <Input
            id={`${idPrefix}-cl`}
            type="number"
            min={0}
            step="0.5"
            value={value.cl_monthly_allowance}
            onChange={(e) =>
              onChange({
                ...value,
                cl_monthly_allowance: Number(e.target.value),
              })
            }
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-la`}>Late arrivals per LOP day</Label>
          <Input
            id={`${idPrefix}-la`}
            type="number"
            min={1}
            step="1"
            value={value.late_arrivals_per_lop}
            onChange={(e) =>
              onChange({
                ...value,
                late_arrivals_per_lop: Number(e.target.value),
              })
            }
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-basic`}>Basic Wage Ratio (%)</Label>
          <Input
            id={`${idPrefix}-basic`}
            type="number"
            min={10}
            max={100}
            step="1"
            value={value.basic_percentage}
            onChange={(e) =>
              onChange({ ...value, basic_percentage: Number(e.target.value) })
            }
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-pt`}>Professional Tax (₹)</Label>
          <Input
            id={`${idPrefix}-pt`}
            type="number"
            min={0}
            step="10"
            value={value.pt_amount}
            onChange={(e) =>
              onChange({ ...value, pt_amount: Number(e.target.value) })
            }
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-pt-thresh`}>
            PT Gross Threshold (₹)
          </Label>
          <Input
            id={`${idPrefix}-pt-thresh`}
            type="number"
            min={0}
            step="500"
            value={value.pt_threshold_gross}
            onChange={(e) =>
              onChange({ ...value, pt_threshold_gross: Number(e.target.value) })
            }
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-carry`}>
            Max CL Carry Forward (days)
          </Label>
          <Input
            id={`${idPrefix}-carry`}
            type="number"
            min={0}
            step="1"
            value={value.max_cl_carry_forward}
            onChange={(e) =>
              onChange({
                ...value,
                max_cl_carry_forward: Number(e.target.value),
              })
            }
          />
        </div>
        <div className="space-y-1.5 sm:col-span-2">
          <Label htmlFor={`${idPrefix}-weekoff`}>Week-Off Schedule</Label>
          <Select
            value={value.week_off_pattern}
            onValueChange={(val) =>
              onChange({ ...value, week_off_pattern: val as WeekOffPattern })
            }
          >
            <SelectTrigger id={`${idPrefix}-weekoff`} className="h-9">
              <SelectValue placeholder="Select week-off pattern" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="five_day">
                5-Day Week (Saturday & Sunday off)
              </SelectItem>
              <SelectItem value="six_day">
                6-Day Week (Sunday only off)
              </SelectItem>
              <SelectItem value="alternate_saturday">
                Alternate Saturdays (2nd & 4th Sat + all Sundays)
              </SelectItem>
              <SelectItem value="custom">Custom</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-divisor`}>Pay Divisor Strategy</Label>
          <Select
            value={value.pay_divisor_strategy || "fixed_standard_days"}
            onValueChange={(val) =>
              onChange({
                ...value,
                pay_divisor_strategy: val as any,
              })
            }
          >
            <SelectTrigger id={`${idPrefix}-divisor`} className="h-9">
              <SelectValue placeholder="Select divisor strategy" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="fixed_standard_days">
                Fixed Standard Days (e.g. 30)
              </SelectItem>
              <SelectItem value="actual_calendar_days">
                Actual Calendar Days (28–31)
              </SelectItem>
              <SelectItem value="actual_working_days">
                Actual Working Days (excl. Week-offs/Holidays)
              </SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-cutoff`}>Payroll Cut-off Day</Label>
          <Input
            id={`${idPrefix}-cutoff`}
            type="number"
            min={0}
            max={31}
            step="1"
            placeholder="0 for Month-End"
            value={value.payroll_cutoff_day ?? 0}
            onChange={(e) =>
              onChange({
                ...value,
                payroll_cutoff_day: Number(e.target.value),
              })
            }
          />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-hra`}>HRA Ratio (% of Basic)</Label>
          <Input
            id={`${idPrefix}-hra`}
            type="number"
            min={0}
            max={100}
            step="1"
            value={value.hra_percentage ?? 40}
            onChange={(e) =>
              onChange({
                ...value,
                hra_percentage: Number(e.target.value),
              })
            }
          />
        </div>

        {value.week_off_pattern === "custom" && (
          <div className="space-y-1.5 sm:col-span-3">
            {/* D12: custom week-off days are configurable in the UI and
                persisted to custom_week_off_days. */}
            <Label>Custom Week-Off Days</Label>
            <div className="flex flex-wrap gap-3">
              {WEEKDAY_LABELS.map((day) => {
                const checked = (value.custom_week_off_days ?? []).includes(
                  day.value,
                );
                return (
                  <label
                    key={day.value}
                    className="flex items-center gap-1.5 text-sm"
                  >
                    <Checkbox
                      checked={checked}
                      onCheckedChange={(next) => {
                        const current = value.custom_week_off_days ?? [];
                        const nextDays = next
                          ? [...current, day.value].sort()
                          : current.filter((d) => d !== day.value);
                        onChange({ ...value, custom_week_off_days: nextDays });
                      }}
                    />
                    {day.label}
                  </label>
                );
              })}
            </div>
          </div>
        )}

        <div className="space-y-1.5 sm:col-span-3 border-t pt-3">
          <div className="flex items-center justify-between">
            <Label>Professional Tax (PT) Slabs</Label>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 text-xs"
              onClick={() => {
                const existing = value.pt_slabs ?? [];
                onChange({
                  ...value,
                  pt_slabs: [
                    ...existing,
                    { min_gross: 0, max_gross: null, amount: 200 },
                  ],
                });
              }}
            >
              + Add Slab
            </Button>
          </div>
          {!value.pt_slabs || value.pt_slabs.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              No custom slabs set. Using legacy flat PT threshold (₹
              {value.pt_threshold_gross}) and amount (₹{value.pt_amount}).
            </p>
          ) : (
            <div className="space-y-2">
              {value.pt_slabs.map((slab, idx) => (
                <div key={idx} className="flex items-center gap-2 text-sm">
                  <div className="flex-1">
                    <Input
                      type="number"
                      placeholder="Min Gross"
                      value={slab.min_gross}
                      onChange={(e) => {
                        const next = [...(value.pt_slabs ?? [])];
                        next[idx] = {
                          min_gross: Number(e.target.value),
                          max_gross: slab.max_gross,
                          amount: slab.amount,
                        };
                        onChange({ ...value, pt_slabs: next });
                      }}
                    />
                  </div>
                  <span>to</span>
                  <div className="flex-1">
                    <Input
                      type="number"
                      placeholder="Max Gross (empty for ∞)"
                      value={slab.max_gross ?? ""}
                      onChange={(e) => {
                        const next = [...(value.pt_slabs ?? [])];
                        next[idx] = {
                          min_gross: slab.min_gross,
                          max_gross:
                            e.target.value === ""
                              ? null
                              : Number(e.target.value),
                          amount: slab.amount,
                        };
                        onChange({ ...value, pt_slabs: next });
                      }}
                    />
                  </div>
                  <span>= ₹</span>
                  <div className="w-24">
                    <Input
                      type="number"
                      placeholder="Amount"
                      value={slab.amount}
                      onChange={(e) => {
                        const next = [...(value.pt_slabs ?? [])];
                        next[idx] = {
                          min_gross: slab.min_gross,
                          max_gross: slab.max_gross,
                          amount: Number(e.target.value),
                        };
                        onChange({ ...value, pt_slabs: next });
                      }}
                    />
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-8 text-destructive px-2"
                    onClick={() => {
                      const next = (value.pt_slabs ?? []).filter(
                        (_, i) => i !== idx,
                      );
                      onChange({
                        ...value,
                        pt_slabs: next.length > 0 ? next : null,
                      });
                    }}
                  >
                    ✕
                  </Button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {isOrg && (
        <div className="border-t pt-4">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-3">
            Statutory Rates & Thresholds (Org-Wide Only)
          </h3>
          <div className="grid gap-3 sm:grid-cols-4">
            <div className="space-y-1.5">
              <Label htmlFor={`${idPrefix}-pf-rate`}>PF Rate (%)</Label>
              <Input
                id={`${idPrefix}-pf-rate`}
                type="number"
                min={0}
                max={30}
                step="0.1"
                value={value.pf_rate_percentage}
                onChange={(e) =>
                  onChange({
                    ...value,
                    pf_rate_percentage: Number(e.target.value),
                  })
                }
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${idPrefix}-pf-cap`}>PF Wage Ceiling (₹)</Label>
              <Input
                id={`${idPrefix}-pf-cap`}
                type="number"
                min={0}
                step="500"
                value={value.pf_wage_ceiling}
                onChange={(e) =>
                  onChange({
                    ...value,
                    pf_wage_ceiling: Number(e.target.value),
                  })
                }
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${idPrefix}-esi-rate`}>ESI Rate (%)</Label>
              <Input
                id={`${idPrefix}-esi-rate`}
                type="number"
                min={0}
                max={10}
                step="0.05"
                value={value.esi_rate_percentage}
                onChange={(e) =>
                  onChange({
                    ...value,
                    esi_rate_percentage: Number(e.target.value),
                  })
                }
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${idPrefix}-esi-thresh`}>
                ESI Gross Threshold (₹)
              </Label>
              <Input
                id={`${idPrefix}-esi-thresh`}
                type="number"
                min={0}
                step="500"
                value={value.esi_wage_ceiling}
                onChange={(e) =>
                  onChange({
                    ...value,
                    esi_wage_ceiling: Number(e.target.value),
                  })
                }
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function SalaryRulesPage() {
  const queryClient = useQueryClient();
  const { data: me } = useQuery(meQuery);
  const { data: rules = [] } = useQuery(salaryRulesQuery);
  const { data: teams = [] } = useQuery(teamsQuery);
  const [drafts, setDrafts] = useState<Record<string, RuleParams>>({});
  const [newTeamId, setNewTeamId] = useState("");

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
    onError: (e: Error) => toast.error(e.message),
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
      toast.success("Team override added");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const removeOverride = useMutation({
    mutationFn: async (id: string) => {
      await removeTeamSalaryRuleOverrideServer({ data: { ruleId: id } });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["salary-rules"] });
      toast.success("Override removed");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (!isHr) {
    return (
      <AppShell title="Salary Rules">
        <p className="text-sm text-muted-foreground">
          Only HR / Admin can configure salary rules.
        </p>
      </AppShell>
    );
  }

  const teamsWithoutOverride = teams.filter(
    (t) => !teamRules.some((r) => r.team_id === t.id),
  );

  return (
    <AppShell title="Salary Rules">
      <div className="max-w-4xl space-y-6">
        <div className="rounded-md border bg-card p-4 space-y-4">
          <div className="flex items-center justify-between border-b pb-3">
            <div>
              <h2 className="font-semibold text-foreground">
                Organisation Default Rule
              </h2>
              <p className="text-xs text-muted-foreground">
                Baseline pay parameters and statutory rates applied to all teams
                lacking an override.
              </p>
            </div>
            {orgRule && (
              <Button
                size="sm"
                disabled={save.isPending}
                onClick={() =>
                  save.mutate({ rule: orgRule, value: valueOf(orgRule) })
                }
              >
                Save Org Default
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
              No organisation default rule found.
            </p>
          )}
        </div>

        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="font-semibold text-foreground">Team Overrides</h2>
              <p className="text-xs text-muted-foreground">
                Custom parameters for specific teams. Statutory PF and ESI rates
                remain locked to the organisation standard.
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
                    <SelectValue placeholder="Add team override..." />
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
                  Add Override
                </Button>
              </div>
            )}
          </div>

          {teamRules.length === 0 ? (
            <div className="rounded-md border border-dashed p-6 text-center text-xs text-muted-foreground">
              No team overrides configured. All teams currently inherit the
              organisation default rule.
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
                      <p className="text-[11px] text-muted-foreground">
                        Overrides the organisation default for members of this
                        team.
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        aria-label={`Remove override for ${teamName(rule.team_id)}`}
                        disabled={removeOverride.isPending}
                        onClick={() => removeOverride.mutate(rule.id)}
                      >
                        Remove
                      </Button>
                      <Button
                        size="sm"
                        aria-label={`Save salary rule for ${teamName(rule.team_id)}`}
                        disabled={save.isPending}
                        onClick={() =>
                          save.mutate({ rule, value: valueOf(rule) })
                        }
                      >
                        Save Team Rule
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
      </div>
    </AppShell>
  );
}
