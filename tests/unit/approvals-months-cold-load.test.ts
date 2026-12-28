import { describe, expect, test } from "bun:test";
import { QueryClient, QueryObserver } from "@tanstack/react-query";

import { monthsReadPending } from "@/features/approvals/hooks/useApprovalsData";
import {
  type DatedRequest,
  requestsInMonthsQuery,
} from "@/lib/requests.queries";

const neverSettles = () => new Promise<never>(() => {});

/** The months read with its network call held open, so only cached or placeholder data can show. */
function monthsOptions(months: string[], enabled = true) {
  const real = requestsInMonthsQuery(months);
  return {
    ...real,
    enabled,
    queryFn: months.length === 0 ? real.queryFn : neverSettles,
  } as typeof real & { enabled: boolean };
}

function newClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
}

describe("approvals months read on a cold load", () => {
  test("a disabled months read caches nothing, so no empty placeholder can appear", () => {
    const qc = newClient();
    const observer = new QueryObserver(qc, monthsOptions([], false));
    const result = observer.getCurrentResult();
    expect(result.fetchStatus).toBe("idle");
    expect(qc.getQueryCache().getAll()).toHaveLength(1);
    expect(qc.getQueryData(monthsOptions([]).queryKey)).toBeUndefined();
  });

  test("an empty placeholder from the months read is not a loaded read", async () => {
    const qc = newClient();
    const observer = new QueryObserver(qc, monthsOptions([]));
    const unsubscribe = observer.subscribe(() => {});
    await new Promise((resolve) => setTimeout(resolve, 0));
    observer.setOptions(monthsOptions(["2026-01"]));
    const result = observer.getCurrentResult();
    unsubscribe();
    // keepPreviousData serves the cached [] as placeholder with isPending false.
    expect(result.isPlaceholderData).toBe(true);
    expect(result.data).toEqual([]);
    expect(monthsReadPending(result, result.data ?? [])).toBe(true);
  });

  test("a non-empty placeholder from an earlier months read is loaded", () => {
    const qc = newClient();
    const row = { id: "r1", date: "2026-01-05" } as DatedRequest;
    qc.setQueryData(monthsOptions(["2026-01"]).queryKey, [row]);
    const observer = new QueryObserver(qc, monthsOptions(["2026-01"]));
    observer.setOptions(monthsOptions(["2026-01", "2026-02"]));
    const result = observer.getCurrentResult();
    expect(result.isPlaceholderData).toBe(true);
    expect(monthsReadPending(result, [row])).toBe(false);
  });

  test("a read that has not started is pending", () => {
    expect(
      monthsReadPending({ isPending: true, isPlaceholderData: false }, []),
    ).toBe(true);
  });
});
