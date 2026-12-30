/**
 * Daily document-expiry reminders. For every current document with an expiry date, the employee
 * and everyone who manages documents are notified once when the document enters the 30-day window,
 * once in the 7-day window and once on the day. Each reminder is claimed in
 * document_expiry_notices before it is sent, so a re-run (or two runs at once) never duplicates it.
 */

import {
  reminderMessage,
  reminderWindowFor,
  type ReminderWindow,
} from "@/lib/documents";
import { userIdsWithOrgPermission } from "@/lib/documents.server";
import { notify } from "@/lib/notify.server";
import { addDaysIso } from "@/lib/timezone";
import { dbError } from "@/lib/server-utils.server";

type AdminClient = Awaited<
  typeof import("@/integrations/supabase/client.server")
>["supabaseAdmin"];

type ExpiryRunResult = { reminders: number; documents: number };

/** The two collaborators the job calls, injectable so tests need no module mocks. */
export type ExpiryDeps = {
  notify: (...args: Parameters<typeof notify>) => Promise<boolean | void>;
  userIdsWithOrgPermission: typeof userIdsWithOrgPermission;
};

const DEFAULT_DEPS: ExpiryDeps = { notify, userIdsWithOrgPermission };

export async function sendDocumentExpiryReminders(
  db: AdminClient,
  today: string,
  deps: ExpiryDeps = DEFAULT_DEPS,
): Promise<ExpiryRunResult> {
  // Anything that could be in a window today: expiring in the next 30 days. Expired documents are not reminded about.
  const { data: docs, error } = await db
    .from("employee_documents")
    .select("id, title, expires_on, employee:employees(id, name, user_id)")
    .is("archived_at", null)
    .not("expires_on", "is", null)
    .gte("expires_on", today)
    .lte("expires_on", addDaysIso(today, 30));
  if (error) throw dbError(error, "Could not load employee documents.");

  const hrUserIds = await deps.userIdsWithOrgPermission(db, "documents.manage");
  let reminders = 0;
  let failed = 0;
  let firstError: unknown = null;

  // One document that cannot be reminded about is counted and skipped; the others still go out.
  for (const doc of (docs ?? []) as unknown as {
    id: string;
    title: string;
    expires_on: string;
    employee: { id: string; name: string; user_id: string | null } | null;
  }[]) {
    try {
      const window: ReminderWindow | null = reminderWindowFor(
        doc.expires_on,
        today,
      );
      if (window === null) continue;

      // Claim first: only the run that inserts the row sends.
      const { data: claimed, error: claimErr } = await db
        .from("document_expiry_notices")
        .upsert(
          {
            document_id: doc.id,
            window_days: window,
            expires_on: doc.expires_on,
          },
          {
            onConflict: "document_id,window_days,expires_on",
            ignoreDuplicates: true,
          },
        )
        .select("document_id");
      if (claimErr)
        throw dbError(claimErr, "Could not load document expiry notices.");
      if (!claimed || claimed.length === 0) continue;

      try {
        const rows = [
          {
            userId: doc.employee?.user_id,
            type: "document_expiring",
            entityType: "employee_documents",
            entityId: doc.id,
            message: reminderMessage(
              doc.title,
              window,
              doc.expires_on,
              "employee",
            ),
          },
          ...hrUserIds
            .filter((id) => id !== doc.employee?.user_id)
            .map((userId) => ({
              userId,
              type: "document_expiring_hr",
              entityType: "employee_documents",
              entityId: doc.id,
              message: reminderMessage(
                doc.title,
                window,
                doc.expires_on,
                "hr",
                doc.employee?.name,
              ),
            })),
        ];
        if ((await deps.notify(db, rows)) === false) {
          throw new Error("Could not save the reminder.");
        }
        reminders += 1;
      } catch (err) {
        // Release the claim so the next run retries.
        const { error: releaseErr } = await db
          .from("document_expiry_notices")
          .delete()
          .eq("document_id", doc.id)
          .eq("window_days", window)
          .eq("expires_on", doc.expires_on);
        if (releaseErr) {
          console.error(
            "Could not release a document expiry claim:",
            releaseErr,
          );
        }
        throw err;
      }
    } catch (err) {
      failed += 1;
      firstError ??= err;
      console.error(
        `Failed to send the expiry reminder for document ${doc.id}:`,
        err,
      );
    }
  }

  if (failed > 0) {
    const detail =
      firstError instanceof Error ? firstError.message : String(firstError);
    throw new Error(
      `Document expiry reminders: ${failed} of ${(docs ?? []).length} documents failed (${reminders} sent). First error: ${detail}`,
    );
  }

  return { reminders, documents: (docs ?? []).length };
}
