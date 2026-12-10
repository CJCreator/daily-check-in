import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  AlertTriangle,
  Download,
  FileCheck,
  FileText,
  Lock,
  ShieldCheck,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { getMyFnfSettlement } from "@/lib/fnf.functions";
import {
  renderFnfStatementPdf,
  renderNoDuesCertificatePdf,
  renderRelievingLetterPdf,
} from "@/lib/fnf.functions";
import { formatDateIst, formatInr } from "@/lib/format";
import { meQuery, myPayslipsQuery } from "@/lib/data";
import { monthLabel } from "@/lib/month";
import { toastError } from "@/lib/friendly-error";

/**
 * F55: the settled alumnus's `/home`. Replaces the live work cockpit
 * (check-in buttons, attendance grid) with the documents their access
 * window (D9, `fnf_settings.alumni_portal_days`) still entitles them to:
 * the F&F statement, relieving/experience and no-dues certificates, and
 * their published payslips. Nothing here writes attendance or work-session
 * data — there is no "work" surface left to render for this person.
 */
export function AlumniVault() {
  const { data: me } = useQuery(meQuery);
  const fetchMySettlement = useServerFn(getMyFnfSettlement);
  const {
    data: vault,
    isLoading,
    isError,
    refetch,
    isFetching,
  } = useQuery({
    queryKey: ["fnf", "mine"],
    queryFn: () => fetchMySettlement(),
  });
  const { data: payslips = [] } = useQuery(myPayslipsQuery(me?.employee?.id));

  const getFnfPdf = useServerFn(renderFnfStatementPdf);
  const getRelievingPdf = useServerFn(renderRelievingLetterPdf);
  const getNoDuesPdf = useServerFn(renderNoDuesCertificatePdf);
  const [busy, setBusy] = useState<string | null>(null);

  async function download(
    type: "statement" | "relieving" | "no_dues",
    settlementId: string,
  ) {
    setBusy(type);
    try {
      const fn =
        type === "statement"
          ? getFnfPdf
          : type === "relieving"
            ? getRelievingPdf
            : getNoDuesPdf;
      const res = await fn({ data: { settlement_id: settlementId } });
      const link = document.createElement("a");
      link.href = `data:application/pdf;base64,${res.pdfBase64}`;
      link.download = res.filename;
      link.click();
      toast.success("Document downloaded");
    } catch (e) {
      toastError(e, "Could not generate the document.");
    } finally {
      setBusy(null);
    }
  }

  if (isLoading) {
    return (
      <div className="rounded-md border p-6 text-sm text-muted-foreground">
        Loading your documents…
      </div>
    );
  }

  if (isError) {
    return (
      <div
        role="alert"
        className="rounded-md border border-destructive/30 bg-destructive/10 p-8 text-center"
      >
        <AlertTriangle className="mx-auto mb-3 size-8 text-destructive-text" />
        <h2 className="text-sm font-semibold text-foreground">
          We couldn't load your documents
        </h2>
        <p className="mx-auto mt-1 max-w-md text-xs text-muted-foreground">
          This is a loading problem, not a problem with your access. Check your
          connection and try again.
        </p>
        <Button
          size="sm"
          variant="outline"
          className="mt-4"
          loading={isFetching}
          onClick={() => void refetch()}
        >
          Try again
        </Button>
      </div>
    );
  }

  if (vault && !vault.accessExpired && !vault.settlement) {
    return (
      <div className="rounded-md border bg-muted/20 p-8 text-center">
        <FileText className="mx-auto mb-3 size-8 text-muted-foreground" />
        <h2 className="text-sm font-semibold text-foreground">
          Your documents are not ready yet
        </h2>
        <p className="mx-auto mt-1 max-w-md text-xs text-muted-foreground">
          Your final settlement has not been prepared. Contact HR if you need an
          update.
        </p>
      </div>
    );
  }

  if (!vault || vault.accessExpired || !vault.settlement) {
    return (
      <div className="rounded-md border bg-muted/20 p-8 text-center">
        <Lock className="mx-auto mb-3 size-8 text-muted-foreground" />
        <h2 className="text-sm font-semibold text-foreground">
          Access to your documents has ended
        </h2>
        <p className="mx-auto mt-1 max-w-md text-xs text-muted-foreground">
          Your access period for final settlement documents and payslips has
          closed. Contact HR if you need a document reissued.
        </p>
      </div>
    );
  }

  const { settlement } = vault;

  return (
    <div className="space-y-6 pb-12">
      <div className="rounded-md border bg-card p-5">
        <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
          <ShieldCheck className="size-4 text-success-text" />
          Former employee documents
        </div>
        <p className="mt-1 text-xs text-muted-foreground">
          Your final settlement is done. You can download your settlement
          statement, exit certificates and published payslips for a limited time
          after your last working day (
          {formatDateIst(settlement.last_working_day)}).
        </p>

        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
          <div className="rounded-md border bg-muted/20 p-3">
            <div className="text-xs text-muted-foreground">Net settlement</div>
            <div className="text-sm font-bold text-foreground">
              {formatInr(settlement.net_settlement)}
            </div>
          </div>
          <div className="rounded-md border bg-muted/20 p-3">
            <div className="text-xs text-muted-foreground">Gratuity</div>
            <div className="text-sm font-bold text-foreground">
              {formatInr(settlement.gratuity_amount)}
            </div>
          </div>
          <div className="rounded-md border bg-muted/20 p-3">
            <div className="text-xs text-muted-foreground">
              Leave encashment
            </div>
            <div className="text-sm font-bold text-foreground">
              {formatInr(settlement.leave_encashment_amount)}
            </div>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={busy !== null}
            onClick={() => download("statement", settlement.id)}
          >
            <FileText className="mr-1.5 size-3.5" />
            {busy === "statement"
              ? "Generating…"
              : "Final settlement statement"}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={busy !== null}
            onClick={() => download("relieving", settlement.id)}
          >
            <FileCheck className="mr-1.5 size-3.5" />
            {busy === "relieving"
              ? "Generating…"
              : "Relieving and experience letter"}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={busy !== null}
            onClick={() => download("no_dues", settlement.id)}
          >
            <ShieldCheck className="mr-1.5 size-3.5" />
            {busy === "no_dues" ? "Generating…" : "No-dues certificate"}
          </Button>
        </div>

        {/* Synthesized Separation Payslip Card (Ticket 05) */}
        {(payslips.some(
          (p) => p.disbursement_channel === "off_cycle_settlement",
        ) ||
          Number(settlement.prorated_salary_amount) > 0) && (
          <div className="mt-4 rounded-md border border-primary/20 bg-primary/5 p-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <FileText className="size-4 text-primary" />
                <span className="text-xs font-semibold text-foreground">
                  Final month payslip (
                  {monthLabel(settlement.last_working_day.slice(0, 7))})
                </span>
              </div>
              <span className="rounded bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary">
                Paid outside the regular payroll
              </span>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              Salary for your last days, with deductions, worked out as part of
              your final settlement.
            </p>
            <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4 text-xs">
              <div>
                <span className="text-xs text-muted-foreground">Paid days</span>
                <p className="font-semibold text-foreground">
                  {payslips.find(
                    (p) => p.disbursement_channel === "off_cycle_settlement",
                  )?.payable_days ??
                    settlement.prorated_payable_days ??
                    0}{" "}
                  days
                </p>
              </div>
              <div>
                <span className="text-xs text-muted-foreground">
                  Gross pay for the period
                </span>
                <p className="font-semibold text-foreground">
                  {formatInr(
                    payslips.find(
                      (p) => p.disbursement_channel === "off_cycle_settlement",
                    )?.gross_pay ??
                      settlement.prorated_salary_amount ??
                      0,
                  )}
                </p>
              </div>
              <div>
                <span className="text-xs text-muted-foreground">
                  Deductions
                </span>
                <p className="font-semibold text-foreground">
                  {formatInr(
                    (() => {
                      const syn = payslips.find(
                        (p) =>
                          p.disbursement_channel === "off_cycle_settlement",
                      );
                      if (syn) {
                        return (
                          Number(syn.deduction_pf || 0) +
                          Number(syn.deduction_esi || 0) +
                          Number(syn.deduction_pt || 0) +
                          Number(syn.deduction_tds || 0)
                        );
                      }
                      return Number(settlement.settlement_tds || 0);
                    })(),
                  )}
                </p>
              </div>
              <div>
                <span className="text-xs text-muted-foreground">
                  How it was paid
                </span>
                <p className="font-semibold text-primary">Separate payment</p>
              </div>
            </div>
          </div>
        )}
      </div>

      <div className="rounded-md border bg-card p-5">
        <h3 className="text-sm font-semibold text-foreground">Payslips</h3>
        {payslips.length === 0 ? (
          <p className="mt-2 text-xs text-muted-foreground">
            No published payslips found.
          </p>
        ) : (
          <ul className="mt-3 divide-y">
            {payslips.map((p) => {
              const isOffCycle =
                p.disbursement_channel === "off_cycle_settlement";
              return (
                <li
                  key={p.id}
                  className="flex items-center justify-between py-2 text-xs"
                >
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-foreground">
                      {monthLabel(p.period_start.slice(0, 7))}
                    </span>
                    {isOffCycle && (
                      <span className="rounded bg-warning/10 px-1.5 py-0.5 text-xs font-medium text-warning-text">
                        Paid outside the regular payroll
                      </span>
                    )}
                  </div>
                  <span className="text-muted-foreground">
                    {formatInr(p.net_pay)}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
        <p className="mt-3 text-xs text-muted-foreground">
          <Download className="mr-1 inline size-3" />
          Open "Payslips" from the menu to download individual payslips.
        </p>
      </div>
    </div>
  );
}
