import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useUnsavedChangesWarning } from "@/hooks/useUnsavedChangesWarning";

import { AppShell } from "@/components/AppShell";
import { LeaveBalancesPanel } from "@/components/policies/LeaveBalancesPanel";
import { LeaveRulesPanel } from "@/components/policies/LeaveRulesPanel";
import { ExitPolicyPanel } from "@/components/policies/ExitPolicyPanel";
import { ShiftPolicyPanel } from "@/components/policies/ShiftPolicyPanel";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { meQuery } from "@/lib/data";
import {
  getPolicyTabs,
  isPolicyTabId,
  type PolicyTabId,
} from "@/lib/policy-tabs";

export const Route = createFileRoute("/_authenticated/policies")({
  head: () => ({
    meta: [
      { title: "Policies — Attendance Tracker" },
      {
        name: "description",
        content:
          "Shifts, leave rules, exit policy and leave balance adjustments in one place.",
      },
    ],
  }),
  validateSearch: (search: Record<string, unknown>): { tab?: PolicyTabId } =>
    isPolicyTabId(search["tab"]) ? { tab: search["tab"] } : {},
  component: PoliciesPage,
});

const OTHER_POLICIES = [
  { to: "/chains", label: "Approval Chains" },
  { to: "/holidays", label: "Holidays" },
  { to: "/codes", label: "Attendance Codes" },
  { to: "/salary-rules", label: "Salary Rules" },
] as const;

function PoliciesPage() {
  const { data: me } = useQuery(meQuery);
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const tabs = getPolicyTabs(me?.roles ?? []);
  // The policy panels own their forms, so watch for typing and clear on save or tab change.
  const [dirty, setDirty] = useState(false);
  useUnsavedChangesWarning(dirty);
  useEffect(() => setDirty(false), [search.tab]);

  if (me && tabs.length === 0) {
    return (
      <AppShell title="Policies">
        <p className="text-sm text-muted-foreground">
          You do not have access to company policies.
        </p>
      </AppShell>
    );
  }

  const active =
    tabs.find((t) => t.id === search.tab)?.id ?? tabs[0]?.id ?? "shifts";

  return (
    <AppShell title="Policies">
      <div
        className="space-y-6"
        onInput={() => setDirty(true)}
        onSubmit={() => setDirty(false)}
        onClick={(e) => {
          const btn = (e.target as HTMLElement).closest("button");
          if (
            btn &&
            /^\s*(save|apply|update|add|adjust|submit)/i.test(
              btn.textContent ?? "",
            )
          )
            setDirty(false);
        }}
      >
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
          <span>Other policies:</span>
          {OTHER_POLICIES.map((p) => (
            <Link
              key={p.to}
              to={p.to}
              className="font-medium text-primary underline-offset-2 hover:underline"
            >
              {p.label}
            </Link>
          ))}
        </div>

        <Tabs
          value={active}
          onValueChange={(v) =>
            navigate({ search: { tab: v as PolicyTabId }, replace: true })
          }
          className="space-y-6"
        >
          <TabsList className="h-auto flex-wrap justify-start p-1">
            {tabs.map((t) => (
              <TabsTrigger key={t.id} value={t.id} className="text-xs py-2">
                {t.label}
              </TabsTrigger>
            ))}
          </TabsList>

          {tabs.some((t) => t.id === "shifts") && (
            <TabsContent value="shifts" className="space-y-4">
              <ShiftPolicyPanel />
            </TabsContent>
          )}
          {tabs.some((t) => t.id === "leave-rules") && (
            <TabsContent value="leave-rules" className="space-y-6">
              <LeaveRulesPanel />
            </TabsContent>
          )}
          {tabs.some((t) => t.id === "exit") && (
            <TabsContent value="exit" className="space-y-6">
              <ExitPolicyPanel />
            </TabsContent>
          )}
          {tabs.some((t) => t.id === "balances") && (
            <TabsContent value="balances" className="space-y-6">
              <LeaveBalancesPanel />
            </TabsContent>
          )}
        </Tabs>
      </div>
    </AppShell>
  );
}
