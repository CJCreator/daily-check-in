import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";

import type {
  DemoRequestInsert,
  DemoRequestStore,
} from "@/lib/demo-request.server";

interface DemoRequestsQuery {
  eq(column: string, value: string): DemoRequestsQuery;
  gte(
    column: string,
    value: string,
  ): PromiseLike<{ count: number | null; error: unknown }>;
}

interface DemoRequestsTable {
  select(
    columns: string,
    options: { count: "exact"; head: true },
  ): DemoRequestsQuery;
  insert(row: DemoRequestInsert): PromiseLike<{ error: unknown }>;
}

function clientIp(headers: Headers) {
  const cfConnectingIp = headers.get("cf-connecting-ip")?.trim();
  if (cfConnectingIp) return cfConnectingIp;

  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  if (forwarded) return forwarded;

  return headers.get("x-real-ip")?.trim() || null;
}

export const submitDemoRequest = createServerFn({ method: "POST" })
  .validator((data: unknown) => data)
  .handler(async ({ data }) => {
    const [
      { supabaseAdmin },
      { handleDemoRequest, hashDemoRequestIp },
      { sendZohoCliqNotification },
    ] = await Promise.all([
      import("@/integrations/supabase/client.server"),
      import("@/lib/demo-request.server"),
      import("@/lib/notify.server"),
    ]);

    const admin = supabaseAdmin as unknown as {
      from(table: "demo_requests"): DemoRequestsTable;
    };
    const table = admin.from("demo_requests");

    const store: DemoRequestStore = {
      countRecent: async (ipHash, sinceIso) => {
        const { count, error } = await table
          .select("id", { count: "exact", head: true })
          .eq("ip_hash", ipHash)
          .gte("created_at", sinceIso);
        if (error) throw error;
        return count ?? 0;
      },
      insert: async (row) => {
        const { error } = await table.insert(row);
        if (error) throw error;
      },
    };

    const ip = clientIp(getRequest().headers);
    const salt = process.env["DEMO_REQUEST_IP_SALT"] ?? "checkindaily-demo-v1";

    return handleDemoRequest(data, {
      ip,
      store,
      hashIp: (value) => hashDemoRequestIp(value, salt),
      notify: async (text) => {
        await sendZohoCliqNotification(text, "New demo request");
      },
    });
  });
