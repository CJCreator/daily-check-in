import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";

import type { CustomDeductionItem, Payslip } from "@/lib/payroll";
import {
  calculatePayrollRun,
  createPayrollRun,
  deletePayrollRun,
  finalizePayrollRun,
  overrideBlocker,
  publishPayrollRun,
  reopenPayrollRun,
  setPayslipDeduction,
} from "@/lib/payroll.functions";
import { toastError } from "@/lib/friendly-error";
import { isFeatureNotReady } from "@/lib/mfa-recovery.functions";
import { queryKeys } from "@/lib/queryKeys";
import { toUserMessage } from "@/lib/user-message";
import { applyDeductionToPayslips } from "../helpers";

interface Options {
  runId: string | null;
  month: string;
  teamId: string;
  onDeleted: () => void;
  onCreated: (runId: string) => void;
  onActionDone: () => void;
}

export function usePayrollMutations({
  runId,
  month,
  teamId,
  onDeleted,
  onCreated,
  onActionDone,
}: Options) {
  const queryClient = useQueryClient();
  const create = useServerFn(createPayrollRun);
  const calculate = useServerFn(calculatePayrollRun);
  const finalize = useServerFn(finalizePayrollRun);
  const publish = useServerFn(publishPayrollRun);
  const override = useServerFn(overrideBlocker);
  const deduct = useServerFn(setPayslipDeduction);

  function refresh() {
    queryClient.invalidateQueries({ queryKey: queryKeys.payrollRuns() });
    queryClient.invalidateQueries({ queryKey: queryKeys.payslips.all() });
    queryClient.invalidateQueries({
      queryKey: queryKeys.payrollBlockers(runId),
    });
    queryClient.invalidateQueries({
      queryKey: queryKeys.payrollConflicts(runId),
    });
  }

  const deleteDraft = useServerFn(deletePayrollRun);
  const deleteRunMutation = useMutation({
    mutationFn: async (id: string) => deleteDraft({ data: { runId: id } }),
    onSuccess: () => {
      onDeleted();
      refresh();
      toast.success("Draft payroll run deleted");
    },
    // No toast: the delete dialog shows the error inline.
  });

  const createRun = useMutation({
    mutationFn: async () => {
      const result = await create({ data: { month, teamId: teamId || null } });
      let calculated = false;
      let calcError: string | null = null;
      if (!result.existed) {
        try {
          await calculate({ data: { runId: result.runId } });
          calculated = true;
        } catch (err) {
          calcError = toUserMessage(err, "Please recalculate the run.");
        }
      }
      return { ...result, calculated, calcError };
    },
    onSuccess: (result) => {
      onCreated(result.runId);
      refresh();
      if (result.existed) {
        toast.info("That run already exists. Opened it for you.");
      } else if (result.calcError) {
        toast.warning(
          `Draft run created, but it needs attention: ${result.calcError}`,
        );
      } else {
        toast.success("Draft run created and calculated");
      }
    },
    onError: (e: Error) => toastError(e),
  });

  const action = useMutation({
    mutationFn: async (kind: "calculate" | "finalize" | "publish") => {
      if (!runId) throw new Error("Pick a run.");
      if (kind === "calculate")
        return {
          message: "Wages recalculated",
          ...(await calculate({ data: { runId } })),
        };
      if (kind === "finalize")
        return {
          message: "Payroll run finalized",
          ...(await finalize({ data: { runId } })),
        };
      return {
        message: "Payslips published",
        ...(await publish({ data: { runId } })),
      };
    },
    onSuccess: (result) => {
      refresh();
      onActionDone();
      toast.success(result.message);
    },
    // Calculate shows a toast. Finalize and publish errors show inside their dialogs.
    onError: (e: Error, kind) => {
      if (kind === "calculate") toastError(e);
    },
  });

  const reopenRun = useServerFn(reopenPayrollRun);
  /** Finalized (not published) run back to draft. Errors show inside the reopen dialog. */
  const reopen = useMutation({
    mutationFn: async (reason: string) => {
      if (!runId) throw new Error("Pick a run.");
      try {
        return await reopenRun({ data: { runId, reason } });
      } catch (e) {
        if (isFeatureNotReady(e)) {
          throw new Error("Reopening isn't switched on yet. Contact support.");
        }
        throw e;
      }
    },
    onSuccess: () => {
      refresh();
      toast.success(
        "Run reopened as a draft. Recalculate wages, then finalize again.",
      );
    },
  });

  const forceLop = useMutation({
    mutationFn: async (leaveRequestId: string) => {
      if (!runId) throw new Error("Pick a run.");
      return override({
        data: {
          runId,
          leaveRequestId,
          kind: "pending_leave",
          note: "Unresolved at period close",
        },
      });
    },
    onSuccess: () => {
      refresh();
      toast.success("Counted as Loss of Pay (LOP) for this run");
    },
    onError: (e: Error) => toastError(e),
  });

  const overrideSalary = useMutation({
    mutationFn: async (employeeId: string) => {
      if (!runId) throw new Error("Pick a run.");
      return override({
        data: {
          runId,
          employeeId,
          kind: "missing_salary",
          note: "Authorized unpaid/zero salary by HR",
        },
      });
    },
    onSuccess: () => {
      refresh();
      toast.success("Zero salary allowed for this run");
    },
    onError: (e: Error) => toastError(e),
  });

  const confirmNoSalary = useMutation({
    mutationFn: async (employeeId: string) => {
      if (!runId) throw new Error("Pick a run.");
      return override({
        data: { runId, employeeId, kind: "no_attendance" },
      });
    },
    onSuccess: () => {
      refresh();
      toast.success("No salary confirmed for this run");
    },
    onError: (e: Error) => toastError(e),
  });

  const saveDeduction = useMutation({
    mutationFn: async ({
      payslipId,
      value,
      itemizedDeductions,
    }: {
      payslipId: string;
      value?: number;
      itemizedDeductions?: CustomDeductionItem[];
    }) =>
      deduct({
        data: {
          payslipId,
          ...(value !== undefined ? { deductions: value } : {}),
          ...(itemizedDeductions !== undefined ? { itemizedDeductions } : {}),
        },
      }),
    onMutate: async ({ payslipId, value, itemizedDeductions }) => {
      const queryKey = queryKeys.payslips.run(runId);
      await queryClient.cancelQueries({ queryKey });
      const previous = queryClient.getQueryData<Payslip[]>(queryKey);
      if (previous) {
        queryClient.setQueryData(
          queryKey,
          applyDeductionToPayslips(
            previous,
            payslipId,
            value,
            itemizedDeductions,
          ),
        );
      }
      return { previous, queryKey };
    },
    onError: (e: Error, _, context) => {
      if (context?.previous && context?.queryKey) {
        queryClient.setQueryData(context.queryKey, context.previous);
      }
      toastError(e);
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.payslips.all() });
    },
  });

  return {
    deleteRunMutation,
    createRun,
    action,
    reopen,
    forceLop,
    overrideSalary,
    confirmNoSalary,
    saveDeduction,
  };
}
