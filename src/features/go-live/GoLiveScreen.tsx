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
  not_ready: "destructive",
};

const BANNER_TEXT: Record<Banner, string> = {
  ready:
    "Nothing blocks going live and nothing needs attention. Next step: print or copy this report for your records, then tell your team you are ready to start.",
  ready_with_warnings:
    "Nothing blocks going live. Next step: open each warning below and fix it, or decide it is fine to leave, then run the check again.",
  not_ready:
    "At least one failing check stops you from going live. Next step: open the failing checks below, fix them, then run the check again.",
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
      <Panel className="flex flex-wrap items-center justify-between gap-3 p-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <StatusChip
              tone={BANNER_INTENT[banner]}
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
          What still needs fixing before you go live. A failing check stops you
          from going live; a warning should be fixed. This page only reads data
          and changes nothing.
        </p>
        <Button
          variant="outline"
          size="sm"
          className="print:hidden"
          loading={query.isFetching}
          onClick={() => void query.refetch()}
        >
          {query.isFetching ? null : (
            <RefreshCw className="mr-1.5 size-3.5" aria-hidden="true" />
          )}
          Run again
        </Button>
      </div>
      <QueryState query={query} loadingMessage="Checking readiness">
        {(data) => <Report data={data} />}
      </QueryState>
    </div>
  );
}
