import type { UseMutationResult } from "@tanstack/react-query";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import type { AttendanceCode } from "@/lib/attendance";
import { formatDayShortIst } from "@/lib/format";

/** Attendance correction dialog (WP 4.3): the day being corrected, and its form. */
export function CorrectionDialog({
  correctionDay,
  setCorrectionDay,
  correctionCode,
  setCorrectionCode,
  correctionReason,
  setCorrectionReason,
  activeCodes,
  correction,
}: {
  correctionDay: string | null;
  setCorrectionDay: (day: string | null) => void;
  correctionCode: string;
  setCorrectionCode: (v: string) => void;
  correctionReason: string;
  setCorrectionReason: (v: string) => void;
  activeCodes: AttendanceCode[];
  correction: UseMutationResult<
    unknown,
    Error,
    { date: string; codeId: string; reason: string },
    unknown
  >;
}) {
  return (
    <Dialog
      open={!!correctionDay}
      onOpenChange={(open) => !open && setCorrectionDay(null)}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            Request correction for{" "}
            {correctionDay ? formatDayShortIst(correctionDay) : ""}
          </DialogTitle>
          <DialogDescription>
            Your approver decides this request. Until it is approved, the day
            stays unmarked.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="correction-code">Status for this day</Label>
            <Select value={correctionCode} onValueChange={setCorrectionCode}>
              <SelectTrigger id="correction-code" className="w-full">
                <SelectValue placeholder="Pick a status" />
              </SelectTrigger>
              <SelectContent>
                {activeCodes
                  .filter((c) => c.payroll_treatment !== "leave_deduction")
                  .map((c) => (
                    <SelectItem key={c.id} value={c.id} className="text-xs">
                      {c.short_code} — {c.label}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="correction-reason">Reason</Label>
            <Textarea
              id="correction-reason"
              value={correctionReason}
              maxLength={500}
              rows={3}
              onChange={(e) => setCorrectionReason(e.target.value)}
              placeholder="Why this day was not marked"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setCorrectionDay(null)}>
              Cancel
            </Button>
            <Button
              loading={correction.isPending}
              disabled={
                correction.isPending ||
                !correctionCode ||
                !correctionReason.trim()
              }
              onClick={() =>
                correctionDay &&
                correction.mutate({
                  date: correctionDay,
                  codeId: correctionCode,
                  reason: correctionReason.trim(),
                })
              }
            >
              Submit request
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
