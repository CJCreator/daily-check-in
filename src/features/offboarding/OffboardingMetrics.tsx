import { CheckCircle2, Clock, FileText, ShieldCheck } from "lucide-react";
import type { OffboardingState } from "./types";

export function OffboardingMetrics({ o }: { o: OffboardingState }) {
  const { noticeCount, clearanceCount, draftCount, settledCount } = o;
  return (
    <>
      {/* Metric Cards Banner */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-md border bg-card p-4 text-card-foreground">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground">
              Serving Notice
            </span>
            <Clock className="size-4 text-amber-500" />
          </div>
          <div className="mt-2 text-2xl font-bold tracking-tight">
            {noticeCount}
          </div>
          <p className="text-[11px] text-muted-foreground">
            Daily check-in active until LWD
          </p>
        </div>

        <div className="rounded-md border bg-card p-4 text-card-foreground">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground">
              Clearance Pending
            </span>
            <ShieldCheck className="size-4 text-sky-500" />
          </div>
          <div className="mt-2 text-2xl font-bold tracking-tight">
            {clearanceCount}
          </div>
          <p className="text-[11px] text-muted-foreground">
            LWD reached; hardware & dues check
          </p>
        </div>

        <div className="rounded-md border bg-card p-4 text-card-foreground">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground">
              Settlement Drafted
            </span>
            <FileText className="size-4 text-purple-500" />
          </div>
          <div className="mt-2 text-2xl font-bold tracking-tight">
            {draftCount}
          </div>
          <p className="text-[11px] text-muted-foreground">
            F&F numbers calculated; awaiting lock
          </p>
        </div>

        <div className="rounded-md border bg-card p-4 text-card-foreground">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground">
              Settled &amp; Archived
            </span>
            <CheckCircle2 className="size-4 text-emerald-500" />
          </div>
          <div className="mt-2 text-2xl font-bold tracking-tight">
            {settledCount}
          </div>
          <p className="text-[11px] text-muted-foreground">
            Locked; 90-day alumni vault
          </p>
        </div>
      </div>
    </>
  );
}
