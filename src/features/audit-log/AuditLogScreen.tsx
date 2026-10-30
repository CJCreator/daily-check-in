import { useState } from "react";

import { QueryState } from "@/components/QueryState";
import { Button } from "@/components/ui/button";
import { EMPTY_AUDIT_FILTERS, type AuditFilters } from "@/lib/audit-log";
import { AuditFiltersBar } from "./AuditFiltersBar";
import { AuditLogTable } from "./AuditLogTable";
import { useAuditExport, useAuditLogPages } from "./useAuditLog";

export function AuditLogScreen() {
  const [filters, setFilters] = useState<AuditFilters>(EMPTY_AUDIT_FILTERS);
  const query = useAuditLogPages(filters);
  const exporter = useAuditExport(filters);

  return (
    <div className="mx-auto max-w-6xl space-y-4 p-4 md:p-6">
      <p className="text-xs text-muted-foreground">
        Every sensitive change is recorded here and cannot be edited or deleted.
        Newest first. Times are in IST. Secrets such as passwords, tokens, PAN
        and bank account numbers are masked.
      </p>
      <AuditFiltersBar
        applied={filters}
        onApply={setFilters}
        onExport={() => exporter.mutate()}
        exporting={exporter.isPending}
      />
      <QueryState
        query={query}
        loadingMessage="Loading the audit log"
        empty={{
          heading: "No audit entries match",
          subtext: "Change or clear the filters to see more.",
        }}
      >
        {(rows) => (
          <div className="space-y-3">
            <AuditLogTable rows={rows} />
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>{rows.length} entries loaded</span>
              {query.hasNextPage ? (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={query.isFetchingNextPage}
                  onClick={() => query.fetchNextPage()}
                >
                  {query.isFetchingNextPage ? "Loading" : "Load older entries"}
                </Button>
              ) : (
                <span>End of the log</span>
              )}
            </div>
          </div>
        )}
      </QueryState>
    </div>
  );
}
