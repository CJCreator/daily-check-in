/**
 * Server-side employee document storage. Other packages (letters, onboarding checklist,
 * reimbursements) store a file for an employee by calling storeEmployeeDocument(); the server
 * functions in documents.functions.ts and the expiry job use the rest.
 */

import {
  ALLOWED_DOCUMENT_TYPES,
  buildDocumentPath,
  validateDocumentFile,
} from "@/lib/documents";
import { dbError } from "@/lib/server-utils.server";

type AdminClient = Awaited<
  typeof import("@/integrations/supabase/client.server")
>["supabaseAdmin"];

export const DOCUMENT_BUCKET = "employee-documents";

type StoreEmployeeDocumentInput = {
  employeeId: string;
  /** A document_types.key such as "offer_letter" or "id_proof". */
  typeKey: string;
  title: string;
  bytes: Uint8Array;
  contentType: string;
  /** Used to build the stored file name; defaults to the title. */
  fileName?: string;
  issuedOn?: string | null;
  expiresOn?: string | null;
  /** auth user id of whoever (or whatever job) files it; recorded and audited. */
  uploadedBy: string;
  /** The document this one supersedes. It is archived by replaceEmployeeDocument, not here. */
  replacesDocumentId?: string | null;
  /** Service-role client; defaults to the shared admin client. */
  db?: AdminClient;
};

type StoredEmployeeDocument = { id: string; storagePath: string };

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function extensionFor(contentType: string): string {
  if (contentType === "application/pdf") return ".pdf";
  if (contentType === "image/png") return ".png";
  return ".jpg";
}

/**
 * Validates the file, uploads it to <employee_id>/<uuid>-<filename> in the private bucket, inserts
 * the employee_documents row and writes the audit row. If the row cannot be written the uploaded
 * file is removed again. Throws an Error with a message that is safe to show.
 */
export async function storeEmployeeDocument(
  input: StoreEmployeeDocumentInput,
): Promise<StoredEmployeeDocument> {
  const title = input.title.trim();
  if (!title) throw new Error("A title is required.");
  for (const [label, value] of [
    ["Issue date", input.issuedOn],
    ["Expiry date", input.expiresOn],
  ] as const) {
    if (value && !ISO_DATE.test(value))
      throw new Error(`${label} must be a valid date.`);
  }
  if (input.issuedOn && input.expiresOn && input.expiresOn < input.issuedOn)
    throw new Error("The expiry date cannot be before the issue date.");

  const check = validateDocumentFile({
    contentType: input.contentType,
    size: input.bytes.byteLength,
    bytes: input.bytes,
  });
  if (!check.ok) throw new Error(check.error);
  if (
    !(ALLOWED_DOCUMENT_TYPES as readonly string[]).includes(input.contentType)
  )
    throw new Error("Only PDF, PNG and JPEG files are accepted.");

  const db =
    input.db ??
    (await import("@/integrations/supabase/client.server")).supabaseAdmin;

  const { data: type, error: typeErr } = await db
    .from("document_types")
    .select("id, key, requires_expiry, active")
    .eq("key", input.typeKey)
    .maybeSingle();
  if (typeErr) throw dbError(typeErr, "Could not load document types.");
  if (!type || !type.active) throw new Error("Unknown document type.");
  if (type.requires_expiry && !input.expiresOn)
    throw new Error("This document type requires an expiry date.");

  const { data: employee, error: employeeErr } = await db
    .from("employees")
    .select("id")
    .eq("id", input.employeeId)
    .maybeSingle();
  if (employeeErr) throw dbError(employeeErr, "Could not load the employee.");
  if (!employee) throw new Error("Employee not found.");

  const rawName = input.fileName?.trim() || title;
  const fileName = /\.(pdf|png|jpe?g)$/i.test(rawName)
    ? rawName
    : rawName + extensionFor(input.contentType);
  const storagePath = buildDocumentPath(
    input.employeeId,
    crypto.randomUUID(),
    fileName,
  );

  const { error: uploadErr } = await db.storage
    .from(DOCUMENT_BUCKET)
    .upload(storagePath, input.bytes, {
      contentType: input.contentType,
      upsert: false,
    });
  if (uploadErr)
    throw new Error(`Could not store the document: ${uploadErr.message}`);

  const { data: row, error: insertErr } = await db
    .from("employee_documents")
    .insert({
      employee_id: input.employeeId,
      type_id: type.id,
      title,
      file_name: fileName,
      storage_path: storagePath,
      content_type: input.contentType,
      size_bytes: input.bytes.byteLength,
      issued_on: input.issuedOn ?? null,
      expires_on: input.expiresOn ?? null,
      uploaded_by: input.uploadedBy,
      replaces_document_id: input.replacesDocumentId ?? null,
    })
    .select("id")
    .single();
  if (insertErr || !row) {
    const { error: removeErr } = await db.storage
      .from(DOCUMENT_BUCKET)
      .remove([storagePath]);
    if (removeErr)
      console.error("Could not remove the orphaned document file", removeErr);
    throw new Error(
      `Could not record the document: ${insertErr?.message ?? "unknown error"}`,
    );
  }

  const { recordAuditLog } = await import("@/lib/security");
  await recordAuditLog(
    db,
    {
      actorUserId: input.uploadedBy,
      action: "employee_document_uploaded",
      entityType: "employee_documents",
      entityId: row.id,
      metadata: {
        employeeId: input.employeeId,
        type: input.typeKey,
        title,
        contentType: input.contentType,
        sizeBytes: input.bytes.byteLength,
        expiresOn: input.expiresOn ?? null,
        replacesDocumentId: input.replacesDocumentId ?? null,
      },
    },
    { critical: true },
  );

  return { id: row.id, storagePath };
}

