import { createFileRoute } from "@tanstack/react-router";

// The public landing page at "/" may be crawled. Everything else (the signed-in app and sign-in) stays closed.
export const Route = createFileRoute("/robots.txt")({
  server: {
    handlers: {
      GET: async () => {
        const body = ["User-agent: *", "Allow: /$", "Disallow: /", ""].join(
          "\n",
        );

        return new Response(body, {
          headers: {
            "content-type": "text/plain; charset=utf-8",
            "cache-control": "public, max-age=3600",
          },
        });
      },
    },
  },
});
