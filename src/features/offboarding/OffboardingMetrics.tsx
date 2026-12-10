import { CheckCircle2, Clock, FileText, ShieldCheck } from "lucide-react";
import type { OffboardingState } from "./types";

export function OffboardingMetrics({ o }: { o: OffboardingState }) {
  const {
    noticeCount,
    clearanceCount,
    draftCount,
    settledCount,
    alumniPortalDays,
  } = o;
  return (
    <>
      {/* Metric Cards Banner */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-md border bg-card p-4 text-card-foreground">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground">
              Serving notice
            </span>
            <Clock className="size-4 text-warning-text" />
          </div>
          <div className="mt-2 text-2xl font-bold tracking-tight">
            {noticeCount}
          </div>
          <p className="text-xs text-muted-foreground">
            Can still check in until the last working day
          </p>
        </div>

        <div className="rounded-md border bg-card p-4 text-card-foreground">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground">
              Clearance pending
            </span>
            <ShieldCheck className="size-4 text-info-text" />
          </div>
          <div className="mt-2 text-2xl font-bold tracking-tight">
            {clearanceCount}
          </div>
          <p className="text-xs text-muted-foreground">
            Last working day reached. Assets and dues are being checked
          </p>
        </div>

        <div className="rounded-md border bg-card p-4 text-card-foreground">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground">
              Settlement drafted
            </span>
            <FileText className="size-4 text-muted-foreground" />
          </div>
          <div className="mt-2 text-2xl font-bold tracking-tight">
            {draftCount}
          </div>
          <p className="text-xs text-muted-foreground">
            Final settlement worked out, waiting to be locked
          </p>
        </div>

        <div className="rounded-md border bg-card p-4 text-card-foreground">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground">
              Settled and archived
            </span>
            <CheckCircle2 className="size-4 text-success-text" />
          </div>
          <div className="mt-2 text-2xl font-bold tracking-tight">
            {settledCount}
          </div>
          <p className="text-xs text-muted-foreground">
            {alumniPortalDays != null
              ? `Locked. Former employees keep access for ${alumniPortalDays} days`
              : "Locked. Former employees keep limited access"}
          </p>
        </div>
      </div>
    </>
  );
}
