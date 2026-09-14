import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Download } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { AppShell } from "@/components/AppShell";
import { Button } from "@/components/ui/button";
import { meQuery, myPayslipsQuery } from "@/lib/data";
import { monthLabel } from "@/lib/month";
import { formatDays } from "@/lib/attendance";
import { formatMoney, PAYSLIP_DAY_COLUMNS, type Payslip } from "@/lib/payroll";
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
      {isLoading && <p className="text-sm text-muted-foreground">Loading…</p>}
      {!isLoading && payslips.length === 0 && (
        <p className="text-sm text-muted-foreground">
          No payslips yet. They appear here once a pay period is published.
        </p>
      )}

      <div className="space-y-4">
        {payslips.map((payslip) => (
          <section key={payslip.id} className="rounded-lg border bg-card">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
              <div>
                <div className="text-sm font-semibold">{monthLabel(payslip.period_start.slice(0, 7))}</div>
                <div className="text-xs text-muted-foreground">
                  {payslip.period_start} – {payslip.period_end}
                </div>
              </div>
              <Button size="sm" variant="outline" disabled={busy === payslip.id} onClick={() => download(payslip)}>
                <Download className="mr-1.5 size-4" /> PDF
              </Button>
            </div>

            <div className="grid gap-x-6 gap-y-1 px-4 py-3 text-sm sm:grid-cols-3">
              {PAYSLIP_DAY_COLUMNS.map((column) => (
                <div key={column.key} className="flex justify-between border-b border-dashed py-1">
                  <span className="text-muted-foreground">{column.label}</span>
                  <span className="tabular-nums">{formatDays(Number(payslip[column.key]))}</span>
                </div>
              ))}
            </div>

            <div className="grid gap-x-6 gap-y-1 border-t px-4 py-3 text-sm sm:grid-cols-3">
              <div className="flex justify-between py-1">
                <span className="text-muted-foreground">Gross pay</span>
                <span className="tabular-nums">{formatMoney(payslip.gross_pay)}</span>
              </div>
              <div className="flex justify-between py-1">
                <span className="text-muted-foreground">Deductions</span>
                <span className="tabular-nums">{formatMoney(payslip.deductions)}</span>
              </div>
              <div className="flex justify-between py-1 font-semibold">
                <span>Net pay</span>
                <span className="tabular-nums">{formatMoney(payslip.net_pay)}</span>
              </div>
            </div>
          </section>
        ))}
      </div>
    </AppShell>
  );
}
