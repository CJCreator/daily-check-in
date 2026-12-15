import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { round2 } from "@/lib/fnf";

export { computePeriodForMonth } from "@/lib/payroll";

export const listPayPeriodConflicts = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { runId: string }) => {
    if (!input?.runId) throw new Error("Missing run.");
    return { runId: String(input.runId) };
  })
  .handler(async ({ data, context }) =>
    (await import("@/lib/payroll.server")).listPayPeriodConflictsCore(
      data,
      context,
    ),
  );

export const listBaseSalaries = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await (await import("@/lib/mfa.server")).requireTwoStepSession(context);
    return (await import("@/lib/payroll.server")).listBaseSalariesCore(context);
  });

export const setBaseSalary = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { employeeId: string; amount: number | null }) => {
    if (!input?.employeeId) throw new Error("Missing employee.");
    const amount =
      input.amount === null ||
      input.amount === undefined ||
      Number.isNaN(Number(input.amount))
        ? null
        : Number(input.amount);
    if (amount !== null && (amount < 0 || amount > 1_000_000_000))
      throw new Error("Enter a valid amount.");
    return { employeeId: String(input.employeeId), amount };
  })
  .handler(async ({ data, context }) => {
    await (await import("@/lib/mfa.server")).requireTwoStepSession(context);
    return (await import("@/lib/payroll.server")).setBaseSalaryCore(
      data,
      context,
    );
  });

export const createPayrollRun = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { month: string; teamId?: string | null }) => {
    if (!/^\d{4}-\d{2}$/.test(String(input?.month ?? "")))
      throw new Error("Pick a month.");
    return {
      month: input.month,
      teamId: input.teamId ? String(input.teamId) : null,
    };
  })
  .handler(async ({ data, context }) =>
    (await import("@/lib/payroll.server")).createPayrollRunCore(data, context),
  );

export const listRunBlockers = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { runId: string }) => {
    if (!input?.runId) throw new Error("Missing run.");
    return { runId: String(input.runId) };
  })
  .handler(async ({ data, context }) =>
    (await import("@/lib/payroll.server")).listRunBlockersCore(data, context),
  );

export const overrideBlocker = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    (input: {
      runId: string;
      leaveRequestId?: string | null;
      employeeId?: string | null;
      kind?: "pending_leave" | "missing_salary";
      note?: string | null;
    }) => {
      if (!input?.runId) throw new Error("Missing run.");
      return {
        runId: String(input.runId),
        leaveRequestId: input.leaveRequestId
          ? String(input.leaveRequestId)
          : null,
        employeeId: input.employeeId ? String(input.employeeId) : null,
        kind: (input.kind ?? "pending_leave") as
          "pending_leave" | "missing_salary",
        note: input.note ? String(input.note) : null,
      };
    },
  )
  .handler(async ({ data, context }) =>
    (await import("@/lib/payroll.server")).overrideBlockerCore(data, context),
  );

export const calculatePayrollRun = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { runId: string }) => {
    if (!input?.runId) throw new Error("Missing run.");
    return { runId: String(input.runId) };
  })
  .handler(async ({ data, context }) =>
    (await import("@/lib/payroll.server")).calculatePayrollRunCore(
      data,
      context,
    ),
  );

export const setPayslipDeduction = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    (input: {
      payslipId: string;
      deductions?: number;
      pf?: number;
      esi?: number;
      pt?: number;
      tds?: number;
      other?: number;
      itemizedDeductions?: Array<{ id: string; name: string; amount: number }>;
    }) => {
      if (!input?.payslipId) throw new Error("Missing payslip.");
      // F6: a deduction may never be negative.
      for (const [label, value] of Object.entries({
        deductions: input.deductions,
        pf: input.pf,
        esi: input.esi,
        pt: input.pt,
        tds: input.tds,
        other: input.other,
      })) {
        if (value !== undefined && Number(value) < 0) {
          throw new Error(`${label} cannot be negative.`);
        }
      }
      if (Array.isArray(input.itemizedDeductions)) {
        for (const item of input.itemizedDeductions) {
          if (!item.name || typeof item.name !== "string") {
            throw new Error("Itemized deduction requires a name.");
          }
          if (item.amount === undefined || Number(item.amount) < 0) {
            throw new Error(`Deduction "${item.name}" cannot be negative.`);
          }
        }
      }
      return {
        payslipId: String(input.payslipId),
        deductions:
          input.deductions !== undefined
            ? round2(Number(input.deductions))
            : undefined,
        pf: input.pf !== undefined ? round2(Number(input.pf)) : undefined,
        esi: input.esi !== undefined ? round2(Number(input.esi)) : undefined,
        pt: input.pt !== undefined ? round2(Number(input.pt)) : undefined,
        tds: input.tds !== undefined ? round2(Number(input.tds)) : undefined,
        other:
          input.other !== undefined ? round2(Number(input.other)) : undefined,
        itemizedDeductions: Array.isArray(input.itemizedDeductions)
          ? input.itemizedDeductions.map((it) => ({
              id: String(it.id || Math.random().toString(36).slice(2)),
              name: String(it.name),
              amount: round2(Number(it.amount)),
            }))
          : undefined,
      };
    },
  )
  .handler(async ({ data, context }) =>
    (await import("@/lib/payroll.server")).setPayslipDeductionCore(
      data,
      context,
    ),
  );

export const finalizePayrollRun = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { runId: string }) => {
    if (!input?.runId) throw new Error("Missing run.");
    return { runId: String(input.runId) };
  })
  .handler(async ({ data, context }) => {
    await (await import("@/lib/mfa.server")).requireTwoStepSession(context);
    return (await import("@/lib/payroll.server")).finalizePayrollRunCore(
      data,
      context,
    );
  });

export const deletePayrollRun = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { runId: string }) => {
    if (!input?.runId) throw new Error("Missing run.");
    return { runId: String(input.runId) };
  })
  .handler(async ({ data, context }) =>
    (await import("@/lib/payroll.server")).deletePayrollRunCore(data, context),
  );

export const publishPayrollRun = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { runId: string }) => {
    if (!input?.runId) throw new Error("Missing run.");
    return { runId: String(input.runId) };
  })
  .handler(async ({ data, context }) => {
    await (await import("@/lib/mfa.server")).requireTwoStepSession(context);
    return (await import("@/lib/payroll.server")).publishPayrollRunCore(
      data,
      context,
    );
  });

/**
 * Reopen draft (migration 0145): a finalized, unpublished run goes back to draft. Same
 * permission and two-step check as finalize. Before 0145 is applied it throws a message that
 * starts with "FEATURE_NOT_READY:" and changes nothing.
 */
export const reopenPayrollRun = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { runId: string; reason: string }) => {
    if (!input?.runId) throw new Error("Missing run.");
    return {
      runId: String(input.runId),
      reason: typeof input.reason === "string" ? input.reason : "",
    };
  })
  .handler(async ({ data, context }) => {
    await (await import("@/lib/mfa.server")).requireTwoStepSession(context);
    return (await import("@/lib/payroll.server")).reopenPayrollRunCore(
      data,
      context,
    );
  });

export const payslipDownloadUrl = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { payslipId: string }) => {
    if (!input?.payslipId) throw new Error("Missing payslip.");
    return { payslipId: String(input.payslipId) };
  })
  .handler(async ({ data, context }) => {
    await (await import("@/lib/mfa.server")).requireTwoStepSession(context);
    return (await import("@/lib/payroll.server")).payslipDownloadUrlCore(
      data,
      context,
    );
  });
