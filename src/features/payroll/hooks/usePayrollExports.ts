import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { toast } from "sonner";

import type { PayrollRun, Payslip } from "@/lib/payroll";
import {
  exportEpfEcrFn,
  exportEsicReturnFn,
  exportPtReturnFn,
  exportForm24QFn,
  exportPayrollRunSummaryFn,
  WORKING_PAPER_NAMES,
} from "@/lib/payroll-reports.functions";
import {
  downloadTextFile,
  exportBankPayoutBatch,
  exportPayrollRegister,
} from "../helpers";

/** What each export is called on screen. The statutory ones are working papers, not filings. */
const EXPORT_NAMES = {
  ...WORKING_PAPER_NAMES,
  summary: "run summary",
} as const;

export function usePayrollExports(
  selected: PayrollRun | null,
  payslips: Payslip[],
) {
  const exportEpf = useServerFn(exportEpfEcrFn);
  const exportEsic = useServerFn(exportEsicReturnFn);
  const exportPt = useServerFn(exportPtReturnFn);
  const exportForm24Q = useServerFn(exportForm24QFn);
  const exportSummary = useServerFn(exportPayrollRunSummaryFn);
  const [isExportingReport, setIsExportingReport] = useState(false);
  const [isExportingBank, setIsExportingBank] = useState(false);

  async function handleExportReport(
    type: "ecr" | "esic" | "pt" | "form24q" | "summary",
  ) {
    if (!selected) return;
    try {
      setIsExportingReport(true);
      if (type === "ecr") {
        const res = await exportEpf({ data: { runId: selected.id } });
        downloadTextFile(res.content, res.filename, "text/plain;charset=utf-8");
        toast.success(
          `Downloaded the ECR working paper for ${res.recordCount} ${res.recordCount === 1 ? "person" : "people"}.`,
        );
      } else if (type === "esic") {
        const res = await exportEsic({ data: { runId: selected.id } });
        downloadTextFile(res.content, res.filename, "text/csv;charset=utf-8");
        toast.success(
          `Downloaded the ESIC working paper for ${res.recordCount} ${res.recordCount === 1 ? "person" : "people"}.`,
        );
      } else if (type === "pt") {
        // One PT working paper per work-location state, plus a list of people whose state needs fixing.
        const res = await exportPt({ data: { runId: selected.id } });
        for (const f of res.files) {
          downloadTextFile(f.content, f.filename, "text/csv;charset=utf-8");
        }
        if (res.needsFixingFile) {
          downloadTextFile(
            res.needsFixingFile.content,
            res.needsFixingFile.filename,
            "text/csv;charset=utf-8",
          );
        }
        const stateCount = res.files.length;
        const noPtNote =
          res.noPtStates.length > 0
            ? ` No PT in ${res.noPtStates.join(", ")}, so no working paper there.`
            : "";
        if (stateCount > 0) {
          toast.success(
            `Downloaded the PT working paper for ${stateCount} ${stateCount === 1 ? "state" : "states"}: ${res.files.map((f) => f.state).join(", ")}.${noPtNote}`,
          );
        } else if (!res.needsFixingFile) {
          toast.success(
            `No PT was deducted in any state this month.${noPtNote}`,
          );
        }
        if (res.needsFixingCount > 0) {
          toast.warning(
            `${res.needsFixingCount} ${res.needsFixingCount === 1 ? "person has" : "people have"} no work state, or a state with no PT slabs. Their PT used the company default. Fix them using ${res.needsFixingFile?.filename ?? "the downloaded list"}.`,
          );
        }
      } else if (type === "form24q") {
        const res = await exportForm24Q({ data: { runId: selected.id } });
        downloadTextFile(res.content, res.filename, "text/csv;charset=utf-8");
        toast.success(
          `Downloaded the 24Q working paper for ${res.recordCount} ${res.recordCount === 1 ? "person" : "people"}.`,
        );
      } else if (type === "summary") {
        const res = await exportSummary({ data: { runId: selected.id } });
        downloadTextFile(
          JSON.stringify(res, null, 2),
          `run_summary_${selected.period_start.slice(0, 7)}.json`,
          "application/json",
        );
        toast.success("Downloaded the run summary.");
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : undefined;
      toast.error(
        `Could not download the ${EXPORT_NAMES[type]}. ${message ?? "Try again."}`,
      );
    } finally {
      setIsExportingReport(false);
    }
  }

  async function handleExportRegister() {
    if (!selected) return;
    await exportPayrollRegister(
      payslips,
      selected.period_start.slice(0, 7),
      selected.id,
    );
  }

  async function handleExportBank() {
    if (!selected) return;
    try {
      setIsExportingBank(true);
      await exportBankPayoutBatch(selected.id);
      toast.success("Bank payout batch file generated");
    } catch (err) {
      toast.error(
        `Could not export bank payout: ${err instanceof Error ? err.message : "Unknown error."}`,
      );
    } finally {
      setIsExportingBank(false);
    }
  }

  return {
    isExportingReport,
    isExportingBank,
    handleExportReport,
    handleExportRegister,
    handleExportBank,
  };
}
