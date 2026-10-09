import { createFileRoute } from "@tanstack/react-router";

/**
 * Public liveness/readiness probe. Returns 200 when the server and database
 * are both reachable, 503 otherwise. No auth required and no private data is
 * returned — only coarse status strings, so it is safe to expose publicly.
 */
export const Route = createFileRoute("/api/public/health")({
  server: {
    handlers: {
      GET: async () => {
        const checkedAt = new Date().toISOString();
        let database: "up" | "down" = "down";

        try {
          const url = process.env["SUPABASE_URL"];
          const key = process.env["SUPABASE_PUBLISHABLE_KEY"];
          if (url && key) {
            const controller = new AbortController();
            const timeout = setTimeout(() => controller.abort(), 4000);
            try {
              // PostgREST root responds without touching any table data.
              const res = await fetch(`${url}/rest/v1/`, {
                headers: { apikey: key },
                signal: controller.signal,
              });
              // Any HTTP response (even 4xx) means the database gateway is reachable.
              database = res.status < 500 ? "up" : "down";
            } finally {
              clearTimeout(timeout);
            }
          }
        } catch {
          database = "down";
        }

        const ok = database === "up";
        return Response.json(
          { ok, server: "up", database, checkedAt },
          { status: ok ? 200 : 503 },
        );
      },
    },
  },
});
