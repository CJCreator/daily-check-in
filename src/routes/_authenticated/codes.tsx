import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { AppShell } from "@/components/AppShell";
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
import { Switch } from "@/components/ui/switch";
import { supabase } from "@/integrations/supabase/client";
import type { AttendanceCode, PayrollTreatment } from "@/lib/attendance";
import { contrastText } from "@/lib/attendance";
import { validateChain } from "@/lib/approval";
import { codesQuery, codeUsageQuery, meQuery } from "@/lib/data";

export const Route = createFileRoute("/_authenticated/codes")({
  head: () => ({
    meta: [
      { title: "Manage Codes — Attendance Tracker" },
      {
        name: "description",
        content:
          "Add, edit and archive the attendance status codes used across the app.",
      },
      { property: "og:title", content: "Manage Codes" },
      {
        property: "og:description",
        content:
          "Maintain attendance status codes, colours and approval flags.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: CodesPage,
});

type Draft = {
  id?: string;
  short_code: string;
  label: string;
  color: string;
  requires_approval: boolean;
  archived: boolean;
  sort_order: number;
  payroll_treatment: PayrollTreatment;
};

const BLANK: Draft = {
  short_code: "",
  label: "",
  color: "#64748b",
  requires_approval: false,
  archived: false,
  sort_order: 100,
  payroll_treatment: "paid_working",
};

function CodesPage() {
  const queryClient = useQueryClient();
  const { data: me } = useQuery(meQuery);
  const isHr = me?.roles.includes("hr_admin") ?? false;
  const { data: codes = [] } = useQuery(codesQuery);
  const { data: usage = {} } = useQuery(codeUsageQuery(codes.map((c) => c.id)));
  const [draft, setDraft] = useState<Draft | null>(null);

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["codes"] });
    queryClient.invalidateQueries({ queryKey: ["code-usage"] });
    queryClient.invalidateQueries({ queryKey: ["chains"] });
  };

  const save = useMutation({
    mutationFn: async (d: Draft) => {
      const payload = {
        short_code: d.short_code.trim().toUpperCase(),
        label: d.label.trim(),
        color: d.color,
        requires_approval: d.requires_approval,
        archived: d.archived,
        sort_order: d.sort_order,
        payroll_treatment: d.payroll_treatment,
      };
      if (!payload.short_code || !payload.label)
        throw new Error("Short code and label are required");

      let codeId = d.id;
      if (d.id) {
        const { error } = await supabase
          .from("attendance_codes")
          .update(payload)
          .eq("id", d.id);
        if (error) throw error;
      } else {
        const { data, error } = await supabase
          .from("attendance_codes")
          .insert(payload)
          .select("id")
          .single();
        if (error) throw error;
        codeId = data.id;
      }

      // Auto-scaffold default approval chain if approval required and none exists
      if (d.requires_approval && codeId) {
        const { data: existingChains, error: chainQueryErr } = await supabase
          .from("approval_chains")
          .select("id, stages:approval_chain_stages(*)")
          .eq("code_id", codeId)
          .is("team_id", null);

        if (chainQueryErr) throw chainQueryErr;

        if (!existingChains || existingChains.length === 0) {
          const defaultStages = [
            {
              stage_order: 1,
              approver_role: "team_lead" as const,
              timeout_days: 2,
            },
            {
              stage_order: 2,
              approver_role: "manager" as const,
              timeout_days: null,
            },
          ];

          const validation = validateChain(defaultStages);
          if (!validation.ok) {
            throw new Error(
              `Failed to validate default approval chain: ${validation.message}`,
            );
          }

          const { data: newChain, error: chainErr } = await supabase
            .from("approval_chains")
            .insert({ code_id: codeId, team_id: null })
            .select("id")
            .single();

          if (chainErr || !newChain) {
            throw new Error(
              `Failed to scaffold approval chain: ${chainErr?.message || "Unknown error"}`,
            );
          }

          const { error: stageErr } = await supabase
            .from("approval_chain_stages")
            .insert(
              defaultStages.map((s) => ({
                chain_id: newChain.id,
                stage_order: s.stage_order,
                approver_role: s.approver_role,
                timeout_days: s.timeout_days,
              })),
            );

          if (stageErr) {
            throw new Error(
              `Failed to scaffold approval chain stages: ${stageErr.message}`,
            );
          }
        } else if (existingChains[0]) {
          // Existing chain exists: ensure it validates cleanly
          const chain = existingChains[0];
          const chainStages = (chain.stages as any[]) ?? [];
          const validation = validateChain(chainStages);
          if (!validation.ok) {
            throw new Error(
              `Cannot require approval: Existing approval chain is invalid (${validation.message}). Configure a valid chain before enabling approval.`,
            );
          }
        }
      }
    },
    onSuccess: () => {
      refresh();
      setDraft(null);
      toast.success("Code saved");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const remove = useMutation({
    mutationFn: async (code: AttendanceCode) => {
      const { error } = await supabase
        .from("attendance_codes")
        .delete()
        .eq("id", code.id);
      if (error) throw error;
    },
    onSuccess: () => {
      refresh();
      toast.success("Code deleted");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const toggleArchive = useMutation({
    mutationFn: async (code: AttendanceCode) => {
      const { error } = await supabase
        .from("attendance_codes")
        .update({ archived: !code.archived })
        .eq("id", code.id);
      if (error) throw error;
    },
    onSuccess: refresh,
    onError: (e: Error) => toast.error(e.message),
  });

  if (!isHr) {
    return (
      <AppShell title="Manage Codes">
        <p className="text-sm text-muted-foreground">
          Only HR / Admin can configure attendance codes.
        </p>
      </AppShell>
    );
  }

  return (
    <AppShell
      title="Manage Codes"
      actions={
        <Button size="sm" onClick={() => setDraft({ ...BLANK })}>
          <Plus className="mr-1.5 size-4" /> Add code
        </Button>
      }
    >
      <DataTableFrame className="rounded-md border bg-card text-card-foreground">
        <table className="w-full text-sm">
          <thead className="bg-muted/60 text-xs">
            <tr>
              <th className="px-3 py-2 text-left font-medium text-foreground">
                Code
              </th>
              <th className="px-3 py-2 text-left font-medium text-foreground">
                Label
              </th>
              <th className="px-3 py-2 text-left font-medium text-foreground">
                Approval policy
              </th>
              <th className="px-3 py-2 text-left font-medium text-foreground">
                Payroll Treatment
              </th>
              <th className="px-3 py-2 text-left font-medium text-foreground">
                Usage count
              </th>
              <th className="px-3 py-2 text-right font-medium text-foreground">
                Actions
              </th>
            </tr>
          </thead>
          <tbody>
            {codes.map((code) => {
              const used = usage[code.id] ?? 0;
              return (
                <tr
                  key={code.id}
                  className="border-t hover:bg-muted/30 transition-colors"
                >
                  <td className="px-3 py-2">
                    <div className="flex items-center gap-2">
                      <StatusChip
                        code={code.short_code}
                        status={code.short_code}
                      />
                      {code.archived && (
                        <StatusChip variant="neutral" label="Archived" />
                      )}
                    </div>
                  </td>
                  <td className="px-3 py-2 font-medium text-foreground">
                    {code.label}
                  </td>
                  <td className="px-3 py-2 text-muted-foreground text-xs">
                    {code.requires_approval ? (
                      <StatusChip variant="warning" label="Approval required" />
                    ) : (
                      "Direct check-in"
                    )}
                  </td>
                  <td className="px-3 py-2 text-xs">
                    {code.payroll_treatment === "paid_non_working" ? (
                      <span className="rounded bg-sky-100 dark:bg-sky-950/60 px-1.5 py-0.5 font-medium text-sky-800 dark:text-sky-300">
                        Paid (Non-working)
                      </span>
                    ) : code.payroll_treatment === "leave_deduction" ? (
                      <span className="rounded bg-purple-100 dark:bg-purple-950/60 px-1.5 py-0.5 font-medium text-purple-800 dark:text-purple-300">
                        Leave deduction
                      </span>
                    ) : code.payroll_treatment === "unpaid_loss_of_pay" ? (
                      <span className="rounded bg-rose-100 dark:bg-rose-950/60 px-1.5 py-0.5 font-medium text-rose-800 dark:text-rose-300">
                        Unpaid / LOP
                      </span>
                    ) : (
                      <span className="rounded bg-emerald-100 dark:bg-emerald-950/60 px-1.5 py-0.5 font-medium text-emerald-800 dark:text-emerald-300">
                        Paid (Working)
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2 tabular-nums text-xs text-muted-foreground">
                    {used} entries
                  </td>
                  <td className="px-3 py-2 text-right">
                    <div className="flex justify-end gap-1.5">
                      <Button
                        variant="outline"
                        size="sm"
                        className="min-h-[44px] sm:min-h-0 sm:h-8"
                        onClick={() =>
                          setDraft({
                            ...code,
                            payroll_treatment:
                              (code.payroll_treatment as PayrollTreatment) ??
                              "paid_working",
                          })
                        }
                      >
                        Edit
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        className="min-h-[44px] sm:min-h-0 sm:h-8"
                        onClick={() => toggleArchive.mutate(code)}
                      >
                        {code.archived ? "Restore" : "Archive"}
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        className="min-h-[44px] sm:min-h-0 sm:h-8"
                        disabled={used > 0}
                        title={used > 0 ? "In use — archive instead" : "Delete"}
                        onClick={() => remove.mutate(code)}
                      >
                        Delete
                      </Button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </DataTableFrame>
      <p className="mt-2.5 text-xs text-muted-foreground">
        Attendance codes actively recorded in employee entries cannot be
        permanently deleted. Archive them to prevent new entries.
      </p>

      <Dialog open={!!draft} onOpenChange={(open) => !open && setDraft(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{draft?.id ? "Edit code" : "New code"}</DialogTitle>
            <DialogDescription>
              Short label, colour, payroll treatment, and whether it needs
              approval later.
            </DialogDescription>
          </DialogHeader>
          {draft && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="short">Short code</Label>
                  <Input
                    id="short"
                    value={draft.short_code}
                    maxLength={6}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        short_code: e.target.value.toUpperCase(),
                      })
                    }
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="color">Colour</Label>
                  <Input
                    id="color"
                    type="color"
                    className="h-9 p-1"
                    value={draft.color}
                    onChange={(e) =>
                      setDraft({ ...draft, color: e.target.value })
                    }
                  />
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="label">Label</Label>
                <Input
                  id="label"
                  value={draft.label}
                  maxLength={60}
                  onChange={(e) =>
                    setDraft({ ...draft, label: e.target.value })
                  }
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="treatment">Payroll Treatment</Label>
                <Select
                  value={draft.payroll_treatment}
                  onValueChange={(val: PayrollTreatment) =>
                    setDraft({ ...draft, payroll_treatment: val })
                  }
                >
                  <SelectTrigger id="treatment">
                    <SelectValue placeholder="Select treatment" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="paid_working">
                      Paid Working Day (Present, WFH, On-Duty)
                    </SelectItem>
                    <SelectItem value="paid_non_working">
                      Paid Non-Working Day (Holiday, Week Off)
                    </SelectItem>
                    <SelectItem value="leave_deduction">
                      Leave Deduction (Deducts from Leave Balance)
                    </SelectItem>
                    <SelectItem value="unpaid_loss_of_pay">
                      Unpaid / Loss of Pay (LOP)
                    </SelectItem>
                  </SelectContent>
                </Select>
                <p className="text-[11px] text-muted-foreground">
                  Determines how this code impacts monthly pay and attendance
                  credit in payroll runs.
                </p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="order">Sort order</Label>
                <Input
                  id="order"
                  type="number"
                  value={draft.sort_order}
                  onChange={(e) =>
                    setDraft({ ...draft, sort_order: Number(e.target.value) })
                  }
                />
              </div>
              <div className="flex items-center justify-between rounded-md border px-3 py-2">
                <div>
                  <Label htmlFor="approval" className="text-sm font-normal">
                    Requires approval
                  </Label>
                  <p className="text-[11px] text-muted-foreground">
                    Auto-scaffolds a default team-lead approval route if none
                    exists.
                  </p>
                </div>
                <Switch
                  id="approval"
                  checked={draft.requires_approval}
                  onCheckedChange={(v) =>
                    setDraft({ ...draft, requires_approval: v })
                  }
                />
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setDraft(null)}>
              Cancel
            </Button>
            <Button
              onClick={() => draft && save.mutate(draft)}
              disabled={save.isPending}
            >
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}
