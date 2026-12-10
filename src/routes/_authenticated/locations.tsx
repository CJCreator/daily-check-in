import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Plus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { AppShell } from "@/components/AppShell";
import { QueryState } from "@/components/QueryState";
import { StatusChip } from "@/components/StatusChip";
import { Button } from "@/components/ui/button";
import { DataTableFrame } from "@/components/ui/data-table-frame";
import {
  LocationDialog,
  type LocationDraft,
} from "@/features/locations/LocationDialog";
import { meQuery } from "@/lib/data";
import { toastError } from "@/lib/friendly-error";
import {
  getLocationHeadcounts,
  saveLocation,
  setLocationActive,
} from "@/lib/locations.functions";
import { locationsQuery } from "@/lib/locations.queries";
import { holdsAtLeast } from "@/lib/permissions";

export const Route = createFileRoute("/_authenticated/locations")({
  head: () => ({
    meta: [
      { title: "Locations — CheckInDaily" },
      {
        name: "description",
        content: "Offices and the holiday calendar each one follows.",
      },
    ],
  }),
  component: LocationsPage,
});

const COLUMNS = ["Name", "Code", "City", "State", "People", "Status"];

function LocationsPage() {
  const queryClient = useQueryClient();
  const { data: me } = useQuery(meQuery);
  const canManage = holdsAtLeast(me?.roles ?? [], "policies.manage", "org");
  const [draft, setDraft] = useState<LocationDraft | null>(null);

  const saveFn = useServerFn(saveLocation);
  const activeFn = useServerFn(setLocationActive);
  const headcountsFn = useServerFn(getLocationHeadcounts);

  const locations = useQuery(locationsQuery);
  const headcounts = useQuery({
    queryKey: ["location-headcounts"],
    queryFn: () => headcountsFn(),
    enabled: canManage,
  });

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["locations"] });
    queryClient.invalidateQueries({ queryKey: ["location-headcounts"] });
  };

  const save = useMutation({
    mutationFn: (d: LocationDraft) =>
      saveFn({
        data: {
          ...(d.id ? { id: d.id } : {}),
          name: d.name,
          code: d.code,
          city: d.city,
          state: d.state,
        },
      }),
    onSuccess: () => {
      refresh();
      setDraft(null);
      toast.success("Location saved");
    },
    onError: (e: unknown) => toastError(e),
  });

  const setActive = useMutation({
    mutationFn: (v: { id: string; active: boolean }) => activeFn({ data: v }),
    onSuccess: (_r, v) => {
      refresh();
      toast.success(v.active ? "Location activated" : "Location deactivated");
    },
    onError: (e: unknown) => toastError(e),
  });

  return (
    <AppShell
      title="Locations"
      actions={
        canManage ? (
          <Button
            size="sm"
            onClick={() =>
              setDraft({ name: "", code: "", city: "", state: "" })
            }
          >
            <Plus className="mr-1.5 size-4" /> Add location
          </Button>
        ) : undefined
      }
    >
      {me && !canManage ? (
        <p className="text-sm text-muted-foreground">
          You do not have access to manage locations.
        </p>
      ) : (
        <>
          <p className="mb-4 text-xs text-muted-foreground">
            Each person belongs to one location. Company holidays can apply to
            every location or to a single one. A location that still has active
            employees cannot be deactivated.
          </p>
          <QueryState query={locations}>
            {(rows) => (
              <DataTableFrame className="rounded-md border bg-card text-card-foreground">
                <table className="w-full text-sm">
                  <thead className="bg-muted/60 text-xs">
                    <tr>
                      {COLUMNS.map((h) => (
                        <th
                          key={h}
                          className="px-3 py-2 text-left font-medium text-foreground"
                        >
                          {h}
                        </th>
                      ))}
                      <th className="px-3 py-2 text-right font-medium text-foreground">
                        Actions
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((l) => {
                      const people = headcounts.data?.[l.id] ?? 0;
                      return (
                        <tr key={l.id} className="border-t hover:bg-muted/30">
                          <td className="px-3 py-2 font-medium">{l.name}</td>
                          <td className="px-3 py-2 tabular-nums">{l.code}</td>
                          <td className="px-3 py-2 text-muted-foreground">
                            {l.city || "-"}
                          </td>
                          <td className="px-3 py-2 text-muted-foreground">
                            {l.state || "-"}
                          </td>
                          <td className="px-3 py-2 tabular-nums">{people}</td>
                          <td className="px-3 py-2">
                            <StatusChip
                              status={l.active ? "active" : "inactive"}
                              label={l.active ? "Active" : "Inactive"}
                            />
                          </td>
                          <td className="px-3 py-2 text-right">
                            <div className="flex items-center justify-end gap-1.5">
                              <Button
                                variant="outline"
                                size="sm"
                                aria-label={`Edit location: ${l.name}`}
                                onClick={() =>
                                  setDraft({
                                    id: l.id,
                                    name: l.name,
                                    code: l.code,
                                    city: l.city,
                                    state: l.state,
                                  })
                                }
                              >
                                Edit
                              </Button>
                              <Button
                                variant="outline"
                                size="sm"
                                disabled={
                                  setActive.isPending ||
                                  (l.active && people > 0)
                                }
                                aria-describedby={
                                  l.active && people > 0
                                    ? `loc-note-${l.id}`
                                    : undefined
                                }
                                onClick={() =>
                                  setActive.mutate({
                                    id: l.id,
                                    active: !l.active,
                                  })
                                }
                              >
                                {l.active ? "Deactivate" : "Activate"}
                              </Button>
                              {l.active && people > 0 && (
                                <span
                                  id={`loc-note-${l.id}`}
                                  className="self-center text-xs text-muted-foreground"
                                >
                                  Move the active employees to another location
                                  first.
                                </span>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </DataTableFrame>
            )}
          </QueryState>
        </>
      )}
      <LocationDialog
        draft={draft}
        setDraft={setDraft}
        onSave={(d) => save.mutate(d)}
        saving={save.isPending}
      />
    </AppShell>
  );
}
