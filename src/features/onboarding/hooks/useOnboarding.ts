import {
  queryOptions,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";

import {
  decideProbation,
  getOnboardingSettings,
  listMyOnboardingTasks,
  listOnboardingTasks,
  listProbation,
  saveOnboardingSettings,
  updateOnboardingTask,
} from "@/lib/onboarding-checklist.functions";
import type { TaskOwner } from "@/lib/onboarding-checklist";

export const onboardingTasksQuery = (owner: TaskOwner | "all") =>
  queryOptions({
    queryKey: ["onboarding-tasks", owner],
    queryFn: () => listOnboardingTasks({ data: { owner } }),
  });

export const myOnboardingTasksQuery = queryOptions({
  queryKey: ["my-onboarding-tasks"],
  queryFn: () => listMyOnboardingTasks(),
});

export const probationQuery = queryOptions({
  queryKey: ["probation-due"],
  queryFn: () => listProbation(),
});

export const onboardingSettingsQuery = queryOptions({
  queryKey: ["onboarding-settings"],
  queryFn: () => getOnboardingSettings(),
});

const fail = (e: unknown) =>
  toast.error(e instanceof Error ? e.message : "Something went wrong.");

export function useOnboardingMutations() {
  const qc = useQueryClient();
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["onboarding-tasks"] });
    void qc.invalidateQueries({ queryKey: ["my-onboarding-tasks"] });
    void qc.invalidateQueries({ queryKey: ["probation-due"] });
    void qc.invalidateQueries({ queryKey: ["onboarding-settings"] });
  };
  const update = useServerFn(updateOnboardingTask);
  const decide = useServerFn(decideProbation);
  const save = useServerFn(saveOnboardingSettings);
  return {
    updateTask: useMutation({
      mutationFn: update,
      onSuccess: () => {
        toast.success("Task updated.");
        refresh();
      },
      onError: fail,
    }),
    decideProbation: useMutation({
      mutationFn: decide,
      onSuccess: () => {
        toast.success("Probation updated.");
        refresh();
      },
      onError: fail,
    }),
    saveSettings: useMutation({
      mutationFn: save,
      onSuccess: () => {
        toast.success("Onboarding settings saved.");
        refresh();
      },
      onError: fail,
    }),
  };
}
