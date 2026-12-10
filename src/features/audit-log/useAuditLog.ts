import { useInfiniteQuery, useMutation } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { toastError } from "@/lib/friendly-error";

import { downloadTextFile } from "@/features/payroll/helpers";
import type { AuditFilters, AuditRow } from "@/lib/audit-log";
import { exportAuditLogs, listAuditLogs } from "@/lib/audit-log.functions";

export function useAuditLogPages(filters: AuditFilters) {
  const load = useServerFn(listAuditLogs);
  return useInfiniteQuery({
    queryKey: ["audit-log", filters],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => load({ data: { filters, cursor: pageParam } }),
    getNextPageParam: (last) => last.nextCursor,
    select: (data): AuditRow[] => data.pages.flatMap((p) => p.rows),
  });
}

export function useAuditExport(filters: AuditFilters) {
  const run = useServerFn(exportAuditLogs);
  return useMutation({
    mutationFn: () => run({ data: { filters } }),
    onSuccess: (result) => {
      downloadTextFile(result.csv, result.filename, "text/csv;charset=utf-8");
      toast.success(
        result.truncated
          ? `Exported the newest ${result.rowCount} rows. Narrow the date range to export the rest.`
          : `Exported ${result.rowCount} rows.`,
      );
    },
    onError: (err) => toastError(err),
  });
}
