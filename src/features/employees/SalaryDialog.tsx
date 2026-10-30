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

export type SalaryDraft = { id: string; name: string; amount: string };

export function SalaryDialog({
  salaryDraft,
  setSalaryDraft,
  saveSalary,
}: {
  salaryDraft: SalaryDraft | null;
  setSalaryDraft: (d: SalaryDraft | null) => void;
  saveSalary: {
    isPending: boolean;
    mutate: (v: { id: string; amount: string }) => void;
  };
}) {
  return (
    <Dialog
      open={!!salaryDraft}
      onOpenChange={(open) => !open && setSalaryDraft(null)}
    >
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Base salary</DialogTitle>
          <DialogDescription>
            {salaryDraft?.name} — used to derive per-day pay in payroll runs.
            Only HR / Admin can see this.
          </DialogDescription>
        </DialogHeader>
        {salaryDraft && (
          <div className="space-y-1.5">
            <Label htmlFor="salary">Amount per period</Label>
            <Input
              id="salary"
              type="number"
              min={0}
              step="0.01"
              value={salaryDraft.amount}
              onChange={(e) =>
                setSalaryDraft({ ...salaryDraft, amount: e.target.value })
              }
            />
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => setSalaryDraft(null)}>
            Cancel
          </Button>
          <Button
            onClick={() =>
              salaryDraft &&
              saveSalary.mutate({
                id: salaryDraft.id,
                amount: salaryDraft.amount,
              })
            }
            disabled={saveSalary.isPending}
          >
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
