import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";

import { AppShell } from "@/components/AppShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import { isHrAdmin, meQuery, salaryRulesQuery, teamsQuery } from "@/lib/data";
import { DEFAULT_RULE, type RuleParams, type SalaryRule } from "@/lib/payroll";

export const Route = createFileRoute("/_authenticated/salary-rules")({
  head: () => ({
    meta: [
      { title: "Salary Rules — Attendance Tracker" },
      {
        name: "description",
        content:
          "Set the org-wide pay rule and per-team overrides used to turn attendance into payslips.",
      },
      { property: "og:title", content: "Salary Rules" },
      { property: "og:description", content: "Org-wide pay rule and per-team overrides." },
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
}: {
  value: RuleParams;
  onChange: (next: RuleParams) => void;
  idPrefix: string;
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      <div className="space-y-1.5">
        <Label htmlFor={`${idPrefix}-days`}>Standard days per period</Label>
        <Input
          id={`${idPrefix}-days`}
          type="number"
          min={1}
          step="0.5"
          value={value.standard_days_per_period}
          onChange={(e) => onChange({ ...value, standard_days_per_period: Number(e.target.value) })}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${idPrefix}-cl`}>Casual leave allowance</Label>
        <Input
          id={`${idPrefix}-cl`}
          type="number"
          min={0}
          step="0.5"
          value={value.cl_monthly_allowance}
          onChange={(e) => onChange({ ...value, cl_monthly_allowance: Number(e.target.value) })}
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
          onChange={(e) => onChange({ ...value, late_arrivals_per_lop: Number(e.target.value) })}
        />
      </div>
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

  const isHr = isHrAdmin(me?.roles ?? []);
  const orgRule = rules.find((r) => r.team_id === null);
  const teamRules = rules.filter((r) => r.team_id !== null);
  const teamName = (id: string | null) => teams.find((t) => t.id === id)?.name ?? "Unknown team";

  const keyOf = (rule: SalaryRule) => rule.id;
  const valueOf = (rule: SalaryRule): RuleParams => drafts[keyOf(rule)] ?? rule;

  const save = useMutation({
    mutationFn: async ({ rule, value }: { rule: SalaryRule; value: RuleParams }) => {
      if (value.standard_days_per_period <= 0)
        throw new Error("Standard days must be greater than zero.");
      if (value.cl_monthly_allowance < 0)
        throw new Error("Casual leave allowance can't be negative.");
      if (value.late_arrivals_per_lop < 1)
        throw new Error("Late arrivals per LOP day must be at least 1.");
      const { error } = await supabase.from("salary_rules").update(value).eq("id", rule.id);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["salary-rules"] });
      toast.success("Salary rule saved. It applies to payroll runs created from now on.");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const addOverride = useMutation({
    mutationFn: async (teamId: string) => {
      if (!teamId) throw new Error("Pick a team.");
      const base = orgRule ?? DEFAULT_RULE;
      const { error } = await supabase.from("salary_rules").insert({
        team_id: teamId,
        standard_days_per_period: base.standard_days_per_period,
        cl_monthly_allowance: base.cl_monthly_allowance,
        late_arrivals_per_lop: base.late_arrivals_per_lop,
      });
      if (error) throw error;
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
      const { error } = await supabase.from("salary_rules").delete().eq("id", id);
      if (error) throw error;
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
        <p className="text-sm text-muted-foreground">Only HR / Admin can view salary rules.</p>
      </AppShell>
    );
  }

  const available = teams.filter((t) => !teamRules.some((r) => r.team_id === t.id));

  return (
    <AppShell title="Salary Rules">
      <p className="mb-5 text-sm text-muted-foreground">
        Payable Days = Present + Paid Holiday + Week Off + OD/WFH + Comp-off − Loss of Pay. Loss of
        Pay = unmarked days + casual leave beyond the allowance + late arrivals ÷ the ratio below.
        Changes never affect a payroll run that already exists.
      </p>

      <section className="rounded-md border bg-card p-4 text-card-foreground">
        <h2 className="mb-3 text-sm font-semibold text-foreground">Organisation default rule</h2>
        {orgRule ? (
          <>
            <RuleFields
              idPrefix="org"
              value={valueOf(orgRule)}
              onChange={(next) => setDrafts((d) => ({ ...d, [orgRule.id]: next }))}
            />
            <div className="mt-3">
              <Button
                size="sm"
                onClick={() => save.mutate({ rule: orgRule, value: valueOf(orgRule) })}
              >
                Save organisation default
              </Button>
            </div>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">No default rule configured.</p>
        )}
      </section>

      <h2 className="mt-8 text-base font-semibold tracking-tight text-foreground">
        Team overrides
      </h2>
      <div className="mt-3 space-y-3">
        {teamRules.length === 0 && (
          <p className="text-sm text-muted-foreground">
            No team overrides configured. Every team uses the organisation default.
          </p>
        )}
        {teamRules.map((rule) => (
          <section key={rule.id} className="rounded-md border bg-card p-4 text-card-foreground">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-foreground">{teamName(rule.team_id)}</h3>
              <Button variant="outline" size="sm" onClick={() => removeOverride.mutate(rule.id)}>
                Remove override
              </Button>
            </div>
            <RuleFields
              idPrefix={rule.id}
              value={valueOf(rule)}
              onChange={(next) => setDrafts((d) => ({ ...d, [rule.id]: next }))}
            />
            <div className="mt-3">
              <Button size="sm" onClick={() => save.mutate({ rule, value: valueOf(rule) })}>
                Save team override
              </Button>
            </div>
          </section>
        ))}
      </div>

      <div className="mt-4 flex gap-2">
        <select
          value={newTeamId}
          onChange={(e) => setNewTeamId(e.target.value)}
          className="h-9 rounded-md border bg-background px-2 text-sm"
        >
          <option value="">Select a team…</option>
          {available.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
        <Button
          variant="outline"
          disabled={!newTeamId}
          onClick={() => addOverride.mutate(newTeamId)}
        >
          Add team override
        </Button>
      </div>
    </AppShell>
  );
}
