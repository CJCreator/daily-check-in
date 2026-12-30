import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { AlertTriangle } from "lucide-react";

import { plural } from "@/lib/format";
import { type PayrollRun } from "@/lib/payroll";

function verb(count: number): string {
  return count === 1 ? "has" : "have";
}

interface Props {
  selected: PayrollRun;
}

export function AttentionPanel({ selected }: Props) {
  const all = selected.items_requiring_attention ?? [];
  const items = all.filter((i) => i.kind === "unclassified_code");
  const taxItems = all.filter((i) => i.kind === "missing_tax_declaration");
  const receiptItems = all.filter(
    (i) => i.kind === "reimbursement_receipt_archived",
  );
  const recoveryItems = all.filter(
    (i) => i.kind === "one_time_deduction_unrecovered",
  );
  const overtimeItems = all.filter((i) => i.kind === "overtime_pending");
  const unconfirmedItems = all.filter((i) => i.kind === "unconfirmed_day");
  const ptItems = all.filter((i) => i.kind === "pt_needs_fixing");
  const pfItems = all.filter((i) => i.kind === "pf_coverage_check");
  const lowPayItems = all.filter((i) => i.kind === "low_pay_deductions");
  const absentItems = all.filter((i) => i.kind === "absent_no_pay");
  return (
    <>
      <MessageListSection
        items={absentItems}
        title={`${plural(absentItems.length, "employee")} ${verb(absentItems.length)} no salary: no day worked or on paid leave`}
        note={
          <>
            Check their attendance and leave before publishing. Mark or approve
            any day that was worked or on paid leave, then recalculate. This is
            a warning only; the run can still be finalized.
          </>
        }
      />
      <MessageListSection
        items={lowPayItems}
        title={`${plural(lowPayItems.length, "employee")} had pay too low for all deductions`}
        note={
          <>
            Deductions are taken only as far as the pay goes. Check with your CA
            whether the PF, ESI, Professional Tax or TDS left over still has to
            be paid. This is a warning only; the run can still be finalized.
          </>
        }
      />
      <MessageListSection
        items={overtimeItems}
        title={`${plural(overtimeItems.length, "employee")} ${verb(overtimeItems.length)} overtime waiting for approval`}
        note={
          <>
            Overtime is paid only once a manager approves it. Approve or reject
            it on{" "}
            <Link
              to="/approvals"
              className="font-medium text-primary underline hover:text-primary/80"
            >
              Approvals
            </Link>
            , then recalculate. The run cannot be finalized until then.
          </>
        }
      />
      <MessageListSection
        items={unconfirmedItems}
        title={`${plural(unconfirmedItems.length, "unconfirmed day")} still ${verb(unconfirmedItems.length)} a decision`}
        note={
          <>
            The manager must confirm each day as worked or absent on{" "}
            <Link
              to="/approvals"
              className="font-medium text-primary underline hover:text-primary/80"
            >
              Approvals
            </Link>
            , then recalculate. The run cannot be finalized until then.
          </>
        }
      />
      <MessageListSection
        items={ptItems}
        title={`${plural(ptItems.length, "employee")} paid the company default PT`}
        note={
          <>
            Set each employee's work location and its state, or add PT slabs for
            the state in salary rules, then recalculate.
          </>
        }
      />
      <MessageListSection
        items={pfItems}
        title={`${plural(pfItems.length, "employee")} may need PF`}
        note={
          <>
            PF is switched off for these employees, but their basic pay is at or
            under the PF wage ceiling, so PF is usually compulsory. Check with
            your CA and switch PF on in the employee's record if needed. This is
            a warning only; the run can still be finalized.
          </>
        }
      />
      {recoveryItems.length > 0 && (
        <section className="mb-4 rounded-md border border-warning/40 bg-warning/10 p-3.5 text-xs text-foreground shadow-none">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning-text" />
            <div>
              <h4 className="font-semibold text-foreground">
                {plural(recoveryItems.length, "employee")}{" "}
                {verb(recoveryItems.length)} one-time recoveries larger than
                their pay
              </h4>
              <ul className="mt-2 list-disc space-y-0.5 pl-4 text-muted-foreground">
                {recoveryItems.map((item) => (
                  <li key={item.employeeId ?? item.message}>{item.message}</li>
                ))}
              </ul>
            </div>
          </div>
        </section>
      )}
      {receiptItems.length > 0 && (
        <section className="mb-4 rounded-md border border-warning/40 bg-warning/10 p-3.5 text-xs text-foreground shadow-none">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning-text" />
            <div>
              <h4 className="font-semibold text-foreground">
                {plural(receiptItems.length, "approved claim")}{" "}
                {verb(receiptItems.length)} an archived receipt
              </h4>
              <ul className="mt-2 list-disc space-y-0.5 pl-4 text-muted-foreground">
                {receiptItems.map((item) => (
                  <li key={item.claimId ?? item.message}>{item.message}</li>
                ))}
              </ul>
            </div>
          </div>
        </section>
      )}
      {taxItems.length > 0 && (
        <section className="mb-4 rounded-md border border-warning/40 bg-warning/10 p-3.5 text-xs text-foreground shadow-none">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning-text" />
            <div>
              <h4 className="font-semibold text-foreground">
                {plural(taxItems.length, "employee")} {verb(taxItems.length)} no
                tax declaration
              </h4>
              <p className="mt-1 text-muted-foreground">
                TDS for these employees was worked out under the new regime with
                no investments. Ask them to submit a declaration on the tax
                declaration screen, then recalculate the run.
              </p>
              <ul className="mt-2 list-disc space-y-0.5 pl-4 text-muted-foreground">
                {taxItems.map((item) => (
                  <li key={item.employeeId ?? item.employeeName}>
                    {item.employeeName ?? item.employeeId}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </section>
      )}
      {items.length > 0 && (
        <section className="mb-4 rounded-md border border-warning/40 bg-warning/10 p-3.5 text-xs text-foreground shadow-none">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning-text" />
            <div>
              <h4 className="font-semibold text-foreground">
                {plural(items.length, "attendance code")} defaulted to Loss of
                Pay (LOP)
              </h4>
              <p className="mt-1 text-muted-foreground">
                The following codes have no pay treatment set and were counted
                as unpaid (LOP) days in the pay calculation:
              </p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {items.map((item, idx) => (
                  <span
                    key={idx}
                    className="inline-flex items-center gap-1 rounded bg-warning/20 px-1.5 py-0.5 font-mono text-xs font-medium text-foreground"
                  >
                    {item.shortCode ?? item.codeId}
                  </span>
                ))}
              </div>
              <p className="mt-2 text-muted-foreground">
                Configure their treatment in{" "}
                <Link
                  to="/codes"
                  className="font-medium text-primary underline hover:text-primary/80"
                >
                  attendance codes
                </Link>{" "}
                and recalculate wages if needed.
              </p>
            </div>
          </div>
        </section>
      )}
    </>
  );
}

type AttentionItem = NonNullable<
  PayrollRun["items_requiring_attention"]
>[number];

function MessageListSection({
  items,
  title,
  note,
}: {
  items: AttentionItem[];
  title: string;
  note: ReactNode;
}) {
  if (items.length === 0) return null;
  return (
    <section className="mb-4 rounded-md border border-warning/40 bg-warning/10 p-3.5 text-xs text-foreground shadow-none">
      <div className="flex items-start gap-2.5">
        <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning-text" />
        <div>
          <h4 className="font-semibold text-foreground">{title}</h4>
          <p className="mt-1 text-muted-foreground">{note}</p>
          <ul className="mt-2 list-disc space-y-0.5 pl-4 text-muted-foreground">
            {items.map((item, idx) => (
              <li key={`${item.employeeId ?? ""}-${item.date ?? ""}-${idx}`}>
                {item.message ?? item.employeeName ?? item.employeeId}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}
