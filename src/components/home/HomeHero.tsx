import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Briefcase, Building2, Calendar, CheckCircle2, AlertCircle } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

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

  const formattedDate = new Date().toLocaleDateString("en-US", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });

  return (
    <>
      {/* Visual Confidence Centerpiece: The Daily Operational Masthead */}
      <div className="rounded-md border border-border border-l-4 border-l-primary bg-card p-4 text-card-foreground shadow-none">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-base font-semibold tracking-tight text-foreground">
                {formattedDate}
              </span>
              <span className="rounded border border-border/80 bg-muted/60 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground select-none">
                IST • Asia/Kolkata
              </span>
            </div>

            {myTodayEntry ? (
              <div className="flex flex-wrap items-center gap-2">
                <CheckCircle2 className="size-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span className="text-sm font-medium tracking-tight text-foreground">
                  Marked as {myCode?.label ?? myCode?.short_code ?? "Present"}
                </span>
                {myCode && <StatusChip code={myCode.short_code} status={myCode.short_code} />}
                {myTodayEntry.approval_state !== "approved" ? (
                  <StatusChip status="applied" label="Awaiting Approval" />
                ) : (
                  <StatusChip status="approved" label="Confirmed" />
                )}
                {myTodayEntry.created_at && (
                  <span className="text-[11px] tabular-nums text-muted-foreground">
                    at {new Date(myTodayEntry.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                  </span>
                )}
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <AlertCircle className="size-4 text-amber-600 dark:text-amber-400 shrink-0" />
                <span className="text-sm font-medium text-foreground">
                  Unmarked for today. Select your attendance status below.
                </span>
              </div>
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
                    Mark Present (Office)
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
              Apply for Leave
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
                        ? "border-primary bg-primary/5 font-semibold text-foreground"
                        : "hover:bg-accent text-foreground"
                    }`}
                  >
                    <span>{code.label}</span>
                    <StatusChip code={code.short_code} status={code.short_code} />
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1">
              <Label htmlFor="leave-note" className="text-xs">
                Reason (optional)
              </Label>
              <Input
                id="leave-note"
                maxLength={200}
                value={leaveNote}
                onChange={(e) => setLeaveNote(e.target.value)}
                placeholder="Brief context for your manager"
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
