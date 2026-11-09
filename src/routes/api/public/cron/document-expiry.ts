import { createFileRoute } from "@tanstack/react-router";

import { cronRoute } from "@/lib/cron-job.server";
import { getTodayInIst } from "@/lib/timezone";

/**
 * Daily document-expiry reminders (WP 6.3): notifies the employee and HR 30 days, 7 days and on
 * the day a stored document expires, once per window.
 */
export const Route = createFileRoute("/api/public/cron/document-expiry")({
  server: {
    handlers: {
      POST: cronRoute({
        name: "document_expiry",
        heartbeat: true,
        handler: async (supabaseAdmin) => {
          const { sendDocumentExpiryReminders } =
            await import("@/lib/documents-expiry.server");
          const result = await sendDocumentExpiryReminders(
            supabaseAdmin,
            getTodayInIst(),
          );
          return {
            itemsProcessed: result.reminders,
            body: { reminders: result.reminders, documents: result.documents },
          };
        },
      }),
    },
  },
});