/** Archives a document (soft delete: the row and file stay, the employee stops seeing it). */
export async function archiveEmployeeDocument(
  db: AdminClient,
  args: { documentId: string; archivedBy: string; reason?: string | null },
): Promise<{ employeeId: string }> {
  const { data: doc, error: docErr } = await db
    .from("employee_documents")
    .select("id, employee_id, title, archived_at")
    .eq("id", args.documentId)
    .maybeSingle();
  if (docErr) throw dbError(docErr, "Could not load employee documents.");
  if (!doc) throw new Error("Document not found.");
  if (doc.archived_at) throw new Error("This document is already archived.");

  const { error } = await db
    .from("employee_documents")
    .update({
      archived_at: new Date().toISOString(),
      archived_by: args.archivedBy,
      archive_reason: args.reason?.trim() || null,
    })
    .eq("id", args.documentId);
  if (error) throw dbError(error, "Could not update employee documents.");

  const { recordAuditLog } = await import("@/lib/security");
  await recordAuditLog(
    db,
    {
      actorUserId: args.archivedBy,
      action: "employee_document_archived",
      entityType: "employee_documents",
      entityId: args.documentId,
      metadata: {
        employeeId: doc.employee_id,
        title: doc.title,
        reason: args.reason?.trim() || null,
      },
    },
    { critical: true },
  );
  return { employeeId: doc.employee_id };
}

/** Auth user ids of every active person who holds an org-wide grant of the permission. */
export async function userIdsWithOrgPermission(
  db: AdminClient,
  permission: string,
): Promise<string[]> {
  // role_permissions is not in the generated types, so the query is typed by hand.
  const { data: grants, error: grantsErr } = (await (
    db as unknown as {
      from: (t: "role_permissions") => {
        select: (c: string) => {
          eq: (
            c: string,
            v: string,
          ) => {
            eq: (
              c: string,
              v: string,
            ) => PromiseLike<{
              data: { role_key: string }[] | null;
              error: { code?: string | null; message?: string | null } | null;
            }>;
          };
        };
      };
    }
  )
    .from("role_permissions")
    .select("role_key")
    .eq("permission_key", permission)
    .eq("scope", "org")) as {
    data: { role_key: string }[] | null;
    error: { code?: string | null; message?: string | null } | null;
  };
  if (grantsErr)
    throw dbError(grantsErr, "Could not load the permission grants.");
  const roleKeys = [...new Set((grants ?? []).map((g) => g.role_key))];
  if (roleKeys.length === 0) return [];
  const { data: holders, error: holdersErr } = await db
    .from("user_roles")
    .select("user_id, role")
    .in("role", roleKeys as never[]);
  if (holdersErr) throw dbError(holdersErr, "Could not load the role holders.");
  const userIds = [...new Set((holders ?? []).map((h) => h.user_id))];
  if (userIds.length === 0) return [];
  const { data: people, error: peopleErr } = await db
    .from("employees")
    .select("user_id, active, offboarding_status")
    .in("user_id", userIds);
  if (peopleErr) throw dbError(peopleErr, "Could not load the employees.");
  const blocked = new Set(
    (people ?? [])
      .filter(
        (p) =>
          p.active === false || p.offboarding_status === "settled_and_archived",
      )
      .map((p) => p.user_id as string),
  );
  return userIds.filter((id) => !blocked.has(id));
}
