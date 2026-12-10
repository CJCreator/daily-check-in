import { useQuery } from "@tanstack/react-query";

import { QueryState } from "@/components/QueryState";
import { Button } from "@/components/ui/button";
import { TaskStatusChip } from "@/features/onboarding/components/TaskTable";
import {
  myOnboardingTasksQuery,
  useOnboardingMutations,
} from "@/features/onboarding/hooks/useOnboarding";
import { formatDateIst } from "@/lib/format";
import { getTodayInIst } from "@/lib/timezone";

/** The signed-in employee's own onboarding tasks. Hidden when there are none. */
export function MyOnboardingSection() {
  const query = useQuery(myOnboardingTasksQuery);
  const { updateTask } = useOnboardingMutations();
  const today = getTodayInIst();

  if (query.isSuccess && query.data.length === 0) return null;
  return (
    <section className="rounded-md border bg-card text-card-foreground md:col-span-2">
      <header className="border-b px-4 py-3">
        <h2 className="text-sm font-semibold">My onboarding</h2>
      </header>
      <QueryState
        query={query}
        loadingMessage="Loading your onboarding tasks"
        className="py-6"
      >
        {(tasks) => (
          <ul className="divide-y">
            {tasks.map((t) => (
              <li
                key={t.id}
                className="flex items-center justify-between gap-6 px-4 py-3 text-sm"
              >
                <span>
                  <span className="font-medium">{t.title}</span>
                  <span className="ml-2 text-xs text-muted-foreground">
                    Due {formatDateIst(t.due_on)}
                  </span>
                </span>
                <span className="flex items-center gap-2">
                  <TaskStatusChip task={t} today={today} />
                  {t.status === "pending" && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 text-xs"
                      disabled={updateTask.isPending}
                      onClick={() =>
                        updateTask.mutate({
                          data: { taskId: t.id, status: "done" },
                        })
                      }
                    >
                      Mark done
                    </Button>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
      </QueryState>
    </section>
  );
}
