import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";

import { AppShell } from "@/components/AppShell";
import { SoleHrRequests } from "@/components/leave/SoleHrRequests";
import { StatusChip } from "@/components/StatusChip";
import { ApproveAllDialog } from "@/features/approvals/components/ApproveAllDialog";
import { BatchApproveDialog } from "@/features/approvals/components/BatchApproveDialog";
import { CancellationSection } from "@/features/approvals/components/CancellationSection";
import { CompOffCreditsSection } from "@/features/approvals/components/CompOffCreditsSection";
import { OvertimeSection } from "@/features/approvals/components/OvertimeSection";
import { OtherRequestsSection } from "@/features/approvals/components/OtherRequestsSection";
import { ReimbursementSection } from "@/features/approvals/components/ReimbursementSection";
import { RejectDialog } from "@/features/approvals/components/RejectDialog";
import {
  StuckRequestsSection,
  isEscalatedToHr,
} from "@/features/approvals/components/ResolveOnBehalfDialog";
import { SkipLevelSection } from "@/features/approvals/components/SkipLevelSection";
import { UnconfirmedDaysSection } from "@/features/approvals/components/UnconfirmedDaysSection";
import { WaitingSection } from "@/features/approvals/components/WaitingSection";
import {
  REJECTION_PRESET_REASONS,
  type RejectDialogTarget,
} from "@/features/approvals/helpers";
import { useApprovalsActions } from "@/features/approvals/hooks/useApprovalsActions";
import { useApprovalsData } from "@/features/approvals/hooks/useApprovalsData";
import { useApprovalsKeyboard } from "@/features/approvals/hooks/useApprovalsKeyboard";
import { isSkipLevelOverriderQuery, meQuery } from "@/lib/data";
import { holdsAtLeast } from "@/lib/permissions";

export const Route = createFileRoute("/_authenticated/approvals")({
  head: () => ({
    meta: [
      { title: "Approvals — CheckInDaily" },
      {
        name: "description",
        content: "Review and sign off leave requests waiting at your stage.",
      },
    ],
  }),
  // ?request=<id> opens and highlights that request (deep link from Home).
  validateSearch: (search: Record<string, unknown>) =>
    typeof search["request"] === "string" && search["request"]
      ? { request: search["request"] }
      : {},
  component: ApprovalsRoute,
});

/** An Admin with no approving role of their own sees only what they stand in for. */
function ApprovalsRoute() {
  const { data: me } = useQuery(meQuery);
  const roles = me?.roles ?? [];
  const mayStandIn =
    holdsAtLeast(roles, "roles.assign", "org") &&
    !holdsAtLeast(roles, "request.approve", "team");
  const skipLevel = useQuery({
    ...isSkipLevelOverriderQuery(me?.employee?.id),
    enabled: mayStandIn && !!me?.employee?.id,
  });
  if (mayStandIn && skipLevel.data !== true) {
    return (
      <AppShell>
        <SoleHrRequests />
        <UnconfirmedDaysSection />
      </AppShell>
    );
  }
  return <ApprovalsPage />;
}

