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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { INDIAN_STATES } from "@/lib/professional-tax";

// Select items cannot use an empty value, so "no state" has its own marker.
const NO_STATE = "__no_state__";

export type LocationDraft = {
  id?: string;
  name: string;
  code: string;
  city: string;
  state: string;
};

export function LocationDialog({
  draft,
  setDraft,
  onSave,
  saving,
}: {
  draft: LocationDraft | null;
  setDraft: (d: LocationDraft | null) => void;
  onSave: (d: LocationDraft) => void;
  saving: boolean;
}) {
  return (
    <Dialog open={!!draft} onOpenChange={(open) => !open && setDraft(null)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {draft?.id ? "Edit location" : "New location"}
          </DialogTitle>
          <DialogDescription>
            A location decides which holiday calendar applies to the people
            assigned to it. Its state decides their Professional Tax.
          </DialogDescription>
        </DialogHeader>
        {draft && (
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="loc-name">Name</Label>
              <Input
                id="loc-name"
                value={draft.name}
                maxLength={100}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="loc-code">Code</Label>
              <Input
                id="loc-code"
                value={draft.code}
                maxLength={20}
                placeholder="e.g. BLR"
                onChange={(e) =>
                  setDraft({ ...draft, code: e.target.value.toUpperCase() })
                }
              />
              <p className="text-xs text-muted-foreground">
                Used in bulk uploads. Letters, digits, dashes and underscores.
              </p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="loc-city">City</Label>
                <Input
                  id="loc-city"
                  value={draft.city}
                  maxLength={100}
                  onChange={(e) => setDraft({ ...draft, city: e.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="loc-state">State</Label>
                <Select
                  value={draft.state.trim() ? draft.state : NO_STATE}
                  onValueChange={(v) =>
                    setDraft({ ...draft, state: v === NO_STATE ? "" : v })
                  }
                >
                  <SelectTrigger id="loc-state">
                    <SelectValue placeholder="Choose a state" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NO_STATE}>Not set</SelectItem>
                    {draft.state.trim() &&
                      !INDIAN_STATES.some((s) => s.name === draft.state) && (
                        <SelectItem value={draft.state}>
                          {draft.state} (as typed earlier)
                        </SelectItem>
                      )}
                    {INDIAN_STATES.map((s) => (
                      <SelectItem key={s.code} value={s.name}>
                        {s.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => setDraft(null)}>
            Cancel
          </Button>
          <Button
            onClick={() => draft && onSave(draft)}
            disabled={saving || !draft?.name.trim() || !draft?.code.trim()}
          >
            Save location
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
