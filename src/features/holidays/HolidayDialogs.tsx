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
import { LocationSelect } from "@/features/locations/LocationSelect";
import type { CompanyHoliday } from "@/lib/holidays.functions";
import type { Location } from "@/lib/locations";

import type { Draft, ImportRow } from "./types";

interface PendingMutation<T> {
  isPending: boolean;
  mutate: (value: T) => void;
}

export function HolidayDialogs({
  selectedYear,
  draft,
  setDraft,
  saveMutation,
  importPreview,
  setImportPreview,
  bulkMutation,
  holidayToDelete,
  setHolidayToDelete,
  deleteMutation,
  locations,
  importLocationId,
  setImportLocationId,
}: {
  locations: Location[];
  importLocationId: string;
  setImportLocationId: (id: string) => void;
  selectedYear: number;
  draft: Draft | null;
  setDraft: (d: Draft | null) => void;
  saveMutation: PendingMutation<Draft>;
  importPreview: ImportRow[] | null;
  setImportPreview: (rows: ImportRow[] | null) => void;
  bulkMutation: PendingMutation<ImportRow[]>;
  holidayToDelete: CompanyHoliday | null;
  setHolidayToDelete: (h: CompanyHoliday | null) => void;
  deleteMutation: PendingMutation<string>;
}) {
  return (
    <>
      {/* Edit / Add Dialog */}
      <Dialog open={!!draft} onOpenChange={(open) => !open && setDraft(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {draft?.id ? "Edit Holiday" : "New Holiday"}
            </DialogTitle>
            <DialogDescription>
              Configure an official company holiday for {selectedYear}.
            </DialogDescription>
          </DialogHeader>
          {draft && (
            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="hdate">Holiday Date</Label>
                <Input
                  id="hdate"
                  type="date"
                  value={draft.holiday_date}
                  onChange={(e) =>
                    setDraft({ ...draft, holiday_date: e.target.value })
                  }
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="hloc">Applies to</Label>
                <LocationSelect
                  id="hloc"
                  value={draft.location_id ?? ""}
                  onChange={(v) =>
                    setDraft({ ...draft, location_id: v || null })
                  }
                  locations={locations}
                  allLabel="All locations"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="hname">Holiday Name</Label>
                <Input
                  id="hname"
                  value={draft.name}
                  placeholder="e.g. Diwali, Independence Day"
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                />
              </div>
              <div className="flex items-center justify-between rounded-md border p-3">
                <div className="space-y-0.5">
                  <Label htmlFor="hopt" className="text-sm font-medium">
                    Optional / Restricted Holiday
                  </Label>
                  <p className="text-xs text-muted-foreground">
                    Optional holidays are not auto-credited unless individually
                    opted.
                  </p>
                </div>
                <Switch
                  id="hopt"
                  checked={draft.is_optional}
                  onCheckedChange={(checked) =>
                    setDraft({ ...draft, is_optional: checked })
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
              onClick={() => draft && saveMutation.mutate(draft)}
              disabled={saveMutation.isPending}
            >
              Save Holiday
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Bulk Import Preview Dialog */}
      <Dialog
        open={!!importPreview}
        onOpenChange={(open) => !open && setImportPreview(null)}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Import Holidays Preview</DialogTitle>
            <DialogDescription>
              Found {importPreview?.length ?? 0} holidays in spreadsheet. Review
              and confirm import.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="himportloc">Applies to</Label>
            <LocationSelect
              id="himportloc"
              value={importLocationId}
              onChange={setImportLocationId}
              locations={locations}
              allLabel="All locations"
            />
          </div>
          {importPreview && (
            <div className="max-h-60 overflow-y-auto rounded border">
              <table className="w-full text-xs">
                <thead className="bg-muted/60 sticky top-0">
                  <tr>
                    <th className="p-2 text-left">Date</th>
                    <th className="p-2 text-left">Name</th>
                    <th className="p-2 text-left">Type</th>
                  </tr>
                </thead>
                <tbody>
                  {importPreview.map((h, i) => (
                    <tr key={i} className="border-t">
                      <td className="p-2 tabular-nums">{h.holiday_date}</td>
                      <td className="p-2 font-medium">{h.name}</td>
                      <td className="p-2">
                        {h.is_optional ? "Optional" : "Mandatory"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setImportPreview(null)}>
              Cancel
            </Button>
            <Button
              disabled={bulkMutation.isPending}
              onClick={() =>
                importPreview && bulkMutation.mutate(importPreview)
              }
            >
              Confirm Import ({importPreview?.length})
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation Dialog */}
      <Dialog
        open={!!holidayToDelete}
        onOpenChange={(open) => !open && setHolidayToDelete(null)}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Delete Company Holiday</DialogTitle>
            <DialogDescription>
              Are you sure you want to delete {holidayToDelete?.name} on{" "}
              {holidayToDelete?.holiday_date}? This action cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setHolidayToDelete(null)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                if (holidayToDelete) {
                  deleteMutation.mutate(holidayToDelete.id);
                  setHolidayToDelete(null);
                }
              }}
              disabled={deleteMutation.isPending}
            >
              Delete Holiday
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
