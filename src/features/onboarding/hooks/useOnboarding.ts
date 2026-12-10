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
import { toastError } from "@/lib/friendly-error";
import { queryKeys } from "@/lib/queryKeys";

export const onboardingTasksQuery = (owner: TaskOwner | "all") =>
  queryOptions({
    queryKey: queryKeys.onboarding.tasks(owner),
    queryFn: () => listOnboardingTasks({ data: { owner } }),
  });

export const myOnboardingTasksQuery = queryOptions({
  queryKey: queryKeys.onboarding.mine(),
  queryFn: () => listMyOnboardingTasks(),
});

export const probationQuery = queryOptions({
  queryKey: queryKeys.onboarding.probation(),
  queryFn: () => listProbation(),
});

export const onboardingSettingsQuery = queryOptions({
  queryKey: queryKeys.onboarding.settings(),
  queryFn: () => getOnboardingSettings(),
});

const fail = (e: unknown) => toastError(e, "Something went wrong.");

export function useOnboardingMutations() {
  const qc = useQueryClient();
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: queryKeys.onboarding.allTasks() });
    void qc.invalidateQueries({ queryKey: queryKeys.onboarding.mine() });
    void qc.invalidateQueries({ queryKey: queryKeys.onboarding.probation() });
    void qc.invalidateQueries({ queryKey: queryKeys.onboarding.settings() });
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
