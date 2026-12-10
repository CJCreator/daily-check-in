import {
  queryOptions,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";

import { toastError } from "@/lib/friendly-error";

import {
  getRetentionOverview,
  runRetentionDryRun,
  runRetentionPurge,
  updateRetentionPolicy,
} from "@/lib/retention.functions";

export const retentionQueryKey = ["retention", "overview"] as const;

export function useRetentionOverviewQueryOptions() {
  const load = useServerFn(getRetentionOverview);
  return queryOptions({
    queryKey: retentionQueryKey,
    queryFn: () => load(),
  });
}

export function useRetentionMutations() {
  const queryClient = useQueryClient();
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: retentionQueryKey });
  const update = useServerFn(updateRetentionPolicy);
  const dryRun = useServerFn(runRetentionDryRun);
  const purge = useServerFn(runRetentionPurge);

  const savePolicy = useMutation({
    mutationFn: (input: Parameters<typeof update>[0]["data"]) =>
      update({ data: input }),
    onSuccess: () => {
      toast.success(
        "Retention period saved. Run a new dry run before purging.",
      );
      return refresh();
    },
    onError: (err: unknown) => toastError(err),
  });
  const runDry = useMutation({
    mutationFn: () => dryRun(),
    onSuccess: () => {
      toast.success("Dry run complete. Nothing was removed.");
      return refresh();
    },
    onError: (err: unknown) => toastError(err),
  });
  const runPurge = useMutation({
    mutationFn: (confirmation: string) => purge({ data: { confirmation } }),
    onSuccess: () => {
      toast.success("Retention run complete.");
      return refresh();
    },
    onError: (err: unknown) => toastError(err),
  });
  return { savePolicy, runDry, runPurge };
}
