import { useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { employeesQuery, isHrAdmin, meQuery, teamsQuery } from "@/lib/data";
import { addDaysIso, getTodayInIst } from "@/lib/timezone";
import {
  approveNoticeBuyout,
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
  exitCauseOf,
  isArchivedStatus,
  type ClearanceStatus,
  type ExitCause,
  type FnfSettlement,
} from "@/lib/fnf";

/**
 * The figures HR saved, shaped like a calculation. Used when the live calculation is refused, for
 * example for an Admin, who may confirm a settlement HR prepared but not recalculate it.
 */
function storedCalculation(s: FnfSettlement) {
  const gross = Number(s.gross_settlement ?? 0);
  const net = Number(s.net_settlement ?? 0);
  const demand = Number(s.recovery_demand_amount ?? 0);
  return {
    ...s,
    settlement_id: s.id,
    shortfall_days: s.notice_shortfall_days,
    completed_years: s.gratuity_years,
    total_leave_balance: s.encashed_days,
    total_earnings: gross,
    total_recoveries: Math.round((gross - net + demand) * 100) / 100,
    computed_tds: s.settlement_tds,
    preparer_name: null,
    stored_only: true,
  };
}

export function useOffboarding() {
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
  const approveBuyout = useServerFn(approveNoticeBuyout);
  const editClearance = useServerFn(updateClearanceCheckpoint);
  const getFnfPdf = useServerFn(renderFnfStatementPdf);
  const getRelievingPdf = useServerFn(renderRelievingLetterPdf);
  const getNoDuesPdf = useServerFn(renderNoDuesCertificatePdf);

  // Queries
  const listQuery = useQuery({
    queryKey: ["offboarding-employees"],
    queryFn: () => fetchOffboarding(),
  });
  const employees = useMemo(() => listQuery.data ?? [], [listQuery.data]);

  const { data: _fnfSettings } = useQuery({
    queryKey: ["fnf-settings"],
    queryFn: () => fetchSettings(),
  });

  const allEmployeesQuery = useQuery(employeesQuery);
  const allEmployees = useMemo(
    () => allEmployeesQuery.data ?? [],
    [allEmployeesQuery.data],
  );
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
  const [clearanceLoading, setClearanceLoading] = useState(false);
  const [overrideTds, setOverrideTds] = useState<number | undefined>(undefined);
  const [noticeWaived, setNoticeWaived] = useState(false);
  const [noticeWaiverReason, setNoticeWaiverReason] = useState("");
  const [gratuityWaived, setGratuityWaived] = useState(false);
  const [gratuityWaiverReason, setGratuityWaiverReason] = useState("");
  const [exitCause, setExitCause] = useState<ExitCause | null>(null);
  const [nomineeName, setNomineeName] = useState("");
  const [nomineeRelationship, setNomineeRelationship] = useState("");
  const [ownerReason, setOwnerReason] = useState("");
  const [buyoutReason, setBuyoutReason] = useState("");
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
      toast.success("Offboarding initiated");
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
          gratuity_waived: exitCause ? false : gratuityWaived,
          gratuity_waiver_reason: gratuityWaiverReason,
          exit_cause: exitCause,
          nominee_name: nomineeName,
          nominee_relationship: nomineeRelationship,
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
      return lockSettlement({
        data: {
          settlement_id: selectedSettlementId,
          owner_reason: ownerReason,
        },
      });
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

  const approveBuyoutMutation = useMutation({
    mutationFn: async () => {
      if (!selectedSettlementId) return;
      await approveBuyout({
        data: { settlement_id: selectedSettlementId, reason: buyoutReason },
      });
    },
    onSuccess: () => {
      refresh();
      setBuyoutReason("");
      toast.success("Notice Buyout approved.");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  /** The stored settlement row being looked at (for the 0129 fields and the approval line). */
  const selectedSettlement = useMemo(
    () =>
      employees.find((e) => e.settlement?.id === selectedSettlementId)
        ?.settlement ?? null,
    [employees, selectedSettlementId],
  );

  const nameForUser = (userId: string | null | undefined) =>
    (userId && allEmployees.find((e) => e.user_id === userId)?.name) ||
    "an HR user";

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
      setClearanceLoading(true);
      try {
        const calc = await computeDraft({
          data: { settlement_id: settlementId },
        });
        setActiveCalculation(calc);
      } catch (e) {
        toast.error((e as Error).message);
      } finally {
        setClearanceLoading(false);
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

  // Each open gets a number; a slower reply for an earlier employee is ignored, so it can
  // never land in the dialog after HR has switched to someone else.
  const settlementRequestRef = useRef(0);

  const openSettlementInspector = async (
    settlementId: string,
    empName: string,
  ) => {
    const requestId = ++settlementRequestRef.current;
    const isStale = () => requestId !== settlementRequestRef.current;
    setSelectedSettlementId(settlementId);
    setSelectedEmployeeName(empName);
    // Drop the previous employee's figures so the dialog never shows or acts on them.
    setActiveCalculation(null);
    setSettlementModalOpen(true);
    setCalcLoading(true);
    const stored =
      employees.find((e) => e.settlement?.id === settlementId)?.settlement ??
      null;
    const cause = exitCauseOf(stored?.exit_cause);
    setExitCause(cause);
    setNomineeName(stored?.nominee_name ?? "");
    setNomineeRelationship(stored?.nominee_relationship ?? "");
    setNoticeWaiverReason(stored?.notice_waiver_reason ?? "");
    setGratuityWaiverReason(stored?.gratuity_waiver_reason ?? "");
    setOwnerReason("");
    setBuyoutReason("");
    try {
      const calc = await computeDraft({
        data: { settlement_id: settlementId },
      });
      if (isStale()) return;
      setActiveCalculation(calc);
      setNoticeWaived(calc.notice_waived);
      // A death or disability exit is stored as a skipped tenure rule, not as an HR waiver.
      setGratuityWaived(cause ? false : calc.gratuity_waived);
      setOverrideTds(calc.settlement_tds);
    } catch (e) {
      if (isStale()) return;
      const hrOnlyRefusal = /Only HR can prepare/i.test(
        String((e as Error)?.message ?? ""),
      );
      if (stored && hrOnlyRefusal) {
        // Admin: may confirm what HR prepared, from the saved figures, but not recalculate.
        const calc = {
          ...storedCalculation(stored),
          employee_name: empName,
          preparer_name: stored.prepared_by_user_id
            ? nameForUser(stored.prepared_by_user_id)
            : null,
        };
        setActiveCalculation(calc);
        setNoticeWaived(Boolean(stored.notice_waived));
        setGratuityWaived(cause ? false : Boolean(stored.gratuity_waived));
        setOverrideTds(Number(stored.settlement_tds ?? 0));
      } else {
        setActiveCalculation(null);
        toast.error((e as Error).message);
        setSettlementModalOpen(false);
      }
    } finally {
      if (!isStale()) setCalcLoading(false);
    }
  };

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

  return {
    isHr,
    teams,
    listQuery,
    allEmployeesQuery,
    employees,
    pickerSearch,
    setPickerSearch,
    teamNameById,
    candidateEmployees,
    filteredCandidates,
    initiateModalOpen,
    setInitiateModalOpen,
    initDraft,
    setInitDraft,
    clearanceModalOpen,
    setClearanceModalOpen,
    selectedSettlementId,
    selectedEmployeeName,
    settlementModalOpen,
    setSettlementModalOpen,
    activeCalculation,
    calcLoading,
    clearanceLoading,
    overrideTds,
    setOverrideTds,
    noticeWaived,
    setNoticeWaived,
    gratuityWaived,
    setGratuityWaived,
    noticeWaiverReason,
    setNoticeWaiverReason,
    gratuityWaiverReason,
    setGratuityWaiverReason,
    exitCause,
    setExitCause,
    nomineeName,
    setNomineeName,
    nomineeRelationship,
    setNomineeRelationship,
    ownerReason,
    setOwnerReason,
    buyoutReason,
    setBuyoutReason,
    approveBuyoutMutation,
    selectedSettlement,
    nameForUser,
    myUserId: me?.userId,
    impactModalOpen,
    setImpactModalOpen,
    confirmCheckbox,
    setConfirmCheckbox,
    searchQuery,
    setSearchQuery,
    activeTab,
    setActiveTab,
    initiateMutation,
    updateClearanceMutation,
    saveDraftMutation,
    finalizeMutation,
    openClearanceInspector,
    downloadPdf,
    openSettlementInspector,
    teamName,
    noticeCount,
    clearanceCount,
    draftCount,
    settledCount,
    filteredEmployees,
  };
}
