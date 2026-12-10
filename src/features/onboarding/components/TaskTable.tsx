import { StatusChip } from "@/components/StatusChip";
import { Button } from "@/components/ui/button";
import { DataTableFrame } from "@/components/ui/data-table-frame";
import { useOnboardingMutations } from "@/features/onboarding/hooks/useOnboarding";
import { formatDateIst } from "@/lib/format";
import { isTaskOverdue, OWNER_LABELS } from "@/lib/onboarding-checklist";
import type { OnboardingTaskRow } from "@/lib/onboarding-checklist.functions";

export function TaskStatusChip({
  task,
  today,
}: {
  task: Pick<OnboardingTaskRow, "status" | "due_on">;
  today: string;
}) {
  if (task.status === "done") return <StatusChip tone="success" label="Done" />;
  if (task.status === "waived")
    return <StatusChip tone="neutral" label="Waived" />;
  if (isTaskOverdue(task, today))
    return <StatusChip tone="destructive" label="Overdue" />;
  return <StatusChip tone="warning" label="Pending" />;
}

/** Tasks across people. HR can also waive and reopen; others can only finish tasks they are allowed to. */
export function TaskTable({
  tasks,
  today,
  canManage,
}: {
  tasks: OnboardingTaskRow[];
  today: string;
  canManage: boolean;
}) {
  const { updateTask } = useOnboardingMutations();
  const set = (taskId: string, status: "pending" | "done" | "waived") =>
    updateTask.mutate({ data: { taskId, status } });
  return (
    <DataTableFrame className="rounded-md border bg-card text-card-foreground shadow-xs">
      <table className="w-full text-xs">
        <thead className="bg-muted/50">
          <tr>
            <th className="px-4 py-2.5 text-left font-medium">Person</th>
            <th className="px-4 py-2.5 text-left font-medium">Task</th>
            <th className="px-4 py-2.5 text-left font-medium">Owner</th>
            <th className="px-4 py-2.5 text-left font-medium">Due</th>
            <th className="px-4 py-2.5 text-left font-medium">Status</th>
            <th className="px-4 py-2.5 text-right font-medium">Actions</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border/60">
          {tasks.map((task) => (
            <tr key={task.id} className="hover:bg-muted/30">
              <td className="px-4 py-3">
                <div className="font-medium">{task.employee?.name ?? ""}</div>
                <div className="text-muted-foreground">
                  {task.employee?.employee_code ?? ""}
                </div>
              </td>
              <td className="px-4 py-3">
                {task.title}
                {!task.required && (
                  <span className="ml-1 text-muted-foreground">(optional)</span>
                )}
              </td>
              <td className="px-4 py-3">{OWNER_LABELS[task.owner]}</td>
              <td className="px-4 py-3 tabular-nums">
                {formatDateIst(task.due_on)}
              </td>
              <td className="px-4 py-3">
                <TaskStatusChip task={task} today={today} />
              </td>
              <td className="px-4 py-3">
                <div className="flex items-center justify-end gap-1.5">
                  {task.status === "pending" ? (
                    <>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 text-xs"
                        disabled={updateTask.isPending}
                        onClick={() => set(task.id, "done")}
                      >
                        Mark done
                      </Button>
                      {canManage && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7 text-xs"
                          disabled={updateTask.isPending}
                          onClick={() => set(task.id, "waived")}
                        >
                          Waive
                        </Button>
                      )}
                    </>
                  ) : (
                    canManage && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 text-xs"
                        disabled={updateTask.isPending}
                        onClick={() => set(task.id, "pending")}
                      >
                        Reopen
                      </Button>
                    )
                  )}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </DataTableFrame>
  );
}
