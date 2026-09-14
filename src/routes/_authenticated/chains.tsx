import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { AppShell } from "@/components/AppShell";
import { Button } from "@/components/ui/button";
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
import { supabase } from "@/integrations/supabase/client";
import { contrastText } from "@/lib/attendance";
import { isFinalizingRole, validateChain, type ChainStage } from "@/lib/approval";
import { chainsQuery, codesQuery, isHrAdmin, meQuery } from "@/lib/data";
import { ROLE_LABEL, type Role } from "@/lib/roles";

export const Route = createFileRoute("/_authenticated/chains")({
  head: () => ({
    meta: [
      { title: "Approval Chains — Attendance Tracker" },
      {
        name: "description",
        content: "Configure who signs off each leave type and after how many days a stage auto-advances.",
      },
      { property: "og:title", content: "Approval Chains" },
      { property: "og:description", content: "Set the sign-off stages for each leave type." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: ChainsPage,
});

const STAGE_ROLES: Role[] = ["team_lead", "manager", "hr_admin"];

type Draft = { codeId: string; chainId: string | null; stages: ChainStage[] };

function ChainsPage() {
  const queryClient = useQueryClient();
  const { data: me } = useQuery(meQuery);
  const { data: codes = [] } = useQuery(codesQuery);
  const { data: chains = [] } = useQuery(chainsQuery);
  const [draft, setDraft] = useState<Draft | null>(null);
  const isHr = isHrAdmin(me?.roles ?? []);

  const approvalCodes = codes.filter((c) => c.requires_approval && !c.archived);
  const chainByCode = new Map(chains.map((c) => [c.code_id, c]));
  const check = draft ? validateChain(draft.stages) : { ok: true as const };

  const save = useMutation({
    mutationFn: async (d: Draft) => {
      const result = validateChain(d.stages);
      if (!result.ok) throw new Error(result.message ?? "Invalid approval chain.");

      let chainId = d.chainId;
      if (!chainId) {
        const { data, error } = await supabase
          .from("approval_chains")
          .insert({ code_id: d.codeId })
          .select("id")
          .single();
        if (error) throw error;
        chainId = data.id;
      }
      const wipe = await supabase.from("approval_chain_stages").delete().eq("chain_id", chainId);
      if (wipe.error) throw wipe.error;

      const rows = d.stages.map((s, i) => ({
        chain_id: chainId!,
        stage_order: i + 1,
        approver_role: s.approver_role,
        timeout_days: s.timeout_days,
      }));
      const { error } = await supabase.from("approval_chain_stages").insert(rows);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["chains"] });
      setDraft(null);
      toast.success("Approval chain saved");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  function openFor(codeId: string) {
    const existing = chainByCode.get(codeId);
    setDraft({
      codeId,
      chainId: existing?.id ?? null,
      stages: existing?.stages.length
        ? existing.stages.map((s) => ({ ...s }))
        : [{ stage_order: 1, approver_role: "manager", timeout_days: null }],
    });
  }

  function patch(index: number, change: Partial<ChainStage>) {
    if (!draft) return;
    const stages = draft.stages.map((s, i) => (i === index ? { ...s, ...change } : s));
    setDraft({ ...draft, stages });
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
        Every chain must finish with a Manager or HR / Admin stage. Team-lead approvals move a request
        forward but never turn it into an approved day on their own.
      </p>

      <div className="overflow-hidden rounded-lg border bg-card">
        <table className="w-full text-sm">
          <thead className="bg-muted/60 text-xs">
            <tr>
              <th className="px-3 py-2 text-left font-medium">Code</th>
              <th className="px-3 py-2 text-left font-medium">Stages</th>
              <th className="px-3 py-2 text-right font-medium">Actions</th>
            </tr>
          </thead>
          <tbody>
            {approvalCodes.map((code) => {
              const chain = chainByCode.get(code.id);
              const stages = chain?.stages ?? [];
              const valid = validateChain(stages);
              return (
                <tr key={code.id} className="border-t">
                  <td className="px-3 py-2">
                    <span
                      className="inline-flex min-w-10 justify-center rounded px-1.5 py-0.5 text-xs font-semibold"
                      style={{ backgroundColor: code.color, color: contrastText(code.color) }}
                    >
                      {code.short_code}
                    </span>
                    <span className="ml-2 text-muted-foreground">{code.label}</span>
                  </td>
                  <td className="px-3 py-2">
                    {stages.length === 0 ? (
                      <span className="text-muted-foreground">No chain configured</span>
                    ) : (
                      <div className="flex flex-wrap items-center gap-1.5 text-xs">
                        {stages.map((s, i) => (
                          <span key={s.id ?? i} className="rounded border px-1.5 py-0.5">
                            {i + 1}. {ROLE_LABEL[s.approver_role]}
                            {s.timeout_days ? ` · ${s.timeout_days}d` : ""}
                            {isFinalizingRole(s.approver_role) && i === stages.length - 1 ? " · finalizes" : ""}
                          </span>
                        ))}
                      </div>
                    )}
                    {!valid.ok && stages.length > 0 && (
                      <div className="mt-1 text-[11px] text-destructive">{valid.message}</div>
                    )}
                  </td>
                  <td className="px-3 py-2 text-right">
                    <Button variant="outline" size="sm" onClick={() => openFor(code.id)}>
                      {chain ? "Edit chain" : "Set up chain"}
                    </Button>
                  </td>
                </tr>
              );
            })}
            {approvalCodes.length === 0 && (
              <tr>
                <td className="px-3 py-6 text-muted-foreground" colSpan={3}>
                  No status codes are marked as requiring approval yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <Dialog open={!!draft} onOpenChange={(open) => !open && setDraft(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Approval chain</DialogTitle>
            <DialogDescription>
              Stages run in order. The final stage must be Manager or HR / Admin.
            </DialogDescription>
          </DialogHeader>
          {draft && (
            <div className="space-y-2">
              {draft.stages.map((stage, i) => (
                <div key={i} className="flex items-end gap-2 rounded-md border p-2">
                  <div className="w-6 pb-2 text-xs text-muted-foreground">{i + 1}</div>
                  <div className="flex-1 space-y-1">
                    <Label className="text-xs">Approver</Label>
                    <select
                      value={stage.approver_role}
                      onChange={(e) => patch(i, { approver_role: e.target.value as Role })}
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
                        patch(i, { timeout_days: e.target.value ? Number(e.target.value) : null })
                      }
                    />
                  </div>
                  <Button
                    variant="outline"
                    size="icon"
                    className="mb-0.5"
                    aria-label="Remove stage"
                    onClick={() =>
                      setDraft({ ...draft, stages: draft.stages.filter((_, idx) => idx !== i) })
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
                <p className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive">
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
              Save chain
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}
