import { Download } from "lucide-react";

import { StatusChip } from "@/components/StatusChip";
import { Button } from "@/components/ui/button";
import { Stat, StatRow } from "@/components/ui/stat-row";
import {
  buildResultCsv,
  summarizeCommit,
  type CommitRowResult,
} from "@/lib/balances-import";
import { downloadCsv } from "./download";

export function ResultPanel({
  results,
  onAgain,
}: {
  results: CommitRowResult[];
  onAgain: () => void;
}) {
  const counts = summarizeCommit(results);
  const problems = results.filter(
    (r) => r.outcome === "failed" || r.outcome === "changed",
  );
  return (
    <div className="space-y-4">
      <StatRow>
        <Stat label="Written" value={counts.written} />
        <Stat label="Skipped, no change" value={counts.skipped} />
        <Stat label="Failed" value={counts.failed} />
        <Stat label="Changed, preview again" value={counts.changed} />
      </StatRow>
      {problems.length > 0 && (
        <ul className="space-y-1 text-sm">
          {problems.slice(0, 50).map((r) => (
            <li key={r.line} className="flex items-start gap-2">
              <StatusChip
                variant={r.outcome === "failed" ? "danger" : "warning"}
                label={r.outcome === "failed" ? "Failed" : "Changed"}
              />
              <span>
                Line {r.line}, {r.employeeName || r.employeeCode} {r.leaveCode}:{" "}
                {r.message}
              </span>
            </li>
          ))}
          {problems.length > 50 && (
            <li className="text-muted-foreground">
              And {problems.length - 50} more in the CSV report.
            </li>
          )}
        </ul>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          onClick={() =>
            downloadCsv(buildResultCsv(results), "opening-balances-result.csv")
          }
        >
          <Download className="mr-1.5 size-4" /> Download result report
        </Button>
        <Button variant="ghost" onClick={onAgain}>
          Load another file
        </Button>
      </div>
    </div>
  );
}
