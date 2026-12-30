import { keepPreviousData, queryOptions } from "@tanstack/react-query";

import { supabase } from "@/integrations/supabase/client";
import type { LeaveRequest } from "@/lib/approval";
import {
  mapRequests,
  REQUEST_SELECT,
  type RequestRow,
  type RequestWithEvents,
} from "@/lib/attendance.queries";
import { fetchAll } from "@/lib/fetch-all";
import { monthRange } from "@/lib/month";
import { queryKeys } from "@/lib/queryKeys";

/** Requests that still need a decision: pending ones, and approved leave with an open cancellation. */
export const requestQueueQuery = queryOptions({
  queryKey: queryKeys.requests.queue(),
  queryFn: async (): Promise<RequestWithEvents[]> => {
    // RLS already limits the rows to what this person may see.
    const rows = await fetchAll<RequestRow>((rangeFrom, rangeTo) => {
      const q = supabase
        .from("leave_requests")
        .select(REQUEST_SELECT)
        .or(
          "status.eq.pending,and(status.eq.approved,cancellation_requested_at.not.is.null)",
        )
        .order("id", { ascending: true })
        .range(rangeFrom, rangeTo);
      return q as unknown as PromiseLike<{
        data: RequestRow[] | null;
        error: { message: string } | null;
      }>;
    });
    return mapRequests(rows);
  },
});

export type DatedRequest = Pick<
  LeaveRequest,
  "id" | "employee_id" | "code_id" | "date" | "status"
>;

/** Pending and approved requests in the given months ("2026-08"), for coverage warnings and monthly counts. */
export function requestsInMonthsQuery(months: string[]) {
  const sorted = [...new Set(months)].sort();
  return queryOptions({
    queryKey: queryKeys.requests.months(sorted),
    queryFn: async (): Promise<DatedRequest[]> => {
      if (sorted.length === 0) return [];
      const dateRanges = sorted
        .map((m) => {
          const { from, to } = monthRange(m);
          return `and(date.gte.${from},date.lte.${to})`;
        })
        .join(",");
      return fetchAll<DatedRequest>((rangeFrom, rangeTo) => {
        const q = supabase
          .from("leave_requests")
          .select("id, employee_id, code_id, date, status")
          .in("status", ["pending", "approved"])
          .or(dateRanges)
          .order("id", { ascending: true })
          .range(rangeFrom, rangeTo);
        return q as unknown as PromiseLike<{
          data: DatedRequest[] | null;
          error: { message: string } | null;
        }>;
      });
    },
    placeholderData: keepPreviousData,
  });
}

/** Pending and approved requests on one day. */
export function requestsOnDateQuery(date: string) {
  return queryOptions({
    queryKey: queryKeys.requests.day(date),
    queryFn: async (): Promise<DatedRequest[]> => {
      return fetchAll<DatedRequest>((rangeFrom, rangeTo) => {
        const q = supabase
          .from("leave_requests")
          .select("id, employee_id, code_id, date, status")
          .in("status", ["pending", "approved"])
          .eq("date", date)
          .order("id", { ascending: true })
          .range(rangeFrom, rangeTo);
        return q as unknown as PromiseLike<{
          data: DatedRequest[] | null;
          error: { message: string } | null;
        }>;
      });
    },
  });
}
