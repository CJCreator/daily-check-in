import { queryOptions, useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { getGoLiveReadiness } from "@/lib/go-live.functions";

export const goLiveQueryKey = ["go-live", "readiness"] as const;

export function useGoLiveReadiness() {
  const load = useServerFn(getGoLiveReadiness);
  return useQuery(
    queryOptions({
      queryKey: goLiveQueryKey,
      queryFn: () => load(),
      staleTime: 0,
    }),
  );
}
