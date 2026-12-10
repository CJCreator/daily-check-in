import { useMemo, useState } from "react";
import { Boxes, Plus } from "lucide-react";
import { useQuery } from "@tanstack/react-query";

import { QueryState } from "@/components/QueryState";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { StatusChip, type StatusTone } from "@/components/StatusChip";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  ASSET_CATEGORY_LABELS,
  ASSET_STATUSES,
  ASSET_STATUS_LABELS,
  manualStatusOptions,
  type AssetStatus,
} from "@/lib/assets";
import type { AssetRow } from "@/lib/assets.functions";
import { employeesQuery } from "@/lib/data";
import { formatDateIst } from "@/lib/format";

import {
  AddAssetDialog,
  AssignDialog,
  EndAssignmentDialog,
} from "./AssetDialogs";
import { useAssetActions, useAssetRegister } from "./useAssets";

const STATUS_TONE: Record<AssetStatus, StatusTone> = {
  available: "success",
  assigned: "info",
  lost: "destructive",
  retired: "neutral",
};

export function AssetRegister() {
  const query = useAssetRegister();
  const { data: employees = [] } = useQuery(employeesQuery);
  const actions = useAssetActions();
  const [status, setStatus] = useState<string>("all");
  const [assignee, setAssignee] = useState<string>("all");
  const [adding, setAdding] = useState(false);
  const [assigning, setAssigning] = useState<AssetRow | null>(null);
  const [changing, setChanging] = useState<{
    asset: AssetRow;
    status: AssetStatus;
  } | null>(null);
  const [ending, setEnding] = useState<{
    asset: AssetRow;
    mode: "return" | "recover";
  } | null>(null);

  const holders = useMemo(() => {
    const m = new Map<string, string>();
    for (const a of query.data ?? [])
      if (a.holder) m.set(a.holder.employee_id, a.holder.employee_name);
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [query.data]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <Select value={status} onValueChange={setStatus}>
          <SelectTrigger className="w-40" aria-label="Filter by status">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All statuses</SelectItem>
            {ASSET_STATUSES.map((s) => (
              <SelectItem key={s} value={s}>
                {ASSET_STATUS_LABELS[s]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={assignee} onValueChange={setAssignee}>
          <SelectTrigger className="w-52" aria-label="Filter by assignee">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All assignees</SelectItem>
            {holders.map(([id, name]) => (
              <SelectItem key={id} value={id}>
                {name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button className="ml-auto" onClick={() => setAdding(true)}>
          <Plus className="mr-1 size-4" aria-hidden="true" /> Add asset
        </Button>
      </div>

      <QueryState
        query={query}
        empty={{
          icon: Boxes,
          heading: "No assets yet",
          subtext: "Add the first company asset to start the register.",
        }}
        loadingMessage="Loading assets"
      >
        {(rows) => {
          const shown = rows.filter(
            (r) =>
              (status === "all" || r.status === status) &&
              (assignee === "all" || r.holder?.employee_id === assignee),
          );
          if (shown.length === 0)
            return (
              <p className="rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground">
                No assets match these filters.
              </p>
            );
          return (
            <div className="overflow-x-auto rounded-md border">
              <table className="w-full text-sm">
                <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2">Tag</th>
                    <th className="px-3 py-2">Asset</th>
                    <th className="px-3 py-2">Category</th>
                    <th className="px-3 py-2">Serial</th>
                    <th className="px-3 py-2">Status</th>
                    <th className="px-3 py-2">Assigned to</th>
                    <th className="px-3 py-2 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((a) => (
                    <tr key={a.id} className="border-t">
                      <td className="px-3 py-2 font-medium">{a.tag}</td>
                      <td className="px-3 py-2">{a.name}</td>
                      <td className="px-3 py-2">
                        {ASSET_CATEGORY_LABELS[a.category] ?? a.category}
                      </td>
                      <td className="px-3 py-2">{a.serial_number ?? "—"}</td>
                      <td className="px-3 py-2">
                        <StatusChip
                          tone={STATUS_TONE[a.status]}
                          label={ASSET_STATUS_LABELS[a.status]}
                        />
                      </td>
                      <td className="px-3 py-2">
                        {a.holder
                          ? `${a.holder.employee_name} since ${formatDateIst(a.holder.assigned_on)}`
                          : "—"}
                      </td>
                      <td className="px-3 py-2">
                        <div className="flex flex-wrap justify-end gap-2">
                          {a.status === "available" && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => setAssigning(a)}
                            >
                              Assign
                            </Button>
                          )}
                          {a.status === "assigned" && (
                            <>
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() =>
                                  setEnding({ asset: a, mode: "return" })
                                }
                              >
                                Return
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() =>
                                  setEnding({ asset: a, mode: "recover" })
                                }
                              >
                                Record recovery
                              </Button>
                            </>
                          )}
                          {manualStatusOptions(a.status).length > 0 && (
                            <Select
                              value=""
                              onValueChange={(s: AssetStatus) =>
                                setChanging({ asset: a, status: s })
                              }
                            >
                              <SelectTrigger
                                className="h-8 w-32 text-xs max-md:h-11"
                                aria-label={`Change status of ${a.tag}`}
                              >
                                <SelectValue placeholder="Set status" />
                              </SelectTrigger>
                              <SelectContent>
                                {manualStatusOptions(a.status).map((s) => (
                                  <SelectItem key={s} value={s}>
                                    {ASSET_STATUS_LABELS[s]}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }}
      </QueryState>

      <ConfirmDialog
        open={!!changing}
        onOpenChange={(o) => !o && setChanging(null)}
        title={
          changing
            ? `Mark ${changing.asset.name} (${changing.asset.tag}) as ${ASSET_STATUS_LABELS[changing.status].toLowerCase()}?`
            : "Change asset status?"
        }
        description="The asset register and exit clearances will show the new status. You can change it again later."
        confirmLabel="Change status"
        tone={changing?.status === "available" ? "default" : "destructive"}
        onConfirm={async () => {
          if (!changing) return;
          await actions.setStatus.mutateAsync({
            data: { asset_id: changing.asset.id, status: changing.status },
          });
        }}
      />
      <AddAssetDialog
        open={adding}
        onOpenChange={setAdding}
        actions={actions}
      />
      <AssignDialog
        asset={assigning}
        employees={employees}
        onClose={() => setAssigning(null)}
        actions={actions}
      />
      <EndAssignmentDialog
        asset={ending?.asset ?? null}
        mode={ending?.mode ?? "return"}
        onClose={() => setEnding(null)}
        actions={actions}
      />
    </div>
  );
}
