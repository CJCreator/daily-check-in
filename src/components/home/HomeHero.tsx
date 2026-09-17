import { Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  Briefcase,
  Building2,
  Calendar,
  CheckCircle2,
  AlertCircle,
  Award,
  Download,
  FileText,
} from "lucide-react";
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
import {
  getMyFnfSettlement,
  renderFnfStatementPdf,
  renderRelievingLetterPdf,
  renderNoDuesCertificatePdf,
} from "@/lib/fnf.functions";
import { isoDate } from "@/lib/month";

export function HomeHero() {
  const queryClient = useQueryClient();
  const today = isoDate(new Date());
  const { data: me } = useQuery(meQuery);
  const employeeId = me?.employee?.id;
  const isSettled = me?.employee?.offboarding_status === "settled_and_archived";

  const fetchMySettlement = useServerFn(getMyFnfSettlement);
  const { data: myFnfData } = useQuery({
    queryKey: ["my-fnf-settlement"],
    queryFn: () => fetchMySettlement(),
    enabled: !!isSettled,
  });

  const downloadFnfPdf = useServerFn(renderFnfStatementPdf);
  const downloadRelievingPdf = useServerFn(renderRelievingLetterPdf);
  const downloadNoDuesPdf = useServerFn(renderNoDuesCertificatePdf);

  const [downloadingDoc, setDownloadingDoc] = useState<string | null>(null);

  const { data: codes = [] } = useQuery(codesQuery);
  const { data: todayEntries = [] } = useQuery(dayEntriesQuery(today));
  const apply = useServerFn(submitLeaveRequest);

  const [leaveModalOpen, setLeaveModalOpen] = useState(false);
  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState(today);
  const [selectedCodeId, setSelectedCodeId] = useState<string>("");
  const [leaveNote, setLeaveNote] = useState("");

  const handleDownload = async (type: "fnf" | "relieving" | "nodues") => {
    if (!myFnfData?.settlement?.id) {
      toast.error("Settlement record not found.");
      return;
    }
    setDownloadingDoc(type);
    try {
      let res;
      if (type === "fnf") {
        res = await downloadFnfPdf({ data: { settlement_id: myFnfData.settlement.id } });
      } else if (type === "relieving") {
        res = await downloadRelievingPdf({ data: { settlement_id: myFnfData.settlement.id } });
      } else {
        res = await downloadNoDuesPdf({ data: { settlement_id: myFnfData.settlement.id } });
      }

      const byteCharacters = atob(res.pdfBase64);
      const byteNumbers = new Array(byteCharacters.length);
      for (let i = 0; i < byteCharacters.length; i++) {
        byteNumbers[i] = byteCharacters.charCodeAt(i);
      }
      const byteArray = new Uint8Array(byteNumbers);
      const blob = new Blob([byteArray], { type: "application/pdf" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = res.filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      toast.success(`Downloaded ${res.filename}`);
    } catch (err: any) {
      toast.error(err.message || "Failed to download document");
    } finally {
      setDownloadingDoc(null);
    }
  };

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

  const formattedDate = new Date().toLocaleDateString("en-IN", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });

  if (isSettled) {
    const lwd = me?.employee?.last_working_day || me?.employee?.exit_date || "N/A";
    const hasSettlement = !!myFnfData?.settlement;
    return (
      <div className="rounded-md border border-amber-500/40 border-l-4 border-l-amber-500 bg-card p-5 text-card-foreground shadow-none space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span className="rounded border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-xs font-semibold text-amber-700 dark:text-amber-300">
                Alumni Separation Vault
              </span>
              <span className="text-xs text-muted-foreground">
                90-Day Read-Only Record Retention
              </span>
            </div>
            <h2 className="text-base font-semibold text-foreground">
              Official Separation &amp; Exit Artifacts
            </h2>
            <p className="text-xs text-muted-foreground max-w-2xl">
              Your tenure has officially concluded with Last Working Day (LWD) recorded as{" "}
              <strong className="text-foreground">{lwd}</strong>. Daily attendance check-in is
              retired. Your official Full &amp; Final settlement statement, relieving letter, and
              clearance certificate are available below.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" asChild>
              <Link to="/my-payslips">
                <FileText className="size-3.5 mr-1.5" /> Past Payslips
              </Link>
            </Button>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-3 pt-1">
          <div className="rounded border bg-muted/30 p-3.5 flex flex-col justify-between space-y-3">
            <div>
              <div className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                <FileText className="size-3.5 text-primary" /> F&amp;F Statement
              </div>
              <p className="text-[11px] text-muted-foreground mt-1">
                Itemized breakup of prorated wages, leave encashment, statutory gratuity, and
                deductions.
              </p>
            </div>
            <Button
              size="sm"
              variant="outline"
              disabled={downloadingDoc === "fnf" || !hasSettlement}
              onClick={() => handleDownload("fnf")}
              className="w-full text-xs gap-1.5"
            >
              <Download className="size-3.5" />
              {downloadingDoc === "fnf" ? "Generating..." : "Download Statement"}
            </Button>
          </div>

          <div className="rounded border bg-muted/30 p-3.5 flex flex-col justify-between space-y-3">
            <div>
              <div className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                <Award className="size-3.5 text-emerald-600 dark:text-emerald-400" /> Relieving
                Certificate
              </div>
              <p className="text-[11px] text-muted-foreground mt-1">
                Institutional experience and release credential certifying formal separation and
                service.
              </p>
            </div>
            <Button
              size="sm"
              variant="outline"
              disabled={downloadingDoc === "relieving" || !hasSettlement}
              onClick={() => handleDownload("relieving")}
              className="w-full text-xs gap-1.5"
            >
              <Download className="size-3.5" />
              {downloadingDoc === "relieving" ? "Generating..." : "Download Relieving Letter"}
            </Button>
          </div>

          <div className="rounded border bg-muted/30 p-3.5 flex flex-col justify-between space-y-3">
            <div>
              <div className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                <CheckCircle2 className="size-3.5 text-blue-600 dark:text-blue-400" /> No Dues
                Certificate
              </div>
              <p className="text-[11px] text-muted-foreground mt-1">
                Multi-department clearance verification certifying asset return and accounts
                reconciliation.
              </p>
            </div>
            <Button
              size="sm"
              variant="outline"
              disabled={downloadingDoc === "nodues" || !hasSettlement}
              onClick={() => handleDownload("nodues")}
              className="w-full text-xs gap-1.5"
            >
              <Download className="size-3.5" />
              {downloadingDoc === "nodues" ? "Generating..." : "Download No Dues Cert"}
            </Button>
          </div>
        </div>
      </div>
    );
  }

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
                    at{" "}
                    {new Date(myTodayEntry.created_at).toLocaleTimeString([], {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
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
                    {officeCode.label ? `Mark ${officeCode.label}` : "Mark Present"}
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
                    {wfhCode.label || "Work From Home"}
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
