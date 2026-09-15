import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Briefcase, Building2, Calendar, CheckCircle2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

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
import { supabase } from "@/integrations/supabase/client";
import { submitLeaveRequest } from "@/lib/approvals.functions";
import { codesQuery, dayEntriesQuery, meQuery } from "@/lib/data";
import { isoDate } from "@/lib/month";

export function HomeHero() {
  const queryClient = useQueryClient();
  const today = isoDate(new Date());
  const { data: me } = useQuery(meQuery);
  const employeeId = me?.employee?.id;
  const { data: codes = [] } = useQuery(codesQuery);
  const { data: todayEntries = [] } = useQuery(dayEntriesQuery(today));
  const apply = useServerFn(submitLeaveRequest);

  const [leaveModalOpen, setLeaveModalOpen] = useState(false);
  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState(today);
  const [selectedCodeId, setSelectedCodeId] = useState<string>("");
  const [leaveNote, setLeaveNote] = useState("");

  const myTodayEntry = todayEntries.find((e) => e.employee_id === employeeId);
  const codeById = new Map(codes.map((c) => [c.id, c]));
  const myCode = myTodayEntry ? codeById.get(myTodayEntry.code_id) : null;

  const officeCode = codes.find((c) => c.short_code === "P" && !c.requires_approval);
  const wfhCode = codes.find((c) => c.short_code === "WFH" && !c.requires_approval);
  const leaveCodes = codes.filter((c) => c.requires_approval && !c.archived);

  function refresh() {
    queryClient.invalidateQueries({ queryKey: ["entries"] });
    queryClient.invalidateQueries({ queryKey: ["requests"] });
  }

  const markDirect = useMutation({
    mutationFn: async (codeId: string) => {
      if (!employeeId) throw new Error("No employee record linked to your account");
      const { error } = await supabase.from("attendance_entries").upsert(
        {
          employee_id: employeeId,
          date: today,
          code_id: codeId,
          note: null,
          approval_state: "approved",
          leave_request_id: null,
        },
        { onConflict: "employee_id,date" },
      );
      if (error) throw error;
    },
    onSuccess: () => {
      refresh();
      toast.success("Attendance marked for today");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const submitLeave = useMutation({
    mutationFn: async () => {
      if (!employeeId) throw new Error("No employee record linked to your account");
      if (!selectedCodeId) throw new Error("Please select a leave code");
      if (startDate > endDate) throw new Error("Start date cannot be after end date");

      // Generate date range
      const cur = new Date(startDate);
      const end = new Date(endDate);
      const dates: string[] = [];
      while (cur <= end) {
        dates.push(isoDate(cur));
        cur.setDate(cur.getDate() + 1);
      }

      for (const d of dates) {
        await apply({ data: { date: d, codeId: selectedCodeId, note: leaveNote.trim() || null } });
      }
    },
    onSuccess: () => {
      refresh();
      setLeaveModalOpen(false);
      setLeaveNote("");
      toast.success("Leave request submitted for approval");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <>
      <div className="rounded-lg border bg-card p-4 transition-colors">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
              Today's Attendance · {today}
            </div>
            {myTodayEntry ? (
              <div className="mt-1 flex items-center gap-2">
                <CheckCircle2 className="size-4 text-emerald-600 dark:text-emerald-400" />
                <span className="text-sm font-semibold">
                  Marked as {myCode?.label ?? myCode?.short_code ?? "Present"}
                </span>
                {myTodayEntry.approval_state !== "approved" && (
                  <span className="rounded bg-amber-500/10 px-1.5 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-400">
                    Awaiting Approval
                  </span>
                )}
              </div>
            ) : (
              <div className="mt-1 text-sm font-semibold">You haven't marked attendance today.</div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!myTodayEntry && (
              <>
                {officeCode && (
                  <Button
                    size="sm"
                    disabled={markDirect.isPending}
                    onClick={() => markDirect.mutate(officeCode.id)}
                    className="gap-1.5"
                  >
                    <Building2 className="size-3.5" />
                    Mark Office
                  </Button>
                )}
                {wfhCode && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={markDirect.isPending}
                    onClick={() => markDirect.mutate(wfhCode.id)}
                    className="gap-1.5"
                  >
                    <Briefcase className="size-3.5" />
                    Work From Home
                  </Button>
                )}
              </>
            )}
            <Button
              size="sm"
              variant={myTodayEntry ? "outline" : "secondary"}
              onClick={() => {
                setSelectedCodeId(leaveCodes[0]?.id ?? "");
                setLeaveModalOpen(true);
              }}
              className="gap-1.5"
            >
              <Calendar className="size-3.5" />
              Apply Leave
            </Button>
          </div>
        </div>
      </div>

      {/* Direct Leave Application Modal */}
      <Dialog open={leaveModalOpen} onOpenChange={setLeaveModalOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Apply for Leave</DialogTitle>
            <DialogDescription>
              Submit an attendance or leave request for managerial approval.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-2">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label htmlFor="start-date" className="text-xs">
                  Start Date
                </Label>
                <Input
                  id="start-date"
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="h-8 text-xs"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="end-date" className="text-xs">
                  End Date
                </Label>
                <Input
                  id="end-date"
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="h-8 text-xs"
                />
              </div>
            </div>

            <div className="space-y-1">
              <Label className="text-xs">Leave Type</Label>
              <div className="grid grid-cols-2 gap-2">
                {leaveCodes.map((code) => (
                  <button
                    key={code.id}
                    type="button"
                    onClick={() => setSelectedCodeId(code.id)}
                    className={`flex items-center justify-between rounded-md border p-2 text-left text-xs transition-colors ${
                      selectedCodeId === code.id
                        ? "border-primary bg-primary/5 font-semibold"
                        : "hover:bg-accent"
                    }`}
                  >
                    <span>{code.label}</span>
                    <span
                      className="rounded px-1.5 py-0.5 text-[10px] font-bold"
                      style={{ backgroundColor: code.color, color: "#fff" }}
                    >
                      {code.short_code}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1">
              <Label htmlFor="leave-note" className="text-xs">
                Reason / Note (optional)
              </Label>
              <Input
                id="leave-note"
                maxLength={200}
                value={leaveNote}
                onChange={(e) => setLeaveNote(e.target.value)}
                placeholder="E.g., Doctor appointment or family travel"
                className="h-8 text-xs"
              />
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setLeaveModalOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              disabled={submitLeave.isPending || !selectedCodeId}
              onClick={() => submitLeave.mutate()}
            >
              Submit Request
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
