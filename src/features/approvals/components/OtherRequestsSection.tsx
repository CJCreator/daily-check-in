import type { ReactNode } from "react";

import { StagePanel } from "@/components/StagePanel";
import { StatusChip } from "@/components/StatusChip";
import { formatDayShortIst } from "@/lib/format";
import { resolveVisibleStatus } from "@/lib/approval";
import type { RequestWithEvents } from "@/lib/data";

import type { StageViews } from "../helpers";

interface OtherRequestsSectionProps {
  others: RequestWithEvents[];
  nameById: Map<string, string>;
  codeChip: (codeId: string) => ReactNode;
  viewsFor: (request: RequestWithEvents) => StageViews;
}

/** Pending requests that are not waiting on the viewer; only rendered when there are some. */
export function OtherRequestsSection({
  others,
  nameById,
  codeChip,
  viewsFor,
}: OtherRequestsSectionProps) {
  return (
    <>
      <h2 className="mt-6 mb-2 text-sm font-semibold tracking-tight text-foreground">
        Other requests in progress
      </h2>
      <div className="space-y-2">
        {others.map((request) => (
          <div
            key={request.id}
            className="rounded-md border border-border bg-card p-3 text-card-foreground shadow-none"
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">
                {nameById.get(request.employee_id) ?? "Employee"}
              </span>
              <span className="tabular-nums text-xs text-muted-foreground">
                {formatDayShortIst(request.date)}
              </span>
              {codeChip(request.code_id)}
              <StatusChip
                status={resolveVisibleStatus(request.status, request.events)}
              />
            </div>
            <div className="mt-2">
              <StagePanel
                views={viewsFor(request)}
                nameOf={(id) =>
                  id ? (nameById.get(id) ?? "Someone") : "System"
                }
                compact
              />
            </div>
          </div>
        ))}
      </div>
    </>
  );
}
