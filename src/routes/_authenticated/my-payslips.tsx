import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Download, FileText } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { AppShell } from "@/components/AppShell";
import { Button } from "@/components/ui/button";
import { meQuery, myPayslipsQuery } from "@/lib/data";
import { monthLabel } from "@/lib/month";
import { formatDays } from "@/lib/attendance";
import { formatMoney, type Payslip } from "@/lib/payroll";
import { payslipDownloadUrl } from "@/lib/payroll.functions";

export const Route = createFileRoute("/_authenticated/my-payslips")({
  head: () => ({
    meta: [
      { title: "My Payslips — Attendance Tracker" },
      { name: "description", content: "View and download your published payslips by pay period." },
      { property: "og:title", content: "My Payslips" },
      { property: "og:description", content: "View and download your published payslips." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: MyPayslipsPage,
});

function MyPayslipsPage() {
  const { data: me } = useQuery(meQuery);
  const employeeId = me?.employee?.id;
  const { data: payslips = [], isLoading } = useQuery(myPayslipsQuery(employeeId));
  const getUrl = useServerFn(payslipDownloadUrl);
  const [busy, setBusy] = useState<string | null>(null);

  async function download(payslip: Payslip) {
    setBusy(payslip.id);
    try {
      const { url } = await getUrl({ data: { payslipId: payslip.id } });
      window.open(url, "_blank", "noopener");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not open the payslip.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <AppShell title="My Payslips">
      {isLoading && <p className="text-xs text-muted-foreground">Loading payslips…</p>}
      {!isLoading && payslips.length === 0 && (
        <div className="rounded-md border border-dashed p-8 text-center text-xs text-muted-foreground">
          No published payslips available yet. Your monthly payslips will appear here after payroll
          is published by HR.
        </div>
      )}

      {payslips.length > 0 && (
        <div className="overflow-hidden rounded-md border bg-card text-card-foreground">
          <table className="w-full text-xs">
            <thead className="bg-muted/60">
              <tr>
                <th className="px-3.5 py-2.5 text-left font-medium text-foreground">Month</th>
                <th className="px-3.5 py-2.5 text-left font-medium text-foreground">Period</th>
                <th className="px-3.5 py-2.5 text-right font-medium text-foreground">
                  Payable Days
                </th>
                <th className="px-3.5 py-2.5 text-right font-medium text-foreground">Gross Pay</th>
                <th className="px-3.5 py-2.5 text-right font-medium text-foreground">Deductions</th>
                <th className="px-3.5 py-2.5 text-right font-medium text-foreground">Net Pay</th>
                <th className="px-3.5 py-2.5 text-right font-medium text-foreground">Document</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {payslips.map((payslip) => (
                <tr key={payslip.id} className="hover:bg-muted/30 transition-colors">
                  <td className="px-3.5 py-3 font-semibold text-foreground">
                    {monthLabel(payslip.period_start.slice(0, 7))}
                  </td>
                  <td className="px-3.5 py-3 text-xs text-muted-foreground tabular-nums">
                    {payslip.period_start} to {payslip.period_end}
                  </td>
                  <td className="px-3.5 py-3 text-right text-xs tabular-nums text-foreground">
                    {formatDays(Number(payslip.payable_days))}
                  </td>
                  <td className="px-3.5 py-3 text-right text-xs tabular-nums text-muted-foreground">
                    {formatMoney(payslip.gross_pay)}
                  </td>
                  <td className="px-3.5 py-3 text-right text-xs tabular-nums text-muted-foreground">
                    {formatMoney(payslip.deductions)}
                  </td>
                  <td className="px-3.5 py-3 text-right text-sm font-semibold tabular-nums text-foreground">
                    {formatMoney(payslip.net_pay)}
                  </td>
                  <td className="px-3.5 py-3 text-right">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy === payslip.id}
                      onClick={() => download(payslip)}
                      className="h-7 text-xs gap-1"
                    >
                      <Download className="size-3" />
                      {busy === payslip.id ? "Opening…" : "Download PDF"}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <p className="mt-3 text-[11px] text-muted-foreground flex items-center gap-1.5">
        <FileText className="size-3.5" />
        Compensation adjustments (hikes, bonuses, statutory withholdings) are administered during
        monthly payroll runs. Final statutory deductions are itemized in your PDF download.
      </p>
    </AppShell>
  );
}
