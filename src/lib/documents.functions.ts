import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { hasOrgPermission, requireOrgPermission } from "@/lib/authz.server";
import {
  EXPIRY_SOON_DAYS,
  expiringUntil,
  MAX_DOCUMENT_BYTES,
} from "@/lib/documents";
import { getTodayInIst } from "@/lib/timezone";
import { dbError } from "@/lib/user-message";

export type DocumentTypeRow = {
  id: string;
  key: string;
  label: string;
  requires_expiry: boolean;
};

export type EmployeeDocumentRow = {
  id: string;
  employee_id: string;
  title: string;
  file_name: string;
  content_type: string;
  size_bytes: number;
  issued_on: string | null;
  expires_on: string | null;
  created_at: string;
  archived_at: string | null;
  archive_reason: string | null;
  type: { key: string; label: string } | null;
  employee?: { id: string; name: string; employee_code: string | null } | null;
};

const DOC_COLUMNS =
  "id, employee_id, title, file_name, content_type, size_bytes, issued_on, expires_on, created_at, archived_at, archive_reason, type:document_types(key, label)";

type AdminClient = Awaited<
  typeof import("@/integrations/supabase/client.server")
>["supabaseAdmin"];

async function admin(): Promise<AdminClient> {
  return (await import("@/integrations/supabase/client.server")).supabaseAdmin;
}

const MANAGE_DENIED = "Only HR can manage employee documents.";

function text(value: unknown, label: string, max = 200): string {
  const s = String(value ?? "").trim();
  if (!s) throw new Error(`${label} is required.`);
  if (s.length > max) throw new Error(`${label} is too long.`);
  return s;
}

function optDate(value: unknown, label: string): string | null {
  if (value == null || value === "") return null;
  const s = String(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s))
    throw new Error(`${label} must be a valid date.`);
  return s;
}

type UploadInput = {
  typeKey: string;
  title: string;
  fileName: string;
  contentType: string;
  /** File content, base64. */
  base64: string;
  issuedOn: string | null;
  expiresOn: string | null;
};

/** The raw upload body as it arrives from the client; every field is checked before use. */
type RawUploadInput = {
  typeKey?: unknown;
  title?: unknown;
  fileName?: unknown;
  contentType?: unknown;
  base64?: unknown;
  issuedOn?: unknown;
  expiresOn?: unknown;
};

function parseUpload(input: RawUploadInput | null | undefined): UploadInput {
  const base64 = String(input?.base64 ?? "");
  // 4 base64 characters carry 3 bytes; refuse early so a huge body is never decoded.
  if (base64.length > Math.ceil((MAX_DOCUMENT_BYTES * 4) / 3) + 8)
    throw new Error("The file is larger than 10 MB.");
  return {
    typeKey: text(input?.typeKey, "Document type", 60),
    title: text(input?.title, "Title"),
    fileName: text(input?.fileName, "File name", 255),
    contentType: String(input?.contentType ?? ""),
    base64,
    issuedOn: optDate(input?.issuedOn, "Issue date"),
    expiresOn: optDate(input?.expiresOn, "Expiry date"),
  };
}

/**
 * Validates file magic bytes (%PDF-, PNG, JPEG) and 10MB ceiling before uploading to Supabase Storage (F-10).
 */
export function validateFileMagicBytes(bytes: Uint8Array): void {
  if (bytes.byteLength === 0) throw new Error("The file is empty.");
  if (bytes.byteLength > MAX_DOCUMENT_BYTES)
    throw new Error("The file is larger than 10 MB.");

  const isPdf =
    bytes.byteLength >= 5 &&
    bytes[0] === 0x25 && // %
    bytes[1] === 0x50 && // P
    bytes[2] === 0x44 && // D
    bytes[3] === 0x46 && // F
    bytes[4] === 0x2d; // -

  const isPng =
    bytes.byteLength >= 4 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 && // P
    bytes[2] === 0x4e && // N
    bytes[3] === 0x47; // G

  const isJpeg =
    bytes.byteLength >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff;

  if (!isPdf && !isPng && !isJpeg) {
    throw new Error(
      "Invalid file format. Only PDF (%PDF-), PNG, and JPEG files are allowed.",
    );
  }
}

