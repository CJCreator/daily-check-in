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
            assigned to it.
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
                <Input
                  id="loc-state"
                  value={draft.state}
                  maxLength={100}
                  onChange={(e) =>
                    setDraft({ ...draft, state: e.target.value })
                  }
                />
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