function ApprovalsPage() {
  const { request: deepLinkRequestId } = Route.useSearch();
  const { data: me } = useQuery(meQuery);
  // An Admin who also approves a team still stands in for the only HR person.
  const standsIn =
    holdsAtLeast(me?.roles ?? [], "roles.assign", "org") &&
    !holdsAtLeast(me?.roles ?? [], "request.approve", "org");
  const [open, setOpen] = useState<string | null>(deepLinkRequestId ?? null);
  const [bulkMode, setBulkMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [batchModalOpen, setBatchModalOpen] = useState(false);
  const [batchApproveComment, setBatchApproveComment] = useState("");
  const [approveAllDialogOpen, setApproveAllDialogOpen] = useState(false);

  const [rejectDialogTarget, setRejectDialogTarget] =
    useState<RejectDialogTarget | null>(null);
  const [selectedPresetReason, setSelectedPresetReason] = useState<string>(
    REJECTION_PRESET_REASONS[0],
  );
  const [singleRejectReason, setSingleRejectReason] = useState("");

  const [focusedIndex, setFocusedIndex] = useState(0);

  // Deferred 5-second undo state
  const [hiddenIds, setHiddenIds] = useState<Set<string>>(new Set());

  const {
    canApproveCompOff,
    creditsQuery,
    queueState,
    codeById,
    nameById,
    viewsFor,
    checkCoverageConflict,
    policyAdvisoryFor,
    visibleWaiting,
    openCancellations,
    skipLevel,
    others,
  } = useApprovalsData(hiddenIds);

  const {
    act,
    actOverride,
    batchAct,
    cancelAct,
    approveCreditAct,
    handleApproveWithDeferredUndo,
  } = useApprovalsActions({
    nameById,
    visibleWaiting,
    setOpen,
    setHiddenIds,
    setFocusedIndex,
    setSelectedIds,
    setBatchModalOpen,
    setBatchApproveComment,
  });

  const deepLinkVisible = visibleWaiting.some(
    ({ request }) => request.id === deepLinkRequestId,
  );
  useEffect(() => {
    if (!deepLinkRequestId || !deepLinkVisible) return;
    setOpen(deepLinkRequestId);
    document
      .getElementById(`approval-${deepLinkRequestId}`)
      ?.scrollIntoView({ block: "center" });
  }, [deepLinkRequestId, deepLinkVisible]);

  useApprovalsKeyboard({
    visibleWaiting,
    focusedIndex,
    setFocusedIndex,
    rejectDialogTarget,
    approveAllDialogOpen,
    batchModalOpen,
    handleApproveWithDeferredUndo,
    nameById,
    setRejectDialogTarget,
    setSelectedPresetReason,
    setSingleRejectReason,
  });

  function toggleSelect(id: string) {
    const next = new Set(selectedIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelectedIds(next);
  }

  function selectAll() {
    setSelectedIds(new Set(visibleWaiting.map(({ request }) => request.id)));
  }

  function selectAllRoutine() {
    const routineIds = visibleWaiting
      .filter(({ request }) => !request.note && !checkCoverageConflict(request))
      .map(({ request }) => request.id);
    setSelectedIds(new Set(routineIds));
  }

  function deselectAll() {
    setSelectedIds(new Set());
  }

  function codeChip(codeId: string) {
    const code = codeById.get(codeId);
    if (!code) return null;
    return <StatusChip code={code.short_code} status={code.short_code} />;
  }

  const selectedList = visibleWaiting.filter(({ request }) =>
    selectedIds.has(request.id),
  );

  const totalConflictsCount = useMemo(() => {
    return visibleWaiting.filter(({ request }) =>
      checkCoverageConflict(request),
    ).length;
  }, [visibleWaiting, checkCoverageConflict]);

  // Resolve on Behalf is HR only; the server checks the same permission from the session.
  const canResolveOnBehalf = holdsAtLeast(
    me?.roles ?? [],
    "request.approve",
    "org",
  );
  const stuckRequests = useMemo(() => {
    if (!canResolveOnBehalf) return [];
    const seen = new Set<string>();
    return [...visibleWaiting.map(({ request }) => request), ...others].filter(
      (request) => {
        if (seen.has(request.id) || !isEscalatedToHr(request)) return false;
        seen.add(request.id);
        return true;
      },
    );
  }, [canResolveOnBehalf, visibleWaiting, others]);

  const totalNotesCount = useMemo(() => {
    return visibleWaiting.filter(({ request }) => Boolean(request.note)).length;
  }, [visibleWaiting]);

  return (
    <AppShell title="Approvals">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <p>
          Leave requests go to the approvers set for the employee's team, one
          step at a time. If an approver has left, the request moves to the next
          approver. A request stuck on its last step goes to HR and is never
          approved automatically.
        </p>
        <div className="hidden items-center gap-1 rounded bg-muted/60 md:flex px-2 py-0.5 text-xs font-mono">
          <kbd className="font-semibold text-foreground">J</kbd>/
          <kbd className="font-semibold text-foreground">K</kbd> navigate •{" "}
          <kbd className="font-semibold text-foreground">A</kbd> approve •{" "}
          <kbd className="font-semibold text-foreground">R</kbd> reject
        </div>
      </div>

      {stuckRequests.length > 0 && (
        <StuckRequestsSection
          requests={stuckRequests}
          nameById={nameById}
          codeChip={codeChip}
        />
      )}

      <WaitingSection
        queueState={queueState}
        visibleWaiting={visibleWaiting}
        bulkMode={bulkMode}
        setBulkMode={setBulkMode}
        selectedIds={selectedIds}
        setSelectedIds={setSelectedIds}
        open={open}
        setOpen={setOpen}
        focusedIndex={focusedIndex}
        setFocusedIndex={setFocusedIndex}
        deepLinkRequestId={deepLinkRequestId}
        nameById={nameById}
        viewsFor={viewsFor}
        checkCoverageConflict={checkCoverageConflict}
        policyAdvisoryFor={policyAdvisoryFor}
        codeChip={codeChip}
        act={act}
        batchAct={batchAct}
        handleApproveWithDeferredUndo={handleApproveWithDeferredUndo}
        setApproveAllDialogOpen={setApproveAllDialogOpen}
        setBatchModalOpen={setBatchModalOpen}
        setRejectDialogTarget={setRejectDialogTarget}
        setSelectedPresetReason={setSelectedPresetReason}
        setSingleRejectReason={setSingleRejectReason}
        toggleSelect={toggleSelect}
        selectAll={selectAll}
        selectAllRoutine={selectAllRoutine}
        deselectAll={deselectAll}
      />

      <ApproveAllDialog
        approveAllDialogOpen={approveAllDialogOpen}
        setApproveAllDialogOpen={setApproveAllDialogOpen}
        visibleWaiting={visibleWaiting}
        totalConflictsCount={totalConflictsCount}
        totalNotesCount={totalNotesCount}
        batchAct={batchAct}
      />

      <BatchApproveDialog
        batchModalOpen={batchModalOpen}
        setBatchModalOpen={setBatchModalOpen}
        selectedIds={selectedIds}
        selectedList={selectedList}
        nameById={nameById}
        batchApproveComment={batchApproveComment}
        setBatchApproveComment={setBatchApproveComment}
        batchAct={batchAct}
        checkCoverageConflict={checkCoverageConflict}
      />

      <CancellationSection
        queueState={queueState}
        openCancellations={openCancellations}
        nameById={nameById}
        codeChip={codeChip}
        cancelAct={cancelAct}
        setRejectDialogTarget={setRejectDialogTarget}
        setSelectedPresetReason={setSelectedPresetReason}
        setSingleRejectReason={setSingleRejectReason}
      />

      <ReimbursementSection />

      <OvertimeSection />

      {standsIn && <SoleHrRequests hideWhenEmpty />}
      <UnconfirmedDaysSection />

      {canApproveCompOff && (
        <CompOffCreditsSection
          creditsQuery={creditsQuery}
          nameById={nameById}
          approveCreditAct={approveCreditAct}
        />
      )}

      {skipLevel.length > 0 && (
        <SkipLevelSection
          skipLevel={skipLevel}
          nameById={nameById}
          codeChip={codeChip}
          viewsFor={viewsFor}
          actOverride={actOverride}
          handleApproveWithDeferredUndo={handleApproveWithDeferredUndo}
          setRejectDialogTarget={setRejectDialogTarget}
          setSelectedPresetReason={setSelectedPresetReason}
          setSingleRejectReason={setSingleRejectReason}
        />
      )}

      {others.length > 0 && (
        <OtherRequestsSection
          others={others}
          nameById={nameById}
          codeChip={codeChip}
          viewsFor={viewsFor}
        />
      )}

      <RejectDialog
        rejectDialogTarget={rejectDialogTarget}
        setRejectDialogTarget={setRejectDialogTarget}
        selectedPresetReason={selectedPresetReason}
        setSelectedPresetReason={setSelectedPresetReason}
        singleRejectReason={singleRejectReason}
        setSingleRejectReason={setSingleRejectReason}
        visibleWaitingCount={visibleWaiting.length}
        setFocusedIndex={setFocusedIndex}
        act={act}
        actOverride={actOverride}
        cancelAct={cancelAct}
      />
    </AppShell>
  );
}
