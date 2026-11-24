import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Download, FileCheck, FileText, Lock, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { getMyFnfSettlement } from "@/lib/fnf.functions";
import {
  renderFnfStatementPdf,
  renderNoDuesCertificatePdf,
  renderRelievingLetterPdf,
} from "@/lib/fnf.functions";
import { formatMoney } from "@/lib/payroll";
import { meQuery, myPayslipsQuery } from "@/lib/data";
import { monthLabel } from "@/lib/month";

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
  const { data: vault, isLoading } = useQuery({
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
      toast.error(
        e instanceof Error ? e.message : "Could not generate the document.",
      );
    } finally {
      setBusy(null);
    }
  }

  if (isLoading) {
    return (
      <div className="rounded-md border p-6 text-sm text-muted-foreground">
        Loading your Alumni Vault…
      </div>
    );
  }

  if (!vault || vault.accessExpired || !vault.settlement) {
    return (
      <div className="rounded-md border bg-muted/20 p-8 text-center">
        <Lock className="mx-auto mb-3 size-8 text-muted-foreground" />
        <h2 className="text-sm font-semibold text-foreground">
          Alumni Vault access has expired
        </h2>
        <p className="mx-auto mt-1 max-w-md text-xs text-muted-foreground">
          Your access window for settlement documents and payslips has closed.
          Contact HR if you need a document reissued.
        </p>
      </div>
    );
  }

  const { settlement } = vault;

  return (
    <div className="space-y-6 pb-12">
      <div className="rounded-md border bg-card p-5">
        <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
          <ShieldCheck className="size-4 text-emerald-800" />
          Alumni Vault
        </div>
        <p className="mt-1 text-xs text-muted-foreground">
          Your separation is settled. This vault holds your settlement
          statement, exit certificates and published payslips for a limited
          window after your last working day ({settlement.last_working_day}).
        </p>

        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
          <div className="rounded-md border bg-muted/20 p-3">
            <div className="text-[11px] text-muted-foreground">
              Net Settlement
            </div>
            <div className="text-sm font-bold text-foreground">
              {formatMoney(settlement.net_settlement)}
            </div>
          </div>
          <div className="rounded-md border bg-muted/20 p-3">
            <div className="text-[11px] text-muted-foreground">Gratuity</div>
            <div className="text-sm font-bold text-foreground">
              {formatMoney(settlement.gratuity_amount)}
            </div>
          </div>
          <div className="rounded-md border bg-muted/20 p-3">
            <div className="text-[11px] text-muted-foreground">
              Leave Encashment
            </div>
            <div className="text-sm font-bold text-foreground">
              {formatMoney(settlement.leave_encashment_amount)}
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
            {busy === "statement" ? "Generating…" : "F&F Statement"}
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
              : "Relieving & Experience Letter"}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={busy !== null}
            onClick={() => download("no_dues", settlement.id)}
          >
            <ShieldCheck className="mr-1.5 size-3.5" />
            {busy === "no_dues" ? "Generating…" : "No-Dues Certificate"}
          </Button>
        </div>

        {/* Synthesized Separation Payslip Card (Ticket 05) */}
        {(payslips.some(
          (p) => (p as any).disbursement_channel === "off_cycle_settlement",
        ) ||
          Number(settlement.prorated_salary_amount) > 0) && (
          <div className="mt-4 rounded-md border border-primary/20 bg-primary/5 p-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <FileText className="size-4 text-primary" />
                <span className="text-xs font-semibold text-foreground">
                  Exit Month Separation Payslip (
                  {monthLabel(settlement.last_working_day.slice(0, 7))})
                </span>
              </div>
              <span className="rounded bg-primary/10 px-2 py-0.5 text-[10px] font-semibold text-primary">
                Off-Cycle Settlement
              </span>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              Prorated salary and statutory withholdings synthesized for the
              final separation settlement.
            </p>
            <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4 text-xs">
              <div>
                <span className="text-[11px] text-muted-foreground">
                  Payable Days
                </span>
                <p className="font-semibold text-foreground">
                  {payslips.find(
                    (p) =>
                      (p as any).disbursement_channel ===
                      "off_cycle_settlement",
                  )?.payable_days ??
                    settlement.prorated_payable_days ??
                    0}{" "}
                  days
                </p>
              </div>
              <div>
                <span className="text-[11px] text-muted-foreground">
                  Prorated Gross Pay
                </span>
                <p className="font-semibold text-foreground">
                  {formatMoney(
                    payslips.find(
                      (p) =>
                        (p as any).disbursement_channel ===
                        "off_cycle_settlement",
                    )?.gross_pay ??
                      settlement.prorated_salary_amount ??
                      0,
                  )}
                </p>
              </div>
              <div>
                <span className="text-[11px] text-muted-foreground">
                  Statutory Deductions
                </span>
                <p className="font-semibold text-foreground">
                  {formatMoney(
                    (() => {
                      const syn = payslips.find(
                        (p) =>
                          (p as any).disbursement_channel ===
                          "off_cycle_settlement",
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
                <span className="text-[11px] text-muted-foreground">
                  Disbursement Channel
                </span>
                <p className="font-semibold text-primary">Off-Cycle Voucher</p>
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
                (p as any).disbursement_channel === "off_cycle_settlement";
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
                      <span className="rounded bg-amber-100 dark:bg-amber-900/30 px-1.5 py-0.5 text-[10px] font-medium text-amber-800 dark:text-amber-300">
                        Off-Cycle Settlement
                      </span>
                    )}
                  </div>
                  <span className="text-muted-foreground">
                    {formatMoney(p.net_pay)}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
        <p className="mt-3 text-[11px] text-muted-foreground">
          <Download className="mr-1 inline size-3" />
          Open "My Payslips" from the menu to download individual payslip PDFs.
        </p>
      </div>
    </div>
  );
}
