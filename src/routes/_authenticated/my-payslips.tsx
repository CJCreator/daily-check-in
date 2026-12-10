import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { isArchivedStatus } from "@/lib/fnf";
import { useServerFn } from "@tanstack/react-start";
import { ArrowDownToLine, Download, Landmark, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { AppShell } from "@/components/AppShell";
import { Button } from "@/components/ui/button";
import { QueryState } from "@/components/QueryState";
import { DataTableFrame } from "@/components/ui/data-table-frame";
import {
  ListCard,
  ListCardRow,
  ResponsiveList,
} from "@/components/ui/responsive-list";
import { formatDateIst, formatInr, plural } from "@/lib/format";
import { toastError } from "@/lib/friendly-error";
import { meQuery, myPayslipsQuery } from "@/lib/data";
import { monthLabel } from "@/lib/month";
import { formatDays } from "@/lib/attendance";
import { payslipSettlementLines, type Payslip } from "@/lib/payroll";
import { payslipDownloadUrl } from "@/lib/payroll.functions";
import { Form16Button } from "@/features/tax/components/Form16Button";
import { financialYearOf } from "@/lib/tax-declarations";

export const Route = createFileRoute("/_authenticated/my-payslips")({
  head: () => ({
    meta: [
      { title: "My Payslips — CheckInDaily" },
      {
        name: "description",
        content: "View and download your published payslips by pay period.",
      },
      { property: "og:title", content: "My Payslips" },
      {
        property: "og:description",
        content: "View and download your published payslips.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: MyPayslipsPage,
});

function MyPayslipsPage() {
  const { data: me } = useQuery(meQuery);
  const employeeId = me?.employee?.id;
  const isSettled = isArchivedStatus(me?.employee?.offboarding_status);
  const payslipsQuery = useQuery(myPayslipsQuery(employeeId));
  const payslips = payslipsQuery.data ?? [];
  const getUrl = useServerFn(payslipDownloadUrl);
  const [busy, setBusy] = useState<string | null>(null);

  const latest = payslips[0] ?? null;
  const form16Years = [
    ...new Set(payslips.map((p) => financialYearOf(p.period_end))),
  ]
    .sort()
    .reverse();
  const totalNet = payslips.reduce((sum, p) => sum + (p.net_pay || 0), 0);
  const avgDays =
    payslips.length > 0
      ? (
          payslips.reduce((sum, p) => sum + (Number(p.payable_days) || 0), 0) /
          payslips.length
        ).toFixed(1)
      : "0";

  async function download(payslip: Payslip) {
    setBusy(payslip.id);
    try {
      const { url } = await getUrl({ data: { payslipId: payslip.id } });
      const a = document.createElement("a");
      a.href = url;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      document.body.appendChild(a);
      a.click();
      a.remove();
      toast.success(
        `Opening payslip for ${monthLabel(payslip.period_start.slice(0, 7))}`,
      );
    } catch (e) {
      toastError(e, "Could not open the payslip.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <AppShell title="My Payslips">
      <div className="space-y-4">
        {/* Cockpit Operational Banner */}
        <div className="flex items-center justify-between rounded-md border border-border/70 bg-card px-4 py-2.5 text-xs text-muted-foreground shadow-xs">
          <div className="flex items-center gap-2">
            <Landmark className="size-3.5 text-primary" />
            <span className="font-semibold text-foreground">
              {isSettled ? "Payslips from your time here" : "Your payslips"}
            </span>
            <span>• Currency: INR (₹)</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-medium text-muted-foreground">
              {latest
                ? `Latest payslip: ${monthLabel(latest.period_start.slice(0, 7))}`
                : "No payslips yet"}
            </span>
          </div>
        </div>

        <QueryState
          query={payslipsQuery}
          empty={{
            heading: "No published payslips available yet.",
            subtext:
              "Your payslips will appear here once HR finalizes and publishes the monthly payroll run.",
          }}
        >
          {() => (
            <>
              {/* Cockpit Financial Highlights */}
              {payslips.length > 0 && (
                <div className="grid gap-4 sm:grid-cols-3">
                  {/* Latest Paycard */}
                  <div className="rounded-md border border-primary/20 bg-card p-4 shadow-xs flex flex-col justify-between space-y-2 sm:col-span-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                        Latest net pay
                      </span>
                      <span className="rounded bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary">
                        {latest
                          ? monthLabel(latest.period_start.slice(0, 7))
                          : "—"}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <div>
                        <div className="text-2xl font-black tracking-tight tabular-nums text-foreground">
                          {latest
                            ? formatInr(latest.net_pay, { decimals: "auto" })
                            : "—"}
                        </div>
                        <div className="text-xs text-muted-foreground mt-0.5">
                          {latest
                            ? `${formatDays(Number(latest.payable_days))} payable days credited`
                            : ""}
                        </div>
                      </div>
                      {latest && (
                        <Button
                          size="sm"
                          disabled={busy === latest.id}
                          onClick={() => download(latest)}
                          className="gap-1.5 text-xs"
                        >
                          <ArrowDownToLine className="size-3.5" />
                          Download PDF
                        </Button>
                      )}
                    </div>
                  </div>

                  {/* Financial Totals */}
                  <div className="rounded-md border bg-card p-4 shadow-xs flex flex-col justify-between space-y-2">
                    <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                      Total net pay
                    </span>
                    <div>
                      <div className="text-xl font-bold tracking-tight tabular-nums text-foreground">
                        {formatInr(totalNet, { decimals: "auto" })}
                      </div>
                      <div className="text-xs text-muted-foreground mt-0.5">
                        Across {plural(payslips.length, "published month")}
                      </div>
                    </div>
                    <div className="text-xs text-muted-foreground pt-1 border-t border-border/60 flex items-center justify-between">
                      <span>Average payable days:</span>
                      <span className="font-semibold text-foreground">
                        {avgDays} days / mo
                      </span>
                    </div>
                  </div>
                </div>
              )}

              {/* Itemized Payslips Table */}
              {payslips.length > 0 && (
                <ResponsiveList
                  cards={payslips.map((payslip) => (
                    <ListCard key={payslip.id}>
                      <div className="mb-2 flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-foreground">
                          {monthLabel(payslip.period_start.slice(0, 7))}
                        </span>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busy === payslip.id}
                          onClick={() => download(payslip)}
                          className="min-h-[44px] gap-1 text-xs"
                        >
                          <Download className="size-3" />
                          {busy === payslip.id ? "Opening…" : "PDF"}
                        </Button>
                      </div>
                      <div className="space-y-1">
                        <ListCardRow label="Period">
                          {formatDateIst(payslip.period_start)} to{" "}
                          {formatDateIst(payslip.period_end)}
                        </ListCardRow>
                        <ListCardRow label="Payable days">
                          {formatDays(Number(payslip.payable_days))}
                        </ListCardRow>
                        <ListCardRow label="Gross">
                          {formatInr(payslip.gross_pay, { decimals: "auto" })}
                        </ListCardRow>
                        {(() => {
                          const s = payslipSettlementLines(payslip);
                          return (
                            <>
                              {s.leaveEncashment > 0 && (
                                <ListCardRow label="Leave encashment">
                                  {formatInr(s.leaveEncashment, {
                                    decimals: "auto",
                                  })}
                                </ListCardRow>
                              )}
                              {s.gratuity > 0 && (
                                <ListCardRow label="Gratuity">
                                  {formatInr(s.gratuity, { decimals: "auto" })}
                                </ListCardRow>
                              )}
                            </>
                          );
                        })()}
                        <ListCardRow label="Deductions">
                          {formatInr(payslip.deductions, { decimals: "auto" })}
                        </ListCardRow>
                        {(() => {
                          const s = payslipSettlementLines(payslip);
                          return (
                            <>
                              {s.noticeRecovery > 0 && (
                                <ListCardRow label="Notice recovery">
                                  {formatInr(s.noticeRecovery, {
                                    decimals: "auto",
                                  })}
                                </ListCardRow>
                              )}
                              {s.assetRecovery > 0 && (
                                <ListCardRow label="Asset recovery">
                                  {formatInr(s.assetRecovery, {
                                    decimals: "auto",
                                  })}
                                </ListCardRow>
                              )}
                            </>
                          );
                        })()}
                        <ListCardRow label="Net pay">
                          <span className="font-bold">
                            {formatInr(payslip.net_pay, { decimals: "auto" })}
                          </span>
                        </ListCardRow>
                      </div>
                    </ListCard>
                  ))}
                  table={
                    <DataTableFrame className="rounded-md border bg-card text-card-foreground shadow-xs">
                      <div className="px-4 py-3 border-b border-border/80 flex items-center justify-between">
                        <span className="text-xs font-bold uppercase tracking-wider text-foreground">
                          Published payslips
                        </span>
                        <span className="text-xs text-muted-foreground">
                          {plural(payslips.length, "payslip")}
                        </span>
                      </div>

                      <table className="w-full text-xs">
                        <thead className="bg-muted/50">
                          <tr>
                            <th className="px-4 py-2.5 text-left font-medium text-foreground">
                              Month
                            </th>
                            <th className="px-4 py-2.5 text-left font-medium text-foreground">
                              Period
                            </th>
                            <th className="px-4 py-2.5 text-right font-medium text-foreground">
                              Payable
                            </th>
                            <th className="px-4 py-2.5 text-right font-medium text-foreground">
                              Gross
                            </th>
                            <th className="px-4 py-2.5 text-right font-medium text-foreground">
                              Deductions
                            </th>
                            <th className="px-4 py-2.5 text-right font-medium text-foreground">
                              Net pay
                            </th>
                            <th className="px-4 py-2.5 text-right font-medium text-foreground">
                              Action
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border/60">
                          {payslips.map((payslip) => (
                            <tr
                              key={payslip.id}
                              className="hover:bg-muted/30 transition-colors"
                            >
                              <td className="px-4 py-3 font-semibold text-foreground">
                                {monthLabel(payslip.period_start.slice(0, 7))}
                              </td>
                              <td className="px-4 py-3 text-xs text-muted-foreground tabular-nums">
                                {formatDateIst(payslip.period_start)} to{" "}
                                {formatDateIst(payslip.period_end)}
                              </td>
                              <td className="px-4 py-3 text-right text-xs tabular-nums text-foreground">
                                {formatDays(Number(payslip.payable_days))}
                              </td>
                              <td className="px-4 py-3 text-right text-xs tabular-nums text-muted-foreground">
                                {formatInr(payslip.gross_pay)}
                                {(() => {
                                  const s = payslipSettlementLines(payslip);
                                  return (
                                    <>
                                      {s.leaveEncashment > 0 && (
                                        <div className="text-xs">
                                          + Leave encashment{" "}
                                          {formatInr(s.leaveEncashment)}
                                        </div>
                                      )}
                                      {s.gratuity > 0 && (
                                        <div className="text-xs">
                                          + Gratuity {formatInr(s.gratuity)}
                                        </div>
                                      )}
                                    </>
                                  );
                                })()}
                              </td>
                              <td className="px-4 py-3 text-right text-xs tabular-nums text-muted-foreground">
                                {formatInr(payslip.deductions)}
                                {(() => {
                                  const s = payslipSettlementLines(payslip);
                                  return (
                                    <>
                                      {s.noticeRecovery > 0 && (
                                        <div className="text-xs">
                                          incl. Notice recovery{" "}
                                          {formatInr(s.noticeRecovery)}
                                        </div>
                                      )}
                                      {s.assetRecovery > 0 && (
                                        <div className="text-xs">
                                          incl. Asset recovery{" "}
                                          {formatInr(s.assetRecovery)}
                                        </div>
                                      )}
                                    </>
                                  );
                                })()}
                              </td>
                              <td className="px-4 py-3 text-right text-sm font-bold tabular-nums text-foreground">
                                {formatInr(payslip.net_pay)}
                              </td>
                              <td className="px-4 py-3 text-right">
                                <Button
                                  size="sm"
                                  variant="outline"
                                  disabled={busy === payslip.id}
                                  onClick={() => download(payslip)}
                                  className="h-7 text-xs gap-1 cursor-pointer"
                                >
                                  <Download className="size-3" />
                                  {busy === payslip.id ? "Opening…" : "PDF"}
                                </Button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </DataTableFrame>
                  }
                />
              )}
            </>
          )}
        </QueryState>

        {form16Years.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 rounded-md border bg-card p-3 text-xs">
            <span className="font-semibold text-foreground">Form 16</span>
            {form16Years.map((fy) => (
              <Form16Button key={fy} financialYear={fy} />
            ))}
            <span className="text-muted-foreground">
              TDS is worked out from{" "}
              <Link
                to="/tax-declaration"
                className="font-medium text-primary underline-offset-2 hover:underline"
              >
                your tax declaration
              </Link>
              .
            </span>
          </div>
        )}

        <div className="rounded-md bg-muted/40 p-3 text-xs text-muted-foreground flex items-center gap-2">
          <ShieldCheck className="size-4 text-success-text shrink-0" />
          <span>
            Deductions follow your company's salary rules. PF is Provident Fund
            (retirement savings), ESI is Employee State Insurance (health cover)
            and PT is Professional Tax (a state tax on salary).
          </span>
        </div>
      </div>
    </AppShell>
  );
}
