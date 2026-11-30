import { resolve } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { nitro } from "nitro/vite";
import { defineConfig } from "vite";

export default defineConfig(({ command }) => {
  const nitroPreset = process.env["NITRO_PRESET"] || "vercel";

  return {
    server: {
      host: "::",
      port: 8080,
    },
    resolve: {
      tsconfigPaths: true,
      alias: {
        "@": resolve(process.cwd(), "src"),
      },
      dedupe: [
        "react",
        "react-dom",
        "react/jsx-runtime",
        "react/jsx-dev-runtime",
        "@tanstack/react-query",
        "@tanstack/query-core",
      ],
    },
    plugins: [
      tailwindcss(),
      tanstackStart({
        // Redirect TanStack Start's bundled server entry to src/server.ts (our SSR error wrapper).
        server: { entry: "server" },
        importProtection: {
          behavior: "error",
          client: {
            files: ["**/server/**"],
            specifiers: ["server-only"],
          },
        },
      }),
      ...(command === "build"
        ? [
            nitro({
              preset: nitroPreset,
              // Run server functions in Singapore, next to the Supabase database
              // (ap-southeast-1). The Vercel default, iad1, adds a trans-Pacific
              // round trip to every database call.
              vercel: { functions: { regions: ["sin1"] } },
            }),
          ]
        : []),
      viteReact(),
    ],
  };
});
