import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";

import { QueryState } from "@/components/QueryState";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { getHrReportsFn } from "@/lib/hr-reports.functions";
import {
  HR_REPORT_IDS,
  HR_REPORT_LABELS,
  bundleTable,
  type HrReportId,
  type HrReportsBundle,
} from "@/lib/hr-reports";
import { currentMonthKey } from "@/lib/month";
import { ReportTableView } from "./ReportTableView";

const EMPTY_TEXT: Record<HrReportId, string> = {
  headcount: "No employees were on the books at the end of this month.",
  movement: "Nobody joined or left in this month.",
  attrition: "No attrition figures for this month.",
  leave: "No leave taken or balances for this month.",
  attendance: "No attendance exceptions for this month.",
};

export function HrReportsView() {
  const [month, setMonth] = useState(currentMonthKey());
  const [active, setActive] = useState<HrReportId>("headcount");
  const fetchReports = useServerFn(getHrReportsFn);
  const query = useQuery({
    queryKey: ["hr-reports", month],
    queryFn: () => fetchReports({ data: { month } }),
    enabled: /^\d{4}-\d{2}$/.test(month),
  });

  return (
    <div className="space-y-6">
      <div className="flex max-w-xs flex-col gap-2">
        <Label htmlFor="hr-reports-month">Month</Label>
        <Input
          id="hr-reports-month"
          type="month"
          value={month}
          onChange={(e) => e.target.value && setMonth(e.target.value)}
        />
      </div>
      <QueryState<HrReportsBundle>
        query={query}
        loadingMessage="Loading reports"
      >
        {(bundle) => (
          <Tabs
            value={active}
            onValueChange={(v) => setActive(v as HrReportId)}
            className="space-y-4"
          >
            <TabsList className="h-auto flex-wrap">
              {HR_REPORT_IDS.map((id) => (
                <TabsTrigger key={id} value={id}>
                  {HR_REPORT_LABELS[id]}
                </TabsTrigger>
              ))}
            </TabsList>
            {HR_REPORT_IDS.map((id) => (
              <TabsContent key={id} value={id}>
                <ReportTableView
                  table={bundleTable(bundle, id)}
                  filename={`hr-${id}-${bundle.month}.csv`}
                  emptyText={EMPTY_TEXT[id]}
                />
              </TabsContent>
            ))}
          </Tabs>
        )}
      </QueryState>
    </div>
  );
}
