import { queryOptions } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { REFERENCE_DATA_TTL_MS } from "@/lib/queryKeys";
import type { Location } from "@/lib/locations";

/** Every signed-in user may read locations (RLS), so the browser reads them directly. */
export const locationsQuery = queryOptions({
  queryKey: ["locations"],
  queryFn: async (): Promise<Location[]> => {
    const { data, error } = await supabase
      .from("locations")
      .select("id, name, code, city, state, active")
      .order("name");
    if (error) throw error;
    return (data ?? []) as Location[];
  },
  staleTime: REFERENCE_DATA_TTL_MS,
});
