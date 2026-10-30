import { Copy, Printer, RefreshCw } from "lucide-react";
import { toast } from "sonner";

import { QueryState } from "@/components/QueryState";
import { StatusChip, type StatusIntent } from "@/components/StatusChip";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";
import {
  AREA_LABELS,
  AREA_ORDER,
  BANNER_LABELS,
  countByStatus,
  overallBanner,
  readinessToText,
  type Banner,
} from "@/lib/go-live";
import type { GoLiveReadiness } from "@/lib/go-live.functions";
import { CheckRow } from "./CheckRow";
import { useGoLiveReadiness } from "./useGoLive";

const BANNER_INTENT: Record<Banner, StatusIntent> = {
  ready: "success",
  ready_with_warnings: "warning",
  not_ready: "danger",
};

const BANNER_TEXT: Record<Banner, string> = {
  ready: "Nothing blocks cutover and nothing needs attention.",
  ready_with_warnings:
    "Nothing blocks cutover. Review the warnings before you go live.",
  not_ready: "At least one failing check blocks cutover. Fix those first.",
};

function stamp(iso: string): string {
  return new Date(iso).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    dateStyle: "medium",
    timeStyle: "short",
  });
}

function Report({ data }: { data: GoLiveReadiness }) {
  const banner = overallBanner(data.checks);
  const counts = countByStatus(data.checks);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(
        readinessToText(data.checks, `${stamp(data.generatedAt)} IST`),
      );
      toast.success("Readiness copied as text.");
    } catch {
      toast.error("Could not copy. Select the text and copy it by hand.");
    }
  };
  return (
    <div className="space-y-4">
      <Panel
        className="flex flex-wrap items-center justify-between gap-3 p-4"
        role="status"
      >
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <StatusChip
              variant={BANNER_INTENT[banner]}
              label={BANNER_LABELS[banner]}
            />
            <span className="text-xs text-muted-foreground">
              {counts.fail} failing, {counts.warn} warnings, {counts.pass}{" "}
              passing
              {counts.not_checked > 0
                ? `, ${counts.not_checked} not checked`
                : ""}
            </span>
          </div>
          <p className="text-sm text-foreground">{BANNER_TEXT[banner]}</p>
          <p className="text-xs text-muted-foreground">
            Checked {stamp(data.generatedAt)} IST
          </p>
        </div>
        <div className="flex gap-2 print:hidden">
          <Button variant="outline" size="sm" onClick={copy}>
            <Copy className="mr-1.5 size-3.5" aria-hidden="true" />
            Copy as text
          </Button>
          <Button variant="outline" size="sm" onClick={() => window.print()}>
            <Printer className="mr-1.5 size-3.5" aria-hidden="true" />
            Print
          </Button>
        </div>
      </Panel>

      {AREA_ORDER.map((area) => {
        const rows = data.checks.filter((c) => c.area === area);
        return (
          <section key={area} aria-labelledby={`golive-${area}`}>
            <h2
              id={`golive-${area}`}
              className="mb-2 text-sm font-semibold text-foreground"
            >
              {AREA_LABELS[area]}
            </h2>
            <Panel>
              <ul>
                {rows.map((c) => (
                  <CheckRow key={c.id} check={c} />
                ))}
              </ul>
            </Panel>
          </section>
        );
      })}
    </div>
  );
}

export function GoLiveScreen() {
  const query = useGoLiveReadiness();
  return (
    <div className="mx-auto max-w-5xl space-y-4 p-4 md:p-6">
      <div className="flex items-start justify-between gap-3">
        <p className="text-xs text-muted-foreground">
          What still blocks cutover. A failing check blocks go-live; a warning
          should be fixed. This page only reads data and changes nothing.
        </p>
        <Button
          variant="outline"
          size="sm"
          className="print:hidden"
          disabled={query.isFetching}
          onClick={() => void query.refetch()}
        >
          <RefreshCw className="mr-1.5 size-3.5" aria-hidden="true" />
          Run again
        </Button>
      </div>
      <QueryState query={query} loadingMessage="Checking readiness">
        {(data) => <Report data={data} />}
      </QueryState>
    </div>
  );
}
