import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { AppShell } from "@/components/AppShell";
import { BackLink } from "@/components/BackLink";
import { QueryState } from "@/components/QueryState";
import { LoadingState } from "@/components/ui/loading-state";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ProbationPanel } from "@/features/onboarding/components/ProbationPanel";
import { SettingsPanel } from "@/features/onboarding/components/SettingsPanel";
import { TaskTable } from "@/features/onboarding/components/TaskTable";
import {
  onboardingSettingsQuery,
  onboardingTasksQuery,
  probationQuery,
} from "@/features/onboarding/hooks/useOnboarding";
import { meQuery } from "@/lib/data";
import {
  OWNER_LABELS,
  TASK_OWNERS,
  type TaskOwner,
} from "@/lib/onboarding-checklist";
import { holdsAtLeast } from "@/lib/permissions";
import { getTodayInIst } from "@/lib/timezone";

export const Route = createFileRoute("/_authenticated/onboarding-checklist")({
  head: () => ({
    meta: [
      { title: "Onboarding checklist — CheckInDaily" },
      {
        name: "description",
        content:
          "Open onboarding tasks for new hires and the probation reviews that are due.",
      },
    ],
  }),
  validateSearch: (search: Record<string, unknown>): { tab?: ChecklistTab } =>
    isChecklistTab(search["tab"]) ? { tab: search["tab"] } : {},
  component: OnboardingChecklistPage,
});

const CHECKLIST_TABS = ["tasks", "probation", "settings"] as const;
type ChecklistTab = (typeof CHECKLIST_TABS)[number];
function isChecklistTab(value: unknown): value is ChecklistTab {
  return CHECKLIST_TABS.some((t) => t === value);
}

function OnboardingChecklistPage() {
  const { data: me } = useQuery(meQuery);
  if (me && !holdsAtLeast(me.roles, "people.view", "team")) {
    return (
      <AppShell
        title="Onboarding checklist"
        actions={<BackLink to="/home" label="Home" />}
      >
        <p className="text-sm text-muted-foreground">
          You don't have access to onboarding checklists.
        </p>
      </AppShell>
    );
  }
  return (
    <AppShell
      title="Onboarding checklist"
      actions={<BackLink to="/home" label="Home" />}
    >
      {me ? (
        <ChecklistView isHr={holdsAtLeast(me.roles, "people.edit", "org")} />
      ) : (
        <LoadingState message="Loading onboarding" />
      )}
    </AppShell>
  );
}

function TasksTab() {
  const [owner, setOwner] = useState<TaskOwner | "all">("all");
  const query = useQuery(onboardingTasksQuery(owner));
  const today = getTodayInIst();
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <Label htmlFor="owner-filter" className="text-xs">
          Owner
        </Label>
        <Select
          value={owner}
          onValueChange={(v) => setOwner(v as TaskOwner | "all")}
        >
          <SelectTrigger id="owner-filter" className="h-8 w-40 text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Everyone</SelectItem>
            {TASK_OWNERS.map((o) => (
              <SelectItem key={o} value={o}>
                {OWNER_LABELS[o]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <QueryState
        query={query}
        isEmpty={(d) => d.tasks.length === 0}
        empty={{
          heading: "No open onboarding tasks.",
          subtext: "Tasks appear here when someone new is onboarded.",
        }}
      >
        {(d) => (
          <TaskTable tasks={d.tasks} today={today} canManage={d.canManage} />
        )}
      </QueryState>
    </div>
  );
}

function ProbationTab() {
  const query = useQuery(probationQuery);
  return (
    <QueryState
      query={query}
      isEmpty={(d) => d.people.length === 0}
      empty={{
        heading: "Nobody is on probation.",
        subtext: "People onboarded from now on appear here until confirmed.",
      }}
    >
      {(d) => (
        <ProbationPanel
          people={d.people}
          today={getTodayInIst()}
          canManage={d.canManage}
        />
      )}
    </QueryState>
  );
}

function SettingsTab() {
  const query = useQuery(onboardingSettingsQuery);
  return (
    <QueryState query={query}>
      {(s) => <SettingsPanel settings={s} canEdit={s.canEdit} />}
    </QueryState>
  );
}

function ChecklistView({ isHr }: { isHr: boolean }) {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  // The settings tab is HR only; anyone else asking for it lands on tasks.
  const active: ChecklistTab =
    search.tab === "settings" && !isHr ? "tasks" : (search.tab ?? "tasks");
  return (
    <Tabs
      value={active}
      onValueChange={(tab) => {
        if (isChecklistTab(tab)) void navigate({ search: { tab } });
      }}
      className="space-y-4"
    >
      <TabsList>
        <TabsTrigger value="tasks">Open tasks</TabsTrigger>
        <TabsTrigger value="probation">Probation reviews</TabsTrigger>
        {isHr && <TabsTrigger value="settings">Settings</TabsTrigger>}
      </TabsList>
      <TabsContent value="tasks">
        <TasksTab />
      </TabsContent>
      <TabsContent value="probation">
        <ProbationTab />
      </TabsContent>
      {isHr && (
        <TabsContent value="settings">
          <SettingsTab />
        </TabsContent>
      )}
    </Tabs>
  );
}
