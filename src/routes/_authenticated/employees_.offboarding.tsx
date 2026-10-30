import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  AlertCircle,
  ArrowRight,
  Building2,
  Calendar,
  CheckCircle2,
  Clock,
  Download,
  FileCheck,
  FileText,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  UserCheck,
  UserX,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import { AppShell } from "@/components/AppShell";
import { Button } from "@/components/ui/button";
import { DataTableFrame } from "@/components/ui/data-table-frame";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import { employeesQuery, isHrAdmin, meQuery, teamsQuery } from "@/lib/data";
import { addDaysIso, getTodayInIst } from "@/lib/timezone";
import {
  calculateFnfDraft,
  finalizeAndSettleFnf,
  getFnfSettings,
  initiateOffboarding,
  listOffboardingEmployees,
  renderFnfStatementPdf,
  renderNoDuesCertificatePdf,
  renderRelievingLetterPdf,
  saveFnfDraft,
  updateClearanceCheckpoint,
} from "@/lib/fnf.functions";
import {
  isArchivedStatus,
  type ClearanceStatus,
  type FnfClearance,
} from "@/lib/fnf";

export const Route = createFileRoute("/_authenticated/employees_/offboarding")({
  head: () => ({
    meta: [
      { title: "Employee Offboarding & F&F — Attendance Tracker" },
      {
        name: "description",
        content:
          "Manage employee departures, departmental clearances, and full & final settlement execution.",
      },
      { property: "og:title", content: "Employee Offboarding & F&F" },
      {
        property: "og:description",
        content: "End-to-end offboarding and separation settlement pipeline.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: OffboardingPage,
});

function formatMoney(amount: number): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(amount);
}

function OffboardingPage() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { data: me } = useQuery(meQuery);
  const isHr = isHrAdmin(me?.roles ?? []);
  const { data: teams = [] } = useQuery(teamsQuery);

  // F54: only HR/Admin may reach the offboarding & F&F pipeline. A manager
  // can land here via a stale link (the People section is reachable to
  // them for team management) — redirect instead of showing a dead page.
  useEffect(() => {
    if (me && !isHr) {
      navigate({ to: "/home", replace: true });
    }
  }, [me, isHr, navigate]);

  // Server functions
  const fetchOffboarding = useServerFn(listOffboardingEmployees);
  const fetchSettings = useServerFn(getFnfSettings);
  const startOffboarding = useServerFn(initiateOffboarding);
  const computeDraft = useServerFn(calculateFnfDraft);
  const persistDraft = useServerFn(saveFnfDraft);
  const lockSettlement = useServerFn(finalizeAndSettleFnf);
  const editClearance = useServerFn(updateClearanceCheckpoint);
  const getFnfPdf = useServerFn(renderFnfStatementPdf);
  const getRelievingPdf = useServerFn(renderRelievingLetterPdf);
  const getNoDuesPdf = useServerFn(renderNoDuesCertificatePdf);

  // Queries
  const { data: employees = [], isLoading } = useQuery({
    queryKey: ["offboarding-employees"],
    queryFn: () => fetchOffboarding(),
  });

  const { data: fnfSettings } = useQuery({
    queryKey: ["fnf-settings"],
    queryFn: () => fetchSettings(),
  });

  const { data: allEmployees = [] } = useQuery(employeesQuery);
  const [pickerSearch, setPickerSearch] = useState("");

  const teamNameById = useMemo(
    () => new Map(teams.map((t) => [t.id, t.name])),
    [teams],
  );

  const candidateEmployees = useMemo(() => {
    const settledEmpIds = new Set(
      employees
        .filter((e) => isArchivedStatus(e.offboarding_status))
        .map((e) => e.id),
    );
    return allEmployees.filter((e) => !settledEmpIds.has(e.id));
  }, [allEmployees, employees]);

  const filteredCandidates = useMemo(() => {
    const q = pickerSearch.trim().toLowerCase();
    if (!q) return candidateEmployees;
    return candidateEmployees.filter((e) => {
      const name = (e.name ?? "").toLowerCase();
      const code = (e.employee_code ?? "").toLowerCase();
      const tName = (
        e.team_id ? (teamNameById.get(e.team_id) ?? "") : ""
      ).toLowerCase();
      return name.includes(q) || code.includes(q) || tName.includes(q);
    });
  }, [candidateEmployees, pickerSearch, teamNameById]);

  // Modal States
  const [initiateModalOpen, setInitiateModalOpen] = useState(false);
  const [initDraft, setInitDraft] = useState<{
    employee_id: string;
    resignation_date: string;
    last_working_day: string;
    notice_period_days: number;
    exit_reason: string;
  }>({
    employee_id: "",
    // F67: derive "today" and "+60 days" in IST, not server/browser-local UTC
    // (was off by one before 05:30 IST).
    resignation_date: getTodayInIst(),
    last_working_day: addDaysIso(getTodayInIst(), 60),
    notice_period_days: 60,
    exit_reason: "",
  });

  const [clearanceModalOpen, setClearanceModalOpen] = useState(false);
  const [selectedSettlementId, setSelectedSettlementId] = useState<
    string | null
  >(null);
  const [selectedEmployeeName, setSelectedEmployeeName] = useState("");

  const [settlementModalOpen, setSettlementModalOpen] = useState(false);
  const [activeCalculation, setActiveCalculation] = useState<any | null>(null);
  const [calcLoading, setCalcLoading] = useState(false);
  const [overrideTds, setOverrideTds] = useState<number | undefined>(undefined);
  const [noticeWaived, setNoticeWaived] = useState(false);
  const [noticeWaiverReason, setNoticeWaiverReason] = useState("");
  const [gratuityWaived, setGratuityWaived] = useState(false);
  const [impactModalOpen, setImpactModalOpen] = useState(false);
  const [confirmCheckbox, setConfirmCheckbox] = useState(false);

  const [searchQuery, setSearchQuery] = useState("");
  const [activeTab, setActiveTab] = useState("all");

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["offboarding-employees"] });
    queryClient.invalidateQueries({ queryKey: ["fnf-settlements"] });
  };

  // Mutations
  const initiateMutation = useMutation({
    mutationFn: async () => {
      if (!initDraft.employee_id) throw new Error("Select an employee.");
      await startOffboarding({ data: initDraft });
    },
    onSuccess: () => {
      refresh();
      setInitiateModalOpen(false);
      toast.success(
        "Offboarding initiated and clearance checkpoints scaffolded.",
      );
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const updateClearanceMutation = useMutation({
    mutationFn: async (c: {
      clearance_id: string;
      settlement_id: string;
      status: ClearanceStatus;
      recovery_amount: number;
      notes?: string;
    }) => {
      await editClearance({ data: c });
    },
    onSuccess: () => {
      refresh();
      toast.success("Clearance checkpoint updated");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const saveDraftMutation = useMutation({
    mutationFn: async () => {
      if (!selectedSettlementId) return;
      await persistDraft({
        data: {
          settlement_id: selectedSettlementId,
          notice_waived: noticeWaived,
          notice_waiver_reason: noticeWaiverReason,
          gratuity_waived: gratuityWaived,
          ...(overrideTds === undefined ? {} : { settlement_tds: overrideTds }),
        },
      });
    },
    onSuccess: () => {
      refresh();
      toast.success("F&F settlement draft saved.");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const finalizeMutation = useMutation({
    mutationFn: async () => {
      if (!selectedSettlementId) return;
      return lockSettlement({ data: { settlement_id: selectedSettlementId } });
    },
    onSuccess: (result) => {
      refresh();
      setImpactModalOpen(false);
      setSettlementModalOpen(false);
      toast.success(
        result?.stage === "prepared"
          ? "Settlement prepared. A different HR or Admin user must confirm it."
          : "Full & Final settlement finalized, locked, and account archived!",
      );
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const openClearanceInspector = async (
    settlementId: string,
    empName: string,
  ) => {
    setSelectedSettlementId(settlementId);
    setSelectedEmployeeName(empName);
    setClearanceModalOpen(true);
    if (
      !activeCalculation ||
      activeCalculation.settlement_id !== settlementId
    ) {
      try {
        const calc = await computeDraft({
          data: { settlement_id: settlementId },
        });
        setActiveCalculation(calc);
      } catch (e) {
        toast.error((e as Error).message);
      }
    }
  };

  // Download PDF helpers
  const downloadPdf = async (
    type: "statement" | "relieving" | "no_dues",
    settlementId: string,
  ) => {
    try {
      toast.info("Generating authoritative PDF...");
      let res;
      if (type === "statement")
        res = await getFnfPdf({ data: { settlement_id: settlementId } });
      else if (type === "relieving")
        res = await getRelievingPdf({ data: { settlement_id: settlementId } });
      else res = await getNoDuesPdf({ data: { settlement_id: settlementId } });

      const linkSource = `data:application/pdf;base64,${res.pdfBase64}`;
      const downloadLink = document.createElement("a");
      downloadLink.href = linkSource;
      downloadLink.download = res.filename;
      downloadLink.click();
      toast.success("Document downloaded");
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const openSettlementInspector = async (
    settlementId: string,
    empName: string,
  ) => {
    setSelectedSettlementId(settlementId);
    setSelectedEmployeeName(empName);
    setSettlementModalOpen(true);
    setCalcLoading(true);
    try {
      const calc = await computeDraft({
        data: { settlement_id: settlementId },
      });
      setActiveCalculation(calc);
      setNoticeWaived(calc.notice_waived);
      setNoticeWaiverReason("");
      setGratuityWaived(calc.gratuity_waived);
      setOverrideTds(calc.settlement_tds);
    } catch (e) {
      toast.error((e as Error).message);
      setSettlementModalOpen(false);
    } finally {
      setCalcLoading(false);
    }
  };

  if (!isHr) {
    // Rendered only for the instant before the redirect effect above fires.
    return null;
  }

  const teamName = (id: string | null) =>
    teams.find((t) => t.id === id)?.name ?? "General";

  // Pipeline Counts
  const noticeCount = employees.filter(
    (e) => e.offboarding_status === "notice_period",
  ).length;
  const clearanceCount = employees.filter(
    (e) => e.offboarding_status === "clearance_pending",
  ).length;
  const draftCount = employees.filter(
    (e) => e.offboarding_status === "settlement_drafted",
  ).length;
  const settledCount = employees.filter((e) =>
    isArchivedStatus(e.offboarding_status),
  ).length;

  const filteredEmployees = employees.filter((e) => {
    if (activeTab === "notice" && e.offboarding_status !== "notice_period")
      return false;
    if (
      activeTab === "clearance" &&
      e.offboarding_status !== "clearance_pending"
    )
      return false;
    if (activeTab === "draft" && e.offboarding_status !== "settlement_drafted")
      return false;
    if (activeTab === "settled" && !isArchivedStatus(e.offboarding_status))
      return false;

    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      return (
        e.name.toLowerCase().includes(q) ||
        (e.employee_code && e.employee_code.toLowerCase().includes(q)) ||
        e.email.toLowerCase().includes(q)
      );
    }
    return true;
  });

  return (
    <AppShell
      title="Employee Offboarding & F&F"
      actions={
        <Button
          size="sm"
          onClick={() => setInitiateModalOpen(true)}
          className="gap-1.5"
        >
          <UserX className="size-4" />
          Initiate Offboarding
        </Button>
      }
    >
      <div className="space-y-6">
        {/* Metric Cards Banner */}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-md border bg-card p-4 text-card-foreground">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-muted-foreground">
                Serving Notice
              </span>
              <Clock className="size-4 text-amber-500" />
            </div>
            <div className="mt-2 text-2xl font-bold tracking-tight">
              {noticeCount}
            </div>
            <p className="text-[11px] text-muted-foreground">
              Daily check-in active until LWD
            </p>
          </div>

          <div className="rounded-md border bg-card p-4 text-card-foreground">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-muted-foreground">
                Clearance Pending
              </span>
              <ShieldCheck className="size-4 text-sky-500" />
            </div>
            <div className="mt-2 text-2xl font-bold tracking-tight">
              {clearanceCount}
            </div>
            <p className="text-[11px] text-muted-foreground">
              LWD reached; hardware & dues check
            </p>
          </div>

          <div className="rounded-md border bg-card p-4 text-card-foreground">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-muted-foreground">
                Settlement Drafted
              </span>
              <FileText className="size-4 text-purple-500" />
            </div>
            <div className="mt-2 text-2xl font-bold tracking-tight">
              {draftCount}
            </div>
            <p className="text-[11px] text-muted-foreground">
              F&F numbers calculated; awaiting lock
            </p>
          </div>

          <div className="rounded-md border bg-card p-4 text-card-foreground">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-muted-foreground">
                Settled &amp; Archived
              </span>
              <CheckCircle2 className="size-4 text-emerald-500" />
            </div>
            <div className="mt-2 text-2xl font-bold tracking-tight">
              {settledCount}
            </div>
            <p className="text-[11px] text-muted-foreground">
              Locked; 90-day alumni vault
            </p>
          </div>
        </div>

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
                  Notice ({noticeCount})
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
              <Search className="absolute left-2.5 top-2.5 size-3.5 text-muted-foreground" />
              <Input
                type="search"
                placeholder="Search departing employee..."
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
                            Lifecycle Stage
                          </th>
                          <th className="px-3 py-2 text-left font-medium">
                            Resignation &amp; LWD
                          </th>
                          <th className="px-3 py-2 text-right font-medium">
                            Net Settlement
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
                              {isLoading
                                ? "Loading offboarding records..."
                                : "No employees in this stage."}
                            </td>
                          </tr>
                        ) : (
                          filteredEmployees.map((e) => {
                            const s = e.settlement;
                            const isSettled = isArchivedStatus(
                              e.offboarding_status,
                            );
                            return (
                              <tr
                                key={e.id}
                                className="border-t hover:bg-muted/30 transition-colors"
                              >
                                <td className="px-3 py-2.5">
                                  <div className="font-medium text-foreground">
                                    {e.name}
                                  </div>
                                  <div className="text-[11px] text-muted-foreground">
                                    {e.employee_code
                                      ? `${e.employee_code} • `
                                      : ""}
                                    {teamName(e.team_id)}
                                  </div>
                                </td>
                                <td className="px-3 py-2.5">
                                  {e.offboarding_status === "notice_period" && (
                                    <span className="rounded bg-amber-100 dark:bg-amber-950/60 px-2 py-0.5 text-xs font-medium text-amber-800 dark:text-amber-300">
                                      Notice Period
                                    </span>
                                  )}
                                  {e.offboarding_status ===
                                    "clearance_pending" && (
                                    <span className="rounded bg-sky-100 dark:bg-sky-950/60 px-2 py-0.5 text-xs font-medium text-sky-800 dark:text-sky-300">
                                      Clearance Pending
                                    </span>
                                  )}
                                  {e.offboarding_status ===
                                    "settlement_drafted" && (
                                    <span className="rounded bg-purple-100 dark:bg-purple-950/60 px-2 py-0.5 text-xs font-medium text-purple-800 dark:text-purple-300">
                                      Settlement Draft
                                    </span>
                                  )}
                                  {isArchivedStatus(e.offboarding_status) && (
                                    <span className="rounded bg-emerald-100 dark:bg-emerald-950/60 px-2 py-0.5 text-xs font-medium text-emerald-800 dark:text-emerald-300">
                                      Settled &amp; Archived
                                    </span>
                                  )}
                                </td>
                                <td className="px-3 py-2.5 text-xs">
                                  <div>
                                    <strong>LWD:</strong>{" "}
                                    {e.last_working_day ||
                                      e.exit_date ||
                                      "Not set"}
                                  </div>
                                  <div className="text-muted-foreground">
                                    Resigned: {e.resignation_date || "—"}
                                  </div>
                                </td>
                                <td className="px-3 py-2.5 text-right tabular-nums text-xs">
                                  {s ? (
                                    Number(s.recovery_demand_amount) > 0 ? (
                                      <span className="text-rose-600 font-semibold">
                                        Due:{" "}
                                        {formatMoney(
                                          Number(s.recovery_demand_amount),
                                        )}
                                      </span>
                                    ) : (
                                      <span className="text-emerald-800 font-semibold">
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
                                        disabled={
                                          !s.net_settlement ||
                                          e.offboarding_status ===
                                            "notice_period"
                                        }
                                        title={
                                          s.net_settlement &&
                                          e.offboarding_status !==
                                            "notice_period"
                                            ? "Departmental Clearance"
                                            : "Compute F&F first"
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
                                        {isSettled ? "View F&F" : "Compute F&F"}
                                      </Button>
                                    )}
                                    {isSettled && s && (
                                      <Button
                                        variant="ghost"
                                        size="sm"
                                        title="Download Separation Pack"
                                        onClick={() =>
                                          downloadPdf("statement", s.id)
                                        }
                                      >
                                        <Download className="size-4" />
                                      </Button>
                                    )}
                                  </div>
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
      </div>

      {/* 1. INITIATE OFFBOARDING MODAL */}
      <Dialog open={initiateModalOpen} onOpenChange={setInitiateModalOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Initiate Employee Offboarding</DialogTitle>
            <DialogDescription>
              Assign resignation date and Last Working Day (LWD). Checkpoints
              will be automatically scaffolded.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="init-emp">Select Employee</Label>
              {initDraft.employee_id ? (
                <div className="flex items-center justify-between rounded-md border bg-muted/40 p-2.5 text-xs">
                  <div>
                    <div className="font-semibold text-foreground">
                      {candidateEmployees.find(
                        (e) => e.id === initDraft.employee_id,
                      )?.name ?? "Selected Employee"}
                    </div>
                    <div className="text-muted-foreground text-[11px]">
                      {candidateEmployees.find(
                        (e) => e.id === initDraft.employee_id,
                      )?.employee_code
                        ? `${
                            candidateEmployees.find(
                              (e) => e.id === initDraft.employee_id,
                            )?.employee_code
                          } • `
                        : ""}
                      {candidateEmployees.find(
                        (e) => e.id === initDraft.employee_id,
                      )?.team_id
                        ? (teamNameById.get(
                            candidateEmployees.find(
                              (e) => e.id === initDraft.employee_id,
                            )!.team_id!,
                          ) ?? "No team")
                        : "No team"}
                    </div>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-7 text-xs"
                    onClick={() =>
                      setInitDraft({ ...initDraft, employee_id: "" })
                    }
                  >
                    Change
                  </Button>
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="relative">
                    <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 size-4 text-muted-foreground pointer-events-none" />
                    <Input
                      id="init-emp-search"
                      placeholder="Search by name, code, or team..."
                      value={pickerSearch}
                      onChange={(e) => setPickerSearch(e.target.value)}
                      className="h-8 pl-8 text-xs"
                    />
                  </div>
                  <div className="max-h-40 overflow-y-auto rounded-md border divide-y text-xs bg-background">
                    {filteredCandidates.length === 0 ? (
                      <div className="p-3 text-center text-muted-foreground text-xs">
                        No employees found
                      </div>
                    ) : (
                      filteredCandidates.slice(0, 50).map((emp) => {
                        const tName = emp.team_id
                          ? (teamNameById.get(emp.team_id) ?? "No team")
                          : "No team";
                        return (
                          <button
                            key={emp.id}
                            type="button"
                            className="w-full text-left p-2 hover:bg-muted/50 transition-colors flex items-center justify-between cursor-pointer"
                            onClick={() => {
                              setInitDraft({
                                ...initDraft,
                                employee_id: emp.id,
                              });
                              setPickerSearch("");
                            }}
                          >
                            <div>
                              <div className="font-medium text-foreground">
                                {emp.name}
                              </div>
                              <div className="text-[11px] text-muted-foreground">
                                {emp.employee_code
                                  ? `${emp.employee_code} • `
                                  : ""}
                                {tName}
                              </div>
                            </div>
                            <span className="text-[11px] font-medium text-primary">
                              Select
                            </span>
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="init-res">Resignation Date</Label>
                <Input
                  id="init-res"
                  type="date"
                  value={initDraft.resignation_date}
                  onChange={(e) =>
                    setInitDraft({
                      ...initDraft,
                      resignation_date: e.target.value,
                    })
                  }
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="init-lwd">Last Working Day (LWD)</Label>
                <Input
                  id="init-lwd"
                  type="date"
                  value={initDraft.last_working_day}
                  onChange={(e) =>
                    setInitDraft({
                      ...initDraft,
                      last_working_day: e.target.value,
                    })
                  }
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="init-notice">Notice Period Days</Label>
              <Input
                id="init-notice"
                type="number"
                value={initDraft.notice_period_days}
                onChange={(e) =>
                  setInitDraft({
                    ...initDraft,
                    notice_period_days: Number(e.target.value),
                  })
                }
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="init-reason">Separation Reason (Optional)</Label>
              <Input
                id="init-reason"
                placeholder="e.g. Better opportunity / Personal reasons"
                value={initDraft.exit_reason}
                onChange={(e) =>
                  setInitDraft({ ...initDraft, exit_reason: e.target.value })
                }
              />
            </div>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setInitiateModalOpen(false)}
            >
              Cancel
            </Button>
            <Button
              onClick={() => initiateMutation.mutate()}
              disabled={initiateMutation.isPending}
            >
              Confirm Offboarding
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 2. DEPARTMENTAL CLEARANCE MODAL */}
      <Dialog open={clearanceModalOpen} onOpenChange={setClearanceModalOpen}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>Departmental Clearance Checklist</DialogTitle>
            <DialogDescription>
              Clear checkpoints for {selectedEmployeeName}. Recorded recovery
              fees roll into F&F deductions.
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-[60vh] overflow-y-auto space-y-3 pr-1">
            {activeCalculation?.clearances &&
            activeCalculation.clearances.length > 0 ? (
              activeCalculation.clearances.map((c: FnfClearance) => (
                <div
                  key={c.id}
                  className="rounded-md border p-3 text-xs space-y-2 bg-muted/20"
                >
                  <div className="flex items-center justify-between">
                    <div>
                      <span className="font-semibold text-foreground">
                        {c.checkpoint_name}
                      </span>
                      <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground uppercase">
                        {c.department}
                      </span>
                    </div>
                    <Select
                      value={c.status}
                      onValueChange={(val: ClearanceStatus) =>
                        updateClearanceMutation.mutate({
                          clearance_id: c.id,
                          settlement_id: c.settlement_id,
                          status: val,
                          recovery_amount: c.recovery_amount,
                        })
                      }
                    >
                      <SelectTrigger className="h-7 w-28 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="pending">Pending</SelectItem>
                        <SelectItem value="cleared">Cleared</SelectItem>
                        <SelectItem value="waived">Waived</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-muted-foreground">
                      Recovery Amount (₹):
                    </span>
                    <Input
                      type="number"
                      defaultValue={c.recovery_amount}
                      className="h-7 w-32 text-xs"
                      onBlur={(e) =>
                        updateClearanceMutation.mutate({
                          clearance_id: c.id,
                          settlement_id: c.settlement_id,
                          status: c.status,
                          recovery_amount: Number(e.target.value),
                        })
                      }
                    />
                  </div>
                </div>
              ))
            ) : (
              <div className="rounded-md border border-dashed p-6 text-center text-xs text-muted-foreground">
                No clearance checkpoints registered for this employee.
              </div>
            )}
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setClearanceModalOpen(false)}
            >
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 3. F&F SETTLEMENT INSPECTOR MODAL */}
      <Dialog open={settlementModalOpen} onOpenChange={setSettlementModalOpen}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Full &amp; Final Settlement Statement</DialogTitle>
            <DialogDescription>
              Calculation breakdown for {selectedEmployeeName}.
            </DialogDescription>
          </DialogHeader>

          {calcLoading || !activeCalculation ? (
            <div className="p-12 text-center text-xs text-muted-foreground">
              Computing deterministic F&amp;F breakdown...
            </div>
          ) : (
            <div className="space-y-4 max-h-[70vh] overflow-y-auto pr-1 text-xs">
              {/* Earnings Block */}
              <div className="rounded-md border p-4 bg-muted/20 space-y-2">
                <h4 className="font-semibold text-foreground text-sm border-b pb-1">
                  1. Earnings &amp; Accruals
                </h4>
                <div className="flex justify-between">
                  <span>
                    Prorated Monthly Salary (
                    {activeCalculation.prorated_payable_days} Days)
                    {activeCalculation.exit_month_already_paid && (
                      <span className="text-[11px] text-amber-800 dark:text-amber-400 ml-1">
                        (Settled in regular payroll)
                      </span>
                    )}
                  </span>
                  <span className="font-semibold tabular-nums">
                    {formatMoney(activeCalculation.prorated_salary_amount)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>
                    Unavailed Leave Encashment (
                    {activeCalculation.total_leave_balance} Days)
                  </span>
                  <span className="font-semibold tabular-nums">
                    {formatMoney(activeCalculation.leave_encashment_amount)}
                  </span>
                </div>
                <div className="flex justify-between items-center">
                  <div>
                    <span>
                      Statutory Gratuity ({activeCalculation.completed_years}{" "}
                      Completed Years)
                    </span>
                    <div className="flex items-center gap-1.5 mt-0.5 text-[11px] text-muted-foreground">
                      <Switch
                        checked={gratuityWaived}
                        onCheckedChange={setGratuityWaived}
                        id="grat-waive"
                      />
                      <label htmlFor="grat-waive">
                        Waive 5-year tenure rule
                      </label>
                    </div>
                  </div>
                  <span className="font-semibold tabular-nums">
                    {formatMoney(activeCalculation.gratuity_amount)}
                  </span>
                </div>
                <div className="border-t pt-1 flex justify-between font-bold text-foreground">
                  <span>Total Gross Earnings</span>
                  <span className="tabular-nums">
                    {formatMoney(activeCalculation.total_earnings)}
                  </span>
                </div>
              </div>

              {/* Deductions Block */}
              <div className="rounded-md border p-4 bg-muted/20 space-y-2">
                <h4 className="font-semibold text-foreground text-sm border-b pb-1">
                  2. Recoveries &amp; Deductions
                </h4>
                <div className="flex justify-between items-center">
                  <div>
                    <span>
                      Notice Shortfall ({activeCalculation.shortfall_days} Days
                      Shortfall)
                    </span>
                    <div className="flex items-center gap-1.5 mt-0.5 text-[11px] text-muted-foreground">
                      <Switch
                        checked={noticeWaived}
                        onCheckedChange={setNoticeWaived}
                        id="not-waive"
                      />
                      <label htmlFor="not-waive">Waive notice recovery</label>
                    </div>
                  </div>
                  <span className="font-semibold tabular-nums text-rose-600">
                    -{formatMoney(activeCalculation.notice_recovery_amount)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>Departmental Asset Recovery</span>
                  <span className="font-semibold tabular-nums text-rose-600">
                    -{formatMoney(activeCalculation.asset_recovery_amount)}
                  </span>
                </div>
                <div className="flex justify-between items-center">
                  <span>Tax Deducted at Source (TDS)</span>
                  <Input
                    type="number"
                    value={overrideTds ?? 0}
                    onChange={(e) => setOverrideTds(Number(e.target.value))}
                    className="h-7 w-28 text-xs text-right"
                  />
                </div>
                <div className="border-t pt-1 flex justify-between font-bold text-foreground">
                  <span>Total Recoveries</span>
                  <span className="tabular-nums text-rose-600">
                    -{formatMoney(activeCalculation.total_recoveries)}
                  </span>
                </div>
              </div>

              {/* Final Settlement Total */}
              <div className="rounded-md border p-4 bg-card space-y-2">
                <div className="flex justify-between text-base font-bold">
                  <span>Gross Settlement:</span>
                  <span className="tabular-nums">
                    {formatMoney(activeCalculation.gross_settlement)}
                  </span>
                </div>
                {activeCalculation.recovery_demand_amount > 0 ? (
                  <div className="rounded border border-rose-500/50 bg-rose-500/10 p-3 text-rose-800 dark:text-rose-300 space-y-1">
                    <div className="font-bold text-sm">
                      Company Recovery Due:{" "}
                      {formatMoney(activeCalculation.recovery_demand_amount)}
                    </div>
                    <p className="text-[11px]">
                      Recoveries exceed earnings. Net pay floors at ₹0.00 and a
                      formal Recovery Demand Notice is issued.
                    </p>
                  </div>
                ) : (
                  <div className="flex justify-between text-lg font-bold text-emerald-800 dark:text-emerald-400">
                    <span>Net Disbursement Payable:</span>
                    <span className="tabular-nums">
                      {formatMoney(activeCalculation.net_settlement)}
                    </span>
                  </div>
                )}
              </div>

              {/* Artifacts Download Strip */}
              {selectedSettlementId && (
                <div className="border-t pt-3 flex flex-wrap gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    className="text-xs gap-1"
                    onClick={() =>
                      downloadPdf("statement", selectedSettlementId)
                    }
                  >
                    <FileText className="size-3.5" /> F&amp;F Statement PDF
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    className="text-xs gap-1"
                    onClick={() =>
                      downloadPdf("relieving", selectedSettlementId)
                    }
                  >
                    <FileCheck className="size-3.5" /> Relieving Letter PDF
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    className="text-xs gap-1"
                    onClick={() => downloadPdf("no_dues", selectedSettlementId)}
                  >
                    <ShieldCheck className="size-3.5" /> No Dues Certificate PDF
                  </Button>
                </div>
              )}
            </div>
          )}

          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setSettlementModalOpen(false)}
            >
              Close
            </Button>
            <Button
              variant="secondary"
              onClick={() => saveDraftMutation.mutate()}
              disabled={saveDraftMutation.isPending}
            >
              Save Draft
            </Button>
            <Button
              onClick={() => {
                setConfirmCheckbox(false);
                setImpactModalOpen(true);
              }}
              disabled={finalizeMutation.isPending}
              className="bg-emerald-700 hover:bg-emerald-800 text-white"
            >
              Finalize &amp; Settle
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 3. IMPACT PREVIEW & IRREVERSIBLE HARD GATE MODAL */}
      <Dialog open={impactModalOpen} onOpenChange={setImpactModalOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base font-semibold">
              <ShieldCheck className="size-5 text-emerald-700 dark:text-emerald-400" />
              Finalize &amp; Lock Settlement
            </DialogTitle>
            <DialogDescription>
              Preview departure impact before permanently locking the separation
              ledger.
            </DialogDescription>
          </DialogHeader>

          {activeCalculation && (
            <div className="space-y-4 py-1 text-xs">
              {/* Employee & Date Summary */}
              <div className="grid grid-cols-2 gap-2 rounded-md border bg-muted/30 p-3">
                <div>
                  <span className="text-muted-foreground block text-[11px]">
                    Employee
                  </span>
                  <span className="font-semibold text-foreground text-sm">
                    {activeCalculation.employee_name}
                  </span>
                </div>
                <div>
                  <span className="text-muted-foreground block text-[11px]">
                    Last Working Day
                  </span>
                  <span className="font-semibold text-foreground">
                    {activeCalculation.last_working_day}
                  </span>
                </div>
              </div>

              {/* Impact Breakdown Cards */}
              <div className="space-y-2">
                <div className="rounded-md border p-2.5 space-y-1">
                  <div className="font-semibold text-foreground flex items-center justify-between">
                    <span>Leave Balance &amp; Encashment</span>
                    <span className="text-emerald-700 font-medium">
                      {formatMoney(activeCalculation.leave_encashment_amount)}
                    </span>
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    {activeCalculation.total_leave_balance} encashable days
                    calculated against statutory wage basis.
                  </p>
                </div>

                <div className="rounded-md border p-2.5 space-y-1">
                  <div className="font-semibold text-foreground flex items-center justify-between">
                    <span>Clearances &amp; Recoveries</span>
                    <span
                      className={
                        activeCalculation.total_recoveries > 0
                          ? "text-rose-600 font-medium"
                          : "text-muted-foreground"
                      }
                    >
                      -{formatMoney(activeCalculation.total_recoveries)}
                    </span>
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    Includes ₹
                    {formatMoney(activeCalculation.notice_recovery_amount)}{" "}
                    notice shortfall and ₹
                    {formatMoney(activeCalculation.asset_recovery_amount)}{" "}
                    clearance asset deductions.
                  </p>
                </div>

                <div className="rounded-md border p-2.5 space-y-1 bg-amber-50/60 dark:bg-amber-950/20 border-amber-200 dark:border-amber-800">
                  <div className="font-semibold text-amber-900 dark:text-amber-300">
                    Access &amp; Account Termination
                  </div>
                  <p className="text-[11px] text-amber-800 dark:text-amber-400">
                    System login, active permissions, and company access will be
                    permanently revoked immediately upon lock. Employee
                    transitions to &quot;Settled &amp; Archived&quot;.
                  </p>
                </div>
              </div>

              {/* Net Payout / Recovery Box */}
              <div className="rounded-md border p-3 bg-muted/40">
                {activeCalculation.recovery_demand_amount > 0 ? (
                  <div className="flex justify-between items-center text-sm font-bold text-rose-600">
                    <span>Company Recovery Notice Due:</span>
                    <span className="tabular-nums">
                      {formatMoney(activeCalculation.recovery_demand_amount)}
                    </span>
                  </div>
                ) : (
                  <div className="flex justify-between items-center text-sm font-bold text-emerald-800 dark:text-emerald-400">
                    <span>Net Disbursement Payout:</span>
                    <span className="tabular-nums">
                      {formatMoney(activeCalculation.net_settlement)}
                    </span>
                  </div>
                )}
              </div>

              {/* Hard Gate Confirmation */}
              <div className="rounded-md border border-destructive/40 bg-destructive/10 p-3 space-y-2">
                <p className="text-[11px] font-medium text-destructive leading-relaxed">
                  <strong>Warning — Permanent &amp; Irreversible:</strong>{" "}
                  Finalizing locks this settlement permanently. Authoritative
                  separation documents (F&amp;F Statement, Relieving Letter, No
                  Dues Certificate) will be stamped and downloadable.
                </p>
                <label className="flex items-start gap-2 pt-1 cursor-pointer">
                  <input
                    type="checkbox"
                    className="mt-0.5 size-4 rounded border-border"
                    checked={confirmCheckbox}
                    onChange={(e) => setConfirmCheckbox(e.target.checked)}
                  />
                  <span className="text-[11px] font-semibold text-foreground">
                    I confirm that departmental clearances are verified and
                    understand this action cannot be undone.
                  </span>
                </label>
              </div>
            </div>
          )}

          <DialogFooter>
            <Button variant="outline" onClick={() => setImpactModalOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={() => finalizeMutation.mutate()}
              disabled={!confirmCheckbox || finalizeMutation.isPending}
              className="bg-emerald-700 hover:bg-emerald-800 text-white"
            >
              Confirm Finalize &amp; Lock
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}
