import { Download, Search } from "lucide-react";

import { StatusChip } from "@/components/StatusChip";
import { Button } from "@/components/ui/button";
import { DataTableFrame } from "@/components/ui/data-table-frame";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { formatDayShortIst } from "@/lib/format";
import { cn } from "@/lib/utils";
import { isArchivedStatus, isFinalDuesOverdue } from "@/lib/fnf";
import { getTodayInIst } from "@/lib/timezone";

import { formatMoney } from "./format";
import type { OffboardingState } from "./types";

export function OffboardingPipeline({ o }: { o: OffboardingState }) {
  const {
    employees,
    activeTab,
    setActiveTab,
    searchQuery,
    setSearchQuery,
    noticeCount,
    clearanceCount,
    draftCount,
    settledCount,
    filteredEmployees,
    teamName,
    openClearanceInspector,
    openSettlementInspector,
    downloadPdf,
  } = o;
  return (
    <>
      {/* Filter and Search Bar */}
      <Tabs
        value={activeTab}
        onValueChange={setActiveTab}
        className="w-full space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="w-full overflow-x-auto pb-1 sm:w-auto sm:pb-0">
            <TabsList className="bg-muted/60 inline-flex w-max">
              <TabsTrigger value="all" className="text-xs">
                All ({employees.length})
              </TabsTrigger>
              <TabsTrigger value="notice" className="text-xs">
                Notice period ({noticeCount})
              </TabsTrigger>
              <TabsTrigger value="clearance" className="text-xs">
                Clearance ({clearanceCount})
              </TabsTrigger>
              <TabsTrigger value="draft" className="text-xs">
                Drafts ({draftCount})
              </TabsTrigger>
              <TabsTrigger value="settled" className="text-xs">
                Settled ({settledCount})
              </TabsTrigger>
            </TabsList>
          </div>

          <div className="relative w-full sm:w-64">
            <Search
              aria-hidden="true"
              className="absolute left-2.5 top-2.5 size-3.5 text-muted-foreground"
            />
            <Input
              type="search"
              placeholder="Search departing employee"
              aria-label="Search departing employees"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pl-8 text-xs h-9"
            />
          </div>
        </div>

        {(["all", "notice", "clearance", "draft", "settled"] as const).map(
          (tabKey) => (
            <TabsContent
              key={tabKey}
              value={tabKey}
              forceMount
              className={cn("mt-0", activeTab !== tabKey && "hidden")}
            >
              {activeTab === tabKey && (
                <DataTableFrame className="rounded-md border bg-card text-card-foreground">
                  <table className="w-full text-sm">
                    <thead className="bg-muted/60 text-xs">
                      <tr>
                        <th className="px-3 py-2 text-left font-medium">
                          Employee
                        </th>
                        <th className="px-3 py-2 text-left font-medium">
                          Stage
                        </th>
                        <th className="px-3 py-2 text-left font-medium">
                          Resignation and last working day
                        </th>
                        <th className="px-3 py-2 text-right font-medium">
                          Net settlement
                        </th>
                        <th className="px-3 py-2 text-right font-medium">
                          Actions
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredEmployees.length === 0 ? (
                        <tr>
                          <td
                            colSpan={5}
                            className="p-8 text-center text-xs text-muted-foreground"
                          >
                            No employees in this stage.
                          </td>
                        </tr>
                      ) : (
                        filteredEmployees.map((e) => {
                          // final_dues_deadline arrives with migration 0128 (not in the generated types yet).
                          const s = e.settlement as
                            | (NonNullable<typeof e.settlement> & {
                                final_dues_deadline?: string | null;
                              })
                            | null;
                          const isSettled = isArchivedStatus(
                            e.offboarding_status,
                          );
                          const clearanceBlocked =
                            !!s &&
                            (!s.net_settlement ||
                              e.offboarding_status === "notice_period");
                          return (
                            <tr
                              key={e.id}
                              className="border-t hover:bg-muted/30 transition-colors"
                            >
                              <td className="px-3 py-2.5">
                                <div className="font-medium text-foreground">
                                  {e.name}
                                </div>
                                <div className="text-xs text-muted-foreground">
                                  {e.employee_code
                                    ? `${e.employee_code} • `
                                    : ""}
                                  {teamName(e.team_id)}
                                </div>
                              </td>
                              <td className="px-3 py-2.5">
                                {e.offboarding_status === "notice_period" && (
                                  <StatusChip
                                    tone="warning"
                                    label="Notice period"
                                  />
                                )}
                                {e.offboarding_status ===
                                  "clearance_pending" && (
                                  <StatusChip
                                    tone="info"
                                    label="Clearance pending"
                                  />
                                )}
                                {e.offboarding_status ===
                                  "settlement_drafted" && (
                                  <StatusChip
                                    tone="neutral"
                                    label="Settlement draft"
                                  />
                                )}
                                {isSettled && (
                                  <StatusChip
                                    tone="success"
                                    label="Settled and archived"
                                  />
                                )}
                              </td>
                              <td className="px-3 py-2.5 text-xs">
                                <div>
                                  <strong>Last working day:</strong>{" "}
                                  {formatDayShortIst(
                                    e.last_working_day || e.exit_date,
                                  ) || "Not set"}
                                </div>
                                <div className="text-muted-foreground">
                                  Resigned:{" "}
                                  {formatDayShortIst(e.resignation_date) || "—"}
                                </div>
                                {s?.final_dues_deadline &&
                                  s.status !== "settled" && (
                                    <div
                                      className={
                                        isFinalDuesOverdue(
                                          s.final_dues_deadline,
                                          getTodayInIst(),
                                          s.status,
                                        )
                                          ? "text-destructive-text font-semibold"
                                          : "text-muted-foreground"
                                      }
                                    >
                                      Pay by{" "}
                                      {formatDayShortIst(s.final_dues_deadline)}
                                      {isFinalDuesOverdue(
                                        s.final_dues_deadline,
                                        getTodayInIst(),
                                        s.status,
                                      ) && " (overdue)"}
                                    </div>
                                  )}
                              </td>
                              <td className="px-3 py-2.5 text-right tabular-nums text-xs">
                                {s ? (
                                  Number(s.recovery_demand_amount) > 0 ? (
                                    <span className="text-destructive-text font-semibold">
                                      Due:{" "}
                                      {formatMoney(
                                        Number(s.recovery_demand_amount),
                                      )}
                                    </span>
                                  ) : (
                                    <span className="text-success-text font-semibold">
                                      {formatMoney(Number(s.net_settlement))}
                                    </span>
                                  )
                                ) : (
                                  <span className="text-muted-foreground">
                                    —
                                  </span>
                                )}
                              </td>
                              <td className="px-3 py-2.5 text-right">
                                <div className="flex justify-end gap-1.5">
                                  {s && (
                                    <Button
                                      variant="outline"
                                      size="sm"
                                      aria-describedby={
                                        clearanceBlocked
                                          ? `clearance-why-${e.id}`
                                          : undefined
                                      }
                                      disabled={clearanceBlocked}
                                      title={
                                        s.net_settlement &&
                                        e.offboarding_status !== "notice_period"
                                          ? "Departmental clearance"
                                          : "Prepare the final settlement first"
                                      }
                                      onClick={() =>
                                        openClearanceInspector(s.id, e.name)
                                      }
                                    >
                                      Clearance
                                    </Button>
                                  )}
                                  {s && (
                                    <Button
                                      variant="outline"
                                      size="sm"
                                      onClick={() =>
                                        openSettlementInspector(s.id, e.name)
                                      }
                                    >
                                      {isSettled
                                        ? "View settlement"
                                        : "Prepare settlement"}
                                    </Button>
                                  )}
                                  {isSettled && s && (
                                    <Button
                                      variant="ghost"
                                      size="icon-sm"
                                      title="Download separation pack"
                                      aria-label={`Download separation pack for ${e.name}`}
                                      onClick={() =>
                                        downloadPdf("statement", s.id)
                                      }
                                    >
                                      <Download
                                        className="size-4"
                                        aria-hidden="true"
                                      />
                                    </Button>
                                  )}
                                </div>
                                {clearanceBlocked && (
                                  <p
                                    id={`clearance-why-${e.id}`}
                                    className="mt-1 text-xs text-muted-foreground"
                                  >
                                    {e.offboarding_status === "notice_period"
                                      ? "Clearance opens after the last working day."
                                      : "Prepare the final settlement first."}
                                  </p>
                                )}
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </DataTableFrame>
              )}
            </TabsContent>
          ),
        )}
      </Tabs>
    </>
  );
}
