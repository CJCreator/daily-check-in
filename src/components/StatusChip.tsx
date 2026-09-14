import { VISIBLE_STATUS_LABEL, type VisibleStatus } from "@/lib/approval";
import { cn } from "@/lib/utils";

const STYLES: Record<VisibleStatus, string> = {
  applied: "border-dashed bg-muted text-muted-foreground",
  approved: "border-transparent bg-foreground text-background",
  rejected: "border-destructive/40 text-destructive",
  withdrawn: "text-muted-foreground",
};

export function StatusChip({ status, className }: { status: VisibleStatus; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded border px-1.5 py-0.5 text-[11px] font-medium",
        STYLES[status],
        className,
      )}
    >
      {VISIBLE_STATUS_LABEL[status]}
    </span>
  );
}
