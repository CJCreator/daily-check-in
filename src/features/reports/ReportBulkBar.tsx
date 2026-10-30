import { Pencil, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { AttendanceCode } from "@/lib/attendance";

interface ReportBulkBarProps {
  selected: Set<string>;
  setSelected: (next: Set<string>) => void;
  bulkProgress: { done: number; total: number } | null;
  exitBulk: () => void;
  bulkReason: string;
  setBulkReason: (value: string) => void;
  activeCodes: AttendanceCode[];
  applyBulk: (codeId: string | null) => Promise<void>;
}

export function ReportBulkBar({
  selected,
  setSelected,
  bulkProgress,
  exitBulk,
  bulkReason,
  setBulkReason,
  activeCodes,
  applyBulk,
}: ReportBulkBarProps) {
  return (
    <div className="sticky bottom-3 z-40 mt-3 rounded-md border border-border bg-card p-3 shadow-xs">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium">
          {selected.size} {selected.size === 1 ? "day" : "days"} selected
        </span>
        <span className="text-xs text-muted-foreground">
          Click cells, a date header, or “Row” to select. Then pick a status
          below.
        </span>
        <div className="ml-auto flex items-center gap-2">
          {bulkProgress && (
            <span className="text-xs text-muted-foreground tabular-nums">
              Updating {bulkProgress.done}/{bulkProgress.total}…
            </span>
          )}
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setSelected(new Set())}
          >
            Clear selection
          </Button>
          <Button size="sm" variant="ghost" onClick={exitBulk}>
            <X className="mr-1 size-4" /> Done
          </Button>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Input
          aria-label="Reason (required)"
          value={bulkReason}
          onChange={(e) => setBulkReason(e.target.value)}
          placeholder="Reason (required)"
          className="h-8 w-64"
        />
        {activeCodes.map((c) => (
          <button
            key={c.id}
            type="button"
            disabled={
              selected.size === 0 || !!bulkProgress || !bulkReason.trim()
            }
            onClick={() => void applyBulk(c.id)}
            style={{ borderColor: c.color }}
            className="rounded-md border-2 px-3 py-1.5 text-xs transition-colors hover:bg-accent disabled:opacity-40"
          >
            <span className="font-semibold">{c.short_code}</span>
            <span className="ml-1.5 text-[11px] text-muted-foreground">
              {c.label}
            </span>
          </button>
        ))}
        <Button
          size="sm"
          variant="outline"
          disabled={selected.size === 0 || !!bulkProgress || !bulkReason.trim()}
          onClick={() => void applyBulk(null)}
        >
          <Pencil className="mr-1.5 size-4" /> Clear entries
        </Button>
      </div>
    </div>
  );
}