function decode(base64: string): Uint8Array {
  const bytes = Uint8Array.from(Buffer.from(base64, "base64"));
  validateFileMagicBytes(bytes);
  return bytes;
}

export const listDocumentTypes = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<DocumentTypeRow[]> => {
    const { data, error } = await context.supabase
      .from("document_types")
      .select("id, key, label, requires_expiry")
      .eq("active", true)
      .order("sort_order");
    if (error) throw dbError(error, "Could not load document types.");
    return data ?? [];
  });

/** The signed-in employee's own, non-archived documents. */
export const listMyDocuments = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<EmployeeDocumentRow[]> => {
    const { data: me, error: meErr } = await context.supabase
      .from("employees")
      .select("id")
      .eq("user_id", context.userId)
      .maybeSingle();
    if (meErr) throw dbError(meErr, "Could not load your employee record.");
    if (!me) return [];
    const { data, error } = await context.supabase
      .from("employee_documents")
      .select(DOC_COLUMNS)
      .eq("employee_id", me.id)
      .is("archived_at", null)
      .order("created_at", { ascending: false });
    if (error) throw dbError(error, "Could not load employee documents.");
    return (data ?? []) as unknown as EmployeeDocumentRow[];
  });

/** HR: every document of one employee, archived ones included. */
export const listEmployeeDocuments = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input: { employeeId: string }) => ({
    employeeId: text(input?.employeeId, "Employee"),
  }))
  .handler(async ({ data, context }): Promise<EmployeeDocumentRow[]> => {
    await requireOrgPermission(
      context.supabase,
      "documents.manage",
      MANAGE_DENIED,
    );
    const { data: rows, error } = await context.supabase
      .from("employee_documents")
      .select(DOC_COLUMNS)
      .eq("employee_id", data.employeeId)
      .order("created_at", { ascending: false });
    if (error) throw dbError(error, "Could not load employee documents.");
    return (rows ?? []) as unknown as EmployeeDocumentRow[];
  });

/** HR: current documents across the company that expire within the next 60 days (or already have). */
export const listExpiringDocuments = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<EmployeeDocumentRow[]> => {
    await requireOrgPermission(
      context.supabase,
      "documents.manage",
      MANAGE_DENIED,
    );
    const until = expiringUntil(getTodayInIst(), EXPIRY_SOON_DAYS);
    const { data, error } = await context.supabase
      .from("employee_documents")
      .select(`${DOC_COLUMNS}, employee:employees(id, name, employee_code)`)
      .is("archived_at", null)
      .not("expires_on", "is", null)
      .lte("expires_on", until)
      .order("expires_on");
    if (error) throw dbError(error, "Could not load employee documents.");
    return (data ?? []) as unknown as EmployeeDocumentRow[];
  });

export const uploadEmployeeDocument = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: UploadInput & { employeeId: string }) => ({
    ...parseUpload(input),
    employeeId: text(input?.employeeId, "Employee"),
  }))
  .handler(async ({ data, context }) => {
    await requireOrgPermission(
      context.supabase,
      "documents.manage",
      MANAGE_DENIED,
    );
    const { storeEmployeeDocument } = await import("@/lib/documents.server");
    return storeEmployeeDocument({
      employeeId: data.employeeId,
      typeKey: data.typeKey,
      title: data.title,
      fileName: data.fileName,
      bytes: decode(data.base64),
      contentType: data.contentType,
      issuedOn: data.issuedOn,
      expiresOn: data.expiresOn,
      uploadedBy: context.userId,
    });
  });

