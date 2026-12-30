import { ConfirmDialog } from "@/components/ConfirmDialog";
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
import { formatDateIst } from "@/lib/format";
import type { CompanyHoliday } from "@/lib/holidays.functions";
import type { Location } from "@/lib/locations";

import type { Draft, ImportRow } from "./types";

interface PendingMutation<T> {
  isPending: boolean;
  mutate: (value: T) => void;
  mutateAsync: (value: T) => Promise<unknown>;
}

export function HolidayDialogs({
  selectedYear,
  draft,
  setDraft,
  saveMutation,
  importPreview,
  importRefused,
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
  importRefused: string[];
  setImportPreview: (rows: ImportRow[] | null) => void;
  bulkMutation: PendingMutation<ImportRow[]>;
  holidayToDelete: CompanyHoliday | null;
  setHolidayToDelete: (h: CompanyHoliday | null) => void;
  deleteMutation: PendingMutation<string>;
}) {
  return (
    <>
      <Dialog open={!!draft} onOpenChange={(open) => !open && setDraft(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {draft?.id ? "Edit holiday" : "New holiday"}
            </DialogTitle>
            <DialogDescription>
              Configure an official company holiday for {selectedYear}.
            </DialogDescription>
          </DialogHeader>
          {draft && (
            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="hdate">Holiday date</Label>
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
                <Label htmlFor="hname">Holiday name</Label>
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
                    Optional holiday
                  </Label>
                  <p className="text-xs text-muted-foreground">
                    Employees only get an optional holiday if they ask for it
                    and it is approved.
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
              loading={saveMutation.isPending}
              onClick={() => draft && saveMutation.mutate(draft)}
            >
              Save holiday
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={!!importPreview}
        onOpenChange={(open) => !open && setImportPreview(null)}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Import holidays: preview</DialogTitle>
            <DialogDescription>
              Found {importPreview?.length ?? 0} holidays in the spreadsheet.
              Check them, then confirm.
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
          {importRefused.length > 0 && (
            <div
              role="alert"
              className="max-h-32 overflow-y-auto rounded border border-destructive/40 p-2 text-xs"
            >
              <p className="font-medium">
                {importRefused.length} row(s) will not be imported. Fix them in
                the spreadsheet and import again.
              </p>
              <ul className="mt-1 list-disc pl-4">
                {importRefused.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </div>
          )}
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
                      <td className="p-2 tabular-nums">
                        {formatDateIst(h.holiday_date)}
                      </td>
                      <td className="p-2 font-medium">{h.name}</td>
                      <td className="p-2">
                        {h.is_optional ? "Optional" : "Company holiday"}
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
              loading={bulkMutation.isPending}
              disabled={!importPreview?.length}
              onClick={() =>
                importPreview && bulkMutation.mutate(importPreview)
              }
            >
              Import {importPreview?.length} holidays
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={!!holidayToDelete}
        onOpenChange={(open) => !open && setHolidayToDelete(null)}
        title={`Delete ${holidayToDelete?.name ?? "this holiday"}?`}
        description={`This removes ${holidayToDelete?.name ?? "the holiday"} on ${formatDateIst(holidayToDelete?.holiday_date)} from the company calendar.`}
        tone="destructive"
        irreversible
        confirmLabel="Delete holiday"
        onConfirm={async () => {
          if (holidayToDelete)
            await deleteMutation.mutateAsync(holidayToDelete.id);
        }}
      />
    </>
  );
}
