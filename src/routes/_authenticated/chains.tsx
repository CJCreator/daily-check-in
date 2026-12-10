import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { AccessDenied } from "@/components/AccessDenied";
import { AppShell } from "@/components/AppShell";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { QueryState } from "@/components/QueryState";
import { StatusChip } from "@/components/StatusChip";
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
import { useServerFn } from "@tanstack/react-start";

import {
  deleteApprovalChain,
  previewChainImpact,
  saveApprovalChain,
} from "@/lib/chains.functions";
import { validateChain, type ChainStage } from "@/lib/approval";
import {
  chainsQuery,
  codesQuery,
  isHrAdmin,
  meQuery,
  teamsQuery,
} from "@/lib/data";
import { plural } from "@/lib/format";
import { toastError } from "@/lib/friendly-error";
import { ROLE_LABEL, type Role } from "@/lib/roles";

export const Route = createFileRoute("/_authenticated/chains")({
  head: () => ({
    meta: [
      { title: "Approval steps — CheckInDaily" },
      {
        name: "description",
        content:
          "Set who approves each leave type, per team, and when a step moves on by itself.",
      },
      { property: "og:title", content: "Approval steps" },
      {
        property: "og:description",
        content: "Approval steps for each leave type and team.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: ChainsPage,
});

const STAGE_ROLES: Role[] = ["team_lead", "manager", "hr_admin"];

type Draft = {
  codeId: string;
  teamId: string | null;
  chainId: string | null;
  stages: ChainStage[];
};

function ChainsPage() {
  const queryClient = useQueryClient();
  const { data: me } = useQuery(meQuery);
  const codesQ = useQuery(codesQuery);
  const teamsQ = useQuery(teamsQuery);
  const chainsQ = useQuery(chainsQuery);
  const codes = codesQ.data ?? [];
  const teams = teamsQ.data ?? [];
  const chains = chainsQ.data ?? [];
  const [draft, setDraft] = useState<Draft | null>(null);
  const [chainToRemove, setChainToRemove] = useState<{
    id: string;
    codeId: string;
    teamId: string | null;
  } | null>(null);
  const isHr = isHrAdmin(me?.roles ?? []);

  const approvalCodes = codes.filter((c) => c.requires_approval && !c.archived);
  const teamName = (id: string | null) =>
    id
      ? (teams.find((t) => t.id === id)?.name ?? "Unknown team")
      : "Everyone (default)";
  const check = draft ? validateChain(draft.stages) : { ok: true as const };

  const saveApprovalChainServer = useServerFn(saveApprovalChain);
  const deleteApprovalChainServer = useServerFn(deleteApprovalChain);
  const previewChainImpactServer = useServerFn(previewChainImpact);

  const { data: impactData } = useQuery({
    queryKey: ["chain-impact", draft?.codeId, draft?.teamId],
    enabled: !!draft?.codeId,
    queryFn: async () => {
      if (!draft?.codeId) return { pendingCount: 0, requests: [] };
      return previewChainImpactServer({
        data: { codeId: draft.codeId, teamId: draft.teamId },
      });
    },
  });

  const { data: removeImpact } = useQuery({
    queryKey: ["chain-impact", chainToRemove?.codeId, chainToRemove?.teamId],
    enabled: !!chainToRemove,
    queryFn: async () => {
      if (!chainToRemove) return { pendingCount: 0, requests: [] };
      return previewChainImpactServer({
        data: { codeId: chainToRemove.codeId, teamId: chainToRemove.teamId },
      });
    },
  });

  const save = useMutation({
    mutationFn: async (d: Draft) => {
      await saveApprovalChainServer({
        data: {
          codeId: d.codeId,
          teamId: d.teamId,
          chainId: d.chainId,
          stages: d.stages,
        },
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["chains"] });
      queryClient.invalidateQueries({ queryKey: ["chain-impact"] });
      setDraft(null);
      toast.success("Approval steps saved");
    },
    onError: (e: unknown) => toastError(e),
  });

  const remove = useMutation({
    mutationFn: async (chainId: string) => {
      await deleteApprovalChainServer({ data: { chainId } });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["chains"] });
      queryClient.invalidateQueries({ queryKey: ["chain-impact"] });
      toast.success(
        "Team approval steps removed. That team now follows the default steps.",
      );
    },
    onError: (e: unknown) => toastError(e),
  });

  function openFor(
    codeId: string,
    teamId: string | null,
    chainId: string | null,
  ) {
    const existing = chains.find((c) => c.id === chainId);
    setDraft({
      codeId,
      teamId,
      chainId,
      stages: existing?.stages.length
        ? existing.stages.map((s) => ({ ...s }))
        : [
            { stage_order: 1, approver_role: "team_lead", timeout_days: 2 },
            { stage_order: 2, approver_role: "manager", timeout_days: null },
          ],
    });
  }

  function patch(index: number, change: Partial<ChainStage>) {
    if (!draft) return;
    setDraft({
      ...draft,
      stages: draft.stages.map((s, i) =>
        i === index ? { ...s, ...change } : s,
      ),
    });
  }

  if (me && !isHr) {
    return (
      <AppShell title="Approval steps">
        <AccessDenied reason="Only HR admins can view and change approval steps." />
      </AppShell>
    );
  }

  return (
    <AppShell title="Approval steps">
      <p className="mb-4 text-sm text-muted-foreground">
        Each leave type has default approval steps for everyone, and you can
        give a team its own steps that replace them. Steps run in order and the
        last step signs the request off, so it must be a Manager or HR. A step
        with nobody available is skipped automatically.
      </p>

      <div className="space-y-4">
        <QueryState
          query={codesQ}
          isEmpty={() => approvalCodes.length === 0}
          empty={{
            heading: "No status codes are marked as requiring approval yet.",
          }}
        >
          {() => (
            <QueryState query={teamsQ}>
              {() => (
                <QueryState query={chainsQ}>
                  {() => (
                    <>
                      {approvalCodes.map((code) => {
                        const forCode = chains.filter(
                          (c) => c.code_id === code.id,
                        );
                        const fallback =
                          forCode.find((c) => c.team_id === null) ?? null;
                        const overrides = forCode.filter(
                          (c) => c.team_id !== null,
                        );
                        const unusedTeams = teams.filter(
                          (t) => !overrides.some((o) => o.team_id === t.id),
                        );

                        return (
                          <div
                            key={code.id}
                            className="overflow-hidden rounded-md border bg-card text-card-foreground"
                          >
                            <div className="flex flex-wrap items-center gap-2 border-b bg-muted/40 px-3 py-2">
                              <StatusChip
                                code={code.short_code}
                                status={code.short_code}
                              />
                              <span className="text-sm font-semibold text-foreground">
                                {code.label}
                              </span>
                              {unusedTeams.length > 0 && (
                                <Select
                                  value=""
                                  onValueChange={(v) =>
                                    v && openFor(code.id, v, null)
                                  }
                                >
                                  <SelectTrigger
                                    className="ml-auto w-auto min-w-44 text-xs"
                                    aria-label={`Add team-specific approval steps for ${code.label}`}
                                  >
                                    <SelectValue placeholder="Add steps for a team…" />
                                  </SelectTrigger>
                                  <SelectContent>
                                    {unusedTeams.map((t) => (
                                      <SelectItem key={t.id} value={t.id}>
                                        {t.name}
                                      </SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                              )}
                            </div>

                            <DataTableFrame className="rounded-none border-0">
                              <table className="w-full text-sm">
                                <tbody>
                                  {[
                                    {
                                      chain: fallback,
                                      teamId: null as string | null,
                                    },
                                    ...overrides.map((c) => ({
                                      chain: c,
                                      teamId: c.team_id,
                                    })),
                                  ].map(({ chain, teamId }) => {
                                    const stages = chain?.stages ?? [];
                                    const valid = validateChain(stages);
                                    return (
                                      <tr
                                        key={teamId ?? "default"}
                                        className="border-t hover:bg-muted/30 transition-colors"
                                      >
                                        <td className="w-48 px-3 py-2 align-top font-medium text-foreground">
                                          {teamName(teamId)}
                                        </td>
                                        <td className="px-3 py-2">
                                          {stages.length === 0 ? (
                                            <StatusChip
                                              tone="warning"
                                              label="No approver set"
                                            />
                                          ) : (
                                            <div className="flex flex-wrap items-center gap-1.5 text-xs">
                                              {stages.map((s, i) => (
                                                <span
                                                  key={s.id ?? i}
                                                  className="rounded border bg-muted/40 px-1.5 py-0.5 text-xs font-medium text-foreground"
                                                >
                                                  {i + 1}.{" "}
                                                  {ROLE_LABEL[s.approver_role]}
                                                  {s.timeout_days
                                                    ? ` (moves on after ${s.timeout_days} days)`
                                                    : ""}
                                                  {i === stages.length - 1
                                                    ? " (final sign-off)"
                                                    : ""}
                                                </span>
                                              ))}
                                            </div>
                                          )}
                                          {!valid.ok && stages.length > 0 && (
                                            <div className="mt-1 text-xs text-destructive-text">
                                              {valid.message}
                                            </div>
                                          )}
                                        </td>
                                        <td className="w-40 px-3 py-2 text-right align-top">
                                          <Button
                                            variant="outline"
                                            size="sm"
                                            onClick={() =>
                                              openFor(
                                                code.id,
                                                teamId,
                                                chain?.id ?? null,
                                              )
                                            }
                                          >
                                            {chain
                                              ? "Edit steps"
                                              : "Set up steps"}
                                          </Button>
                                          {chain && teamId && (
                                            <Button
                                              variant="ghost"
                                              size="icon"
                                              className="ml-1 size-11 min-h-[44px] min-w-[44px]"
                                              aria-label={`Remove approval steps for ${teamName(teamId)}`}
                                              onClick={() =>
                                                setChainToRemove({
                                                  id: chain.id,
                                                  codeId: code.id,
                                                  teamId,
                                                })
                                              }
                                            >
                                              <Trash2 className="size-4" />
                                            </Button>
                                          )}
                                        </td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </DataTableFrame>
                          </div>
                        );
                      })}
                    </>
                  )}
                </QueryState>
              )}
            </QueryState>
          )}
        </QueryState>
      </div>

      <Dialog open={!!draft} onOpenChange={(open) => !open && setDraft(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>
              Approval steps — {draft ? teamName(draft.teamId) : ""}
            </DialogTitle>
            <DialogDescription>
              Steps run in order. The last step signs the request off.
            </DialogDescription>
          </DialogHeader>
          {draft && (
            <div className="space-y-3">
              {impactData && impactData.pendingCount > 0 && (
                <div className="rounded-md border border-warning/40 bg-warning/10 p-2.5 text-xs text-warning-text">
                  <span className="font-semibold">Impact Preview:</span>{" "}
                  {plural(impactData.pendingCount, "pending request")}{" "}
                  {impactData.pendingCount === 1 ? "is" : "are"} currently
                  moving through these steps. Removing steps or changing
                  approvers will affect them.
                </div>
              )}
              {draft.stages.map((stage, i) => (
                <div
                  key={i}
                  className="flex items-end gap-2 rounded-md border p-2"
                >
                  <div className="w-6 pb-2 text-xs text-muted-foreground">
                    {i + 1}
                  </div>
                  <div className="flex-1 space-y-1">
                    <Label htmlFor={`step-${i}-approver`} className="text-xs">
                      Approver
                    </Label>
                    <Select
                      value={stage.approver_role}
                      onValueChange={(v) =>
                        patch(i, { approver_role: v as Role })
                      }
                    >
                      <SelectTrigger id={`step-${i}-approver`}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {STAGE_ROLES.map((r) => (
                          <SelectItem key={r} value={r}>
                            {ROLE_LABEL[r]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="w-32 space-y-1">
                    <Label htmlFor={`step-${i}-timeout`} className="text-xs">
                      Move on after (days)
                    </Label>
                    <Input
                      id={`step-${i}-timeout`}
                      type="number"
                      min={1}
                      value={stage.timeout_days ?? ""}
                      placeholder="never"
                      onChange={(e) =>
                        patch(i, {
                          timeout_days: e.target.value
                            ? Number(e.target.value)
                            : null,
                        })
                      }
                    />
                  </div>
                  <Button
                    variant="outline"
                    size="icon"
                    className="mb-0.5 size-11 min-h-[44px] min-w-[44px]"
                    aria-label={`Remove step ${i + 1}`}
                    onClick={() =>
                      setDraft({
                        ...draft,
                        stages: draft.stages
                          .filter((_, idx) => idx !== i)
                          .map((s, idx) => ({ ...s, stage_order: idx + 1 })),
                      })
                    }
                  >
                    <Trash2 className="size-4" />
                  </Button>
                </div>
              ))}
              <Button
                variant="outline"
                size="sm"
                onClick={() =>
                  setDraft({
                    ...draft,
                    stages: [
                      ...draft.stages,
                      {
                        stage_order: draft.stages.length + 1,
                        approver_role: "manager",
                        timeout_days: null,
                      },
                    ],
                  })
                }
              >
                <Plus className="mr-1.5 size-4" /> Add step
              </Button>
              {!check.ok && (
                <p
                  className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive-text"
                  role="alert"
                >
                  {check.message}
                </p>
              )}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setDraft(null)}>
              Cancel
            </Button>
            <Button
              loading={save.isPending}
              onClick={() => draft && save.mutate(draft)}
              disabled={!check.ok || save.isPending}
            >
              Save steps
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={!!chainToRemove}
        onOpenChange={(open) => !open && setChainToRemove(null)}
        title={`Remove approval steps for ${chainToRemove ? teamName(chainToRemove.teamId) : ""}?`}
        description="This team will follow the default approval steps instead."
        tone="destructive"
        confirmLabel="Remove steps"
        onConfirm={async () => {
          if (chainToRemove) await remove.mutateAsync(chainToRemove.id);
        }}
      >
        {removeImpact && removeImpact.pendingCount > 0 && (
          <div className="rounded-md border border-warning/40 bg-warning/10 p-2.5 text-xs text-warning-text">
            <span className="font-semibold">Impact preview:</span>{" "}
            {plural(removeImpact.pendingCount, "pending request")}{" "}
            {removeImpact.pendingCount === 1 ? "is" : "are"} moving through
            these steps and will switch to the default steps.
          </div>
        )}
      </ConfirmDialog>
    </AppShell>
  );
}
