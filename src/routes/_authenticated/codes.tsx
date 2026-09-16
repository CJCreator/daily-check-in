import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { AppShell } from "@/components/AppShell";
import { StatusChip } from "@/components/StatusChip";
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
import { Switch } from "@/components/ui/switch";
import { supabase } from "@/integrations/supabase/client";
import type { AttendanceCode } from "@/lib/attendance";
import { contrastText } from "@/lib/attendance";
import { codesQuery, codeUsageQuery, meQuery } from "@/lib/data";

export const Route = createFileRoute("/_authenticated/codes")({
  head: () => ({
    meta: [
      { title: "Manage Codes — Attendance Tracker" },
      {
        name: "description",
        content: "Add, edit and archive the attendance status codes used across the app.",
      },
      { property: "og:title", content: "Manage Codes" },
      {
        property: "og:description",
        content: "Maintain attendance status codes, colours and approval flags.",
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
};

const BLANK: Draft = {
  short_code: "",
  label: "",
  color: "#64748b",
  requires_approval: false,
  archived: false,
  sort_order: 100,
};

function CodesPage() {
  const queryClient = useQueryClient();
  const { data: me } = useQuery(meQuery);
  const isHr = me?.roles.includes("hr_admin") ?? false;
  const { data: codes = [] } = useQuery(codesQuery);
  const { data: usage = {} } = useQuery(codeUsageQuery);
  const [draft, setDraft] = useState<Draft | null>(null);

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["codes"] });
    queryClient.invalidateQueries({ queryKey: ["code-usage"] });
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
      };
      if (!payload.short_code || !payload.label)
        throw new Error("Short code and label are required");
      const { error } = d.id
        ? await supabase.from("attendance_codes").update(payload).eq("id", d.id)
        : await supabase.from("attendance_codes").insert(payload);
      if (error) throw error;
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
      const { error } = await supabase.from("attendance_codes").delete().eq("id", code.id);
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
      <div className="overflow-hidden rounded-md border bg-card text-card-foreground">
        <table className="w-full text-sm">
          <thead className="bg-muted/60 text-xs">
            <tr>
              <th className="px-3 py-2 text-left font-medium text-foreground">Code</th>
              <th className="px-3 py-2 text-left font-medium text-foreground">Label</th>
              <th className="px-3 py-2 text-left font-medium text-foreground">Approval policy</th>
              <th className="px-3 py-2 text-left font-medium text-foreground">Usage count</th>
              <th className="px-3 py-2 text-right font-medium text-foreground">Actions</th>
            </tr>
          </thead>
          <tbody>
            {codes.map((code) => {
              const used = usage[code.id] ?? 0;
              return (
                <tr key={code.id} className="border-t hover:bg-muted/30 transition-colors">
                  <td className="px-3 py-2">
                    <div className="flex items-center gap-2">
                      <StatusChip code={code.short_code} status={code.short_code} />
                      {code.archived && <StatusChip variant="neutral" label="Archived" />}
                    </div>
                  </td>
                  <td className="px-3 py-2 font-medium text-foreground">{code.label}</td>
                  <td className="px-3 py-2 text-muted-foreground text-xs">
                    {code.requires_approval ? (
                      <StatusChip variant="warning" label="Approval required" />
                    ) : (
                      "Direct check-in"
                    )}
                  </td>
                  <td className="px-3 py-2 tabular-nums text-xs text-muted-foreground">
                    {used} entries
                  </td>
                  <td className="px-3 py-2 text-right">
                    <div className="flex justify-end gap-1.5">
                      <Button variant="outline" size="sm" onClick={() => setDraft({ ...code })}>
                        Edit
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => toggleArchive.mutate(code)}
                      >
                        {code.archived ? "Restore" : "Archive"}
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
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
      </div>
      <p className="mt-2.5 text-xs text-muted-foreground">
        Attendance codes actively recorded in employee entries cannot be permanently deleted.
        Archive them to prevent new entries.
      </p>

      <Dialog open={!!draft} onOpenChange={(open) => !open && setDraft(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{draft?.id ? "Edit code" : "New code"}</DialogTitle>
            <DialogDescription>
              Short label, colour and whether it needs approval later.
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
                      setDraft({ ...draft, short_code: e.target.value.toUpperCase() })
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
                    onChange={(e) => setDraft({ ...draft, color: e.target.value })}
                  />
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="label">Label</Label>
                <Input
                  id="label"
                  value={draft.label}
                  maxLength={60}
                  onChange={(e) => setDraft({ ...draft, label: e.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="order">Sort order</Label>
                <Input
                  id="order"
                  type="number"
                  value={draft.sort_order}
                  onChange={(e) => setDraft({ ...draft, sort_order: Number(e.target.value) })}
                />
              </div>
              <div className="flex items-center justify-between rounded-md border px-3 py-2">
                <Label htmlFor="approval" className="text-sm font-normal">
                  Requires approval
                </Label>
                <Switch
                  id="approval"
                  checked={draft.requires_approval}
                  onCheckedChange={(v) => setDraft({ ...draft, requires_approval: v })}
                />
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setDraft(null)}>
              Cancel
            </Button>
            <Button onClick={() => draft && save.mutate(draft)} disabled={save.isPending}>
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}
