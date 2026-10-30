import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { AppShell } from "@/components/AppShell";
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
import { useServerFn } from "@tanstack/react-start";
import { contrastText } from "@/lib/attendance";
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
import { ROLE_LABEL, type Role } from "@/lib/roles";

export const Route = createFileRoute("/_authenticated/chains")({
  head: () => ({
    meta: [
      { title: "Approval Chains — CheckInDaily" },
      {
        name: "description",
        content:
          "Set who signs off each leave type, per team, and when a stage auto-advances.",
      },
      { property: "og:title", content: "Approval Chains" },
      {
        property: "og:description",
        content: "Sign-off stages for each leave type and team.",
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
      toast.success("Approval route saved");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const remove = useMutation({
    mutationFn: async (chainId: string) => {
      await deleteApprovalChainServer({ data: { chainId } });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["chains"] });
      queryClient.invalidateQueries({ queryKey: ["chain-impact"] });
      toast.success(
        "Team route removed — that team falls back to the default.",
      );
    },
    onError: (e: Error) => toast.error(e.message),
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
      <AppShell title="Approval Chains">
        <p className="text-sm text-muted-foreground">
          Only HR / Admin can view and change approval routes.
        </p>
      </AppShell>
    );
  }

  return (
    <AppShell title="Approval Chains">
      <p className="mb-4 text-sm text-muted-foreground">
        Each leave type has a default route for everyone, and you can give a
        team its own route that replaces it. A team lead's approval signs a
        request off. Stages with nobody available are skipped automatically.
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
                                <select
                                  className="ml-auto h-8 rounded-md border bg-background px-2 text-xs"
                                  value=""
                                  aria-label={`Add a team-specific approval route for ${code.label}`}
                                  onChange={(e) =>
                                    e.target.value &&
                                    openFor(code.id, e.target.value, null)
                                  }
                                >
                                  <option value="">Add a team route…</option>
                                  {unusedTeams.map((t) => (
                                    <option key={t.id} value={t.id}>
                                      {t.name}
                                    </option>
                                  ))}
                                </select>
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
                                            <span className="text-xs text-muted-foreground">
                                              Default org route active
                                            </span>
                                          ) : (
                                            <div className="flex flex-wrap items-center gap-1.5 text-xs">
                                              {stages.map((s, i) => (
                                                <span
                                                  key={s.id ?? i}
                                                  className="rounded border bg-muted/40 px-1.5 py-0.5 text-[11px] font-medium text-foreground"
                                                >
                                                  {i + 1}.{" "}
                                                  {ROLE_LABEL[s.approver_role]}
                                                  {s.timeout_days
                                                    ? ` (${s.timeout_days}d timeout)`
                                                    : ""}
                                                  {i === stages.length - 1
                                                    ? " (Final sign-off)"
                                                    : ""}
                                                </span>
                                              ))}
                                            </div>
                                          )}
                                          {!valid.ok && stages.length > 0 && (
                                            <div className="mt-1 text-[11px] text-destructive-text">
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
                                            {chain ? "Edit" : "Set up"}
                                          </Button>
                                          {chain && teamId && (
                                            <Button
                                              variant="ghost"
                                              size="icon"
                                              className="ml-1 size-11 min-h-[44px] min-w-[44px]"
                                              aria-label="Remove team route"
                                              onClick={() =>
                                                setChainToRemove({
                                                  id: chain.id,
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
              Approval route — {draft ? teamName(draft.teamId) : ""}
            </DialogTitle>
            <DialogDescription>
              Stages run in order. The last stage signs the request off.
            </DialogDescription>
          </DialogHeader>
          {draft && (
            <div className="space-y-3">
              {impactData && impactData.pendingCount > 0 && (
                <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-2.5 text-xs text-amber-800 dark:text-amber-300">
                  <span className="font-semibold">Impact Preview:</span>{" "}
                  {impactData.pendingCount} pending request(s) are currently
                  progressing under this route. Reducing stages or changing
                  approvers will affect these in-flight requests.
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
                    <Label className="text-xs">Approver</Label>
                    <select
                      value={stage.approver_role}
                      aria-label={`Stage ${i + 1} approver role`}
                      onChange={(e) =>
                        patch(i, { approver_role: e.target.value as Role })
                      }
                      className="h-9 w-full rounded-md border bg-background px-2 text-sm"
                    >
                      {STAGE_ROLES.map((r) => (
                        <option key={r} value={r}>
                          {ROLE_LABEL[r]}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="w-32 space-y-1">
                    <Label className="text-xs">Auto after (days)</Label>
                    <Input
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
                    aria-label="Remove stage"
                    onClick={() =>
                      setDraft({
                        ...draft,
                        stages: draft.stages.filter((_, idx) => idx !== i),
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
                <Plus className="mr-1.5 size-4" /> Add stage
              </Button>
              {!check.ok && (
                <p className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive-text">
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
              onClick={() => draft && save.mutate(draft)}
              disabled={!check.ok || save.isPending}
            >
              Save route
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Remove Team Chain Confirmation Dialog */}
      <Dialog
        open={!!chainToRemove}
        onOpenChange={(open) => !open && setChainToRemove(null)}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Remove Team Approval Route</DialogTitle>
            <DialogDescription>
              Are you sure you want to remove the custom approval route for{" "}
              {chainToRemove ? teamName(chainToRemove.teamId) : ""}? This team
              will fall back to the organization default approval route.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setChainToRemove(null)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                if (chainToRemove) {
                  remove.mutate(chainToRemove.id);
                  setChainToRemove(null);
                }
              }}
              disabled={remove.isPending}
            >
              Remove Route
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}