/** Uploads a new version of a document and archives the old one. The type and owner carry over. */
export const replaceEmployeeDocument = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: UploadInput & { documentId: string }) => ({
    ...parseUpload({ ...input, typeKey: input?.typeKey || "x" }),
    documentId: text(input?.documentId, "Document"),
  }))
  .handler(async ({ data, context }) => {
    await requireOrgPermission(
      context.supabase,
      "documents.manage",
      MANAGE_DENIED,
    );
    const db = await admin();
    const { data: old, error: oldErr } = await db
      .from("employee_documents")
      .select("id, employee_id, archived_at, type:document_types(key)")
      .eq("id", data.documentId)
      .maybeSingle();
    if (oldErr) throw dbError(oldErr, "Could not load the document.");
    if (!old) throw new Error("Document not found.");
    if (old.archived_at) throw new Error("This document is already archived.");
    const typeKey = (old.type as unknown as { key: string } | null)?.key;
    if (!typeKey) throw new Error("Document type not found.");

    const { storeEmployeeDocument, archiveEmployeeDocument } =
      await import("@/lib/documents.server");
    const stored = await storeEmployeeDocument({
      employeeId: old.employee_id,
      typeKey,
      title: data.title,
      fileName: data.fileName,
      bytes: decode(data.base64),
      contentType: data.contentType,
      issuedOn: data.issuedOn,
      expiresOn: data.expiresOn,
      uploadedBy: context.userId,
      replacesDocumentId: old.id,
      db,
    });
    await archiveEmployeeDocument(db, {
      documentId: old.id,
      archivedBy: context.userId,
      reason: "Replaced by a newer version",
    });
    return stored;
  });

export const archiveDocument = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { documentId: string; reason?: string | null }) => ({
    documentId: text(input?.documentId, "Document"),
    reason: input?.reason ? String(input.reason).trim().slice(0, 300) : null,
  }))
  .handler(async ({ data, context }) => {
    await requireOrgPermission(
      context.supabase,
      "documents.manage",
      MANAGE_DENIED,
    );
    const { archiveEmployeeDocument } = await import("@/lib/documents.server");
    await archiveEmployeeDocument(await admin(), {
      documentId: data.documentId,
      archivedBy: context.userId,
      reason: data.reason,
    });
    return { ok: true as const };
  });

/**
 * A 60-second signed link. The row is read with the caller's own client, so row-level security
 * decides who may open it (the owner, or HR); HR opening someone else's file is audited.
 */
export const documentDownloadUrl = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { documentId: string }) => ({
    documentId: text(input?.documentId, "Document"),
  }))
  .handler(async ({ data, context }) => {
    const { data: doc, error: docErr } = await context.supabase
      .from("employee_documents")
      .select("id, employee_id, storage_path, file_name, title")
      .eq("id", data.documentId)
      .maybeSingle();
    if (docErr) throw dbError(docErr, "Could not open the document.");
    if (!doc) throw new Error("You can't open this document.");

    const { data: me, error: meErr } = await context.supabase
      .from("employees")
      .select("id")
      .eq("user_id", context.userId)
      .maybeSingle();
    if (meErr) throw dbError(meErr, "Could not open the document.");
    const isOwner = me?.id === doc.employee_id;

    const db = await admin();
    if (!isOwner) {
      // Row-level security let it through, so the caller is HR; record that they read another person's file.
      if (!(await hasOrgPermission(context.supabase, "documents.manage")))
        throw new Error("You can't open this document.");
      const { recordAuditLog } = await import("@/lib/security");
      await recordAuditLog(
        db,
        {
          actorUserId: context.userId,
          action: "employee_document_downloaded_by_hr",
          entityType: "employee_documents",
          entityId: doc.id,
          metadata: { employeeId: doc.employee_id, title: doc.title },
        },
        { critical: true },
      );
    }

    const { data: signed, error } = await db.storage
      .from("employee-documents")
      .createSignedUrl(doc.storage_path, 60, { download: doc.file_name });
    if (error || !signed) throw new Error("Could not open the document.");
    return { url: signed.signedUrl };
  });
